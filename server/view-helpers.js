import {
  dateLabel,
  dateTimeLabel,
  dueLabel,
  formatDate,
  formatDateNumeric,
  formatMonth,
  currentMonthIso,
  todayIso,
  monthOptions
} from './dates.js';
import {
  formatAbsCents,
  formatCents,
  formatPercent,
  formatSignedCents,
  moneyParts
} from './money.js';
import { accountIcon, accountLabel, categoryIcon, icon } from './icons.js';
import { formatBytes } from './services/settings.js';

export function recordDirection(kind) {
  if (kind === 'income') return 'in';
  if (kind === 'expense') return 'out';
  return 'move';
}

export function recordIconName(record) {
  if (record.is_adjustment) return 'scale';
  if (record.loan_id) return 'coins';
  if (record.kind === 'transfer') return 'arrow-left-right';
  if (record.category_icon) return record.category_icon;
  return record.kind === 'income' ? 'arrow-down-left' : 'arrow-up-right';
}

export function recordAmount(record) {
  return formatSignedCents(record.amount_cents, recordDirection(record.kind));
}

export function recordBadge(record) {
  if (record.is_adjustment) return 'Recount';
  if (record.kind === 'income') return 'Income';
  if (record.kind === 'expense') return 'Expense';
  return 'Transfer';
}

export function initials(name) {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '?';
  return words
    .slice(0, 2)
    .map((word) => [...word][0])
    .join('')
    .toUpperCase();
}

export function plural(count, one, many = `${one}s`) {
  return Number(count) === 1 ? one : many;
}

export function loanDirectionLabel(direction) {
  return direction === 'owed_to_me' ? 'They owe me' : 'I owe them';
}

export function loanDirectionShort(direction) {
  return direction === 'owed_to_me' ? 'Owed to me' : 'I owe';
}

export function percentPaid(paid, principal) {
  if (!principal) return 0;
  return Math.max(0, Math.min(100, (Number(paid) / Number(principal)) * 100));
}

export function walletLogoUrl(account) {
  if (!account?.logo_file) return '';
  const version = String(account.logo_file).split('/').pop();
  return `/wallets/${account.id}/logo?v=${encodeURIComponent(version)}`;
}

export function buildUrl(pathname, params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export {
  accountIcon,
  accountLabel,
  categoryIcon,
  dateLabel,
  dateTimeLabel,
  dueLabel,
  formatAbsCents,
  formatBytes,
  formatCents,
  formatDate,
  formatDateNumeric,
  formatMonth,
  formatPercent,
  formatSignedCents,
  icon,
  moneyParts,
  monthOptions,
  currentMonthIso,
  todayIso
};
