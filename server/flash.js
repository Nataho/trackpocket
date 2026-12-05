const FLASH_COOKIE = 'tp_flash';

export function setFlash(res, message, type = 'success') {
  const value = encodeURIComponent(JSON.stringify({ message: String(message), type }));
  res.cookie(FLASH_COOKIE, value, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 120_000
  });
}

export function readFlash(req) {
  const raw = req.cookies?.[FLASH_COOKIE];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw));
    if (!parsed || typeof parsed.message !== 'string') return null;
    return {
      message: parsed.message,
      type: ['success', 'error', 'info'].includes(parsed.type) ? parsed.type : 'success'
    };
  } catch {
    return null;
  }
}

export function clearFlash(res) {
  res.clearCookie(FLASH_COOKIE, { path: '/' });
}

export function flashMiddleware(req, res, next) {
  res.locals.flash = readFlash(req);
  if (res.locals.flash) clearFlash(res);
  next();
}
