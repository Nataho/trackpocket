import { Router } from 'express';
import {
  changePassword,
  createSession,
  createUser,
  deleteSession,
  hasUser,
  SESSION_COOKIE,
  clearPreauthToken,
  issuePreauthToken,
  readPreauthToken,
  safeTokenEqual,
  sessionCookieOptions,
  clearCookieOptions,
  verifyUserPassword
} from '../auth.js';
import { setFlash } from '../flash.js';
import { requestIp } from '../http.js';
import { password as validatePassword, safeNextPath } from '../validation.js';

export function authRouter({ db, config, loginLimiter }) {
  const router = Router();

  function csrfOk(req) {
    return safeTokenEqual(req.body.auth_csrf, readPreauthToken(req));
  }

  function renderSetup(res, { error = null, status = 200, authCsrf }) {
    res.status(status).render('setup', {
      pageTitle: 'Set up',
      error,
      authCsrf,
      values: { password: '', confirm: '' },
      bodyClass: 'auth-page'
    });
  }

  function renderLogin(res, { error = null, status = 200, next = '/', authCsrf }) {
    res.status(status).render('login', {
      pageTitle: 'Sign in',
      error,
      authCsrf,
      next,
      bodyClass: 'auth-page'
    });
  }

  router.get('/setup', (req, res) => {
    if (hasUser(db)) return res.redirect('/login');
    renderSetup(res, { authCsrf: issuePreauthToken(req, res, config) });
  });

  router.post('/setup', (req, res) => {
    if (hasUser(db)) return res.redirect('/login');
    if (!csrfOk(req)) {
      return renderSetup(res, {
        status: 403,
        error: 'That setup page expired. Try again from the fresh form below.',
        authCsrf: issuePreauthToken(req, res, config)
      });
    }
    try {
      const password = validatePassword(req.body.password);
      if (password !== String(req.body.confirm || '')) {
        throw new Error('The two passwords do not match.');
      }
      createUser(db, password);
      const session = createSession(db, { days: config.sessionDays });
      res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(req, config));
      clearPreauthToken(req, res, config);
      res.redirect('/');
    } catch (error) {
      renderSetup(res, {
        status: 400,
        error: error.message,
        authCsrf: issuePreauthToken(req, res, config)
      });
    }
  });

  router.get('/login', (req, res) => {
    if (!hasUser(db)) return res.redirect('/setup');
    renderLogin(res, {
      next: safeNextPath(req.query.next),
      authCsrf: issuePreauthToken(req, res, config)
    });
  });

  router.post('/login', (req, res) => {
    if (!hasUser(db)) return res.redirect('/setup');
    const next = safeNextPath(req.body.next);
    if (!csrfOk(req)) {
      return renderLogin(res, {
        status: 403,
        error: 'That sign-in page expired. Try again from the fresh form below.',
        next,
        authCsrf: issuePreauthToken(req, res, config)
      });
    }

    const key = requestIp(req);
    const limit = loginLimiter.check(key);

    if (!limit.allowed) {
      renderLogin(res, {
        status: 429,
        error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfter / 60)} minute${
          Math.ceil(limit.retryAfter / 60) === 1 ? '' : 's'
        }.`,
        next,
        authCsrf: issuePreauthToken(req, res, config)
      });
      return;
    }

    if (!verifyUserPassword(db, req.body.password)) {
      loginLimiter.fail(key);
      renderLogin(res, {
        status: 401,
        error: 'That password is not right.',
        next,
        authCsrf: issuePreauthToken(req, res, config)
      });
      return;
    }

    loginLimiter.reset(key);
    const session = createSession(db, { days: config.sessionDays });
    res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(req, config));
    clearPreauthToken(req, res, config);
    res.redirect(next);
  });

  router.post('/logout', (req, res) => {
    if (req.session) deleteSession(db, req.session.id);
    res.clearCookie(SESSION_COOKIE, clearCookieOptions(req, config));
    clearPreauthToken(req, res, config);
    res.redirect('/login');
  });

  router.get('/logout', (req, res) => res.redirect('/'));

  router.post('/settings/security/password', (req, res) => {
    try {
      const current = String(req.body.current_password || '');
      const next = validatePassword(req.body.new_password, { name: 'new password' });
      if (next !== String(req.body.confirm_password || '')) {
        throw new Error('The two new passwords do not match.');
      }
      if (!verifyUserPassword(db, current)) {
        throw new Error('Your current password is not right.');
      }
      changePassword(db, next);
      db.prepare('DELETE FROM sessions WHERE id != ?').run(req.session.id);
      setFlash(res, 'Password changed. Other devices have been signed out.');
      res.redirect('/settings/security');
    } catch (error) {
      setFlash(res, error.message, 'error');
      res.redirect('/settings/security');
    }
  });

  return router;
}
