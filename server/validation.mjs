export class HttpError extends Error {
  constructor(status, message, field) {
    super(message);
    Object.assign(this, { status, field });
  }
}
export function check(condition, message, field, status = 422) {
  if (!condition) throw new HttpError(status, message, field);
}
export function str(value, field, { required = false, max = 250 } = {}) {
  const cleaned = value == null ? '' : typeof value === 'string' ? value.trim() : null;
  check(cleaned !== null && cleaned.length <= max && (!required || cleaned.length > 0), required
    ? `Preencha o campo com até ${max} caracteres.` : `Use até ${max} caracteres.`, field);
  return cleaned;
}
export function number(value, field, { min = 0, max = 100_000_000_000, optional = false } = {}) {
  if (optional && (value == null || value === '')) return null;
  check(Number.isSafeInteger(value) && value >= min && value <= max, 'Informe um número válido.', field);
  return value;
}
export const id = (value, field, required = field === 'id') => number(typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value, field,
  { min: 1, max: Number.MAX_SAFE_INTEGER, optional: !required });
export function pick(value, values, field) {
  check(values.includes(value), 'Selecione uma opção válida.', field);
  return value;
}
export function date(value, field = 'date') {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '1900-01-01' &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value,
  'Informe uma data válida.', field);
  return value;
}
export function period(query) {
  const from = query.get('from') ? date(query.get('from'), 'from') : '1900-01-01';
  const to = query.get('to') ? date(query.get('to'), 'to') : '9999-12-31';
  check(from <= to, 'A data final deve ser igual ou posterior à inicial.', 'to');
  return [from, to];
}
export function email(value) {
  const result = str(value, 'email', { max: 254 });
  check(!result || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result), 'Informe um e-mail válido.', 'email');
  return result;
}
export function phone(value, field = 'phone') {
  const raw = str(value, field, { max: 24 });
  const result = raw.replace(/[()\s-]/g, '').replace(/^\+55/, '');
  check(!raw || /^[1-9]{2}\d{8,9}$/.test(result), 'Informe um telefone brasileiro com DDD.', field);
  return result;
}
export function taxId(value, kind, required = false) {
  const raw = str(value, 'taxId', { required, max: 24 });
  if (!raw) return null;
  const normalized = raw.replace(/[.\/-]/g, '').toUpperCase();
  const isCpf = kind === 'PF';
  const format = isCpf ? /^\d{11}$/ : /^[0-9A-Z]{12}\d{2}$/;
  const weights = isCpf ? [10, 9, 8, 7, 6, 5, 4, 3, 2] : [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const digit = (data, factors) => {
    const remainder = factors.reduce((sum, weight, i) => sum + (data.charCodeAt(i) - 48) * weight, 0) % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };
  const body = normalized.slice(0, -2);
  const first = digit(body, weights);
  const second = digit(body + first, [isCpf ? 11 : 6, ...weights]);
  check(format.test(normalized) && !/^(\d)\1+$/.test(normalized) && body + first + second === normalized,
    `Informe um ${isCpf ? 'CPF' : 'CNPJ'} válido.`, 'taxId');
  return normalized;
}
export function found(row) {
  check(row, 'Registro não encontrado.', undefined, 404);
  return row;
}
export function version(row, value) {
  check(row.version === number(value, 'version', { min: 1 }), 'O registro mudou. Atualize a página e tente novamente.', undefined, 409);
}
export function page(query) {
  const current = query.has('page') ? number(Number(query.get('page')), 'page', { min: 1, max: 100_000 }) : 1;
  const limit = query.has('limit') ? number(Number(query.get('limit')), 'limit', { min: 1, max: 100 }) : 25;
  return { current, limit, offset: (current - 1) * limit };
}
export function search(query) {
  const term = str(query.get('q'), 'q', { max: 150 });
  return '%' + term.replace(/[\\%_]/g, char => '\\' + char) + '%';
}
