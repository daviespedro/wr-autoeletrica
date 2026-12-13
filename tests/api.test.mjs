import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { withTransaction } from '../server/persistence.mjs';
import { createApi } from '../server/api.mjs';
import { invite, ownerPermissions, fiscalPermissions } from '../server/auth.mjs';
import { now, openDatabase } from '../server/db.mjs';

const origin = 'https://oficina.test';
const day = '2026-12-09';
const pass = randomUUID();
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const xml = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><nota><numero>1</numero></nota>');
const file = (name, contents, category = 'Nota fiscal') => ({ name, data: contents.toString('base64'), category });

function setup(path = ':memory:') {
  const db = openDatabase(path, { synthetic: true });
  const handler = createApi(db, { publicOrigin: origin });
  async function call(url, method = 'GET', value, cookie = '', headers = {}) {
    const bytes = method === 'GET' ? [] : [Buffer.from(JSON.stringify(value ?? {}))];
    const request = Readable.from(bytes);
    request.method = method;
    request.socket = { remoteAddress: '127.0.0.1' };
    request.headers = { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json', origin }), ...headers };
    const result = {};
    await handler(request, {
      writeHead(status, returned) { Object.assign(result, { status, headers: returned }); },
      end(data) {
        result.body = typeof data === 'string' ? JSON.parse(data) : Buffer.from(data);
        result.cookie = result.headers['Set-Cookie']?.split(';')[0];
      }
    }, new URL('/api/' + url, origin));
    return result;
  }
  async function provision(username, permissions, owner = 0) {
    return withTransaction(db, async () => {
      const result = db.prepare('INSERT INTO users(username,name,permissions,owner,createdAt) VALUES (?,?,?,?,?)')
        .run(username, username, JSON.stringify(permissions), owner, now());
      return { id: Number(result.lastInsertRowid), token: await invite(db, Number(result.lastInsertRowid), null) };
    });
  }
  async function accept(token, password = pass) {
    const result = await call('invite', 'POST', { token, password });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.cookie;
  }
  const as = cookie => (url, method, body) => call(url, method, body, cookie);
  return { db, call, provision, accept, as };
}
async function users(app) {
  const manager = await app.accept((await app.provision('gestor', ownerPermissions, 1)).token);
  const fiscal = await app.accept((await app.provision('fiscal', fiscalPermissions)).token);
  return { manager: app.as(manager), fiscal: app.as(fiscal), managerCookie: manager, fiscalCookie: fiscal };
}
async function ok(actor, path, method = 'GET', body) {
  const result = await actor(path, method, body);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
}
async function personas(manager) {
  const client = await ok(manager, 'clients', 'POST', { name: 'Cliente Teste', personType: 'PF', taxId: '529.982.247-25', phone: '(11) 99999-0000' });
  const other = await ok(manager, 'clients', 'POST', { name: 'Outro Cliente', personType: 'PJ' });
  return { client, other };
}

test('cadastros persistem após reinício e validam CPF e CNPJ', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wr-test-'));
  try {
    const location = join(dir, 'test.sqlite');
    const app = setup(location);
    const { manager, managerCookie } = await users(app);
    assert.equal((await manager('clients','POST',{ name:'Inválido', personType:'PF', taxId:'11111111111' })).status, 422);
    assert.equal((await manager('suppliers','POST',{ name:'Inválido', personType:'PJ', taxId:'11222333000190' })).status, 422);
    const oversized = [
      ['clients', { personType:'PF', taxId:'529982247251' }, 'taxId'],
      ['suppliers', { personType:'PJ', taxId:'112223330001811' }, 'taxId'],
      ['clients', { personType:'PF', phone:'119999900001' }, 'phone'],
      ['suppliers', { personType:'PJ', otherPhone:'119999900001' }, 'otherPhone']
    ];
    for (const [path, fields, field] of oversized) {
      const rejected = await manager(path,'POST',{ name:'Inválido', ...fields });
      assert.equal(rejected.status,422);
      assert.equal(rejected.body.field,field);
    }
    const co = await ok(manager, 'company');
    await ok(manager, 'company', 'PUT', { ...co, name: 'Oficina sintética editada', taxId: '12.ABC.345/01DE-35' });
    const { client } = await personas(manager);
    await ok(manager, 'clients/' + client.id, 'PUT', { ...client, name: 'Cliente editado' });
    const supplier = await ok(manager, 'suppliers', 'POST', { name: 'Fornecedor Teste', personType: 'PJ', taxId: '11222333000181' });
    await ok(manager, 'suppliers/' + supplier.id, 'PUT', { ...supplier, name: 'Fornecedor editado' });
    const part = await ok(manager, 'parts','POST',{ name:'Peça Teste', code:'P-01', price:3000, supplierId:supplier.id });
    await ok(manager, 'parts/' + part.id, 'PUT', { ...part, name: 'Peça editada' });
    assert.equal((await manager('parts/' + part.id, 'PUT', part)).status, 409);
    app.db.close();
    const current = setup(location);
    const get = current.as(managerCookie);
    assert.equal((await ok(get, 'company')).name, 'Oficina sintética editada');
    assert.equal((await ok(get, 'clients?q=editado')).rows[0].name, 'Cliente editado');
    assert.equal((await ok(get, 'clients?q=529.982.247-25')).rows[0].name, 'Cliente editado');
    assert.equal((await ok(get, 'suppliers?q=editado')).rows[0].name, 'Fornecedor editado');
    assert.equal((await ok(get, 'parts?q=P-01')).rows[0].name, 'Peça editada');
    current.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('serviço concluído conserva identidade, preços e referências do comprovante', async () => {
  const app = setup();
  try {
    const { manager } = await users(app);
    const { client } = await personas(manager);
    const part = await ok(manager, 'parts', 'POST', { name:'Relé teste', code:'R-1', price:3000 });
    const draft = await ok(manager, 'services','POST', { clientId:client.id, date:day, description:'Serviço teste', labor:10000, items:[{ partId:part.id, quantity:2 }] });
    assert.equal(draft.total, 16000);
    const completed = await ok(manager, 'services/' + draft.id + '/complete', 'POST', { version:draft.version });
    const edited = await ok(manager,'parts/' + part.id,'PUT',{ ...part, price:8000, name:'Novo nome' });
    await ok(manager,'parts/' + part.id + '/archive','POST',{ version:edited.version, archived:true });
    await ok(manager,'clients/' + client.id,'PUT',{ ...client, name:'Novo nome cliente' });
    const receipt = await ok(manager,'services/' + draft.id);
    assert.deepEqual(receipt.snapshot, completed.snapshot);
    assert.equal(receipt.snapshot.client.name, 'Cliente Teste');
    assert.equal(receipt.items[0].name, 'Relé teste');
    assert.equal(receipt.items[0].subtotal, 6000);
    assert.equal((await ok(manager, 'clients/' + client.id + '/history')).services[0].id, draft.id);
    const manual = await ok(manager,'clients/' + client.id + '/communication','POST',{ event:'serviço concluído', serviceId:draft.id });
    assert.match(manual.url, /^https:\/\/wa\.me\/5511999990000\?text=/);
    assert.equal((await ok(manager,'clients/' + client.id + '/history')).events[0].event,'serviço concluído');
    const canceled = await ok(manager,'services/' + draft.id + '/cancel','POST',{ version:completed.version, reason:'Correção solicitada' });
    assert.equal(canceled.status,'cancelado');
    assert.ok(canceled.canceledBy);
  } finally { app.db.close(); }
});

test('painel separa orçamentos, fila, manutenção e serviços finalizados', async () => {
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    const { client } = await personas(manager);
    const vehicle = await ok(manager,'vehicles','POST',{ cliente_id:client.id,placa:'ABC1D23',modelo:'Gol' });
    const quote = { cliente_id:client.id,veiculo_id:vehicle.id,desconto:0,items:[] };
    const pending = await ok(manager,'quotes','POST',quote);
    await ok(manager,'quotes','POST',{...quote,resultado:'negado'});
    const service = await ok(manager,'services','POST',{clientId:client.id,date:day,description:'Revisar freios',labor:1000,items:[]});
    const first = (await ok(manager,'dashboard')).board;
    assert.deepEqual(first.quote.rows.map(row=>row.id),[pending.id]);
    assert.equal(first.quote.count,1);
    assert.equal(first.waiting.count,1);
    assert.equal(first.working.count,0);
    const started = await ok(manager,'services/'+service.id+'/start','POST',{version:service.version});
    assert.ok(started.started_at);
    assert.equal((await manager('services/'+service.id+'/start','POST',{version:service.version})).status,409);
    assert.equal((await manager('services/'+service.id+'/cancel','POST',{version:started.version,discard:true})).status,422);
    const current = (await ok(manager,'dashboard')).board;
    assert.equal(current.waiting.count,0);
    assert.equal(current.working.rows[0].id,service.id);
    assert.equal((await ok(manager,'services?stage=working')).rows[0].id,service.id);
    const finished = await ok(manager,'services/'+service.id+'/complete','POST',{version:started.version});
    assert.equal(finished.status,'concluído');
    const last = (await ok(manager,'dashboard')).board;
    assert.equal(last.working.count,0);
    assert.equal(last.finished.rows[0].id,service.id);
    assert.equal((await ok(fiscal,'dashboard')).board,null);
  } finally { app.db.close(); }
});

test('reenvio de nota e anexos devolve os registros já salvos', async () => {
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    const { client, other } = await personas(manager);
    const attachments = [file('nota.xml', xml)];
    const noteRequest = { requestKey:randomUUID(), clientId:client.id, attachmentOnly:true, files:attachments };
    const [saved, replay] = await Promise.all([ok(fiscal,'fiscal','POST',noteRequest),ok(fiscal,'fiscal','POST',noteRequest)]);
    assert.equal(replay.id, saved.id);
    assert.equal((await ok(fiscal,'fiscal')).rows.length, 1);
    assert.equal((await fiscal('fiscal','POST',{...noteRequest, clientId:other.id})).status,409);
    const more = { requestKey:randomUUID(), clientId:client.id, fiscalId:saved.id, files:[file('segunda.xml', xml)] };
    const added = await ok(fiscal,'documents','POST',more);
    assert.deepEqual(await ok(fiscal,'documents','POST',more), added);
    assert.equal((await ok(fiscal,'fiscal/'+saved.id)).attachments.length,2);
    const corrected = { ...noteRequest, requestKey:randomUUID(), files:[file('inválido.xml', Buffer.from('não é XML'))] };
    assert.equal((await fiscal('fiscal','POST',corrected)).status,422);
    await ok(fiscal,'fiscal','POST',{...corrected, files:attachments});
    assert.equal((await ok(fiscal,'fiscal')).rows.length,2);
  } finally { app.db.close(); }
});

test('WhatsApp avisa após salvar, respeita autorização e evita reenvio incerto', async t => {
  const app = setup();
  const env = {
    WR_WHATSAPP_ENABLED:'true', WR_WHATSAPP_TOKEN:'token-teste', WR_WHATSAPP_PHONE_ID:'1234',
    WR_WHATSAPP_API_VERSION:'v27.0', WR_WHATSAPP_SERVICE_TEMPLATE:'wr_servico_concluido', WR_WHATSAPP_FISCAL_TEMPLATE:'wr_nota_disponivel',
    CRON_SECRET:'cron-de-teste'
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const sent = [];
  let outcome = 200;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://graph.facebook.com/v27.0/1234/messages');
    assert.equal(options.headers.Authorization, 'Bearer token-teste');
    sent.push(JSON.parse(options.body));
    if (outcome === 0) throw Error('conexão interrompida');
    return Response.json(outcome === 200 ? { messages:[{ id:'wamid.simulado' }] } : {}, { status:outcome });
  });
  try {
    const { manager, fiscal } = await users(app);
    const number = '(11) 99999-0000';
    const client = await ok(manager,'clients','POST',{ name:'Cliente autorizou',personType:'PF',phone:number,whatsappOptIn:true });
    const other = await ok(manager,'clients','POST',{ name:'Cliente sem autorização',personType:'PF',phone:number });
    const draft = async clientId => ok(manager,'services','POST',{ clientId,date:day,description:'Revisão elétrica',labor:10,items:[] });
    const complete = async service => ok(manager,'services/'+service.id+'/complete','POST',{ version:service.version });
    const read = async service => ok(manager,'services/'+service.id);
    await complete(await draft(other.id));
    assert.equal(sent.length,0);
    const service = await draft(client.id);
    await complete(service);
    assert.equal(sent[0].template.name,'wr_servico_concluido');
    assert.equal(sent[0].to,'5511999990000');
    assert.equal(sent[0].template.components[0].parameters[0].text,String(service.id));
    assert.equal((await read(service)).whatsappStatus,'accepted');
    const fiscalNote = { clientId:client.id, attachmentOnly:true, requestKey:randomUUID(), files:[file('nota.xml',xml)] };
    const invalid = await fiscal('fiscal','POST',{...fiscalNote,files:[file('incorreto.xml',Buffer.from('inválido'))]});
    assert.equal(invalid.status,422);
    assert.equal(sent.length,1);
    const note = await ok(fiscal,'fiscal','POST',fiscalNote);
    assert.equal((await ok(fiscal,'fiscal','POST',fiscalNote)).id,note.id);
    await ok(fiscal,'documents','POST',{clientId:client.id,fiscalId:note.id,files:[file('adicional.xml',xml)]});
    assert.equal(sent.length,2);
    assert.equal(sent[1].template.name,'wr_nota_disponivel');
    assert.equal((await ok(fiscal,'fiscal/'+note.id)).whatsappStatus,'accepted');

    outcome = 429;
    const delayed = await draft(client.id);
    await complete(delayed);
    assert.equal((await read(delayed)).whatsappStatus,'pending');
    assert.equal((await app.call('whatsapp/dispatch')).status,401);
    const cron = () => app.call('whatsapp/dispatch','GET',undefined,'',{authorization:'Bearer cron-de-teste'});
    assert.equal((await cron()).body.processed,0);
    outcome = 0;
    app.db.prepare("UPDATE whatsapp_notices SET next_at=0 WHERE kind='service' AND target=?").run(delayed.id);
    assert.equal((await cron()).body.processed,1);
    assert.equal((await read(delayed)).whatsappStatus,'uncertain');
    assert.equal((await cron()).body.processed,0);
    assert.equal(sent.length,4);

    outcome = 429;
    const optedOut = await draft(client.id);
    await complete(optedOut);
    await ok(manager,'clients/'+client.id,'PUT',{ ...client, whatsappOptIn:false });
    app.db.prepare("UPDATE whatsapp_notices SET next_at=0 WHERE kind='service' AND target=?").run(optedOut.id);
    assert.equal((await cron()).body.processed,1);
    assert.equal((await read(optedOut)).whatsappStatus,'skipped');
    assert.equal(sent.length,5);
    const restoredContact = await ok(manager,'clients/'+client.id);
    await ok(manager,'clients/'+client.id,'PUT',{ ...restoredContact, whatsappOptIn:true });
    outcome = 200;
    const pendingNote = await ok(fiscal,'fiscal','POST',{clientId:client.id,type:'NF-e',status:'rascunho',date:day,files:[file('rascunho.xml',xml)]});
    assert.equal(sent.length,5);
    await ok(fiscal,'fiscal/'+pendingNote.id,'PUT',{
      clientId:client.id,type:'NF-e',number:'123',date:day,status:'registrada',version:pendingNote.version
    });
    assert.equal(sent.length,6);
    process.env.WR_WHATSAPP_ENABLED = 'false';
    const disabled = await draft(client.id);
    await complete(disabled);
    assert.equal((await read(disabled)).whatsappStatus,null);
    assert.equal(sent.length,6);
  } finally {
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    app.db.close();
  }
});

test('reenvio de cadastros, serviços e recibos preserva os IDs e a emissão', async () => {
  const app = setup();
  try {
    const { manager } = await users(app);
    const submitTwice = async (path, body) => {
      const request = { ...body, requestKey:randomUUID() };
      const record = await ok(manager,path,'POST',request);
      assert.deepEqual(await ok(manager,path,'POST',request),record);
      return record;
    };
    const client = await submitTwice('clients',{ name:'Cliente sem CPF', personType:'PF' });
    assert.equal((await ok(manager,'clients')).rows.length,1);
    await submitTwice('suppliers',{ name:'Fornecedor sem CNPJ', personType:'PJ' });
    const part = await submitTwice('parts',{ name:'Peça', code:'QA-1', price:1000 });
    const service = await submitTwice('services',{ clientId:client.id, date:day, description:'Revisão', labor:1000, items:[{ partId:part.id, quantity:1 }] });
    const receipt = await submitTwice('receipts',{ clientId:client.id, serviceId:service.id, date:day, amount:2000, method:'Pix' });
    assert.equal((await submitTwice('receipts/'+receipt.id+'/issue',{ version:receipt.version, confirmed:true })).status,'emitido');
    assert.equal((await ok(manager,'receipts')).rows.length,1);
  } finally { app.db.close(); }
});

test('nota externa e arquivos são atômicos e acessíveis com permissão fiscal', async () => {
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    const { client, other } = await personas(manager);
    const service = await ok(manager,'services','POST',{ clientId:other.id, date:day, description:'Teste', labor:0, items:[] });
    const note = { clientId:client.id, type:'NFS-e', number:'123', fiscalKey:'CHAVE-TESTE', date:day, amount:20000,
      files:[file('original.pdf',pdf),file('original.xml',xml),file('boleto.pdf',pdf,'Boleto')] };
    assert.equal((await fiscal('fiscal','POST',{ ...note, serviceId:service.id })).status,422);
    assert.equal((await fiscal('fiscal','POST',{ ...note, files:[file('original.pdf',pdf),file('falso.pdf',xml)] })).status,422);
    assert.equal((await fiscal('fiscal','POST',{ ...note, files:[file('dtd.xml',Buffer.from('<!DOCTYPE a><a/>'))] })).status,422);
    assert.equal((await fiscal('fiscal','POST',{ ...note, files:[file('estrutura.xml',Buffer.from('<nota><item></nota>'))] })).status,422);
    assert.equal((await ok(fiscal,'documents')).rows.length,0);
    assert.equal((await ok(fiscal,'fiscal')).rows.length,0);
    const fiscalRow = await ok(fiscal,'fiscal','POST',note);
    assert.equal(fiscalRow.date,day); assert.ok(fiscalRow.createdAt);
    assert.equal(fiscalRow.attachments.length,3);
    assert.equal((await ok(fiscal,'fiscal?q=123&clientId=' + client.id)).rows[0].id,fiscalRow.id);
    assert.equal((await ok(fiscal,'documents?clientId=' + client.id)).rows.length,3);
    assert.equal((await fiscal('fiscal','POST',note)).status,409);
    assert.equal((await ok(fiscal,'documents?clientId=' + client.id)).rows.length,3);
    assert.equal((await fiscal('clients')).status,403);
    assert.equal((await fiscal('services')).status,403);
    const url = 'documents/' + fiscalRow.attachments[0].id + '/download';
    assert.equal((await manager(url)).status,403);
    const downloaded = await fiscal(url);
    assert.equal(downloaded.status,200);
    assert.match(downloaded.headers['Content-Disposition'], /attachment/);
    assert.deepEqual(downloaded.body,pdf);
    await ok(fiscal,'clients/' + client.id + '/communication','POST',{ event:'documento disponibilizado', fiscalId:fiscalRow.id });
    assert.equal((await ok(fiscal,'fiscal/clients/' + client.id + '/communication')).rows.length,1);

    const attachmentOnly = { clientId:client.id, attachmentOnly:true };
    assert.equal((await fiscal('fiscal','POST',attachmentOnly)).body.field,'files');
    assert.equal((await manager('fiscal','POST',{ ...attachmentOnly, files:[file('nota-simples.pdf',pdf)] })).status,403);
    const simple = await ok(fiscal,'fiscal','POST',{ ...attachmentOnly, files:[file('nota-simples.pdf',pdf)] });
    assert.equal(simple.number,'');
    assert.equal(simple.fiscalKey,null);
    assert.equal(simple.status,'registrada');
    assert.equal((await ok(fiscal,'fiscal?q=nota-simples')).rows[0].id,simple.id);
    assert.deepEqual((await fiscal('documents/' + simple.attachments[0].id + '/download')).body,pdf);
    await ok(fiscal,'documents','POST',{ clientId:client.id, fiscalId:simple.id, files:[file('complemento.xml',xml)] });
    assert.equal((await ok(fiscal,'fiscal/' + simple.id)).attachments.length,2);
  } finally { app.db.close(); }
});

test('caixa protegido, abertura única e estorno idempotente', async () => {
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    assert.equal((await fiscal('cash')).status,403);
    assert.equal((await fiscal('users')).status,403);
    assert.equal((await manager('cash')).status,403);
    assert.equal(Object.hasOwn(await ok(manager,'dashboard'),'cash'),false);
    const startedAt = Date.now();
    const { cashUntil } = await ok(manager,'cash/unlock','POST',{ password:pass });
    assert.ok(cashUntil >= startedAt + 3_600_000 && cashUntil <= Date.now() + 3_600_000);
    assert.equal(Object.hasOwn(await ok(manager,'dashboard?cash=1'),'cash'),false);
    const opening = { amount:20000, date:day };
    await ok(manager,'cash/opening','POST',opening);
    await ok(manager,'cash/opening','POST',opening);
    assert.equal((await manager('cash/opening','POST',{ ...opening, amount:1 })).status,409);
    const credit = { amount:15000, kind:'entrada', date:day, description:'crédito', requestKey:randomUUID() };
    const [first, retry] = await Promise.all([ok(manager,'cash/entries','POST',credit),ok(manager,'cash/entries','POST',credit)]);
    assert.deepEqual(first,retry);
    const debit = await ok(manager,'cash/entries','POST',{ ...credit, amount:4000, kind:'saída', description:'débito', requestKey:randomUUID() });
    assert.equal((await ok(manager,'cash')).balance,31000);
    const reverse = { reason:'Correção teste', requestKey:randomUUID() };
    const reversal = await ok(manager,'cash/entries/' + debit.id + '/reverse','POST',reverse);
    assert.deepEqual(await ok(manager,'cash/entries/' + debit.id + '/reverse','POST',reverse),reversal);
    assert.equal((await manager('cash/entries/' + debit.id + '/reverse','POST',{ ...reverse, requestKey:randomUUID() })).status,409);
    assert.equal((await ok(manager,'cash')).balance,35000);
    assert.equal((await ok(manager,'cash/entries?kind=saída')).rows[0].reversedBy,reversal.id);
    app.db.prepare('UPDATE sessions SET cashUntil=?').run(Date.now()-1);
    assert.equal((await manager('cash')).body.field,'reauth');
    assert.equal(Object.hasOwn(await ok(manager,'dashboard'),'cash'),false);
  } finally { app.db.close(); }
});

test('convite de uso único, troca de senha, revogação e origem HTTP', async () => {
  const app = setup();
  try {
    const { manager } = await users(app);
    const created = await ok(manager,'users','POST',{ name:'Operador Teste', username:'operador', permissions:['clients.read'] });
    const cookie = await app.accept(created.token);
    assert.equal((await app.call('invite','POST',{ token:created.token,password:pass })).status,401);
    assert.equal((await app.call('login','POST',{username:'operador',password:pass},'',{origin:'https://outro.test'})).status,403);
    const updatedPass = randomUUID();
    const update = await app.as(cookie)('password','POST',{current:pass,password:updatedPass});
    assert.equal(update.status,200);
    assert.match(update.headers['Set-Cookie'], /HttpOnly; SameSite=Strict; Max-Age=\d+; Secure/);
    assert.equal((await app.as(cookie)('clients')).status,401);
    assert.equal((await app.call('login','POST',{ username:'operador',password:pass })).status,401);
    const login = await app.call('login','POST',{ username:'operador',password:updatedPass });
    assert.equal(login.status,200);
    const listed = (await ok(manager,'users')).rows.find(row => row.id === created.id);
    await ok(manager,'users/' + listed.id,'PUT',{ ...listed, active:false });
    assert.equal((await app.as(login.cookie)('clients')).status,401);
    assert.equal((await app.call('login','POST',{ username:'operador',password:updatedPass })).status,401);
  } finally { app.db.close(); }
});

test('backup por CLI resolve banco e anexos após restauração em arquivo novo', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wr-restore-'));
  try {
    const location = join(dir,'test.sqlite');
    const app = setup(location);
    const { manager, fiscal, fiscalCookie } = await users(app);
    const { client } = await personas(manager);
    const note = await ok(fiscal,'fiscal','POST',{ clientId:client.id, type:'Outro', number:'1', date:day, files:[file('original.pdf',pdf)] });
    const backup = join(dir,'backup.sqlite');
    const restored = join(dir,'restored.sqlite');
    const admin = (db, ...args) => execFileSync(process.execPath, ['server/admin.mjs',...args], { env:{ ...process.env,WR_DB:db } });
    admin(location,'backup',backup);
    app.db.close();
    admin(restored,'restore',backup);
    const recovered = setup(restored);
    const download = 'documents/' + note.attachments[0].id + '/download';
    assert.equal((await recovered.as(fiscalCookie)(download)).status,401);
    const session = await recovered.call('login','POST',{ username:'fiscal',password:pass });
    assert.equal(session.status,200);
    assert.deepEqual((await recovered.as(session.cookie)(download)).body,pdf);
    assert.equal((await ok(recovered.as(session.cookie),'fiscal/' + note.id)).clientId,client.id);
    recovered.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('administração delegada não permite assumir conta mais privilegiada', async () => {
  const app = setup();
  try {
    const { manager } = await users(app);
    const delegated = await ok(manager,'users','POST',{ name:'Delegado', username:'delegado', permissions:['users.read','users.write','clients.read'] });
    const delegate = app.as(await app.accept(delegated.token));
    const fiscal = (await ok(manager,'users?q=fiscal')).rows[0];
    assert.equal((await delegate('users/' + fiscal.id + '/reset','POST')).status,403);
    assert.equal((await delegate('users/' + fiscal.id,'PUT',{ ...fiscal, active:true, permissions:[] })).status,403);
    const operator = await ok(delegate,'users','POST',{ name:'Consulta', username:'consulta', permissions:['clients.read'] });
    assert.ok((await ok(delegate,'users/' + operator.id + '/reset','POST')).token);
  } finally { app.db.close(); }
});

test('convites vencidos e tentativas repetidas são recusados', async () => {
  const app = setup();
  try {
    const { token } = await app.provision('temporario', []);
    app.db.prepare('UPDATE invitations SET expires=?').run(Date.now()-1);
    assert.equal((await app.call('invite','POST',{ token, password:pass })).status,401);
    for (let attempt=0; attempt<8; attempt++) {
      assert.equal((await app.call('login','POST',{ username:'temporario', password:pass })).status,401);
    }
    assert.equal((await app.call('login','POST',{ username:'temporario', password:pass })).status,429);
  } finally { app.db.close(); }
});

test('ensaio do JSON legado preserva vínculos entre clientes, atendimentos e pagamentos sintéticos', async () => {
  const app = setup();
  try {
    const { manager } = await users(app);
    const contact = { phone:'11999990000', name:'Cliente de migração', model:'Modelo teste', plate:'ABC1D23', visits:1 };
    const source = JSON.parse(JSON.stringify({
      version: 2, clients: [contact], vehicles: [],
      completed: [{ id:'atendimento-legado', client:contact, amount:16000, serviceId:'avulso', serviceName:'Atendimento sintético',
        status:'Finalizado', arrivedAt: day + 'T12:00:00.000Z', completedAt:day + 'T13:00:00.000Z' }],
      transactions: [{ id:'movimento-legado', date:day, description:'Pagamento em dinheiro', type:'entrada', amount:16000,
        payment:'Dinheiro', vehicleId:'atendimento-legado', createdAt:day + 'T13:00:00.000Z' }]
    }));
    const clients = new Map();
    const services = new Map();
    for (const row of source.clients) {
      const saved = await ok(manager,'clients','POST',{ name:row.name, personType:'PF', phone:row.phone });
      clients.set(row.phone, saved.id);
    }
    for (const row of source.completed) {
      assert.ok(clients.has(row.client.phone));
      const saved = await ok(manager,'services','POST',{ clientId:clients.get(row.client.phone), date:row.arrivedAt.slice(0,10),
        description:row.serviceName, labor:row.amount, items:[] });
      const completed = await ok(manager,'services/' + saved.id + '/complete','POST',{ version:saved.version });
      services.set(row.id,completed.id);
    }
    await ok(manager,'cash/unlock','POST',{ password:pass });
    await ok(manager,'cash/opening','POST',{ amount:0, date:day });
    for (const row of source.transactions) {
      assert.ok(services.has(row.vehicleId));
      await ok(manager,'cash/entries','POST',{ kind:row.type, amount:row.amount, date:row.date, description:row.description,
        requestKey:randomUUID(), serviceId:services.get(row.vehicleId) });
    }
    const ledger = await ok(manager,'cash/entries');
    const history = await ok(manager,'clients/' + clients.get(contact.phone) + '/history');
    assert.equal(ledger.rows[0].serviceId, history.services[0].id);
    assert.equal(history.services[0].total, 16000);
    assert.deepEqual(app.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { app.db.close(); }
});

test('fechamentos diário e mensal respeitam o intervalo e preservam o saldo anterior', async () => {
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    const dayPath = 'cash/closing?mode=day&date=2026-12-02&details=1';
    assert.equal((await manager(dayPath)).status, 403);
    assert.equal((await fiscal(dayPath)).status, 403);
    await ok(manager, 'cash/unlock', 'POST', { password: pass });
    await ok(manager, 'cash/opening', 'POST', { amount: 20000, date: '2026-11-30' });
    for (const [date, kind, amount] of [
      ['2026-11-30','entrada',2000], ['2026-12-01','entrada',15000],
      ['2026-12-02','saída',4000], ['2027-01-01','saída',9000]
    ]) {
      await ok(manager, 'cash/entries', 'POST', { date, kind, amount, description: 'Movimento de teste', requestKey: randomUUID() });
    }
    const daily = await ok(manager, dayPath);
    assert.equal(daily.openingBalance, 37000);
    assert.equal(daily.balance, 33000);
    assert.equal(daily.rows.length, 1);
    const monthly = await ok(manager, 'cash/closing?mode=month&date=2026-12&details=1');
    assert.equal(monthly.from, '2026-12-01');
    assert.equal(monthly.to, '2026-12-31');
    assert.equal(monthly.openingBalance, 22000);
    assert.equal(monthly.credits, 15000);
    assert.equal(monthly.debits, 4000);
    assert.equal(monthly.balance, 33000);
    assert.deepEqual(monthly.rows.map(row => row.date), ['2026-12-01', '2026-12-02']);
    const opening = await ok(manager, 'cash/closing?mode=day&date=2026-11-30');
    assert.equal(opening.openingBalance, 0);
    assert.equal(opening.opened.amount, 20000);
    assert.equal(opening.balance, 22000);
    assert.equal((await manager('cash/closing?mode=month&date=2026-13')).status, 422);
  } finally { app.db.close(); }
});

test('backup JSON é reservado à conta gestora e restaura dados, itens e anexos', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wr-json-'));
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    assert.equal((await manager('cash/backup', 'POST')).status, 403);
    assert.equal((await fiscal('cash/backup', 'POST')).status, 403);
    await ok(manager, 'cash/unlock', 'POST', { password: pass });
    const onlyCash = await app.accept((await app.provision('caixista', ['cash.read'])).token);
    await ok(app.as(onlyCash), 'cash/unlock', 'POST', { password: pass });
    assert.equal((await app.as(onlyCash)('cash/backup', 'POST')).status, 403);
    const { client } = await personas(manager);
    const part = await ok(manager, 'parts', 'POST', { code: 'T1', name: 'Peça de teste', price: 100 });
    const service = await ok(manager, 'services', 'POST', { clientId: client.id, date: day, description: 'Serviço de teste',
      labor: 5000, items: [{partId:part.id, quantity:2}] });
    const note = await ok(fiscal, 'fiscal', 'POST', { clientId:client.id, serviceId:service.id, type:'Outro', number:'2',
      date:day, files:[file('prova.pdf',pdf)] });
    const receipt = await ok(manager, 'receipts', 'POST', { clientId: client.id, date: day, serviceId: service.id, amount: 2300, method: 'Pix' });
    await ok(manager, 'receipts/' + receipt.id + '/issue', 'POST', { version: receipt.version, confirmed: true });
    const downloaded = await manager('cash/backup', 'POST');
    assert.equal(downloaded.status, 200);
    assert.match(downloaded.headers['Content-Disposition'], /attachment; filename="wr-backup-.*\.json"/);
    const backup = downloaded.body;
    assert.equal(backup.records.documents[0].contents, pdf.toString('base64'));
    assert.equal(Object.hasOwn(backup.records, 'sessions'), false);
    assert.equal(Object.hasOwn(backup.records, 'invitations'), false);
    const fs = await import('node:fs');
    const source = join(dir, 'dados.json');
    fs.writeFileSync(source, JSON.stringify(backup));
    const location = join(dir, 'recuperado.sqlite');
    const restore = destination => execFileSync(process.execPath, ['server/admin.mjs','restore',source],
      { env:{ ...process.env, WR_DB:destination }, stdio:'pipe' });
    restore(location);
    const restored = setup(location);
    try {
      const managerLogin = await restored.call('login','POST',{ username:'gestor',password:pass });
      const fiscalLogin = await restored.call('login','POST',{ username:'fiscal',password:pass });
      assert.equal(managerLogin.status, 200);
      const detail = await ok(restored.as(managerLogin.cookie),'services/' + service.id);
      assert.equal(detail.items[0].subtotal, 200);
      const restoredReceipt = await ok(restored.as(managerLogin.cookie), 'receipts/' + receipt.id);
      assert.equal(restoredReceipt.status, 'emitido');
      assert.equal(restoredReceipt.amount, 2300);
      const original = await restored.as(fiscalLogin.cookie)('documents/' + note.attachments[0].id + '/download');
      assert.deepEqual(original.body, pdf);
    } finally { restored.db.close(); }
    backup.records.documents[0].contents = '';
    fs.writeFileSync(source, JSON.stringify(backup));
    const rejected = join(dir,'invalido.sqlite');
    assert.throws(() => restore(rejected));
    assert.equal(fs.existsSync(rejected), false);
  } finally {
    app.db.close();
    rmSync(dir, { recursive:true, force:true });
  }
});

test('recibo exige confirmação, mantém segunda via e registra cancelamento sem afetar o caixa', async () => {
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    const { client, other } = await personas(manager);
    const receipt = await ok(manager, 'receipts', 'POST', { clientId: client.id, date: day });
    const path = 'receipts/' + receipt.id;
    assert.equal(receipt.status, 'rascunho');
    assert.equal(receipt.snapshot, null);
    assert.equal((await fiscal(path)).status, 403);
    assert.equal((await manager(path + '/issue', 'POST', { version: receipt.version, confirmed: true })).status, 422);
    const service = await ok(manager, 'services', 'POST', { clientId: client.id, date: day, description:'Revisão', labor:16000, items:[] });
    await ok(manager, 'services/' + service.id + '/complete', 'POST', { version: service.version });
    assert.equal((await ok(manager, path)).status, 'rascunho');
    assert.equal((await manager(path, 'PUT', { ...receipt, clientId: other.id, serviceId: service.id })).status, 422);
    const saved = await ok(manager, path, 'PUT', { ...receipt, serviceId: service.id, amount: 6000, method: 'Pix' });
    assert.equal((await manager(path + '/issue', 'POST', { version: saved.version })).status, 422);
    assert.equal((await manager(path + '/issue', 'POST', { version: receipt.version, confirmed: true })).status, 409);
    const issued = await ok(manager, path + '/issue', 'POST', { version: saved.version, confirmed: true });
    assert.equal(issued.amount, 6000);
    assert.equal(issued.snapshot.client.taxId, client.taxId);
    assert.equal(issued.snapshot.service, 'Revisão');
    await ok(manager, 'clients/' + client.id, 'PUT', { ...client, name: 'Cliente alterado' });
    assert.equal((await ok(manager, path)).snapshot.client.name, client.name);
    assert.equal((await manager(path, 'PUT', { ...issued, amount: 1 })).status, 409);
    const history = await ok(manager, 'clients/' + client.id + '/history');
    assert.equal(history.receipts[0].id, receipt.id);
    const canceled = await ok(manager, path + '/cancel', 'POST', { version: issued.version, reason: 'Pagamento lançado em duplicidade' });
    assert.equal(canceled.status, 'cancelado');
    assert.equal(canceled.snapshot.client.name, client.name);
    const discard = await ok(manager, 'receipts', 'POST', { clientId: client.id, date: day });
    const discarded = await ok(manager, 'receipts/' + discard.id + '/cancel', 'POST', { version: discard.version });
    assert.equal(discarded.snapshot, null);
    await ok(manager, 'cash/unlock', 'POST', { password: pass });
    assert.equal((await ok(manager, 'cash/entries')).rows.length, 0);
  } finally { app.db.close(); }
});

test('rascunho fiscal pode ser retomado e documentos arquivados podem ser restaurados', async () => {
  const app = setup();
  try {
    const { manager, fiscal } = await users(app);
    const { client } = await personas(manager);
    const draft = await ok(fiscal, 'fiscal', 'POST', {
      clientId: client.id, type: 'NF-e', date: day, status: 'rascunho', files: [file('original.pdf', pdf)]
    });
    assert.equal((await ok(fiscal, 'fiscal')).rows.length, 0);
    assert.equal((await ok(fiscal, 'fiscal?status=rascunho')).rows[0].id, draft.id);
    assert.equal((await ok(fiscal, 'documents')).rows.length, 0);
    const path = 'fiscal/' + draft.id;
    assert.equal((await fiscal(path, 'PUT', { ...draft, status: 'registrada' })).status, 422);
    const saved = await ok(fiscal, path, 'PUT', { ...draft, status: 'registrada', number: '001' });
    assert.equal((await ok(fiscal, 'fiscal')).rows[0].id, draft.id);
    const doc = saved.attachments[0];
    const docPath = 'documents/' + doc.id;
    const changed = await ok(fiscal, docPath, 'PUT', { ...doc, category: 'Boleto' });
    assert.equal((await fiscal(docPath + '/archive', 'POST', { archived: true, version: doc.version })).status, 409);
    assert.equal((await manager(docPath + '/archive', 'POST', { archived: true, version: changed.version })).status, 403);
    await ok(fiscal, docPath + '/archive', 'POST', { archived: true, version: changed.version });
    assert.equal((await fiscal(docPath + '/download')).status, 404);
    assert.equal((await ok(fiscal,'documents')).rows.length, 0);
    const archived = (await ok(fiscal,'documents?archived=1')).rows[0];
    assert.equal(archived.id, doc.id);
    await ok(fiscal, docPath + '/archive', 'POST', { archived: false, version: archived.version });
    assert.deepEqual((await fiscal(docPath + '/download')).body, pdf);
    await ok(fiscal, path + '/archive', 'POST', { archived: true, version: saved.version });
    assert.equal((await ok(fiscal, 'fiscal')).rows.length, 0);
    const archivedNote = (await ok(fiscal, 'fiscal?archived=1')).rows[0];
    await ok(fiscal, path + '/archive', 'POST', { archived: false, version: archivedNote.version });
    assert.equal((await ok(fiscal, path)).attachments[0].id, doc.id);
  } finally { app.db.close(); }
});

test('serviço em rascunho aceita descrição pendente e permite retirar peças antes de concluir', async () => {
  const app = setup();
  try {
    const { manager } = await users(app);
    const { client } = await personas(manager);
    const part = await ok(manager, 'parts', 'POST', { name: 'Terminal', code: 'TER-1', price: 100 });
    const draft = await ok(manager, 'services', 'POST', { clientId: client.id, date: day, labor: 0, items: [{ partId: part.id, quantity: 2 }] });
    const path = 'services/' + draft.id;
    assert.equal((await manager(path + '/complete', 'POST', { version: draft.version })).status, 422);
    const updated = await ok(manager, path, 'PUT', { ...draft, description: 'Revisão elétrica', items: [] });
    assert.equal(updated.items.length, 0);
    assert.equal(updated.total, 0);
    assert.equal((await ok(manager, path + '/complete', 'POST', { version: updated.version })).status, 'concluído');
    const extra = await ok(manager, 'services', 'POST', { clientId: client.id, date: day, labor: 0, items: [] });
    assert.equal((await ok(manager, 'services/' + extra.id + '/cancel', 'POST', { discard: true, version: extra.version })).cancelReason, 'Rascunho descartado');
  } finally { app.db.close(); }
});

test('migração preserva notas e anexos de um banco da versão anterior', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wr-migration-'));
  const path = join(dir, 'old.sqlite');
  try {
    const old = new DatabaseSync(path);
    try {
      old.exec(readFileSync(new URL('../server/migrations/001.sql', import.meta.url), 'utf8'));
      old.exec("PRAGMA user_version=1; INSERT INTO clients(id,name,personType,phone,otherPhone,email,address,notes,createdAt,updatedAt) VALUES (1,'Cliente anterior','PF','','','','','','2026-12-09','2026-12-09');");
      old.exec("INSERT INTO fiscal(id,clientId,type,number,series,date,createdAt,updatedAt) VALUES (1,1,'NF-e','LEGADO','','2026-12-09','2026-12-09','2026-12-09');");
      old.prepare("INSERT INTO documents(clientId,fiscalId,category,filename,mime,size,contents,createdAt) VALUES (1,1,'Nota fiscal','anterior.pdf','application/pdf',?,?,'2026-12-09')").run(pdf.length, pdf);
    } finally { old.close(); }
    const db = openDatabase(path);
    try {
      const note = db.prepare('SELECT number,status,archived FROM fiscal WHERE id=1').get();
      assert.equal(note.number, 'LEGADO');
      assert.equal(note.status, 'registrada');
      assert.equal(note.archived, 0);
      const document = db.prepare('SELECT contents,archived FROM documents WHERE fiscalId=1').get();
      assert.deepEqual(Buffer.from(document.contents), pdf);
      assert.equal(document.archived, 0);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
