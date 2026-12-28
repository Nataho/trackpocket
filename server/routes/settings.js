import { Router } from 'express';
import { setFlash } from '../flash.js';
import { wantsJson } from '../http.js';
import { CATEGORY_ICONS } from '../icons.js';
import { parseAmountToCents } from '../money.js';
import { sendBackup } from '../services/backup.js';
import {
  createAccount,
  deleteAccount,
  getAccount,
  listAccounts,
  updateAccount
} from '../services/accounts.js';
import { removeWalletLogoFile } from '../services/wallet-logos.js';
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory
} from '../services/categories.js';
import { getStorageInfo, getTheme, saveTheme } from '../services/settings.js';
import { ValidationError, id, oneOf, text } from '../validation.js';

function parseWallet(body = {}) {
  const name = text(body.name, { name: 'a wallet name', max: 60 });
  const kind = oneOf(body.kind, ['bank', 'cash', 'ewallet'], 'wallet type');
  const raw = String(body.opening_balance ?? '').trim();
  let openingBalanceCents = 0;
  try {
    if (raw) {
      openingBalanceCents = parseAmountToCents(raw, { allowZero: true, allowNegative: true });
    }
  } catch (error) {
    throw new ValidationError(error.message);
  }
  return {
    name,
    kind,
    openingBalanceCents,
    archived: Boolean(body.archived)
  };
}

function parseCategory(body = {}) {
  const kind = oneOf(body.kind, ['income', 'expense'], 'category type');
  const name = text(body.name, { name: 'a category name', max: 60 });
  const icon = oneOf(body.icon, CATEGORY_ICONS, 'icon');
  return { kind, name, icon, archived: Boolean(body.archived) };
}

export function settingsRouter({ db, config }) {
  const router = Router();

  router.get('/settings', (req, res) => {
    const theme = getTheme(db);
    res.render('settings/index', {
      pageTitle: 'Settings',
      active: 'settings',
      theme,
      storage: getStorageInfo(db, config),
      user: db.prepare('SELECT * FROM users WHERE id = 1').get()
    });
  });

  router.get('/settings/appearance', (req, res) => {
    const theme = getTheme(db);
    res.render('settings/appearance', {
      pageTitle: 'Appearance',
      active: 'settings',
      theme
    });
  });

  router.post('/settings/appearance', (req, res, next) => {
    try {
      saveTheme(db, {
        preset: req.body.preset || 'custom',
        main: req.body.main,
        accent: req.body.accent,
        action: req.body.action
      });
      setFlash(res, 'Theme saved.');
      res.redirect('/settings/appearance');
    } catch (error) {
      if (error instanceof ValidationError || error.message) {
        setFlash(res, error.message, 'error');
        return res.redirect('/settings/appearance');
      }
      next(error);
    }
  });

  router.get('/settings/wallets', (req, res) => {
    res.render('settings/wallets', {
      pageTitle: 'Wallets',
      active: 'settings',
      accounts: listAccounts(db, { includeArchived: true })
    });
  });

  router.post('/settings/wallets', (req, res, next) => {
    try {
      const wallet = parseWallet(req.body);
      const walletId = createAccount(db, wallet);
      if (wantsJson(req)) {
        res.status(201).json({ ok: true, id: walletId, redirect: '/settings/wallets' });
        return;
      }
      setFlash(res, 'Wallet added.');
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

  router.post('/settings/wallets/:id', (req, res, next) => {
    try {
      const wallet = parseWallet(req.body);
      updateAccount(db, id(req.params.id, 'wallet'), wallet);
      setFlash(res, 'Wallet updated.');
      res.redirect('/settings/wallets');
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect('/settings/wallets');
      }
      next(error);
    }
  });

  router.post('/settings/wallets/:id/delete', (req, res, next) => {
    try {
      const walletId = id(req.params.id, 'wallet');
      const account = getAccount(db, walletId);
      deleteAccount(db, walletId);
      if (account?.logo_file) removeWalletLogoFile(account.logo_file, config.uploadsDir);
      setFlash(res, 'Wallet deleted.');
      res.redirect('/settings/wallets');
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect('/settings/wallets');
      }
      next(error);
    }
  });

  router.get('/settings/categories', (req, res) => {
    res.render('settings/categories', {
      pageTitle: 'Categories',
      active: 'settings',
      categories: listCategories(db, { includeArchived: true })
    });
  });

  router.post('/settings/categories', (req, res, next) => {
    try {
      const category = parseCategory(req.body);
      createCategory(db, category);
      setFlash(res, 'Category added.');
      res.redirect('/settings/categories');
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect('/settings/categories');
      }
      next(error);
    }
  });

  router.post('/settings/categories/:id', (req, res, next) => {
    try {
      const category = parseCategory(req.body);
      updateCategory(db, id(req.params.id, 'category'), category);
      setFlash(res, 'Category updated.');
      res.redirect('/settings/categories');
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect('/settings/categories');
      }
      next(error);
    }
  });

  router.post('/settings/categories/:id/delete', (req, res, next) => {
    try {
      deleteCategory(db, id(req.params.id, 'category'));
      setFlash(res, 'Category deleted.');
      res.redirect('/settings/categories');
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect('/settings/categories');
      }
      next(error);
    }
  });

  router.get('/settings/security', (req, res) => {
    res.render('settings/security', {
      pageTitle: 'Security',
      active: 'settings',
      user: db.prepare('SELECT * FROM users WHERE id = 1').get()
    });
  });

  router.get('/settings/data', (req, res) => {
    res.render('settings/data', {
      pageTitle: 'Data & backup',
      active: 'settings',
      storage: getStorageInfo(db, config),
      config
    });
  });

  router.get('/settings/backup', async (req, res, next) => {
    try {
      await sendBackup(res, { db, config });
    } catch (error) {
      if (!res.headersSent) return next(error);
      res.destroy(error);
    }
  });

  return router;
}
