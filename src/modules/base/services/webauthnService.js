import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

// WebAuthn / FIDO2 sin dependencias runtime: CBOR mínimo + verificación con
// node:crypto. Solo fmt de atestación 'none' y 'packed' (auto-atestación);
// la clave privada nunca sale del autenticador (passkey/llave física).

export const credRepo = new BaseRepository({ model: MODELS.usuario_credenciales_webauthn });

const BREAK = Symbol('cbor-break');

export function decodeCbor(buf, offset = 0) {
  let pos = offset;
  const readArg = (ai) => {
    if (ai < 24) return ai;
    if (ai === 24) { const v = buf[pos]; pos += 1; return v; }
    if (ai === 25) { const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (ai === 26) { const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (ai === 27) { const v = Number(buf.readBigUInt64BE(pos)); pos += 8; return v; }
    return ai; // 31: longitud indefinida (la maneja cada major type)
  };
  function decodeOne() {
    const ib = buf[pos]; pos += 1;
    const major = ib >> 5;
    const ai = ib & 0x1f;
    if (major === 0) return readArg(ai);
    if (major === 1) return -1 - readArg(ai);
    if (major === 2) {
      if (ai === 31) {
        const partes = [];
        while (true) { if (buf[pos] === 0xff) { pos += 1; break; } partes.push(decodeOne()); }
        return Buffer.concat(partes);
      }
      const len = readArg(ai);
      const v = Buffer.from(buf.subarray(pos, pos + len)); pos += len;
      return v;
    }
    if (major === 3) {
      if (ai === 31) {
        let s = '';
        while (true) { if (buf[pos] === 0xff) { pos += 1; break; } s += decodeOne(); }
        return s;
      }
      const len = readArg(ai);
      const v = buf.subarray(pos, pos + len).toString('utf8'); pos += len;
      return v;
    }
    if (major === 4) {
      const arr = [];
      if (ai === 31) {
        while (true) { if (buf[pos] === 0xff) { pos += 1; break; } arr.push(decodeOne()); }
        return arr;
      }
      const n = readArg(ai);
      for (let i = 0; i < n; i++) arr.push(decodeOne());
      return arr;
    }
    if (major === 5) {
      const map = new Map();
      if (ai === 31) {
        while (true) { if (buf[pos] === 0xff) { pos += 1; break; } const k = decodeOne(); map.set(k, decodeOne()); }
        return map;
      }
      const n = readArg(ai);
      for (let i = 0; i < n; i++) { const k = decodeOne(); map.set(k, decodeOne()); }
      return map;
    }
    if (major === 6) { readArg(ai); return decodeOne(); }
    // major 7: simples y flotantes
    if (ai === 20) return false;
    if (ai === 21) return true;
    if (ai === 22) return null;
    if (ai === 23) return undefined;
    if (ai === 25) { const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (ai === 26) { const v = buf.readFloatBE(pos); pos += 4; return v; }
    if (ai === 27) { const v = buf.readDoubleBE(pos); pos += 8; return v; }
    if (ai === 31) return BREAK;
    return undefined;
  }
  const value = decodeOne();
  return [value, pos];
}

export function b64urlToBuffer(texto) {
  return Buffer.from(String(texto || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}
export function bufferToB64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

const HASH_POR_ALG = { '-7': 'sha256', '-35': 'sha384', '-36': 'sha512', '-257': 'sha256', '-258': 'sha384', '-259': 'sha512' };

function claveDesdeCOSE(cose) {
  if (!(cose instanceof Map)) throw new Error('Clave pública COSE inválida.');
  const kty = cose.get(1);
  const alg = Number(cose.get(3)) || -7;
  let jwk = null;
  if (kty === 2) {
    const crv = cose.get(-1);
    const crvName = { 1: 'P-256', 2: 'P-384', 3: 'P-521' }[crv];
    if (!crvName || !cose.get(-2) || !cose.get(-3)) throw new Error('Clave EC2 incompleta.');
    jwk = { kty: 'EC', crv: crvName, x: bufferToB64url(cose.get(-2)), y: bufferToB64url(cose.get(-3)) };
  } else if (kty === 3) {
    if (!cose.get(-1) || !cose.get(-2)) throw new Error('Clave RSA incompleta.');
    jwk = { kty: 'RSA', n: bufferToB64url(cose.get(-1)), e: bufferToB64url(cose.get(-2)) };
  } else if (kty === 1) {
    if (!cose.get(-2)) throw new Error('Clave OKP incompleta.');
    jwk = { kty: 'OKP', crv: 'Ed25519', x: bufferToB64url(cose.get(-2)) };
  } else {
    throw new Error('Tipo de clave del autenticador no soportado.');
  }
  return { keyObject: crypto.createPublicKey({ key: jwk, format: 'jwk' }), alg };
}

function verificarFirmaWebauthn(alg, keyObject, data, firma) {
  const algNum = Number(alg);
  if (algNum === -8) return crypto.verify(null, data, keyObject, firma);
  const hash = HASH_POR_ALG[String(algNum)];
  if (!hash) throw new Error('Algoritmo de firma no soportado por el autenticador.');
  return crypto.verify(hash, data, keyObject, firma);
}

export function rpYOrigenDesdeReq(req) {
  const headers = req?.headers || {};
  const host = String(headers.host || 'localhost').split(',')[0].trim();
  const protoHead = String(headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = protoHead || (host.startsWith('localhost') || host.startsWith('127.') || host.startsWith('[::1]') ? 'http' : 'https');
  return { rpId: host.split(':')[0], origin: `${proto}://${host}` };
}

// ── Desafíos efímeros (mismo criterio que los del TOTP) ─────────────────────
const desafios = new Map();
const DESAFIO_TTL_MS = 5 * 60 * 1000;
const DESAFIO_MAX_INTENTOS = 5;

function crearDesafio({ usuarioId = null, purpose, rpId, origin }) {
  const ahora = Date.now();
  for (const [id, ch] of desafios) if (ch.exp <= ahora) desafios.delete(id);
  const id = crypto.randomBytes(24).toString('hex');
  const challengeBuf = crypto.randomBytes(32);
  desafios.set(id, { usuarioId: usuarioId ? Number(usuarioId) : null, purpose, rpId, origin, challengeBuf, exp: ahora + DESAFIO_TTL_MS, intentos: DESAFIO_MAX_INTENTOS });
  return { challengeId: id, challengeBuf };
}

function tomarDesafio(id) {
  const ch = desafios.get(String(id || ''));
  if (!ch) return null;
  if (ch.exp <= Date.now()) { desafios.delete(String(id)); return null; }
  return ch;
}

function fallarDesafio(id) {
  const ch = desafios.get(String(id || ''));
  if (!ch) return;
  ch.intentos -= 1;
  if (ch.intentos <= 0) desafios.delete(String(id));
}

const errorWa = (mensaje) => { const e = new Error(mensaje); e.status = 401; return e; };

function verificarClientData(clientDataBuf, tipoEsperado, ch) {
  let cd = null;
  try { cd = JSON.parse(Buffer.from(clientDataBuf).toString('utf8')); } catch { throw errorWa('clientDataJSON inválido.'); }
  if (cd?.type !== tipoEsperado) throw errorWa('Tipo de ceremonia WebAuthn incorrecto.');
  let chal = null;
  try { chal = b64urlToBuffer(cd.challenge || ''); } catch { chal = null; }
  if (!chal || chal.length !== ch.challengeBuf.length || !crypto.timingSafeEqual(chal, ch.challengeBuf)) {
    throw errorWa('Desafío WebAuthn inválido o vencido. Volvé a intentarlo.');
  }
  if (cd.origin !== ch.origin) throw errorWa('El origen WebAuthn no coincide con este sitio.');
  if (cd.crossOrigin === true) throw errorWa('Ceremonia cross-origin no permitida.');
  return cd;
}

function parsearAuthData(buf) {
  const b = Buffer.from(buf || []);
  if (b.length < 37) throw errorWa('authenticatorData truncado.');
  return {
    rpIdHash: b.subarray(0, 32),
    flags: b[32],
    signCount: b.readUInt32BE(33),
    resto: b.subarray(37),
  };
}

function verificarRpYFlags(authData, ch, { requireUV = false } = {}) {
  const rpHash = crypto.createHash('sha256').update(String(ch.rpId), 'utf8').digest();
  if (!crypto.timingSafeEqual(Buffer.from(authData.rpIdHash), rpHash)) throw errorWa('El RP-ID del autenticador no coincide con este sitio.');
  if (!(authData.flags & 0x01)) throw errorWa('La llave no confirmó presencia del usuario (UP).');
  if (requireUV && !(authData.flags & 0x04)) throw errorWa('La llave no verificó identidad (PIN/huella).');
}

// ── Credenciales ─────────────────────────────────────────────────────────────
function safeParseArr(txt) {
  try { const v = JSON.parse(txt || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

export class WebauthnService {
  constructor(deps = {}) {
    this.credRepo = deps.credRepo || credRepo;
  }

  contarCredencialesUsuario(usuarioId) {
  if (!usuarioId) return 0;
  try { return this.credRepo.query().where('usuario_id', Number(usuarioId)).where('activo', 1).count(); } catch { return 0; }
}

  listarCredenciales(usuarioId) {
  if (!usuarioId) return [];
  return this.credRepo.query().where('usuario_id', Number(usuarioId)).where('activo', 1).orderBy('id', 'ASC').all()
    .map((c) => ({
      id: c.id,
      nombre: c.nombre || '',
      transports: safeParseArr(c.transports_json),
      ultimo_uso_en: c.ultimo_uso_en || '',
      creado_en: c.created_at || '',
      algoritmo: Number(c.algoritmo || -7),
    }));
}

  revocarCredencial(usuarioId, id) {
  const row = this.credRepo.query().where('id', Number(id)).where('usuario_id', Number(usuarioId)).get();
  if (!row) return false;
  this.credRepo.update(Number(row.id), { activo: 0 });
  return true;
}

// ── Registro ─────────────────────────────────────────────────────────────────
  opcionesRegistroWebauthn(user, req) {
  const { rpId, origin } = rpYOrigenDesdeReq(req);
  const { challengeId, challengeBuf } = crearDesafio({ usuarioId: Number(user.id), purpose: 'register', rpId, origin });
  const existentes = this.listarCredenciales(user.id);
  // credential_id queda en la DB como base64url; para WebAuthn va como bytes.
  const crudos = this.credRepo.query().where('usuario_id', Number(user.id)).where('activo', 1).all();
  return {
    challengeId,
    options: {
      challenge: bufferToB64url(challengeBuf),
      rp: { id: rpId, name: 'Vagnora ERP' },
      user: {
        id: bufferToB64url(Buffer.from(String(user.username || ''), 'utf8')),
        name: String(user.username || ''),
        displayName: String(user.nombre || user.username || ''),
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
        { type: 'public-key', alg: -8 },
        { type: 'public-key', alg: -35 },
      ],
      timeout: 60000,
      attestation: 'none',
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred', requireResidentKey: false },
      excludeCredentials: crudos.map((c) => ({ type: 'public-key', id: c.credential_id, transports: safeParseArr(c.transports_json) })),
    },
    existentesCount: existentes.length,
  };
}

  verificarRegistroWebauthn(user, { challengeId, credential, nombre = '' } = {}, req = null) {
  const ch = tomarDesafio(challengeId);
  if (!ch || ch.purpose !== 'register' || Number(ch.usuarioId) !== Number(user?.id)) {
    throw errorWa('Desafío de registro inválido o vencido. Volvé a registrar la llave.');
  }
  try {
    const resp = credential?.response || {};
    const clientDataBuf = b64urlToBuffer(resp.clientDataJSON || '');
    verificarClientData(clientDataBuf, 'webauthn.create', ch);
    let attObj = null;
    try { [attObj] = decodeCbor(b64urlToBuffer(resp.attestationObject || '')); } catch { throw errorWa('attestationObject inválido.'); }
    if (!(attObj instanceof Map)) throw errorWa('attestationObject inválido.');
    const fmt = String(attObj.get('fmt') || '');
    const authDataBuf = Buffer.from(attObj.get('authData') || []);
    const authData = parsearAuthData(authDataBuf);
    verificarRpYFlags(authData, ch, { requireUV: true });
    if (!(authData.flags & 0x40)) throw errorWa('La respuesta no trae datos de la credencial (AT).');
    const resto = Buffer.from(authData.resto);
    if (resto.length < 18) throw errorWa('attestedCredentialData truncado.');
    const credIdLen = resto.readUInt16BE(16);
    const credId = resto.subarray(18, 18 + credIdLen);
    const [cose] = decodeCbor(resto, 18 + credIdLen);
    const { keyObject, alg } = claveDesdeCOSE(cose);
    const credIdB64 = bufferToB64url(credId);
    const idDeclarado = credential?.id || credential?.rawId || '';
    if (idDeclarado && idDeclarado !== credIdB64) throw errorWa('El ID de credencial no coincide con la atestación.');
    if (fmt === 'packed') {
      const attStmt = attObj.get('attStmt');
      if (attStmt instanceof Map && attStmt.has('x5c')) throw errorWa('Atestación con cadena de certificados no soportada; usá un autenticador con atestación none o auto-atestada.');
      const signed = Buffer.concat([authDataBuf, crypto.createHash('sha256').update(clientDataBuf).digest()]);
      const sig = attStmt instanceof Map ? attStmt.get('sig') : null;
      if (!sig || !verificarFirmaWebauthn(alg, keyObject, signed, Buffer.from(sig))) {
        throw errorWa('La auto-atestación (packed) no verificó.');
      }
    } else if (fmt !== 'none') {
      throw errorWa(`Formato de atestación no soportado (${fmt || 'vacío'}); probá con otro autenticador o passkey del sistema operativo.`);
    }
    if (this.credRepo.query().where('credential_id', credIdB64).get()) {
      throw errorWa('Esta llave ya está registrada en una cuenta.');
    }
    const spki = keyObject.export({ type: 'spki', format: 'der' }).toString('base64');
    const id = this.credRepo.create({
      usuario_id: Number(user.id),
      credential_id: credIdB64,
      clave_publica_spki: spki,
      algoritmo: alg,
      sign_count: authData.signCount || 0,
      nombre: String(nombre || '').trim().slice(0, 80),
      transports_json: JSON.stringify(Array.isArray(credential?.transports) ? credential.transports : []),
      activo: 1,
      ultimo_uso_en: new Date().toISOString(),
    });
    desafios.delete(String(challengeId));
    return { id, credential_id: credIdB64, algoritmo: alg };
  } catch (e) {
    fallarDesafio(challengeId);
    throw e;
  }
}

// ── Login (segundo factor tras contraseña, o passwordless) ──────────────────
  crearDesafioLoginWebauthn(usuarioId, req) {
  const { rpId, origin } = rpYOrigenDesdeReq(req);
  const { challengeId } = crearDesafio({ usuarioId, purpose: 'login-2fa', rpId, origin });
  return { challengeId, disponible: contarCredencialesUsuario(usuarioId) > 0 };
}

  opcionesLoginWebauthn({ challengeId = null, req } = {}) {
  const { rpId, origin } = rpYOrigenDesdeReq(req);
  let usuarioId = null;
  let purpose = 'login-passkey';
  if (challengeId) {
    const previo = tomarDesafio(challengeId);
    if (!previo || previo.purpose !== 'login-2fa') throw errorWa('Desafío de login inválido o vencido. Volvé a iniciar sesión.');
    usuarioId = previo.usuarioId;
    purpose = 'login-2fa';
    desafios.delete(String(challengeId));
  }
  const nuevo = crearDesafio({ usuarioId, purpose, rpId, origin });
  const crudos = usuarioId
    ? this.credRepo.query().where('usuario_id', Number(usuarioId)).where('activo', 1).all()
    : [];
  return {
    challengeId: nuevo.challengeId,
    options: {
      challenge: bufferToB64url(nuevo.challengeBuf),
      rpId,
      timeout: 60000,
      userVerification: purpose === 'login-passkey' ? 'required' : 'preferred',
      allowCredentials: crudos.map((c) => ({ type: 'public-key', id: c.credential_id, transports: safeParseArr(c.transports_json) })),
    },
  };
}

  verificarAssertionWebauthn({ challengeId, assertion, purpose, requireUV = false } = {}) {
  const ch = tomarDesafio(challengeId);
  if (!ch || (purpose && ch.purpose !== purpose)) throw errorWa('Desafío WebAuthn inválido o vencido. Volvé a intentarlo.');
  try {
    const credIdB64 = String(assertion?.id || assertion?.rawId || '');
    const row = credIdB64 ? this.credRepo.query().where('credential_id', credIdB64).where('activo', 1).get() : null;
    if (!row) throw errorWa('Credencial no reconocida.');
    if (ch.usuarioId && Number(row.usuario_id) !== Number(ch.usuarioId)) throw errorWa('La credencial no pertenece al usuario que inició sesión.');
    const resp = assertion?.response || {};
    const clientDataBuf = b64urlToBuffer(resp.clientDataJSON || '');
    verificarClientData(clientDataBuf, 'webauthn.get', ch);
    const authDataBuf = Buffer.from(b64urlToBuffer(resp.authenticatorData || ''));
    const authData = parsearAuthData(authDataBuf);
    verificarRpYFlags(authData, ch, { requireUV });
    const keyObject = crypto.createPublicKey({ key: Buffer.from(String(row.clave_publica_spki || ''), 'base64'), format: 'der', type: 'spki' });
    const signed = Buffer.concat([authDataBuf, crypto.createHash('sha256').update(clientDataBuf).digest()]);
    if (!verificarFirmaWebauthn(Number(row.algoritmo || -7), keyObject, signed, b64urlToBuffer(resp.signature || ''))) {
      throw errorWa('La firma de la llave no verificó.');
    }
    const previo = Number(row.sign_count || 0);
    if ((previo > 0 || authData.signCount > 0) && authData.signCount <= previo) {
      throw errorWa('El contador de firma no avanzó (posible clonación de la llave).');
    }
    this.credRepo.update(Number(row.id), { sign_count: authData.signCount || 0, ultimo_uso_en: new Date().toISOString() });
    desafios.delete(String(challengeId));
    return { usuarioId: Number(row.usuario_id), credencialId: Number(row.id), challengeHex: ch.challengeBuf.toString('hex') };
  } catch (e) {
    fallarDesafio(challengeId);
    throw e;
  }
  }

  credencialesParaPermitir(usuarioId) {
    if (!usuarioId) return [];
    return this.credRepo.query().where('usuario_id', Number(usuarioId)).where('activo', 1).all()
      .map((c) => ({ id: c.credential_id, transports: safeParseArr(c.transports_json) }));
  }

  // Desafío de firma: el challenge ES el hash del payload a firmar, así la
  // assertion queda criptográficamente ligada al documento exacto.
  crearDesafioFirma({ usuarioId, payloadHashHex, req }) {
    const { rpId, origin } = rpYOrigenDesdeReq(req);
    const challengeBuf = Buffer.from(String(payloadHashHex || ''), 'hex');
    if (challengeBuf.length !== 32) throw new Error('payloadHashHex debe ser un SHA-256 hex (64 caracteres).');
    const id = crypto.randomBytes(24).toString('hex');
    desafios.set(id, { usuarioId: Number(usuarioId), purpose: 'sign', rpId, origin, challengeBuf, exp: Date.now() + DESAFIO_TTL_MS, intentos: DESAFIO_MAX_INTENTOS });
    return { challengeId: id, challengeBuf, rpId, origin };
  }

  // Re-verifica una assertion ya registrada (para auditoría de sellos):
  // devuelve true solo si la firma valida con la clave pública de la credencial.
  verificarFirmaDeCredencial(credencialId, { authenticatorData = '', clientDataJSON = '', signature = '' } = {}) {
    try {
      const row = this.credRepo.findById(Number(credencialId));
      if (!row) return false;
      const keyObject = crypto.createPublicKey({ key: Buffer.from(String(row.clave_publica_spki || ''), 'base64'), format: 'der', type: 'spki' });
      const signed = Buffer.concat([
        b64urlToBuffer(authenticatorData),
        crypto.createHash('sha256').update(b64urlToBuffer(clientDataJSON)).digest(),
      ]);
      return verificarFirmaWebauthn(Number(row.algoritmo || -7), keyObject, signed, b64urlToBuffer(signature));
    } catch { return false; }
  }
}

export const defaultWebauthnService = new WebauthnService();

export const contarCredencialesUsuario = (...args) => defaultWebauthnService.contarCredencialesUsuario(...args);
export const listarCredenciales = (...args) => defaultWebauthnService.listarCredenciales(...args);
export const revocarCredencial = (...args) => defaultWebauthnService.revocarCredencial(...args);
export const opcionesRegistroWebauthn = (...args) => defaultWebauthnService.opcionesRegistroWebauthn(...args);
export const verificarRegistroWebauthn = (...args) => defaultWebauthnService.verificarRegistroWebauthn(...args);
export const crearDesafioLoginWebauthn = (...args) => defaultWebauthnService.crearDesafioLoginWebauthn(...args);
export const opcionesLoginWebauthn = (...args) => defaultWebauthnService.opcionesLoginWebauthn(...args);
export const verificarAssertionWebauthn = (...args) => defaultWebauthnService.verificarAssertionWebauthn(...args);
export const crearDesafioFirma = (...args) => defaultWebauthnService.crearDesafioFirma(...args);
export const credencialesParaPermitir = (...args) => defaultWebauthnService.credencialesParaPermitir(...args);
export const verificarFirmaDeCredencial = (...args) => defaultWebauthnService.verificarFirmaDeCredencial(...args);
