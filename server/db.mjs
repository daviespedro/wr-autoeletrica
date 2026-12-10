import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, readdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const now = () => new Date().toISOString();
const brazilDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
export const today = () => brazilDate.format(new Date());
export const dbPath = () => resolve(process.env.WR_DB || 'data/wr.sqlite');

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path = dbPath(), { synthetic = false } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.function('local_date', { deterministic: true }, value => brazilDate.format(new Date(value)));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const directory = new URL('./migrations/', import.meta.url);
  transaction(db, () => {
    const current = db.prepare('PRAGMA user_version').get().user_version;
    const files = readdirSync(directory).filter(name => /^\d{3}\.sql$/.test(name)).sort();
    if (current > Number(files.at(-1).slice(0, 3))) throw new Error('Banco criado por uma versão mais recente.');
    for (const file of files) {
      const version = Number(file.slice(0, 3));
      if (version <= current) continue;
      db.exec(readFileSync(new URL(file, directory), 'utf8'));
      db.exec('PRAGMA user_version = ' + version);
    }
    db.prepare('INSERT OR IGNORE INTO company(id, name, taxId) VALUES (1, ?, ?)')
      .run(synthetic ? 'Oficina de Teste' : 'WR Autoelétrica e Mecânica', synthetic ? '11222333000181' : '64266136000120');
  });
  return db;
}

export function audit(db, actor, action, target) {
  return db.prepare('INSERT INTO audit(actor, action, target, createdAt) VALUES (?, ?, ?, ?)').run(actor, action, String(target), now());
}
