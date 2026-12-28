import { nowIso } from '../dates.js';
import { transaction } from '../db.js';
import { ValidationError } from '../validation.js';
import { getAccount } from './accounts.js';
import { insertRecordRow } from './records.js';

const LOAN_SELECT = `
  SELECT
    l.*,
    COALESCE(SUM(p.amount_cents), 0) AS paid_cents,
    MAX(l.principal_cents - COALESCE(SUM(p.amount_cents), 0), 0) AS remaining_cents,
    (SELECT r.id FROM records r WHERE r.loan_id = l.id AND r.loan_role = 'disbursement'
      ORDER BY r.id LIMIT 1) AS disbursement_record_id,
    (SELECT r.account_id FROM records r WHERE r.loan_id = l.id AND r.loan_role = 'disbursement'
      ORDER BY r.id LIMIT 1) AS disbursement_account_id
  FROM loans l
  LEFT JOIN loan_payments p ON p.loan_id = l.id
`;

export function listLoans(db, { view = 'open' } = {}) {
  const conditions = [];
  if (view === 'owed_to_me') {
    conditions.push("l.direction = 'owed_to_me'", "l.status = 'open'");
  } else if (view === 'i_owe') {
    conditions.push("l.direction = 'i_owe'", "l.status = 'open'");
  } else if (view === 'settled') {
    conditions.push("l.status = 'settled'");
  } else if (view === 'open') {
    conditions.push("l.status = 'open'");
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return db
    .prepare(
      `${LOAN_SELECT}
       ${where}
       GROUP BY l.id
       ORDER BY CASE WHEN l.status = 'open' THEN 0 ELSE 1 END,
                CASE WHEN l.due_on IS NULL THEN 1 ELSE 0 END,
                l.due_on ASC,
                l.created_at DESC`
    )
    .all();
}

export function getLoan(db, loanId) {
  const loan = db.prepare(`${LOAN_SELECT} WHERE l.id = ? GROUP BY l.id`).get(loanId);
  if (!loan) return null;
  loan.payments = db
    .prepare(
      `SELECT p.*, r.account_id, a.name AS account_name, a.kind AS account_kind,
              a.logo_file AS account_logo_file
       FROM loan_payments p
       LEFT JOIN records r ON r.id = p.record_id
       LEFT JOIN accounts a ON a.id = r.account_id
       WHERE p.loan_id = ?
       ORDER BY p.paid_on DESC, p.id DESC`
    )
    .all(loanId);
  loan.disbursement = loan.disbursement_record_id
    ? db
        .prepare(
          `SELECT r.*, a.name AS account_name, a.kind AS account_kind,
                  a.logo_file AS account_logo_file
           FROM records r JOIN accounts a ON a.id = r.account_id
           WHERE r.id = ?`
        )
        .get(loan.disbursement_record_id)
    : null;
  return loan;
}

export function getLoanSummary(db) {
  const row = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN direction = 'owed_to_me' THEN remaining ELSE 0 END), 0) AS receivable_cents,
        COALESCE(SUM(CASE WHEN direction = 'i_owe' THEN remaining ELSE 0 END), 0) AS payable_cents,
        COALESCE(SUM(CASE WHEN direction = 'owed_to_me' THEN 1 ELSE 0 END), 0) AS receivable_count,
        COALESCE(SUM(CASE WHEN direction = 'i_owe' THEN 1 ELSE 0 END), 0) AS payable_count
       FROM (
         SELECT l.direction,
                MAX(l.principal_cents - COALESCE(SUM(p.amount_cents), 0), 0) AS remaining
         FROM loans l
         LEFT JOIN loan_payments p ON p.loan_id = l.id
         WHERE l.status = 'open'
         GROUP BY l.id
       )`
    )
    .get();
  const receivableCents = Number(row.receivable_cents) || 0;
  const payableCents = Number(row.payable_cents) || 0;
  return {
    receivableCents,
    payableCents,
    receivableCount: Number(row.receivable_count) || 0,
    payableCount: Number(row.payable_count) || 0,
    netCents: receivableCents - payableCents
  };
}

function recordTitle(direction, role, person) {
  if (role === 'disbursement') {
    return direction === 'owed_to_me' ? `Loan to ${person}` : `Borrowed from ${person}`;
  }
  return direction === 'owed_to_me' ? `Repayment from ${person}` : `Payment to ${person}`;
}

export function createLoan(
  db,
  {
    direction,
    person,
    principalCents,
    startedOn,
    dueOn = null,
    note = '',
    moved = true,
    accountId = null
  }
) {
  if (!['owed_to_me', 'i_owe'].includes(direction)) {
    throw new ValidationError('Choose who owes whom.');
  }
  if (!person || !String(person).trim()) throw new ValidationError('Enter a name.');
  if (!Number.isInteger(principalCents) || principalCents <= 0) {
    throw new ValidationError('Enter a valid loan amount.');
  }
  if (moved) {
    const account = getAccount(db, accountId);
    if (!account) throw new ValidationError('Choose the wallet that moved the money.');
    if (account.archived) throw new ValidationError('That wallet is archived.');
  }

  return transaction(db, () => {
    const stamp = nowIso();
    const result = db
      .prepare(
        `INSERT INTO loans
          (direction, person, principal_cents, started_on, due_on, note, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`
      )
      .run(direction, person, principalCents, startedOn, dueOn || null, note || '', stamp, stamp);
    const loanId = Number(result.lastInsertRowid);

    if (moved) {
      insertRecordRow(db, {
        kind: direction === 'owed_to_me' ? 'expense' : 'income',
        amountCents: principalCents,
        accountId,
        title: recordTitle(direction, 'disbursement', person),
        note: note || '',
        occurredOn: startedOn,
        loanId,
        loanRole: 'disbursement'
      });
    }
    return loanId;
  });
}

export function updateLoan(db, loanId, { person, principalCents, dueOn = null, note = '' }) {
  const loan = getLoan(db, loanId);
  if (!loan) throw new ValidationError('That loan does not exist.', 404);
  if (loan.payments.length && Number(principalCents) !== Number(loan.principal_cents)) {
    throw new ValidationError('The principal cannot change after a payment has been recorded.');
  }
  if (!Number.isInteger(principalCents) || principalCents <= 0) {
    throw new ValidationError('Enter a valid loan amount.');
  }

  return transaction(db, () => {
    const stamp = nowIso();
    db.prepare(
      'UPDATE loans SET person = ?, principal_cents = ?, due_on = ?, note = ?, updated_at = ? WHERE id = ?'
    ).run(person, principalCents, dueOn || null, note || '', stamp, loanId);

    if (loan.disbursement_record_id) {
      db.prepare(
        'UPDATE records SET title = ?, amount_cents = ?, updated_at = ? WHERE id = ?'
      ).run(
        recordTitle(loan.direction, 'disbursement', person),
        principalCents,
        stamp,
        loan.disbursement_record_id
      );
    }
    if (person !== loan.person) {
      db.prepare(
        "UPDATE records SET title = ?, updated_at = ? WHERE loan_id = ? AND loan_role = 'payment'"
      ).run(recordTitle(loan.direction, 'payment', person), stamp, loanId);
    }
    return getLoan(db, loanId);
  });
}

export function addPayment(
  db,
  loanId,
  { amountCents, paidOn, accountId, note = '' }
) {
  const loan = getLoan(db, loanId);
  if (!loan) throw new ValidationError('That loan does not exist.', 404);
  if (loan.status === 'settled') throw new ValidationError('That loan is already settled.');
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new ValidationError('Enter a valid payment amount.');
  }
  if (amountCents > loan.remaining_cents) {
    throw new ValidationError('The payment is more than what is still owed.');
  }
  const account = getAccount(db, accountId);
  if (!account) throw new ValidationError('Choose a valid wallet.');
  if (account.archived) throw new ValidationError('That wallet is archived.');

  return transaction(db, () => {
    const stamp = nowIso();
    const paymentResult = db
      .prepare(
        'INSERT INTO loan_payments (loan_id, amount_cents, paid_on, note, record_id, created_at) VALUES (?, ?, ?, ?, NULL, ?)'
      )
      .run(loanId, amountCents, paidOn, note || '', stamp);
    const paymentId = Number(paymentResult.lastInsertRowid);

    const recordId = insertRecordRow(db, {
      kind: loan.direction === 'owed_to_me' ? 'income' : 'expense',
      amountCents,
      accountId,
      title: recordTitle(loan.direction, 'payment', loan.person),
      note: note || '',
      occurredOn: paidOn,
      loanId,
      loanRole: 'payment'
    });
    db.prepare('UPDATE loan_payments SET record_id = ? WHERE id = ?').run(recordId, paymentId);

    const paid = db
      .prepare('SELECT COALESCE(SUM(amount_cents), 0) AS paid FROM loan_payments WHERE loan_id = ?')
      .get(loanId).paid;
    if (Number(paid) >= loan.principal_cents) {
      db.prepare("UPDATE loans SET status = 'settled', updated_at = ? WHERE id = ?").run(stamp, loanId);
    }
    return paymentId;
  });
}

export function deletePayment(db, paymentId) {
  const payment = db.prepare('SELECT * FROM loan_payments WHERE id = ?').get(paymentId);
  if (!payment) throw new ValidationError('That payment does not exist.', 404);
  return transaction(db, () => {
    let photos = [];
    if (payment.record_id) {
      photos = db
        .prepare('SELECT file FROM record_photos WHERE record_id = ?')
        .all(payment.record_id)
        .map((row) => row.file);
    }
    db.prepare('DELETE FROM loan_payments WHERE id = ?').run(paymentId);
    if (payment.record_id) db.prepare('DELETE FROM records WHERE id = ?').run(payment.record_id);
    db.prepare("UPDATE loans SET status = 'open', updated_at = ? WHERE id = ?").run(
      nowIso(),
      payment.loan_id
    );
    return { loanId: payment.loan_id, photos };
  });
}

export function deleteLoan(db, loanId) {
  const loan = getLoan(db, loanId);
  if (!loan) throw new ValidationError('That loan does not exist.', 404);
  if (loan.payments.length) {
    throw new ValidationError('Delete this loan’s payments before deleting the loan.');
  }
  return transaction(db, () => {
    const photos = db
      .prepare('SELECT file FROM record_photos WHERE record_id IN (SELECT id FROM records WHERE loan_id = ?)')
      .all(loanId)
      .map((row) => row.file);
    db.prepare('DELETE FROM records WHERE loan_id = ?').run(loanId);
    db.prepare('DELETE FROM loans WHERE id = ?').run(loanId);
    return { photos };
  });
}
