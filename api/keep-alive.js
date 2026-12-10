import { timingSafeEqual } from 'node:crypto';

function matches(value, secret) {
  if (typeof value !== 'string') return false;
  const candidate = Buffer.from(value);
  const expected = Buffer.from(secret);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export default async function keepAlive(req, res) {
  const send = (status, body) => {
    res.writeHead(status, {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      ...(status === 405 ? { Allow: 'GET' } : {})
    });
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') return send(405, { ok: false, error: 'Use GET.' });

  const secret = process.env.CRON_SECRET;
  const token = new URL(req.url, 'http://localhost').searchParams.get('token');
  const authorization = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (secret && !matches(authorization, secret) && !matches(token, secret)) {
    return send(401, { ok: false, error: 'Token inválido.' });
  }

  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return send(500, { ok: false, error: 'Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.' });

  try {
    const endpoint = new URL('/rest/v1/rpc/ping_database', url);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(8000),
      redirect: 'error'
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const code = typeof result?.code === 'string' && /^[A-Z0-9]{5,12}$/.test(result.code) ? ' (' + result.code + ')' : '';
      return send(500, { ok: false, error: 'A RPC ping_database retornou HTTP ' + response.status + code + '.' });
    }
    if (typeof result !== 'string' || !Number.isFinite(Date.parse(result))) {
      return send(500, { ok: false, error: 'A RPC ping_database não retornou um timestamp válido.' });
    }
    return send(200, { ok: true, database: 'awake', timestamp: result });
  } catch (error) {
    const detail = error.name === 'TimeoutError' ? 'Tempo limite ao consultar o Supabase.' : 'Falha de conexão ou URL inválida ao consultar o Supabase.';
    return send(500, { ok: false, error: detail });
  }
}
