import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from 'node:crypto';
import { nowIso } from './dates.js';

export const SESSION_COOKIE = 'tp_session';
export const PREAUTH_COOKIE = 'tp_preauth';
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, n, r, p, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(String(password), salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function hasUser(db) {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n) > 0;
}

export function getUser(db) {
  return db.prepare('SELECT * FROM users WHERE id = 1').get() || null;
}

export function createUser(db, password) {
  if (hasUser(db)) throw new Error('Trackpocket is already set up.');
  const stamp = nowIso();
  const result = db
    .prepare('INSERT INTO users (id, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?)')
    .run(hashPassword(password), stamp, stamp);
  return Number(result.lastInsertRowid);
}

export function verifyUserPassword(db, password) {
  const user = getUser(db);
  if (!user) return false;
  return verifyPassword(password, user.password_hash);
}

export function changePassword(db, password) {
  const stamp = nowIso();
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = 1').run(
    hashPassword(password),
    stamp
  );
}

export function tokenId(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function createSession(db, { userId = 1, days = 30 } = {}) {
  clearExpiredSessions(db);
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(32).toString('base64url');
  const created = new Date();
  const expires = new Date(created.getTime() + days * 86_400_000);
  const stamp = created.toISOString();
  db.prepare(
    `INSERT INTO sessions (id, user_id, csrf_token, created_at, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(tokenId(token), userId, csrf, stamp, expires.toISOString(), stamp);
  return { token, csrf, expiresAt: expires.toISOString() };
}

export function findSession(db, token) {
  if (!token) return null;
  const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(tokenId(token));
  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
    return null;
  }
  return session;
}

export function touchSession(db, session) {
  if (!session) return;
  const last = new Date(session.last_seen_at).getTime();
  if (Date.now() - last < 3_600_000) return;
  const stamp = nowIso();
  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(stamp, session.id);
  session.last_seen_at = stamp;
}

export function deleteSession(db, sessionId) {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

export function deleteOtherSessions(db, keepSessionId) {
  if (keepSessionId) {
    db.prepare('DELETE FROM sessions WHERE id != ?').run(keepSessionId);
  } else {
    db.prepare('DELETE FROM sessions').run();
  }
}

export function deleteAllSessions(db) {
  db.prepare('DELETE FROM sessions').run();
}

export function clearExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
}

export function cookieSecure(req, config) {
  if (config.secureCookieMode === 'always') return true;
  if (config.secureCookieMode === 'never') return false;
  return req.secure || req.protocol === 'https';
}

export function sessionCookieOptions(req, config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(req, config),
    path: '/',
    maxAge: Math.max(1, config.sessionDays) * 86_400_000
  };
}

export function clearCookieOptions(req, config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(req, config),
    path: '/'
  };
}

export function safeTokenEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (!left.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function readPreauthToken(req) {
  return req.cookies?.[PREAUTH_COOKIE] || '';
}

export function issuePreauthToken(req, res, config) {
  let token = readPreauthToken(req);
  if (!token || token.length < 32) {
    token = randomBytes(32).toString('base64url');
    res.cookie(PREAUTH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: cookieSecure(req, config),
      path: '/',
      maxAge: 60 * 60 * 1000
    });
  }
  return token;
}

export function clearPreauthToken(req, res, config) {
  res.clearCookie(PREAUTH_COOKIE, clearCookieOptions(req, config));
}

export function createLoginLimiter({ windowMs = 15 * 60_000, max = 10 } = {}) {
  const attempts = new Map();

  function entry(key) {
    const now = Date.now();
    let item = attempts.get(key);
    if (!item || now > item.resetAt) {
      item = { count: 0, resetAt: now + windowMs };
      attempts.set(key, item);
    }
    return item;
  }

  return {
    check(key) {
      const item = entry(key);
      if (item.count >= max) {
        return { allowed: false, retryAfter: Math.ceil((item.resetAt - Date.now()) / 1000) };
      }
      return { allowed: true, retryAfter: 0 };
    },
    fail(key) {
      const item = entry(key);
      item.count += 1;
      if (attempts.size > 5000) {
        const now = Date.now();
        for (const [mapKey, value] of attempts) {
          if (now > value.resetAt) attempts.delete(mapKey);
        }
      }
    },
    reset(key) {
      attempts.delete(key);
    }
  };
}
