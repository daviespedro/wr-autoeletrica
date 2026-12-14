import { useRef, useState } from 'react';
import logo from '../wr-logo.png';
import { KeyRound, LogIn, UserPlus } from 'lucide-react';
import { ApiError, api, can, canManageOffice, useQuery } from '../lib/api';
import type { SessionUser } from '../lib/api';
import { Empty, Field, FormStatus, Heading, Load, Notice, Pager, SearchBar, useAction, useList } from '../components/ui';

const workshopName = 'WR Autoelétrica e Mecânica';
export function Brand({ name = workshopName, decorative = false }: { name?: string; decorative?: boolean }) {
  return <div className="brand">
    <span className="brand-logo"><img src={logo} alt="" width={1254} height={1254}/></span>
    {!decorative && <strong>{name}</strong>}
  </div>;
}
export function Login({ invite, linkType = 'invite', online, onDone }: {
  invite?: string; linkType?: 'invite' | 'recovery'; online?: boolean; onDone: () => void;
}) {
  const action = useAction();
  const invitationClient = useRef<ReturnType<typeof import('../lib/supabase').supabaseAuth> | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [invitedEmail, setInvitedEmail] = useState('');
  return <main className="login">
    <form className="panel stack" onSubmit={event => action.submit(event, async data => {
      const remember = data.has('remember');
      if (online && invite) {
        const { supabaseAuth } = await import('../lib/supabase');
        const password = String(data.get('password'));
        const client = invitationClient.current ?? supabaseAuth();
        if (!passwordSaved) {
          if (!invitationClient.current) {
            const verified = await client.auth.verifyOtp({ token_hash: invite, type: linkType });
            if (verified.error || !verified.data.session) throw new ApiError('O link é inválido ou expirou. Solicite um novo link.', 401, 'password');
            invitationClient.current = client;
            setInvitedEmail(verified.data.user?.email ?? '');
          }
          const updated = await client.auth.updateUser({ password });
          if (updated.error) throw new ApiError('O Supabase não aceitou esta senha. Escolha outra senha forte.', 422, 'password');
          setPasswordSaved(true);
        }
        const result = !passwordSaved
          ? await client.auth.getSession()
          : await client.auth.signInWithPassword({ email: invitedEmail, password });
        if (result.error || !result.data.session) throw new ApiError('Falha ao entrar. Confira os dados e a conexão.', 401, 'password');
        try {
          await api('login/supabase', 'POST', { accessToken: result.data.session.access_token, remember });
        } finally {
          await client.auth.signOut({ scope: 'local' }).catch(() => {});
        }
      } else {
        await api(invite ? 'invite' : 'login', 'POST', { ...Object.fromEntries(data), remember, ...(invite ? { token: invite } : {}) });
      }
      if (invite) history.replaceState(null, '', '/');
      onDone();
    }, '')}>
      <Brand/>
      <div><h1>{invite && !passwordSaved ? 'Defina sua senha' : 'Entrar no sistema'}</h1>
        {invite && <p className="subhead">{passwordSaved ? 'A senha foi definida. Use-a para entrar.' : 'Escolha uma senha individual com pelo menos 12 caracteres.'}</p>}</div>
      {!invite && <Field id="login-username" label="Nome de usuário" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={40} error={action.error}/>}
      <Field label={invite && !passwordSaved ? 'Nova senha' : 'Senha'} name="password" autoComplete={invite && !passwordSaved ? 'new-password' : 'current-password'}
        id="login-password" type="password" minLength={invite ? 12 : undefined} maxLength={128} required error={action.error}/>
      <div className="remember-session">
        <div className="checks"><label><input name="remember" type="checkbox" aria-describedby="remember-session-help"/>Manter minha sessão neste dispositivo</label></div>
        <p id="remember-session-help" className="muted">Continue conectado por até 30 dias. Marque apenas em um dispositivo de confiança.</p>
      </div>
      <FormStatus action={action}/>
      <button className="primary" disabled={action.pending}><LogIn size={17}/>{action.pending ? 'Aguarde…' : invite && !passwordSaved ? 'Salvar senha e entrar' : 'Entrar'}</button>
      {invite && <a className="secondary" href="/">Voltar para o login</a>}
    </form>
  </main>;
}
export function Password({ onSave }: { onSave: () => void }) {
  const action = useAction();
  const [revision, setRevision] = useState(0);
  return <><Heading title="Minha senha"/>
    <form className="panel stack" key={revision} onSubmit={event => action.submit(event, async data => {
      await api('password', 'POST', Object.fromEntries(data));
      setRevision(value => value + 1); onSave();
    }, 'Senha atualizada. As outras sessões foram encerradas.')}>
      <fieldset className="form-grid" disabled={action.pending}>
        <Field name="current" label="Senha atual" type="password" maxLength={128} autoComplete="current-password" required error={action.error}/>
        <Field name="password" label="Nova senha" type="password" minLength={12} maxLength={128} autoComplete="new-password" required error={action.error}/>
      </fieldset>
      <FormStatus action={action}/>
      <div><button className="primary" disabled={action.pending}><KeyRound size={17}/>Atualizar senha</button></div>
    </form>
  </>;
}
type UserRecord = { id: number; username: string; name: string; active: number; owner: number; developer: boolean; version: number; permissions: string[] };
function userStatus(row: UserRecord) {
  if (row.developer) return row.active ? 'Desenvolvedor' : 'Desenvolvedor · Desativado';
  return (row.active ? 'Ativo' : 'Desativado') + (row.owner ? ' · Gestor' : '');
}
export function Users({ user, refreshSession }: { user: SessionUser; refreshSession: () => void }) {
  const list = useList();
  const result = useQuery<{ rows: UserRecord[]; labels: Record<string,string>; more: boolean }>('users?' + list.query);
  const [selected, setSelected] = useState<number | 'new'>();
  const [invite, setInvite] = useState('');
  const [success, setSuccess] = useState('');
  const writable = canManageOffice(user) && can(user, 'users.write');
  const current = result.data?.rows.find(row => row.id === selected);
  return <><Heading title="Usuários"/><div className="stack">
    <Notice>{success}</Notice>
    {writable && <div><button className="primary" onClick={() => { setSuccess(''); setInvite(''); setSelected('new'); }}><UserPlus size={17}/>Adicionar usuário</button></div>}
    {invite && <section className="panel stack">
      <h2>Convite individual</h2><p className="muted">Compartilhe pelo privado. O link é temporário e pode ser usado uma vez.</p>
      <Field label="Link do convite" value={invite} readOnly onFocus={event => event.target.select()}/>
      <div><button className="secondary" onClick={() => setInvite('')}>Ocultar convite</button></div>
    </section>}
    <Load {...result} retry={result.reload}>
      {writable && result.data && (selected === 'new' || current) && <UserForm key={String(selected) + current?.version} currentUserId={user.id} cloud={user.cloud} selected={current} labels={result.data.labels}
        onClose={() => setSelected(undefined)} onSave={(token, id, message) => {
          if (token) setInvite(location.origin + '/#convite=' + token);
          setSuccess(message);
          setSelected(undefined); result.reload();
          if (id === user.id) refreshSession();
        }}/>}
      <section className="panel stack"><h2>Contas internas</h2><SearchBar onSubmit={list.apply} placeholder="Nome ou usuário"/>
        {!result.data?.rows.length ? <Empty/> : result.data.rows.map(row => <div className="record" key={row.id}>
          <div><strong>{row.name}</strong><p>{row.username} · {userStatus(row)}</p></div>
          {writable && !row.developer && <button className="secondary" onClick={() => { setSuccess(''); setInvite(''); setSelected(row.id); }}>Editar acesso</button>}
        </div>)}
        <Pager page={list.page} setPage={list.setPage} more={result.data?.more}/>
      </section>
    </Load>
  </div></>;
}
function UserForm({ selected, labels, onClose, onSave, currentUserId, cloud }: { cloud?: boolean; currentUserId: number; selected?: UserRecord; labels: Record<string,string>;
  onClose: () => void; onSave: (token: string | undefined, id: number | undefined, message: string) => void }) {
  const action = useAction();
  return <form className="panel stack" onSubmit={event => action.submit(event, async data => {
    const reply = await api<{ id: number; token?: string }>(selected ? 'users/' + selected.id : 'users', selected ? 'PUT' : 'POST',
      { username: data.get('username'), name: data.get('name'), email: data.get('email'), active: selected ? Boolean(selected.active) : true,
        permissions: data.getAll('permissions'), version: selected?.version });
    onSave(reply.token, reply.id, 'Usuário salvo com sucesso.');
  })}>
    <h2>{selected ? 'Editar acesso' : 'Novo usuário'}</h2>
    <fieldset className="form-grid" disabled={action.pending}>
      <Field label="Nome" name="name" defaultValue={selected?.name} required maxLength={120} error={action.error}/>
      <Field label="Usuário" name="username" defaultValue={selected?.username} required maxLength={40} error={action.error}/>
      {!selected && cloud && <Field label="E-mail" name="email" type="email" required maxLength={254} error={action.error}/>}
      {selected && <Field label="Situação" value={userStatus(selected)} readOnly/>}
    </fieldset>
    <fieldset className="stack" disabled={action.pending}>
      <legend>Permissões individuais</legend>
      <div className="checks">{Object.entries(labels).filter(([code]) => selected?.owner || !['users.write','cash.write'].includes(code)).map(([code,label]) => <label key={code}>
        <input name="permissions" type="checkbox" value={code} defaultChecked={selected?.permissions.includes(code)}/>{label}
      </label>)}</div>
    </fieldset>
    <FormStatus action={action}/>
    <div className="actions">
      <button className="primary" disabled={action.pending}>{selected ? 'Salvar usuário' : 'Criar usuário e gerar convite'}</button>
      <button type="button" className="secondary" onClick={onClose}>Fechar</button>
      {selected && !selected.owner && selected.id !== currentUserId && <button type="button" className={'secondary' + (selected.active ? ' danger' : '')} disabled={action.pending} onClick={() => {
        if (selected.active && !window.confirm('Desativar esta conta e encerrar suas sessões?')) return;
        void action.run(async () => {
          const reply = await api<{ id: number }>('users/' + selected.id, 'PUT', {
            username: selected.username, name: selected.name, active: !selected.active, permissions: selected.permissions, version: selected.version
          });
          onSave(undefined, reply.id, selected.active ? 'Usuário desativado com sucesso.' : 'Usuário reativado com sucesso.');
        });
      }}>{selected.active ? 'Desativar conta' : 'Reativar conta'}</button>}
      {selected?.active === 1 && selected.id !== currentUserId && <button type="button" className={'secondary' + (cloud ? '' : ' danger')} disabled={action.pending} onClick={() => {
        if (!cloud && !window.confirm('Gerar um novo convite invalida a senha atual e encerra as sessões desta conta. Continuar?')) return;
        void action.run(async () => {
          const reply = await api<{ token: string }>('users/' + selected.id + '/reset', 'POST');
          onSave(reply.token, undefined, 'Novo convite gerado com sucesso.');
        });
      }}>{cloud ? 'Gerar novo convite' : 'Redefinir senha por convite'}</button>}
    </div>
  </form>;
}
