import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verificarSqliteEnDisco } from '../../../db/restoreCheck.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { ENV } from '../../../config/env.js';
import { DB_DIR, getDbPath, getCurrentDbName } from '../../../db.js';
import { extraerEntradasZip } from '../../../core/xlsxEngine.js';
import { esBackupCifrado, descifrarBufferBackup } from '../../../core/backupCrypto.js';
import { getEmpresaConfig } from './configService.js';
import { defaultS3CompatibleService } from './s3CompatibleService.js';

/**
 * §15 Operación: ensayo de restore verificable y umbrales de monitoreo.
 * El ensayo nunca toca la base en producción: extrae el `.sqlite` a un
 * directorio temporal aislado, corre `integrity_check` y conteos clave,
 * y borra el temporal en `finally`.
 */

const TABLAS_CLAVE = ['usuarios', 'contactos', 'ventas', 'productos'];

/**
 * Evalúa umbrales operativos puros: devuelve alertas legibles.
 * `metricas`: { ultimoBackupHoras, mailErrores24h, posPendientesCaE, walMb, dbMb }
 * `umbrales`: { alerta_backup_horas, alerta_mail_errores, alerta_wal_mb }
 */
export function evaluarUmbralesOperativos(metricas = {}, umbrales = {}) {
  const alertas = [];
  const horasBackup = Number(umbrales.alerta_backup_horas) > 0 ? Number(umbrales.alerta_backup_horas) : 36;
  const maxMailErrores = umbrales.alerta_mail_errores !== undefined && umbrales.alerta_mail_errores !== null
    ? Number(umbrales.alerta_mail_errores) : 5;
  const maxWalMb = Number(umbrales.alerta_wal_mb) > 0 ? Number(umbrales.alerta_wal_mb) : 50;

  if (metricas.ultimoBackupHoras === null || metricas.ultimoBackupHoras === undefined) {
    alertas.push({ codigo: 'sin_backup', mensaje: 'Todavía no hay un respaldo correcto registrado.', valor: null, umbral: horasBackup });
  } else if (Number(metricas.ultimoBackupHoras) > horasBackup) {
    alertas.push({ codigo: 'backup_antiguo', mensaje: `El último respaldo correcto fue hace ${Math.round(Number(metricas.ultimoBackupHoras))} horas (umbral: ${horasBackup} h).`, valor: Number(metricas.ultimoBackupHoras), umbral: horasBackup });
  }
  if (Number(metricas.mailErrores24h || 0) > maxMailErrores) {
    alertas.push({ codigo: 'mail_errores', mensaje: `Hay ${metricas.mailErrores24h} correos fallidos en las últimas 24 horas (umbral: ${maxMailErrores}).`, valor: Number(metricas.mailErrores24h), umbral: maxMailErrores });
  }
  if (Number(metricas.walMb || 0) > maxWalMb) {
    alertas.push({ codigo: 'wal_grande', mensaje: `El archivo WAL de la base mide ${Number(metricas.walMb).toFixed(1)} MB (umbral: ${maxWalMb} MB). Un backup lo recorta.`, valor: Number(metricas.walMb), umbral: maxWalMb });
  }
  if (Number(metricas.posPendientesCaE || 0) > 0) {
    alertas.push({ codigo: 'pos_pendientes_cae', mensaje: `Hay ${metricas.posPendientesCaE} ticket(s) POS pendientes de emisión fiscal.`, valor: Number(metricas.posPendientesCaE), umbral: 0 });
  }
  return alertas;
}

export class BackupRestoreService {
  constructor(deps = {}) {
    this.registroRepo = deps.registroRepo || new BaseRepository({ model: MODELS.backup_registros });
    this.mailEnvioRepo = deps.mailEnvioRepo || new BaseRepository({ model: MODELS.mail_envios });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.driveBackupService = deps.driveBackupService || null;
    this.s3Service = deps.s3Service || defaultS3CompatibleService;
    this.empresaConfigFn = deps.empresaConfigFn || getEmpresaConfig;
    this.secret = deps.secret !== undefined ? deps.secret : ENV.SECRET_TOKEN;
    this.tmpDirFn = deps.tmpDirFn || (() => os.tmpdir());
  }

  /**
   * Ensayo sobre un buffer de backup (ZIP plano o `.zip.enc` cifrado).
   * Devuelve { ok, integrity, tablas, bytes, cifrado, duracion_ms } o
   * lanza un error legible ante archivo corrupto.
   */
  verificarDesdeBuffer(bufferEntrada) {
    const inicio = Date.now();
    const buffer = Buffer.from(bufferEntrada || []);
    if (!buffer.length) throw new Error('El archivo de respaldo está vacío o corrupto.');
    const cifrado = esBackupCifrado(buffer);
    let zip;
    try {
      const plano = cifrado ? descifrarBufferBackup(buffer, this.secret) : buffer;
      zip = plano;
    } catch {
      throw new Error('No se pudo descifrar el respaldo: clave incorrecta o contenido alterado.');
    }
    let entradas;
    try {
      entradas = extraerEntradasZip(zip);
    } catch {
      throw new Error('El archivo de respaldo no es un ZIP válido o está corrupto.');
    }
    const obtenerEntrada = (nombre) => (entradas instanceof Map ? entradas.get(nombre) : entradas[nombre]);
    const nombresEntradas = entradas instanceof Map ? [...entradas.keys()] : Object.keys(entradas);
    const nombreSqlite = nombresEntradas.find((n) => n.endsWith('.sqlite'));
    if (!nombreSqlite) throw new Error('El respaldo no contiene una base .sqlite.');
    const tmpDir = fs.mkdtempSync(path.join(this.tmpDirFn(), 'vgn-restore-'));
    try {
      const rutaTmp = path.join(tmpDir, 'verificacion.sqlite');
      fs.writeFileSync(rutaTmp, obtenerEntrada(nombreSqlite));
      let verificacion;
      try {
        verificacion = verificarSqliteEnDisco(rutaTmp, TABLAS_CLAVE);
      } catch (err) {
        if (err?.esErrorIntegridad) throw new Error('La base extraída del respaldo no pasó la verificación de integridad.');
        throw new Error('La base extraída del respaldo no se puede abrir: está corrupta.');
      }
      return {
        ok: verificacion.integrity === 'ok',
        integrity: verificacion.integrity,
        tablas: verificacion.tablas,
        bytes: buffer.length,
        cifrado,
        duracion_ms: Date.now() - inicio,
      };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }

  /** Ensayo de restore de un registro de backup (local o S3). */
  async verificarRestoreRegistro(registroId) {
    const registro = this.registroRepo.findById(Number(registroId));
    if (!registro) return null;
    let buffer;
    if (registro.destino === 's3') {
      const key = String(registro.drive_file_id || '').trim();
      if (!key) throw new Error('El registro S3 no guarda la clave del objeto remoto.');
      if (!this.s3Service?.descargarBackup) throw new Error('El servicio S3 no está disponible para descargar el respaldo.');
      buffer = await this.s3Service.descargarBackup(key);
    } else {
      const dir = this.driveBackupService?._dirDeBackups
        ? this.driveBackupService._dirDeBackups(registro.base_nombre)
        : (ENV.BACKUP_DIR || path.join(DB_DIR, 'backups', registro.base_nombre || getCurrentDbName()));
      const ruta = path.join(dir, registro.archivo_nombre);
      if (!fs.existsSync(ruta)) throw new Error('El archivo de respaldo local no se encontró en el servidor.');
      buffer = fs.readFileSync(ruta);
    }
    const resultado = this.verificarDesdeBuffer(buffer);
    return { registro_id: registro.id, archivo: registro.archivo_nombre, destino: registro.destino, ...resultado };
  }

  /** Estado operativo con umbrales configurables (§15). */
  getEstadoOperativo() {
    const ahora = Date.now();
    const ultimoOk = this.registroRepo.query().where('estado', 'ok').orderBy('id', 'DESC').get();
    const ultimoBackupHoras = ultimoOk?.creado_en
      ? Math.max(0, (ahora - new Date(ultimoOk.creado_en).getTime()) / 3600000)
      : null;

    const desde24h = new Date(ahora - 24 * 3600000).toISOString();
    let mailErrores24h = 0;
    try {
      mailErrores24h = this.mailEnvioRepo.query()
        .where('estado', 'Fallido')
        .all()
        .filter((e) => String(e.creado_en || e.created_at || e.fecha || '') >= desde24h).length;
    } catch { mailErrores24h = 0; }

    let posPendientesCaE = 0;
    try {
      posPendientesCaE = this.ventaRepo.query()
        .where('pendiente_factura', 1)
        .where('external_source', 'pos')
        .all()
        .filter((v) => !v.facturado_por_id && v.estado !== ESTADOS_VENTA.ANULADA).length;
    } catch { posPendientesCaE = 0; }

    let dbMb = 0;
    let walMb = 0;
    try {
      const rutaDb = getDbPath(getCurrentDbName());
      if (fs.existsSync(rutaDb)) dbMb = fs.statSync(rutaDb).size / (1024 * 1024);
      if (fs.existsSync(`${rutaDb}-wal`)) walMb = fs.statSync(`${rutaDb}-wal`).size / (1024 * 1024);
    } catch { /* sin tamaño legible: 0 */ }

    const cfg = (() => { try { return this.empresaConfigFn?.() || {}; } catch { return {}; } })();
    const metricas = {
      ultimo_backup_en: ultimoOk?.creado_en || null,
      ultimo_backup_horas: ultimoBackupHoras === null ? null : Math.round(ultimoBackupHoras * 10) / 10,
      mail_errores_24h: mailErrores24h,
      pos_pendientes_cae: posPendientesCaE,
      db_mb: Math.round(dbMb * 100) / 100,
      wal_mb: Math.round(walMb * 100) / 100,
    };
    const umbrales = {
      alerta_backup_horas: Number(cfg.alerta_backup_horas) > 0 ? Number(cfg.alerta_backup_horas) : 36,
      alerta_mail_errores: cfg.alerta_mail_errores !== undefined && cfg.alerta_mail_errores !== null && cfg.alerta_mail_errores !== '' ? Number(cfg.alerta_mail_errores) : 5,
      alerta_wal_mb: Number(cfg.alerta_wal_mb) > 0 ? Number(cfg.alerta_wal_mb) : 50,
    };
    const alertas = evaluarUmbralesOperativos({
      ultimoBackupHoras,
      mailErrores24h,
      posPendientesCaE,
      walMb,
    }, umbrales);
    return {
      ok: alertas.length === 0,
      generado_en: new Date(ahora).toISOString(),
      metricas,
      umbrales,
      alertas,
    };
  }
}

export const defaultBackupRestoreService = new BackupRestoreService();
