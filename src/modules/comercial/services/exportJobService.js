import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { writeXlsxBuffer, writeZipBuffer } from '../../../core/xlsxEngine.js';
import { getCurrentDbName, runWithDatabase } from '../../../db.js';
import { getActiveEmpresaId, runWithEmpresa } from '../../../core/empresaContext.js';
import { listDatabases } from '../../base/services/dbManagerService.js';
import { ESTADOS_EXPORTACION } from '../../../../public/lib/ssotConstants.js';
import { createLogger } from '../../../core/logger.js';
import { lazyLoader } from '../../../core/lazyLoader.js';

const cargarPortal = lazyLoader(() => import('../../base/services/portalService.js'));

const log = createLogger('exportaciones');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXPORT_DIR_BASE = path.join(__dirname, '..', '..', '..', 'uploads', 'exportaciones');

export const TIPOS_EXPORTACION = Object.freeze(['comprobantes_ventas', 'comprobantes_compras', 'zip_ventas', 'zip_compras']);

const round2 = (n) => Number(Number(n || 0).toFixed(2));

function etiquetaComprobante(doc) {
  const tipo = String(doc?.tipo_comprobante || '').trim();
  const pv = String(doc?.punto_venta || '').trim();
  const numero = String(doc?.numero || '').trim();
  return [tipo, pv ? `${pv}${numero ? '-' : ''}` : '', numero || (doc?.id ? `#${doc.id}` : '')].filter(Boolean).join(' ');
}

export class ExportJobService {
  /**
   * @param {object} [deps]
   * @param {BaseRepository} [deps.exportJobRepo]
   * @param {BaseRepository} [deps.ventaRepo]
   * @param {Function} [deps.generarPdfDocumento]
   */
  constructor(deps = {}) {
    this.exportJobRepo = deps.exportJobRepo || new BaseRepository({ model: MODELS.export_jobs });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.ventaLineaRepo = deps.ventaLineaRepo || new BaseRepository({ model: MODELS.venta_lineas });
    this.ventaImpuestoRepo = deps.ventaImpuestoRepo || new BaseRepository({ model: MODELS.venta_impuestos });
    this.compraRepo = deps.compraRepo || new BaseRepository({ model: MODELS.compras });
    this.compraLineaRepo = deps.compraLineaRepo || new BaseRepository({ model: MODELS.compra_lineas });
    this.compraImpuestoRepo = deps.compraImpuestoRepo || new BaseRepository({ model: MODELS.compra_impuestos });
    this.generarPdfDocumento = deps.generarPdfDocumento || null;
    this.workerTimer = null;
    this.workerEnCurso = false;
  }

  _queryComprobantes(recurso, filtros = {}) {
    const esVenta = recurso === 'ventas';
    const repo = esVenta ? this.ventaRepo : this.compraRepo;
    const alias = esVenta ? 'v' : 'c';
    const q = repo.query(alias)
      .select(
        `${alias}.*`,
        'ct.nombre as contacto_nombre',
        'ct.cuit as contacto_cuit',
        'ct.condicion_iva as contacto_condicion_iva',
      )
      .leftJoin('contactos', 'ct', 'ct.id', `${alias}.contacto_id`)
      .orderBy(`${alias}.fecha`, 'ASC')
      .orderBy(`${alias}.id`, 'ASC');
    if (filtros.desde) q.where(`${alias}.fecha`, '>=', String(filtros.desde).slice(0, 10));
    if (filtros.hasta) q.where(`${alias}.fecha`, '<=', String(filtros.hasta).length <= 10 ? `${String(filtros.hasta).slice(0, 10)} 23:59:59` : String(filtros.hasta));
    if (filtros.estado) q.where(`${alias}.estado`, String(filtros.estado));
    if (filtros.clase) q.where(`${alias}.clase_documento`, String(filtros.clase));
    if (filtros.contacto_id) q.where(`${alias}.contacto_id`, Number(filtros.contacto_id));
    if (filtros.search) q.where(`${alias}.numero`, 'LIKE', `%${String(filtros.search).trim()}%`);
    if (Array.isArray(filtros.ids) && filtros.ids.length) q.whereIn(`${alias}.id`, filtros.ids.map(Number).filter(Boolean));
    return q.all();
  }

  buildComprobantesReport(recurso, filtros = {}) {
    const esVenta = recurso === 'ventas';
    const docs = this._queryComprobantes(recurso, filtros);
    const ids = docs.map(d => Number(d.id));
    const lineaRepo = esVenta ? this.ventaLineaRepo : this.compraLineaRepo;
    const impuestoRepo = esVenta ? this.ventaImpuestoRepo : this.compraImpuestoRepo;
    const lineaFk = esVenta ? 'venta_id' : 'compra_id';
    const aliasL = esVenta ? 'vl' : 'cl';
    const aliasI = esVenta ? 'vi' : 'ci';

    const lineasPorDoc = new Map();
    if (ids.length) {
      for (const l of lineaRepo.query(aliasL)
        .select(`${aliasL}.*`, 'p.nombre as producto_nombre', 'p.sku')
        .leftJoin('productos', 'p', 'p.id', `${aliasL}.producto_id`)
        .whereIn(`${aliasL}.${lineaFk}`, ids)
        .orderBy(`${aliasL}.id`, 'ASC')
        .all()) {
        const key = Number(l[lineaFk]);
        if (!lineasPorDoc.has(key)) lineasPorDoc.set(key, []);
        lineasPorDoc.get(key).push(l);
      }
    }
    const impuestosPorDoc = new Map();
    if (ids.length) {
      for (const imp of impuestoRepo.query(aliasI)
        .select(`${aliasI}.*`, 'ic.nombre as impuesto_nombre')
        .leftJoin('impuestos_config', 'ic', 'ic.id', `${aliasI}.impuesto_id`)
        .whereIn(`${aliasI}.${lineaFk}`, ids)
        .orderBy(`${aliasI}.id`, 'ASC')
        .all()) {
        const key = Number(imp[lineaFk]);
        if (!impuestosPorDoc.has(key)) impuestosPorDoc.set(key, []);
        impuestosPorDoc.get(key).push(imp);
      }
    }

    const cabecera = [['Tipo', 'Punto de venta', 'Número', 'Fecha', 'Contacto', 'CUIT', 'Condición IVA', 'Estado', 'Carácter', 'Clase', 'Neto', 'IVA monto', 'Otros impuestos', 'Total', 'Moneda', 'Tipo de cambio', 'CAE', 'Vto. CAE', 'Asiento ID']];
    const filasLineas = [['Comprobante', 'Producto', 'SKU', 'Lote', 'Cantidad', 'UdM', 'Precio unitario', 'Descuento %', 'Subtotal neto', 'Alícuota IVA %', 'IVA monto']];
    const filasImpuestos = [['Comprobante', 'Impuesto', 'Base', 'Alícuota %', 'Monto']];

    for (const doc of docs) {
      cabecera.push([
        doc.tipo_comprobante || '', doc.punto_venta || '', doc.numero || '',
        String(doc.fecha || '').slice(0, 10),
        doc.contacto_nombre || '', doc.contacto_cuit || '', doc.contacto_condicion_iva || '',
        doc.estado || '', doc.caracter || '', doc.clase_documento || '',
        round2(doc.neto), round2(doc.iva_monto), round2(doc.otros_impuestos_monto), round2(doc.total),
        doc.moneda || 'ARS', Number(doc.tipo_cambio || 1),
        doc.cae || '', String(doc.cae_vto || '').slice(0, 10), doc.asiento_id || '',
      ]);
      const etiqueta = etiquetaComprobante(doc);
      for (const l of lineasPorDoc.get(Number(doc.id)) || []) {
        filasLineas.push([
          etiqueta,
          l.producto_nombre || l.descripcion || '',
          l.sku || '',
          l.lote || '',
          Number(l.cantidad || 0),
          l.udm || '',
          round2(l.precio_unitario),
          Number(l.descuento_pct || 0),
          round2(l.subtotal),
          Number(l.alicuota_iva || 0),
          round2(l.iva_monto),
        ]);
      }
      for (const imp of impuestosPorDoc.get(Number(doc.id)) || []) {
        filasImpuestos.push([
          etiqueta,
          imp.nombre || imp.impuesto_nombre || `#${imp.impuesto_id || ''}`,
          round2(imp.base ?? imp.base_imponible),
          Number(imp.alicuota ?? 0),
          round2(imp.monto),
        ]);
      }
    }

    return {
      hojas: [
        { name: 'Cabecera', rows: cabecera },
        { name: 'Líneas', rows: filasLineas },
        { name: 'Impuestos', rows: filasImpuestos },
      ],
      cantidad: docs.length,
    };
  }

  async _generarBufferPorTipo(tipo, parametros = {}) {
    if (tipo === 'comprobantes_ventas' || tipo === 'comprobantes_compras') {
      const recurso = tipo === 'comprobantes_ventas' ? 'ventas' : 'compras';
      const { hojas, cantidad } = this.buildComprobantesReport(recurso, parametros);
      const desdeTxt = parametros.desde ? String(parametros.desde).slice(0, 10) : 'inicio';
      const hastaTxt = parametros.hasta ? String(parametros.hasta).slice(0, 10) : 'hoy';
      return {
        buffer: writeXlsxBuffer([], { sheets: hojas }),
        nombre: `comprobantes-${recurso}-${desdeTxt}-a-${hastaTxt}.xlsx`,
        cantidad,
      };
    }
    if (tipo === 'zip_ventas' || tipo === 'zip_compras') {
      const esVenta = tipo === 'zip_ventas';
      const recurso = esVenta ? 'ventas' : 'compras';
      const ids = [...new Set((Array.isArray(parametros.ids) ? parametros.ids : []).map(Number).filter(Boolean))];
      if (!ids.length) throw new Error('No hay comprobantes seleccionados para exportar en ZIP.');
      const generar = this.generarPdfDocumento || (async (tipoDoc, id) => {
        const { defaultPortalService } = await cargarPortal();
        return defaultPortalService.generarPdfDocumento(tipoDoc, id);
      });
      const repoDocs = esVenta ? this.ventaRepo : this.compraRepo;
      const entries = [];
      let cantidad = 0;
      for (const id of ids) {
        const doc = repoDocs.findById(id);
        if (!doc) continue;
        const generado = await generar(esVenta ? 'venta' : 'compra', id);
        const buf = Buffer.isBuffer(generado?.buffer) ? generado.buffer : Buffer.from(generado?.buffer || []);
        if (!buf.length) continue;
        const etiqueta = etiquetaComprobante(doc).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || String(id);
        entries.push([`${etiqueta}.pdf`, buf]);
        cantidad += 1;
      }
      if (!cantidad) throw new Error('No se pudo generar ningún PDF de los comprobantes seleccionados.');
      const { hojas } = this.buildComprobantesReport(recurso, { ids });
      entries.push([`${recurso}-comprobantes.xlsx`, writeXlsxBuffer([], { sheets: hojas })]);
      return {
        buffer: writeZipBuffer(entries),
        nombre: `${recurso}-${ids.length}-comprobantes.zip`,
        cantidad,
      };
    }
    throw new Error(`Tipo de exportación no válido: ${tipo}`);
  }

  _dirExportaciones() {
    return path.join(EXPORT_DIR_BASE, String(getCurrentDbName() || 'database'));
  }

  leerArchivoExportacion(job) {
    if (!job?.nombre_archivo) return null;
    const ruta = path.join(this._dirExportaciones(), path.basename(String(job.nombre_archivo)));
    if (!fs.existsSync(ruta)) return null;
    return fs.readFileSync(ruta);
  }

  async procesarExportacion(jobId) {
    const job = this.exportJobRepo.findById(Number(jobId));
    if (!job || ![ESTADOS_EXPORTACION.PENDIENTE, ESTADOS_EXPORTACION.PROCESANDO].includes(job.estado)) return job || null;
    this.exportJobRepo.update(job.id, { estado: ESTADOS_EXPORTACION.PROCESANDO, error_msg: '' });
    try {
      let parametros = {};
      try { parametros = JSON.parse(job.parametros_json || '{}'); } catch { parametros = {}; }
      const { buffer, nombre } = await this._generarBufferPorTipo(job.tipo, parametros);
      const dir = this._dirExportaciones();
      fs.mkdirSync(dir, { recursive: true });
      const nombreFinal = `${job.id}-${nombre}`;
      fs.writeFileSync(path.join(dir, nombreFinal), buffer);
      this.exportJobRepo.update(job.id, {
        estado: ESTADOS_EXPORTACION.LISTO,
        nombre_archivo: nombreFinal,
        fecha_completado: new Date().toISOString().slice(0, 19).replace('T', ' '),
        error_msg: '',
      });
      return this.exportJobRepo.findById(job.id);
    } catch (err) {
      log.warn('Falló la exportación', { jobId: job.id, error: err.message });
      this.exportJobRepo.update(job.id, { estado: ESTADOS_EXPORTACION.ERROR, error_msg: String(err.message || err).slice(0, 500) });
      return this.exportJobRepo.findById(job.id);
    }
  }

  crearExportacion(tipo, parametros = {}, user = null) {
    if (!TIPOS_EXPORTACION.includes(tipo)) throw new Error(`Tipo de exportación no válido: ${tipo}`);
    const id = this.exportJobRepo.create({
      tipo,
      parametros_json: JSON.stringify(parametros || {}),
      estado: ESTADOS_EXPORTACION.PENDIENTE,
      usuario_id: user?.id ? Number(user.id) : null,
    }, user);
    const dbName = getCurrentDbName();
    const empresaId = getActiveEmpresaId() || 1;
    setImmediate(() => {
      try {
        runWithDatabase(dbName, () => runWithEmpresa(empresaId, () => {
          this.procesarExportacion(id).catch((err) => log.warn('Falló la exportación en segundo plano', { jobId: id, error: err.message }));
        }));
      } catch (err) {
        log.warn('No se pudo procesar la exportación en segundo plano', { jobId: id, error: err.message });
      }
    });
    return this.exportJobRepo.findById(id);
  }

  obtenerExportacion(id) {
    return this.exportJobRepo.findById(Number(id)) || null;
  }

  listarExportaciones({ tipo = '', estado = '', limite = 50 } = {}) {
    const q = this.exportJobRepo.query().orderBy('id', 'DESC').limit(Math.min(200, Math.max(1, Number(limite || 50))));
    if (tipo) q.where('tipo', String(tipo));
    if (estado) q.where('estado', String(estado));
    return q.all();
  }

  startExportWorker(intervaloMs = 10000) {
    if (this.workerTimer) return this.workerTimer;
    const tick = async () => {
      if (this.workerEnCurso) return;
      this.workerEnCurso = true;
      try {
        for (const dbName of listDatabases()) {
          await runWithDatabase(dbName, async () => {
            const pendiente = this.exportJobRepo.query().where('estado', ESTADOS_EXPORTACION.PENDIENTE).orderBy('id', 'ASC').get();
            if (pendiente) await this.procesarExportacion(pendiente.id);
          });
        }
      } catch (err) {
        log.warn('Error en el worker de exportaciones', { error: err.message });
      } finally {
        this.workerEnCurso = false;
      }
    };
    this.workerTimer = setInterval(() => { tick().catch(() => {}); }, intervaloMs);
    this.workerTimer.unref?.();
    setImmediate(() => { tick().catch(() => {}); });
    return this.workerTimer;
  }
}

export const exportJobRepo = new BaseRepository({ model: MODELS.export_jobs });
export const defaultExportJobService = new ExportJobService();

export const buildComprobantesReport = (...args) => defaultExportJobService.buildComprobantesReport(...args);
export const crearExportacion = (...args) => defaultExportJobService.crearExportacion(...args);
export const obtenerExportacion = (...args) => defaultExportJobService.obtenerExportacion(...args);
export const listarExportaciones = (...args) => defaultExportJobService.listarExportaciones(...args);
export const leerArchivoExportacion = (...args) => defaultExportJobService.leerArchivoExportacion(...args);
export const procesarExportacion = (...args) => defaultExportJobService.procesarExportacion(...args);
export const startExportWorker = (...args) => defaultExportJobService.startExportWorker(...args);
