/**
 * Totales POS puros y compartidos (frontend + backend): recargos o
 * bonificaciones por medio de pago y redondeo del vuelto en efectivo.
 * Sin dependencias de DOM ni de servidor: testeable en node.
 */

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** Normaliza un medio de pago para comparar claves de configuración. */
export function normalizarMetodoPago(metodo) {
  return String(metodo || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Parsea la configuración de recargos (JSON u objeto) a un mapa
 * metodo-normalizado -> porcentaje (positivo recargo, negativo bonificación).
 */
export function parsearRecargosPos(valor) {
  let obj = {};
  if (valor && typeof valor === 'object' && !Array.isArray(valor)) obj = valor;
  else if (typeof valor === 'string' && valor.trim()) {
    try { const parsed = JSON.parse(valor); if (parsed && typeof parsed === 'object') obj = parsed; } catch { obj = {}; }
  }
  const salida = {};
  for (const [clave, pct] of Object.entries(obj)) {
    const n = Number(pct);
    if (!Number.isFinite(n)) continue;
    salida[normalizarMetodoPago(clave)] = Math.max(-50, Math.min(100, n));
  }
  return salida;
}

/**
 * Calcula el desglose de una venta POS.
 * Los montos de `pagos` se interpretan como lo que el cliente paga por cada
 * medio (ya incluyen su recargo/bonificación); el recargo embebido de cada
 * pago es monto * pct / (100 + pct).
 */
export function calcularTotalesPos({ subtotal = 0, pagos = [], recargos = {}, redondeoVuelto = 0, montoRecibido = null } = {}) {
  const mapa = parsearRecargosPos(recargos);
  const base = round2(subtotal);
  const filasPagos = (Array.isArray(pagos) ? pagos : [])
    .map((p) => ({ metodo: String(p?.metodo || 'Efectivo'), monto: round2(p?.monto || 0) }))
    .filter((p) => p.monto > 0);

  // Sin pagos informados: se asume un único pago en efectivo por el subtotal.
  const filas = filasPagos.length ? filasPagos : (base > 0 ? [{ metodo: 'Efectivo', monto: base }] : []);

  const detalle = filas.map((p) => {
    const pct = Number(mapa[normalizarMetodoPago(p.metodo)] ?? 0) || 0;
    const recargo = pct === 0 ? 0 : round2((p.monto * pct) / (100 + pct));
    return { metodo: p.metodo, monto: p.monto, recargo_pct: pct, recargo_monto: recargo };
  });
  const recargoTotal = round2(detalle.reduce((s, d) => s + d.recargo_monto, 0));
  const totalPagos = round2(filas.reduce((s, p) => s + p.monto, 0));
  const totalFinal = round2(base + recargoTotal);
  const saldoPendiente = round2(totalFinal - totalPagos);

  const paso = Math.max(0, Number(redondeoVuelto) || 0);
  const recibido = montoRecibido === null || montoRecibido === undefined || montoRecibido === ''
    ? null
    : round2(montoRecibido);
  const vueltoCrudo = recibido === null ? 0 : Math.max(0, round2(recibido - totalFinal));
  const vueltoRedondeado = paso > 0 ? Math.floor(vueltoCrudo / paso) * paso : vueltoCrudo;
  const diferenciaRedondeo = round2(vueltoCrudo - vueltoRedondeado);

  return {
    subtotal: base,
    detalle,
    recargo_total: recargoTotal,
    total_pagos: totalPagos,
    total_final: totalFinal,
    saldo_pendiente: saldoPendiente,
    vuelto: round2(vueltoCrudo),
    vuelto_redondeado: round2(vueltoRedondeado),
    redondeo_diferencia: diferenciaRedondeo,
    paso_redondeo: paso,
  };
}
