import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { exportarDumpPg } from '../../../db/pgDump.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ENV } from '../../../config/env.js';
import { DB_DIR, getConnection, getDbPath, getCurrentDbName } from '../../../db.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { createLogger } from '../../../core/logger.js';
import { domainBus } from '../../../core/eventBus.js';
import { writeZipBuffer } from '../../../core/xlsxEngine.js';
import { getEmpresaConfig } from './configService.js';
import { featureEnabled } from './featureFlagsService.js';
import { UPLOADS_DIR } from './metaService.js';
import { defaultS3CompatibleService } from './s3CompatibleService.js';

const log = createLogger('backups-drive');

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
export const GOOGLE_DOCS_SCOPE = 'https://www.googleapis.com/auth/documents';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const CARPETA_BACKUPS = 'Vagnora Backups';
export const FRECUENCIAS_BACKUP = ['manual', 'diario', 'semanal'];

const refreshLocks = new Map();

function cifrarCredencial(valor) {
  const v = String(valor || '').trim();
  if (!v || v.startsWith('enc:v1:')) return v;
  return encryptSecret(v);
}

function esMasked(valor) {
  return !valor || String(valor).includes('••');
}

export class DriveBackupService {
  constructor({
    configRepo = new BaseRepository({ model: MODELS.google_drive_config }),
    registroRepo = new BaseRepository({ model: MODELS.backup_registros }),
    fetchFn = null,
    maxBackupsLocales = 7,
    s3Service = null,
  } = {}) {
    this.configRepo = configRepo;
    this.registroRepo = registroRepo;
    this.fetchFn = fetchFn || ((...args) => globalThis.fetch(...args));
    this.maxBackupsLocales = maxBackupsLocales;
    this.s3Service = s3Service || defaultS3CompatibleService;
  }

  _dirDeBackups(dbName) {
    if (ENV.BACKUP_DIR) return ENV.BACKUP_DIR;
    return path.join(DB_DIR, 'backups', dbName);
  }

  _filaConfig() {
    return this.configRepo.query().orderBy('id', 'ASC').get() || null;
  }

  _redirectUri(cfg) {
    if (cfg?.redirect_uri) return cfg.redirect_uri;
    const urlPublica = String(getEmpresaConfig()?.url_publica || '').trim().replace(/\/+$/, '');
    return urlPublica
      ? `${urlPublica}/api/config/google-drive/oauth/callback`
      : 'http://localhost:3000/api/config/google-drive/oauth/callback';
  }

  /** Config enmascarada para la UI (nunca secretos ni tokens). */
  getConfig() {
    const row = this._filaConfig();
    if (!row) {
      return {
        client_id: '', client_secret: '', has_client_secret: false, redirect_uri: '',
        has_tokens: false, token_expires_at: '', folder_id: '', activo: 0,
        frecuencia_backup: 'manual', retencion_remota: 14, ultimo_backup_en: '',
        conectado: false,
      };
    }
    const hasTokens = Boolean(row.access_token_enc && row.refresh_token_enc);
    return {
      ...row,
      client_secret_enc: undefined,
      access_token_enc: undefined,
      refresh_token_enc: undefined,
      client_secret: row.client_secret_enc ? '••••••••' : '',
      has_client_secret: Boolean(row.client_secret_enc),
      has_tokens: hasTokens,
      conectado: hasTokens && Number(row.activo) === 1,
    };
  }

  saveConfig(b = {}, user = null) {
    const actual = this._filaConfig();
    const patch = {};
    if (b.client_id !== undefined) patch.client_id = String(b.client_id || '').trim();
    if (b.client_secret !== undefined && !esMasked(b.client_secret)) {
      patch.client_secret_enc = cifrarCredencial(b.client_secret);
    }
    if (b.redirect_uri !== undefined) patch.redirect_uri = String(b.redirect_uri || '').trim();
    if (b.frecuencia_backup !== undefined) {
      const frec = String(b.frecuencia_backup || 'manual');
      if (!FRECUENCIAS_BACKUP.includes(frec)) throw new Error(`Frecuencia de backup no soportada: ${frec}.`);
      patch.frecuencia_backup = frec;
    }
    if (b.retencion_remota !== undefined) {
      patch.retencion_remota = Math.min(365, Math.max(1, Math.trunc(Number(b.retencion_remota) || 14)));
    }
    if (b.activo !== undefined) patch.activo = b.activo ? 1 : 0;
    if (b.sheets_enabled !== undefined) patch.sheets_enabled = b.sheets_enabled ? 1 : 0;
    if (b.docs_enabled !== undefined) patch.docs_enabled = b.docs_enabled ? 1 : 0;
    if (actual) this.configRepo.update(actual.id, patch, user);
    else this.configRepo.create({ activo: 0, frecuencia_backup: 'manual', retencion_remota: 14, ...patch }, user);
    return this.getConfig();
  }

  disconnect(user = null) {
    const actual = this._filaConfig();
    if (!actual) return this.getConfig();
    this.configRepo.update(actual.id, {
      access_token_enc: '', refresh_token_enc: '', token_expires_at: '', activo: 0,
    }, user);
    return this.getConfig();
  }

  getOAuthUrl({ scopesExtra = [] } = {}) {
    const cfg = this._filaConfig();
    if (!cfg?.client_id) throw new Error('Configurá el Client ID de Google Drive antes de conectar la cuenta.');
    if (!cfg.client_secret_enc) throw new Error('Configurá el Client Secret de Google Drive antes de conectar la cuenta.');
    const scopes = [GOOGLE_DRIVE_SCOPE];
    // Scopes incrementales: Sheets/Docs solo si la feature está habilitada
    // en la config o se piden explícitamente en esta conexión.
    const pedidos = new Set((scopesExtra || []).map(String));
    if (pedidos.has('sheets') || featureEnabled('base-config', 'google_sheets') || Number(cfg.sheets_enabled) === 1) scopes.push(GOOGLE_SHEETS_SCOPE);
    if (pedidos.has('docs') || featureEnabled('base-config', 'google_docs') || Number(cfg.docs_enabled) === 1) scopes.push(GOOGLE_DOCS_SCOPE);
    const params = new URLSearchParams({
      client_id: cfg.client_id,
      redirect_uri: this._redirectUri(cfg),
      response_type: 'code',
      scope: scopes.join(' '),
      include_granted_scopes: 'true',
      access_type: 'offline',
      prompt: 'consent',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async _tokenRequest(bodyParams) {
    const res = await this.fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: bodyParams.toString(),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `Error OAuth Google (${res.status})`);
    }
    return data;
  }

  async exchangeCode(code, user = null) {
    const cfg = this._filaConfig();
    if (!cfg?.client_id || !cfg.client_secret_enc) {
      throw new Error('Configurá el Client ID y el Client Secret de Google Drive antes de conectar la cuenta.');
    }
    const cleanCode = String(code || '').trim();
    if (!cleanCode) throw new Error('El código de autorización de Google es obligatorio.');
    const data = await this._tokenRequest(new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.client_id,
      client_secret: decryptSecret(cfg.client_secret_enc),
      code: cleanCode,
      redirect_uri: this._redirectUri(cfg),
    }));
    const expiresAt = new Date(Date.now() + (Number(data.expires_in || 3600) * 1000)).toISOString();
    this.configRepo.update(cfg.id, {
      access_token_enc: cifrarCredencial(data.access_token),
      refresh_token_enc: cifrarCredencial(data.refresh_token || decryptSecret(cfg.refresh_token_enc || '')),
      token_expires_at: expiresAt,
      activo: 1,
    }, user);
    return this.getConfig();
  }

  async _refreshLocked(cfg) {
    if (!cfg?.client_id || !cfg.client_secret_enc || !cfg.refresh_token_enc) {
      throw new Error('Faltan credenciales OAuth de Google Drive (Client ID, Client Secret o Refresh Token).');
    }
    const data = await this._tokenRequest(new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: cfg.client_id,
      client_secret: decryptSecret(cfg.client_secret_enc),
      refresh_token: decryptSecret(cfg.refresh_token_enc),
    }));
    const expiresAt = new Date(Date.now() + (Number(data.expires_in || 3600) * 1000)).toISOString();
    this.configRepo.update(cfg.id, {
      access_token_enc: cifrarCredencial(data.access_token),
      refresh_token_enc: cifrarCredencial(data.refresh_token || decryptSecret(cfg.refresh_token_enc)),
      token_expires_at: expiresAt,
    });
    return data.access_token;
  }

  async getValidAccessToken() {
    const cfg = this._filaConfig();
    if (!cfg) throw new Error('Google Drive no está configurado.');
    const expMs = cfg.token_expires_at ? new Date(cfg.token_expires_at).getTime() : 0;
    if (cfg.access_token_enc && expMs - Date.now() >= 15 * 60 * 1000) {
      return decryptSecret(cfg.access_token_enc);
    }
    const lockKey = `${getCurrentDbName() || 'default'}:${cfg.id}`;
    if (!refreshLocks.has(lockKey)) {
      const fresca = this._filaConfig() || cfg;
      const p = this._refreshLocked(fresca).finally(() => refreshLocks.delete(lockKey));
      refreshLocks.set(lockKey, p);
    }
    return refreshLocks.get(lockKey);
  }

  _archivosDeUploads(dbName) {
    const base = path.join(UPLOADS_DIR, dbName);
    if (!fs.existsSync(base)) return [];
    const out = [];
    const recorrer = (dir, prefijo) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const ruta = path.join(dir, entry.name);
        const rel = prefijo ? `${prefijo}/${entry.name}` : entry.name;
        if (entry.isDirectory()) recorrer(ruta, rel);
        else if (entry.isFile()) out.push([`uploads/${rel}`, fs.readFileSync(ruta)]);
      }
    };
    recorrer(base, '');
    return out;
  }

  _aplicarRetencionLocal(dbName) {
    const dir = this._dirDeBackups(dbName);
    if (!fs.existsSync(dir)) return;
    const zips = fs.readdirSync(dir)
      .filter((n) => n.endsWith('.zip'))
      .map((n) => ({ nombre: n, ruta: path.join(dir, n), mtime: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const viejo of zips.slice(this.maxBackupsLocales)) {
      try { fs.rmSync(viejo.ruta, { force: true }); } catch { /* best effort */ }
    }
  }

  /**
   * Backup local: checkpoint WAL + ZIP con la base y los uploads de la
   * instancia, guardado fuera de public/ con retención local. Registra el
   * resultado en backup_registros (estado ok/error).
   */
  generarBackupLocal({ user = null } = {}) {
    const dbName = getCurrentDbName();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const archivoNombre = `${dbName}-backup-${stamp}.zip`;
    try {
      let entries;
      if (ENV.DB_DRIVER === 'pg') {
        // PG: dump SQL consistente adentro del mismo ZIP (cifrado/retención sin cambios).
        const tmpDump = path.join(os.tmpdir(), `vgn-backup-${dbName}-${Date.now()}.sql`);
        try {
          exportarDumpPg(dbName, tmpDump);
          entries = [[`${dbName}.sql`, fs.readFileSync(tmpDump)]];
        } finally {
          try { fs.rmSync(tmpDump, { force: true }); } catch { /* ignore */ }
        }
      } else {
        try { getConnection(dbName).exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* mismo patrón que dbRoutes */ }
        entries = [[`${dbName}.sqlite`, fs.readFileSync(getDbPath(dbName))]];
      }
      entries.push(...this._archivosDeUploads(dbName));
      const buffer = writeZipBuffer(entries, { comprimir: true });
      const dir = this._dirDeBackups(dbName);
      fs.mkdirSync(dir, { recursive: true });
      const ruta = path.join(dir, archivoNombre);
      fs.writeFileSync(ruta, buffer);
      const id = this.registroRepo.create({
        base_nombre: dbName,
        archivo_nombre: archivoNombre,
        tamano_bytes: buffer.length,
        destino: 'local',
        drive_file_id: '',
        estado: 'ok',
        error_detalle: '',
        creado_en: new Date().toISOString(),
      }, user);
      this._aplicarRetencionLocal(dbName);
      return { registro: this.registroRepo.findById(id), ruta, buffer };
    } catch (err) {
      const id = this.registroRepo.create({
        base_nombre: dbName,
        archivo_nombre: archivoNombre,
        tamano_bytes: 0,
        destino: 'local',
        drive_file_id: '',
        estado: 'error',
        error_detalle: String(err?.message || err).slice(0, 500),
        creado_en: new Date().toISOString(),
      }, user);
      try {
        domainBus.emit('backup.error', { archivo_nombre: archivoNombre, error_detalle: String(err?.message || err).slice(0, 500), destino: 'local' });
      } catch { /* un listener nunca rompe el registro del error */ }
      return { registro: this.registroRepo.findById(id), ruta: null, buffer: null };
    }
  }

  async _asegurarCarpetaDrive(cfg, token) {
    if (cfg.folder_id) return cfg.folder_id;
    const res = await this.fetchFn(DRIVE_FILES_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ name: CARPETA_BACKUPS, mimeType: 'application/vnd.google-apps.folder' }),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) throw new Error(data.error?.message || `No se pudo crear la carpeta de backups (${res.status})`);
    this.configRepo.update(cfg.id, { folder_id: data.id });
    return data.id;
  }

  async _subirADrive(cfg, token, nombreArchivo, buffer) {
    const folderId = await this._asegurarCarpetaDrive(cfg, token);
    const boundary = `vagnora-${crypto.randomUUID()}`;
    const metadata = JSON.stringify({ name: nombreArchivo, parents: [folderId] });
    const cuerpo = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/zip\r\n\r\n`),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await this.fetchFn('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: cuerpo,
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) throw new Error(data.error?.message || `La subida a Drive falló (${res.status})`);
    return data.id;
  }

  /** Descarga un archivo de Drive por id (para respaldo perdido localmente). */
  async descargarArchivo(fileId) {
    const id = String(fileId || '').trim();
    if (!id) throw new Error('El registro de Drive no guarda el id del archivo.');
    const token = await this.getValidAccessToken();
    const res = await this.fetchFn(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}?alt=media`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`La descarga desde Drive falló (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async _retencionRemota(cfg, token) {
    const retencion = Math.max(1, Math.trunc(Number(cfg.retencion_remota) || 14));
    const q = encodeURIComponent(`'${cfg.folder_id}' in parents and trashed = false`);
    const res = await this.fetchFn(`${DRIVE_FILES_URL}?q=${q}&orderBy=createdTime desc&pageSize=100&fields=files(id,createdTime,name)`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const archivos = Array.isArray(data.files) ? data.files : [];
    for (const viejo of archivos.slice(retencion)) {
      try {
        await this.fetchFn(`${DRIVE_FILES_URL}/${viejo.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(30000),
        });
      } catch { /* la retención remota nunca frena el backup */ }
    }
  }

  /**
   * Backup completo: local primero (nunca se pierde por Drive) y, si la
   * cuenta está conectada, subida a Drive + retención remota. Un fallo de
   * Drive queda en error_detalle del registro local.
   */
  async generarBackup({ user = null, subirADrive = true, subirAS3 = true } = {}) {
    const { registro, buffer } = this.generarBackupLocal({ user });
    if (!buffer || registro.estado !== 'ok') return registro;
    let actual = registro;
    const cfg = subirADrive ? this._filaConfig() : null;
    if (cfg && Number(cfg.activo) === 1 && cfg.access_token_enc && cfg.refresh_token_enc) {
      try {
        const token = await this.getValidAccessToken();
        const cfgActual = this._filaConfig();
        const driveFileId = await this._subirADrive(cfgActual, token, registro.archivo_nombre, buffer);
        this.registroRepo.update(registro.id, {
          destino: 'google_drive', drive_file_id: driveFileId, error_detalle: '',
        }, user);
        this.configRepo.update(cfgActual.id, { ultimo_backup_en: new Date().toISOString() }, user);
        try { await this._retencionRemota(this._filaConfig(), token); } catch { /* best effort */ }
        actual = this.registroRepo.findById(registro.id);
      } catch (err) {
        log.warn('Falló la subida del backup a Google Drive; el backup local se conserva', {
          registro_id: registro.id, error: String(err?.message || err).slice(0, 200),
        });
        this.registroRepo.update(registro.id, {
          error_detalle: `Google Drive: ${String(err?.message || err).slice(0, 470)}`,
        }, user);
        try {
          domainBus.emit('backup.error', { archivo_nombre: registro.archivo_nombre, error_detalle: String(err?.message || err).slice(0, 500), destino: 'google_drive' });
        } catch { /* un listener nunca rompe el registro del error */ }
        actual = this.registroRepo.findById(registro.id);
      }
    }
    if (subirAS3) {
      try {
        actual = await this.s3Service.subirBackupParaRegistro(actual, buffer, { user });
      } catch { /* subirBackupParaRegistro ya registra el error; nunca rompe el flujo */ }
    }
    if (actual?.estado === 'ok' && !actual.error_detalle) {
      log.info('Respaldo generado', {
        registro_id: actual.id, archivo_nombre: actual.archivo_nombre,
        destino: actual.destino, tamano_bytes: actual.tamano_bytes,
      });
      try {
        domainBus.emit('backup.ok', {
          archivo_nombre: actual.archivo_nombre, destino: actual.destino,
          tamano_bytes: actual.tamano_bytes, base_nombre: actual.base_nombre,
        });
      } catch { /* un listener nunca rompe el backup ya guardado */ }
    }
    return actual;
  }

  /** Vencimiento según frecuencia_backup + ultimo_backup_en (para la cola). */
  async procesarBackupsProgramados({ user = null } = {}) {
    const cfg = this._filaConfig();
    if (!cfg || Number(cfg.activo) !== 1 || cfg.frecuencia_backup === 'manual') {
      // Sin Drive programado: si S3 está activo, manda su propia
      // frecuencia_backup (config de S3) desde su ultimo_backup_en.
      try {
        const s3cfg = this.s3Service._filaConfig?.();
        if (s3cfg && Number(s3cfg.activo) === 1 && s3cfg.frecuencia_backup !== 'manual') {
          const ultimoS3 = s3cfg.ultimo_backup_en ? new Date(s3cfg.ultimo_backup_en).getTime() : 0;
          const intervaloMs = s3cfg.frecuencia_backup === 'semanal' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
          if (!ultimoS3 || Date.now() - ultimoS3 >= intervaloMs) {
            await this.generarBackup({ user, subirADrive: false });
            return { procesados: 1 };
          }
        }
      } catch { /* noop */ }
      return { procesados: 0 };
    }
    const ultimo = cfg.ultimo_backup_en ? new Date(cfg.ultimo_backup_en).getTime() : 0;
    const diaMs = 24 * 60 * 60 * 1000;
    const vencido = !ultimo
      || (cfg.frecuencia_backup === 'diario' && Date.now() - ultimo >= diaMs)
      || (cfg.frecuencia_backup === 'semanal' && Date.now() - ultimo >= 7 * diaMs);
    if (!vencido) return { procesados: 0 };
    await this.generarBackup({ user });
    return { procesados: 1 };
  }

  listRegistros({ limit = 50 } = {}) {
    return this.registroRepo.query()
      .orderBy('id', 'DESC')
      .limit(Math.min(200, Math.max(1, Number(limit) || 50)))
      .all();
  }
}

export const defaultDriveBackupService = new DriveBackupService();
export const getGoogleDriveConfig = (...args) => defaultDriveBackupService.getConfig(...args);
export const getValidAccessToken = (...args) => defaultDriveBackupService.getValidAccessToken(...args);
export const saveGoogleDriveConfig = (...args) => defaultDriveBackupService.saveConfig(...args);
export const generarBackup = (...args) => defaultDriveBackupService.generarBackup(...args);
