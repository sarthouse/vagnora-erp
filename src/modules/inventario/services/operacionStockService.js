import { BaseRepository } from '../../../core/BaseRepository.js';
import { snapshotRemitoDesdeDetalle } from '../print/remitoDeclarativo.js';
import {
  createStateMachine,
  ESTADOS_OP_STOCK,
  TIPOS_OPERACION_STOCK,
  TIPOS_MOVIMIENTO_STOCK,
  REFERENCIAS_TIPO,
  ESTRATEGIAS_SALIDA_STOCK,
  ESTADOS_OC,
} from '../../../core/stateMachine.js';
import { domainBus } from '../../../core/eventBus.js';
import { MODELS } from '../../../db/models.js';
import { registrarMovimientoStock, resolveOrCreateLote, reconciliarReservasStock } from './inventarioService.js';
import { stockQuantRepo } from './stockQuantHelper.js';
import { defaultSerialService, parseCodigosSeriales } from './serialService.js';
import { convertUnitFromDb, resolveNumeroDocumento, resolverCaiVigente, getEmpresaConfig } from '../../base/services/configService.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';
import { resolverPresentacionParaProducto, normalizarCantidadCompra } from '../../comercial/services/condicionesComercialesService.js';

export const OP_STOCK_SM = createStateMachine({
  [ESTADOS_OP_STOCK.BORRADOR]: [ESTADOS_OP_STOCK.CONFIRMADO],
  [ESTADOS_OP_STOCK.CONFIRMADO]: [ESTADOS_OP_STOCK.ANULADO],
  [ESTADOS_OP_STOCK.ANULADO]: [],
}, { label: 'Operación de Stock' });

export const operacionStockRepo = new BaseRepository({
  model: MODELS.operaciones_stock,
  defaultOrder: 'fecha DESC, id DESC',
});
const lineaRepo = new BaseRepository({ model: MODELS.operacion_stock_lineas });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const metodoEnvioRepo = new BaseRepository({ model: MODELS.metodos_envio });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const notaRepo = new BaseRepository({ model: MODELS.notas_internas });

const VALID_TIPOS = new Set([
  TIPOS_OPERACION_STOCK.RECEPCION,
  TIPOS_OPERACION_STOCK.ENTREGA,
  TIPOS_OPERACION_STOCK.TRASLADO,
  TIPOS_OPERACION_STOCK.REMITO_TALLER,
  TIPOS_OPERACION_STOCK.AJUSTE,
]);

const preventaAsignacionRepo = new BaseRepository({ model: MODELS.woo_preventa_asignaciones });

/**
 * Libera preventa asignada cuando la mercadería recepcionada cumple lo
 * vendido por encima del stock físico: la porción preventa de las ventas
 * WooCommerce más antiguas pasa a física (FIFO por fecha de venta), así el
 * tope publicable no descuenta dos veces lo ya recibido. Al anular la
 * recepción se revierte el movimiento.
 */
function liberarPreventaPorRecepcion(op, lineas, user = null, reversar = false) {
  if (!op || op.tipo !== TIPOS_OPERACION_STOCK.RECEPCION) return;
  const porProducto = new Map();
  for (const l of lineas || []) {
    const pid = Number(l.producto_id || 0);
    if (pid) porProducto.set(pid, (porProducto.get(pid) || 0) + Math.max(0, Number(l.cantidad || 0)));
  }
  for (const [pid, cantidadRecibida] of porProducto.entries()) {
    let restante = cantidadRecibida;
    const asignaciones = preventaAsignacionRepo.query('pa')
      .select('pa.*, v.estado as venta_estado, v.fecha as venta_fecha')
      .innerJoin('ventas', 'v', 'v.id', 'pa.venta_id')
      .where('pa.producto_id', pid)
      .where('v.estado', '!=', 'Anulada')
      .orderBy('v.fecha', reversar ? 'DESC' : 'ASC')
      .orderBy('pa.id', reversar ? 'DESC' : 'ASC')
      .all();
    for (const asig of asignaciones) {
      if (restante <= 0.0001) break;
      if (!reversar) {
        const mover = Math.min(restante, Math.max(0, Number(asig.qty_preventa || 0)));
        if (!(mover > 0)) continue;
        preventaAsignacionRepo.update(asig.id, {
          qty_preventa: Number((Number(asig.qty_preventa || 0) - mover).toFixed(4)),
          qty_fisica: Number((Number(asig.qty_fisica || 0) + mover).toFixed(4)),
        }, user);
        restante -= mover;
      } else {
        const mover = Math.min(restante, Math.max(0, Number(asig.qty_fisica || 0)));
        if (!(mover > 0)) continue;
        preventaAsignacionRepo.update(asig.id, {
          qty_fisica: Number((Number(asig.qty_fisica || 0) - mover).toFixed(4)),
          qty_preventa: Number((Number(asig.qty_preventa || 0) + mover).toFixed(4)),
        }, user);
        restante -= mover;
      }
    }
  }
}

const compraRepoOc = new BaseRepository({ model: MODELS.compras });
const ordenCompraRepoOc = new BaseRepository({ model: MODELS.ordenes_compra });
const ordenCompraLineaRepoOc = new BaseRepository({ model: MODELS.orden_compra_lineas });

/**
 * Recepción parcial de la orden de compra vinculada: al confirmar una
 * recepción contra una compra que vino de una OC, suma lo recibido a cada
 * línea (con tope en la cantidad ordenada) y pasa la OC a
 * «Recibida Parcial»; al anular la operación, revierte. En una OC ya
 * facturada solo se sigue la cantidad recibida, sin cambiar su estado.
 */
function sincronizarRecepcionOc(op, _lineasRecibidas, user = null) {
  if (!op || op.tipo !== TIPOS_OPERACION_STOCK.RECEPCION) return;
  if (op.referencia_tipo !== REFERENCIAS_TIPO.COMPRA || !op.referencia_id) return;
  const compra = compraRepoOc.findById(Number(op.referencia_id));
  if (!compra?.orden_compra_id) return;
  const oc = ordenCompraRepoOc.findById(Number(compra.orden_compra_id));
  if (!oc || ![ESTADOS_OC.ENVIADA, ESTADOS_OC.RECIBIDA_PARCIAL, ESTADOS_OC.FACTURADA].includes(oc.estado)) return;
  const ocLineas = ordenCompraLineaRepoOc.query().where('orden_compra_id', oc.id).orderBy('id', 'ASC').all();
  if (!ocLineas.length) return;
  // Recalculo desde las operaciones confirmadas: asi el tope por linea y la
  // anulacion de una recepcion quedan siempre consistentes entre si.
  const comprasOc = compraRepoOc.query().select('id').where('orden_compra_id', oc.id).all();
  const opIds = comprasOc.length
    ? operacionStockRepo.query().select('id')
      .where('tipo', TIPOS_OPERACION_STOCK.RECEPCION)
      .where('referencia_tipo', REFERENCIAS_TIPO.COMPRA)
      .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
      .whereIn('referencia_id', comprasOc.map((c) => c.id))
      .all().map((o) => o.id)
    : [];
  const recibidoPorClave = new Map();
  if (opIds.length) {
    for (const l of lineaRepo.query().whereIn('operacion_id', opIds).all()) {
      const clave = `${Number(l.producto_id || 0)}|${Number(l.presentacion_id || 0)}`;
      recibidoPorClave.set(clave, (recibidoPorClave.get(clave) || 0) + Math.max(0, Number(l.cantidad || 0)));
    }
  }
  let totalRecibido = 0;
  for (const ol of ocLineas) {
    const clave = `${Number(ol.producto_id || 0)}|${Number(ol.presentacion_id || 0)}`;
    let cant = recibidoPorClave.get(clave) || 0;
    if (!cant && !ol.presentacion_id) {
      cant = [...recibidoPorClave.entries()]
        .filter(([k]) => k.startsWith(`${Number(ol.producto_id || 0)}|`))
        .reduce((s, [, v]) => s + v, 0);
    }
    const nuevo = Math.min(Number(ol.cantidad || 0), cant);
    if (Number(nuevo.toFixed(4)) !== Number(Number(ol.cantidad_recibida || 0).toFixed(4))) {
      ordenCompraLineaRepoOc.update(ol.id, { cantidad_recibida: Number(nuevo.toFixed(4)) });
    }
    totalRecibido += nuevo;
  }
  // La OC facturada conserva su estado: solo se sigue la cantidad recibida.
  if ([ESTADOS_OC.ENVIADA, ESTADOS_OC.RECIBIDA_PARCIAL].includes(oc.estado)) {
    const nuevoEstado = totalRecibido > 0 ? ESTADOS_OC.RECIBIDA_PARCIAL : ESTADOS_OC.ENVIADA;
    if (nuevoEstado !== oc.estado) ordenCompraRepoOc.update(oc.id, { estado: nuevoEstado }, user);
  }
}

function getUbicacionIdByCodigo(codigo) {
  return ubicacionRepo.query().select('id').where('codigo', codigo).get()?.id || null;
}

function nextOperacionNumero(tipo) {
  const prefixMap = {
    recepcion: 'REC',
    entrega: 'ENT',
    remito_taller: 'REM',
    ajuste: 'AJU',
    traslado: 'TRA',
  };
  const prefix = prefixMap[tipo] || 'TRA';
  const count = operacionStockRepo.query().where('tipo', tipo).count();
  return `${prefix} 0001-${String(count + 1).padStart(8, '0')}`;
}

function normalizeAjusteDireccion(val, fallback = 'ingreso') {
  if (val === undefined || val === null || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (s === '-' || s === 'salida' || s === 'egreso' || s === '-1') return 'egreso';
  if (s === '+' || s === 'ingreso' || s === 'entrada' || s === '1') return 'ingreso';
  return fallback;
}

function sanitizeLineas(lineas, { tipo = '', defaultDireccion = 'ingreso' } = {}) {
  if (!Array.isArray(lineas)) return [];
  const isAjuste = tipo === TIPOS_OPERACION_STOCK.AJUSTE;
  // Presentaciones en operaciones: solo con la opción de empresa encendida.
  const usaPresentaciones = featureEnabled('ventas', 'presentaciones');
  const snapVacio = { presentacion_id: null, presentacion_denominacion: '', cantidad_paquete: 1, cantidad_paquetes: 0, precio_paquete: 0 };
  const sanitizadas = lineas.map(l => {
    let cantidad = Number(l.cantidad) || 0;
    let snap = snapVacio;
    if (usaPresentaciones && l.presentacion_id && l.producto_id) {
      const res = resolverPresentacionParaProducto(l.producto_id, l.presentacion_id, cantidad);
      if (res) {
        const paq = Number(res.presentacion.cantidad_paquete) || 1;
        cantidad = normalizarCantidadCompra(cantidad, { cantidad_paquete: paq });
        snap = { ...res.snapshot, cantidad_paquetes: Number((cantidad / paq).toFixed(4)) };
      }
    }
    return {
      producto_id: l.producto_id ? Number(l.producto_id) : null,
      lote_id: l.lote_id ? Number(l.lote_id) : null,
      lote: String(l.lote || '').trim(),
      fecha_vencimiento: String(l.fecha_vencimiento || '').trim(),
      descripcion: (l.descripcion || '').trim(),
      direccion: isAjuste ? normalizeAjusteDireccion(l.direccion ?? l.ajuste_dir ?? l.dir, defaultDireccion) : '',
      cantidad,
      udm: (l.udm || 'unidades').trim(),
      costo_unitario: Math.max(0, Number(l.costo_unitario) || 0),
      seriales: parseCodigosSeriales(l),
      seriales_json: JSON.stringify(parseCodigosSeriales(l)),
      garantia_hasta: String(l.garantia_hasta || '').trim().slice(0, 10),
      venta_linea_id: l.venta_linea_id ? Number(l.venta_linea_id) : null,
      ...snap,
    };
  }).filter(l => l.producto_id && l.cantidad > 0);
  // Líneas duplicadas del mismo producto y lote se consolidan en la primera:
  // se suman las cantidades y se unen los series, sin perder el lote.
  const consolidadas = [];
  const indicePorClave = new Map();
  for (const linea of sanitizadas) {
    const clave = [
      linea.producto_id,
      linea.lote_id || '',
      String(linea.lote || '').trim().toLowerCase(),
      linea.udm || '',
      linea.presentacion_id || '',
      linea.direccion || '',
      linea.venta_linea_id || '',
    ].join('|');
    const previa = indicePorClave.get(clave);
    if (!previa) {
      indicePorClave.set(clave, linea);
      consolidadas.push(linea);
      continue;
    }
    const cantidadTotal = Number((Number(previa.cantidad || 0) + Number(linea.cantidad || 0)).toFixed(4));
    const costoPrevio = Number(previa.costo_unitario || 0);
    const costoNuevo = Number(linea.costo_unitario || 0);
    if (costoPrevio > 0 && costoNuevo > 0 && cantidadTotal > 0) {
      previa.costo_unitario = Number((((Number(previa.cantidad || 0) * costoPrevio) + (Number(linea.cantidad || 0) * costoNuevo)) / cantidadTotal).toFixed(4));
    } else if (!(previa.costo_unitario > 0)) {
      previa.costo_unitario = costoNuevo;
    }
    previa.cantidad = cantidadTotal;
    if (!previa.fecha_vencimiento && linea.fecha_vencimiento) previa.fecha_vencimiento = linea.fecha_vencimiento;
    if (!previa.descripcion && linea.descripcion) previa.descripcion = linea.descripcion;
    const serialesUnidos = [...new Set([...(previa.seriales || []), ...(linea.seriales || [])])];
    previa.seriales = serialesUnidos;
    previa.seriales_json = JSON.stringify(serialesUnidos);
  }
  return consolidadas;
}

function applyOperacionMovements(op, lineas, reverse = false, user = null) {
  const isAjuste = op.tipo === TIPOS_OPERACION_STOCK.AJUSTE;
  const virtAjuste = isAjuste ? getUbicacionIdByCodigo('VIRT-AJUSTE') : null;
  const ajustePhysId = isAjuste
    ? ((op.ubicacion_origen_id && Number(op.ubicacion_origen_id) !== Number(virtAjuste))
      ? op.ubicacion_origen_id
      : op.ubicacion_destino_id)
    : null;
  const baseOrigId = reverse ? op.ubicacion_destino_id : op.ubicacion_origen_id;
  const baseDestId = reverse ? op.ubicacion_origen_id : op.ubicacion_destino_id;
  const movTipo = isAjuste
    ? TIPOS_MOVIMIENTO_STOCK.AJUSTE
    : op.tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER
      ? TIPOS_MOVIMIENTO_STOCK.REMITO_TALLER
      : op.tipo === TIPOS_OPERACION_STOCK.RECEPCION
        ? TIPOS_MOVIMIENTO_STOCK.ENTRADA
        : op.tipo === TIPOS_OPERACION_STOCK.ENTREGA
          ? TIPOS_MOVIMIENTO_STOCK.SALIDA
          : TIPOS_MOVIMIENTO_STOCK.TRANSFERENCIA;
  const notaPrefix = reverse ? `Anulación ${op.numero}` : op.numero;
  const notaText = op.motivo ? `${notaPrefix} — ${op.motivo}` : notaPrefix;

  for (const l of lineas) {
    let origId = baseOrigId;
    let destId = baseDestId;
    if (isAjuste) {
      const hasDir = Boolean(l.direccion);
      const isEgreso = hasDir
        ? normalizeAjusteDireccion(l.direccion) === 'egreso'
        : Number(op.ubicacion_origen_id) !== Number(virtAjuste);
      const lineOrig = isEgreso ? ajustePhysId : virtAjuste;
      const lineDest = isEgreso ? virtAjuste : ajustePhysId;
      origId = reverse ? lineDest : lineOrig;
      destId = reverse ? lineOrig : lineDest;
    }
    const prod = productoRepo.query('p')
      .select('p.nombre', 'pt.udm', 'pt.requiere_lote')
      .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .where('p.id', Number(l.producto_id))
      .get();
    if (!reverse && Number(prod?.requiere_lote) === 1 && !l.lote_id && !(l.lote || '').trim()) {
      throw new Error(`El producto "${prod.nombre}" requiere especificar un lote.`);
    }
    const qtyStock = prod
      ? Number(convertUnitFromDb(l.cantidad, l.udm || prod.udm, prod.udm).toFixed(4))
      : l.cantidad;
    registrarMovimientoStock({
      producto_id: l.producto_id,
      tipo: movTipo,
      cantidad: qtyStock,
      fecha: op.fecha,
      ubicacion_origen_id: origId,
      ubicacion_destino_id: destId,
      lote_id: l.lote_id || null,
      lote: l.lote || '',
      referencia_tipo: REFERENCIAS_TIPO.OPERACION_STOCK,
      referencia_id: op.id,
      nota: notaText,
      costo_unitario: Number(l.costo_unitario || 0),
      user,
    });
  }
}

function assertStockDisponiblePorLote({ tipo, ubicacion_origen_id, ubicacion_destino_id = null, lineas }) {
  if (!['entrega', 'remito_taller', 'traslado', 'ajuste'].includes(tipo)) return;
  const virtAjuste = tipo === 'ajuste' ? getUbicacionIdByCodigo('VIRT-AJUSTE') : null;
  const checkUbicId = tipo === 'ajuste'
    ? ((ubicacion_origen_id && Number(ubicacion_origen_id) !== Number(virtAjuste))
      ? ubicacion_origen_id
      : ubicacion_destino_id)
    : ubicacion_origen_id;
  if (!checkUbicId) return;
  const ubicOrig = ubicacionRepo.findById(checkUbicId);
  if (!ubicOrig || (ubicOrig.tipo !== 'interna' && ubicOrig.tipo !== 'dedicada')) return;

  for (const line of lineas) {
    if (tipo === 'ajuste') {
      const isEgreso = line.direccion
        ? normalizeAjusteDireccion(line.direccion) === 'egreso'
        : Number(ubicacion_origen_id) !== Number(virtAjuste);
      if (!isEgreso) continue;
    }
    const prod = productoRepo.findById(line.producto_id);
    if (!prod) continue;
    const reqLote = Number(prod.requiere_lote) === 1;
    if (!reqLote && tipo !== 'ajuste') continue;

    const loteLabel = String(line.lote || '').trim();
    if (reqLote && !line.lote_id && !loteLabel) {
      throw new Error(`El producto "${prod.nombre || '#' + line.producto_id}" requiere lote para confirmar la salida`);
    }
    const qtyBase = convertUnitFromDb(line.cantidad, line.udm || prod.udm, prod.udm);
    const q = stockQuantRepo.query()
      .select('id, cantidad, lote_id, lote')
      .where('ubicacion_id', checkUbicId)
      .where('producto_id', line.producto_id);
    if (reqLote) {
      if (line.lote_id) q.where('lote_id', line.lote_id);
      else q.where('lote', loteLabel);
    } else if (line.lote_id && tipo !== 'ajuste') {
      q.where('lote_id', line.lote_id);
    }
    let rows = q.all();
    // Ajuste con lote resuelto por FEFO: el chunk trae lote_id aunque el
    // quant solo tenga la etiqueta (lote_id nulo). Se matchea por id o,
    // fallback, por etiqueta con lote_id nulo.
    if (tipo === 'ajuste' && line.lote_id && !reqLote) {
      rows = rows.filter((r) => Number(r.lote_id || 0) === Number(line.lote_id)
        || (!r.lote_id && String(r.lote || '').trim() === loteLabel));
    }
    const disponible = rows.reduce((s, r) => s + Number(r.cantidad || 0), 0);
    if (disponible + 0.0001 < qtyBase && line.permitir_sin_stock !== true) {
      const loteTxt = reqLote ? ` (lote ${loteLabel || '#' + line.lote_id})` : '';
      throw new Error(
        `Stock insuficiente en "${ubicOrig.nombre}" para "${prod.nombre || '#' + line.producto_id}"${loteTxt}: disponible ${disponible}, requerido ${qtyBase}`
      );
    }
  }
}

/**
 * Asignación FEFO: reparte una cantidad (en UDM base del producto) entre los
 * quants con disponible (cantidad − reservada − ya asignado en esta
 * operación), ordenados por vencimiento más próximo (sin vencimiento al
 * final), luego por alta del lote. Devuelve chunks por lote y el restante
 * sin asignar (backorder).
 */
function allocarLotesFEFO({ producto_id, ubicacion_id, cantidadBase, consumidos = new Map(), disponibleExtra = new Map() }) {
  const rows = stockQuantRepo.query('sq')
    .select('sq.id, sq.lote_id, sq.lote, sq.cantidad, sq.cantidad_reservada, l.fecha_vencimiento, l.fecha_alta')
    .leftJoin('lotes', 'l', 'l.id', 'sq.lote_id')
    .where('sq.producto_id', Number(producto_id))
    .where('sq.ubicacion_id', Number(ubicacion_id))
    .all();
  const claveFecha = (v) => (v ? String(v).slice(0, 10) : '9999-12-31');
  // Estrategia del producto: FEFO = vencimiento más próximo primero;
  // FIFO = lote más antiguo primero (fecha de alta / orden de registro).
  const prodRow = productoRepo.query('p')
    .select('pt.estrategia_salida as estrategia')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('p.id', Number(producto_id))
    .get();
  const esFIFO = prodRow?.estrategia !== ESTRATEGIAS_SALIDA_STOCK.FEFO;
  const candidatos = rows
    .map(r => ({ ...r, disponible: Number(r.cantidad || 0) - Number(r.cantidad_reservada || 0) - (consumidos.get(r.id) || 0) + (disponibleExtra.get(r.id) || 0) }))
    .filter(r => r.disponible > 0.0001)
    .sort((a, b) => (esFIFO
      ? claveFecha(a.fecha_alta).localeCompare(claveFecha(b.fecha_alta))
        || ((a.lote_id || 999999999) - (b.lote_id || 999999999))
        || claveFecha(a.fecha_vencimiento).localeCompare(claveFecha(b.fecha_vencimiento))
      : claveFecha(a.fecha_vencimiento).localeCompare(claveFecha(b.fecha_vencimiento))
        || claveFecha(a.fecha_alta).localeCompare(claveFecha(b.fecha_alta))
        || ((a.lote_id || 999999999) - (b.lote_id || 999999999)))
      || String(a.lote || '').localeCompare(String(b.lote || ''))
      || (a.id - b.id));
  const asignaciones = [];
  let restante = Number(cantidadBase || 0);
  for (const r of candidatos) {
    if (restante <= 0.0001) break;
    const take = Math.min(restante, r.disponible);
    asignaciones.push({ lote_id: r.lote_id || null, lote: r.lote || '', cantidad: Number(take.toFixed(4)) });
    consumidos.set(r.id, (consumidos.get(r.id) || 0) + take);
    restante = Number((restante - take).toFixed(4));
  }
  return { asignaciones, restante };
}

/**
 * Expande una línea de salida SIN lote en asignaciones FEFO por lote (las
 * líneas con lote indicado o productos con `requiere_lote` quedan intactas:
 * ahí el lote lo elige el operario). El remanente sin asignar vuelve como
 * línea genérica sin lote (backorder ''), en la UDM original.
 */
function expandirLineaSinLoteFEFO(line, { ubicacion_id, consumidos }) {
  if (line.lote || line.lote_id) return [line];
  const prod = productoRepo.query('p')
    .select('p.id', 'pt.udm', 'pt.requiere_lote', 'pt.requiere_serial')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('p.id', Number(line.producto_id))
    .get();
  if (!prod || Number(prod.requiere_lote) === 1 || Number(prod.requiere_serial) === 1) return [line];
  if (!ubicacion_id) return [line];
  const udmBase = prod.udm || line.udm || 'unidades';
  const udmLinea = line.udm || udmBase;
  const cantidadBase = convertUnitFromDb(Number(line.cantidad || 0), udmLinea, udmBase);
  const { asignaciones, restante } = allocarLotesFEFO({ producto_id: line.producto_id, ubicacion_id, cantidadBase, consumidos });
  if (!asignaciones.length) return [line];
  const out = asignaciones.map(a => ({ ...line, lote_id: a.lote_id, lote: a.lote, cantidad: a.cantidad, udm: udmBase }));
  if (restante > 0.0001) {
    out.push({
      ...line,
      lote_id: null,
      lote: '',
      cantidad: Number(convertUnitFromDb(restante, udmBase, udmLinea).toFixed(4)),
      udm: udmLinea,
    });
  }
  return out;
}

export class OperacionStockService {
  /**
   * @param {object} [deps]
   */
  constructor({
    operacionStockRepo: osRepo = operacionStockRepo,
    lineaRepo: lRepo = lineaRepo,
    ubicacionRepo: uRepo = ubicacionRepo,
    productoRepo: pRepo = productoRepo,
    notaRepo: nRepo = notaRepo,
    bus = domainBus,
  } = {}) {
    this.operacionStockRepo = osRepo;
    this.lineaRepo = lRepo;
    this.ubicacionRepo = uRepo;
    this.productoRepo = pRepo;
    this.notaRepo = nRepo;
    this.domainBus = bus;
  }

  listOperacionesStock({ tipo, estado, contacto_id, orden_etapa_id, referencia_tipo, referencia_id, pagination = null } = {}) {
    const q = this.operacionStockRepo.query('os')
      .select(
        'os.*',
        "COALESCE(uo.nombre, '') as origen_nombre",
        "COALESCE(ud.nombre, '') as destino_nombre",
        "COALESCE(c.nombre, '') as contacto_nombre",
        '(SELECT COUNT(*) FROM operacion_stock_lineas l WHERE l.operacion_id = os.id) as cantidad_lineas',
        "CASE WHEN os.referencia_tipo = 'venta' THEN v.numero WHEN os.referencia_tipo = 'compra' THEN cpr.numero WHEN os.referencia_tipo = 'orden' THEN oc.numero ELSE NULL END as referencia_numero"
      )
      .leftJoin('ubicaciones', 'uo', 'uo.id', 'os.ubicacion_origen_id')
      .leftJoin('ubicaciones', 'ud', 'ud.id', 'os.ubicacion_destino_id')
      .leftJoin('contactos', 'c', 'c.id', 'os.contacto_id')
      .leftJoin('ventas', 'v', 'v.id', 'os.referencia_id')
      .leftJoin('compras', 'cpr', 'cpr.id', 'os.referencia_id')
      .leftJoin('ordenes_compra', 'oc', 'oc.id', 'os.referencia_id');

    if (tipo) q.where('os.tipo', tipo);
    if (estado) q.where('os.estado', estado);
    if (contacto_id) q.where('os.contacto_id', Number(contacto_id));
    if (orden_etapa_id) q.where('os.orden_etapa_id', Number(orden_etapa_id));
    if (referencia_tipo) q.where('os.referencia_tipo', referencia_tipo);
    if (referencia_id) q.where('os.referencia_id', Number(referencia_id));
    q.orderBy('os.fecha', 'DESC').orderBy('os.id', 'DESC');

    if (pagination) {
      q.searchWhere(['os.numero', 'os.motivo', 'os.observaciones', 'c.nombre'], pagination.search);
      return q.paginate({
        ...pagination,
        allowedSortCols: { fecha: 'os.fecha', numero: 'os.numero', tipo: 'os.tipo', estado: 'os.estado', id: 'os.id' },
      });
    }
    return q.all();
  }

  getOperacionStockById(id) {
  const operacion = operacionStockRepo.query('os')
    .select(
      'os.*',
      "COALESCE(uo.nombre, '') as origen_nombre",
      "COALESCE(ud.nombre, '') as destino_nombre",
      'COALESCE(c.id, vc.id) as contacto_resuelto_id',
      "COALESCE(c.nombre, vc.nombre, '') as contacto_nombre",
      "COALESCE(c.razon_social, vc.razon_social, '') as contacto_razon_social",
      "COALESCE(c.cuit, vc.cuit, '') as contacto_cuit",
      "COALESCE(c.condicion_iva, vc.condicion_iva, '') as contacto_iva",
      "COALESCE(c.direccion, vc.direccion, '') as contacto_direccion",
      "COALESCE(c.localidad, vc.localidad, '') as contacto_localidad",
      "COALESCE(c.provincia, vc.provincia, '') as contacto_provincia",
      "COALESCE(c.codigo_postal, vc.codigo_postal, '') as contacto_codigo_postal",
      "COALESCE(c.telefono, vc.telefono, '') as contacto_telefono",
      "COALESCE(c.email, vc.email, '') as contacto_email",
      "COALESCE(c.observaciones, vc.observaciones, '') as contacto_observaciones",
      "COALESCE(me.nombre, '') as metodo_envio_nombre",
      "COALESCE(os.transportista_id, me.proveedor_id) as transportista_resuelto_id",
      "COALESCE(tr.nombre, mep.nombre, '') as transportista_nombre",
      "COALESCE(tr.cuit, mep.cuit, '') as transportista_cuit",
      "COALESCE(uv.nombre, uv.username, '') as vendedor_nombre",
      "COALESCE(comi.nombre, '') as comisionista_nombre",
      "CASE WHEN os.referencia_tipo = 'venta' THEN v.numero WHEN os.referencia_tipo = 'compra' THEN cpr.numero WHEN os.referencia_tipo = 'orden' THEN oc.numero ELSE NULL END as referencia_numero",
    )
    .leftJoin('ubicaciones', 'uo', 'uo.id', 'os.ubicacion_origen_id')
    .leftJoin('ubicaciones', 'ud', 'ud.id', 'os.ubicacion_destino_id')
    .leftJoin('contactos', 'c', 'c.id', 'os.contacto_id')
    .leftJoin('ventas', 'v', 'v.id', 'os.referencia_id')
    .leftJoin('compras', 'cpr', 'cpr.id', 'os.referencia_id')
    .leftJoin('ordenes_compra', 'oc', 'oc.id', 'os.referencia_id')
    .leftJoin('contactos', 'vc', 'vc.id', 'v.contacto_id')
    .leftJoin('metodos_envio', 'me', 'me.id', 'os.metodo_envio_id')
    .leftJoin('contactos', 'tr', 'tr.id', 'os.transportista_id')
    .leftJoin('contactos', 'mep', 'mep.id', 'me.proveedor_id')
    .leftJoin('usuarios', 'uv', 'uv.id', 'v.vendedor_usuario_id')
    .leftJoin('contactos', 'comi', 'comi.id', 'v.comisionista_contacto_id')
    .where('os.id', Number(id))
    .get();
  if (!operacion) return null;
  if ((operacion.tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER || operacion.tipo === TIPOS_OPERACION_STOCK.ENTREGA) && !operacion.cai) {
    const pvMatch = String(operacion.numero || '').match(/^(?:[A-Za-z]+\s+)?(\d{4,5})-(\d{6,8})$/);
    const caiInfo = resolverCaiVigente({
      puntoVentaNumero: pvMatch ? parseInt(pvMatch[1], 10) : null,
      tipoComprobanteCode: 'REM-R',
      fecha: operacion.fecha,
      numeroComprobante: pvMatch ? parseInt(pvMatch[2], 10) : null,
    });
    if (caiInfo?.cai) {
      operacion.cai = caiInfo.cai;
      operacion.cai_vto = caiInfo.fecha_vencimiento || '';
    }
  }

  const notasOp = notaRepo.findWhere({ entidad_tipo: 'operacion_stock', entidad_id: Number(id) });
  const notasContacto = operacion.contacto_resuelto_id
    ? notaRepo.findWhere({ entidad_tipo: 'contacto', entidad_id: Number(operacion.contacto_resuelto_id) })
    : [];
  const notasVenta = (operacion.referencia_tipo === REFERENCIAS_TIPO.VENTA && operacion.referencia_id)
    ? notaRepo.findWhere({ entidad_tipo: 'venta', entidad_id: Number(operacion.referencia_id) })
    : [];
  const notasRows = [...notasOp, ...notasContacto, ...notasVenta].sort((a, b) => Number(b.id) - Number(a.id));
  operacion.notas_internas = notasRows.map(n => n.contenido).filter(Boolean);

  const lineas = lineaRepo.query('l')
    .select(
      'l.*',
      "COALESCE(p.nombre, l.descripcion, 'Ítem') as item_nombre",
      'COALESCE(lt.codigo, l.lote) as lote_codigo'
    )
    .leftJoin('productos', 'p', 'p.id', 'l.producto_id')
    .leftJoin('lotes', 'lt', 'lt.id', 'l.lote_id')
    .where('l.operacion_id', Number(id))
    .orderBy('l.id', 'ASC')
    .all();
  return { operacion, lineas };
}

  congelarSnapshotOperacion(id) {
    try {
      const detalle = this.getOperacionStockById(id);
      if (!detalle?.operacion) return;
      const skuPorProductoId = {};
      for (const pid of new Set((detalle.lineas || []).map(l => l.producto_id).filter(Boolean))) {
        const prod = productoRepo.findById(pid);
        if (prod) skuPorProductoId[pid] = prod.sku || '';
      }
      const snap = snapshotRemitoDesdeDetalle(detalle, skuPorProductoId);
      operacionStockRepo.update(id, { snapshot_json: JSON.stringify(snap) });
    } catch { /* el PDF cae al detalle vivo si el snapshot no se pudo congelar */ }
  }

  createOperacionStock(b, user = null) {
  const tipo = VALID_TIPOS.has(b.tipo) ? b.tipo : TIPOS_OPERACION_STOCK.TRASLADO;
  const estado = b.estado === ESTADOS_OP_STOCK.BORRADOR ? ESTADOS_OP_STOCK.BORRADOR : ESTADOS_OP_STOCK.CONFIRMADO;

  let origId = b.ubicacion_origen_id ? Number(b.ubicacion_origen_id) : null;
  let destId = b.ubicacion_destino_id ? Number(b.ubicacion_destino_id) : null;
  let defaultAjusteDir = 'ingreso';
  if (tipo === 'ajuste') {
    const motivoTrim = (b.motivo || '').trim();
    if (!motivoTrim) throw new Error('Debe indicar un motivo para el ajuste de stock.');
    const virtAjuste = getUbicacionIdByCodigo('VIRT-AJUSTE');
    let physId = b.ubicacion_id ? Number(b.ubicacion_id) : null;
    if (!physId && origId && Number(origId) !== Number(virtAjuste)) physId = origId;
    if (!physId && destId && Number(destId) !== Number(virtAjuste)) physId = destId;

    if (b.direccion !== undefined && b.direccion !== null && b.direccion !== '') {
      defaultAjusteDir = normalizeAjusteDireccion(b.direccion, 'ingreso');
    } else if (origId && destId && Number(destId) === Number(virtAjuste)) {
      defaultAjusteDir = 'egreso';
    }

    if (physId && virtAjuste) {
      const prelimDirs = Array.isArray(b.lineas)
        ? b.lineas.filter(l => l.producto_id && Number(l.cantidad) > 0).map(l => normalizeAjusteDireccion(l.direccion ?? l.ajuste_dir ?? l.dir, defaultAjusteDir))
        : [];
      const allEgreso = prelimDirs.length > 0 && prelimDirs.every(d => d === 'egreso');
      origId = allEgreso ? physId : virtAjuste;
      destId = allEgreso ? virtAjuste : physId;
    }
  }
  if (!origId) {
    if (tipo === TIPOS_OPERACION_STOCK.RECEPCION) origId = getUbicacionIdByCodigo('VIRT-PROV');
    else if (tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER || tipo === TIPOS_OPERACION_STOCK.TRASLADO) origId = getUbicacionIdByCodigo('DEP-CENTRAL');
    else if (tipo === TIPOS_OPERACION_STOCK.ENTREGA) origId = getUbicacionIdByCodigo('PROD-TERM') || getUbicacionIdByCodigo('DEP-CENTRAL');
  }
  if (!destId) {
    if (tipo === TIPOS_OPERACION_STOCK.RECEPCION) destId = getUbicacionIdByCodigo('DEP-CENTRAL');
    else if (tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER) destId = (b.contacto_id ? getUbicacionIdByCodigo(`TALLER-${Number(b.contacto_id)}`) : null) || getUbicacionIdByCodigo('TALLER-EXT');
    else if (tipo === TIPOS_OPERACION_STOCK.ENTREGA) destId = getUbicacionIdByCodigo('VIRT-CLI');
  }

  if (!origId || !destId) throw new Error('Debe seleccionar ubicación de origen y destino');
  if (origId === destId) throw new Error('Origen y destino no pueden ser iguales');

  let lineas = sanitizeLineas(b.lineas, { tipo, defaultDireccion: defaultAjusteDir });
  if (!lineas.length) throw new Error('Debe agregar al menos un ítem con cantidad mayor a 0');

  // FEFO en el alta confirmada: las salidas sin lote asignan por vencimiento
  // más próximo (el remanente queda como línea genérica sin lote).
  if (estado === ESTADOS_OP_STOCK.CONFIRMADO) {
    const virtAjusteFEFO = tipo === TIPOS_OPERACION_STOCK.AJUSTE ? getUbicacionIdByCodigo('VIRT-AJUSTE') : null;
    const ubicFisicaAjuste = tipo === TIPOS_OPERACION_STOCK.AJUSTE
      ? ((origId && Number(origId) !== Number(virtAjusteFEFO)) ? origId : destId)
      : null;
    const consumidosFEFO = new Map();
    const expandidas = [];
    for (const l of lineas) {
      const esEgreso = tipo === TIPOS_OPERACION_STOCK.AJUSTE
        ? normalizeAjusteDireccion(l.direccion ?? defaultAjusteDir, 'ingreso') === 'egreso'
        : [TIPOS_OPERACION_STOCK.ENTREGA, TIPOS_OPERACION_STOCK.REMITO_TALLER, TIPOS_OPERACION_STOCK.TRASLADO].includes(tipo);
      if (!esEgreso) { expandidas.push(l); continue; }
      expandidas.push(...expandirLineaSinLoteFEFO(l, { ubicacion_id: tipo === TIPOS_OPERACION_STOCK.AJUSTE ? ubicFisicaAjuste : origId, consumidos: consumidosFEFO }));
    }
    lineas = expandidas;
  }

  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  let referenciaExterna = String(b.referencia_externa || '').trim();
  if (!referenciaExterna && tipo === TIPOS_OPERACION_STOCK.RECEPCION
    && String(b.referencia_tipo || '').trim() === REFERENCIAS_TIPO.COMPRA && b.referencia_id) {
    const compraRef = new BaseRepository({ model: MODELS.compras }).findById(Number(b.referencia_id));
    referenciaExterna = String(compraRef?.numero_remito_proveedor || '').trim();
  }
  // El remito con PV numerado (fiscal R) usa su propia serie por PV; el resto
  // de los movimientos comparte la serie única de operaciones de stock.
  const esRemitoFiscal = ['entrega', 'remito_taller'].includes(tipo) && Number(b.punto_venta || 0) > 0;
  const numero = resolveNumeroDocumento(esRemitoFiscal ? 'remito_fiscal' : 'operacion_stock', b.numero, b.punto_venta);
  if (esRemitoFiscal) {
    const mNum = String(numero || '').match(/(\d{4,5})-(\d{6,8})/);
    const caiVigente = resolverCaiVigente({
      puntoVentaNumero: Number(b.punto_venta),
      tipoComprobanteCode: 'REM-R',
      fecha,
      numeroComprobante: mNum ? parseInt(mNum[2], 10) : null,
    });
    if (!caiVigente?.cai) {
      throw new Error('El remito con punto de venta requiere un CAI vigente para ese punto de venta. Cargá el CAI en Comprobantes o sacá el punto de venta para emitirlo interno.');
    }
  }

  const metodoEnvioId = b.metodo_envio_id ? Number(b.metodo_envio_id) : null;
  const metodoEnvio = metodoEnvioId ? metodoEnvioRepo.findById(metodoEnvioId) : null;
  const transportistaId = b.transportista_id
    ? Number(b.transportista_id)
    : (metodoEnvio?.proveedor_id ? Number(metodoEnvio.proveedor_id) : null);
  const envioTexto = (b.envio || '').trim() || (metodoEnvio?.nombre || '');
  const vehiculoId = b.vehiculo_id ? Number(b.vehiculo_id) : null;
  const vehiculoFila = vehiculoId ? new BaseRepository({ table: 'flotas_vehiculos' }).findById(vehiculoId) : null;
  const patenteFinal = (b.patente || '').trim() || (vehiculoFila?.patente || '');

  return operacionStockRepo.transaction(() => {
    const id = operacionStockRepo.create({
      numero,
      fecha,
      tipo,
      ubicacion_origen_id: origId,
      ubicacion_destino_id: destId,
      contacto_id: b.contacto_id ? Number(b.contacto_id) : null,
      referencia_tipo: (b.referencia_tipo || '').trim(),
      referencia_id: b.referencia_id ? Number(b.referencia_id) : null,
      referencia_externa: referenciaExterna,
      orden_etapa_id: b.orden_etapa_id ? Number(b.orden_etapa_id) : null,
      estado,
      motivo: (b.motivo || '').trim(),
      observaciones: (b.observaciones || '').trim(),
      metodo_envio_id: metodoEnvioId,
      transportista_id: transportistaId,
      envio: envioTexto,
      codigo_seguimiento: (b.codigo_seguimiento || '').trim(),
      patente: patenteFinal,
      vehiculo_id: vehiculoId,
      hoja_ruta_id: b.hoja_ruta_id ? Number(b.hoja_ruta_id) : null,
      origen_operacion_id: b.origen_operacion_id ? Number(b.origen_operacion_id) : null,
      bultos: Math.max(0, Number(b.bultos || 0)),
    }, user);

    for (const l of lineas) {
      const loteRow = resolveOrCreateLote({
        producto_id: l.producto_id,
        lote: l.lote,
        lote_id: l.lote_id,
        fecha_vencimiento: l.fecha_vencimiento || '',
      });
      const resolvedLoteId = loteRow?.id || l.lote_id || null;
      const resolvedLoteCod = loteRow?.codigo || l.lote || '';
      l.lote_id = resolvedLoteId;
      l.lote = resolvedLoteCod;
      const lineaCreadaId = lineaRepo.create({
        operacion_id: id,
        producto_id: l.producto_id,
        lote_id: resolvedLoteId,
        lote: resolvedLoteCod,
        descripcion: l.descripcion,
        direccion: l.direccion || '',
        cantidad: l.cantidad,
        udm: l.udm,
        costo_unitario: l.costo_unitario || 0,
        seriales_json: l.seriales_json || JSON.stringify(l.seriales || []),
        venta_linea_id: l.venta_linea_id || null,
        presentacion_id: l.presentacion_id || null,
        presentacion_denominacion: l.presentacion_denominacion || '',
        cantidad_paquete: l.cantidad_paquete || 1,
        cantidad_paquetes: l.cantidad_paquetes || 0,
        precio_paquete: l.precio_paquete || 0,
      });
      l.id = lineaCreadaId;
    }

    if (estado === ESTADOS_OP_STOCK.CONFIRMADO) {
      assertStockDisponiblePorLote({ tipo, ubicacion_origen_id: origId, ubicacion_destino_id: destId, lineas });
      const virtAjusteAlta = tipo === TIPOS_OPERACION_STOCK.AJUSTE ? getUbicacionIdByCodigo('VIRT-AJUSTE') : null;
      defaultSerialService.aplicarConfirmacionOperacion({
        op: { id, numero, fecha, tipo, ubicacion_origen_id: origId, ubicacion_destino_id: destId, referencia_tipo: (b.referencia_tipo || '').trim(), referencia_id: b.referencia_id ? Number(b.referencia_id) : null },
        lineas,
        ubicacionIngreso: tipo === TIPOS_OPERACION_STOCK.AJUSTE ? (destId && Number(destId) !== Number(virtAjusteAlta || 0) ? destId : origId) : destId,
        ubicacionEgreso: tipo === TIPOS_OPERACION_STOCK.AJUSTE ? (origId && Number(origId) !== Number(virtAjusteAlta || 0) ? origId : destId) : origId,
      });
      applyOperacionMovements({
        id, numero, fecha, tipo,
        ubicacion_origen_id: origId,
        ubicacion_destino_id: destId,
        motivo: (b.motivo || '').trim(),
      }, lineas, false, user);
      sincronizarRecepcionOc({
        tipo,
        referencia_tipo: (b.referencia_tipo || '').trim(),
        referencia_id: b.referencia_id ? Number(b.referencia_id) : null,
      }, lineas, user, 1);
      liberarPreventaPorRecepcion({ tipo }, lineas, user, false);
      if (tipo === TIPOS_OPERACION_STOCK.ENTREGA && (b.referencia_tipo || '').trim() === REFERENCIAS_TIPO.VENTA && b.referencia_id) {
        domainBus.emit('entrega_venta.confirmada', {
          operacion: {
            id,
            numero,
            fecha,
            tipo,
            referencia_tipo: REFERENCIAS_TIPO.VENTA,
            referencia_id: Number(b.referencia_id),
          },
          lineas,
          user,
        });
      }
      this.congelarSnapshotOperacion(id);
      domainBus.emit('operacion_stock.confirmada', {
        operacion: { id, numero, fecha, tipo },
        lineas,
        user,
      });
    }
    reconciliarReservasStock();
    return id;
  });
}

  updateOperacionStockMeta(id, b = {}, user = null) {
    const op = this.operacionStockRepo.findById(id);
    if (!op) return false;
    const patch = {};
    if (b.metodo_envio_id !== undefined) patch.metodo_envio_id = b.metodo_envio_id ? Number(b.metodo_envio_id) : null;
    if (b.transportista_id !== undefined) patch.transportista_id = b.transportista_id ? Number(b.transportista_id) : null;
    if (b.envio !== undefined) patch.envio = String(b.envio || '').trim();
    if (b.incoterm !== undefined) patch.incoterm = String(b.incoterm || '').trim().toUpperCase().slice(0, 10);
    if (b.codigo_seguimiento !== undefined) patch.codigo_seguimiento = String(b.codigo_seguimiento || '').trim();
    if (b.patente !== undefined) patch.patente = String(b.patente || '').trim();
    if (b.bultos !== undefined) patch.bultos = Math.max(0, Number(b.bultos || 0));
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    if (b.referencia_externa !== undefined) patch.referencia_externa = String(b.referencia_externa || '').trim();
    if (Object.keys(patch).length > 0) {
      this.operacionStockRepo.update(id, patch, user);
    }
    return true;
  }

  /** Agrega líneas a una operación en Borrador (las confirmadas no se tocan). */
  agregarLineasOperacion(id, b = {}, user = null) {
    const op = this.operacionStockRepo.findById(Number(id));
    if (!op) return false;
    if (op.estado !== ESTADOS_OP_STOCK.BORRADOR) {
      throw new Error('Solo se pueden agregar ítems a una operación en Borrador.');
    }
    const defaultDir = op.tipo === TIPOS_OPERACION_STOCK.AJUSTE
      ? normalizeAjusteDireccion(b.direccion || 'ingreso', 'ingreso')
      : 'ingreso';
    const rawLineas = sanitizeLineas(Array.isArray(b.lineas) ? b.lineas : [], {
      tipo: op.tipo,
      defaultDireccion: defaultDir,
    });
    if (!rawLineas.length) throw new Error('Indicá al menos un ítem válido para agregar.');
    return operacionStockRepo.transaction(() => {
      for (const l of rawLineas) {
        const loteRow = resolveOrCreateLote({
          producto_id: l.producto_id,
          lote: l.lote,
          lote_id: l.lote_id,
          fecha_vencimiento: l.fecha_vencimiento || '',
        });
        lineaRepo.create({
          operacion_id: Number(id),
          producto_id: l.producto_id,
          lote_id: loteRow?.id || l.lote_id || null,
          lote: loteRow?.codigo || l.lote || '',
          descripcion: l.descripcion || '',
          direccion: l.direccion || '',
          cantidad: l.cantidad,
          udm: l.udm,
          costo_unitario: l.costo_unitario || 0,
          seriales_json: l.seriales_json || '[]',
          venta_linea_id: l.venta_linea_id || null,
          presentacion_id: l.presentacion_id || null,
          presentacion_denominacion: l.presentacion_denominacion || '',
          cantidad_paquete: l.cantidad_paquete || 1,
          cantidad_paquetes: l.cantidad_paquetes || 0,
          precio_paquete: l.precio_paquete || 0,
        });
      }
      reconciliarReservasStock();
      return this.getOperacionStockById(Number(id));
    });
  }

  confirmarOperacionStock(id, b = {}, user = null) {
    // Soportar firma legacy confirmarOperacionStock(id, user) cuando el 2do arg es user
    if (b && !user && (b.username !== undefined || b.es_admin !== undefined || b.permisos !== undefined)) {
      user = b;
      b = {};
    }
    const ex = this.getOperacionStockById(id);
  if (!ex) return false;
  OP_STOCK_SM.assertTransition(ex.operacion.estado, 'Confirmado');

  const partialMap = new Map();
  if (Array.isArray(b?.lineas)) {
    for (const pl of b.lineas) {
      const key = pl.id ? `id:${pl.id}` : `prod:${pl.producto_id}`;
      partialMap.set(key, pl);
    }
  }

  return operacionStockRepo.transaction(() => {
    const confirmedLines = [];
    const backorderLines = [];
    const virtAjusteConf = ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE ? getUbicacionIdByCodigo('VIRT-AJUSTE') : null;
    const ubicConfirmFEFO = ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE
      ? ((ex.operacion.ubicacion_origen_id && Number(ex.operacion.ubicacion_origen_id) !== Number(virtAjusteConf)) ? ex.operacion.ubicacion_origen_id : ex.operacion.ubicacion_destino_id)
      : ex.operacion.ubicacion_origen_id;
    const consumidosFEFO = new Map();

    for (const orig of ex.lineas) {
      const match = partialMap.get(`id:${orig.id}`) || partialMap.get(`prod:${orig.producto_id}`) || null;
      const origQty = Number(orig.cantidad) || 0;
      const reqQty = match && match.cantidad !== undefined && match.cantidad !== ''
        ? Math.max(0, Math.min(origQty, Number(match.cantidad) || 0))
        : origQty;
      const loteStr = match && match.lote !== undefined ? String(match.lote || '').trim() : (orig.lote_codigo || orig.lote || '');
      const dirVal = ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE
        ? normalizeAjusteDireccion(match?.direccion ?? orig.direccion, 'ingreso')
        : (orig.direccion || '');

      let expandidaFEFO = false;
      if (reqQty > 0) {
        // FEFO: línea de salida sin lote (producto no `requiere_lote`) asigna
        // por vencimiento más próximo; el remanente va a backorder.
        const esSalidaFEFO = [TIPOS_OPERACION_STOCK.ENTREGA, TIPOS_OPERACION_STOCK.REMITO_TALLER, TIPOS_OPERACION_STOCK.TRASLADO].includes(ex.operacion.tipo)
          || (ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE && dirVal === 'egreso');
        if (esSalidaFEFO && !loteStr && !orig.lote_id && ubicConfirmFEFO) {
          const prodRow = productoRepo.query('p').select('p.id', 'pt.udm', 'pt.requiere_lote', 'pt.requiere_serial').innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id').where('p.id', Number(orig.producto_id)).get();
          if (prodRow && Number(prodRow.requiere_lote) !== 1 && Number(prodRow.requiere_serial) !== 1) {
            const udmBase = prodRow.udm || orig.udm || 'unidades';
            const udmLinea = orig.udm || udmBase;
            const base = convertUnitFromDb(reqQty, udmLinea, udmBase);
            // La reserva de esta misma línea (borrador) ya descuenta el
            // disponible del quant genérico: al confirmar se libera para no
            // auto-caparse (en el alta directa no hay reserva propia).
            const disponibleExtra = new Map();
            const quantGenerico = stockQuantRepo.query()
              .select('id')
              .where('producto_id', Number(orig.producto_id))
              .where('ubicacion_id', Number(ubicConfirmFEFO))
              .where('lote', '')
              .get();
            if (quantGenerico?.id) {
              disponibleExtra.set(quantGenerico.id, convertUnitFromDb(origQty, udmLinea, udmBase));
            }
            const { asignaciones, restante } = allocarLotesFEFO({ producto_id: orig.producto_id, ubicacion_id: ubicConfirmFEFO, cantidadBase: base, consumidos: consumidosFEFO, disponibleExtra });
            if (asignaciones.length) {
              expandidaFEFO = true;
              const [first, ...restChunks] = asignaciones;
              lineaRepo.update(orig.id, {
                cantidad: first.cantidad,
                lote_id: first.lote_id,
                lote: first.lote,
                direccion: dirVal,
                udm: udmBase,
              });
              confirmedLines.push({ ...orig, cantidad: first.cantidad, lote_id: first.lote_id, lote: first.lote, direccion: dirVal, udm: udmBase });
              for (const chunk of restChunks) {
                const newLinea = {
                  operacion_id: id,
                  producto_id: orig.producto_id,
                  lote_id: chunk.lote_id,
                  lote: chunk.lote,
                  descripcion: orig.descripcion,
                  direccion: dirVal,
                  cantidad: chunk.cantidad,
                  udm: udmBase,
                  presentacion_id: orig.presentacion_id || null,
                  presentacion_denominacion: orig.presentacion_denominacion || '',
                  cantidad_paquete: orig.cantidad_paquete || 1,
                  cantidad_paquetes: 0,
                  precio_paquete: orig.precio_paquete || 0,
                };
                lineaRepo.create(newLinea);
                confirmedLines.push({ ...newLinea });
              }
              const restoTotal = Number(((origQty - reqQty) + convertUnitFromDb(restante, udmBase, udmLinea)).toFixed(4));
              if (restoTotal > 0.0001) {
                backorderLines.push({
                  producto_id: orig.producto_id,
                  lote_id: null,
                  lote: '',
                  descripcion: orig.descripcion,
                  direccion: dirVal,
                  cantidad: restoTotal,
                  udm: udmLinea,
                  ...(orig.presentacion_id ? { presentacion_id: orig.presentacion_id } : {}),
                });
              }
            }
          }
        }
        if (!expandidaFEFO) {
          let resolvedLoteId = orig.lote_id;
          let resolvedLoteCod = loteStr;
          if (loteStr !== (orig.lote_codigo || orig.lote || '')) {
            const loteRow = resolveOrCreateLote({ producto_id: orig.producto_id, lote: loteStr });
            resolvedLoteId = loteRow?.id || null;
            resolvedLoteCod = loteRow?.codigo || loteStr;
          }
          const codigosConfirmar = (match && (match.seriales !== undefined || match.seriales_json !== undefined))
            ? parseCodigosSeriales(match)
            : parseCodigosSeriales(orig);
          lineaRepo.update(orig.id, {
            cantidad: Number(reqQty.toFixed(4)),
            lote_id: resolvedLoteId,
            lote: resolvedLoteCod,
            direccion: dirVal,
            seriales_json: JSON.stringify(codigosConfirmar),
          });
          confirmedLines.push({
            ...orig,
            cantidad: Number(reqQty.toFixed(4)),
            lote_id: resolvedLoteId,
            lote: resolvedLoteCod,
            direccion: dirVal,
            seriales: codigosConfirmar,
            seriales_json: JSON.stringify(codigosConfirmar),
            garantia_hasta: String(match?.garantia_hasta || orig.garantia_hasta || '').trim().slice(0, 10),
          });
        }
      } else {
        lineaRepo.delete(orig.id);
      }

      const remQty = Number((origQty - reqQty).toFixed(4));
      if (!expandidaFEFO && remQty > 0.0001) {
        backorderLines.push({
          producto_id: orig.producto_id,
          lote_id: orig.lote_id,
          lote: orig.lote_codigo || orig.lote || '',
          descripcion: orig.descripcion,
          direccion: dirVal,
          cantidad: remQty,
          udm: orig.udm,
        });
      }
    }

    if (confirmedLines.length === 0) {
      throw new Error('Debés confirmar una cantidad mayor a 0 en al menos un ítem');
    }

    assertStockDisponiblePorLote({
      tipo: ex.operacion.tipo,
      ubicacion_origen_id: ex.operacion.ubicacion_origen_id,
      ubicacion_destino_id: ex.operacion.ubicacion_destino_id,
      lineas: confirmedLines,
    });

    defaultSerialService.aplicarConfirmacionOperacion({
      op: ex.operacion,
      lineas: confirmedLines,
      ubicacionIngreso: ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE
        ? (ex.operacion.ubicacion_destino_id && Number(ex.operacion.ubicacion_destino_id) !== Number(virtAjusteConf || 0) ? ex.operacion.ubicacion_destino_id : ex.operacion.ubicacion_origen_id)
        : ex.operacion.ubicacion_destino_id,
      ubicacionEgreso: ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE
        ? (ex.operacion.ubicacion_origen_id && Number(ex.operacion.ubicacion_origen_id) !== Number(virtAjusteConf || 0) ? ex.operacion.ubicacion_origen_id : ex.operacion.ubicacion_destino_id)
        : ex.operacion.ubicacion_origen_id,
    });

    operacionStockRepo.update(id, { estado: ESTADOS_OP_STOCK.CONFIRMADO }, user);
    applyOperacionMovements(ex.operacion, confirmedLines, false, user);
    sincronizarRecepcionOc(ex.operacion, confirmedLines, user, 1);
    liberarPreventaPorRecepcion(ex.operacion, confirmedLines, user, false);

    if (ex.operacion.tipo === TIPOS_OPERACION_STOCK.ENTREGA && ex.operacion.referencia_tipo === REFERENCIAS_TIPO.VENTA && ex.operacion.referencia_id) {
      domainBus.emit('entrega_venta.confirmada', {
        operacion: ex.operacion,
        lineas: confirmedLines,
        user,
      });
    }
    domainBus.emit('operacion_stock.confirmada', {
      operacion: ex.operacion,
      lineas: confirmedLines,
      user,
    });

    let backorderId = null;
    if (backorderLines.length > 0 && b?.generar_backorder !== false) {
      backorderId = this.createOperacionStock({
        fecha: ex.operacion.fecha,
        tipo: ex.operacion.tipo,
        ubicacion_origen_id: ex.operacion.ubicacion_origen_id,
        ubicacion_destino_id: ex.operacion.ubicacion_destino_id,
        contacto_id: ex.operacion.contacto_id,
        referencia_tipo: ex.operacion.referencia_tipo,
        referencia_id: ex.operacion.referencia_id,
        estado: ESTADOS_OP_STOCK.BORRADOR,
        motivo: `Saldo pendiente de ${ex.operacion.numero || '#' + id}${ex.operacion.motivo ? ' · ' + ex.operacion.motivo : ''}`,
        observaciones: ex.operacion.observaciones,
        envio: ex.operacion.envio,
        codigo_seguimiento: '',
        lineas: backorderLines,
      }, user);
    }

    reconciliarReservasStock();
    if (backorderId) {
      return { ok: true, backorder_id: backorderId };
    }
    this.congelarSnapshotOperacion(id);
    return Array.isArray(b?.lineas) ? { ok: true, backorder_id: null } : true;
  });
}

  anularOperacionStock(id, user = null) {
    const ex = this.getOperacionStockById(id);
    if (!ex) return false;
    OP_STOCK_SM.assertTransition(ex.operacion.estado, 'Anulado');
    return this.operacionStockRepo.transaction(() => {
      this.operacionStockRepo.update(id, { estado: ESTADOS_OP_STOCK.ANULADO }, user);
      const virtAjusteAnul = ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE ? getUbicacionIdByCodigo('VIRT-AJUSTE') : null;
      defaultSerialService.revertirOperacion({
        op: ex.operacion,
        lineas: ex.lineas,
        ubicacionIngreso: ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE
          ? (ex.operacion.ubicacion_destino_id && Number(ex.operacion.ubicacion_destino_id) !== Number(virtAjusteAnul || 0) ? ex.operacion.ubicacion_destino_id : ex.operacion.ubicacion_origen_id)
          : ex.operacion.ubicacion_destino_id,
        ubicacionEgreso: ex.operacion.tipo === TIPOS_OPERACION_STOCK.AJUSTE
          ? (ex.operacion.ubicacion_origen_id && Number(ex.operacion.ubicacion_origen_id) !== Number(virtAjusteAnul || 0) ? ex.operacion.ubicacion_origen_id : ex.operacion.ubicacion_destino_id)
          : ex.operacion.ubicacion_origen_id,
      });
      applyOperacionMovements(ex.operacion, ex.lineas, true, user);
      sincronizarRecepcionOc(ex.operacion, ex.lineas, user, -1);
      liberarPreventaPorRecepcion(ex.operacion, ex.lineas, user, true);
      if (ex.operacion.cmv_asiento_id || (ex.operacion.tipo === TIPOS_OPERACION_STOCK.ENTREGA && ex.operacion.referencia_tipo === REFERENCIAS_TIPO.VENTA)) {
        this.domainBus.emit('entrega_venta.anulada', { operacion: ex.operacion, user });
      }
      this.domainBus.emit('operacion_stock.confirmada', {
        operacion: ex.operacion,
        lineas: ex.lineas,
        user,
      });
      reconciliarReservasStock();
      return true;
    });
  }

  deleteOperacionStock(id) {
    const ex = this.operacionStockRepo.findById(id);
    if (!ex) return false;
    if (ex.estado !== ESTADOS_OP_STOCK.BORRADOR) {
      throw new Error('Los documentos confirmados o anulados son inmutables. Usá Anular para revertir stock.');
    }
    const ok = this.operacionStockRepo.delete(id);
    reconciliarReservasStock();
    return ok;
  }

  archivarOperacionStock(id, archivado = true, user = null) {
    return this.operacionStockRepo.setArchivado(id, archivado, user);
  }
}

export const defaultOperacionStockService = new OperacionStockService();

export const listOperacionesStock = (...args) => defaultOperacionStockService.listOperacionesStock(...args);
export const getOperacionStockById = (...args) => defaultOperacionStockService.getOperacionStockById(...args);
export const createOperacionStock = (...args) => defaultOperacionStockService.createOperacionStock(...args);
export const updateOperacionStockMeta = (...args) => defaultOperacionStockService.updateOperacionStockMeta(...args);
export const confirmarOperacionStock = (...args) => defaultOperacionStockService.confirmarOperacionStock(...args);
export const agregarLineasOperacion = (...args) => defaultOperacionStockService.agregarLineasOperacion(...args);
export const anularOperacionStock = (...args) => defaultOperacionStockService.anularOperacionStock(...args);
export const deleteOperacionStock = (...args) => defaultOperacionStockService.deleteOperacionStock(...args);
export const archivarOperacionStock = (...args) => defaultOperacionStockService.archivarOperacionStock(...args);

export const congelarSnapshotOperacion = (...args) => defaultOperacionStockService.congelarSnapshotOperacion(...args);
