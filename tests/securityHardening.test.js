import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { ENV } from '../src/config/env.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { getClientIp, applySecurityHeaders } from '../src/middlewares/security.js';
import { cookieFlags, debeUsarCookieSecure } from '../src/routes/http.js';
import { handleConfigRoutes } from '../src/modules/base/routes/configRoutes.js';

const sesionRepo = new BaseRepository({ model: MODELS.sesiones });

test('Seguridad: sesiones.token guarda el hash SHA-256 y nunca el token crudo', async () => {
  await withIsolatedDb(async () => {
    const setup = authSvc.setupInitialAdmin({
      username: 'admin_seg',
      nombre: 'Admin Seguridad',
      password: 'PasswordSegura123!',
    });
    const rawToken = authSvc.unsignValue(setup.token);
    assert.ok(rawToken && rawToken.length >= 32);

    const fila = sesionRepo.query().where('usuario_id', setup.user.id).get();
    assert.ok(fila);
    assert.equal(fila.token, crypto.createHash('sha256').update(rawToken).digest('hex'));
    assert.notEqual(fila.token, rawToken, 'el token crudo no debe persistirse en claro');

    // La cookie firmada sigue resolviendo la sesión (hash al buscar).
    const user = authSvc.getSessionUser({ headers: { cookie: `calc_sid=${setup.token}` } });
    assert.equal(user?.id, setup.user.id);

    // Cambiar de empresa busca por hash también.
    const otra = new BaseRepository({ model: MODELS.empresas }).create({
      razon_social: 'Otra Seguridad SA', activa: 1,
    });
    const switched = authSvc.switchEmpresa({ headers: { cookie: `calc_sid=${setup.token}` } }, otra);
    assert.equal(switched.ok, true);
    assert.equal(Number(switched.user.empresa_id), Number(otra));

    // Logout borra la fila del hash.
    authSvc.logout({ headers: { cookie: `calc_sid=${setup.token}` } });
    assert.equal(sesionRepo.query().where('token', fila.token).count(), 0);
  });
});

test('Seguridad: X-Forwarded-For solo se honra con TRUST_PROXY=true', () => {
  const req = {
    headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
    socket: { remoteAddress: '10.0.0.9' },
  };
  const previo = ENV.TRUST_PROXY;
  try {
    ENV.TRUST_PROXY = false;
    assert.equal(getClientIp(req), '10.0.0.9', 'sin flag, el encabezado falsificado se ignora');
    ENV.TRUST_PROXY = true;
    assert.equal(getClientIp(req), '1.2.3.4', 'con proxy de confianza, se honra el primer valor');
  } finally {
    ENV.TRUST_PROXY = previo;
  }
});

test('Seguridad: HSTS solo se emite con COOKIE_SECURE=true', () => {
  const previo = ENV.COOKIE_SECURE;
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
  };
  try {
    ENV.COOKIE_SECURE = false;
    applySecurityHeaders(res);
    assert.equal(res.headers['Strict-Transport-Security'], undefined);
    ENV.COOKIE_SECURE = true;
    applySecurityHeaders(res);
    assert.equal(res.headers['Strict-Transport-Security'], 'max-age=31536000; includeSubDomains');
  } finally {
    ENV.COOKIE_SECURE = previo;
  }
});

test('Cookie Secure automática: HTTPS directo o por proxy de confianza, nunca por header falsificado', () => {
  const previoSecure = ENV.COOKIE_SECURE;
  const previoProxy = ENV.TRUST_PROXY;
  try {
    ENV.COOKIE_SECURE = false;
    const reqSrv = (hdrs, encrypted = false) => ({ headers: hdrs, socket: { encrypted } });
    // Sin proxy de confianza, X-Forwarded-Proto falsificado se ignora
    ENV.TRUST_PROXY = false;
    assert.equal(debeUsarCookieSecure(reqSrv({ 'x-forwarded-proto': 'https' })), false);
    assert.ok(!cookieFlags(60, reqSrv({ 'x-forwarded-proto': 'https' })).includes('; Secure'));
    // TLS directo (socket encrypted): Secure siempre
    assert.equal(debeUsarCookieSecure(reqSrv({}, true)), true);
    assert.ok(cookieFlags(60, reqSrv({}, true)).includes('; Secure'));
    // Detrás de proxy de confianza (tailscale serve / nginx): manda el proto reenviado
    ENV.TRUST_PROXY = true;
    assert.equal(debeUsarCookieSecure(reqSrv({ 'x-forwarded-proto': 'https' })), true);
    assert.equal(debeUsarCookieSecure(reqSrv({ 'x-forwarded-proto': 'http' })), false);
    assert.equal(debeUsarCookieSecure(reqSrv({ 'x-forwarded-proto': 'https, http' })), true);
    // COOKIE_SECURE forzado manda incluso en HTTP
    ENV.COOKIE_SECURE = true;
    ENV.TRUST_PROXY = false;
    assert.equal(debeUsarCookieSecure(reqSrv({})), true);
  } finally {
    ENV.COOKIE_SECURE = previoSecure;
    ENV.TRUST_PROXY = previoProxy;
  }
});

test('Seguridad: GET /api/config/diagnostico-entorno expone solo flags no sensibles y exige sistema.config', async () => {
  await withIsolatedDb(async () => {
    const invocar = async (user) => {
      const req = {
        method: 'GET',
        url: '/api/config/diagnostico-entorno',
        headers: { host: 'erp.local:3000' },
        socket: { remoteAddress: '127.0.0.1' },
      };
      let statusCode = 200;
      let rawBody = '';
      const res = {
        writableEnded: false,
        headers: {},
        setHeader(k, v) { this.headers[k] = v; },
        writeHead(code) { statusCode = code; },
        end(chunk = '') { rawBody += String(chunk); this.writableEnded = true; },
      };
      const handled = await handleConfigRoutes(req, res, '/api/config/diagnostico-entorno', user);
      return { handled, statusCode, body: rawBody ? JSON.parse(rawBody) : null };
    };

    const previoSecure = ENV.COOKIE_SECURE;
    const previoProxy = ENV.TRUST_PROXY;
    const clavePrevia = ENV.DB_MASTER_KEY;
    try {
      ENV.COOKIE_SECURE = true;
      ENV.TRUST_PROXY = false;
      ENV.DB_MASTER_KEY = '';

      const ok = await invocar({ id: 1, es_admin: true, permisos: [] });
      assert.equal(ok.handled, true);
      assert.equal(ok.statusCode, 200);
      assert.equal(ok.body.cookie_secure, true);
      assert.equal(ok.body.trust_proxy, false);
      assert.equal(ok.body.hsts_activo, true);
      assert.equal(ok.body.db_master_key_configurada, false);
      assert.equal(ok.body.url_detectada, 'http://erp.local:3000');
      assert.equal(typeof ok.body.dispatch_worker_activo, 'boolean');
      assert.ok(!('SECRET_TOKEN' in ok.body) && !('DB_MASTER_KEY' in ok.body), 'nunca secretos');

      const denegado = await invocar({ id: 2, es_admin: false, permisos: ['ventas.ver'] });
      assert.equal(denegado.statusCode, 403);
    } finally {
      ENV.COOKIE_SECURE = previoSecure;
      ENV.TRUST_PROXY = previoProxy;
      ENV.DB_MASTER_KEY = clavePrevia;
    }
  });
});
