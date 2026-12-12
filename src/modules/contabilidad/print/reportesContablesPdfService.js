import { createReportContext, fmtMoneyAr } from '../../../core/print/reportLayout.js';
import { ReciboTesoreriaPdf } from '../../../core/print/basePrintDocument.js';
import { fmtDateAr } from '../../../core/print/pdfBuilder.js';

const round2 = (v) => Number(Number(v || 0).toFixed(2));

function subtitlePeriodo(filtros = {}) {
  const partes = [];
  if (filtros.desde) partes.push(`Desde ${fmtDateAr(filtros.desde)}`);
  if (filtros.hasta) partes.push(`Hasta ${fmtDateAr(filtros.hasta)}`);
  return partes.join(' · ');
}

function colsPorFracciones(ctx, fracciones) {
  return fracciones.map(f => Math.floor(ctx.w * f));
}

function drawTableRows(ctx, cols, rows, renderRow) {
  ctx.drawTableHeaders(cols);
  const xs = [];
  let cx = ctx.m + 3;
  for (const c of cols) {
    xs.push(cx);
    cx += c.w;
  }
  for (const r of rows) {
    ctx.ensureSpace(6, () => ctx.drawTableHeaders(cols));
    renderRow(r, ctx.y, xs);
    ctx.y += 5.2;
  }
}

function cellText(doc, text, x, y, colW, { align = 'left', bold = false, size = 7.5 } = {}) {
  if (align === 'right') {
    doc.text(String(text ?? ''), x + colW - 3, y, { size, bold, align: 'right' });
  } else {
    doc.text(String(text ?? ''), x + 1, y, { size, bold });
  }
}

/**
 * Balance de Sumas y Saldos.
 * Payload: { items: [{codigo, nombre, tipo, total_debe, total_haber, saldo?}], filtros: {desde, hasta} }
 */
function buildBalancePdf(payload = {}, emp = {}) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const ctx = createReportContext('BALANCE DE SUMAS Y SALDOS', emp, { subtitle: subtitlePeriodo(payload.filtros || {}) });
  const { doc } = ctx;
  const cols = colsPorFracciones(ctx, [0.11, 0.34, 0.13, 0.14, 0.14, 0.14]).map((w, i) => ({
    w,
    align: i >= 3 ? 'right' : 'left',
    label: ['Código', 'Cuenta', 'Tipo', 'Suma Debe', 'Suma Haber', 'Saldo'][i],
  }));

  let totDebe = 0;
  let totHaber = 0;
  drawTableRows(ctx, cols, items, (r, y, xs) => {
    const debe = Number(r.total_debe || 0);
    const haber = Number(r.total_haber || 0);
    totDebe += debe;
    totHaber += haber;
    const saldo = r.saldo !== undefined && r.saldo !== null ? Number(r.saldo) : debe - haber;
    cellText(doc, r.codigo || '-', xs[0], y, cols[0].w);
    cellText(doc, r.nombre || '-', xs[1], y, cols[1].w);
    cellText(doc, r.tipo || '-', xs[2], y, cols[2].w);
    cellText(doc, fmtMoneyAr(debe), xs[3], y, cols[3].w, { align: 'right' });
    cellText(doc, fmtMoneyAr(haber), xs[4], y, cols[4].w, { align: 'right' });
    cellText(doc, fmtMoneyAr(saldo), xs[5], y, cols[5].w, { align: 'right', bold: true });
  });

  ctx.y += 2;
  doc.line(ctx.m, ctx.y, ctx.m + ctx.w, ctx.y, { color: ctx.borderCol, lineWidth: 0.6 });
  ctx.y += 4;
  doc.text(`Totales: Debe ${fmtMoneyAr(totDebe)} · Haber ${fmtMoneyAr(totHaber)} · Diferencia ${fmtMoneyAr(totDebe - totHaber)}`, ctx.m + ctx.w - 3, ctx.y, { size: 8, bold: true, align: 'right' });
  return ctx.finish();
}

/**
 * Libro Mayor de una cuenta.
 * Payload: { cuenta: {codigo, nombre}, movimientos: [{fecha, asiento_numero|asiento_id, concepto|diario_codigo|tipo_origen, debe, haber, saldo_acumulado}], filtros }
 */
function buildLibroMayorPdf(payload = {}, emp = {}) {
  const movimientos = Array.isArray(payload.movimientos) ? payload.movimientos : [];
  const cuenta = payload.cuenta || {};
  const tituloCuenta = cuenta.codigo || cuenta.nombre
    ? `${cuenta.codigo || ''} — ${cuenta.nombre || ''}`.trim()
    : 'Cuenta contable';
  const ctx = createReportContext('LIBRO MAYOR', emp, { subtitle: `${tituloCuenta}${subtitlePeriodo(payload.filtros || {}) ? ` · ${subtitlePeriodo(payload.filtros || {})}` : ''}` });
  const { doc } = ctx;
  const cols = colsPorFracciones(ctx, [0.11, 0.14, 0.38, 0.13, 0.13, 0.13]).map((w, i) => ({
    w,
    align: i >= 3 ? 'right' : 'left',
    label: ['Fecha', 'Asiento', 'Concepto', 'Debe', 'Haber', 'Saldo acum.'][i],
  }));

  drawTableRows(ctx, cols, movimientos, (r, y, xs) => {
    cellText(doc, fmtDateAr(r.fecha) || r.fecha || '-', xs[0], y, cols[0].w);
    cellText(doc, r.asiento_numero || `#${r.asiento_id || '-'}`, xs[1], y, cols[1].w);
    cellText(doc, r.concepto || r.diario_codigo || r.tipo_origen || '-', xs[2], y, cols[2].w);
    cellText(doc, Number(r.debe) > 0 ? fmtMoneyAr(r.debe) : '-', xs[3], y, cols[3].w, { align: 'right' });
    cellText(doc, Number(r.haber) > 0 ? fmtMoneyAr(r.haber) : '-', xs[4], y, cols[4].w, { align: 'right' });
    cellText(doc, fmtMoneyAr(r.saldo_acumulado ?? r.saldo ?? 0), xs[5], y, cols[5].w, { align: 'right', bold: true });
  });

  if (payload.total_debe !== undefined || payload.total_haber !== undefined || payload.saldo_final !== undefined) {
    ctx.y += 2;
    doc.line(ctx.m, ctx.y, ctx.m + ctx.w, ctx.y, { color: ctx.borderCol, lineWidth: 0.6 });
    ctx.y += 4;
    doc.text(
      `Totales — Debe ${fmtMoneyAr(payload.total_debe || 0)} · Haber ${fmtMoneyAr(payload.total_haber || 0)} · Saldo final ${fmtMoneyAr(payload.saldo_final || 0)}`,
      ctx.m + ctx.w - 3, ctx.y, { size: 8, bold: true, align: 'right' },
    );
  }
  return ctx.finish();
}

/**
 * Estado de Resultados (ingresos, costos y gastos, resultado neto).
 * Payload: { ingresos: [{codigo, nombre, importe}], egresos: [...], total_ingresos, total_egresos, resultado_neto, filtros }
 */
function buildEstadoResultadosPdf(payload = {}, emp = {}) {
  const ctx = createReportContext('ESTADO DE RESULTADOS', emp, { subtitle: subtitlePeriodo(payload.filtros || {}) });
  const { doc } = ctx;
  const cols = colsPorFracciones(ctx, [0.75, 0.25]).map((w, i) => ({
    w,
    align: i === 1 ? 'right' : 'left',
    label: ['Cuenta', 'Importe'][i],
  }));

  const drawSection = (titulo, rows, total) => {
    ctx.ensureSpace(12);
    doc.rect(ctx.m, ctx.y, ctx.w, 6.5, { fill: ctx.fillHeader, stroke: ctx.borderCol, lineWidth: 0.55 });
    doc.text(titulo, ctx.m + 3, ctx.y + 1.8, { size: 8, bold: true });
    ctx.y += 8;
    drawTableRows(ctx, cols, rows || [], (r, y, xs) => {
      cellText(doc, `${r.codigo || ''} ${r.nombre || ''}`.trim() || '-', xs[0], y, cols[0].w);
      cellText(doc, fmtMoneyAr(r.importe || 0), xs[1], y, cols[1].w, { align: 'right' });
    });
    ctx.y += 1;
    doc.text(`Total ${titulo.toLowerCase()}:`, ctx.m + ctx.w - cols[1].w - 40, ctx.y, { size: 8, bold: true, align: 'right' });
    doc.text(fmtMoneyAr(total || 0), ctx.m + ctx.w - 3, ctx.y, { size: 8, bold: true, align: 'right' });
    ctx.y += 7;
  };

  drawSection('INGRESOS', payload.ingresos, payload.total_ingresos);
  drawSection('COSTOS Y GASTOS', payload.egresos, payload.total_egresos);

  ctx.y += 2;
  doc.line(ctx.m, ctx.y, ctx.m + ctx.w, ctx.y, { color: ctx.borderCol, lineWidth: 0.8 });
  ctx.y += 4.5;
  doc.text('RESULTADO NETO DEL PERÍODO:', ctx.m + ctx.w - cols[1].w - 40, ctx.y, { size: 9, bold: true, align: 'right' });
  doc.text(fmtMoneyAr(payload.resultado_neto || 0), ctx.m + ctx.w - 3, ctx.y, { size: 9, bold: true, align: 'right' });
  return ctx.finish();
}

export class InformesContablesPdfService extends ReciboTesoreriaPdf {
  constructor(deps = {}) {
    super(deps);
  }

  generateBalancePdf(payload = {}, emp = {}) {
    return buildBalancePdf(payload, emp);
  }

  generateLibroMayorPdf(payload = {}, emp = {}) {
    return buildLibroMayorPdf(payload, emp);
  }

  generateEstadoResultadosPdf(payload = {}, emp = {}) {
    return buildEstadoResultadosPdf(payload, emp);
  }
}

export const defaultInformesContablesPdfService = new InformesContablesPdfService();

export function generateBalancePdf(payload = {}, emp = {}) {
  return defaultInformesContablesPdfService.generateBalancePdf(payload, emp);
}

export function generateLibroMayorPdf(payload = {}, emp = {}) {
  return defaultInformesContablesPdfService.generateLibroMayorPdf(payload, emp);
}

export function generateEstadoResultadosPdf(payload = {}, emp = {}) {
  return defaultInformesContablesPdfService.generateEstadoResultadosPdf(payload, emp);
}
