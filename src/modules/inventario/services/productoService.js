import { BaseRepository, conCorrelationId, nuevoCorrelationId } from '../../../core/BaseRepository.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { MODELS } from '../../../db/models.js';
import { applyListOptions } from '../../../routes/http.js';
import { TIPOS_IMPUESTO, ESTRATEGIAS_SALIDA_STOCK } from '../../../core/stateMachine.js';
import { domainBus } from '../../../core/eventBus.js';

class PlantillaRepository extends BaseRepository {
  constructor() {
    super({ model: MODELS.producto_plantillas });
  }
}

class ProductoRepository extends BaseRepository {
  constructor() {
    super({ model: MODELS.productos });
  }
}

export const plantillaRepo = new PlantillaRepository();
export const productoRepo = new ProductoRepository();

/** Productos por IDs en una sola query, devueltos en el orden pedido. */
export function listProductosByIds(ids = []) {
  const cleanIds = [...new Set((ids || []).map(Number).filter(Boolean))];
  if (!cleanIds.length) return [];
  const porId = new Map(productoRepo.query().whereIn('id', cleanIds).all().map((p) => [Number(p.id), p]));
  return cleanIds.map((id) => porId.get(id)).filter(Boolean);
}
export const historialPreciosRepo = new BaseRepository({ model: MODELS.producto_historial_precios });
const plantillaImpuestoRepo = new BaseRepository({ model: MODELS.plantilla_impuestos });
const impuestoConfigRepo = new BaseRepository({ model: MODELS.impuestos_config });
const categoriaRepo = new BaseRepository({ model: MODELS.categorias });
const unidadRepo = new BaseRepository({ model: MODELS.unidades_medida });
const varianteRepo = new BaseRepository({ model: MODELS.variantes });
const productoVarianteRepo = new BaseRepository({ model: MODELS.producto_variantes });
const recetaRepo = new BaseRepository({ model: MODELS.recetas });
const vPlantillaRepo = new BaseRepository({ table: 'v_plantillas', defaultOrder: 'nombre ASC' });
const vProductoRepo = new BaseRepository({ table: 'v_productos', defaultOrder: 'id ASC' });
const vProductoStockEmpRepo = new BaseRepository({ table: 'v_producto_stock_empresa', defaultOrder: 'producto_id ASC' });
export const stockQuantRepo = new BaseRepository({ model: MODELS.stock_quants });
export const vinculoProductoTiendaRepo = new BaseRepository({ model: MODELS.vinculos_producto_tienda });

function overlayEmpresaStock(rows = []) {
  const empId = getActiveEmpresaId();
  if (!empId || !Array.isArray(rows) || rows.length === 0) return rows;
  try {
    const stockRows = vProductoStockEmpRepo.query().where('empresa_id', Number(empId)).all();
    const byProd = new Map(stockRows.map(s => [Number(s.producto_id), s]));
    return rows.map(r => {
      const s = byProd.get(Number(r.id));
      const fisico = s ? Number(s.stock_fisico || 0) : 0;
      const reservado = s ? Number(s.stock_reservado || 0) : 0;
      const disponible = s ? Number(s.stock_disponible || 0) : 0;
      return {
        ...r,
        stock: fisico,
        stock_fisico: fisico,
        stock_reservado: reservado,
        stock_disponible: disponible,
      };
    });
  } catch {
    return rows;
  }
}

function normalizeImpuestoIds(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : parseJson(raw, []);
  return Array.from(new Set(arr.map(x => Number(typeof x === 'object' ? x.id : x)).filter(n => n > 0)));
}

function resolveAlicuotaIvaFromImpuestos(ids, fallbackIva) {
  if (!Array.isArray(ids) || !ids.length) return Number(fallbackIva ?? 21);
  const allImps = impuestoConfigRepo.findAll();
  const ivaImp = ids
    .map(id => allImps.find(i => Number(i.id) === Number(id)))
    .find(i => i && i.tipo === TIPOS_IMPUESTO.IVA);
  if (ivaImp) return Number(ivaImp.alicuota_defecto ?? 0);
  return Number(fallbackIva ?? 21);
}

function syncPlantillaImpuestosJoin(plantillaId, ventaIds = [], compraIds = []) {
  plantillaImpuestoRepo.query().where('plantilla_id', Number(plantillaId)).delete();
  for (const impId of normalizeImpuestoIds(ventaIds)) {
    plantillaImpuestoRepo.create({ plantilla_id: Number(plantillaId), impuesto_id: impId, ambito: 'venta' });
  }
  for (const impId of normalizeImpuestoIds(compraIds)) {
    plantillaImpuestoRepo.create({ plantilla_id: Number(plantillaId), impuesto_id: impId, ambito: 'compra' });
  }
}

function parseJson(str, fallback) {
  try { return JSON.parse(str || ''); } catch { return fallback; }
}

function cartesianCombinations(atributos) {
  const valid = (atributos || [])
    .filter(a => a && a.atributo && Array.isArray(a.valores) && a.valores.length > 0);
  if (valid.length === 0) return [{}];
  let acc = [{}];
  for (const attr of valid) {
    const next = [];
    for (const prev of acc) {
      for (const val of attr.valores) {
        next.push({ ...prev, [attr.atributo]: String(val) });
      }
    }
    acc = next;
  }
  return acc;
}

function comboKey(obj) {
  const keys = Object.keys(obj || {}).sort();
  return JSON.stringify(Object.fromEntries(keys.map(k => [k, obj[k]])));
}

function resolveCategoriaId(categoriaId, categoriaNombre, fallbackNombre = 'Otros insumos') {
  if (categoriaId) return Number(categoriaId);
  const name = (categoriaNombre || fallbackNombre).trim();
  const allCats = categoriaRepo.findWhere({}, { orderBy: 'id ASC' });
  const byId = new Map(allCats.map(c => [Number(c.id), c]));
  if (name.includes(' / ')) {
    const parts = name.split(' / ').map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const childName = parts[parts.length - 1];
      const parentName = parts[parts.length - 2];
      const match = allCats.find(c => {
        const p = c.padre_id ? byId.get(Number(c.padre_id)) : null;
        return p && c.nombre.toLowerCase() === childName.toLowerCase() && p.nombre.toLowerCase() === parentName.toLowerCase();
      });
      if (match) return match.id;
      const parentId = resolveCategoriaId(null, parentName);
      return categoriaRepo.create({ nombre: childName, padre_id: parentId });
    }
  }
  const row = allCats.find(c => c.nombre.toLowerCase() === name.toLowerCase());
  if (row) return row.id;
  return categoriaRepo.create({ nombre: name });
}

function resolveUnidadId(unidadId, udmNombre, fallbackNombre = 'unidades') {
  if (unidadId) return Number(unidadId);
  const name = (udmNombre || fallbackNombre).trim();
  const row = unidadRepo.findWhere({}).find(u => u.nombre.toLowerCase() === name.toLowerCase());
  if (row) return row.id;
  return unidadRepo.create({ nombre: name, grupo: 'unidad', factor: 1 });
}

function syncProductoVariantesJoin(productoId, combo) {
  productoVarianteRepo.query().where('producto_id', Number(productoId)).delete();
  for (const [atributo, valor] of Object.entries(combo || {})) {
    const attr = String(atributo).trim();
    const val = String(valor).trim();
    let v = varianteRepo.query().select('id').where('atributo', attr).where('valor', val).get();
    if (!v) {
      const vid = varianteRepo.create({ atributo: attr, valor: val });
      v = { id: vid };
    }
    const existsJoin = productoVarianteRepo.query()
      .select('id')
      .where('producto_id', Number(productoId))
      .where('variante_id', v.id)
      .get();
    if (!existsJoin) {
      productoVarianteRepo.create({ producto_id: Number(productoId), variante_id: v.id });
    }
  }
}

export class ProductoService {
  /**
   * @param {object} [deps]
   */
  constructor({
    plantillaRepo: plRepo = plantillaRepo,
    productoRepo: pRepo = productoRepo,
    historialPreciosRepo: hpRepo = historialPreciosRepo,
    plantillaImpuestoRepo: piRepo = plantillaImpuestoRepo,
    impuestoConfigRepo: icRepo = impuestoConfigRepo,
    categoriaRepo: cRepo = categoriaRepo,
    unidadRepo: uRepo = unidadRepo,
    varianteRepo: vaRepo = varianteRepo,
    productoVarianteRepo: pvRepo = productoVarianteRepo,
    recetaRepo: rRepo = recetaRepo,
    vPlantillaRepo: vpRepo = vPlantillaRepo,
    vProductoRepo: vprRepo = vProductoRepo,
    stockQuantRepo: sqRepo = stockQuantRepo,
    vinculoRepo: vptRepo = vinculoProductoTiendaRepo,
  } = {}) {
    this.plantillaRepo = plRepo;
    this.productoRepo = pRepo;
    this.historialPreciosRepo = hpRepo;
    this.plantillaImpuestoRepo = piRepo;
    this.impuestoConfigRepo = icRepo;
    this.categoriaRepo = cRepo;
    this.unidadRepo = uRepo;
    this.varianteRepo = vaRepo;
    this.productoVarianteRepo = pvRepo;
    this.recetaRepo = rRepo;
    this.vPlantillaRepo = vpRepo;
    this.vProductoRepo = vprRepo;
    this.stockQuantRepo = sqRepo;
    this.vinculoRepo = vptRepo;
  }

  /**
   * Stock disponible de un producto: suma de (cantidad - reservada) de sus
   * quants. Con ubicación filtra por depósito; sin ella solo depósitos
   * internos/dedicados. Lo usan canales (Woo/MeLi) y POS vía sync de stock.
   */
  calcularStockDisponibleProducto(productoId, ubicacionId = null) {
    const qb = this.stockQuantRepo.query('sq')
      .select('sq.cantidad', 'sq.cantidad_reservada')
      .where('sq.producto_id', Number(productoId));

    if (ubicacionId) {
      qb.where('sq.ubicacion_id', Number(ubicacionId));
    } else {
      qb.innerJoin('ubicaciones', 'u', 'u.id', 'sq.ubicacion_id')
        .whereIn('u.tipo', ['interna', 'dedicada']);
    }

    const rows = qb.all();
    const total = rows.reduce((s, r) => s + (Number(r.cantidad || 0) - Number(r.cantidad_reservada || 0)), 0);
    return Math.max(0, Math.floor(total));
  }

  syncVariantesForPlantilla(plantillaId, defaults = {}) {
    const plantilla = this.plantillaRepo.findById(plantillaId);
  if (!plantilla) return [];

  const atributos = parseJson(plantilla.atributos_json, []);
  const combos = cartesianCombinations(atributos);
  const existing = productoRepo.findWhere({ plantilla_id: Number(plantillaId) });
  const byKey = new Map(existing.map(p => [comboKey(parseJson(p.combinacion_json, {})), p]));

  const seenIds = new Set();
  for (const combo of combos) {
    const key = comboKey(combo);
    const vals = Object.values(combo);
    const nombre = vals.length > 0 ? `${plantilla.nombre} (${vals.join(' · ')})` : plantilla.nombre;
    const prev = byKey.get(key);
    if (prev) {
      productoRepo.update(prev.id, { nombre, activo: 1 });
      syncProductoVariantesJoin(prev.id, combo);
      seenIds.add(prev.id);
    } else {
      const autoSku = plantilla.codigo
        ? (vals.length > 0 ? `${plantilla.codigo}-${vals.join('-')}` : plantilla.codigo)
        : '';
      const newId = productoRepo.create({
        plantilla_id: plantillaId,
        sku: autoSku,
        nombre,
        combinacion_json: key,
        costo: Number(defaults.costo ?? 0),
        precio: Number(defaults.precio ?? 0),
        minimo_compra: Number(defaults.minimo_compra ?? 0),
        stock: Number(defaults.stock ?? 0),
        stock_minimo: Number(defaults.stock_minimo ?? 0),
        activo: 1,
      });
      syncProductoVariantesJoin(newId, combo);
      seenIds.add(newId);
    }
  }

  for (const p of existing) {
    if (!seenIds.has(p.id)) {
      if (Number(p.stock) === 0) {
        productoRepo.delete(p.id);
      } else {
        productoRepo.update(p.id, { activo: 0 });
      }
    }
  }

  return vProductoRepo.query()
    .where('plantilla_id', Number(plantillaId))
    .where('activo', 1)
    .orderBy('id', 'ASC')
    .all();
}

  listPlantillas({ se_fabrica, se_compra, se_vende, tipo, categoria, search } = {}) {
  const rows = vPlantillaRepo.query('pt')
    .select(
      'pt.*',
      "COALESCE(c.nombre, '') as proveedor_nombre",
      'COUNT(CASE WHEN p.activo IS TRUE THEN 1 END) as variantes_count',
      'COALESCE(SUM(CASE WHEN p.activo IS TRUE THEN p.stock ELSE 0 END), 0) as stock_total',
      'COALESCE(MIN(CASE WHEN p.activo IS TRUE THEN p.costo END), 0) as costo_min',
      'COALESCE(MAX(CASE WHEN p.activo IS TRUE THEN p.costo END), 0) as costo_max',
      'COALESCE(AVG(CASE WHEN p.activo IS TRUE THEN p.costo END), 0) as costo_prom',
      'COALESCE(MIN(CASE WHEN p.activo IS TRUE THEN p.precio END), 0) as precio_min',
      'COALESCE(MAX(CASE WHEN p.activo IS TRUE THEN p.precio END), 0) as precio_max',
      'COALESCE(AVG(CASE WHEN p.activo IS TRUE THEN p.precio END), 0) as precio_prom',
      'COALESCE(MIN(CASE WHEN p.activo IS TRUE THEN p.stock_minimo END), 0) as stock_minimo',
      'COALESCE(MIN(CASE WHEN p.activo IS TRUE THEN p.minimo_compra END), 0) as minimo_compra'
    )
    .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
    .leftJoin('v_productos', 'p', 'p.plantilla_id', 'pt.id')
    .groupBy('pt.id')
    .orderBy('pt.nombre', 'ASC')
    .all();

  return overlayEmpresaStock(rows).filter(r => {
    if (se_fabrica !== undefined && Number(r.se_fabrica) !== Number(se_fabrica)) return false;
    if (se_compra !== undefined && Number(r.se_compra) !== Number(se_compra)) return false;
    if (se_vende !== undefined && Number(r.se_vende) !== Number(se_vende)) return false;
    if (tipo && r.tipo !== tipo) return false;
    if (categoria && r.categoria !== categoria) return false;
    if (search) {
      const q = search.toLowerCase();
      const hit = r.nombre.toLowerCase().includes(q)
        || (r.codigo || '').toLowerCase().includes(q)
        || (r.categoria || '').toLowerCase().includes(q)
        || (r.proveedor_nombre || '').toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });
}

  getPlantillaById(id) {
  const plantilla = vPlantillaRepo.query('pt')
    .select('pt.*', "COALESCE(c.nombre, '') as proveedor_nombre")
    .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
    .where('pt.id', Number(id))
    .get();
  if (!plantilla) return null;

  const variantes = overlayEmpresaStock(
    vProductoRepo.query()
      .where('plantilla_id', Number(id))
      .where('activo', 1)
      .orderBy('id', 'ASC')
      .all(),
  );
  const recetas = recetaRepo.query('r')
    .select('r.*', 'COUNT(rl.id) as lineas_count')
    .leftJoin('receta_lineas', 'rl', 'rl.receta_id', 'r.id')
    .where('r.plantilla_id', Number(id))
    .groupBy('r.id')
    .orderBy('r.activa', 'DESC')
    .orderBy('r.id', 'DESC')
    .all();

  const prodIdsPlt = variantes.map(v => Number(v.id)).filter(Boolean);
  const vincPlt = prodIdsPlt.length
    ? this.vinculoRepo.query().whereIn('producto_id', prodIdsPlt).where('activo', 1).all()
    : [];
  return {
    plantilla: {
      ...plantilla,
      woo_publicado: vincPlt.some(v => v.canal === 'woo'),
      meli_publicado: vincPlt.some(v => v.canal === 'meli'),
      atributos: parseJson(plantilla.atributos_json, []),
      impuestos_venta_ids: normalizeImpuestoIds(plantilla.impuestos_venta_json),
      impuestos_compra_ids: normalizeImpuestoIds(plantilla.impuestos_compra_json),
    },
    variantes,
    recetas,
  };
}

  createPlantilla(b) {
  const nombre = (b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre de la plantilla es obligatorio');
  const atributos = Array.isArray(b.atributos) ? b.atributos : [];
  const seFabrica = b.se_fabrica ? 1 : 0;
  const seCompra = b.se_compra !== undefined ? (b.se_compra ? 1 : 0) : (seFabrica ? 0 : 1);
  const seVende = b.se_vende !== undefined ? (b.se_vende ? 1 : 0) : 1;

  let impVentaIds = normalizeImpuestoIds(b.impuestos_venta_ids ?? b.impuestos_venta_json);
  let impCompraIds = normalizeImpuestoIds(b.impuestos_compra_ids ?? b.impuestos_compra_json);
  const allImps = impuestoConfigRepo.findAll().filter(i => i.activo !== 0);
  if (!impVentaIds.length && b.alicuota_iva !== undefined) {
    const matchV = allImps.find(i => i.tipo === TIPOS_IMPUESTO.IVA && (i.aplica_a === 'ventas' || i.aplica_a === 'ambos') && Number(i.alicuota_defecto) === Number(b.alicuota_iva));
    if (matchV) impVentaIds = [matchV.id];
  }
  if (!impCompraIds.length) {
    const targetCompIva = b.alicuota_iva_compra ?? b.alicuota_iva ?? 21;
    const matchC = allImps.find(i => i.tipo === TIPOS_IMPUESTO.IVA && (i.aplica_a === 'compras' || i.aplica_a === 'ambos') && Number(i.alicuota_defecto) === Number(targetCompIva));
    if (matchC) impCompraIds = [matchC.id];
  }

  const alicuotaIvaVenta = resolveAlicuotaIvaFromImpuestos(impVentaIds, b.alicuota_iva ?? 21);
  const alicuotaIvaCompra = resolveAlicuotaIvaFromImpuestos(impCompraIds, b.alicuota_iva_compra ?? alicuotaIvaVenta);

  return plantillaRepo.transaction(() => {
    const id = plantillaRepo.create({
      nombre,
      codigo: (b.codigo || '').trim(),
      descripcion: (b.descripcion || '').trim(),
      tipo: b.tipo || 'almacenable',
      categoria_id: resolveCategoriaId(b.categoria_id, b.categoria, seFabrica ? 'Calzado' : 'Otros insumos'),
      unidad_id: resolveUnidadId(b.unidad_id, b.udm, seFabrica ? 'pares' : 'unidades'),
      requiere_lote: b.requiere_lote ? 1 : 0,
      publicar_en_catalogo: b.publicar_en_catalogo ? 1 : 0,
      permitir_venta_sin_stock: (b.permitir_venta_sin_stock === undefined || b.permitir_venta_sin_stock === null || b.permitir_venta_sin_stock === '') ? null : (Number(b.permitir_venta_sin_stock) === 1 ? 1 : 0),
      requiere_serial: b.requiere_serial ? 1 : 0,
      estrategia_salida: b.estrategia_salida === ESTRATEGIAS_SALIDA_STOCK.FEFO ? ESTRATEGIAS_SALIDA_STOCK.FEFO : ESTRATEGIAS_SALIDA_STOCK.FIFO,
      alicuota_iva: alicuotaIvaVenta,
      alicuota_iva_compra: alicuotaIvaCompra,
      impuestos_venta_json: JSON.stringify(impVentaIds),
      impuestos_compra_json: JSON.stringify(impCompraIds),
      proveedor_id: b.proveedor_id ? Number(b.proveedor_id) : null,
      lead_time_dias: Math.max(0, Number(b.lead_time_dias) || 0),
      garantia_meses: Math.max(0, Math.round(Number(b.garantia_meses) || 0)),
      se_fabrica: seFabrica,
      se_compra: seCompra,
      se_vende: seVende,
      cuenta_venta_id: b.cuenta_venta_id ? Number(b.cuenta_venta_id) : null,
      cuenta_compra_id: b.cuenta_compra_id ? Number(b.cuenta_compra_id) : null,
      moneda: (b.moneda || 'ARS').toUpperCase(),
      peso_kg: Math.max(0, Number(b.peso_kg) || 0),
      imagen_data: b.imagen_data !== undefined ? String(b.imagen_data || '') : '',
      atributos_json: JSON.stringify(atributos),
      ...(b.custom_fields !== undefined ? { custom_fields: b.custom_fields } : {}),
    });

    syncPlantillaImpuestosJoin(id, impVentaIds, impCompraIds);

    this.syncVariantesForPlantilla(id, {
      costo: b.costo ?? b.costo_base ?? 0,
      precio: b.precio ?? b.precio_base ?? 0,
      minimo_compra: b.minimo_compra || 0,
      stock: b.stock || 0,
      stock_minimo: b.stock_minimo || 0,
    });

    return id;
  });
}

  updatePlantilla(id, b) {
  const existing = plantillaRepo.findById(id);
  if (!existing) return false;

  const impVentaIds = (b.impuestos_venta_ids !== undefined || b.impuestos_venta_json !== undefined)
    ? normalizeImpuestoIds(b.impuestos_venta_ids ?? b.impuestos_venta_json)
    : normalizeImpuestoIds(existing.impuestos_venta_json);
  const impCompraIds = (b.impuestos_compra_ids !== undefined || b.impuestos_compra_json !== undefined)
    ? normalizeImpuestoIds(b.impuestos_compra_ids ?? b.impuestos_compra_json)
    : normalizeImpuestoIds(existing.impuestos_compra_json);

  const alicuotaIvaVenta = (b.impuestos_venta_ids !== undefined && impVentaIds.length)
    ? resolveAlicuotaIvaFromImpuestos(impVentaIds, b.alicuota_iva ?? existing.alicuota_iva)
    : (b.alicuota_iva !== undefined ? Number(b.alicuota_iva) : existing.alicuota_iva);
  const alicuotaIvaCompra = (b.impuestos_compra_ids !== undefined && impCompraIds.length)
    ? resolveAlicuotaIvaFromImpuestos(impCompraIds, b.alicuota_iva_compra ?? existing.alicuota_iva_compra ?? alicuotaIvaVenta)
    : (b.alicuota_iva_compra !== undefined ? Number(b.alicuota_iva_compra) : (existing.alicuota_iva_compra ?? alicuotaIvaVenta));

  const payload = {
    nombre: b.nombre !== undefined ? b.nombre.trim() : existing.nombre,
    codigo: b.codigo !== undefined ? b.codigo.trim() : existing.codigo,
    descripcion: b.descripcion !== undefined ? b.descripcion.trim() : existing.descripcion,
    tipo: b.tipo !== undefined ? b.tipo : existing.tipo,
    categoria_id: (b.categoria_id !== undefined || b.categoria !== undefined)
      ? resolveCategoriaId(b.categoria_id, b.categoria)
      : existing.categoria_id,
    unidad_id: (b.unidad_id !== undefined || b.udm !== undefined)
      ? resolveUnidadId(b.unidad_id, b.udm)
      : existing.unidad_id,
    requiere_lote: b.requiere_lote !== undefined ? (b.requiere_lote ? 1 : 0) : (existing.requiere_lote || 0),
    publicar_en_catalogo: b.publicar_en_catalogo !== undefined ? (b.publicar_en_catalogo ? 1 : 0) : (existing.publicar_en_catalogo || 0),
    permitir_venta_sin_stock: b.permitir_venta_sin_stock !== undefined ? ((b.permitir_venta_sin_stock === null || b.permitir_venta_sin_stock === '') ? null : (Number(b.permitir_venta_sin_stock) === 1 ? 1 : 0)) : (existing.permitir_venta_sin_stock ?? null),
    requiere_serial: b.requiere_serial !== undefined ? (b.requiere_serial ? 1 : 0) : (existing.requiere_serial || 0),
    estrategia_salida: b.estrategia_salida !== undefined
      ? (b.estrategia_salida === ESTRATEGIAS_SALIDA_STOCK.FEFO ? ESTRATEGIAS_SALIDA_STOCK.FEFO : ESTRATEGIAS_SALIDA_STOCK.FIFO)
      : (existing.estrategia_salida || ESTRATEGIAS_SALIDA_STOCK.FIFO),
    alicuota_iva: alicuotaIvaVenta,
    alicuota_iva_compra: alicuotaIvaCompra,
    impuestos_venta_json: JSON.stringify(impVentaIds),
    impuestos_compra_json: JSON.stringify(impCompraIds),
    proveedor_id: b.proveedor_id !== undefined ? (b.proveedor_id ? Number(b.proveedor_id) : null) : existing.proveedor_id,
    lead_time_dias: b.lead_time_dias !== undefined ? Math.max(0, Number(b.lead_time_dias) || 0) : (existing.lead_time_dias || 0),
    garantia_meses: b.garantia_meses !== undefined ? Math.max(0, Math.round(Number(b.garantia_meses) || 0)) : (existing.garantia_meses || 0),
    se_fabrica: b.se_fabrica !== undefined ? (b.se_fabrica ? 1 : 0) : existing.se_fabrica,
    se_compra: b.se_compra !== undefined ? (b.se_compra ? 1 : 0) : existing.se_compra,
    se_vende: b.se_vende !== undefined ? (b.se_vende ? 1 : 0) : existing.se_vende,
    cuenta_venta_id: b.cuenta_venta_id !== undefined ? (b.cuenta_venta_id ? Number(b.cuenta_venta_id) : null) : (existing.cuenta_venta_id || null),
    cuenta_compra_id: b.cuenta_compra_id !== undefined ? (b.cuenta_compra_id ? Number(b.cuenta_compra_id) : null) : (existing.cuenta_compra_id || null),
    moneda: b.moneda !== undefined ? String(b.moneda || 'ARS').toUpperCase() : (existing.moneda || 'ARS'),
    peso_kg: b.peso_kg !== undefined ? Math.max(0, Number(b.peso_kg) || 0) : (existing.peso_kg || 0),
    imagen_data: b.imagen_data !== undefined ? String(b.imagen_data || '') : (existing.imagen_data || ''),
    atributos_json: b.atributos !== undefined ? JSON.stringify(b.atributos) : existing.atributos_json,
    ...(b.custom_fields !== undefined ? { custom_fields: b.custom_fields } : {}),
  };

  return plantillaRepo.transaction(() => {
    plantillaRepo.update(id, payload);
    syncPlantillaImpuestosJoin(id, impVentaIds, impCompraIds);
    this.syncVariantesForPlantilla(id);
    return true;
  });
}

  deletePlantilla(id) {
    return this.plantillaRepo.delete(id);
  }

  listProductos({ plantilla_id, se_compra, se_fabrica, se_vende, tipo, pagination = null, customFields = null } = {}) {
  const rows = vProductoRepo.query('p')
    .select(
      'p.*',
      'pt.nombre as plantilla_nombre',
      'pt.tipo',
      'pt.categoria',
      'pt.udm',
      'pt.alicuota_iva',
      'COALESCE(pt.alicuota_iva_compra, pt.alicuota_iva, 21) as alicuota_iva_compra',
      'pt.impuestos_venta_json',
      'pt.impuestos_compra_json',
      'pt.se_compra',
      'pt.se_fabrica',
      'pt.se_vende',
      'pt.proveedor_id',
      'pt.requiere_lote',
      'pt.requiere_serial',
      "COALESCE(c.nombre, '') as proveedor_nombre"
    )
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
    .where('p.activo', 1)
    .orderBy('pt.nombre', 'ASC')
    .orderBy('p.id', 'ASC')
    .all()
    .map(r => ({
      ...r,
      impuestos_venta_ids: normalizeImpuestoIds(r.impuestos_venta_json),
      impuestos_compra_ids: normalizeImpuestoIds(r.impuestos_compra_json),
    }));

  const filtered = overlayEmpresaStock(rows).filter(r => {
    if (plantilla_id && Number(r.plantilla_id) !== Number(plantilla_id)) return false;
    if (se_compra !== undefined && Number(r.se_compra) !== Number(se_compra)) return false;
    if (se_fabrica !== undefined && Number(r.se_fabrica) !== Number(se_fabrica)) return false;
    if (se_vende !== undefined && Number(r.se_vende) !== Number(se_vende)) return false;
    if (tipo && r.tipo !== tipo) return false;
    return true;
  });
  return applyListOptions(filtered, { pagination, customFields, searchFields: ['nombre', 'sku', 'codigo_barras', 'plantilla_nombre', 'categoria'] });
}

  registrarHistorialCostoPrecio({
  producto_id,
  plantilla_id,
  costo_anterior,
  costo_nuevo,
  precio_anterior,
  precio_nuevo,
  origen = 'manual',
  referencia_tipo = '',
  referencia_id = null,
  observacion = '',
  user = null,
}) {
  const cAnt = Number(costo_anterior) || 0;
  const cNvo = Number(costo_nuevo) || 0;
  const pAnt = Number(precio_anterior) || 0;
  const pNvo = Number(precio_nuevo) || 0;
  if (cAnt === cNvo && pAnt === pNvo) return null;

  return historialPreciosRepo.create({
    producto_id: Number(producto_id),
    plantilla_id: Number(plantilla_id),
    costo_anterior: cAnt,
    costo_nuevo: cNvo,
    precio_anterior: pAnt,
    precio_nuevo: pNvo,
    origen: String(origen || 'manual').trim(),
    referencia_tipo: String(referencia_tipo || '').trim(),
    referencia_id: referencia_id ? Number(referencia_id) : null,
    observacion: String(observacion || '').trim(),
    usuario: user?.nombre || user?.username || '',
  });
}

  listHistorialPrecios({ plantilla_id, producto_id, limit = 100 } = {}) {
    const qb = this.historialPreciosRepo.query('h')
      .select('h.*', 'p.nombre as producto_nombre', 'p.sku as producto_sku')
      .leftJoin('productos', 'p', 'p.id', 'h.producto_id')
      .orderBy('h.id', 'DESC')
      .limit(Number(limit) || 100);
    if (plantilla_id) qb.where('h.plantilla_id', Number(plantilla_id));
    if (producto_id) qb.where('h.producto_id', Number(producto_id));
    return qb.all();
  }

  updateProducto(id, b, meta = {}) {
    const existing = this.productoRepo.findById(id);
    if (!existing) return false;
    const nextCosto = b.costo !== undefined ? Number(b.costo) : (existing.costo ?? 0);
    const nextPrecio = b.precio !== undefined ? Number(b.precio) : (existing.precio ?? 0);
    this.productoRepo.update(id, {
      sku: b.sku !== undefined ? String(b.sku).trim() : existing.sku,
      codigo_barras: b.codigo_barras !== undefined ? String(b.codigo_barras).trim() : (existing.codigo_barras || ''),
      costo: nextCosto,
      precio: nextPrecio,
      minimo_compra: b.minimo_compra !== undefined ? Number(b.minimo_compra) : existing.minimo_compra,
      stock_minimo: b.stock_minimo !== undefined ? Number(b.stock_minimo) : existing.stock_minimo,
      woo_backorders: b.woo_backorders !== undefined && ['no', 'notify', 'yes'].includes(b.woo_backorders)
        ? b.woo_backorders
        : (existing.woo_backorders || 'no'),
      tope_preventa: b.tope_preventa !== undefined ? Math.max(0, Math.round(Number(b.tope_preventa) || 0)) : (existing.tope_preventa || 0),
      ...(b.custom_fields !== undefined ? { custom_fields: b.custom_fields } : {}),
    });
    this.registrarHistorialCostoPrecio({
      producto_id: existing.id,
      plantilla_id: existing.plantilla_id,
      costo_anterior: existing.costo ?? 0,
      costo_nuevo: nextCosto,
      precio_anterior: existing.precio ?? 0,
      precio_nuevo: nextPrecio,
      origen: meta.origen || 'manual',
      referencia_tipo: meta.referencia_tipo || '',
      referencia_id: meta.referencia_id || null,
      observacion: meta.observacion || '',
      user: meta.user || null,
    });
    // Publicación unificada en canales: solo cuando cambia el precio
    // (el stock lo empujan los propios movimientos por el listener habitual).
    if (Number(existing.precio || 0) !== nextPrecio) {
      try { domainBus.emit('producto.actualizado', { producto_id: existing.id }); } catch { /* secundario */ }
    }
    return true;
  }

  /**
   * Vínculo producto ERP ↔ publicación por canal/tienda (SSOT del mapeo).
   * Upsert por (canal, tienda, producto): una fila por producto y tienda.
   */
  upsertVinculoProductoTienda({ canal, tienda_id = 0, producto_id, item_id, variation_id = 0, sku_override = '', activo = 1 } = {}, user = null) {
    if (!canal || !producto_id || item_id === undefined || item_id === null || String(item_id) === '') return null;
    return this.vinculoRepo.upsert(
      { canal: String(canal), tienda_id: Number(tienda_id) || 0, producto_id: Number(producto_id) },
      {
        item_id: String(item_id),
        variation_id: Number(variation_id || 0),
        sku_override: sku_override || '',
        activo: Number(activo) ? 1 : 0,
      },
      user,
    );
  }

  previewEdicionMasivaPrecios(b = {}) {
    const ids = [...new Set((Array.isArray(b.producto_ids) ? b.producto_ids : []).map(Number).filter((x) => x > 0))];
    if (!ids.length) throw new Error('Seleccioná al menos un producto para la edición masiva.');
    const porcentaje = b.porcentaje !== undefined && b.porcentaje !== '' ? Number(b.porcentaje) : null;
    const precioFijo = b.precio !== undefined && b.precio !== '' ? Number(b.precio) : null;
    const costoFijo = b.costo !== undefined && b.costo !== '' ? Number(b.costo) : null;
    if (porcentaje === null && precioFijo === null && costoFijo === null) throw new Error('Indicá un ajuste: porcentaje, precio nuevo o costo nuevo.');
    if (precioFijo !== null && !(precioFijo >= 0)) throw new Error('El precio nuevo no puede ser negativo.');
    if (costoFijo !== null && !(costoFijo >= 0)) throw new Error('El costo nuevo no puede ser negativo.');
    if (porcentaje !== null && !(porcentaje > -100)) throw new Error('El porcentaje de ajuste no puede bajar de -100%.');
    const round2 = (n) => Number(Number(n || 0).toFixed(2));
    // El porcentaje rige para precio y costo; un valor fijo en un campo manda solo
    // sobre ese campo. `campo` acota el alcance: 'precio' no toca el costo, 'costo' no toca el precio.
    const campoSel = ['precio', 'costo'].includes(String(b.campo || '')) ? String(b.campo) : 'ambos';
    // Batch (Fase 0 PG): una sola consulta para toda la selección en vez de un findById por producto.
    const porId = new Map(this.productoRepo.query().whereIn('id', ids).all().map((p) => [Number(p.id), p]));
    const filas = ids.map((id) => {
      const p = porId.get(id);
      if (!p) return null;
      const precioActual = Number(p.precio || 0);
      const costoActual = Number(p.costo || 0) > 0 ? Number(p.costo) : Number(p.costo_promedio || 0);
      const precioNuevo = campoSel === 'costo' ? precioActual
        : precioFijo !== null ? round2(precioFijo) : round2(precioActual * (1 + (porcentaje || 0) / 100));
      const costoNuevo = campoSel === 'precio' ? costoActual
        : costoFijo !== null ? round2(costoFijo) : round2(costoActual * (1 + (porcentaje || 0) / 100));
      return {
        producto_id: id,
        nombre: p.nombre || '',
        sku: p.sku || '',
        precio_actual: precioActual,
        precio_nuevo: Math.max(0, precioNuevo),
        costo_actual: costoActual,
        costo_nuevo: Math.max(0, costoNuevo),
      };
    }).filter(Boolean);
    return {
      filas,
      total_actual: round2(filas.reduce((acc, f) => acc + f.precio_actual, 0)),
      total_nuevo: round2(filas.reduce((acc, f) => acc + f.precio_nuevo, 0)),
    };
  }

  aplicarEdicionMasivaPrecios(b = {}, user = null) {
    // Con filas explícitas (preview editado a mano) se aplican tal cual,
    // validando que cada producto exista y los valores sean sanos.
    let previo;
    if (Array.isArray(b.filas) && b.filas.length) {
      const round2 = (n) => Number(Number(n || 0).toFixed(2));
      const fids = [...new Set(b.filas.map((f) => Number(f.producto_id)).filter((x) => x > 0))];
      const porId = new Map((fids.length ? this.productoRepo.query().whereIn('id', fids).all() : []).map((p) => [Number(p.id), p]));
      const filas = b.filas.map((f) => {
        const p = porId.get(Number(f.producto_id));
        if (!p) return null;
        const precioNuevo = f.precio_nuevo !== undefined && f.precio_nuevo !== '' ? round2(f.precio_nuevo) : Number(p.precio || 0);
        const costoNuevo = f.costo_nuevo !== undefined && f.costo_nuevo !== '' ? round2(f.costo_nuevo) : (Number(p.costo || 0) > 0 ? Number(p.costo) : Number(p.costo_promedio || 0));
        if (!(precioNuevo >= 0) || !(costoNuevo >= 0)) throw new Error('Los valores nuevos no pueden ser negativos.');
        return {
          producto_id: Number(p.id),
          nombre: p.nombre || '',
          sku: p.sku || '',
          precio_actual: Number(p.precio || 0),
          precio_nuevo: precioNuevo,
          costo_actual: Number(p.costo || 0) > 0 ? Number(p.costo) : Number(p.costo_promedio || 0),
          costo_nuevo: costoNuevo,
        };
      }).filter(Boolean);
      if (!filas.length) throw new Error('Seleccioná al menos un producto para la edición masiva.');
      previo = {
        filas,
        total_actual: round2(filas.reduce((acc, f) => acc + f.precio_actual, 0)),
        total_nuevo: round2(filas.reduce((acc, f) => acc + f.precio_nuevo, 0)),
      };
    } else {
      previo = this.previewEdicionMasivaPrecios(b);
    }
    return conCorrelationId(nuevoCorrelationId(), () => this.productoRepo.transaction(() => {
      for (const fila of previo.filas) {
        this.updateProducto(fila.producto_id, { precio: fila.precio_nuevo, costo: fila.costo_nuevo }, { origen: 'edicion_masiva', user });
      }
      return { ...previo, aplicados: previo.filas.length };
    }));
  }

  resolverVinculoPorProducto({ canal, tienda_id = 0, producto_id } = {}) {
    if (!canal || !producto_id) return null;
    return this.vinculoRepo.query()
      .where('canal', String(canal))
      .where('tienda_id', Number(tienda_id) || 0)
      .where('producto_id', Number(producto_id))
      .where('activo', 1)
      .get() || null;
  }

  resolverVinculoPorItem({ canal, tienda_id = 0, item_id, variation_id = 0 } = {}) {
    if (!canal || item_id === undefined || item_id === null || String(item_id) === '') return null;
    const qb = this.vinculoRepo.query()
      .where('canal', String(canal))
      .where('item_id', String(item_id))
      .where('variation_id', Number(variation_id || 0))
      .where('activo', 1);
    const tid = Number(tienda_id) || 0;
    if (tid > 0) qb.whereIn('tienda_id', [tid, 0]).orderBy('tienda_id', 'DESC');
    return qb.get() || null;
  }
}

export const defaultProductoService = new ProductoService();

export const syncVariantesForPlantilla = (...args) => defaultProductoService.syncVariantesForPlantilla(...args);
export const listPlantillas = (...args) => defaultProductoService.listPlantillas(...args);
export const getPlantillaById = (...args) => defaultProductoService.getPlantillaById(...args);
export const createPlantilla = (...args) => defaultProductoService.createPlantilla(...args);
export const updatePlantilla = (...args) => defaultProductoService.updatePlantilla(...args);
export const deletePlantilla = (...args) => defaultProductoService.deletePlantilla(...args);
export const listProductos = (...args) => defaultProductoService.listProductos(...args);
export const registrarHistorialCostoPrecio = (...args) => defaultProductoService.registrarHistorialCostoPrecio(...args);
export const listHistorialPrecios = (...args) => defaultProductoService.listHistorialPrecios(...args);
export const updateProducto = (...args) => defaultProductoService.updateProducto(...args);
export const previewEdicionMasivaPrecios = (...args) => defaultProductoService.previewEdicionMasivaPrecios(...args);
export const aplicarEdicionMasivaPrecios = (...args) => defaultProductoService.aplicarEdicionMasivaPrecios(...args);
export const upsertVinculoProductoTienda = (...args) => defaultProductoService.upsertVinculoProductoTienda(...args);
export const resolverVinculoPorProducto = (...args) => defaultProductoService.resolverVinculoPorProducto(...args);
export const resolverVinculoPorItem = (...args) => defaultProductoService.resolverVinculoPorItem(...args);
export const calcularStockDisponibleProducto = (...args) => defaultProductoService.calcularStockDisponibleProducto(...args);
