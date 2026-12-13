import { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, FileText, Gauge, KeyRound, LogOut, Package, Truck, UsersRound, Wallet, Wrench, ContactRound } from 'lucide-react';
import { api, can, useQuery } from './lib/api';
import type { Fiscal, Service, SessionUser } from './lib/api';
import { Add, Empty, Heading, Link, Load, Notice, showDate, useAction } from './components/ui';
import { Brand, Login, Password, Users } from './pages/Account';
import { Catalog, CatalogDetail, CompanyPage } from './pages/Catalog';
import { Services, ServicePage } from './pages/Services';
import { FiscalClient, FiscalList, FiscalPage } from './pages/Fiscal';
import { Cash, CashClosingPage } from './pages/Cash';
import { QuotePage, VehiclePage, WorkshopList } from './pages/Quotes';
import { Receipts, ReceiptPage } from './pages/Receipts';
import { ConnectionBanner } from './components/ConnectionBanner';
import { fiscalTitle } from './lib/format';
import { UnsavedForms } from './lib/unsaved';

const menu = [
  { title: 'Painel', path: '/', icon: Gauge },
  { title: 'Clientes', path: '/clientes', permission: 'clients.read', icon: UsersRound },
  { title: 'Fornecedores', path: '/fornecedores', permission: 'suppliers.read', icon: Truck },
  { title: 'Peças', path: '/pecas', permission: 'parts.read', icon: Package },
  { title: 'Veículos', path: '/veiculos', permission: 'services.read', icon: Truck },
  { title: 'Orçamentos', path: '/orcamentos', permission: 'services.read', icon: FileText },
  { title: 'Serviços', path: '/servicos', permission: 'services.read', icon: Wrench },
  { title: 'Recibos', path: '/recibos', permission: 'services.read', icon: FileText },
  { title: 'Fiscal', path: '/fiscal', permission: 'fiscal.read', icon: FileText },
  { title: 'Caixa', path: '/caixa', permission: 'cash.read', icon: Wallet },
  { title: 'Usuários', path: '/usuarios', permission: 'users.read', icon: ContactRound },
  { title: 'Empresa', path: '/empresa', permission: 'company.read', icon: Building2 }
];
type Session = { authMode?: 'supabase' | 'local'; user: SessionUser | null; company: { name: string } };
const currentPasswordLink = () => {
  const params = new URLSearchParams(location.hash.slice(1));
  const invite = params.get('convite');
  const recovery = params.get('recuperar');
  if (invite) return { token: invite, type: 'invite' as const };
  if (recovery) return { token: recovery, type: 'recovery' as const };
};
const currentPath = () => location.pathname.replace(/\/$/, '') || '/';
export default function App() {
  return <><ConnectionBanner/><WorkshopApp/></>;
}
function WorkshopApp() {
  const [session, setSession] = useState<Session>();
  const [sessionError, setSessionError] = useState<Error>();
  const [path, setPath] = useState(currentPath);
  const [flash, setFlash] = useState('');
  const [passwordLink, setPasswordLink] = useState(currentPasswordLink);
  const action = useAction();
  const unsaved = useRef(new Set<symbol>());
  const tabs = useRef<BroadcastChannel | null>(null);
  const sessionRevision = useRef(0);
  const historyIndex = useRef<number>(history.state?.wrIndex ?? 0);
  const confirmLeave = useCallback(() => unsaved.current.size === 0 ||
    window.confirm('Há alterações sem salvar. Deseja sair desta tela e descartá-las?'), []);
  const refresh = useCallback(async () => {
    const revision = ++sessionRevision.current;
    try {
      const updated = await api<Session>('session');
      if (revision !== sessionRevision.current) return;
      setSession(updated);
      setSessionError(undefined);
    } catch (error) {
      if (revision === sessionRevision.current) setSessionError(error as Error);
    }
  }, []);
  const invalidateSession = useCallback(() => {
    sessionRevision.current++;
    setSession(previous => previous ? { ...previous, user: null } : previous);
  }, []);
  const navigate = useCallback((to: string, message = '') => {
    if (currentPath() !== to) {
      if (!confirmLeave()) return;
      history.pushState({ wrIndex: ++historyIndex.current }, '', to);
    }
    setPath(to); setFlash(message); window.scrollTo(0,0);
    requestAnimationFrame(() => document.getElementById('main')?.focus({ preventScroll: true }));
  }, [confirmLeave]);
  const setCash = useCallback((value: number, syncTabs = false) => {
    setSession(previous => previous?.user ? { ...previous, user: { ...previous.user, cashUntil: value } } : previous);
    if (syncTabs) tabs.current?.postMessage('session-changed');
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const focused = () => { void refresh(); };
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('wr-session') : null;
    tabs.current = channel;
    if (channel) channel.onmessage = event => {
      if (event.data === 'logout') {
        invalidateSession();
        void refresh();
      }
      if (event.data === 'session-changed') void refresh();
    };
    const hashChange = () => setPasswordLink(currentPasswordLink());
    history.replaceState({ ...history.state, wrIndex: historyIndex.current }, '');
    const pop = () => {
      const next = history.state?.wrIndex;
      if (next === historyIndex.current) return;
      if (Number.isInteger(next) && !confirmLeave()) {
        history.go(historyIndex.current - next);
        return;
      }
      historyIndex.current = next ?? 0;
      setPath(currentPath()); setFlash('');
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (!unsaved.current.size) return;
      event.preventDefault();
      event.returnValue = true;
    };
    const follow = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>('a[data-nav]');
      if (!anchor || anchor.origin !== location.origin) return;
      event.preventDefault();
      navigate(anchor.pathname);
    };
    window.addEventListener('wr-session-expired', invalidateSession);
    window.addEventListener('focus', focused);
    window.addEventListener('popstate', pop);
    window.addEventListener('click', follow);
    window.addEventListener('hashchange', hashChange);
    window.addEventListener('beforeunload', unload);
    return () => {
      channel?.close();
      tabs.current = null;
      window.removeEventListener('wr-session-expired', invalidateSession);
      window.removeEventListener('focus', focused);
      window.removeEventListener('popstate', pop);
      window.removeEventListener('click', follow);
      window.removeEventListener('hashchange', hashChange);
      window.removeEventListener('beforeunload', unload);
    };
  }, [confirmLeave, invalidateSession, navigate, refresh]);
  const cashUntil = session?.user?.cashUntil;
  useEffect(() => {
    if (!cashUntil) return;
    const close = () => { if (Date.now() >= cashUntil) setCash(0); };
    const timer = setTimeout(close, Math.max(0, cashUntil - Date.now()));
    document.addEventListener('visibilitychange', close);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', close); };
  }, [cashUntil, setCash]);
  if (sessionError && !session) return <div className="login"><div className="panel"><Load loading={false} error={sessionError} retry={refresh}>{null}</Load></div></div>;
  if (!session) return <div className="login" role="status">Carregando sessão…</div>;
  const online = session.authMode === 'supabase';
  const activeLink = passwordLink?.type === 'invite' || online ? passwordLink : undefined;
  if (activeLink || !session.user) return <Login key={activeLink?.token} online={online} invite={activeLink?.token} linkType={activeLink?.type}
    onDone={() => { setPasswordLink(undefined); setPath(currentPath()); tabs.current?.postMessage('session-changed'); void refresh(); }}/>;
  const user = session.user;
  const selected = path === '/' ? '/' : '/' + path.split('/')[1];
  return <div className="app-shell">
    <a className="skip-link" href="#main">Pular para o conteúdo</a>
    <aside className="sidebar">
      <Link to="/"><Brand name={session.company.name}/></Link>
      <nav className="nav" aria-label="Navegação principal">{menu.filter(item => !item.permission || can(user,item.permission) || (item.path === '/orcamentos' && can(user,'fiscal.read'))).map(item => {
        const active = selected === item.path || (selected === '/documentos' && item.path === '/fiscal');
        const Icon = item.icon;
        return <a key={item.path} data-nav href={item.path} className={'nav-link' + (active ? ' active' : '')} aria-current={active ? 'page' : undefined}><Icon size={17}/>{item.title}</a>;
      })}</nav>
      <div className="account">
        <strong className="account-name">{user.name}</strong>
        <Link className="nav-link" to="/senha"><KeyRound size={17}/>Minha senha</Link>
        <button className="nav-link" disabled={action.pending} onClick={() => void action.run(async () => {
          if (!confirmLeave()) return;
          await api('logout', 'POST'); unsaved.current.clear(); navigate('/'); invalidateSession(); tabs.current?.postMessage('logout');
        }, '')}><LogOut size={17}/>Sair</button>
        <Notice error={action.error}/>
      </div>
    </aside>
    <main id="main" tabIndex={-1} className="main"><div className="content">
      {flash && <div className="no-print mb-4"><Notice>{flash}</Notice></div>}
      <UnsavedForms.Provider value={unsaved.current}>
        <Route key={path} path={path} user={user} company={session.company.name} navigate={navigate} refresh={refresh} setCash={setCash}/>
      </UnsavedForms.Provider>
    </div></main>
  </div>;
}
function Route({ path, user, company, navigate, refresh, setCash }: {
  path: string; user: SessionUser; company: string;
  navigate: (path: string, message?: string) => void; refresh: () => void; setCash: (value: number, syncTabs?: boolean) => void;
}) {
  const denied = <><Heading title="Acesso negado"/><Link className="secondary" to="/">Voltar ao painel</Link></>;
  const missing = <><Heading title="Página não encontrada"/><Link className="secondary" to="/">Voltar ao painel</Link></>;
  const [, section, record, action, extra] = path.split('/');
  if (extra) return missing;
  const id = record && /^\d+$/.test(record) ? Number(record) : undefined;
  if (!section) return <Dashboard user={user} company={company}/>;
  if (section === 'senha' && !record) return <Password onSave={refresh}/>;
  if (section === 'caixa' && !record) return can(user,'cash.read') ? <Cash user={user} setCash={setCash}/> : denied;
  if (section === 'caixa' && record === 'fechamento' && (action === 'dia' || action === 'mes')) {
    return can(user,'cash.read') ? <CashClosingPage user={user} mode={action === 'dia' ? 'day' : 'month'}/> : denied;
  }
  if (section === 'recibos') {
    if (!can(user, record === 'novo' || action === 'editar' ? 'services.write' : 'services.read')) return denied;
    if (!record) return <Receipts user={user}/>;
    if (record === 'servico' && /^\d+$/.test(action ?? '')) return <Receipts user={user} serviceId={Number(action)}/>;
    if (record === 'novo' && (!action || /^\d+$/.test(action))) return <ReceiptPage serviceId={action ? Number(action) : undefined} user={user} navigate={navigate}/>;
    if (id && (!action || ['editar','imprimir'].includes(action))) return <ReceiptPage id={id} mode={action} user={user} navigate={navigate}/>;
  }
  if (section === 'empresa' && !record) return can(user,'company.read') ? <CompanyPage user={user} onSave={refresh}/> : denied;
  if (section === 'usuarios' && !record) return can(user,'users.read') ? <Users user={user} refreshSession={refresh}/> : denied;
  const kind = ({ clientes: 'clients', fornecedores: 'suppliers', pecas: 'parts' } as const)[section as 'clientes' | 'fornecedores' | 'pecas'];
  if (kind && !action) {
    if (!can(user, kind + (record === 'novo' ? '.write' : '.read'))) return denied;
    if (!record) return <Catalog kind={kind} user={user}/>;
    if (id || record === 'novo') return <CatalogDetail kind={kind} id={id} user={user} navigate={navigate}/>;
  }
  if ((section === 'orcamentos' || section === 'veiculos') && (!action || (section === 'orcamentos' && action === 'imprimir'))) {
    const quotes = section === 'orcamentos';
    if (!can(user, 'services.read') && !(quotes && can(user, 'fiscal.read'))) return denied;
    if (!record) return <WorkshopList mode={quotes ? 'quotes' : 'vehicles'} user={user}/>;
    if (record === 'novo' && !can(user,'services.write')) return denied;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(record) ? record : undefined;
    if (action === 'imprimir') {
      if (!can(user,'services.read')) return denied;
      return uuid ? <QuotePage id={uuid} user={user} companyName={company} printable navigate={navigate}/> : missing;
    }
    if (uuid || record === 'novo') return quotes ? <QuotePage id={uuid} user={user} companyName={company} navigate={navigate}/> : <VehiclePage id={uuid} user={user} navigate={navigate}/>;
  }
  if (section === 'servicos') {
    if (!can(user, record === 'novo' ? 'services.write' : 'services.read')) return denied;
    if (!record) return <Services user={user}/>;
    if ((record === 'novo' && !action) || (id && (!action || action === 'comprovante'))) return <ServicePage id={id} user={user} printable={action === 'comprovante'} navigate={navigate}/>;
  }
  if (section === 'fiscal' || section === 'documentos') {
    const mode = section === 'fiscal' ? 'fiscal' : 'documents';
    if (!can(user, record === 'novo' || action === 'editar' ? 'fiscal.write' : 'fiscal.read')) return denied;
    if (!record) return <FiscalList mode={mode} user={user}/>;
    if (mode === 'fiscal' && record === 'cliente' && /^\d+$/.test(action ?? '')) return <FiscalClient id={Number(action)}/>;
    if ((record === 'novo' && !action) || (id && (!action || action === 'editar'))) {
      return <FiscalPage mode={mode} id={id} editing={action === 'editar'} user={user} navigate={navigate}/>;
    }
  }
  return missing;
}
function Dashboard({ user, company }: { user: SessionUser; company: string }) {
  const result = useQuery<{ services: Service[]; notes: Fiscal[]; activeServices: number | null }>('dashboard');
  const viewServices = can(user,'services.read');
  const viewFiscal = can(user,'fiscal.read');
  return <><Heading title="Painel da oficina" subtitle={company}/><div className="stack">
    <div className="actions">
      {can(user,'services.write') && <Add to="/servicos/novo">Novo serviço</Add>}
      {can(user,'clients.write') && <Add to="/clientes/novo">Novo cliente</Add>}
      {can(user,'fiscal.write') && <Add to="/fiscal/novo">Anexar nota fiscal</Add>}
    </div>
    <Load {...result} retry={result.reload}>
      {viewServices && <div className="cards">
        <div className="panel metric"><span className="muted">Serviços em rascunho</span><strong>{result.data?.activeServices ?? 0}</strong></div>
      </div>}
      {viewServices && <section className="panel stack"><div className="toolbar"><h2>Serviços recentes</h2><Link className="secondary" to="/servicos">Ver serviços</Link></div>
        {!result.data?.services.length ? <Empty>Nenhum atendimento registrado.</Empty> : result.data.services.map(row => <div className="record" key={row.id}>
          <div><strong>{row.description || 'Serviço #' + row.id}</strong><p>{row.clientName} · {showDate(row.date)} · {row.status}</p></div>
          <Link className="secondary" to={'/servicos/' + row.id}>Ver serviço</Link>
        </div>)}
      </section>}
      {viewFiscal && <section className="panel stack"><div className="toolbar"><h2>Notas recentes</h2><Link className="secondary" to="/fiscal">Ver notas</Link></div>
        {!result.data?.notes.length ? <Empty>Nenhuma nota arquivada.</Empty> : result.data.notes.map(row => <div className="record" key={row.id}>
          <div><strong>{fiscalTitle(row)}</strong><p>{row.clientName} · {showDate(row.date)}</p></div>
          <Link className="secondary" to={'/fiscal/' + row.id}>Ver nota</Link>
        </div>)}
      </section>}
      {!viewServices && !viewFiscal && <section className="panel"><Empty>Use o menu para acessar os módulos liberados para sua conta.</Empty></section>}
    </Load>
  </div></>;
}
