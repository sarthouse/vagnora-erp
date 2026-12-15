import { fmtDateAr, fmtNumAr, wrapTextMm } from '../../../core/print/pdfBuilder.js';
import { DocumentoLogisticoPdf } from '../../../core/print/basePrintDocument.js';
import { splitComprobanteNumero } from '../../inventario/print/remitoPdfService.js';
import { fmtMoneyAr } from '../../../core/print/printLayout.js';

/**
 * Orden de Compra imprimible para enviar al proveedor: header comercial,
 * proveedor, ítems con precio/subtotal, total estimado y firmas.
 * Payload esperado: { orden: {...}, lineas: [{descripcion|producto_nombre, cantidad, udm, precio_unitario, subtotal?}] }
 */
export class OrdenCompraPdfService extends DocumentoLogisticoPdf {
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
    const orden = data.orden || {};
    const lineas = Array.isArray(data.lineas) ? data.lineas : [];
    let ctx = this.createPageContext(doc, emp, fmt);
    let { m, w, yBottom, borderCol, mutedCol, fillHeader, baseSz } = ctx;
    const { ptoVta, cbteNro } = splitComprobanteNumero(orden.numero || '');

    const { curY } = this.drawFiscalHeader(doc, ctx, emp, {
      copyLabel,
      letra: 'X',
      codAfip: 'COD. 099',
      subLetra: 'DOCUMENTO NO VÁLIDO COMO FACTURA',
      titulo: 'ORDEN DE COMPRA',
      ptoVta,
      cbteNro,
      fecha: orden.fecha,
    });
    let y = curY + 4;

    const provNombre = orden.proveedor_nombre || data.proveedor_nombre || '-';
    doc.text(`Proveedor: ${provNombre}`, m + 3, y, { size: baseSz, bold: true });
    y += 4.2;
    if (orden.proveedor_cuit) {
      doc.text(`CUIT: ${orden.proveedor_cuit}`, m + 3, y, { size: baseSz - 0.3, color: mutedCol });
      y += 3.6;
    }
    const datos = [
      orden.fecha_entrega ? `Entrega estimada: ${fmtDateAr(orden.fecha_entrega)}` : '',
      orden.estado ? `Estado: ${orden.estado}` : '',
    ].filter(Boolean).join('   ·   ');
    if (datos) {
      doc.text(datos, m + 3, y, { size: baseSz - 0.3, color: mutedCol });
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

    let subtotalTotal = 0;
    for (const l of lineas) {
      const cantidad = Number(l.cantidad || 0);
      const precio = Number(l.precio_unitario || 0);
      const subtotal = Number(l.subtotal ?? cantidad * precio);
      subtotalTotal += subtotal;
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

    const total = Number(orden.total_estimado ?? subtotalTotal);
    y += 2;
    doc.line(m, y, m + w, y, { stroke: borderCol, lineWidth: 0.6 });
    y += 4.5;
    doc.text('TOTAL ESTIMADO:', m + w - cSubtotal - 42, y, { size: baseSz + 0.4, bold: true });
    doc.text(fmtMoneyAr(total), m + w - 3, y, { size: baseSz + 0.4, bold: true, align: 'right' });
    y += 7;

    if (orden.observaciones) {
      y = doc.textBlock(`Observaciones: ${orden.observaciones}`, m, y, w - 6, { size: baseSz - 0.5, color: mutedCol, lineHeight: 1.25 });
      y += 3;
    }

    y += 6;
    const firmaW = w / 2 - 8;
    doc.line(m + 3, y + 10, m + 3 + firmaW, y + 10, { stroke: mutedCol, lineWidth: 0.4 });
    doc.text('Proveedor', m + 3, y + 12, { size: baseSz - 0.8, color: mutedCol });
    doc.line(m + w - 3 - firmaW, y + 10, m + w - 3, y + 10, { stroke: mutedCol, lineWidth: 0.4 });
    doc.text('Recepción (firma y aclaración)', m + w - 3 - firmaW, y + 12, { size: baseSz - 0.8, color: mutedCol });
  }
}

export const defaultOrdenCompraPdfService = new OrdenCompraPdfService();

export function generateOrdenCompraPdf(data = {}, emp = {}) {
  return defaultOrdenCompraPdfService.render(data, emp);
}
