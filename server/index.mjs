import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { createApi } from './api.mjs';
import { openDatabase } from './db.mjs';
import { openPostgres } from './postgres.mjs';
import { supabaseConfig } from './supabase.mjs';

const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.svg': 'image/svg+xml', '.png': 'image/png'
};

export async function createApp({ db = openDatabase(), dev = false, publicOrigin, cashDuration } = {}) {
  const api = createApi(db, { publicOrigin, cashDuration });
  const cloudUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const connectPolicy = process.env.WR_DATABASE_URL && cloudUrl ? " connect-src 'self' " + new URL(cloudUrl).origin + ';' : '';
  const dist = resolve('dist');
  const app = createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch { res.writeHead(400).end(); return; }
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (publicOrigin?.startsWith('https://')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (url.pathname.startsWith('/api/')) {
      void api(req, res, url);
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    if (vite) { vite.middlewares(req, res); return; }
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; worker-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none';" + connectPolicy);
    let file = resolve(dist, '.' + url.pathname);
    if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
      if (extname(url.pathname)) { res.writeHead(404).end(); return; }
      file = resolve(dist, 'index.html');
    }
    if (!existsSync(file)) { res.writeHead(503).end('Execute npm run build antes de iniciar.'); return; }
    res.setHeader('Content-Type', contentTypes[extname(file)] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', file.includes(sep + 'assets' + sep) ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
  const vite = dev ? await (await import('vite')).createServer({
    server: { middlewareMode: true, hmr: { server: app }, fs: { allow: [process.cwd()], deny: ['.env*', '**/.git/**', '**/data/**', '**/server/**', '**/*.sqlite*'] } }
  }) : null;
  app.on('close', () => { void vite?.close(); });
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const host = process.env.WR_HOST || '127.0.0.1';
  const port = Number(process.env.WR_PORT || '4173');
  const publicOrigin = process.env.WR_ORIGIN ? new URL(process.env.WR_ORIGIN).origin : undefined;
  if (host !== '127.0.0.1' && !publicOrigin?.startsWith('https://')) throw new Error('Configure WR_ORIGIN com HTTPS antes de expor o servidor.');
  if (process.argv.includes('--dev') && (host !== '127.0.0.1' || process.env.WR_DB)) throw new Error('O modo de desenvolvimento utiliza apenas o banco local padrão e o host de loopback.');
  const dev = process.argv.includes('--dev');
  const trustedLocalOrigin = host === '127.0.0.1' && publicOrigin === `http://127.0.0.1:${port}`;
  if (process.env.WR_DATABASE_URL && !dev && !publicOrigin?.startsWith('https://') && !trustedLocalOrigin) {
    throw new Error('Configure WR_ORIGIN com HTTPS ou a origem exata de loopback para teste local.');
  }
  const db = process.env.WR_DATABASE_URL && !dev
    ? openPostgres(process.env.WR_DATABASE_URL, supabaseConfig())
    : openDatabase(dev ? resolve('data/dev.sqlite') : undefined, { synthetic: dev });
  const app = await createApp({ db, dev, publicOrigin });
  app.listen(port, host, () => console.log(`WR em http://${host}:${app.address().port}`));
}
