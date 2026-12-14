import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Building2, CircleCheck, Clock3, FileText, Gauge, KeyRound, LogOut, Menu, Package, Truck, UsersRound, Wallet, Wrench, ContactRound, X } from 'lucide-react';
import { api, can, useQuery } from './lib/api';
import type { Fiscal, Service, SessionUser } from './lib/api';
import { Add, Empty, Heading, Link, Load, Notice, showDate, showTime, useAction } from './components/ui';
import { Brand, Login, Password, Users } from './pages/Account';
import { Catalog, CatalogDetail, CompanyPage } from './pages/Catalog';
import { Services, ServicePage, serviceStages, confirmServicePayment } from './pages/Services';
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
const mobileDrawerQuery = 'screen and (width < 768px)';
export default function App() {
  return <><ConnectionBanner/><WorkshopApp/></>;
}
function WorkshopApp() {
  const [session, setSession] = useState<Session>();
  const [sessionError, setSessionError] = useState<Error>();
  const [path, setPath] = useState(currentPath);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hasDrawer, setHasDrawer] = useState(() => window.matchMedia(mobileDrawerQuery).matches);
  const drawerOpen = hasDrawer && menuOpen;
  const [flash, setFlash] = useState('');
  const [passwordLink, setPasswordLink] = useState(currentPasswordLink);
  const action = useAction();
  const unsaved = useRef(new Set<symbol>());
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawerCloseButton = useRef<HTMLButtonElement>(null);
  const tabs = useRef<BroadcastChannel | null>(null);
  const sessionRevision = useRef(0);
  const historyIndex = useRef<number>(history.state?.wrIndex ?? 0);
  const confirmLeave = useCallback(() => unsaved.current.size === 0 ||
    window.confirm('Há alterações sem salvar. Deseja sair desta tela e descartá-las?'), []);
  const closeMenu = () => {
    setMenuOpen(false);
    requestAnimationFrame(() => menuButton.current?.focus({ preventScroll: true }));
  };
  useEffect(() => {
    const media = window.matchMedia(mobileDrawerQuery);
    const update = () => {
      setHasDrawer(media.matches);
      setMenuOpen(false);
    };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (drawerOpen) drawerCloseButton.current?.focus({ preventScroll: true });
  }, [drawerOpen]);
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
    setMenuOpen(false);
    setSession(previous => previous ? { ...previous, user: null } : previous);
  }, []);
  const navigate = useCallback((to: string, message = '') => {
    if (currentPath() !== to) {
      if (!confirmLeave()) return;
      history.pushState({ wrIndex: ++historyIndex.current }, '', to);
    }
    setMenuOpen(false); setPath(to); setFlash(message); window.scrollTo(0,0);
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
      setMenuOpen(false); setPath(currentPath()); setFlash('');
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
  return <div className="app-shell" onKeyDown={event => {
    if (event.key === 'Escape' && menuOpen && menuButton.current?.getClientRects().length) {
      event.preventDefault();
      closeMenu();
    }
  }}>
    <a className="skip-link" href="#main" inert={drawerOpen}>Pular para o conteúdo</a>
    <header className="mobile-header no-print" inert={drawerOpen}>
      <Link to="/"><Brand name={session.company.name}/></Link>
      <button ref={menuButton} type="button" className="secondary" aria-controls="sidebar" aria-expanded={menuOpen}
        onClick={() => setMenuOpen(open => !open)}>
        {menuOpen ? <X size={18} aria-hidden="true"/> : <Menu size={18} aria-hidden="true"/>} Menu
      </button>
    </header>
    {drawerOpen && <div className="sidebar-backdrop no-print" aria-hidden="true" onClick={closeMenu}/>}
    <aside id="sidebar" className="sidebar" data-open={menuOpen} role={drawerOpen ? 'dialog' : undefined}
      aria-modal={drawerOpen || undefined} aria-label={drawerOpen ? 'Menu da oficina' : undefined}>
      {drawerOpen && <div className="drawer-heading no-print">
        <strong>Menu</strong>
        <button ref={drawerCloseButton} type="button" className="secondary" aria-label="Fechar menu" onClick={closeMenu}>
          <X size={20} aria-hidden="true"/>
        </button>
      </div>}
      <Link className="sidebar-brand" to="/"><Brand name={session.company.name}/></Link>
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
    <main id="main" tabIndex={-1} className="main" inert={drawerOpen}><div className="content">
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
type DashboardLane<T> = { count: number; rows: T[] };
type DashboardQuote = { id: string; numero: number; clientName: string; placa: string; modelo: string; version: number };
type DashboardBoard = Record<'waiting' | 'working' | 'finished', DashboardLane<Service>> & { quote: DashboardLane<DashboardQuote> };

function Dashboard({ user, company }: { user: SessionUser; company: string }) {
  const result = useQuery<{ notes: Fiscal[]; board: DashboardBoard | null }>('dashboard');
  const viewServices = can(user,'services.read');
  const viewFiscal = can(user,'fiscal.read');
  return <><Heading title="Painel da oficina" subtitle={company}/><div className="stack">
    <div className="actions dashboard-actions">
      {can(user,'services.write') && <Add to="/servicos/novo">Novo serviço</Add>}
      {can(user,'services.write') && <Add to="/orcamentos/novo">Novo orçamento</Add>}
      {can(user,'clients.write') && <Add to="/clientes/novo">Novo cliente</Add>}
      {can(user,'fiscal.write') && <Add to="/fiscal/novo">Anexar nota fiscal</Add>}
    </div>
    <Load {...result} retry={result.reload}>
      {viewServices && result.data?.board && <WorkshopBoard board={result.data.board} writable={can(user,'services.write')} refreshing={result.refreshing} reload={result.reload}/>}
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

const boardColumns = [
  { stage:'quote', title:'Em orçamento', icon:FileText, empty:'Nenhum orçamento aguardando resposta.' },
  { stage:'waiting', title:serviceStages.waiting, icon:Clock3, empty:'Nenhum serviço na fila.' },
  { stage:'working', title:serviceStages.working, icon:Wrench, empty:'Nenhum serviço em manutenção.' },
  { stage:'finished', title:'Finalizados', icon:CircleCheck, empty:'Nenhum serviço aguardando conclusão.' }
] as const;

const nextStage = {
  quote: { target: 'waiting', label: 'Colocar na fila', success: 'Serviço criado na fila.' },
  waiting: { target: 'working', label: 'Iniciar manutenção', success: 'Serviço em manutenção.' },
  working: { target: 'finished', label: 'Finalizar manutenção', success: 'Manutenção finalizada.' },
  finished: { target: null, label: 'Concluir serviço', success: 'Serviço concluído. Caixa atualizado.' }
} as const;
type StageMove = { from: keyof typeof nextStage; id: string | number; version: number; total: number };

function WorkshopBoard({ board, writable, refreshing, reload }: { board: DashboardBoard; writable: boolean; refreshing: boolean; reload: () => void }) {
  const action = useAction();
  const drag = useRef<StageMove | undefined>(undefined);
  const [dropStage, setDropStage] = useState<keyof typeof nextStage | null>(null);
  const [over, setOver] = useState(false);
  const busy = action.pending || refreshing;
  const endDrag = () => { drag.current = undefined; setDropStage(null); setOver(false); };
  const moveCard = (move: StageMove) => {
    if (busy) return;
    if (move.from === 'quote' && !window.confirm('Aprovar o orçamento e criar um serviço na fila? As peças e os valores ficam no orçamento. Preencha-os no serviço conforme o que for executado.')) return;
    if (move.from === 'finished' && !confirmServicePayment(move.total)) return;
    const path = move.from === 'quote' ? `quotes/${move.id}/queue` :
      `services/${move.id}/${move.from === 'waiting' ? 'start' : move.from === 'working' ? 'complete' : 'close'}`;
    void action.run(async () => {
      try {
        await api(path, 'POST', { version: move.version, ...(move.from === 'finished' && { confirmed: true }) });
      } finally {
        reload();
      }
    }, nextStage[move.from].success);
  };
  return <section className="stack" aria-labelledby="workshop-board-title">
    <div className="toolbar">
      <h2 id="workshop-board-title">Etapas da oficina</h2>
      <div className="actions">
        <Link className="secondary" to="/orcamentos">Ver orçamentos</Link>
        <Link className="secondary" to="/servicos">Ver serviços</Link>
      </div>
    </div>
    <Notice error={action.error}>{action.success}</Notice>
    <div className="stage-board" aria-busy={busy}>{boardColumns.map(({ stage, title, icon: Icon, empty }) => {
      const { count, rows } = board[stage];
      const canDrop = dropStage === stage && !busy;
      return <section key={stage} className={'stage-lane stage-' + stage + (canDrop ? ' stage-drop-target' + (over ? ' stage-drop-over' : '') : '')}
        aria-labelledby={'stage-title-' + stage}
        onDragOver={event => {
          if (!drag.current || nextStage[drag.current.from].target !== stage || busy) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setOver(true);
        }}
        onDragLeave={event => {
          if (canDrop && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false);
        }}
        onDrop={event => {
          const move = drag.current;
          if (!move || nextStage[move.from].target !== stage || busy) return;
          event.preventDefault();
          endDrag();
          moveCard(move);
        }}>
        <header className="stage-header">
          <span className="stage-icon"><Icon size={17} aria-hidden="true"/></span>
          <h3 id={'stage-title-' + stage}>{title}</h3>
          <span className="stage-count" aria-label={count + ' registros'}>{count}</span>
        </header>
        {rows.length ? <ul className="stage-list">{rows.map(row => {
          const quote = 'numero' in row;
          const move = writable ? { from: stage, id: row.id, version: row.version, total: quote ? 0 : row.total } : undefined;
          const reference = quote ? 'Orçamento #' + row.numero : 'Serviço #' + row.id;
          const date = quote ? '' : ' · ' + (stage === 'finished' && row.completedAt ? showTime(row.completedAt) : showDate(row.date));
          return <li key={row.id} className={move ? 'stage-card-item' : undefined} draggable={Boolean(move) && stage !== 'finished' && !busy}
            onDragStart={event => {
              if (!move || busy || !nextStage[move.from].target) { event.preventDefault(); return; }
              event.dataTransfer.setData('text/plain', reference);
              event.dataTransfer.effectAllowed = 'move';
              drag.current = move;
              setDropStage(nextStage[move.from].target);
            }} onDragEnd={endDrag}>
            <StageCard to={(quote ? '/orcamentos/' : '/servicos/') + row.id} customer={row.clientName}
              detail={quote ? row.modelo + ' · ' + row.placa : row.description || 'Serviço sem descrição'} reference={reference + date}/>
            {move && <button className="stage-move" type="button" onClick={() => moveCard(move)} disabled={busy}
              aria-label={nextStage[move.from].label + ' · ' + reference}>
              {nextStage[move.from].label}
            </button>}
          </li>;
        })}</ul> : <p className="stage-empty">{empty}</p>}
        {count > rows.length && <p className="stage-more">Exibindo {rows.length} de {count}</p>}
      </section>;
    })}</div>
  </section>;
}

function StageCard({ to, customer, detail, reference }: { to: string; customer: string; detail: string; reference: string }) {
  return <a className="stage-card" href={to} data-nav draggable={false}>
    <span className="stage-reference">{reference}<ArrowUpRight size={15} aria-hidden="true"/></span>
    <strong>{customer}</strong>
    <span className="stage-detail">{detail}</span>
  </a>;
}
