import { useState } from 'react';
import { Download, Plus, Printer } from 'lucide-react';
import { api, ApiError, can, useQuery, useReplayableWrite } from '../lib/api';
import { useUnsavedForm } from '../lib/unsaved';
import type { Company, Page, SessionUser } from '../lib/api';
import { serializeAttachment, fileTypes } from '../lib/attachments';
import { currency, numberLabel } from '../lib/format';
import { DocumentDetails, DocumentTotals, PrintButton, PrintDocument } from '../components/PrintDocument';
import { Add, Empty, Field, FormStatus, Heading, Link, Load, Money, Picker, SearchBar, moneyValue, option, showTime, useAction, useList } from '../components/ui';

type Vehicle = { id:string; cliente_id:number; clientName:string; placa:string; modelo:string; marca:string; ano:number|null; cor:string; version:number };
type Item = { id?:string; tipo:'peca'|'servico'; descricao:string; quantidade:number; valor_unitario:number; subtotal?:number };
type QuoteResult = 'pendente' | 'aprovado' | 'negado';
type Quote = {
  id:string; numero:number; cliente_id:number; clientName:string; veiculo_id:string; placa:string; modelo:string;
  status:string; resultado:QuoteResult|null; descricao_problema:string; desconto:number; desconto_percentual:number|null;
  valor_total:number; observacoes:string; updated_at:string; version:number;
  items:Item[]; attachments:{id:number; filename:string; category:string; pending_delete:number}[];
};
const categories = ['Nota fiscal','Boleto','Outro'];
const resultLabels: Record<QuoteResult, string> = { pendente:'Sem resposta', aprovado:'Aprovado', negado:'Negado' };
const quoteResult = (quote?: Quote): QuoteResult => quote?.resultado ?? (quote?.status === 'aprovado' ? 'aprovado' : 'pendente');

export function WorkshopList({ mode, user }: {mode:'quotes'|'vehicles'; user:SessionUser}) {
  const quotes = mode === 'quotes';
  const root = quotes ? '/orcamentos' : '/veiculos';
  const list = useList();
  const [previous, setPrevious] = useState<(Quote|Vehicle)[]>([]);
  const result = useQuery<Page<Quote|Vehicle>>(mode + '?' + list.query);
  const rows = [...new Map([...previous, ...(result.data?.rows ?? [])].map(row => [row.id, row])).values()];
  return <><Heading title={quotes ? 'Orçamentos' : 'Veículos'}/><div className="stack">
    {can(user,'services.write') && <div className="actions"><Add to={root + '/novo'}>{quotes ? 'Novo orçamento' : 'Cadastrar veículo'}</Add>
      {quotes && <Link className="secondary" to="/veiculos">Ver veículos</Link>}</div>}
    <section className="panel stack">
      <SearchBar onSubmit={event => { setPrevious([]); list.apply(event); }} placeholder={quotes ? 'Placa, cliente ou número' : 'Placa, modelo ou cliente'}/>
      {rows.map(row => <div key={row.id} className="record">
          <div><strong>{'numero' in row ? '#' + row.numero + ' · ' : ''}{row.placa} · {row.modelo}</strong>
            <p>{row.clientName}{'numero' in row && <>
              {row.status === 'cancelado' ? ' · Cancelado' : quoteResult(row) !== 'pendente' && ' · ' + resultLabels[quoteResult(row)]}
              {typeof row.valor_total === 'number' && ' · ' + currency(row.valor_total)}
            </>}</p></div>
          <Link className="secondary" to={root + '/' + row.id}>{quotes ? 'Abrir orçamento' : 'Abrir cadastro'}</Link>
        </div>)}
      <Load {...result} retry={result.reload}>
        {!rows.length && <Empty/>}
        {result.data?.more && <div><button className="secondary" onClick={() => {
          setPrevious(rows);
          list.setPage(list.page + 1);
        }}>Carregar mais</button></div>}
      </Load>
    </section>
  </div></>;
}

export function VehiclePage({ id, user, navigate }: {id?:string; user:SessionUser; navigate:(to:string, message?:string)=>void}) {
  const result = useQuery<Vehicle>(id ? 'vehicles/'+id : null);
  const action = useAction();
  const vehicle = result.data;
  return <><Heading title={vehicle?.placa ?? (id ? 'Cadastro do veículo' : 'Cadastrar veículo')}/>
    <div className="stack"><div><Link className="secondary" to="/veiculos">Voltar para veículos</Link></div>
      <Load {...result} retry={result.reload}>
        <form className="panel stack" key={vehicle?.version} onSubmit={event => action.submit(event, async data => {
          const { id: savedId } = await api<{id:string}>(id ? 'vehicles/'+id : 'vehicles', id ? 'PUT' : 'POST', {
            ...Object.fromEntries(data), ano: data.get('ano') ? Number(data.get('ano')) : null, version:vehicle?.version
          });
          navigate('/veiculos/'+savedId, 'Veículo salvo com sucesso.');
          if (id) result.reload();
        }, '')}>
          <fieldset className="form-grid" disabled={!can(user,'services.write') || action.pending}>
            <Picker type="clients" name="cliente_id" label="Cliente" required selected={vehicle ? {id:vehicle.cliente_id,name:vehicle.clientName} : null} error={action.error}/>
            <Field name="placa" label="Placa" defaultValue={vehicle?.placa} maxLength={9} required error={action.error}
              autoCapitalize="characters" spellCheck={false} onChange={event => {
                const input = event.currentTarget;
                input.value = input.value.toUpperCase();
              }}/>
            <Field name="modelo" label="Modelo" defaultValue={vehicle?.modelo} required error={action.error}/>
            <Field name="marca" label="Marca" defaultValue={vehicle?.marca} error={action.error}/>
            <Field name="ano" label="Ano (opcional)" type="number" min={1900} max={2100} defaultValue={vehicle?.ano ?? ''} error={action.error}/>
            <Field name="cor" label="Cor" defaultValue={vehicle?.cor} error={action.error}/>
          </fieldset>
          <FormStatus action={action}/>
          {can(user,'services.write') && <div><button className="primary" disabled={action.pending}>Salvar veículo</button></div>}
        </form>
      </Load>
    </div></>;
}
export function QuotePage({ id, user, companyName, printable, navigate }: {
  id?:string; user:SessionUser; companyName:string; printable?:boolean; navigate:(path:string, message?:string)=>void;
}) {
  const result = useQuery<Quote>(id ? 'quotes/'+id : null);
  const company = useQuery<Company>(printable && can(user,'company.read') ? 'company' : null);
  const quote = result.data;
  return <><Heading title={quote ? 'Orçamento #' + quote.numero : id ? 'Orçamento' : 'Novo orçamento'}/>
    <div className="stack">
      <div className="actions no-print">
        <Link className="secondary" to={printable ? '/orcamentos/' + id : '/orcamentos'}>{printable ? 'Voltar ao orçamento' : 'Voltar para orçamentos'}</Link>
        {quote && printable && <PrintButton/>}
      </div>
      <Load {...result} retry={result.reload}>{null}</Load>
      {printable ? quote && <PrintedQuote quote={quote} company={company.data ?? { name:companyName }}/> : <>
        {(!id || quote) && can(user,'services.read') && <QuoteForm key={quote?.version} quote={quote} user={user}
          saved={savedId => {
            navigate('/orcamentos/'+savedId, 'Orçamento salvo com sucesso.');
            if (id) result.reload();
          }}/>}
        {quote && can(user,'fiscal.read') && <QuoteAttachments quote={quote} user={user} reload={result.reload}/>}
      </>}
    </div></>;
}
function PrintedQuote({ quote, company }: { quote: Quote; company: Pick<Company,'name'> | Company }) {
  const discountLabel = quote.desconto_percentual == null ? 'Desconto' :
    'Desconto (' + (quote.desconto_percentual / 100).toLocaleString('pt-BR', { maximumFractionDigits:2 }) + '%)';
  return <PrintDocument company={company} title="Orçamento" reference={'Orçamento #' + quote.numero} date={'Atualizado em ' + showTime(quote.updated_at)}>
    {quote.status === 'cancelado' && <p className="document-status"><strong>Orçamento cancelado</strong></p>}
    <DocumentDetails fields={[
      { label:'Cliente', value:<strong>{quote.clientName}</strong> },
      { label:'Veículo', value:quote.modelo + ' · ' + quote.placa }
    ]}/>
    {quote.descricao_problema && <section className="document-section"><h3>Descrição do problema</h3><p>{quote.descricao_problema}</p></section>}
    <section className="document-section">
      <h3>Peças e serviços</h3>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Peças e serviços do orçamento"><table>
        <thead><tr><th scope="col">Item</th><th scope="col" className="numeric">Qtd.</th><th scope="col" className="numeric">Unitário</th><th scope="col" className="numeric">Subtotal</th></tr></thead>
        <tbody>{quote.items.length ? quote.items.map((item, index) => <tr key={item.id ?? index}>
          <td>{item.descricao}<small>{item.tipo === 'peca' ? 'Peça' : 'Serviço'}</small></td>
          <td className="numeric">{(item.quantidade / 1000).toLocaleString('pt-BR', { maximumFractionDigits:3 })}</td>
          <td className="numeric">{currency(item.valor_unitario)}</td>
          <td className="numeric">{currency(item.subtotal ?? Math.round(item.quantidade * item.valor_unitario / 1000))}</td>
        </tr>) : <tr><td colSpan={4}>Nenhum item registrado.</td></tr>}</tbody>
      </table></div>
    </section>
    <DocumentTotals label="Total do orçamento" value={currency(quote.valor_total)} lines={[
      { label:'Subtotal', value:currency(quote.valor_total + quote.desconto) },
      ...(quote.desconto || quote.desconto_percentual ? [{ label:discountLabel, value:currency(quote.desconto) }] : [])
    ]}/>
    {quote.observacoes && <section className="document-section"><h3>Observações</h3><p>{quote.observacoes}</p></section>}
  </PrintDocument>;
}
function QuoteForm({ quote, user, saved }: {quote?:Quote; user:SessionUser; saved:(id:string)=>void}) {
  const action = useAction();
  const write = useReplayableWrite();
  const [client, setClient] = useState(quote?.cliente_id);
  const setDirty = useUnsavedForm();
  const [itemRows, setItemRows] = useState(() => (quote?.items ?? []).map(value => ({ key:crypto.randomUUID(), value })));
  const [percentageMode, setPercentageMode] = useState(quote?.desconto_percentual != null);
  const writable = can(user,'services.write') && quote?.status !== 'concluido' && quote?.status !== 'cancelado';
  function addItem(tipo: Item['tipo']) {
    setDirty(true);
    setItemRows(rows => [...rows, { key:crypto.randomUUID(), value:{ tipo, descricao:'', quantidade:1000, valor_unitario:0 } }]);
  }
  return <form className="panel stack" onChange={() => setDirty(true)} onSubmit={event => action.submit(event, async data => {
    if (data.get('resultado') === 'aprovado' && !itemRows.length) {
      throw new ApiError('Inclua ao menos um item para aprovar o orçamento.', 422, 'items');
    }
    const discount = String(data.get('desconto') ?? '').trim();
    if (percentageMode && !/^\d{1,3}(?:[,.]\d{1,2})?$/.test(discount)) {
      throw new ApiError('Informe uma porcentagem válida, como 10 ou 7,5.', 422, 'desconto');
    }
    const percentage = percentageMode ? Math.round(Number(discount.replace(',','.')) * 100) : null;
    if (percentage !== null && percentage > 10000) throw new ApiError('Informe um desconto entre 0% e 100%.', 422, 'desconto');
    const items = itemRows.map(({key,value}) => ({
      tipo:value.tipo, descricao:data.get('text-'+key),
      quantidade:Math.round(Number(String(data.get('qty-'+key)).replace(',','.')) * 1000),
      valor_unitario:moneyValue(data.get('price-'+key),'items')
    }));
    const row = await write<{id:string}>(quote ? 'quotes/'+quote.id : 'quotes', quote ? 'PUT' : 'POST', {
      ...Object.fromEntries(data), desconto:percentageMode ? 0 : moneyValue(discount,'desconto'),
      desconto_percentual:percentage, items, version:quote?.version
    });
    setDirty(false);
    saved(row.id);
  }, '')}>
    {quote && <p className="muted">Última alteração em {showTime(quote.updated_at)} · Total registrado {currency(quote.valor_total)}</p>}
    {quote?.status === 'cancelado' && <p className="muted">Orçamento cancelado.</p>}
    {quote?.status === 'concluido' && <p className="muted">Este orçamento está fechado para edição.</p>}
    <fieldset disabled={!writable || action.pending} className="form-grid">
      <Picker type="clients" name="cliente_id" label="Cliente" error={action.error} required onSelect={value => setClient(value?.id)}
        selected={quote ? {id:quote.cliente_id,name:quote.clientName} : null}/>
      {client && <VehiclePicker key={client} client={client} current={quote?.cliente_id === client ? quote : undefined} error={action.error}/>}
      {quote?.status !== 'cancelado' && <Field name="resultado" label="Resposta do cliente" defaultValue={quoteResult(quote)}
        options={Object.entries(resultLabels).map(([value, label]) => option(value,label))} error={action.error}/>}
      <Field name="descricao_problema" label="Descrição do problema" multiline defaultValue={quote?.descricao_problema} error={action.error}/>
      <Field name="observacoes" label="Observações" multiline defaultValue={quote?.observacoes} error={action.error}/>
    </fieldset>
    <div className="toolbar"><h2>Itens do orçamento</h2>{writable && <div className="actions">
      <button className="secondary" type="button" disabled={action.pending || itemRows.length >= 100} onClick={() => addItem('peca')}><Plus size={16}/>Adicionar peça</button>
      <button className="secondary" type="button" disabled={action.pending || itemRows.length >= 100} onClick={() => addItem('servico')}><Plus size={16}/>Adicionar serviço</button>
    </div>}</div>
    {!itemRows.length && <Empty>Inclua peças e serviços para calcular o total.</Empty>}
    {itemRows.map(({key,value},index) => <fieldset key={key} className="item stack" disabled={!writable || action.pending}>
      <legend>{value.tipo === 'peca' ? 'Peça' : 'Serviço'} {index+1}</legend>
      <QuoteLineFields item={value} fieldKey={key} writable={writable}/>
      {value.subtotal != null && <p>Subtotal registrado {currency(value.subtotal)}</p>}
      {writable && <div><button type="button" className="secondary danger" onClick={() => {
        setDirty(true);
        setItemRows(rows => rows.filter(row=>row.key!==key));
      }}>{value.tipo === 'peca' ? 'Remover peça' : 'Remover serviço'}</button></div>}
    </fieldset>)}
    <fieldset className="form-grid" disabled={!writable || action.pending}>
      <Field label="Tipo de desconto" options={[option('valor','Valor em reais'),option('percentual','Porcentagem')]}
        defaultValue={percentageMode ? 'percentual' : 'valor'} onChange={event => setPercentageMode(event.target.value === 'percentual')}/>
      {percentageMode ?
        <Field key="percentual" name="desconto" label="Desconto (%)" inputMode="decimal"
          defaultValue={numberLabel(quote?.desconto_percentual ?? 0)} error={action.error} required/> :
        <Money key="valor" name="desconto" label="Desconto (R$)" value={quote?.desconto ?? 0} error={action.error} required/>}
    </fieldset>
    <FormStatus action={action}/>
    {(writable || quote) && <div className="actions">
      {writable && <button className="primary" disabled={action.pending}>{action.pending ? 'Salvando…' : 'Salvar orçamento'}</button>}
      {quote && !action.pending && <Link className="secondary" to={'/orcamentos/' + quote.id + '/imprimir'}><Printer size={17}/>Abrir PDF do orçamento</Link>}
    </div>}
  </form>;
}
function QuoteLineFields({ item, fieldKey, writable }: { item: Item; fieldKey: string; writable: boolean }) {
  const part = item.tipo === 'peca';
  const [selected, setSelected] = useState<{ id:number; name:string; price?:number } | null>(null);
  return <div className="form-grid">
    {part && writable && <Picker type="parts" label="Peça cadastrada" required={!item.id} onSelect={setSelected}/>}
    <Field key={'description-' + selected?.id} label={part ? 'Descrição da peça' : 'Descrição do serviço'} name={'text-' + fieldKey}
      defaultValue={selected?.name ?? item.descricao} required maxLength={300}/>
    <Field label="Quantidade" name={'qty-' + fieldKey} defaultValue={item.quantidade/1000} type="number" min="0.001" step="0.001" required/>
    <Money key={'price-' + selected?.id} label="Valor unitário" name={'price-' + fieldKey} value={selected?.price ?? item.valor_unitario} required/>
  </div>;
}
function VehiclePicker({ client, current, error }: {client:number; current?:Quote; error?:Error}) {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(current ? {value:current.veiculo_id,label:current.placa+' · '+current.modelo} : option('','Selecione um veículo'));
  const result=useQuery<Page<Vehicle>>('vehicles?'+new URLSearchParams({ clientId:String(client), q, limit:'30' }));
  const choices=(result.data?.rows ?? []).map(vehicle=>option(vehicle.id,vehicle.placa+' · '+vehicle.modelo));
  if (selected.value && !choices.some(value=>value.value===selected.value)) choices.unshift(selected);
  return <div className="stack">
    <Field name="veiculo_id" label="Veículo" defaultValue={selected.value} required error={error} options={[option('','Selecione um veículo'),...choices]}
      onChange={event=>setSelected(choices.find(choice=>choice.value===event.target.value) ?? option('','Selecione um veículo'))}/>
    <Field label="Buscar veículo por placa ou modelo" type="search" value={q} onChange={event=>setQ(event.target.value)}/>
    <Load {...result} retry={result.reload}>{!result.data?.rows.length && !selected.value && <Link to="/veiculos/novo">Cadastrar veículo</Link>}</Load>
  </div>;
}
function QuoteAttachments({quote,user,reload}: {quote:Quote;user:SessionUser;reload:()=>void}) {
  const action=useAction();
  const write=useReplayableWrite();
  return <section className="panel stack"><h2>Notas fiscais e comprovantes</h2>
    {quote.attachments.length ? quote.attachments.map(doc=><div className="record" key={doc.id}>
      <div><strong>{doc.filename}</strong><p>{doc.category}</p></div>
      <div className="actions">{!doc.pending_delete && <>
        <a className="secondary" href={'/api/documents/'+doc.id+'/download'}><Download size={16}/>Baixar</a>
        <Link to={'/documentos/'+doc.id} className="secondary">Ver documento</Link>
      </>}
      {can(user,'fiscal.write') && <button className="secondary danger" disabled={action.pending} onClick={() => {
        if (!window.confirm('Excluir definitivamente este arquivo do orçamento?')) return;
        void action.run(async () => {
          try { await api('quotes/'+quote.id+'/documents/'+doc.id, 'DELETE'); }
          finally { reload(); }
        },'Arquivo excluído.');
      }}>{doc.pending_delete ? 'Tentar exclusão novamente' : 'Excluir anexo'}</button>}</div>
    </div>) : <Empty>Nenhum anexo registrado.</Empty>}
    {can(user,'fiscal.write') && <form className="stack" onSubmit={event => {
      const form=event.currentTarget;
      action.submit(event,async data=>{
        const file=data.get('file');
        if(!(file instanceof File)||!file.name) throw new ApiError('Selecione um arquivo.',422,'file');
        await write('quotes/'+quote.id+'/documents','POST',{files:[await serializeAttachment(file,String(data.get('category')))]});
        form.reset(); reload();
      },'Arquivo salvo.');
    }}>
      <div className="form-grid"><Field type="file" name="file" label="Arquivo" accept={fileTypes} required error={action.error}/>
        <Field label="Categoria" name="category" options={categories.map(value=>option(value))}/></div>
      <p className="muted">PDF até 2 MB. XML preservado e fotos reduzidas antes do envio.</p>
      <FormStatus action={action}/><div><button className="secondary" disabled={action.pending}>Anexar documento</button></div>
    </form>}
  </section>;
}
