import {
  ubicacionRepo,
  loteRepo,
  stockQuantRepo,
  movimientoStockRepo,
  isInternalTipo,
  resolveLoteEnRepo,
  registrarMovimientoStock,
  computeStockReservadoPorOrdenes,
  reconciliarReservasStock,
  getInventarioResumen,
} from './stockQuantHelper.js';
import { getFlujoStockMatriz, getProyeccionVentas, getCuadroStock } from './stockProyeccionHelper.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_ASIENTO } from '../../../core/stateMachine.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { REFERENCIAS_TIPO } from '../../../core/stateMachine.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';

const ordenProduccionRepoTraz = new BaseRepository({ model: MODELS.ordenes_produccion });
const ventaRepoTraz = new BaseRepository({ model: MODELS.ventas });
const ventaLineaRepoTraz = new BaseRepository({ model: MODELS.venta_lineas });
const planCuentaRepoVal = new BaseRepository({ model: MODELS.plan_cuentas });
const asientoLineaRepoVal = new BaseRepository({ model: MODELS.asiento_lineas });

export function metodoValuacionInventario() {
  return getEmpresaConfig()?.metodo_valuacion_inventario === 'promedio' ? 'promedio' : 'lote';
}

export function costoValuacionUnitario(r = {}, metodo = metodoValuacionInventario()) {
  if (metodo === 'promedio') {
    return Number(r.producto_costo_promedio || 0) > 0 ? Number(r.producto_costo_promedio) : Number(r.producto_costo || 0);
  }
  return Number(r.lote_costo_unitario || 0) > 0 ? Number(r.lote_costo_unitario) : Number(r.producto_costo || 0);
}

export {
  ubicacionRepo,
  loteRepo,
  stockQuantRepo,
  registrarMovimientoStock,
  computeStockReservadoPorOrdenes,
  reconciliarReservasStock,
  getInventarioResumen,
  getFlujoStockMatriz,
  getProyeccionVentas,
  getCuadroStock,
};

const SYSTEM_UBIC_CODES = new Set([
  'DEP-CENTRAL', 'TALLER-EXT', 'PROD-TERM',
  'VIRT-PROV', 'VIRT-CLI', 'VIRT-PROD', 'VIRT-AJUSTE',
]);

export function listUbicaciones() {
  const rows = ubicacionRepo.query('u')
    .select('u.*, p.nombre as parent_nombre, p.codigo as parent_codigo')
    .leftJoin('ubicaciones', 'p', 'p.id', 'u.parent_id')
    .orderBy('u.tipo', 'ASC')
    .orderBy('u.es_default', 'DESC')
    .orderBy('u.nombre', 'ASC')
    .all();
  return rows.sort((a, b) => {
    if (a.tipo !== b.tipo) return String(a.tipo || '').localeCompare(String(b.tipo || ''));
    if (Number(a.es_default) !== Number(b.es_default)) return Number(b.es_default) - Number(a.es_default);
    const pa = a.parent_nombre || '';
    const pb = b.parent_nombre || '';
    if (pa !== pb) return pa.localeCompare(pb);
    return String(a.nombre || '').localeCompare(String(b.nombre || ''));
  });
}

export function ubicacionIdsSubarbol(ubicacionId) {
  const raiz = Number(ubicacionId);
  if (!Number.isFinite(raiz) || raiz <= 0) return [];
  const todas = ubicacionRepo.query().select('id', 'parent_id').all();
  const hijosPorPadre = new Map();
  for (const u of todas) {
    const padre = u.parent_id ? Number(u.parent_id) : null;
    if (!padre) continue;
    if (!hijosPorPadre.has(padre)) hijosPorPadre.set(padre, []);
    hijosPorPadre.get(padre).push(Number(u.id));
  }
  const salida = [raiz];
  const cola = [raiz];
  while (cola.length) {
    const actual = cola.shift();
    for (const hijo of hijosPorPadre.get(actual) || []) {
      salida.push(hijo);
      cola.push(hijo);
    }
  }
  return salida;
}

/**
 * Servicio base de Ubicaciones y Lotes (SOLID: SRP + DIP/LSP).
 */
export class InventarioBaseService {
  constructor({
    ubicacionRepo: uRepo = ubicacionRepo,
    loteRepo: lRepo = loteRepo,
    stockQuantRepo: qRepo = stockQuantRepo,
  } = {}) {
    this.ubicacionRepo = uRepo;
    this.loteRepo = lRepo;
    this.stockQuantRepo = qRepo;
  }

  createUbicacion(b) {
    const nombre = (b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre de la ubicación es obligatorio');
    const codigo = (b.codigo || nombre.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 20)).trim();
    const empresaActivaId = getActiveEmpresaId() || 1;
    const duplicada = this.ubicacionRepo.findWhere({ codigo })
      .find(u => !u.empresa_id || Number(u.empresa_id) === Number(empresaActivaId));
    if (duplicada) throw new Error(`Ya existe una ubicación con el código ${codigo} en esta empresa.`);
    const tipo = ['interna', 'virtual', 'dedicada'].includes(b.tipo) ? b.tipo : 'interna';
    const parentId = b.parent_id ? Number(b.parent_id) : null;
    if (parentId) {
      const parent = this.ubicacionRepo.findById(parentId);
      if (!parent) throw new Error('Ubicación padre no encontrada');
      if (tipo === 'dedicada' && !isInternalTipo(parent.tipo)) {
        throw new Error('Una ubicación dedicada debe depender de una ubicación interna');
      }
    }
    return this.ubicacionRepo.create({
      codigo,
      nombre,
      tipo,
      parent_id: parentId,
      empresa_id: getActiveEmpresaId() || 1,
      es_default: 0,
      es_sistema: 0,
      activa: 1,
      lat: coordenadaUbicacion(b.lat, -90, 90, 'La latitud'),
      lng: coordenadaUbicacion(b.lng, -180, 180, 'La longitud'),
    });
  }

  updateUbicacion(id, b) {
    const ex = this.ubicacionRepo.findById(id);
    if (!ex) return false;
    const isSys = Boolean(ex.es_sistema || ex.es_default || SYSTEM_UBIC_CODES.has(ex.codigo));
    const nextTipo = (!isSys && ['interna', 'virtual', 'dedicada'].includes(b.tipo)) ? b.tipo : ex.tipo;
    const nextParent = (!isSys && b.parent_id !== undefined) ? (b.parent_id ? Number(b.parent_id) : null) : ex.parent_id;
    if (nextParent && Number(nextParent) === Number(id)) {
      throw new Error('Una ubicación no puede ser padre de sí misma');
    }
    return this.ubicacionRepo.update(id, {
      lat: b.lat !== undefined ? coordenadaUbicacion(b.lat, -90, 90, 'La latitud') : (ex.lat ?? null),
      lng: b.lng !== undefined ? coordenadaUbicacion(b.lng, -180, 180, 'La longitud') : (ex.lng ?? null),
      nombre: b.nombre !== undefined ? (b.nombre.trim() || ex.nombre) : ex.nombre,
      tipo: nextTipo,
      parent_id: nextParent,
      activa: isSys ? ex.activa : (b.activa !== undefined ? (b.activa ? 1 : 0) : ex.activa),
    });
  }

  deleteUbicacion(id) {
    const ex = this.ubicacionRepo.findById(id);
    if (!ex) return false;
    if (ex.es_sistema || ex.es_default || SYSTEM_UBIC_CODES.has(ex.codigo)) {
      throw new Error('No se puede eliminar una ubicación protegida del sistema');
    }
    const quants = this.stockQuantRepo.findWhere({ ubicacion_id: Number(id) });
    if (quants.some(q => Number(q.cantidad || 0) !== 0)) {
      throw new Error('No se puede eliminar una ubicación con stock activo');
    }
    const children = this.ubicacionRepo.findWhere({ parent_id: Number(id) }, { limit: 1 });
    if (children.length > 0) {
      throw new Error('Primero reasigná o eliminá las sub-ubicaciones dependientes');
    }
    return this.ubicacionRepo.delete(id);
  }

  resolveOrCreateLote({ producto_id, lote = '', lote_id = null, fecha_vencimiento = '' }) {
    return resolveLoteEnRepo(this.loteRepo, { producto_id, lote, lote_id, fecha_vencimiento });
  }
}

const defaultInventarioBase = new InventarioBaseService();

function coordenadaUbicacion(valor, min, max, etiqueta) {
  if (valor === undefined || valor === null || String(valor).trim() === '') return null;
  const n = Number(valor);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${etiqueta} fuera de rango (debe estar entre ${min} y ${max}).`);
  }
  return Number(n.toFixed(6));
}

export function createUbicacion(b) {
  return defaultInventarioBase.createUbicacion(b);
}

export function updateUbicacion(id, b) {
  return defaultInventarioBase.updateUbicacion(id, b);
}

export function deleteUbicacion(id) {
  return defaultInventarioBase.deleteUbicacion(id);
}

export function resolveOrCreateLote(params) {
  return defaultInventarioBase.resolveOrCreateLote(params);
}

export function listLotes({ producto_id, ubicacion_id } = {}) {
  const qb = loteRepo.query('l').select('l.*');
  if (producto_id) qb.where('l.producto_id', Number(producto_id));

  if (ubicacion_id) {
    const lotes = qb.all();
    const quants = stockQuantRepo.query('sq')
      .select('sq.lote_id, sq.cantidad, sq.cantidad_reservada')
      .where('sq.ubicacion_id', Number(ubicacion_id))
      .whereNotNull('sq.lote_id')
      .all();
    const qMap = new Map();
    for (const q of quants) {
      const prev = qMap.get(q.lote_id) || { cantidad: 0, reservada: 0 };
      prev.cantidad += Number(q.cantidad || 0);
      prev.reservada += Number(q.cantidad_reservada || 0);
      qMap.set(q.lote_id, prev);
    }
    return lotes.map(l => {
      const q = qMap.get(l.id) || { cantidad: 0, reservada: 0 };
      return {
        ...l,
        cantidad_ubicacion: q.cantidad,
        reservada_ubicacion: q.reservada,
        disponible_ubicacion: q.cantidad - q.reservada,
      };
    }).sort((a, b) => {
      if (b.disponible_ubicacion !== a.disponible_ubicacion) {
        return b.disponible_ubicacion - a.disponible_ubicacion;
      }
      return String(a.codigo || '').localeCompare(String(b.codigo || ''));
    });
  }

  const lotes = qb.orderBy('l.created_at', 'DESC').orderBy('l.codigo', 'ASC').all();
  const intQuants = stockQuantRepo.query('sq')
    .select('sq.lote_id, sq.cantidad')
    .innerJoin('ubicaciones', 'u', 'u.id', 'sq.ubicacion_id')
    .whereIn('u.tipo', ['interna', 'dedicada'])
    .whereNotNull('sq.lote_id')
    .all();
  const totalMap = new Map();
  for (const q of intQuants) {
    totalMap.set(q.lote_id, (totalMap.get(q.lote_id) || 0) + Number(q.cantidad || 0));
  }
  return lotes.map(l => ({
    ...l,
    stock_total: totalMap.get(l.id) || 0,
  }));
}

export function createLote(b) {
  const codigo = (b.codigo || '').trim();
  if (!codigo) throw new Error('El código de lote es obligatorio');
  const prodId = b.producto_id ? Number(b.producto_id) : null;
  if (!prodId) throw new Error('El lote debe asociarse a un producto');
  const existing = loteRepo.query().select('id').where('producto_id', prodId).where('codigo', codigo).get();
  if (existing) return existing.id;
  return loteRepo.create({
    codigo,
    producto_id: prodId,
    notas: (b.notas || '').trim(),
  });
}

export function listStockQuants({ ubicacion_id, producto_id, solo_internas, incluir_hijas = false, pagination = null } = {}) {
  const qb = stockQuantRepo.query('sq')
    .select("sq.*, (sq.cantidad - sq.cantidad_reservada) as disponible, l.fecha_alta as lote_fecha_alta, l.fecha_vencimiento as lote_fecha_vencimiento, l.costo_unitario as lote_costo_unitario, p.costo as producto_costo, p.costo_promedio as producto_costo_promedio, u.codigo as ubicacion_codigo, u.nombre as ubicacion_nombre, u.tipo as ubicacion_tipo, p.nombre as item_nombre, COALESCE(pt.udm, 'unidades') as udm, COALESCE(pt.categoria, '') as categoria")
    .innerJoin('ubicaciones', 'u', 'u.id', 'sq.ubicacion_id')
    .innerJoin('v_productos', 'p', 'p.id', 'sq.producto_id')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .leftJoin('lotes', 'l', 'l.id', 'sq.lote_id')
    .where('sq.cantidad', '!=', 0);
  if (ubicacion_id) {
    if (incluir_hijas === true || incluir_hijas === 1 || incluir_hijas === '1') {
      const ids = ubicacionIdsSubarbol(ubicacion_id);
      if (ids.length > 1) qb.whereIn('sq.ubicacion_id', ids);
      else qb.where('sq.ubicacion_id', Number(ubicacion_id));
    } else {
      qb.where('sq.ubicacion_id', Number(ubicacion_id));
    }
  }
  if (producto_id) qb.where('sq.producto_id', Number(producto_id));
  if (solo_internas) qb.whereIn('u.tipo', ['interna', 'dedicada']);
  if (pagination) {
    qb.searchWhere(['p.nombre', 'sq.lote', 'u.nombre'], pagination.search);
    const pageRes = qb.paginate({
      ...pagination,
      allowedSortCols: { item_nombre: 'p.nombre', cantidad: 'sq.cantidad', disponible: '(sq.cantidad - sq.cantidad_reservada)', lote: 'sq.lote', ubicacion_nombre: 'u.nombre' },
    });
    const items = pageRes.items.map((r) => {
      const disp = Number(r.cantidad || 0) - Number(r.cantidad_reservada || 0);
      const costoUnit = costoValuacionUnitario(r);
      return { ...r, costo_valuacion: costoUnit, valor_disponible: Number((disp * costoUnit).toFixed(2)) };
    });
    return { ...pageRes, items };
  }
  const rows = qb.orderBy('u.tipo', 'ASC').orderBy('u.nombre', 'ASC').orderBy('item_nombre', 'ASC').orderBy('sq.lote', 'ASC').all();
  // Valuación del disponible: al costo del lote si está cargado, si no al costo del producto.
  return rows.map(r => {
    const disp = Number(r.cantidad || 0) - Number(r.cantidad_reservada || 0);
    const costoUnit = costoValuacionUnitario(r);
    return { ...r, costo_valuacion: costoUnit, valor_disponible: Number((disp * costoUnit).toFixed(2)) };
  });
}

/**
 * Lotes con stock disponible que vencen dentro de la ventana (incluye ya
 * vencidos), ordenados por vencimiento más próximo. Para alertas.
 */
export function listLotesPorVencer({ dias = 30 } = {}) {
  const hoy = new Date().toISOString().slice(0, 10);
  const limite = new Date(Date.now() + Math.max(0, Number(dias || 30)) * 86400000).toISOString().slice(0, 10);
  const rows = stockQuantRepo.query('sq')
    .select('sq.producto_id, sq.ubicacion_id, sq.lote_id, sq.lote, sq.cantidad, sq.cantidad_reservada, l.fecha_vencimiento, u.nombre as ubicacion_nombre, p.nombre as producto_nombre')
    .innerJoin('lotes', 'l', 'l.id', 'sq.lote_id')
    .innerJoin('ubicaciones', 'u', 'u.id', 'sq.ubicacion_id')
    .innerJoin('productos', 'p', 'p.id', 'sq.producto_id')
    .where('l.fecha_vencimiento', '!=', '')
    .where('l.fecha_vencimiento', '<=', limite)
    .where('sq.cantidad', '>', 0)
    .all();
  const diffDias = (iso) => Math.ceil((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86400000);
  return rows
    .map(r => ({
      ...r,
      disponible: Number((Number(r.cantidad || 0) - Number(r.cantidad_reservada || 0)).toFixed(2)),
      dias_restantes: diffDias(String(r.fecha_vencimiento).slice(0, 10)),
      vencido: String(r.fecha_vencimiento).slice(0, 10) < hoy,
    }))
    .filter(r => r.disponible > 0.0001)
    .sort((a, b) => String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento)));
}

export function listMovimientosStock({ producto_id, tipo, pagination = null } = {}) {
  const qb = movimientoStockRepo.query('ms')
    .select('ms.*, p.nombre as producto_nombre, p.nombre as componente_nombre, pt.udm, uo.nombre as origen_nombre, uo.tipo as origen_tipo, ud.nombre as destino_nombre, ud.tipo as destino_tipo')
    .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .leftJoin('ubicaciones', 'uo', 'uo.id', 'ms.ubicacion_origen_id')
    .leftJoin('ubicaciones', 'ud', 'ud.id', 'ms.ubicacion_destino_id');
  if (producto_id) qb.where('ms.producto_id', Number(producto_id));
  if (tipo) qb.where('ms.tipo', tipo);
  qb.orderBy('ms.fecha', 'DESC').orderBy('ms.id', 'DESC');
  if (pagination) {
    qb.searchWhere(['p.nombre', 'ms.nota', 'ms.referencia_tipo', 'ms.lote'], pagination.search);
    return qb.paginate({
      ...pagination,
      allowedSortCols: { fecha: 'ms.fecha', tipo: 'ms.tipo', cantidad: 'ms.cantidad', producto_nombre: 'p.nombre', id: 'ms.id' },
    });
  }
  return qb.limit(300).all();
}

export function getKardexInventario({ producto_id = null, ubicacion_id = null, desde = '', hasta = '' } = {}) {
  const metodo = metodoValuacionInventario();
  const ubicId = ubicacion_id ? Number(ubicacion_id) : null;
  const qb = movimientoStockRepo.query('ms')
    .select('ms.*', 'p.nombre as producto_nombre', 'p.sku', 'p.costo as producto_costo', 'p.costo_promedio as producto_costo_promedio', 'l.costo_unitario as lote_costo_actual', 'uo.nombre as origen_nombre', 'uo.tipo as origen_tipo', 'ud.nombre as destino_nombre', 'ud.tipo as destino_tipo')
    .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
    .leftJoin('lotes', 'l', 'l.id', 'ms.lote_id')
    .leftJoin('ubicaciones', 'uo', 'uo.id', 'ms.ubicacion_origen_id')
    .leftJoin('ubicaciones', 'ud', 'ud.id', 'ms.ubicacion_destino_id')
    .orderBy('ms.fecha', 'ASC')
    .orderBy('ms.id', 'ASC');
  if (producto_id) qb.where('ms.producto_id', Number(producto_id));
  const todos = qb.all();

  const deltaDe = (r) => {
    const absQty = Math.abs(Number(r.cantidad || 0));
    if (ubicId) {
      return (Number(r.ubicacion_destino_id) === ubicId ? absQty : 0)
        - (Number(r.ubicacion_origen_id) === ubicId ? absQty : 0);
    }
    if (isInternalTipo(r.origen_tipo) && isInternalTipo(r.destino_tipo)) return 0;
    return Number(r.cantidad || 0);
  };
  const costoMovDe = (r, delta) => {
    const prom = Number(r.producto_costo_promedio || 0) > 0 ? Number(r.producto_costo_promedio) : Number(r.producto_costo || 0);
    if (metodo === 'promedio' && delta < 0) return prom;
    const loteCosto = Number(r.lote_costo_actual || 0);
    if (loteCosto > 0) return loteCosto;
    return metodo === 'promedio' ? prom : Number(r.producto_costo || 0);
  };

  let saldoCantidad = 0;
  let saldoValor = 0;
  const saldoInicial = { cantidad: 0, valor: 0 };
  const filas = [];
  for (const r of todos) {
    const delta = deltaDe(r);
    if (!delta) continue;
    const costoUnit = costoMovDe(r, delta);
    const valorMov = Number((Math.abs(delta) * costoUnit).toFixed(2));
    saldoCantidad = Number((saldoCantidad + delta).toFixed(4));
    saldoValor = Number((saldoValor + (delta > 0 ? valorMov : -valorMov)).toFixed(2));
    const fecha = String(r.fecha || '').slice(0, 10);
    if (desde && fecha < desde) {
      saldoInicial.cantidad = saldoCantidad;
      saldoInicial.valor = saldoValor;
      continue;
    }
    if (hasta && fecha > hasta) continue;
    filas.push({
      id: r.id,
      fecha: r.fecha,
      tipo: r.tipo,
      lote: r.lote || '',
      ubicacion_origen: r.origen_nombre || '',
      ubicacion_destino: r.destino_nombre || '',
      referencia_tipo: r.referencia_tipo || '',
      referencia_id: r.referencia_id || null,
      nota: r.nota || '',
      entrada: delta > 0 ? Number(delta.toFixed(4)) : 0,
      salida: delta < 0 ? Number(Math.abs(delta).toFixed(4)) : 0,
      costo_unitario: Number(costoUnit.toFixed(4)),
      valor: valorMov,
      saldo_cantidad: saldoCantidad,
      saldo_valor: saldoValor,
    });
  }
  return {
    metodo,
    producto_id: producto_id ? Number(producto_id) : null,
    ubicacion_id: ubicId,
    saldo_inicial: saldoInicial,
    filas,
    saldo_final: { cantidad: saldoCantidad, valor: saldoValor },
  };
}

export function getValoracionInventario() {
  const metodo = metodoValuacionInventario();
  const rows = stockQuantRepo.query('sq')
    .select('sq.cantidad', 'l.costo_unitario as lote_costo_unitario', 'p.costo as producto_costo', 'p.costo_promedio as producto_costo_promedio')
    .innerJoin('ubicaciones', 'u', 'u.id', 'sq.ubicacion_id')
    .innerJoin('productos', 'p', 'p.id', 'sq.producto_id')
    .leftJoin('lotes', 'l', 'l.id', 'sq.lote_id')
    .whereIn('u.tipo', ['interna', 'dedicada'])
    .where('sq.cantidad', '!=', 0)
    .all();
  const totalValorizado = Number(rows.reduce((s, r) => s + Number(r.cantidad || 0) * costoValuacionUnitario(r, metodo), 0).toFixed(2));

  const empCfg = getEmpresaConfig() || {};
  let planIds = [];
  if (empCfg.cta_mercaderias_id) {
    planIds = [Number(empCfg.cta_mercaderias_id)];
  } else {
    planIds = planCuentaRepoVal.query().select('id').where('codigo', 'LIKE', '1.1.06%').all().map(p => Number(p.id));
  }
  let saldoContable = 0;
  if (planIds.length) {
    const lineas = asientoLineaRepoVal.query('al')
      .select('al.debe AS debe', 'al.haber AS haber')
      .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
      .whereIn('al.plan_cuenta_id', planIds)
      .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
      .all();
    saldoContable = Number(lineas.reduce((s, l) => s + Number(l.debe || 0) - Number(l.haber || 0), 0).toFixed(2));
  }
  return {
    metodo,
    total_valorizado: totalValorizado,
    saldo_contable: saldoContable,
    diferencia: Number((totalValorizado - saldoContable).toFixed(2)),
  };
}

export function getTrazabilidadInventario({ lote = '', producto_id = null, orden_id = null, venta_id = null } = {}) {
  const metodo = metodoValuacionInventario();
  const loteCodigo = String(lote || '').trim();
  const ordenPedida = orden_id ? ordenProduccionRepoTraz.findById(Number(orden_id)) : null;
  const ordenPorCodigo = !ordenPedida && loteCodigo
    ? ordenProduccionRepoTraz.query().where('codigo', loteCodigo).get() || null
    : null;
  const orden = ordenPedida || ordenPorCodigo;
  const venta = venta_id ? ventaRepoTraz.findById(Number(venta_id)) : null;

  const lotesSet = new Map();
  const sumarLote = (loteRow) => {
    if (loteRow?.id) lotesSet.set(Number(loteRow.id), loteRow);
  };
  // Batch (Fase 0 PG): resuelve todos los lotes en una consulta (antes un findById por movimiento, con duplicados).
  const sumarLotesPorIds = (ids) => {
    const unicos = [...new Set((ids || []).map(Number).filter((x) => x > 0 && !lotesSet.has(x)))];
    if (!unicos.length) return;
    for (const l of loteRepo.query().whereIn('id', unicos).all()) sumarLote(l);
  };
  if (loteCodigo) {
    let qbLotes = loteRepo.query().where('codigo', loteCodigo);
    if (producto_id) qbLotes.where('producto_id', Number(producto_id));
    for (const l of qbLotes.all()) sumarLote(l);
    if (!lotesSet.size && orden) {
      // El ingreso de la orden usa por defecto el código de la orden como lote:
      // se buscan los lotes de los movimientos registrados contra esa orden.
      const movsOrden = movimientoStockRepo.query('ms')
        .select('ms.lote_id')
        .where('ms.referencia_tipo', REFERENCIAS_TIPO.ORDEN)
        .where('ms.referencia_id', Number(orden.id))
        .where('ms.lote_id', '!=', null)
        .all();
      sumarLotesPorIds(movsOrden.map((m) => Number(m.lote_id)));
    }
  }
  if (venta) {
    sumarLotesPorIds(ventaLineaRepoTraz.query().where('venta_id', Number(venta.id)).all().map((vl) => Number(vl.lote_id || 0)));
  }
  if (orden) {
    const movsIngreso = movimientoStockRepo.query('ms')
      .select('ms.lote_id')
      .where('ms.referencia_tipo', REFERENCIAS_TIPO.ORDEN)
      .where('ms.referencia_id', Number(orden.id))
      .where('ms.lote_id', '!=', null)
      .all();
    sumarLotesPorIds(movsIngreso.map((m) => Number(m.lote_id)));
  }

  const deltaGlobal = (r) => {
    if (isInternalTipo(r.origen_tipo) && isInternalTipo(r.destino_tipo)) return 0;
    return Number(r.cantidad || 0);
  };
  const costoMovDe = (r, delta) => {
    const prom = Number(r.producto_costo_promedio || 0) > 0 ? Number(r.producto_costo_promedio) : Number(r.producto_costo || 0);
    if (metodo === 'promedio' && delta < 0) return prom;
    const loteCosto = Number(r.lote_costo_actual || 0);
    if (loteCosto > 0) return loteCosto;
    return metodo === 'promedio' ? prom : Number(r.producto_costo || 0);
  };

  // Batch (Fase 0 PG): movimientos y stock de todos los lotes en dos consultas
  // agrupadas en memoria, en vez de dos consultas por lote.
  const loteIdsTraz = [...lotesSet.keys()];
  const movsPorLote = new Map();
  const stockPorLote = new Map();
  if (loteIdsTraz.length) {
    for (const r of movimientoStockRepo.query('ms')
      .select('ms.*', 'p.nombre as producto_nombre', 'p.sku', 'p.costo as producto_costo', 'p.costo_promedio as producto_costo_promedio', 'l.costo_unitario as lote_costo_actual', 'uo.nombre as origen_nombre', 'uo.tipo as origen_tipo', 'ud.nombre as destino_nombre', 'ud.tipo as destino_tipo')
      .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
      .leftJoin('lotes', 'l', 'l.id', 'ms.lote_id')
      .leftJoin('ubicaciones', 'uo', 'uo.id', 'ms.ubicacion_origen_id')
      .leftJoin('ubicaciones', 'ud', 'ud.id', 'ms.ubicacion_destino_id')
      .whereIn('ms.lote_id', loteIdsTraz)
      .orderBy('ms.fecha', 'ASC')
      .orderBy('ms.id', 'ASC')
      .all()) {
      const k = Number(r.lote_id);
      if (!movsPorLote.has(k)) movsPorLote.set(k, []);
      movsPorLote.get(k).push(r);
    }
    for (const r of stockQuantRepo.query('sq')
      .select('sq.ubicacion_id', 'sq.cantidad', 'sq.cantidad_reservada', 'u.nombre as ubicacion_nombre', 'u.tipo as ubicacion_tipo', 'sq.lote_id')
      .innerJoin('ubicaciones', 'u', 'u.id', 'sq.ubicacion_id')
      .whereIn('sq.lote_id', loteIdsTraz)
      .where('sq.cantidad', '!=', 0)
      .all()) {
      const k = Number(r.lote_id);
      if (!stockPorLote.has(k)) stockPorLote.set(k, []);
      stockPorLote.get(k).push(r);
    }
  }

  const lotes = [...lotesSet.values()].map((loteRow) => {
    const movimientos = (movsPorLote.get(Number(loteRow.id)) || [])
      .map(r => {
        const delta = deltaGlobal(r);
        return {
          id: r.id,
          fecha: r.fecha,
          tipo: r.tipo,
          producto_id: r.producto_id,
          producto_nombre: r.producto_nombre || '',
          sku: r.sku || '',
          lote: r.lote || loteRow.codigo || '',
          entrada: delta > 0 ? Number(delta.toFixed(4)) : 0,
          salida: delta < 0 ? Number(Math.abs(delta).toFixed(4)) : 0,
          costo_unitario: Number(costoMovDe(r, delta).toFixed(4)),
          ubicacion_origen: r.origen_nombre || '',
          ubicacion_destino: r.destino_nombre || '',
          referencia_tipo: r.referencia_tipo || '',
          referencia_id: r.referencia_id || null,
          nota: r.nota || '',
        };
      })
      .filter(m => m.entrada > 0 || m.salida > 0);
    const stockActual = stockPorLote.get(Number(loteRow.id)) || [];
    return {
      lote_id: Number(loteRow.id),
      codigo: loteRow.codigo || '',
      producto_id: loteRow.producto_id || null,
      fecha_alta: loteRow.fecha_alta || '',
      fecha_vencimiento: loteRow.fecha_vencimiento || '',
      costo_unitario: Number(loteRow.costo_unitario || 0),
      stock_actual: stockActual,
      stock_total: Number(stockActual.filter(s => isInternalTipo(s.ubicacion_tipo)).reduce((sum, s) => sum + Number(s.cantidad || 0), 0).toFixed(4)),
      movimientos,
    };
  });

  let ordenInfo = null;
  if (orden) {
    const insumos = movimientoStockRepo.query('ms')
      .select('ms.*', 'p.nombre as producto_nombre', 'p.sku')
      .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
      .where('ms.referencia_tipo', REFERENCIAS_TIPO.ORDEN)
      .where('ms.referencia_id', Number(orden.id))
      .where('ms.cantidad', '<', 0)
      .orderBy('ms.fecha', 'ASC')
      .orderBy('ms.id', 'ASC')
      .all()
      .map(r => ({
        id: r.id,
        fecha: r.fecha,
        producto_id: r.producto_id,
        producto_nombre: r.producto_nombre || '',
        sku: r.sku || '',
        lote: r.lote || '',
        cantidad: Number(Math.abs(Number(r.cantidad || 0)).toFixed(4)),
        nota: r.nota || '',
      }));
    ordenInfo = { ...orden, insumos_consumidos: insumos };
  }

  let ventaInfo = null;
  if (venta) {
    const lineasVenta = ventaLineaRepoTraz.query('vl')
      .select('vl.*', 'p.nombre as producto_nombre', 'p.sku')
      .leftJoin('productos', 'p', 'p.id', 'vl.producto_id')
      .where('vl.venta_id', Number(venta.id))
      .orderBy('vl.id', 'ASC')
      .all()
      .map(l => ({
        id: l.id,
        producto_id: l.producto_id || null,
        producto_nombre: l.producto_nombre || l.descripcion || '',
        sku: l.sku || '',
        cantidad: Number(l.cantidad || 0),
        lote_id: l.lote_id || null,
        lote: l.lote || '',
      }));
    ventaInfo = { ...venta, lineas: lineasVenta };
  }

  return {
    criterio: { lote: loteCodigo, producto_id: producto_id ? Number(producto_id) : null, orden_id: orden_id ? Number(orden_id) : null, venta_id: venta_id ? Number(venta_id) : null },
    metodo,
    lotes,
    orden: ordenInfo,
    venta: ventaInfo,
  };
}

export function getPlantillasConMovimientos() {
  return new Set(
    movimientoStockRepo.query('ms')
      .select('DISTINCT p.plantilla_id as plantilla_id')
      .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
      .all()
      .map(r => Number(r.plantilla_id))
      .filter(Boolean),
  );
}

/**
 * Universo de existencias para el PDF de existencias: arma los quants por
 * lote o el resumen filtrado (alertas, categoría, tipo, ubicación, búsqueda).
 * Antes vivía en el handler de la ruta de impresión.
 */
export function getExistenciasParaPdf({ detalleLote = false, search = '', onlyAlerts = false, categoria = '', tipo = '', ubicacion_id = '' } = {}) {
  const inventario = getInventarioResumen() || [];
  const quantsRaw = detalleLote || ubicacion_id ? listStockQuants({ solo_internas: true }) : [];
  const quants = Array.isArray(quantsRaw) ? quantsRaw : (quantsRaw?.items || []);
  const prodIdsPorUbic = new Map();
  for (const q of quants) {
    const k = String(q.ubicacion_id);
    if (!prodIdsPorUbic.has(k)) prodIdsPorUbic.set(k, new Set());
    prodIdsPorUbic.get(k).add(Number(q.producto_id));
  }
  if (detalleLote) {
    const invById = new Map(inventario.map(i => [Number(i.id), i]));
    return quants
      .filter(q => !ubicacion_id || String(q.ubicacion_id) === String(ubicacion_id))
      .map(q => {
        const base = invById.get(Number(q.producto_id)) || {};
        const disponible = Number(q.disponible ?? (Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)));
        const costo = Number(q.lote_costo_unitario || base.costo || 0);
        return {
          ...base,
          nombre: q.item_nombre || base.nombre || '',
          lote: q.lote || '',
          lote_fecha_vencimiento: q.lote_fecha_vencimiento || '',
          ubicacion_nombre: q.ubicacion_nombre || '',
          stock: Number(q.cantidad || 0),
          reservado: Number(q.cantidad_reservada || 0),
          disponible,
          costo,
          valor_disponible: disponible * costo,
        };
      })
      .filter(r => {
        if (!search) return true;
        return [r.nombre, r.sku, r.lote, r.ubicacion_nombre].some(v => String(v || '').toLowerCase().includes(search));
      });
  }
  return inventario.filter(i => {
    if (onlyAlerts && !i.alerta_minimo) return false;
    if (categoria && String(i.categoria || '') !== categoria) return false;
    if (tipo && String(i.tipo || '') !== tipo) return false;
    if (ubicacion_id && !prodIdsPorUbic.get(String(ubicacion_id))?.has(Number(i.id))) return false;
    if (search) {
      const hay = [i.nombre, i.sku, i.codigo_barras, i.plantilla_nombre, i.proveedor_nombre, i.categoria, i.lote]
        .some(v => String(v || '').toLowerCase().includes(search));
      if (!hay) return false;
    }
    return true;
  });
}
