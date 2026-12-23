import crypto from 'node:crypto';

/**
 * TOTP (RFC 6238) sin dependencias: HMAC-SHA1 + base32 (RFC 4648).
 * Compatible con cualquier app authenticator (Google, Microsoft, Authy…).
 */

const B32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class TotpService {
  /**
   * @param {object} [deps]
   */
  constructor({ cryptoImpl = crypto } = {}) {
    this.crypto = cryptoImpl;
  }

  base32Encode(buffer) {
    const bytes = Buffer.from(buffer || []);
    let out = '';
    let bits = 0;
    let value = 0;
    for (const byte of bytes) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        out += B32_ALPHABET[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) out += B32_ALPHABET[(value << (5 - bits)) & 31];
    return out;
  }

  base32Decode(text) {
    const clean = String(text || '').toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
    const bytes = [];
    let bits = 0;
    let value = 0;
    for (const ch of clean) {
      const idx = B32_ALPHABET.indexOf(ch);
      if (idx < 0) throw new Error('Secreto TOTP inválido');
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        bytes.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    return Buffer.from(bytes);
  }

  generateSecret() {
    return this.base32Encode(crypto.randomBytes(20));
  }

  _hotp(secretBytes, counter) {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter));
    const mac = crypto.createHmac('sha1', secretBytes).update(msg).digest();
    const offset = mac[mac.length - 1] & 0x0f;
    const binary = ((mac[offset] & 0x7f) << 24) | ((mac[offset + 1] & 0xff) << 16) | ((mac[offset + 2] & 0xff) << 8) | (mac[offset + 3] & 0xff);
    return String(binary % 1000000).padStart(6, '0');
  }

  generateCode(secretBase32, atMs = Date.now()) {
    return this._hotp(this.base32Decode(secretBase32), Math.floor(Number(atMs) / 30000));
  }

  /** Devuelve el contador que coincide (con ventana ±`window` pasos) o -1. */
  verifyCode(secretBase32, code, { window = 1, atMs = Date.now() } = {}) {
    const clean = String(code || '').trim().replace(/\s+/g, '');
    if (!/^\d{6}$/.test(clean)) return -1;
    let secretBytes;
    try { secretBytes = this.base32Decode(secretBase32); } catch { return -1; }
    const counter = Math.floor(Number(atMs) / 30000);
    for (let d = -window; d <= window; d++) {
      const candidato = counter + d;
      if (candidato < 0) continue;
      const esperado = this._hotp(secretBytes, candidato);
      const a = Buffer.from(clean, 'utf8');
      const b = Buffer.from(esperado, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return candidato;
    }
    return -1;
  }

  normalizeRecoveryCode(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  hashRecoveryCode(code) {
    return crypto.createHash('sha256').update(this.normalizeRecoveryCode(code), 'utf8').digest('hex');
  }

  generateRecoveryCodes(cantidad = 10) {
    const codes = [];
    for (let i = 0; i < cantidad; i++) {
      let raw = '';
      for (let j = 0; j < 8; j++) raw += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
      codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
    }
    return codes;
  }
}

export const defaultTotpService = new TotpService();

export const base32Encode = (...args) => defaultTotpService.base32Encode(...args);
export const base32Decode = (...args) => defaultTotpService.base32Decode(...args);
export const generateTotpSecret = (...args) => defaultTotpService.generateSecret(...args);
export const generateTotpCode = (...args) => defaultTotpService.generateCode(...args);
export const verifyTotp = (...args) => defaultTotpService.verifyCode(...args);
export const normalizeRecoveryCode = (...args) => defaultTotpService.normalizeRecoveryCode(...args);
export const hashRecoveryCode = (...args) => defaultTotpService.hashRecoveryCode(...args);
export const generateRecoveryCodes = (...args) => defaultTotpService.generateRecoveryCodes(...args);
