import { Download } from 'lucide-react';
import { ApiError, canManageOffice } from '../lib/api';
import type { SessionUser } from '../lib/api';
import { FormStatus, Link, useAction } from './ui';

export function BackupDownload({ user, onExpired }: {user:SessionUser; onExpired?:()=>void}) {
  const action = useAction();
  if (!canManageOffice(user)) return null;
  if (user.cashUntil <= Date.now()) return <Link className="secondary" to="/caixa">Liberar o Caixa para exportar o backup</Link>;
  return <div className="stack">
    <button className="secondary" disabled={action.pending} onClick={() => void action.run(async () => {
      let response: Response;
      try {
        response = await fetch('/api/cash/backup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      } catch {
        throw new ApiError('Sem conexão com o sistema. Tente baixar o backup novamente.', 0);
      }
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        if (error.field === 'reauth') onExpired?.();
        throw new ApiError(error.message || 'Falha ao gerar o backup.', response.status, error.field);
      }
      const blob = await response.blob().catch(() => { throw new ApiError('O download do backup foi interrompido.', 0); });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'wr-backup.json';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, '')}><Download size={17}/>{action.pending ? 'Gerando backup…' : 'Baixar backup JSON'}</button>
    <FormStatus action={action}/>
  </div>;
}
