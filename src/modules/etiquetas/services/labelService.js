import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { LENGUAJES_IMPRESION, REFERENCIAS_TIPO, TIPOS_OPERACION_STOCK } from '../../../core/stateMachine.js';
import { createLabelExporter } from '../print/labelExporters.js';

/** Campos que cada elemento de plantilla puede referenciar, por entidad. */
export const CAMPOS_ETIQUETA_POR_ENTIDAD = Object.freeze({
  producto: ['producto_id', 'modelo', 'nombre', 'sku', 'codigo_barras', 'precio', 'precio_fmt', 'lote', 'entrega', 'copias'],
  stock_quant: ['quant_id', 'producto_id', 'modelo', 'nombre', 'sku', 'codigo_barras', 'ubicacion', 'lote', 'fecha_vencimiento', 'cantidad', 'precio', 'precio_fmt', 'copias'],
  lote: ['lote_id', 'producto_id', 'modelo', 'nombre', 'sku', 'codigo_barras', 'precio', 'precio_fmt', 'lote', 'fecha_vencimiento', 'entrega', 'copias'],
  operacion_stock: ['producto_id', 'modelo', 'nombre', 'sku', 'codigo_barras', 'precio', 'precio_fmt', 'lote', 'entrega', 'copias'],
  ubicacion: ['ubicacion_id', 'codigo', 'nombre', 'modelo', 'tipo', 'sku', 'codigo_barras', 'copias'],
  activo_fijo: ['activo_id', 'codigo', 'nombre', 'modelo', 'sku', 'codigo_barras', 'copias'],
  venta: ['venta_id', 'comprobante', 'cliente', 'domicilio', 'sku', 'codigo_barras', 'copias', 'canal', 'orden_externa', 'telefono', 'cp', 'tracking', 'transportista', 'bultos_total', 'envio_metodo'],
});

const TIPOS_ELEMENTO_ETIQUETA = ['text', 'barcode', 'qrcode'];

function validarElementosPlantilla(elementos, entidad) {
  if (!Array.isArray(elementos)) {
    throw Object.assign(new Error('Los elementos de la etiqueta deben ser una lista.'), { status: 400 });
  }
  const permitidos = new Set(CAMPOS_ETIQUETA_POR_ENTIDAD[entidad] || Object.values(CAMPOS_ETIQUETA_POR_ENTIDAD).flat());
  elementos.forEach((el, i) => {
    const nro = i + 1;
    const fail = (msg) => { throw Object.assign(new Error(`Elemento ${nro}: ${msg}`), { status: 400 }); };
    if (!el || typeof el !== 'object') fail('inválido.');
    const tipo = String(el.type || 'text').toLowerCase();
    if (!TIPOS_ELEMENTO_ETIQUETA.includes(tipo)) {
      fail(`tipo "${el.type}" no soportado (usá text, barcode o qrcode).`);
    }
    if (el.field && el.field !== 'fijo' && !permitidos.has(String(el.field))) {
      fail(`el campo "${el.field}" no existe para ${entidad}. Campos válidos: ${[...permitidos].join(', ')}.`);
    }
    if (tipo !== 'text' && !el.field) {
      fail('un código de barras/QR necesita un campo (ej. sku).');
    }
    for (const coord of ['x', 'y']) {
      if (el[coord] !== undefined && (!Number.isFinite(Number(el[coord])) || Number(el[coord]) < 0)) {
        fail(`la coordenada ${coord} debe ser un número ≥ 0.`);
      }
    }
  });
}

export const DEFAULT_BTW_ELEMENTOS = Object.freeze([
  { type: 'text', field: 'modelo', x: 0, y: 6, size: 24, font: 'arialbd.ttf', align: 'center' },
  { type: 'text', field: 'fijo', text: 'SKU:', x: 24, y: 38, size: 20, font: 'arialbd.ttf', align: 'left' },
  { type: 'text', field: 'sku', x: 0, y: 38, size: 20, font: 'consola.ttf', align: 'center' },
  { type: 'text', field: 'entrega', prefix: 'E:', x: 24, y: 38, size: 20, font: 'arialbd.ttf', align: 'right' },
  { type: 'barcode', field: 'sku', x: 0, y: 66, h: 28, narrow: 2, align: 'center' },
  { type: 'text', field: 'fijo', text: 'Lote:', x: 24, y: 106, size: 20, font: 'arialbd.ttf', align: 'left' },
  { type: 'text', field: 'lote', x: 0, y: 106, size: 20, font: 'consola.ttf', align: 'center' },
  { type: 'barcode', field: 'lote', x: 0, y: 134, h: 28, narrow: 2, align: 'center' },
]);

export const PRESET_LABEL_TEMPLATES = Object.freeze([
  {
    key: 'producto_sin_precio',
    nombre: 'Producto sin Precio (SKU + EAN)',
    entidad: 'producto',
    ancho_mm: 40,
    alto_mm: 24,
    gap_col_mm: 3,
    gap_fila_mm: 3,
    columnas: 2,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'modelo', x: 0, y: 8, size: 22, align: 'center' },
      { type: 'text', field: 'sku', prefix: 'SKU: ', x: 0, y: 40, size: 18, align: 'center' },
      { type: 'barcode', field: 'codigo_barras', x: 0, y: 74, h: 52, narrow: 2, align: 'center' },
      { type: 'text', field: 'codigo_barras', x: 0, y: 134, size: 16, align: 'center' },
    ],
  },
  {
    key: 'gondola_con_precio',
    nombre: 'Góndola / Vidriera con Precio',
    entidad: 'producto',
    ancho_mm: 60,
    alto_mm: 35,
    gap_col_mm: 3,
    gap_fila_mm: 3,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'modelo', x: 8, y: 12, size: 24, align: 'left' },
      { type: 'text', field: 'precio_fmt', x: 8, y: 52, size: 42, align: 'left' },
      { type: 'text', field: 'sku', prefix: 'SKU ', x: 8, y: 112, size: 18, align: 'left' },
      { type: 'barcode', field: 'codigo_barras', x: 8, y: 144, h: 48, narrow: 2, align: 'center' },
    ],
  },
  {
    key: 'ubicacion_estanteria',
    nombre: 'Ubicación de Depósito (QR + Código)',
    entidad: 'ubicacion',
    ancho_mm: 60,
    alto_mm: 40,
    gap_col_mm: 3,
    gap_fila_mm: 3,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'nombre', x: 8, y: 12, size: 24, align: 'left' },
      { type: 'text', field: 'codigo', x: 8, y: 48, size: 30, align: 'left' },
      { type: 'qrcode', field: 'codigo', x: 315, y: 10, size: 5, align: 'left' },
      { type: 'barcode', field: 'codigo_barras', x: 8, y: 150, h: 52, narrow: 2, align: 'center' },
      { type: 'text', field: 'codigo_barras', x: 0, y: 212, size: 16, align: 'center' },
    ],
  },
  {
    key: 'quant_lote',
    nombre: 'Stock Quant / Bulto Trazable',
    entidad: 'stock_quant',
    ancho_mm: 60,
    alto_mm: 40,
    gap_col_mm: 3,
    gap_fila_mm: 3,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'modelo', x: 8, y: 10, size: 22, align: 'left' },
      { type: 'text', field: 'ubicacion', prefix: 'UBIC: ', x: 8, y: 44, size: 20, align: 'left' },
      { type: 'text', field: 'lote', prefix: 'LOTE: ', x: 8, y: 76, size: 20, align: 'left' },
      { type: 'text', field: 'cantidad', prefix: 'CANT: ', x: 8, y: 108, size: 22, align: 'left' },
      { type: 'qrcode', field: 'codigo_barras', x: 340, y: 10, size: 5, align: 'left' },
      { type: 'barcode', field: 'codigo_barras', x: 8, y: 152, h: 44, narrow: 2, align: 'center' },
      { type: 'text', field: 'codigo_barras', x: 0, y: 204, size: 16, align: 'center' },
    ],
  },
  {
    key: 'bulto_despacho',
    nombre: 'Bulto / Despacho de Venta',
    entidad: 'venta',
    ancho_mm: 100,
    alto_mm: 60,
    gap_col_mm: 0,
    gap_fila_mm: 3,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'comprobante', prefix: 'PEDIDO ', x: 16, y: 18, size: 28, align: 'left' },
      { type: 'text', field: 'cliente', x: 16, y: 60, size: 24, align: 'left' },
      { type: 'text', field: 'domicilio', x: 16, y: 98, size: 20, align: 'left' },
      { type: 'barcode', field: 'codigo_barras', x: 16, y: 150, h: 64, narrow: 2, align: 'center' },
    ],
  },
  {
    key: 'par_calzado',
    nombre: 'Par de Calzado (un canal 40x20mm)',
    entidad: 'producto',
    ancho_mm: 40,
    alto_mm: 20,
    gap_col_mm: 0,
    gap_fila_mm: 2,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'nombre', x: 8, y: 6, size: 20, align: 'left' },
      { type: 'text', field: 'sku', prefix: 'SKU: ', x: 8, y: 36, size: 17, align: 'left' },
      { type: 'qrcode', field: 'sku', x: 208, y: 24, size: 3, align: 'left' },
      { type: 'barcode', field: 'codigo_barras', x: 8, y: 92, h: 40, narrow: 1, align: 'left' },
    ],
  },
  {
    key: 'doble_canal_50x30',
    nombre: 'Producto Doble Canal (50x30mm, 2 columnas)',
    entidad: 'producto',
    ancho_mm: 50,
    alto_mm: 30,
    gap_col_mm: 3,
    gap_fila_mm: 3,
    columnas: 2,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'modelo', x: 0, y: 8, size: 22, align: 'center' },
      { type: 'text', field: 'sku', prefix: 'SKU: ', x: 0, y: 42, size: 18, align: 'center' },
      { type: 'qrcode', field: 'sku', x: 288, y: 30, size: 3, align: 'left' },
      { type: 'barcode', field: 'codigo_barras', x: 0, y: 98, h: 54, narrow: 2, align: 'center' },
      { type: 'text', field: 'codigo_barras', x: 0, y: 164, size: 16, align: 'center' },
    ],
  },
  {
    key: 'envio_ecommerce_100x150',
    nombre: 'Envío Ecommerce (100x150mm, despacho)',
    entidad: 'venta',
    ancho_mm: 100,
    alto_mm: 150,
    gap_col_mm: 0,
    gap_fila_mm: 3,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'canal', prefix: 'Canal: ', x: 16, y: 16, size: 24, align: 'left' },
      { type: 'text', field: 'orden_externa', prefix: 'Orden: ', x: 16, y: 52, size: 22, align: 'left' },
      { type: 'qrcode', field: 'tracking', x: 600, y: 14, size: 5, align: 'left' },
      { type: 'text', field: 'comprobante', prefix: 'Comprobante: ', x: 16, y: 88, size: 20, align: 'left' },
      { type: 'text', field: 'cliente', x: 16, y: 128, size: 30, align: 'left' },
      { type: 'text', field: 'domicilio', x: 16, y: 176, size: 22, align: 'left' },
      { type: 'text', field: 'cp', prefix: 'CP: ', x: 16, y: 212, size: 20, align: 'left' },
      { type: 'text', field: 'telefono', x: 16, y: 212, size: 20, align: 'right' },
      { type: 'text', field: 'transportista', prefix: 'Transporte: ', x: 16, y: 248, size: 20, align: 'left' },
      { type: 'text', field: 'envio_metodo', prefix: 'Servicio: ', x: 16, y: 280, size: 18, align: 'left' },
      { type: 'text', field: 'tracking', prefix: 'Tracking: ', x: 16, y: 320, size: 26, align: 'left' },
      { type: 'barcode', field: 'tracking', x: 0, y: 362, h: 84, narrow: 3, align: 'center' },
      { type: 'text', field: 'bultos_total', prefix: 'Bultos: ', x: 16, y: 462, size: 20, align: 'left' },
    ],
  },
  {
    key: 'envio_ecommerce_100x100',
    nombre: 'Envío Ecommerce Compacto (100x100mm)',
    entidad: 'venta',
    ancho_mm: 100,
    alto_mm: 100,
    gap_col_mm: 0,
    gap_fila_mm: 3,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'cliente', x: 16, y: 14, size: 26, align: 'left' },
      { type: 'text', field: 'domicilio', x: 16, y: 54, size: 20, align: 'left' },
      { type: 'text', field: 'canal', prefix: 'Canal: ', x: 16, y: 88, size: 18, align: 'left' },
      { type: 'text', field: 'tracking', prefix: 'Tracking: ', x: 16, y: 118, size: 22, align: 'left' },
      { type: 'qrcode', field: 'tracking', x: 610, y: 110, size: 5, align: 'left' },
      { type: 'barcode', field: 'tracking', x: 0, y: 156, h: 76, narrow: 3, align: 'center' },
      { type: 'text', field: 'bultos_total', prefix: 'Bultos: ', x: 16, y: 248, size: 18, align: 'left' },
    ],
  },
  {
    key: 'activo_fijo',
    nombre: 'Etiqueta Patrimonial (Activo Fijo)',
    entidad: 'activo_fijo',
    ancho_mm: 50,
    alto_mm: 25,
    gap_col_mm: 3,
    gap_fila_mm: 3,
    columnas: 1,
    dpi: 203,
    elementos: [
      { type: 'text', field: 'nombre', x: 8, y: 10, size: 20, align: 'left' },
      { type: 'text', field: 'codigo', x: 8, y: 40, size: 22, align: 'left' },
      { type: 'barcode', field: 'codigo_barras', x: 8, y: 80, h: 42, narrow: 2, align: 'center' },
    ],
  },
]);

function formatPrecioArs(n) {
  const num = Number(n || 0);
  return `$ ${num.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export class LabelService {
  constructor({
    plantillaRepo = new BaseRepository({ model: MODELS.etiqueta_plantillas }),
    vProductoRepo = new BaseRepository({ table: 'v_productos' }),
    loteRepo = new BaseRepository({ model: MODELS.lotes }),
    operacionStockRepo = new BaseRepository({ model: MODELS.operaciones_stock }),
    opLineaRepo = new BaseRepository({ model: MODELS.operacion_stock_lineas }),
    ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones }),
    quantRepo = new BaseRepository({ model: MODELS.stock_quants }),
    listaPrecioItemRepo = new BaseRepository({ model: MODELS.lista_precio_items }),
    activoRepo = new BaseRepository({ model: MODELS.activos_fijos }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    exporterFactory = createLabelExporter,
  } = {}) {
    this.plantillaRepo = plantillaRepo;
    this.vProductoRepo = vProductoRepo;
    this.loteRepo = loteRepo;
    this.operacionStockRepo = operacionStockRepo;
    this.opLineaRepo = opLineaRepo;
    this.ubicacionRepo = ubicacionRepo;
    this.quantRepo = quantRepo;
    this.listaPrecioItemRepo = listaPrecioItemRepo;
    this.activoRepo = activoRepo;
    this.ventaRepo = ventaRepo;
    this.contactoRepo = contactoRepo;
    this.exporterFactory = exporterFactory;
  }

  getPresetTemplates() {
    return PRESET_LABEL_TEMPLATES.map((p) => ({
      ...p,
      elementos: p.elementos.map((e) => ({ ...e })),
      elementos_json: JSON.stringify(p.elementos, null, 2),
    }));
  }

  getDefaultBtwTemplate(entidad = 'producto') {
    return {
      id: null,
      nombre: 'Etiqueta Lote/SKU Estándar (40x24mm 2 col)',
      entidad,
      ancho_mm: 40,
      alto_mm: 24,
      gap_col_mm: 3,
      gap_fila_mm: 3,
      columnas: 2,
      dpi: 203,
      elementos: DEFAULT_BTW_ELEMENTOS.map(e => ({ ...e })),
      elementos_json: JSON.stringify(DEFAULT_BTW_ELEMENTOS),
      es_default: 1,
      activa: 1,
    };
  }

  _hydratePlantilla(row) {
    if (!row) return null;
    let elementos = [];
    try { elementos = JSON.parse(row.elementos_json || '[]'); } catch { elementos = []; }
    return { ...row, elementos };
  }

  listPlantillas({ entidad = null, incluir_inactivas = false } = {}) {
    const qb = this.plantillaRepo.query().orderBy('es_default', 'DESC').orderBy('id', 'ASC');
    if (entidad) qb.where('entidad', String(entidad));
    if (!incluir_inactivas) qb.where('activa', 1);
    return qb.all().map(r => this._hydratePlantilla(r));
  }

  getPlantillaById(id) {
    const row = this.plantillaRepo.findById(Number(id));
    return this._hydratePlantilla(row);
  }

  savePlantilla(b = {}, user = null) {
    const id = b.id ? Number(b.id) : null;
    const existing = id ? this.plantillaRepo.findById(id) : null;
    if (id && !existing) {
      const err = new Error('Plantilla de etiqueta no encontrada');
      err.status = 404;
      throw err;
    }

    const elementos = Array.isArray(b.elementos)
      ? b.elementos
      : (() => {
        if (typeof b.elementos_json === 'string') {
          try { return JSON.parse(b.elementos_json); } catch { throw new Error('elementos_json inválido'); }
        }
        return existing ? JSON.parse(existing.elementos_json || '[]') : DEFAULT_BTW_ELEMENTOS;
      })();

    const entidad = String(b.entidad ?? existing?.entidad ?? 'producto').trim() || 'producto';
    validarElementosPlantilla(elementos, entidad);
    const esDefault = b.es_default !== undefined ? (b.es_default ? 1 : 0) : (existing ? Number(existing.es_default || 0) : 0);

    const payload = {
      nombre: String(b.nombre ?? existing?.nombre ?? '').trim(),
      entidad,
      ancho_mm: Math.max(10, Number(b.ancho_mm ?? existing?.ancho_mm ?? 40)),
      alto_mm: Math.max(10, Number(b.alto_mm ?? existing?.alto_mm ?? 24)),
      gap_col_mm: Math.max(0, Number(b.gap_col_mm ?? existing?.gap_col_mm ?? 3)),
      gap_fila_mm: Math.max(0, Number(b.gap_fila_mm ?? existing?.gap_fila_mm ?? 3)),
      columnas: Math.max(1, Math.min(6, Math.floor(Number(b.columnas ?? existing?.columnas ?? 1)))),
      dpi: Number(b.dpi ?? existing?.dpi ?? 203),
      elementos_json: JSON.stringify(elementos),
      es_default: esDefault,
      activa: b.activa !== undefined ? (b.activa ? 1 : 0) : (existing ? Number(existing.activa ?? 1) : 1),
    };

    return this.plantillaRepo.transaction(() => {
      let savedId = id;
      if (existing) {
        this.plantillaRepo.validate(payload, { partial: true });
        this.plantillaRepo.update(existing.id, payload, user);
      } else {
        this.plantillaRepo.validate(payload);
        savedId = this.plantillaRepo.create(payload, user);
      }
      if (esDefault === 1) {
        for (const other of this.plantillaRepo.query().where('entidad', entidad).all()) {
          if (other.id !== savedId && Number(other.es_default)) {
            this.plantillaRepo.update(other.id, { es_default: 0 }, user);
          }
        }
      }
      return this.getPlantillaById(savedId);
    });
  }

  deletePlantilla(id, user = null) {
    const existing = this.plantillaRepo.findById(Number(id));
    if (!existing) {
      const err = new Error('Plantilla de etiqueta no encontrada');
      err.status = 404;
      throw err;
    }
    this.plantillaRepo.delete(existing.id, user);
    return { deleted: true, id: existing.id };
  }

  _buildListaPrecioMap(listaPrecioId = null) {
    if (!listaPrecioId || typeof this.listaPrecioItemRepo?.query !== 'function') return { byProd: new Map(), byPlt: new Map() };
    const rows = this.listaPrecioItemRepo.query().where('lista_precio_id', Number(listaPrecioId)).all();
    const byProd = new Map();
    const byPlt = new Map();
    for (const r of rows) {
      if (r.producto_id) byProd.set(Number(r.producto_id), r);
      else if (r.plantilla_id) byPlt.set(Number(r.plantilla_id), r);
    }
    return { byProd, byPlt };
  }

  resolveItemsForEntidad({ entidad = 'producto', ids = [], items = [], copias = 1, lista_precio_id = null, copias_segun_stock = false } = {}) {
    if (Array.isArray(items) && items.length > 0) {
      return items.map(it => ({
        ...it,
        codigo_barras: it.codigo_barras || it.sku || (it.producto_id ? String(it.producto_id) : ''),
        precio_fmt: it.precio_fmt || formatPrecioArs(it.precio || 0),
        copias: Math.max(1, Number(it.copias || copias || 1)),
      }));
    }

    const cleanIds = [...new Set((ids || []).map(Number).filter(Boolean))];
    if (cleanIds.length === 0) return [];
    const defaultCopies = Math.max(1, Number(copias || 1));
    const { byProd, byPlt } = this._buildListaPrecioMap(lista_precio_id);
    const resolvePrecio = (p) => {
      const base = Number(p.precio || 0);
      const rule = byProd.get(Number(p.id)) || byPlt.get(Number(p.plantilla_id));
      let val = base;
      if (rule) {
        if (rule.precio_fijo !== null && rule.precio_fijo !== undefined && Number(rule.precio_fijo) > 0) {
          val = Number(rule.precio_fijo);
        } else if (Number(rule.descuento_pct || 0) !== 0) {
          val = Number((base * (1 - Number(rule.descuento_pct) / 100)).toFixed(2));
        }
      }
      return { precio: val, precio_fmt: formatPrecioArs(val) };
    };

    if (entidad === 'ubicacion') {
      const ubics = this.ubicacionRepo.query().whereIn('id', cleanIds).all();
      return ubics.map((u) => {
        const code = u.codigo || `UBIC-${u.id}`;
        return {
          ubicacion_id: u.id,
          codigo: code,
          nombre: u.nombre || code,
          modelo: u.nombre || code,
          tipo: u.tipo || '',
          sku: code,
          codigo_barras: code,
          copias: defaultCopies,
        };
      });
    }

    if (entidad === 'stock_quant') {
      const quants = this.quantRepo.query().whereIn('id', cleanIds).all();
      const prodIds = [...new Set(quants.map((q) => Number(q.producto_id)).filter(Boolean))];
      const ubicIds = [...new Set(quants.map((q) => Number(q.ubicacion_id)).filter(Boolean))];
      const loteIds = [...new Set(quants.map((q) => Number(q.lote_id)).filter(Boolean))];

      const prods = prodIds.length ? this.vProductoRepo.query().whereIn('id', prodIds).all() : [];
      const ubics = ubicIds.length ? this.ubicacionRepo.query().whereIn('id', ubicIds).all() : [];
      const lotes = loteIds.length ? this.loteRepo.query().whereIn('id', loteIds).all() : [];

      const prodById = new Map(prods.map((p) => [Number(p.id), p]));
      const ubicById = new Map(ubics.map((u) => [Number(u.id), u]));
      const loteById = new Map(lotes.map((l) => [Number(l.id), l]));

      const mapped = quants.map((q) => {
        const p = prodById.get(Number(q.producto_id)) || {};
        const u = ubicById.get(Number(q.ubicacion_id)) || {};
        const l = loteById.get(Number(q.lote_id)) || {};
        const pr = resolvePrecio(p);
        return {
          quant_id: q.id,
          producto_id: q.producto_id,
          modelo: p.plantilla_nombre || p.nombre || '',
          nombre: p.nombre || '',
          sku: p.sku || p.codigo_barras || (p.id ? `PROD-${p.id}` : ''),
          codigo_barras: p.codigo_barras || p.sku || String(p.id || ''),
          ubicacion: u.codigo || u.nombre || '',
          lote: l.codigo || '',
          fecha_vencimiento: l.fecha_vencimiento || '',
          cantidad: Number(q.cantidad || 0),
          ...pr,
          copias: copias_segun_stock
            ? Math.max(0, Math.floor(Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)))
            : defaultCopies,
        };
      });
      return copias_segun_stock ? mapped.filter(it => it.copias > 0) : mapped;
    }

    if (entidad === 'activo_fijo') {
      const activos = this.activoRepo.query().whereIn('id', cleanIds).all();
      return activos.map((a) => {
        const code = a.codigo || `AF-${a.id}`;
        return {
          activo_id: a.id,
          codigo: code,
          nombre: a.nombre || '',
          modelo: a.nombre || '',
          sku: code,
          codigo_barras: code,
          copias: defaultCopies,
        };
      });
    }

    if (entidad === 'venta') {
      const ventas = this.ventaRepo.query().whereIn('id', cleanIds).all();
      const ctoIds = [...new Set(ventas.map((v) => Number(v.contacto_id)).filter(Boolean))];
      const ctos = ctoIds.length ? this.contactoRepo.query().whereIn('id', ctoIds).all() : [];
      const ctoById = new Map(ctos.map((c) => [Number(c.id), c]));

      // Despacho ecommerce: la operación de entrega vinculada a la venta
      // aporta tracking, transportista, bultos y servicio de envío.
      const opPorVenta = new Map();
      try {
        const opsEntrega = this.operacionStockRepo.query()
          .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
          .whereIn('referencia_id', cleanIds)
          .where('tipo', TIPOS_OPERACION_STOCK.ENTREGA)
          .orderBy('fecha', 'DESC')
          .orderBy('id', 'DESC')
          .all();
        for (const op of opsEntrega) {
          const vid = Number(op.referencia_id);
          if (!opPorVenta.has(vid)) opPorVenta.set(vid, op);
        }
        const transpIds = [...new Set([...opPorVenta.values()].map((o) => Number(o.transportista_id)).filter(Boolean))];
        if (transpIds.length) {
          for (const c of this.contactoRepo.query().whereIn('id', transpIds).all()) ctoById.set(Number(c.id), c);
        }
      } catch { /* sin operaciones enlazadas: el resto de campos va vacío */ }

      const canalDe = (v) => {
        const src = String(v.external_source || '').trim().toLowerCase();
        if (src === 'mercadolibre') return 'Mercado Libre';
        if (src === 'woocommerce') return 'WooCommerce';
        if (src === 'pos') return 'POS';
        if (src === 'mercadopago') return 'Mercado Pago';
        return src ? v.external_source : 'Interna';
      };

      return ventas.map((v) => {
        const c = ctoById.get(Number(v.contacto_id)) || {};
        const comp = v.numero || `VTA-${v.id}`;
        const opEntrega = opPorVenta.get(Number(v.id)) || {};
        return {
          venta_id: v.id,
          comprobante: comp,
          cliente: c.nombre || v.contacto_nombre || 'Consumidor Final',
          domicilio: [c.direccion, c.localidad, c.provincia].filter(Boolean).join(', '),
          sku: comp,
          codigo_barras: opEntrega.codigo_seguimiento || comp,
          copias: defaultCopies,
          canal: canalDe(v),
          orden_externa: String(v.meli_order_id || v.woo_id || v.external_id || ''),
          telefono: String(c.telefono || ''),
          cp: String(c.codigo_postal || ''),
          tracking: String(opEntrega.codigo_seguimiento || ''),
          transportista: opEntrega.transportista_id ? (ctoById.get(Number(opEntrega.transportista_id))?.nombre || '') : '',
          bultos_total: Number(opEntrega.bultos || 0) > 0 ? String(Number(opEntrega.bultos)) : '',
          envio_metodo: String(opEntrega.envio || ''),
        };
      });
    }

    if (entidad === 'lote') {
      const lotes = this.loteRepo.query().whereIn('id', cleanIds).all();
      const prodIds = [...new Set(lotes.map(l => Number(l.producto_id)).filter(Boolean))];
      const prods = prodIds.length ? this.vProductoRepo.query().whereIn('id', prodIds).all() : [];
      const prodById = new Map(prods.map(p => [Number(p.id), p]));
      const dispPorLote = new Map();
      if (copias_segun_stock && lotes.length) {
        for (const q of this.quantRepo.query().whereIn('lote_id', lotes.map(l => l.id)).all()) {
          const disp = Math.max(0, Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0));
          dispPorLote.set(Number(q.lote_id), (dispPorLote.get(Number(q.lote_id)) || 0) + disp);
        }
      }

      return lotes.map(l => {
        const p = prodById.get(Number(l.producto_id)) || {};
        const pr = resolvePrecio(p);
        return {
          lote_id: l.id,
          producto_id: l.producto_id,
          modelo: p.plantilla_nombre || p.nombre || '',
          nombre: p.nombre || '',
          sku: p.sku || p.codigo_barras || (p.id ? `PROD-${p.id}` : ''),
          codigo_barras: p.codigo_barras || p.sku || String(p.id || ''),
          ...pr,
          lote: l.codigo || '',
          fecha_vencimiento: l.fecha_vencimiento || '',
          entrega: '',
          copias: copias_segun_stock ? Math.max(0, Math.floor(dispPorLote.get(Number(l.id)) || 0)) : defaultCopies,
        };
      }).filter(it => !copias_segun_stock || it.copias > 0);
    }

    if (entidad === 'operacion_stock') {
      const op = this.operacionStockRepo.findById(cleanIds[0]);
      if (!op) return [];
      const lineas = this.opLineaRepo.query().where('operacion_id', op.id).all();
      const prodIds = [...new Set(lineas.map(l => Number(l.producto_id)).filter(Boolean))];
      const prods = prodIds.length ? this.vProductoRepo.query().whereIn('id', prodIds).all() : [];
      const prodById = new Map(prods.map(p => [Number(p.id), p]));

      return lineas.map(l => {
        const p = prodById.get(Number(l.producto_id)) || {};
        const pr = resolvePrecio(p);
        return {
          producto_id: l.producto_id,
          modelo: p.plantilla_nombre || p.nombre || l.descripcion || '',
          nombre: p.nombre || l.descripcion || '',
          sku: p.sku || p.codigo_barras || (p.id ? `PROD-${p.id}` : ''),
          codigo_barras: p.codigo_barras || p.sku || String(p.id || ''),
          ...pr,
          lote: l.lote || '',
          entrega: op.numero || `#${op.id}`,
          copias: Math.max(1, Math.round(Number(l.cantidad || defaultCopies))),
        };
      });
    }

    const prods = this.vProductoRepo.query().whereIn('id', cleanIds).all();
    const mappedProds = prods.map(p => {
      const pr = resolvePrecio(p);
      return {
        producto_id: p.id,
        modelo: p.plantilla_nombre || p.nombre || '',
        nombre: p.nombre || '',
        sku: p.sku || p.codigo_barras || `PROD-${p.id}`,
        codigo_barras: p.codigo_barras || p.sku || String(p.id || ''),
        ...pr,
        lote: '',
        entrega: '',
        copias: copias_segun_stock
          ? Math.max(0, Math.floor(Number(p.stock_disponible ?? p.stock ?? 0)))
          : defaultCopies,
      };
    });
    return copias_segun_stock ? mappedProds.filter(it => it.copias > 0) : mappedProds;
  }

  generarEtiquetas({
    plantilla_id = null,
    plantilla = null,
    lenguaje = LENGUAJES_IMPRESION.ZPL,
    entidad = 'producto',
    ids = [],
    items = [],
    copias = 1,
    lista_precio_id = null,
    copias_segun_stock = false,
  } = {}) {
    const tpl = plantilla
      ? plantilla
      : (plantilla_id
        ? this.getPlantillaById(plantilla_id)
        : (this.listPlantillas({ entidad })[0]
          || (['ubicacion', 'stock_quant', 'venta', 'activo_fijo'].includes(entidad)
            ? this.getPresetTemplates().find((p) => p.entidad === entidad)
            : null)
          || this.getDefaultBtwTemplate(entidad)));

    if (!tpl) {
      const err = new Error('Plantilla de etiqueta no encontrada');
      err.status = 404;
      throw err;
    }

    const resolvedItems = this.resolveItemsForEntidad({ entidad, ids, items, copias, lista_precio_id, copias_segun_stock });
    if (resolvedItems.length === 0) {
      throw new Error('No hay ítems para generar etiquetas.');
    }

    const lang = String(lenguaje || LENGUAJES_IMPRESION.ZPL).toUpperCase();
    const exporter = this.exporterFactory(lang);
    const output = exporter.exportar(tpl, resolvedItems);
    return {
      lenguaje: lang,
      plantilla: tpl,
      items: resolvedItems,
      output,
    };
  }
}

export const defaultLabelService = new LabelService();

export const listEtiquetaPlantillas = (...args) => defaultLabelService.listPlantillas(...args);
export const getEtiquetaPlantillaById = (...args) => defaultLabelService.getPlantillaById(...args);
export const saveEtiquetaPlantilla = (...args) => defaultLabelService.savePlantilla(...args);
export const deleteEtiquetaPlantilla = (...args) => defaultLabelService.deletePlantilla(...args);
export const generarEtiquetas = (...args) => defaultLabelService.generarEtiquetas(...args);
export const getDefaultBtwTemplate = (...args) => defaultLabelService.getDefaultBtwTemplate(...args);
export const getPresetLabelTemplates = (...args) => defaultLabelService.getPresetTemplates(...args);
