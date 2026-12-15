import { esc, fmtMoney } from '../../lib/format.js';

export const IVA_RATES = [
  { value: 21, label: '21%' },
  { value: 10.5, label: '10.5%' },
  { value: 27, label: '27%' },
  { value: 0, label: '0% / Exento' },
];

export function getIvaRatesFromConfig(impuestosConfig = []) {
  const fromCfg = (impuestosConfig || [])
    .filter(ic => ic.tipo === 'iva')
    .map(ic => ({ value: Number(ic.alicuota_defecto || 0), label: ic.nombre || `${Number(ic.alicuota_defecto || 0)}%` }));
  return fromCfg.length > 0 ? fromCfg : IVA_RATES;
}

export function calcDocumentTotals(lineas = [], impuestos = [], caracter = 'fiscal', tipoComprobante = 'FA-A') {
  const noIva = caracter === 'interno' || tipoComprobante === 'FA-C';
  let neto = 0;
  let ivaTotal = 0;
  const ivaByRate = new Map();

  for (const l of lineas) {
    const sub = Number(l.subtotal) || 0;
    const rate = noIva ? 0 : Math.max(0, Number(l.alicuota_iva ?? 21));
    const iva = Number((sub * rate / 100).toFixed(2));
    neto += sub;
    ivaTotal += iva;
    if (rate > 0 || !noIva) {
      const prev = ivaByRate.get(rate) || { rate, base: 0, monto: 0 };
      prev.base = Number((prev.base + sub).toFixed(2));
      prev.monto = Number((prev.monto + iva).toFixed(2));
      ivaByRate.set(rate, prev);
    }
  }

  neto = Number(neto.toFixed(2));
  ivaTotal = Number(ivaTotal.toFixed(2));

  let otrosImpuestos = 0;
  for (const imp of impuestos) {
    const monto = Number(imp.monto) || 0;
    otrosImpuestos += imp.tipo === 'retencion' ? -monto : monto;
  }
  otrosImpuestos = Number(otrosImpuestos.toFixed(2));
  const total = Number((neto + ivaTotal + otrosImpuestos).toFixed(2));

  return {
    neto,
    ivaTotal,
    ivaDesglose: Array.from(ivaByRate.values()).sort((a, b) => b.rate - a.rate),
    otrosImpuestos,
    total,
    noIva,
  };
}

export function renderTaxFooterHtml(totals, impuestos = [], colspan = 5) {
  const ivaRows = totals.noIva
    ? `<tr><td colspan="${colspan}" class="muted">IVA (Comprobante sin discriminación)</td><td class="num">${fmtMoney(0)}</td><td></td></tr>`
    : totals.ivaDesglose.map(d => `
        <tr>
          <td colspan="${colspan}" class="muted">IVA ${d.rate}% (Base ${fmtMoney(d.base)})</td>
          <td class="num">${fmtMoney(d.monto)}</td>
          <td></td>
        </tr>
      `).join('');

  const impRows = impuestos.map(imp => `
    <tr>
      <td colspan="${colspan}" class="muted">${esc(imp.nombre)} (${imp.alicuota || 0}%)</td>
      <td class="num">${imp.tipo === 'retencion' ? '-' : ''}${fmtMoney(imp.monto)}</td>
      <td></td>
    </tr>
  `).join('');

  return `
    <tr><td colspan="${colspan}" class="muted">Neto</td><td class="num">${fmtMoney(totals.neto)}</td><td></td></tr>
    ${ivaRows}
    ${impRows}
    <tr><td colspan="${colspan}"><strong>Total</strong></td><td class="num"><strong>${fmtMoney(totals.total)}</strong></td><td></td></tr>
  `;
}

export function parseImpuestosIds(raw) {
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch { /* ignore */ }
  }
  return [...new Set(arr.map(Number).filter(n => Number.isInteger(n) && n > 0))];
}

export function calcLineNet(l) {
  const qty = Math.max(0, Number(l.cantidad || 0));
  const pu = Math.max(0, Number(l.precio_unitario || 0));
  const dto = Math.max(0, Math.min(100, Number(l.descuento_pct || 0)));
  return qty * pu * (1 - dto / 100);
}

export function computeMultiTaxDocTotals(lineas = [], impMap = new Map(), { extraImpuestos = [], noIva = false, calcMargen = false, prodMap = null } = {}) {
  let subtotalNeto = 0;
  const taxBreakdown = new Map();
  let totalImpuestos = 0;
  let totalCosto = 0;

  for (const l of lineas) {
    const gross = l.subtotal !== undefined && l.precio_unitario === undefined
      ? Number(l.subtotal || 0)
      : calcLineNet(l);
    let net = gross;

    if (calcMargen && prodMap && l.producto_id) {
      const p = prodMap.get(String(l.producto_id));
      totalCosto += Math.max(0, Number(l.cantidad || 0)) * Number(p?.costo || 0);
    }

    if (!noIva) {
      const impIds = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
      const chips = impIds.map(id => impMap.get(id)).filter(Boolean);
      const ivaChips = chips.filter(imp => imp.tipo === 'iva');
      const rateIva = ivaChips.reduce((s, imp) => s + Math.max(0, Number(imp.alicuota_defecto ?? imp.alicuota ?? 0)), 0);
      if (ivaChips.length) {
        const inclIva = ivaChips.some(imp => Number(imp.incluido_en_precio) === 1);
        const montoIva = inclIva && rateIva > 0 ? (gross * rateIva) / (100 + rateIva) : (gross * rateIva) / 100;
        for (const imp of ivaChips) {
          const ali = Number(imp.alicuota_defecto ?? imp.alicuota ?? 0);
          const montoChip = rateIva > 0 ? (montoIva * ali) / rateIva : 0;
          totalImpuestos += montoChip;
          const label = imp.nombre || `IVA ${ali}%`;
          taxBreakdown.set(label, (taxBreakdown.get(label) || 0) + montoChip);
        }
        if (inclIva) net -= montoIva;
      }
      for (const imp of chips) {
        if (imp.tipo === 'iva') continue;
        const ali = Number(imp.alicuota_defecto ?? imp.alicuota ?? 0);
        const incluido = imp.tipo !== 'retencion' && Number(imp.incluido_en_precio) === 1;
        const monto = incluido ? (net * ali) / (100 + ali) : (net * ali) / 100;
        const signed = imp.tipo === 'retencion' ? -monto : monto;
        totalImpuestos += signed;
        const label = imp.nombre || `Impuesto ${ali}%`;
        taxBreakdown.set(label, (taxBreakdown.get(label) || 0) + signed);
        if (incluido) net -= monto;
      }
    }

    subtotalNeto += net;
  }

  for (const imp of extraImpuestos || []) {
    const monto = Number(imp.monto || 0);
    if (!monto) continue;
    const signed = imp.tipo === 'retencion' ? -monto : monto;
    totalImpuestos += signed;
    const label = `${imp.nombre || 'Impuesto'}${imp.alicuota ? ` (${imp.alicuota}%)` : ''}`;
    taxBreakdown.set(label, (taxBreakdown.get(label) || 0) + signed);
  }

  const totalGeneral = subtotalNeto + totalImpuestos;
  const margenMonto = calcMargen ? subtotalNeto - totalCosto : null;
  const margenPct = calcMargen && subtotalNeto > 0 ? (margenMonto / subtotalNeto) * 100 : (calcMargen ? 0 : null);

  return {
    subtotalNeto: Number(subtotalNeto.toFixed(2)),
    totalImpuestos: Number(totalImpuestos.toFixed(2)),
    totalGeneral: Number(totalGeneral.toFixed(2)),
    taxRows: Array.from(taxBreakdown.entries()).map(([label, amount]) => ({ label, amount: Number(amount.toFixed(2)) })),
    margenMonto: margenMonto !== null ? Number(margenMonto.toFixed(2)) : null,
    margenPct: margenPct !== null ? Number(margenPct.toFixed(1)) : null,
  };
}

export function renderDocTotalsBlock(totals) {
  return `
    <div class="ve-doc-totals-wrap">
      <div class="ve-doc-totals">
        <div class="ve-doc-totals-row">
          <span>Subtotal Neto:</span>
          <strong>${fmtMoney(totals.subtotalNeto)}</strong>
        </div>
        ${(totals.taxRows || []).map(tr => `
          <div class="ve-doc-totals-row">
            <span>${esc(tr.label)}:</span>
            <span>${fmtMoney(tr.amount)}</span>
          </div>
        `).join('')}
        <div class="ve-doc-totals-row ve-doc-totals-total">
          <span>Total:</span>
          <span>${fmtMoney(totals.totalGeneral)}</span>
        </div>
        ${totals.margenMonto !== null && totals.margenMonto !== undefined ? `
          <div class="ve-doc-totals-row ve-doc-totals-margin">
            <span>Margen:</span>
            <span>${fmtMoney(totals.margenMonto)} (${Number(totals.margenPct || 0)}%)</span>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}
