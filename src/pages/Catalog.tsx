import { BackupDownload } from '../components/BackupDownload';
import { useState } from 'react';
import { api, can, useQuery, useReplayableWrite } from '../lib/api';
import { useUnsavedForm } from '../lib/unsaved';
import type { Company, Fiscal, Attachment, Page, Part, Person, Receipt, Service, SessionUser } from '../lib/api';
import { currency, documentLabel, fiscalTitle, phoneLabel } from '../lib/format';
import { Add, Empty, Field, FormStatus, Heading, Link, Load, Money, Pager, Picker, SearchBar, Whatsapp, moneyValue, option, showDate, showTime, useAction, useList } from '../components/ui';

export const catalogs = {
  clients: { title: 'Clientes', path: '/clientes', singular: 'cliente' },
  suppliers: { title: 'Fornecedores', path: '/fornecedores', singular: 'fornecedor' },
  parts: { title: 'Peças', path: '/pecas', singular: 'peça' }
};
type CatalogKind = keyof typeof catalogs;
type CatalogRecord = Person | Part;

export function Catalog({ kind, user }: { kind: CatalogKind; user: SessionUser }) {
  const { title, path, singular } = catalogs[kind];
  const writable = can(user, kind + '.write');
  const list = useList();
  const result = useQuery<Page<CatalogRecord>>(kind + '?' + list.query);
  return <>
    <Heading title={title}/>
    <div className="stack">
      <div className="toolbar">{writable && <Add to={path + '/novo'}>Cadastrar {singular}</Add>}</div>
      <section className="panel stack">
        <SearchBar onSubmit={list.apply} placeholder="Nome, código ou documento">
          <Field name="archived" label="Situação" options={[option('0', 'Ativos'), option('1', 'Arquivados')]}/>
        </SearchBar>
        <Load {...result} retry={result.reload}>
          {!result.data?.rows.length ? <Empty/> : <div className="rows">{result.data.rows.map(row => <div className="record" key={row.id}>
            <div><strong>{row.name}</strong><p>{'price' in row ? row.code + ' · ' + currency(row.price) : [documentLabel(row.taxId), phoneLabel(row.phone)].filter(Boolean).join(' · ')}</p></div>
            <Link className="secondary" to={path + '/' + row.id}>Ver {singular}</Link>
          </div>)}</div>}
          <Pager page={list.page} setPage={list.setPage} more={result.data?.more}/>
        </Load>
      </section>
    </div>
  </>;
}

export function CatalogDetail({ kind, id, user, navigate }: { kind: CatalogKind; id?: number; user: SessionUser; navigate: (to: string, message?: string) => void }) {
  const result = useQuery<CatalogRecord>(id ? kind + '/' + id : null);
  const { path, singular } = catalogs[kind];
  const title = id ? result.data?.name ?? 'Cadastro' : 'Cadastrar ' + singular;
  return <>
    <Heading title={title}/>
    <div className="stack">
      <div><Link className="secondary" to={path}>Voltar para {catalogs[kind].title.toLowerCase()}</Link></div>
      <Load {...result} retry={result.reload}>
        {(!id || result.data) && <CatalogForm key={result.data?.version} kind={kind} user={user} row={result.data} onSaved={(record, message) => {
          navigate(path + '/' + record.id, message);
          if (id) result.reload();
        }}/>}
        {kind === 'clients' && id && result.data && <History client={result.data as Person} user={user}/>}
      </Load>
    </div>
  </>;
}
function PhoneField({ name, label, value = '', error, onEdit }: {
  name: 'phone' | 'otherPhone'; label: string; value?: string; error?: Error; onEdit?: (value: string) => void;
}) {
  return <Field name={name} label={label} type="tel" autoComplete="tel-national"
    defaultValue={phoneLabel(value)} error={error} onChange={event => {
      const input = event.currentTarget;
      input.value = phoneLabel(input.value.replace(/^[\s(]*\+\s*55/, ''));
      onEdit?.(input.value.replace(/\D/g, ''));
    }}/>;
}

function TaxIdField({ kind, value, error, required }: {
  kind: string; value?: string; error?: Error; required?: boolean;
}) {
  const cpf = kind === 'PF';
  const length = cpf ? 11 : 14;
  return <Field name="taxId" label={cpf ? 'CPF' : 'CNPJ'} defaultValue={documentLabel(value)}
    inputMode={cpf ? 'numeric' : 'text'} autoCapitalize="characters" spellCheck={false} required={required} error={error}
    onChange={event => {
      const input = event.currentTarget;
      const raw = cpf ? input.value.replace(/\D/g, '').slice(0, length) : input.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
      const document = cpf ? raw : raw.slice(0, 12) + raw.slice(12).replace(/\D/g, '').slice(0, 2);
      input.value = document.length === length ? documentLabel(document) : document;
    }}/>;
}

function CatalogForm({ kind, user, row, onSaved }: { kind: CatalogKind; user: SessionUser; row?: CatalogRecord; onSaved: (record: CatalogRecord, message: string) => void }) {
  const action = useAction();
  const write = useReplayableWrite();
  const setDirty = useUnsavedForm();
  const person = row && 'personType' in row ? row : undefined;
  const [whatsappOptIn, setWhatsAppOptIn] = useState(Boolean(person?.whatsapp_phone && person.whatsapp_phone === person.phone));
  const piece = row && 'price' in row ? row : undefined;
  const [type, setType] = useState(person?.personType ?? 'PF');
  const writable = can(user, kind + '.write');
  const readOnly = !writable || Boolean(row?.archived);
  return <section className="panel stack">
    <div className="toolbar">
      <h2>{row?.archived ? 'Cadastro arquivado' : 'Dados cadastrais'}</h2>
      {row && writable && <button className="secondary" disabled={action.pending} onClick={() => {
        if (!row.archived && !window.confirm('Arquivar este cadastro? O histórico continuará disponível.')) return;
        void action.run(async () => onSaved(
          await api<CatalogRecord>(kind + '/' + row.id + '/archive', 'POST', { version: row.version, archived: !row.archived }),
          row.archived ? 'Cadastro reativado com sucesso.' : 'Cadastro arquivado com sucesso.'
        ));
      }}>{row.archived ? 'Reativar' : 'Arquivar'}</button>}
    </div>
    <form className="stack" onChange={() => setDirty(true)} onSubmit={event => action.submit(event, async data => {
      const values = Object.fromEntries(data);
      const body = kind === 'parts' ? { ...values, price: moneyValue(data.get('price'), 'price'), cost: moneyValue(data.get('cost'), 'cost', true) } : values;
      const saved = await write<CatalogRecord>(kind + (row ? '/' + row.id : ''), row ? 'PUT' : 'POST', {
        ...body, ...(kind === 'clients' ? { whatsappOptIn } : {}), version: row?.version
      });
      setDirty(false);
      onSaved(saved, { clients:'Cliente salvo com sucesso.', suppliers:'Fornecedor salvo com sucesso.', parts:'Peça salva com sucesso.' }[kind]);
    }, '')}>
      <fieldset disabled={readOnly || action.pending} className="form-grid">
        <Field name="name" label="Nome ou razão social" defaultValue={row?.name} error={action.error} required/>
        {kind === 'parts' ? <>
          <Field name="code" label="Código" defaultValue={piece?.code} error={action.error} required/>
          <Money name="price" label="Preço de venda" value={piece?.price} error={action.error} required/>
          <Money name="cost" label="Custo" value={piece?.cost} error={action.error}/>
          {row?.archived || !writable ? <Field label="Fornecedor" value={piece?.supplierId ? '#' + piece.supplierId : 'Sem vínculo'} readOnly/> :
            <Picker type="suppliers" name="supplierId" label="Fornecedor" error={action.error} selected={piece?.supplierId ? { id: piece.supplierId, name: 'Fornecedor #' + piece.supplierId } : null}/>}
          <Field name="description" label="Descrição" defaultValue={piece?.description} error={action.error} multiline/>
        </> : <>
          <Field name="personType" label="Tipo de pessoa" defaultValue={type} options={[option('PF','Pessoa física'),option('PJ','Pessoa jurídica')]} onChange={event => setType(event.target.value)} error={action.error}/>
          <TaxIdField key={type} kind={type} value={person?.personType === type ? person.taxId : undefined} error={action.error}/>
          <PhoneField name="phone" label="Telefone principal" value={person?.phone} error={action.error}
            onEdit={number => { if (number !== person?.whatsapp_phone) setWhatsAppOptIn(false); }}/>
          <PhoneField name="otherPhone" label="Telefone alternativo" value={person?.otherPhone} error={action.error}/>
          <Field name="email" label="E-mail" defaultValue={person?.email} error={action.error} type="email"/>
          <Field name="address" label="Endereço" defaultValue={person?.address} error={action.error} maxLength={500}/>
          <Field name="notes" label="Observações" defaultValue={person?.notes} error={action.error} multiline/>
          {kind === 'clients' && <label className="check full"><input type="checkbox" checked={whatsappOptIn}
            onChange={event => setWhatsAppOptIn(event.target.checked)}/> Cliente autorizou avisos de serviço e nota fiscal pelo WhatsApp do telefone principal</label>}
        </>}
      </fieldset>
      <FormStatus action={action}/>
      {!readOnly && <div><button className="primary" disabled={action.pending}>{action.pending ? 'Salvando…' : 'Salvar cadastro'}</button></div>}
    </form>
  </section>;
}

function History({ client, user }: { client: Person; user: SessionUser }) {
  const [page, setPage] = useState(1);
  const result = useQuery<{ services: Service[]; notes: Fiscal[]; documents: Attachment[]; receipts: Receipt[]; events: { id: number; event: string; createdAt: string }[]; more: boolean }>(`clients/${client.id}/history?page=${page}`);
  const communication = can(user, 'communication.write');
  return <section className="panel stack">
    <div className="toolbar">
      <h2>Histórico do cliente</h2>
      {communication && (client.phone || client.otherPhone) && <Whatsapp client={client.id} event="contato" onOpen={result.reload}/>}
    </div>
    <Load {...result} retry={result.reload}>
      {can(user, 'services.read') && <div className="rows"><h3>Serviços</h3>{result.data?.services.length ? result.data.services.map(row => <div className="record" key={row.id}>
        <div><strong>{row.description || 'Serviço #' + row.id}</strong><p>{showDate(row.date)} · {currency(row.total)} · {row.status}</p></div><Link className="secondary" to={'/servicos/' + row.id}>Ver serviço e peças</Link>
      </div>) : <Empty>Nenhum serviço neste histórico.</Empty>}</div>}
      {can(user, 'services.read') &&
        <div className="rows"><h3>Recibos</h3>{result.data?.receipts.length ? result.data.receipts.map(row => <div className="record" key={row.id}>
          <div><strong>Recibo #{row.id}</strong><p>{showDate(row.date)} · {row.status} · {currency(row.amount)}</p></div>
          <Link className="secondary" to={'/recibos/' + row.id}>Ver recibo</Link>
        </div>) : <Empty/>}</div>}
      {can(user, 'fiscal.read') && <>
        <div className="rows"><h3>Notas fiscais</h3>{result.data?.notes.length ? result.data.notes.map(row => <div className="record" key={row.id}>
          <div><strong>{fiscalTitle(row)}</strong><p>{showDate(row.date)}</p></div><Link className="secondary" to={'/fiscal/' + row.id}>Ver nota</Link>
        </div>) : <Empty>Nenhuma nota neste histórico.</Empty>}</div>
        <div className="rows"><h3>Documentos</h3>{result.data?.documents.length ? result.data.documents.map(row => <div className="record" key={row.id}>
          <div><strong>{row.filename}</strong><p>{row.category} · {showTime(row.createdAt)}</p></div><a href={`/api/documents/${row.id}/download`} className="secondary">Baixar original</a>
        </div>) : <Empty>Nenhum arquivo neste histórico.</Empty>}</div>
      </>}
      {communication && <div className="rows"><h3>Comunicação</h3>{result.data?.events.length ? result.data.events.map(row =>
        <div className="record" key={row.id}>Abertura manual · {row.event}<span className="muted">{showTime(row.createdAt)}</span></div>) : <Empty>Nenhuma abertura registrada.</Empty>}</div>}
      <Pager page={page} setPage={setPage} more={result.data?.more}/>
    </Load>
  </section>;
}

export function CompanyPage({ user, onSave }: { user: SessionUser; onSave: () => void }) {
  const result = useQuery<Company>('company');
  const action = useAction();
  const writable = can(user, 'company.write');
  return <><Heading title="Empresa"/><div className="stack"><section className="panel">
    <Load {...result} retry={result.reload}>{result.data && <form className="stack" key={result.data.version} onSubmit={event => action.submit(event, async data => {
      await api('company', 'PUT', { ...Object.fromEntries(data), version: result.data?.version });
      onSave(); result.reload();
    }, 'Empresa salva com sucesso.')}>
      <fieldset className="form-grid" disabled={!writable || action.pending}>
        <Field label="Nome da empresa" name="name" required defaultValue={result.data.name} error={action.error}/>
        <TaxIdField kind="PJ" value={result.data.taxId} required error={action.error}/>
        <Field label="Endereço" name="address" defaultValue={result.data.address} error={action.error}/>
        <PhoneField name="phone" label="Telefone" value={result.data.phone} error={action.error}/>
        <Field label="E-mail" name="email" defaultValue={result.data.email} error={action.error} type="email"/>
      </fieldset>
      <FormStatus action={action}/>{writable && <div><button className="primary" disabled={action.pending}>Salvar empresa</button></div>}
    </form>}</Load>
  </section>
  {user.owner && <section className="panel stack">
    <h2>Dados e backup</h2><p className="muted">O arquivo inclui registros e anexos. Guarde a cópia em local privado.</p>
    <BackupDownload user={user}/>
  </section>}
  </div></>;
}
