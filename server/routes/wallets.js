import { createReadStream, existsSync } from 'node:fs';
import express, { Router } from 'express';
import { setFlash } from '../flash.js';
import { wantsJson } from '../http.js';
import { formatCents, parseAmountToCents } from '../money.js';
import { getAccount, getAccountWithBalance } from '../services/accounts.js';
import { photoAbsolutePath } from '../services/photos.js';
import { recountWallet } from '../services/recounts.js';
import { deleteWalletLogo, saveWalletLogo } from '../services/wallet-logos.js';
import { ValidationError, text } from '../validation.js';
import { walletLogoUrl } from '../view-helpers.js';

export function walletsRouter({ db, config }) {
  const router = Router();

  router.get('/wallets/:id/logo', (req, res, next) => {
    const account = getAccount(db, Number(req.params.id));
    if (!account?.logo_file) return next(new ValidationError('That wallet has no logo.', 404));
    const absolute = photoAbsolutePath(config.uploadsDir, account.logo_file);
    if (!absolute || !existsSync(absolute)) {
      return next(new ValidationError('That logo file is missing.', 404));
    }
    res.setHeader('Content-Type', account.logo_mime || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    const stream = createReadStream(absolute);
    stream.on('error', next);
    stream.pipe(res);
  });

  router.post(
    '/wallets/:id/logo',
    express.raw({ type: () => true, limit: config.maxLogoBytes + 64 * 1024 }),
    (req, res, next) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          throw new ValidationError('Choose an image file.');
        }
        const wallet = saveWalletLogo(db, Number(req.params.id), {
          buffer: req.body,
          uploadsDir: config.uploadsDir,
          maxBytes: config.maxLogoBytes
        });
        res.status(201).json({ ok: true, logoUrl: walletLogoUrl(wallet) });
      } catch (error) {
        if (error instanceof ValidationError) {
          res.status(error.status || 400).json({ ok: false, error: error.message });
          return;
        }
        next(error);
      }
    }
  );

  router.post('/wallets/:id/logo/delete', (req, res, next) => {
    try {
      const wallet = deleteWalletLogo(db, Number(req.params.id), config.uploadsDir);
      if (wantsJson(req)) {
        res.json({ ok: true, logoUrl: walletLogoUrl(wallet) });
        return;
      }
      setFlash(res, 'Wallet logo removed.');
      res.redirect('/settings/wallets');
    } catch (error) {
      if (error instanceof ValidationError) {
        if (wantsJson(req)) {
          res.status(error.status || 400).json({ ok: false, error: error.message });
          return;
        }
        setFlash(res, error.message, 'error');
        return res.redirect('/settings/wallets');
      }
      next(error);
    }
  });

  function renderRecount(res, wallet, { error = null, values = { actual: '', note: '' }, status = 200 } = {}) {
    res.status(status).render('wallets/recount', {
      pageTitle: `Recount ${wallet.name}`,
      active: 'records',
      wallet,
      error,
      values
    });
  }

  router.get('/wallets/:id/recount', (req, res, next) => {
    const wallet = getAccountWithBalance(db, Number(req.params.id));
    if (!wallet) return next(new ValidationError('That wallet does not exist.', 404));
    if (wallet.archived) {
      setFlash(res, 'This wallet is archived. Restore it before recounting.', 'error');
      return res.redirect(`/records?account=${wallet.id}&month=all`);
    }
    renderRecount(res, wallet);
  });

  router.post('/wallets/:id/recount', (req, res, next) => {
    const accountId = Number(req.params.id);
    const wallet = getAccountWithBalance(db, accountId);
    if (!wallet) return next(new ValidationError('That wallet does not exist.', 404));
    const values = {
      actual: String(req.body.actual_balance ?? ''),
      note: String(req.body.note ?? '')
    };

    try {
      let actualCents;
      try {
        actualCents = parseAmountToCents(req.body.actual_balance, {
          allowZero: true,
          allowNegative: true
        });
      } catch (error) {
        throw new ValidationError(error.message);
      }
      const note = text(req.body.note, {
        name: 'the note',
        required: false,
        max: 500,
        multiline: true
      });

      const result = recountWallet(db, accountId, { actualCents, note });
      if (result.changed) {
        setFlash(
          res,
          `Recount saved. ${wallet.name} is now ${formatCents(result.balanceCents)}.`
        );
      } else {
        setFlash(
          res,
          `${wallet.name} already matches ${formatCents(result.balanceCents)}. No adjustment needed.`,
          'info'
        );
      }
      res.redirect(`/records?account=${wallet.id}&month=all`);
    } catch (error) {
      if (error instanceof ValidationError) {
        const freshWallet = getAccountWithBalance(db, accountId);
        if (!freshWallet) return next(error);
        renderRecount(res, freshWallet, {
          error: error.message,
          values,
          status: error.status === 404 ? 404 : 400
        });
        return;
      }
      next(error);
    }
  });

  return router;
}
