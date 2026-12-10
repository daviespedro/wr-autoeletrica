import { createClient } from '@supabase/supabase-js';
import { fetchWithRetry } from './network';

const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;

export function supabaseAuth() {
  if (!url || !anon) throw new Error('Configure a URL e a chave pública do Supabase na versão publicada.');
  return createClient(url, anon, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetchWithRetry(input, init, 'supabase') }
  });
}
