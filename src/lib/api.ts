import { useEffect, useRef, useState } from 'react';
import attachmentRequest from '../../shared/attachment-request.json';
import { connectionMessage, fetchWithRetry, reportConnection } from './network';

export class ApiError extends Error {
  constructor(message: string, public status: number, public field?: string) { super(message); }
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const payload = method === 'GET' ? undefined : JSON.stringify(body ?? {});
  if (payload && body && typeof body === 'object' && 'files' in body &&
    new TextEncoder().encode(payload).byteLength > attachmentRequest.maxBytes) {
    throw new ApiError('Os anexos ultrapassam o limite de um envio. Remova arquivos e adicione-os depois de salvar. Se for um único arquivo, escolha uma versão menor.', 413, 'files');
  }
  let response: Response;
  try {
    response = await fetchWithRetry('/api/' + path, {
      method, signal, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: payload
    }, 'api');
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(connectionMessage, 0);
  }
  const content = await response.json().catch(error => {
    if (signal?.aborted) throw error;
    if (response.ok) reportConnection('api', true);
    if (response.ok) throw new ApiError(connectionMessage, 502);
    return { message: response.status === 413 ? 'O envio excedeu o limite. Anexe os arquivos em operações separadas.' : 'O serviço retornou uma resposta inválida.' };
  });
  if (!response.ok) {
    if (response.status === 401 && !['session', 'login', 'login/supabase', 'invite'].includes(path)) window.dispatchEvent(new Event('wr-session-expired'));
    throw new ApiError(content.message, response.status, content.field);
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new ApiError('O serviço retornou uma resposta inválida.', 502);
  return content as T;
}

export function useReplayableWrite() {
  const previous = useRef<{ digest: string; key: string } | undefined>(undefined);
  return async <T>(path: string, method: 'POST' | 'PUT', body: object) => {
    const input = new TextEncoder().encode(JSON.stringify([path, method, body]));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    if (previous.current?.digest !== digest) previous.current = { digest, key: crypto.randomUUID() };
    const saved = await api<T>(path, method, { ...body, requestKey: previous.current.key });
    previous.current = undefined;
    return saved;
  };
}
export function useQuery<T>(path: string | null) {
  const [current, setCurrent] = useState<{ path: string; key: string; data?: T; error?: Error }>();
  const [revision, setRevision] = useState(0);
  const key = path + '#' + revision;
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    api<T>(path, 'GET', undefined, abort.signal).then(
      data => { if (!abort.signal.aborted) setCurrent({ path, key, data }); },
      error => { if (!abort.signal.aborted) setCurrent(previous => ({ path, key, error, data: previous?.path === path ? previous.data : undefined })); }
    );
    return () => abort.abort();
  }, [path, key]);
  return {
    data: current?.path === path ? current.data : undefined,
    error: current?.key === key ? current.error : undefined,
    loading: Boolean(path && current?.key !== key && !(current?.path === path && current.data)),
    refreshing: Boolean(path && current?.path === path && current.data && current.key !== key),
    reload: () => setRevision(value => value + 1)
  };
}
export type Page<T> = { rows: T[]; more: boolean };
export type SessionUser = { id: number; name: string; username: string; permissions: string[]; owner: boolean; developer?: boolean; cloud?: boolean; cashUntil: number };
export type Company = { id: number; name: string; taxId: string; address: string; phone: string; email: string; version: number };
export type Person = { id: number; name: string; personType: string; taxId?: string; phone: string; otherPhone: string; email: string; address: string; notes: string; archived: number; version: number };
export type Part = { id: number; code: string; name: string; description: string; price: number; cost: number | null; supplierId: number | null; archived: number; version: number };
export type Item = { partId: number; code: string; name: string; quantity: number; unitPrice: number; subtotal: number };
export type Service = { id: number; clientId: number; clientName: string; date: string; description: string; status: string; labor: number; total: number; version: number;
  started_at?: string | null; completedAt?: string | null; closed?: boolean | number;
  cancelReason?: string; canceledAt?: string; snapshot?: { company: Company; client: Pick<Person,'name'|'taxId'|'phone'|'address'> }; items: Item[] };
export type Attachment = { id: number; filename: string; mime: string; size: number; category: string; clientName: string; clientId: number; fiscalId: number | null; serviceId: number | null; createdAt: string; archived: number; version: number };
export type Fiscal = { id: number; clientId: number; clientName: string; serviceId: number | null; type: string; number: string; series: string; fiscalKey: string | null;
  date: string; createdAt: string; amount: number | null; version: number; attachments: Attachment[]; archived: number; status: 'rascunho' | 'registrada' };
export type CashSummary = { opening: { amount: number; date: string; author: string } | null; balance: number; credits: number; debits: number };
export type CashEntry = { id: number; kind: string; amount: number; date: string; description: string; author: string; serviceId?: number; documentId?: number; reversalOf?: number; reversedBy?: number; automatic?: number };
export const can = (user: SessionUser, permission: string) => user.permissions.includes(permission);
export const canManageOffice = (user: SessionUser) => user.owner || Boolean(user.developer);
export type Receipt = {
  id: number; clientId: number; clientName: string; serviceId: number | null;
  date: string; amount: number; method: string; description: string; version: number;
  status: 'rascunho' | 'emitido' | 'cancelado'; cancelReason?: string;
  snapshot?: { company: Company; client: Pick<Person, 'name' | 'taxId' | 'address' | 'phone'>; service?: string };
};
