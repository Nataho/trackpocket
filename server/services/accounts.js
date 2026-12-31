import { nowIso } from '../dates.js';
import { transaction } from '../db.js';
import { ValidationError } from '../validation.js';

const BALANCE_SQL = `
  SELECT
    a.*,
    a.opening_balance_cents + COALESCE(SUM(
      CASE
        WHEN r.kind = 'income' AND r.account_id = a.id THEN r.amount_cents
        WHEN r.kind = 'expense' AND r.account_id = a.id THEN -r.amount_cents
        WHEN r.kind = 'transfer' AND r.account_id = a.id THEN -(r.amount_cents + r.fee_cents)
        WHEN r.kind = 'transfer' AND r.transfer_account_id = a.id THEN r.amount_cents
        ELSE 0
      END
    ), 0) AS balance_cents,
    COUNT(DISTINCT r.id) AS record_count
  FROM accounts a
  LEFT JOIN records r ON r.account_id = a.id OR r.transfer_account_id = a.id
`;

export function listAccounts(db, { includeArchived = false } = {}) {
  return db
    .prepare(
      `${BALANCE_SQL}
       WHERE (? = 1 OR a.archived = 0)
       GROUP BY a.id
       ORDER BY a.archived ASC, a.sort ASC, a.id ASC`
    )
    .all(includeArchived ? 1 : 0);
}

export function getAccount(db, accountId) {
  return db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) || null;
}

export function mostUsedAccountId(db) {
  const row = db
    .prepare(
      `SELECT r.account_id AS id
       FROM records r
       JOIN accounts a ON a.id = r.account_id
       WHERE a.archived = 0
       GROUP BY r.account_id
       ORDER BY COUNT(*) DESC, a.sort ASC, a.id ASC
       LIMIT 1`
    )
    .get();
  return row ? row.id : null;
}

export function getAccountWithBalance(db, accountId) {
  return (
    db
      .prepare(
        `${BALANCE_SQL}
         WHERE a.id = ?
         GROUP BY a.id`
      )
      .get(accountId) || null
  );
}

export function totalBalance(db) {
  return listAccounts(db).reduce((total, account) => total + Number(account.balance_cents || 0), 0);
}

export function createAccount(db, { name, kind, openingBalanceCents = 0 }) {
  return transaction(db, () => {
    const stamp = nowIso();
    const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS next FROM accounts').get().next;
    const result = db
      .prepare(
        `INSERT INTO accounts (name, kind, opening_balance_cents, archived, sort, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, ?, ?)`
      )
      .run(name, kind, openingBalanceCents, sort, stamp, stamp);
    return Number(result.lastInsertRowid);
  });
}

export function updateAccount(db, accountId, { name, kind, openingBalanceCents, archived }) {
  const existing = getAccount(db, accountId);
  if (!existing) throw new ValidationError('That wallet does not exist.', 404);
  const stamp = nowIso();
  db.prepare(
    `UPDATE accounts
     SET name = ?, kind = ?, opening_balance_cents = ?, archived = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    kind,
    Number(openingBalanceCents) || 0,
    archived ? 1 : 0,
    stamp,
    accountId
  );
  return getAccount(db, accountId);
}

export function accountRecordCount(db, accountId) {
  return Number(
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM records WHERE account_id = ? OR transfer_account_id = ?'
      )
      .get(accountId, accountId).n
  );
}

export function deleteAccount(db, accountId) {
  const existing = getAccount(db, accountId);
  if (!existing) throw new ValidationError('That wallet does not exist.', 404);
  if (accountRecordCount(db, accountId) > 0) {
    throw new ValidationError('This wallet has records. Archive it instead of deleting it.');
  }
  db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
}
