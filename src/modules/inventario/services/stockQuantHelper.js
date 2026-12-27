import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  TIPOS_OPERACION_STOCK,
  REFERENCIAS_TIPO,
  TIPOS_PRODUCTO,
  ESTADOS_OP_STOCK,
  ESTADOS_COMPRA,
  ESTADOS_ORDEN,
} from '../../../core/stateMachine.js';
import { convertUnitFromDb, getEmpresaConfig } from '../../base/services/configService.js';
import { MODELS } from '../../../db/models.js';
import { defaultModuleRegistry } from '../../../core/moduleRegistry.js';

export class UbicacionRepository extends BaseRepository {
  constructor() {
    super({
      table: 'ubicaciones',
      defaultOrder: 'tipo ASC, es_default DESC, nombre ASC',
      columns: ['codigo', 'nombre', 'tipo', 'parent_id', 'empresa_id', 'es_default', 'es_sistema', 'activa'],
    });
  }
}

export class LoteRepository extends BaseRepository {
  constructor() {
    super({
      table: 'lotes',
      defaultOrder: 'created_at DESC, codigo ASC',
      columns: ['codigo', 'producto_id', 'fecha_alta', 'fecha_vencimiento', 'notas', 'costo_unitario'],
    });
  }
}

export class StockQuantRepository extends BaseRepository {
  constructor(customDb = null) {
    super({
      table: 'stock_quants',
      ...(customDb ? { db: customDb } : {}),
      columns: ['ubicacion_id', 'producto_id', 'lote_id', 'lote', 'cantidad', 'cantidad_reservada'],
    });
  }
}

export const ubicacionRepo = new UbicacionRepository();
export const loteRepo = new LoteRepository();
export const stockQuantRepo = new StockQuantRepository();

export const movimientoStockRepo = new BaseRepository({
  table: 'movimientos_stock',
  columns: [
    'fecha', 'producto_id', 'ubicacion_origen_id', 'ubicacion_destino_id',
    'lote_id', 'lote', 'tipo', 'cantidad', 'stock_resultante',
    'referencia_tipo', 'referencia_id', 'nota',
    'autor_id', 'autor_nombre', 'actualizado_por_id', 'actualizado_por_nombre',
  ],
});

const productoRepo = new BaseRepository({ table: 'productos', columns: ['stock'] });
const productoCostoRepo = new BaseRepository({ model: MODELS.productos });
const vProductoRepo = new BaseRepository({ table: 'v_productos' });
const ordenRepo = new BaseRepository({ table: 'ordenes_produccion' });
const ordenEtapaRepo = new BaseRepository({ table: 'orden_etapas' });
const ordenLineaRepo = new BaseRepository({ table: 'orden_lineas' });
const recetaLineaRepo = new BaseRepository({ table: 'receta_lineas' });
const opStockRepo = new BaseRepository({ table: 'operaciones_stock' });
const opStockLineaRepo = new BaseRepository({ table: 'operacion_stock_lineas' });
const compraRepo = new BaseRepository({ table: 'compras' });

export function getUbicacionByCodigo(codigo) {
  return ubicacionRepo.query().where('codigo', codigo).get();
}

export function isInternalTipo(tipo) {
  return tipo === 'interna' || tipo === 'dedicada';
}

export function resolveLoteEnRepo(repoLote, { producto_id, lote = '', lote_id = null, fecha_vencimiento = '' }) {
  const vto = String(fecha_vencimiento || '').trim();
  if (lote_id) {
    const found = repoLote.findById(Number(lote_id));
    if (found) {
      if (vto && !found.fecha_vencimiento) {
        repoLote.update(found.id, { fecha_vencimiento: vto });
        found.fecha_vencimiento = vto;
      }
      return found;
    }
  }
  const clean = String(lote || '').trim();
  const prodId = producto_id ? Number(producto_id) : null;
  if (!clean || !prodId) return null;
  const matches = repoLote.findWhere({ producto_id: prodId, codigo: clean }, { limit: 1 });
  let existing = matches[0] || null;
  if (!existing) {
    const newId = repoLote.create({
      codigo: clean,
      producto_id: prodId,
      ...(vto ? { fecha_vencimiento: vto } : {}),
    });
    existing = repoLote.findById(newId);
  } else if (vto && !existing.fecha_vencimiento) {
    repoLote.update(existing.id, { fecha_vencimiento: vto });
    existing.fecha_vencimiento = vto;
  }
  return existing;
}

export function upsertQuant({ producto_id, ubicacion_id, lote = '', lote_id = null, delta = 0 }) {
  if (!ubicacion_id || !delta || !producto_id) return;
  const loteRow = resolveLoteEnRepo(loteRepo, { producto_id, lote, lote_id });
  const cleanLote = loteRow ? loteRow.codigo : String(lote || '').trim();
  const resolvedLoteId = loteRow ? loteRow.id : null;
  // Un quant histórico puede tener solo la etiqueta (lote_id nulo): primero
  // se busca por el id resuelto y, si no existe, por etiqueta con lote_id
  // nulo (queda migrado al actualizar, ver el update de abajo).
  let existing = null;
  if (resolvedLoteId) {
    existing = stockQuantRepo.query()
      .select('id, cantidad, lote_id')
      .where('producto_id', producto_id)
      .where('ubicacion_id', ubicacion_id)
      .where('lote', cleanLote)
      .where('lote_id', resolvedLoteId)
      .get() || null;
  }
  if (!existing) {
    existing = stockQuantRepo.query()
      .select('id, cantidad, lote_id')
      .where('producto_id', producto_id)
      .where('ubicacion_id', ubicacion_id)
      .where('lote', cleanLote)
      .whereNull('lote_id')
      .get() || null;
  }
  if (!existing && !resolvedLoteId) {
    existing = stockQuantRepo.query()
      .select('id, cantidad, lote_id')
      .where('producto_id', producto_id)
      .where('ubicacion_id', ubicacion_id)
      .where('lote', cleanLote)
      .get() || null;
  }
  if (existing) {
    const nextQty = Number(((Number(existing.cantidad) || 0) + delta).toFixed(4));
    stockQuantRepo.update(existing.id, {
      cantidad: nextQty,
      lote_id: existing.lote_id ?? resolvedLoteId,
    });
  } else {
    stockQuantRepo.create({
      producto_id,
      ubicacion_id,
      lote_id: resolvedLoteId,
      lote: cleanLote,
      cantidad: Number(delta.toFixed(4)),
    });
  }
}

export function getInternalStockTotal(producto_id) {
  const total = stockQuantRepo.query('sq')
    .innerJoin('ubicaciones', 'u', 'u.id', 'sq.ubicacion_id')
    .whereIn('u.tipo', ['interna', 'dedicada'])
    .where('sq.producto_id', producto_id)
    .sum('sq.cantidad');
  return Number((Number(total) || 0).toFixed(4));
}

export function resolveOrigenDestino({ tipo, cantidad, ubicacion_origen_id, ubicacion_destino_id }) {
  if (ubicacion_origen_id && ubicacion_destino_id) {
    return { origenId: Number(ubicacion_origen_id), destinoId: Number(ubicacion_destino_id), qty: Math.abs(cantidad) };
  }
  const depCentral = getUbicacionByCodigo('DEP-CENTRAL')?.id || null;
  const tallerExt = getUbicacionByCodigo('TALLER-EXT')?.id || depCentral;
  const prodTerm = getUbicacionByCodigo('PROD-TERM')?.id || depCentral;
  const virtProv = getUbicacionByCodigo('VIRT-PROV')?.id || null;
  const virtCli = getUbicacionByCodigo('VIRT-CLI')?.id || null;
  const virtProd = getUbicacionByCodigo('VIRT-PROD')?.id || null;
  const virtAjuste = getUbicacionByCodigo('VIRT-AJUSTE')?.id || null;

  const isPos = cantidad > 0;
  const t = String(tipo || 'ajuste').toLowerCase();
  if (t === 'compra') {
    return isPos
      ? { origenId: virtProv, destinoId: ubicacion_destino_id || depCentral, qty: Math.abs(cantidad) }
      : { origenId: ubicacion_origen_id || depCentral, destinoId: virtProv, qty: Math.abs(cantidad) };
  }
  if (t === 'remito_taller') {
    return !isPos
      ? { origenId: ubicacion_origen_id || depCentral, destinoId: ubicacion_destino_id || tallerExt, qty: Math.abs(cantidad) }
      : { origenId: ubicacion_origen_id || tallerExt, destinoId: ubicacion_destino_id || depCentral, qty: Math.abs(cantidad) };
  }
  if (t === 'venta') {
    return !isPos
      ? { origenId: ubicacion_origen_id || prodTerm, destinoId: virtCli, qty: Math.abs(cantidad) }
      : { origenId: virtCli, destinoId: ubicacion_destino_id || prodTerm, qty: Math.abs(cantidad) };
  }
  if (t.includes('consumo') || t === 'produccion') {
    return !isPos
      ? { origenId: ubicacion_origen_id || depCentral, destinoId: virtProd, qty: Math.abs(cantidad) }
      : { origenId: virtProd, destinoId: ubicacion_destino_id || prodTerm, qty: Math.abs(cantidad) };
  }
  return isPos
    ? { origenId: ubicacion_origen_id || virtAjuste, destinoId: ubicacion_destino_id || depCentral, qty: Math.abs(cantidad) }
    : { origenId: ubicacion_origen_id || depCentral, destinoId: ubicacion_destino_id || virtAjuste, qty: Math.abs(cantidad) };
}

export function registrarMovimientoStock({
  producto_id,
  tipo,
  cantidad,
  fecha,
  referencia_tipo = '',
  referencia_id = null,
  nota = '',
  ubicacion_origen_id = null,
  ubicacion_destino_id = null,
  lote = '',
  lote_id = null,
  costo_unitario = 0,
  user = null,
}) {
  const prod = producto_id
    ? vProductoRepo.query('p')
        .select('p.id, p.sku, p.nombre, p.stock, pt.tipo, pt.udm, pt.categoria')
        .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
        .where('p.id', Number(producto_id))
        .get()
    : null;
  if (!prod || prod.tipo === TIPOS_PRODUCTO.SERVICIO) return null;

  const rawQty = Number(cantidad) || 0;
  if (rawQty === 0) return null;

  const { origenId, destinoId, qty } = resolveOrigenDestino({
    tipo,
    cantidad: rawQty,
    ubicacion_origen_id,
    ubicacion_destino_id,
  });

  const prodId = prod.id;
  const loteRow = resolveLoteEnRepo(loteRepo, { producto_id: prodId, lote, lote_id });
  const cleanLote = loteRow ? loteRow.codigo : String(lote || '').trim();
  const resolvedLoteId = loteRow ? loteRow.id : null;

  // Valuación por lote: si entra a un depósito interno con costo informado
  // (recepción de compra), el costo del lote se actualiza ponderado.
  if (destinoId && resolvedLoteId && Number(costo_unitario) > 0) {
    const destTipo = ubicacionRepo.query().select('tipo').where('id', destinoId).get()?.tipo;
    if (isInternalTipo(destTipo)) {
      const quantPre = stockQuantRepo.query()
        .where('producto_id', prodId)
        .where('ubicacion_id', destinoId)
        .where('lote_id', resolvedLoteId)
        .get();
      const cantPre = Math.max(0, Number(quantPre?.cantidad || 0));
      const costoActual = Number(loteRow?.costo_unitario || 0);
      const costoNuevo = Number(costo_unitario);
      const ponderado = cantPre > 0 && costoActual > 0 && (cantPre + qty) > 0
        ? (cantPre * costoActual + qty * costoNuevo) / (cantPre + qty)
        : costoNuevo;
      loteRepo.update(resolvedLoteId, { costo_unitario: Number(ponderado.toFixed(4)) });
      if (loteRow) loteRow.costo_unitario = ponderado;
    }
  }

  const stockPreMov = getInternalStockTotal(prodId);
  if (destinoId && Number(costo_unitario) > 0 && qty > 0) {
    const destTipoCmp = ubicacionRepo.query().select('tipo').where('id', destinoId).get()?.tipo;
    if (isInternalTipo(destTipoCmp) && getEmpresaConfig()?.metodo_valuacion_inventario === 'promedio') {
      const prodCosto = productoCostoRepo.findById(prodId);
      const avgPre = Number(prodCosto?.costo_promedio || 0) > 0 ? Number(prodCosto.costo_promedio) : Number(prodCosto?.costo || 0);
      const nuevoPromedio = stockPreMov > 0 && avgPre > 0
        ? (stockPreMov * avgPre + qty * Number(costo_unitario)) / (stockPreMov + qty)
        : Number(costo_unitario);
      productoCostoRepo.update(prodId, { costo_promedio: Number(nuevoPromedio.toFixed(4)) });
    }
  }

  if (origenId) upsertQuant({ producto_id: prodId, ubicacion_id: origenId, lote: cleanLote, lote_id: resolvedLoteId, delta: -qty });
  if (destinoId) upsertQuant({ producto_id: prodId, ubicacion_id: destinoId, lote: cleanLote, lote_id: resolvedLoteId, delta: qty });

  const nuevoStock = getInternalStockTotal(prodId);
  productoRepo.update(prodId, { stock: nuevoStock });

  const origenTipo = origenId ? ubicacionRepo.query().select('tipo').where('id', origenId).get()?.tipo : null;
  const destinoTipo = destinoId ? ubicacionRepo.query().select('tipo').where('id', destinoId).get()?.tipo : null;
  let signedDelta = rawQty;
  if (origenTipo === 'virtual' && isInternalTipo(destinoTipo)) signedDelta = qty;
  else if (isInternalTipo(origenTipo) && destinoTipo === 'virtual') signedDelta = -qty;
  else if (isInternalTipo(origenTipo) && isInternalTipo(destinoTipo)) signedDelta = qty;

  return movimientoStockRepo.create({
    fecha: fecha || new Date().toISOString().slice(0, 10),
    producto_id: prodId,
    ubicacion_origen_id: origenId,
    ubicacion_destino_id: destinoId,
    lote_id: resolvedLoteId,
    lote: cleanLote,
    tipo,
    cantidad: Number(signedDelta.toFixed(4)),
    stock_resultante: nuevoStock,
    referencia_tipo,
    referencia_id: referencia_id ? Number(referencia_id) : null,
    nota,
    autor_id: user?.id || null,
    autor_nombre: user?.nombre || 'Sistema',
    actualizado_por_id: user?.id || null,
    actualizado_por_nombre: user?.nombre || 'Sistema',
  });
}

export function computeStockReservadoPorOrdenes(repos = null) {
  const oRepo = repos?.ordenRepo || ordenRepo;
  const oeRepo = repos?.ordenEtapaRepo || ordenEtapaRepo;
  const olRepo = repos?.ordenLineaRepo || ordenLineaRepo;
  const rlRepo = repos?.recetaLineaRepo || recetaLineaRepo;

  const ordenes = oRepo.query('op')
    .select('op.*')
    .whereIn('op.estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO])
    .all();

  const reservado = new Map();
  const porOrdenProducto = new Map();
  for (const op of ordenes) {
    const etapasPendientes = oeRepo.query()
      .where('orden_id', op.id)
      .where('stock_consumido', 0)
      .all();
    if (etapasPendientes.length === 0) continue;

    const pendingEtapaIds = new Set(etapasPendientes.map(e => e.etapa_id).filter(Boolean));
    const pendingRecetaEtapaIds = new Set(etapasPendientes.map(e => e.receta_etapa_id).filter(Boolean));
    const {
      applicableQtyForLine = (_ol, qty) => Number(qty || 0),
      getActiveRecetaForPlantilla = () => null,
    } = defaultModuleRegistry.getProvider('produccion.receta') || {};
    const recetaId = op.receta_id || getActiveRecetaForPlantilla(op.plantilla_id)?.id;

    const ordenLineas = olRepo.query('ol')
      .select('ol.*, p.combinacion_json')
      .innerJoin('productos', 'p', 'p.id', 'ol.producto_id')
      .where('ol.orden_id', op.id)
      .all();

    if (recetaId) {
      const lineas = rlRepo.query('rl')
        .select('rl.*, p.plantilla_id as prod_plantilla_id, pt.udm')
        .innerJoin('productos', 'p', 'p.id', 'rl.producto_id')
        .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
        .where('rl.receta_id', recetaId)
        .where('pt.tipo', '!=', 'servicio')
        .all();

      for (const l of lineas) {
        if (l.receta_etapa_id && !pendingRecetaEtapaIds.has(l.receta_etapa_id)) continue;
        if (l.etapa_id && !l.receta_etapa_id && !pendingEtapaIds.has(l.etapa_id)) continue;
        let vars = [];
        try { vars = JSON.parse(l.variantes_json || '[]'); } catch { vars = []; }
        let pares = 0;
        for (const ol of ordenLineas) pares += applicableQtyForLine(ol, ol.cantidad, vars);
        if (pares <= 0) continue;
        const conv = convertUnitFromDb(l.coeficiente, l.udm_receta || l.udm, l.udm);
        const qty = conv * pares;
        reservado.set(l.producto_id, (reservado.get(l.producto_id) || 0) + qty);
        const opKey = `${op.id}::${l.producto_id}`;
        porOrdenProducto.set(opKey, (porOrdenProducto.get(opKey) || 0) + qty);
      }
    }
  }
  reservado._porOrdenProducto = porOrdenProducto;
  return reservado;
}

/**
 * Reconcilia de forma idempotente `stock_quants.cantidad_reservada` a partir de:
 * 1) Líneas de operaciones_stock de salida en estado 'Borrador' (entrega, remito_taller, traslado) desde ubicaciones internas/dedicadas.
 * 2) Consumos pendientes de OP activas (stock_consumido = 0), descontando lo ya cubierto por remito_taller en Borrador de esa OP.
 */
export function reconciliarReservasStock(productoId = null, targetDb = null) {
  const sqRepo = targetDb ? new StockQuantRepository(targetDb) : stockQuantRepo;
  const uRepo = targetDb ? new BaseRepository({ table: 'ubicaciones', db: targetDb }) : ubicacionRepo;
  const osRepo = targetDb ? new BaseRepository({ table: 'operaciones_stock', db: targetDb }) : opStockRepo;
  const oRepo = targetDb ? new BaseRepository({ table: 'ordenes_produccion', db: targetDb }) : ordenRepo;
  const oeRepo = targetDb ? new BaseRepository({ table: 'orden_etapas', db: targetDb }) : ordenEtapaRepo;
  const olRepo = targetDb ? new BaseRepository({ table: 'orden_lineas', db: targetDb }) : ordenLineaRepo;
  const rlRepo = targetDb ? new BaseRepository({ table: 'receta_lineas', db: targetDb }) : recetaLineaRepo;

  const targetProdId = productoId ? Number(productoId) : null;

  return sqRepo.transaction(() => {
    const ubicaciones = uRepo.findAll();
    if (!ubicaciones.length) return;
    const internalIds = new Set(ubicaciones.filter(u => isInternalTipo(u.tipo)).map(u => Number(u.id)));
    const depCentral = ubicaciones.find(u => u.codigo === 'DEP-CENTRAL') || ubicaciones.find(u => isInternalTipo(u.tipo));
    if (!depCentral) return;

    // 1. Reservas por operaciones de salida en Borrador
    const opsQuery = osRepo.query('os')
      .select('os.id, os.tipo, os.referencia_tipo, os.referencia_id, os.ubicacion_origen_id, osl.producto_id, osl.cantidad, osl.lote, osl.lote_id')
      .innerJoin('operacion_stock_lineas', 'osl', 'osl.operacion_id', 'os.id')
      .where('os.estado', ESTADOS_OP_STOCK.BORRADOR)
      .whereIn('os.tipo', [TIPOS_OPERACION_STOCK.ENTREGA, TIPOS_OPERACION_STOCK.REMITO_TALLER, TIPOS_OPERACION_STOCK.TRASLADO]);
    if (targetProdId) opsQuery.where('osl.producto_id', targetProdId);
    const opsBorrador = opsQuery.all();

    // Clave por quant: `${producto_id}::${ubicacion_id}::${lote}`
    const desiredByQuantKey = new Map();
    const coveredByRemitoOrden = new Map();

    for (const row of opsBorrador) {
      const pid = Number(row.producto_id);
      const uid = Number(row.ubicacion_origen_id || depCentral.id);
      if (!internalIds.has(uid)) continue;
      const qty = Number(row.cantidad || 0);
      if (!(qty > 0)) continue;
      const cleanLote = String(row.lote || '').trim();
      const qKey = `${pid}::${uid}::${cleanLote}`;
      desiredByQuantKey.set(qKey, (desiredByQuantKey.get(qKey) || 0) + qty);

      if (row.tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER && row.referencia_tipo === REFERENCIAS_TIPO.ORDEN && row.referencia_id) {
        const cKey = `${row.referencia_id}::${pid}`;
        coveredByRemitoOrden.set(cKey, (coveredByRemitoOrden.get(cKey) || 0) + qty);
      }
    }

    // 2. Reservas por OP activas (descontando lo cubierto por remito_taller en Borrador)
    const opResMap = computeStockReservadoPorOrdenes({
      ordenRepo: oRepo,
      ordenEtapaRepo: oeRepo,
      ordenLineaRepo: olRepo,
      recetaLineaRepo: rlRepo,
    });
    const porOrdenProd = opResMap._porOrdenProducto || new Map();
    const extraOpByProd = new Map();
    for (const [opKey, reqQty] of porOrdenProd.entries()) {
      const [, pidStr] = opKey.split('::');
      const pid = Number(pidStr);
      if (targetProdId && pid !== targetProdId) continue;
      const covered = coveredByRemitoOrden.get(opKey) || 0;
      const remanente = Math.max(0, reqQty - covered);
      if (remanente > 0) {
        extraOpByProd.set(pid, (extraOpByProd.get(pid) || 0) + remanente);
      }
    }
    for (const [pid, qty] of extraOpByProd.entries()) {
      const qKey = `${pid}::${depCentral.id}::`;
      desiredByQuantKey.set(qKey, (desiredByQuantKey.get(qKey) || 0) + qty);
    }

    // 3. Aplicar sobre stock_quants de forma idempotente
    const qQuery = sqRepo.query('sq').select('sq.id, sq.producto_id, sq.ubicacion_id, sq.lote, sq.cantidad_reservada');
    if (targetProdId) qQuery.where('sq.producto_id', targetProdId);
    const existingQuants = qQuery.all();

    const existingByKey = new Map();
    for (const q of existingQuants) {
      const key = `${q.producto_id}::${q.ubicacion_id}::${String(q.lote || '').trim()}`;
      existingByKey.set(key, q);
      const desired = Number((desiredByQuantKey.get(key) || 0).toFixed(4));
      if (Math.abs(Number(q.cantidad_reservada || 0) - desired) > 0.0001) {
        sqRepo.update(q.id, { cantidad_reservada: desired });
      }
    }

    for (const [key, rawQty] of desiredByQuantKey.entries()) {
      if (existingByKey.has(key)) continue;
      const desired = Number(rawQty.toFixed(4));
      if (!(desired > 0)) continue;
      const [pidStr, uidStr, cleanLote] = key.split('::');
      sqRepo.create({
        producto_id: Number(pidStr),
        ubicacion_id: Number(uidStr),
        lote_id: null,
        lote: cleanLote || '',
        cantidad: 0,
        cantidad_reservada: desired,
      });
    }
  });
}

function computeEntradasSalidasPrevistasMap() {
  const entradas = new Map();
  const salidas = new Map();

  // Operaciones en Borrador (recepcion / entrega)
  const opsBorrador = opStockRepo.query('os')
    .select('os.id, os.tipo, os.referencia_tipo, os.referencia_id, osl.producto_id, osl.cantidad')
    .innerJoin('operacion_stock_lineas', 'osl', 'osl.operacion_id', 'os.id')
    .where('os.estado', ESTADOS_OP_STOCK.BORRADOR)
    .whereIn('os.tipo', [TIPOS_OPERACION_STOCK.RECEPCION, TIPOS_OPERACION_STOCK.RECEPCION_COMPRA, TIPOS_OPERACION_STOCK.ENTREGA, 'entrega_venta'])
    .all();

  const comprasConRecBorrador = new Set();
  for (const op of opsBorrador) {
    if (op.referencia_tipo === REFERENCIAS_TIPO.COMPRA && op.referencia_id) {
      comprasConRecBorrador.add(Number(op.referencia_id));
    }
    const pid = Number(op.producto_id);
    const qty = Number(op.cantidad || 0);
    if (!pid || !(qty > 0)) continue;
    if (op.tipo === TIPOS_OPERACION_STOCK.RECEPCION || op.tipo === TIPOS_OPERACION_STOCK.RECEPCION_COMPRA) {
      entradas.set(pid, (entradas.get(pid) || 0) + qty);
    } else {
      salidas.set(pid, (salidas.get(pid) || 0) + qty);
    }
  }

  // Compras en Borrador o Confirmado sin recepción asociada
  const compras = compraRepo.query('c')
    .select('c.id, cl.producto_id, cl.cantidad')
    .innerJoin('compra_lineas', 'cl', 'cl.compra_id', 'c.id')
    .whereIn('c.estado', [ESTADOS_COMPRA.BORRADOR, ESTADOS_COMPRA.CONFIRMADO])
    .where('c.clase_documento', '!=', 'nota_credito')
    .all();
  for (const c of compras) {
    if (comprasConRecBorrador.has(Number(c.id))) continue;
    const pid = Number(c.producto_id);
    const qty = Number(c.cantidad || 0);
    if (pid && qty > 0) entradas.set(pid, (entradas.get(pid) || 0) + qty);
  }

  // OP activas: entradas pendientes a PROD-TERM y salidas por consumos pendientes
  const opLines = ordenLineaRepo.query('ol')
    .select('ol.producto_id, ol.cantidad')
    .innerJoin('ordenes_produccion', 'op', 'op.id', 'ol.orden_id')
    .whereIn('op.estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO])
    .all();
  for (const ol of opLines) {
    const pid = Number(ol.producto_id);
    const pend = Math.max(0, Number(ol.cantidad || 0));
    if (pid && pend > 0) entradas.set(pid, (entradas.get(pid) || 0) + pend);
  }

  const consumosOp = computeStockReservadoPorOrdenes();
  for (const [pid, qty] of consumosOp.entries()) {
    if (qty > 0) salidas.set(pid, (salidas.get(pid) || 0) + qty);
  }

  return { entradas, salidas };
}

export function getInventarioResumen() {
  const productos = vProductoRepo.query('p')
    .select("p.*, pt.nombre as plantilla_nombre, pt.tipo, pt.categoria, pt.udm, pt.alicuota_iva, pt.se_compra, pt.se_fabrica, COALESCE(pt.lead_time_dias, 0) as lead_time_dias, pt.proveedor_id, COALESCE(c.nombre, '') as proveedor_nombre")
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
    .where('p.activo', 1)
    .where('pt.tipo', '!=', 'servicio')
    .orderBy('pt.categoria', 'ASC')
    .orderBy('p.nombre', 'ASC')
    .all();

  const { entradas, salidas } = computeEntradasSalidasPrevistasMap();

  return productos.map(p => {
    const stock_fisico = Number(Number(p.stock_fisico ?? p.stock ?? 0).toFixed(4));
    const stock_reservado = Number(Number(p.stock_reservado || 0).toFixed(4));
    const stock_disponible = Number((stock_fisico - stock_reservado).toFixed(4));
    const ent = Number(entradas.get(p.id) || 0);
    const sal = Number(salidas.get(p.id) || 0);
    const stock_proximo = Number((stock_fisico + ent - sal).toFixed(4));

    const stock_minimo = Number(p.stock_minimo || 0);
    const minimo_compra = Number(p.minimo_compra || 0);
    const alerta_minimo = stock_disponible <= stock_minimo && (stock_minimo > 0 || stock_reservado > 0 || stock_disponible < 0);
    const faltante_bruto = Math.max(0, stock_minimo - stock_disponible);
    const a_comprar = faltante_bruto > 0 && minimo_compra > 0
      ? Math.max(faltante_bruto, minimo_compra)
      : faltante_bruto;

    return {
      ...p,
      stock: stock_fisico,
      stock_fisico,
      stock_reservado,
      reservado: stock_reservado,
      stock_disponible,
      disponible: stock_disponible,
      stock_proximo,
      proximo: stock_proximo,
      stock_minimo,
      minimo_compra,
      alerta_minimo,
      a_comprar: Number(a_comprar.toFixed(4)),
    };
  });
}
