import { allow, canManageOffice } from './auth.mjs';
import { audit, now, today } from './db.mjs';
import { withTransaction } from './persistence.mjs';
import { check, date, found, id, number, page, period, pick, search, str } from './validation.mjs';

export function cashAccess(user, permission) {
  allow(user, 'cash.read');
  allow(user, permission);
  if (permission === 'cash.write') check(canManageOffice(user), 'Sua conta não tem permissão para gerenciar o caixa.', undefined, 403);
  check(user.cashUntil > Date.now(), 'Informe a senha do caixa para liberar o acesso.', 'reauth', 403);
}
const serviceCreditPrefix = 'service-credit-';
const opening = async db => (await db.prepare('SELECT o.*,u.name AS author FROM cash_opening o JOIN users u ON u.id=o.actor WHERE o.id=1').get()) ?? null;
export async function cashSummary(db, user) {
  cashAccess(user, 'cash.read');
  const start = (await opening(db));
  const totals = (await db.prepare(`SELECT CAST(coalesce(sum(amount) FILTER(WHERE kind='entrada'),0) AS BIGINT) AS credits,
    CAST(coalesce(sum(amount) FILTER(WHERE kind='saída'),0) AS BIGINT) AS debits FROM cash_entries`).get());
  return { opening: start, ...totals, balance: (start?.amount ?? 0) + totals.credits - totals.debits };
}
const entryDetails = `SELECT e.id,e.kind,e.amount,e.date,e.description,e.serviceId,e.documentId,e.reversalOf,e.createdAt,
    u.name AS author, r.id AS reversedBy,
    CASE WHEN e.requestKey LIKE '${serviceCreditPrefix}%' THEN 1 ELSE 0 END AS automatic
    FROM cash_entries e JOIN users u ON u.id=e.actor
    LEFT JOIN cash_entries r ON r.reversalOf=e.id`;

export async function cashClosing(db, user, query) {
  cashAccess(user, 'cash.read');
  const kind = pick(query.get('mode'), ['day', 'month'], 'mode');
  const selected = query.get('date');
  const from = date(kind === 'month' ? selected + '-01' : selected);
  const [year, month] = from.split('-').map(Number);
  const to = kind === 'day' ? from : new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return (await withTransaction(db, async () => {
    const start = (await opening(db));
    const balanceBefore = (await db.prepare(`SELECT CAST(coalesce(sum(CASE kind WHEN 'entrada' THEN amount ELSE -amount END),0) AS BIGINT) AS amount
      FROM cash_entries WHERE date<?`).get(from)).amount;
    const totals = (await db.prepare(`SELECT CAST(coalesce(sum(amount) FILTER(WHERE kind='entrada'),0) AS BIGINT) AS credits,
      CAST(coalesce(sum(amount) FILTER(WHERE kind='saída'),0) AS BIGINT) AS debits FROM cash_entries WHERE date BETWEEN ? AND ?`).get(from, to));
    const previous = balanceBefore + (start && start.date < from ? start.amount : 0);
    const opened = start && start.date >= from && start.date <= to ? start : null;
    const openingInPeriod = opened?.amount ?? 0;
    const result = { from, to, openingBalance: previous, opened, openingInPeriod, ...totals, balance: previous + openingInPeriod + totals.credits - totals.debits };
    if (query.get('details') === '0') return result;
    const company = (await db.prepare('SELECT name,taxId FROM company WHERE id=1').get());
    const rows = (await db.prepare(`${entryDetails} WHERE e.date BETWEEN ? AND ? ORDER BY e.date,e.id`).all(from, to));
    return { ...result, company, rows, generatedAt: now() };
  }));
}

export async function cashList(db, user, query) {
  cashAccess(user, 'cash.read');
  const { limit, offset } = page(query);
  const kind = query.get('kind') || '';
  if (kind) pick(kind, ['entrada', 'saída'], 'kind');
  const rows = (await db.prepare(`${entryDetails}
    WHERE e.date BETWEEN ? AND ? AND (?='' OR e.kind=?) AND e.description LIKE ? ESCAPE '\\'
    ORDER BY e.date DESC,e.id DESC LIMIT ? OFFSET ?`).all(...period(query), kind, kind, search(query), limit + 1, offset));
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}
export async function openCash(db, user, body) {
  cashAccess(user, 'cash.write');
  const amount = number(body.amount, 'amount');
  const day = date(body.date);
  return (await withTransaction(db, async () => {
    const previous = (await opening(db));
    if (previous) {
      check(previous.amount === amount && previous.date === day, 'O saldo inicial já foi cadastrado.', undefined, 409);
      return previous;
    }
    (await db.prepare('INSERT INTO cash_opening VALUES (1,?,?,?,?)').run(amount, day, user.id, now()));
    (await audit(db, user.id, 'cash.open', 1));
    return (await opening(db));
  }));
}
function requestKey(value) {
  const key = str(value, 'requestKey', { required: true, max: 64 });
  check(/^[\w-]{16,64}$/.test(key), 'Identificador de operação inválido.', 'requestKey');
  check(!key.startsWith(serviceCreditPrefix), 'Identificador reservado para lançamentos automáticos.', 'requestKey');
  return key;
}
export async function creditedServiceAmount(db, serviceId) {
  const row = await db.prepare(`SELECT CAST(coalesce(sum(e.amount),0) AS BIGINT) AS amount FROM cash_entries e
    LEFT JOIN documents d ON d.id=e.documentId AND e.serviceId IS NULL
    WHERE (e.serviceId=? OR d.serviceId=?) AND e.kind='entrada' AND e.reversalOf IS NULL
    AND NOT EXISTS (SELECT 1 FROM cash_entries r WHERE r.reversalOf=e.id)`).get(serviceId, serviceId);
  return row.amount;
}
// Called only inside the service closure transaction.
export async function creditService(db, user, row, amount) {
  const description = ['Serviço #' + row.id, row.clientName, row.description].filter(Boolean).join(' · ').slice(0, 600);
  const values = ['entrada', amount, today(), description, row.id, null, null];
  const entry = await save(db, user, serviceCreditPrefix + row.id, JSON.stringify(values), values);
  await audit(db, user.id, 'cash.service', entry.id);
}
async function save(db, user, key, body, values) {
  const created = (await db.prepare(`INSERT INTO cash_entries(requestKey,requestBody,kind,amount,date,description,serviceId,documentId,reversalOf,actor,createdAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(key, body, ...values, user.id, now()));
  return { id: Number(created.lastInsertRowid) };
}
async function previousRequest(db, user, key, body) {
  const previous = (await db.prepare('SELECT id,requestBody,actor FROM cash_entries WHERE requestKey=?').get(key));
  if (!previous) return null;
  check(previous.requestBody === body && previous.actor === user.id, 'Identificador de operação já utilizado.', undefined, 409);
  return { id: previous.id };
}
export async function saveEntry(db, user, body) {
  cashAccess(user, 'cash.write');
  const key = requestKey(body.requestKey);
  const kind = pick(body.kind, ['entrada', 'saída'], 'kind');
  const amount = number(body.amount, 'amount', { min: 1 });
  const day = date(body.date);
  const description = str(body.description, 'description', { required: true, max: 600 });
  const serviceId = id(body.serviceId, 'serviceId');
  const documentId = id(body.documentId, 'documentId');
  const data = JSON.stringify([kind, amount, day, description, serviceId, documentId, null]);
  return (await withTransaction(db, async () => {
    const previous = (await previousRequest(db, user, key, data));
    if (previous) return previous;
    const start = (await opening(db));
    check(start && day >= start.date, 'Informe uma data a partir da abertura do caixa.', 'date');
    const doc = documentId ? found((await db.prepare('SELECT clientId,serviceId FROM documents WHERE id=? AND archived=0').get(documentId))) : null;
    const linkedId = serviceId ?? doc?.serviceId ?? null;
    const service = linkedId ? found(await db.prepare('SELECT clientId,total,status FROM services WHERE id=?').get(linkedId)) : null;
    check(!service || !doc || (service.clientId === doc.clientId && (!doc.serviceId || doc.serviceId === linkedId)),
      'Os vínculos devem corresponder ao mesmo atendimento.', 'documentId');
    if (service && kind === 'entrada') {
      check(service.status !== 'cancelado', 'Este serviço foi cancelado.', 'serviceId', 409);
      const remaining = service.total - await creditedServiceAmount(db, linkedId);
      check(amount <= remaining, remaining <= 0 ? 'O valor deste serviço já está registrado no caixa.' :
        'O valor do lançamento ultrapassa o saldo a receber deste serviço.', 'amount', 409);
    }
    const result = await save(db, user, key, data, [kind, amount, day, description, linkedId, documentId, null]);
    (await audit(db, user.id, 'cash.post', result.id));
    return result;
  }));
}
export async function reverse(db, user, target, body) {
  cashAccess(user, 'cash.write');
  const key = requestKey(body.requestKey);
  const reason = str(body.reason, 'reason', { required: true, max: 500 });
  const data = JSON.stringify([target, reason]);
  return (await withTransaction(db, async () => {
    const retry = (await previousRequest(db, user, key, data));
    if (retry) return retry;
    const original = found((await db.prepare('SELECT * FROM cash_entries WHERE id=?').get(target)));
    check(!original.reversalOf, 'Não é possível estornar um estorno.', undefined, 409);
    check(!(await db.prepare('SELECT id FROM cash_entries WHERE reversalOf=?').get(target)), 'Lançamento já estornado.', undefined, 409);
    const day = today() < original.date ? original.date : today();
    const values = [original.kind === 'entrada' ? 'saída' : 'entrada', original.amount, day, reason, original.serviceId, original.documentId, original.id];
    const result = (await save(db, user, key, data, values));
    (await audit(db, user.id, 'cash.reverse', result.id));
    return result;
  }));
}

export function allowBackup(user) {
  cashAccess(user, 'cash.read');
  check(canManageOffice(user), 'Sua conta não tem permissão para baixar o backup completo.', undefined, 403);
}
