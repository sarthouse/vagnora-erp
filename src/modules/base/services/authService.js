import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ENV } from '../../../config/env.js';
import { isSmtpConfigured, sendSmtpMail } from './smtpService.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { getCurrentDbName } from '../../../db.js';
import { PASSWORD_MIN_LENGTH, soloDigitosDocumento, esCuitCuilValido, formatearCuitCuil, CONDICIONES_IVA_LABELS } from '../../../../public/lib/ssotConstants.js';
import { featureEnabled, listFeatureStates } from './featureFlagsService.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { generateTotpSecret, verifyTotp, generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode } from './totpService.js';
import { crearDesafioLoginWebauthn } from './webauthnService.js';
import { encodeQrMatrix } from '../../../core/print/qrEncoder.js';
import { registerCoreManifests } from '../../manifests.js';
import { defaultModuleRegistry, MODULE_KINDS } from '../../../core/moduleRegistry.js';
import { listPresetsRubro, getPresetRubro, aplicarPresetRubro } from '../../../db/presetsRubro.js';

export { generateTotpCode, verifyTotp } from './totpService.js';

export { PASSWORD_MIN_LENGTH };

const sesionRepo = new BaseRepository({ model: MODELS.sesiones });
const dispositivoRepo = new BaseRepository({ model: MODELS.dispositivos_confiables });
const usuariosAccesosRepo = new BaseRepository({ model: MODELS.usuarios_accesos });
const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const empresaConfigRepoSetup = new BaseRepository({ model: MODELS.empresa_config });
const usuarioEmpresaRepo = new BaseRepository({ model: MODELS.usuario_empresas });
const usuarioRepo = new BaseRepository({
  table: 'usuarios',
  columns: ['username', 'nombre', 'email', 'password_hash', 'grupo_id', 'contacto_id', 'activo', 'firma_correo', 'totp_secret_enc', 'totp_activo', 'totp_confirmado_en', 'totp_recovery_hashes'],
});
const contactoRepo = new BaseRepository({ table: 'contactos' });
const empleadoRepoSesion = new BaseRepository({ model: MODELS.empleados });
const grupoRepo = new BaseRepository({
  table: 'grupos',
  columns: ['nombre', 'descripcion', 'permisos_json', 'es_admin'],
});
const passwordResetRepo = new BaseRepository({
  table: 'password_resets',
  columns: ['usuario_id', 'token', 'expira_en', 'usado'],
});

function escHtmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function signValue(val) {
  const sig = crypto.createHmac('sha256', ENV.SECRET_TOKEN).update(String(val)).digest('hex');
  return `${val}.${sig}`;
}

export function unsignValue(signed) {
  const s = String(signed || '');
  const dot = s.lastIndexOf('.');
  if (dot <= 0) return null;
  const val = s.slice(0, dot);
  const sig = s.slice(dot + 1);
  const expected = crypto.createHmac('sha256', ENV.SECRET_TOKEN).update(val).digest('hex');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return val;
}

export const ALL_PERMISSIONS = [
  { key: 'produccion.ver', label: 'Producción · Ver' },
  { key: 'produccion.editar', label: 'Producción · Editar' },
  { key: 'produccion.taller', label: 'Producción · Portal de talleres (solo etapas propias)' },
  { key: 'inventario.ver', label: 'Inventario · Ver' },
  { key: 'inventario.editar', label: 'Inventario · Editar / Movimientos' },
  { key: 'contactos.ver', label: 'Contactos · Ver clientes, proveedores y talleres' },
  { key: 'contactos.editar', label: 'Contactos · Crear y editar contactos' },
  { key: 'compras.ver', label: 'Compras · Ver facturas y órdenes de compra' },
  { key: 'compras.editar', label: 'Compras · Registrar compras y órdenes' },
  { key: 'compras.anular', label: 'Compras · Anular compras y emitir notas de crédito' },
  { key: 'compras.aprobar', label: 'Compras · Aprobar órdenes de compra sobre el umbral de aprobación' },
  { key: 'ventas.ver', label: 'Ventas · Ver ventas, POS, CRM y canales' },
  { key: 'ventas.editar', label: 'Ventas · Facturar, POS, CRM y canales' },
  { key: 'ventas.anular', label: 'Ventas · Anular ventas y emitir notas de crédito' },
  { key: 'comisiones.liquidar', label: 'Comisiones · Liquidar comisiones de vendedores' },
  { key: 'casos.ver', label: 'Casos · Ver casos, RMA y servicio técnico' },
  { key: 'casos.editar', label: 'Casos · Crear y editar casos' },
  { key: 'flotas.ver', label: 'Flotas · Ver vehículos y hojas de ruta' },
  { key: 'flotas.editar', label: 'Flotas · Crear y editar vehículos y hojas de ruta' },
  { key: 'legal.ver', label: 'Legal · Ver sociedades, expedientes y documentos' },
  { key: 'legal.editar', label: 'Legal · Crear y editar sociedades, expedientes y movimientos' },
  { key: 'legal.privado', label: 'Legal · Acceder y descargar documentos privados' },
  { key: 'tesoreria.ver', label: 'Tesorería · Ver' },
  { key: 'tesoreria.editar', label: 'Tesorería · Cuentas, proyecciones y movimientos generales' },
  { key: 'tesoreria.cobrar', label: 'Tesorería · Cobrar (crear, confirmar y anular cobros)' },
  { key: 'tesoreria.pagar', label: 'Tesorería · Pagar (pagos, cheques y transferencias)' },
  { key: 'contabilidad.ver', label: 'Contabilidad · Ver (Diario, Mayor, Balance)' },
  { key: 'contabilidad.editar', label: 'Contabilidad · Asientos y Plan de Cuentas' },
  { key: 'contabilidad.cerrar', label: 'Contabilidad · Cierre y reapertura de ejercicios' },
  { key: 'rrhh.ver', label: 'RRHH / Nómina · Ver' },
  { key: 'rrhh.editar', label: 'RRHH / Nómina · Legajos, contratos y licencias' },
  { key: 'rrhh.liquidar', label: 'RRHH · Liquidar y anular liquidaciones de sueldos' },
  { key: 'inventario.ajustar', label: 'Inventario · Ajustes manuales de stock' },
  { key: 'proyectos.ver', label: 'Proyectos · Ver proyectos, hitos y horas' },
  { key: 'proyectos.editar', label: 'Proyectos · Editar proyectos y registrar horas' },
  { key: 'proyectos.informes', label: 'Proyectos · Informes y documentos' },
  { key: 'sistema.config', label: 'Sistema · Configuración' },
  { key: 'sistema.usuarios', label: 'Sistema · Usuarios y Grupos' },
  { key: 'sistema.importar', label: 'Sistema · Importar y exportar datos' },
  { key: 'sistema.mail', label: 'Correo · Plantillas, firmas y envíos a contactos' },
  { key: 'portal.acceder', label: 'Portal · Mi portal del contacto (documentos, datos, proyectos, tareas y legajo propios)' },
  { key: 'canales.config', label: 'Canales · Configurar WooCommerce, Mercado Libre y Mercado Pago' },
  { key: 'fiscal.config', label: 'Fiscal · Configurar AFIP/ARCA (certificados y entorno)' },
];

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(hash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function parsePermisos(jsonStr) {
  try {
    const arr = JSON.parse(jsonStr || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function listUserEmpresas(userId, esAdmin = false) {
  const allActive = empresaRepo.query()
    .select('id, razon_social, nombre_fantasia, cuit, condicion_iva, activa')
    .where('activa', 1)
    .orderBy('id', 'ASC')
    .all();
  if (esAdmin) return allActive;
  const links = usuarioEmpresaRepo.query()
    .where('usuario_id', Number(userId))
    .orderBy('es_default', 'DESC')
    .orderBy('id', 'ASC')
    .all();
  if (!links.length) return allActive.slice(0, 1);
  const byId = new Map(allActive.map(e => [Number(e.id), e]));
  return links
    .map(l => {
      const emp = byId.get(Number(l.empresa_id));
      return emp ? { ...emp, es_default: Number(l.es_default || 0) } : null;
    })
    .filter(Boolean);
}

function resolveDefaultEmpresaId(userId) {
  const link = usuarioEmpresaRepo.query()
    .where('usuario_id', Number(userId))
    .orderBy('es_default', 'DESC')
    .orderBy('id', 'ASC')
    .first();
  if (link?.empresa_id) return Number(link.empresa_id);
  const firstEmp = empresaRepo.query().select('id').where('activa', 1).orderBy('id', 'ASC').first();
  return Number(firstEmp?.id || 1);
}

function _empleadoIdDeUsuario(row) {
  try {
    const emp = empleadoRepoSesion.query().select('id', 'activo', 'fecha_baja').where('usuario_id', Number(row?.id || 0)).get()
      || (row?.contacto_id ? empleadoRepoSesion.query().select('id', 'activo', 'fecha_baja').where('contacto_id', Number(row.contacto_id)).get() : null);
    return emp && Number(emp.activo) !== 0 && !String(emp.fecha_baja || '').trim() ? Number(emp.id) : null;
  } catch { return null; }
}

// Permisos que disparan el recordatorio suave de 2FA (no bloqueante):
// facturar/anular, registrar/aprobar compras y mover dinero.
const PERMISOS_TOTP_SENSIBLES = ['ventas.editar', 'ventas.anular', 'compras.editar', 'compras.aprobar', 'tesoreria.editar', 'tesoreria.cobrar', 'tesoreria.pagar'];

function mapUserRow(row) {
  if (!row) return null;
  const permisos = parsePermisos(row.permisos_json);
  const empresaId = Number(row.session_empresa_id || row.empresa_id || 1);
  return {
    id: row.id,
    username: row.username,
    nombre: row.nombre,
    email: row.email || '',
    grupo_id: row.grupo_id,
    contacto_id: row.contacto_id ? Number(row.contacto_id) : null,
    grupo_nombre: row.grupo_nombre || 'Sin grupo',
    es_admin: Boolean(row.es_admin),
    permisos,
    activo: Boolean(row.activo),
    empresa_id: empresaId,
    empresa_nombre: row.empresa_nombre_fantasia || row.empresa_razon_social || 'Empresa Principal',
    empresa_cuit: row.empresa_cuit || '',
    // 2FA: nunca viajan el secreto ni los hashes; solo el estado.
    totp_activo: Number(row.totp_activo || 0) === 1,
    totp_requerido: Boolean(row.es_admin) && Number(row.totp_activo || 0) !== 1 && !ENV.DEMO_MODE,
    // Recordatorio no bloqueante para roles sensibles (nunca para admins: ellos van por el gate duro).
    totp_requerido_suave: !Boolean(row.es_admin)
      && Number(row.totp_activo || 0) !== 1
      && !ENV.DEMO_MODE
      && PERMISOS_TOTP_SENSIBLES.some((p) => hasPermission({ permisos, es_admin: false }, p)),
  };
}

const LEGACY_PERM_ALIASES = {
  'contactos.ver': ['comercial.ver'],
  'contactos.editar': ['comercial.editar'],
  'compras.ver': ['comercial.ver'],
  'compras.editar': ['comercial.editar'],
  'ventas.ver': ['comercial.ver'],
  'ventas.editar': ['comercial.editar'],
  'comercial.ver': ['compras.ver', 'ventas.ver', 'contactos.ver'],
  'comercial.editar': ['compras.editar', 'ventas.editar', 'contactos.editar'],
  'sistema.mail': ['sistema.config'],
};

export function hasPermission(user, perm) {
  if (!user) return false;
  const perms = user.permisos || [];
  if (user.es_admin || perms.includes('*')) return true;
  if (perms.includes(perm)) return true;
  const aliases = LEGACY_PERM_ALIASES[perm];
  return Array.isArray(aliases) && aliases.some(a => perms.includes(a));
}

/**
 * Permiso fino directo (sin alias heredados): para acciones sensibles que
 * comparten endpoint con el editar general (p. ej. anular una venta).
 * Los grupos previos reciben el fino por migración al expandir su editar.
 */
export function assertFinePermission(user, perm, message = null) {
  const perms = user?.permisos || [];
  if (user?.es_admin || perms.includes('*') || perms.includes(perm)) return;
  const err = new Error(message || `No tenés permiso para esta acción (${perm}).`);
  err.status = 403;
  throw err;
}

/** En BD se guarda solo el hash SHA-256 del token de sesion (mismo patron
 * que password_resets): robar la base ya no entrega sesiones vivas. La
 * cookie calc_sid sigue llevando el token crudo firmado HMAC. Las sesiones
 * previas a este cambio quedan invalidadas (hash puro, sin fallback). */
export function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function createSession(userId, empresaId = null) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const empId = empresaId ? Number(empresaId) : resolveDefaultEmpresaId(userId);
  sesionRepo.create({ token: hashSessionToken(rawToken), usuario_id: userId, empresa_id: empId, expires_at: expiresAt });
  return { signedToken: signValue(rawToken), empresaId: empId };
}

export function parseCookies(req) {
  const raw = req.headers?.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    if (k) out[k] = v;
  }
  return out;
}

function extractSessionToken(req) {
  const cookies = parseCookies(req);
  const authHeader = req.headers?.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const signedOrRaw = cookies.calc_sid || bearer;
  if (!signedOrRaw) return null;
  return unsignValue(signedOrRaw);
}

export function getSessionUser(req) {
  const token = extractSessionToken(req);
  if (!token) return null;

  const row = sesionRepo.query('s')
    .select(
      'u.*, g.nombre as grupo_nombre, g.permisos_json, g.es_admin',
      's.empresa_id as session_empresa_id',
      'e.razon_social as empresa_razon_social',
      'e.nombre_fantasia as empresa_nombre_fantasia',
      'e.cuit as empresa_cuit',
    )
    .innerJoin('usuarios', 'u', 'u.id', 's.usuario_id')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .leftJoin('empresas', 'e', 'e.id', 's.empresa_id')
    .where('s.token', hashSessionToken(token))
    .where('s.expires_at', '>', new Date().toISOString())
    .where('u.activo', 1)
    .get();

  const user = mapUserRow(row);
  if (!user) return null;
  user.empresas = listUserEmpresas(user.id, user.es_admin);
  user.empleado_id = _empleadoIdDeUsuario(row);
  try { user.fichajes_habilitados = featureEnabled('rrhh', 'fichajes'); } catch { user.fichajes_habilitados = true; }
  try {
    user.features = Object.fromEntries(listFeatureStates().map((f) => [`${f.module_id}.${f.key}`, f.enabled]));
  } catch { user.features = {}; }
  return user;
}

export function switchEmpresa(req, empresaId) {
  const token = extractSessionToken(req);
  const user = getSessionUser(req);
  if (!token || !user) {
    const err = new Error('Sesión expirada o no autenticado');
    err.status = 401;
    throw err;
  }
  const empId = Number(empresaId);
  if (!empId) {
    const err = new Error('Empresa inválida');
    err.status = 400;
    throw err;
  }
  const emp = empresaRepo.findById(empId);
  if (!emp || !emp.activa) {
    const err = new Error('Empresa no encontrada o inactiva');
    err.status = 404;
    throw err;
  }
  if (!user.es_admin) {
    const link = usuarioEmpresaRepo.query()
      .where('usuario_id', user.id)
      .where('empresa_id', empId)
      .first();
    if (!link) {
      const err = new Error('No tenés acceso habilitado a esa empresa');
      err.status = 403;
      throw err;
    }
  }
  sesionRepo.query().where('token', hashSessionToken(token)).update({ empresa_id: empId });
  {
    const { ip, user_agent } = _ipUserAgentDeReq(req);
    registrarAccesoUsuario({ usuario_id: user.id, empresa_id: empId, email_intento: user.email || user.username || '', evento: 'cambio_empresa', ip, user_agent });
  }
  return { ok: true, user: getSessionUser(req) };
}

function _ipUserAgentDeReq(req) {
  if (!req) return { ip: '', user_agent: '' };
  const forwarded = ENV.TRUST_PROXY ? String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() : '';
  const ip = forwarded || String(req.socket?.remoteAddress || req.connection?.remoteAddress || '').trim();
  return { ip: ip.slice(0, 60), user_agent: String(req.headers?.['user-agent'] || '').slice(0, 300) };
}

/**
 * Auditoría de accesos (§7a): append-only, nunca guarda contraseñas ni
 * tokens. Si el registro falla, se ignora en silencio (try/catch interno):
 * un problema de auditoría jamás bloquea el login/logout.
 */
export function registrarAccesoUsuario({ usuario_id = null, empresa_id = null, email_intento = '', evento, ip = '', user_agent = '', motivo_fallo = '' } = {}) {
  try {
    if (!evento) return null;
    return usuariosAccesosRepo.create({
      empresa_id: empresa_id ? Number(empresa_id) : null,
      usuario_id: usuario_id ? Number(usuario_id) : null,
      email_intento: String(email_intento || '').trim().slice(0, 120),
      evento: String(evento),
      ip: String(ip || '').slice(0, 60),
      user_agent: String(user_agent || '').slice(0, 300),
      motivo_fallo: String(motivo_fallo || '').slice(0, 120),
      creado_en: new Date().toISOString(),
    });
  } catch {
    return null;
  }
}

export function listarAccesosUsuarios({ usuario_id = null, empresa_id = null, evento = null, page = 1, pageSize = 25 } = {}) {
  const qb = usuariosAccesosRepo.query();
  if (usuario_id) qb.where('usuario_id', Number(usuario_id));
  if (empresa_id) qb.where('empresa_id', Number(empresa_id));
  if (evento) qb.where('evento', String(evento));
  const filas = qb.orderBy('id', 'DESC').all();
  const pageNum = Math.max(1, Math.trunc(Number(page) || 1));
  const size = Math.min(200, Math.max(1, Math.trunc(Number(pageSize) || 25)));
  return {
    items: filas.slice((pageNum - 1) * size, pageNum * size),
    total: filas.length,
    page: pageNum,
    page_size: size,
  };
}

export function purgarAccesosAntiguos(dias = 180) {
  const retencion = Math.max(1, Math.trunc(Number(dias) || 180));
  const corte = new Date(Date.now() - retencion * 24 * 60 * 60 * 1000).toISOString();
  return usuariosAccesosRepo.query().where('creado_en', '<', corte).delete();
}

export function ultimoAccesoEn(usuarioId) {
  try {
    const fila = usuariosAccesosRepo.query()
      .where('usuario_id', Number(usuarioId))
      .where('evento', 'login_ok')
      .orderBy('id', 'DESC')
      .get();
    return fila?.creado_en || '';
  } catch {
    return '';
  }
}

export function login({ username, password }, req = null) {
  const uname = String(username || '').trim().toLowerCase();
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  if (!uname || !password) {
    registrarAccesoUsuario({ email_intento: uname, evento: 'login_fallido', ip, user_agent, motivo_fallo: 'credenciales_faltantes' });
    throw new Error('Usuario y contraseña obligatorios');
  }
  const row = usuarioRepo.query('u')
    .select('u.*, g.nombre as grupo_nombre, g.permisos_json, g.es_admin')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .where('u.username', uname)
    .get()
    || usuarioRepo.query('u')
      .select('u.*, g.nombre as grupo_nombre, g.permisos_json, g.es_admin')
      .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
      .all()
      .find(u => String(u.username || '').toLowerCase() === uname);
  if (!row || !verifyPassword(password, row.password_hash)) {
    registrarAccesoUsuario({
      usuario_id: row?.id || null,
      email_intento: uname,
      evento: 'login_fallido',
      ip, user_agent,
      motivo_fallo: row ? 'password_invalida' : 'usuario_inexistente',
    });
    throw new Error('Usuario o contraseña inválidos');
  }
  if (!row.activo) {
    registrarAccesoUsuario({ usuario_id: row.id, email_intento: uname, evento: 'login_fallido', ip, user_agent, motivo_fallo: 'cuenta_inactiva' });
    throw new Error('Tu cuenta está pendiente de habilitación por un administrador');
  }

  // Segundo factor: con 2FA activo la contraseña no alcanza para crear la
  // sesión; se emite un challenge efímero y el código completa el login.
  if (Number(row.totp_activo || 0) === 1) {
    if (_dispositivoConfiableVigente(row.id, req)) {
      registrarAccesoUsuario({ usuario_id: row.id, email_intento: uname, evento: 'login_totp_omitido_dispositivo', ip, user_agent });
      return _payloadSesion(row, { ip, user_agent });
    }
    const challengeId = _crearChallengeTotp(row, { ip, user_agent });
    const wa = crearDesafioLoginWebauthn(row.id, req);
    registrarAccesoUsuario({ usuario_id: row.id, email_intento: uname, evento: 'login_totp_pendiente', ip, user_agent });
    return { needsTotp: true, challengeId, webauthnChallengeId: wa.challengeId, webauthnDisponible: wa.disponible };
  }
  return _payloadSesion(row, { ip, user_agent });
}

/** Arma { token, user } creando la sesión. Único camino tras el 2FA. */
function _payloadSesion(row, { ip = '', user_agent = '' } = {}) {
  const { signedToken, empresaId } = createSession(row.id);
  const emp = empresaRepo.findById(empresaId);
  const user = mapUserRow({
    ...row,
    session_empresa_id: empresaId,
    empresa_razon_social: emp?.razon_social || '',
    empresa_nombre_fantasia: emp?.nombre_fantasia || '',
    empresa_cuit: emp?.cuit || '',
  });
  user.empresas = listUserEmpresas(user.id, user.es_admin);
  user.empleado_id = _empleadoIdDeUsuario(row);
  registrarAccesoUsuario({ usuario_id: row.id, empresa_id: empresaId, email_intento: String(row.username || ''), evento: 'login_ok', ip, user_agent });
  return { token: signedToken, user };
}

// Challenges del segundo paso: en memoria (instancia única), 5 minutos,
// máximo de intentos propio además del rate-limit HTTP del endpoint.
const totpChallenges = new Map();
const TOTP_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const TOTP_CHALLENGE_MAX_INTENTOS = 5;

function _crearChallengeTotp(row, { ip = '', user_agent = '' } = {}) {
  const ahora = Date.now();
  for (const [id, ch] of totpChallenges) if (ch.exp <= ahora) totpChallenges.delete(id);
  const id = crypto.randomBytes(24).toString('hex');
  totpChallenges.set(id, { usuarioId: Number(row.id), email: String(row.username || ''), ip, user_agent, exp: ahora + TOTP_CHALLENGE_TTL_MS, intentos: TOTP_CHALLENGE_MAX_INTENTOS });
  return id;
}

const DISPOSITIVO_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function _hashDispositivo(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function _revocarDispositivosDe(userId) {
  try { dispositivoRepo.query().where('usuario_id', Number(userId)).delete(); } catch { /* sin tabla todavia */ }
}

function _emitirDispositivoConfiable(userId, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const raw = crypto.randomBytes(32).toString('hex');
  const ahora = new Date();
  dispositivoRepo.create({
    usuario_id: Number(userId),
    token_hash: _hashDispositivo(raw),
    nombre: String(user_agent || '').slice(0, 120),
    ip: String(ip || '').slice(0, 60),
    ultimo_uso_en: ahora.toISOString(),
    expira_en: new Date(ahora.getTime() + DISPOSITIVO_TTL_MS).toISOString(),
    creado_en: ahora.toISOString(),
  });
  return raw;
}

function _dispositivoConfiableVigente(userId, req = null) {
  if (!req) return false;
  try {
    const raw = parseCookies(req).calc_td;
    if (!raw) return false;
    const row = dispositivoRepo.query().where('token_hash', _hashDispositivo(raw)).get();
    if (!row || Number(row.usuario_id) !== Number(userId)) return false;
    if (!row.expira_en || String(row.expira_en) <= new Date().toISOString()) {
      dispositivoRepo.query().where('id', Number(row.id)).delete();
      return false;
    }
    const { ip } = _ipUserAgentDeReq(req);
    dispositivoRepo.update(Number(row.id), { ultimo_uso_en: new Date().toISOString(), ip: String(ip || row.ip || '').slice(0, 60) });
    return true;
  } catch { return false; }
}

export function listarDispositivosConfiables(user, req = null) {
  if (!user?.id) return [];
  const actual = req ? _hashDispositivo(parseCookies(req).calc_td || '') : '';
  return dispositivoRepo.query().where('usuario_id', Number(user.id)).orderBy('creado_en', 'DESC').all()
    .map((d) => ({
      id: d.id,
      nombre: d.nombre || 'Dispositivo',
      ip: d.ip || '',
      ultimo_uso_en: d.ultimo_uso_en || '',
      creado_en: d.creado_en || '',
      expira_en: d.expira_en || '',
      actual: Boolean(actual && d.token_hash === actual),
    }));
}

export function revocarDispositivoConfiable(user, id, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const row = dispositivoRepo.query().where('id', Number(id)).where('usuario_id', Number(user?.id || 0)).get();
  if (!row) return false;
  dispositivoRepo.query().where('id', Number(row.id)).delete();
  registrarAccesoUsuario({ usuario_id: Number(user.id), email_intento: String(user.username || ''), evento: 'dispositivo_revocado', ip, user_agent });
  return true;
}

function _secretoTotpDe(row) {
  if (!row?.totp_secret_enc) return '';
  try { return decryptSecret(String(row.totp_secret_enc)); } catch { return ''; }
}

function _validarCodigoTotpORecuperacion(row, code) {
  const secreto = _secretoTotpDe(row);
  if (secreto && verifyTotp(secreto, code) >= 0) return 'totp';
  const normalizado = normalizeRecoveryCode(code);
  if (normalizado.length >= 8) {
    let hashes = [];
    try { hashes = JSON.parse(row.totp_recovery_hashes || '[]'); } catch { hashes = []; }
    const hash = hashRecoveryCode(normalizado);
    const idx = hashes.indexOf(hash);
    if (idx >= 0) {
      hashes.splice(idx, 1);
      usuarioRepo.update(Number(row.id), { totp_recovery_hashes: JSON.stringify(hashes) });
      return 'recuperacion';
    }
  }
  return null;
}

export function verificarTotpLogin({ challengeId, code, trustDevice = false } = {}, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const ch = totpChallenges.get(String(challengeId || ''));
  const fallar = (mensaje, motivo) => {
    if (ch) {
      ch.intentos -= 1;
      registrarAccesoUsuario({ usuario_id: ch.usuarioId, email_intento: ch.email, evento: 'login_totp_fallido', ip, user_agent, motivo_fallo: motivo });
      if (ch.intentos <= 0) {
        totpChallenges.delete(String(challengeId || ''));
        registrarAccesoUsuario({ usuario_id: ch.usuarioId, email_intento: ch.email, evento: 'login_totp_bloqueado', ip, user_agent, motivo_fallo: 'demasiados_intentos' });
      }
    }
    const err = new Error(ch && ch.intentos > 0 ? `${mensaje} Te quedan ${ch.intentos} intentos.` : mensaje);
    err.status = 401;
    err.intentosRestantes = ch ? Math.max(0, ch.intentos) : 0;
    throw err;
  };
  if (!ch || ch.exp <= Date.now()) {
    if (ch) totpChallenges.delete(String(challengeId || ''));
    fallar('El código venció. Volvé a iniciar sesión.', 'challenge_vencido');
  }
  const row = usuarioRepo.query('u')
    .select('u.*, g.nombre as grupo_nombre, g.permisos_json, g.es_admin')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .where('u.id', ch.usuarioId)
    .get();
  if (!row || !row.activo || Number(row.totp_activo || 0) !== 1) {
    totpChallenges.delete(String(challengeId || ''));
    fallar('El código venció. Volvé a iniciar sesión.', 'usuario_no_disponible');
  }
  const via = _validarCodigoTotpORecuperacion(row, code);
  if (!via) fallar('Código inválido. Revisá el código del authenticator o de recuperación.', 'codigo_invalido');
  totpChallenges.delete(String(challengeId || ''));
  registrarAccesoUsuario({ usuario_id: row.id, email_intento: ch.email, evento: via === 'recuperacion' ? 'login_recuperacion_ok' : 'login_totp_ok', ip, user_agent });
  const payload = _payloadSesion(row, { ip, user_agent });
  if (trustDevice) {
    try { payload.deviceToken = _emitirDispositivoConfiable(row.id, req); } catch { /* el login ya quedó creado */ }
  }
  return payload;
}

// Completa la sesión tras verificar un segundo factor alternativo (passkey):
// mismo payload y dispositivo confiable opcional que el login TOTP.
export function completarSesionPorId(usuarioId, req = null, { trustDevice = false, eventoOk = 'login_ok' } = {}) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const row = _filaUsuarioCompleta(usuarioId);
  if (!row || !row.activo) {
    const err = new Error('Usuario no disponible.');
    err.status = 401;
    throw err;
  }
  const payload = _payloadSesion(row, { ip, user_agent });
  if (trustDevice) {
    try { payload.deviceToken = _emitirDispositivoConfiable(row.id, req); } catch { /* la sesión ya quedó creada */ }
  }
  void eventoOk;
  return payload;
}

function _filaUsuarioCompleta(uid) {
  return usuarioRepo.query('u')
    .select('u.*, g.nombre as grupo_nombre, g.permisos_json, g.es_admin')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .where('u.id', Number(uid))
    .get();
}

function _exigirPassword(userId, password) {
  const row = _filaUsuarioCompleta(userId);
  if (!row || !verifyPassword(String(password || ''), row.password_hash)) {
    const err = new Error('Contraseña inválida.');
    err.status = 401;
    throw err;
  }
  return row;
}

export function iniciarAltaTotp(user, { password } = {}, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const row = _exigirPassword(user?.id, password);
  if (Number(row.totp_activo || 0) === 1) throw new Error('La verificación en dos pasos ya está activa. Desactivala primero si querés reconfigurarla.');
  const secret = generateTotpSecret();
  usuarioRepo.update(Number(row.id), { totp_secret_enc: encryptSecret(secret), totp_activo: 0, totp_confirmado_en: '', totp_recovery_hashes: '[]' }, user);
  registrarAccesoUsuario({ usuario_id: row.id, email_intento: row.username || '', evento: 'totp_alta_iniciada', ip, user_agent });
  const otpauth = `otpauth://totp/${encodeURIComponent(`Vagnora:${row.username}`)}?secret=${secret}&issuer=Vagnora&digits=6&period=30`;
  let qrMatrix = null;
  try {
    const matrix = encodeQrMatrix(otpauth);
    if (matrix) qrMatrix = matrix.map((fila) => Array.from(fila));
  } catch { qrMatrix = null; }
  return { secret, secretFormateado: secret.replace(/(.{4})/g, '$1 ').trim(), otpauth, qrMatrix };
}

export function confirmarAltaTotp(user, { code } = {}, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const row = _filaUsuarioCompleta(user?.id);
  if (!row) throw new Error('Usuario no encontrado.');
  const secreto = _secretoTotpDe(row);
  if (!secreto || Number(row.totp_activo || 0) === 1) throw new Error('No hay un alta en curso. Iniciá la activación primero.');
  if (verifyTotp(secreto, code) < 0) {
    registrarAccesoUsuario({ usuario_id: row.id, email_intento: row.username || '', evento: 'totp_alta_fallida', ip, user_agent, motivo_fallo: 'codigo_invalido' });
    throw new Error('Código inválido. Revisá el código que muestra el authenticator.');
  }
  const recoveryCodes = generateRecoveryCodes(10);
  const hashes = recoveryCodes.map((c) => hashRecoveryCode(c));
  usuarioRepo.update(Number(row.id), { totp_activo: 1, totp_confirmado_en: new Date().toISOString(), totp_recovery_hashes: JSON.stringify(hashes) }, user);
  registrarAccesoUsuario({ usuario_id: row.id, email_intento: row.username || '', evento: 'totp_activado', ip, user_agent });
  const actualizada = _filaUsuarioCompleta(row.id);
  return { recoveryCodes, user: mapUserRow({ ...actualizada, session_empresa_id: user?.empresa_id || actualizada.empresa_id }) };
}

export function desactivarTotp(user, { password, code } = {}, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const row = _exigirPassword(user?.id, password);
  if (Number(row.totp_activo || 0) !== 1) throw new Error('La verificación en dos pasos no está activa.');
  if (!_validarCodigoTotpORecuperacion(row, code)) {
    registrarAccesoUsuario({ usuario_id: row.id, email_intento: row.username || '', evento: 'totp_desactivacion_fallida', ip, user_agent, motivo_fallo: 'codigo_invalido' });
    throw new Error('Código inválido. Revisá el código del authenticator o de recuperación.');
  }
  usuarioRepo.update(Number(row.id), { totp_secret_enc: '', totp_activo: 0, totp_confirmado_en: '', totp_recovery_hashes: '[]' }, user);
  _revocarDispositivosDe(row.id);
  registrarAccesoUsuario({ usuario_id: row.id, email_intento: row.username || '', evento: 'totp_desactivado', ip, user_agent });
  return { ok: true };
}

export function regenerarCodigosTotp(user, { password, code } = {}, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  const row = _exigirPassword(user?.id, password);
  if (Number(row.totp_activo || 0) !== 1) throw new Error('La verificación en dos pasos no está activa.');
  if (!_validarCodigoTotpORecuperacion(row, code)) {
    registrarAccesoUsuario({ usuario_id: row.id, email_intento: row.username || '', evento: 'totp_codigos_regeneracion_fallida', ip, user_agent, motivo_fallo: 'codigo_invalido' });
    throw new Error('Código inválido. Revisá el código del authenticator o de recuperación.');
  }
  const recoveryCodes = generateRecoveryCodes(10);
  usuarioRepo.update(Number(row.id), { totp_recovery_hashes: JSON.stringify(recoveryCodes.map((c) => hashRecoveryCode(c))) }, user);
  registrarAccesoUsuario({ usuario_id: row.id, email_intento: row.username || '', evento: 'totp_codigos_regenerados', ip, user_agent });
  return { recoveryCodes };
}

export function resetearTotpPorAdmin(adminUser, targetId, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  if (!adminUser?.es_admin) {
    const err = new Error('Solo un administrador puede resetear la verificación en dos pasos.');
    err.status = 403;
    throw err;
  }
  const row = _filaUsuarioCompleta(targetId);
  if (!row) return false;
  usuarioRepo.update(Number(row.id), { totp_secret_enc: '', totp_activo: 0, totp_confirmado_en: '', totp_recovery_hashes: '[]' }, adminUser);
  _revocarDispositivosDe(row.id);
  registrarAccesoUsuario({ usuario_id: row.id, email_intento: `${row.username || ''} (reset por ${adminUser.username || adminUser.id})`, evento: 'totp_reset_admin', ip, user_agent });
  return true;
}

// Vista del secreto TOTP por un superadmin (asistencia): devuelve el secreto
// descifrado para copiarlo al authenticator del usuario. Cada vista queda
// auditada en la ficha del usuario afectado. Los códigos de recuperación
// están hasheados y no son mostrables por diseño.
export function verSecretoTotpPorAdmin(adminUser, targetId, req = null) {
  const { ip, user_agent } = _ipUserAgentDeReq(req);
  if (!adminUser?.es_admin) {
    const err = new Error('Solo un administrador puede ver el secreto de verificación en dos pasos de otro usuario.');
    err.status = 403;
    throw err;
  }
  const row = _filaUsuarioCompleta(targetId);
  if (!row) return false;
  const secreto = _secretoTotpDe(row);
  if (!secreto) throw new Error('El usuario no tiene una verificación en dos pasos cargada.');
  registrarAccesoUsuario({
    usuario_id: row.id,
    email_intento: `${row.username || ''} (secreto visto por ${adminUser.username || adminUser.id})`,
    evento: 'totp_secret_visto_admin',
    ip,
    user_agent,
  });
  const otpauth = `otpauth://totp/${encodeURIComponent(`Vagnora:${row.username}`)}?secret=${secreto}&issuer=Vagnora&digits=6&period=30`;
  return {
    username: row.username,
    totp_activo: Number(row.totp_activo || 0) === 1,
    secret: secreto,
    secretFormateado: secreto.replace(/(.{4})/g, '$1 ').trim(),
    otpauth,
  };
}

export function generarPasswordSegura(longitud = 16) {
  const clases = [
    'abcdefghjkmnpqrstuvwxyz',
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    '23456789',
    '!@#$%&*?',
  ];
  const todos = clases.join('');
  const total = Math.max(PASSWORD_MIN_LENGTH, Math.min(64, Number(longitud || 16)));
  const elegir = (set) => set[crypto.randomInt(set.length)];
  const caracteres = [elegir(clases[0]), elegir(clases[1]), elegir(clases[2]), elegir(clases[3])];
  while (caracteres.length < total) caracteres.push(elegir(todos));
  for (let i = caracteres.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [caracteres[i], caracteres[j]] = [caracteres[j], caracteres[i]];
  }
  return caracteres.join('');
}

async function enviarCorreoDePlantilla({ nombrePlantilla, contactoId = null, destinatarioEmail, destinatarioNombre = '', variables = {}, user = null }) {
  const { defaultMailService, mailPlantillaRepo } = await import('./mailService.js');
  const plantilla = mailPlantillaRepo.query().where('nombre', nombrePlantilla).where('activo', 1).first();
  if (!plantilla) return null;
  return defaultMailService.enviarMail({
    contacto_id: contactoId,
    destinatario_email: destinatarioEmail,
    destinatario_nombre: destinatarioNombre,
    plantilla_id: plantilla.id,
    variables,
  }, user);
}

export function assertPasswordPolicy(password) {
  if (!password || String(password).length < PASSWORD_MIN_LENGTH) {
    throw new Error(`La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`);
  }
}

/**
 * Contacto-persona del usuario: el padrón único de contactos es la SSOT de personas
 * (vendedor, empleado, taller portal). Se reutiliza si ya existe por email o CUIT.
 */
function findOrCreateContactoPersona({ nombre = '', email = '', cuit = '', tipo_documento = 'DNI', direccion = '' } = {}) {
  const emailNorm = String(email || '').trim().toLowerCase();
  const cuitDigits = String(cuit || '').replace(/\D/g, '');
  if (emailNorm || cuitDigits) {
    const existentes = contactoRepo.query().select('id', 'email', 'cuit').all();
    const match = existentes.find(c => (emailNorm && String(c.email || '').trim().toLowerCase() === emailNorm)
      || (cuitDigits && String(c.cuit || '').replace(/\D/g, '') === cuitDigits));
    if (match) return Number(match.id);
  }
  const tipoDocPersona = String(tipo_documento || 'DNI').trim().toUpperCase() || 'DNI';
  let cuitFinal = String(cuit || '').trim();
  if (cuitFinal) {
    if (tipoDocPersona === 'CUIT' || tipoDocPersona === 'CUIL' || tipoDocPersona === 'CDI') {
      if (cuitDigits.length !== 11) throw new Error('El CUIT/CUIL debe tener 11 dígitos');
      if (!esCuitCuilValido(cuitDigits)) throw new Error('El CUIT/CUIL no es válido: revisá el número');
      cuitFinal = formatearCuitCuil(cuitDigits);
    } else if (tipoDocPersona === 'DNI') {
      if (cuitDigits.length < 7 || cuitDigits.length > 9) throw new Error('El DNI debe tener entre 7 y 9 dígitos');
      cuitFinal = cuitDigits;
    }
  }
  return contactoRepo.create({
    nombre: String(nombre || '').trim(),
    email: String(email || '').trim(),
    cuit: cuitFinal,
    tipo_documento: tipoDocPersona,
    direccion: String(direccion || '').trim(),
  });
}

export function register({ username, nombre, email, password }) {
  const uname = String(username || '').trim().toLowerCase();
  const fullName = String(nombre || '').trim();
  const emailNorm = String(email || '').trim();
  if (!uname || uname.length < 3) throw new Error('El usuario debe tener al menos 3 caracteres');
  if (!fullName) throw new Error('El nombre es obligatorio');
  if (emailNorm && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm)) {
    throw new Error('El email cargado no es válido.');
  }
  assertPasswordPolicy(password);
  const existente = usuarioRepo.query().select('id').where('username', uname).get();
  if (existente) {
    const err = new Error('Ese nombre de usuario ya existe.');
    err.status = 409;
    throw err;
  }

  const defaultGrp = grupoRepo.query().select('id').where('nombre', 'Cliente (Portal)').get()
    || grupoRepo.query().select('id').where('es_admin', 0).orderBy('id', 'ASC').limit(1).get();
  const uid = usuarioRepo.transaction(() => {
    const contactoId = String(email || '').trim()
      ? findOrCreateContactoPersona({ nombre: fullName, email })
      : null;
    return usuarioRepo.create({
      username: uname,
      nombre: fullName,
      email: (email || '').trim(),
      password_hash: hashPassword(password),
      grupo_id: defaultGrp?.id || null,
      contacto_id: contactoId,
      activo: 0,
    });
  });
  const row = usuarioRepo.query('u')
    .select('u.*, g.nombre as grupo_nombre, g.permisos_json, g.es_admin')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .where('u.id', uid)
    .get();
  return { pendingApproval: true, user: mapUserRow(row) };
}

export function logout(req) {
  try {
    const actual = getSessionUser(req);
    if (actual) {
      const { ip, user_agent } = _ipUserAgentDeReq(req);
      registrarAccesoUsuario({
        usuario_id: actual.id,
        empresa_id: actual.empresa_id || null,
        email_intento: actual.email || actual.username || '',
        evento: 'logout',
        ip, user_agent,
      });
    }
  } catch { /* la auditoría nunca bloquea el cierre de sesión */ }
  const cookies = parseCookies(req);
  if (cookies.calc_sid) {
    const token = unsignValue(cookies.calc_sid) || cookies.calc_sid;
    sesionRepo.query().where('token', hashSessionToken(token)).delete();
  }
}

export function needsInitialSetup() {
  return Number(usuarioRepo.query().count() || 0) === 0;
}

/** Catálogo para el wizard inicial: presets de rubro y módulos APP elegibles. */
export function getSetupCatalogo() {
  registerCoreManifests();
  const modulos_app = defaultModuleRegistry.topoSort()
    .filter((m) => m.kind === MODULE_KINDS.APP)
    .map((m) => ({
      id: m.id,
      nombre: m.name,
      descripcion: m.description || '',
      categoria: m.category || '',
      recomendado: m.defaultEnabled !== false,
      requiere: (m.requires || []).slice(),
    }));
  return { presets: listPresetsRubro(), modulos_app };
}

export function setupInitialAdmin({ username, nombre, email = '', password, empresa = null, preset_id = null, apps = null }) {
  if (!needsInitialSetup()) {
    throw new Error('El administrador inicial ya fue configurado');
  }
  const uname = String(username || '').trim().toLowerCase();
  const fullName = String(nombre || '').trim();
  const emailNorm = String(email || '').trim();
  if (!uname || uname.length < 3) throw new Error('El usuario debe tener al menos 3 caracteres');
  if (!fullName) throw new Error('El nombre es obligatorio');
  if (emailNorm && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm)) {
    throw new Error('El email cargado no es válido.');
  }
  assertPasswordPolicy(password);
  const existente = usuarioRepo.query().select('id').where('username', uname).get();
  if (existente) {
    const err = new Error('Ese nombre de usuario ya existe.');
    err.status = 409;
    throw err;
  }

  // Wizard inicial (opcional): validar TODO antes de crear el administrador,
  // para no dejar la base a medias si un dato del asistente es invalido.
  let empPatch = null;
  if (empresa && typeof empresa === 'object') {
    const razon = String(empresa.razon_social || '').trim();
    if (!razon) throw new Error('La razón social de la empresa es obligatoria');
    empPatch = { razon_social: razon.slice(0, 160) };
    const fantasia = String(empresa.nombre_fantasia || '').trim();
    if (fantasia) empPatch.nombre_fantasia = fantasia.slice(0, 160);
    const cuitDig = soloDigitosDocumento(empresa.cuit || '');
    if (cuitDig) {
      if (!esCuitCuilValido(cuitDig)) throw new Error('El CUIT cargado no es válido: revisá el número');
      empPatch.cuit = formatearCuitCuil(cuitDig);
    }
    if (empresa.condicion_iva) {
      const condLabel = CONDICIONES_IVA_LABELS[String(empresa.condicion_iva).trim().toLowerCase()];
      if (!condLabel) throw new Error('La condición frente al IVA no es válida');
      empPatch.condicion_iva = condLabel;
    }
  }
  const preset = preset_id ? getPresetRubro(preset_id) : null;
  if (preset_id && !preset) throw new Error(`Preset de rubro no encontrado: ${preset_id}`);
  let appsSeleccionadas = null;
  if (Array.isArray(apps)) {
    registerCoreManifests();
    const ids = [...new Set(apps.map((a) => String(a || '').trim()).filter(Boolean))];
    if (!ids.length) {
      appsSeleccionadas = [];
    } else {
      const enabled = defaultModuleRegistry.getEnabledIds(ids.join(','));
      appsSeleccionadas = defaultModuleRegistry.topoSort()
        .filter((m) => m.kind === MODULE_KINDS.APP && enabled.has(m.id))
        .map((m) => m.id);
    }
  }

  const adminGrp = grupoRepo.query().select('id').where('es_admin', 1).orderBy('id', 'ASC').limit(1).get();
  const uid = usuarioRepo.transaction(() => {
    const contactoId = String(email || '').trim()
      ? findOrCreateContactoPersona({ nombre: fullName, email })
      : null;
    return usuarioRepo.create({
      username: uname,
      nombre: fullName,
      email: (email || '').trim(),
      password_hash: hashPassword(password),
      grupo_id: adminGrp?.id || null,
      contacto_id: contactoId,
      activo: 1,
    });
  });

  const row = usuarioRepo.query('u')
    .select('u.*, g.nombre as grupo_nombre, g.permisos_json, g.es_admin')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .where('u.id', uid)
    .get();
  const { signedToken, empresaId } = createSession(uid);
  const emp = empresaRepo.findById(empresaId);
  const user = mapUserRow({
    ...row,
    session_empresa_id: empresaId,
    empresa_razon_social: emp?.razon_social || '',
    empresa_nombre_fantasia: emp?.nombre_fantasia || '',
    empresa_cuit: emp?.cuit || '',
  });
  user.empresas = listUserEmpresas(user.id, user.es_admin);

  // Wizard: empresa -> preset de rubro -> apps elegidos (orden determinista;
  // la eleccion explicita del asistente gana sobre la union del preset).
  let presetResult = null;
  let appsFinales = null;
  const cfgSetup = empresaConfigRepoSetup.query().orderBy('id', 'ASC').get();
  if (cfgSetup && empPatch) empresaConfigRepoSetup.update(cfgSetup.id, empPatch);
  if (preset) presetResult = aplicarPresetRubro(preset.id);
  appsFinales = presetResult?.apps_habilitadas || null;
  if (cfgSetup && appsSeleccionadas) {
    empresaConfigRepoSetup.update(cfgSetup.id, { apps_activas_json: JSON.stringify(appsSeleccionadas) });
    appsFinales = appsSeleccionadas;
  }

  return {
    token: signedToken,
    user,
    setup: { preset: preset?.id || null, agregados: presetResult?.agregados || null, apps_habilitadas: appsFinales },
  };
}

export async function requestPasswordReset({ identifier, baseUrl }) {
  const q = String(identifier || '').trim().toLowerCase();
  if (!q) throw new Error('Ingresá tu usuario o email');

  const user = usuarioRepo.query()
    .select('id, username, nombre, email, activo')
    .all()
    .find(u => String(u.username || '').toLowerCase() === q || (u.email && String(u.email).toLowerCase() === q));

  let sentViaSmtp = false;
  if (user && user.activo) {
    const token = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    passwordResetRepo.query().where('usuario_id', user.id).where('usado', 0).delete();
    const expiraEn = new Date(Date.now() + 30 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    passwordResetRepo.create({
      usuario_id: user.id,
      token: tokenHash,
      expira_en: expiraEn,
    });

    const resetUrl = `${String(baseUrl || 'http://localhost:3000').replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}&db=${encodeURIComponent(getCurrentDbName())}`;
    const defaultEmp = listUserEmpresas(user.id, false)[0];
    const empId = Number(defaultEmp?.id || 1);
    if (user.email && isSmtpConfigured(empId)) {
      try {
        const enviado = await enviarCorreoDePlantilla({
          nombrePlantilla: 'Recuperación de contraseña',
          contactoId: user.contacto_id || null,
          destinatarioEmail: user.email,
          destinatarioNombre: user.nombre || user.username || '',
          variables: { enlace_recupero: resetUrl },
          user,
        });
        if (enviado) {
          if (enviado.estado === 'Enviado') sentViaSmtp = true;
        } else {
          await sendSmtpMail({
            to: user.email,
            subject: 'Recuperación de contraseña · Vagnora ERP',
            text: `Hola ${user.nombre || user.username},\n\nIngresá al siguiente enlace para restablecer tu contraseña (válido por 30 minutos):\n${resetUrl}\n`,
            html: `<p>Hola <strong>${user.nombre || user.username}</strong>,</p><p>Ingresá al siguiente enlace para restablecer tu contraseña (válido por 30 minutos):</p><p><a href="${resetUrl}">${resetUrl}</a></p>`,
            empresaId: empId,
          });
          sentViaSmtp = true;
        }
      } catch (err) {
        console.warn(`[SMTP] No se pudo enviar recupero a ${user.email}: ${err.message}`);
      }
    }

    if (!sentViaSmtp) {
      // Nunca se loguea el enlace: un token en el log es un secreto en texto plano.
      console.warn(`[SMTP] No se pudo enviar el recupero a ${user.email}: correo del servidor no configurado o envío fallido.`);
    }
  }

  return {
    ok: true,
    sent_via: sentViaSmtp ? 'smtp' : 'none',
    message: 'Si la cuenta existe y está activa, enviamos el enlace de recuperación a tu correo.',
  };
}

/** Envía el enlace de recupero a un usuario puntual (acción de un administrador). */
export async function sendPasswordResetToUser(userId, { baseUrl } = {}) {
  const row = usuarioRepo.query().select('id, username, email, activo').where('id', Number(userId)).get();
  if (!row) return false;
  if (!row.activo) throw new Error('El usuario está inactivo: no se le puede enviar el recupero.');
  if (!row.email || !String(row.email).trim()) throw new Error('El usuario no tiene un email cargado.');
  return requestPasswordReset({ identifier: row.username, baseUrl });
}

export function resetPasswordWithToken({ token, password }) {
  const tk = String(token || '').trim();
  if (!tk) throw new Error('Token de recuperación faltante');
  assertPasswordPolicy(password);

  const row = passwordResetRepo.query()
    .select('id, usuario_id, usado, expira_en')
    .where('token', crypto.createHash('sha256').update(tk).digest('hex'))
    .get();

  if (!row) throw new Error('El enlace de recuperación no es válido');
  if (row.usado) throw new Error('Este enlace ya fue utilizado');

  const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');
  if (!(nowSql < String(row.expira_en || ''))) {
    throw new Error('El enlace de recuperación expiró. Solicitá uno nuevo.');
  }

  usuarioRepo.transaction(() => {
    usuarioRepo.update(row.usuario_id, { password_hash: hashPassword(password) });
    passwordResetRepo.update(row.id, { usado: 1 });
    sesionRepo.query().where('usuario_id', row.usuario_id).delete();
    _revocarDispositivosDe(row.usuario_id);
  });
  return { ok: true };
}

export function listGrupos() {
  const grupos = grupoRepo.query()
    .orderBy('es_admin', 'DESC')
    .orderBy('nombre', 'ASC')
    .all();
  const usuarios = usuarioRepo.query().select('grupo_id').all();
  const countMap = new Map();
  for (const u of usuarios) {
    if (u.grupo_id) countMap.set(u.grupo_id, (countMap.get(u.grupo_id) || 0) + 1);
  }
  return grupos.map(g => ({
    ...g,
    usuarios_count: countMap.get(g.id) || 0,
    permisos: parsePermisos(g.permisos_json),
  }));
}

function _descuentoMaxPosDesdeGrupo(b, actual) {
  if (b.descuento_max_pos_pct === undefined) return actual ?? null;
  if (b.descuento_max_pos_pct === null || String(b.descuento_max_pos_pct).trim() === '') return null;
  const n = Number(b.descuento_max_pos_pct);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(100, n);
}

// Solo un superadmin puede otorgar privilegios de administrador: asignar el
// grupo Administrador a un usuario o crear/promover un grupo es_admin.
// Sin actor (llamadas internas confiables/setup) no se aplica la guarda.
function assertActorPuedeOtorgarAdmin(actor, esAdminGrupo) {
  if (!actor || actor.es_admin) return;
  if (esAdminGrupo) {
    const err = new Error('Solo un administrador puede otorgar privilegios de administrador.');
    err.status = 403;
    throw err;
  }
}

export function createGrupo(b, actor = null) {
  assertActorPuedeOtorgarAdmin(actor, Boolean(b.es_admin));
  const nombre = (b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre del grupo es obligatorio');
  const permisos = Array.isArray(b.permisos) ? b.permisos : [];
  const esAdmin = b.es_admin ? 1 : 0;
  return grupoRepo.create({
    nombre,
    descripcion: (b.descripcion || '').trim(),
    permisos_json: JSON.stringify(esAdmin ? ['*'] : permisos),
    es_admin: esAdmin,
    descuento_max_pos_pct: _descuentoMaxPosDesdeGrupo(b, null),
  });
}

export function updateGrupo(id, b, actor = null) {
  const ex = grupoRepo.findById(id);
  if (!ex) return false;
  const esAdmin = b.es_admin !== undefined ? (b.es_admin ? 1 : 0) : ex.es_admin;
  assertActorPuedeOtorgarAdmin(actor, Boolean(esAdmin) || Boolean(ex.es_admin));
  if (ex.es_admin && !esAdmin && grupoRepo.query().where('es_admin', 1).count() <= 1) {
    throw new Error('No se puede quitar privilegios al único grupo Administrador.');
  }
  const permisos = b.permisos !== undefined ? (Array.isArray(b.permisos) ? b.permisos : []) : parsePermisos(ex.permisos_json);
  grupoRepo.update(id, {
    nombre: b.nombre !== undefined ? b.nombre.trim() : ex.nombre,
    descripcion: b.descripcion !== undefined ? b.descripcion.trim() : ex.descripcion,
    permisos_json: JSON.stringify(esAdmin ? ['*'] : permisos),
    es_admin: esAdmin,
    descuento_max_pos_pct: _descuentoMaxPosDesdeGrupo(b, ex.descuento_max_pos_pct),
  });
  return true;
}

export function setUsuarioActivo(id, activo, actor = null) {
  const ex = usuarioRepo.query('u')
    .select('u.*, g.es_admin as es_admin')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .where('u.id', Number(id))
    .get();
  if (!ex) return false;
  const siguiente = activo ? 1 : 0;
  if (Number(ex.activo) === siguiente) return true;
  if (!siguiente) {
    if (actor && Number(actor.id) === Number(id)) {
      throw new Error('No podés deshabilitar tu propio usuario.');
    }
    if (ex.es_admin && ex.activo) {
      const activeAdmins = usuarioRepo.query('u')
        .innerJoin('grupos', 'g', 'g.id', 'u.grupo_id')
        .where('g.es_admin', 1)
        .where('u.activo', 1)
        .count();
      if (activeAdmins <= 1) {
        throw new Error('No se puede desactivar al único Administrador activo.');
      }
    }
  }
  usuarioRepo.update(Number(id), { activo: siguiente });
  if (!siguiente) {
    // Deshabilitar corta las sesiones abiertas del usuario.
    sesionRepo.query().where('usuario_id', Number(id)).delete();
  }
  return true;
}

export function deleteGrupo(id) {
  const ex = grupoRepo.findById(id);
  if (!ex) return;
  if (ex.es_admin && grupoRepo.query().where('es_admin', 1).count() <= 1) {
    throw new Error('No se puede eliminar el único grupo Administrador.');
  }
  grupoRepo.delete(id);
}

export function listUsuarios() {
  const ultimoPorUsuario = new Map();
  try {
    for (const fila of usuariosAccesosRepo.query().where('evento', 'login_ok').orderBy('id', 'DESC').all()) {
      if (fila.usuario_id && !ultimoPorUsuario.has(Number(fila.usuario_id))) {
        ultimoPorUsuario.set(Number(fila.usuario_id), fila.creado_en || '');
      }
    }
  } catch { /* sin auditoría cargada: la lista sigue funcionando */ }
  const empresasPorUsuario = new Map();
  try {
    for (const link of usuarioEmpresaRepo.query().orderBy('id', 'ASC').all()) {
      const arr = empresasPorUsuario.get(Number(link.usuario_id)) || [];
      arr.push(Number(link.empresa_id));
      empresasPorUsuario.set(Number(link.usuario_id), arr);
    }
  } catch { /* sin vínculos cargados: la lista sigue funcionando */ }
  return usuarioRepo.query('u')
    .where('u.username', '<>', 'vagnora.bot')
    .select(
      "u.id, u.username, u.nombre, u.email, u.firma_correo, u.grupo_id, u.contacto_id, u.activo, u.totp_activo, u.created_at, u.updated_at",
      "COALESCE(g.nombre, 'Sin grupo') as grupo_nombre, COALESCE(g.es_admin, FALSE) as es_admin",
      "COALESCE(c.nombre, '') as contacto_nombre, COALESCE(c.tipo_documento, 'DNI') as contacto_tipo_doc, COALESCE(c.cuit, '') as contacto_cuit, COALESCE(c.direccion, '') as contacto_direccion"
    )
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .leftJoin('contactos', 'c', 'c.id', 'u.contacto_id')
    .orderBy('u.id', 'ASC')
    .all()
    .map((u) => ({
      ...u,
      totp_activo: Number(u.totp_activo || 0) === 1,
      ultimo_acceso_en: ultimoPorUsuario.get(Number(u.id)) || '',
      empresa_ids: empresasPorUsuario.get(Number(u.id)) || [],
    }));
}

function resolveOrCreateUsuarioContacto(b, nombre, email, fallbackId = null) {
  if (b.contacto_id !== undefined) {
    const cid = b.contacto_id ? Number(b.contacto_id) : null;
    if (cid && !contactoRepo.findById(cid)) throw new Error('El contacto seleccionado no existe.');
    return cid;
  }
  // Sin contacto elegido, la ficha persona se crea siempre (el flag histórico
  // crear_contacto ya no gobierna: el alta de usuario siempre vincula una
  // persona, con email/documento si están cargados o solo con el nombre).
  if (fallbackId) return fallbackId;
  return findOrCreateContactoPersona({
    nombre: String(b.contacto_nombre || nombre).trim(),
    tipo_documento: String(b.tipo_documento || 'DNI').trim() || 'DNI',
    cuit: String(b.cuit || b.documento || '').trim(),
    direccion: String(b.direccion || '').trim(),
    email: String(email || '').trim(),
  });
}

// Reemplaza los vínculos usuario-empresa (solo usuarios no administradores:
// los administradores ven todas las empresas sin vínculo). La empresa por
// defecto se conserva si sigue seleccionada; si no, la primera de la lista.
function sincronizarEmpresasDeUsuario(userId, empresaIds) {
  if (!Array.isArray(empresaIds)) return;
  const ids = [...new Set(empresaIds.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0))];
  for (const empId of ids) {
    const emp = empresaRepo.findById(empId);
    if (!emp || Number(emp.activa) !== 1) throw new Error(`La empresa ${empId} no existe o está inactiva.`);
  }
  const previos = usuarioEmpresaRepo.query().where('usuario_id', Number(userId)).all();
  const defaultPrevio = previos.find((l) => Number(l.es_default) === 1)?.empresa_id;
  const defaultId = ids.includes(Number(defaultPrevio)) ? Number(defaultPrevio) : (ids[0] ?? null);
  usuarioEmpresaRepo.transaction(() => {
    usuarioEmpresaRepo.query().where('usuario_id', Number(userId)).delete();
    for (const empId of ids) {
      usuarioEmpresaRepo.create({
        usuario_id: Number(userId),
        empresa_id: empId,
        es_default: empId === defaultId ? 1 : 0,
      });
    }
  });
}

// Solo un superadmin asigna empresas: un no-admin con sistema.usuarios no
// puede vincular usuarios (incluido a sí mismo) a empresas que no tenía.
// Sin cambios en el conjunto de vínculos, la edición sigue permitida.
function assertActorPuedeAsignarEmpresas(actor, actuales, nuevas) {
  if (!actor || actor.es_admin || nuevas === undefined) return;
  const setA = new Set((actuales || []).map(Number));
  const setN = new Set((Array.isArray(nuevas) ? nuevas : []).map(Number).filter((v) => Number.isInteger(v) && v > 0));
  const cambia = setA.size !== setN.size || [...setN].some((v) => !setA.has(v));
  if (cambia) {
    const err = new Error('Solo un administrador puede asignar empresas a los usuarios.');
    err.status = 403;
    throw err;
  }
}

export function createUsuario(b, actor = null) {
  if (b.grupo_id) {
    const g = grupoRepo.query().select('es_admin').where('id', Number(b.grupo_id)).get();
    assertActorPuedeOtorgarAdmin(actor, Boolean(g?.es_admin));
  }
  assertActorPuedeAsignarEmpresas(actor, [], b.empresa_ids);
  const uname = String(b.username || '').trim().toLowerCase();
  const nombre = String(b.nombre || '').trim();
  if (!uname || !nombre || !b.password) throw new Error('Usuario, nombre y contraseña obligatorios');
  assertPasswordPolicy(b.password);
  return usuarioRepo.transaction(() => {
    const contactoId = resolveOrCreateUsuarioContacto(b, nombre, b.email, null);
    const nuevoId = usuarioRepo.create({
      username: uname,
      nombre,
      email: (b.email || '').trim(),
      firma_correo: b.firma_correo !== undefined ? sanitizeRichHtml(String(b.firma_correo || '')).slice(0, 5000) : '',
      password_hash: hashPassword(b.password),
      grupo_id: b.grupo_id ? Number(b.grupo_id) : null,
      contacto_id: contactoId,
      activo: b.activo === false ? 0 : 1,
    });
    if (b.empresa_ids !== undefined) sincronizarEmpresasDeUsuario(nuevoId, b.empresa_ids);
    return nuevoId;
  });
}

export function updateUsuario(id, b, actor = null) {
  const ex = usuarioRepo.query('u')
    .select('u.*, COALESCE(g.es_admin, FALSE) as es_admin')
    .leftJoin('grupos', 'g', 'g.id', 'u.grupo_id')
    .where('u.id', id)
    .get();
  if (!ex) return false;
  const nextGrupoId = b.grupo_id !== undefined ? (b.grupo_id ? Number(b.grupo_id) : null) : ex.grupo_id;
  const nextActivo = b.activo !== undefined ? (b.activo ? 1 : 0) : ex.activo;
  const nextIsAdmin = nextGrupoId ? Boolean(grupoRepo.query().select('es_admin').where('id', nextGrupoId).get()?.es_admin) : false;
  assertActorPuedeOtorgarAdmin(actor, nextIsAdmin);
  if (b.empresa_ids !== undefined) {
    const actuales = usuarioEmpresaRepo.query().where('usuario_id', Number(id)).all().map((l) => Number(l.empresa_id));
    assertActorPuedeAsignarEmpresas(actor, actuales, b.empresa_ids);
  }
  if (ex.es_admin && ex.activo && (!nextActivo || !nextIsAdmin)) {
    const activeAdmins = usuarioRepo.query('u')
      .innerJoin('grupos', 'g', 'g.id', 'u.grupo_id')
      .where('g.es_admin', 1)
      .where('u.activo', 1)
      .count();
    if (activeAdmins <= 1) {
      throw new Error('No se puede desactivar o degradar al único Administrador activo.');
    }
  }
  const quiereCambiarPassword = b.password !== undefined && String(b.password || '') !== '';
  if (quiereCambiarPassword) assertPasswordPolicy(b.password);
  const pwHash = quiereCambiarPassword ? hashPassword(b.password) : ex.password_hash;
  const passwordChanged = pwHash !== ex.password_hash;
  const contactoId = resolveOrCreateUsuarioContacto(b, b.nombre !== undefined ? b.nombre.trim() : ex.nombre, b.email !== undefined ? b.email.trim() : ex.email, ex.contacto_id);
  if (b.email !== undefined && String(b.email || '').trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email).trim())) {
    throw new Error('El email cargado no es válido.');
  }
  usuarioRepo.update(id, {
    nombre: b.nombre !== undefined ? b.nombre.trim() : ex.nombre,
    email: b.email !== undefined ? b.email.trim() : ex.email,
    firma_correo: b.firma_correo !== undefined ? sanitizeRichHtml(String(b.firma_correo || '')).slice(0, 5000) : (ex.firma_correo || ''),
    grupo_id: nextGrupoId,
    contacto_id: contactoId,
    activo: nextActivo,
    password_hash: pwHash,
  });
  if (b.empresa_ids !== undefined) sincronizarEmpresasDeUsuario(Number(id), b.empresa_ids);
  // La persona es una sola: lo que se corrige en la ficha de usuario
  // (nombre, email, documento y domicilio) se refleja en el contacto vinculado.
  if (contactoId) {
    const patchContacto = {};
    if (b.nombre !== undefined) patchContacto.nombre = String(b.nombre || '').trim();
    if (b.email !== undefined) patchContacto.email = String(b.email || '').trim();
    if (b.tipo_documento !== undefined) patchContacto.tipo_documento = String(b.tipo_documento || '').trim() || 'DNI';
    const documentoValor = b.cuit !== undefined ? b.cuit : b.documento;
    if (documentoValor !== undefined) patchContacto.cuit = String(documentoValor || '').trim();
    if (b.direccion !== undefined) patchContacto.direccion = String(b.direccion || '').trim();
    if (Object.keys(patchContacto).length) contactoRepo.update(Number(contactoId), patchContacto);
  }
  // Al cambiar la contraseña (o desactivar la cuenta) se cierran las sesiones
  // abiertas y se avisa al usuario por correo, igual que en el recupero.
  if (passwordChanged || nextActivo === 0) {
    sesionRepo.query().where('usuario_id', Number(id)).delete();
    _revocarDispositivosDe(id);
  }
  if (passwordChanged) {
    const emailFinal = b.email !== undefined ? String(b.email || '').trim() : ex.email;
    if (emailFinal) {
      const defaultEmp = listUserEmpresas(Number(id), false)[0];
      const empId = Number(defaultEmp?.id || 1);
      if (isSmtpConfigured(empId)) {
        void (async () => {
          const nombreAfectado = String(b.nombre !== undefined ? b.nombre : ex.nombre || '').trim() || ex.username;
          const enviado = await enviarCorreoDePlantilla({
            nombrePlantilla: 'Contraseña restablecida',
            contactoId: ex.contacto_id || null,
            destinatarioEmail: emailFinal,
            destinatarioNombre: nombreAfectado,
            variables: {},
            user: { id: ex.id, nombre: nombreAfectado, username: ex.username, email: emailFinal },
          }).catch((err) => {
            console.warn(`[SMTP] No se pudo avisar el cambio de contraseña a ${emailFinal}: ${err.message}`);
            return undefined;
          });
          if (!enviado) {
            await sendSmtpMail({
              to: emailFinal,
              subject: 'Tu contraseña fue restablecida · Vagnora ERP',
              text: `Hola ${nombreAfectado},\n\nUn administrador restableció la contraseña de tu usuario ${ex.username} en Vagnora ERP y se cerraron tus sesiones abiertas.\nSi no lo reconocés, contactá a tu administrador de inmediato.\n`,
              html: `<p>Hola <strong>${escHtmlText(nombreAfectado)}</strong>,</p><p>Un administrador restableció la contraseña de tu usuario <strong>${escHtmlText(ex.username)}</strong> en Vagnora ERP y se cerraron tus sesiones abiertas.</p><p>Si no lo reconocés, contactá a tu administrador de inmediato.</p>`,
              empresaId: empId,
            }).catch((err) => console.warn(`[SMTP] No se pudo avisar el cambio de contraseña a ${emailFinal}: ${err.message}`));
          }
        })();
      }
    }
  }
  return true;
}

export function verifyUserPassword(userId, password) {
  const pw = String(password || '');
  if (!userId || !pw) return false;
  const row = usuarioRepo.findById(Number(userId));
  if (!row || !row.activo) return false;
  return verifyPassword(pw, row.password_hash);
}

export class AuthService {
  constructor(deps = {}) {
    this.sesionRepo = deps.sesionRepo || sesionRepo;
    this.usuarioRepo = deps.usuarioRepo || usuarioRepo;
    this.grupoRepo = deps.grupoRepo || grupoRepo;
    this.passwordResetRepo = deps.passwordResetRepo || passwordResetRepo;
  }

  hasPermission(user, perm) {
    return hasPermission(user, perm);
  }

  needsInitialSetup() {
    return this.usuarioRepo.count() === 0;
  }

  listGrupos() {
    return this.grupoRepo.findAll({ orderBy: 'id ASC' });
  }

  createGrupo(b, actor = null) {
    assertActorPuedeOtorgarAdmin(actor, Boolean(b?.es_admin));
    const nombre = String(b?.nombre || '').trim();
    if (!nombre) throw new Error('Nombre de grupo obligatorio');
    return this.grupoRepo.create({
      nombre,
      descripcion: (b.descripcion || '').trim(),
      es_admin: b.es_admin ? 1 : 0,
      permisos_json: JSON.stringify(Array.isArray(b.permisos) ? b.permisos : []),
    });
  }

  login(params) {
    return login(params);
  }
}

export const defaultAuthService = new AuthService();
