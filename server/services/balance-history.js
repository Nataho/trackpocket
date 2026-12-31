import { localDate, todayIso } from '../dates.js';
import { listAccounts } from './accounts.js';

function isoFromDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

function dateRange(days) {
  const end = localDate(todayIso());
  const dates = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    dates.push(isoFromDate(new Date(end.getFullYear(), end.getMonth(), end.getDate() - i, 12)));
  }
  return dates;
}

/**
 * Daily end-of-day balances for the active wallets.
 *
 * Works backwards from today's balances. That keeps opening balances, transfers,
 * archived accounts, and records older than the chart range correct without
 * recomputing the entire ledger from scratch.
 */
export function getBalanceHistory(db, { days = 365 } = {}) {
  // 730 days lets a 1-year window end on any day of the 1-year activity calendar.
  const requested = Math.min(730, Math.max(1, Math.round(Number(days) || 365)));
  const dates = dateRange(requested);
  const start = dates[0];
  const today = dates[dates.length - 1];
  const accounts = listAccounts(db);
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const deltas = new Map();
  const counts = new Map();

  const addDelta = (accountId, date, cents) => {
    if (!byId.has(accountId)) return;
    let accountDeltas = deltas.get(accountId);
    if (!accountDeltas) {
      accountDeltas = new Map();
      deltas.set(accountId, accountDeltas);
    }
    accountDeltas.set(date, (accountDeltas.get(date) || 0) + cents);
  };

  const rows = db
    .prepare(
      `SELECT occurred_on, kind, amount_cents, fee_cents, account_id, transfer_account_id
       FROM records
       WHERE occurred_on >= ? AND occurred_on <= ?`
    )
    .all(start, today);

  for (const record of rows) {
    counts.set(record.occurred_on, (counts.get(record.occurred_on) || 0) + 1);
    const amount = Number(record.amount_cents) || 0;
    if (record.kind === 'income') {
      addDelta(record.account_id, record.occurred_on, amount);
    } else if (record.kind === 'expense') {
      addDelta(record.account_id, record.occurred_on, -amount);
    } else if (record.kind === 'transfer') {
      addDelta(record.account_id, record.occurred_on, -(amount + (Number(record.fee_cents) || 0)));
      if (record.transfer_account_id) {
        addDelta(record.transfer_account_id, record.occurred_on, amount);
      }
    }
  }

  const series = accounts.map((account) => {
    const values = new Array(dates.length);
    let balance = Number(account.balance_cents) || 0;
    const accountDeltas = deltas.get(account.id);
    for (let i = dates.length - 1; i >= 0; i -= 1) {
      values[i] = balance;
      balance -= accountDeltas?.get(dates[i]) || 0;
    }
    return {
      id: account.id,
      name: account.name,
      kind: account.kind,
      current: Number(account.balance_cents) || 0,
      values
    };
  });

  const totalValues = dates.map((_, index) =>
    series.reduce((sum, account) => sum + (Number(account.values[index]) || 0), 0)
  );
  const currentTotal = series.reduce((sum, account) => sum + account.current, 0);

  return {
    requestedDays: requested,
    dates,
    series,
    counts: dates.map((date) => counts.get(date) || 0),
    total: {
      current: currentTotal,
      values: totalValues
    }
  };
}
