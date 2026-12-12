import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { createApi } from '../server/api.mjs';
import { fiscalPermissions, ownerPermissions } from '../server/auth.mjs';
import { now, openDatabase } from '../server/db.mjs';
import { postgresConnection } from '../server/postgres.mjs';
import { importBackup, streamBackup } from '../server/backup.mjs';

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
  const authIds = { owner: randomUUID(), fiscal: randomUUID() };
  const objects = new Map();
  const password = randomUUID();
  const cloud = {
    authClient: () => ({ auth: {
      getUser: async token => ({ data: { user: authIds[token] ? {id:authIds[token]} : null } }),
      signInWithPassword: async login => ({ data:{user:login.password === password && login.email === 'gestor@example.test' ? {id:authIds.owner}:null} }),
      signOut: async ({ scope }) => { assert.equal(scope, 'local'); }
    }}),
    admin: { storage: { from: () => ({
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
    await staff('cash/unlock','POST',{password});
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
  } finally {
    sqlite.close();
    await raw.close();
  }
});
