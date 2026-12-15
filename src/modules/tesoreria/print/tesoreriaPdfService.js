import { ReciboTesoreriaPdf } from '../../../core/print/basePrintDocument.js';
import { numeroALetrasPesos } from '../../rrhh/print/reciboSueldoPdfService.js';
import { splitComprobanteNumero } from '../../inventario/print/remitoPdfService.js';
import { drawCode128 } from '../../../core/print/code128.js';
import { codigoDocumentoUnico } from '../../../core/print/printLayout.js';

export class TesoreriaPdfService extends ReciboTesoreriaPdf {
  constructor(deps = {}) {
    super(deps);
  }

  buildDocument(doc, payload = {}, emp = {}) {
    const ctx = this.createPageContext(doc, emp, 'A4');
    const { m, w, yTop, yBottom, midX, fillHeader, borderCol, mutedCol, fillTotal, totalTextCol } = ctx;

    const titulo = payload.titulo || 'COMPROBANTE';
    const docData = payload.doc || {};
    const numero = docData.numero || `#${docData.id || ''}`;
    const contraparteLabel = payload.contraparteLabel || 'Destinatario / Contacto';
    const contraparteFallback = payload.contraparteFallback || '-';
    const docRefLabel = payload.docRefLabel || 'Comprobante Ref.';
    const docRefNumero = payload.docRefNumero || '';
    const lineas = Array.isArray(payload.lineas) && payload.lineas.length > 0
      ? payload.lineas
      : [{
          cuenta_nombre: docData.cuenta_nombre || '-',
          metodo: docData.metodo || '-',
          referencia: docData.referencia || '',
          monto: docData.monto || 0,
        }];

    const { ptoVta, cbteNro } = splitComprobanteNumero(numero);
    const { curY: headerEndY } = this.drawFiscalHeader(doc, ctx, emp, {
      copyLabel: payload.copyLabel || 'ORIGINAL',
      letra: 'X',
      codAfip: 'COD. 099',
      subLetra: 'DOCUMENTO NO VÁLIDO COMO FACTURA',
      titulo,
      ptoVta,
      cbteNro,
      nroLabel: 'Nro',
      fecha: docData.fecha,
      extraRightLines: [
        `Estado: ${docData.estado || 'Confirmado'}`,
        docRefNumero ? `${docRefLabel}: ${docRefNumero}` : '',
      ],
    });

    let curY = headerEndY;
    const cpBoxH = 21;
    doc.rect(m, curY, w, cpBoxH, { stroke: borderCol, lineWidth: 0.55 });
    const cpNombre = docData.contacto_razon_social || docData.contacto_nombre || docData.cliente_nombre || docData.proveedor_nombre || contraparteFallback;
    const cpDoc = docData.contacto_cuit ? `${docData.contacto_tipo_documento || 'CUIT'}: ${docData.contacto_cuit}` : '';
    const cpMeta = [cpDoc, docData.contacto_condicion_iva].filter(Boolean).join(' · ');
    const cpDir = [docData.contacto_direccion, docData.contacto_localidad, docData.contacto_provincia].filter(Boolean).join(', ');

    doc.text(`${contraparteLabel}:`, m + 3, curY + 2.5, { size: 7.5, bold: true, color: mutedCol });
    doc.text(cpNombre, m + 3, curY + 6.8, { size: 9.5, bold: true, maxWidth: w - 6 });
    if (cpMeta) doc.text(cpMeta, m + 3, curY + 11.5, { size: 7.5, color: mutedCol });
    if (cpDir) doc.text(cpDir, m + 3, curY + 15.5, { size: 7.5, color: mutedCol, maxWidth: w - 6 });
    curY += cpBoxH + 3;

    const thH = 6.5;
    doc.rect(m, curY, w, thH, { stroke: borderCol, fill: fillHeader, lineWidth: 0.6 });
    doc.text('Cuenta / Caja / Banco', m + 3, curY + 1.8, { size: 7.8, bold: true });
    doc.text('Medio', m + 75, curY + 1.8, { size: 7.8, bold: true });
    doc.text('Referencia / Cheque', m + 112, curY + 1.8, { size: 7.8, bold: true });
    doc.text('Importe', m + w - 3, curY + 1.8, { size: 7.8, bold: true, align: 'right' });
    curY += thH;

    let total = 0;
    for (const l of lineas) {
      const monto = Number(l.monto || 0);
      total += monto;
      doc.rect(m, curY, w, 7, { stroke: '#CBD5E1', lineWidth: 0.4 });
      doc.text(String(l.cuenta_nombre || '-'), m + 3, curY + 2, { size: 8, maxWidth: 69 });
      doc.text(String(l.metodo || '-'), m + 75, curY + 2, { size: 8, maxWidth: 34 });
      doc.text(String(l.referencia || '-'), m + 112, curY + 2, { size: 8, maxWidth: 42 });
      doc.text(this.fmtMoney(monto), m + w - 3, curY + 2, { size: 8, bold: true, align: 'right' });
      curY += 7;
    }

    const retenciones = Array.isArray(payload.retenciones) ? payload.retenciones : [];
    let totalRet = 0;
    if (retenciones.length) {
      curY += 2;
      doc.text('Retenciones sufridas:', m + 3, curY, { size: 8, bold: true, color: mutedCol });
      curY += 4;
      for (const r of retenciones) {
        const montoRet = Number(r.monto || 0);
        totalRet += montoRet;
        doc.text(String(r.nombre || r.impuesto_nombre || 'Retención'), m + 3, curY, { size: 8, maxWidth: w - 40 });
        doc.text(this.fmtMoney(montoRet), m + w - 3, curY, { size: 8, align: 'right' });
        curY += 3.6;
      }
      curY += 1.5;
    }

    const baseTotal = Number(docData.monto ?? total) || total;
    const totalFinal = docData.total_bruto !== undefined && docData.total_bruto !== null
      ? Number(docData.total_bruto)
      : baseTotal + totalRet;
    curY += 4;
    const letras = numeroALetrasPesos(totalFinal);
    doc.rect(m, curY, w, 12, { stroke: borderCol, fill: fillHeader, lineWidth: 0.55 });
    doc.text('Son pesos:', m + 3, curY + 2, { size: 7.5, bold: true, color: mutedCol });
    doc.textBlock(letras, m + 3, curY + 5.8, w - 6, { size: 8, bold: true });
    curY += 15;

    if (docData.concepto || docData.observaciones) {
      curY = doc.textBlock(`Concepto / Observaciones: ${docData.concepto || docData.observaciones}`, m + 3, curY, w - 6, { size: 8, color: mutedCol, lineHeight: 1.25 });
      curY += 1.5;
    }

    const signH = 26;
    const totH = 10;
    const footerTop = yBottom - signH - totH - 4;

    if (docData.id && curY + 14 < footerTop) {
      const payloadBc = codigoDocumentoUnico(titulo.toUpperCase().includes('PAGO') ? 'P' : 'K', { cuit: emp.cuit, ptoVta, cbteNro, fecha: docData.fecha });
      const bcW = Math.min(110, w * 0.7);
      const bcY = curY + 1;
      if (drawCode128(doc, payloadBc, m + (w - bcW) / 2, bcY, bcW, 8.5, { fill: '#0F172A' })) {
        doc.text(payloadBc, midX, bcY + 10.8, { size: 7, align: 'center', color: mutedCol });
        curY = bcY + 14;
      }
    }
    doc.rect(m, footerTop, w, totH, { stroke: borderCol, fill: fillTotal, lineWidth: 0.7 });
    doc.text('TOTAL COMPROBANTE:', m + 4, footerTop + 2.8, { size: 9.5, bold: true, color: totalTextCol });
    doc.text(this.fmtMoney(totalFinal), m + w - 4, footerTop + 2.8, { size: 10.5, bold: true, align: 'right', color: totalTextCol });

    const signY = footerTop + totH + 2;
    doc.rect(m, signY, w, signH, { stroke: borderCol, lineWidth: 0.6 });
    doc.line(midX, signY, midX, signY + signH, { color: borderCol, lineWidth: 0.5 });
    doc.text('Recibí conforme / Firma:', m + 4, signY + 3, { size: 7.5, bold: true, color: mutedCol });
    doc.line(m + 8, signY + 17, midX - 8, signY + 17, { color: '#94A3B8', lineWidth: 0.5 });
    doc.text('Aclaración y DNI:', m + 8, signY + 19, { size: 7, color: mutedCol });

    doc.text('Por la Empresa / Tesorería:', midX + 4, signY + 3, { size: 7.5, bold: true, color: mutedCol });
    doc.line(midX + 8, signY + 17, m + w - 8, signY + 17, { color: '#94A3B8', lineWidth: 0.5 });
    doc.text('Firma autorizada', midX + 8, signY + 19, { size: 7, color: mutedCol });

    this.stampFooter(doc, emp, { margin: m });
  }
}

export const defaultTesoreriaPdfService = new TesoreriaPdfService();

export function generateTesoreriaPdf(payload = {}, emp = {}) {
  return defaultTesoreriaPdfService.render(payload, emp);
}
