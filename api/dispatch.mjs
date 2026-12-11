import { createApi } from '../server/api.mjs';
import { openPostgres } from '../server/postgres.mjs';
import { supabaseConfig } from '../server/supabase.mjs';

let handler;
export default async function run(req, res) {
  if (!handler) {
    const origin = process.env.WR_ORIGIN && new URL(process.env.WR_ORIGIN).origin;
    if (!origin?.startsWith('https://') || !process.env.WR_DATABASE_URL) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ message: 'A configuração do banco online está incompleta.' }));
      return;
    }
    handler = createApi(openPostgres(process.env.WR_DATABASE_URL, supabaseConfig()), { publicOrigin: origin });
  }
  const url = new URL(req.url, process.env.WR_ORIGIN);
  if (url.pathname === '/api/dispatch') {
    const path = url.searchParams.get('__wr_path') ?? '';
    url.pathname = '/api/' + path;
  }
  url.searchParams.delete('__wr_path');
  return handler(req, res, url);
}
