import { BasePrintDocument } from '../../../core/print/basePrintDocument.js';
import { wrapTextMm } from '../../../core/print/pdfBuilder.js';

const TIPO_TITULO = {
  informe: 'INFORME DE PROYECTO',
  articulo: 'ARTÍCULO / DOCUMENTACIÓN',
  minuta: 'MINUTA DE REUNIÓN',
  guia: 'GUÍA OPERATIVA',
};

function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function htmlToBlocks(html) {
  const src = String(html || '').trim();
  if (!src) return [];
  const norm = src
    .replace(/<\s*hr\s*\/?>/gi, '\n##HR##\n')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|blockquote|li|tr)>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<\s*h[1-4][^>]*>/gi, '##H##')
    .replace(/<\s*blockquote[^>]*>/gi, '##Q##')
    .replace(/<\/t[dh]>/gi, '  |  ');

  const blocks = [];
  for (let line of norm.split(/\r?\n/)) {
    if (line.trim() === '##HR##') { blocks.push({ hr: true }); continue; }
    const heading = line.includes('##H##');
    const quote = line.includes('##Q##');
    const bold = heading || /<\s*(strong|b)\b/i.test(line);
    line = decodeHtml(line.replace(/##[HQ]##/g, '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (line) blocks.push({ text: line, heading, quote, bold });
  }
  return blocks;
}

/**
 * Generador PDF nativo en A4 para informes y documentos de proyectos (`proyecto_documentos`).
 * Cumple SRP/DIP: servicio puro de maquetación sin acceso directo a base de datos.
 */
export class ProyectoInformePdfService extends BasePrintDocument {
  constructor(deps = {}) {
    super(deps);
  }

  buildDocument(doc, documento = {}, empresa = {}) {
    const M = 14;
    const W = 210 - M * 2;
    const theme = this.resolveTheme(empresa);
    doc.addPage(210, 297);
    let y = 14;

    const ensureSpace = (need) => {
      if (y + need > 278) {
        doc.addPage(210, 297);
        y = 14;
      }
    };

    // Cabecera corporativa
    doc.rect(M, y, W, 22, { fill: theme.fillHeader, stroke: theme.borderCol, lineWidth: 0.4 });
    doc.rect(M, y, 2.5, 22, { fill: '#0F1F2A' });
    doc.text(String(empresa.razon_social || empresa.nombre || 'Vagnora ERP'), M + 6, y + 7, { size: 11, bold: true });
    doc.text(TIPO_TITULO[documento.tipo] || 'DOCUMENTO', M + 6, y + 13, { size: 8, bold: true, color: '#1D5FA8' });
    if (documento.proyecto_nombre) {
      doc.text(`Proyecto: ${documento.proyecto_codigo ? `${documento.proyecto_codigo} · ` : ''}${documento.proyecto_nombre}`, M + 6, y + 18, { size: 8.5, color: theme.mutedCol });
    }
    doc.text(`Estado: ${documento.estado || 'Borrador'}`, M + W - 4, y + 7, { size: 8.5, align: 'right', bold: true });
    if (documento.periodo_desde || documento.periodo_hasta) {
      doc.text(`Período: ${this.fmtDate(documento.periodo_desde) || '-'} a ${this.fmtDate(documento.periodo_hasta) || '-'}`, M + W - 4, y + 13, { size: 8, align: 'right', color: theme.mutedCol });
    }
    if (documento.autor_nombre) {
      doc.text(`Autor: ${documento.autor_nombre}`, M + W - 4, y + 18, { size: 8, align: 'right', color: theme.mutedCol });
    }
    y += 28;

    // Título del documento
    doc.text(String(documento.titulo || 'Sin título'), M, y, { size: 14, bold: true });
    y += 5;
    doc.line(M, y, M + W, y, { color: theme.borderCol, lineWidth: 0.4 });
    y += 6;

    // Bloque de métricas (si hay snapshot)
    const m = documento.metricas || {};
    if (m.tareas_total !== undefined) {
      ensureSpace(22);
      const cols = [
        { lbl: 'Avance', val: `${m.avance_pct || 0}% (${m.tareas_completadas || 0}/${m.tareas_total || 0})` },
        { lbl: 'Atrasadas', val: String(m.tareas_atrasadas || 0) },
        { lbl: 'Puntualidad', val: m.puntualidad_pct !== null && m.puntualidad_pct !== undefined ? `${m.puntualidad_pct}%` : '-' },
        { lbl: 'Horas Reales / Est.', val: `${this.fmtNum(m.horas_reales || 0, 1)} / ${this.fmtNum(m.horas_estimadas || 0, 1)} h` },
      ];
      const cw = W / cols.length;
      cols.forEach((c, i) => {
        const bx = M + i * cw;
        doc.rect(bx + (i ? 1 : 0), y, cw - (i ? 1 : 0), 15, { fill: '#F8FAFC', stroke: theme.borderCol, lineWidth: 0.3 });
        doc.text(c.lbl, bx + 4, y + 5.5, { size: 7.5, color: theme.mutedCol });
        doc.text(c.val, bx + 4, y + 11.5, { size: 9.5, bold: true });
      });
      y += 21;
    }

    // Contenido enriquecido
    const blocks = htmlToBlocks(documento.contenido_html);
    if (!blocks.length) {
      doc.text('Sin contenido redactado.', M, y, { size: 9, color: theme.mutedCol });
    } else {
      for (const b of blocks) {
        if (b.hr) {
          ensureSpace(6);
          doc.line(M, y + 2, M + W, y + 2, { color: theme.borderCol, lineWidth: 0.3 });
          y += 5;
          continue;
        }
        const size = b.heading ? 11 : 9.5;
        const maxW = b.quote ? W - 8 : W;
        const lines = wrapTextMm(b.text, maxW, size, b.heading || b.bold);
        const need = lines.length * (size * 0.48 + 1.2) + 3;
        ensureSpace(need);
        const startY = y;
        y = doc.textBlock(b.text, b.quote ? M + 4 : M, y, maxW, {
          size,
          bold: b.heading || b.bold,
          color: b.quote ? theme.mutedCol : '#1A202C',
        });
        if (b.quote) doc.rect(M, startY - 3, 1.5, Math.max(4, y - startY), { fill: '#1D5FA8' });
        y += b.heading ? 2.5 : 1.5;
      }
    }

    if (Array.isArray(documento.firmas) && documento.firmas.length) {
      y += 4;
      this.stampElectronicSignatures(doc, documento.firmas, { m: M, w: W, y });
    }

    // Pie con fecha de emisión
    doc.text(`Emitido el ${this.fmtDate(new Date().toISOString().slice(0, 10))}`, M, 287, { size: 7.5, color: theme.mutedCol });
  }
}

export const defaultProyectoInformePdfService = new ProyectoInformePdfService();
