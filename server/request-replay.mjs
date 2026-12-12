import { createHash } from 'node:crypto';
import { check } from './validation.mjs';

// Call inside the same transaction as the write, including any staged uploads.
export async function replayableWrite(db, user, scope, body, work) {
  const { requestKey, ...payload } = body;
  if (requestKey === undefined) return work();
  check(typeof requestKey === 'string' && /^[\w-]{16,64}$/.test(requestKey), 'Identificador de envio inválido.', 'requestKey');
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const previous = await db.prepare('SELECT digest, response FROM request_receipts WHERE actor=? AND scope=? AND request_key=?')
    .get(user.id, scope, requestKey);
  if (previous) {
    check(previous.digest === digest, 'Este envio já foi confirmado com outros dados.', undefined, 409);
    return JSON.parse(previous.response);
  }
  const result = await work();
  await db.prepare('INSERT INTO request_receipts (actor, scope, request_key, digest, response) VALUES (?, ?, ?, ?, ?)')
    .run(user.id, scope, requestKey, digest, JSON.stringify(result));
  return result;
}
