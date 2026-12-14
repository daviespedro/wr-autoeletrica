import { once } from 'node:events';
import attachmentRequest from '../shared/attachment-request.json' with { type: 'json' };
import { addQuoteDocuments, deleteQuoteDocument, getQuote, getVehicle, listQuotes, listVehicles, pendingQuotes, queueQuote, saveQuote, saveVehicle } from './quotes.mjs';
import { exportBackup, streamBackup } from './backup.mjs';
import { permissionLabels, allow, has, currentUser, publicUser, login, loginSupabase, logout, unlock, cashPasswordStatus, setCashPassword, acceptInvite, changePassword, usersList, writeUser, resetUser } from './auth.mjs';
import { audit, now } from './db.mjs';
import { withConnection, withTransaction } from './persistence.mjs';
import { cashList, cashSummary, openCash, saveEntry, reverse, cashClosing, allowBackup } from './cash.mjs';
import { lists, getFiscal, saveFiscal, saveDocuments, download, fileLimit, getDocument, editDocument, archiveFiscalRecord } from './fiscal.mjs';
import { company, writeCompany, listCatalog, getCatalog, writeCatalog, archiveCatalog, options, servicesList, serviceStages, getService, saveService, serviceAction } from './workshop.mjs';
import { receiptsList, getReceipt, saveReceipt, receiptAction } from './receipts.mjs';
import { HttpError, check, found, id, page, pick } from './validation.mjs';

const success = data => ({ data });
const withCookie = cookie => ({ data: {}, headers: { 'Set-Cookie': cookie } });
const route = (method, pattern, run, max = 64 * 1024) => ({ method, pattern, run, max });
const target = params => id(params[1], 'id');
const uploadLimit = Math.ceil(fileLimit / 3) * 12 + 64 * 1024;
async function history(db, user, params, query) {
  allow(user, 'clients.read');
  const clientId = target(params);
  const client = (await getCatalog(db, user, 'clients', clientId));
  const filter = new URLSearchParams({ clientId: String(clientId), page: query.get('page') || '1', limit: '10' });
  const services = has(user, 'services.read') ? (await servicesList(db, user, filter)) : null;
  const receipts = has(user, 'services.read') ? (await receiptsList(db, user, filter)) : null;
  const notes = has(user, 'fiscal.read') ? (await lists(db, user, 'fiscal', filter)) : null;
  if (query.get('scope') === 'activities') {
    return { services: services?.rows ?? [], notes: notes?.rows ?? [], receipts: receipts?.rows ?? [],
      more: Boolean(services?.more || notes?.more || receipts?.more) };
  }
  const documents = has(user, 'fiscal.read') ? (await lists(db, user, 'documents', filter)) : null;
  const { offset } = page(filter);
  const events = has(user, 'communication.write') ?
    (await db.prepare('SELECT id,serviceId,fiscalId,event,createdAt FROM communication WHERE clientId=? ORDER BY id DESC LIMIT 11 OFFSET ?').all(clientId, offset)) : [];
  return { client, services: services?.rows ?? [], notes: notes?.rows ?? [], documents: documents?.rows ?? [], receipts: receipts?.rows ?? [], events: events.slice(0, 10),
    more: Boolean(services?.more || notes?.more || documents?.more || receipts?.more || events.length > 10) };
}
async function communication(db, user, clientId, body) {
  allow(user, 'communication.write');
  const type = pick(body.event, ['serviço concluído', 'documento disponibilizado', 'contato'], 'event');
  const client = found((await db.prepare('SELECT name,phone,otherPhone FROM clients WHERE id=?').get(clientId)));
  const phone = [client.phone, client.otherPhone].find(value => /^[1-9]{2}\d{8,9}$/.test(value));
  check(phone, 'O cliente precisa de um telefone válido.', 'phone');
  const serviceId = id(body.serviceId, 'serviceId');
  const fiscalId = id(body.fiscalId, 'fiscalId');
  if (type === 'contato') allow(user, 'clients.read');
  if (type === 'serviço concluído') {
    allow(user, 'services.read');
    check(!fiscalId && serviceId && (await db.prepare(`SELECT id FROM services WHERE id=? AND clientId=? AND status='concluído'`).get(serviceId, clientId)),
      'Selecione um serviço concluído deste cliente.', 'serviceId');
  } else if (type === 'documento disponibilizado') {
    allow(user, 'fiscal.read');
    check(!serviceId && fiscalId && (await db.prepare(`SELECT f.id FROM fiscal f
      WHERE f.id=? AND f.clientId=? AND f.archived=0 AND f.status='registrada'
      AND EXISTS (SELECT 1 FROM documents d WHERE d.fiscalId=f.id AND d.archived=0 AND d.category='Nota fiscal')`).get(fiscalId, clientId)),
      'Selecione uma nota deste cliente com um arquivo fiscal disponível.', 'fiscalId');
  } else {
    check(!serviceId && !fiscalId, 'Vínculo incompatível com a ação.', 'event');
  }
  const brand = (await company(db)).name;
  const message = type === 'contato' ? `Olá, ${client.name}! Aqui é da ${brand}.` :
    type === 'serviço concluído' ? `Olá, ${client.name}! Seu serviço na ${brand} foi concluído. Podemos combinar a retirada por aqui.` :
    `Olá, ${client.name}! A nota fiscal do seu atendimento na ${brand} está disponível. Pode pedir sua via por aqui.`;
  return (await withTransaction(db, async () => {
    const event = (await db.prepare('INSERT INTO communication(clientId,serviceId,fiscalId,actor,event,createdAt) VALUES (?,?,?,?,?,?)')
      .run(clientId, serviceId, fiscalId, user.id, type, now()));
    (await audit(db, user.id, 'communication.open', event.lastInsertRowid));
    return { url: 'https://wa.me/55' + phone + '?text=' + encodeURIComponent(message) };
  }));
}
async function dashboard(db, user) {
  allow(user);
  const latest = new URLSearchParams({ limit: '5' });
  const servicesAllowed = has(user, 'services.read');
  const board = servicesAllowed ? await withTransaction(db, async () => ({
    quote: await pendingQuotes(db, user), ...await serviceStages(db, user)
  })) : null;
  return {
    services: servicesAllowed ? (await servicesList(db, user, latest)).rows : [],
    notes: has(user, 'fiscal.read') ? (await lists(db, user, 'fiscal', latest)).rows : [],
    activeServices: board ? board.waiting.count + board.working.count : null,
    board
  };
}
const routes = [
  route('GET', /^health$/, async ({ db }) => {
    await db.prepare('SELECT 1 AS service').get();
    return success({ status: 'ok' });
  }),
  route('GET', /^session$/, async ({ db, user }) => success({ user: publicUser(user), authMode: db.cloud ? 'supabase' : 'local', company: { name: user ? (await company(db)).name : 'WR Autoelétrica e Mecânica' } })),
  route('POST', /^login\/supabase$/, async ({ db, body, ip, secure }) => withCookie(await loginSupabase(db, body, ip, secure))),
  route('POST', /^login$/, async ({ db, body, ip, secure }) => withCookie((await login(db, body, ip, secure)))),
  route('POST', /^logout$/, async ({ db, user, secure }) => withCookie((await logout(db, user, secure)))),
  route('POST', /^invite$/, async ({ db, body, ip, secure }) => withCookie((await acceptInvite(db, body, ip, secure)))),
  route('POST', /^password$/, async ({ db, user, body, secure }) => withCookie((await changePassword(db, user, body, secure)))),
  route('POST', /^cash\/unlock$/, async ({ db, user, body, cashDuration }) => success((await unlock(db, user, body, cashDuration)))),
  route('GET', /^cash\/password$/, async ({ db, user }) => success(await cashPasswordStatus(db, user))),
  route('PUT', /^cash\/password$/, async ({ db, user, body }) => success(await setCashPassword(db, user, body))),
  route('POST', /^cash\/lock$/, async ({ db, user }) => {
    allow(user, 'cash.read');
    (await db.prepare('UPDATE sessions SET cashUntil=0 WHERE token=?').run(user.token));
    return success({});
  }),
  route('GET', /^vehicles$/, async ({ db, user, query }) => success(await listVehicles(db, user, query))),
  route('GET', /^vehicles\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, async ({ db, user, params }) => success(await getVehicle(db, user, params[1]))),
  route('POST', /^vehicles$/, async ({ db, user, body }) => success(await saveVehicle(db, user, null, body))),
  route('PUT', /^vehicles\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, async ({ db, user, params, body }) => success(await saveVehicle(db, user, params[1], body))),
  route('GET', /^quotes$/, async ({ db, user, query }) => success(await listQuotes(db, user, query))),
  route('GET', /^quotes\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, async ({ db, user, params }) => success(await getQuote(db, user, params[1]))),
  route('POST', /^quotes$/, async ({ db, user, body }) => success(await saveQuote(db, user, null, body))),
  route('POST', /^quotes\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/queue$/, async ({ db, user, params, body }) => success(await queueQuote(db, user, params[1], body))),
  route('PUT', /^quotes\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, async ({ db, user, params, body }) => success(await saveQuote(db, user, params[1], body))),
  route('DELETE', /^quotes\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/documents\/(\d+)$/, async ({ db, user, params }) =>
    success(await deleteQuoteDocument(db, user, params[1], id(params[2], 'id')))),
  route('POST', /^quotes\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/documents$/, async ({ db, user, params, body }) => success(await addQuoteDocuments(db, user, params[1], body)), uploadLimit),
  route('GET', /^dashboard$/, async ({ db, user }) => success((await dashboard(db, user)))),
  route('GET', /^company$/, async ({ db, user }) => { allow(user, 'company.read'); return success((await company(db))); }),
  route('PUT', /^company$/, async ({ db, user, body }) => success((await writeCompany(db, user, body)))),
  route('GET', /^options$/, async ({ db, user, query }) => success((await options(db, user, query)))),
  route('GET', /^users$/, async ({ db, user, query }) => success({ ...(await usersList(db, user, query)), labels: permissionLabels })),
  route('POST', /^users$/, async ({ db, user, body }) => success((await writeUser(db, user, body)))),
  route('PUT', /^users\/(\d+)$/, async ({ db, user, params, body }) => success((await writeUser(db, user, body, target(params))))),
  route('POST', /^users\/(\d+)\/reset$/, async ({ db, user, params }) => success((await resetUser(db, user, target(params))))),
  route('GET', /^(clients|suppliers|parts)$/, async ({ db, user, params, query }) => success((await listCatalog(db, user, params[1], query)))),
  route('POST', /^(clients|suppliers|parts)$/, async ({ db, user, params, body }) => success((await writeCatalog(db, user, params[1], null, body)))),
  route('GET', /^(clients|suppliers|parts)\/(\d+)$/, async ({ db, user, params }) => success((await getCatalog(db, user, params[1], id(params[2], 'id'))))),
  route('PUT', /^(clients|suppliers|parts)\/(\d+)$/, async ({ db, user, params, body }) => success((await writeCatalog(db, user, params[1], id(params[2], 'id'), body)))),
  route('POST', /^(clients|suppliers|parts)\/(\d+)\/archive$/, async ({ db, user, params, body }) => success((await archiveCatalog(db, user, params[1], id(params[2], 'id'), body)))),
  route('GET', /^clients\/(\d+)\/history$/, async ({ db, user, params, query }) => success((await history(db, user, params, query)))),
  route('POST', /^clients\/(\d+)\/communication$/, async ({ db, user, params, body }) => success((await communication(db, user, target(params), body)))),
  route('GET', /^services$/, async ({ db, user, query }) => success((await servicesList(db, user, query)))),
  route('POST', /^services$/, async ({ db, user, body }) => success((await saveService(db, user, body)))),
  route('GET', /^services\/(\d+)$/, async ({ db, user, params }) => success((await getService(db, user, target(params))))),
  route('PUT', /^services\/(\d+)$/, async ({ db, user, params, body }) => success((await saveService(db, user, body, target(params))))),
  route('POST', /^services\/(\d+)\/(start|complete|close|cancel)$/, async ({ db, user, params, body }) =>
    success(await serviceAction(db, user, target(params), params[2], body))),
  route('GET', /^receipts$/, async ({ db, user, query }) => success((await receiptsList(db, user, query)))),
  route('POST', /^receipts$/, async ({ db, user, body }) => success((await saveReceipt(db, user, body)))),
  route('GET', /^receipts\/(\d+)$/, async ({ db, user, params }) => success((await getReceipt(db, user, target(params))))),
  route('PUT', /^receipts\/(\d+)$/, async ({ db, user, params, body }) => success((await saveReceipt(db, user, body, target(params))))),
  route('POST', /^receipts\/(\d+)\/(issue|cancel)$/, async ({ db, user, params, body }) => success((await receiptAction(db, user, target(params), params[2], body)))),
  route('GET', /^documents\/(\d+)$/, async ({ db, user, params }) => success((await getDocument(db, user, target(params))))),
  route('PUT', /^documents\/(\d+)$/, async ({ db, user, params, body }) => success((await editDocument(db, user, target(params), body)))),
  route('POST', /^(fiscal|documents)\/(\d+)\/archive$/, async ({ db, user, params, body }) =>
    success((await archiveFiscalRecord(db, user, params[1], id(params[2], 'id'), body)))),
  route('GET', /^(fiscal|documents)$/, async ({ db, user, params, query }) => success((await lists(db, user, params[1], query)))),
  route('GET', /^fiscal\/clients\/(\d+)\/communication$/, async ({ db, user, params, query }) => {
    allow(user, 'fiscal.read');
    const { limit, offset } = page(query);
    const rows = (await db.prepare('SELECT id,createdAt FROM communication WHERE clientId=? AND fiscalId IS NOT NULL ORDER BY id DESC LIMIT ? OFFSET ?').all(target(params), limit + 1, offset));
    return success({ rows: rows.slice(0, limit), more: rows.length > limit });
  }),
  route('GET', /^fiscal\/(\d+)$/, async ({ db, user, params }) => success((await getFiscal(db, user, target(params))))),
  route('POST', /^fiscal$/, async ({ db, user, body }) => success(await saveFiscal(db, user, body)), uploadLimit),
  route('PUT', /^fiscal\/(\d+)$/, async ({ db, user, params, body }) => success(await saveFiscal(db, user, body, target(params))), uploadLimit),
  route('POST', /^documents$/, async ({ db, user, body }) => success(await saveDocuments(db, user, body)), uploadLimit),
  route('GET', /^documents\/(\d+)\/download$/, async ({ db, user, params, query }) => {
    const file = (await download(db, user, target(params)));
    const filename = encodeURIComponent(file.filename).replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16));
    const inline = query.get('view') === 'inline' && file.mime === 'application/pdf';
    return { bytes: file.contents, headers: {
      'Content-Type': file.mime, 'Content-Length': file.size,
      'Content-Security-Policy': inline ? "frame-ancestors 'none'" : "sandbox; default-src 'none'",
      'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + filename
    } };
  }),
  route('GET', /^cash\/closing$/, async ({ db, user, query }) => success((await cashClosing(db, user, query)))),
  route('POST', /^cash\/backup$/, async ({ db, user, canStream }) => {
    allowBackup(user);
    const exportedAt = now();
    const stamp = exportedAt.slice(0, 19).replace(/:/g, '-');
    const headers = { 'Content-Disposition': `attachment; filename="wr-backup-${stamp}.json"` };
    if (db.cloud && canStream) return { headers, stream: write => streamBackup(db, user, exportedAt, write) };
    return { headers, data: await exportBackup(db, user) };
  }),
  route('GET', /^cash$/, async ({ db, user }) => success((await cashSummary(db, user)))),
  route('GET', /^cash\/entries$/, async ({ db, user, query }) => success((await cashList(db, user, query)))),
  route('POST', /^cash\/opening$/, async ({ db, user, body }) => success((await openCash(db, user, body)))),
  route('POST', /^cash\/entries$/, async ({ db, user, body }) => success((await saveEntry(db, user, body)))),
  route('POST', /^cash\/entries\/(\d+)\/reverse$/, async ({ db, user, params, body }) => success((await reverse(db, user, target(params), body))))
];

async function jsonBody(req, max) {
  check(req.headers['content-type']?.split(';')[0].toLowerCase() === 'application/json', 'Envie dados em JSON.', undefined, 415);
  check(!(Number(req.headers['content-length']) > max), 'O envio excede o limite permitido.', 'files', 413);
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    check(size <= max, 'O envio excede o limite permitido.', 'files', 413);
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'JSON inválido.'); }
  check(body && typeof body === 'object' && !Array.isArray(body), 'Envie um objeto JSON.', undefined, 400);
  return body;
}
export function createApi(db, { publicOrigin, cashDuration = 60 * 60 * 1000 } = {}) {
  return async (req, res, url) => {
    const standard = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    try {
      const path = url.pathname.slice(5);
      const selected = routes.find(candidate => candidate.method === req.method && candidate.pattern.test(path));
      check(selected, 'Rota não encontrada.', undefined, 404);
      const origin = publicOrigin ?? `http://${req.headers.host}`;
      const secure = origin.startsWith('https://');
      let body;
      if (req.method !== 'GET') {
        check(!req.headers.origin || req.headers.origin === origin, 'Origem não autorizada.', undefined, 403);
        check(req.headers['sec-fetch-site'] !== 'cross-site', 'Origem não autorizada.', undefined, 403);
        if (!['login', 'logout', 'invite', 'login/supabase'].includes(path)) {
          await withConnection(db, async connection => allow(await currentUser(connection, req.headers.cookie), selected.max === uploadLimit ? 'fiscal.write' : undefined));
        }
        body = await jsonBody(req, db.cloud && selected.max === uploadLimit ? attachmentRequest.maxBytes : selected.max);
      }
      await withConnection(db, async connection => {
        const user = await currentUser(connection, req.headers.cookie);
        const response = await selected.run({ db: connection, user, body, params: path.match(selected.pattern), query: url.searchParams,
          ip: req.socket.remoteAddress || '', secure, cashDuration, canStream: typeof res.write === 'function' });
        const headers = { ...standard, 'Content-Type': 'application/json; charset=utf-8', ...response.headers };
        if (response.stream) {
          const abort = new AbortController();
          const close = () => abort.abort();
          res.on('close', close);
          try {
            res.writeHead(200, headers);
            await response.stream(async chunk => {
              if (abort.signal.aborted) throw new Error('Download encerrado.');
              if (!res.write(chunk)) await once(res, 'drain', { signal: abort.signal });
            });
            res.end();
          } finally {
            res.off('close', close);
          }
        } else {
          res.writeHead(200, headers);
          res.end(response.bytes ?? JSON.stringify(response.data));
        }
      });
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      let status = error instanceof HttpError ? error.status : 500;
      let message = status === 500 ? 'Falha interna. Tente novamente.' : error.message;
      let field = error.field;
      if ((error.code === 'ERR_SQLITE_ERROR' && error.errcode === 2067) || error.code === '23505') {
        status = 409;
        message = 'Já existe um registro com esse identificador.';
        field = error.message.match(/UNIQUE constraint failed: \w+\.(\w+)/)?.[1];
      }
      if ((error.code === 'ERR_SQLITE_ERROR' && error.errcode === 787) || error.code === '23503') {
        status = 409;
        message = 'Uma referência existente impede essa alteração.';
      }
      if (status === 500) console.error('Falha interna da API', error.code ?? error.name);
      res.writeHead(status, { ...standard, 'Content-Type': 'application/json; charset=utf-8', ...(status === 413 ? { Connection: 'close' } : {}) });
      res.end(JSON.stringify({ message, field }));
    }
  };
}
