import { SaxesParser } from 'saxes';
import { allow } from './auth.mjs';
import { audit, now, today } from './db.mjs';
import { decodeAttachment, documentBytes, storeDocument, withUploads } from './document-storage.mjs';
import { withTransaction } from './persistence.mjs';
import { replayableWrite } from './request-replay.mjs';
import { queueWhatsApp, whatsAppStatus } from './whatsapp.mjs';
import { activeEntity, period } from './workshop.mjs';
import { check, date, found, id, number, page, pick, search, str, version } from './validation.mjs';

export const fileLimit = 5 * 1024 * 1024;
const fiscalSelect = 'SELECT f.*, c.name AS clientName FROM fiscal f JOIN clients c ON c.id=f.clientId';
const documentSelect = `SELECT d.id,d.clientId,d.serviceId,d.fiscalId,d.category,d.filename,d.mime,d.size,d.createdAt,d.archived,d.version,
  c.name AS clientName FROM documents d JOIN clients c ON c.id=d.clientId`;

export async function lists(db, user, type, query) {
  allow(user, 'fiscal.read');
  const clientId = id(query.get('clientId'), 'clientId');
  const { limit, offset } = page(query);
  const term = search(query);
  const archived = Number(query.get('archived') === '1');
  const status = type === 'fiscal' ? pick(query.get('status') || 'registrada', ['registrada','rascunho'], 'status') : null;
  const rows = type === 'fiscal' ? (await db.prepare(`${fiscalSelect}
    WHERE f.archived=? AND f.status=? AND f.date BETWEEN ? AND ? AND (? IS NULL OR f.clientId=?)
    AND (c.name LIKE ? ESCAPE '\\' OR f.number LIKE ? ESCAPE '\\' OR f.fiscalKey LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM documents d WHERE d.fiscalId=f.id AND d.archived=0 AND d.filename LIKE ? ESCAPE '\\'))
    ORDER BY f.date DESC,f.id DESC LIMIT ? OFFSET ?`).all(archived, status, ...period(query), clientId, clientId, term, term, term, term, limit + 1, offset)) :
    (await db.prepare(`${documentSelect}
      WHERE d.archived=? AND NOT EXISTS (SELECT 1 FROM fiscal f WHERE f.id=d.fiscalId AND f.status='rascunho')
      AND local_date(d.createdAt) BETWEEN ? AND ? AND (? IS NULL OR d.clientId=?)
      AND (c.name LIKE ? ESCAPE '\\' OR d.filename LIKE ? ESCAPE '\\')
      ORDER BY d.id DESC LIMIT ? OFFSET ?`).all(archived, ...period(query), clientId, clientId, term, term, limit + 1, offset));
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}
async function record(db, target) {
  const row = found((await db.prepare(fiscalSelect + ' WHERE f.id=?').get(target)));
  return { ...row, attachments: (await db.prepare(documentSelect + ' WHERE d.fiscalId=? ORDER BY d.id').all(target)) };
}
export async function getFiscal(db, user, target) {
  allow(user, 'fiscal.read');
  return { ...(await record(db, target)), whatsappStatus: await whatsAppStatus(db, 'fiscal', target) };
}
const hasInvoice = note => note.status === 'registrada' &&
  note.attachments.some(item => !item.archived && item.category === 'Nota fiscal');
export function files(input) {
  check(Array.isArray(input) && input.length <= 3, 'Envie até três arquivos por operação.', 'files');
  return input.map(item => {
    const filename = str(item?.name, 'files', { required: true, max: 180 });
    check(!/[\x00-\x1f/\\]/.test(filename), 'Nome de arquivo inválido.', 'files');
    const category = pick(item.category, ['Nota fiscal', 'Boleto', 'Outro'], 'files');
    const base64 = item.data;
    check(typeof base64 === 'string' && base64.length <= Math.ceil(fileLimit / 3) * 4 && base64.length % 4 === 0,
      'Cada arquivo deve ter até 5 MB.', 'files');
    const packed = Buffer.from(base64, 'base64');
    check(packed.length > 0 && packed.length <= fileLimit && packed.toString('base64') === base64, 'Arquivo inválido.', 'files');
    const encoding = pick(item.encoding ?? 'identity', ['gzip','identity'], 'files');
    let contents;
    try { contents = decodeAttachment(packed, encoding, fileLimit); }
    catch { check(false, 'Anexo compactado inválido ou acima de 5 MB.', 'files'); }
    check(contents.length > 0 && contents.length <= fileLimit, 'Arquivo vazio ou acima de 5 MB.', 'files');
    const ext = filename.split('.').at(-1).toLowerCase();
    let mime;
    if (ext === 'pdf') {
      check(contents.length <= 2 * 1024 * 1024, 'PDF acima de 2 MB.', 'files');
      check(/^%PDF-\d\.\d[\r\n]/.test(contents.subarray(0, 16).toString('latin1')) &&
        /%%EOF\s*$/.test(contents.subarray(-1024).toString('latin1')), 'O conteúdo não corresponde a um PDF.', 'files');
      mime = 'application/pdf';
    } else if (ext === 'xml') {
      let xml;
      try { xml = new TextDecoder('utf-8', { fatal: true }).decode(contents); }
      catch { check(false, 'Envie o XML em UTF-8.', 'files'); }
      try {
        const parser = new SaxesParser({ xmlns: true });
        parser.on('doctype', () => { throw new Error('DTD'); });
        parser.on('processinginstruction', ({ target }) => {
          if (target.toLowerCase() === 'xml-stylesheet') throw new Error('Folha de estilos externa');
        });
        parser.write(xml).close();
      } catch {
        check(false, 'Envie um XML bem-formado em UTF-8 e sem DTD ou folha de estilos externa.', 'files');
      }
      mime = 'application/xml';
    } else {
      const format = contents.subarray(0, 12);
      if (['jpg','jpeg'].includes(ext) && format.subarray(0, 3).toString('hex') === 'ffd8ff') mime = 'image/jpeg';
      if (ext === 'png' && format.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') mime = 'image/png';
      if (ext === 'webp' && format.subarray(0, 4).toString() === 'RIFF' && format.subarray(8, 12).toString() === 'WEBP') mime = 'image/webp';
      check(mime && contents.length <= 256 * 1024, 'A imagem deve ser um JPG, PNG ou WebP válido de até 250 KB.', 'files');
    }
    return { filename, category, contents, mime, packed, encoding };
  });
}
async function validateService(db, serviceId, clientId) {
  if (!serviceId) return;
  const service = found((await db.prepare('SELECT clientId FROM services WHERE id=?').get(serviceId)));
  check(service.clientId === clientId, 'O serviço selecionado pertence a outro cliente.', 'serviceId');
}
export async function insertFile(db, item, clientId, serviceId, fiscalId, user, staged, quoteId = null) {
  const values = [clientId, serviceId, fiscalId, item.category, item.filename, item.mime, item.contents.length];
  const columnList = 'clientId,serviceId,fiscalId,category,filename,mime,size,actor,createdAt,orcamento_id,contents';
  const base = [...values, user.id, now(), quoteId];
  let result;
  if (db.cloud) {
    const stored = await storeDocument(db, item, quoteId || (fiscalId ? 'nota-' + fiscalId : 'cliente-' + clientId), staged);
    result = await db.prepare(`INSERT INTO documents(${columnList},storagePath,encoding,storageBytes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...base, null, stored.path, stored.encoding, stored.storageBytes);
  } else {
    result = await db.prepare(`INSERT INTO documents(${columnList}) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(...base, item.contents);
  }
  await audit(db, user.id, 'documents.create', result.lastInsertRowid);
  return Number(result.lastInsertRowid);
}
export async function saveFiscal(db, user, body, target) {
  allow(user, 'fiscal.write');
  const attachmentOnly = !target && body.attachmentOnly === true;
  const clientId = id(body.clientId, 'clientId', true);
  const serviceId = id(body.serviceId, 'serviceId');
  const type = attachmentOnly ? 'Outro' : pick(body.type, ['NF-e', 'NFS-e', 'NFC-e', 'Outro'], 'type');
  const status = attachmentOnly ? 'registrada' : pick(body.status ?? 'registrada', ['rascunho','registrada'], 'status');
  const ref = str(body.number, 'number', { required: !attachmentOnly && status === 'registrada', max: 70 });
  const series = str(body.series, 'series', { max: 40 });
  const key = str(body.fiscalKey, 'fiscalKey', { max: 100 }).replace(/\s/g, '').toUpperCase() || null;
  const issued = attachmentOnly ? today() : date(body.date);
  const amount = number(body.amount, 'amount', { optional: true });
  const uploads = files(body.files ?? []);
  if (attachmentOnly) check(uploads.length > 0, 'Selecione ao menos um arquivo.', 'files');
  return withUploads(db, staged => replayableWrite(db, user, 'fiscal/' + (target ?? 'new'), body, async () => {
    let alreadyAvailable = false;
    if (target) {
      const current = (await record(db, target));
      alreadyAvailable = hasInvoice(current);
      version(current, body.version);
      check(!current.archived, 'Reative a nota antes de editar.', undefined, 409);
      check(current.status !== 'registrada' || status === 'registrada', 'A nota já está registrada.', undefined, 409);
      if (current.clientId !== clientId) {
        check(current.status === 'rascunho' && current.attachments.length === 0,
          'Só é possível trocar o cliente de um rascunho sem anexos.', 'clientId', 409);
        (await activeEntity(db, 'clients', clientId, 'clientId'));
      }
      check(current.serviceId === serviceId || current.attachments.every(item => !item.serviceId || item.serviceId === serviceId),
        'O vínculo atual é utilizado pelos anexos da nota.', 'serviceId', 409);
    } else {
      (await activeEntity(db, 'clients', clientId, 'clientId'));
    }
    (await validateService(db, serviceId, clientId));
    const values = [clientId, serviceId, type, ref, series, key, issued, amount, now(), user.id, status];
    if (target) {
      (await db.prepare(`UPDATE fiscal SET clientId=?,serviceId=?,type=?,number=?,series=?,fiscalKey=?,date=?,amount=?,updatedAt=?,actor=?,status=?,version=version+1 WHERE id=?`)
        .run(...values, target));
    } else {
      target = Number((await db.prepare(`INSERT INTO fiscal(clientId,serviceId,type,number,series,fiscalKey,date,amount,updatedAt,actor,status,createdAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(...values, now())).lastInsertRowid);
    }
    for (const item of uploads) (await insertFile(db, item, clientId, serviceId, target, user, staged));
    if (status === 'registrada' && !alreadyAvailable) await queueWhatsApp(db, 'fiscal', target);
    (await audit(db, user.id, 'fiscal.save', target));
    return (await record(db, target));
  }));
}
export async function saveDocuments(db, user, body) {
  allow(user, 'fiscal.write');
  const clientId = id(body.clientId, 'clientId', true);
  const serviceId = id(body.serviceId, 'serviceId');
  const fiscalId = id(body.fiscalId, 'fiscalId');
  const uploads = files(body.files);
  check(uploads.length, 'Selecione ao menos um arquivo.', 'files');
  return withUploads(db, staged => replayableWrite(db, user, 'documents', body, async () => {
    let alreadyAvailable = false;
    if (fiscalId) {
      const note = (await record(db, fiscalId));
      alreadyAvailable = hasInvoice(note);
      check(!note.archived && note.status === 'registrada' && note.clientId === clientId && (!serviceId || !note.serviceId || note.serviceId === serviceId),
        'A nota selecionada não corresponde aos vínculos informados.', 'fiscalId');
    } else {
      (await activeEntity(db, 'clients', clientId, 'clientId'));
    }
    (await validateService(db, serviceId, clientId));
    const ids = [];
    for (const item of uploads) ids.push(await insertFile(db, item, clientId, serviceId, fiscalId, user, staged));
    if (fiscalId && !alreadyAvailable && uploads.some(item => item.category === 'Nota fiscal')) await queueWhatsApp(db, 'fiscal', fiscalId);
    return { ids };
  }));
}
export async function download(db, user, target) {
  allow(user, 'fiscal.read');
  const row = found((await db.prepare('SELECT * FROM documents WHERE id=? AND archived=0').get(target)));
  (await audit(db, user.id, 'documents.download', target));
  return { ...row, contents: await documentBytes(db, row) };
}

export async function getDocument(db, user, target) {
  allow(user, 'fiscal.read');
  return found((await db.prepare(documentSelect + ' WHERE d.id=?').get(target)));
}
export async function editDocument(db, user, target, body) {
  allow(user, 'fiscal.write');
  const category = pick(body.category, ['Nota fiscal','Boleto','Outro'], 'category');
  const serviceId = id(body.serviceId, 'serviceId');
  const fiscalId = id(body.fiscalId, 'fiscalId');
  return (await withTransaction(db, async () => {
    const row = found((await db.prepare(documentSelect + ' WHERE d.id=?').get(target)));
    version(row, body.version);
    check(!row.archived, 'Reative o documento antes de editar.', undefined, 409);
    const note = fiscalId ? found((await db.prepare('SELECT * FROM fiscal WHERE id=?').get(fiscalId))) : null;
    check(!note || (note.clientId === row.clientId && (note.id === row.fiscalId || (!note.archived && note.status === 'registrada'))
      && (!serviceId || !note.serviceId || note.serviceId === serviceId)), 'A nota selecionada não corresponde aos vínculos.', 'fiscalId');
    if (serviceId !== row.serviceId) {
      (await validateService(db, serviceId, row.clientId));
      check(!serviceId || !(await db.prepare('SELECT id FROM cash_entries WHERE documentId=? AND serviceId IS NOT NULL AND serviceId<>?').get(target, serviceId)),
        'O documento já está vinculado a uma movimentação de outro serviço.', 'serviceId', 409);
    }
    (await db.prepare('UPDATE documents SET category=?,serviceId=?,fiscalId=?,version=version+1 WHERE id=?').run(category, serviceId, fiscalId, target));
    (await audit(db, user.id, 'documents.edit', target));
    return found((await db.prepare(documentSelect + ' WHERE d.id=?').get(target)));
  }));
}
export async function archiveFiscalRecord(db, user, table, target, body) {
  allow(user, 'fiscal.write');
  const archived = pick(body.archived, [true, false], 'archived');
  return (await withTransaction(db, async () => {
    const row = found(await db.prepare(`SELECT version${table === 'documents' ? ',pending_delete' : ''} FROM ${table} WHERE id=?`).get(target));
    check(!row.pending_delete, 'A exclusão do anexo está em andamento.', undefined, 409);
    version(row, body.version);
    (await db.prepare(`UPDATE ${table} SET archived=?,version=version+1 WHERE id=?`).run(Number(archived), target));
    (await audit(db, user.id, table + (archived ? '.archive' : '.restore'), target));
    return {};
  }));
}
