import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import {
  ESTADOS_PRINT_JOB,
  PRINT_JOB_SM,
  LENGUAJES_IMPRESION,
  DRIVERS_IMPRESORA,
  ROLES_IMPRESORA,
  REFERENCIAS_TIPO,
} from '../../../core/stateMachine.js';
import { defaultLabelService } from './labelService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { createPrinterAdapter, WindowsRawAdapter, encodeCp850 } from '../print/printerAdapters.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specVenta } from '../../ventas/print/ventaDeclarativo.js';

/**
 * payload_raw viaja en TEXT: Postgres no admite el byte NUL que lleva el
 * pulso ESC/POS (y SQLite lo toleraba). Se guarda en base64 con prefijo
 * `b64:` y se decodifica al despachar; las filas legadas sin prefijo se
 * leen tal cual (payloads ASCII ya migrados).
 */
const PREFIJO_PAYLOAD_B64 = 'b64:';
export function codificarPayloadSpool(payloadRaw) {
  const texto = String(payloadRaw ?? '');
  if (!texto) return '';
  return PREFIJO_PAYLOAD_B64 + Buffer.from(texto, 'utf8').toString('base64');
}

export function decodificarPayloadSpool(payloadRaw) {
  const texto = String(payloadRaw ?? '');
  if (!texto.startsWith(PREFIJO_PAYLOAD_B64)) return texto;
  return Buffer.from(texto.slice(PREFIJO_PAYLOAD_B64.length), 'base64').toString('utf8');
}

function generarVentaDeclarativo(payload = {}, emp = {}) {
  return renderDocument(specVenta(payload, emp, { formato: payload.formato }), emp);
}

function nowIso() {
  return new Date().toISOString();
}

export function buildEscPosTicket(venta = {}, lineas = [], emp = {}, { abrirCajon = false, anchoMm = null } = {}) {
  const lines = [];
  const lineW = anchoMm !== null && anchoMm !== undefined && Number(anchoMm) <= 60 ? 32 : 42;
  const sep = '-'.repeat(lineW);
  const nombreEmp = String(emp.nombre_fantasia || emp.razon_social || 'VG ERP').trim();

  lines.push('\x1B\x40'); // ESC @ init
  lines.push('\x1B\x74\x02'); // ESC t 2: tabla CP850 (acentos y ñ)
  lines.push('\x1B\x61\x01'); // center
  lines.push(`${nombreEmp}\n`);
  if (emp.cuit) lines.push(`CUIT: ${emp.cuit}\n`);
  lines.push(`${sep}\n`);
  lines.push('\x1B\x61\x00'); // left
  lines.push(`${venta.tipo_comprobante || 'TICKET'} ${venta.numero || `#${venta.id || ''}`}\n`);
  lines.push(`Fecha: ${venta.fecha || ''}\n`);
  if (venta.cliente_nombre) lines.push(`Cliente: ${venta.cliente_nombre}\n`);
  lines.push(`${sep}\n`);
  for (const l of (lineas || [])) {
    const desc = String(l.descripcion || l.producto_nombre || 'Item').slice(0, 26);
    const qty = Number(l.cantidad || 1);
    const sub = Number(l.subtotal || 0).toFixed(2);
    lines.push(`${qty}x ${desc.padEnd(24)} $${sub}\n`);
  }
  lines.push(`${sep}\n`);
  lines.push('\x1B\x61\x02'); // right
  lines.push(`TOTAL: $${Number(venta.total || 0).toFixed(2)}\n`);
  if (venta.cae) lines.push(`CAE: ${venta.cae}\n`);
  lines.push('\x1B\x61\x01');
  lines.push('\nGracias por su compra\n\n\n');
  if (abrirCajon) lines.push('\x1B\x70\x00\x19\xFA'); // ESC p: pulso al cajón de dinero
  lines.push('\x1D\x56\x00'); // cut
  return encodeCp850(lines.join('')).toString('latin1');
}

export class PrintSpoolService {
  constructor({
    impresoraRepo = new BaseRepository({ model: MODELS.impresoras_config }),
    jobRepo = new BaseRepository({ model: MODELS.print_jobs }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    ventaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    labelSvc = defaultLabelService,
    adapterFactory = createPrinterAdapter,
    windowsAdapter = new WindowsRawAdapter(),
    ventaPdfFn = generarVentaDeclarativo,
    empresaConfigFn = getEmpresaConfig,
  } = {}) {
    this.impresoraRepo = impresoraRepo;
    this.jobRepo = jobRepo;
    this.ventaRepo = ventaRepo;
    this.ventaLineaRepo = ventaLineaRepo;
    this.contactoRepo = contactoRepo;
    this.labelSvc = labelSvc;
    this.adapterFactory = adapterFactory;
    this.windowsAdapter = windowsAdapter;
    this.ventaPdfFn = ventaPdfFn;
    this.empresaConfigFn = empresaConfigFn;
    this.printerLocks = new Map();
    try { this.recuperarJobsHuerfanos(); } catch { /* sin DB lista al importar: se recupera bajo demanda */ }
  }

  /**
   * Recupera jobs huérfanos en Imprimiendo (el proceso murió a mitad):
   * vuelven a Pendiente salvo que hayan agotado los reintentos.
   */
  recuperarJobsHuerfanos(maxReintentos = 3) {
    let recuperados = 0;
    let vencidos = 0;
    try {
      const huerfanos = this.jobRepo.query().where('estado', ESTADOS_PRINT_JOB.IMPRIMIENDO).all();
      for (const job of huerfanos) {
        if (Number(job.reintentos || 0) >= maxReintentos) {
          this.jobRepo.update(job.id, {
            estado: ESTADOS_PRINT_JOB.ERROR,
            error_msg: String(job.error_msg || 'Trabajo interrumpido por reinicio del servidor y sin reintentos disponibles.').slice(0, 500),
          });
          vencidos += 1;
        } else {
          this.jobRepo.update(job.id, {
            estado: ESTADOS_PRINT_JOB.PENDIENTE,
            reintentos: Number(job.reintentos || 0) + 1,
            error_msg: 'Recuperado tras reinicio del servidor; listo para reintentar.',
          });
          recuperados += 1;
        }
      }
    } catch { /* tabla aún no disponible */ }
    return { recuperados, vencidos };
  }

  listImpresoras({ rol = null, incluir_inactivas = false } = {}) {
    const qb = this.impresoraRepo.query().orderBy('es_default', 'DESC').orderBy('id', 'ASC');
    if (rol) qb.where('rol', String(rol));
    if (!incluir_inactivas) qb.where('activa', 1);
    return qb.all();
  }

  getImpresoraById(id) {
    return this.impresoraRepo.findById(Number(id));
  }

  resolveImpresora({ impresora_id = null, rol = ROLES_IMPRESORA.ETIQUETA } = {}) {
    if (impresora_id) {
      const imp = this.getImpresoraById(impresora_id);
      if (!imp) {
        const err = new Error('Impresora no encontrada');
        err.status = 404;
        throw err;
      }
      return imp;
    }
    return this.listImpresoras({ rol })[0] || null;
  }

  saveImpresora(b = {}, user = null) {
    const id = b.id ? Number(b.id) : null;
    const existing = id ? this.getImpresoraById(id) : null;
    if (id && !existing) {
      const err = new Error('Impresora no encontrada');
      err.status = 404;
      throw err;
    }

    const rol = String(b.rol ?? existing?.rol ?? ROLES_IMPRESORA.ETIQUETA).trim();
    const lenguajeFinal = String(b.lenguaje ?? existing?.lenguaje ?? LENGUAJES_IMPRESION.ZPL).trim().toUpperCase();
    if (rol === ROLES_IMPRESORA.ETIQUETA && lenguajeFinal === LENGUAJES_IMPRESION.ESC_POS) {
      throw new Error('Una impresora de etiquetas no puede usar ESC/POS: elegí ZPL, TSPL o PDF (ESC/POS es para tickets).');
    }
    const esDefault = b.es_default !== undefined
      ? (b.es_default ? 1 : 0)
      : (existing ? Number(existing.es_default || 0) : 0);

    const payload = {
      nombre: String(b.nombre ?? existing?.nombre ?? '').trim(),
      rol,
      lenguaje: String(b.lenguaje ?? existing?.lenguaje ?? LENGUAJES_IMPRESION.ZPL).trim().toUpperCase(),
      driver: String(b.driver ?? existing?.driver ?? DRIVERS_IMPRESORA.WINDOWS_RAW).trim(),
      destino: String(b.destino ?? existing?.destino ?? '').trim(),
      puerto: Number(b.puerto ?? existing?.puerto ?? 9100),
      ancho_mm: Number(b.ancho_mm ?? existing?.ancho_mm ?? 40),
      alto_mm: Number(b.alto_mm ?? existing?.alto_mm ?? 24),
      dpi: Number(b.dpi ?? existing?.dpi ?? 203),
      es_default: esDefault,
      activa: b.activa !== undefined ? (b.activa ? 1 : 0) : (existing ? Number(existing.activa ?? 1) : 1),
    };

    return this.impresoraRepo.transaction(() => {
      let savedId = id;
      if (existing) {
        this.impresoraRepo.validate(payload, { partial: true });
        this.impresoraRepo.update(existing.id, payload, user);
      } else {
        this.impresoraRepo.validate(payload);
        savedId = this.impresoraRepo.create(payload, user);
      }
      if (esDefault === 1) {
        for (const other of this.impresoraRepo.query().where('rol', rol).all()) {
          if (other.id !== savedId && Number(other.es_default)) {
            this.impresoraRepo.update(other.id, { es_default: 0 }, user);
          }
        }
      }
      return this.getImpresoraById(savedId);
    });
  }

  deleteImpresora(id, user = null) {
    const existing = this.getImpresoraById(id);
    if (!existing) {
      const err = new Error('Impresora no encontrada');
      err.status = 404;
      throw err;
    }
    this.impresoraRepo.delete(existing.id, user);
    return { deleted: true, id: existing.id };
  }

  detectarImpresorasSistema() {
    return this.windowsAdapter.listar();
  }

  listJobs({ estado = null, impresora_id = null, limit = 50 } = {}) {
    const impsById = new Map(this.impresoraRepo.query().all().map(i => [Number(i.id), i]));
    const qb = this.jobRepo.query().orderBy('id', 'DESC').limit(Math.max(1, Number(limit) || 50));
    if (estado) qb.where('estado', String(estado));
    if (impresora_id) qb.where('impresora_id', Number(impresora_id));
    return qb.all().map(j => ({
      ...j,
      impresora_nombre: impsById.get(Number(j.impresora_id))?.nombre || '',
    }));
  }

  getJobById(id) {
    return this.jobRepo.findById(Number(id));
  }

  encolarTrabajo({
    impresora_id = null,
    tipo_documento = 'etiqueta',
    referencia_tipo = '',
    referencia_id = null,
    lenguaje = LENGUAJES_IMPRESION.ZPL,
    formato = 'etiqueta',
    copias = 1,
    payload_raw = '',
    payload_json = '{}',
  } = {}, user = null) {
    const payloadStr = typeof payload_json === 'string' ? payload_json : JSON.stringify(payload_json || {});
    const jobId = this.jobRepo.create({
      impresora_id: impresora_id ? Number(impresora_id) : null,
      tipo_documento: String(tipo_documento || 'etiqueta'),
      referencia_tipo: String(referencia_tipo || ''),
      referencia_id: referencia_id ? Number(referencia_id) : null,
      lenguaje: String(lenguaje || LENGUAJES_IMPRESION.ZPL).toUpperCase(),
      formato: String(formato || 'etiqueta'),
      copias: Math.max(1, Number(copias || 1)),
      payload_raw: codificarPayloadSpool(payload_raw),
      payload_json: payloadStr,
      estado: ESTADOS_PRINT_JOB.PENDIENTE,
      reintentos: 0,
      error_msg: '',
      usuario_id: user?.id ? Number(user.id) : null,
    }, user);
    return this.getJobById(jobId);
  }

  async _withPrinterLock(impresoraId, fn) {
    const key = String(impresoraId || 'default');
    const prev = this.printerLocks.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    this.printerLocks.set(key, next.catch(() => {}));
    return next;
  }

  async procesarTrabajo(jobId, user = null) {
    const job = this.getJobById(jobId);
    if (!job) {
      const err = new Error('Trabajo de impresión no encontrado');
      err.status = 404;
      throw err;
    }

    return this._withPrinterLock(job.impresora_id, async () => {
      const fresh = this.getJobById(job.id);
      PRINT_JOB_SM.assertTransition(fresh.estado, ESTADOS_PRINT_JOB.IMPRIMIENDO);
      this.jobRepo.update(fresh.id, { estado: ESTADOS_PRINT_JOB.IMPRIMIENDO, error_msg: '' }, user);

      try {
        const imp = fresh.impresora_id ? this.getImpresoraById(fresh.impresora_id) : null;
        if (!imp) {
          const msg = 'Sin impresora configurada: el trabajo no se envió a ningún dispositivo.';
          this.jobRepo.update(fresh.id, {
            estado: ESTADOS_PRINT_JOB.ERROR,
            reintentos: Number(fresh.reintentos || 0) + 1,
            error_msg: msg,
          }, user);
          return { job: this.getJobById(fresh.id), error: msg, transport: { mode: 'sin_impresora' } };
        }

        const adapter = this.adapterFactory(imp.driver);
        const transport = await adapter.enviar(decodificarPayloadSpool(fresh.payload_raw || ''), imp);
        if (transport?.mode === 'browser') {
          const msg = 'Listo para descargar/ver en el navegador: no hubo envío a hardware.';
          this.jobRepo.update(fresh.id, {
            estado: ESTADOS_PRINT_JOB.PENDIENTE,
            error_msg: msg,
            fecha_completado: '',
          }, user);
          return { job: this.getJobById(fresh.id), transport, listo_para_descarga: true };
        }
        this.jobRepo.update(fresh.id, {
          estado: ESTADOS_PRINT_JOB.COMPLETADO,
          fecha_completado: nowIso(),
          error_msg: '',
        }, user);
        return { job: this.getJobById(fresh.id), transport };
      } catch (err) {
        this.jobRepo.update(fresh.id, {
          estado: ESTADOS_PRINT_JOB.ERROR,
          reintentos: Number(fresh.reintentos || 0) + 1,
          error_msg: String(err.message || 'Error de impresión').slice(0, 500),
        }, user);
        return { job: this.getJobById(fresh.id), error: err.message };
      }
    });
  }

  async reintentarTrabajo(jobId, user = null) {
    const job = this.getJobById(jobId);
    if (!job) {
      const err = new Error('Trabajo de impresión no encontrado');
      err.status = 404;
      throw err;
    }
    PRINT_JOB_SM.assertTransition(job.estado, ESTADOS_PRINT_JOB.PENDIENTE);
    this.jobRepo.update(job.id, { estado: ESTADOS_PRINT_JOB.PENDIENTE, error_msg: '' }, user);
    return this.procesarTrabajo(job.id, user);
  }

  cancelarTrabajo(jobId, user = null) {
    const job = this.getJobById(jobId);
    if (!job) {
      const err = new Error('Trabajo de impresión no encontrado');
      err.status = 404;
      throw err;
    }
    PRINT_JOB_SM.assertTransition(job.estado, ESTADOS_PRINT_JOB.CANCELADO);
    this.jobRepo.update(job.id, { estado: ESTADOS_PRINT_JOB.CANCELADO }, user);
    return this.getJobById(job.id);
  }

  async imprimirEtiquetas(b = {}, user = null) {
    const imp = this.resolveImpresora({ impresora_id: b.impresora_id, rol: ROLES_IMPRESORA.ETIQUETA });
    const lenguaje = String(b.lenguaje || imp?.lenguaje || LENGUAJES_IMPRESION.ZPL).toUpperCase();
    const res = this.labelSvc.generarEtiquetas({
      plantilla_id: b.plantilla_id || null,
      plantilla: b.plantilla || null,
      lenguaje,
      entidad: b.entidad || 'producto',
      ids: b.ids || [],
      items: b.items || [],
      copias: b.copias || 1,
      lista_precio_id: b.lista_precio_id || null,
      copias_segun_stock: Boolean(b.copias_segun_stock),
    });

    const isPdf = lenguaje === LENGUAJES_IMPRESION.PDF;
    const rawPayload = isPdf && Buffer.isBuffer(res.output)
      ? res.output.toString('base64')
      : String(res.output || '');

    const job = this.encolarTrabajo({
      impresora_id: imp?.id || null,
      tipo_documento: ROLES_IMPRESORA.ETIQUETA,
      referencia_tipo: b.entidad || 'producto',
      referencia_id: Array.isArray(b.ids) && b.ids.length === 1 ? Number(b.ids[0]) : null,
      lenguaje,
      formato: `${res.plantilla.ancho_mm}x${res.plantilla.alto_mm}`,
      copias: res.items.reduce((s, i) => s + Number(i.copias || 1), 0),
      payload_raw: rawPayload,
      payload_json: { plantilla_id: res.plantilla.id, items_count: res.items.length },
    }, user);

    if (isPdf && (!imp || imp.driver === DRIVERS_IMPRESORA.BROWSER)) {
      await this.procesarTrabajo(job.id, user);
      return {
        job: this.getJobById(job.id),
        lenguaje,
        pdf_buffer: res.output,
      };
    }

    const proc = await this.procesarTrabajo(job.id, user);
    return {
      ...proc,
      lenguaje,
      output: isPdf ? undefined : res.output,
    };
  }

  async abrirCajon({ impresora_id = null } = {}, user = null) {
    const imp = this.resolveImpresora({ impresora_id, rol: ROLES_IMPRESORA.TICKET });
    if (!imp) return { modo: 'sin_impresora' };
    if (String(imp.lenguaje || '').toUpperCase() !== LENGUAJES_IMPRESION.ESC_POS) return { modo: 'pdf', impresora_id: imp.id };
    const job = this.encolarTrabajo({
      impresora_id: imp.id,
      tipo_documento: ROLES_IMPRESORA.TICKET,
      referencia_tipo: 'cajon',
      lenguaje: imp.lenguaje,
      formato: Number(imp.ancho_mm) <= 60 ? 'ticket58' : 'ticket80',
      payload_raw: '\x1B\x40\x1B\x70\x00\x19\xFA',
      payload_json: { accion: 'abrir_cajon' },
    }, user);
    const proc = await this.procesarTrabajo(job.id, user);
    return { modo: 'termica', impresora_id: imp.id, job: proc.job, error: proc.error || null };
  }

  async imprimirTicketVenta(ventaId, { impresora_id = null, formato = 'ticket80', copias = 1, abrir_cajon = false } = {}, user = null) {
    const venta = this.ventaRepo.findById(Number(ventaId));
    if (!venta) {
      const err = new Error('Venta no encontrada');
      err.status = 404;
      throw err;
    }
    const cliente = venta.contacto_id ? this.contactoRepo.findById(Number(venta.contacto_id)) : null;
    const lineas = this.ventaLineaRepo.query().where('venta_id', venta.id).orderBy('id', 'ASC').all();
    const emp = this.empresaConfigFn()?.empresa || {};
    const imp = this.resolveImpresora({ impresora_id, rol: ROLES_IMPRESORA.TICKET });
    const lenguaje = String(imp?.lenguaje || LENGUAJES_IMPRESION.PDF).toUpperCase();

    const ventaHydrated = { ...venta, cliente_nombre: cliente?.nombre || '' };
    let payloadRaw = '';
    let pdfBuffer = null;

    if (lenguaje === LENGUAJES_IMPRESION.ESC_POS) {
      payloadRaw = buildEscPosTicket(ventaHydrated, lineas, emp, { abrirCajon: abrir_cajon === true, anchoMm: imp?.ancho_mm });
    } else {
      pdfBuffer = this.ventaPdfFn({ venta: ventaHydrated, lineas, formato }, emp);
      payloadRaw = pdfBuffer.toString('base64');
    }

    const job = this.encolarTrabajo({
      impresora_id: imp?.id || null,
      tipo_documento: ROLES_IMPRESORA.TICKET,
      referencia_tipo: REFERENCIAS_TIPO.VENTA,
      referencia_id: venta.id,
      lenguaje,
      formato,
      copias,
      payload_raw: payloadRaw,
      payload_json: { venta_id: venta.id, numero: venta.numero },
    }, user);

    const proc = await this.procesarTrabajo(job.id, user);
    return {
      ...proc,
      lenguaje,
      pdf_buffer: pdfBuffer,
    };
  }

  async testImpresora(impresoraId, user = null) {
    const imp = this.getImpresoraById(impresoraId);
    if (!imp) {
      const err = new Error('Impresora no encontrada');
      err.status = 404;
      throw err;
    }
    if (imp.rol === ROLES_IMPRESORA.TICKET && imp.lenguaje === LENGUAJES_IMPRESION.ESC_POS) {
      const raw = buildEscPosTicket({ numero: 'TEST-001', fecha: nowIso().slice(0, 10), total: 0 }, [{ descripcion: 'Prueba de Impresora', cantidad: 1, subtotal: 0 }], {}, { anchoMm: imp.ancho_mm });
      const job = this.encolarTrabajo({
        impresora_id: imp.id,
        tipo_documento: ROLES_IMPRESORA.TICKET,
        lenguaje: imp.lenguaje,
        formato: 'ticket80',
        payload_raw: raw,
      }, user);
      return this.procesarTrabajo(job.id, user);
    }

    return this.imprimirEtiquetas({
      impresora_id: imp.id,
      lenguaje: imp.lenguaje,
      items: [{
        modelo: 'PRUEBA VG ERP',
        sku: 'TEST-123456',
        lote: 'LOT-TEST',
        entrega: 'OK',
        copias: 1,
      }],
    }, user);
  }
}

export const defaultPrintSpoolService = new PrintSpoolService();

export const listImpresoras = (...args) => defaultPrintSpoolService.listImpresoras(...args);
export const saveImpresora = (...args) => defaultPrintSpoolService.saveImpresora(...args);
export const deleteImpresora = (...args) => defaultPrintSpoolService.deleteImpresora(...args);
export const detectarImpresorasSistema = (...args) => defaultPrintSpoolService.detectarImpresorasSistema(...args);
export const listPrintJobs = (...args) => defaultPrintSpoolService.listJobs(...args);
export const reintentarPrintJob = (...args) => defaultPrintSpoolService.reintentarTrabajo(...args);
export const cancelarPrintJob = (...args) => defaultPrintSpoolService.cancelarTrabajo(...args);
export const imprimirEtiquetasSpool = (...args) => defaultPrintSpoolService.imprimirEtiquetas(...args);
export const imprimirTicketVentaSpool = (...args) => defaultPrintSpoolService.imprimirTicketVenta(...args);
export const abrirCajonSpool = (...args) => defaultPrintSpoolService.abrirCajon(...args);
export const recuperarJobsHuerfanosSpool = (...args) => defaultPrintSpoolService.recuperarJobsHuerfanos(...args);
export const testImpresoraSpool = (...args) => defaultPrintSpoolService.testImpresora(...args);
