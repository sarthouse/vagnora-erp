import * as authSvc from '../services/authService.js';
import * as waSvc from '../services/webauthnService.js';
import { getEmpresaConfig } from '../services/configService.js';
import { ENV } from '../../../config/env.js';
import { checkRateLimit, requirePasswordConfirmation } from '../../../middlewares/security.js';
import { json, cookieFlags, setSessionCookie, createRouter, orNotFound } from '../../../routes/http.js';

function throwUniqueAsConflict(fn) {
  try { return fn(); }
  catch (e) {
    if (String(e.message).includes('UNIQUE')) {
      const err = new Error(e.message.includes('grupo') ? 'Ya existe un grupo con ese nombre.' : 'Ese usuario ya existe.');
      err.status = 409;
      throw err;
    }
    throw e;
  }
}

// Fichaje automático al iniciar sesión (opt-in por empresa): nunca bloquea
// ni rompe el login; sin jornada abierta, registra la entrada una sola vez.
async function ficharAutoLoginSiAplica(user) {
  try {
    if (!user?.empleado_id) return false;
    const cfg = getEmpresaConfig(user.empresa_id || null) || {};
    if (Number(cfg.fichaje_auto_login) !== 1) return false;
    const mod = await import('../../rrhh/services/nominaService.js');
    const creada = mod.ficharEntradaAutoLogin?.(user.empleado_id, user);
    return Boolean(creada?.id);
  } catch { return false; }
}

function sesionTotpRequerida(req, res) {
  const user = authSvc.getSessionUser(req);
  if (!user) { json(res, 401, { error: 'Sesión expirada o no autenticado' }); return null; }
  return user;
}

const publicRouter = createRouter()
  .post('/api/auth/login', async ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'login', { max: 15, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    try {
      const out = authSvc.login(body, req);
      if (out.needsTotp) return { needsTotp: true, challengeId: out.challengeId };
      setSessionCookie(res, out.token, req);
      const fichajeAuto = await ficharAutoLoginSiAplica(out.user);
      return { user: out.user, ...(fichajeAuto ? { fichajeAutoRegistrado: true } : {}) };
    } catch (e) {
      json(res, 401, { error: e.message });
    }
  }, { status: 200 })
  .post('/api/auth/login/totp', async ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'login-totp', { max: 10, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    try {
      const { token, user, deviceToken } = authSvc.verificarTotpLogin(body, req);
      setSessionCookie(res, token, req);
      if (deviceToken) {
        const previa = res.getHeader?.('Set-Cookie');
        const cookieDispositivo = `calc_td=${encodeURIComponent(deviceToken)}; ${cookieFlags(2592000, req)}`;
        res.setHeader('Set-Cookie', previa ? [previa, cookieDispositivo] : cookieDispositivo);
      }
      const fichajeAuto = await ficharAutoLoginSiAplica(user);
      return { user, ...(fichajeAuto ? { fichajeAutoRegistrado: true } : {}) };
    } catch (e) {
      json(res, e.status || 401, { error: e.message, intentosRestantes: e.intentosRestantes ?? 0 });
    }
  }, { status: 200 })
  .post('/api/auth/totp/enroll/start', ({ req, res, body }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    return authSvc.iniciarAltaTotp(user, body, req);
  }, { status: 200 })
  .post('/api/auth/totp/enroll/confirm', ({ req, res, body }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    return authSvc.confirmarAltaTotp(user, body, req);
  }, { status: 200 })
  .post('/api/auth/totp/disable', ({ req, res, body }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    return authSvc.desactivarTotp(user, body, req);
  }, { status: 200 })
  .post('/api/auth/totp/recovery/regenerate', ({ req, res, body }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    return authSvc.regenerarCodigosTotp(user, body, req);
  }, { status: 200 })
  .get('/api/auth/totp/devices', ({ req, res }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    return authSvc.listarDispositivosConfiables(user, req);
  }, { status: 200 })
  .del('/api/auth/totp/devices/:id', ({ req, res, params }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    orNotFound(authSvc.revocarDispositivoConfiable(user, Number(params.id), req), 'Dispositivo no encontrado');
    return { ok: true };
  }, { status: 200 })
  .post('/api/auth/webauthn/register/options', ({ req, res }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    return waSvc.opcionesRegistroWebauthn(user, req);
  }, { status: 200 })
  .post('/api/auth/webauthn/register/verify', ({ req, res, body }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    try {
      return waSvc.verificarRegistroWebauthn(user, body || {}, req);
    } catch (e) {
      json(res, e.status || 400, { error: e.message });
    }
  }, { status: 200 })
  .get('/api/auth/webauthn/credentials', ({ req, res }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    return waSvc.listarCredenciales(user.id);
  }, { status: 200 })
  .del('/api/auth/webauthn/credentials/:id', ({ req, res, params }) => {
    const user = sesionTotpRequerida(req, res);
    if (!user) return;
    orNotFound(waSvc.revocarCredencial(user.id, Number(params.id)), 'Credencial no encontrada');
    return { ok: true };
  }, { status: 200 })
  .post('/api/auth/login/webauthn/options', ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'login-webauthn-opt', { max: 15, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    try {
      return waSvc.opcionesLoginWebauthn({ challengeId: body?.challengeId || null, req });
    } catch (e) {
      json(res, e.status || 401, { error: e.message });
    }
  }, { status: 200 })
  .post('/api/auth/login/webauthn', async ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'login-webauthn', { max: 10, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    try {
      const esPasswordless = !body?.esSegundoFactor;
      const verif = waSvc.verificarAssertionWebauthn({
        challengeId: body?.challengeId,
        assertion: body?.assertion,
        purpose: esPasswordless ? 'login-passkey' : 'login-2fa',
        requireUV: esPasswordless,
      });
      const { token, user, deviceToken } = authSvc.completarSesionPorId(verif.usuarioId, req, { trustDevice: Boolean(body?.trustDevice) });
      setSessionCookie(res, token, req);
      if (deviceToken) {
        const previa = res.getHeader?.('Set-Cookie');
        const cookieDispositivo = `calc_td=${encodeURIComponent(deviceToken)}; ${cookieFlags(2592000, req)}`;
        res.setHeader('Set-Cookie', previa ? [previa, cookieDispositivo] : cookieDispositivo);
      }
      const fichajeAuto = await ficharAutoLoginSiAplica(user);
      return { user, ...(fichajeAuto ? { fichajeAutoRegistrado: true } : {}) };
    } catch (e) {
      json(res, e.status || 401, { error: e.message });
    }
  }, { status: 200 })
  .post('/api/auth/register', ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'register', { max: 10, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    // Registro público cerrado por defecto: solo demo, primera instalación
    // o habilitación explícita del operador (los usuarios normales los crea
    // un administrador desde el panel).
    const permitido = ENV.DEMO_MODE || ENV.ALLOW_REGISTRATION || authSvc.needsInitialSetup();
    if (!permitido) {
      json(res, 403, { error: 'El registro público está deshabilitado. Pedile a un administrador que cree tu usuario.' });
      return;
    }
    try {
      const { user } = authSvc.register(body);
      return {
        pendingApproval: true,
        message: 'Cuenta creada. Un administrador debe habilitar tu usuario antes de poder iniciar sesión.',
        user,
      };
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        const err = new Error('Ese usuario ya existe.');
        err.status = 409;
        throw err;
      }
      throw e;
    }
  })
  .post('/api/auth/logout', ({ req, res }) => {
    authSvc.logout(req);
    res.setHeader('Set-Cookie', `calc_sid=; ${cookieFlags(0, req)}`);
    return { ok: true };
  }, { status: 200 })
  .get('/api/auth/me', ({ req, res }) => {
    const user = authSvc.getSessionUser(req);
    if (!user) { json(res, 401, { error: 'No autenticado' }); return; }
    const cfgEmp = getEmpresaConfig(user.empresa_id || null) || {};
    return {
      user,
      formatos: {
        decimales_monto: Number(cfgEmp.formato_decimales_monto ?? 2),
        decimales_cantidad: Number(cfgEmp.formato_decimales_cantidad ?? 3),
        decimales_porcentaje: Number(cfgEmp.formato_decimales_porcentaje ?? 1),
        dominios: (() => { try { return JSON.parse(cfgEmp.formato_decimales_dominio_json || '{}'); } catch { return {}; } })(),
        formato_fecha: ['dd/mm/aaaa', 'dd/mm/aa'].includes(cfgEmp.formato_fecha) ? cfgEmp.formato_fecha : 'dd/mm/aaaa',
        hora_24: Number(cfgEmp.hora_24 ?? 1) !== 0,
        zona_horaria: (() => { const z = String(cfgEmp.zona_horaria || ''); try { new Intl.DateTimeFormat('es-AR', { timeZone: z }); return z || 'America/Argentina/Buenos_Aires'; } catch { return 'America/Argentina/Buenos_Aires'; } })(),
        adjunto_max_mb: Number(cfgEmp.adjunto_max_mb ?? 10) || 10,
      },
    };
  })
  .post('/api/auth/switch-empresa', ({ req, body }) => authSvc.switchEmpresa(req, body.empresa_id), { status: 200 })
  .get('/api/auth/status', () => {
    const needsSetup = authSvc.needsInitialSetup();
    return {
      needs_db: false,
      needs_setup: needsSetup,
      demo_mode: ENV.DEMO_MODE,
      ...(needsSetup ? { setup_catalogo: authSvc.getSetupCatalogo() } : {}),
    };
  })
  .post('/api/auth/setup', ({ req, res, body }) => {
    const { token, user } = authSvc.setupInitialAdmin(body);
    setSessionCookie(res, token, req);
    return { user };
  })
  .post('/api/auth/forgot-password', async ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'forgot', { max: 10, windowMs: 15 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const host = req.headers.host || 'localhost:3000';
    return authSvc.requestPasswordReset({ identifier: body.identifier, baseUrl: `${proto}://${host}` });
  }, { status: 200 })
  .post('/api/auth/reset-password', ({ body }) => authSvc.resetPasswordWithToken(body), { status: 200 });

const adminRouter = createRouter()
  .get('/api/permisos', () => authSvc.ALL_PERMISSIONS)
  .get('/api/grupos', () => authSvc.listGrupos())
  .post('/api/grupos', ({ body, user }) => throwUniqueAsConflict(() => ({ id: authSvc.createGrupo(body, user) })))
  .put('/api/grupos/:id', ({ params, body, user }) => {
    orNotFound(authSvc.updateGrupo(Number(params.id), body, user), 'Grupo no encontrado');
    return { ok: true };
  })
  .del('/api/grupos/:id', ({ params }) => {
    authSvc.deleteGrupo(Number(params.id));
    return { ok: true };
  })
  .get('/api/usuarios', () => authSvc.listUsuarios())
  .get('/api/usuarios/:id/accesos', ({ params, query }) => authSvc.listarAccesosUsuarios({
    usuario_id: Number(params.id),
    page: query.get('page') ? Number(query.get('page')) : 1,
    pageSize: query.get('pageSize') ? Number(query.get('pageSize')) : 25,
  }))
  .get('/api/accesos', ({ query, user }) => {
    if (!authSvc.hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return authSvc.listarAccesosUsuarios({
      usuario_id: query.get('usuario_id') ? Number(query.get('usuario_id')) : null,
      empresa_id: query.get('empresa_id') ? Number(query.get('empresa_id')) : null,
      evento: query.get('evento') || null,
      page: query.get('page') ? Number(query.get('page')) : 1,
      pageSize: query.get('pageSize') ? Number(query.get('pageSize')) : 25,
    });
  })
  .post('/api/usuarios', ({ body, user }) => throwUniqueAsConflict(() => ({ id: authSvc.createUsuario(body, user) })))
  .post('/api/usuarios/generar-password', () => ({ password: authSvc.generarPasswordSegura() }), { status: 200 })
  .put('/api/usuarios/:id', ({ params, body, user }) => {
    orNotFound(authSvc.updateUsuario(Number(params.id), body, user), 'Usuario no encontrado');
    return { ok: true };
  })
  .put('/api/usuarios/:id/activo', ({ params, body, user }) => {
    orNotFound(authSvc.setUsuarioActivo(Number(params.id), body?.activo !== false && body?.activo !== 0, user), 'Usuario no encontrado');
    return { ok: true };
  })
  .post('/api/usuarios/:id/totp-reset', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'resetear el 2FA de un usuario' })) return;
    orNotFound(authSvc.resetearTotpPorAdmin(user, Number(params.id), req), 'Usuario no encontrado');
    return { ok: true };
  }, { status: 200 })
  .post('/api/usuarios/:id/totp-secret/ver', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'ver el secreto de verificación en dos pasos de otro usuario' })) return;
    return orNotFound(authSvc.verSecretoTotpPorAdmin(user, Number(params.id), req), 'Usuario no encontrado');
  }, { status: 200 })
  .post('/api/usuarios/:id/enviar-recupero', async ({ req, res, params }) => {
    const rl = checkRateLimit(req, 'admin-reset', { max: 10, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const host = req.headers.host || 'localhost:3000';
    const out = await authSvc.sendPasswordResetToUser(Number(params.id), { baseUrl: `${proto}://${host}` });
    orNotFound(out, 'Usuario no encontrado');
    return out;
  }, { status: 200 });

export const handlePublicAuthRoutes = publicRouter.handler();
export const handleAdminAuthRoutes = adminRouter.handler();
