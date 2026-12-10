import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { connectionEvent, connectionMessage } from '../lib/network';
import type { ConnectionStatus } from '../lib/network';

export function ConnectionBanner() {
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [unavailable, setUnavailable] = useState({ api: false, supabase: false });

  useEffect(() => {
    const disconnected = () => setOffline(true);
    const reconnected = () => {
      setUnavailable(previous => ({ ...previous, api: true }));
      setOffline(false);
    };
    const update = (event: Event) => {
      const { source, unavailable } = (event as CustomEvent<ConnectionStatus>).detail;
      setUnavailable(previous => previous[source] === unavailable ? previous : { ...previous, [source]: unavailable });
    };
    window.addEventListener('offline', disconnected);
    window.addEventListener('online', reconnected);
    window.addEventListener(connectionEvent, update);
    return () => {
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('online', reconnected);
      window.removeEventListener(connectionEvent, update);
    };
  }, []);

  useEffect(() => {
    if (offline || !unavailable.api) return;
    const abort = new AbortController();
    let timer: number;
    async function check() {
      await api('health', 'GET', undefined, abort.signal).catch(() => {});
      if (!abort.signal.aborted) timer = window.setTimeout(check, 15000);
    }
    timer = window.setTimeout(check, 2500);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [offline, unavailable.api]);

  return <div className="connection-bar no-print" role="status">
    {(offline || unavailable.api || unavailable.supabase) && <p>{connectionMessage}</p>}
  </div>;
}
