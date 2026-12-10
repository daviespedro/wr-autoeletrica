import { readFile } from 'node:fs/promises';
import { openPostgres } from './postgres.mjs';
import { supabaseConfig } from './supabase.mjs';
import { importBackup } from './backup.mjs';
import { ownerPermissions, fiscalPermissions } from './auth.mjs';
import { now } from './db.mjs';
import { withConnection, withTransaction } from './persistence.mjs';

const [command, ...args] = process.argv.slice(2);
let db;
try {
  if (!process.env.WR_DATABASE_URL) throw new Error('Configure WR_DATABASE_URL no terminal.');
  const cloud = supabaseConfig();
  db = openPostgres(process.env.WR_DATABASE_URL, cloud);
  await withConnection(db, async connection => {
    if (command === 'import' && args.length === 1) {
      const records = JSON.parse(await readFile(args[0], 'utf8'));
      await importBackup(connection, records);
      console.log('Registros e arquivos restaurados no banco online.');
    } else if (command === 'link' && args.length === 2 && ['alemar','mavi'].includes(args[0]) &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(args[1])) {
      const [username, authId] = args;
      const { data, error } = await cloud.admin.auth.admin.getUserById(authId);
      if (error || !data.user?.email) throw new Error('Crie primeiro a conta com e-mail no Supabase Auth.');
      await withTransaction(connection, async () => {
        const existing = await connection.prepare('SELECT id,owner FROM users WHERE username=?').get(username);
        if (existing) {
          if (Boolean(existing.owner) !== (username === 'alemar')) throw new Error('A conta existente tem um papel diferente do esperado.');
          await connection.prepare('UPDATE users SET authId=?,email=?,password=NULL,version=version+1 WHERE id=?')
            .run(authId, data.user.email, existing.id);
          await connection.prepare('DELETE FROM sessions WHERE userId=?').run(existing.id);
          await connection.prepare('DELETE FROM invitations WHERE userId=?').run(existing.id);
        } else {
          const owner = username === 'alemar';
          await connection.prepare('INSERT INTO users(username,name,permissions,owner,createdAt,authId,email) VALUES (?,?,?,?,?,?,?)')
            .run(username, owner ? 'ALEMAR' : 'Mavi', JSON.stringify(owner ? ownerPermissions : fiscalPermissions), Number(owner), now(), authId, data.user.email);
        }
      });
      console.log('Conta do Supabase vinculada ao perfil da WR.');
    } else {
      throw new Error('Use npm run cloud -- import BACKUP.json ou npm run cloud -- link alemar|mavi UUID_DO_AUTH.');
    }
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db?.close();
}
