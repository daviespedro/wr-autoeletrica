import { BackupDownload } from '../components/BackupDownload';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDownLeft, ArrowUpRight, ListFilter, LockKeyhole, Printer, UnlockKeyhole, Wallet } from 'lucide-react';
import { ApiError, api, can, canManageOffice, useQuery } from '../lib/api';
import type { CashEntry, CashSummary, Page, SessionUser } from '../lib/api';
import { currency } from '../lib/format';
import { DocumentTotals, PrintButton, PrintDocument } from '../components/PrintDocument';
import { Empty, Field, FormStatus, Heading, Link, Load, Money, Pager, Picker, SearchBar, moneyValue, option, showDate, showTime, today, useAction, useList } from '../components/ui';

export function Cash({ user, setCash }: { user: SessionUser; setCash: (value: number, syncTabs?: boolean) => void }) {
  const action = useAction();
  const configuration = useQuery<{ configured: boolean }>('cash/password');
  const [changing, setChanging] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [configuredHere, setConfiguredHere] = useState(false);
  const canChange = canManageOffice(user) && can(user, 'cash.write');
  const configured = configuration.data?.configured || configuredHere;
  const unlocked = user.cashUntil > Date.now();
  return <><Heading title="Caixa"/><Load {...configuration} retry={configuration.reload}>
    {canChange && (changing || !configured) ? <CashPasswordForm configured={configured} onCancel={() => setChanging(false)}
      onSaved={() => { setConfiguredHere(true); setUpdated(true); setChanging(false); setCash(0, true); }}/> :
    !configured ? <section className="panel"><Empty>O gestor precisa cadastrar a senha do caixa.</Empty></section> :
    unlocked ?
    <div className="stack"><div className="toolbar no-print">
      <p className="muted">Sessão de caixa até {new Intl.DateTimeFormat('pt-BR',{ timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(user.cashUntil))}</p>
      <div className="actions">
        {canChange && <button className="secondary" type="button" onClick={() => setChanging(true)}>Alterar senha do caixa</button>}
        <button className="secondary" disabled={action.pending} onClick={() => void action.run(async () => { await api('cash/lock', 'POST'); setCash(0, true); }, '')}><LockKeyhole size={16}/>Bloquear caixa</button>
      </div>
    </div><FormStatus action={action}/>
    <Ledger user={user} relock={() => setCash(0)}/></div> :
    <form className="panel stack" onSubmit={event => action.submit(event, async data => {
      const result = await api<{ cashUntil: number }>('cash/unlock', 'POST', { password: data.get('password') });
      setUpdated(false);
      setCash(result.cashUntil, true);
    }, '')}>
      <h2>Desbloquear caixa</h2>
      {updated && <p role="status">Senha do caixa salva.</p>}
      <p className="muted">O caixa fica disponível por uma hora após a confirmação.</p>
      <Field label="Senha do caixa" name="password" type="password" autoComplete="off" required error={action.error}/>
      <FormStatus action={action}/>
      <div className="actions">
        <button className="primary" disabled={action.pending}><UnlockKeyhole size={16}/>{action.pending ? 'Verificando…' : 'Liberar caixa'}</button>
        {canChange && <button className="secondary" type="button" onClick={() => setChanging(true)}>Alterar senha do caixa</button>}
      </div>
    </form>}
  </Load></>;
}

function CashPasswordForm({ configured, onCancel, onSaved }: { configured?: boolean; onCancel: () => void; onSaved: () => void }) {
  const action = useAction();
  return <form className="panel stack" onSubmit={event => action.submit(event, async data => {
    const password = data.get('password');
    if (password !== data.get('confirm')) throw new ApiError('As senhas do caixa precisam ser iguais.', 422, 'confirm');
    await api('cash/password', 'PUT', { current: data.get('current'), password });
    onSaved();
  }, '')}>
    <h2>{configured ? 'Alterar senha do caixa' : 'Cadastrar senha do caixa'}</h2>
    <Field label="Sua senha de acesso" name="current" type="password" autoComplete="current-password" required error={action.error}/>
    <Field label="Nova senha do caixa" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required error={action.error}/>
    <Field label="Confirme a nova senha do caixa" name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required error={action.error}/>
    <p className="muted">Use pelo menos 12 caracteres e uma senha diferente da sua senha de acesso.</p>
    {configured && <p className="muted">Ao salvar, todos precisarão desbloquear o caixa novamente.</p>}
    <FormStatus action={action}/>
    <div className="actions">
      <button className="primary" disabled={action.pending}>{action.pending ? 'Salvando…' : 'Salvar senha do caixa'}</button>
      {configured && <button className="secondary" type="button" disabled={action.pending} onClick={onCancel}>Cancelar</button>}
    </div>
  </form>;
}

type Period = 'day' | 'month';
const views = { general: 'Caixa geral', day: 'Caixa do dia', month: 'Caixa do mês' } as const;
type CashView = keyof typeof views;
type Closing = {
  from: string; to: string; openingBalance: number; opened: CashSummary['opening'];
  credits: number; debits: number; balance: number;
};
type ClosingReport = Closing & { company: { name: string; taxId: string }; rows: CashEntry[]; generatedAt: string };
const cashFlow = {
  entry: { label:'Entrada', sign:'+', icon:ArrowDownLeft },
  exit: { label:'Saída', sign:'−', icon:ArrowUpRight }
} as const;
type CashFlow = keyof typeof cashFlow;
const movementFlow = (row: CashEntry): CashFlow => row.kind === 'entrada' ? 'entry' : 'exit';
function cashAmount(value: number, flow?: CashFlow) {
  const sign = flow ? cashFlow[flow].sign : value < 0 ? '−' : '';
  return (sign ? sign + ' ' : '') + currency(Math.abs(value));
}

function Ledger({ user, relock }: { user: SessionUser; relock: () => void }) {
  const [view, setView] = useState<CashView>('general');
  const [managing, setManaging] = useState(false);
  const period = view === 'general' ? null : view;
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [printable, setPrintable] = useState<{ period: Period; report: ClosingReport }>();
  const print = useAction();
  useEffect(() => {
    const clearReport = () => setPrintable(undefined);
    window.addEventListener('afterprint', clearReport);
    return () => window.removeEventListener('afterprint', clearReport);
  }, []);
  const daily = period === 'day';
  const title = daily ? 'Fechamento do dia' : 'Fechamento do mês';
  const summary = useQuery<CashSummary>('cash');
  const list = useList();
  const closingPath = period ? 'cash/closing?' + new URLSearchParams({ mode: period, date: daily ? day : month }) : null;
  const closing = useQuery<Closing>(closingPath ? closingPath + '&details=0' : null);
  const range = closing.data;
  const entryQuery = new URLSearchParams(list.query);
  if (range) {
    entryQuery.set('from', range.from);
    entryQuery.set('to', range.to);
  }
  const entries = useQuery<Page<CashEntry>>(!period || range ? 'cash/entries?' + entryQuery : null);
  const writable = canManageOffice(user) && can(user, 'cash.write');
  useEffect(() => {
    for (const error of [summary.error, entries.error, closing.error, print.error]) {
      if (error instanceof ApiError && error.field === 'reauth') relock();
    }
  }, [summary.error, entries.error, closing.error, print.error, relock]);
  const refresh = () => { summary.reload(); closing.reload(); entries.reload(); };
  return <>
    <div className="stack no-print">
      <section className="panel stack">
        <div className="toolbar">
          <div className="cash-period-switch" role="group" aria-label="Período do caixa">
            {(Object.keys(views) as CashView[]).map(key => <button key={key} type="button"
              className={view === key ? 'primary' : 'secondary'} aria-pressed={view === key}
              onClick={() => { setView(key); list.setPage(1); }}>{views[key]}</button>)}
          </div>
          <BackupDownload user={user} onExpired={relock}/>
        </div>
        {period ? <>
          <div className="toolbar cash-period">
            <h2>{title}</h2>
            <Field label={daily ? 'Data do fechamento' : 'Mês do fechamento'} type={daily ? 'date' : 'month'} value={daily ? day : month}
              onChange={event => {
                if (!event.target.value) return;
                (daily ? setDay : setMonth)(event.target.value);
                list.setPage(1);
              }}/>
          </div>
          <Load {...closing} retry={closing.reload}>
            {range && closingPath && <>
              <div className="cards cash-metrics">
                <Metric label="Saldo anterior" value={range.openingBalance}/>
                <Metric label="Entradas do período" value={range.credits} flow="entry"/>
                <Metric label="Saídas do período" value={range.debits} flow="exit"/>
                <Metric label="Saldo final do período" value={range.balance}/>
              </div>
              {range.opened && <p className="muted">Abertura de {currency(range.opened.amount)} registrada em {showDate(range.opened.date)} · {range.opened.author}</p>}
              <div><button className="secondary" disabled={print.pending} onClick={() => void print.run(async () => {
                const report = await api<ClosingReport>(closingPath + '&details=1');
                flushSync(() => setPrintable({ period, report }));
                window.print();
              }, '')}><Printer size={17}/>{print.pending ? 'Preparando…' : 'Imprimir ' + title.toLowerCase()}</button></div>
            </>}
          </Load>
        </> : <Load {...summary} retry={summary.reload}>
          {summary.data && <>
            <h2>Resumo geral</h2>
            <div className="cards cash-metrics">
              <Metric label="Saldo geral" value={summary.data.balance}/>
              <Metric label="Total de entradas" value={summary.data.credits} flow="entry"/>
              <Metric label="Total de saídas" value={summary.data.debits} flow="exit"/>
            </div>
            {summary.data.opening && <p className="muted">Abertura de {currency(summary.data.opening.amount)} em {showDate(summary.data.opening.date)} · {summary.data.opening.author}</p>}
          </>}
        </Load>}
        <FormStatus action={print}/>
      </section>
      {writable && <div>
        <button className="secondary" type="button" aria-expanded={managing} onClick={() => setManaging(value => !value)}>
          <ListFilter size={16} aria-hidden="true"/>{managing ? 'Fechar gerenciamento' : 'Gerenciar lançamentos'}
        </button>
      </div>}
      {writable && managing && <Load {...summary} retry={summary.reload}>
        {summary.data && <CashForm key={String(Boolean(summary.data.opening))} opened={Boolean(summary.data.opening)}
          minDate={summary.data.opening?.date} fiscal={can(user,'fiscal.read')} onSaved={refresh} onExpired={relock}/>}
      </Load>}
      <section className="panel stack">
        <h2>{period ? (daily ? 'Movimentações do dia' : 'Movimentações do mês') : 'Todas as movimentações'}</h2>
        <SearchBar onSubmit={list.apply} placeholder="Descrição do lançamento">
          {!period && <>
            <Field label="De" name="from" type="date" defaultValue={list.params.get('from') ?? undefined}/>
            <Field label="Até" name="to" type="date" defaultValue={list.params.get('to') ?? undefined}/>
          </>}
          <Field label="Tipo" name="kind" options={[option('','Todos'),option('entrada','Entradas'),option('saída','Saídas')]}/>
        </SearchBar>
        <Load loading={closing.loading || entries.loading} error={closing.error ?? entries.error} retry={closing.error ? closing.reload : entries.reload}>
          {!entries.data?.rows.length ? <Empty>Nenhuma movimentação neste período.</Empty> : entries.data.rows.map(row =>
            <Entry key={row.id} row={row} writable={writable && managing} onSaved={refresh} onExpired={relock}/>)}
          <Pager page={list.page} setPage={list.setPage} more={entries.data?.more}/>
        </Load>
      </section>
    </div>
    {printable && <PrintedClosing {...printable}/>}
  </>;
}
export function CashClosingPage({ user, mode }: { user: SessionUser; mode: Period }) {
  const daily = mode === 'day';
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('date') || (daily ? today() : today().slice(0, 7)));
  const unlocked = user.cashUntil > Date.now();
  const query = new URLSearchParams({ mode, date: selected, details: '1' });
  const closing = useQuery<ClosingReport>(unlocked ? 'cash/closing?' + query : null);
  return <>
    <Heading title={daily ? 'Fechamento do dia' : 'Fechamento do mês'}/>
    <div className="stack">
      <div className="actions no-print">
        <Link className="secondary" to="/caixa">Voltar ao caixa</Link>
        {unlocked && <Field label={daily ? 'Data do fechamento' : 'Mês do fechamento'} type={daily ? 'date' : 'month'} value={selected}
          onChange={event => { if (event.target.value) setSelected(event.target.value); }}/>}
        {unlocked && closing.data && <PrintButton/>}
      </div>
      {unlocked ? <Load {...closing} retry={closing.reload}>
        {closing.data && <PrintedClosing period={mode} report={closing.data} preview/>}
      </Load> : <Empty>Volte ao caixa para informar a senha do caixa.</Empty>}
    </div>
  </>;
}
function PrintedClosing({ period, report, preview }: { period: Period; report: ClosingReport; preview?: boolean }) {
  const title = period === 'day' ? 'Fechamento do dia' : 'Fechamento do mês';
  const date = report.from === report.to ? showDate(report.from) : showDate(report.from) + ' a ' + showDate(report.to);
  return <PrintDocument company={report.company} title={title} date={date} className={'cash-report' + (preview ? '' : ' document-print-only')}>
    <DocumentTotals label="Saldo final" value={cashAmount(report.balance)} lines={[
      { label:'Saldo anterior', value:cashAmount(report.openingBalance) },
      ...(report.opened ? [{ label:'Abertura no período', value:currency(report.opened.amount) }] : []),
      { label:'Entradas', value:<span className="cash-flow-entry">{cashAmount(report.credits,'entry')}</span> },
      { label:'Saídas', value:<span className="cash-flow-exit">{cashAmount(report.debits,'exit')}</span> }
    ]}/>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Movimentações do fechamento"><table>
      <thead><tr><th scope="col">Data</th><th scope="col">Lançamento</th><th scope="col">Tipo</th><th scope="col" className="numeric">Valor</th></tr></thead>
      <tbody>{report.rows.length ? report.rows.map(row => <tr key={row.id}>
        <td>{showDate(row.date)}</td>
        <td>#{row.id} · {row.description}{row.reversalOf ? ' · Estorno de #' + row.reversalOf : ''}</td>
        <td>{cashFlow[movementFlow(row)].label}</td>
        <td className={`numeric cash-flow-${movementFlow(row)}`}>{cashAmount(row.amount,movementFlow(row))}</td>
      </tr>) : <tr><td colSpan={4}>Nenhuma movimentação neste período.</td></tr>}</tbody>
    </table></div>
    <p className="document-footer">Gerado em {showTime(report.generatedAt)}</p>
  </PrintDocument>;
}
function Metric({ label, value, flow }: { label: string; value: number; flow?: CashFlow }) {
  const Icon = flow ? cashFlow[flow].icon : Wallet;
  return <div className={`cash-metric cash-flow-${flow ?? 'balance'}`}>
    <div className="cash-metric-header"><span>{label}</span><span className="cash-flow-icon"><Icon size={18} aria-hidden="true"/></span></div>
    <strong className="cash-value">{cashAmount(value,flow)}</strong>
  </div>;
}

function CashForm({ opened, minDate, fiscal, onSaved, onExpired }: { opened: boolean; minDate?: string; fiscal: boolean; onSaved: () => void; onExpired: () => void }) {
  const action = useAction();
  const request = useRef(crypto.randomUUID());
  const [count, setCount] = useState(0);
  useEffect(() => { if (action.error instanceof ApiError && action.error.field === 'reauth') onExpired(); }, [action.error, onExpired]);
  return <form className="panel stack" key={count} onSubmit={event => action.submit(event, async data => {
    const amount = moneyValue(data.get('amount'), 'amount');
    await api(opened ? 'cash/entries' : 'cash/opening', 'POST', { ...Object.fromEntries(data), amount, requestKey: request.current });
    request.current = crypto.randomUUID();
    setCount(value => value + 1);
    onSaved();
  }, opened ? 'Lançamento confirmado.' : 'Saldo inicial confirmado.')}>
    <h2>{opened ? 'Novo lançamento' : 'Saldo de abertura'}</h2>
    <fieldset className="form-grid" disabled={action.pending}>
      {opened && <Field name="kind" label="Tipo" options={[option('entrada','Entrada'),option('saída','Saída')]} error={action.error}/>}
      <Money name="amount" label={opened ? 'Valor' : 'Saldo inicial'} error={action.error} required/>
      <Field name="date" label="Data" type="date" defaultValue={minDate && minDate > today() ? minDate : today()} min={minDate} required error={action.error}/>
      {opened && <>
        <Field name="description" label="Descrição" maxLength={600} required error={action.error}/>
        <Picker type="services" name="serviceId" label="Serviço" error={action.error}/>
        {fiscal ? <Picker type="documents" name="documentId" label="Documento" error={action.error}/> :
          <Field type="number" name="documentId" label="Identificador do documento" min={1} error={action.error}/>}
      </>}
    </fieldset>
    <FormStatus action={action}/>
    <div><button className="primary" disabled={action.pending}>{action.pending ? 'Confirmando…' : opened ? 'Confirmar lançamento' : 'Confirmar abertura'}</button></div>
  </form>;
}
function Entry({ row, writable, onSaved, onExpired }: { row: CashEntry; writable: boolean; onSaved: () => void; onExpired: () => void }) {
  const action = useAction();
  const [open, setOpen] = useState(false);
  const request = useRef(crypto.randomUUID());
  const flow = movementFlow(row);
  const { icon: Icon, label } = cashFlow[flow];
  useEffect(() => { if (action.error instanceof ApiError && action.error.field === 'reauth') onExpired(); }, [action.error, onExpired]);
  return <article className={`cash-entry cash-flow-${flow}`}>
    <div className="cash-entry-main">
      <span className="cash-flow-icon"><Icon size={18} aria-hidden="true"/></span>
      <div className="cash-entry-details">
        <strong>{row.description}</strong>
        <p className="cash-entry-meta"><span>#{row.id}</span><time dateTime={row.date}>{showDate(row.date)}</time><span>{row.author}</span></p>
        {!!row.automatic && <p>Lançado automaticamente na conclusão</p>}
        {(row.serviceId || row.documentId) && <p>{row.serviceId ? 'Serviço #' + row.serviceId + ' ' : ''}{row.documentId ? 'Documento #' + row.documentId : ''}</p>}
        {(row.reversalOf || row.reversedBy) && <p>{row.reversalOf ? 'Estorno do lançamento #' + row.reversalOf : 'Estornado pelo lançamento #' + row.reversedBy}</p>}
      </div>
      <div className="cash-entry-amount"><span>{label}</span><strong className="cash-value">{cashAmount(row.amount,flow)}</strong></div>
    </div>
    {writable && !row.reversalOf && !row.reversedBy && <div><button className="secondary danger" onClick={() => setOpen(value => !value)}>{open ? 'Fechar estorno' : 'Estornar'}</button></div>}
    {open && <form className="fields-inline" onSubmit={event => action.submit(event, async data => {
      await api('cash/entries/' + row.id + '/reverse', 'POST', { reason: data.get('reason'), requestKey: request.current });
      setOpen(false); onSaved();
    }, 'Estorno registrado.')}>
      <Field name="reason" label="Motivo do estorno" maxLength={500} required error={action.error}/>
      <button className="secondary danger" disabled={action.pending}>Confirmar estorno</button>
    </form>}
    {(action.error || action.success) && <FormStatus action={action}/>}
  </article>;
}
