import fs from 'node:fs';
import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  inspectPdf, mergePdfs, splitPdf, annotatePdf, fillPdfForm,
  createPdfFromContent, convertImagesToPdf, convertCsvToPdf, createAcroFormPdf,
} from '../../../core/print/pdfToolkit.js';
import { getAdjunto, saveAdjunto } from '../../base/services/metaService.js';

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function getCategoria(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'imagen';
  if (m === 'application/pdf') return 'pdf';
  return 'otro';
}

/** Entidad dueña de un adjunto: etiqueta, ruta de detalle y campos de nombre visible. */
const ENTIDAD_RESOLVER = {
  venta: { label: 'Venta', table: 'ventas', href: (id) => `/ventas/${id}`, names: ['numero', 'codigo'] },
  compra: { label: 'Compra', table: 'compras', href: (id) => `/compras/${id}`, names: ['numero', 'codigo'] },
  movimiento: { label: 'Movimiento', table: 'cuentas', href: () => '/tesoreria', names: [] },
  pago: { label: 'Pago', table: 'pagos', href: () => '/tesoreria/pagos', names: ['numero'] },
  cobro: { label: 'Cobro', table: 'cobros', href: () => '/tesoreria/cobros', names: ['numero'] },
  orden: { label: 'Orden de producción', table: 'ordenes_produccion', href: (id) => `/ordenes/${id}`, names: ['codigo'] },
  orden_compra: { label: 'Orden de compra', table: 'ordenes_compra', href: (id) => `/ordenes-compra/${id}`, names: ['numero', 'codigo'] },
  operacion_stock: { label: 'Operación de stock', table: 'operaciones_stock', href: (id) => `/operaciones-stock/${id}`, names: ['numero'] },
  receta: { label: 'Receta', table: 'recetas', href: (id) => `/recetas/${id}`, names: ['nombre'] },
  pedido: { label: 'Requerimiento', table: 'requerimientos', href: (id) => `/requerimientos/${id}`, names: ['pedido', 'requerimiento'] },
  presupuesto: { label: 'Presupuesto', table: 'presupuestos', href: (id) => `/presupuestos/${id}`, names: ['titulo', 'nombre'] },
  contacto: { label: 'Contacto', table: 'contactos', href: (id) => `/contactos/${id}`, names: ['nombre', 'razon_social'] },
  plantilla: { label: 'Plantilla de producto', table: 'producto_plantillas', href: (id) => `/plantillas/${id}`, names: ['nombre'] },
  tarea: { label: 'Tarea', table: 'tareas', href: (id) => `/tareas/${id}`, names: ['titulo'] },
  proyecto: { label: 'Proyecto', table: 'proyectos', href: (id) => `/proyectos/${id}`, names: ['codigo', 'nombre'] },
  proyecto_documento: { label: 'Documento', table: 'proyecto_documentos', href: (id) => `/proyectos/documentos/${id}`, names: ['titulo', 'nombre'] },
  contrato: { label: 'Contrato', table: 'contratos', href: (id) => `/proyectos/contratos/${id}`, names: ['numero', 'titulo'] },
  carpeta: { label: 'Carpeta / Expediente', table: 'carpetas', href: () => '/proyectos/expedientes', names: ['nombre'] },
  convenio_cct: { label: 'Convenio CCT', table: 'convenios_cct', href: () => '/rrhh/convenios', names: ['nombre'] },
  mail_envio: { label: 'Correo enviado', table: 'mail_envios', href: () => '/configuracion/correo', names: ['asunto'] },
};

export function parsePageRange(raw, maxPage) {
  const out = [];
  for (const part of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = Math.max(1, Number(m[1]));
      const b = Math.min(maxPage, Number(m[2]));
      for (let i = a; i <= b; i++) out.push(i);
    } else if (/^\d+$/.test(part)) {
      const n = Number(part);
      if (n >= 1 && n <= maxPage) out.push(n);
    }
  }
  return [...new Set(out)];
}

/**
 * Gestión global de archivos y herramientas PDF nativas (dividir, fusionar, anotar y completar formularios).
 * Servicio stateless: solo conserva repositorios/helpers inyectados.
 */
export class ArchivoGestionService {
  constructor(deps = {}) {
    this.adjuntoRepo = deps.adjuntoRepo || new BaseRepository({ table: 'adjuntos' });
    this.getAdjuntoFn = deps.getAdjunto || getAdjunto;
    this.saveAdjuntoFn = deps.saveAdjunto || saveAdjunto;
  }

  _resolverEntidadAdjunto(entidadTipo, entidadId, cache) {
    const tipo = String(entidadTipo || '').trim();
    const id = Number(entidadId || 0);
    const def = ENTIDAD_RESOLVER[tipo];
    const label = def?.label || tipo || 'Archivo';
    const key = `${tipo}:${id}`;
    if (cache.has(key)) return cache.get(key);
    let result = { entidad_label: label, entidad_href: def?.href?.(id) || '', entidad_nombre: '' };
    if (def?.table && id > 0) {
      try {
        const row = new BaseRepository({ table: def.table }).findById(id);
        if (row) {
          const partes = (def.names || []).map(f => row[f]).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
          result = { ...result, entidad_nombre: partes.length > 1 ? `${partes[0]} · ${partes.slice(1).join(' · ')}` : String(partes[0] || '') };
        }
      } catch { /* tabla ausente en bases viejas: queda solo la etiqueta */ }
    }
    cache.set(key, result);
    return result;
  }

  listAllAdjuntos({ categoria = '', entidad_tipo = '', q = '' } = {}) {
    const qb = this.adjuntoRepo.query().orderBy('id', 'DESC');
    if (entidad_tipo) qb.where('entidad_tipo', String(entidad_tipo).trim());
    const cacheEntidades = new Map();
    let rows = qb.all().map((a) => {
      let existe = true;
      try {
        const resuelto = this.getAdjuntoFn(a.id);
        existe = Boolean(resuelto?.fullPath && fs.existsSync(resuelto.fullPath));
      } catch { existe = false; }
      return {
        ...a,
        existe,
        categoria: getCategoria(a.mime_type),
        ...this._resolverEntidadAdjunto(a.entidad_tipo, a.entidad_id, cacheEntidades),
      };
    });
    if (categoria) rows = rows.filter((a) => a.categoria === categoria);
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      rows = rows.filter((a) => `${a.nombre_original} ${a.entidad_tipo} ${a.autor_nombre}`.toLowerCase().includes(term));
    }
    return rows;
  }

  _readPdfBuffer(adjuntoId) {
    const adj = this.getAdjuntoFn(Number(adjuntoId));
    if (!adj || !fs.existsSync(adj.fullPath)) throw badRequest('Archivo adjunto no encontrado.', 404);
    const buf = fs.readFileSync(adj.fullPath);
    if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') throw badRequest('El archivo seleccionado no es un PDF.');
    return { adj, buf };
  }

  _savePdfResult({ buf, nombre, entidad_tipo, entidad_id, user }) {
    const safeName = String(nombre || 'documento.pdf').trim().replace(/\.pdf$/i, '') + '.pdf';
    const id = this.saveAdjuntoFn({
      tipo: entidad_tipo || 'carpeta',
      id: Number(entidad_id) || 1,
      nombre: safeName,
      mime_type: 'application/pdf',
      data_base64: buf.toString('base64'),
      user,
    });
    return { id, nombre: safeName, tamano: buf.length };
  }

  inspectAdjuntoPdf(adjuntoId) {
    const { adj, buf } = this._readPdfBuffer(adjuntoId);
    return { id: adj.id, nombre: adj.nombre_original, ...inspectPdf(buf) };
  }

  mergeAdjuntosPdf({ adjunto_ids = [], nombre = 'fusionado.pdf', entidad_tipo, entidad_id } = {}, user = null) {
    const ids = Array.isArray(adjunto_ids) ? adjunto_ids.map(Number).filter(Boolean) : [];
    if (ids.length < 2) throw badRequest('Seleccioná al menos 2 archivos PDF para fusionar.');
    const loaded = ids.map((id) => this._readPdfBuffer(id));
    const mergedBuf = mergePdfs(loaded.map((l) => l.buf));
    const first = loaded[0].adj;
    return this._savePdfResult({
      buf: mergedBuf,
      nombre,
      entidad_tipo: entidad_tipo || first.entidad_tipo,
      entidad_id: entidad_id || first.entidad_id,
      user,
    });
  }

  splitAdjuntoPdf({ adjunto_id, paginas = '1', nombre = '', entidad_tipo, entidad_id } = {}, user = null) {
    const { adj, buf } = this._readPdfBuffer(adjunto_id);
    const info = inspectPdf(buf);
    const pageList = Array.isArray(paginas) ? paginas.map(Number) : parsePageRange(paginas, info.pageCount);
    if (!pageList.length) throw badRequest(`Indicá páginas válidas entre 1 y ${info.pageCount} (ej: 1-2,4).`);
    const outBuf = splitPdf(buf, pageList);
    return this._savePdfResult({
      buf: outBuf,
      nombre: nombre || `${adj.nombre_original.replace(/\.pdf$/i, '')}-pags.pdf`,
      entidad_tipo: entidad_tipo || adj.entidad_tipo,
      entidad_id: entidad_id || adj.entidad_id,
      user,
    });
  }

  annotateAdjuntoPdf({ adjunto_id, anotaciones = [], nombre = '', entidad_tipo, entidad_id } = {}, user = null) {
    const { adj, buf } = this._readPdfBuffer(adjunto_id);
    const outBuf = annotatePdf(buf, anotaciones);
    return this._savePdfResult({
      buf: outBuf,
      nombre: nombre || `${adj.nombre_original.replace(/\.pdf$/i, '')}-anotado.pdf`,
      entidad_tipo: entidad_tipo || adj.entidad_tipo,
      entidad_id: entidad_id || adj.entidad_id,
      user,
    });
  }

  fillAdjuntoPdfForm({ adjunto_id, valores = {}, nombre = '', entidad_tipo, entidad_id } = {}, user = null) {
    const { adj, buf } = this._readPdfBuffer(adjunto_id);
    const outBuf = fillPdfForm(buf, valores);
    return this._savePdfResult({
      buf: outBuf,
      nombre: nombre || `${adj.nombre_original.replace(/\.pdf$/i, '')}-completado.pdf`,
      entidad_tipo: entidad_tipo || adj.entidad_tipo,
      entidad_id: entidad_id || adj.entidad_id,
      user,
    });
  }

  createPdfFromText({ title = 'Documento', bodyText = '', bodyHtml = '', nombre = '', entidad_tipo, entidad_id } = {}, user = null) {
    const outBuf = createPdfFromContent({ title, bodyText, bodyHtml });
    return this._savePdfResult({ buf: outBuf, nombre: nombre || `${title}.pdf`, entidad_tipo, entidad_id, user });
  }

  createAcroFormPdfAdjunto({ title = 'Formulario', subtitle = '', fields = [], nombre = '', entidad_tipo, entidad_id } = {}, user = null) {
    const outBuf = createAcroFormPdf({ title, subtitle, fields });
    return this._savePdfResult({ buf: outBuf, nombre: nombre || `${title}-formulario.pdf`, entidad_tipo, entidad_id, user });
  }

  convertToPdfAdjunto({ mode = 'images', images = [], csvText = '', text = '', adjunto_id = null, title = '', nombre = '', entidad_tipo, entidad_id } = {}, user = null) {
    if (mode === 'adjunto_imagen' && adjunto_id) {
      const adj = this.getAdjuntoFn(Number(adjunto_id));
      if (!adj || !fs.existsSync(adj.fullPath)) throw badRequest('Archivo imagen no encontrado.', 404);
      const mime = String(adj.mime_type || '').toLowerCase();
      if (!mime.startsWith('image/')) throw badRequest('El archivo seleccionado no es una imagen.');
      const dataUrl = `data:${mime};base64,${fs.readFileSync(adj.fullPath).toString('base64')}`;
      const outBuf = convertImagesToPdf([dataUrl], { title: title || adj.nombre_original });
      return this._savePdfResult({
        buf: outBuf,
        nombre: nombre || `${adj.nombre_original.replace(/\.[^.]+$/, '')}.pdf`,
        entidad_tipo: entidad_tipo || adj.entidad_tipo,
        entidad_id: entidad_id || adj.entidad_id,
        user,
      });
    }
    if (mode === 'csv') {
      const outBuf = convertCsvToPdf(csvText, { title: title || 'Tabla CSV' });
      return this._savePdfResult({ buf: outBuf, nombre: nombre || `${title || 'tabla'}.pdf`, entidad_tipo, entidad_id, user });
    }
    if (mode === 'text') {
      const outBuf = createPdfFromContent({ title: title || 'Documento', bodyText: text });
      return this._savePdfResult({ buf: outBuf, nombre: nombre || `${title || 'documento'}.pdf`, entidad_tipo, entidad_id, user });
    }
    const outBuf = convertImagesToPdf(images, { title });
    return this._savePdfResult({ buf: outBuf, nombre: nombre || `${title || 'imagenes'}.pdf`, entidad_tipo, entidad_id, user });
  }
}

export const defaultArchivoGestionService = new ArchivoGestionService();
