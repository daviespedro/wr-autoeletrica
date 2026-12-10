import { createClient } from '@supabase/supabase-js';
import { check } from './validation.mjs';

export const bucketName = 'notas-fiscais';

export function supabaseConfig(env = process.env) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
  const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !service) throw new Error('Configure a URL, a chave pública e a credencial privada do Supabase.');
  const options = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };
  return {
    url: new URL(url).origin,
    authClient: () => createClient(url, anon, options),
    admin: createClient(url, service, options)
  };
}

export async function verifyCloudPassword(cloud, account, password, field, {
  message = 'Senha inválida ou conta sem acesso.', status = 403
} = {}) {
  const client = cloud.authClient();
  const result = await client.auth.signInWithPassword({ email: account.email, password });
  check(!result.error && result.data.user?.id === account.authId, message, field, status);
  return client;
}
