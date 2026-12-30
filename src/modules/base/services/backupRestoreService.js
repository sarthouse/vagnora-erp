import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verificarSqliteEnDisco } from '../../../db/restoreCheck.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { ENV } from '../../../config/env.js';
import { DB_DIR, getDbPath, getCurrentDbName, getConnection, closeConnection, isValidDbName, pgDatabaseName, pgConnectionString, existeBasePg, crearBasePg, borrarBasePg } from '../../../db.js';
import { PgConnection } from '../../../db/pgFacade.js';
import { importarDumpPg } from '../../../db/pgDump.js';
import { migrarSqliteAPg } from '../../../db/pgMigrateData.js';
import { extraerEntradasZip } from '../../../core/xlsxEngine.js';
import { esBackupCifrado, descifrarBufferBackup } from '../../../core/backupCrypto.js';
import { getEmpresaConfig } from './configService.js';
import { defaultS3CompatibleService } from './s3CompatibleService.js';
import { defaultDriveBackupService } from './driveBackupService.js';
import { UPLOADS_DIR } from './metaService.js';
import { domainBus } from '../../../core/eventBus.js';
import { obtenerStatsDb } from '../../../db/queryStats.js';

// Invariantes contables (§29): carga lazy para no crear el ciclo
// base <-> contabilidad (asientoService ya depende de configService).
// La primera consulta puede devolver null; las siguientes ya verifican.
let _asientoServiceMod = null;
function invariantesContablesDefault() {
  if (!_asientoServiceMod) {
    import('../../contabilidad/services/asientoService.js')
      .then((m) => { _asientoServiceMod = m; })
      .catch(() => { /* secundario */ });
    return null;
  }
  return _asientoServiceMod.defaultAsientoService.verificarInvariantesContables();
}

/**
 * §15 Operación: ensayo de restore verificable y umbrales de monitoreo.
 * El ensayo nunca toca la base en producción: extrae el `.sqlite` a un
 * directorio temporal aislado, corre `integrity_check` y conteos clave,
 * y borra el temporal en `finally`.
 */

const TABLAS_CLAVE = ['usuarios', 'contactos', 'ventas', 'productos'];

/**
 * Evalúa umbrales operativos puros: devuelve alertas legibles.
 * `metricas`: { ultimoBackupHoras, mailErrores24h, posPendientesCaE, walMb, dbMb,
 *   colaAtrasoMaxSeg, consultasLentasUltimaHora, workerActivo }
 * `umbrales`: { alerta_backup_horas, alerta_mail_errores, alerta_wal_mb,
 *   alerta_cola_atraso_seg, alerta_consultas_lentas_hora }
 */
export function evaluarUmbralesOperativos(metricas = {}, umbrales = {}) {
  const alertas = [];
  const horasBackup = Number(umbrales.alerta_backup_horas) > 0 ? Number(umbrales.alerta_backup_horas) : 36;
  const maxMailErrores = umbrales.alerta_mail_errores !== undefined && umbrales.alerta_mail_errores !== null
    ? Number(umbrales.alerta_mail_errores) : 5;
  const maxWalMb = Number(umbrales.alerta_wal_mb) > 0 ? Number(umbrales.alerta_wal_mb) : 50;
  const maxColaAtrasoSeg = Number(umbrales.alerta_cola_atraso_seg) > 0 ? Number(umbrales.alerta_cola_atraso_seg) : 600;
  const maxConsultasLentas = Number(umbrales.alerta_consultas_lentas_hora) > 0 ? Number(umbrales.alerta_consultas_lentas_hora) : 10;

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
  if (metricas.colaAtrasoMaxSeg !== null && metricas.colaAtrasoMaxSeg !== undefined && Number(metricas.colaAtrasoMaxSeg) > maxColaAtrasoSeg) {
    alertas.push({ codigo: 'cola_atrasada', mensaje: `Una cola del worker lleva ${Math.round(Number(metricas.colaAtrasoMaxSeg) / 60)} min sin correr (umbral: ${Math.round(maxColaAtrasoSeg / 60)} min).`, valor: Number(metricas.colaAtrasoMaxSeg), umbral: maxColaAtrasoSeg });
  }
  if (Number(metricas.consultasLentasUltimaHora || 0) > maxConsultasLentas) {
    alertas.push({ codigo: 'consultas_lentas', mensaje: `Hay ${metricas.consultasLentasUltimaHora} consultas lentas en la última hora (umbral: ${maxConsultasLentas}).`, valor: Number(metricas.consultasLentasUltimaHora), umbral: maxConsultasLentas });
  }
  if (metricas.workerActivo === false) {
    alertas.push({ codigo: 'worker_detenido', mensaje: 'El worker de despacho no está corriendo: las colas no se procesan.', valor: false, umbral: true });
  }
  // Restore drills (§27): sin evidencia reciente (o con el último ensayo
  // fallido) el respaldo no está probado, aunque el archivo exista.
  const maxDrillDias = Number(umbrales.alerta_restore_drill_dias) > 0 ? Number(umbrales.alerta_restore_drill_dias) : 35;
  if (metricas.restoreDrillHorasDesde === null) {
    alertas.push({ codigo: 'sin_restore_drill', mensaje: 'Todavía no se hizo ningún ensayo de recuperación (restore drill) sobre un respaldo.', valor: null, umbral: maxDrillDias });
  } else if (metricas.restoreDrillHorasDesde !== undefined && Number(metricas.restoreDrillHorasDesde) > maxDrillDias * 24) {
    alertas.push({ codigo: 'restore_drill_vencido', mensaje: `El último ensayo de recuperación fue hace ${Math.round(Number(metricas.restoreDrillHorasDesde) / 24)} días (umbral: ${maxDrillDias} días).`, valor: Math.round(Number(metricas.restoreDrillHorasDesde) / 24), umbral: maxDrillDias });
  }
  if (metricas.restoreDrillFallido) {
    alertas.push({ codigo: 'restore_drill_fallido', mensaje: 'El último ensayo de recuperación (restore drill) falló: revisá el detalle en el historial de drills.', valor: true, umbral: 0 });
  }
  if (Number(metricas.presupuestosDesvioCantidad || 0) > 0) {
    const detalleTxt = metricas.presupuestosDesvioDetalle ? ` Ejemplo: ${metricas.presupuestosDesvioDetalle}` : '';
    alertas.push({ codigo: 'presupuesto_desvio', mensaje: `Hay ${metricas.presupuestosDesvioCantidad} presupuesto(s) sobre su umbral de desvío.${detalleTxt}`, valor: Number(metricas.presupuestosDesvioCantidad), umbral: 0 });
  }
  if (metricas.turnConfigurado && metricas.turnOk === false) {
    alertas.push({ codigo: 'turn_caido', mensaje: `El servidor TURN no responde: ${metricas.turnDetalle || 'sin detalle'}. Las llamadas en redes con NAT simétrico van a fallar.`, valor: false, umbral: true });
  }
  if (Number(metricas.vencimientosFiscalesCantidad || 0) > 0) {
    const detalleTxt = metricas.vencimientosFiscalesDetalle ? ` Ejemplo: ${metricas.vencimientosFiscalesDetalle}` : '';
    alertas.push({ codigo: 'vencimiento_fiscal_proximo', mensaje: `Hay ${metricas.vencimientosFiscalesCantidad} vencimiento(s) fiscal(es) próximos (7 días).${detalleTxt}`, valor: Number(metricas.vencimientosFiscalesCantidad), umbral: 0 });
  }
  // Invariantes contables (§29): solo las duras (balance, cadena hash,
  // arrastre, aserciones configuradas). La brecha de valuación de stock
  // queda visible en el estado operativo sin alertar (es deuda conocida
  // hasta cerrar la valuación formal en cada empresa).
  const invariantesFallidas = Array.isArray(metricas.invariantesFallidas) ? metricas.invariantesFallidas : [];
  if (invariantesFallidas.length > 0) {
    // Mensaje para la persona que lo lee: nada de códigos internos ni
    // referencias a documentos de desarrollo; el detalle técnico va en
    // `valor` para quien consume la API/webhook.
    const etiquetas = {
      asientos_balanceados: 'hay asientos descuadrados (el Debe no iguala al Haber)',
      periodo_balanceado: 'el libro no cuadra en el período revisado',
      cadena_hash: 'la cadena de control de los asientos cerrados no verifica',
      arrastre_cierre: 'hay movimientos cargados dentro de un ejercicio ya cerrado',
      arrastre_saldo_inicial: 'el saldo de apertura no coincide con el cierre anterior',
    };
    const detalles = invariantesFallidas.map((codigo) => {
      if (String(codigo).startsWith('asercion:')) {
        return `el saldo de la cuenta ${String(codigo).slice('asercion:'.length)} no cumple la condición configurada`;
      }
      return etiquetas[codigo] || 'un control contable no se cumple';
    });
    alertas.push({ codigo: 'invariantes_contables', mensaje: `Controles contables con fallas: ${detalles.join('; ')}. Revisá el libro diario y los saldos con tu contador.`, valor: invariantesFallidas.join(','), umbral: 'sin fallas' });
  }
  return alertas;
}

export class BackupRestoreService {
  constructor(deps = {}) {
    this.registroRepo = deps.registroRepo || new BaseRepository({ model: MODELS.backup_registros });
    this.drillRepo = deps.drillRepo || new BaseRepository({ model: MODELS.restore_drills });
    this.mailEnvioRepo = deps.mailEnvioRepo || new BaseRepository({ model: MODELS.mail_envios });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.driveBackupService = deps.driveBackupService || defaultDriveBackupService;
    this.s3Service = deps.s3Service || defaultS3CompatibleService;
    this.empresaConfigFn = deps.empresaConfigFn || getEmpresaConfig;
    this.secret = deps.secret !== undefined ? deps.secret : ENV.SECRET_TOKEN;
    this.tmpDirFn = deps.tmpDirFn || (() => os.tmpdir());
    this.workerStatusFn = deps.workerStatusFn || null;
    this.statsDbFn = deps.statsDbFn || obtenerStatsDb;
    this.invariantesFn = deps.invariantesFn || invariantesContablesDefault;
    this.presupuestosFn = deps.presupuestosFn || null;
    this.vencimientosFn = deps.vencimientosFn || null;
    this.turnFn = deps.turnFn || null;
    this._alertasEmitidas = new Set();
  }

  /**
   * Ensayo sobre un buffer de backup (ZIP plano o `.zip.enc` cifrado).
   * Devuelve { ok, integrity, tablas, bytes, cifrado, duracion_ms } o
   * lanza un error legible ante archivo corrupto.
   */
  _entradaDe(entradas, nombre) {
    return entradas instanceof Map ? entradas.get(nombre) : entradas[nombre];
  }

  _nombresDe(entradas) {
    return entradas instanceof Map ? [...entradas.keys()] : Object.keys(entradas || {});
  }

  /** Descifra (si aplica) y abre el ZIP de un respaldo. Errores legibles. */
  _descomprimirBuffer(bufferEntrada) {
    const buffer = Buffer.from(bufferEntrada || []);
    if (!buffer.length) throw new Error('El archivo de respaldo está vacío o corrupto.');
    const cifrado = esBackupCifrado(buffer);
    let zip;
    try {
      zip = cifrado ? descifrarBufferBackup(buffer, this.secret) : buffer;
    } catch {
      throw new Error('No se pudo descifrar el respaldo: clave incorrecta o contenido alterado.');
    }
    let entradas;
    try {
      entradas = extraerEntradasZip(zip);
    } catch {
      throw new Error('El archivo de respaldo no es un ZIP válido o está corrupto.');
    }
    return { entradas, cifrado, buffer };
  }

  /** Conteos de tablas clave sobre una base PG cruda (verificación de dumps/drills). */
  _conteosPg(nombreApp) {
    const conn = new PgConnection(pgConnectionString(pgDatabaseName(nombreApp)));
    try {
      const conteos = {};
      for (const t of TABLAS_CLAVE) {
        try { conteos[t] = Number(conn.prepare('SELECT count(*) AS n FROM ' + t).get().n); }
        catch { conteos[t] = null; }
      }
      return conteos;
    } finally {
      conn.close();
    }
  }

  /** Ensayo PG: restaura el dump en una base efímera, cuenta tablas clave y la borra. */
  _verificarDumpPg(entradas, { cifrado, buffer, inicio }) {
    const nombresEntradas = this._nombresDe(entradas);
    const nombreDump = nombresEntradas.find((n) => n.endsWith('.sql') || n.endsWith('.dump'));
    const nombreSqlite = nombresEntradas.find((n) => n.endsWith('.sqlite'));
    if (!nombreDump && !nombreSqlite) {
      throw new Error('El respaldo no contiene un dump SQL ni una base .sqlite.');
    }
    const tmpDir = fs.mkdtempSync(path.join(this.tmpDirFn(), 'vgn-restore-pg-'));
    const tempApp = `drillverify-${process.pid.toString(36)}${Date.now().toString(36).slice(-6)}`;
    try {
      if (nombreDump) {
        const rutaTmp = path.join(tmpDir, 'verificacion.sql');
        fs.writeFileSync(rutaTmp, this._entradaDe(entradas, nombreDump));
        crearBasePg(tempApp);
        importarDumpPg(tempApp, rutaTmp);
      } else {
        // Legado (Fase 2): el respaldo .sqlite se convierte a PG efímero para verificarlo.
        const rutaTmp = path.join(tmpDir, 'verificacion.sqlite');
        fs.writeFileSync(rutaTmp, this._entradaDe(entradas, nombreSqlite));
        migrarSqliteAPg({ origenSqlite: rutaTmp, destinoApp: tempApp });
      }
      const conteos = this._conteosPg(tempApp);
      const ok = TABLAS_CLAVE.every((t) => conteos[t] != null);
      return {
        ok,
        integrity: ok ? 'ok' : 'error',
        tablas: conteos,
        bytes: buffer.length,
        cifrado,
        duracion_ms: Date.now() - inicio,
      };
    } finally {
      try { borrarBasePg(tempApp); } catch { /* best effort */ }
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }

  verificarDesdeBuffer(bufferEntrada) {
    const inicio = Date.now();
    const { entradas, cifrado, buffer } = this._descomprimirBuffer(bufferEntrada);
    if (ENV.DB_DRIVER === 'pg') return this._verificarDumpPg(entradas, { cifrado, buffer, inicio });
    const obtenerEntrada = (nombre) => this._entradaDe(entradas, nombre);
    const nombresEntradas = this._nombresDe(entradas);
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

  _rutaLocalDeRegistro(registro) {
    const dir = this.driveBackupService?._dirDeBackups
      ? this.driveBackupService._dirDeBackups(registro.base_nombre)
      : (ENV.BACKUP_DIR || path.join(DB_DIR, 'backups', registro.base_nombre || getCurrentDbName()));
    return path.join(dir, registro.archivo_nombre);
  }

  /** Buffer del respaldo de un registro: local, S3 o (si el local ya rodó) Drive. */
  async _bufferDeRegistro(registro) {
    if (registro.destino === 's3') {
      const key = String(registro.drive_file_id || '').trim();
      if (!key) throw new Error('El registro S3 no guarda la clave del objeto remoto.');
      if (!this.s3Service?.descargarBackup) throw new Error('El servicio S3 no está disponible para descargar el respaldo.');
      return this.s3Service.descargarBackup(key);
    }
    const ruta = this._rutaLocalDeRegistro(registro);
    if (fs.existsSync(ruta)) return fs.readFileSync(ruta);
    if (registro.destino === 'google_drive' && registro.drive_file_id) {
      if (!this.driveBackupService?.descargarArchivo) throw new Error('El servicio de Drive no está disponible para descargar el respaldo.');
      return this.driveBackupService.descargarArchivo(registro.drive_file_id);
    }
    throw new Error('El archivo de respaldo local no se encontró en el servidor.');
  }

  /** Ensayo de restore de un registro de backup (local, S3 o Drive). */
  async verificarRestoreRegistro(registroId) {
    const registro = this.registroRepo.findById(Number(registroId));
    if (!registro) return null;
    const buffer = await this._bufferDeRegistro(registro);
    const resultado = this.verificarDesdeBuffer(buffer);
    return { registro_id: registro.id, archivo: registro.archivo_nombre, destino: registro.destino, ...resultado };
  }

  /** Descarga lista para servir: buffer + nombre del archivo del registro. */
  async descargarRegistro(registroId) {
    const registro = this.registroRepo.findById(Number(registroId));
    if (!registro) return null;
    const buffer = await this._bufferDeRegistro(registro);
    return { buffer, archivo_nombre: registro.archivo_nombre, destino: registro.destino };
  }

  _borrarBaseDestino(destino) {
    try { closeConnection(destino); } catch { /* ya cerrada */ }
    if (ENV.DB_DRIVER === 'pg') {
      try { borrarBasePg(destino); } catch { /* best effort */ }
    } else {
      const ruta = getDbPath(destino);
      for (const sufijo of ['', '-wal', '-shm']) {
        try { fs.rmSync(`${ruta}${sufijo}`, { force: true }); } catch { /* best effort */ }
      }
    }
    try { fs.rmSync(path.join(UPLOADS_DIR, destino), { recursive: true, force: true }); } catch { /* best effort */ }
  }

  _nombreDestinoLibre(nombreDeseado) {
    const existe = (n) => (ENV.DB_DRIVER === 'pg' ? existeBasePg(n) : fs.existsSync(getDbPath(n)));
    const deseado = String(nombreDeseado || '').trim();
    if (deseado) {
      if (!isValidDbName(deseado)) throw new Error('Nombre de base destino inválido (1-40 caracteres: letras, números, "-" o "_").');
      if (existe(deseado)) throw new Error(`Ya existe una base llamada "${deseado}". Elegí otro nombre.`);
      return deseado;
    }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const base = `restaurada-${stamp}`;
    if (!existe(base)) return base;
    for (let i = 2; i <= 99; i += 1) {
      const candidato = `${base}-${i}`;
      if (candidato.length <= 40 && !existe(candidato)) return candidato;
    }
    throw new Error('No se encontró un nombre de base libre para restaurar. Indicá uno en nombre_destino.');
  }

  /**
   * Recuperación: crea una base NUEVA con el .sqlite (y uploads) del respaldo.
   * Nunca sobrescribe la base actual; el destino se elige en Bases de datos.
   * Verifica integridad antes de escribir y otra vez tras inicializar schema.
   */
  /** Escribe las entradas uploads/ del respaldo en la carpeta de la instancia destino. */
  _restaurarUploads(entradas, nombres, destino) {
    let uploads = 0;
    const baseUploads = path.resolve(UPLOADS_DIR, destino);
    for (const nombre of nombres) {
      if (!nombre.startsWith('uploads/')) continue;
      const rel = nombre.slice('uploads/'.length);
      if (!rel) continue;
      const destinoArchivo = path.resolve(baseUploads, rel);
      if (destinoArchivo !== baseUploads && !destinoArchivo.startsWith(`${baseUploads}${path.sep}`)) continue;
      fs.mkdirSync(path.dirname(destinoArchivo), { recursive: true });
      fs.writeFileSync(destinoArchivo, this._entradaDe(entradas, nombre));
      uploads += 1;
    }
    return uploads;
  }

  _restaurarDumpPg(bufferEntrada, verificacion, { nombreDestino = '', origenArchivo = '' } = {}) {
    const { entradas } = this._descomprimirBuffer(bufferEntrada);
    const nombres = this._nombresDe(entradas);
    const nombreDump = nombres.find((n) => n.endsWith('.sql') || n.endsWith('.dump'));
    const nombreSqlite = nombres.find((n) => n.endsWith('.sqlite'));
    const nombreDatos = nombreDump || nombreSqlite;
    const destino = this._nombreDestinoLibre(nombreDestino);
    const tmpDir = fs.mkdtempSync(path.join(this.tmpDirFn(), 'vgn-restore-pg-'));
    try {
      if (nombreDump) {
        const rutaDump = path.join(tmpDir, 'restore.sql');
        fs.writeFileSync(rutaDump, this._entradaDe(entradas, nombreDump));
        crearBasePg(destino);
        importarDumpPg(destino, rutaDump);
      } else {
        // Legado (Fase 2): convertir el .sqlite del respaldo a la base destino nueva.
        const rutaSqlite = path.join(tmpDir, 'restore.sqlite');
        fs.writeFileSync(rutaSqlite, this._entradaDe(entradas, nombreSqlite));
        migrarSqliteAPg({ origenSqlite: rutaSqlite, destinoApp: destino });
      }
      const uploads = this._restaurarUploads(entradas, nombres, destino);
      getConnection(destino);
      closeConnection(destino);
      const conteos = this._conteosPg(destino);
      if (!TABLAS_CLAVE.every((t) => conteos[t] != null)) throw new Error('La base restaurada no pasó la verificación de tablas clave tras inicializar.');
      return {
        ok: true,
        base_destino: destino,
        base_origen: nombreDatos,
        archivo_origen: origenArchivo || '',
        tablas: conteos,
        uploads_restaurados: uploads,
        bytes: verificacion.bytes,
        cifrado: verificacion.cifrado,
      };
    } catch (err) {
      this._borrarBaseDestino(destino);
      throw err;
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }

  restaurarDesdeBuffer(bufferEntrada, { nombreDestino = '', origenArchivo = '' } = {}) {
    const verificacion = this.verificarDesdeBuffer(bufferEntrada);
    if (!verificacion.ok) throw new Error('El respaldo no pasó la verificación de integridad; no se restauró nada.');
    if (ENV.DB_DRIVER === 'pg') return this._restaurarDumpPg(bufferEntrada, verificacion, { nombreDestino, origenArchivo });
    const { entradas } = this._descomprimirBuffer(bufferEntrada);
    const nombres = this._nombresDe(entradas);
    const nombreSqlite = nombres.find((n) => n.endsWith('.sqlite'));
    const destino = this._nombreDestinoLibre(nombreDestino);
    const rutaDestino = getDbPath(destino);
    let uploads = 0;
    try {
      fs.mkdirSync(DB_DIR, { recursive: true });
      fs.writeFileSync(rutaDestino, this._entradaDe(entradas, nombreSqlite));
      uploads = this._restaurarUploads(entradas, nombres, destino);
      // Inicializa/migra el schema a la versión actual y vuelve a verificar.
      getConnection(destino);
      closeConnection(destino);
      const trasInicializar = verificarSqliteEnDisco(rutaDestino, TABLAS_CLAVE);
      if (trasInicializar.integrity !== 'ok') throw new Error('La base restaurada no pasó la verificación de integridad tras inicializar.');
      return {
        ok: true,
        base_destino: destino,
        base_origen: nombreSqlite,
        archivo_origen: origenArchivo || '',
        tablas: trasInicializar.tablas,
        uploads_restaurados: uploads,
        bytes: verificacion.bytes,
        cifrado: verificacion.cifrado,
      };
    } catch (err) {
      this._borrarBaseDestino(destino);
      throw err;
    }
  }

  /** Restauración desde un registro del historial (local, S3 o Drive). */
  async restaurarRegistro(registroId, { nombreDestino = '' } = {}) {
    const registro = this.registroRepo.findById(Number(registroId));
    if (!registro) return null;
    if (registro.estado !== 'ok') throw new Error('Solo se puede restaurar un respaldo con estado correcto.');
    const buffer = await this._bufferDeRegistro(registro);
    const resultado = this.restaurarDesdeBuffer(buffer, { nombreDestino, origenArchivo: registro.archivo_nombre });
    return { registro_id: registro.id, destino_origen: registro.destino, ...resultado };
  }

  listarRestoreDrills() {
    return this.drillRepo.query().orderBy('id', 'DESC').limit(20).all();
  }

  /**
   * Restore drill (§27): ensayo real y desechable — restaura el último
   * respaldo correcto en una base temporal, verifica integridad tras
   * inicializar (lo hace `restaurarDesdeBuffer`), borra la temporal y deja
   * evidencia auditable (resultado, duración, RPO y detalle).
   */
  async ejecutarRestoreDrill({ ahora = new Date() } = {}) {
    const inicio = Date.now();
    let destino = '';
    let registroId = null;
    let backupCreadoEn = '';
    let rpoHoras = 0;
    try {
      const registro = this.registroRepo.query().where('estado', 'ok').orderBy('id', 'DESC').get();
      if (!registro) throw new Error('No hay un respaldo correcto para ensayar todavía.');
      registroId = registro.id;
      backupCreadoEn = String(registro.creado_en || '');
      const creadoMs = backupCreadoEn ? new Date(backupCreadoEn).getTime() : NaN;
      rpoHoras = Number.isFinite(creadoMs) ? Math.max(0, Math.round(((ahora.getTime() - creadoMs) / 3600000) * 10) / 10) : 0;
      const buffer = await this._bufferDeRegistro(registro);
      destino = `drill-${ahora.getTime().toString(36)}`;
      const res = this.restaurarDesdeBuffer(buffer, { nombreDestino: destino, origenArchivo: registro.archivo_nombre });
      const duracionMs = Date.now() - inicio;
      const detalle = `Restauró ${res.base_destino} (${Object.keys(res.tablas || {}).length} tablas clave verificadas, ${res.bytes} bytes, ${res.uploads_restaurados} uploads).`;
      const id = this.drillRepo.create({
        ejecutado_en: ahora.toISOString(), resultado: 'ok', backup_registro_id: registroId,
        backup_creado_en: backupCreadoEn, rpo_horas: rpoHoras, duracion_ms: duracionMs, detalle,
      });
      return { ok: true, drill_id: id, detalle, duracion_ms: duracionMs, rpo_horas: rpoHoras, backup_registro_id: registroId };
    } catch (err) {
      const detalle = String(err?.message || err).slice(0, 500);
      let id = null;
      try {
        id = this.drillRepo.create({
          ejecutado_en: ahora.toISOString(), resultado: 'fallido', backup_registro_id: registroId,
          backup_creado_en: backupCreadoEn, rpo_horas: rpoHoras, duracion_ms: Date.now() - inicio, detalle,
        });
      } catch { /* la evidencia nunca debe tapar el error original */ }
      return { ok: false, drill_id: id, detalle, duracion_ms: Date.now() - inicio, rpo_horas: rpoHoras, backup_registro_id: registroId };
    } finally {
      if (destino) this._borrarBaseDestino(destino);
    }
  }

  /** Cola `restore_drills`: corre el ensayo si venció el objetivo (30 días). */
  async procesarRestoreDrills({ ahora = new Date(), diasObjetivo = 30 } = {}) {
    const ultimo = this.drillRepo.query().orderBy('id', 'DESC').get();
    if (ultimo?.ejecutado_en) {
      const edadDias = (ahora.getTime() - new Date(ultimo.ejecutado_en).getTime()) / 86400000;
      // Un ok reciente alcanza por el objetivo completo; un fallido se
      // reintenta pasado un dia (sin martillar en cada ciclo de polling),
      // para que generar el primer respaldo correcto desbloquee el ensayo.
      const ventana = ultimo.resultado === 'ok' ? diasObjetivo : 1;
      if (Number.isFinite(edadDias) && edadDias < ventana) return { procesados: 0, omitido: true };
    }
    const r = await this.ejecutarRestoreDrill({ ahora });
    return { procesados: 1, ok: r.ok, fallidos: r.ok ? 0 : 1, detalle: r.detalle };
  }

  /** Estado operativo con umbrales configurables (§15 + SLO §20). */
  getEstadoOperativo(opciones = {}) {
    const ahora = Date.now();
    const ultimoOk = this.registroRepo.query().where('estado', 'ok').orderBy('id', 'DESC').get();
    const ultimoBackupHoras = ultimoOk?.creado_en
      ? Math.max(0, (ahora - new Date(ultimoOk.creado_en).getTime()) / 3600000)
      : null;

    // Restore drills (§27): ensayo periódico de recuperación con evidencia.
    let ultimoDrill = null;
    try { ultimoDrill = this.drillRepo.query().orderBy('id', 'DESC').get() || null; } catch { ultimoDrill = null; }
    const drillHorasDesde = ultimoDrill?.ejecutado_en
      ? Math.max(0, (ahora - new Date(ultimoDrill.ejecutado_en).getTime()) / 3600000)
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
      if (ENV.DB_DRIVER === 'pg') {
        const fila = getConnection(getCurrentDbName()).prepare('SELECT pg_database_size(current_database()) AS n').get();
        dbMb = Number(fila?.n || 0) / (1024 * 1024);
      } else {
        const rutaDb = getDbPath(getCurrentDbName());
        if (fs.existsSync(rutaDb)) dbMb = fs.statSync(rutaDb).size / (1024 * 1024);
        if (fs.existsSync(`${rutaDb}-wal`)) walMb = fs.statSync(`${rutaDb}-wal`).size / (1024 * 1024);
      }
    } catch { /* sin tamaño legible: 0 */ }

    const cfg = (() => { try { return this.empresaConfigFn?.() || {}; } catch { return {}; } })();
    const workerStatus = (() => {
      try { return (opciones.workerStatusFn || this.workerStatusFn)?.() || null; } catch { return null; }
    })();
    const statsDb = (() => {
      try { return (opciones.statsDbFn || this.statsDbFn)?.() || null; } catch { return null; }
    })();
    const colaAtrasoMaxSeg = workerStatus?.atrasoMaxSeg !== null && workerStatus?.atrasoMaxSeg !== undefined
      ? Number(workerStatus.atrasoMaxSeg)
      : (() => {
          const atrasos = Object.values(workerStatus?.colas || {}).map((c) => c?.atrasoSeg).filter((n) => n !== null && n !== undefined);
          return atrasos.length ? Math.max(...atrasos) : null;
        })();
    // Invariantes contables (§29): duras alertan; stock_vs_mayor se muestra
    // como brecha conocida sin alertar. Best-effort: si el módulo no está
    // disponible, el estado operativo no se cae.
    const invariantes = (() => {
      try {
        const inv = (opciones.invariantesFn || this.invariantesFn)?.();
        if (!inv) return null;
        const duros = new Set(['asientos_balanceados', 'periodo_balanceado', 'cadena_hash', 'arrastre_cierre', 'arrastre_saldo_inicial']);
        const fallidos = (inv.chequeos || [])
          .filter((c) => duros.has(c.codigo) && !c.ok)
          .map((c) => c.codigo);
        for (const a of (inv.aserciones || [])) {
          if (!a.ok) fallidos.push(`asercion:${a.cuenta_codigo}`);
        }
        const stock = (inv.chequeos || []).find((c) => c.codigo === 'stock_vs_mayor');
        return {
          ok: Boolean(inv.ok),
          fallidos,
          stock_vs_mayor_ok: stock ? Boolean(stock.ok) : null,
          detalle_stock: stock?.detalle || null,
        };
      } catch { return null; }
    })();
    // Alertas de desvío de presupuesto (§32): detección inyectada (lazy
    // desde rutas) para no ciclar base <-> contabilidad.
    const presupuestosDesvio = (() => {
      try {
        const filas = (opciones.presupuestosFn || this.presupuestosFn)?.() || [];
        return { cantidad: filas.length, detalle: filas[0]?.mensaje || null };
      } catch { return { cantidad: 0, detalle: null }; }
    })();
    // Calendario fiscal (§32): vencimientos próximos según el CUIT configurado.
    const vencimientosProximos = (() => {
      try {
        const filas = (opciones.vencimientosFn || this.vencimientosFn)?.() || [];
        return { cantidad: filas.length, detalle: filas[0]?.mensaje || null };
      } catch { return { cantidad: 0, detalle: null }; }
    })();
    // Salud del TURN (§39): cache del último sondeo (la cola turn_salud sondea).
    const turnSalud = (() => {
      try { return (opciones.turnFn || this.turnFn)?.() || null; } catch { return null; }
    })();
    const metricas = {
      invariantes_contables: invariantes,
      presupuestos_desvio: presupuestosDesvio,
      vencimientos_fiscales_proximos: vencimientosProximos,
      turn_salud: turnSalud,
      ultimo_backup_en: ultimoOk?.creado_en || null,
      ultimo_backup_horas: ultimoBackupHoras === null ? null : Math.round(ultimoBackupHoras * 10) / 10,
      mail_errores_24h: mailErrores24h,
      restore_drill: {
        ultimo_en: ultimoDrill?.ejecutado_en || null,
        ultimo_estado: ultimoDrill?.resultado || null,
        horas_desde: drillHorasDesde === null ? null : Math.round(drillHorasDesde * 10) / 10,
      },
      pos_pendientes_cae: posPendientesCaE,
      db_mb: Math.round(dbMb * 100) / 100,
      wal_mb: Math.round(walMb * 100) / 100,
      cola_atraso_max_seg: colaAtrasoMaxSeg,
      consultas_lentas_ultima_hora: Number(statsDb?.lentas_ultima_hora || 0),
      consultas_db: statsDb,
    };
    const umbrales = {
      alerta_backup_horas: Number(cfg.alerta_backup_horas) > 0 ? Number(cfg.alerta_backup_horas) : 36,
      alerta_mail_errores: cfg.alerta_mail_errores !== undefined && cfg.alerta_mail_errores !== null && cfg.alerta_mail_errores !== '' ? Number(cfg.alerta_mail_errores) : 5,
      alerta_wal_mb: Number(cfg.alerta_wal_mb) > 0 ? Number(cfg.alerta_wal_mb) : 50,
      alerta_cola_atraso_seg: Number(cfg.alerta_cola_atraso_seg) > 0 ? Number(cfg.alerta_cola_atraso_seg) : 600,
      alerta_consultas_lentas_hora: Number(cfg.alerta_consultas_lentas_hora) > 0 ? Number(cfg.alerta_consultas_lentas_hora) : 10,
      alerta_restore_drill_dias: Number(cfg.alerta_restore_drill_dias) > 0 ? Number(cfg.alerta_restore_drill_dias) : 35,
    };
    const alertas = evaluarUmbralesOperativos({
      ultimoBackupHoras,
      mailErrores24h,
      posPendientesCaE,
      walMb,
      colaAtrasoMaxSeg,
      consultasLentasUltimaHora: metricas.consultas_lentas_ultima_hora,
      restoreDrillHorasDesde: drillHorasDesde,
      restoreDrillFallido: ultimoDrill?.resultado === 'fallido',
      presupuestosDesvioCantidad: presupuestosDesvio.cantidad,
      presupuestosDesvioDetalle: presupuestosDesvio.detalle,
      vencimientosFiscalesCantidad: vencimientosProximos.cantidad,
      vencimientosFiscalesDetalle: vencimientosProximos.detalle,
      turnConfigurado: turnSalud?.configurado === true,
      turnOk: turnSalud?.ok ?? null,
      turnDetalle: turnSalud?.detalle || null,
      invariantesFallidas: invariantes?.fallidos || [],
    }, umbrales);
    // Aviso por evento solo cuando una alerta aparece (deduplicado por código):
    // el estado operativo se consulta seguido y no debe re-disparar lo mismo.
    for (const alerta of alertas) {
      if (this._alertasEmitidas.has(alerta.codigo)) continue;
      try { domainBus.emit('sistema.alerta', { ...alerta }); } catch { /* secundario */ }
    }
    this._alertasEmitidas = new Set(alertas.map((a) => a.codigo));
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

export const listarRestoreDrills = (...args) => defaultBackupRestoreService.listarRestoreDrills(...args);
export const ejecutarRestoreDrill = (...args) => defaultBackupRestoreService.ejecutarRestoreDrill(...args);
export const procesarRestoreDrills = (...args) => defaultBackupRestoreService.procesarRestoreDrills(...args);
