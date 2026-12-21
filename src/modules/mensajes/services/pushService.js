import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const deB64u = (str) => Buffer.from(String(str || ''), 'base64url');
const SPKI_PREFIJO_P256 = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');

function clavePublicaDesdeCruda(puntoCrudo) {
  return crypto.createPublicKey({
    key: Buffer.concat([SPKI_PREFIJO_P256, puntoCrudo]),
    format: 'der',
    type: 'spki',
  });
}

function puntoCrudoDe(clavePublica) {
  const der = clavePublica.export({ type: 'spki', format: 'der' });
  return der.subarray(der.length - 65);
}

/**
 * Web Push (VAPID) sin librerías: claves generadas por servidor y guardadas
 * cifradas en la configuración de la empresa; el payload se cifra por
 * suscripción con el esquema aes128gcm de RFC 8291 (ECDH + HKDF).
 */
export class PushService {
  constructor(deps = {}) {
    this.subRepo = deps.subRepo || new BaseRepository({ model: MODELS.push_suscriptores });
    this.cfgRepo = deps.cfgRepo || new BaseRepository({ model: MODELS.empresa_config });
  }

  _filaConfig() {
    try { return this.cfgRepo.query().where('id', 1).get() || null; } catch { return null; }
  }

  _claves() {
    const fila = this._filaConfig();
    if (fila?.vapid_publica && fila?.vapid_privada_enc) {
      const privada = crypto.createPrivateKey({ key: deB64u(decryptSecret(fila.vapid_privada_enc)), format: 'der', type: 'pkcs8' });
      return { publica: String(fila.vapid_publica), privada };
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const publica = b64u(puntoCrudoDe(publicKey));
    const privadaDer = privateKey.export({ type: 'pkcs8', format: 'der' });
    if (fila) this.cfgRepo.update(fila.id, { vapid_publica: publica, vapid_privada_enc: encryptSecret(b64u(privadaDer)) });
    return { publica, privada: privateKey };
  }

  vapidPublica() {
    return { publica: this._claves().publica };
  }

  suscribir(user, sub = {}) {
    const usuarioId = Number(user?.id || 0);
    const endpoint = String(sub?.endpoint || '').trim();
    const p256dh = String(sub?.keys?.p256dh || '').trim();
    const auth = String(sub?.keys?.auth || '').trim();
    if (!usuarioId || !endpoint.startsWith('https://') || !p256dh || !auth) {
      const err = new Error('La suscripción de notificaciones no es válida.');
      err.status = 400;
      throw err;
    }
    const empresaId = Number(getActiveEmpresaId() || user?.empresa_id || 1);
    const previa = this.subRepo.query().where('usuario_id', usuarioId).where('endpoint', endpoint).get();
    if (previa) {
      this.subRepo.update(previa.id, { p256dh, auth, activo: 1 });
      return { ok: true };
    }
    this.subRepo.create({ empresa_id: empresaId, usuario_id: usuarioId, endpoint, p256dh, auth, activo: 1, creado_en: new Date().toISOString() }, user);
    return { ok: true };
  }

  desuscribir(user, endpoint) {
    const usuarioId = Number(user?.id || 0);
    const fila = this.subRepo.query().where('usuario_id', usuarioId).where('endpoint', String(endpoint || '')).get();
    if (fila) this.subRepo.update(fila.id, { activo: 0 }, user);
    return { ok: true };
  }

  _cifrar(payloadTexto, sub) {
    const uaPublica = deB64u(sub.p256dh);
    const authSecret = deB64u(sub.auth);
    const efimera = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const asPublica = puntoCrudoDe(efimera.publicKey);
    const secreto = crypto.diffieHellman({ privateKey: efimera.privateKey, publicKey: clavePublicaDesdeCruda(uaPublica) });
    const salt = crypto.randomBytes(16);
    const infoContexto = Buffer.concat([Buffer.from('WebPush: info\x00'), uaPublica, asPublica]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', secreto, salt, infoContexto, 32));
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm', 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce', 12));
    const cifrador = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const plano = Buffer.concat([Buffer.from(String(payloadTexto), 'utf8'), Buffer.from([2])]);
    const cifrado = Buffer.concat([cifrador.update(plano), cifrador.final(), cifrador.getAuthTag()]);
    const header = Buffer.concat([
      salt,
      Buffer.from([0, 0, 16, 0]),
      Buffer.from([asPublica.length]),
      asPublica,
    ]);
    return Buffer.concat([header, cifrado]);
  }

  _jwt(privateKey, audience) {
    const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const payload = b64u(JSON.stringify({
      aud: audience,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: 'mailto:admin@vagnora.local',
    }));
    const entrada = `${header}.${payload}`;
    const firma = crypto.sign('sha256', Buffer.from(entrada), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return `${entrada}.${b64u(firma)}`;
  }

  async enviarAUsuarios(usuarioIds, payload) {
    const ids = [...new Set((usuarioIds || []).map(Number).filter(Boolean))];
    if (!ids.length) return { enviadas: 0 };
    let claves;
    try { claves = this._claves(); } catch { return { enviadas: 0 }; }
    const subs = this.subRepo.query().whereIn('usuario_id', ids).where('activo', 1).all();
    const texto = JSON.stringify(payload || {});
    let enviadas = 0;
    for (const sub of subs) {
      try {
        const audiencia = new URL(sub.endpoint).origin;
        const jwt = this._jwt(claves.privada, audiencia);
        const cuerpo = this._cifrar(texto, sub);
        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${jwt}`,
            'Crypto-Key': `p256dh=${claves.publica}`,
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: '3600',
            Urgency: 'normal',
          },
          body: cuerpo,
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 404 || res.status === 410) {
          try { this.subRepo.update(sub.id, { activo: 0 }); } catch { /* ya inactiva */ }
        } else if (res.ok || res.status === 201) {
          enviadas += 1;
        }
      } catch { /* una suscripcion muerta no bloquea al resto */ }
    }
    return { enviadas };
  }
}

export const defaultPushService = new PushService();
