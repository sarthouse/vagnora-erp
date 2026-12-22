import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ENV } from '../../../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_IMAGES_DIR = ENV.UPLOADS_DIR ? path.join(ENV.UPLOADS_DIR, 'imagenes') : path.join(__dirname, '..', '..', '..', 'uploads', 'imagenes');

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const ALLOWED_MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function hasValidMagicBytes(buf, mimeType) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mimeType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  }
  if (mimeType === 'image/webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export class UploadService {
  constructor({ imagesDir = UPLOADS_IMAGES_DIR, maxBytes = MAX_IMAGE_BYTES } = {}) {
    this.imagesDir = imagesDir;
    this.maxBytes = maxBytes;
  }

  saveUploadedImage({ buffer = null, mimeType = '', dataUrl = '', maxBytes = null } = {}) {
    let finalMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    let finalBuf = buffer;

    if (!finalBuf && dataUrl) {
      const match = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
      if (!match) {
        const err = new Error('Formato de imagen inválido. Solo se permiten PNG, JPEG o WebP.');
        err.status = 400;
        throw err;
      }
      finalMime = match[1].toLowerCase();
      finalBuf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    }

    const ext = ALLOWED_MIME_EXT[finalMime];
    if (!ext) {
      const err = new Error('Tipo MIME no permitido. Solo se aceptan image/png, image/jpeg o image/webp.');
      err.status = 400;
      throw err;
    }
    if (!Buffer.isBuffer(finalBuf) || finalBuf.length === 0) {
      const err = new Error('El archivo de imagen está vacío.');
      err.status = 400;
      throw err;
    }
    const limiteImagen = maxBytes && Number(maxBytes) > 0 ? Number(maxBytes) : this.maxBytes;
    if (finalBuf.length > limiteImagen) {
      const err = new Error(`La imagen supera el tamaño máximo permitido de ${Math.round(limiteImagen / (1024 * 1024))} MB.`);
      err.status = 400;
      throw err;
    }
    if (!hasValidMagicBytes(finalBuf, finalMime)) {
      const err = new Error('El contenido del archivo no corresponde a una imagen PNG, JPEG o WebP válida.');
      err.status = 400;
      throw err;
    }

    fs.mkdirSync(this.imagesDir, { recursive: true });
    const safeName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
    const fullPath = path.join(this.imagesDir, safeName);
    fs.writeFileSync(fullPath, finalBuf);

    return { url: `/uploads/imagenes/${safeName}` };
  }
}

const defaultUploadService = new UploadService();
export const saveUploadedImage = (opts) => defaultUploadService.saveUploadedImage(opts);
