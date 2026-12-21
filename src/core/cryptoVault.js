import crypto from 'node:crypto';
import { ENV } from '../config/env.js';

const PREFIX = 'enc:v1:';
const BUFFER_PREFIX = 'VENC1:';

export class CryptoVault {
  constructor({ secret = ENV.SECRET_TOKEN } = {}) {
    this.secret = String(secret || '');
  }

  _deriveKey() {
    const base = this.secret || ENV.SECRET_TOKEN;
    return crypto.createHash('sha256').update(`vanguard-vault:${base}`, 'utf8').digest();
  }

  isEncrypted(value) {
    return typeof value === 'string' && value.startsWith(PREFIX);
  }

  isEncryptedBuffer(stored) {
    return Buffer.isBuffer(stored) && stored.subarray(0, BUFFER_PREFIX.length).toString('utf8') === BUFFER_PREFIX;
  }

  encryptBuffer(buf) {
    const key = this._deriveKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(buf), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.from(`${BUFFER_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`, 'utf8');
  }

  decryptBuffer(stored) {
    if (!this.isEncryptedBuffer(stored)) return stored;
    const texto = stored.subarray(BUFFER_PREFIX.length).toString('utf8');
    const [ivB64, tagB64, dataB64] = texto.split(':');
    const key = this._deriveKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64 || '', 'base64')), decipher.final()]);
  }

  encrypt(plainText) {
    const raw = String(plainText ?? '');
    if (!raw) return '';
    if (this.isEncrypted(raw)) return raw;
    const key = this._deriveKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(storedValue) {
    const raw = String(storedValue ?? '');
    if (!raw) return '';
    if (!this.isEncrypted(raw)) return raw; // Retrocompatible con registros legados en texto plano
    const parts = raw.slice(PREFIX.length).split(':');
    if (parts.length !== 3) {
      throw new Error('Formato de secreto cifrado inválido');
    }
    const [ivB64, tagB64, dataB64] = parts;
    const key = this._deriveKey();
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
}

export const encryptBuffer = (buf) => defaultVault.encryptBuffer(buf);
export const decryptBuffer = (stored) => defaultVault.decryptBuffer(stored);
export const isEncryptedBuffer = (stored) => defaultVault.isEncryptedBuffer(stored);

export const defaultVault = new CryptoVault();
export const encryptSecret = (plainText) => defaultVault.encrypt(plainText);
export const decryptSecret = (storedValue) => defaultVault.decrypt(storedValue);
export const isEncryptedSecret = (value) => defaultVault.isEncrypted(value);
