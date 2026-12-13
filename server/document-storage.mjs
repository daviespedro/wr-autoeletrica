import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzipSync, gzip } from 'node:zlib';
import { bucketName } from './supabase.mjs';
import { today } from './db.mjs';
import { withTransaction } from './persistence.mjs';
import { check } from './validation.mjs';

const DEFAULT_LIMIT = 900_000_000;
const compress = promisify(gzip);
export function decodeAttachment(bytes, encoding, max) {
  return encoding === 'gzip' ? gunzipSync(bytes, { maxOutputLength: max }) : bytes;
}

export async function withUploads(db, work) {
  const staged = [];
  try {
    return await withTransaction(db, () => work(staged));
  } catch (error) {
    if (staged.length && db.cloud) {
      try {
        const result = await db.cloud.admin.storage.from(bucketName).remove(staged);
        if (result.error) throw result.error;
      } catch {
        console.error('Não foi possível limpar todos os anexos de uma operação interrompida.');
      }
    }
    throw error;
  }
}

export async function storeDocument(db, item, group, staged) {
  const compressed = await compress(item.contents, { level: 9 });
  const smaller = item.encoding === 'gzip' && item.packed.length < compressed.length ? item.packed : compressed;
  const packed = smaller.length < item.contents.length ? smaller : item.contents;
  const encoding = packed === item.contents ? 'identity' : 'gzip';
  const cap = Number(process.env.WR_STORAGE_LIMIT_BYTES ?? DEFAULT_LIMIT);
  check(Number.isSafeInteger(cap) && cap > 0, 'Limite de arquivos inválido no servidor.', 'files', 503);
  const { total } = await db.prepare('SELECT CAST(coalesce(sum(storageBytes), 0) AS BIGINT) AS total FROM documents WHERE storagePath IS NOT NULL').get();
  check(total + packed.length <= cap, 'Limite de arquivos da oficina atingido.', 'files', 409);
  const safeName = item.filename.normalize('NFKD').replace(/[^\w.-]+/g, '-').slice(-110);
  const path = group + '/' + randomUUID() + '-' + safeName + (encoding === 'gzip' ? '.gz' : '');
  staged.push(path);
  const result = await db.cloud.admin.storage.from(bucketName).upload(path, packed, {
    upsert: false, contentType: encoding === 'gzip' ? 'application/gzip' : item.mime
  });
  check(!result.error, 'O armazenamento online não aceitou o anexo. Tente novamente.', 'files', 502);
  return { path, encoding, storageBytes: packed.length };
}

export async function documentBytes(db, row) {
  if (!row.storagePath) return Buffer.from(row.contents);
  check(db.cloud, 'Armazenamento do anexo indisponível.', undefined, 503);
  const cap = Number(process.env.WR_EGRESS_LIMIT_BYTES ?? 4_500_000_000);
  check(Number.isSafeInteger(cap) && cap > 0, 'Limite de tráfego inválido no servidor.', undefined, 503);
  const transferred = Math.min(row.storageBytes ?? row.size, row.size);
  check(transferred <= cap, 'O arquivo excede o limite de tráfego da oficina.', undefined, 429);
  const meter = await db.prepare(`INSERT INTO storage_usage(month,bytes) VALUES (?,?)
    ON CONFLICT(month) DO UPDATE SET bytes=storage_usage.bytes+excluded.bytes
    WHERE storage_usage.bytes+excluded.bytes<=? RETURNING month`).get(today().slice(0, 7), transferred, cap);
  check(meter, 'Limite mensal de downloads da oficina atingido.', undefined, 429);
  const { error, data } = await db.cloud.admin.storage.from(bucketName).createSignedUrl(row.storagePath, 300);
  check(!error && data?.signedUrl, 'Não foi possível localizar o arquivo original.', undefined, 502);
  let contents;
  try {
    const response = await fetch(data.signedUrl, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    check(response.ok, 'Não foi possível recuperar o arquivo.', undefined, 502);
    const packed = Buffer.from(await response.arrayBuffer());
    contents = decodeAttachment(packed, row.encoding, row.size);
  } catch {
    check(false, 'Não foi possível recuperar o arquivo original.', undefined, 502);
  }
  check(contents.length === row.size, 'Arquivo incompleto no armazenamento.', undefined, 502);
  return contents;
}
