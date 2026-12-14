import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { createApi } from '../server/api.mjs';
import { developerGrant, fiscalPermissions, ownerPermissions, permissionLabels } from '../server/auth.mjs';
import { now, openDatabase } from '../server/db.mjs';
import { postgresConnection } from '../server/postgres.mjs';
import { importBackup, streamBackup } from '../server/backup.mjs';
import { documentBytes } from '../server/document-storage.mjs';

const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const requestReceipts = await readFile(new URL('../supabase/request_receipts.sql', import.meta.url), 'utf8');
const makePostgres = async () => {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY);
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(bucket_id text); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;`);
  await db.exec(schema);
  await db.exec(schema);
  await db.exec(requestReceipts);
  await db.exec(requestReceipts);
  await db.exec('SET search_path TO wr, public');
  return db;
};
const allowedOrigin = 'https://wr.example.test';
function request(handler) {
  return async (path, method = 'GET', payload, cookie) => {
    const req = Readable.from(payload ? [Buffer.from(JSON.stringify(payload))] : []);
    req.method = method;
    req.headers = { cookie, origin:allowedOrigin, 'content-type':'application/json' };
    req.socket = { remoteAddress:'127.0.0.1' };
    const result = {};
    await handler(req, {
      writeHead(status, headers) { Object.assign(result,{status, headers, cookie:headers['Set-Cookie']?.split(';')[0]}); },
      end(data) { result.body = Buffer.isBuffer(data) ? data : JSON.parse(data); }
    }, new URL('/api/'+path, allowedOrigin));
    return result;
  };
}

test('PostgreSQL idempotente, autenticação, orçamentos e cópia de anexos compactados', async () => {
  const raw = await makePostgres();
  const authIds = { owner: randomUUID(), fiscal: randomUUID(), developer: randomUUID() };
  const objects = new Map();
  const onlineAccounts = new Map();
  const password = randomUUID();
  const cashPass = randomUUID();
  const cloud = {
    authClient: () => ({ auth: {
      getUser: async token => ({ data: { user: authIds[token] ? {id:authIds[token]} : null } }),
      signInWithPassword: async login => {
        const account = { 'gestor@example.test': authIds.owner, 'desenvolvedor@example.test': authIds.developer }[login.email];
        return { data:{ user: login.password === password && account ? {id:account} : null } };
      },
      signOut: async ({ scope }) => { assert.equal(scope, 'local'); }
    }}),
    admin: { auth: { admin: {
      async createUser({ email }) {
        if (onlineAccounts.has(email)) return { error:{ code:'email_exists' } };
        const user = { id:randomUUID(), email };
        await raw.query('INSERT INTO auth.users(id) VALUES ($1)',[user.id]);
        onlineAccounts.set(email,user);
        return { data:{user} };
      },
      async generateLink({ type, email }) {
        assert.equal(type,'invite');
        if (email === 'falha@example.test') return { error:new Error('Falha simulada') };
        return { data:{ user:onlineAccounts.get(email), properties:{ verification_type:'invite', hashed_token:randomUUID() } } };
      },
      async getUserById(id) { return { data:{ user:[...onlineAccounts.values()].find(user=>user.id===id) } }; },
      async deleteUser(id) {
        const user = [...onlineAccounts.values()].find(user=>user.id===id);
        onlineAccounts.delete(user.email);
        await raw.query('DELETE FROM auth.users WHERE id=$1',[id]);
        return { error:null };
      }
    }}, storage: { from: () => ({
      async upload(key, bytes) { objects.set(key, Buffer.from(bytes)); return { error:null }; },
      async remove(paths) { for (const path of paths) objects.delete(path); return { error:null }; },
      async createSignedUrl(path, ttl) {
        assert.equal(ttl,300);
        return objects.has(path) ? { data:{signedUrl:'data:application/octet-stream;base64,' + objects.get(path).toString('base64')} } : {error:new Error('Ausente')};
      }
    })}}
  };
  const db = postgresConnection(raw, cloud);
  const sqlite = openDatabase(':memory:', { synthetic:true });
  try {
    const scope = await raw.query("SELECT has_schema_privilege('authenticated','wr','usage') AS direct");
    assert.equal(scope.rows[0].direct,false);
    assert.equal((await raw.query("SELECT public FROM storage.buckets WHERE id='notas-fiscais'")).rows[0].public,false);
    assert.equal((await raw.query("SELECT relrowsecurity FROM pg_class WHERE oid='wr.orcamentos'::regclass")).rows[0].relrowsecurity,true);
    for (const [kind, username, scopes] of [['owner','gestor',ownerPermissions], ['fiscal','mavi',fiscalPermissions]]) {
      await raw.query('INSERT INTO auth.users(id) VALUES ($1)',[authIds[kind]]);
      await db.prepare('INSERT INTO users(username,name,permissions,owner,createdAt,authId,email) VALUES (?,?,?,?,?,?,?)')
        .run(username,username,JSON.stringify(scopes),Number(kind==='owner'),now(),authIds[kind],username+'@example.test');
    }
    const call = request(createApi(db, {publicOrigin:allowedOrigin}));
    assert.equal((await call('login/supabase','POST',{accessToken:'inválido'})).status,401);
    const failed = await call('login','POST',{username:'gestor',password:'incorreta'});
    const unknown = await call('login','POST',{username:'desconhecido',password});
    assert.equal(failed.status,401);
    assert.equal(unknown.status,401);
    assert.deepEqual(unknown.body, failed.body);
    const manager = await call('login','POST',{username:' GESTOR ',password});
    const mavi = await call('login/supabase','POST',{accessToken:'fiscal',remember:true});
    assert.equal(manager.status,200,JSON.stringify(manager.body));
    assert.match(manager.headers['Set-Cookie'], /HttpOnly.*Secure/);
    assert.match(manager.headers['Set-Cookie'], /Max-Age=28800;/);
    assert.match(mavi.headers['Set-Cookie'], /HttpOnly; SameSite=Strict; Max-Age=2592000; Secure/);
    assert.equal((await call('session','GET',null,manager.cookie)).body.user.username,'gestor');
    const rememberedManager = await call('login','POST',{username:'gestor',password,remember:true});
    assert.match(rememberedManager.headers['Set-Cookie'], /Max-Age=2592000;/);
    const revoked = await call('logout','POST',{},rememberedManager.cookie);
    assert.match(revoked.headers['Set-Cookie'], /Max-Age=0;/);
    assert.equal((await call('session','GET',null,rememberedManager.cookie)).body.user,null);
    assert.equal(mavi.status,200,JSON.stringify(mavi.body));
    const as = cookie => async (path, method, payload) => {
      const result = await call(path,method,payload,cookie);
      assert.equal(result.status,200,JSON.stringify(result.body));
      return result.body;
    };
    const staff = as(manager.cookie);
    const fiscal = as(mavi.cookie);
    assert.equal((await call('cash','GET',null,mavi.cookie)).status,403);
    assert.equal((await call('cash','GET',null,manager.cookie)).body.field,'reauth');
    await staff('cash/password','PUT',{current:password,password:cashPass});
    assert.equal((await call('cash/unlock','POST',{password},manager.cookie)).status,403);
    await staff('cash/unlock','POST',{password:cashPass});
    await staff('cash/opening','POST',{amount:10000,date:'2026-11-30'});
    for (const [date, kind, amount] of [
      ['2026-11-30','entrada',25000], ['2026-12-01','entrada',30000], ['2026-12-01','saída',5000]
    ]) await staff('cash/entries','POST',{date,kind,amount,description:'QA',requestKey:randomUUID()});
    assert.equal((await staff('cash')).balance,60000);
    const closing = await staff('cash/closing?mode=month&date=2026-12');
    assert.equal(closing.openingBalance,35000);
    assert.equal(closing.credits,30000);
    assert.equal(closing.debits,5000);
    assert.equal(closing.balance,60000);
    assert.equal((await staff('cash/closing?mode=day&date=2026-12-02')).rows.length,0);
    const client = await staff('clients','POST',{name:'Cliente Exemplo',personType:'PF'});
    const vehicle = await staff('vehicles','POST',{cliente_id:client.id,placa:'abc1d23',modelo:'Modelo Exemplo'});
    assert.equal(vehicle.placa,'ABC1D23');
    assert.equal(vehicle.ano,null);
    const quote = {cliente_id:client.id,veiculo_id:vehicle.id,descricao_problema:'Teste de alternador',desconto:100,
      items:[{tipo:'servico',descricao:'Revisão',quantidade:1500,valor_unitario:4000}]};
    const requestKey = randomUUID();
    const createQuote = { ...quote, requestKey };
    const created = await staff('quotes','POST',createQuote);
    const replay = await staff('quotes','POST',createQuote);
    assert.deepEqual(replay, created);
    assert.equal((await staff('quotes')).rows.length, 1);
    assert.equal((await call('quotes','POST',{...createQuote, desconto:200},manager.cookie)).status,409);
    assert.equal((await call('quotes','POST',{...quote,items:[],desconto:0,resultado:'aprovado'},manager.cookie)).status,422);
    assert.equal((await staff('quotes?q=ABC1D23')).rows[0].numero,1);
    assert.equal((await staff('quotes/'+created.id)).valor_total,5900);
    assert.equal((await call('quotes/'+created.id,'PUT',{...quote,desconto_percentual:10001,version:1},manager.cookie)).status,422);
    await staff('quotes/'+created.id,'PUT',{...quote,status:'enviado',version:1});
    assert.equal((await call('quotes/'+created.id,'PUT',{...quote,version:1},manager.cookie)).status,409);
    assert.equal((await call('quotes/'+created.id,'PUT',{...quote,resultado:'inválido',version:2},manager.cookie)).status,422);
    await staff('quotes/'+created.id,'PUT',{...quote,desconto_percentual:1250,resultado:'aprovado',version:2});
    const discounted = await staff('quotes/'+created.id);
    assert.equal(discounted.status,'enviado');
    assert.equal(discounted.desconto_percentual,1250);
    assert.equal(discounted.desconto,750);
    assert.equal(discounted.valor_total,5250);
    assert.equal(discounted.resultado,'aprovado');
    await staff('quotes/'+created.id,'PUT',{...quote,desconto_percentual:1250,resultado:'negado',version:3});
    assert.equal((await staff('quotes?q=ABC1D23')).rows[0].resultado,'negado');
    const restricted = await fiscal('quotes/'+created.id);
    assert.equal(Object.hasOwn(restricted,'items'),false);
    const original = Buffer.from('<nota><descricao>' + 'amostra '.repeat(200) + '</descricao></nota>');
    const originalPdf = Buffer.from('%PDF-1.4\n' + '% documento de teste\n'.repeat(1500) + '%%EOF\n');
    const smallXml = Buffer.from('<n/>');
    const attachmentRequest = {requestKey:randomUUID(),files:[
      {name:'nota.xml',category:'Nota fiscal',encoding:'gzip',data:gzipSync(original).toString('base64')},
      {name:'nota.pdf',category:'Nota fiscal',data:originalPdf.toString('base64')},
      {name:'curto.xml',category:'Nota fiscal',data:smallXml.toString('base64')}
    ]};
    await fiscal('quotes/'+created.id+'/documents','POST',attachmentRequest);
    await fiscal('quotes/'+created.id+'/documents','POST',attachmentRequest);
    assert.equal(objects.size,3);
    const stored = await db.prepare('SELECT filename,encoding,storageBytes FROM documents ORDER BY id').all();
    assert.equal(stored[0].encoding,'gzip');
    assert.ok(stored[0].storageBytes < original.length);
    assert.equal(stored[1].encoding,'gzip');
    assert.ok(stored[1].storageBytes < originalPdf.length);
    assert.equal(stored[2].encoding,'identity');
    assert.equal(stored[2].storageBytes,smallXml.length);
    const withFile = await fiscal('quotes/'+created.id);
    const attachment = withFile.attachments[0];
    assert.equal((await call('documents/'+attachment.id+'/download','GET',null,manager.cookie)).status,403);
    const recovered = await fiscal('documents/'+attachment.id+'/download');
    assert.deepEqual(recovered,original);
    assert.deepEqual(await fiscal('documents/'+withFile.attachments[1].id+'/download'),originalPdf);
    assert.deepEqual(await fiscal('documents/'+withFile.attachments[2].id+'/download'),smallXml);
    const backup = await staff('cash/backup','POST',{});
    assert.equal(backup.records.documents[0].contents,original.toString('base64'));
    assert.equal(backup.records.users[0].password,null);
    const chunks = [];
    await streamBackup(db, { id:backup.records.users[0].id }, now(), async chunk => { chunks.push(chunk); });
    assert.equal(JSON.parse(chunks.join('')).records.documents[0].contents, original.toString('base64'));
    const destination = await makePostgres();
    try {
      const cloudDest = postgresConnection(destination, cloud);
      await importBackup(cloudDest, backup);
      const restoredQuote = await cloudDest.prepare('SELECT valor_total,desconto_percentual,resultado FROM orcamentos WHERE id=?').get(created.id);
      assert.equal(restoredQuote.valor_total,5250);
      assert.equal(restoredQuote.desconto_percentual,1250);
      assert.equal(restoredQuote.resultado,'negado');
      assert.equal((await cloudDest.prepare('SELECT count(*) AS count FROM users WHERE authId IS NOT NULL').get()).count,0);
      const next = await cloudDest.prepare('INSERT INTO clients(name,personType,phone,otherPhone,email,address,notes,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?)')
        .run('Segundo cliente','PF','','','','','',now(),now());
      assert.ok(next.lastInsertRowid > client.id);
    } finally { await destination.close(); }

    const legacyBackup = structuredClone(backup);
    delete legacyBackup.records.orcamentos[0].desconto_percentual;
    delete legacyBackup.records.orcamentos[0].resultado;
    await importBackup(sqlite, legacyBackup);
    assert.deepEqual(Buffer.from(sqlite.prepare('SELECT contents FROM documents').get().contents),original);
    assert.equal(sqlite.prepare('SELECT valor_total FROM orcamentos').get().valor_total,5250);
    assert.equal(sqlite.prepare('SELECT desconto_percentual FROM orcamentos').get().desconto_percentual,null);

    for (const file of withFile.attachments) await fiscal('quotes/'+created.id+'/documents/'+file.id,'DELETE',{});
    assert.equal(objects.size,3);
    assert.deepEqual((await fiscal('quotes/'+created.id)).attachments,[]);

    const largeFiles = Array.from({length:4}, (_, i) => {
      const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'),randomBytes(1800000),Buffer.from('\n%%EOF\n')]);
      return { name:'nota-amostra-'+i+'.pdf', category:'Nota fiscal', data:bytes.toString('base64') };
    });
    const previous = process.env.WR_STORAGE_LIMIT_BYTES;
    process.env.WR_STORAGE_LIMIT_BYTES = '2500000';
    try {
      const rejected = await call('fiscal','POST',{clientId:client.id,attachmentOnly:true,files:largeFiles.slice(0,2)},mavi.cookie);
      assert.equal(rejected.status,413); // Limite da requisição antes de chegar ao Storage.
      const first = await fiscal('fiscal','POST',{clientId:client.id,attachmentOnly:true,files:[largeFiles[0]]});
      const full = await call('documents','POST',{clientId:client.id,fiscalId:first.id,files:[largeFiles[1]]},mavi.cookie);
      assert.equal(full.status,409);
      const mediumFiles = largeFiles.slice(1,3).map(file => ({
        ...file, data:Buffer.concat([Buffer.from(file.data,'base64').subarray(0,450000),Buffer.from('\n%%EOF\n')]).toString('base64')
      }));
      const rolledBack = await call('documents','POST',{clientId:client.id,fiscalId:first.id,files:mediumFiles},mavi.cookie);
      assert.equal(rolledBack.status,409);
      assert.equal((await fiscal('fiscal/'+first.id)).attachments.length,1);
      assert.equal(objects.size,4);
    } finally {
      if (previous === undefined) delete process.env.WR_STORAGE_LIMIT_BYTES;
      else process.env.WR_STORAGE_LIMIT_BYTES = previous;
    }
    for (const file of largeFiles.slice(1)) await fiscal('fiscal','POST',{clientId:client.id,attachmentOnly:true,files:[file]});
    const largeChunks = [];
    await streamBackup(db, {id:backup.records.users[0].id}, now(), async chunk => {largeChunks.push(chunk);});
    const largeJson = largeChunks.join('');
    assert.ok(Buffer.byteLength(largeJson) >= 9600000);
    const isolated = await makePostgres();
    try {
      const restored = postgresConnection(isolated, cloud);
      await importBackup(restored, JSON.parse(largeJson));
      const restoredNotes = await restored.prepare('SELECT id FROM fiscal ORDER BY id').all();
      assert.equal(restoredNotes.length,4);
      const restoredDocs = await restored.prepare('SELECT * FROM documents ORDER BY id').all();
      for (const [i,row] of restoredDocs.entries()) {
        assert.equal((await documentBytes(restored,row)).toString('base64'),largeFiles[i].data);
      }
    } finally { await isolated.close(); }
    const pending = await staff('quotes','POST',quote);
    const service = await staff('quotes/' + pending.id + '/queue','POST',{version:1});
    assert.equal((await staff('quotes/' + pending.id)).resultado,'aprovado');
    assert.ok((await staff('dashboard')).board.waiting.rows.some(row=>row.id === service.id));
    const servicePath = 'services/' + service.id;
    const draft = await staff(servicePath);
    const closed = await staff(servicePath,'PUT',{ ...draft, description:'Atendimento finalizado', labor:62000, advance:'close', confirmed:true });
    assert.ok(closed.closed);
    assert.equal((await staff('cash/entries')).rows.find(row=>row.serviceId === service.id).amount,62000);
    assert.ok((await staff('services?stage=closed')).rows.some(row=>row.id === service.id));
    const grant = developerGrant(authIds.developer);
    await raw.query('INSERT INTO auth.users(id) VALUES ($1)',[authIds.developer]);
    const devProfile = await db.prepare('INSERT INTO users(username,name,permissions,createdAt,authId,email) VALUES (?,?,?,?,?,?)')
      .run('desenvolvedor','Desenvolvedor',JSON.stringify([grant]),now(),authIds.developer,'desenvolvedor@example.test');
    const devSession = await call('login','POST',{username:'desenvolvedor',password});
    assert.equal(devSession.status,200);
    const dev = as(devSession.cookie);
    const devUser = (await dev('session')).user;
    assert.equal(devUser.developer,true);
    assert.equal(devUser.owner,false);
    assert.deepEqual(devUser.permissions,Object.keys(permissionLabels));
    assert.equal((await call('cash/opening','POST',{ amount:10000,date:'2026-11-30' },devSession.cookie)).body.field,'reauth');
    await dev('cash/unlock','POST',{password:cashPass});
    await dev('cash/opening','POST',{amount:10000,date:'2026-11-30'});
    const users = (await dev('users')).rows;
    assert.equal(users.find(row=>row.id === devProfile.lastInsertRowid).developer,true);
    assert.equal(JSON.stringify(users).includes(grant),false);
    assert.equal((await call('users/' + devProfile.lastInsertRowid + '/reset','POST',{},manager.cookie)).status,403);
    const devRecord = users.find(row=>row.id === devProfile.lastInsertRowid);
    assert.equal((await call('users/' + devRecord.id,'PUT',{...devRecord,active:false},manager.cookie)).status,403);
    const profile = { name:'Nova pessoa', username:'operador-online', email:'Operador@example.test', permissions:['clients.read'] };
    assert.equal((await call('users','POST',profile,mavi.cookie)).status,403);
    assert.equal((await call('users','POST',{...profile,permissions:[grant]},manager.cookie)).status,422);
    assert.equal((await call('users','POST',{...profile,email:'falha@example.test'},manager.cookie)).status,502);
    assert.equal(onlineAccounts.size,0);
    assert.equal((await staff('users?q=operador-online')).rows.length,0);
    const createdUser = await dev('users','POST',profile);
    assert.ok(createdUser.token);
    const linked = await db.prepare('SELECT authId,email FROM users WHERE id=?').get(createdUser.id);
    assert.equal(linked.authId,onlineAccounts.get('operador@example.test').id);
    assert.equal((await call('users','POST',{...profile,username:'outra-pessoa'},manager.cookie)).status,409);
    const reissued = await staff('users/' + createdUser.id + '/reset','POST',{});
    assert.notEqual(reissued.token,createdUser.token);
    onlineAccounts.get(linked.email).email_confirmed_at = now();
    assert.equal((await call('users/' + createdUser.id + '/reset','POST',{},manager.cookie)).status,409);
    await db.prepare('UPDATE users SET permissions=? WHERE authId=?').run(JSON.stringify([...fiscalPermissions,grant]),authIds.fiscal);
    assert.equal((await fiscal('session')).user.developer,false);
  } finally {
    sqlite.close();
    await raw.close();
  }
});
