import { isIsoDate, isIsoMonth } from './dates.js';

export class ValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.status = status;
  }
}

export function text(value, { name = 'field', required = true, max = 200, multiline = false } = {}) {
  let out = value === null || value === undefined ? '' : String(value);
  out = out.replace(/\u0000/g, '').trim();
  if (!multiline) out = out.replace(/\s+/g, ' ');
  if (!out && required) throw new ValidationError(`Enter ${name}.`);
  if ([...out].length > max) throw new ValidationError(`Keep ${name} under ${max} characters.`);
  return out;
}

export function id(value, name = 'item') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new ValidationError(`Choose a valid ${name}.`);
  return n;
}

export function positiveInt(value, { name = 'amount', max = 9_000_000_000_000 } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > max) {
    throw new ValidationError(`Enter a valid ${name}.`);
  }
  return n;
}

export function oneOf(value, allowed, name = 'option') {
  if (!allowed.includes(value)) throw new ValidationError(`Choose a valid ${name}.`);
  return value;
}

export function isoDate(value, { name = 'date', required = true } = {}) {
  const out = String(value || '').trim();
  if (!out && !required) return null;
  if (!isIsoDate(out)) throw new ValidationError(`Enter a valid ${name}.`);
  return out;
}

export function isoMonth(value, { name = 'month', fallback = null } = {}) {
  const out = String(value || '').trim();
  if (!out || out === 'all') return 'all';
  if (!isIsoMonth(out)) throw new ValidationError(`Choose a valid ${name}.`);
  return out;
}

export function safeNextPath(value) {
  const next = String(value || '');
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/';
  return next;
}

export function password(value, { name = 'password' } = {}) {
  const out = String(value || '');
  if (out.length < 8) throw new ValidationError(`Use at least 8 characters for your ${name}.`);
  if (out.length > 200) throw new ValidationError('That password is too long.');
  return out;
}

export function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}
