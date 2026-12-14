import { randomUUID } from 'node:crypto';
import { allow, has } from './auth.mjs';
import { audit, now, today } from './db.mjs';
import { bucketName } from './supabase.mjs';
import { withUploads } from './document-storage.mjs';
import { files, insertFile } from './fiscal.mjs';
import { withTransaction } from './persistence.mjs';
import { replayableWrite } from './request-replay.mjs';
import { activeEntity, insertServiceDraft } from './workshop.mjs';
import { check, found, id, number, page, pick, search, str, version } from './validation.mjs';

const statuses = {
  rascunho: ['enviado', 'cancelado'],
  enviado: ['rascunho', 'aprovado', 'cancelado'],
  aprovado: ['concluido', 'cancelado'],
  concluido: [],
  cancelado: []
};
const quoteSelect = `SELECT o.*, c.name AS clientName, v.placa, v.modelo FROM orcamentos o
  JOIN clients c ON c.id=o.cliente_id JOIN veiculos v ON v.id=o.veiculo_id`;
const pendingQuote = `o.status NOT IN ('cancelado','concluido') AND
  coalesce(o.resultado, CASE WHEN o.status='aprovado' THEN 'aprovado' ELSE 'pendente' END)='pendente'`;

export async function listVehicles(db, user, query) {
  allow(user, 'services.read');
  const client = id(query.get('clientId'), 'clientId');
  const { limit, offset } = page(query);
  const term = search(query);
  const rows = await db.prepare(`SELECT v.*,c.name AS clientName FROM veiculos v JOIN clients c ON c.id=v.cliente_id
    WHERE (? IS NULL OR v.cliente_id=?) AND (v.placa LIKE ? ESCAPE '\\' OR v.modelo LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')
    ORDER BY v.placa LIMIT ? OFFSET ?`).all(client, client, term, term, term, limit + 1, offset);
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}
export async function getVehicle(db, user, vehicleId) {
  allow(user, 'services.read');
  return found(await db.prepare(`SELECT v.*,c.name AS clientName FROM veiculos v JOIN clients c ON c.id=v.cliente_id WHERE v.id=?`).get(vehicleId));
}
export async function saveVehicle(db, user, vehicleId, body) {
  allow(user, 'services.write');
  const client = id(body.cliente_id, 'cliente_id', true);
  const plate = str(body.placa, 'placa', { required: true, max: 12 }).toUpperCase().replace(/[ -]/g, '');
  check(/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(plate), 'Informe uma placa brasileira válida.', 'placa');
  const values = [client, plate, str(body.modelo, 'modelo', { required: true, max: 80 }), str(body.marca, 'marca', { max: 80 }),
    number(body.ano, 'ano', { min: 1900, max: 2100, optional: true }), str(body.cor, 'cor', { max: 40 }), now()];
  return withTransaction(db, async () => {
    await activeEntity(db, 'clients', client, 'cliente_id');
    if (vehicleId) {
      const old = found(await db.prepare('SELECT * FROM veiculos WHERE id=?').get(vehicleId));
      version(old, body.version);
      if (client !== old.cliente_id) {
        check(!await db.prepare('SELECT id FROM orcamentos WHERE veiculo_id=? LIMIT 1').get(vehicleId),
          'O veículo já está vinculado a um orçamento.', 'cliente_id', 409);
      }
      await db.prepare('UPDATE veiculos SET cliente_id=?,placa=?,modelo=?,marca=?,ano=?,cor=?,updated_at=?,version=version+1 WHERE id=?')
        .run(...values, vehicleId);
    } else {
      vehicleId = randomUUID();
      await db.prepare('INSERT INTO veiculos(cliente_id,placa,modelo,marca,ano,cor,updated_at,created_at,id) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(...values, now(), vehicleId);
    }
    await audit(db, user.id, 'vehicles.save', vehicleId);
    return found(await db.prepare('SELECT * FROM veiculos WHERE id=?').get(vehicleId));
  });
}

function permitQuotes(user) {
  allow(user);
  check(has(user,'services.read') || has(user,'fiscal.read'), 'Acesso negado.', undefined, 403);
}
export async function pendingQuotes(db, user) {
  allow(user, 'services.read');
  const { count } = await db.prepare('SELECT count(*) AS count FROM orcamentos o WHERE ' + pendingQuote).get();
  const rows = await db.prepare(quoteSelect + ' WHERE ' + pendingQuote + ' ORDER BY o.updated_at DESC,o.numero DESC LIMIT 5').all();
  return { count, rows };
}
export async function queueQuote(db, user, quoteId, body) {
  allow(user, 'services.write');
  return withTransaction(db, async () => {
    const quote = found(await db.prepare(quoteSelect + ' WHERE o.id=?').get(quoteId));
    version(quote, body.version);
    check(await db.prepare('SELECT id FROM orcamentos o WHERE o.id=? AND ' + pendingQuote).get(quoteId),
      'Só um orçamento pendente pode entrar na fila.', undefined, 409);
    check(await db.prepare('SELECT id FROM orcamento_itens WHERE orcamento_id=? LIMIT 1').get(quoteId),
      'Inclua ao menos um item no orçamento antes de colocá-lo na fila.', 'items');
    await activeEntity(db, 'clients', quote.cliente_id, 'cliente_id');
    const reference = `Orçamento #${quote.numero} · ${quote.modelo} · ${quote.placa}`;
    const description = [reference, quote.descricao_problema].filter(Boolean).join('\n').slice(0, 3000).trimEnd();
    const time = now();
    const serviceId = await insertServiceDraft(db, user, {
      clientId: quote.cliente_id, serviceDate: today(), description, labor: 0, total: 0, time
    });
    await db.prepare(`UPDATE orcamentos SET status='concluido',resultado='aprovado',updated_by=?,updated_at=?,version=version+1 WHERE id=?`)
      .run(user.id, time, quoteId);
    await audit(db, user.id, 'quotes.queue', quoteId);
    await audit(db, user.id, 'services.save', serviceId);
    return { id: serviceId };
  });
}
export async function listQuotes(db, user, query) {
  permitQuotes(user);
  const { limit, offset } = page(query);
  const match = search(query);
  const rows = await db.prepare(`${quoteSelect}
    WHERE v.placa LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR CAST(o.numero AS TEXT) LIKE ? ESCAPE '\\'
    ORDER BY o.created_at DESC,o.numero DESC LIMIT ? OFFSET ?`).all(match, match, match, limit + 1, offset);
  const visible = rows.slice(0,limit);
  return { rows: has(user,'services.read') ? visible : visible.map(row => ({
    id:row.id, numero:row.numero, status:row.status, resultado:row.resultado, placa:row.placa, modelo:row.modelo, clientName:row.clientName
  })), more: rows.length > limit };
}
export async function getQuote(db, user, quoteId) {
  permitQuotes(user);
  const row = found(await db.prepare(quoteSelect + ' WHERE o.id=?').get(quoteId));
  const items = await db.prepare('SELECT * FROM orcamento_itens WHERE orcamento_id=? ORDER BY posicao').all(quoteId);
  const attachments = user.permissions.includes('fiscal.read') ?
    await db.prepare('SELECT id,filename,category,mime,size,pending_delete FROM documents WHERE orcamento_id=? AND (archived=0 OR pending_delete=1) ORDER BY id').all(quoteId) : [];
  if (!has(user, 'services.read')) return {id:row.id, numero:row.numero, status:row.status, placa:row.placa, modelo:row.modelo, clientName:row.clientName, attachments};
  return { ...row, items, attachments };
}
function quoteItems(value) {
  check(Array.isArray(value) && value.length <= 100, 'Informe até 100 itens.', 'items');
  return value.map((item, posicao) => {
    check(item && typeof item === 'object', 'Item inválido.', 'items');
    const tipo = pick(item.tipo, ['peca','servico'], 'items');
    const descricao = str(item.descricao, 'items', { required: true, max: 300 });
    const quantidade = number(item.quantidade, 'items', { min: 1, max: 1_000_000 });
    const valorUnitario = number(item.valor_unitario, 'items', { max: 100_000_000 });
    const subtotal = Math.round(quantidade * valorUnitario / 1000);
    return { tipo, descricao, quantidade, valorUnitario, subtotal, posicao };
  });
}
export async function saveQuote(db, user, quoteId, body) {
  allow(user, 'services.write');
  const client = id(body.cliente_id, 'cliente_id', true);
  const vehicle = str(body.veiculo_id, 'veiculo_id', { required: true, max: 36 });
  check(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(vehicle), 'Selecione um veículo válido.', 'veiculo_id');
  const notes = str(body.observacoes, 'observacoes', { max: 4000 });
  const items = quoteItems(body.items);
  const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0);
  const percentage = number(body.desconto_percentual, 'desconto', { max: 10000, optional: true });
  const discount = percentage == null
    ? number(body.desconto, 'desconto', { max: subtotal })
    : Number((BigInt(subtotal) * BigInt(percentage) + 5000n) / 10000n);
  return withTransaction(db, () => replayableWrite(db, user, 'quotes/' + (quoteId ?? 'new'), body, async () => {
    const old = quoteId ? found(await db.prepare('SELECT * FROM orcamentos WHERE id=?').get(quoteId)) : undefined;
    const status = pick(body.status ?? old?.status ?? 'rascunho', Object.keys(statuses), 'status');
    const result = body.resultado == null ? old?.resultado ?? null : pick(body.resultado, ['pendente','aprovado','negado'], 'resultado');
    const requireDetails = !['rascunho','cancelado'].includes(status);
    const description = str(body.descricao_problema, 'descricao_problema', { max: 4000, required: requireDetails });
    if (requireDetails || result === 'aprovado') check(items.length, 'Inclua ao menos um item para aprovar o orçamento.', 'items');
    await activeEntity(db, 'clients', client, 'cliente_id');
    check(await db.prepare('SELECT id FROM veiculos WHERE id=? AND cliente_id=?').get(vehicle, client), 'Selecione um veículo deste cliente.', 'veiculo_id');
    const values = [client, vehicle, status, result, description, discount, percentage, subtotal - discount, notes, user.id, now()];
    if (old) {
      version(old, body.version);
      check(statuses[old.status].includes(status) || (old.status === status && !['concluido','cancelado'].includes(status)),
        'A mudança de estado não é permitida.', 'status', 409);
      if (old.cliente_id !== client) {
        check(!await db.prepare('SELECT id FROM documents WHERE orcamento_id=? LIMIT 1').get(quoteId),
          'O orçamento já tem documentos vinculados ao cliente.', 'cliente_id', 409);
      }
      await db.prepare(`UPDATE orcamentos SET cliente_id=?,veiculo_id=?,status=?,resultado=?,descricao_problema=?,desconto=?,desconto_percentual=?,valor_total=?,
        observacoes=?,updated_by=?,updated_at=?,version=version+1 WHERE id=?`).run(...values, quoteId);
      await db.prepare('DELETE FROM orcamento_itens WHERE orcamento_id=?').run(quoteId);
    } else {
      check(status === 'rascunho', 'O orçamento começa em rascunho.', 'status');
      quoteId = randomUUID();
      const { numero } = await db.prepare('SELECT coalesce(max(numero),0)+1 AS numero FROM orcamentos').get();
      await db.prepare(`INSERT INTO orcamentos(cliente_id,veiculo_id,status,resultado,descricao_problema,desconto,desconto_percentual,valor_total,
        observacoes,updated_by,updated_at,id,numero,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(...values, quoteId, numero, user.id, now());
    }
    const statement = db.prepare(`INSERT INTO orcamento_itens(id,orcamento_id,tipo,descricao,quantidade,valor_unitario,subtotal,created_at,posicao)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const item of items) {
      await statement.run(randomUUID(), quoteId, item.tipo, item.descricao, item.quantidade, item.valorUnitario, item.subtotal, now(), item.posicao);
    }
    await audit(db, user.id, 'quotes.save', quoteId);
    return { id: quoteId };
  }));
}

export async function addQuoteDocuments(db, user, quoteId, body) {
  allow(user, 'fiscal.write');
  const uploads = files(body.files);
  check(uploads.length, 'Selecione ao menos um arquivo.', 'files');
  return withUploads(db, staged => replayableWrite(db, user, 'quote-documents/' + quoteId, body, async () => {
    const quote = found(await db.prepare('SELECT cliente_id FROM orcamentos WHERE id=?').get(quoteId));
    for (const item of uploads) await insertFile(db, item, quote.cliente_id, null, null, user, staged, quoteId);
    return { id: quoteId };
  }));
}

export async function deleteQuoteDocument(db, user, quoteId, documentId) {
  allow(user, 'fiscal.write');
  const current = await withTransaction(db, async () => {
    const row = await db.prepare('SELECT * FROM documents WHERE id=? AND orcamento_id=?').get(documentId, quoteId);
    if (!row) return null;
    check(!row.fiscalId && !await db.prepare('SELECT id FROM cash_entries WHERE documentId=? LIMIT 1').get(documentId),
      'Desvincule a nota ou o lançamento de caixa antes de excluir.', undefined, 409);
    await db.prepare('UPDATE documents SET archived=1,pending_delete=1,version=version+1 WHERE id=?').run(documentId);
    return row;
  });
  if (!current) return {};
  if (current.storagePath) {
    check(db.cloud, 'Armazenamento online indisponível.', undefined, 503);
    const result = await db.cloud.admin.storage.from(bucketName).remove([current.storagePath]);
    check(!result.error, 'O arquivo ainda está no armazenamento. Tente excluir novamente.', undefined, 502);
  }
  return withTransaction(db, async () => {
    const removed = await db.prepare('DELETE FROM documents WHERE id=? AND orcamento_id=? AND pending_delete=1').run(documentId, quoteId);
    if (removed.changes) await audit(db, user.id, 'documents.delete', documentId);
    return {};
  });
}
