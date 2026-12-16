import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { TIPOS_CUENTA_TESORERIA } from '../../../core/stateMachine.js';

export const terminoPagoRepo = new BaseRepository({ model: MODELS.terminos_pago, defaultOrder: 'dias ASC, nombre ASC' });
export const metodoPagoRepo = new BaseRepository({ model: MODELS.metodos_pago, defaultOrder: 'nombre ASC' });
export const listaPrecioRepo = new BaseRepository({ model: MODELS.listas_precios, defaultOrder: 'es_default DESC, nombre ASC' });
export const listaPrecioItemRepo = new BaseRepository({ model: MODELS.lista_precio_items, defaultOrder: 'id ASC' });
export const productoProveedorRepo = new BaseRepository({ model: MODELS.producto_proveedores, defaultOrder: 'prioridad ASC, id ASC' });
export const productoProveedorPresentacionRepo = new BaseRepository({ model: MODELS.producto_proveedor_presentaciones, defaultOrder: 'prioridad ASC, cantidad_paquete ASC, id ASC' });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });

// ── Términos de Pago ──────────────────────────────────────────────────────────

export function listTerminosPago({ solo_activos = false } = {}) {
  const q = terminoPagoRepo.query();
  if (solo_activos) q.where('activo', 1);
  return q.orderBy('dias', 'ASC').orderBy('nombre', 'ASC').all();
}

export function createTerminoPago(b = {}) {
  const nombre = String(b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre del término de pago es obligatorio');
  const dias = Math.max(0, Math.round(Number(b.dias) || 0));
  let cuotasJson = '[]';
  if (Array.isArray(b.cuotas)) cuotasJson = JSON.stringify(b.cuotas);
  else if (typeof b.cuotas_json === 'string' && b.cuotas_json.trim()) cuotasJson = b.cuotas_json.trim();
  return terminoPagoRepo.create({
    nombre,
    dias,
    cuotas_json: cuotasJson,
    descripcion: String(b.descripcion || '').trim(),
    activo: b.activo === false || b.activo === 0 ? 0 : 1,
  });
}

export function updateTerminoPago(id, b = {}) {
  const row = terminoPagoRepo.findById(id);
  if (!row) return false;
  const patch = {};
  if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || row.nombre;
  if (b.dias !== undefined) patch.dias = Math.max(0, Math.round(Number(b.dias) || 0));
  if (Array.isArray(b.cuotas)) patch.cuotas_json = JSON.stringify(b.cuotas);
  else if (b.cuotas_json !== undefined) patch.cuotas_json = String(b.cuotas_json || '[]');
  if (b.descripcion !== undefined) patch.descripcion = String(b.descripcion || '').trim();
  if (b.activo !== undefined) patch.activo = b.activo ? 1 : 0;
  terminoPagoRepo.update(id, patch);
  return true;
}

export function deleteTerminoPago(id) {
  return terminoPagoRepo.delete(id);
}

export function calcularFechaVencimiento(fechaBase, terminoPagoId) {
  const base = String(fechaBase || '').trim() || new Date().toISOString().slice(0, 10);
  if (!terminoPagoId) return '';
  const term = terminoPagoRepo.findById(Number(terminoPagoId));
  if (!term) return '';
  let dias = Number(term.dias) || 0;
  if (dias === 0 && term.cuotas_json) {
    try {
      const cuotas = JSON.parse(term.cuotas_json);
      if (Array.isArray(cuotas) && cuotas.length) {
        dias = Math.max(...cuotas.map(c => Number(c.dias) || 0));
      }
    } catch { /* ignore */ }
  }
  const dt = new Date(`${base.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return base;
  dt.setUTCDate(dt.getUTCDate() + Math.max(0, dias));
  return dt.toISOString().slice(0, 10);
}

// ── Métodos de Pago ───────────────────────────────────────────────────────────

export function listMetodosPago({ solo_activos = false } = {}) {
  const q = metodoPagoRepo.query('mp')
    .select('mp.*', "COALESCE(c.nombre, '') as cuenta_nombre")
    .leftJoin('cuentas', 'c', 'c.id', 'mp.cuenta_id');
  if (solo_activos) q.where('mp.activo', 1);
  return q.orderBy('mp.nombre', 'ASC').all();
}

export function createMetodoPago(b = {}) {
  const nombre = String(b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre del método de pago es obligatorio');
  const validTipos = new Set(['efectivo', 'banco', 'cheque', 'digital', 'otro']);
  const tipo = validTipos.has(b.tipo) ? b.tipo : TIPOS_CUENTA_TESORERIA.BANCO;
  return metodoPagoRepo.create({
    nombre,
    tipo,
    cuenta_id: b.cuenta_id ? Number(b.cuenta_id) : null,
    requiere_referencia: b.requiere_referencia ? 1 : 0,
    activo: b.activo === false || b.activo === 0 ? 0 : 1,
  });
}

export function updateMetodoPago(id, b = {}) {
  const row = metodoPagoRepo.findById(id);
  if (!row) return false;
  const validTipos = new Set(['efectivo', 'banco', 'cheque', 'digital', 'otro']);
  const patch = {};
  if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || row.nombre;
  if (b.tipo !== undefined && validTipos.has(b.tipo)) patch.tipo = b.tipo;
  if (b.cuenta_id !== undefined) patch.cuenta_id = b.cuenta_id ? Number(b.cuenta_id) : null;
  if (b.requiere_referencia !== undefined) patch.requiere_referencia = b.requiere_referencia ? 1 : 0;
  if (b.activo !== undefined) patch.activo = b.activo ? 1 : 0;
  metodoPagoRepo.update(id, patch);
  return true;
}

export function deleteMetodoPago(id) {
  return metodoPagoRepo.delete(id);
}

// ── Listas de Precios ─────────────────────────────────────────────────────────

export function listListasPrecios({ solo_activos = false } = {}) {
  const qb = listaPrecioRepo.query('lp')
    .select('lp.*', '(SELECT COUNT(*) FROM lista_precio_items i WHERE i.lista_precio_id = lp.id) as cantidad_items')
    .orderBy('lp.es_default', 'DESC')
    .orderBy('lp.nombre', 'ASC');
  if (solo_activos) qb.where('lp.activo', 1);
  return qb.all();
}

export function getListaPrecioById(id) {
  const lista = listaPrecioRepo.findById(id);
  if (!lista) return null;
  const items = listaPrecioItemRepo.query('i')
    .select(
      'i.*',
      "COALESCE(p.nombre, '') as producto_nombre",
      "COALESCE(p.sku, '') as sku",
      'COALESCE(p.precio, 0) as precio_catalogo',
      "COALESCE(pt.nombre, '') as plantilla_nombre"
    )
    .leftJoin('productos', 'p', 'p.id', 'i.producto_id')
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'i.plantilla_id')
    .where('i.lista_precio_id', Number(id))
    .orderBy('i.id', 'ASC')
    .all();
  return { ...lista, items };
}

export function createListaPrecio(b = {}) {
  const nombre = String(b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre de la lista de precios es obligatorio');
  return listaPrecioRepo.transaction(() => {
    const esDefault = b.es_default ? 1 : 0;
    if (esDefault) listaPrecioRepo.query().update({ es_default: 0 });
    const id = listaPrecioRepo.create({
      nombre,
      moneda: String(b.moneda || 'ARS').trim().toUpperCase(),
      descuento_pct: Number(b.descuento_pct) || 0,
      recargo_pct: Number(b.recargo_pct) || 0,
      es_default: esDefault,
      activo: b.activo === false || b.activo === 0 ? 0 : 1,
      observaciones: String(b.observaciones || '').trim(),
    });
    if (Array.isArray(b.items)) replaceListaItems(id, b.items);
    return id;
  });
}

export function updateListaPrecio(id, b = {}) {
  const row = listaPrecioRepo.findById(id);
  if (!row) return false;
  return listaPrecioRepo.transaction(() => {
    const patch = {};
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || row.nombre;
    if (b.moneda !== undefined) patch.moneda = String(b.moneda || 'ARS').trim().toUpperCase();
    if (b.descuento_pct !== undefined) patch.descuento_pct = Number(b.descuento_pct) || 0;
    if (b.recargo_pct !== undefined) patch.recargo_pct = Number(b.recargo_pct) || 0;
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    if (b.activo !== undefined) patch.activo = b.activo ? 1 : 0;
    if (b.es_default !== undefined) {
      patch.es_default = b.es_default ? 1 : 0;
      if (patch.es_default) listaPrecioRepo.query().where('id', '!=', Number(id)).update({ es_default: 0 });
    }
    if (Object.keys(patch).length) listaPrecioRepo.update(id, patch);
    if (Array.isArray(b.items)) replaceListaItems(Number(id), b.items);
    return true;
  });
}

function replaceListaItems(listaId, items) {
  listaPrecioItemRepo.query().where('lista_precio_id', Number(listaId)).delete();
  for (const it of items) {
    const prodId = it.producto_id ? Number(it.producto_id) : null;
    const ptId = it.plantilla_id ? Number(it.plantilla_id) : null;
    if (!prodId && !ptId) continue;
    const precioFijo = it.precio_fijo !== undefined && it.precio_fijo !== '' && it.precio_fijo !== null
      ? Number(it.precio_fijo)
      : null;
    listaPrecioItemRepo.create({
      lista_precio_id: Number(listaId),
      producto_id: prodId,
      plantilla_id: ptId,
      precio_fijo: precioFijo,
      descuento_pct: Number(it.descuento_pct) || 0,
      cantidad_minima: Math.max(0, Number(it.cantidad_minima) || 1),
    });
  }
}

export function listListaPrecioItemsByPlantilla(plantillaId) {
  const ptId = Number(plantillaId);
  if (!ptId) return [];
  const all = listaPrecioItemRepo.query('i')
    .select(
      'i.*',
      "COALESCE(lp.nombre, '') as lista_nombre",
      "COALESCE(p.nombre, '') as producto_nombre",
      "COALESCE(p.sku, '') as sku",
      'COALESCE(p.precio, 0) as precio_catalogo',
      'p.plantilla_id as producto_plantilla_id',
      "COALESCE(pt.nombre, '') as plantilla_nombre"
    )
    .leftJoin('listas_precios', 'lp', 'lp.id', 'i.lista_precio_id')
    .leftJoin('productos', 'p', 'p.id', 'i.producto_id')
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'i.plantilla_id')
    .orderBy('i.id', 'ASC')
    .all();
  return all.filter(r => Number(r.plantilla_id) === ptId || Number(r.producto_plantilla_id) === ptId);
}

export function addListaPrecioItem(listaId, it = {}) {
  const prodId = it.producto_id ? Number(it.producto_id) : null;
  const ptId = it.plantilla_id ? Number(it.plantilla_id) : null;
  if (!prodId && !ptId) throw new Error('Debe indicar un producto o plantilla');
  const precioFijo = it.precio_fijo !== undefined && it.precio_fijo !== '' && it.precio_fijo !== null
    ? Number(it.precio_fijo)
    : null;
  return listaPrecioItemRepo.create({
    lista_precio_id: Number(listaId),
    producto_id: prodId,
    plantilla_id: ptId,
    precio_fijo: precioFijo,
    descuento_pct: Number(it.descuento_pct) || 0,
    cantidad_minima: Math.max(0, Number(it.cantidad_minima) || 1),
  });
}

export function updateListaPrecioItem(itemId, it = {}) {
  const row = listaPrecioItemRepo.findById(itemId);
  if (!row) return false;
  const prodId = it.producto_id !== undefined ? (it.producto_id ? Number(it.producto_id) : null) : row.producto_id;
  const ptId = it.plantilla_id !== undefined ? (it.plantilla_id ? Number(it.plantilla_id) : null) : row.plantilla_id;
  if (!prodId && !ptId) throw new Error('Debe indicar un producto o plantilla');
  const precioFijo = it.precio_fijo !== undefined
    ? (it.precio_fijo !== '' && it.precio_fijo !== null ? Number(it.precio_fijo) : null)
    : row.precio_fijo;
  listaPrecioItemRepo.update(itemId, {
    lista_precio_id: it.lista_precio_id ? Number(it.lista_precio_id) : row.lista_precio_id,
    producto_id: prodId,
    plantilla_id: ptId,
    precio_fijo: precioFijo,
    descuento_pct: it.descuento_pct !== undefined ? (Number(it.descuento_pct) || 0) : row.descuento_pct,
    cantidad_minima: it.cantidad_minima !== undefined ? Math.max(0, Number(it.cantidad_minima) || 1) : row.cantidad_minima,
  });
  return true;
}

export function deleteListaPrecioItem(itemId) {
  return listaPrecioItemRepo.delete(itemId);
}

export function deleteListaPrecio(id) {
  return listaPrecioRepo.delete(id);
}

export function resolverPrecioLista({ lista_precio_id = null, contacto_id = null, producto_id = null, cantidad = 1, precio_base = null } = {}) {
  const prod = producto_id
    ? productoRepo.query().select('id', 'plantilla_id', 'precio').where('id', Number(producto_id)).get()
    : null;
  const base = precio_base !== null && precio_base !== undefined
    ? Number(precio_base) || 0
    : Number(prod?.precio || 0);

  let lpId = lista_precio_id ? Number(lista_precio_id) : null;
  if (!lpId && contacto_id) {
    const c = contactoRepo.query().select('lista_precio_id').where('id', Number(contacto_id)).get();
    if (c?.lista_precio_id) lpId = Number(c.lista_precio_id);
  }
  let lista = lpId
    ? listaPrecioRepo.query().where('id', lpId).where('activo', 1).get()
    : null;
  if (!lista) {
    lista = listaPrecioRepo.query().where('es_default', 1).where('activo', 1).limit(1).get() || null;
  }
  if (!lista) {
    return {
      lista_precio_id: null,
      lista_nombre: 'Catálogo',
      precio_base: Number(base.toFixed(2)),
      precio_unitario: Number(base.toFixed(2)),
      descuento_aplicado_pct: 0,
      origen: 'catalogo',
    };
  }

  const qty = Math.max(0, Number(cantidad) || 1);
  let regla = null;
  if (prod?.id) {
    regla = listaPrecioItemRepo.query()
      .where('lista_precio_id', lista.id)
      .where('producto_id', prod.id)
      .where('cantidad_minima', '<=', qty)
      .orderBy('cantidad_minima', 'DESC')
      .orderBy('id', 'DESC')
      .limit(1)
      .get();
  }
  if (!regla && prod?.plantilla_id) {
    regla = listaPrecioItemRepo.query()
      .where('lista_precio_id', lista.id)
      .whereNull('producto_id')
      .where('plantilla_id', prod.plantilla_id)
      .where('cantidad_minima', '<=', qty)
      .orderBy('cantidad_minima', 'DESC')
      .orderBy('id', 'DESC')
      .limit(1)
      .get();
  }

  let precioFinal = base;
  let origen = 'lista_global';
  let descAplicado = 0;

  if (regla) {
    if (regla.precio_fijo !== null && regla.precio_fijo !== undefined) {
      precioFinal = Number(regla.precio_fijo) || 0;
      origen = 'regla_precio_fijo';
      descAplicado = base > 0 ? Number((((base - precioFinal) / base) * 100).toFixed(2)) : 0;
    } else {
      descAplicado = Number(regla.descuento_pct) || 0;
      precioFinal = base * (1 - descAplicado / 100);
      origen = 'regla_descuento';
    }
  } else {
    const descGlobal = Number(lista.descuento_pct) || 0;
    const recGlobal = Number(lista.recargo_pct) || 0;
    precioFinal = base * (1 - descGlobal / 100) * (1 + recGlobal / 100);
    descAplicado = Number((descGlobal - recGlobal).toFixed(2));
  }

  return {
    lista_precio_id: lista.id,
    lista_nombre: lista.nombre,
    precio_base: Number(base.toFixed(2)),
    precio_unitario: Number(Math.max(0, precioFinal).toFixed(2)),
    descuento_aplicado_pct: descAplicado,
    origen,
  };
}

export function getContactoCondiciones(contactoId) {
  if (!contactoId) return null;
  const c = contactoRepo.query()
    .select('id', 'nombre', 'termino_pago_id', 'termino_pago_compra_id', 'metodo_pago_id', 'lista_precio_id')
    .where('id', Number(contactoId))
    .get();
  if (!c) return null;
  const termino = c.termino_pago_id ? terminoPagoRepo.findById(c.termino_pago_id) : null;
  const terminoCompra = c.termino_pago_compra_id ? terminoPagoRepo.findById(c.termino_pago_compra_id) : null;
  const metodo = c.metodo_pago_id ? metodoPagoRepo.findById(c.metodo_pago_id) : null;
  const lista = c.lista_precio_id ? listaPrecioRepo.findById(c.lista_precio_id) : null;
  return {
    contacto_id: c.id,
    termino_pago_id: c.termino_pago_id || null,
    termino_pago_compra_id: c.termino_pago_compra_id || null,
    metodo_pago_id: c.metodo_pago_id || null,
    lista_precio_id: c.lista_precio_id || null,
    termino_pago: termino,
    termino_pago_compra: terminoCompra,
    metodo_pago: metodo,
    lista_precio: lista,
  };
}

// ── Tarifas de Compra por Variante / Plantilla y Proveedor ────────────────────

function parseProductoIdsJson(raw, fallbackProductoId = null) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch { /* ignore */ }
  }
  const ids = [...new Set(list.map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (!ids.length && fallbackProductoId) {
    const fb = Number(fallbackProductoId);
    if (Number.isInteger(fb) && fb > 0) ids.push(fb);
  }
  return ids;
}

// ── Presentaciones por tarifa de proveedor (paquetes) ─────────────────────────

function sanitizePresentacionInput(b = {}) {
  const denominacion = String(b.denominacion || '').trim();
  const cantidadPaquete = Number(b.cantidad_paquete);
  if (!denominacion) throw new Error('La denominación de la presentación es obligatoria');
  if (!(cantidadPaquete > 0)) throw new Error('La cantidad por paquete debe ser mayor a cero');
  return {
    denominacion,
    cantidad_paquete: Number(cantidadPaquete.toFixed(4)),
    precio_paquete: Math.max(0, Number(b.precio_paquete) || 0),
    codigo_proveedor: String(b.codigo_proveedor || '').trim(),
    prioridad: Math.max(1, Math.round(Number(b.prioridad) || 1)),
    activo: b.activo === false || b.activo === 0 ? 0 : 1,
  };
}

export function listPresentacionesPorTarifa(tarifaId) {
  const id = Number(tarifaId);
  if (!id) return [];
  return productoProveedorPresentacionRepo.query()
    .where('producto_proveedor_id', id)
    .orderBy('prioridad', 'ASC')
    .orderBy('cantidad_paquete', 'ASC')
    .orderBy('id', 'ASC')
    .all();
}

export function createPresentacionProveedor(b = {}) {
  const tarifaId = Number(b.producto_proveedor_id || 0);
  if (!tarifaId || !productoProveedorRepo.findById(tarifaId)) throw new Error('La tarifa indicada no existe');
  return productoProveedorPresentacionRepo.create({
    producto_proveedor_id: tarifaId,
    ...sanitizePresentacionInput(b),
  });
}

export function updatePresentacionProveedor(id, b = {}) {
  const existing = productoProveedorPresentacionRepo.findById(Number(id));
  if (!existing) return false;
  productoProveedorPresentacionRepo.update(Number(id), {
    denominacion: b.denominacion !== undefined ? String(b.denominacion || '').trim() || existing.denominacion : existing.denominacion,
    cantidad_paquete: b.cantidad_paquete !== undefined ? Math.max(0.0001, Number(b.cantidad_paquete) || existing.cantidad_paquete) : existing.cantidad_paquete,
    precio_paquete: b.precio_paquete !== undefined ? Math.max(0, Number(b.precio_paquete) || 0) : existing.precio_paquete,
    codigo_proveedor: b.codigo_proveedor !== undefined ? String(b.codigo_proveedor || '').trim() : (existing.codigo_proveedor || ''),
    prioridad: b.prioridad !== undefined ? Math.max(1, Math.round(Number(b.prioridad) || 1)) : existing.prioridad,
    activo: b.activo !== undefined ? (b.activo === false || b.activo === 0 ? 0 : 1) : existing.activo,
  });
  return true;
}

export function deletePresentacionProveedor(id) {
  return productoProveedorPresentacionRepo.delete(Number(id));
}

function replacePresentacionesDeTarifa(tarifaId, presentaciones = []) {
  productoProveedorPresentacionRepo.query().where('producto_proveedor_id', Number(tarifaId)).delete();
  for (const pres of presentaciones) {
    productoProveedorPresentacionRepo.create({
      producto_proveedor_id: Number(tarifaId),
      ...sanitizePresentacionInput(pres),
    });
  }
}

/**
 * Normaliza una cantidad de compra (unidades base) al mínimo de la tarifa,
 * a su múltiplo y, si hay presentación elegida, a paquetes enteros.
 */
export function normalizarCantidadCompra(cantidad, { cantidad_minima = 1, multiplo_compra = 1, cantidad_paquete = 1 } = {}) {
  let q = Math.max(0, Number(cantidad) || 0);
  if (q <= 0) return 0;
  const min = Math.max(0, Number(cantidad_minima) || 0);
  const mult = Math.max(1, Number(multiplo_compra) || 1);
  const paq = Math.max(1, Number(cantidad_paquete) || 1);
  q = Math.max(q, min);
  const esEntero = (n) => Math.abs(n - Math.round(n)) < 1e-9;
  if (paq > 1 && mult > 1 && esEntero(paq) && esEntero(mult)) {
    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
    const paso = (paq * mult) / gcd(Math.round(paq), Math.round(mult));
    q = Math.ceil(q / paso) * paso;
  } else if (paq > 1) {
    q = Math.ceil(q / paq) * paq;
  } else if (mult > 1) {
    q = Math.ceil(q / mult) * mult;
  }
  return Number(q.toFixed(4));
}

/** Presentación automática para generadores: menor precio por unidad entre las alcanzables. */
export function elegirPresentacionAutomatica(presentaciones = [], cantidadObjetivo = 1) {
  const activas = (presentaciones || []).filter(pr => Number(pr.activo ?? 1) !== 0 && Number(pr.cantidad_paquete) > 0);
  if (!activas.length) return null;
  const objetivo = Math.max(0, Number(cantidadObjetivo) || 0);
  const menorPaquete = Math.min(...activas.map(pr => Number(pr.cantidad_paquete)));
  const alcanzables = activas.filter(pr => Number(pr.cantidad_paquete) <= Math.max(objetivo, menorPaquete));
  const ratio = (pr) => {
    const pp = Number(pr.precio_paquete) || 0;
    return pp > 0 ? pp / Number(pr.cantidad_paquete) : Number.POSITIVE_INFINITY;
  };
  return [...alcanzables].sort((a, b) =>
    (ratio(a) - ratio(b))
    || (Number(b.cantidad_paquete) - Number(a.cantidad_paquete))
    || (Number(a.prioridad || 1) - Number(b.prioridad || 1))
    || (Number(a.id) - Number(b.id)),
  )[0] || null;
}

/** Snapshot de presentación para una línea: denominación, factor y precio de paquete. */
export function snapshotPresentacion(presentacion, cantidadBase = 0) {
  if (!presentacion) {
    return { presentacion_id: null, presentacion_denominacion: '', cantidad_paquete: 1, cantidad_paquetes: 0, precio_paquete: 0 };
  }
  const paq = Math.max(0.0001, Number(presentacion.cantidad_paquete) || 1);
  return {
    presentacion_id: Number(presentacion.id),
    presentacion_denominacion: String(presentacion.denominacion || ''),
    cantidad_paquete: Number(paq.toFixed(4)),
    cantidad_paquetes: Number((Math.max(0, Number(cantidadBase) || 0) / paq).toFixed(4)),
    precio_paquete: Math.max(0, Number(presentacion.precio_paquete) || 0),
  };
}

/**
 * Resuelve una presentación suelta para un producto (ventas y operaciones de
 * stock, solo si la empresa lo habilita): busca la presentación en las
 * tarifas activas que aplican al producto.
 */
export function resolverPresentacionParaProducto(producto_id, presentacion_id, cantidad = 0) {
  const presId = Number(presentacion_id || 0);
  const prodId = Number(producto_id || 0);
  if (!presId || !prodId) return null;
  const pres = productoProveedorPresentacionRepo.findById(presId);
  if (!pres || Number(pres.activo ?? 1) === 0) return null;
  const tarifa = productoProveedorRepo.findById(pres.producto_proveedor_id);
  if (!tarifa || Number(tarifa.activo ?? 1) === 0) return null;
  const prod = productoRepo.query().select('id', 'plantilla_id').where('id', prodId).get();
  if (!prod) return null;
  const ids = parseProductoIdsJson(tarifa.producto_ids_json, tarifa.producto_id);
  const aplica = ids.includes(prodId)
    || (prod.plantilla_id && Number(tarifa.plantilla_id) === Number(prod.plantilla_id) && ids.length === 0);
  if (!aplica) return null;
  return { presentacion: pres, tarifa, snapshot: snapshotPresentacion(pres, cantidad) };
}

export function listProductoProveedores({ plantilla_id = null, producto_id = null, contacto_id = null } = {}) {
  const qb = productoProveedorRepo.query('pp')
    .select(
      'pp.*',
      "COALESCE(c.nombre, '') as proveedor_nombre",
      "COALESCE(p.nombre, '') as producto_nombre",
      "COALESCE(p.sku, '') as sku",
      "COALESCE(pt.nombre, '') as plantilla_nombre",
      'p.plantilla_id as prod_plantilla_id'
    )
    .innerJoin('contactos', 'c', 'c.id', 'pp.contacto_id')
    .leftJoin('productos', 'p', 'p.id', 'pp.producto_id')
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'pp.plantilla_id')
    .orderBy('pp.prioridad', 'ASC')
    .orderBy('pp.cantidad_minima', 'ASC')
    .orderBy('pp.id', 'ASC');
  if (contacto_id) qb.where('pp.contacto_id', Number(contacto_id));
  let rows = qb.all().map(r => {
    const ids = parseProductoIdsJson(r.producto_ids_json, r.producto_id);
    return { ...r, producto_ids: ids, presentaciones: listPresentacionesPorTarifa(r.id) };
  });
  if (producto_id) {
    const pid = Number(producto_id);
    rows = rows.filter(r => Number(r.producto_id) === pid || r.producto_ids.includes(pid));
  }
  if (plantilla_id) {
    const pid = Number(plantilla_id);
    rows = rows.filter(r => Number(r.plantilla_id) === pid || Number(r.prod_plantilla_id) === pid);
  }
  return rows;
}

export function createProductoProveedor(b = {}) {
  if (b.id) {
    updateProductoProveedor(Number(b.id), b);
    return Number(b.id);
  }
  const contactoId = b.contacto_id ? Number(b.contacto_id) : null;
  const productoIds = parseProductoIdsJson(b.producto_ids ?? b.producto_ids_json, b.producto_id);
  const productoId = productoIds.length === 1 ? productoIds[0] : null;
  let plantillaId = b.plantilla_id ? Number(b.plantilla_id) : null;
  if (!contactoId) throw new Error('Debe seleccionar un proveedor');
  if (!productoIds.length && !plantillaId) throw new Error('Debe indicar una plantilla o variante');
  if (productoIds.length && !plantillaId) {
    const p = productoRepo.query().select('plantilla_id').where('id', productoIds[0]).get();
    plantillaId = p?.plantilla_id || null;
  }
  return productoProveedorRepo.transaction(() => {
    const id = productoProveedorRepo.create({
      plantilla_id: plantillaId,
      producto_id: productoId,
      producto_ids_json: JSON.stringify(productoIds),
      contacto_id: contactoId,
      codigo_proveedor: String(b.codigo_proveedor || '').trim(),
      precio: Math.max(0, Number(b.precio) || 0),
      moneda: String(b.moneda || 'ARS').trim().toUpperCase(),
      cantidad_minima: Math.max(0, Number(b.cantidad_minima) || 1),
      multiplo_compra: Math.max(1, Number(b.multiplo_compra) || 1),
      lead_time_dias: Math.max(0, Math.round(Number(b.lead_time_dias) || 0)),
      prioridad: Math.max(1, Math.round(Number(b.prioridad) || 1)),
      activo: b.activo === false || b.activo === 0 ? 0 : 1,
    });
    if (Array.isArray(b.presentaciones)) replacePresentacionesDeTarifa(id, b.presentaciones);
    return id;
  });
}

export function updateProductoProveedor(id, b = {}) {
  const existing = productoProveedorRepo.findById(id);
  if (!existing) return false;
  const contactoId = b.contacto_id !== undefined ? Number(b.contacto_id) : existing.contacto_id;
  if (!contactoId) throw new Error('Debe seleccionar un proveedor');
  const hasIdsInput = b.producto_ids !== undefined || b.producto_ids_json !== undefined || b.producto_id !== undefined;
  const productoIds = hasIdsInput
    ? parseProductoIdsJson(b.producto_ids ?? b.producto_ids_json, b.producto_id)
    : parseProductoIdsJson(existing.producto_ids_json, existing.producto_id);
  const productoId = productoIds.length === 1 ? productoIds[0] : null;
  let plantillaId = b.plantilla_id !== undefined ? (b.plantilla_id ? Number(b.plantilla_id) : null) : existing.plantilla_id;
  if (!productoIds.length && !plantillaId) throw new Error('Debe indicar una plantilla o variante');
  if (productoIds.length && !plantillaId) {
    const p = productoRepo.query().select('plantilla_id').where('id', productoIds[0]).get();
    plantillaId = p?.plantilla_id || null;
  }
  productoProveedorRepo.update(id, {
    plantilla_id: plantillaId,
    producto_id: productoId,
    producto_ids_json: JSON.stringify(productoIds),
    contacto_id: contactoId,
    codigo_proveedor: b.codigo_proveedor !== undefined ? String(b.codigo_proveedor || '').trim() : (existing.codigo_proveedor || ''),
    precio: b.precio !== undefined ? Math.max(0, Number(b.precio) || 0) : existing.precio,
    moneda: b.moneda !== undefined ? String(b.moneda || 'ARS').trim().toUpperCase() : existing.moneda,
    cantidad_minima: b.cantidad_minima !== undefined ? Math.max(0, Number(b.cantidad_minima) || 1) : existing.cantidad_minima,
    multiplo_compra: b.multiplo_compra !== undefined ? Math.max(1, Number(b.multiplo_compra) || 1) : (existing.multiplo_compra || 1),
    lead_time_dias: b.lead_time_dias !== undefined ? Math.max(0, Math.round(Number(b.lead_time_dias) || 0)) : existing.lead_time_dias,
    prioridad: b.prioridad !== undefined ? Math.max(1, Math.round(Number(b.prioridad) || 1)) : existing.prioridad,
    activo: b.activo !== undefined ? (b.activo === false || b.activo === 0 ? 0 : 1) : existing.activo,
  });
  if (Array.isArray(b.presentaciones)) replacePresentacionesDeTarifa(Number(id), b.presentaciones);
  return true;
}

export function deleteProductoProveedor(id) {
  return productoProveedorRepo.delete(id);
}

export function resolverPrecioCompra({ contacto_id = null, producto_id = null, cantidad = 1, precio_base = null, presentacion_id = null, auto_presentacion = false } = {}) {
  const prod = producto_id
    ? productoRepo.query().select('id', 'plantilla_id', 'costo').where('id', Number(producto_id)).get()
    : null;
  const base = precio_base !== null && precio_base !== undefined
    ? Number(precio_base) || 0
    : Number(prod?.costo || 0);
  const qty = Math.max(0, Number(cantidad) || 1);

  let regla = null;
  let reglaMinima = null;
  if (contacto_id && prod?.id) {
    const todas = productoProveedorRepo.query()
      .where('contacto_id', Number(contacto_id))
      .where('activo', 1)
      .orderBy('cantidad_minima', 'ASC')
      .orderBy('prioridad', 'ASC')
      .orderBy('id', 'DESC')
      .all();

    const matchVariant = r => parseProductoIdsJson(r.producto_ids_json, r.producto_id).includes(Number(prod.id));
    const matchPlantilla = r => {
      const ids = parseProductoIdsJson(r.producto_ids_json, r.producto_id);
      return prod.plantilla_id && Number(r.plantilla_id) === Number(prod.plantilla_id) && ids.length === 0;
    };

    const aplicables = todas
      .filter(r => Number(r.cantidad_minima || 0) <= qty)
      .sort((a, b) => Number(b.cantidad_minima || 0) - Number(a.cantidad_minima || 0));

    regla = aplicables.find(matchVariant) || aplicables.find(matchPlantilla) || null;
    reglaMinima = regla || todas.find(matchVariant) || todas.find(matchPlantilla) || null;

    // Presentación explícita: manda la tarifa dueña, aunque la escala por
    // cantidad mínima apunte a otra fila de la misma tarifa madre.
    if (presentacion_id) {
      for (const t of todas) {
        if (listPresentacionesPorTarifa(t.id).some(pr => Number(pr.id) === Number(presentacion_id) && Number(pr.activo ?? 1) !== 0)) {
          regla = t;
          break;
        }
      }
    }
  }

  const reglaMeta = regla || reglaMinima;
  const presentaciones = reglaMeta
    ? listPresentacionesPorTarifa(reglaMeta.id).filter(pr => Number(pr.activo ?? 1) !== 0)
    : [];
  let elegida = null;
  if (presentacion_id && presentaciones.length) {
    elegida = presentaciones.find(pr => Number(pr.id) === Number(presentacion_id)) || null;
  }
  if (!elegida && auto_presentacion && presentaciones.length) {
    elegida = elegirPresentacionAutomatica(presentaciones, Math.max(qty, Number(reglaMeta?.cantidad_minima || 1)));
  }
  const cantidadMinima = reglaMeta ? Math.max(1, Number(reglaMeta.cantidad_minima || 1)) : 1;
  const multiploCompra = reglaMeta ? Math.max(1, Number(reglaMeta.multiplo_compra || 1)) : 1;
  const cantidadNormalizada = normalizarCantidadCompra(qty, {
    cantidad_minima: cantidadMinima,
    multiplo_compra: multiploCompra,
    cantidad_paquete: elegida ? Number(elegida.cantidad_paquete) : 1,
  });
  let precioUnitario = regla ? Number(Number(regla.precio || 0).toFixed(2)) : Number(base.toFixed(2));
  if (elegida) {
    const paq = Math.max(0.0001, Number(elegida.cantidad_paquete) || 1);
    precioUnitario = Number((Number(elegida.precio_paquete || 0) / paq).toFixed(4));
  }
  const snap = snapshotPresentacion(elegida, cantidadNormalizada);
  return {
    precio_base: Number(base.toFixed(2)),
    precio_unitario: precioUnitario,
    precio_minimo_regla: reglaMinima ? Number(Number(reglaMinima.precio || 0).toFixed(2)) : null,
    cantidad_minima: cantidadMinima,
    multiplo_compra: multiploCompra,
    cantidad_normalizada: cantidadNormalizada,
    moneda: reglaMeta?.moneda || 'ARS',
    lead_time_dias: reglaMeta ? Number(reglaMeta.lead_time_dias || 0) : 0,
    codigo_proveedor: reglaMeta?.codigo_proveedor || '',
    tarifa_id: reglaMeta?.id || null,
    presentacion: elegida ? { ...elegida } : null,
    presentaciones,
    ...snap,
    origen: regla ? (regla.producto_id ? 'tarifa_variante' : 'tarifa_plantilla') : 'costo_catalogo',
  };
}

export class CondicionesComercialesService {
  constructor(deps = {}) {
    this.terminoPagoRepo = deps.terminoPagoRepo || terminoPagoRepo;
    this.metodoPagoRepo = deps.metodoPagoRepo || metodoPagoRepo;
    this.listaPrecioRepo = deps.listaPrecioRepo || listaPrecioRepo;
    this.listaPrecioItemRepo = deps.listaPrecioItemRepo || listaPrecioItemRepo;
    this.productoProveedorRepo = deps.productoProveedorRepo || productoProveedorRepo;
    this.productoRepo = deps.productoRepo || productoRepo;
    this.contactoRepo = deps.contactoRepo || contactoRepo;
  }

  listTerminosPago({ solo_activos = false } = {}) {
    const all = this.terminoPagoRepo.findAll();
    return solo_activos ? all.filter(r => Number(r.activo) !== 0) : all;
  }

  listMetodosPago({ solo_activos = false } = {}) {
    const all = this.metodoPagoRepo.findAll();
    return solo_activos ? all.filter(r => Number(r.activo) !== 0) : all;
  }

  listListasPrecios({ solo_activos = false } = {}) {
    const all = this.listaPrecioRepo.findAll();
    return solo_activos ? all.filter(r => Number(r.activo) !== 0) : all;
  }

  resolverPrecioLista(params) {
    return resolverPrecioLista(params);
  }

  resolverPrecioCompra(params) {
    return resolverPrecioCompra(params);
  }
}

export const defaultCondicionesComercialesService = new CondicionesComercialesService();
