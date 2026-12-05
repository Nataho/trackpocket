export function wantsJson(req) {
  return String(req.get('accept') || '').includes('application/json');
}

export function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function requestIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}
