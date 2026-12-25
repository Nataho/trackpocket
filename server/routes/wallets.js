import { Router } from 'express';
import { setFlash } from '../flash.js';
import { formatCents, parseAmountToCents } from '../money.js';
import { getAccountWithBalance } from '../services/accounts.js';
import { recountWallet } from '../services/recounts.js';
import { ValidationError, text } from '../validation.js';

export function walletsRouter({ db }) {
  const router = Router();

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
