import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import {
  ESTADOS_OP_STOCK,
  ESTADOS_PEDIDO_VENTA,
  ESTADOS_VENTA,
  REFERENCIAS_TIPO,
  TIPOS_OPERACION_STOCK,
} from '../../../core/stateMachine.js';
import { createOperacionStock, anularOperacionStock, confirmarOperacionStock, deleteOperacionStock, operacionStockRepo } from '../../inventario/services/operacionStockService.js';
import { crearReservaPedido, liberarReservaPedido } from '../../inventario/services/reservaPedidoHelper.js';
import { createVenta } from './ventaService.js';

/**
 * Pedido de venta interno (§41): documento comercial propio (cliente,
 * depósito de reserva, vendedor, etiqueta, líneas) separado de la venta.
 * La reserva física vive en una operación de entrega en borrador por el
 * pendiente de remito; el remito (entrega confirmada) mueve el stock y la
 * facturación genera la venta sin duplicar el movimiento: si la entrega es
 * inmediata el stock sale por la venta; si no, la operación de la venta se
 * anula en el acto y el stock sale después por el remito del pedido.
 */

const pedidoRepo = new BaseRepository({ model: MODELS.pedidos_venta });
const itemRepo = new BaseRepository({ model: MODELS.pedido_venta_items });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });

const round2 = (v) => Number((Number(v) || 0).toFixed(2));

function numeroPedidoVenta() {
  const ultimo = pedidoRepo.query().select('id').orderBy('id', 'DESC').get();
  return `PV-${String(Number(ultimo?.id || 0) + 1).padStart(6, '0')}`;
}

function sanitizarLineas(lineas = []) {
  const out = [];
  for (const l of Array.isArray(lineas) ? lineas : []) {
    const cantidad = Number(l.cantidad || 0);
    if (!(cantidad > 0)) continue;
    out.push({
      producto_id: l.producto_id ? Number(l.producto_id) : null,
      descripcion: String(l.descripcion || '').trim(),
      cantidad,
      cantidad_facturada: 0,
      cantidad_remitida: 0,
      precio_unitario: round2(l.precio_unitario ?? l.precio ?? 0),
      alicuota_iva: Number(l.alicuota_iva ?? 21),
      orden: Number(l.orden || 0) || (out.length + 1) * 10,
    });
  }
  return out;
}

function totalDeLineas(items = []) {
  return round2(items.reduce((acc, it) => {
    const neto = Number(it.cantidad || 0) * Number(it.precio_unitario || 0);
    return acc + neto * (1 + (Number(it.alicuota_iva ?? 21) || 0) / 100);
  }, 0));
}

function conDerivados(pedido, items) {
  const pendienteFacturar = round2(items.reduce((a, it) => a + Math.max(0, Number(it.cantidad || 0) - Number(it.cantidad_facturada || 0)), 0));
  const pendienteRemitir = round2(items.reduce((a, it) => a + Math.max(0, Number(it.cantidad || 0) - Number(it.cantidad_remitida || 0)), 0));
  return {
    ...pedido,
    items,
    pendiente_facturar: pendienteFacturar,
    pendiente_remitir: pendienteRemitir,
    completado: pendienteFacturar === 0 && pendienteRemitir === 0,
  };
}

function itemsDe(pedidoId) {
  return itemRepo.query().where('pedido_venta_id', Number(pedidoId)).orderBy('orden', 'ASC').orderBy('id', 'ASC').all();
}

/** Recrea la reserva física por el pendiente de remito (una sola viva). */
function sincronizarReservaPedido(pedido, items, user = null) {
  liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_VENTA, pedido.id, user);
  let reservaId = null;
  if (pedido.estado === ESTADOS_PEDIDO_VENTA.ABIERTO) {
    const reserva = crearReservaPedido({
      referencia_tipo: REFERENCIAS_TIPO.PEDIDO_VENTA,
      referencia_id: pedido.id,
      ubicacion_origen_id: pedido.ubicacion_stock_id || null,
      contacto_id: pedido.contacto_id,
      fecha: pedido.fecha,
      motivo: `Reserva pedido de venta ${pedido.numero || `#${pedido.id}`}`,
      lineas: items
        .filter((it) => it.producto_id && Number(it.cantidad || 0) - Number(it.cantidad_remitida || 0) > 0)
        .map((it) => ({
          producto_id: it.producto_id,
          descripcion: it.descripcion,
          cantidad: Number(it.cantidad || 0) - Number(it.cantidad_remitida || 0),
        })),
    }, user);
    reservaId = reserva?.id || null;
  }
  pedidoRepo.update(pedido.id, { reserva_operacion_id: reservaId }, user);
  return reservaId;
}

export function crearPedidoVenta(b = {}, user = null) {
  const contactoId = Number(b.contacto_id || b.cliente_id || 0);
  if (!contactoId) throw new Error('Debe seleccionar un cliente para el pedido de venta.');
  if (!contactoRepo.findById(contactoId)) throw new Error('Cliente no encontrado.');
  const lineas = sanitizarLineas(b.lineas || b.items || []);
  if (!lineas.length) throw new Error('El pedido de venta debe tener al menos una línea con cantidad mayor a 0.');
  return pedidoRepo.transaction(() => {
    const id = pedidoRepo.create({
      numero: String(b.numero || '').trim() || numeroPedidoVenta(),
      contacto_id: contactoId,
      fecha: b.fecha || new Date().toISOString().slice(0, 10),
      estado: ESTADOS_PEDIDO_VENTA.ABIERTO,
      vendedor_usuario_id: b.vendedor_usuario_id ? Number(b.vendedor_usuario_id) : null,
      etiqueta: String(b.etiqueta || '').trim(),
      ubicacion_stock_id: b.ubicacion_stock_id ? Number(b.ubicacion_stock_id) : null,
      observaciones: String(b.observaciones || '').trim(),
      total: totalDeLineas(lineas),
    }, user);
    for (const l of lineas) itemRepo.create({ ...l, pedido_venta_id: id }, user);
    const pedido = pedidoRepo.findById(id);
    sincronizarReservaPedido(pedido, itemsDe(id), user);
    return getPedidoVenta(id);
  });
}

export function getPedidoVenta(id) {
  const pedido = pedidoRepo.findById(Number(id));
  if (!pedido) return null;
  return conDerivados(pedido, itemsDe(pedido.id));
}

export function listPedidosVenta({ estado = '', contacto_id = null, q = '' } = {}) {
  const qb = pedidoRepo.query('pv')
    .select('pv.*', 'c.nombre as contacto_nombre')
    .leftJoin('contactos', 'c', 'c.id', 'pv.contacto_id');
  if (estado) qb.where('pv.estado', String(estado));
  if (contacto_id) qb.where('pv.contacto_id', Number(contacto_id));
  const filas = qb.orderBy('pv.id', 'DESC').limit(500).all();
  const needle = String(q || '').trim().toLowerCase();
  return filas
    .map((f) => conDerivados(f, itemsDe(f.id)))
    .filter((f) => !needle
      || String(f.numero || '').toLowerCase().includes(needle)
      || String(f.contacto_nombre || '').toLowerCase().includes(needle)
      || String(f.etiqueta || '').toLowerCase().includes(needle));
}

export function updatePedidoVenta(id, b = {}, user = null) {
  const pedido = pedidoRepo.findById(Number(id));
  if (!pedido) throw new Error('Pedido de venta no encontrado.');
  if (pedido.estado !== ESTADOS_PEDIDO_VENTA.ABIERTO) throw new Error('Solo se puede editar un pedido abierto.');
  return pedidoRepo.transaction(() => {
    const patch = {};
    if (b.etiqueta !== undefined) patch.etiqueta = String(b.etiqueta || '').trim();
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    if (b.ubicacion_stock_id !== undefined) patch.ubicacion_stock_id = b.ubicacion_stock_id ? Number(b.ubicacion_stock_id) : null;
    if (b.vendedor_usuario_id !== undefined) patch.vendedor_usuario_id = b.vendedor_usuario_id ? Number(b.vendedor_usuario_id) : null;
    if (b.fecha !== undefined) patch.fecha = String(b.fecha || '').slice(0, 10);
    if (Object.keys(patch).length) pedidoRepo.update(pedido.id, patch, user);
    if (Array.isArray(b.lineas || b.items)) {
      const actuales = itemsDe(pedido.id);
      if (actuales.some((it) => Number(it.cantidad_facturada || 0) > 0 || Number(it.cantidad_remitida || 0) > 0)) {
        throw new Error('No se pueden reemplazar las líneas: el pedido ya tiene cantidades facturadas o remitidas.');
      }
      const lineas = sanitizarLineas(b.lineas || b.items);
      if (!lineas.length) throw new Error('El pedido de venta debe tener al menos una línea con cantidad mayor a 0.');
      for (const it of actuales) itemRepo.delete(it.id, user);
      for (const l of lineas) itemRepo.create({ ...l, pedido_venta_id: pedido.id }, user);
      pedidoRepo.update(pedido.id, { total: totalDeLineas(lineas) }, user);
    }
    sincronizarReservaPedido(pedidoRepo.findById(pedido.id), itemsDe(pedido.id), user);
    return getPedidoVenta(pedido.id);
  });
}

export function anularPedidoVenta(id, user = null) {
  const pedido = pedidoRepo.findById(Number(id));
  if (!pedido) throw new Error('Pedido de venta no encontrado.');
  if (pedido.estado === ESTADOS_PEDIDO_VENTA.ANULADO) return getPedidoVenta(id);
  liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_VENTA, pedido.id, user);
  pedidoRepo.update(pedido.id, { estado: ESTADOS_PEDIDO_VENTA.ANULADO, reserva_operacion_id: null }, user);
  return getPedidoVenta(id);
}

export function cerrarPedidoVenta(id, user = null) {
  const pedido = pedidoRepo.findById(Number(id));
  if (!pedido) throw new Error('Pedido de venta no encontrado.');
  if (pedido.estado === ESTADOS_PEDIDO_VENTA.ANULADO) throw new Error('Un pedido anulado no se puede cerrar.');
  liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_VENTA, pedido.id, user);
  pedidoRepo.update(pedido.id, { estado: ESTADOS_PEDIDO_VENTA.CERRADO, reserva_operacion_id: null }, user);
  return getPedidoVenta(id);
}

export function reabrirPedidoVenta(id, user = null) {
  const pedido = pedidoRepo.findById(Number(id));
  if (!pedido) throw new Error('Pedido de venta no encontrado.');
  if (pedido.estado === ESTADOS_PEDIDO_VENTA.ANULADO) throw new Error('Un pedido anulado no se puede reabrir.');
  pedidoRepo.update(pedido.id, { estado: ESTADOS_PEDIDO_VENTA.ABIERTO }, user);
  sincronizarReservaPedido(pedidoRepo.findById(pedido.id), itemsDe(pedido.id), user);
  return getPedidoVenta(pedido.id);
}

export function duplicarPedidoVenta(id, user = null) {
  const origen = getPedidoVenta(id);
  if (!origen) throw new Error('Pedido de venta no encontrado.');
  return crearPedidoVenta({
    contacto_id: origen.contacto_id,
    vendedor_usuario_id: origen.vendedor_usuario_id,
    etiqueta: origen.etiqueta,
    ubicacion_stock_id: origen.ubicacion_stock_id,
    observaciones: origen.observaciones,
    lineas: origen.items.map((it) => ({
      producto_id: it.producto_id,
      descripcion: it.descripcion,
      cantidad: it.cantidad,
      precio_unitario: it.precio_unitario,
      alicuota_iva: it.alicuota_iva,
    })),
  }, user);
}

function cantidadesPedidas(b = {}) {
  const mapa = new Map();
  const fuente = Array.isArray(b.cantidades) ? b.cantidades : [];
  for (const c of fuente) {
    const itemId = Number(c.item_id || c.id || 0);
    const cantidad = Number(c.cantidad || 0);
    if (itemId && cantidad > 0) mapa.set(itemId, (mapa.get(itemId) || 0) + cantidad);
  }
  if (b.cantidades && !Array.isArray(b.cantidades) && typeof b.cantidades === 'object') {
    for (const [k, v] of Object.entries(b.cantidades)) {
      const itemId = Number(k);
      const cantidad = Number(v || 0);
      if (itemId && cantidad > 0) mapa.set(itemId, (mapa.get(itemId) || 0) + cantidad);
    }
  }
  return mapa;
}

function pedidoAbierto(id) {
  const pedido = pedidoRepo.findById(Number(id));
  if (!pedido) throw new Error('Pedido de venta no encontrado.');
  if (pedido.estado !== ESTADOS_PEDIDO_VENTA.ABIERTO) {
    throw new Error('El pedido de venta no está abierto: no se le pueden cargar remitos ni facturación.');
  }
  return pedido;
}

function autoCerrarSiCompleto(pedido, items, user = null) {
  const completo = items.every((it) => Number(it.cantidad || 0) - Number(it.cantidad_facturada || 0) <= 0
    && Number(it.cantidad || 0) - Number(it.cantidad_remitida || 0) <= 0);
  if (completo) {
    pedidoRepo.update(pedido.id, { estado: ESTADOS_PEDIDO_VENTA.CERRADO }, user);
    return true;
  }
  return false;
}

/**
 * Remito del pedido (§41): entrega parcial o total confirmada. Mueve el
 * stock físico y recalcula la reserva por el pendiente de remito.
 */
export function generarRemitoPedidoVenta(id, b = {}, user = null) {
  const pedido = pedidoAbierto(id);
  const pedidos = cantidadesPedidas(b);
  if (!pedidos.size) throw new Error('Indicá al menos una línea con cantidad a remitir mayor a 0.');
  const items = itemsDe(pedido.id);
  const porId = new Map(items.map((it) => [Number(it.id), it]));
  const lineasRemito = [];
  for (const [itemId, cantidad] of pedidos) {
    const it = porId.get(itemId);
    if (!it) throw new Error(`La línea #${itemId} no pertenece al pedido.`);
    const pendiente = Number(it.cantidad || 0) - Number(it.cantidad_remitida || 0);
    if (cantidad > pendiente + 0.0001) {
      throw new Error(`La cantidad a remitir de "${it.descripcion}" (${cantidad}) supera el pendiente de entrega (${pendiente}).`);
    }
    if (!it.producto_id) throw new Error(`La línea "${it.descripcion}" no tiene producto: no se puede remitir stock.`);
    lineasRemito.push({ item_id: itemId, producto_id: it.producto_id, descripcion: it.descripcion, cantidad });
  }
  return pedidoRepo.transaction(() => {
    const operacionId = createOperacionStock({
      fecha: b.fecha || undefined,
      tipo: TIPOS_OPERACION_STOCK.ENTREGA,
      estado: ESTADOS_OP_STOCK.CONFIRMADO,
      ubicacion_origen_id: pedido.ubicacion_stock_id || undefined,
      contacto_id: pedido.contacto_id,
      referencia_tipo: REFERENCIAS_TIPO.PEDIDO_VENTA,
      referencia_id: pedido.id,
      motivo: `Remito pedido de venta ${pedido.numero || `#${pedido.id}`}`,
      observaciones: String(b.observaciones || '').trim(),
      lineas: lineasRemito.map((l) => ({ producto_id: l.producto_id, descripcion: l.descripcion, cantidad: l.cantidad })),
    }, user);
    for (const l of lineasRemito) {
      const it = porId.get(l.item_id);
      itemRepo.update(l.item_id, { cantidad_remitida: round2(Number(it.cantidad_remitida || 0) + l.cantidad) }, user);
    }
    const itemsNuevos = itemsDe(pedido.id);
    autoCerrarSiCompleto(pedido, itemsNuevos, user);
    sincronizarReservaPedido(pedidoRepo.findById(pedido.id), itemsNuevos, user);
    return { operacion_id: Number(operacionId), pedido: getPedidoVenta(pedido.id) };
  });
}

/**
 * Facturación del pedido (§41), parcial o total por línea. Sin entrega
 * inmediata la venta se crea confirmada y su operación de stock se anula
 * en el acto (el stock sale por el remito del pedido); con entrega
 * inmediata el stock sale por la venta y suma a lo remitido.
 */
export function generarVentaPedidoVenta(id, b = {}, user = null) {
  const pedido = pedidoAbierto(id);
  const pedidos = cantidadesPedidas(b);
  if (!pedidos.size) throw new Error('Indicá al menos una línea con cantidad a facturar mayor a 0.');
  const items = itemsDe(pedido.id);
  const porId = new Map(items.map((it) => [Number(it.id), it]));
  const lineasVenta = [];
  for (const [itemId, cantidad] of pedidos) {
    const it = porId.get(itemId);
    if (!it) throw new Error(`La línea #${itemId} no pertenece al pedido.`);
    const pendiente = Number(it.cantidad || 0) - Number(it.cantidad_facturada || 0);
    if (cantidad > pendiente + 0.0001) {
      throw new Error(`La cantidad a facturar de "${it.descripcion}" (${cantidad}) supera el pendiente de facturación (${pendiente}).`);
    }
    lineasVenta.push({
      item_id: itemId,
      producto_id: it.producto_id,
      tipo_linea: it.producto_id ? 'producto' : 'servicio',
      descripcion: it.descripcion,
      cantidad,
      udm: 'unidades',
      precio_unitario: it.precio_unitario,
      alicuota_iva: it.alicuota_iva,
    });
  }
  const entregaInmediata = Boolean(b.entrega_inmediata);
  return pedidoRepo.transaction(() => {
    const ventaId = createVenta({
      contacto_id: pedido.contacto_id,
      fecha: b.fecha || undefined,
      caracter: b.caracter || 'interno',
      diario_id: b.diario_id ? Number(b.diario_id) : undefined,
      tipo_comprobante: b.tipo_comprobante || undefined,
      ubicacion_id: pedido.ubicacion_stock_id || undefined,
      estado: ESTADOS_VENTA.CONFIRMADA,
      external_source: 'pedido_venta',
      external_id: `pedido-${pedido.id}`,
      observaciones: `Pedido de venta ${pedido.numero || `#${pedido.id}`}${entregaInmediata ? ' (entrega inmediata)' : ''}`,
      lineas: lineasVenta,
    }, user);
    // La venta confirmada deja su operación de entrega en borrador (reserva):
    // sin entrega inmediata se borra (la reserva del pedido sigue cubriendo
    // el pendiente y el stock saldrá por el remito); con entrega inmediata
    // se confirma y el stock sale por la venta.
    {
      const ops = operacionStockRepo.query()
        .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
        .where('referencia_id', Number(ventaId))
        .all();
      for (const op of ops) {
        try {
          if (entregaInmediata) {
            if (op.estado === ESTADOS_OP_STOCK.BORRADOR) confirmarOperacionStock(op.id, user);
          } else if (op.estado === ESTADOS_OP_STOCK.BORRADOR) {
            deleteOperacionStock(op.id);
          } else if (op.estado === ESTADOS_OP_STOCK.CONFIRMADO) {
            anularOperacionStock(op.id, user);
          }
        } catch { /* la reserva del pedido sigue cubriendo el pendiente */ }
      }
    }
    for (const l of lineasVenta) {
      const it = porId.get(l.item_id);
      const patch = { cantidad_facturada: round2(Number(it.cantidad_facturada || 0) + l.cantidad) };
      if (entregaInmediata && l.producto_id) {
        patch.cantidad_remitida = round2(Number(it.cantidad_remitida || 0) + l.cantidad);
      }
      itemRepo.update(l.item_id, patch, user);
    }
    const itemsNuevos = itemsDe(pedido.id);
    autoCerrarSiCompleto(pedido, itemsNuevos, user);
    sincronizarReservaPedido(pedidoRepo.findById(pedido.id), itemsNuevos, user);
    return { venta_id: Number(ventaId), pedido: getPedidoVenta(pedido.id) };
  });
}

/** Mail del pedido (§41): arma asunto/cuerpo para envío (no envía solo). */
export function armarMailPedidoVenta(id) {
  const pedido = getPedidoVenta(id);
  if (!pedido) throw new Error('Pedido de venta no encontrado.');
  const contacto = contactoRepo.findById(pedido.contacto_id);
  const lineasTxt = pedido.items.map((it) => {
    const subtotal = round2(Number(it.cantidad || 0) * Number(it.precio_unitario || 0));
    return `- ${it.descripcion}: ${it.cantidad} x ${round2(it.precio_unitario || 0)} = ${subtotal}`;
  }).join('\n');
  return {
    para: contacto?.email || '',
    asunto: `Pedido de venta ${pedido.numero || `#${pedido.id}`}`,
    cuerpo: `Hola${contacto?.nombre ? ` ${contacto.nombre}` : ''}:\n\nTe pasamos el detalle de tu pedido ${pedido.numero || `#${pedido.id}`} del ${pedido.fecha}:\n\n${lineasTxt}\n\nTotal: ${round2(pedido.total || 0)}\n\nEstado: ${pedido.estado} · Pendiente de facturar: ${pedido.pendiente_facturar} · Pendiente de entregar: ${pedido.pendiente_remitir}\n${pedido.observaciones ? `\nObservaciones: ${pedido.observaciones}\n` : ''}\nGracias por tu compra.`,
    pedido_id: pedido.id,
  };
}

export class PedidoVentaService {
  constructor(deps = {}) {
    this.pedidoRepo = deps.pedidoRepo || pedidoRepo;
    this.itemRepo = deps.itemRepo || itemRepo;
    this.contactoRepo = deps.contactoRepo || contactoRepo;
  }

  crearPedidoVenta(b = {}, user = null) { return crearPedidoVenta(b, user); }
  getPedidoVenta(id) { return getPedidoVenta(id); }
  listPedidosVenta(opts = {}) { return listPedidosVenta(opts); }
  updatePedidoVenta(id, b = {}, user = null) { return updatePedidoVenta(id, b, user); }
  anularPedidoVenta(id, user = null) { return anularPedidoVenta(id, user); }
  cerrarPedidoVenta(id, user = null) { return cerrarPedidoVenta(id, user); }
  reabrirPedidoVenta(id, user = null) { return reabrirPedidoVenta(id, user); }
  duplicarPedidoVenta(id, user = null) { return duplicarPedidoVenta(id, user); }
  generarRemitoPedidoVenta(id, b = {}, user = null) { return generarRemitoPedidoVenta(id, b, user); }
  generarVentaPedidoVenta(id, b = {}, user = null) { return generarVentaPedidoVenta(id, b, user); }
  armarMailPedidoVenta(id) { return armarMailPedidoVenta(id); }
}

export const defaultPedidoVentaService = new PedidoVentaService();
