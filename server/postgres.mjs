import pg from 'pg';

const { Pool, types } = pg;
// All bigint values in this application are bounded by the safe integer range.
types.setTypeParser(20, value => {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new RangeError('Valor fora do limite de inteiros seguros.');
  return number;
});
const camelNames = new Map(`taxId createdAt updatedAt cashUntil userId personType otherPhone supplierId clientId serviceId partId
  unitPrice canceledAt canceledBy cancelReason completedAt completedBy fiscalKey fiscalId documentId requestKey requestBody
  reversalOf reversedBy clientName issuedAt issuedBy storagePath storageBytes authId`.split(/\s+/).map(key => [key.toLowerCase(), key]));
const identityTables = new Set(['audit','users','clients','suppliers','parts','services','service_items','fiscal','documents','cash_entries','communication','receipts']);

function statementText(sql) {
  let position = 0;
  return sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\?\s+IS NULL|\?|\bCOLLATE NOCASE\b|\bLIKE\b/gi, value => {
    if (value[0] === "'" || value[0] === '"') return value;
    if (value[0] === '?') return '$' + (++position) + (value.length > 1 ? '::text IS NULL' : '');
    return value.toUpperCase() === 'LIKE' ? 'ILIKE' : '';
  });
}
function mapping(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => {
    const normalized = typeof value === 'bigint' ? Number(value) : value;
    if (typeof value === 'bigint' && !Number.isSafeInteger(normalized)) throw new RangeError('Valor fora do limite seguro.');
    return [camelNames.get(key) ?? key, normalized];
  }));
}

export function postgresConnection(client, cloud) {
  return {
    dialect: 'postgres', cloud,
    async exec(sql) {
      if (sql.startsWith('PRAGMA defer_foreign_keys')) return client.query('DELETE FROM company');
      return client.query(sql);
    },
    prepare(sql) {
      const pragma = /^PRAGMA table_xinfo\((\w+)\)$/.exec(sql);
      if (pragma) return { async all() {
        const result = await client.query(`SELECT column_name AS name, CASE WHEN is_generated='ALWAYS' THEN 3 ELSE 0 END AS hidden
          FROM information_schema.columns WHERE table_schema='wr' AND table_name=$1 ORDER BY ordinal_position`, [pragma[1]]);
        return result.rows;
      }};
      if (sql === 'PRAGMA foreign_key_check') return { all: () => [] };
      const statement = statementText(sql);
      const inserted = /^INSERT INTO (\w+)\b/i.exec(sql)?.[1];
      async function query(args) {
        const result = await client.query(statement, args);
        return result.rows.map(mapping);
      }
      return {
        all: (...args) => query(args),
        async get(...args) { return (await query(args))[0]; },
        async run(...args) {
          const id = identityTables.has(inserted);
          const result = await client.query(id ? statement + ' RETURNING id' : statement, args);
          return { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
        }
      };
    }
  };
}

export function openPostgres(connectionString, cloud) {
  const pool = new Pool({
    connectionString, max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true, ca: process.env.WR_DATABASE_CA || undefined }
  });
  pool.on('error', error => console.error('Conexão PostgreSQL encerrada', error.code ?? error.name));
  return {
    dialect: 'postgres',
    close: () => pool.end(),
    async withConnection(work) {
      const client = await pool.connect();
      try {
        await client.query('SET search_path TO wr, public');
        return await work(postgresConnection(client, cloud));
      } finally {
        client.release();
      }
    }
  };
}
