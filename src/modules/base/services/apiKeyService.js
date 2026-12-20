import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { runWithEmpresa } from '../../../core/empresaContext.js';
import { ALL_PERMISSIONS, hasPermission } from './authService.js';
import { getClientIp as getClientIpReal } from '../../../middlewares/security.js';

const ALL_PERM_SET = new Set(ALL_PERMISSIONS.map(p => (typeof p === 'string' ? p : p.key)));

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val || ''), 'utf8').digest('hex');
}

// Reutiliza el helper de security.js: X-Forwarded-For solo se honra con
// TRUST_PROXY=true (sin flag, la whitelist no se puede evadir falsificando
// el header).
function getClientIp(req) {
  return String(getClientIpReal(req || {}) || '').replace(/^::ffff:/, '');
}

function parseJsonArray(raw, fallback = []) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export class ApiKeyService {
  constructor({ apiKeyRepo, usuarioRepo } = {}) {
    this.apiKeyRepo = apiKeyRepo || new BaseRepository({ model: MODELS.api_keys });
    this.usuarioRepo = usuarioRepo || new BaseRepository({ model: MODELS.usuarios });
    this._buckets = new Map();
  }

  _sanitizeKey(row) {
    if (!row) return null;
    const { key_hash: _omit, ...rest } = row;
    return {
      ...rest,
      permisos: parseJsonArray(row.permisos_json),
    };
  }

  _validatePermisos(permisos, creatorUser) {
    const list = Array.isArray(permisos) ? permisos.map(p => String(p).trim()).filter(Boolean) : [];
    if (!list.length) throw new Error('Debe seleccionar al menos un permiso para la API Key.');
    for (const p of list) {
      if (p === '*') {
        if (!creatorUser?.es_admin && !hasPermission(creatorUser, '*')) {
          const err = new Error('Solo un administrador puede emitir API Keys con permiso total (*).');
          err.status = 403;
          throw err;
        }
        continue;
      }
      if (!ALL_PERM_SET.has(p)) {
        throw new Error(`Permiso desconocido: ${p}`);
      }
      if (creatorUser && !hasPermission(creatorUser, p)) {
        const err = new Error(`No podés asignar el permiso "${p}" porque tu usuario no lo posee.`);
        err.status = 403;
        throw err;
      }
    }
    return [...new Set(list)];
  }

  _requireAdmin(user) {
    if (!user?.es_admin) {
      const err = new Error('Solo los administradores pueden gestionar API Keys.');
      err.status = 403;
      throw err;
    }
  }

  _resolveUsuarioId(requestedId, creatorUser) {
    if (requestedId !== undefined && requestedId !== null && requestedId !== '') {
      const uid = Number(requestedId);
      if (!Number.isInteger(uid) || uid <= 0) throw new Error('Usuario asociado inválido.');
      const targetUser = this.usuarioRepo.findById(uid);
      if (!targetUser) throw new Error('Usuario asociado no encontrado.');
      if (Number(targetUser.activo) !== 1) throw new Error('El usuario asociado está inactivo.');
      if (creatorUser && !creatorUser.es_admin && Number(creatorUser.id) !== uid) {
        const err = new Error('Solo un administrador puede asignar una API Key a otro usuario.');
        err.status = 403;
        throw err;
      }
      return uid;
    }
    return creatorUser?.id || null;
  }

  listApiKeys() {
    const rows = this.apiKeyRepo.query().orderBy('id', 'DESC').all();
    const userMap = new Map(
      this.usuarioRepo.query().select(['id', 'nombre', 'username', 'activo']).all().map(u => [Number(u.id), u]),
    );
    return rows.map((r) => {
      const u = r.usuario_id ? userMap.get(Number(r.usuario_id)) : null;
      return {
        ...this._sanitizeKey(r),
        usuario_nombre: u?.nombre || null,
        usuario_username: u?.username || null,
      };
    });
  }

  createApiKey(data = {}, user = null) {
    this._requireAdmin(user);
    const nombre = String(data.nombre || '').trim();
    if (!nombre) throw new Error('El nombre de la API Key es obligatorio.');
    const usuarioId = this._resolveUsuarioId(data.usuario_id, user);
    const permisos = this._validatePermisos(data.permisos, user);
    const token = `vg_live_${crypto.randomBytes(24).toString('hex')}`;
    const keyPrefix = token.slice(0, 17);
    const keyHash = sha256Hex(token);
    const rateLimit = Math.min(5000, Math.max(1, Number(data.rate_limit_rpm) || 120));

    const id = this.apiKeyRepo.create({
      nombre,
      key_prefix: keyPrefix,
      key_hash: keyHash,
      permisos_json: JSON.stringify(permisos),
      ip_whitelist: String(data.ip_whitelist || '').trim(),
      rate_limit_rpm: rateLimit,
      expira_at: data.expira_at ? String(data.expira_at).trim() : null,
      activo: data.activo === false || Number(data.activo) === 0 ? 0 : 1,
      usuario_id: usuarioId,
    });
    return {
      id,
      token,
      key_prefix: keyPrefix,
      apiKey: this._sanitizeKey(this.apiKeyRepo.findById(id)),
    };
  }

  updateApiKey(id, data = {}, user = null) {
    this._requireAdmin(user);
    const existing = this.apiKeyRepo.findById(Number(id));
    if (!existing) return false;
    const patch = {};
    if (data.nombre !== undefined) {
      const n = String(data.nombre || '').trim();
      if (!n) throw new Error('El nombre es obligatorio.');
      patch.nombre = n;
    }
    if (data.permisos !== undefined) {
      patch.permisos_json = JSON.stringify(this._validatePermisos(data.permisos, user));
    }
    if (data.usuario_id !== undefined) patch.usuario_id = this._resolveUsuarioId(data.usuario_id, user);
    if (data.ip_whitelist !== undefined) patch.ip_whitelist = String(data.ip_whitelist || '').trim();
    if (data.rate_limit_rpm !== undefined) patch.rate_limit_rpm = Math.min(5000, Math.max(1, Number(data.rate_limit_rpm) || 120));
    if (data.expira_at !== undefined) patch.expira_at = data.expira_at ? String(data.expira_at).trim() : null;
    if (data.activo !== undefined) patch.activo = (data.activo === true || Number(data.activo) === 1) ? 1 : 0;
    return this.apiKeyRepo.update(Number(id), patch);
  }

  rotateApiKey(id, user = null) {
    this._requireAdmin(user);
    const existing = this.apiKeyRepo.findById(Number(id));
    if (!existing) return null;
    const token = `vg_live_${crypto.randomBytes(24).toString('hex')}`;
    const keyPrefix = token.slice(0, 17);
    const keyHash = sha256Hex(token);
    this.apiKeyRepo.update(Number(id), { key_prefix: keyPrefix, key_hash: keyHash });
    return {
      id: Number(id),
      token,
      key_prefix: keyPrefix,
      apiKey: this._sanitizeKey(this.apiKeyRepo.findById(Number(id))),
    };
  }

  deleteApiKey(id, user = null) {
    this._requireAdmin(user);
    return this.apiKeyRepo.delete(Number(id));
  }

  extractTokenFromRequest(req) {
    const auth = String(req?.headers?.authorization || '').trim();
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    return '';
  }

  _checkKeyRateLimit(keyId, rpm) {
    const now = Date.now();
    const windowMs = 60_000;
    let bucket = this._buckets.get(keyId);
    if (!bucket || now - bucket.start >= windowMs) {
      bucket = { start: now, count: 0 };
      this._buckets.set(keyId, bucket);
    }
    bucket.count += 1;
    if (bucket.count > rpm) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.start + windowMs - now) / 1000));
      return { allowed: false, retryAfterSec, limit: rpm, remaining: 0 };
    }
    return { allowed: true, limit: rpm, remaining: Math.max(0, rpm - bucket.count) };
  }

  authenticateRequest(req) {
    const token = this.extractTokenFromRequest(req);
    if (!token || !(token.startsWith('vg_live_') || token.startsWith('vng_live_'))) return null;

    const hash = sha256Hex(token);
    const row = this.apiKeyRepo.query().where('key_hash', hash).get();
    if (!row) return { ok: false, status: 401, error: 'API Key inválida' };

    const a = Buffer.from(String(row.key_hash), 'utf8');
    const b = Buffer.from(hash, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, status: 401, error: 'API Key inválida' };
    }
    if (Number(row.activo) !== 1) {
      return { ok: false, status: 403, error: 'API Key desactivada' };
    }
    if (row.expira_at && new Date(row.expira_at).getTime() < Date.now()) {
      return { ok: false, status: 401, error: 'API Key expirada' };
    }

    const clientIp = getClientIp(req);
    if (row.ip_whitelist) {
      const allowedIps = row.ip_whitelist.split(',').map(s => s.trim()).filter(Boolean);
      if (allowedIps.length && !allowedIps.includes(clientIp)) {
        return { ok: false, status: 403, error: `IP no autorizada (${clientIp || 'desconocida'})` };
      }
    }

    const rl = this._checkKeyRateLimit(row.id, Number(row.rate_limit_rpm) || 120);
    if (!rl.allowed) {
      return {
        ok: false,
        status: 429,
        error: `Rate limit excedido. Reintentá en ${rl.retryAfterSec}s.`,
        headers: {
          'Retry-After': String(rl.retryAfterSec),
          'X-RateLimit-Limit': String(rl.limit ?? (Number(row.rate_limit_rpm) || 120)),
          'X-RateLimit-Remaining': String(rl.remaining ?? 0),
        },
      };
    }

    try {
      runWithEmpresa(Number(row.empresa_id) || 1, () => {
        this.apiKeyRepo.update(row.id, {
          ultimo_uso_at: new Date().toISOString(),
          ultimo_ip: clientIp,
          total_requests: Number(row.total_requests || 0) + 1,
        });
      });
    } catch { /* ignore stats error */ }

    let linkedUser = null;
    if (row.usuario_id) {
      linkedUser = this.usuarioRepo.findById(Number(row.usuario_id));
      if (linkedUser && Number(linkedUser.activo) !== 1) {
        return { ok: false, status: 403, error: 'Usuario asociado a la API Key está desactivado' };
      }
    }

    const permisos = parseJsonArray(row.permisos_json);
    return {
      ok: true,
      user: {
        id: row.usuario_id || 0,
        nombre: linkedUser ? `${linkedUser.nombre} (API: ${row.nombre})` : `API: ${row.nombre}`,
        username: linkedUser?.username || null,
        es_admin: false,
        es_api_key: true,
        api_key_id: row.id,
        empresa_id: Number(row.empresa_id) || 1,
        permisos,
      },
    };
  }
}

export const defaultApiKeyService = new ApiKeyService();
export const listApiKeys = (...args) => defaultApiKeyService.listApiKeys(...args);
export const createApiKey = (...args) => defaultApiKeyService.createApiKey(...args);
export const updateApiKey = (...args) => defaultApiKeyService.updateApiKey(...args);
export const rotateApiKey = (...args) => defaultApiKeyService.rotateApiKey(...args);
export const deleteApiKey = (...args) => defaultApiKeyService.deleteApiKey(...args);
export const authenticateApiKeyRequest = (...args) => defaultApiKeyService.authenticateRequest(...args);
