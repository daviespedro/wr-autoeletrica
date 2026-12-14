import { useState } from 'react';
import { FileText } from 'lucide-react';
import { can, useQuery, useReplayableWrite } from '../lib/api';
import { useUnsavedForm } from '../lib/unsaved';
import type { Page, Receipt, Service, SessionUser } from '../lib/api';
import { currency, documentLabel, phoneLabel } from '../lib/format';
import { Add, Empty, Field, FormStatus, Heading, Link, Load, Money, Pager, Picker, SearchBar, moneyValue, option, showDate, today, useAction, useList } from '../components/ui';
import { PrintButton, PrintDocument } from '../components/PrintDocument';

const statuses = ['rascunho','emitido','cancelado'];
const methods = ['Pix','Dinheiro','Cartão de crédito','Cartão de débito','Transferência','Outro'];
export function Receipts({ user, serviceId }: { user: SessionUser; serviceId?: number }) {
  const list = useList();
  const filters = new URLSearchParams(list.query);
  if (serviceId) filters.set('serviceId', String(serviceId));
  const result = useQuery<Page<Receipt>>('receipts?' + filters);
  return <><Heading title={serviceId ? 'Recibos do serviço #' + serviceId : 'Recibos de pagamento'}/><div className="stack">
    <div className="actions">
      {serviceId && <Link className="secondary" to={'/servicos/' + serviceId}>Voltar ao serviço</Link>}
      {can(user,'services.write') && <Add to={'/recibos/novo' + (serviceId ? '/' + serviceId : '')}>Novo recibo</Add>}
    </div>
    <section className="panel stack">
      <SearchBar onSubmit={list.apply} placeholder="Cliente, descrição ou número" dates>
        <Field name="status" label="Estado" options={[option('','Todos'), ...statuses.map(value => option(value))]}/>
      </SearchBar>
      <Load {...result} retry={result.reload}>
        {!result.data?.rows.length ? <Empty>Nenhum recibo encontrado.</Empty> : result.data.rows.map(row => <div className="record" key={row.id}>
          <div><strong>#{row.id} · {row.clientName}</strong><p>{showDate(row.date)} · {row.status} · {currency(row.amount)}</p></div>
          <Link className="secondary" to={'/recibos/' + row.id}>{row.status === 'rascunho' ? 'Abrir rascunho' : 'Ver recibo'}</Link>
        </div>)}
        <Pager page={list.page} setPage={list.setPage} more={result.data?.more}/>
      </Load>
    </section>
  </div></>;
}
export function ReceiptPage({ id, serviceId, mode, user, navigate }: { id?: number; serviceId?: number; mode?: string; user: SessionUser; navigate: (to: string, flash?: string) => void }) {
  const result = useQuery<Receipt>(id ? 'receipts/' + id : null);
  const service = useQuery<Service>(serviceId ? 'services/' + serviceId : null);
  const row = result.data;
  const base = '/recibos/' + id;
  const printable = mode === 'imprimir';
  const writable = can(user,'services.write');
  return <><Heading title={id ? 'Recibo de pagamento #' + id : 'Novo recibo de pagamento'}/><div className="stack">
    <div className="actions no-print">
      <Link className="secondary" to={id && mode ? base : serviceId ? '/servicos/' + serviceId : '/recibos'}>Voltar</Link>
      {row && !mode && <>{row.snapshot && <Link className="primary" to={base + '/imprimir'}><FileText size={16} aria-hidden="true"/>Ver recibo</Link>}
        {row.snapshot && row.serviceId && <Link className="secondary" to={'/servicos/' + row.serviceId}>Ver serviço #{row.serviceId}</Link>}
        {row.status === 'rascunho' && writable && <Link className="secondary" to={base + '/editar'}>Editar rascunho</Link>}</>}
      {printable && row?.snapshot && <PrintButton/>}
    </div>
    <Load {...result} retry={result.reload}>
      {!id || (mode === 'editar' && row?.status === 'rascunho') ?
        <Load {...service} retry={service.reload}><ReceiptForm row={row} service={service.data} onSaved={saved => navigate('/recibos/' + saved.id, 'Rascunho do recibo salvo com sucesso.')}/></Load> :
        row && <>
          {mode === 'editar' && <p>Somente rascunhos podem ser editados.</p>}
          {row.snapshot ? <ReceiptDocument row={row} snapshot={row.snapshot}/> : printable ?
            <Empty>O recibo fica disponível para impressão após a emissão.</Empty> : <section className="panel stack">
            <div className="toolbar"><h2>{row.clientName}</h2><strong>{row.status}</strong></div>
            <p>{showDate(row.date)} · {currency(row.amount)}{row.method && ' · ' + row.method}</p>
            {row.serviceId && <Link className="secondary" to={'/servicos/' + row.serviceId}>Ver serviço #{row.serviceId}</Link>}
            {row.description && <p>{row.description}</p>}
            {row.cancelReason && <p>Motivo do cancelamento: {row.cancelReason}</p>}
          </section>}
          {writable && !mode && row.status !== 'cancelado' && <ReceiptActions key={row.version} row={row} reload={result.reload}/>}
        </>}
    </Load>
  </div></>;
}
function ReceiptForm({ row, service, onSaved }: { row?: Receipt; service?: Service; onSaved: (row: Receipt) => void }) {
  const action = useAction();
  const write = useReplayableWrite();
  const setDirty = useUnsavedForm();
  const clientId = row?.clientId ?? service?.clientId;
  const clientName = row?.clientName ?? service?.clientName;
  const [client, setClient] = useState(clientId);
  const linkedId = row?.serviceId ?? service?.id;
  return <form className="panel stack" onChange={() => setDirty(true)} onSubmit={event => action.submit(event, async data => {
    const saved = await write<Receipt>(row ? 'receipts/' + row.id : 'receipts', row ? 'PUT' : 'POST', {
      ...Object.fromEntries(data), amount: moneyValue(data.get('amount'), 'amount', true), version: row?.version
    });
    setDirty(false);
    onSaved(saved);
  })}>
    <fieldset className="form-grid" disabled={action.pending}>
      <Picker type="clients" name="clientId" label="Cliente" required error={action.error} selected={clientId && clientName ? { id: clientId, name: clientName } : null} onSelect={value => setClient(value?.id)}/>
      {client && <Picker key={client} type="services" name="serviceId" label="Serviço" client={client} error={action.error} selected={client === clientId && linkedId ? { id: linkedId, name: service?.description || 'Serviço #' + linkedId } : null}/>}
      <PaymentFields row={row} error={action.error}/>
      <Field name="description" label="Referência ou observação" multiline maxLength={600} defaultValue={row?.description} error={action.error}/>
    </fieldset>
    <FormStatus action={action}/>
    <div><button className="primary" disabled={action.pending}>Salvar rascunho</button></div>
  </form>;
}
function PaymentFields({ row, error, issuing }: { row?: Receipt; error?: Error; issuing?: boolean }) {
  return <>
    <Field name="date" label="Data do recebimento" type="date" required max={issuing ? today() : undefined} defaultValue={row?.date ?? today()} error={error}/>
    <Money name="amount" label="Valor recebido" value={row?.amount || undefined} required={issuing} error={error}/>
    <Field name="method" label="Forma de pagamento" required={issuing}
      options={[option('','Selecione'),...methods.map(value => option(value))]} defaultValue={row?.method} error={error}/>
  </>;
}
function ReceiptActions({ row, reload }: { row: Receipt; reload: () => void }) {
  const action = useAction();
  const write = useReplayableWrite();
  const draft = row.status === 'rascunho';
  const [confirm, setConfirm] = useState(false);
  const [cancel, setCancel] = useState(false);
  const setDirty = useUnsavedForm();
  const update = async (operation: string, body: object) => {
    await write('receipts/' + row.id + '/' + operation, 'POST', { ...body, version: row.version });
    setDirty(false);
    setCancel(false);
    reload();
  };
  return <section className="panel stack no-print">
    {draft && <form className="stack" onChange={() => setDirty(true)} onSubmit={event => action.submit(event, data =>
      update('issue', { confirmed: confirm, payment: {
        amount: moneyValue(data.get('amount'), 'amount'), method: data.get('method'), date: data.get('date')
      } }))}>
      <fieldset className="form-grid" disabled={action.pending}>
        <legend>Dados do pagamento</legend>
        <PaymentFields row={row} error={action.error} issuing/>
      </fieldset>
      <label className="check"><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)}/> Confirmo que o pagamento foi recebido</label>
      <div><button className="primary" disabled={!confirm || action.pending}>{action.pending ? 'Emitindo…' : 'Emitir recibo'}</button></div>
    </form>}
    <div><button className="secondary danger" disabled={action.pending} onClick={() => {
      if (!draft) setCancel(value => !value);
      else if (window.confirm('Descartar este rascunho de recibo?')) void action.run(() => update('cancel', {}));
    }}>{draft ? 'Descartar rascunho' : cancel ? 'Fechar cancelamento' : 'Cancelar recibo'}</button></div>
    {cancel && <form className="stack" onSubmit={event => action.submit(event, data => update('cancel', { reason: data.get('reason') }))}>
      <Field name="reason" label="Motivo do cancelamento" required maxLength={600} error={action.error}/>
      <div><button className="secondary danger" disabled={action.pending}>Confirmar cancelamento</button></div>
    </form>}
    <FormStatus action={action}/>
  </section>;
}
function ReceiptDocument({ row, snapshot }: { row: Receipt; snapshot: NonNullable<Receipt['snapshot']> }) {
  const { company, client, service } = snapshot;
  const canceled = row.status === 'cancelado';
  return <PrintDocument className="payment-receipt" company={company} title="Recibo de pagamento"
    reference={'Nº ' + row.id} date={'Recebido em ' + showDate(row.date)}>
    {canceled && <section className="receipt-canceled">
      <h3>Recibo cancelado</h3>
      {row.cancelReason && <p>{row.cancelReason}</p>}
    </section>}
    <dl className="receipt-payment">
      <div><dt>{canceled ? 'Valor original' : 'Valor recebido'}</dt><dd className="receipt-amount">{currency(row.amount)}</dd></div>
      <div><dt>Forma de pagamento</dt><dd>{row.method}</dd></div>
    </dl>
    <section className="receipt-payer">
      <h3>Recebido de</h3>
      <strong>{client.name}</strong>
      {client.taxId && <p>{client.taxId.length === 11 ? 'CPF ' : 'CNPJ '}{documentLabel(client.taxId)}</p>}
      {client.phone && <p>{phoneLabel(client.phone)}</p>}
      {client.address && <p>{client.address}</p>}
    </section>
    {(row.serviceId || row.description) && <section className="document-section receipt-reference">
      <h3>Referência do pagamento</h3>
      {row.serviceId && <p><strong>Serviço #{row.serviceId}</strong>{service && ' · ' + service}</p>}
      {row.description && <p>{row.description}</p>}
    </section>}
    {!canceled && <footer className="receipt-signature"><span>Assinatura do responsável</span></footer>}
  </PrintDocument>;
}
