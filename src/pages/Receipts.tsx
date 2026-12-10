import { useState } from 'react';
import { Printer } from 'lucide-react';
import { api, can, useQuery } from '../lib/api';
import type { Page, Receipt, Service, SessionUser } from '../lib/api';
import { currency, documentLabel } from '../lib/format';
import { Add, Empty, Field, FormStatus, Heading, Link, Load, Money, Pager, Picker, SearchBar, moneyValue, option, showDate, today, useAction, useList } from '../components/ui';
import { Brand } from './Account';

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
      {row && !mode && <>{row.snapshot && <Link className="secondary" to={base + '/imprimir'}><Printer size={16}/>Imprimir ou salvar PDF</Link>}
        {row.status === 'rascunho' && writable && <Link className="secondary" to={base + '/editar'}>Editar rascunho</Link>}</>}
    </div>
    <Load {...result} retry={result.reload}>
      {!id || (mode === 'editar' && row?.status === 'rascunho') ?
        <Load {...service} retry={service.reload}><ReceiptForm row={row} service={service.data} onSaved={saved => navigate('/recibos/' + saved.id, 'Rascunho salvo.')}/></Load> :
        row && (printable ? <ReceiptPrint row={row}/> : <>
          <section className="panel stack">
            <div className="toolbar"><h2>{row.snapshot?.client.name ?? row.clientName}</h2><strong>{row.status}</strong></div>
            <p>{showDate(row.date)} · {currency(row.amount)}{row.method && ' · ' + row.method}</p>
            {row.serviceId && <Link className="secondary" to={'/servicos/' + row.serviceId}>Ver serviço #{row.serviceId}</Link>}
            {row.description && <p>{row.description}</p>}
            {row.cancelReason && <p>Motivo do cancelamento: {row.cancelReason}</p>}
            {mode === 'editar' && <p>Somente rascunhos podem ser editados.</p>}
          </section>
          {writable && !mode && row.status !== 'cancelado' && <ReceiptActions key={row.version} row={row} reload={result.reload}/>}
        </>)}
    </Load>
  </div></>;
}
function ReceiptForm({ row, service, onSaved }: { row?: Receipt; service?: Service; onSaved: (row: Receipt) => void }) {
  const action = useAction();
  const clientId = row?.clientId ?? service?.clientId;
  const clientName = row?.clientName ?? service?.clientName;
  const [client, setClient] = useState(clientId);
  const linkedId = row?.serviceId ?? service?.id;
  return <form className="panel stack" onSubmit={event => action.submit(event, async data => {
    onSaved(await api<Receipt>(row ? 'receipts/' + row.id : 'receipts', row ? 'PUT' : 'POST', {
      ...Object.fromEntries(data), amount: moneyValue(data.get('amount'), 'amount', true), version: row?.version
    }));
  })}>
    <fieldset className="form-grid" disabled={action.pending}>
      <Picker type="clients" name="clientId" label="Cliente" required error={action.error} selected={clientId && clientName ? { id: clientId, name: clientName } : null} onSelect={value => setClient(value?.id)}/>
      {client && <Picker key={client} type="services" name="serviceId" label="Serviço" client={client} error={action.error} selected={client === clientId && linkedId ? { id: linkedId, name: service?.description || 'Serviço #' + linkedId } : null}/>}
      <Field name="date" label="Data do recebimento" type="date" required defaultValue={row?.date ?? today()} error={action.error}/>
      <Money name="amount" label="Valor recebido" value={row?.amount} error={action.error}/>
      <Field name="method" label="Forma de pagamento" options={[option('','Selecione'),...methods.map(value => option(value))]} defaultValue={row?.method} error={action.error}/>
      <Field name="description" label="Referência ou observação" multiline maxLength={600} defaultValue={row?.description} error={action.error}/>
    </fieldset>
    <FormStatus action={action}/>
    <div><button className="primary" disabled={action.pending}>Salvar rascunho</button></div>
  </form>;
}
function ReceiptActions({ row, reload }: { row: Receipt; reload: () => void }) {
  const action = useAction();
  const draft = row.status === 'rascunho';
  const [confirm, setConfirm] = useState(false);
  const [cancel, setCancel] = useState(false);
  const update = async (operation: string, body: object) => {
    await api('receipts/' + row.id + '/' + operation, 'POST', { ...body, version: row.version });
    setCancel(false);
    reload();
  };
  return <section className="panel stack">
    {draft && <div className="stack">
      <label className="check"><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)}/> Confirmo que o pagamento foi recebido</label>
      <div><button className="primary" disabled={!confirm || action.pending} onClick={() => void action.run(() => update('issue', { confirmed: confirm }))}>Emitir recibo</button></div>
    </div>}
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
function ReceiptPrint({ row }: { row: Receipt }) {
  if (!row.snapshot) return <Empty>O recibo fica disponível para impressão após a emissão.</Empty>;
  const { company, client, service } = row.snapshot;
  return <><div className="no-print"><button className="primary" onClick={() => window.print()}><Printer size={16}/>Imprimir ou salvar PDF</button></div>
    <article className="document stack">
      <header className="receipt-heading"><Brand decorative/><div><h2>{company.name}</h2><p>CNPJ {documentLabel(company.taxId)}</p><p>{[company.address, company.phone, company.email].filter(Boolean).join(' · ')}</p></div></header>
      <div><h3>Recibo de pagamento #{row.id}</h3><p>Recebido em {showDate(row.date)}</p></div>
      {row.status === 'cancelado' && <strong>RECIBO CANCELADO · {row.cancelReason}</strong>}
      <div><strong>{client.name}</strong><p>{[documentLabel(client.taxId), client.phone, client.address].filter(Boolean).join(' · ')}</p></div>
      {row.serviceId && <p>Serviço #{row.serviceId} · {service}</p>}
      {row.description && <p>{row.description}</p>}
      <p>Forma de pagamento: {row.method}</p><strong>Valor recebido: {currency(row.amount)}</strong>
    </article>
  </>;
}
