import { PdfDocument, PAGE_SIZES_MM, fmtDateAr, fmtNumAr } from './pdfBuilder.js';
import {
  drawEmpresaBlock,
  stampUnifiedFooter,
  drawFiscalSheetHeader,
  drawTicketHeader,
} from './printLayout.js';
import { PdfTheme, fmtMoneyAr, resolveCopyLabels, resolvePrintFormat } from './pdfTheme.js';
import { encodeQrMatrix } from './qrEncoder.js';

/**
 * Clase base abstracta (Template Method) para generadores PDF nativos sobre PdfDocument.
 * Garantiza SSOT visual (PdfTheme), DI sin acceso a repositorios y ciclo de renderizado uniforme.
 */
export class BasePrintDocument {
  constructor(deps = {}) {
    this.PdfDocumentClass = deps.PdfDocumentClass || PdfDocument;
    this.themeProvider = deps.themeProvider || PdfTheme;
  }

  createDocument() {
    return new this.PdfDocumentClass();
  }

  resolveTheme(emp = {}) {
    return this.themeProvider.resolve(emp);
  }

  fmtMoney(n) {
    return fmtMoneyAr(n);
  }

  fmtDate(val) {
    return fmtDateAr(val);
  }

  fmtNum(n, dec = 2) {
    return fmtNumAr(n, dec);
  }

  /**
   * Inicializa una página estándar (A4 / A5) con marco exterior opcional y métricas calculadas.
   */
  createPageContext(doc, emp = {}, fmt = 'A4', { drawFrame = true, lineWidth = 0.85 } = {}) {
    const spec = this.themeProvider.getPageSpec(fmt);
    const theme = this.resolveTheme(emp);
    const typo = this.themeProvider.getTypography(fmt);
    doc.addPage(spec.w, spec.h);

    const m = spec.margin;
    const w = spec.w - m * 2;
    const yTop = m;
    // El contenido termina 6 mm antes del margen inferior: esa franja es
    // del pie sellado (Emitido/Página), que nunca debe pisar el contenido.
    const yBottom = spec.h - m - 6;
    const midX = m + w / 2;

    if (drawFrame) {
      doc.rect(m, yTop, w, yBottom - yTop, { stroke: theme.borderCol, lineWidth });
    }

    return {
      doc,
      spec,
      theme,
      typo,
      m,
      w,
      yTop,
      yBottom,
      midX,
      isA5: fmt === 'A5',
      baseSz: typo.base,
      fillHeader: theme.fillHeader,
      borderCol: theme.borderCol,
      mutedCol: theme.mutedCol,
      fillTotal: theme.fillTotal,
      totalTextCol: theme.totalTextCol,
    };
  }

  /**
   * Crea un contexto multipágina para listados y reportes tabulares.
   */
  createReportSession(title, emp = {}, { subtitle = '', fmt = 'A4' } = {}) {
    const doc = this.createDocument();
    const spec = this.themeProvider.getPageSpec(fmt);
    const theme = this.resolveTheme(emp);
    const m = spec.margin;
    const w = spec.w - m * 2;
    const yBottom = spec.h - m;

    const ctx = {
      doc,
      spec,
      theme,
      m,
      w,
      yBottom,
      fillHeader: theme.fillHeader,
      borderCol: theme.borderCol,
      mutedCol: theme.mutedCol,
      y: m,
      pageNum: 0,
    };

    const startPage = (isFirst = false) => {
      doc.addPage(spec.w, spec.h);
      ctx.pageNum += 1;
      doc.rect(m, m, w, yBottom - m, { stroke: theme.borderCol, lineWidth: 0.75 });

      const topBarH = 6.5;
      doc.rect(m, m, w, topBarH, { stroke: theme.borderCol, fill: theme.fillHeader, lineWidth: 0.55 });
      doc.text(title, m + w / 2, m + 1.6, { size: 8.5, bold: true, align: 'center' });

      if (isFirst) {
        const endLeftY = drawEmpresaBlock(doc, emp, {
          x: m + 3,
          y: m + topBarH + 2,
          maxW: w - 62,
          isCompact: true,
        });
        const hoy = this.fmtDate(new Date().toISOString().slice(0, 10));
        doc.text(`Emitido: ${hoy}`, m + w - 3, m + topBarH + 2.8, { size: 7.5, align: 'right', color: theme.mutedCol });
        if (subtitle) {
          doc.textBlock(subtitle, m + w - 58, m + topBarH + 7, 55, { size: 7.5, align: 'right', color: theme.mutedCol });
        }
        const hdrBottom = Math.max(m + topBarH + 13, endLeftY + 2);
        doc.line(m, hdrBottom, m + w, hdrBottom, { color: theme.borderCol, lineWidth: 0.6 });
        ctx.y = hdrBottom + 3;
      } else {
        ctx.y = m + topBarH + 3;
      }
    };

    ctx.ensureSpace = (neededMm, onNewPage) => {
      if (ctx.y + neededMm > yBottom - 4) {
        startPage(false);
        if (typeof onNewPage === 'function') onNewPage();
      }
    };

    ctx.drawTableHeaders = (cols) => {
      const thH = 6.5;
      ctx.ensureSpace(thH + 6);
      doc.rect(m, ctx.y, w, thH, { stroke: theme.borderCol, fill: theme.fillHeader, lineWidth: 0.55 });
      let cx = m + 3;
      for (const col of cols) {
        const tx = col.align === 'right' ? cx + col.w - 2 : cx;
        doc.text(col.label, tx, ctx.y + 1.7, { size: 7.5, bold: true, align: col.align || 'left' });
        cx += col.w;
      }
      ctx.y += thH;
    };

    ctx.drawRows = (cols, rows, { fontSize = 7.3, boldCols = [] } = {}) => {
      const boldSet = new Set(boldCols);
      for (const vals of rows) {
        ctx.ensureSpace(6, () => ctx.drawTableHeaders(cols));
        let x = m + 3.5;
        const rowY = ctx.y + 1.2;
        vals.forEach((val, idx) => {
          const c = cols[idx];
          const tx = c.align === 'right' ? x + c.w - 2 : x;
          doc.text(String(val ?? ''), tx, rowY, {
            size: fontSize,
            bold: boldSet.has(idx),
            align: c.align || 'left',
            maxWidth: c.w - 2,
          });
          x += c.w;
        });
        ctx.y += 5;
        doc.line(m + 2, ctx.y, m + w - 2, ctx.y, { color: theme.rowDividerCol, lineWidth: 0.25 });
      }
    };

    ctx.finish = (extraText = '') => {
      this.stampFooter(doc, emp, { margin: m, extraText });
      return doc.toBuffer();
    };

    startPage(true);
    return ctx;
  }

  drawTopBand(doc, ctx, title, { h = 6.5, fontSize = 8.5 } = {}) {
    doc.rect(ctx.m, ctx.yTop, ctx.w, h, { stroke: ctx.borderCol, fill: ctx.fillHeader, lineWidth: 0.6 });
    doc.text(title, ctx.midX, ctx.yTop + (h > 6 ? 1.6 : 1.3), {
      size: fontSize,
      bold: true,
      align: 'center',
    });
    return ctx.yTop + h;
  }

  drawFiscalHeader(doc, ctx, emp, opts) {
    return drawFiscalSheetHeader(doc, {
      m: ctx.m,
      w: ctx.w,
      yTop: ctx.yTop,
      isA5: ctx.isA5,
      emp,
      ...opts,
    });
  }

  drawTicketHeader(doc, emp, opts) {
    return drawTicketHeader(doc, emp, opts);
  }

  drawEmpresa(doc, emp, opts) {
    return drawEmpresaBlock(doc, emp, opts);
  }

  drawSignatureLine(doc, ctx, { x, y, width = 58, label = 'Firma y Sello' }) {
    doc.line(x, y, x + width, y, { color: ctx.borderCol, lineWidth: 0.5 });
    doc.text(label, x + width / 2, y + 3, { size: 7.5, color: ctx.mutedCol, align: 'center' });
  }

  stampFooter(doc, emp = {}, opts = {}) {
    stampUnifiedFooter(doc, emp, opts);
  }

  /**
   * Estampa constancia de firmas electrónicas (Ley 25.506 Art. 5) con QR de verificación y hash SHA-256.
   */
  stampElectronicSignatures(doc, firmas = [], { m = 14, w = 182, y = 240 } = {}) {
    if (!Array.isArray(firmas) || !firmas.length) return y;
    let curY = y;
    if (curY > 252) {
      doc.addPage(210, 297);
      curY = 16;
    }
    doc.line(m, curY, m + w, curY, { color: '#CBD5E1', lineWidth: 0.4 });
    curY += 4;
    doc.text('CONSTANCIA DE FIRMA ELECTRÓNICA (LEY 25.506)', m, curY, { size: 7.5, bold: true, color: '#1D5FA8' });
    curY += 4;

    for (const f of firmas) {
      if (curY > 266) {
        doc.addPage(210, 297);
        curY = 16;
      }
      const boxH = 18;
      doc.rect(m, curY, w, boxH, { fill: '#F8FAFC', stroke: f.integridad_valida === false ? '#C93B3B' : '#CBD5E1', lineWidth: 0.35 });
      const docInfo = f.firmante_dni ? ` · ${f.firmante_tipo_doc || 'Doc'}: ${f.firmante_dni}` : '';
      doc.text(`${f.firmante_nombre}${docInfo}`, m + 3, curY + 5, { size: 8.5, bold: true });
      doc.text(`Método: ${f.tipo_firma} · Fecha: ${String(f.firmado_at || '').replace('T', ' ').slice(0, 19)} UTC`, m + 3, curY + 10, { size: 7.2, color: '#475569' });
      const hashShort = String(f.documento_hash_sha256 || '').slice(0, 24);
      const estadoTxt = f.integridad_valida === false ? 'ALERTA: DOCUMENTO MODIFICADO POST-FIRMA' : `SHA-256: ${hashShort}...`;
      doc.text(estadoTxt, m + 3, curY + 14.5, { size: 6.8, color: f.integridad_valida === false ? '#C93B3B' : '#64748B' });

      // QR de verificación a la derecha
      try {
        const matrix = encodeQrMatrix(`VG-FIRMA|${f.entidad_tipo}:${f.entidad_id}|${f.documento_hash_sha256}`);
        const qrSize = 14;
        const cell = qrSize / matrix.length;
        const qx = m + w - qrSize - 2;
        const qy = curY + 2;
        for (let r = 0; r < matrix.length; r++) {
          for (let c = 0; c < matrix.length; c++) {
            if (matrix[r][c]) doc.rect(qx + c * cell, qy + r * cell, cell, cell, { fill: '#0F1F2A' });
          }
        }
      } catch { /* fallback sin QR si payload excede */ }

      curY += boxH + 3;
    }
    return curY;
  }

  /**
   * Template Method principal: subclase implementa buildDocument(doc, data, emp, options).
   */
  render(data = {}, emp = {}, options = {}) {
    const doc = this.createDocument();
    this.buildDocument(doc, data, emp, options);
    return doc.toBuffer();
  }

  buildDocument() {
    throw new Error(`${this.constructor.name} debe implementar buildDocument(doc, data, emp, options)`);
  }
}

/**
 * Familia: Comprobantes Fiscales y Comerciales (Ventas, NC/ND).
 */
export class ComprobanteFiscalPdf extends BasePrintDocument {
  resolveCopiesAndFormat(data = {}, emp = {}, allowed = ['A4', 'A5', 'oficio', 'ticket80', 'ticket58']) {
    const fmt = resolvePrintFormat(data.formato, emp.print_formato_comprobante, allowed);
    const copies = resolveCopyLabels(data.copias, emp.print_copias_defecto);
    return { fmt, copies, isTicket: fmt === 'ticket80' || fmt === 'ticket58' };
  }
}

/**
 * Familia: Documentos Logísticos y Técnicos (Remitos, Órdenes de Producción, Presupuestos, Recetas).
 */
export class DocumentoLogisticoPdf extends BasePrintDocument {
  resolveCopiesAndFormat(data = {}, emp = {}, allowed = ['A4', 'A5', 'oficio']) {
    const fmt = resolvePrintFormat(data.formato, emp.print_formato_comprobante, allowed);
    const copies = resolveCopyLabels(data.copias, emp.print_copias_defecto);
    return { fmt, copies };
  }
}

/**
 * Familia: Tesorería, Retenciones, Cuenta Corriente y Reportes de Inventario.
 */
export class ReciboTesoreriaPdf extends BasePrintDocument {}

/**
 * Familia: Nómina y Recibos de Sueldo.
 */
export class ReciboNominaPdf extends BasePrintDocument {}
