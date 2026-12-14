import { allow, has } from './auth.mjs';
import { creditedServiceAmount, creditService } from './cash.mjs';
import { audit, now } from './db.mjs';
import { withTransaction } from './persistence.mjs';
import { replayableWrite } from './request-replay.mjs';
import { check, date, email, found, id, number, page, period, phone, pick, search, str, taxId, version } from './validation.mjs';

const tables = ['clients', 'suppliers', 'parts'];
const personFields = ['name', 'personType', 'taxId', 'phone', 'otherPhone', 'email', 'address', 'notes'];
const partFields = ['code', 'name', 'description', 'price', 'cost', 'supplierId'];
const timestampFields = ['updatedAt', 'actor'];

export const company = async db => (await db.prepare('SELECT * FROM company WHERE id=1').get());

export async function writeCompany(db, user, body) {
  allow(user, 'company.write');
  const fields = [
    str(body.name, 'name', { required: true }), taxId(body.taxId, 'PJ', true),
    str(body.address, 'address', { max: 500 }), phone(body.phone), email(body.email)
  ];
  return (await withTransaction(db, async () => {
    version((await company(db)), body.version);
    (await db.prepare('UPDATE company SET name=?,taxId=?,address=?,phone=?,email=?,version=version+1 WHERE id=1').run(...fields));
    (await audit(db, user.id, 'company.update', 1));
    return (await company(db));
  }));
}
async function entity(db, table, value) {
  return found((await db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(value)));
}
export async function activeEntity(db, table, value, field) {
  if (value === null) return null;
  const row = (await entity(db, table, value));
  check(!row.archived, 'Selecione um registro ativo.', field, 409);
  return row;
}
export async function listCatalog(db, user, table, query) {
  pick(table, tables, 'table');
  allow(user, `${table}.read`);
  const { limit, offset } = page(query);
  const term = search(query);
  const identifiers = table === 'parts' ? 'code' : "coalesce(taxId,'') || ' ' || phone || ' ' || otherPhone";
  const cleaned = (query.get('q') ?? '').replace(/[.\/()\s-]/g, '');
  const document = /^[a-z0-9]+$/i.test(cleaned) ? '%' + cleaned + '%' : term;
  const rows = (await db.prepare(`SELECT * FROM ${table} WHERE archived=? AND
    (name LIKE ? ESCAPE '\\' OR ${identifiers} LIKE ? ESCAPE '\\') ORDER BY name COLLATE NOCASE,id LIMIT ? OFFSET ?`)
    .all(Number(query.get('archived') === '1'), term, table === 'parts' ? term : document, limit + 1, offset));
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}
export async function getCatalog(db, user, table, target) {
  pick(table, tables, 'table');
  allow(user, `${table}.read`);
  return (await entity(db, table, target));
}
export async function writeCatalog(db, user, table, target, body) {
  pick(table, tables, 'table');
  allow(user, `${table}.write`);
  const name = str(body.name, 'name', { required: true });
  return withTransaction(db, () => replayableWrite(db, user, table + '/' + (target ?? 'new'), body, async () => {
    const previous = target ? (await entity(db, table, target)) : null;
    if (previous) {
      version(previous, body.version);
      check(!previous.archived, 'Reative o cadastro antes de editar.', undefined, 409);
    }
    let values;
    if (table === 'parts') {
      const supplierId = id(body.supplierId, 'supplierId');
      if (supplierId !== previous?.supplierId) (await activeEntity(db, 'suppliers', supplierId, 'supplierId'));
      values = [
        str(body.code, 'code', { required: true, max: 60 }), name, str(body.description, 'description', { max: 2000 }),
        number(body.price, 'price'), number(body.cost, 'cost', { optional: true }), supplierId
      ];
    } else {
      const kind = pick(body.personType, ['PF', 'PJ'], 'personType');
      values = [
        name, kind, taxId(body.taxId, kind), phone(body.phone), phone(body.otherPhone, 'otherPhone'), email(body.email),
        str(body.address, 'address', { max: 500 }), str(body.notes, 'notes', { max: 2000 })
      ];
    }
    const fields = [...(table === 'parts' ? partFields : personFields), ...timestampFields];
    const args = [...values, now(), user.id];
    if (target) {
      (await db.prepare(`UPDATE ${table} SET ${fields.map(field => field + '=?').join(',')},version=version+1 WHERE id=?`).run(...args, target));
    } else {
      const keys = [...fields, 'createdAt'];
      target = Number((await db.prepare(`INSERT INTO ${table}(${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...args, now())).lastInsertRowid);
    }
    (await audit(db, user.id, table + '.save', target));
    return (await entity(db, table, target));
  }));
}
export async function archiveCatalog(db, user, table, target, body) {
  pick(table, tables, 'table');
  allow(user, `${table}.write`);
  return (await withTransaction(db, async () => {
    const old = (await entity(db, table, target));
    version(old, body.version);
    const archived = pick(body.archived, [true, false], 'archived');
    (await db.prepare(`UPDATE ${table} SET archived=?,updatedAt=?,actor=?,version=version+1 WHERE id=?`).run(Number(archived), now(), user.id, target));
    (await audit(db, user.id, archived ? table + '.archive' : table + '.restore', target));
    return (await entity(db, table, target));
  }));
}
export async function options(db, user, query) {
  const type = pick(query.get('type'), ['clients', 'suppliers', 'parts', 'services', 'documents', 'fiscal'], 'type');
  const extraPermissions = {
    clients: ['services.write', 'fiscal.write'], suppliers: ['parts.write'],
    parts: ['services.write'], services: ['fiscal.write', 'cash.write'], documents: [], fiscal: ['fiscal.write']
  };
  allow(user);
  check(has(user, (type === 'documents' ? 'fiscal' : type) + '.read') || extraPermissions[type].some(permission => has(user, permission)), 'Acesso negado.', undefined, 403);
  const term = search(query);
  const client = id(query.get('clientId'), 'clientId');
  if (type === 'services') return (await db.prepare(`SELECT s.id,s.clientId,s.date,s.description AS name FROM services s JOIN clients c ON c.id=s.clientId
    WHERE (? IS NULL OR s.clientId=?) AND s.status<>'cancelado' AND (s.description LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR CAST(s.id AS TEXT) LIKE ? ESCAPE '\\') ORDER BY s.date DESC,s.id DESC LIMIT 60`).all(client, client, term, term, term));
  if (type === 'fiscal') return (await db.prepare(`SELECT id,CASE WHEN number='' THEN 'Nota fiscal #' || CAST(id AS TEXT) ELSE type || ' ' || number END AS name
    FROM fiscal WHERE archived=0 AND status='registrada' AND clientId=?
    AND (number LIKE ? ESCAPE '\\' OR CAST(id AS TEXT) LIKE ? ESCAPE '\\') ORDER BY date DESC LIMIT 60`).all(client, term, term));
  if (type === 'documents') return (await db.prepare(`SELECT id,filename AS name FROM documents d WHERE archived=0 AND NOT EXISTS (SELECT 1 FROM fiscal f WHERE f.id=d.fiscalId AND f.status='rascunho') AND filename LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 60`).all(term));
  const fields = type === 'parts' ? 'id,name,code,price' : 'id,name';
  const expression = type === 'parts' ? "name || ' ' || code" : 'name';
  return (await db.prepare(`SELECT ${fields} FROM ${type} WHERE archived=0 AND ${expression} LIKE ? ESCAPE '\\' ORDER BY name LIMIT 60`).all(term));
}

const closedService = `EXISTS (SELECT 1 FROM audit a WHERE a.action='services.close' AND a.target=CAST(s.id AS TEXT))`;
const serviceSelect = `SELECT s.*,c.name AS clientName, ${closedService} AS closed FROM services s JOIN clients c ON c.id=s.clientId`;
const stageFilters = {
  waiting: "s.status='rascunho' AND s.started_at IS NULL",
  working: "s.status='rascunho' AND s.started_at IS NOT NULL",
  finished: `s.status='concluído' AND NOT ${closedService}`,
  closed: `s.status='concluído' AND ${closedService}`,
  cancelled: "s.status='cancelado'"
};
export async function servicesList(db, user, query) {
  allow(user, 'services.read');
  const term = search(query);
  const clientId = id(query.get('clientId'), 'clientId');
  const status = query.get('status') || '';
  if (status) pick(status, ['rascunho', 'concluído', 'cancelado'], 'status');
  const stage = query.get('stage');
  const stageFilter = stage ? stageFilters[pick(stage, Object.keys(stageFilters), 'stage')] : '1=1';
  const order = stage === 'finished' ? 's.completedAt DESC,s.id DESC' : 's.date DESC,s.id DESC';
  const { limit, offset } = page(query);
  const rows = (await db.prepare(`${serviceSelect}
    WHERE s.date BETWEEN ? AND ? AND (? IS NULL OR s.clientId=?) AND (?='' OR s.status=?) AND (${stageFilter})
    AND (c.name LIKE ? ESCAPE '\\' OR s.description LIKE ? ESCAPE '\\' OR CAST(s.id AS TEXT) LIKE ? ESCAPE '\\')
    ORDER BY ${order} LIMIT ? OFFSET ?`).all(...period(query), clientId, clientId, status, status, term, term, term, limit + 1, offset));
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}
export async function serviceStages(db, user) {
  allow(user, 'services.read');
  const counts = await db.prepare(`SELECT
    count(*) FILTER(WHERE ${stageFilters.waiting}) AS waiting,
    count(*) FILTER(WHERE ${stageFilters.working}) AS working,
    count(*) FILTER(WHERE ${stageFilters.finished}) AS finished
    FROM services s`).get();
  const groups = await Promise.all(Object.keys(counts).map(async stage => {
    const { rows } = await servicesList(db, user, new URLSearchParams({ stage, limit:'5' }));
    return [stage, { count: counts[stage], rows }];
  }));
  return Object.fromEntries(groups);
}
async function readService(db, target) {
  const row = found((await db.prepare(serviceSelect + ' WHERE s.id=?').get(target)));
  return {
    ...row, snapshot: row.snapshot ? JSON.parse(row.snapshot) : null,
    items: (await db.prepare('SELECT partId,code,name,quantity,unitPrice,subtotal FROM service_items WHERE serviceId=? ORDER BY id').all(target))
  };
}
export async function getService(db, user, target) {
  allow(user, 'services.read');
  return await readService(db, target);
}
export async function insertServiceDraft(db, user, { clientId, serviceDate, description, labor, total, time }) {
  const inserted = await db.prepare(`INSERT INTO services(clientId,date,description,labor,total,createdAt,updatedAt,actor) VALUES (?,?,?,?,?,?,?,?)`)
    .run(clientId, serviceDate, description, labor, total, time, time, user.id);
  return Number(inserted.lastInsertRowid);
}
export async function saveService(db, user, body, target) {
  allow(user, 'services.write');
  const clientId = id(body.clientId, 'clientId', true);
  const serviceDate = date(body.date);
  const description = str(body.description, 'description', { max: 3000 });
  const labor = number(body.labor, 'labor');
  const advance = body.advance === undefined ? undefined : pick(body.advance, ['start', 'complete', 'close'], 'advance');
  check(Array.isArray(body.items) && body.items.length <= 100, 'Informe até 100 itens.', 'items');
  return withTransaction(db, () => replayableWrite(db, user, 'services/' + (target ?? 'new'), body, async () => {
    const old = target ? (await readService(db, target)) : null;
    if (old) {
      version(old, body.version);
      check(old.status === 'rascunho', 'Somente rascunhos podem ser editados.', undefined, 409);
    }
    if (clientId !== old?.clientId) (await activeEntity(db, 'clients', clientId, 'clientId'));
    const items = await Promise.all(body.items.map(async (item, index) => {
      const field = `items.${index}`;
      const partId = id(item?.partId, `${field}.partId`, true);
      const previous = old?.items.find(entry => entry.partId === partId);
      const part = previous ?? (await activeEntity(db, 'parts', partId, `${field}.partId`));
      return {
        partId, code: part.code, name: part.name, quantity: number(item.quantity, `${field}.quantity`, { min: 1, max: 100_000 }),
        unitPrice: item.unitPrice == null ? (previous?.unitPrice ?? part.price) : number(item.unitPrice, `${field}.unitPrice`)
      };
    }));
    const total = number(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, labor), 'total');
    const time = now();
    if (old) {
      (await db.prepare(`UPDATE services SET clientId=?,date=?,description=?,labor=?,total=?,updatedAt=?,actor=?,version=version+1 WHERE id=?`)
        .run(clientId, serviceDate, description, labor, total, time, user.id, target));
      (await db.prepare('DELETE FROM service_items WHERE serviceId=?').run(target));
    } else {
      target = await insertServiceDraft(db, user, { clientId, serviceDate, description, labor, total, time });
    }
    const insert = db.prepare('INSERT INTO service_items(serviceId,partId,code,name,quantity,unitPrice) VALUES (?,?,?,?,?,?)');
    for (const item of items) (await insert.run(target, item.partId, item.code, item.name, item.quantity, item.unitPrice));
    (await audit(db, user.id, 'services.save', target));
    if (advance) {
      await applyServiceAction(db, user, await readService(db, target), advance === 'close' ? 'complete' : advance, body);
      if (advance === 'close') await applyServiceAction(db, user, await readService(db, target), 'close', body);
    }
    return (await readService(db, target));
  }));
}
export async function serviceAction(db, user, target, action, body) {
  allow(user, 'services.write');
  return (await withTransaction(db, async () => {
    const row = (await readService(db, target));
    const started = action === 'start' && row.status === 'rascunho' && row.started_at;
    const finished = action === 'complete' && row.status === 'concluído';
    const closed = action === 'close' && row.status === 'concluído' && row.closed && body.confirmed === true;
    if (started || finished || closed) {
      number(body.version, 'version', { min: 1 });
      return row;
    }
    version(row, body.version);
    await applyServiceAction(db, user, row, action, body);
    return await readService(db, target);
  }));
}

async function applyServiceAction(db, user, row, action, body) {
  const target = row.id;
  const time = now();
  if (action === 'start') {
    check(row.status === 'rascunho' && !row.started_at, 'Este serviço já saiu da fila de espera.', undefined, 409);
    (await db.prepare('UPDATE services SET started_at=?,updatedAt=?,actor=?,version=version+1 WHERE id=?').run(time, time, user.id, target));
  } else if (action === 'complete') {
    check(row.status === 'rascunho', 'Somente rascunhos podem ser concluídos.', undefined, 409);
    check(row.description.trim() || row.items.length || row.labor > 0,
      'Informe a descrição do trabalho, o valor da mão de obra ou uma peça antes de finalizar.', 'description');
    const client = (await db.prepare('SELECT name, taxId, phone, address FROM clients WHERE id=?').get(row.clientId));
    const snapshot = JSON.stringify({ company: (await company(db)), client });
    (await db.prepare(`UPDATE services SET status='concluído',snapshot=?,completedAt=?,completedBy=?,updatedAt=?,version=version+1 WHERE id=?`)
      .run(snapshot, time, user.id, time, target));
  } else if (action === 'close') {
    check(row.status === 'concluído', 'Finalize a manutenção antes de concluir o serviço.', undefined, 409);
    check(body.confirmed === true, 'Confirme que o pagamento integral foi recebido.');
    const credited = await creditedServiceAmount(db, row.id);
    if (credited < row.total) await creditService(db, user, row, row.total - credited);
    await db.prepare('UPDATE services SET updatedAt=?,actor=?,version=version+1 WHERE id=?').run(time, user.id, target);
  } else {
    check(row.status !== 'cancelado', 'Este serviço já foi cancelado.', undefined, 409);
    if (row.closed) check(!await creditedServiceAmount(db, row.id),
      'O gestor precisa estornar os recebimentos vinculados no caixa antes de cancelar este serviço.', undefined, 409);
    const reason = str(body.reason, 'reason', { required: !body.discard || row.status !== 'rascunho' || Boolean(row.started_at), max: 600 });
    (await db.prepare(`UPDATE services SET status='cancelado',cancelReason=?,canceledAt=?,canceledBy=?,updatedAt=?,version=version+1 WHERE id=?`)
      .run(reason || 'Rascunho descartado', time, user.id, time, target));
  }
  (await audit(db, user.id, 'services.' + action, target));
}
