import crypto from 'node:crypto';

/**
 * Cifrado de backups con AES-256-GCM (node:crypto, sin dependencias).
 * Formato: header "VGNBKP1\0" (8) | salt scrypt (16) | iv (12) | tag (16) | cifrado.
 * La clave sale de scryptSync(secret, salt, 32).
 */

const HEADER = Buffer.from('VGNBKP1\0', 'utf8');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

export function esBackupCifrado(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= HEADER.length && buffer.subarray(0, HEADER.length).equals(HEADER);
}

export function cifrarBufferBackup(buffer, secret) {
  if (!secret) throw new Error('Falta el secreto para cifrar el backup.');
  const plano = Buffer.from(buffer);
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const clave = crypto.scryptSync(String(secret), salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', clave, iv);
  const cifrado = Buffer.concat([cipher.update(plano), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([HEADER, salt, iv, tag, cifrado]);
}

export function descifrarBufferBackup(buffer, secret) {
  if (!secret) throw new Error('Falta el secreto para descifrar el backup.');
  const buf = Buffer.from(buffer);
  if (!esBackupCifrado(buf)) throw new Error('El buffer no es un backup cifrado Vagnora.');
  const salt = buf.subarray(HEADER.length, HEADER.length + SALT_LEN);
  const ivOffset = HEADER.length + SALT_LEN;
  const iv = buf.subarray(ivOffset, ivOffset + IV_LEN);
  const tagOffset = ivOffset + IV_LEN;
  const tag = buf.subarray(tagOffset, tagOffset + TAG_LEN);
  const cifrado = buf.subarray(tagOffset + TAG_LEN);
  const clave = crypto.scryptSync(String(secret), salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', clave, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(cifrado), decipher.final()]);
  } catch {
    throw new Error('No se pudo descifrar el backup: clave incorrecta o contenido alterado.');
  }
}
