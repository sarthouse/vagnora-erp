import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_REQUERIMIENTO, ESTADOS_ORDEN, TIPOS_PRODUCTO } from '../../../core/stateMachine.js';
import { createLogger } from '../../../core/logger.js';

const log = createLogger('mrp-requerimientos');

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
import { getIngresadoPorOrdenMap } from './produccionCierreHelper.js';
import { listProductosFabricablesConCurva } from './curvaService.js';
import { resolverPrecioCompra } from '../../comercial/services/condicionesComercialesService.js';
import { resolveVariantForPlantilla } from './presupuestoService.js';
import { applicableQtyForLine, getActiveRecetaForPlantilla, recetaRepo } from './recetaService.js';

class RequerimientoRepository extends BaseRepository {
  constructor() {
    super({
      table: 'requerimientos',
      defaultOrder: 'requerimiento DESC',
      columns: ['requerimiento', 'codigo', 'fecha', 'fecha_est', 'estado', 'contacto_id', 'venta_id', 'plantilla_id', 'receta_id', 'taller_id', 'compl', 'r_num', 'observaciones', 'armado', 'archivado'],
    });
  }
}

export const requerimientoRepo = new RequerimientoRepository();

const ordenRepo = new BaseRepository({ table: 'ordenes_produccion' });
const requerimientoInsumoRepo = new BaseRepository({
  table: 'requerimiento_insumos',
  columns: [
    'requerimiento_id', 'producto_id', 'nombre', 'tipo', 'categoria', 'proveedor_nombre',
    'etapa_id', 'receta_etapa_id', 'etapa_nombre', 'etapa_orden',
    'udm', 'precio_unitario', 'minimo_compra', 'coeficiente',
    'cantidad_requerida', 'cantidad_a_comprar', 'subtotal', 'comprado',
  ],
});
const requerimientoLineaRepo = new BaseRepository({
  table: 'requerimiento_lineas',
  columns: ['requerimiento_id', 'producto_id', 'cantidad'],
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

function etiquetaCombinacion(raw) {
  try {
    const o = JSON.parse(raw || '{}');
    return Object.values(o || {}).filter((v) => v !== undefined && v !== null && v !== '').join(' · ');
  } catch { return ''; }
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
    ordenRepo: oRepo = ordenRepo,
    requerimientoInsumoRepo: piRepo = requerimientoInsumoRepo,
    requerimientoLineaRepo: plRepo = requerimientoLineaRepo,
    plantillaRepo: plaRepo = plantillaRepo,
    productoRepo: prRepo = productoRepo,
    recetaLineaRepo: rlRepo = recetaLineaRepo,
  } = {}) {
    this.requerimientoRepo = pRepo;
    this.ordenRepo = oRepo;
    this.requerimientoInsumoRepo = piRepo;
    this.requerimientoLineaRepo = plRepo;
    this.plantillaRepo = plaRepo;
    this.productoRepo = prRepo;
    this.recetaLineaRepo = rlRepo;
  }

  snapshotInsumosForRequerimiento(requerimientoId, plantillaId, lineas, explicitRecetaId = null) {
  // Preservar el tilde «Comprado» al regenerar: editar líneas/receta no debe
  // borrar el seguimiento de lo ya encargado (se indexa por producto+etapa,
  // igual que el snapshot agrego por producto+etapa).
  const claveEtapaSnap = (f) => `${Number(f.producto_id) || 0}|${Number(f.receta_etapa_id || f.etapa_id || 0)}`;
  const compradoPrevioPorClave = new Map();
  for (const fila of requerimientoInsumoRepo.query().where('requerimiento_id', requerimientoId).all()) {
    if (Number(fila.comprado) === 1) compradoPrevioPorClave.set(claveEtapaSnap(fila), 1);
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
      .select("p.id as producto_id, p.plantilla_id, p.nombre, p.sku, pt.tipo, pt.categoria, pt.udm, COALESCE(NULLIF(p.costo, 0), p.precio, 0) as precio, p.minimo_compra, pt.proveedor_id as proveedor_id, COALESCE(c.nombre, '') as proveedor_nombre, rl.coeficiente, rl.udm_receta, rl.variantes_json, rl.etapa_id, rl.receta_etapa_id, COALESCE(re.nombre, ec.nombre, '') as etapa_nombre, COALESCE(re.orden, ec.orden, 999) as etapa_orden")
      .innerJoin('productos', 'p', 'p.id', 'rl.producto_id')
      .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
      .leftJoin('receta_etapas', 're', 're.id', 'rl.receta_etapa_id')
      .leftJoin('etapas_config', 'ec', 'ec.id', 'rl.etapa_id')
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
      const claveAgg = `${r.producto_id}|${r.receta_etapa_id || r.etapa_id || ''}`;
      if (!agg.has(claveAgg)) {
        agg.set(claveAgg, {
          producto_id: r.producto_id,
          sku: r.sku || '',
          nombre: r.nombre,
          tipo: r.tipo || 'almacenable',
          categoria: r.categoria,
          proveedor_nombre: r.proveedor_nombre,
          etapa_id: r.etapa_id || null,
          receta_etapa_id: r.receta_etapa_id || null,
          etapa_nombre: r.etapa_nombre || '',
          etapa_orden: Number(r.etapa_orden ?? 999),
          udm: r.udm,
          precio: r.precio,
          proveedor_id: r.proveedor_id || null,
          minimo_compra: r.tipo === TIPOS_PRODUCTO.SERVICIO ? 0 : Number(r.minimo_compra || 0),
          cantReq: 0,
        });
      }
      agg.get(claveAgg).cantReq += cantReq;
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
      etapa_id: item.etapa_id || null,
      receta_etapa_id: item.receta_etapa_id || null,
      etapa_nombre: item.etapa_nombre || '',
      etapa_orden: Number(item.etapa_orden ?? 999),
      udm: item.udm,
      precio_unitario: precioInsumo,
      minimo_compra: min,
      coeficiente: Number((cantReq / totalParesRequerimiento).toFixed(6)),
      cantidad_requerida: cantReq,
      cantidad_a_comprar: Number(cantComprar.toFixed(4)),
      subtotal,
      comprado: compradoPrevioPorClave.get(`${Number(item.producto_id)}|${Number(item.receta_etapa_id || item.etapa_id || 0)}`) ? 1 : 0,
    });
  }
}

  // Re-explota la snapshot de insumos de los requerimientos en borrador que
  // usan la receta (tras editarla): precios, cantidades, proveedor, mínimo
  // de compra y etapa vigentes, preservando el tilde Comprado. Los demás
  // estados quedan congelados como histórico. Un fallo por requerimiento no
  // bloquea al resto ni a la operación que disparó el recálculo.
  recalcularBorradoresDeReceta(recetaId) {
    const rid = Number(recetaId) || 0;
    if (!rid) return { recargados: 0, total: 0 };
    if (!recetaRepo.findById(rid)) return { recargados: 0, total: 0 };
    const borradores = this.requerimientoRepo.query()
      .where('receta_id', rid)
      .where('estado', ESTADOS_REQUERIMIENTO.BORRADOR)
      .all();
    let recargados = 0;
    for (const req of borradores) {
      try {
        const lineas = this.requerimientoLineaRepo.query()
          .select('producto_id, cantidad')
          .where('requerimiento_id', req.id)
          .all();
        this.requerimientoInsumoRepo.transaction(() => {
          this.snapshotInsumosForRequerimiento(req.id, req.plantilla_id, lineas, rid);
        });
        recargados++;
      } catch (err) {
        log.warn('No se pudo recalcular la snapshot del requerimiento en borrador tras editar la receta', {
          requerimiento_id: req.id,
          receta_id: rid,
          error: String(err?.message || err).slice(0, 300),
        });
      }
    }
    return { recargados, total: borradores.length };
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
    .orderBy('etapa_orden', 'ASC')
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
  const pendiente = computePendientes().find(x => x.id === Number(id)) || null;
  const ordenes = ordenRepo.query()
    .select('id, codigo, estado, fecha_inicio, fecha_objetivo')
    .where('requerimiento_id', Number(id))
    .orderBy('id', 'DESC')
    .all();

  return { requerimiento, pedido: requerimiento, lineas, snapshot, pendiente, ordenes };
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
    // Código visible por secuencia REQ-AÑO-###### (atómica por empresa y año);
    // el entero interno sigue siendo global (lote/entregas y unicidad compuesta),
    // porque el correlativo anual se reinicia y no puede ser la clave interna.
    const anioActual = new Date().getFullYear();
    let nextRequerimiento;
    let codigoReq;
    if (manualNumero) {
      nextRequerimiento = manualNumero;
      codigoReq = resolveNumeroDocumento('requerimiento', b.codigo || `REQ-${anioActual}-${String(manualNumero).padStart(6, '0')}`);
    } else {
      const maxRow = requerimientoRepo.query().select('requerimiento').orderBy('requerimiento', 'DESC').limit(1).get();
      nextRequerimiento = (maxRow?.requerimiento || 0) + 1;
      try {
        codigoReq = getNextNumeroDocumento('requerimiento', null, { advance: true }).numero;
      } catch {
        codigoReq = `REQ-${anioActual}-${String(nextRequerimiento).padStart(6, '0')}`;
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

  createRequerimientosFromCurva({ presupuesto_id, fecha, fecha_est, observaciones, taller_id = null, max_unidades_lote = null } = {}) {
  const f = fecha || new Date().toISOString().slice(0, 10);
  const fEst = fecha_est || addDaysISO(f, 40);
  const tallerIdValido = (taller_id !== undefined && taller_id !== null && taller_id !== '') ? _tallerIdValido(taller_id) : null;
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

  // Partición en lotes chicos (§29): con máximo > 0, cada plantilla se parte
  // en trozos que no lo superan (secuencial por variante, conservando el
  // total y el reparto por talle). Sin máximo, comportamiento histórico.
  const maxLote = Math.max(0, Number(max_unidades_lote) || 0);
  const trocear = (lineas) => {
    if (!(maxLote > 0)) return [lineas];
    const lotes = [];
    let actual = [];
    let suma = 0;
    const cerrar = () => { if (actual.length) lotes.push(actual); actual = []; suma = 0; };
    for (const l of lineas) {
      let resto = Number(l.cantidad) || 0;
      while (resto > 0) {
        if (suma >= maxLote) cerrar();
        const toma = Math.min(resto, maxLote - suma);
        const existente = actual.find((x) => x.producto_id === l.producto_id);
        if (existente) existente.cantidad = Number((existente.cantidad + toma).toFixed(4));
        else actual.push({ producto_id: l.producto_id, cantidad: toma });
        suma += toma;
        resto -= toma;
        if (resto > 0) cerrar();
      }
    }
    cerrar();
    return lotes.length ? lotes : [[]];
  };

  const created = [];
  return requerimientoRepo.transaction(() => {
    for (const grp of byPlantilla.values()) {
      const lotes = trocear(grp.lineas);
      lotes.forEach((lineasLote, idxLote) => {
        const esLote = lotes.length > 1;
        const res = createRequerimiento({
          fecha: f,
          fecha_est: fEst,
          estado: ESTADOS_REQUERIMIENTO.BORRADOR,
          plantilla_id: grp.plantilla_id,
          ...(tallerIdValido ? { taller_id: tallerIdValido } : {}),
          lineas: lineasLote,
          observaciones: `${observaciones || 'Generado desde Curva'}${esLote ? ` · Lote ${idxLote + 1}/${lotes.length}` : ''}`,
        });
        const cant = lineasLote.reduce((s, l) => s + l.cantidad, 0);
        created.push({
          id: res.id, requerimiento: res.requerimiento, codigo: res.codigo,
          plantilla_nombre: grp.plantilla_nombre, cantidad: cant,
          lote: esLote ? idxLote + 1 : 1, lotes_total: lotes.length,
        });
      });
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
  // Fuera de borrador el requerimiento está congelado: solo se permiten
  // observaciones y transiciones de estado válidas.
  if (existing.estado !== ESTADOS_REQUERIMIENTO.BORRADOR) {
    const clavesEstructurales = ['plantilla_id', 'receta_id', 'fecha', 'fecha_est', 'contacto_id', 'venta_id', 'taller_id', 'compl', 'r_num', 'codigo', 'requerimiento', 'pedido'];
    if (b.lineas !== undefined || clavesEstructurales.some(k => b[k] !== undefined)) {
      throw new Error(`Un requerimiento ${String(existing.estado).toLowerCase()} no se puede editar: solo se permiten observaciones`);
    }
  }
  return requerimientoRepo.transaction(() => {
    const nextPlantillaId = b.plantilla_id !== undefined ? (b.plantilla_id ? Number(b.plantilla_id) : null) : existing.plantilla_id;
    const nextRecetaId = b.receta_id !== undefined ? (b.receta_id ? Number(b.receta_id) : null) : (existing.receta_id || null);
    requerimientoRepo.update(id, {
      requerimiento: (b.requerimiento !== undefined || b.pedido !== undefined) ? Number(b.requerimiento ?? b.pedido) : existing.requerimiento,
      codigo: b.codigo !== undefined
        ? resolveNumeroDocumento('requerimiento', b.codigo)
        : ((b.requerimiento !== undefined || b.pedido !== undefined) && Number(b.requerimiento ?? b.pedido) !== Number(existing.requerimiento)
          ? `REQ-${Number(String(existing.fecha || '').slice(0, 4)) || new Date().getFullYear()}-${String(Number(b.requerimiento ?? b.pedido)).padStart(6, '0')}`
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
    if (existing.estado === ESTADOS_REQUERIMIENTO.BORRADOR && (Array.isArray(b.lineas) || b.plantilla_id !== undefined || b.receta_id !== undefined)) {
      const lineasActuales = lineasParaSnapshot || requerimientoLineaRepo.query().select('producto_id, cantidad').where('requerimiento_id', id).all();
      this.snapshotInsumosForRequerimiento(id, nextPlantillaId, lineasActuales, nextRecetaId);
    }
    return true;
  });
}

  deleteRequerimiento(id) {
    const existing = this.requerimientoRepo.findById(id);
    if (!existing) return false;
    if (existing.estado !== ESTADOS_REQUERIMIENTO.BORRADOR) {
      throw new Error('Solo se puede borrar un requerimiento en borrador');
    }
    return this.requerimientoRepo.delete(id);
  }

  cancelarRequerimiento(id) {
  const existing = requerimientoRepo.findById(id);
  if (!existing) return false;
  if (existing.estado === ESTADOS_REQUERIMIENTO.CANCELADO) throw new Error('El requerimiento ya está cancelado');
  if (existing.estado === ESTADOS_REQUERIMIENTO.ENTREGADO) throw new Error('No se puede cancelar un requerimiento ya entregado');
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

  computePendientes() {
  const requerimientos = requerimientoRepo.query('ped')
    .select("ped.*, COALESCE(pt.nombre, '') as plantilla_nombre")
    .leftJoin('producto_plantillas', 'pt', 'pt.id', 'ped.plantilla_id')
    .orderBy('ped.requerimiento', 'DESC')
    .all();

  const pedLineas = requerimientoLineaRepo.query('pl')
    .select('pl.*, p.nombre as producto_nombre, p.sku, p.combinacion_json')
    .innerJoin('productos', 'p', 'p.id', 'pl.producto_id')
    .all();

  // Lo "entregado" del plan maestro es lo ya ingresado a stock por sus órdenes
  // (sin canceladas), no un registro aparte: la orden es la fuente del avance.
  const ingresadoPorReqProd = new Map();
  {
    const ordenesPorReq = new Map();
    for (const o of ordenRepo.query().select('id, requerimiento_id, estado').whereNotNull('requerimiento_id').all()) {
      if (String(o.estado || '') === ESTADOS_ORDEN.CANCELADA) continue;
      if (!ordenesPorReq.has(Number(o.requerimiento_id))) ordenesPorReq.set(Number(o.requerimiento_id), []);
      ordenesPorReq.get(Number(o.requerimiento_id)).push(Number(o.id));
    }
    for (const [reqId, ordenIds] of ordenesPorReq) {
      const agg = new Map();
      for (const oid of ordenIds) {
        for (const [pid, qty] of getIngresadoPorOrdenMap(oid)) {
          agg.set(Number(pid), (agg.get(Number(pid)) || 0) + Number(qty || 0));
        }
      }
      ingresadoPorReqProd.set(reqId, agg);
    }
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
      const entCant = ingresadoPorReqProd.get(Number(p.id))?.get(Number(pl.producto_id)) || 0;
      totalPed += pedCant;
      totalEnt += entCant;
      return {
        producto_id: pl.producto_id,
        producto_nombre: pl.producto_nombre,
        sku: pl.sku,
        combinacion: etiquetaCombinacion(pl.combinacion_json),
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

  _sincronizarEstadoRequerimiento(reqId, fecha = null) {
    const row = this.requerimientoRepo.findById(Number(reqId));
    if (!row || row.estado === ESTADOS_REQUERIMIENTO.CANCELADO) return;
    const pend = this.computePendientes().find(p => Number(p.id) === Number(reqId));
    if (!pend) return;

    if (pend.total <= 0 && pend.requerimiento_total > 0) {
      this.requerimientoRepo.update(row.id, {
        estado: ESTADOS_REQUERIMIENTO.ENTREGADO,
        compl: row.compl ?? (fecha || new Date().toISOString().slice(0, 10)),
      });
    } else if (pend.entregado_total > 0) {
      this.requerimientoRepo.update(row.id, { estado: ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL });
    } else if (pend.entregado_total === 0 && [ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL, ESTADOS_REQUERIMIENTO.EN_PRODUCCION].includes(row.estado)) {
      this.requerimientoRepo.update(row.id, { estado: ESTADOS_REQUERIMIENTO.CONFIRMADO });
    }
  }
}

export const defaultRequerimientoService = new RequerimientoService();

export const snapshotInsumosForRequerimiento = (...args) => defaultRequerimientoService.snapshotInsumosForRequerimiento(...args);
export const recalcularBorradoresDeReceta = (...args) => defaultRequerimientoService.recalcularBorradoresDeReceta(...args);
export const listRequerimientos = (...args) => defaultRequerimientoService.listRequerimientos(...args);
export const getRequerimientoDetalle = (...args) => defaultRequerimientoService.getRequerimientoDetalle(...args);
export const createRequerimiento = (...args) => defaultRequerimientoService.createRequerimiento(...args);
export const createRequerimientosFromCurva = (...args) => defaultRequerimientoService.createRequerimientosFromCurva(...args);
export const updateRequerimiento = (...args) => defaultRequerimientoService.updateRequerimiento(...args);
export const deleteRequerimiento = (...args) => defaultRequerimientoService.deleteRequerimiento(...args);
export const cancelarRequerimiento = (...args) => defaultRequerimientoService.cancelarRequerimiento(...args);
export const archivarRequerimiento = (...args) => defaultRequerimientoService.archivarRequerimiento(...args);
export const toggleSnapshotComprado = (...args) => defaultRequerimientoService.toggleSnapshotComprado(...args);
export const sincronizarEstadoRequerimiento = (...args) => defaultRequerimientoService._sincronizarEstadoRequerimiento(...args);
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
