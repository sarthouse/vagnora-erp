import { ReciboTesoreriaPdf } from '../../../core/print/basePrintDocument.js';
import { drawEan13 } from '../../../core/print/ean13.js';
import { drawCode128 } from '../../../core/print/code128.js';

/**
 * Hoja interna de códigos: listado A4 con un barcode grande por producto para
 * escaneo interno (depósito). Valor impreso: codigo_barras del producto; si
 * no tiene, su SKU (código interno) y, en última instancia, su id interno.
 */
export class CodigosInternosPdfService extends ReciboTesoreriaPdf {
  constructor(deps = {}) {
    super(deps);
  }

  render(payload = {}, emp = {}) {
    const items = (Array.isArray(payload.items) ? payload.items : [])
      .map((it) => ({
        nombre: it.nombre || it.producto_nombre || '-',
        codigo: String(it.codigo_barras || it.sku || it.id || it.producto_id || '').trim(),
        sku: String(it.sku || '').trim(),
      }))
      .filter((it) => it.codigo);
    const sub = `${items.length} producto(s) · Sin barcode se imprime el código interno (SKU/id)`;
    const ctx = this.createReportSession('HOJA INTERNA DE CÓDIGOS DE BARRAS', emp, { subtitle: sub });
    const { doc, m, w, borderCol, mutedCol } = ctx;

    if (!items.length) {
      doc.text('No hay productos con código para imprimir.', m + 4, ctx.y + 4, { size: 8, color: mutedCol });
      return ctx.finish();
    }

    const textW = 92;
    const bcX = m + textW + 6;
    const bcW = Math.min(78, w - textW - 12);
    for (const it of items) {
      ctx.ensureSpace(16);
      doc.text(it.nombre, m + 2, ctx.y + 1.5, { size: 9, bold: true });
      doc.text(it.codigo, m + 2, ctx.y + 6, { size: 8, color: mutedCol });
      const drawn = drawEan13(doc, it.codigo, bcX, ctx.y, bcW, 9, { fill: '#0F172A' })
        || drawCode128(doc, it.codigo, bcX, ctx.y, bcW, 9, { fill: '#0F172A' });
      if (!drawn) {
        doc.text(`(sin barcode válido: ${it.codigo})`, bcX, ctx.y + 4, { size: 7.5, color: mutedCol });
      }
      ctx.y += 13;
      doc.line(m + 2, ctx.y, m + w - 5, ctx.y, { color: borderCol, lineWidth: 0.4 });
      ctx.y += 3;
    }
    return ctx.finish();
  }
}

export const defaultCodigosInternosPdfService = new CodigosInternosPdfService();

export function generateCodigosInternosPdf(payload = {}, emp = {}) {
  return defaultCodigosInternosPdfService.render(payload, emp);
}
