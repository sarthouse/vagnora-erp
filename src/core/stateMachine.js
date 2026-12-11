import {
  ESTADOS_WOO_PEDIDO,
  ESTADOS_CAJA_SESION,
  ESTADOS_PRINT_JOB,
  ESTADOS_MP_SYNC,
} from '../../public/lib/ssotConstants.js';

export * from '../../public/lib/ssotConstants.js';

/**
 * Máquina de estados declarativa (State Pattern) para documentos del ERP.
 * Centraliza las transiciones válidas (SSOT) y lanza errores 400 claros.
 */
export function createStateMachine(transitions = {}, { label = 'Documento' } = {}) {
  const table = new Map();
  for (const [from, targets] of Object.entries(transitions)) {
    table.set(from, new Set(Array.isArray(targets) ? targets : []));
  }

  const canTransition = (from, to) => {
    const allowed = table.get(from);
    return Boolean(allowed && allowed.has(to));
  };

  const assertTransition = (from, to, { allowSame = false, message = null } = {}) => {
    if (allowSame && from === to) return true;
    if (!canTransition(from, to)) {
      const err = new Error(message || `Transición inválida en ${label}: no se puede pasar de "${from}" a "${to}".`);
      err.status = 400;
      throw err;
    }
    return true;
  };

  const allowedFrom = (from) => Array.from(table.get(from) || []);

  return { canTransition, assertTransition, allowedFrom };
}

export const WOO_PEDIDO_SM = createStateMachine({
  [ESTADOS_WOO_PEDIDO.PENDING]: [ESTADOS_WOO_PEDIDO.PROCESSING, ESTADOS_WOO_PEDIDO.ON_HOLD, ESTADOS_WOO_PEDIDO.COMPLETED, ESTADOS_WOO_PEDIDO.CANCELLED, ESTADOS_WOO_PEDIDO.FAILED],
  [ESTADOS_WOO_PEDIDO.ON_HOLD]: [ESTADOS_WOO_PEDIDO.PROCESSING, ESTADOS_WOO_PEDIDO.COMPLETED, ESTADOS_WOO_PEDIDO.CANCELLED, ESTADOS_WOO_PEDIDO.FAILED],
  [ESTADOS_WOO_PEDIDO.PROCESSING]: [ESTADOS_WOO_PEDIDO.COMPLETED, ESTADOS_WOO_PEDIDO.ON_HOLD, ESTADOS_WOO_PEDIDO.CANCELLED, ESTADOS_WOO_PEDIDO.REFUNDED],
  [ESTADOS_WOO_PEDIDO.COMPLETED]: [ESTADOS_WOO_PEDIDO.REFUNDED, ESTADOS_WOO_PEDIDO.PROCESSING],
  [ESTADOS_WOO_PEDIDO.FAILED]: [ESTADOS_WOO_PEDIDO.PENDING, ESTADOS_WOO_PEDIDO.PROCESSING, ESTADOS_WOO_PEDIDO.CANCELLED],
  [ESTADOS_WOO_PEDIDO.CANCELLED]: [ESTADOS_WOO_PEDIDO.PENDING, ESTADOS_WOO_PEDIDO.TRASH],
  [ESTADOS_WOO_PEDIDO.REFUNDED]: [],
  [ESTADOS_WOO_PEDIDO.TRASH]: [],
}, { label: 'Pedido WooCommerce' });

export const CAJA_SESION_SM = createStateMachine({
  [ESTADOS_CAJA_SESION.ABIERTA]: [ESTADOS_CAJA_SESION.CERRADA],
  [ESTADOS_CAJA_SESION.CERRADA]: [],
}, { label: 'Sesión de Caja POS' });

export const MP_SYNC_SM = createStateMachine({
  [ESTADOS_MP_SYNC.PENDIENTE]: [ESTADOS_MP_SYNC.SINCRONIZADO, ESTADOS_MP_SYNC.ERROR],
  [ESTADOS_MP_SYNC.SINCRONIZADO]: [ESTADOS_MP_SYNC.PENDIENTE, ESTADOS_MP_SYNC.ERROR],
  [ESTADOS_MP_SYNC.ERROR]: [ESTADOS_MP_SYNC.PENDIENTE, ESTADOS_MP_SYNC.SINCRONIZADO],
}, { label: 'Sincronización Mercado Pago' });

export const PRINT_JOB_SM = createStateMachine({
  [ESTADOS_PRINT_JOB.PENDIENTE]: [ESTADOS_PRINT_JOB.IMPRIMIENDO, ESTADOS_PRINT_JOB.CANCELADO, ESTADOS_PRINT_JOB.ERROR],
  [ESTADOS_PRINT_JOB.IMPRIMIENDO]: [ESTADOS_PRINT_JOB.COMPLETADO, ESTADOS_PRINT_JOB.ERROR, ESTADOS_PRINT_JOB.CANCELADO],
  [ESTADOS_PRINT_JOB.ERROR]: [ESTADOS_PRINT_JOB.PENDIENTE, ESTADOS_PRINT_JOB.CANCELADO],
  [ESTADOS_PRINT_JOB.COMPLETADO]: [],
  [ESTADOS_PRINT_JOB.CANCELADO]: [],
}, { label: 'Trabajo de Impresión (Spool)' });
