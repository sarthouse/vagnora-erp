import { fmtDateAr, fmtNumAr, wrapTextMm } from '../../../core/print/pdfBuilder.js';
import { DocumentoLogisticoPdf } from '../../../core/print/basePrintDocument.js';
import { splitComprobanteNumero } from '../../inventario/print/remitoPdfService.js';
import { fmtMoneyAr, codigoDocumentoUnico } from '../../../core/print/printLayout.js';
import { drawCode128 } from '../../../core/print/code128.js';

/**
 * Comprobante de compra imprimible desde lo registrado en el ERP (independiente
 * del archivo del proveedor): proveedor, comprobante, ítems, totales y barcode
 * único y buscable (CUIT del proveedor + PV + número + fecha) para escaneo global.
 * Payload esperado: { compra: {...}, lineas: [...] }
 */
export class CompraPdfService extends DocumentoLogisticoPdf {
  constructor(deps = {}) {
    super(deps);
  }

  buildDocument(doc, data = {}, emp = {}) {
    const { fmt, copies } = this.resolveCopiesAndFormat(
      { formato: data.formato, copias: data.copias },
      { print_formato_comprobante: emp.print_formato, print_copias_defecto: emp.print_copias },
      ['A4', 'A5'],
    );
    for (const copyLabel of copies) {
      this.renderSheet(doc, data, emp, copyLabel, fmt);
    }
    const spec = this.themeProvider.getPageSpec(fmt);
    this.stampFooter(doc, emp, { margin: spec.margin });
  }

  renderSheet(doc, data, emp, copyLabel, fmt) {
    const compra = data.compra || {};
    const lineas = Array.isArray(data.lineas) ? data.lineas : [];
    let ctx = this.createPageContext(doc, emp, fmt);
    let { m, w, yBottom, borderCol, mutedCol, fillHeader, baseSz } = ctx;
    const { ptoVta, cbteNro } = splitComprobanteNumero(compra.numero || '');
    const tipoRaw = String(compra.tipo_comprobante || '').toUpperCase();
    const letraRaw = tipoRaw.split('-').pop()?.slice(0, 1).toUpperCase() || '';
    const esNc = tipoRaw.startsWith('NC');
    const esNd = tipoRaw.startsWith('ND');
    const esFiscalOficial = Boolean(compra.cae) && ['A', 'B', 'C', 'M'].includes(letraRaw);
    const letra = esFiscalOficial ? letraRaw : 'X';
    const codAfip = esFiscalOficial
      ? `COD. ${{ A: esNc ? '003' : esNd ? '002' : '001', B: esNc ? '008' : esNd ? '007' : '006', C: esNc ? '013' : esNd ? '012' : '011', M: esNc ? '053' : esNd ? '052' : '051' }[letraRaw]}`
      : 'COD. 099';

    const { curY } = this.drawFiscalHeader(doc, ctx, emp, {
      copyLabel,
      letra,
      codAfip,
      subLetra: esFiscalOficial ? 'COMPROBANTE FISCAL' : 'DOCUMENTO NO VÁLIDO COMO FACTURA',
      titulo: 'COMPROBANTE DE COMPRA',
      ptoVta,
      cbteNro,
      fecha: compra.fecha,
    });
    let y = curY + 4;

    const provNombre = compra.proveedor_nombre || compra.contacto_nombre || '-';
    doc.text(`Proveedor: ${provNombre}`, m + 3, y, { size: baseSz, bold: true });
    y += 4.2;
    const provDatos = [
      compra.proveedor_cuit ? `CUIT: ${compra.proveedor_cuit}` : '',
      compra.proveedor_condicion_iva ? `Cond. IVA: ${compra.proveedor_condicion_iva}` : '',
      compra.proveedor_direccion ? `${compra.proveedor_direccion}${compra.proveedor_localidad ? `, ${compra.proveedor_localidad}` : ''}` : '',
    ].filter(Boolean).join('   ·   ');
    if (provDatos) {
      doc.text(provDatos, m + 3, y, { size: baseSz - 0.3, color: mutedCol });
      y += 3.6;
    }
    const cbteDatos = [
      compra.numero ? `N° ${compra.numero}` : '',
      compra.tipo_comprobante ? `Tipo: ${compra.tipo_comprobante}` : '',
      compra.cae ? `CAE: ${compra.cae}` : '',
      compra.cae_vencimiento ? `Vto. CAE: ${fmtDateAr(compra.cae_vencimiento)}` : '',
      compra.estado ? `Estado: ${compra.estado}` : '',
    ].filter(Boolean).join('   ·   ');
    if (cbteDatos) {
      doc.text(cbteDatos, m + 3, y, { size: baseSz - 0.3, color: mutedCol });
      y += 3.6;
    }
    y += 2;

    const cCant = 12;
    const cUdm = 16;
    const cPrecio = 24;
    const cSubtotal = 26;
    const xCant = m + 2;
    const xUdm = xCant + cCant;
    const xDesc = xUdm + cUdm;
    const xPrecio = m + w - cSubtotal - cPrecio;
    const xSubtotal = xPrecio + cPrecio;
    const drawTableHeader = () => {
      doc.rect(m, y, w, 6, { fill: fillHeader, stroke: borderCol, lineWidth: 0.5 });
      doc.text('Cant.', xCant, y + 1.8, { size: baseSz - 0.4, bold: true });
      doc.text('U.M.', xUdm, y + 1.8, { size: baseSz - 0.4, bold: true });
      doc.text('Descripción', xDesc, y + 1.8, { size: baseSz - 0.4, bold: true });
      doc.text('Precio u.', xPrecio + cPrecio - 2, y + 1.8, { size: baseSz - 0.4, bold: true, align: 'right' });
      doc.text('Subtotal', xSubtotal + cSubtotal - 2, y + 1.8, { size: baseSz - 0.4, bold: true, align: 'right' });
      y += 7.5;
    };
    drawTableHeader();

    let netoCalc = 0;
    let ivaCalc = 0;
    for (const l of lineas) {
      const cantidad = Number(l.cantidad || 0);
      const precio = Number(l.precio_unitario || 0);
      const subtotal = Number(l.subtotal ?? cantidad * precio);
      netoCalc += subtotal;
      ivaCalc += subtotal * (Number(l.alicuota_iva ?? 21) / 100);
      const desc = String(l.descripcion || l.producto_nombre || l.nombre || '-');
      const descLines = wrapTextMm(desc, xPrecio - xDesc - 3, baseSz - 0.3, false);
      const rowH = Math.max(5, descLines.length * 3.4 + 1.5);
      if (y + rowH > yBottom - 22) {
        doc.addPage(ctx.spec.w, ctx.spec.h);
        ctx = this.createPageContext(doc, emp, fmt);
        ({ m, w, yBottom, borderCol, mutedCol, fillHeader, baseSz } = ctx);
        y = ctx.yTop + 6;
        drawTableHeader();
      }
      doc.text(fmtNumAr(cantidad), xCant, y + 1.2, { size: baseSz - 0.3 });
      if (l.udm) doc.text(String(l.udm), xUdm, y + 1.2, { size: baseSz - 0.5, color: mutedCol });
      doc.textBlock(desc, xDesc, y + 1.2, xPrecio - xDesc - 3, { size: baseSz - 0.3, lineHeight: 1.15 });
      doc.text(fmtMoneyAr(precio), xPrecio + cPrecio - 2, y + 1.2, { size: baseSz - 0.3, align: 'right' });
      doc.text(fmtMoneyAr(subtotal), xSubtotal + cSubtotal - 2, y + 1.2, { size: baseSz - 0.3, align: 'right' });
      y += rowH;
    }

    const neto = Number(compra.neto ?? netoCalc);
    const iva = Number(compra.iva_monto ?? ivaCalc);
    const total = Number(compra.total ?? (neto + iva));
    y += 2;
    doc.line(m, y, m + w, y, { stroke: borderCol, lineWidth: 0.6 });
    y += 4.5;
    doc.text('Neto Gravado:', m + w - cSubtotal - 42, y, { size: baseSz - 0.3 });
    doc.text(fmtMoneyAr(neto), m + w - 3, y, { size: baseSz - 0.3, align: 'right' });
    y += 4.2;
    doc.text('IVA:', m + w - cSubtotal - 42, y, { size: baseSz - 0.3 });
    doc.text(fmtMoneyAr(iva), m + w - 3, y, { size: baseSz - 0.3, align: 'right' });
    y += 5.5;
    doc.text('TOTAL:', m + w - cSubtotal - 42, y, { size: baseSz + 0.4, bold: true });
    doc.text(fmtMoneyAr(total), m + w - 3, y, { size: baseSz + 0.4, bold: true, align: 'right' });
    y += 7;

    if (compra.observaciones) {
      y = doc.textBlock(`Observaciones: ${compra.observaciones}`, m, y, w - 6, { size: baseSz - 0.5, color: mutedCol, lineHeight: 1.25 });
      y += 3;
    }

    if (compra.id) {
      const payloadBc = codigoDocumentoUnico('C', { cuit: compra.proveedor_cuit || emp.cuit, ptoVta, cbteNro, fecha: compra.fecha });
      const bcW = Math.min(110, w * 0.7);
      y += 3;
      if (drawCode128(doc, payloadBc, m + (w - bcW) / 2, y, bcW, 9, { fill: '#0F172A' })) {
        y += 10.5;
        doc.text(payloadBc, m + w / 2, y, { size: baseSz - 1.4, align: 'center', color: mutedCol });
        y += 3.5;
      }
    }
  }
}

export const defaultCompraPdfService = new CompraPdfService();

export function generateCompraPdf(data = {}, emp = {}) {
  return defaultCompraPdfService.render(data, emp);
}
