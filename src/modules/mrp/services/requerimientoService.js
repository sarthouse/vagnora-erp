import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_REQUERIMIENTO, ESTADOS_ORDEN, TIPOS_PRODUCTO } from '../../../core/stateMachine.js';

export const REQUERIMIENTO_SM = createStateMachine({
  [ESTADOS_REQUERIMIENTO.SOLICITADO]: [ESTADOS_REQUERIMIENTO.CONFIRMADO, ESTADOS_REQUERIMIENTO.CANCELADO],
  [ESTADOS_REQUERIMIENTO.BORRADOR]: [ESTADOS_REQUERIMIENTO.CONFIRMADO, ESTADOS_REQUERIMIENTO.CANCELADO],
  [ESTADOS_REQUERIMIENTO.CONFIRMADO]: [ESTADOS_REQUERIMIENTO.EN_PRODUCCION, ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL, ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO],
  [ESTADOS_REQUERIMIENTO.EN_PRODUCCION]: [ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL, ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO],
  [ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL]: [ESTADOS_REQUERIMIENTO.CONFIRMADO, ESTADOS_REQUERIMIENTO.EN_PRODUCCION, ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO],
  [ESTADOS_REQUERIMIENTO.ENTREGADO]: [],
  [ESTADOS_REQUERIMIENTO.CANCELADO]: [],
}, { label: 'Requerimiento de Producción' });
import { convertUnitFromDb, getNextNumeroDocumento, resolveNumeroDocumento } from '../../base/services/configService.js';
import { listProductosFabricablesConCurva } from './curvaService.js';
import { resolverPrecioCompra } from '../../comercial/services/condicionesComercialesService.js';
import { resolveVariantForPlantilla } from './presupuestoService.js';
import { applicableQtyForLine, getActiveRecetaForPlantilla } from './recetaService.js';

class RequerimientoRepository extends BaseRepository {
  constructor() {
    super({
      table: 'requerimientos',
      defaultOrder: 'requerimiento DESC',
      columns: ['requerimiento', 'codigo', 'fecha', 'fecha_est', 'estado', 'contacto_id', 'venta_id', 'plantilla_id', 'receta_id', 'taller_id', 'compl', 'r_num', 'observaciones', 'armado', 'archivado'],
    });
  }
}

class EntregaRepository extends BaseRepository {
  constructor() {
    super({
      table: 'entregas',
      defaultOrder: 'nro_entrega DESC, id DESC',
      columns: ['nro_entrega', 'fecha', 'lote', 'requerimiento_id', 'observaciones'],
    });
  }
}

export const requerimientoRepo = new RequerimientoRepository();
export const entregaRepo = new EntregaRepository();

const ordenRepo = new BaseRepository({ table: 'ordenes_produccion' });
const requerimientoInsumoRepo = new BaseRepository({
  table: 'requerimiento_insumos',
  columns: [
    'requerimiento_id', 'producto_id', 'nombre', 'tipo', 'categoria', 'proveedor_nombre',
    'udm', 'precio_unitario', 'minimo_compra', 'coeficiente',
    'cantidad_requerida', 'cantidad_a_comprar', 'subtotal', 'comprado',
  ],
});
const requerimientoLineaRepo = new BaseRepository({
  table: 'requerimiento_lineas',
  columns: ['requerimiento_id', 'producto_id', 'cantidad'],
});
const entregaLineaRepo = new BaseRepository({
  table: 'entrega_lineas',
  columns: ['entrega_id', 'producto_id', 'cantidad'],
});
const plantillaRepo = new BaseRepository({ table: 'producto_plantillas' });
const productoRepo = new BaseRepository({ table: 'productos' });
const ubicacionRepo = new BaseRepository({ table: 'ubicaciones' });
const stockQuantRepo = new BaseRepository({ table: 'stock_quants' });
const ventaVinculoRepo = new BaseRepository({ table: 'ventas' });
const contactoRepo = new BaseRepository({ table: 'contactos' });

/** Valida el taller por defecto del requerimiento: contacto con rol taller. */
function _tallerIdValido(raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const id = Number(raw);
  const c = contactoRepo.findById(id);
  if (!c || Number(c.es_taller) !== 1) throw new Error('El contacto indicado no es un taller.');
  return id;
}
const recetaLineaRepo = new BaseRepository({ table: 'receta_lineas' });

function addDaysISO(isoDate, days) {
  if (!isoDate) return null;
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function diffDaysISO(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const a = new Date(`${startIso}T00:00:00Z`);
  const b = new Date(`${endIso}T00:00:00Z`);
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
  const diff = Math.round((b.getTime() - a.getTime()) / 86400000);
  return diff >= 0 ? diff : null;
}

function sanitizeLineas(lineas) {
  return (Array.isArray(lineas) ? lineas : [])
    .map(l => ({
      producto_id: Number(l.producto_id),
      cantidad: Math.max(0, Number(l.cantidad) || 0),
    }))
    .filter(l => l.producto_id > 0 && l.cantidad > 0);
}

export class RequerimientoService {
  /**
   * @param {object} [deps]
   */
  constructor({
    requerimientoRepo: pRepo = requerimientoRepo,
    entregaRepo: eRepo = entregaRepo,
    ordenRepo: oRepo = ordenRepo,
    requerimientoInsumoRepo: piRepo = requerimientoInsumoRepo,
    requerimientoLineaRepo: plRepo = requerimientoLineaRepo,
    entregaLineaRepo: elRepo = entregaLineaRepo,
    plantillaRepo: plaRepo = plantillaRepo,
    productoRepo: prRepo = productoRepo,
    recetaLineaRepo: rlRepo = recetaLineaRepo,
  } = {}) {
    this.requerimientoRepo = pRepo;
    this.entregaRepo = eRepo;
    this.ordenRepo = oRepo;
    this.requerimientoInsumoRepo = piRepo;
    this.requerimientoLineaRepo = plRepo;
    this.entregaLineaRepo = elRepo;
    this.plantillaRepo = plaRepo;
    this.productoRepo = prRepo;
    this.recetaLineaRepo = rlRepo;
  }

  snapshotInsumosForRequerimiento(requerimientoId, plantillaId, lineas, explicitRecetaId = null) {
  // Preservar el tilde «Comprado» al regenerar: editar líneas/receta no debe
  // borrar el seguimiento de lo ya encargado (se indexa por producto, igual que
  // el snapshot agrega por producto).
  const compradoPrevioPorProducto = new Map();
  for (const fila of requerimientoInsumoRepo.query().where('requerimiento_id', requerimientoId).all()) {
    if (Number(fila.comprado) === 1) compradoPrevioPorProducto.set(Number(fila.producto_id), 1);
  }
  requerimientoInsumoRepo.query().where('requerimiento_id', requerimientoId).delete();
  const plantillaRow = plantillaId
    ? plantillaRepo.findById(Number(plantillaId))
    : null;

  let recetaId = explicitRecetaId ? Number(explicitRecetaId) : null;
  if (!recetaId && plantillaRow) {
    recetaId = getActiveRecetaForPlantilla(plantillaRow.id)?.id || null;
  }

  const prodIds = lineas.map(l => l.producto_id);
  const prodRows = prodIds.length
    ? productoRepo.query().whereIn('id', prodIds).all()
    : [];
  const prodMap = new Map(prodRows.map(p => [p.id, p]));

  const agg = new Map();
  const usedPlantillasOrProds = new Set();

  if (recetaId) {
    const rLineas = recetaLineaRepo.query('rl')
      .select("p.id as producto_id, p.plantilla_id, p.nombre, p.sku, pt.tipo, pt.categoria, pt.udm, p.precio, p.minimo_compra, pt.proveedor_id as proveedor_id, COALESCE(c.nombre, '') as proveedor_nombre, rl.coeficiente, rl.udm_receta, rl.variantes_json")
      .innerJoin('productos', 'p', 'p.id', 'rl.producto_id')
      .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
      .where('rl.receta_id', recetaId)
      .where('rl.coeficiente', '>', 0)
      .orderBy('pt.categoria', 'ASC')
      .orderBy('p.nombre', 'ASC')
      .all();

    for (const r of rLineas) {
      usedPlantillasOrProds.add(r.producto_id);
      usedPlantillasOrProds.add(`plt:${r.plantilla_id}`);
      let vars = [];
      try { vars = JSON.parse(r.variantes_json || '[]'); } catch { vars = []; }

      let paresAplicables = 0;
      for (const l of lineas) {
        const pRow = prodMap.get(l.producto_id);
        if (!pRow) continue;
        paresAplicables += applicableQtyForLine(pRow, l.cantidad, vars);
      }
      if (paresAplicables <= 0) continue;

      const coefConv = convertUnitFromDb(r.coeficiente, r.udm_receta || r.udm, r.udm);
      const cantReq = paresAplicables * coefConv;
      if (!agg.has(r.producto_id)) {
        agg.set(r.producto_id, {
          producto_id: r.producto_id,
          sku: r.sku || '',
          nombre: r.nombre,
          tipo: r.tipo || 'almacenable',
          categoria: r.categoria,
          proveedor_nombre: r.proveedor_nombre,
          udm: r.udm,
          precio: r.precio,
          proveedor_id: r.proveedor_id || null,
          minimo_compra: r.tipo === TIPOS_PRODUCTO.SERVICIO ? 0 : Number(r.minimo_compra || 0),
          cantReq: 0,
        });
      }
      agg.get(r.producto_id).cantReq += cantReq;
    }
  }

  const totalParesRequerimiento = lineas.reduce((s, l) => s + l.cantidad, 0) || 1;



  for (const item of agg.values()) {
    const cantReq = Number(item.cantReq.toFixed(4));
    const min = item.minimo_compra;
    const cantBase = (cantReq > 0 && min > 0) ? Math.max(cantReq, min) : cantReq;
    const resuelto = item.proveedor_id && item.tipo !== TIPOS_PRODUCTO.SERVICIO
      ? resolverPrecioCompra({ contacto_id: item.proveedor_id, producto_id: item.producto_id, cantidad: cantBase, precio_base: Number(item.precio) || 0, auto_presentacion: true })
      : null;
    const cantComprar = resuelto && (resuelto.tarifa_id || resuelto.presentacion) ? resuelto.cantidad_normalizada : cantBase;
    const precioInsumo = resuelto && resuelto.origen !== 'costo_catalogo' ? resuelto.precio_unitario : item.precio;
    const subtotal = Number((cantComprar * precioInsumo).toFixed(2));
    requerimientoInsumoRepo.create({
      requerimiento_id: requerimientoId,
      producto_id: item.producto_id,
      sku: item.sku || '',
      nombre: item.nombre,
      tipo: item.tipo,
      categoria: item.categoria,
      proveedor_nombre: item.proveedor_nombre,
      udm: item.udm,
      precio_unitario: precioInsumo,
      minimo_compra: min,
      coeficiente: Number((cantReq / totalParesRequerimiento).toFixed(6)),
      cantidad_requerida: cantReq,
      cantidad_a_comprar: Number(cantComprar.toFixed(4)),
      subtotal,
      comprado: compradoPrevioPorProducto.get(Number(item.producto_id)) ? 1 : 0,
    });
  }
}

  listRequerimientos() {
  const rows = requerimientoRepo.query('ped')
    .select("ped.*, COALESCE(pt.nombre, '') as plantilla_nombre, COALESCE(c.nombre, '') as contacto_nombre")
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'ped.plantilla_id')
    .leftJoin('contactos', 'c', 'c.id', 'ped.contacto_id')
    .orderBy('ped.requerimiento', 'DESC')
    .all();
  const allLineas = requerimientoLineaRepo.query().select('requerimiento_id, cantidad').all();
  const cantByPed = new Map();
  for (const pl of allLineas) {
    cantByPed.set(pl.requerimiento_id, (cantByPed.get(pl.requerimiento_id) || 0) + Number(pl.cantidad || 0));
  }
  return rows.map(p => ({
    ...p,
    cantidad: cantByPed.get(p.id) || 0,
    dias: diffDaysISO(p.fecha, p.compl),
  }));
}

  getRequerimientoDetalle(id) {
  const requerimiento = requerimientoRepo.query('ped')
    .select("ped.*, COALESCE(pt.nombre, '') as plantilla_nombre, COALESCE(c.nombre, '') as contacto_nombre")
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'ped.plantilla_id')
    .leftJoin('contactos', 'c', 'c.id', 'ped.contacto_id')
    .where('ped.id', id)
    .get();
  if (!requerimiento) return null;
  const ventaVinculada = requerimiento.venta_id ? ventaVinculoRepo.findById(Number(requerimiento.venta_id)) : null;
  requerimiento.venta_numero = ventaVinculada?.numero || '';

  const lineas = requerimientoLineaRepo.query('pl')
    .select('pl.*, p.nombre as producto_nombre, p.sku, pt.udm')
    .innerJoin('productos', 'p', 'p.id', 'pl.producto_id')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('pl.requerimiento_id', id)
    .orderBy('pl.id', 'ASC')
    .all();
  requerimiento.cantidad = lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0);
  requerimiento.dias = diffDaysISO(requerimiento.fecha, requerimiento.compl);

  const snapshotCrudo = requerimientoInsumoRepo.query()
    .where('requerimiento_id', id)
    .orderBy('categoria', 'ASC')
    .orderBy('nombre', 'ASC')
    .all();
  // Snapshots anteriores al campo sku: completar desde el producto actual.
  const faltantesSku = [...new Set(snapshotCrudo.filter((s) => !s.sku).map((s) => Number(s.producto_id)).filter(Boolean))];
  const skuActualPorId = new Map();
  if (faltantesSku.length) {
    for (const p of productoRepo.query().select('id, sku').whereIn('id', faltantesSku).all()) {
      skuActualPorId.set(Number(p.id), p.sku || '');
    }
  }
  const snapshot = snapshotCrudo.map((s) => ({ ...s, sku: s.sku || skuActualPorId.get(Number(s.producto_id)) || '' }));
  // Stock disponible y faltante en vivo, con el mismo criterio que al lanzar la orden
  // (DEP-CENTRAL: físico − reservado): es solo lectura para planificar y no se persiste.
  // El snapshot guardado sigue siendo el requerido exacto y el lote de compra bruto
  // (cantidad_a_comprar, normalizado por presentación/mínimo, sin descontar stock).
  {
    const idsProd = [...new Set(snapshot.map((s) => Number(s.producto_id)).filter(Boolean))];
    const dispPorProd = new Map();
    if (idsProd.length) {
      const depCentralId = ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id || null;
      if (depCentralId) {
        for (const q of stockQuantRepo.query().select('producto_id, cantidad, cantidad_reservada').where('ubicacion_id', depCentralId).whereIn('producto_id', idsProd).all()) {
          const pid = Number(q.producto_id);
          dispPorProd.set(pid, (dispPorProd.get(pid) || 0) + Math.max(0, Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)));
        }
      } else {
        for (const p of productoRepo.query().select('id, stock').whereIn('id', idsProd).all()) {
          dispPorProd.set(Number(p.id), Math.max(0, Number(p.stock || 0)));
        }
      }
    }
    for (const s of snapshot) {
      const disp = Number((dispPorProd.get(Number(s.producto_id)) || 0).toFixed(4));
      s.stock_disponible = disp;
      s.faltante = Number(Math.max(0, Number(s.cantidad_requerida || 0) - disp).toFixed(4));
    }
  }
  const rawEntregas = entregaRepo.query('e')
    .where('e.lote', requerimiento.requerimiento)
    .orderBy('e.nro_entrega', 'DESC')
    .all();
  const entIds = rawEntregas.map(e => e.id);
  const entLineas = entIds.length
    ? entregaLineaRepo.query().select('entrega_id, cantidad').whereIn('entrega_id', entIds).all()
    : [];
  const totalByEnt = new Map();
  for (const el of entLineas) {
    totalByEnt.set(el.entrega_id, (totalByEnt.get(el.entrega_id) || 0) + Number(el.cantidad || 0));
  }
  const entregas = rawEntregas.map(e => ({ ...e, total: totalByEnt.get(e.id) || 0 }));
  const pendiente = computePendientes().find(x => x.id === Number(id)) || null;
  const ordenes = ordenRepo.query()
    .select('id, codigo, estado, fecha_inicio, fecha_objetivo')
    .where('requerimiento_id', Number(id))
    .orderBy('id', 'DESC')
    .all();

  return { requerimiento, pedido: requerimiento, lineas, snapshot, entregas, pendiente, ordenes };
}

  createRequerimiento(b) {
  if (b.venta_id && !ventaVinculoRepo.findById(Number(b.venta_id))) {
    throw new Error('La venta vinculada al requerimiento no existe.');
  }
  const manualNumero = (b.requerimiento ?? b.pedido) ? Number(b.requerimiento ?? b.pedido) : null;
  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const fechaEst = b.fecha_est || addDaysISO(fecha, 40);
  const plantillaId = b.plantilla_id ? Number(b.plantilla_id) : null;
  const lineas = sanitizeLineas(b.lineas);

  return requerimientoRepo.transaction(() => {
    // Número visible por secuencia REQ-###### (atómica por empresa, sin reuso);
    // el entero interno se conserva para lote/entregas y la unicidad compuesta.
    let nextRequerimiento;
    let codigoReq;
    if (manualNumero) {
      nextRequerimiento = manualNumero;
      codigoReq = resolveNumeroDocumento('requerimiento', b.codigo || `REQ-${String(manualNumero).padStart(6, '0')}`);
    } else {
      try {
        const seq = getNextNumeroDocumento('requerimiento', null, { advance: true });
        nextRequerimiento = seq.siguiente;
        codigoReq = seq.numero;
      } catch {
        const maxRow = requerimientoRepo.query().select('requerimiento').orderBy('requerimiento', 'DESC').limit(1).get();
        nextRequerimiento = (maxRow?.requerimiento || 0) + 1;
        codigoReq = `REQ-${String(nextRequerimiento).padStart(6, '0')}`;
      }
    }
    const requerimientoId = requerimientoRepo.create({
      requerimiento: nextRequerimiento,
      codigo: codigoReq,
      fecha,
      fecha_est: fechaEst,
      estado: b.estado || ESTADOS_REQUERIMIENTO.BORRADOR,
      contacto_id: b.contacto_id ? Number(b.contacto_id) : null,
      venta_id: b.venta_id ? Number(b.venta_id) : null,
      plantilla_id: plantillaId,
      receta_id: b.receta_id ? Number(b.receta_id) : null,
      taller_id: _tallerIdValido(b.taller_id) ?? null,
      compl: b.compl || null,
      r_num: b.r_num ? Number(b.r_num) : null,
      observaciones: b.observaciones || '',
      armado: b.armado || '',
    });

    for (const l of lineas) {
      requerimientoLineaRepo.create({ requerimiento_id: requerimientoId, producto_id: l.producto_id, cantidad: l.cantidad });
    }

    snapshotInsumosForRequerimiento(requerimientoId, plantillaId, lineas, b.receta_id);
    return { id: requerimientoId, requerimiento: nextRequerimiento, codigo: codigoReq };
  });
}

  createRequerimientosFromCurva({ presupuesto_id, fecha, fecha_est, observaciones } = {}) {
  const f = fecha || new Date().toISOString().slice(0, 10);
  const fEst = fecha_est || addDaysISO(f, 40);
  const curvaRows = listProductosFabricablesConCurva(presupuesto_id).filter(r => r.cantidad > 0);
  if (curvaRows.length === 0) {
    throw new Error('La curva está vacía. Ingresá cantidades antes de generar requerimientos.');
  }

  const byPlantilla = new Map();
  for (const r of curvaRows) {
    if (!byPlantilla.has(r.plantilla_id)) {
      byPlantilla.set(r.plantilla_id, { plantilla_id: r.plantilla_id, plantilla_nombre: r.plantilla_nombre, lineas: [] });
    }
    byPlantilla.get(r.plantilla_id).lineas.push({ producto_id: r.producto_id, cantidad: r.cantidad });
  }

  const created = [];
  return requerimientoRepo.transaction(() => {
    for (const grp of byPlantilla.values()) {
      const res = createRequerimiento({
        fecha: f,
        fecha_est: fEst,
        estado: ESTADOS_REQUERIMIENTO.BORRADOR,
        plantilla_id: grp.plantilla_id,
        lineas: grp.lineas,
        observaciones: observaciones || 'Generado desde Curva',
      });
      const cant = grp.lineas.reduce((s, l) => s + l.cantidad, 0);
      created.push({ id: res.id, requerimiento: res.requerimiento, plantilla_nombre: grp.plantilla_nombre, cantidad: cant });
    }
    return created;
  });
}

  updateRequerimiento(id, b) {
  const existing = requerimientoRepo.findById(id);
  if (!existing) return false;
  const nextEstado = b.estado ?? existing.estado;
  if (nextEstado !== existing.estado) {
    REQUERIMIENTO_SM.assertTransition(existing.estado, nextEstado, { allowSame: true });
  }
  return requerimientoRepo.transaction(() => {
    const nextPlantillaId = b.plantilla_id !== undefined ? (b.plantilla_id ? Number(b.plantilla_id) : null) : existing.plantilla_id;
    const nextRecetaId = b.receta_id !== undefined ? (b.receta_id ? Number(b.receta_id) : null) : (existing.receta_id || null);
    requerimientoRepo.update(id, {
      requerimiento: (b.requerimiento !== undefined || b.pedido !== undefined) ? Number(b.requerimiento ?? b.pedido) : existing.requerimiento,
      codigo: b.codigo !== undefined
        ? resolveNumeroDocumento('requerimiento', b.codigo)
        : ((b.requerimiento !== undefined || b.pedido !== undefined) && Number(b.requerimiento ?? b.pedido) !== Number(existing.requerimiento)
          ? `REQ-${String(Number(b.requerimiento ?? b.pedido)).padStart(6, '0')}`
          : (existing.codigo || '')),
      fecha: b.fecha !== undefined ? b.fecha : existing.fecha,
      fecha_est: b.fecha_est !== undefined ? b.fecha_est : existing.fecha_est,
      estado: nextEstado,
      contacto_id: b.contacto_id !== undefined ? (b.contacto_id ? Number(b.contacto_id) : null) : existing.contacto_id,
      venta_id: b.venta_id !== undefined ? (b.venta_id ? Number(b.venta_id) : null) : (existing.venta_id || null),
      plantilla_id: nextPlantillaId,
      receta_id: nextRecetaId,
      taller_id: b.taller_id !== undefined ? _tallerIdValido(b.taller_id) : existing.taller_id,
      compl: b.compl !== undefined ? b.compl : existing.compl,
      r_num: b.r_num !== undefined ? (b.r_num ? Number(b.r_num) : null) : existing.r_num,
      observaciones: b.observaciones ?? existing.observaciones,
      armado: b.armado ?? existing.armado,
    });
    let lineasParaSnapshot = null;
    if (Array.isArray(b.lineas)) {
      lineasParaSnapshot = sanitizeLineas(b.lineas);
      requerimientoLineaRepo.query().where('requerimiento_id', id).delete();
      for (const l of lineasParaSnapshot) {
        requerimientoLineaRepo.create({ requerimiento_id: id, producto_id: l.producto_id, cantidad: l.cantidad });
      }
    }
    if (Array.isArray(b.lineas) || b.plantilla_id !== undefined || b.receta_id !== undefined) {
      const lineasActuales = lineasParaSnapshot || requerimientoLineaRepo.query().select('producto_id, cantidad').where('requerimiento_id', id).all();
      this.snapshotInsumosForRequerimiento(id, nextPlantillaId, lineasActuales, nextRecetaId);
    }
    return true;
  });
}

  deleteRequerimiento(id) {
    return this.requerimientoRepo.delete(id);
  }

  cancelarRequerimiento(id) {
  const existing = requerimientoRepo.findById(id);
  if (!existing) return false;
  if (existing.estado === ESTADOS_REQUERIMIENTO.CANCELADO) throw new Error('El requerimiento ya está cancelado');
  if (existing.estado === ESTADOS_REQUERIMIENTO.ENTREGADO) throw new Error('No se puede cancelar un requerimiento ya entregado');
  const entregas = entregaRepo.findWhere({ lote: existing.requerimiento });
  if (entregas.length > 0) {
    throw new Error('No se puede cancelar un requerimiento con entregas registradas; eliminá las entregas primero');
  }
  const ordenesActivas = ordenRepo.query()
    .where('requerimiento_id', Number(id))
    .whereIn('estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO])
    .count();
  if (ordenesActivas > 0) {
    throw new Error('No se puede cancelar un requerimiento con órdenes de producción activas; cancelá las órdenes primero');
  }
  REQUERIMIENTO_SM.assertTransition(existing.estado, ESTADOS_REQUERIMIENTO.CANCELADO);
  requerimientoRepo.update(id, { estado: ESTADOS_REQUERIMIENTO.CANCELADO });
  return true;
}

  archivarRequerimiento(id, archivado = true) {
    return this.requerimientoRepo.setArchivado(id, archivado);
  }

  toggleSnapshotComprado(snapId, comprado) {
  requerimientoInsumoRepo.update(snapId, { comprado: comprado ? 1 : 0 });
}

  listEntregas() {
  const rows = entregaRepo.query('e')
    .select("e.*, COALESCE(pt.nombre, '') as plantilla_nombre")
    .leftJoin('requerimientos', 'ped', 'ped.id', 'e.requerimiento_id')
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'ped.plantilla_id')
    .orderBy('e.nro_entrega', 'DESC')
    .orderBy('e.id', 'DESC')
    .all();
  const entLineas = entregaLineaRepo.query().select('entrega_id, cantidad').all();
  const totalByEnt = new Map();
  for (const el of entLineas) {
    totalByEnt.set(el.entrega_id, (totalByEnt.get(el.entrega_id) || 0) + Number(el.cantidad || 0));
  }
  return rows.map(e => ({ ...e, total: totalByEnt.get(e.id) || 0 }));
}

  getEntregaById(id) {
  const row = entregaRepo.findById(id);
  if (!row) return null;
  const lineas = entregaLineaRepo.query('el')
    .select('el.*, p.nombre as producto_nombre, p.sku')
    .innerJoin('productos', 'p', 'p.id', 'el.producto_id')
    .where('el.entrega_id', id)
    .orderBy('el.id', 'ASC')
    .all();
  return { ...row, lineas, total: lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0) };
}

  createEntrega(b) {
  const maxRow = entregaRepo.query().select('nro_entrega').orderBy('nro_entrega', 'DESC').limit(1).get();
  const nextNro = b.nro_entrega ? Number(b.nro_entrega) : ((maxRow?.nro_entrega || 0) + 1);
  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const lote = Number(b.lote);
  const requerimientoRow = requerimientoRepo.query().where('requerimiento', lote).get();
  const lineas = sanitizeLineas(b.lineas);

  const id = entregaRepo.transaction(() => {
    const entId = entregaRepo.create({
      nro_entrega: nextNro,
      fecha,
      lote,
      requerimiento_id: requerimientoRow ? requerimientoRow.id : null,
      observaciones: b.observaciones || '',
    });
    for (const l of lineas) {
      entregaLineaRepo.create({ entrega_id: entId, producto_id: l.producto_id, cantidad: l.cantidad });
    }
    return entId;
  });

  this._syncRequerimientoEstadoByLote(lote, fecha);
  return { id, nro_entrega: nextNro };
}

  updateEntrega(id, b) {
  const existing = entregaRepo.findById(id);
  if (!existing) return false;
  const lote = b.lote !== undefined ? Number(b.lote) : existing.lote;
  const fecha = b.fecha !== undefined ? b.fecha : existing.fecha;
  const requerimientoRow = requerimientoRepo.query().select('id').where('requerimiento', lote).get();

  entregaRepo.transaction(() => {
    entregaRepo.update(id, {
      nro_entrega: b.nro_entrega !== undefined ? Number(b.nro_entrega) : existing.nro_entrega,
      fecha,
      lote,
      requerimiento_id: requerimientoRow ? requerimientoRow.id : existing.requerimiento_id,
      observaciones: b.observaciones ?? existing.observaciones,
    });
    if (Array.isArray(b.lineas)) {
      const lineas = sanitizeLineas(b.lineas);
      entregaLineaRepo.query().where('entrega_id', id).delete();
      for (const l of lineas) {
        entregaLineaRepo.create({ entrega_id: id, producto_id: l.producto_id, cantidad: l.cantidad });
      }
    }
  });

  this._syncRequerimientoEstadoByLote(existing.lote, fecha);
  if (lote !== existing.lote) this._syncRequerimientoEstadoByLote(lote, fecha);
  return true;
}

  deleteEntrega(id) {
  const existing = entregaRepo.findById(id);
  entregaRepo.delete(id);
  if (existing) this._syncRequerimientoEstadoByLote(existing.lote);
}

  computePendientes() {
  const requerimientos = requerimientoRepo.query('ped')
    .select("ped.*, COALESCE(pt.nombre, '') as plantilla_nombre")
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'ped.plantilla_id')
    .orderBy('ped.requerimiento', 'DESC')
    .all();

  const pedLineas = requerimientoLineaRepo.query('pl')
    .select('pl.*, p.nombre as producto_nombre, p.sku')
    .innerJoin('productos', 'p', 'p.id', 'pl.producto_id')
    .all();

  const entLineas = entregaLineaRepo.query('el')
    .select('e.lote, el.producto_id, el.cantidad')
    .innerJoin('entregas', 'e', 'e.id', 'el.entrega_id')
    .all();

  const entByLoteProd = new Map();
  for (const el of entLineas) {
    const key = `${el.lote}:${el.producto_id}`;
    entByLoteProd.set(key, (entByLoteProd.get(key) || 0) + Number(el.cantidad || 0));
  }

  const linesByPed = new Map();
  for (const pl of pedLineas) {
    if (!linesByPed.has(pl.requerimiento_id)) linesByPed.set(pl.requerimiento_id, []);
    linesByPed.get(pl.requerimiento_id).push(pl);
  }

  return requerimientos.map(p => {
    const pLines = linesByPed.get(p.id) || [];
    let totalPed = 0;
    let totalEnt = 0;
    const detalle = pLines.map(pl => {
      const pedCant = Number(pl.cantidad || 0);
      const entCant = entByLoteProd.get(`${p.requerimiento}:${pl.producto_id}`) || 0;
      totalPed += pedCant;
      totalEnt += entCant;
      return {
        producto_id: pl.producto_id,
        producto_nombre: pl.producto_nombre,
        sku: pl.sku,
        requerimiento: pedCant,
        entregado: entCant,
        pendiente: Number((pedCant - entCant).toFixed(4)),
      };
    });
    return {
      id: p.id,
      lote: p.requerimiento,
      plantilla_id: p.plantilla_id,
      plantilla_nombre: p.plantilla_nombre,
      estado: p.estado,
      fecha: p.fecha,
      fecha_est: p.fecha_est,
      lineas: detalle,
      requerimiento_total: totalPed,
      entregado_total: totalEnt,
      total: Number((totalPed - totalEnt).toFixed(4)),
    };
  });
}

  _syncRequerimientoEstadoByLote(lote, fallbackFecha) {
    const requerimientoRow = this.requerimientoRepo.query().where('requerimiento', lote).get();
    if (!requerimientoRow) return;
    const pend = this.computePendientes().find(p => p.lote === lote);
    if (!pend) return;

    if (pend.total <= 0 && pend.requerimiento_total > 0) {
      this.requerimientoRepo.update(requerimientoRow.id, {
        estado: ESTADOS_REQUERIMIENTO.ENTREGADO,
        compl: requerimientoRow.compl ?? (fallbackFecha || new Date().toISOString().slice(0, 10)),
      });
    } else if (pend.entregado_total > 0) {
      if (requerimientoRow.estado !== ESTADOS_REQUERIMIENTO.CANCELADO) {
        this.requerimientoRepo.update(requerimientoRow.id, { estado: ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL });
      }
    } else if (pend.entregado_total === 0 && requerimientoRow.estado === ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL) {
      this.requerimientoRepo.update(requerimientoRow.id, { estado: ESTADOS_REQUERIMIENTO.CONFIRMADO });
    }
  }
}

export const defaultRequerimientoService = new RequerimientoService();

export const snapshotInsumosForRequerimiento = (...args) => defaultRequerimientoService.snapshotInsumosForRequerimiento(...args);
export const listRequerimientos = (...args) => defaultRequerimientoService.listRequerimientos(...args);
export const getRequerimientoDetalle = (...args) => defaultRequerimientoService.getRequerimientoDetalle(...args);
export const createRequerimiento = (...args) => defaultRequerimientoService.createRequerimiento(...args);
export const createRequerimientosFromCurva = (...args) => defaultRequerimientoService.createRequerimientosFromCurva(...args);
export const updateRequerimiento = (...args) => defaultRequerimientoService.updateRequerimiento(...args);
export const deleteRequerimiento = (...args) => defaultRequerimientoService.deleteRequerimiento(...args);
export const cancelarRequerimiento = (...args) => defaultRequerimientoService.cancelarRequerimiento(...args);
export const archivarRequerimiento = (...args) => defaultRequerimientoService.archivarRequerimiento(...args);
export const toggleSnapshotComprado = (...args) => defaultRequerimientoService.toggleSnapshotComprado(...args);
export const listEntregas = (...args) => defaultRequerimientoService.listEntregas(...args);
export const getEntregaById = (...args) => defaultRequerimientoService.getEntregaById(...args);
export const createEntrega = (...args) => defaultRequerimientoService.createEntrega(...args);
export const updateEntrega = (...args) => defaultRequerimientoService.updateEntrega(...args);
export const deleteEntrega = (...args) => defaultRequerimientoService.deleteEntrega(...args);
export const computePendientes = (...args) => defaultRequerimientoService.computePendientes(...args);

// Alias históricos (clientes/tests previos al renombre): mismos métodos.
export const PEDIDO_SM = REQUERIMIENTO_SM;
export const snapshotInsumosForPedido = snapshotInsumosForRequerimiento;
export const listPedidos = listRequerimientos;
export const getPedidoDetalle = getRequerimientoDetalle;
export const createPedido = createRequerimiento;
export const createPedidosFromCurva = createRequerimientosFromCurva;
export const updatePedido = updateRequerimiento;
export const deletePedido = deleteRequerimiento;
export const cancelarPedido = cancelarRequerimiento;
export const archivarPedido = archivarRequerimiento;
export const defaultPedidoService = defaultRequerimientoService;
