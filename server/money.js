const numberFormatter = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function parseAmountToCents(value, { allowZero = false, allowNegative = false } = {}) {
  if (value === null || value === undefined) throw new Error('Enter an amount.');
  let raw = String(value).trim();
  if (!raw) throw new Error('Enter an amount.');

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

  // A comma with one or two digits after it, and no dot, is treated as a decimal comma.
  if (!raw.includes('.') && /,\d{1,2}$/.test(raw)) {
    raw = raw.replace(/,(\d{1,2})$/, '.$1');
  } else {
    raw = raw.replace(/,/g, '');
  }

  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
    throw new Error('Enter a valid amount with up to two decimal places.');
  }

  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 9_000_000_000_000) {
    throw new Error('That amount is too large.');
  }
  if (negative && !allowNegative) throw new Error('The amount cannot be negative.');
  if (!allowZero && cents === 0) throw new Error('The amount must be greater than zero.');

  return negative ? -cents : cents;
}

export function formatCents(cents) {
  const value = Number(cents) || 0;
  const sign = value < 0 ? '−' : '';
  return `${sign}₱${numberFormatter.format(Math.abs(value) / 100)}`;
}

export function formatAbsCents(cents) {
  const value = Math.abs(Number(cents) || 0);
  return `₱${numberFormatter.format(value / 100)}`;
}

export function formatSignedCents(cents, direction) {
  const amount = formatAbsCents(cents);
  if (direction === 'in') return `+${amount}`;
  if (direction === 'out') return `−${amount}`;
  return amount;
}

export function centsToInput(cents) {
  return ((Number(cents) || 0) / 100).toFixed(2);
}

export function moneyParts(cents) {
  const value = Number(cents) || 0;
  const formatted = formatAbsCents(value);
  const body = formatted.replace('₱', '').trim();
  const [whole, fraction = '00'] = body.split('.');
  return {
    negative: value < 0,
    symbol: '₱',
    whole,
    fraction,
    formatted
  };
}

export function formatPercent(value) {
  const n = Math.max(0, Math.min(100, Number(value) || 0));
  return `${Math.round(n)}%`;
}
