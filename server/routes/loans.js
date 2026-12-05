import { Router } from 'express';
import { todayIso } from '../dates.js';
import { setFlash } from '../flash.js';
import { centsToInput, parseAmountToCents } from '../money.js';
import { listAccounts } from '../services/accounts.js';
import {
  addPayment,
  createLoan,
  deleteLoan,
  deletePayment,
  getLoan,
  getLoanSummary,
  listLoans,
  updateLoan
} from '../services/loans.js';
import { removePhotoFiles } from '../services/photos.js';
import { ValidationError, id, isoDate, oneOf, text } from '../validation.js';

function parseLoanForm(body = {}) {
  const direction = oneOf(body.direction, ['owed_to_me', 'i_owe'], 'direction');
  const person = text(body.person, { name: 'a name', max: 120 });
  let principalCents;
  try {
    principalCents = parseAmountToCents(body.principal);
  } catch (error) {
    throw new ValidationError(error.message);
  }
  const startedOn = isoDate(body.started_on, { name: 'start date' });
  const dueOn = body.due_on ? isoDate(body.due_on, { name: 'due date' }) : null;
  if (dueOn && dueOn < startedOn) throw new ValidationError('The due date cannot be before the start date.');
  const note = text(body.note, { name: 'the note', required: false, max: 2000, multiline: true });
  const moved = Boolean(body.moved);
  const accountId = moved ? id(body.account_id, 'wallet') : null;
  return { direction, person, principalCents, startedOn, dueOn, note, moved, accountId };
}

function parsePaymentForm(body = {}) {
  let amountCents;
  try {
    amountCents = parseAmountToCents(body.amount);
  } catch (error) {
    throw new ValidationError(error.message);
  }
  const paidOn = isoDate(body.paid_on, { name: 'payment date' });
  const accountId = id(body.account_id, 'wallet');
  const note = text(body.note, { name: 'the note', required: false, max: 500, multiline: true });
  return { amountCents, paidOn, accountId, note };
}

function loanValues(body = {}) {
  return {
    direction: ['owed_to_me', 'i_owe'].includes(body.direction) ? body.direction : 'owed_to_me',
    person: body.person ?? '',
    principal: body.principal ?? '',
    started_on: body.started_on || todayIso(),
    due_on: body.due_on ?? '',
    note: body.note ?? '',
    moved: body.moved ? '1' : '',
    account_id: body.account_id ?? ''
  };
}

export function loansRouter({ db, config }) {
  const router = Router();

  router.get('/loans', (req, res) => {
    const view = ['owed_to_me', 'i_owe', 'settled', 'all'].includes(req.query.view)
      ? req.query.view
      : 'all';
    const loans = listLoans(db, { view });
    const summary = getLoanSummary(db);
    const viewRemainingCents = loans
      .filter((loan) => loan.status === 'open')
      .reduce((total, loan) => total + Number(loan.remaining_cents || 0), 0);
    res.render('loans/index', {
      pageTitle: 'Loans',
      active: 'loans',
      loans,
      summary,
      view,
      viewRemainingCents
    });
  });

  router.get('/loans/new', (req, res) => {
    const accounts = listAccounts(db);
    const direction = ['owed_to_me', 'i_owe'].includes(req.query.direction)
      ? req.query.direction
      : 'owed_to_me';
    res.render('loans/form', {
      pageTitle: 'Add loan',
      active: 'loans',
      values: {
        direction,
        person: '',
        principal: '',
        started_on: todayIso(),
        due_on: '',
        note: '',
        moved: '1',
        account_id: accounts[0] ? String(accounts[0].id) : ''
      },
      error: null,
      accounts
    });
  });

  router.post('/loans', (req, res, next) => {
    try {
      const input = parseLoanForm(req.body);
      const loanId = createLoan(db, input);
      setFlash(res, 'Loan added.');
      res.redirect(`/loans/${loanId}`);
    } catch (error) {
      if (error instanceof ValidationError) {
        res.status(400).render('loans/form', {
          pageTitle: 'Add loan',
          active: 'loans',
          values: loanValues(req.body),
          error: error.message,
          accounts: listAccounts(db)
        });
        return;
      }
      next(error);
    }
  });

  router.get('/loans/:id', (req, res, next) => {
    const loan = getLoan(db, Number(req.params.id));
    if (!loan) return next(new ValidationError('That loan does not exist.', 404));
    const accounts = listAccounts(db);
    res.render('loans/show', {
      pageTitle: loan.person,
      active: 'loans',
      loan,
      accounts,
      paymentDefaults: {
        amount: centsToInput(loan.remaining_cents),
        paid_on: todayIso(),
        account_id: accounts[0] ? String(accounts[0].id) : ''
      }
    });
  });

  router.post('/loans/:id', (req, res, next) => {
    const loanId = Number(req.params.id);
    try {
      const loan = getLoan(db, loanId);
      if (!loan) throw new ValidationError('That loan does not exist.', 404);
      const person = text(req.body.person, { name: 'a name', max: 120 });
      let principalCents;
      try {
        principalCents = parseAmountToCents(req.body.principal);
      } catch (error) {
        throw new ValidationError(error.message);
      }
      const dueOn = req.body.due_on ? isoDate(req.body.due_on, { name: 'due date' }) : null;
      if (dueOn && dueOn < loan.started_on) {
        throw new ValidationError('The due date cannot be before the start date.');
      }
      const note = text(req.body.note, { name: 'the note', required: false, max: 2000, multiline: true });
      updateLoan(db, loanId, { person, principalCents, dueOn, note });
      setFlash(res, 'Loan updated.');
      res.redirect(`/loans/${loanId}`);
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect(`/loans/${loanId}`);
      }
      next(error);
    }
  });

  router.post('/loans/:id/payments', (req, res, next) => {
    const loanId = Number(req.params.id);
    try {
      const input = parsePaymentForm(req.body);
      addPayment(db, loanId, input);
      setFlash(res, 'Payment recorded.');
      res.redirect(`/loans/${loanId}`);
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect(`/loans/${loanId}`);
      }
      next(error);
    }
  });

  router.post('/loans/:id/payments/:paymentId/delete', (req, res, next) => {
    const loanId = Number(req.params.id);
    const paymentId = Number(req.params.paymentId);
    try {
      const payment = db.prepare('SELECT * FROM loan_payments WHERE id = ?').get(paymentId);
      if (!payment || payment.loan_id !== loanId) {
        throw new ValidationError('That payment does not exist.', 404);
      }
      const result = deletePayment(db, paymentId);
      removePhotoFiles(result.photos, config.uploadsDir);
      setFlash(res, 'Payment removed.');
      res.redirect(`/loans/${loanId}`);
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect(`/loans/${loanId}`);
      }
      next(error);
    }
  });

  router.post('/loans/:id/delete', (req, res, next) => {
    const loanId = Number(req.params.id);
    try {
      const result = deleteLoan(db, loanId);
      removePhotoFiles(result.photos, config.uploadsDir);
      setFlash(res, 'Loan deleted.');
      res.redirect('/loans');
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect(`/loans/${loanId}`);
      }
      next(error);
    }
  });

  return router;
}
