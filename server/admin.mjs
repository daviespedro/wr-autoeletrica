import { backup, DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, openSync, closeSync, unlinkSync, linkSync, mkdtempSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { dbPath, now, openDatabase, transaction } from './db.mjs';
import { withTransaction } from './persistence.mjs';
import { importBackup } from './backup.mjs';
import { invite, ownerPermissions, fiscalPermissions } from './auth.mjs';

const [command, argument] = process.argv.slice(2);
function newDestination(path) {
  closeSync(openSync(path, 'wx', 0o600));
}
async function snapshot(source, destination) {
  newDestination(destination);
  try {
    await backup(source, destination);
    chmodSync(destination, 0o600);
  } catch (error) {
    unlinkSync(destination);
    throw error;
  }
}
try {
  if (['restore', 'restore-json'].includes(command) && argument) {
    const destination = dbPath();
    if (['', '-wal', '-shm'].some(suffix => existsSync(destination + suffix))) throw new Error('Restaure em um caminho WR_DB novo.');
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
    const staging = mkdtempSync(resolve(dirname(destination), '.wr-restore-'));
    try {
      const file = resolve(staging, 'banco.sqlite');
      if (command === 'restore-json' || extname(argument).toLowerCase() === '.json') {
        const restored = openDatabase(file);
        try {
          await importBackup(restored, JSON.parse(readFileSync(argument, 'utf8')));
          restored.exec('PRAGMA journal_mode = DELETE;');
        } finally {
          restored.close();
        }
      } else {
        const source = new DatabaseSync(resolve(argument), { readOnly: true });
        try {
          if (source.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' || source.prepare('PRAGMA foreign_key_check').all().length ||
            !source.prepare('SELECT id FROM company WHERE id=1').get()) throw new Error('Cópia inválida.');
          await snapshot(source, file);
        } finally {
          source.close();
        }
        const restored = new DatabaseSync(file);
        try {
          transaction(restored, () => restored.exec('DELETE FROM sessions; DELETE FROM invitations; DELETE FROM attempts;'));
          restored.exec('PRAGMA journal_mode = DELETE;');
        } finally {
          restored.close();
        }
      }
      linkSync(file, destination);
      console.log('Banco e anexos recuperados no destino selecionado.');
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } else if (command === 'backup' && argument) {
    if (!existsSync(dbPath())) throw new Error('Banco de origem inexistente.');
    const db = openDatabase();
    try {
      await snapshot(db, resolve(argument));
      console.log('Cópia criada com banco e anexos.');
    } finally { db.close(); }
  } else if (command === 'invite' && ['alemar', 'mavi'].includes(argument)) {
    const db = openDatabase(dbPath(), { synthetic: dbPath() === resolve('data/dev.sqlite') });
    try {
      const isOwner = argument === 'alemar';
      const raw = await withTransaction(db, () => {
        const previous = isOwner ? db.prepare('SELECT id FROM users WHERE owner=1').get() :
          db.prepare("SELECT id FROM users WHERE username='mavi' AND owner=0").get();
        const userId = previous?.id ?? Number(db.prepare('INSERT INTO users(username,name,permissions,owner,createdAt) VALUES (?,?,?,?,?)')
          .run(argument, isOwner ? 'ALEMAR' : 'Mavi', JSON.stringify(isOwner ? ownerPermissions : fiscalPermissions), Number(isOwner), now()).lastInsertRowid);
        return invite(db, userId, null);
      });
      const origin = new URL(process.env.WR_ORIGIN || `http://127.0.0.1:${process.env.WR_PORT || '4173'}`).origin;
      process.stdout.write(origin + '/#convite=' + raw + '\n');
    } finally { db.close(); }
  } else {
    throw new Error('Use npm run admin -- invite alemar|mavi, backup ARQUIVO, restore ARQUIVO ou restore-json ARQUIVO.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
