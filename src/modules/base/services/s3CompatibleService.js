import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ENV } from '../../../config/env.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { construirUrlS3, signSigV4 } from '../../../core/s3SigV4.js';
import { cifrarBufferBackup } from '../../../core/backupCrypto.js';
import { createLogger } from '../../../core/logger.js';
import { domainBus } from '../../../core/eventBus.js';

const log = createLogger('backups-s3');
const ESTILOS_URL = ['path', 'virtual'];

function cifrarCredencial(valor) {
  const v = String(valor || '').trim();
  if (!v || v.startsWith('enc:v1:')) return v;
  return encryptSecret(v);
}

function parsearListadoXml(xml) {
  const objetos = [];
  for (const match of String(xml || '').matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const bloque = match[1];
    const key = bloque.match(/<Key>([\s\S]*?)<\/Key>/)?.[1];
    const lastModified = bloque.match(/<LastModified>([\s\S]*?)<\/LastModified>/)?.[1] || '';
    const size = bloque.match(/<Size>(\d+)<\/Size>/)?.[1] || '0';
    if (key) objetos.push({ key: key.replace(/&amp;/g, '&'), lastModified, size: Number(size) });
  }
  return objetos.sort((a, b) => String(b.lastModified).localeCompare(String(a.lastModified)));
}

export class S3CompatibleService {
  constructor(deps = {}) {
    this.configRepo = deps.configRepo || new BaseRepository({ model: MODELS.s3_config });
    this.registroRepo = deps.registroRepo || new BaseRepository({ model: MODELS.backup_registros });
    this.fetchFn = deps.fetchFn || ((...args) => globalThis.fetch(...args));
  }

  _filaConfig() {
    return this.configRepo.query().orderBy('id', 'ASC').get() || null;
  }

  _credencialesDe(cfg) {
    return {
      accessKeyId: decryptSecret(cfg.access_key_id_enc || ''),
      secretAccessKey: decryptSecret(cfg.secret_access_key_enc || ''),
    };
  }

  _validarCfg(cfg) {
    if (!cfg?.endpoint || !cfg?.bucket) throw new Error('Falta configurar endpoint y bucket S3.');
    const { accessKeyId, secretAccessKey } = this._credencialesDe(cfg);
    if (!accessKeyId || !secretAccessKey) throw new Error('Faltan las credenciales S3 (access key / secret key).');
    return { accessKeyId, secretAccessKey };
  }

  getConfig() {
    const row = this._filaConfig();
    if (!row) {
      return {
        activo: 0, endpoint: '', region: 'us-east-1', bucket: '', prefix: '', url_style: 'virtual',
        access_key_id: '', secret_access_key: '', has_access_key: false, has_secret_key: false,
        cifrar_backup: 1, frecuencia_backup: 'diario', retencion_cantidad: 7, ultimo_backup_en: '', configurado: false,
      };
    }
    return {
      ...row,
      access_key_id_enc: undefined,
      secret_access_key_enc: undefined,
      access_key_id: row.access_key_id_enc ? '••••••••' : '',
      secret_access_key: row.secret_access_key_enc ? '••••••••' : '',
      has_access_key: Boolean(row.access_key_id_enc),
      has_secret_key: Boolean(row.secret_access_key_enc),
      configurado: Boolean(row.endpoint && row.bucket && row.access_key_id_enc && row.secret_access_key_enc),
    };
  }

  saveConfig(b = {}, user = null) {
    const actual = this._filaConfig();
    const patch = {};
    if (b.activo !== undefined) patch.activo = b.activo ? 1 : 0;
    if (b.endpoint !== undefined) patch.endpoint = String(b.endpoint || '').trim().replace(/\/+$/, '');
    if (b.region !== undefined) patch.region = String(b.region || 'us-east-1').trim() || 'us-east-1';
    if (b.bucket !== undefined) patch.bucket = String(b.bucket || '').trim();
    if (b.prefix !== undefined) patch.prefix = String(b.prefix || '').trim().replace(/^\/+/, '');
    if (b.url_style !== undefined) {
      if (!ESTILOS_URL.includes(b.url_style)) throw new Error('El estilo de URL S3 debe ser path o virtual.');
      patch.url_style = b.url_style;
    }
    if (b.access_key_id !== undefined && b.access_key_id && !String(b.access_key_id).includes('••')) {
      patch.access_key_id_enc = cifrarCredencial(b.access_key_id);
    }
    if (b.secret_access_key !== undefined && b.secret_access_key && !String(b.secret_access_key).includes('••')) {
      patch.secret_access_key_enc = cifrarCredencial(b.secret_access_key);
    }
    if (b.cifrar_backup !== undefined) patch.cifrar_backup = b.cifrar_backup ? 1 : 0;
    if (b.frecuencia_backup !== undefined) {
      const frec = String(b.frecuencia_backup || 'diario');
      if (!['manual', 'diario', 'semanal'].includes(frec)) throw new Error('La frecuencia de backup S3 debe ser manual, diario o semanal.');
      patch.frecuencia_backup = frec;
    }
    if (b.retencion_cantidad !== undefined) {
      patch.retencion_cantidad = Math.min(365, Math.max(1, Math.trunc(Number(b.retencion_cantidad) || 7)));
    }
    const ahora = new Date().toISOString();
    if (actual) this.configRepo.update(actual.id, patch, user);
    else this.configRepo.create({ activo: 0, region: 'us-east-1', url_style: 'virtual', cifrar_backup: 1, frecuencia_backup: 'diario', retencion_cantidad: 7, creado_en: ahora, ...patch }, user);
    return this.getConfig();
  }

  _urlBase(cfg, key = '', query = '') {
    const url = construirUrlS3({ endpoint: cfg.endpoint, bucket: cfg.bucket, key, urlStyle: cfg.url_style || 'virtual' });
    return query ? `${url}?${query}` : url;
  }

  async _fetchFirmado(cfg, { method = 'GET', key = '', query = '', body = null, contentType = null } = {}) {
    const { accessKeyId, secretAccessKey } = this._validarCfg(cfg);
    const url = this._urlBase(cfg, key, query);
    const headers = signSigV4({
      method, url, body,
      region: cfg.region || 'us-east-1',
      accessKeyId, secretAccessKey,
      headers: contentType ? { 'content-type': contentType } : {},
    });
    return this.fetchFn(url, {
      method,
      headers,
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(30000),
    });
  }

  async putObject(cfg, key, buffer, contentType = 'application/octet-stream') {
    const res = await this._fetchFirmado(cfg, { method: 'PUT', key, body: buffer, contentType });
    if (!res.ok) throw new Error(`La subida S3 falló (${res.status})`);
    return { key };
  }

  async listObjectsV2(cfg, prefix = '') {
    const params = new URLSearchParams({ 'list-type': '2', ...(prefix ? { prefix } : {}) });
    const res = await this._fetchFirmado(cfg, { method: 'GET', query: params.toString() });
    const texto = await res.text().catch(() => '');
    if (!res.ok) throw new Error(`El listado S3 falló (${res.status}): ${texto.slice(0, 200)}`);
    return parsearListadoXml(texto);
  }

  async getObject(cfg, key) {
    const res = await this._fetchFirmado(cfg, { method: 'GET', key });
    if (!res.ok) throw new Error(`La descarga S3 falló (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async descargarBackup(key) {
    const cfg = this._filaConfig();
    if (!cfg) throw new Error('Almacenamiento S3 no configurado.');
    return this.getObject(cfg, key);
  }

  async deleteObject(cfg, key) {
    const res = await this._fetchFirmado(cfg, { method: 'DELETE', key });
    if (!res.ok) throw new Error(`El borrado S3 falló (${res.status})`);
    return true;
  }

  async probarConexion(cfgOpciones = null) {
    const cfg = cfgOpciones ? { ...this._filaConfig(), ...cfgOpciones } : this._filaConfig();
    if (!cfg) throw new Error('Almacenamiento S3 no configurado.');
    const params = new URLSearchParams({ 'list-type': '2', 'max-keys': '1' });
    const { accessKeyId, secretAccessKey } = this._validarCfg(cfg);
    const url = this._urlBase(cfg, '', params.toString());
    const headers = signSigV4({ method: 'GET', url, region: cfg.region || 'us-east-1', accessKeyId, secretAccessKey });
    const res = await this.fetchFn(url, { method: 'GET', headers, signal: AbortSignal.timeout(30000) });
    if (res.ok) return { ok: true };
    const texto = await res.text().catch(() => '');
    throw new Error(`La conexión S3 falló (${res.status}): ${texto.slice(0, 200)}`);
  }

  async _retencionRemota(cfg) {
    const retencion = Math.max(1, Math.trunc(Number(cfg.retencion_cantidad) || 7));
    const objetos = await this.listObjectsV2(cfg, cfg.prefix || '');
    const propios = objetos.filter((o) => o.key.endsWith('.zip') || o.key.endsWith('.zip.enc'));
    for (const viejo of propios.slice(retencion)) {
      try { await this.deleteObject(cfg, viejo.key); } catch { /* best effort */ }
    }
  }

  esConfigActivo() {
    const cfg = this._filaConfig();
    return Boolean(cfg && Number(cfg.activo) === 1 && cfg.endpoint && cfg.bucket && cfg.access_key_id_enc && cfg.secret_access_key_enc);
  }

  /**
   * Sube el backup ya generado a S3 (cifrado si la config lo pide) y lo
   * registra. Si el registro ya quedó en google_drive, crea su propia fila
   * s3 para no perder la referencia de Drive.
   */
  async subirBackupParaRegistro(registro, buffer, { user = null } = {}) {
    const cfg = this._filaConfig();
    if (!cfg || Number(cfg.activo) !== 1 || !cfg.endpoint || !cfg.bucket || !cfg.access_key_id_enc || !cfg.secret_access_key_enc) {
      return registro;
    }
    let destinoRegistro = registro;
    try {
      const cifrar = Number(cfg.cifrar_backup ?? 1) === 1;
      const payload = cifrar ? cifrarBufferBackup(buffer, ENV.SECRET_TOKEN) : buffer;
      const nombreArchivo = cifrar && !registro.archivo_nombre.endsWith('.enc')
        ? `${registro.archivo_nombre}.enc`
        : registro.archivo_nombre;
      const prefijo = String(cfg.prefix || '').trim().replace(/\/+$/, '');
      const key = prefijo ? `${prefijo}/${nombreArchivo}` : nombreArchivo;
      await this.putObject(cfg, key, payload, cifrar ? 'application/octet-stream' : 'application/zip');

      if (registro.destino === 'google_drive') {
        const id = this.registroRepo.create({
          base_nombre: registro.base_nombre,
          archivo_nombre: nombreArchivo,
          tamano_bytes: payload.length,
          destino: 's3',
          drive_file_id: key,
          estado: 'ok',
          error_detalle: '',
          creado_en: new Date().toISOString(),
        }, user);
        destinoRegistro = this.registroRepo.findById(id);
      } else {
        this.registroRepo.update(registro.id, {
          destino: 's3', drive_file_id: key, archivo_nombre: nombreArchivo, tamano_bytes: payload.length, error_detalle: '',
        }, user);
        destinoRegistro = this.registroRepo.findById(registro.id);
      }
      this.configRepo.update(cfg.id, { ultimo_backup_en: new Date().toISOString() }, user);
      try { await this._retencionRemota(this._filaConfig()); } catch { /* best effort */ }
      return destinoRegistro;
    } catch (err) {
      log.warn('Falló la subida del backup a S3; el backup local se conserva', {
        registro_id: registro.id, error: String(err?.message || err).slice(0, 200),
      });
      try {
        domainBus.emit('backup.error', { archivo_nombre: registro.archivo_nombre, error_detalle: String(err?.message || err).slice(0, 500), destino: 's3' });
      } catch { /* un listener nunca rompe el registro del error */ }
      const detalle = `S3: ${String(err?.message || err).slice(0, 460)}`;
      if (registro.destino === 'google_drive') {
        this.registroRepo.create({
          base_nombre: registro.base_nombre,
          archivo_nombre: registro.archivo_nombre,
          tamano_bytes: registro.tamano_bytes,
          destino: 's3',
          drive_file_id: '',
          estado: 'error',
          error_detalle: detalle,
          creado_en: new Date().toISOString(),
        }, user);
      } else {
        this.registroRepo.update(registro.id, { error_detalle: detalle }, user);
      }
      return destinoRegistro;
    }
  }

  async listBackupsS3({ limit = 20 } = {}) {
    const cfg = this._filaConfig();
    if (!cfg?.endpoint || !cfg?.bucket || !cfg.access_key_id_enc || !cfg.secret_access_key_enc) return [];
    const objetos = await this.listObjectsV2(cfg, cfg.prefix || '');
    return objetos.slice(0, Math.min(100, Math.max(1, Number(limit) || 20)));
  }
}

export const defaultS3CompatibleService = new S3CompatibleService();
export { parsearListadoXml };
