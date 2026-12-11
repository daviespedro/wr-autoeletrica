const digits = (value: string) => value.replace(/\D/g, '');
export function phoneLabel(value: string) {
  const n = digits(value).slice(0, 11);
  if (n.length <= 2) return n ? `(${n}` : '';
  const split = n.length > 10 ? 7 : 6;
  return `(${n.slice(0, 2)}) ${n.slice(2, split)}${n.length > split ? '-' + n.slice(split) : ''}`;
}
export const numberLabel = (cents: number) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const currency = (cents: number) => `R$ ${numberLabel(cents)}`;
export function parseMoney(value: string): number {
  const normalized = value.replace(/R\$|\s/g, '');
  if (!/^\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?$|^\d+(?:[,.]\d{1,2})?$/.test(normalized)) return NaN;
  const grouped = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(normalized);
  const numeric = normalized.includes(',') || grouped ? normalized.replace(/\./g, '').replace(',', '.') : normalized;
  return Math.round(Number(numeric) * 100);
}

export function documentLabel(value?: string | null) {
  if (!value) return '';
  return value.length === 11
    ? value.replace(/^(...)(...)(...)(..)$/, '$1.$2.$3-$4')
    : value.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5');
}

export function fiscalTitle(note: { id: number; type: string; number: string; status: string }) {
  if (note.number) return note.type + ' ' + note.number;
  return (note.status === 'rascunho' ? 'Rascunho #' : 'Nota fiscal #') + note.id;
}
