import { timingSafeEqual } from 'node:crypto';
import { withTransaction } from './persistence.mjs';

const waitingTime = 10 * 60_000;
const sendingLease = 60_000;
const maxAttempts = 3;

function configuration() {
  const { WR_WHATSAPP_ENABLED, WR_WHATSAPP_TOKEN, WR_WHATSAPP_PHONE_ID, WR_WHATSAPP_API_VERSION,
    WR_WHATSAPP_SERVICE_TEMPLATE, WR_WHATSAPP_FISCAL_TEMPLATE } = process.env;
  if (WR_WHATSAPP_ENABLED !== 'true' || !WR_WHATSAPP_TOKEN ||
    !/^\d+$/.test(WR_WHATSAPP_PHONE_ID ?? '') || !/^v\d+\.0$/.test(WR_WHATSAPP_API_VERSION ?? '') ||
    ![WR_WHATSAPP_SERVICE_TEMPLATE, WR_WHATSAPP_FISCAL_TEMPLATE].every(name => /^[a-z][a-z0-9_]*$/.test(name ?? ''))) return null;
  return {
    url: 'https://graph.facebook.com/' + WR_WHATSAPP_API_VERSION + '/' + WR_WHATSAPP_PHONE_ID + '/messages',
    token: WR_WHATSAPP_TOKEN,
    templates: { service: WR_WHATSAPP_SERVICE_TEMPLATE, fiscal: WR_WHATSAPP_FISCAL_TEMPLATE }
  };
}

export function cronAuthorized(header) {
  const secret = process.env.CRON_SECRET;
  if (!secret || typeof header !== 'string') return false;
  const expected = Buffer.from('Bearer ' + secret);
  const supplied = Buffer.from(header);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function recipient(db, kind, target) {
  const query = kind === 'service'
    ? "SELECT clientId FROM services WHERE id=? AND status='concluído'"
    : `SELECT clientId FROM fiscal f WHERE f.id=? AND f.archived=0 AND f.status='registrada'
      AND EXISTS (SELECT 1 FROM documents d WHERE d.fiscalId=f.id AND d.archived=0 AND d.category='Nota fiscal')`;
  const record = await db.prepare(query).get(target);
  if (!record) return null;
  const contact = await db.prepare('SELECT phone, whatsapp_phone FROM clients WHERE id=? AND archived=0').get(record.clientId);
  return contact && contact.phone === contact.whatsapp_phone && /^[1-9]{2}9\d{8}$/.test(contact.phone)
    ? { clientId: record.clientId, phone: contact.phone } : null;
}

export async function queueWhatsApp(db, kind, target) {
  if (!configuration()) return;
  const contact = await recipient(db, kind, target);
  if (!contact) return;
  await db.prepare(`INSERT INTO whatsapp_notices (kind,target,client_id,phone,next_at)
    VALUES (?,?,?,?,?) ON CONFLICT (kind,target) DO NOTHING`).run(kind, target, contact.clientId, contact.phone, Date.now());
}

export async function whatsAppStatus(db, kind, target) {
  const row = await db.prepare('SELECT status FROM whatsapp_notices WHERE kind=? AND target=?').get(kind, target);
  return row?.status ?? null;
}

async function claim(db, kind, target) {
  return withTransaction(db, async () => {
    const time = Date.now();
    await db.prepare("UPDATE whatsapp_notices SET status='uncertain' WHERE status='sending' AND next_at<=?").run(time);
    const where = kind ? ' AND kind=? AND target=?' : '';
    const row = await db.prepare("SELECT * FROM whatsapp_notices WHERE status='pending' AND next_at<=?" + where +
      ' ORDER BY next_at,kind,target LIMIT 1').get(time, ...(kind ? [kind, target] : []));
    if (!row) return null;
    const contact = await recipient(db, row.kind, row.target);
    if (!contact || contact.phone !== row.phone || contact.clientId !== row.client_id) {
      await db.prepare("UPDATE whatsapp_notices SET status='skipped' WHERE kind=? AND target=?").run(row.kind, row.target);
      return { skipped: true };
    }
    await db.prepare("UPDATE whatsapp_notices SET status='sending',attempts=attempts+1,next_at=? WHERE kind=? AND target=?")
      .run(time + sendingLease, row.kind, row.target);
    return row;
  });
}

async function deliver(config, row) {
  try {
    const response = await fetch(config.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
      headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: '55' + row.phone, type: 'template',
        template: {
          name: config.templates[row.kind], language: { code: 'pt_BR' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: String(row.target) }] }]
        }
      })
    });
    if (response.status === 429) return { status: row.attempts + 1 < maxAttempts ? 'pending' : 'failed' };
    if (!response.ok) return { status: response.status >= 500 || response.status === 408 ? 'uncertain' : 'failed' };
    const id = (await response.json())?.messages?.[0]?.id;
    return typeof id === 'string' && id ? { status: 'accepted', id: id.slice(0, 255) } : { status: 'uncertain' };
  } catch {
    return { status: 'uncertain' };
  }
}

export async function dispatchWhatsApp(db, kind, target) {
  const config = configuration();
  if (!config) return false;
  const row = await claim(db, kind, target);
  if (!row || row.skipped) return Boolean(row);
  const result = await deliver(config, row);
  await db.prepare("UPDATE whatsapp_notices SET status=?,provider_id=?,next_at=? WHERE kind=? AND target=? AND status='sending'")
    .run(result.status, result.id ?? null, Date.now() + waitingTime, row.kind, row.target);
  return true;
}
