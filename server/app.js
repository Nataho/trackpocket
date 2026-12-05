import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import {
  clearCookieOptions,
  clearExpiredSessions,
  createLoginLimiter,
  findSession,
  hasUser,
  SESSION_COOKIE,
  safeTokenEqual,
  touchSession
} from './auth.js';
import { flashMiddleware } from './flash.js';
import {
  ACCOUNT_KIND_OPTIONS,
  accountIcon,
  accountLabel,
  brandMark,
  CATEGORY_ICON_LABELS,
  CATEGORY_ICONS,
  categoryIcon,
  icon
} from './icons.js';
import { getTheme } from './services/settings.js';
import { centsToInput } from './money.js';
import { PRESETS } from '../shared/theme.js';
import { ValidationError } from './validation.js';
import { wantsJson } from './http.js';
import {
  buildUrl,
  currentMonthIso,
  dateLabel,
  dateTimeLabel,
  dueLabel,
  formatAbsCents,
  formatBytes,
  formatCents,
  formatDate,
  formatDateNumeric,
  formatMonth,
  formatPercent,
  formatSignedCents,
  initials,
  loanDirectionLabel,
  loanDirectionShort,
  moneyParts,
  monthOptions,
  percentPaid,
  plural,
  recordAmount,
  recordBadge,
  recordDirection,
  recordIconName,
  todayIso
} from './view-helpers.js';
import { authRouter } from './routes/auth.js';
import { dashboardRouter } from './routes/dashboard.js';
import { loansRouter } from './routes/loans.js';
import { photosRouter } from './routes/photos.js';
import { recordsRouter } from './routes/records.js';
import { settingsRouter } from './routes/settings.js';

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  );
  if (req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  next();
}

function sameOriginCheck(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  const host = req.get('host') || '';
  const hostname = host.split(':')[0].replace(/^\[|\]$/g, '');
  const loopback = ['localhost', '127.0.0.1', '::1'].includes(hostname);
  try {
    const url = new URL(origin);
    if (url.host === host) return next();
  } catch {
    // Opaque origins are only tolerated for loopback development and tests.
    if (origin === 'null' && loopback) return next();
  }
  return res.status(403).send('Cross-site requests are not allowed.');
}

function attachSession(db, config) {
  return (req, res, next) => {
    const token = req.cookies?.[SESSION_COOKIE];
    const session = token ? findSession(db, token) : null;
    if (session) {
      req.session = session;
      req.user = { id: session.user_id };
      touchSession(db, session);
    } else if (token) {
      res.clearCookie(SESSION_COOKIE, clearCookieOptions(req, config));
    }
    next();
  };
}

function loadGlobals(db) {
  return (req, res, next) => {
    res.locals.theme = getTheme(db);
    res.locals.user = req.session ? { id: req.session.user_id } : null;
    res.locals.csrf = req.session?.csrf_token || '';
    res.locals.setupDone = hasUser(db);
    res.locals.currentPath = req.path;
    res.locals.currentUrl = req.originalUrl;
    res.locals.query = req.query;
    res.locals.bodyClass = res.locals.bodyClass || '';
    res.locals.flash = res.locals.flash || null;
    res.locals.year = new Date().getFullYear();
    next();
  };
}

function setupGate(db) {
  return (req, res, next) => {
    const setupDone = res.locals.setupDone;
    const isSetup = req.path === '/setup';
    const isLogin = req.path === '/login';
    const isHealth = req.path === '/health';

    if (!setupDone) {
      if (isSetup || isHealth) return next();
      if (req.method === 'GET') return res.redirect('/setup');
      return res.redirect('/setup');
    }

    if (!req.session) {
      if (isLogin || isHealth) return next();
      if (isSetup) return res.redirect('/login');
      if (req.method === 'GET') {
        const next = encodeURIComponent(req.originalUrl);
        return res.redirect(`/login?next=${next}`);
      }
      return res.redirect('/login');
    }

    if (isLogin || isSetup) return res.redirect('/');
    return next();
  };
}

function csrfProtection(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (!req.session) return next();
  const provided = req.body?._csrf || req.get('x-csrf-token');
  if (!safeTokenEqual(provided, req.session.csrf_token)) {
    return next(new ValidationError('Your session expired. Refresh the page and try again.', 403));
  }
  next();
}

function setupLocals(app, config) {
  Object.assign(app.locals, {
    appName: config.appName,
    appVersion: config.version,
    year: new Date().getFullYear(),
    ACCOUNT_KIND_OPTIONS,
    CATEGORY_ICONS,
    CATEGORY_ICON_LABELS,
    PRESETS,
    icon,
    brandMark,
    accountIcon,
    accountLabel,
    categoryIcon,
    formatAbsCents,
    formatBytes,
    formatCents,
    formatDate,
    formatDateNumeric,
    formatMonth,
    formatPercent,
    formatSignedCents,
    centsToInput,
    dateLabel,
    dateTimeLabel,
    dueLabel,
    moneyParts,
    monthOptions,
    currentMonthIso,
    todayIso,
    buildUrl,
    recordDirection,
    recordIconName,
    recordAmount,
    recordBadge,
    initials,
    plural,
    loanDirectionLabel,
    loanDirectionShort,
    percentPaid
  });
}

export function createApp({ db, config }) {
  const app = express();
  const loginLimiter = createLoginLimiter();
  clearExpiredSessions(db);

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? true : false);
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.rootDir, 'views'));
  setupLocals(app, config);

  app.use(securityHeaders);
  app.use(cookieParser());
  app.use(express.urlencoded({ extended: false, limit: '250kb' }));

  app.use(
    express.static(path.join(config.rootDir, 'public'), {
      index: false,
      etag: true,
      maxAge: 0
    })
  );
  app.use(
    '/shared',
    express.static(path.join(config.rootDir, 'shared'), {
      index: false,
      etag: true,
      maxAge: 0
    })
  );

  app.use(flashMiddleware);
  app.use(attachSession(db, config));
  app.use(sameOriginCheck);
  app.use(loadGlobals(db));

  app.get('/health', (req, res) => {
    res.json({ ok: true, app: 'trackpocket', version: config.version, setup: hasUser(db) });
  });

  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(setupGate(db));
  app.use(csrfProtection);

  app.use(authRouter({ db, config, loginLimiter }));
  app.use(dashboardRouter({ db, config }));
  app.use(recordsRouter({ db, config }));
  app.use(loansRouter({ db, config }));
  app.use(settingsRouter({ db, config }));
  app.use(photosRouter({ db, config }));

  app.use((req, res, next) => next(new ValidationError('That page was not found.', 404)));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error.status) || 500;
    if (status >= 500) console.error(error);
    if (wantsJson(req)) {
      res.status(status).json({ ok: false, error: status >= 500 ? 'Something went wrong.' : error.message });
      return;
    }
    if (!res.locals.theme) {
      try {
        res.locals.theme = getTheme(db);
        res.locals.csrf = '';
        res.locals.user = null;
        res.locals.flash = null;
      } catch {
        // The error page still needs to render.
      }
    }
    res.status(status).render('error', {
      pageTitle: status === 404 ? 'Not found' : 'Something went wrong',
      active: '',
      status,
      message:
        status >= 500
          ? 'Something went wrong on the server. The details were written to the server log.'
          : error.message
    });
  });

  return app;
}
