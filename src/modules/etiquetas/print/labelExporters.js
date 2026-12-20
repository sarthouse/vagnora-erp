import { BasePrintDocument } from '../../../core/print/basePrintDocument.js';
import { drawEan13 } from '../../../core/print/ean13.js';
import { drawCode128 } from '../../../core/print/code128.js';
import { encodeQrMatrix } from '../../../core/print/qrEncoder.js';
import { LENGUAJES_IMPRESION } from '../../../../public/lib/ssotConstants.js';

export function expandirColaEtiquetas(items = []) {
  const out = [];
  for (const it of (items || [])) {
    const copies = Math.max(1, Math.min(500, Math.floor(Number(it?.copias || 1))));
    for (let i = 0; i < copies; i++) {
      out.push(it);
    }
  }
  return out;
}

export function resolveLabelElementValue(el = {}, item = {}) {
  if (el.field === 'fijo') return String(el.text ?? '');
  const raw = item?.[el.field];
  if (raw === undefined || raw === null) return '';
  return `${el.prefix || ''}${String(raw)}`;
}

function normalizePlantilla(tpl = {}) {
  const elementos = Array.isArray(tpl.elementos)
    ? tpl.elementos
    : (() => {
      try { return JSON.parse(tpl.elementos_json || '[]'); } catch { return []; }
    })();

  const dpi = Number(tpl.dpi || 203);
  const dotsPerMm = dpi / 25.4;
  return {
    ancho_mm: Math.max(10, Number(tpl.ancho_mm || 40)),
    alto_mm: Math.max(10, Number(tpl.alto_mm || 24)),
    gap_col_mm: Math.max(0, Number(tpl.gap_col_mm ?? 3)),
    gap_fila_mm: Math.max(0, Number(tpl.gap_fila_mm ?? 3)),
    columnas: Math.max(1, Math.min(6, Math.floor(Number(tpl.columnas || 1)))),
    dpi,
    dotsPerMm,
    elementos: Array.isArray(elementos) ? elementos : [],
  };
}

function resolveElementX(el, colWidthDots, offsetX) {
  const rawX = Number(el.x || 0);
  if (el.align === 'center') return offsetX + Math.max(0, rawX);
  if (el.align === 'right') return offsetX + Math.max(0, colWidthDots - rawX);
  return offsetX + Math.max(0, rawX);
}

export function sanitizeZplField(str) {
  return String(str || '').replace(/[\^~\\\r\n]+/g, ' ');
}

function sanitizeTsplString(str) {
  return String(str || '').replace(/"/g, "'").replace(/[\r\n]+/g, ' ');
}

export class ZplExporter {
  exportar(plantillaRaw, items = []) {
    const tpl = normalizePlantilla(plantillaRaw);
    const cola = expandirColaEtiquetas(items);
    if (cola.length === 0) return '';

    const dpm = tpl.dotsPerMm;
    const colW = Math.round(tpl.ancho_mm * dpm);
    const gapCol = Math.round(tpl.gap_col_mm * dpm);
    const totalW = tpl.columnas * colW + (tpl.columnas - 1) * gapCol;
    const totalH = Math.round(tpl.alto_mm * dpm);
    const lines = [];

    for (let i = 0; i < cola.length; i += tpl.columnas) {
      lines.push('^XA');
      lines.push(`^PW${totalW}`);
      lines.push(`^LL${totalH}`);
      lines.push('^CI28');

      for (let c = 0; c < tpl.columnas; c++) {
        const item = cola[i + c];
        if (!item) break;
        const offsetX = c * (colW + gapCol);

        for (const el of tpl.elementos) {
          const val = sanitizeZplField(resolveLabelElementValue(el, item));
          if (!val) continue;
          const y = Math.max(0, Math.round(Number(el.y || 0)));

          if (el.type === 'barcode') {
            const h = Math.max(12, Math.round(Number(el.h || 28)));
            const narrow = Math.max(1, Math.min(6, Math.round(Number(el.narrow || 2))));
            const estW = Math.min(colW - 8, (val.length * 11 + 35) * narrow);
            const bx = el.align === 'center'
              ? offsetX + Math.max(4, Math.round((colW - estW) / 2))
              : el.align === 'right'
                ? offsetX + Math.max(4, colW - estW - Number(el.x || 8))
                : offsetX + Math.max(4, Number(el.x || 8));
            lines.push(`^BY${narrow},2,${h}^FO${bx},${y}^BCN,${h},N,N,N^FD${val}^FS`);
          } else if (el.type === 'qrcode') {
            const mag = Math.max(2, Math.min(8, Math.round(Number(el.size || 4))));
            const qx = resolveElementX(el, colW, offsetX);
            lines.push(`^FO${qx},${y}^BQN,2,${mag}^FDLA,${val}^FS`);
          } else {
            const fontH = Math.max(12, Math.round(Number(el.size || 20)));
            const fontW = Math.max(10, Math.round(fontH * 0.9));
            const alignCode = el.align === 'center' ? 'C' : el.align === 'right' ? 'R' : 'L';
            const padX = el.align === 'left' ? Math.max(0, Number(el.x || 0)) : 4;
            const boxW = Math.max(20, colW - padX * 2);
            const tx = offsetX + padX;
            lines.push(`^FO${tx},${y}^FB${boxW},1,0,${alignCode},0^A0N,${fontH},${fontW}^FD${val}^FS`);
          }
        }
      }

      lines.push('^PQ1');
      lines.push('^XZ');
    }

    return lines.join('\n') + '\n';
  }
}

export class TsplExporter {
  exportar(plantillaRaw, items = []) {
    const tpl = normalizePlantilla(plantillaRaw);
    const cola = expandirColaEtiquetas(items);
    if (cola.length === 0) return '';

    const dpm = tpl.dotsPerMm;
    const colW = Math.round(tpl.ancho_mm * dpm);
    const gapCol = Math.round(tpl.gap_col_mm * dpm);
    const totalAnchoMm = tpl.columnas * tpl.ancho_mm + (tpl.columnas - 1) * tpl.gap_col_mm;

    const lines = [
      `SIZE ${totalAnchoMm} mm,${tpl.alto_mm} mm`,
      `GAP ${tpl.gap_fila_mm} mm,0`,
      'DIRECTION 1',
    ];

    for (let i = 0; i < cola.length; i += tpl.columnas) {
      lines.push('CLS');
      for (let c = 0; c < tpl.columnas; c++) {
        const item = cola[i + c];
        if (!item) break;
        const offsetX = c * (colW + gapCol);

        for (const el of tpl.elementos) {
          const val = sanitizeTsplString(resolveLabelElementValue(el, item));
          if (!val) continue;
          const y = Math.max(0, Math.round(Number(el.y || 0)));

          if (el.type === 'barcode') {
            const h = Math.max(12, Math.round(Number(el.h || 28)));
            const narrow = Math.max(1, Math.min(6, Math.round(Number(el.narrow || 2))));
            const estW = Math.min(colW - 8, (val.length * 11 + 35) * narrow);
            const bx = el.align === 'center'
              ? offsetX + Math.max(4, Math.round((colW - estW) / 2))
              : el.align === 'right'
                ? offsetX + Math.max(4, colW - estW - Number(el.x || 8))
                : offsetX + Math.max(4, Number(el.x || 8));
            lines.push(`BARCODE ${bx},${y},"128",${h},0,0,${narrow},${narrow * 2},"${val}"`);
          } else if (el.type === 'qrcode') {
            const cell = Math.max(2, Math.min(8, Math.round(Number(el.size || 4))));
            const qx = resolveElementX(el, colW, offsetX);
            lines.push(`QRCODE ${qx},${y},L,${cell},A,0,"${val}"`);
          } else {
            const size = Math.max(12, Math.round(Number(el.size || 20)));
            const mult = Math.max(1, Math.min(4, Math.round(size / 18)));
            const alignNum = el.align === 'center' ? 2 : el.align === 'right' ? 3 : 1;
            const tx = el.align === 'center'
              ? offsetX + Math.round(colW / 2)
              : el.align === 'right'
                ? offsetX + colW - Math.max(4, Number(el.x || 4))
                : offsetX + Math.max(0, Number(el.x || 0));
            lines.push(`TEXT ${tx},${y},"0",0,${mult},${mult},${alignNum},"${val}"`);
          }
        }
      }
      lines.push('PRINT 1');
    }

    return lines.join('\r\n') + '\r\n';
  }
}

export class LabelPdfExporter extends BasePrintDocument {
  exportar(plantillaRaw, items = []) {
    const tpl = normalizePlantilla(plantillaRaw);
    const cola = expandirColaEtiquetas(items);
    const doc = this.createDocument();
    const dpm = tpl.dotsPerMm;
    const totalW = tpl.columnas * tpl.ancho_mm + (tpl.columnas - 1) * tpl.gap_col_mm;

    if (cola.length === 0) {
      doc.addPage(totalW, tpl.alto_mm);
      return doc.toBuffer();
    }

    for (let i = 0; i < cola.length; i += tpl.columnas) {
      doc.addPage(totalW, tpl.alto_mm);
      for (let c = 0; c < tpl.columnas; c++) {
        const item = cola[i + c];
        if (!item) break;
        const colX = c * (tpl.ancho_mm + tpl.gap_col_mm);
        if (c > 0) {
          doc.line(colX - tpl.gap_col_mm / 2, 1, colX - tpl.gap_col_mm / 2, tpl.alto_mm - 1, {
            color: '#CBD5E1',
            lineWidth: 0.3,
            dashed: true,
          });
        }

        for (const el of tpl.elementos) {
          const val = resolveLabelElementValue(el, item);
          if (!val) continue;
          const yMm = Math.max(0.5, Number(el.y || 0) / dpm);

          if (el.type === 'barcode') {
            const hMm = Math.max(2.5, Number(el.h || 28) / dpm);
            const barAreaW = Math.max(10, tpl.ancho_mm - 4);
            const bx = colX + 2;
            // EAN-13 real para numéricos de 12/13 dígitos; Code128 real para
            // texto arbitrario (SKU/código interno); decorativo solo si no ASCII.
            if (!drawEan13(doc, val, bx, yMm, barAreaW, hMm, { fill: '#0F172A' })
              && !drawCode128(doc, val, bx, yMm, barAreaW, hMm, { fill: '#0F172A' })) {
              const steps = Math.max(14, Math.min(36, val.length * 2));
              const stepW = barAreaW / steps;
              for (let b = 0; b < steps; b++) {
                const code = val.charCodeAt(b % val.length);
                if ((code + b) % 2 === 0) {
                  doc.rect(bx + b * stepW, yMm, Math.max(0.25, stepW * 0.65), hMm, { fill: '#0F172A' });
                }
              }
            }
          } else if (el.type === 'qrcode') {
            const qMm = Math.max(4, Math.min(tpl.alto_mm - 2, Number(el.size || 4) * 1.4));
            const qx = el.align === 'center' ? colX + (tpl.ancho_mm - qMm) / 2 : colX + Number(el.x || 4) / dpm;
            const matrix = encodeQrMatrix(val);
            if (matrix) {
              const n = matrix.length;
              const modW = qMm / n;
              for (let row = 0; row < n; row++) {
                let runStart = -1;
                for (let col = 0; col <= n; col++) {
                  const on = col < n && matrix[row][col];
                  if (on && runStart < 0) runStart = col;
                  if (!on && runStart >= 0) {
                    doc.rect(qx + runStart * modW, yMm + row * modW, (col - runStart) * modW, modW, { fill: '#0F172A' });
                    runStart = -1;
                  }
                }
              }
            } else {
              doc.rect(qx, yMm, qMm, qMm, { stroke: '#0F172A', lineWidth: 0.4 });
              doc.text('QR', qx + qMm / 2, yMm + qMm / 2 - 1, { size: 5, bold: true, align: 'center' });
            }
          } else {
            const ptSize = Math.max(4.5, Math.min(16, (Number(el.size || 20) / dpm) * 2.2));
            const bold = String(el.font || '').toLowerCase().includes('bd') || String(el.font || '').toLowerCase().includes('bold');
            const tx = el.align === 'center'
              ? colX + tpl.ancho_mm / 2
              : el.align === 'right'
                ? colX + tpl.ancho_mm - Number(el.x || 4) / dpm
                : colX + Number(el.x || 0) / dpm;
            doc.text(val, tx, yMm, { size: ptSize, bold, align: el.align || 'left' });
          }
        }
      }
    }

    return doc.toBuffer();
  }
}

export function createLabelExporter(lenguaje = LENGUAJES_IMPRESION.ZPL) {
  const lang = String(lenguaje || LENGUAJES_IMPRESION.ZPL).toUpperCase();
  if (lang === LENGUAJES_IMPRESION.TSPL) return new TsplExporter();
  if (lang === LENGUAJES_IMPRESION.PDF) return new LabelPdfExporter();
  if (lang === LENGUAJES_IMPRESION.ESC_POS) {
    throw new Error('Las etiquetas no se imprimen en impresoras ESC/POS: usá una impresora de etiquetas ZPL/TSPL o el rol Ticket para ESC/POS.');
  }
  return new ZplExporter();
}
