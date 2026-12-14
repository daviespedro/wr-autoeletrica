import { useId, useRef, useState } from 'react';
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, MessageCircle, Plus, Search } from 'lucide-react';
import { ApiError, api, useQuery } from '../lib/api';
import { parseMoney, numberLabel } from '../lib/format';

export const showDate = (date: string) => date.slice(0, 10).split('-').reverse().join('/');
export const showTime = (date: string) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(date));
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return <a data-nav href={to} className={className}>{children}</a>;
}
export function Notice({ error, children }: { error?: Error; children?: ReactNode }) {
  if (!error && !children) return null;
  return <p className={'notice' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}>{error?.message ?? children}</p>;
}
export function Load({ loading, error, retry, children }: { loading: boolean; error?: Error; retry?: () => void; children: ReactNode }) {
  if (loading) return <p className="empty-state" role="status">Carregando…</p>;
  if (error) return <div className="stack"><Notice error={error}/>{retry && <div><button className="secondary" onClick={retry}>Tentar novamente</button></div>}</div>;
  return children;
}
export function Heading({ title, subtitle }: { title: string; subtitle?: string }) {
  return <header className="page-heading"><h1>{title}</h1>{subtitle && <p className="subhead">{subtitle}</p>}</header>;
}
export function Empty({ children = 'Nenhum registro encontrado.' }: { children?: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}
export function Add({ to, children }: { to: string; children: ReactNode }) {
  return <Link className="primary" to={to}><Plus size={17}/>{children}</Link>;
}

export function Field({ label, error, field, options, multiline, ...props }: {
  label: string; error?: Error; field?: string; options?: { value: string; label: string }[]; multiline?: boolean;
} & InputHTMLAttributes<HTMLInputElement>) {
  const control = useId();
  const [showPassword, setShowPassword] = useState(false);
  const invalid = error instanceof ApiError && error.field === (field ?? props.name);
  const aria = { id: control, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? control + '-error' : undefined };
  return <div className="field">
    <label htmlFor={control}>{label}</label>
    {options ? <select {...aria} name={props.name} defaultValue={props.defaultValue as string | number | undefined} required={props.required}
      onChange={props.onChange as unknown as React.ChangeEventHandler<HTMLSelectElement>}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> :
      multiline ? <textarea {...aria} name={props.name} defaultValue={props.defaultValue as string | undefined} maxLength={props.maxLength} required={props.required}/> :
        props.type === 'password' ? <div className="password-field">
          <input {...props} {...aria} type={showPassword ? 'text' : 'password'} spellCheck={false} autoCapitalize="none" autoCorrect="off"/>
          <button type="button" className="password-toggle" aria-controls={control} disabled={props.disabled}
            aria-label={(showPassword ? 'Ocultar ' : 'Mostrar ') + label.toLocaleLowerCase('pt-BR')}
            onMouseDown={event => { if (document.activeElement?.id === control) event.preventDefault(); }}
            onClick={() => setShowPassword(visible => !visible)}>
            {showPassword ? <EyeOff size={19} aria-hidden="true"/> : <Eye size={19} aria-hidden="true"/>}
          </button>
        </div> : <input {...props} {...aria}/>}
    {invalid && <span id={control + '-error'} className="field-error">{error.message}</span>}
  </div>;
}
export const option = (value: string, label = value) => ({ value, label });
export function moneyValue(value: FormDataEntryValue | null, field: string, optional = false) {
  const raw = String(value ?? '').trim();
  if (!raw && optional) return null;
  const amount = parseMoney(raw);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new ApiError('Informe um valor como 100,00.', 422, field);
  return amount;
}
export function Money({ name, label, value, error, required, field }: { field?: string; name: string; label: string; value?: number | null; error?: Error; required?: boolean }) {
  return <Field name={name} field={field} label={label} defaultValue={value != null ? numberLabel(value) : ''} error={error}
    inputMode="decimal" required={required} placeholder="0,00" onFocus={event => event.currentTarget.select()}/>;
}
type Selection = { id: number; name: string; price?: number; code?: string; clientId?: number };
export function Picker({ type, name, label, selected, error, required, client, onSelect, field }: {
  field?: string; type: string; name?: string; label: string; selected?: Selection | null; error?: Error; required?: boolean; client?: number;
  onSelect?: (value: Selection | null) => void;
}) {
  const uid = useId();
  const [term, setTerm] = useState('');
  const [value, setValue] = useState<Selection | null>(selected ?? null);
  const params = new URLSearchParams({ type, q: term, ...(client ? { clientId: String(client) } : {}) });
  const { data, loading, error: lookupError } = useQuery<Selection[]>('options?' + params);
  const choices = [...(value && !data?.some(entry => entry.id === value.id) ? [value] : []), ...(data ?? [])];
  const fieldName = field ?? name;
  const invalid = Boolean(fieldName) && error instanceof ApiError && error.field === fieldName;
  return <div className="field">
    <label htmlFor={uid}>{label}</label>
    <select id={uid} aria-invalid={invalid || undefined} aria-describedby={invalid ? uid + '-error' : undefined} required={required} name={name}
      value={value?.id ?? ''} onChange={event => {
        const entry = choices.find(item => item.id === Number(event.target.value)) ?? null;
        setValue(entry);
        onSelect?.(entry);
      }}>
      <option value="">{loading && !value ? 'Buscando opções…' : required ? 'Selecione' : 'Sem vínculo'}</option>
      {choices.map(entry => <option key={entry.id} value={entry.id}>{entry.code ? entry.code + ' · ' : ''}{entry.name}</option>)}
    </select>
    <input type="search" aria-label={'Buscar opções de ' + label} value={term} onChange={event => setTerm(event.target.value)} placeholder={'Buscar ' + label.toLowerCase()}/>
    {invalid && <span id={uid + '-error'} className="field-error">{error.message}</span>}
    {lookupError && <span className="field-error" role="alert">{lookupError.message}</span>}
  </div>;
}

export function useAction() {
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error>();
  const [success, setSuccess] = useState('');
  async function run(action: () => Promise<void>, message = 'Alterações salvas.') {
    if (active.current) return;
    active.current = true;
    setPending(true); setError(undefined); setSuccess('');
    try { await action(); setSuccess(message); }
    catch (problem) { setError(problem instanceof Error ? problem : new Error('Falha na operação.')); }
    finally { active.current = false; setPending(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>, action: (data: FormData) => Promise<void>, message?: string) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(() => action(data), message);
  }
  return { pending, error, success, run, submit };
}
export function FormStatus({ action }: { action: ReturnType<typeof useAction> }) {
  return <div className="full"><Notice error={action.error}>{action.success}</Notice></div>;
}
export function Pager({ page, setPage, more }: { page: number; setPage: (value: number) => void; more?: boolean }) {
  if (page === 1 && !more) return null;
  return <div className="actions" aria-label="Paginação">
    <button className="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}><ArrowLeft size={16}/>Anterior</button>
    <span>Página {page}</span>
    <button className="secondary" disabled={!more} onClick={() => setPage(page + 1)}>Próxima<ArrowRight size={16}/></button>
  </div>;
}
export function useList() {
  const [params, setParams] = useState(new URLSearchParams());
  const [page, setPage] = useState(1);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) if (value) next.set(key, String(value));
    setParams(next); setPage(1);
  }
  return { apply, params, page, setPage, query: new URLSearchParams({ ...Object.fromEntries(params), page: String(page) }) };
}
export function SearchBar({ onSubmit, placeholder, dates, children }: {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void; placeholder: string; dates?: boolean; children?: ReactNode;
}) {
  return <form className="fields-inline" onSubmit={onSubmit}>
    <Field name="q" label="Pesquisa" placeholder={placeholder} type="search" maxLength={150}/>
    {dates && <><Field name="from" label="De" type="date"/><Field name="to" label="Até" type="date"/></>}
    {children}<button className="secondary"><Search size={16}/>Buscar</button>
  </form>;
}
export function Whatsapp({ client, event, serviceId, fiscalId, onOpen }: {
  client: number; event: string; serviceId?: number; fiscalId?: number; onOpen?: () => void;
}) {
  const action = useAction();
  return <div className="stack">
    <button className="secondary" disabled={action.pending} onClick={() => {
      const popup = window.open('about:blank', '_blank');
      if (popup) popup.opener = null;
      void action.run(async () => {
        if (!popup) throw new Error('Permita pop-ups para abrir a conversa.');
        try {
          const result = await api<{url: string}>('clients/' + client + '/communication', 'POST', { event, serviceId, fiscalId });
          popup.location.replace(result.url);
          onOpen?.();
        } catch (error) { popup.close(); throw error; }
      }, 'Abertura registrada no histórico.');
    }}><MessageCircle size={17} aria-hidden="true"/>Abrir conversa no WhatsApp</button>
    <Notice error={action.error}>{action.success}</Notice>
  </div>;
}
