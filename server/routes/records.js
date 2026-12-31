import express, { Router } from 'express';
import { currentMonthIso, isIsoMonth, todayIso } from '../dates.js';
import { setFlash } from '../flash.js';
import { wantsJson } from '../http.js';
import { centsToInput, parseAmountToCents } from '../money.js';
import { listAccounts, mostUsedAccountId } from '../services/accounts.js';
import { listCategories } from '../services/categories.js';
import { removePhotoFiles, savePhoto } from '../services/photos.js';
import {
  createRecord,
  deleteRecord,
  getRecord,
  getRecordForEdit,
  listRecords,
  updateRecord
} from '../services/records.js';
import { ValidationError, id, isoDate, oneOf, text } from '../validation.js';

function parseRecordForm(body = {}) {
  const kind = oneOf(body.kind, ['income', 'expense', 'transfer'], 'record type');
  let amountCents;
  try {
    amountCents = parseAmountToCents(body.amount);
  } catch (error) {
    throw new ValidationError(error.message);
  }
  const accountId = id(body.account_id, 'wallet');
  const transferAccountId =
    kind === 'transfer' ? id(body.transfer_account_id, 'destination wallet') : null;
  let feeCents = 0;
  if (kind === 'transfer' && String(body.fee ?? '').trim()) {
    try {
      feeCents = parseAmountToCents(body.fee, { allowZero: true });
    } catch (error) {
      throw new ValidationError(`Fee: ${error.message}`);
    }
  }
  const categoryId = kind !== 'transfer' && body.category_id ? id(body.category_id, 'category') : null;
  const title = text(body.title, {
    name: kind === 'transfer' ? 'a title' : 'a title',
    required: kind !== 'transfer',
    max: 120
  });
  const note = text(body.note, { name: 'the description', required: false, max: 2000, multiline: true });
  const occurredOn = isoDate(body.occurred_on, { name: 'date' });

  return {
    kind,
    amountCents,
    feeCents,
    accountId,
    transferAccountId,
    categoryId,
    title: title || 'Transfer',
    note,
    occurredOn
  };
}

function bodyValues(body = {}) {
  const kind = ['income', 'expense', 'transfer'].includes(body.kind) ? body.kind : 'expense';
  return {
    kind,
    amount: body.amount ?? '',
    fee: body.fee ?? '',
    account_id: body.account_id ?? '',
    transfer_account_id: body.transfer_account_id ?? '',
    category_id: body.category_id ?? '',
    title: body.title ?? '',
    note: body.note ?? '',
    occurred_on: body.occurred_on || todayIso()
  };
}

function valuesFromRecord(record) {
  return {
    kind: record.kind,
    amount: centsToInput(record.amount_cents),
    fee: Number(record.fee_cents) > 0 ? centsToInput(record.fee_cents) : '',
    account_id: String(record.account_id),
    transfer_account_id: record.transfer_account_id ? String(record.transfer_account_id) : '',
    category_id: record.category_id ? String(record.category_id) : '',
    title: record.title,
    note: record.note,
    occurred_on: record.occurred_on
  };
}

function parseFilters(query = {}) {
  const month = query.month === 'all' ? 'all' : isIsoMonth(query.month) ? query.month : currentMonthIso();
  const kind = ['income', 'expense', 'transfer'].includes(query.kind) ? query.kind : 'all';
  const accountId = Number(query.account) > 0 ? Number(query.account) : null;
  const categoryId = Number(query.category) > 0 ? Number(query.category) : null;
  const q = String(query.q || '').trim().slice(0, 100);
  const page = Number(query.page) > 0 ? Math.floor(Number(query.page)) : 1;
  return { month, kind, accountId, categoryId, q, page };
}

export function recordsRouter({ db, config }) {
  const router = Router();

  function formAccounts(record = null) {
    const accounts = listAccounts(db);
    if (record && !accounts.some((account) => account.id === record.account_id)) {
      const archived = listAccounts(db, { includeArchived: true }).find(
        (account) => account.id === record.account_id
      );
      if (archived) accounts.push(archived);
    }
    if (record?.transfer_account_id && !accounts.some((a) => a.id === record.transfer_account_id)) {
      const archived = listAccounts(db, { includeArchived: true }).find(
        (account) => account.id === record.transfer_account_id
      );
      if (archived) accounts.push(archived);
    }
    return accounts;
  }

  function formCategories(record = null) {
    let categories = listCategories(db);
    if (record) {
      const all = listCategories(db, { includeArchived: true });
      for (const category of all) {
        if (category.archived && ![record.category_id].includes(category.id)) continue;
        if (!categories.some((item) => item.id === category.id)) categories.push(category);
      }
    }
    return categories;
  }

  function renderForm(req, res, { values, error = null, recordId = null, status = 200 }) {
    const record = recordId ? getRecord(db, recordId) : null;
    res.status(status).render('records/form', {
      pageTitle: recordId ? 'Edit record' : 'Add record',
      active: 'records',
      values,
      error,
      recordId,
      record,
      accounts: formAccounts(record),
      categories: formCategories(record),
      maxPhotos: config.maxPhotosPerRecord
    });
  }

  router.get('/records', (req, res) => {
    const filters = parseFilters(req.query);
    const queryFilters = {
      month: filters.month,
      kind: filters.kind,
      account: filters.accountId || '',
      category: filters.categoryId || '',
      q: filters.q
    };
    const data = listRecords(db, {
      ...filters,
      pageSize: config.pageSize
    });
    const accounts = listAccounts(db, { includeArchived: true });
    const selectedAccount = filters.accountId
      ? accounts.find((account) => account.id === filters.accountId) || null
      : null;
    res.render('records/index', {
      pageTitle: selectedAccount ? `${selectedAccount.name} records` : 'Records',
      active: 'records',
      records: data.rows,
      total: data.total,
      page: data.page,
      pageCount: data.pageCount,
      summary: data.summary,
      filters,
      queryFilters,
      selectedAccount,
      accounts,
      categories: listCategories(db, { includeArchived: true })
    });
  });

  router.get('/records/new', (req, res) => {
    const kind = ['income', 'expense', 'transfer'].includes(req.query.kind)
      ? req.query.kind
      : 'expense';
    const accounts = listAccounts(db);
    const mostUsed = mostUsedAccountId(db);
    const values = {
      kind,
      amount: '',
      fee: '',
      account_id: mostUsed ? String(mostUsed) : accounts[0] ? String(accounts[0].id) : '',
      transfer_account_id: '',
      category_id: '',
      title: '',
      note: '',
      occurred_on: todayIso()
    };
    renderForm(req, res, { values });
  });

  router.post('/records', (req, res, next) => {
    try {
      const input = parseRecordForm(req.body);
      const recordId = createRecord(db, input);
      if (wantsJson(req)) {
        res.status(201).json({ ok: true, id: recordId, redirect: `/records/${recordId}` });
        return;
      }
      setFlash(res, 'Record saved.');
      res.redirect(`/records/${recordId}`);
    } catch (error) {
      if (wantsJson(req)) {
        res.status(error.status || 400).json({ ok: false, error: error.message });
        return;
      }
      if (error instanceof ValidationError) {
        renderForm(req, res, { values: bodyValues(req.body), error: error.message, status: 400 });
        return;
      }
      next(error);
    }
  });

  router.get('/records/:id', (req, res, next) => {
    const record = getRecord(db, Number(req.params.id));
    if (!record) return next(new ValidationError('That record does not exist.', 404));
    res.render('records/show', {
      pageTitle: record.title,
      active: 'records',
      record,
      maxPhotos: config.maxPhotosPerRecord,
      notice: req.query.notice === 'photos' ? 'The record was saved, but a photo could not be uploaded.' : null
    });
  });

  router.get('/records/:id/edit', (req, res, next) => {
    const record = getRecord(db, Number(req.params.id));
    if (!record) return next(new ValidationError('That record does not exist.', 404));
    if (record.loan_id) {
      setFlash(res, 'This record belongs to a loan. Edit it from the loan page.', 'error');
      return res.redirect(`/records/${record.id}`);
    }
    if (record.is_adjustment) {
      setFlash(res, 'Recount adjustments cannot be edited. Delete the record to undo it.', 'error');
      return res.redirect(`/records/${record.id}`);
    }
    res.render('records/form', {
      pageTitle: 'Edit record',
      active: 'records',
      values: valuesFromRecord(record),
      error: null,
      recordId: record.id,
      record,
      accounts: formAccounts(record),
      categories: formCategories(record),
      maxPhotos: config.maxPhotosPerRecord
    });
  });

  router.post('/records/:id', (req, res, next) => {
    const recordId = Number(req.params.id);
    const existing = getRecordForEdit(db, recordId);
    if (!existing) return next(new ValidationError('That record does not exist.', 404));
    if (existing.loan_id) {
      setFlash(res, 'This record belongs to a loan. Edit it from the loan page.', 'error');
      return res.redirect(`/records/${recordId}`);
    }
    if (existing.is_adjustment) {
      setFlash(res, 'Recount adjustments cannot be edited. Delete the record to undo it.', 'error');
      return res.redirect(`/records/${recordId}`);
    }
    try {
      const input = parseRecordForm(req.body);
      updateRecord(db, recordId, input);
      setFlash(res, 'Record updated.');
      res.redirect(`/records/${recordId}`);
    } catch (error) {
      if (error instanceof ValidationError) {
        renderForm(req, res, {
          values: bodyValues(req.body),
          error: error.message,
          recordId,
          status: 400
        });
        return;
      }
      next(error);
    }
  });

  router.post('/records/:id/delete', (req, res, next) => {
    try {
      const del = deleteRecord(db, Number(req.params.id));
      removePhotoFiles(del.photos, config.uploadsDir);
      setFlash(res, 'Record deleted.');
      res.redirect('/records');
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect(req.get('referer') || '/records');
      }
      next(error);
    }
  });

  router.post(
    '/records/:id/photos',
    express.raw({ type: () => true, limit: config.maxUploadBytes + 64 * 1024 }),
    (req, res, next) => {
      try {
        const record = getRecord(db, Number(req.params.id));
        if (!record) throw new ValidationError('That record does not exist.', 404);
        if (!Buffer.isBuffer(req.body)) {
          throw new ValidationError('That upload was not an image.');
        }
        const photo = savePhoto(db, record.id, {
          buffer: req.body,
          uploadsDir: config.uploadsDir,
          maxBytes: config.maxUploadBytes,
          maxPhotos: config.maxPhotosPerRecord
        });
        res.status(201).json({
          ok: true,
          photo: { id: photo.id, mime: photo.mime, bytes: photo.bytes }
        });
      } catch (error) {
        if (error instanceof ValidationError) {
          res.status(error.status || 400).json({ ok: false, error: error.message });
          return;
        }
        next(error);
      }
    }
  );

  return router;
}
