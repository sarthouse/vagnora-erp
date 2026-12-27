import { createOperacionStock, deleteOperacionStock, operacionStockRepo } from './operacionStockService.js';
import {
  ESTADOS_OP_STOCK,
  TIPOS_OPERACION_STOCK,
} from '../../../core/stateMachine.js';

/**
 * Reserva de stock al ingresar un pedido (§41): reutiliza la operación de
 * entrega en borrador, que ya descuenta del disponible vía
 * reconciliarReservasStock. La referencia (pedido_woo / pedido_meli /
 * pedido_venta) hace la asunción idempotente: una sola reserva viva por
 * documento. Al facturar/entregar/cancelar se libera con
 * liberarReservaPedido (borra el borrador); la venta/remito que sigue
 * crea su propia operación, así no hay doble descuento.
 */

export function buscarReservaPedido(referenciaTipo, referenciaId) {
  if (!referenciaTipo || !referenciaId) return null;
  return operacionStockRepo.query()
    .where('referencia_tipo', String(referenciaTipo))
    .where('referencia_id', Number(referenciaId))
    .where('tipo', TIPOS_OPERACION_STOCK.ENTREGA)
    .where('estado', ESTADOS_OP_STOCK.BORRADOR)
    .orderBy('id', 'DESC')
    .get() || null;
}

export function crearReservaPedido({ referencia_tipo, referencia_id, ubicacion_origen_id = null, contacto_id = null, fecha = '', motivo = '', lineas = [] } = {}, user = null) {
  const existentes = buscarReservaPedido(referencia_tipo, referencia_id);
  if (existentes) return existentes;
  const stockLines = (lineas || [])
    .filter((l) => Number(l.producto_id || 0) > 0 && Number(l.cantidad || 0) > 0)
    .map((l) => ({
      producto_id: Number(l.producto_id),
      descripcion: String(l.descripcion || ''),
      cantidad: Number(l.cantidad),
      udm: String(l.udm || 'unidades'),
      lote_id: l.lote_id ? Number(l.lote_id) : null,
      lote: String(l.lote || ''),
      fecha_vencimiento: String(l.fecha_vencimiento || ''),
    }));
  if (!stockLines.length) return null;
  try {
    const opId = createOperacionStock({
      fecha: fecha || undefined,
      tipo: TIPOS_OPERACION_STOCK.ENTREGA,
      estado: ESTADOS_OP_STOCK.BORRADOR,
      ubicacion_origen_id: ubicacion_origen_id ? Number(ubicacion_origen_id) : undefined,
      contacto_id: contacto_id ? Number(contacto_id) : null,
      referencia_tipo: String(referencia_tipo),
      referencia_id: Number(referencia_id),
      motivo: String(motivo || 'Reserva de pedido').trim(),
      lineas: stockLines,
    }, user);
    return operacionStockRepo.findById(Number(opId)) || null;
  } catch {
    return null;
  }
}

/** Libera la reserva viva del documento (borra el borrador). Idempotente. */
export function liberarReservaPedido(referenciaTipo, referenciaId, user = null) {
  let liberadas = 0;
  for (let i = 0; i < 10; i++) {
    const viva = buscarReservaPedido(referenciaTipo, referenciaId);
    if (!viva) break;
    try {
      deleteOperacionStock(viva.id, user);
      liberadas += 1;
    } catch {
      break;
    }
  }
  return liberadas;
}
