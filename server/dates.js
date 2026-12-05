const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;

export function nowIso() {
  return new Date().toISOString();
}

export function todayIso() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')
  ].join('-');
}

export function currentMonthIso() {
  return todayIso().slice(0, 7);
}

export function isIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

export function isIsoMonth(value) {
  if (typeof value !== 'string' || !ISO_MONTH.test(value)) return false;
  const [year, month] = value.split('-').map(Number);
  return year >= 1900 && month >= 1 && month <= 12;
}

export function localDate(iso) {
  if (!isIsoDate(iso)) return null;
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0);
}

export function monthBounds(month) {
  if (!isIsoMonth(month)) throw new Error('Invalid month.');
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return {
    start: `${month}-01`,
    end: `${month}-${String(lastDay).padStart(2, '0')}`
  };
}

export function formatDate(iso, { short = false, year = true } = {}) {
  const date = localDate(iso);
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    month: short ? 'short' : 'long',
    day: 'numeric',
    ...(year ? { year: 'numeric' } : {})
  }).format(date);
}

export function formatDateNumeric(iso) {
  const date = localDate(iso);
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(date);
}

export function formatMonth(month) {
  if (!isIsoMonth(month)) return 'All time';
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric' }).format(
    new Date(year, monthNumber - 1, 1, 12)
  );
}

export function dateLabel(iso) {
  const today = todayIso();
  if (iso === today) return 'Today';
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayIso = [
    yesterday.getFullYear(),
    String(yesterday.getMonth() + 1).padStart(2, '0'),
    String(yesterday.getDate()).padStart(2, '0')
  ].join('-');
  if (iso === yesterdayIso) return 'Yesterday';
  return formatDate(iso, { short: false, year: false });
}

export function dateTimeLabel(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(date);
}

export function daysFromToday(iso) {
  const date = localDate(iso);
  if (!date) return null;
  const today = localDate(todayIso());
  return Math.round((date - today) / 86_400_000);
}

export function dueLabel(iso, status = 'open') {
  if (status === 'settled') return 'Settled';
  if (!iso) return 'No due date';
  const days = daysFromToday(iso);
  if (days === null) return 'No due date';
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} overdue`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days <= 30) return `Due in ${days} days`;
  return `Due ${formatDate(iso, { short: true })}`;
}

export function monthOptions(count = 18, selected = currentMonthIso()) {
  const options = [];
  const [year, month] = currentMonthIso().split('-').map(Number);
  for (let i = 0; i < count; i += 1) {
    const date = new Date(year, month - 1 - i, 1, 12);
    const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    options.push({ value, label: formatMonth(value) });
  }
  if (selected && !options.some((option) => option.value === selected)) {
    options.unshift({ value: selected, label: formatMonth(selected) });
  }
  return options;
}
