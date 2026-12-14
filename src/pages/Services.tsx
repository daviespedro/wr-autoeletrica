import { useState } from 'react';
import { Printer, Plus } from 'lucide-react';
import { api, can, useQuery, useReplayableWrite } from '../lib/api';
import { useUnsavedForm } from '../lib/unsaved';
import type { Item, Page, Service, SessionUser } from '../lib/api';
import { currency, documentLabel } from '../lib/format';
import { DocumentDetails, DocumentTotals, PrintButton, PrintDocument } from '../components/PrintDocument';
import { Add, Empty, Field, FormStatus, Heading, Link, Load, Money, Pager, Picker, SearchBar, Whatsapp, moneyValue, option, showDate, showTime, today, useAction, useList } from '../components/ui';

export const serviceStages = {
  waiting: 'Aguardando início', working: 'Em manutenção', finished: 'Finalizado', closed: 'Concluído', cancelled: 'Cancelado'
} as const;
export const confirmServicePayment = (total: number) => window.confirm(total > 0 ?
  `Confirma o recebimento integral de ${currency(total)}? O caixa registra apenas o valor ainda não lançado para este serviço.` :
  'Concluir este serviço com valor zero?');

function serviceStage(row: Service) {
  if (row.status === 'cancelado') return serviceStages.cancelled;
  if (row.status === 'concluído') return row.closed ? serviceStages.closed : serviceStages.finished;
  return row.started_at ? serviceStages.working : serviceStages.waiting;
}

export function Services({ user }: { user: SessionUser }) {
  const list = useList();
  const result = useQuery<Page<Service>>('services?' + list.query);
  return <><Heading title="Serviços"/><div className="stack">
    {can(user, 'services.write') && <div><Add to="/servicos/novo">Novo serviço</Add></div>}
    <section className="panel stack">
      <SearchBar onSubmit={list.apply} placeholder="Cliente, descrição ou número" dates>
        <Field label="Etapa" name="stage" options={[option('','Todas'), ...Object.entries(serviceStages).map(([value,label]) => option(value,label))]}/>
      </SearchBar>
      <Load {...result} retry={result.reload}>
        {!result.data?.rows.length ? <Empty/> : result.data.rows.map(row => <div className="record" key={row.id}>
          <div><strong>#{row.id} · {row.description || 'Sem descrição'}</strong><p>{row.clientName} · {showDate(row.date)} · {serviceStage(row)} · {currency(row.total)}</p></div>
          <Link className="secondary" to={'/servicos/' + row.id}>Ver serviço</Link>
        </div>)}
        <Pager page={list.page} setPage={list.setPage} more={result.data?.more}/>
      </Load>
    </section>
  </div></>;
}
export function ServicePage({ id, printable, user, navigate }: { id?: number; printable?: boolean; user: SessionUser; navigate: (to: string, message?: string) => void }) {
  const result = useQuery<Service>(id ? 'services/' + id : null);
  const row = result.data;
  const [dirty, setDirty] = useState(false);
  const writable = can(user, 'services.write');
  const editing = writable && (!id || row?.status === 'rascunho');
  const formKey = row ? JSON.stringify([row.id, row.clientId, row.date, row.description, row.labor, row.items]) : undefined;
  return <>
    <Heading title={id ? printable ? 'Comprovante de serviço' : 'Serviço #' + id : 'Novo serviço'}/>
    <div className="stack">
      <div className="actions no-print"><Link className="secondary" to={printable ? '/servicos/' + id : '/servicos'}>Voltar</Link>
        {row && !printable && <Link className="secondary" to={'/recibos/servico/' + row.id}>Recibos do serviço</Link>}
        {row?.status === 'concluído' && !printable && writable && <Link className="secondary" to={'/recibos/novo/' + row.id}>Novo recibo</Link>}
        {row?.snapshot && !printable && <Link className="secondary" to={`/servicos/${id}/comprovante`}><Printer size={16}/>Ver comprovante</Link>}
      </div>
      <Load {...result} retry={result.reload}>
        {printable && row ? <Receipt row={row}/> : <>
          {row && !editing && <div className="panel stack">
            <div className="toolbar"><h2>{row.clientName}</h2><span className="muted">{serviceStage(row)} · {showDate(row.date)}</span></div>
            <p>{row.description || 'Sem descrição'}</p>
            {row.items.length > 0 && <ItemsTable items={row.items}/>}
            <p>Mão de obra {currency(row.labor)} · <strong>Total {currency(row.total)}</strong></p>
            {row.cancelReason && row.canceledAt && <p className="muted">Cancelado em {showTime(row.canceledAt)}. Motivo: {row.cancelReason}</p>}
            {row.status === 'concluído' && can(user,'communication.write') && <Whatsapp client={row.clientId} event="serviço concluído" serviceId={row.id}/>}
          </div>}
          {editing && <ServiceForm key={formKey} row={row} onChange={() => setDirty(true)} onSaved={saved => {
            setDirty(false);
            navigate('/servicos/' + saved.id, saved.closed ? 'Serviço concluído. Caixa atualizado.' :
              saved.status === 'concluído' ? 'Manutenção finalizada.' : 'Serviço salvo com sucesso.');
            if (id) result.reload();
          }}/>}
          {writable && row && row.status !== 'cancelado' && <ServiceActions key={row.version} row={row} reload={result.reload} dirty={dirty}/>}
        </>}
      </Load>
    </div>
  </>;
}
function ServiceForm({ row, onSaved, onChange }: { row?: Service; onChange: () => void; onSaved: (value: Service) => void }) {
  const action = useAction();
  const write = useReplayableWrite();
  const setDirty = useUnsavedForm();
  const markChanged = () => { setDirty(true); onChange(); };
  const [items, setItems] = useState<{ key: string; item?: Item; picked?: number; price: number }[]>(() => (row?.items ?? []).map(item => ({ key: crypto.randomUUID(), item, price: item.unitPrice })));
  return <form className="panel stack" onChange={event => { if (event.target instanceof Element && event.target.hasAttribute('name')) markChanged(); }} onSubmit={event => {
    const { submitter } = event.nativeEvent as SubmitEvent;
    const advance = submitter instanceof HTMLButtonElement && submitter.name === 'advance' ? submitter.value : undefined;
    action.submit(event, async data => {
      const values = Object.fromEntries(data);
      const draft = {
        clientId: values.clientId, date: values.date, description: values.description, labor: moneyValue(data.get('labor'), 'labor'), version: row?.version,
        items: items.map((entry, index) => ({
          partId: data.get('item-' + entry.key), quantity: Number(data.get('quantity-' + entry.key)),
          unitPrice: moneyValue(data.get('price-' + entry.key), 'items.' + index + '.unitPrice')
        }))
      };
      const closing = advance === 'close';
      const total = draft.items.reduce((sum, item) => sum + item.quantity * (item.unitPrice ?? 0), draft.labor ?? 0);
      if (closing && !confirmServicePayment(total)) return;
      const saved = await write<Service>(row ? 'services/' + row.id : 'services', row ? 'PUT' : 'POST', {
        ...draft, ...(advance && { advance }), ...(closing && { confirmed: true })
      });
      setDirty(false);
      onSaved(saved);
    }, '');
  }}>
    <div className="toolbar">
      <h2>{row ? 'Editar serviço' : 'Dados do atendimento'}</h2>
      {row && <span className="muted">{serviceStage(row)}</span>}
    </div>
    <div className="form-grid">
      <Picker onSelect={markChanged} type="clients" name="clientId" label="Cliente" required error={action.error} selected={row ? { id: row.clientId, name: row.clientName } : null}/>
      <Field label="Data do atendimento" name="date" type="date" required defaultValue={row?.date ?? today()} error={action.error}/>
      <Field label="Descrição do trabalho" name="description" multiline maxLength={3000} defaultValue={row?.description} error={action.error}/>
      <Money name="labor" label="Mão de obra" value={row?.labor ?? 0} required error={action.error}/>
    </div>
    <div className="toolbar"><h3>Peças utilizadas</h3><button type="button" className="secondary" onClick={() => { markChanged(); setItems(value => [...value, { key: crypto.randomUUID(), price: 0 }]); }}><Plus size={16}/>Adicionar peça</button></div>
    {items.map((entry, index) => <div className="item stack" key={entry.key}>
      <div className="form-grid">
        <Picker type="parts" name={'item-' + entry.key} label={'Peça ' + (index + 1)} required field={`items.${index}.partId`} error={action.error} selected={entry.item ? { id: entry.item.partId, name: entry.item.name, code: entry.item.code } : null}
          onSelect={part => { markChanged(); setItems(values => values.map(value => value.key === entry.key ? { ...value, picked: part?.id, price: part?.price ?? 0 } : value)); }}/>
        <Field label="Quantidade" name={'quantity-' + entry.key} field={`items.${index}.quantity`} type="number" required min={1} max={100000} defaultValue={entry.item?.quantity ?? 1} error={action.error}/>
        <Money key={entry.picked ?? entry.item?.partId} name={'price-' + entry.key} label="Preço unitário" field={`items.${index}.unitPrice`} value={entry.price} required error={action.error}/>
      </div>
      <div><button type="button" className="secondary danger" onClick={() => { markChanged(); setItems(values => values.filter(value => value.key !== entry.key)); }}>Remover peça</button></div>
    </div>)}
    {row && <div><strong>Total registrado {currency(row.total)}</strong></div>}
    <FormStatus action={action}/>
    <div className="actions">
      <button className="secondary" disabled={action.pending}>{action.pending ? 'Salvando…' : row?.started_at ? 'Salvar serviço' : 'Salvar rascunho'}</button>
      {row && <button className="secondary" name="advance" value="complete" disabled={action.pending}>Finalizar manutenção</button>}
      <button className="primary" name="advance" value="close" disabled={action.pending}>Concluir serviço</button>
    </div>
  </form>;
}
function ServiceActions({ row, reload, dirty }: { row: Service; reload: () => void; dirty: boolean }) {
  const action = useAction();
  const [cancel, setCancel] = useState(false);
  return <section className="panel stack">
    <div className="actions">
      {row.status === 'rascunho' && !row.started_at && <button className="secondary" disabled={action.pending || dirty} onClick={() => void action.run(async () => {
          await api('services/' + row.id + '/start', 'POST', { version: row.version }); reload();
      })}>Iniciar manutenção</button>}
      {row.status === 'concluído' && !row.closed && <button className="primary" disabled={action.pending} onClick={() => {
        if (confirmServicePayment(row.total)) void action.run(async () => {
          await api('services/' + row.id + '/close', 'POST', { version: row.version, confirmed: true });
          reload();
        }, 'Serviço concluído. Caixa atualizado.');
      }}>Concluir serviço</button>}
      {row.status === 'rascunho' && !row.started_at ? <button className="secondary danger" disabled={action.pending} onClick={() => {
        if (window.confirm('Descartar este rascunho de serviço?')) void action.run(async () => {
          await api('services/' + row.id + '/cancel', 'POST', { version: row.version, discard: true }); reload();
        });
      }}>Descartar rascunho</button> : <button className="secondary danger" onClick={() => setCancel(value => !value)}>{cancel ? 'Fechar cancelamento' : 'Cancelar serviço'}</button>}
    </div>
    {dirty && row.status === 'rascunho' && !row.started_at && <p className="muted">Salve as alterações antes de iniciar a manutenção.</p>}
    {cancel && <form className="stack" onSubmit={event => action.submit(event, async data => {
      await api('services/' + row.id + '/cancel', 'POST', { version: row.version, reason: data.get('reason') }); reload();
    })}><Field name="reason" label="Motivo do cancelamento" required maxLength={600} error={action.error}/>
      <div><button className="secondary danger" disabled={action.pending}>Confirmar cancelamento</button></div>
    </form>}
    <FormStatus action={action}/>
  </section>;
}
function ItemsTable({ items }: { items: Item[] }) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Peças do serviço">
    <table><thead><tr><th scope="col">Peça</th><th scope="col" className="numeric">Qtd.</th><th scope="col" className="numeric">Unitário</th><th scope="col" className="numeric">Subtotal</th></tr></thead>
      <tbody>{items.map((item, index) => <tr key={index}><td>{item.code} · {item.name}</td><td className="numeric">{item.quantity}</td><td className="numeric">{currency(item.unitPrice)}</td><td className="numeric">{currency(item.subtotal)}</td></tr>)}</tbody>
    </table>
  </div>;
}
function Receipt({ row }: { row: Service }) {
  if (!row.snapshot) return <Empty>O comprovante fica disponível após a conclusão do serviço.</Empty>;
  const { company, client } = row.snapshot;
  return <>
    <div className="no-print"><PrintButton/></div>
    <PrintDocument company={company} title="Comprovante de serviço" reference={'Serviço #' + row.id + ' · Sem valor fiscal'} date={showDate(row.date)}>
      {row.status === 'cancelado' && <p className="document-status"><strong>Serviço cancelado</strong></p>}
      <DocumentDetails fields={[{ label:'Cliente', value:<><strong>{client.name}</strong><br/>{[documentLabel(client.taxId), client.phone, client.address].filter(Boolean).join(' · ')}</> }]}/>
      {row.description && <section className="document-section"><h3>Serviço realizado</h3><p>{row.description}</p></section>}
      {row.items.length > 0 && <ItemsTable items={row.items}/>}
      <DocumentTotals lines={[{ label:'Mão de obra', value:currency(row.labor) }]} label="Total do serviço" value={currency(row.total)}/>
    </PrintDocument>
  </>;
}
