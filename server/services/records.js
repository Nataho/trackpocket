import { currentMonthIso, monthBounds, nowIso } from '../dates.js';
import { ValidationError } from '../validation.js';
import { getAccount } from './accounts.js';
import { getCategory } from './categories.js';

const RECORD_SELECT = `
  SELECT
    r.*,
    a.name AS account_name,
    a.kind AS account_kind,
    a.logo_file AS account_logo_file,
    ta.name AS transfer_account_name,
    ta.kind AS transfer_account_kind,
    ta.logo_file AS transfer_account_logo_file,
    c.name AS category_name,
    c.icon AS category_icon,
    l.person AS loan_person,
    l.direction AS loan_direction,
    l.status AS loan_status,
    (SELECT p.id FROM record_photos p WHERE p.record_id = r.id ORDER BY p.sort, p.id LIMIT 1) AS photo_id,
    (SELECT COUNT(*) FROM record_photos p WHERE p.record_id = r.id) AS photo_count
  FROM records r
  JOIN accounts a ON a.id = r.account_id
  LEFT JOIN accounts ta ON ta.id = r.transfer_account_id
  LEFT JOIN categories c ON c.id = r.category_id
  LEFT JOIN loans l ON l.id = r.loan_id
`;

function likePattern(value) {
  return `%${String(value).replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

function buildFilters(filters = {}) {
  const where = [];
  const params = [];

  if (filters.month && filters.month !== 'all') {
    const { start, end } = monthBounds(filters.month);
    where.push('r.occurred_on >= ? AND r.occurred_on <= ?');
    params.push(start, end);
  }
  if (filters.kind && filters.kind !== 'all') {
    if (!['income', 'expense', 'transfer'].includes(filters.kind)) {
      throw new ValidationError('Choose a valid record type.');
    }
    where.push('r.kind = ?');
    params.push(filters.kind);
  }
  if (filters.accountId) {
    where.push('(r.account_id = ? OR r.transfer_account_id = ?)');
    params.push(filters.accountId, filters.accountId);
  }
  if (filters.categoryId) {
    where.push('r.category_id = ?');
    params.push(filters.categoryId);
  }
  if (filters.q) {
    where.push("(r.title LIKE ? ESCAPE '\\' OR r.note LIKE ? ESCAPE '\\')");
    const pattern = likePattern(filters.q);
    params.push(pattern, pattern);
  }

  return {
    sql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params
  };
}

export function listRecords(db, filters = {}) {
  const pageSize = Math.max(1, Math.min(100, Number(filters.pageSize) || 40));
  const filter = buildFilters(filters);
  const total = Number(
    db
      .prepare(`SELECT COUNT(*) AS n FROM records r ${filter.sql}`)
      .get(...filter.params).n
  );
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(pageCount, Number(filters.page) || 1));
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(
      `${RECORD_SELECT}
       ${filter.sql}
       ORDER BY r.occurred_on DESC, r.created_at DESC, r.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...filter.params, pageSize, offset);

  const summary = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN r.kind = 'income' AND r.loan_id IS NULL THEN r.amount_cents ELSE 0 END), 0) AS income_cents,
         COALESCE(SUM(CASE
           WHEN r.kind = 'expense' AND r.loan_id IS NULL THEN r.amount_cents
           WHEN r.kind = 'transfer' THEN r.fee_cents
           ELSE 0
         END), 0) AS expense_cents,
         COALESCE(SUM(CASE WHEN r.kind = 'transfer' THEN r.amount_cents ELSE 0 END), 0) AS transfer_cents
       FROM records r ${filter.sql}`
    )
    .get(...filter.params);

  return {
    rows,
    total,
    page,
    pageSize,
    pageCount,
    summary: {
      incomeCents: Number(summary.income_cents) || 0,
      expenseCents: Number(summary.expense_cents) || 0,
      transferCents: Number(summary.transfer_cents) || 0,
      netCents: (Number(summary.income_cents) || 0) - (Number(summary.expense_cents) || 0)
    }
  };
}

export function recentRecords(db, limit = 5) {
  return db
    .prepare(
      `${RECORD_SELECT}
       ORDER BY r.occurred_on DESC, r.created_at DESC, r.id DESC
       LIMIT ?`
    )
    .all(limit);
}

export function getRecord(db, recordId) {
  const record = db.prepare(`${RECORD_SELECT} WHERE r.id = ?`).get(recordId);
  if (!record) return null;
  record.photos = db
    .prepare('SELECT * FROM record_photos WHERE record_id = ? ORDER BY sort, id')
    .all(recordId);
  return record;
}

export function getRecordForEdit(db, recordId) {
  return db.prepare('SELECT * FROM records WHERE id = ?').get(recordId) || null;
}

function validateReferences(
  db,
  { kind, accountId, transferAccountId, categoryId },
  { requireActive = true, allowedArchivedAccountIds = [] } = {}
) {
  const account = getAccount(db, accountId);
  if (!account) throw new ValidationError('Choose a valid wallet.');
  if (requireActive && account.archived && !allowedArchivedAccountIds.includes(account.id)) {
    throw new ValidationError('That wallet is archived.');
  }

  if (kind === 'transfer') {
    if (!transferAccountId) throw new ValidationError('Choose the wallet receiving the transfer.');
    if (Number(transferAccountId) === Number(accountId)) {
      throw new ValidationError('Choose two different wallets for a transfer.');
    }
    const destination = getAccount(db, transferAccountId);
    if (!destination) throw new ValidationError('Choose a valid destination wallet.');
    if (
      requireActive &&
      destination.archived &&
      !allowedArchivedAccountIds.includes(destination.id)
    ) {
      throw new ValidationError('That wallet is archived.');
    }
    return;
  }

  if (categoryId) {
    const category = getCategory(db, categoryId);
    if (!category) throw new ValidationError('Choose a valid category.');
    if (category.kind !== kind) throw new ValidationError('That category does not match this record type.');
  }
}

export function insertRecordRow(
  db,
  {
    kind,
    amountCents,
    feeCents = 0,
    accountId,
    transferAccountId = null,
    categoryId = null,
    title,
    note = '',
    occurredOn,
    loanId = null,
    loanRole = null,
    isAdjustment = false
  }
) {
  const stamp = nowIso();
  const result = db
    .prepare(
      `INSERT INTO records
        (kind, amount_cents, fee_cents, account_id, transfer_account_id, category_id, title, note,
         occurred_on, loan_id, loan_role, is_adjustment, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      kind,
      amountCents,
      kind === 'transfer' ? feeCents || 0 : 0,
      accountId,
      kind === 'transfer' ? transferAccountId : null,
      kind === 'transfer' ? null : categoryId || null,
      title,
      note || '',
      occurredOn,
      loanId,
      loanRole,
      isAdjustment ? 1 : 0,
      stamp,
      stamp
    );
  return Number(result.lastInsertRowid);
}

export function createRecord(db, input) {
  validateReferences(db, input);
  return insertRecordRow(db, input);
}

export function updateRecord(db, recordId, input) {
  const existing = getRecordForEdit(db, recordId);
  if (!existing) throw new ValidationError('That record does not exist.', 404);
  if (existing.loan_id) {
    throw new ValidationError('This record is linked to a loan. Edit it from the loan page.');
  }
  if (existing.is_adjustment) {
    throw new ValidationError('Recount adjustments cannot be edited. Delete this record to undo it.');
  }
  validateReferences(db, input, {
    allowedArchivedAccountIds: [existing.account_id, existing.transfer_account_id].filter(Boolean)
  });

  db.prepare(
    `UPDATE records SET
       kind = ?,
       amount_cents = ?,
       fee_cents = ?,
       account_id = ?,
       transfer_account_id = ?,
       category_id = ?,
       title = ?,
       note = ?,
       occurred_on = ?,
       updated_at = ?
     WHERE id = ?`
  ).run(
    input.kind,
    input.amountCents,
    input.kind === 'transfer' ? input.feeCents || 0 : 0,
    input.accountId,
    input.kind === 'transfer' ? input.transferAccountId : null,
    input.kind === 'transfer' ? null : input.categoryId || null,
    input.title,
    input.note || '',
    input.occurredOn,
    nowIso(),
    recordId
  );
  return getRecord(db, recordId);
}

export function deleteRecord(db, recordId) {
  const existing = getRecord(db, recordId);
  if (!existing) throw new ValidationError('That record does not exist.', 404);
  if (existing.loan_id) {
    throw new ValidationError('This record is linked to a loan. Delete it from the loan page.');
  }
  const photos = existing.photos.map((photo) => photo.file);
  db.prepare('DELETE FROM records WHERE id = ?').run(recordId);
  return { photos };
}

export function monthSummary(db, month = currentMonthIso()) {
  const { start, end } = monthBounds(month);
  const row = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN kind = 'income' AND loan_id IS NULL THEN amount_cents ELSE 0 END), 0) AS income_cents,
        COALESCE(SUM(CASE
          WHEN kind = 'expense' AND loan_id IS NULL THEN amount_cents
          WHEN kind = 'transfer' THEN fee_cents
          ELSE 0
        END), 0) AS expense_cents,
        COALESCE(SUM(CASE WHEN kind = 'transfer' THEN amount_cents ELSE 0 END), 0) AS transfer_cents,
        COUNT(*) AS record_count
       FROM records
       WHERE occurred_on >= ? AND occurred_on <= ?`
    )
    .get(start, end);
  return {
    incomeCents: Number(row.income_cents) || 0,
    expenseCents: Number(row.expense_cents) || 0,
    transferCents: Number(row.transfer_cents) || 0,
    recordCount: Number(row.record_count) || 0
  };
}

