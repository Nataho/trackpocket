const MAX_CENTS = 9_000_000_000_000;
const INVALID_MESSAGE = 'Enter a valid amount or calculation using +, -, and *.';

function parsePlainAmount(value) {
  let raw = value.trim();
  let negative = false;
  if (raw.startsWith('(') && raw.endsWith(')')) {
    negative = true;
    raw = raw.slice(1, -1).trim();
  }
  if (raw.startsWith('-')) {
    negative = true;
    raw = raw.slice(1).trim();
  } else if (raw.startsWith('+')) {
    raw = raw.slice(1).trim();
  }
  raw = raw.replace(/php/gi, '').replace(/₱/g, '').replace(/[\s\u00a0]/g, '');
  if (!raw.includes('.') && /,\d{1,2}$/.test(raw)) raw = raw.replace(/,(\d{1,2})$/, '.$1');
  else raw = raw.replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) {
    throw new Error('That amount is too large.');
  }
  const signed = negative ? -cents : cents;
  return signed === 0 ? 0 : signed;
}

function parseExpression(value) {
  const clean = value.replace(/[\s\u00a0]/g, '');
  if (clean.length > 200) throw new Error('That calculation is too long.');
  const tokens = clean.match(/\d+(?:\.\d{1,2})?|\.\d{1,2}|[+\-*]/g);
  if (!tokens || tokens.join('') !== clean) throw new Error(INVALID_MESSAGE);
  let index = 0;

  function parseFactor() {
    const token = tokens[index];
    if (token === '+' || token === '-') {
      index += 1;
      const value = parseFactor();
      return token === '-' ? -value : value;
    }
    if (token === undefined || token === '*') throw new Error(INVALID_MESSAGE);
    index += 1;
    return Number(token);
  }

  function parseTerm() {
    let value = parseFactor();
    while (tokens[index] === '*') {
      index += 1;
      value *= parseFactor();
    }
    return value;
  }

  function parseSum() {
    let value = parseTerm();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operator = tokens[index];
      index += 1;
      const right = parseTerm();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  const result = parseSum();
  if (index !== tokens.length || !Number.isFinite(result)) {
    throw new Error(INVALID_MESSAGE);
  }
  const cents = Math.sign(result) * Math.round(Math.abs(result) * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(cents) > MAX_CENTS) {
    throw new Error('That amount is too large.');
  }
  return cents === 0 ? 0 : cents;
}

export function parseRecountCents(value) {
  if (value === null || value === undefined) throw new Error('Enter an amount.');
  const raw = String(value).trim();
  if (!raw) throw new Error('Enter an amount.');
  const plain = parsePlainAmount(raw);
  if (plain !== null) return plain;
  return parseExpression(raw);
}
