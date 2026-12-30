import { BaseRepository } from '../../../core/BaseRepository.js';
import { ESTADOS_OP_STOCK, ESTADOS_OC, REFERENCIAS_TIPO, TIPOS_OPERACION_STOCK } from '../../../core/stateMachine.js';
import { convertUnitFromDb } from '../../base/services/configService.js';
import { resolveVariantForPlantilla } from './presupuestoService.js';
import { applicableQtyForLine, getActiveRecetaForPlantilla } from './recetaService.js';
import { createOperacionStock, deleteOperacionStock } from '../../inventario/services/operacionStockService.js';
import { createOrdenCompra, asegurarProveedorADefinir } from '../../compras/services/ordenCompraService.js';
import { resolverPrecioCompra } from '../../comercial/services/condicionesComercialesService.js';

const recetaLineaRepo = new BaseRepository({ table: 'receta_lineas' });
const ordenLineaRepo = new BaseRepository({ table: 'orden_lineas' });
const vProductoRepo = new BaseRepository({ table: 'v_productos' });
const ubicacionRepo = new BaseRepository({ table: 'ubicaciones' });
const stockQuantRepo = new BaseRepository({ table: 'stock_quants' });
const operacionStockRepo = new BaseRepository({ table: 'operaciones_stock' });
const opLineaRepo = new BaseRepository({ table: 'operacion_stock_lineas' });
const contactoRepo = new BaseRepository({ table: 'contactos' });
const prodProvRepo = new BaseRepository({ table: 'producto_proveedores' });
const reqInsumoRepo = new BaseRepository({ table: 'requerimiento_insumos' });

/** Código de la ubicación propia de cada taller externo (una por contacto taller). */
export function codigoUbicacionTaller(tallerId) {
  return tallerId ? `TALLER-${Number(tallerId)}` : null;
}

export function getUbicacionTallerId(tallerId) {
  const codigo = codigoUbicacionTaller(tallerId);
  if (!codigo) return null;
  return ubicacionRepo.query().select('id').where('codigo', codigo).get()?.id || null;
}

/**
 * Ubicación automática por taller: se crea la primera vez que el taller
 * recibe insumos (`TALLER-<contacto_id>`, interna). Idempotente.
 */
export function ensureUbicacionTaller(tallerId) {
  if (!tallerId) return null;
  const existente = getUbicacionTallerId(tallerId);
  if (existente) return existente;
  const contacto = contactoRepo.findById(Number(tallerId));
  const nombre = contacto?.nombre ? `Taller — ${contacto.nombre}` : 'Taller externo';
  return ubicacionRepo.create({
    codigo: codigoUbicacionTaller(tallerId),
    nombre,
    tipo: 'interna',
    activa: 1,
  });
}

/**
 * Prorratea una cantidad total entre las líneas de una orden de producción.
 */
export function distribuirCantidadEnLineas(oLineas, totalQty) {
  const result = new Map();
  const qty = Math.max(0, Number(totalQty) || 0);
  if (!oLineas.length || qty <= 0) return result;
  if (oLineas.length === 1) {
    result.set(Number(oLineas[0].producto_id), Number(qty.toFixed(4)));
    return result;
  }
  const sumOrden = oLineas.reduce((s, ol) => s + Math.max(0, Number(ol.cantidad || 0)), 0);
  if (sumOrden <= 0) return result;
  let restante = qty;
  oLineas.forEach((ol, idx) => {
    const prodId = Number(ol.producto_id);
    const share = idx === oLineas.length - 1
      ? restante
      : Number(Math.min(restante, (qty * Number(ol.cantidad || 0)) / sumOrden).toFixed(4));
    restante = Number(Math.max(0, restante - share).toFixed(4));
    if (share > 0) result.set(prodId, (result.get(prodId) || 0) + share);
  });
  return result;
}

/**
 * Explota una línea de receta según las variantes de la orden de producción.
 */
export function explodeRecetaLineForOrden(line, ordenLineas, udmCompra) {
  let vars = [];
  try { vars = JSON.parse(line.variantes_json || '[]'); } catch { vars = []; }
  const conv = convertUnitFromDb(line.coeficiente, line.udm_receta || udmCompra, udmCompra);

  if (Number(line.emparejar_variante) !== 1) {
    let pares = 0;
    for (const ol of ordenLineas) pares += applicableQtyForLine(ol, ol.cantidad, vars);
    if (pares <= 0) return [];
    return [{
      producto_id: line.producto_id,
      producto_nombre: line.producto_nombre,
      stock: line.stock,
      qty: Number((conv * pares).toFixed(4)),
    }];
  }

  const byProd = new Map();
  for (const ol of ordenLineas) {
    const pares = applicableQtyForLine(ol, ol.cantidad, vars);
    if (pares <= 0) continue;
    let combo = {};
    try { combo = JSON.parse(ol.combinacion_json || '{}'); } catch { combo = {}; }
    const matched = line.prod_plantilla_id ? resolveVariantForPlantilla(line.prod_plantilla_id, combo) : null;
    const targetId = matched ? matched.id : line.producto_id;
    const prev = byProd.get(targetId);
    const addQty = conv * pares;
    if (prev) {
      prev.qty += addQty;
    } else {
      byProd.set(targetId, {
        producto_id: targetId,
        producto_nombre: matched ? matched.nombre : line.producto_nombre,
        stock: matched ? matched.stock : line.stock,
        qty: addQty,
      });
    }
  }
  return Array.from(byProd.values()).map(r => ({ ...r, qty: Number(r.qty.toFixed(4)) }));
}

/**
 * Planifica remitos a taller en Borrador y compras en Borrador por faltantes al crear una orden.
 * Un remito por etapa con taller (hacia su ubicación propia `TALLER-<id>`);
 * los insumos sin taller quedan en el remito genérico legacy (`TALLER-EXT`).
 * El disponible se mide en DEP-CENTRAL y se asigna en orden de etapa.
 */
export function planificarDocumentosOrden({ ordenId, codigo, fechaInicio, insumos = [], insumosComprados = null, consolidadoHermanos = null, user = null }) {
  if (!insumos || insumos.length === 0) return;
  // Insumos ya marcados «Comprado» en el requerimiento (compra encargada por fuera
  // del sistema): no se les genera OC automática, para no duplicar la compra.
  // El remito al taller sí se planifica igual, con el stock disponible que haya.
  const compradosSet = insumosComprados instanceof Set ? insumosComprados : new Set(insumosComprados || []);
  const esComprado = (ins) => {
    if (!compradosSet.size) return false;
    const pid = Number(ins.producto_id);
    if (compradosSet.has(pid)) return true;
    return [`${pid}|${Number(ins.receta_etapa_id || 0)}`, `${pid}|${Number(ins.etapa_id || 0)}`, `${pid}|0`]
      .some((k) => compradosSet.has(k));
  };

  const depCentralId = ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id || null;
  const restantePorProducto = new Map();
  const disponibleDepCentral = (productoId) => {
    const key = Number(productoId);
    if (!restantePorProducto.has(key)) {
      let disponible = 0;
      if (depCentralId) {
        const quants = stockQuantRepo.query()
          .select('cantidad, cantidad_reservada')
          .where('producto_id', key)
          .where('ubicacion_id', depCentralId)
          .all();
        disponible = quants.reduce((s, q) => s + Math.max(0, Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)), 0);
      }
      restantePorProducto.set(key, Number(disponible.toFixed(4)));
    }
    return restantePorProducto.get(key);
  };

  const gruposRemito = new Map();
  const comprasPorProveedor = new Map();
  const productosConsolidados = new Set();
  const prodCache = new Map();

  for (const ins of insumos) {
    if (ins.producto_tipo === 'servicio') continue;
    const req = Number(ins.cantidad_requerida || 0);
    if (req <= 0) continue;

    if (!prodCache.has(Number(ins.producto_id))) {
      prodCache.set(Number(ins.producto_id), vProductoRepo.query('p')
        .select('p.id, p.plantilla_id, p.costo, p.precio, p.minimo_compra, p.stock, pt.proveedor_id, pt.alicuota_iva')
        .innerJoin('producto_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
        .where('p.id', ins.producto_id)
        .get() || null);
    }
    const prod = prodCache.get(Number(ins.producto_id));
    if (!prod) continue;

    const disponible = depCentralId ? disponibleDepCentral(ins.producto_id) : Math.max(0, Number(prod.stock ?? ins.stock_actual ?? 0));
    const aEntregar = Number(Math.min(req, disponible).toFixed(4));
    const faltante = Number(Math.max(0, req - aEntregar).toFixed(4));
    if (depCentralId) restantePorProducto.set(Number(ins.producto_id), Number((disponible - aEntregar).toFixed(4)));

    if (aEntregar > 0) {
      const tallerId = ins.taller_id ? Number(ins.taller_id) : null;
      const ordenEtapaId = ins.orden_etapa_id ? Number(ins.orden_etapa_id) : null;
      const key = tallerId ? `etapa:${ordenEtapaId || ins.etapa_nombre || 's/n'}:${tallerId}` : 'legacy';
      if (!gruposRemito.has(key)) {
        gruposRemito.set(key, {
          tallerId,
          ordenEtapaId,
          etapaNombre: ins.etapa_nombre || '',
          lineas: [],
        });
      }
      gruposRemito.get(key).lineas.push({
        producto_id: ins.producto_id,
        descripcion: ins.producto_nombre,
        cantidad: aEntregar,
        udm: ins.udm || 'unidades',
      });
    }

    if (faltante > 0 && !esComprado(ins)) {
      let provId = prod.proveedor_id ? Number(prod.proveedor_id) : 0;
      if (!provId) {
        const pp = prodProvRepo.query()
          .select('contacto_id')
          .where('producto_id', prod.id)
          .where('activo', 1)
          .orderBy('prioridad', 'ASC')
          .orderBy('id', 'ASC')
          .limit(1)
          .get()
          || prodProvRepo.query()
            .select('contacto_id')
            .whereNull('producto_id')
            .where('plantilla_id', prod.plantilla_id || 0)
            .where('activo', 1)
            .orderBy('prioridad', 'ASC')
            .orderBy('id', 'ASC')
            .limit(1)
            .get();
        if (pp?.contacto_id) provId = Number(pp.contacto_id);
      }
      // Sin proveedor asignado: la línea no se pierde — va a la OC borrador del
      // contacto sistema «Proveedor a definir», bloqueada para enviar hasta que
      // se le asigne el proveedor real en su ficha.
      if (!provId) provId = asegurarProveedorADefinir();
      // Consolidación entre lotes hermanos: el faltante de esta orden más el
      // lote bruto de compra de los hermanos aún no lanzados (una sola OC).
      const extraHermanos = consolidadoHermanos?.porProducto?.get(Number(ins.producto_id)) || 0;
      const faltanteTotal = faltante + extraHermanos;
      if (extraHermanos > 0) productosConsolidados.add(Number(ins.producto_id));
      const minimo = Number(prod.minimo_compra || 0);
      const qtyBase = minimo > 0 ? Math.max(faltanteTotal, minimo) : faltanteTotal;
      const resuelto = resolverPrecioCompra({
        contacto_id: provId,
        producto_id: ins.producto_id,
        cantidad: qtyBase,
        precio_base: Number(prod.costo || prod.precio || 0),
        auto_presentacion: true,
      });
      const qtyComprar = (resuelto.tarifa_id || resuelto.presentacion) ? resuelto.cantidad_normalizada : qtyBase;
      if (!comprasPorProveedor.has(provId)) {
        comprasPorProveedor.set(provId, []);
      }
      comprasPorProveedor.get(provId).push({
        producto_id: ins.producto_id,
        descripcion: ins.producto_nombre,
        cantidad: qtyComprar,
        udm: ins.udm || 'unidades',
        precio_unitario: Number(resuelto.precio_unitario || prod.costo || prod.precio || 0),
        alicuota_iva: Number(prod.alicuota_iva ?? 21),
        presentacion_id: resuelto.presentacion_id || null,
        presentacion_denominacion: resuelto.presentacion_denominacion || '',
        cantidad_paquete: resuelto.cantidad_paquete || 1,
        cantidad_paquetes: resuelto.cantidad_paquetes || 0,
        precio_paquete: resuelto.precio_paquete || 0,
      });
    }
  }

  for (const grupo of gruposRemito.values()) {
    if (!grupo.lineas.length) continue;
    if (grupo.tallerId) {
      createOperacionStock({
        fecha: fechaInicio,
        tipo: TIPOS_OPERACION_STOCK.REMITO_TALLER,
        ubicacion_origen_id: depCentralId || undefined,
        ubicacion_destino_id: ensureUbicacionTaller(grupo.tallerId) || undefined,
        contacto_id: grupo.tallerId,
        referencia_tipo: REFERENCIAS_TIPO.ORDEN,
        referencia_id: ordenId,
        orden_etapa_id: grupo.ordenEtapaId,
        estado: ESTADOS_OP_STOCK.BORRADOR,
        motivo: `Entrega materiales ${codigo}${grupo.etapaNombre ? ` · Etapa ${grupo.etapaNombre}` : ''}`,
        lineas: grupo.lineas,
      }, user);
    } else {
      createOperacionStock({
        fecha: fechaInicio,
        tipo: TIPOS_OPERACION_STOCK.REMITO_TALLER,
        referencia_tipo: REFERENCIAS_TIPO.ORDEN,
        referencia_id: ordenId,
        estado: ESTADOS_OP_STOCK.BORRADOR,
        motivo: `Entrega materiales ${codigo}`,
        lineas: grupo.lineas,
      }, user);
    }
  }

  for (const [proveedorId, cLineas] of comprasPorProveedor.entries()) {
    const esADefinir = Number(proveedorId) === Number(asegurarProveedorADefinir());
    createOrdenCompra({
      proveedor_id: proveedorId,
      origen_tipo: 'orden',
      origen_id: ordenId,
      fecha: fechaInicio,
      estado: ESTADOS_OC.BORRADOR,
      observaciones: esADefinir
        ? `Generado automáticamente por faltante en ${codigo} — completar el proveedor real antes de enviar`
        : `Generado automáticamente por faltante en ${codigo}${productosConsolidados.size ? ' (incluye lotes hermanos)' : ''}`,
      lineas: cLineas,
    }, user);
  }

  // Los hermanos ya quedaron cubiertos por la OC consolidada: marcarlos
  // comprados para que su lanzamiento no genere una OC duplicada.
  if (productosConsolidados.size && consolidadoHermanos?.requerimientoIds?.length) {
    for (const fila of reqInsumoRepo.query()
      .select('id, producto_id')
      .whereIn('requerimiento_id', consolidadoHermanos.requerimientoIds)
      .where('comprado', 0)
      .all()) {
      if (productosConsolidados.has(Number(fila.producto_id))) {
        reqInsumoRepo.update(fila.id, { comprado: 1 });
      }
    }
  }
}

/**
 * Descuenta de los remitos a taller en Borrador los insumos ya consumidos directamente desde DEP-CENTRAL.
 */
export function reconciliarRemitosTallerBorrador(ordenId, depItems, ordenEtapaId = null, tallerId = null) {
  if (!depItems || depItems.length === 0) return;
  const remitos = operacionStockRepo.query()
    .where('referencia_tipo', REFERENCIAS_TIPO.ORDEN)
    .where('referencia_id', Number(ordenId))
    .where('tipo', TIPOS_OPERACION_STOCK.REMITO_TALLER)
    .where('estado', ESTADOS_OP_STOCK.BORRADOR)
    .all()
    // Solo el remito de esta etapa (con taller) o el genérico legacy (sin taller).
    .filter(rem => rem.orden_etapa_id
      ? Number(rem.orden_etapa_id) === Number(ordenEtapaId || 0)
      : !tallerId);
  if (remitos.length === 0) return;

  const porDescontar = new Map();
  for (const it of depItems) {
    const pid = Number(it.producto_id);
    porDescontar.set(pid, (porDescontar.get(pid) || 0) + Number(it.cantidad || 0));
  }

  for (const rem of remitos) {
    const lineas = opLineaRepo.query().where('operacion_id', rem.id).all();
    let quedanLineas = false;
    for (const rl of lineas) {
      const pid = Number(rl.producto_id);
      const pend = porDescontar.get(pid) || 0;
      if (pend <= 0) {
        if (Number(rl.cantidad || 0) > 0) quedanLineas = true;
        continue;
      }
      const origQty = Number(rl.cantidad || 0);
      const descontado = Math.min(origQty, pend);
      const nuevaQty = Number((origQty - descontado).toFixed(4));
      porDescontar.set(pid, Number((pend - descontado).toFixed(4)));
      if (nuevaQty > 0.0001) {
        opLineaRepo.update(rl.id, { cantidad: nuevaQty });
        quedanLineas = true;
      } else {
        opLineaRepo.delete(rl.id);
      }
    }
    if (!quedanLineas) {
      deleteOperacionStock(rem.id);
    }
  }
}

/**
 * Lotes efectivamente enviados a la etapa (remitos confirmados), por producto.
 * El consumo desde el taller respeta esos lotes antes que FEFO genérico.
 */
function lotesEnviadosPorProducto({ ordenId, ordenEtapaId, tallerId }) {
  const ops = operacionStockRepo.query()
    .where('tipo', TIPOS_OPERACION_STOCK.REMITO_TALLER)
    .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
    .where('referencia_tipo', REFERENCIAS_TIPO.ORDEN)
    .where('referencia_id', Number(ordenId))
    .all()
    .filter(op => op.orden_etapa_id
      ? Number(op.orden_etapa_id) === Number(ordenEtapaId || 0)
      : !tallerId);
  const porProducto = new Map();
  for (const op of ops) {
    const lineas = opLineaRepo.query().where('operacion_id', op.id).all();
    for (const l of lineas) {
      const pid = Number(l.producto_id);
      if (!porProducto.has(pid)) porProducto.set(pid, new Map());
      const key = `${l.lote_id || 0}|${l.lote || ''}`;
      const prev = porProducto.get(pid).get(key) || {
        lote_id: l.lote_id || null,
        lote: l.lote || '',
        cantidad: 0,
      };
      prev.cantidad = Number((prev.cantidad + Number(l.cantidad || 0)).toFixed(4));
      porProducto.get(pid).set(key, prev);
    }
  }
  return porProducto;
}

/**
 * Consume los insumos de una etapa completada: primero desde la ubicación
 * del taller de la etapa (o `TALLER-EXT` legacy si no hay taller) y
 * el resto desde DEP-CENTRAL.
 */
export function consumirInsumosEtapa({ orden, etapa, ordenLineas, fecha, user = null }) {
  const oLineas = ordenLineas || ordenLineaRepo.query('ol')
    .select('ol.*, p.combinacion_json')
    .innerJoin('productos', 'p', 'p.id', 'ol.producto_id')
    .where('ol.orden_id', orden.id)
    .all();

  const recetaId = orden.receta_id || getActiveRecetaForPlantilla(
    orden.plantilla_id,
    oLineas.length === 1 ? oLineas[0].producto_id : null,
  )?.id;

  if (!recetaId || (!etapa.receta_etapa_id && !etapa.etapa_id)) return;

  const allRLineas = recetaLineaRepo.query('rl')
    .select('rl.*, p.plantilla_id as prod_plantilla_id, p.nombre as producto_nombre, p.stock, pt.udm, pt.tipo')
    .innerJoin('v_productos', 'p', 'p.id', 'rl.producto_id')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('rl.receta_id', recetaId)
    .where('pt.tipo', '!=', 'servicio')
    .all();

  const rLineas = allRLineas.filter(l =>
    (etapa.receta_etapa_id && Number(l.receta_etapa_id) === Number(etapa.receta_etapa_id))
    || (etapa.etapa_id && Number(l.etapa_id) === Number(etapa.etapa_id))
  );

  const tallerId = etapa.taller_id ? Number(etapa.taller_id) : null;
  const tallerLocId = tallerId
    ? (getUbicacionTallerId(tallerId) || ensureUbicacionTaller(tallerId))
    : (ubicacionRepo.query().select('id').where('codigo', 'TALLER-EXT').get()?.id || null);
  const lotesEnviados = lotesEnviadosPorProducto({ ordenId: orden.id, ordenEtapaId: etapa.id, tallerId });
  const depCentralId = ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id || null;
  const virtProdId = ubicacionRepo.query().select('id').where('codigo', 'VIRT-PROD').get()?.id
    || ubicacionRepo.query().select('id').where('codigo', 'VIRT-CLI').get()?.id
    || null;

  const tallerItems = [];
  const depItems = [];

  for (const l of rLineas) {
    const exploded = explodeRecetaLineForOrden(l, oLineas, l.udm);
    for (const item of exploded) {
      if (item.qty <= 0) continue;
      let qtyTaller = 0;
      if (tallerLocId) {
        qtyTaller = Math.max(0, Number(
          stockQuantRepo.query().where('producto_id', item.producto_id).where('ubicacion_id', tallerLocId).sum('cantidad') || 0
        ));
      }
      const fromTaller = Math.min(item.qty, qtyTaller);
      const fromDep = Number((item.qty - fromTaller).toFixed(4));

      if (fromTaller > 0) {
        // Primero los lotes enviados en el remito de la etapa; el resto, lote genérico legacy.
        let restante = fromTaller;
        const lotes = [...(lotesEnviados.get(Number(item.producto_id))?.values() || [])]
          .filter(x => x.cantidad > 0)
          .sort((a, b) => String(a.lote || '').localeCompare(String(b.lote || '')));
        for (const loteRow of lotes) {
          if (restante <= 0) break;
          const tomar = Math.min(restante, loteRow.cantidad);
          tallerItems.push({
            producto_id: item.producto_id,
            cantidad: Number(tomar.toFixed(4)),
            udm: l.udm || 'unidades',
            lote_id: loteRow.lote_id || null,
            lote: loteRow.lote || orden.codigo,
          });
          restante = Number((restante - tomar).toFixed(4));
          loteRow.cantidad = Number((loteRow.cantidad - tomar).toFixed(4));
        }
        if (restante > 0) {
          tallerItems.push({ producto_id: item.producto_id, cantidad: restante, udm: l.udm || 'unidades', lote: orden.codigo });
        }
      }
      if (fromDep > 0) {
        depItems.push({ producto_id: item.producto_id, cantidad: fromDep, udm: l.udm || 'unidades', lote: orden.codigo });
      }
    }
  }

  if (tallerItems.length > 0 && tallerLocId && virtProdId) {
    createOperacionStock({
      fecha,
      tipo: TIPOS_OPERACION_STOCK.ENTREGA,
      ubicacion_origen_id: tallerLocId,
      ubicacion_destino_id: virtProdId,
      contacto_id: tallerId || null,
      referencia_tipo: REFERENCIAS_TIPO.ORDEN,
      referencia_id: orden.id,
      orden_etapa_id: etapa.id,
      estado: ESTADOS_OP_STOCK.CONFIRMADO,
      motivo: `Consumo ${orden.codigo} · Etapa ${etapa.nombre} (Taller)`,
      lineas: tallerItems,
    }, user);
  }

  if (depItems.length > 0 && depCentralId && virtProdId) {
    createOperacionStock({
      fecha,
      tipo: TIPOS_OPERACION_STOCK.ENTREGA,
      ubicacion_origen_id: depCentralId,
      ubicacion_destino_id: virtProdId,
      referencia_tipo: REFERENCIAS_TIPO.ORDEN,
      referencia_id: orden.id,
      orden_etapa_id: etapa.id,
      estado: ESTADOS_OP_STOCK.CONFIRMADO,
      motivo: `Consumo ${orden.codigo} · Etapa ${etapa.nombre}`,
      lineas: depItems,
    }, user);
    reconciliarRemitosTallerBorrador(orden.id, depItems, etapa.id, tallerId);
  }
}

/**
 * Registra una operación de ajuste/merma confirmada (VIRT-PROD -> VIRT-AJUSTE) para trazabilidad.
 */
export function registrarMermaEtapa({ orden, etapa, ordenLineas, cantidadMerma, fecha, user = null }) {
  if (!(cantidadMerma > 0)) return null;
  const virtProdId = ubicacionRepo.query().select('id').where('codigo', 'VIRT-PROD').get()?.id || null;
  const virtAjusteId = ubicacionRepo.query().select('id').where('codigo', 'VIRT-AJUSTE').get()?.id || null;
  if (!virtProdId || !virtAjusteId) return null;

  const mermaMap = distribuirCantidadEnLineas(ordenLineas, cantidadMerma);
  const mermaLineas = Array.from(mermaMap.entries()).map(([producto_id, cantidad]) => ({
    producto_id,
    cantidad,
    lote: orden.codigo,
  }));
  if (mermaLineas.length === 0) return null;

  return createOperacionStock({
    fecha,
    tipo: TIPOS_OPERACION_STOCK.AJUSTE,
    ubicacion_origen_id: virtProdId,
    ubicacion_destino_id: virtAjusteId,
    referencia_tipo: REFERENCIAS_TIPO.ORDEN,
    referencia_id: orden.id,
    orden_etapa_id: etapa.id,
    estado: ESTADOS_OP_STOCK.CONFIRMADO,
    motivo: `Merma ${orden.codigo} · Etapa ${etapa.nombre}`,
    lineas: mermaLineas,
  }, user);
}

/**
 * Saldo de insumos de la etapa que siguen físicamente en el taller:
 * enviado (remitos confirmados) − consumido − devuelto, por producto.
 */
export function resumenStockTallerEtapa(ordenEtapaId) {
  const etapaId = Number(ordenEtapaId || 0);
  if (!etapaId) return [];
  const etapaRow = new BaseRepository({ table: 'orden_etapas' }).findById(etapaId);
  const tallerLocId = etapaRow?.taller_id
    ? getUbicacionTallerId(etapaRow.taller_id)
    : (ubicacionRepo.query().select('id').where('codigo', 'TALLER-EXT').get()?.id || null);
  const depCentralId = ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id || null;
  const ops = operacionStockRepo.query()
    .where('orden_etapa_id', etapaId)
    .all()
    .filter(op => op.estado !== ESTADOS_OP_STOCK.ANULADO);
  const porProducto = new Map();
  const sumar = (productoId, campo, cantidad) => {
    const pid = Number(productoId);
    if (!porProducto.has(pid)) porProducto.set(pid, { producto_id: pid, enviado: 0, consumido: 0, devuelto: 0, saldo: 0 });
    porProducto.get(pid)[campo] = Number((porProducto.get(pid)[campo] + Number(cantidad || 0)).toFixed(4));
  };
  for (const op of ops) {
    const lineas = opLineaRepo.query().where('operacion_id', op.id).all();
    for (const l of lineas) {
      if (op.tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER && op.estado === ESTADOS_OP_STOCK.CONFIRMADO) sumar(l.producto_id, 'enviado', l.cantidad);
      else if (op.tipo === TIPOS_OPERACION_STOCK.ENTREGA && op.estado === ESTADOS_OP_STOCK.CONFIRMADO && (!tallerLocId || Number(op.ubicacion_origen_id) === Number(tallerLocId))) sumar(l.producto_id, 'consumido', l.cantidad);
      else if (op.tipo === TIPOS_OPERACION_STOCK.TRASLADO && op.estado === ESTADOS_OP_STOCK.CONFIRMADO && (!depCentralId || Number(op.ubicacion_destino_id) === Number(depCentralId))) sumar(l.producto_id, 'devuelto', l.cantidad);
    }
  }
  return [...porProducto.values()]
    .map(r => ({ ...r, saldo: Number((r.enviado - r.consumido - r.devuelto).toFixed(4)) }))
    .filter(r => r.enviado > 0 || r.saldo !== 0)
    .sort((a, b) => a.producto_id - b.producto_id);
}

/**
 * Devolución de remanente del taller a DEP-CENTRAL (traslado confirmado
 * vinculado a la etapa). Valida saldo físico en la ubicación del taller.
 */
export function devolverRemanenteEtapa({ orden, etapa, lineas = [], fecha = '', user = null }) {
  if (!etapa?.taller_id) throw new Error('La etapa no tiene un taller asignado.');
  const tallerLocId = ensureUbicacionTaller(etapa.taller_id);
  const depCentralId = ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id || null;
  if (!tallerLocId || !depCentralId) throw new Error('Faltan las ubicaciones del taller o de Depósito Central.');
  const limpias = (Array.isArray(lineas) ? lineas : [])
    .map(l => ({
      producto_id: Number(l.producto_id || 0),
      cantidad: Number(l.cantidad || 0),
      udm: String(l.udm || 'unidades').trim() || 'unidades',
      lote_id: l.lote_id ? Number(l.lote_id) : null,
      lote: String(l.lote || '').trim(),
      descripcion: String(l.descripcion || '').trim(),
    }))
    .filter(l => l.producto_id > 0 && l.cantidad > 0);
  if (!limpias.length) throw new Error('Indicá al menos un producto a devolver con cantidad mayor a cero.');

  const porProducto = new Map();
  for (const l of limpias) porProducto.set(l.producto_id, (porProducto.get(l.producto_id) || 0) + l.cantidad);
  for (const [productoId, cantidad] of porProducto.entries()) {
    const saldo = Number(stockQuantRepo.query()
      .where('producto_id', productoId)
      .where('ubicacion_id', tallerLocId)
      .sum('cantidad') || 0);
    if (cantidad > saldo + 0.0001) {
      throw new Error(`La devolución supera el saldo en el taller para el producto #${productoId} (saldo ${saldo}).`);
    }
  }

  return createOperacionStock({
    fecha: fecha || new Date().toISOString().slice(0, 10),
    tipo: TIPOS_OPERACION_STOCK.TRASLADO,
    ubicacion_origen_id: tallerLocId,
    ubicacion_destino_id: depCentralId,
    contacto_id: Number(etapa.taller_id),
    referencia_tipo: REFERENCIAS_TIPO.ORDEN,
    referencia_id: orden.id,
    orden_etapa_id: etapa.id,
    estado: ESTADOS_OP_STOCK.CONFIRMADO,
    motivo: `Devolución remanente ${orden.codigo} · Etapa ${etapa.nombre}`,
    lineas: limpias,
  }, user);
}
