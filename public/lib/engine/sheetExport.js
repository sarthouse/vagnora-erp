/**
 * Exportación nativa (sin dependencias externas) de un rango de celdas a PNG (Canvas) o PDF.
 */

const BG_HEX = {
  yellow: '#fef9c3',
  green: '#dcfce7',
  blue: '#dbeafe',
  red: '#fee2e2',
  purple: '#f3e8ff',
  gray: '#f1f5f9',
};

const FG_HEX = {
  blue: '#1d4ed8',
  green: '#15803d',
  red: '#b91c1c',
  amber: '#b45309',
};

function renderRangeToCanvas(data) {
  const { r1 = 0, c1 = 0, evaluated, styles = {}, coordOf, colLetters, formatVal, headers = null, matrix = null, colWidths = null, aligns = null, title = '', subtitle = '' } = data;
  const cols = headers ? headers.length : data.c2 - c1 + 1;
  const rows = matrix ? matrix.length : data.r2 - r1 + 1;
  const r2 = data.r2 ?? (r1 + rows - 1);
  const rowHeaderW = headers ? 0 : 42;
  const anchoCol = (i) => Math.max(70, Number(colWidths?.[i]) || 130);
  const rowH = 28;
  const headH = 28;
  const pad = 12;

  const width = pad * 2 + rowHeaderW + Array.from({ length: cols }, (_, i) => anchoCol(i)).reduce((a, b) => a + b, 0);
  const extraH = (title ? 26 : 0) + (subtitle ? 20 : 0);
  const height = pad * 2 + extraH + headH + rows * rowH;

  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const drawCell = (x, y, w, h, text, { bg = '#ffffff', fg = '#0f172a', bold = false, italic = false, align = 'left' } = {}) => {
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = fg;
    ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}12px Inter, system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const maxW = w - 12;
    let txt = String(text ?? '');
    while (txt.length > 1 && ctx.measureText(txt).width > maxW) txt = txt.slice(0, -1);
    let tx = x + 6;
    if (align === 'center') {
      ctx.textAlign = 'center';
      tx = x + w / 2;
    } else if (align === 'right') {
      ctx.textAlign = 'right';
      tx = x + w - 6;
    } else {
      ctx.textAlign = 'left';
    }
    ctx.fillText(txt, tx, y + h / 2);
  };

  // Título/subtítulo generales sobre la tabla (contexto del documento)
  const topY = pad + extraH;
  if (title) drawCell(pad, pad, width - pad * 2, 24, title, { fg: '#0f172a', bold: true });
  if (subtitle) drawCell(pad, pad + (title ? 24 : 0), width - pad * 2, 18, subtitle, { fg: '#64748b' });

  // Header
  if (!headers) drawCell(pad, topY, rowHeaderW, headH, '#', { bg: '#f1f5f9', fg: '#64748b', bold: true, align: 'center' });
  const xDeCol = [];
  {
    let xCursor = pad + rowHeaderW;
    for (let i = 0; i < cols; i++) {
      xDeCol.push(xCursor);
      const w = anchoCol(i);
      drawCell(xCursor, topY, w, headH, headers ? headers[i] : colLetters(c1 + i), { bg: '#f1f5f9', fg: '#475569', bold: true, align: headers ? (aligns?.[i] || 'left') : 'center' });
      xCursor += w;
    }
  }

  // Rows
  for (let r = r1; r <= r2; r++) {
    const y = topY + headH + (r - r1) * rowH;
    if (!headers) drawCell(pad, y, rowHeaderW, rowH, String(r + 1), { bg: '#f1f5f9', fg: '#64748b', bold: true, align: 'center' });
    for (let i = 0; i < cols; i++) {
      const c = c1 + i;
      const x = xDeCol[i];
      const w = anchoCol(i);
      const st = matrix ? {} : (styles[coordOf(r, c)] || {});
      const val = matrix ? (matrix[r - r1]?.[i] ?? '') : (evaluated[r]?.[c] ?? '');
      const formatted = matrix ? String(val ?? '') : formatVal(val, st.fmt, st.customFmt);
      const isNum = typeof val === 'number' || (String(val).trim() !== '' && Number.isFinite(Number(val)));
      drawCell(x, y, w, rowH, formatted, {
        bg: BG_HEX[st.bg] || '#ffffff',
        fg: FG_HEX[st.fg] || '#0f172a',
        bold: Boolean(st.bold),
        italic: Boolean(st.italic),
        align: st.align || aligns?.[i] || (isNum ? 'right' : 'left'),
      });
    }
  }
  return canvas;
}

export async function filasAImagenBlob({ headers = [], rows = [], aligns = [], colWidths = [], title = '', subtitle = '' } = {}) {
  const canvas = renderRangeToCanvas({ headers, matrix: rows, aligns, colWidths, title, subtitle });
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

// Copia filas tabulares como imagen PNG al portapapeles (fallback: descarga).
// Devuelve true si quedó en el portapapeles, false si hubo que descargar.
export async function copiarFilasComoImagen({ headers = [], rows = [], aligns = [], colWidths = [], title = '', subtitle = '', filename = 'tabla.png' } = {}) {
  const blob = await filasAImagenBlob({ headers, rows, aligns, colWidths, title, subtitle });
  if (!blob) return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return false;
  }
}

export function exportSheetRangeToPng(data, filename = 'hoja-seleccion.png') {
  const canvas = renderRangeToCanvas(data);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }, 'image/png');
}

function pdfEsc(str) {
  return String(str ?? '')
    .replace(/[^\x20-\x7E]/g, (ch) => {
      const map = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U', ñ: 'n', Ñ: 'N', ü: 'u', Ü: 'U', '°': 'o' };
      return map[ch] || '?';
    })
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function exportSheetRangeToPdf(data, filename = 'hoja-seleccion.pdf') {
  const { r1, c1, r2, c2, evaluated, styles, coordOf, colLetters, formatVal } = data;
  const cols = c2 - c1 + 1;
  const pageW = Math.max(595, 80 + cols * 95);
  const pageH = 842;
  const margin = 36;
  const rowH = 20;
  const colW = Math.floor((pageW - margin * 2 - 34) / cols);

  const ops = [];
  let y = pageH - margin;
  ops.push(`BT /F2 12 Tf ${margin} ${y} Td (${pdfEsc(`Rango ${coordOf(r1, c1)}:${coordOf(r2, c2)}`)}) Tj ET`);
  y -= 24;

  const drawPdfRow = (cells, isHeader = false) => {
    let x = margin;
    cells.forEach((txt, idx) => {
      const w = idx === 0 ? 34 : colW;
      if (isHeader) {
        ops.push(`0.94 0.96 0.98 rg ${x} ${y - rowH} ${w} ${rowH} re f`);
      }
      ops.push(`0.75 0.8 0.85 RG 0.5 w ${x} ${y - rowH} ${w} ${rowH} re S`);
      ops.push(`0.06 0.09 0.16 rg BT ${isHeader ? '/F2' : '/F1'} 9 Tf ${x + 4} ${y - 13} Td (${pdfEsc(String(txt).slice(0, 22))}) Tj ET`);
      x += w;
    });
    y -= rowH;
  };

  const head = ['#'];
  for (let c = c1; c <= c2; c++) head.push(colLetters(c));
  drawPdfRow(head, true);

  for (let r = r1; r <= r2 && y > margin + rowH; r++) {
    const rowCells = [String(r + 1)];
    for (let c = c1; c <= c2; c++) {
      const st = styles[coordOf(r, c)] || {};
      const val = evaluated[r]?.[c] ?? '';
      rowCells.push(formatVal(val, st.fmt, st.customFmt));
    }
    drawPdfRow(rowCells, false);
  }

  const stream = ops.join('\n');
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >> endobj`,
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '6 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(pdf.length);
    pdf += `${o}\n`;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank') || (() => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  })();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
