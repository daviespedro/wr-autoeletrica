import { allow } from './auth.mjs';
import { audit, now, today } from './db.mjs';
import { withTransaction } from './persistence.mjs';
import { replayableWrite } from './request-replay.mjs';
import { activeEntity, company, period } from './workshop.mjs';
import { check, date, found, id, number, page, pick, search, str, version } from './validation.mjs';

const methods = ['Pix', 'Dinheiro', 'Cartão de crédito', 'Cartão de débito', 'Transferência', 'Outro'];
const select = 'SELECT r.*,c.name AS clientName FROM receipts r JOIN clients c ON c.id=r.clientId';
async function record(db, target) {
  const row = found((await db.prepare(select + ' WHERE r.id=?').get(target)));
  return { ...row, snapshot: row.snapshot ? JSON.parse(row.snapshot) : null };
}
export async function receiptsList(db, user, query) {
  allow(user, 'services.read');
  const status = query.get('status') || '';
  if (status) pick(status, ['rascunho','emitido','cancelado'], 'status');
  const client = id(query.get('clientId'), 'clientId');
  const service = id(query.get('serviceId'), 'serviceId');
  const { limit, offset } = page(query);
  const term = search(query);
  const rows = (await db.prepare(`${select}
    WHERE r.date BETWEEN ? AND ? AND (?='' OR r.status=?) AND (? IS NULL OR r.clientId=?) AND (? IS NULL OR r.serviceId=?)
    AND (c.name LIKE ? ESCAPE '\\' OR r.description LIKE ? ESCAPE '\\' OR CAST(r.id AS TEXT) LIKE ? ESCAPE '\\')
    ORDER BY r.date DESC,r.id DESC LIMIT ? OFFSET ?`).all(...period(query), status, status, client, client, service, service, term, term, term, limit + 1, offset));
  return { rows: rows.slice(0, limit).map(({ snapshot, ...row }) => ({ ...row, clientName: snapshot ? JSON.parse(snapshot).client.name : row.clientName })), more: rows.length > limit };
}
export async function getReceipt(db, user, target) {
  allow(user, 'services.read');
  return (await record(db, target));
}
export async function saveReceipt(db, user, body, target) {
  allow(user, 'services.write');
  const client = id(body.clientId, 'clientId', true);
  const service = id(body.serviceId, 'serviceId');
  const day = date(body.date);
  const amount = number(body.amount ?? 0, 'amount');
  const method = pick(body.method ?? '', ['', ...methods], 'method');
  const description = str(body.description, 'description', { max: 600 });
  return withTransaction(db, () => replayableWrite(db, user, 'receipts/' + (target ?? 'new'), body, async () => {
    if (target) {
      const old = (await record(db, target));
      version(old, body.version);
      check(old.status === 'rascunho', 'Somente rascunhos podem ser editados.', undefined, 409);
      if (client !== old.clientId) (await activeEntity(db, 'clients', client, 'clientId'));
    } else {
      (await activeEntity(db, 'clients', client, 'clientId'));
    }
    check(!service || (await db.prepare("SELECT id FROM services WHERE id=? AND clientId=? AND status<>'cancelado'").get(service, client)),
      'Escolha um serviço ativo deste cliente.', 'serviceId');
    const values = [client, service, day, amount, method, description, now()];
    if (target) (await db.prepare('UPDATE receipts SET clientId=?,serviceId=?,date=?,amount=?,method=?,description=?,updatedAt=?,version=version+1 WHERE id=?').run(...values, target));
    else target = Number((await db.prepare('INSERT INTO receipts(clientId,serviceId,date,amount,method,description,updatedAt) VALUES (?,?,?,?,?,?,?)').run(...values)).lastInsertRowid);
    (await audit(db, user.id, 'receipts.save', target));
    return (await record(db, target));
  }));
}
export async function receiptAction(db, user, target, action, body) {
  allow(user, 'services.write');
  return withTransaction(db, () => replayableWrite(db, user, 'receipts/' + target + '/' + action, body, async () => {
    const row = (await record(db, target));
    version(row, body.version);
    const time = now();
    if (action === 'issue') {
      check(row.status === 'rascunho', 'Somente rascunhos podem ser emitidos.', undefined, 409);
      const payment = body.payment ?? row;
      const amount = number(payment.amount, 'amount', { min: 1 });
      const method = pick(payment.method, methods, 'method');
      const day = date(payment.date);
      check(day <= today(), 'Informe uma data de recebimento até hoje.', 'date');
      check(body.confirmed === true, 'Confirme que o pagamento foi recebido.');
      const client = (await db.prepare('SELECT name,taxId,address,phone FROM clients WHERE id=?').get(row.clientId));
      const service = row.serviceId ? (await db.prepare("SELECT description FROM services WHERE id=? AND status<>'cancelado'").get(row.serviceId)) : null;
      check(!row.serviceId || service, 'Atualize o vínculo com o serviço antes de emitir.');
      const snapshot = JSON.stringify({ company: (await company(db)), client, service: service?.description });
      (await db.prepare("UPDATE receipts SET status='emitido',amount=?,method=?,date=?,snapshot=?,issuedAt=?,issuedBy=?,updatedAt=?,version=version+1 WHERE id=?")
        .run(amount, method, day, snapshot, time, user.id, time, target));
    } else {
      check(row.status !== 'cancelado', 'Este recibo já foi cancelado.', undefined, 409);
      const reason = row.status === 'rascunho' ? 'Rascunho descartado' : str(body.reason, 'reason', { required: true, max: 600 });
      (await db.prepare("UPDATE receipts SET status='cancelado',canceledAt=?,canceledBy=?,cancelReason=?,updatedAt=?,version=version+1 WHERE id=?")
        .run(time, user.id, reason, time, target));
    }
    (await audit(db, user.id, 'receipts.' + action, target));
    return (await record(db, target));
  }));
}
