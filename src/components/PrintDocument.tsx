import type { ReactNode } from 'react';
import { Printer } from 'lucide-react';
import { documentLabel, phoneLabel } from '../lib/format';
import { Brand } from '../pages/Account';

type CompanyIdentity = { name: string; taxId?: string; address?: string; phone?: string; email?: string };
type Detail = { label: string; value: ReactNode };

export function PrintButton() {
  return <button className="primary no-print" onClick={() => window.print()}><Printer size={17}/>Imprimir ou salvar PDF</button>;
}

export function PrintDocument({ company, title, reference, date, className = '', children }: {
  company: CompanyIdentity; title: string; reference?: string; date: string; className?: string; children: ReactNode;
}) {
  return <article className={'document ' + className}>
    <header className="document-brand">
      <Brand decorative/>
      <div>
        <strong>{company.name}</strong>
        {company.taxId && <p>CNPJ {documentLabel(company.taxId)}</p>}
        {company.address && <p>{company.address}</p>}
        {(company.phone || company.email) && <p>{[company.phone && phoneLabel(company.phone), company.email].filter(Boolean).join(' · ')}</p>}
      </div>
    </header>
    <div className="document-title">
      <div><h2>{title}</h2>{reference && <p>{reference}</p>}</div>
      <p>{date}</p>
    </div>
    {children}
  </article>;
}

export function DocumentDetails({ fields }: { fields: Detail[] }) {
  return <dl className="document-details">
    {fields.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function DocumentTotals({ lines = [], label, value }: { lines?: Detail[]; label: string; value: string }) {
  return <dl className="document-totals">
    {lines.map(line => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
    <div className="document-total"><dt>{label}</dt><dd>{value}</dd></div>
  </dl>;
}
