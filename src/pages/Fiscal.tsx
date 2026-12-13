import { fileTypes, serializeAttachment } from '../lib/attachments';
import { useRef, useState } from 'react';
import { Download, FileText, Paperclip, Upload, X } from 'lucide-react';
import { ApiError, api, can, useQuery, useReplayableWrite } from '../lib/api';
import { useUnsavedForm } from '../lib/unsaved';
import type { Attachment, Fiscal, Page, SessionUser } from '../lib/api';
import { currency, fiscalTitle } from '../lib/format';
import { Add, Empty, Field, FormStatus, Heading, Link, Load, Money, Notice, Pager, Picker, SearchBar, Whatsapp, moneyValue, option, showDate, showTime, today, useAction, useList } from '../components/ui';

const categories = ['Nota fiscal', 'Boleto', 'Outro'];
export function FiscalList({ mode, user }: { mode: 'fiscal' | 'documents'; user: SessionUser }) {
  const fiscal = mode === 'fiscal';
  const list = useList();
  const result = useQuery<Page<Fiscal | Attachment>>(mode + '?' + list.query);
  return <><Heading title={fiscal ? 'Notas fiscais' : 'Documentos'}/><div className="stack">
    <div className="actions">
      <Link className="secondary" to={fiscal ? '/documentos' : '/fiscal'}>{fiscal ? 'Ver documentos' : 'Ver notas fiscais'}</Link>
      {can(user, 'fiscal.write') && <Add to={fiscal ? '/fiscal/novo' : '/documentos/novo'}>{fiscal ? 'Anexar nota fiscal' : 'Arquivar documento'}</Add>}
    </div>
    <section className="panel stack">
      <SearchBar onSubmit={list.apply} placeholder={fiscal ? 'Cliente, arquivo, número ou chave' : 'Cliente ou arquivo'} dates>
        {fiscal && <Field name="status" label="Estado" options={[option('registrada','Registradas'),option('rascunho','Rascunhos')]}/>}
        <Field name="archived" label="Exibição" options={[option('0','Ativos'),option('1','Arquivados')]}/>
      </SearchBar>
      <Load {...result} retry={result.reload}>
        {!result.data?.rows.length ? <Empty/> : result.data.rows.map(row => 'number' in row ?
          <div className="record" key={row.id}>
            <div><strong>{fiscalTitle(row)}</strong><p>{row.clientName}{row.number && ' · Emissão ' + showDate(row.date)} · Cadastro {showTime(row.createdAt)}</p></div>
            <div className="actions"><Link className="secondary" to={'/fiscal/' + row.id}>{row.status === 'rascunho' ? 'Abrir rascunho' : 'Ver nota'}</Link><FiscalClientLink id={row.clientId}/></div>
          </div> :
          <div className="record" key={row.id}>
            <div><strong>{row.filename}</strong><p>{row.clientName} · {row.category} · {showTime(row.createdAt)}</p></div>
            <div className="actions"><Link className="secondary" to={'/documentos/' + row.id}>Ver documento</Link><DownloadFile file={row}/><FiscalClientLink id={row.clientId}/></div>
          </div>)}
        <Pager page={list.page} setPage={list.setPage} more={result.data?.more}/>
      </Load>
    </section>
  </div></>;
}
const FiscalClientLink = ({ id }: { id: number }) => <Link className="secondary" to={'/fiscal/cliente/' + id}>Histórico fiscal</Link>;

export function FiscalClient({ id }: { id: number }) {
  const [page, setPage] = useState(1);
  const notes = useQuery<Page<Fiscal>>(`fiscal?clientId=${id}&page=${page}&limit=10`);
  const files = useQuery<Page<Attachment>>(`documents?clientId=${id}&page=${page}&limit=10`);
  const events = useQuery<Page<{ id: number; createdAt: string }>>(`fiscal/clients/${id}/communication?page=${page}&limit=10`);
  const client = notes.data?.rows[0]?.clientName ?? files.data?.rows[0]?.clientName;
  return <><Heading title={client ? 'Histórico fiscal de ' + client : 'Histórico fiscal'}/>
    <div className="stack">
      <div><Link className="secondary" to="/fiscal">Voltar para notas</Link></div>
      <section className="panel stack"><h2>Notas fiscais</h2><Load {...notes} retry={notes.reload}>
        {!notes.data?.rows.length ? <Empty/> : notes.data.rows.map(row => <div className="record" key={row.id}>
          <div><strong>{fiscalTitle(row)}</strong><p>{showDate(row.date)}</p></div><Link className="secondary" to={'/fiscal/' + row.id}>Ver nota</Link>
        </div>)}
      </Load></section>
      <section className="panel stack"><h2>Documentos</h2><Load {...files} retry={files.reload}>
        {!files.data?.rows.length ? <Empty/> : files.data.rows.map(row => <div className="record" key={row.id}>
          <div><strong>{row.filename}</strong><p>{row.category} · {showTime(row.createdAt)}</p></div><div className="actions"><Link className="secondary" to={'/documentos/' + row.id}>Ver documento</Link><DownloadFile file={row}/></div>
        </div>)}
      </Load></section>
      <section className="panel stack"><h2>Comunicação</h2><Load {...events} retry={events.reload}>
        {!events.data?.rows.length ? <Empty>Nenhuma abertura registrada.</Empty> : events.data.rows.map(row => <div className="record" key={row.id}>
          Abertura manual · documento disponibilizado <span className="muted">{showTime(row.createdAt)}</span>
        </div>)}
      </Load></section>
      <Pager page={page} setPage={setPage} more={notes.data?.more || files.data?.more || events.data?.more}/>
    </div>
  </>;
}
export function FiscalPage({ id, user, mode, editing, navigate }: { id?: number; user: SessionUser; mode: 'fiscal' | 'documents'; editing?: boolean; navigate: (to: string, flash?: string) => void }) {
  const fiscal = mode === 'fiscal';
  if (fiscal && !id && can(user,'fiscal.write')) return <>
    <Heading title="Anexar nota fiscal"/>
    <div className="stack">
      <div><Link className="secondary" to="/fiscal">Voltar</Link></div>
      <InvoiceAttachments onSaved={noteId => navigate('/fiscal/' + noteId, 'Nota fiscal anexada com sucesso.')}/>
    </div>
  </>;
  if (!fiscal && id) return <DocumentPage id={id} editing={editing} user={user} navigate={navigate}/>;
  return <FiscalEditor id={id} user={user} mode={mode} editing={editing} navigate={navigate}/>;
}
function FiscalEditor({ id, user, mode, editing, navigate }: Parameters<typeof FiscalPage>[0]) {
  const fiscal = mode === 'fiscal';
  const result = useQuery<Fiscal>(id && fiscal ? 'fiscal/' + id : null);
  const note = result.data;
  const writable = can(user, 'fiscal.write');
  const attachmentOnly = note?.status === 'registrada' && !note.number;
  return <><Heading title={id ? editing ? attachmentOnly ? 'Adicionar arquivos à nota' : 'Editar nota' : 'Nota fiscal' : 'Arquivar documento'}/><div className="stack">
    <div className="actions"><Link className="secondary" to={editing && id ? '/fiscal/' + id : fiscal ? '/fiscal' : '/documentos'}>Voltar</Link>
      {id && note && !editing && writable && !note.archived && <Link className="secondary" to={'/fiscal/' + id + '/editar'}>{attachmentOnly ? 'Adicionar arquivos' : note.status === 'rascunho' ? 'Editar rascunho' : 'Editar nota ou incluir anexos'}</Link>}
      {note && <FiscalClientLink id={note.clientId}/>}
    </div>
    <Load {...result} retry={result.reload}>
      {editing && attachmentOnly && note && writable && !note.archived ?
        <InvoiceAttachments note={note} onSaved={noteId => navigate('/fiscal/' + noteId, 'Arquivos anexados com sucesso.')}/> :
      (!id || (editing && !note?.archived)) && writable ? <FiscalForm note={note} fiscal={fiscal} onSaved={saved => navigate(
        fiscal ? '/fiscal/' + saved?.id : '/documentos', fiscal ? saved?.status === 'rascunho' ? 'Rascunho salvo.' : 'Nota e anexos salvos.' : 'Documentos salvos.'
      )}/> : note && <section className="panel stack">
        <div className="toolbar"><h2>{fiscalTitle(note)}</h2>{note.amount != null && <strong>{currency(note.amount)}</strong>}</div>
        <p>{note.clientName}{note.number && ' · Emissão ' + showDate(note.date)} · Cadastro {showTime(note.createdAt)}</p>
        {note.series && <p>Série {note.series}</p>}
        {note.fiscalKey && <p className="break-all">Chave {note.fiscalKey}</p>}
        {note.serviceId && <p>Serviço #{note.serviceId}</p>}
        <p>{note.archived ? 'Arquivada' : note.status === 'rascunho' ? 'Rascunho' : 'Registrada'}</p>
        <h3>Arquivos originais</h3>
        {note.attachments.length ? <div className="rows">{note.attachments.map(file => <div className="record" key={file.id}>
          <div><strong>{file.filename}</strong><p>{file.category} · {Math.ceil(file.size / 1024)} KB{file.archived ? ' · Arquivado' : ''}</p></div><div className="actions">
            <Link className="secondary" to={'/documentos/' + file.id}>Ver documento</Link>
            <DownloadFile file={file}/>
            {writable && <ArchiveAction mode="documents" row={file} label={file.archived ? 'Restaurar anexo' : 'Remover anexo'} onSaved={result.reload}/>}
          </div>
        </div>)}</div> : <Empty>Para solicitar a via original, entre em contato com o emissor.</Empty>}
        {writable && <ArchiveAction mode="fiscal" row={note} label={note.archived ? 'Reativar nota' : note.status === 'rascunho' ? 'Arquivar rascunho' : 'Arquivar nota'} onSaved={result.reload}/>}
        {!note.archived && note.status === 'registrada' && can(user, 'communication.write') &&
          note.attachments.some(file => !file.archived && file.category === 'Nota fiscal') &&
          <Whatsapp client={note.clientId} fiscalId={note.id} event="documento disponibilizado"/>}
      </section>}
    </Load>
  </div></>;
}
function DownloadFile({ file }: { file: Attachment }) {
  if (file.archived) return null;
  return <a className="secondary" href={`/api/documents/${file.id}/download`}><Download size={16}/>Baixar original</a>;
}
function DocumentPreview({ file }: { file: Attachment }) {
  const [imageFailed, setImageFailed] = useState(false);
  const source = `/api/documents/${file.id}/download`;
  if (file.mime === 'application/pdf') {
    return <div><a className="primary" href={source + '?view=inline'} target="_blank" rel="noreferrer">
      <FileText size={16} aria-hidden="true"/>Abrir PDF
    </a></div>;
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mime)) return null;
  return imageFailed ? <Notice error={new Error('Não foi possível abrir a foto. Tente baixar o original.')}/> :
    <img className="document-photo" src={source} alt={file.filename} onError={() => setImageFailed(true)}/>;
}
function InvoiceAttachments({ note, onSaved }: { note?: Fiscal; onSaved: (id: number) => void }) {
  const action = useAction();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<{ id: string; file: File }[]>([]);
  const [selectionError, setSelectionError] = useState<Error>();
  const [dragging, setDragging] = useState(false);
  const write = useReplayableWrite();
  const setDirty = useUnsavedForm();

  function addFiles(files: FileList | null) {
    if (!files?.length || action.pending) return;
    if (selected.length + files.length > 3) {
      setSelectionError(new Error('Você pode anexar até três arquivos. Remova um para incluir outro.'));
      return;
    }
    const additions = Array.from(files, file => ({ id:crypto.randomUUID(), file }));
    setDirty(true);
    setSelected(current => [...current, ...additions]);
    setSelectionError(undefined);
  }

  return <form className="panel invoice-upload" onSubmit={event => action.submit(event, async data => {
    const uploads = selected.map(entry => entry.file);
    if (!uploads.length) throw new ApiError('Selecione pelo menos um arquivo.', 422, 'files');
    const files = await Promise.all(uploads.map(file => serializeAttachment(file,'Nota fiscal')));
    if (note) {
      await write('documents','POST',{ clientId:note.clientId, fiscalId:note.id, serviceId:note.serviceId, files });
      setDirty(false);
      onSaved(note.id);
    } else {
      const saved = await write<Fiscal>('fiscal','POST',{ clientId:data.get('clientId'), attachmentOnly:true, files });
      setDirty(false);
      onSaved(saved.id);
    }
  }, '')}>
    <fieldset className="invoice-upload-client" disabled={action.pending}>
      {note ? <Field label="Cliente" value={note.clientName} readOnly/> :
        <Picker type="clients" name="clientId" label="Cliente" required error={action.error}/>}
    </fieldset>
    <section className="invoice-upload-files" aria-labelledby="invoice-files-heading">
      <div className="toolbar"><h2 id="invoice-files-heading">Arquivos da nota</h2>
        {selected.length > 0 && <span className="caption" role="status">{selected.length} de 3 arquivos</span>}
      </div>
      <div className={'invoice-dropzone' + (dragging ? ' is-dragging' : '')}
        onDragOver={event => {
          event.preventDefault();
          if (!action.pending && selected.length < 3) setDragging(true);
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
        }}
        onDrop={event => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}>
        <input ref={input} type="file" accept={fileTypes} multiple hidden onChange={event => {
          addFiles(event.currentTarget.files);
          event.currentTarget.value = '';
        }}/>
        <span className="invoice-upload-icon"><Upload size={23} aria-hidden="true"/></span>
        <div><strong>{selected.length === 3 ? 'Limite de três arquivos atingido' : 'Arraste os arquivos aqui'}</strong>
          <p id="invoice-file-formats" className="caption">PDF até 2 MB, XML ou foto. Se o lote for grande, envie em partes.</p></div>
        <button type="button" className="secondary" disabled={action.pending || selected.length >= 3}
          aria-describedby="invoice-file-formats" onClick={() => input.current?.click()}>
          <Paperclip size={16} aria-hidden="true"/>Selecionar arquivos
        </button>
      </div>
      {selected.length > 0 && <ul className="invoice-upload-list">
        {selected.map(({id,file}) => <li key={id}>
          <FileText size={19} aria-hidden="true"/>
          <div><strong>{file.name}</strong><p className="caption">{Math.ceil(file.size / 1024).toLocaleString('pt-BR')} KB</p></div>
          <button type="button" className="invoice-file-remove" aria-label={'Remover ' + file.name} disabled={action.pending}
            onClick={() => {
              setDirty(selected.length > 1);
              setSelected(current => current.filter(entry => entry.id !== id));
              setSelectionError(undefined);
            }}><X size={18} aria-hidden="true"/></button>
        </li>)}
      </ul>}
      <Notice error={selectionError ?? action.error}/>
    </section>
    <div className="invoice-upload-actions">
      <button className="primary" disabled={action.pending || !selected.length}>
        {action.pending ? 'Anexando…' : 'Anexar e salvar'}
      </button>
    </div>
  </form>;
}
function FiscalForm({ note, fiscal, onSaved }: { note?: Fiscal; fiscal: boolean; onSaved: (saved?: Fiscal) => void }) {
  const action = useAction();
  const write = useReplayableWrite();
  const [client, setClient] = useState(note?.clientId);
  const fixedClient = note && (note.status !== 'rascunho' || note.attachments.length > 0);
  const [slots, setSlots] = useState<string[]>(() => fiscal ? [] : [crypto.randomUUID()]);
  return <form className="panel stack" onSubmit={event => {
    const draft = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'rascunho';
    action.submit(event, async data => {
      const files = [];
      for (const i of slots) {
        const file = data.get('file' + i);
        if (file instanceof File && file.name) files.push(await serializeAttachment(file, String(data.get('category' + i))));
      }
      const common = { clientId: fixedClient ? note?.clientId : data.get('clientId'), serviceId: data.get('serviceId'), files };
      const saved = fiscal ? await write<Fiscal>(note ? 'fiscal/' + note.id : 'fiscal', note ? 'PUT' : 'POST', {
        ...common, status: draft ? 'rascunho' : 'registrada', type: data.get('type'), number: data.get('number'), series: data.get('series'), fiscalKey: data.get('fiscalKey'),
        date: data.get('date'), amount: moneyValue(data.get('amount'), 'amount', true), version: note?.version
      }) : await write('documents', 'POST', { ...common, fiscalId: data.get('fiscalId') });
      onSaved(fiscal ? saved as Fiscal : undefined);
    });
  }}>
    <fieldset className="form-grid" disabled={action.pending}>
      {fixedClient && note ? <Field label="Cliente" value={note.clientName} readOnly/> :
        <Picker type="clients" name="clientId" label="Cliente" required error={action.error} selected={note ? { id: note.clientId, name: note.clientName } : null} onSelect={value => setClient(value?.id)}/>}
      {client && <Picker key={client} type="services" name="serviceId" label="Serviço" client={client} error={action.error} selected={client === note?.clientId && note?.serviceId ? { id: note.serviceId, name: 'Serviço #' + note.serviceId } : null}/>}
      {fiscal ? <>
        <Field label="Tipo de nota" name="type" options={['NF-e','NFS-e','NFC-e','Outro'].map(value => option(value))} defaultValue={note?.type} error={action.error}/>
        <Field label="Número" name="number" defaultValue={note?.number} maxLength={70} error={action.error}/>
        <Field label="Série" name="series" defaultValue={note?.series} error={action.error}/>
        <Field label="Chave fiscal" name="fiscalKey" defaultValue={note?.fiscalKey ?? ''} error={action.error}/>
        <Field label="Data de emissão" name="date" type="date" required defaultValue={note?.date ?? today()} error={action.error}/>
        <Money label="Valor da nota" name="amount" value={note?.amount} error={action.error}/>
      </> : client && <Picker key={'fiscal-' + client} type="fiscal" name="fiscalId" label="Nota fiscal" client={client} error={action.error}/>}
    </fieldset>
    <div className="toolbar">
      <div><h2>Anexos</h2><p className="caption">Até três anexos por vez. PDF até 2 MB, XML até 5 MB e fotos reduzidas antes do envio.</p></div>
      <button type="button" className="secondary" disabled={action.pending || slots.length >= 3} onClick={() => setSlots(values => [...values, crypto.randomUUID()])}>Adicionar arquivo</button>
    </div>
    <fieldset className="form-grid" disabled={action.pending}>
      {slots.map((slot, index) => <div className="item full form-grid" key={slot}>
        <Field name={'file' + slot} field="files" label={'Arquivo ' + (index + 1)} type="file" accept={fileTypes} error={index === 0 ? action.error : undefined}/>
        <Field name={'category' + slot} label={'Categoria do arquivo ' + (index + 1)} options={categories.map(value => option(value))} defaultValue={fiscal ? 'Nota fiscal' : 'Outro'}/>
        <div><button className="secondary danger" type="button" onClick={() => setSlots(values => values.filter(value => value !== slot))}>Remover arquivo</button></div>
      </div>)}
    </fieldset>
    <FormStatus action={action}/>
    <div className="actions">
      <button className="primary" disabled={action.pending}>{action.pending ? 'Salvando…' : fiscal ? 'Salvar nota e anexos' : 'Salvar documentos'}</button>
      {fiscal && note?.status !== 'registrada' && <button className="secondary" value="rascunho" disabled={action.pending}>Salvar rascunho</button>}
    </div>
  </form>;
}
function ArchiveAction({ mode, row, label, onSaved }: { mode: 'fiscal' | 'documents'; row: Attachment | Fiscal; label: string; onSaved: () => void }) {
  const action = useAction();
  return <div className="stack">
    <div><button className={'secondary' + (row.archived ? '' : ' danger')} disabled={action.pending} onClick={() => {
      if (!row.archived && !window.confirm('Arquivar este registro? Você poderá restaurá-lo depois.')) return;
      void action.run(async () => {
        await api(mode + '/' + row.id + '/archive', 'POST', { archived: !row.archived, version: row.version });
        onSaved();
      }, '');
    }}>{label}</button></div>
    {action.error && <FormStatus action={action}/>}
  </div>;
}
function DocumentPage({ id, editing, user, navigate }: { id: number; editing?: boolean; user: SessionUser; navigate: (to: string, flash?: string) => void }) {
  const result = useQuery<Attachment>('documents/' + id);
  const file = result.data;
  const action = useAction();
  const writable = can(user,'fiscal.write');
  const base = '/documentos/' + id;
  return <><Heading title={editing ? 'Editar documento' : 'Documento'}/><div className="stack">
    <div className="actions"><Link className="secondary" to={editing ? base : file?.fiscalId ? '/fiscal/' + file.fiscalId : '/documentos'}>Voltar</Link>
      {file && writable && !file.archived && !editing && <Link className="secondary" to={base + '/editar'}>Editar documento</Link>}
    </div>
    <Load {...result} retry={result.reload}>
      {file && <section className="panel stack">
        <div className="toolbar"><h2 className="break-all">{file.filename}</h2><DownloadFile file={file}/></div>
        <p>{file.clientName} · {file.category} · {showTime(file.createdAt)}{file.archived && ' · Arquivado'}</p>
        {!editing && !file.archived && <DocumentPreview file={file}/>}
        {editing && !file.archived ? <form className="stack" onSubmit={event => action.submit(event, async data => {
          await api('documents/' + id, 'PUT', { ...Object.fromEntries(data), version: file.version });
          navigate(base, 'Documento atualizado.');
        })}>
          <fieldset className="form-grid" disabled={action.pending}>
            <Field name="category" label="Categoria" options={categories.map(value => option(value))} defaultValue={file.category} error={action.error}/>
            <Picker type="services" name="serviceId" label="Serviço" client={file.clientId} error={action.error} selected={file.serviceId ? { id: file.serviceId, name: 'Serviço #' + file.serviceId } : null}/>
            <Picker type="fiscal" name="fiscalId" label="Nota fiscal" client={file.clientId} error={action.error} selected={file.fiscalId ? { id: file.fiscalId, name: 'Nota #' + file.fiscalId } : null}/>
          </fieldset>
          <FormStatus action={action}/>
          <div><button className="primary" disabled={action.pending}>Salvar alterações</button></div>
        </form> : <div className="actions">
          {file.fiscalId && <Link className="secondary" to={'/fiscal/' + file.fiscalId}>Ver nota vinculada</Link>}
          {file.serviceId && can(user,'services.read') && <Link className="secondary" to={'/servicos/' + file.serviceId}>Ver serviço vinculado</Link>}
          {writable && <ArchiveAction mode="documents" row={file} label={file.archived ? 'Restaurar documento' : 'Arquivar documento'} onSaved={result.reload}/>}
        </div>}
      </section>}
    </Load>
  </div></>;
}
