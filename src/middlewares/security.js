import { verifyUserPassword } from '../modules/base/services/authService.js';
import { json, debeUsarCookieSecure } from '../routes/http.js';
import { ENV } from '../config/env.js';

const buckets = new Map();

export function applySecurityHeaders(res, req = null) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  if (debeUsarCookieSecure(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://i.ytimg.com; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
  );
}

export function getClientIp(req) {
  // X-Forwarded-For solo es confiable si hay un proxy de confianza delante
  // que lo fija (TRUST_PROXY=true). Sin ese flag, un cliente LAN podria
  // falsificarlo para evadir el rate-limit por IP y ensuciar la auditoria.
  if (ENV.TRUST_PROXY) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      return fwd.split(',')[0].trim();
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkRateLimit(req, scope, { max = 15, windowMs = 10 * 60 * 1000 } = {}) {
  const now = Date.now();
  if (buckets.size > 5000) {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) buckets.delete(k);
    }
  }

  const key = `${scope}:${getClientIp(req)}`;
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  entry.count += 1;
  const remaining = Math.max(0, max - entry.count);
  const retryAfterSec = Math.ceil((entry.resetAt - now) / 1000);
  return {
    allowed: entry.count <= max,
    remaining,
    retryAfterSec,
  };
}

/**
 * Exige re-autenticación con la contraseña del usuario actual para operaciones críticas.
 * Acepta la contraseña en el header `x-confirm-password` o en `body.confirm_password`.
 * Devuelve `true` si la petición fue bloqueada (ya respondió 403/429), o `false` si está autorizada.
 */
export function requirePasswordConfirmation(req, res, user, body = {}, { actionLabel = 'esta operación' } = {}) {
  const headerPw = req?.headers?.['x-confirm-password'];
  const rawPw = headerPw !== undefined ? String(headerPw) : (body?.confirm_password !== undefined ? String(body.confirm_password) : '');
  if (!rawPw) {
    json(res, 403, {
      error: `Ingresá tu contraseña actual para confirmar ${actionLabel}.`,
      requires_password_confirm: true,
      action: actionLabel,
    });
    return true;
  }

  const rl = checkRateLimit(req, `reauth:${user?.id || 'anon'}`, { max: 15, windowMs: 10 * 60 * 1000 });
  if (!rl.allowed) {
    json(res, 429, { error: `Demasiados intentos de confirmación. Probá en ${rl.retryAfterSec}s.` });
    return true;
  }

  if (!verifyUserPassword(user?.id, rawPw)) {
    json(res, 403, {
      error: 'Contraseña de confirmación incorrecta.',
      requires_password_confirm: true,
      action: actionLabel,
    });
    return true;
  }
  return false;
}
