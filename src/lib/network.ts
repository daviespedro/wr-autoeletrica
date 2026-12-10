export const connectionMessage = 'Sem conexão com o servidor — verifique o Wi-Fi antes de fechar esta tela';
export const connectionEvent = 'wr-connection';
export type ConnectionSource = 'api' | 'supabase';
export type ConnectionStatus = { source: ConnectionSource; unavailable: boolean };

export function reportConnection(source: ConnectionSource, unavailable: boolean) {
  window.dispatchEvent(new CustomEvent<ConnectionStatus>(connectionEvent, { detail: { source, unavailable } }));
}

const transientStatuses = new Set([408, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
const retryDelays = [350, 1000];

export async function fetchWithRetry(input: RequestInfo | URL, init: RequestInit = {}, source: ConnectionSource) {
  const requestSignal = init.signal ?? (input instanceof Request ? input.signal : undefined);
  const method = init.method ?? (input instanceof Request ? input.method : 'GET');
  const readOnly = /^(GET|HEAD)$/i.test(method);
  const retries = readOnly ? retryDelays.length : 0;

  for (let attempt = 0; ; attempt++) {
    requestSignal?.throwIfAborted();
    if (!navigator.onLine) throw new TypeError(connectionMessage);

    const timeout = readOnly ? AbortSignal.timeout(6000) : requestSignal;
    const signal = timeout && requestSignal ? AbortSignal.any([timeout, requestSignal]) : timeout;
    try {
      const response = await fetch(input, { ...init, signal });
      if (!transientStatuses.has(response.status)) {
        reportConnection(source, false);
        return response;
      }
      reportConnection(source, true);
      if (attempt === retries) return response;
      void response.body?.cancel().catch(() => {});
    } catch (error) {
      if (requestSignal?.aborted) throw error;
      reportConnection(source, true);
      if (attempt === retries) throw error;
    }
    await new Promise(resolve => window.setTimeout(resolve, retryDelays[attempt]));
  }
}
