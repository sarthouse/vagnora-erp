import { fmtDateAr } from '../../../core/print/pdfBuilder.js';

/**
 * Fase 7 (§12): reportes contables como spec declarativo.
 * Sin snapshot: son consultas vivas por período/cuenta, generadas al imprimir.
 */

function lineaPeriodo(filtros = {}) {
  const partes = [];
  if (filtros.desde) partes.push(`Desde ${fmtDateAr(filtros.desde)}`);
  if (filtros.hasta) partes.push(`Hasta ${fmtDateAr(filtros.hasta)}`);
  return partes.join(' · ');
}

export function specBalance(detalle = {}, emp = {}) {
  const items = detalle.items || [];
  const totDebe = items.reduce((s, r) => s + Number(r.total_debe || 0), 0);
  const totHaber = items.reduce((s, r) => s + Number(r.total_haber || 0), 0);
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'BALANCE DE SUMAS Y SALDOS' },
    contraparte: null,
    bloques: [
      ...(lineaPeriodo(detalle.filtros) ? [{ tipo: 'texto', texto: lineaPeriodo(detalle.filtros) }] : []),
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'codigo', label: 'Código', ancho: 20 },
          { clave: 'nombre', label: 'Cuenta', ancho: 62 },
          { clave: 'tipo', label: 'Tipo', ancho: 22 },
          { clave: 'total_debe', label: 'Suma Debe', ancho: 28, align: 'right', formato: 'money', total: true },
          { clave: 'total_haber', label: 'Suma Haber', ancho: 28, align: 'right', formato: 'money', total: true },
          { clave: '_saldo', label: 'Saldo', ancho: 28, align: 'right', formato: 'money' },
        ],
        filas: items.map(r => ({
          ...r,
          tipo: { activo: 'Activo', pasivo: 'Pasivo', patrimonio: 'Patrimonio', ingreso: 'Ingreso', egreso: 'Egreso' }[String(r.tipo || '').toLowerCase()] || 'Otra',
          _saldo: r.saldo !== undefined && r.saldo !== null ? Number(r.saldo) : Number(r.total_debe || 0) - Number(r.total_haber || 0),
        })),
      },
      {
        tipo: 'totales',
        lineas: [
          { label: 'Suma Debe:', monto: totDebe },
          { label: 'Suma Haber:', monto: totHaber },
        ],
        total: { label: 'DIFERENCIA:', monto: totDebe - totHaber },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

export function specLibroMayor(detalle = {}, emp = {}) {
  const cuenta = detalle.cuenta || {};
  const tituloCuenta = cuenta.codigo || cuenta.nombre
    ? `${cuenta.codigo || ''} — ${cuenta.nombre || ''}`.trim()
    : 'Cuenta contable';
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'LIBRO MAYOR' },
    contraparte: {
      rotulo: 'Cuenta:',
      nombre: tituloCuenta,
      datos: lineaPeriodo(detalle.filtros),
    },
    bloques: [
      {
        tipo: 'tabla',
        columnas: [
          { clave: '_fecha', label: 'Fecha', ancho: 24 },
          { clave: '_asiento', label: 'Asiento', ancho: 28 },
          { clave: '_concepto', label: 'Concepto', ancho: 74 },
          { clave: 'debe', label: 'Debe', ancho: 28, align: 'right', formato: 'money', total: true },
          { clave: 'haber', label: 'Haber', ancho: 28, align: 'right', formato: 'money', total: true },
          { clave: '_saldo', label: 'Saldo acum.', ancho: 30, align: 'right', formato: 'money' },
        ],
        filas: (detalle.movimientos || []).map(r => ({
          ...r,
          _fecha: fmtDateAr(r.fecha) || r.fecha || '-',
          _asiento: r.asiento_numero || `#${r.asiento_id || '-'}`,
          _concepto: r.concepto || r.diario_codigo || r.tipo_origen || '-',
          _saldo: Number(r.saldo_acumulado ?? r.saldo ?? 0),
        })),
      },
      {
        tipo: 'totales',
        lineas: [
          { label: 'Debe:', monto: Number(detalle.total_debe || 0) },
          { label: 'Haber:', monto: Number(detalle.total_haber || 0) },
        ],
        total: { label: 'SALDO FINAL:', monto: Number(detalle.saldo_final || 0) },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

export function specEstadoResultados(detalle = {}, emp = {}) {
  const tablaSeccion = (titulo, filas) => ({
    tipo: 'tabla',
    titulo,
    columnas: [
      { clave: '_cuenta', label: 'Cuenta', ancho: 140 },
      { clave: 'importe', label: 'Importe', ancho: 42, align: 'right', formato: 'money', total: true },
    ],
    filas: (filas || []).map(r => ({ ...r, _cuenta: `${r.codigo || ''} ${r.nombre || ''}`.trim() || '-' })),
  });

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'ESTADO DE RESULTADOS' },
    contraparte: null,
    bloques: [
      ...(lineaPeriodo(detalle.filtros) ? [{ tipo: 'texto', texto: lineaPeriodo(detalle.filtros) }] : []),
      tablaSeccion('INGRESOS', detalle.ingresos),
      tablaSeccion('COSTOS Y GASTOS', detalle.egresos),
      {
        tipo: 'totales',
        lineas: [
          { label: 'Total ingresos:', monto: Number(detalle.total_ingresos || 0) },
          { label: 'Total costos y gastos:', monto: Number(detalle.total_egresos || 0) },
        ],
        total: { label: 'RESULTADO NETO DEL PERÍODO:', monto: Number(detalle.resultado_neto || 0) },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}
