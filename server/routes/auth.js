import { Router } from 'express';
import {
  changePassword,
  createSession,
  createUser,
  deleteSession,
  hasUser,
  SESSION_COOKIE,
  sessionCookieOptions,
  clearCookieOptions,
  verifyUserPassword
} from '../auth.js';
import { setFlash } from '../flash.js';
import { requestIp } from '../http.js';
import { password as validatePassword, safeNextPath } from '../validation.js';

export function authRouter({ db, config, loginLimiter }) {
  const router = Router();

  router.get('/setup', (req, res) => {
    if (hasUser(db)) return res.redirect('/login');
    res.render('setup', {
      pageTitle: 'Set up',
      error: null,
      values: { password: '', confirm: '' },
      bodyClass: 'auth-page'
    });
  });

  router.post('/setup', (req, res) => {
    if (hasUser(db)) return res.redirect('/login');
    try {
      const password = validatePassword(req.body.password);
      if (password !== String(req.body.confirm || '')) {
        throw new Error('The two passwords do not match.');
      }
      createUser(db, password);
      const session = createSession(db, { days: config.sessionDays });
      res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(req, config));
      res.redirect('/');
    } catch (error) {
      res.status(400).render('setup', {
        pageTitle: 'Set up',
        error: error.message,
        values: { password: '', confirm: '' },
        bodyClass: 'auth-page'
      });
    }
  });

  router.get('/login', (req, res) => {
    if (!hasUser(db)) return res.redirect('/setup');
    res.render('login', {
      pageTitle: 'Sign in',
      error: null,
      next: safeNextPath(req.query.next),
      bodyClass: 'auth-page'
    });
  });

  router.post('/login', (req, res) => {
    if (!hasUser(db)) return res.redirect('/setup');
    const key = requestIp(req);
    const limit = loginLimiter.check(key);
    const next = safeNextPath(req.body.next);

    if (!limit.allowed) {
      res.status(429).render('login', {
        pageTitle: 'Sign in',
        error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfter / 60)} minute${
          Math.ceil(limit.retryAfter / 60) === 1 ? '' : 's'
        }.`,
        next,
        bodyClass: 'auth-page'
      });
      return;
    }

    if (!verifyUserPassword(db, req.body.password)) {
      loginLimiter.fail(key);
      res.status(401).render('login', {
        pageTitle: 'Sign in',
        error: 'That password is not right.',
        next,
        bodyClass: 'auth-page'
      });
      return;
    }

    loginLimiter.reset(key);
    const session = createSession(db, { days: config.sessionDays });
    res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(req, config));
    res.redirect(next);
  });

  router.post('/logout', (req, res) => {
    if (req.session) deleteSession(db, req.session.id);
    res.clearCookie(SESSION_COOKIE, clearCookieOptions(req, config));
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
