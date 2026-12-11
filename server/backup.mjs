import { now, audit } from './db.mjs';
import { withTransaction } from './persistence.mjs';
import { documentBytes, storeDocument, withUploads } from './document-storage.mjs';
import { gzipSync } from 'node:zlib';

const tables = ['company', 'users', 'clients', 'suppliers', 'parts', 'services', 'service_items', 'fiscal',
  'veiculos', 'orcamentos', 'orcamento_itens', 'documents', 'cash_opening', 'cash_entries', 'communication', 'receipts', 'audit'];
const format = 'wr-autoeletrica-backup';
const version = 1;
const columns = async (db, table) => (await db.prepare(`PRAGMA table_xinfo(${table})`).all()).filter(column => !column.hidden);
const quoted = name => '"' + name.replaceAll('"', '""') + '"';

async function portableRow(db, table, row) {
  if (table === 'documents') {
    row.contents = (await documentBytes(db, row)).toString('base64');
    for (const key of ['storagePath','storageBytes','encoding']) delete row[key];
  }
  if (table === 'users' && db.cloud) row.password = null;
  return row;
}

function rowsForBackup(db, table, names, paginated = false) {
  const filter = table === 'documents' ? ' WHERE pending_delete=0' : '';
  return db.prepare(`SELECT ${names} FROM ${table}${filter} ORDER BY id${paginated ? ' LIMIT ? OFFSET ?' : ''}`);
}

export async function exportBackup(db, user) {
  return withTransaction(db, async () => {
    await audit(db, user.id, 'backup.export', 1);
    const records = {};
    for (const table of tables) {
      const names = (await columns(db, table)).map(column => quoted(column.name)).join(',');
      const rows = await rowsForBackup(db, table, names).all();
      records[table] = [];
      for (const row of rows) records[table].push(await portableRow(db, table, row));
    }
    return { format, version, exportedAt: now(), records };
  });
}

export async function streamBackup(db, user, exportedAt, write) {
  return withTransaction(db, async () => {
    await audit(db, user.id, 'backup.export', 1);
    await write(JSON.stringify({ format, version, exportedAt }).slice(0,-1) + ',"records":{');
    for (const [index, table] of tables.entries()) {
      await write((index ? ',' : '') + JSON.stringify(table) + ':[');
      const names = (await columns(db, table)).map(column => quoted(column.name)).join(',');
      const statement = rowsForBackup(db, table, names, true);
      const size = table === 'documents' ? 1 : 100;
      let count = 0;
      let rows;
      do {
        rows = await statement.all(size, count);
        for (const row of rows) {
          await write((count ? ',' : '') + JSON.stringify(await portableRow(db, table, row)));
          count++;
        }
      } while (rows.length === size);
      await write(']');
    }
    await write('}}');
  });
}

const newTables = new Set(['veiculos','orcamentos','orcamento_itens']);
const newColumns = new Set(['orcamento_id','desconto_percentual','resultado','authid','email','storagepath','storagebytes','encoding','pending_delete']);
const identityTables = tables.filter(table => !['company','cash_opening',...newTables].includes(table));

function readValue(row, name) {
  const exact = Object.keys(row).find(key => key.toLowerCase() === name.toLowerCase());
  if (exact) return row[exact];
  if (name === 'pending_delete') return 0;
  if (newColumns.has(name.toLowerCase())) return name === 'encoding' ? 'identity' : null;
  throw new Error('Registro incompleto no backup JSON.');
}

export async function importBackup(db, data) {
  if (data?.format !== format || data.version !== version || !data.records ||
      tables.some(table => !Array.isArray(data.records[table]) && !(newTables.has(table) && !Object.hasOwn(data.records, table))) ||
      data.records.company.length !== 1 || data.records.company[0]?.id !== 1) throw new Error('Backup JSON inválido.');
  await withUploads(db, async staged => {
    if (db.dialect === 'postgres') {
      for (const table of tables.filter(table => table !== 'company')) {
        if (await db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) throw new Error('Use um banco online vazio para importar.');
      }
    }
    await db.exec('PRAGMA defer_foreign_keys = ON; DELETE FROM company;');
    for (const table of tables) {
      const names = (await columns(db, table)).map(column => column.name);
      const statement = db.prepare(`INSERT INTO ${table} (${names.map(quoted).join(',')}) VALUES (${names.map(() => '?').join(',')})`);
      for (const row of data.records[table] ?? []) {
        if (!row) throw new Error('Registro inválido no backup JSON.');
        let storage;
        if (table === 'documents') {
          const raw = row.contents;
          if (typeof raw !== 'string') throw new Error('Anexo inválido no backup JSON.');
          const bytes = Buffer.from(raw, 'base64');
          if (bytes.toString('base64') !== raw || bytes.length !== row.size) throw new Error('Anexo inválido no backup JSON.');
          if (db.cloud) {
            const zipped = gzipSync(bytes);
            const encoding = zipped.length < bytes.length ? 'gzip' : 'identity';
            const packed = encoding === 'gzip' ? zipped : bytes;
            const path = await storeDocument(db, { filename: row.filename, mime: row.mime, encoding, packed },
              row.orcamento_id || 'migrado', staged);
            storage = { contents: null, storagepath: path, storagebytes: packed.length, encoding };
          } else {
            storage = { contents: bytes, storagepath: null, storagebytes: null, encoding: 'identity' };
          }
        }
        const values = names.map(name => {
          const lower = name.toLowerCase();
          if (storage && Object.hasOwn(storage, lower)) return storage[lower];
          if (table === 'users' && db.cloud && ['password','authid'].includes(lower)) return null;
          const value = readValue(row, name);
          if (value !== null && typeof value !== 'string' && !Number.isSafeInteger(value)) throw new Error('Valor inválido no backup JSON.');
          return value;
        });
        await statement.run(...values);
      }
    }
    if (db.dialect === 'postgres') {
      for (const table of identityTables) {
        await db.prepare(`SELECT setval(pg_get_serial_sequence('${table}', 'id'),
          coalesce(max(id),1), max(id) IS NOT NULL) FROM ${table}`).get();
      }
    } else if ((await db.prepare('PRAGMA foreign_key_check').all()).length) throw new Error('Referências inválidas no backup JSON.');
  });
}
