import { fmtNumAr } from '../../../core/print/pdfBuilder.js';
import { DocumentoLogisticoPdf } from '../../../core/print/basePrintDocument.js';
import { getRecetaById } from '../services/recetaService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function parseRichHtmlBlocks(html) {
  const src = String(html || '').trim();
  if (!src) return [];
  const normalized = src
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr)>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<\s*h[1-4][^>]*>/gi, '##H##');

  const rawLines = normalized.split(/\r?\n/);
  const blocks = [];
  for (let line of rawLines) {
    const isHeading = line.includes('##H##');
    const isBoldOnly = !isHeading && /<\s*(strong|b)\b/i.test(line) && line.replace(/<\s*(strong|b)[^>]*>[\s\S]*?<\/\s*(strong|b)\s*>/gi, '').replace(/<[^>]+>/g, '').trim() === '';
    line = decodeHtmlEntities(line.replace(/##H##/g, '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!line) continue;
    blocks.push({ text: line, heading: isHeading, bold: isHeading || isBoldOnly });
  }
  return blocks;
}

export class RecetaPdfService extends DocumentoLogisticoPdf {
  constructor(deps = {}) {
    super(deps);
    this.getRecetaById = deps.getRecetaById || getRecetaById;
    this.getEmpresaConfig = deps.getEmpresaConfig || getEmpresaConfig;
  }

  buildFicha(recetaId, { conCostos = true } = {}) {
    const data = this.getRecetaById(Number(recetaId));
    if (!data) return null;
    const empresa = this.getEmpresaConfig();
    return this.render(data, empresa, { conCostos });
  }

  buildDocument(doc, data = {}, empresa = {}, { conCostos = true } = {}) {
    const { receta, etapas = [], lineas = [], desgloseVariantes = [] } = data;
    const theme = this.resolveTheme(empresa);
    const fmtMoneyPdf = (n) => this.fmtMoney(n);

    doc.addPage(210, 297);
  const M = 12;
  const W = 210 - M * 2;
  let y = 11;

  const ensureSpace = (needMm) => {
    if (y + needMm > 279) {
      doc.addPage(210, 297);
      y = 14;
      return true;
    }
    return false;
  };

  const totalDias = etapas.reduce((s, et) => s + Number(et.dias_estimados || 0), 0);

  // Cabecera ejecutiva compacta con barra lateral de acento
  const headH = 25;
  doc.rect(M, y, W, headH, { fill: theme.fillHeader, stroke: '#CBD5E1', lineWidth: 0.4 });
  doc.rect(M, y, 2.5, headH, { fill: '#0F1F2A' });
  const hasProdImg = Boolean(receta.plantilla_imagen);
  const rightBoxW = hasProdImg ? 26 : 0;
  const textW = W - 10 - rightBoxW;

  if (hasProdImg) {
    doc.rect(M + W - 26, y + 2, 23, 21, { fill: '#FFFFFF', stroke: '#E2E8F0', lineWidth: 0.3 });
    doc.drawImage(receta.plantilla_imagen, M + W - 25, y + 3, 21, 19);
  }

  const empresaLabel = empresa.nombre_fantasia || empresa.razon_social || 'Vagnora ERP';
  doc.text(empresaLabel, M + 6, y + 3.5, { size: 8.5, bold: true, color: '#475569' });

  const modeBadge = conCostos ? 'FICHA TÉCNICA Y COSTOS' : 'FICHA TÉCNICA · TALLER';
  doc.text(modeBadge, M + W - rightBoxW - 4, y + 3.5, { size: 7.5, bold: true, color: '#475569', align: 'right' });

  doc.text(receta.nombre || 'Receta', M + 6, y + 8.5, { size: 13, bold: true, color: '#0F172A' });
  const prodLine = `Producto: ${receta.plantilla_nombre || ''}${receta.plantilla_codigo ? ` [${receta.plantilla_codigo}]` : ''}${receta.producto_nombre ? ` · ${receta.producto_nombre}` : ''}`;
  doc.text(prodLine.slice(0, 88), M + 6, y + 15.2, { size: 8.5, color: '#1E293B' });

  const subParts = [
    receta.referencia ? `Ref: ${receta.referencia}` : '',
    `Etapas: ${etapas.length}`,
    totalDias > 0 ? `Plazo est.: ${totalDias} d` : '',
    `Insumos: ${lineas.length}`,
  ].filter(Boolean);
  doc.text(subParts.join(' · '), M + 6, y + 20, { size: 8, color: '#64748B' });
  y += headH + 4;

  // Texto enriquecido de Ficha Técnica
  const richBlocks = parseRichHtmlBlocks(receta.ficha_tecnica_html);
  if (richBlocks.length > 0) {
    ensureSpace(16);
    doc.rect(M, y, W, 6.5, { fill: '#0F1F2A' });
    doc.text('ESPECIFICACIONES Y FICHA TÉCNICA', M + 3, y + 1.6, { size: 8.2, bold: true, color: '#FFFFFF' });
    y += 8.5;
    for (const blk of richBlocks) {
      ensureSpace(10);
      y = doc.textBlock(blk.text, M + 2, y, W - 4, {
        size: blk.heading ? 9.5 : 8.5,
        bold: blk.bold,
        color: blk.heading ? '#0F172A' : '#1E293B',
        lineHeight: 1.32,
      });
      y += blk.heading ? 1.2 : 0.6;
    }
    y += 3;
  } else if (receta.notas) {
    ensureSpace(14);
    doc.rect(M, y, W, 6.5, { fill: '#0F1F2A' });
    doc.text('NOTAS TÉCNICAS', M + 3, y + 1.6, { size: 8.2, bold: true, color: '#FFFFFF' });
    y += 8.5;
    y = doc.textBlock(receta.notas, M + 2, y, W - 4, { size: 8.5, color: '#1E293B' });
    y += 3;
  }

  // Secuencia de Etapas y Procesos
  if (etapas.length > 0) {
    ensureSpace(16);
    doc.rect(M, y, W, 6.5, { fill: '#0F1F2A' });
    doc.text('SECUENCIA DE ETAPAS Y PROCESOS', M + 3, y + 1.6, { size: 8.2, bold: true, color: '#FFFFFF' });
    y += 7.5;

    const hasRichEtapas = etapas.some(et => Boolean(et.imagen_data) || Boolean(et.descripcion));
    if (!hasRichEtapas) {
      // Tabla compacta cuando las etapas no tienen descripción ni imagen
      doc.rect(M, y, W, 6, { fill: theme.fillHeader, stroke: '#CBD5E1', lineWidth: 0.3 });
      doc.text('Orden / Etapa', M + 2, y + 1.5, { size: 7.8, bold: true });
      doc.text('Taller', M + 86, y + 1.5, { size: 7.8, bold: true });
      doc.text('Plazo Est.', M + (conCostos ? 156 : W - 3), y + 1.5, { size: 7.8, bold: true, align: 'right' });
      if (conCostos) {
        doc.text('Costo / u.', M + W - 2, y + 1.5, { size: 7.8, bold: true, align: 'right' });
      }
      y += 6.2;

      etapas.forEach((et, idx) => {
        ensureSpace(6);
        if (idx % 2 === 1) doc.rect(M, y, W, 5.6, { fill: '#F8FAFC' });
        doc.line(M, y + 5.6, M + W, y + 5.6, { color: '#E2E8F0', lineWidth: 0.25 });
        doc.text(`${et.orden}. ${et.nombre}`, M + 2, y + 1.4, { size: 8.2, bold: true, color: '#0F172A' });
        doc.text(et.taller_nombre || 'Interno', M + 86, y + 1.4, { size: 8, color: '#475569' });
        doc.text(`${et.dias_estimados || 0} d`, M + (conCostos ? 156 : W - 3), y + 1.4, { size: 8, color: '#475569', align: 'right' });
        if (conCostos) {
          const c = Number(et.costo_unidad || 0);
          doc.text(c > 0 ? fmtMoneyPdf(c) : '-', M + W - 2, y + 1.4, { size: 8, bold: c > 0, color: '#0F172A', align: 'right' });
        }
        y += 5.6;
      });
      y += 4;
    } else {
      for (const et of etapas) {
        const hasEtImg = Boolean(et.imagen_data);
        const blockH = hasEtImg ? 24 : (et.descripcion ? 13.5 : 8.5);
        ensureSpace(blockH + 2.5);
        doc.rect(M, y, W, blockH, { fill: '#FFFFFF', stroke: '#CBD5E1', lineWidth: 0.35 });

        const infoW = hasEtImg ? W - 30 : W - 6;
        doc.text(`${et.orden}. ${et.nombre}`, M + 3, y + 2, { size: 9, bold: true, color: '#0F172A' });
        const metaParts = [
          `${et.dias_estimados || 0} d est.`,
          et.taller_nombre ? `Taller: ${et.taller_nombre}` : '',
          conCostos && Number(et.costo_unidad) > 0 ? `Costo/u: ${fmtMoneyPdf(et.costo_unidad)}` : '',
        ].filter(Boolean);
        doc.text(metaParts.join(' · '), M + 3, y + 6, { size: 7.8, color: '#475569' });
        if (et.descripcion) {
          doc.textBlock(et.descripcion, M + 3, y + 10, infoW, { size: 8, color: '#334155', lineHeight: 1.2 });
        }
        if (hasEtImg) {
          doc.drawImage(et.imagen_data, M + W - 25, y + 1.5, 22, blockH - 3);
        }
        y += blockH + 2;
      }
      y += 3;
    }
  }

  // Insumos y Materiales
  ensureSpace(18);
  doc.rect(M, y, W, 6.5, { fill: '#0F1F2A' });
  doc.text('LISTA DE INSUMOS / MATERIALES', M + 3, y + 1.6, { size: 8.2, bold: true, color: '#FFFFFF' });
  y += 7.5;

  const drawInsumosHeader = () => {
    doc.rect(M, y, W, 6, { fill: theme.fillHeader, stroke: '#CBD5E1', lineWidth: 0.3 });
    if (conCostos) {
      doc.text('Insumo', M + 2, y + 1.5, { size: 7.6, bold: true });
      doc.text('Etapa', M + 58, y + 1.5, { size: 7.6, bold: true });
      doc.text('Variantes', M + 84, y + 1.5, { size: 7.6, bold: true });
      doc.text('Cant.', M + 131, y + 1.5, { size: 7.6, bold: true, align: 'right' });
      doc.text('UDM', M + 134, y + 1.5, { size: 7.6, bold: true });
      doc.text('Costo/u', M + 163, y + 1.5, { size: 7.6, bold: true, align: 'right' });
      doc.text('Subtotal', M + W - 2, y + 1.5, { size: 7.6, bold: true, align: 'right' });
    } else {
      doc.text('Insumo', M + 2, y + 1.5, { size: 7.8, bold: true });
      doc.text('Etapa', M + 72, y + 1.5, { size: 7.8, bold: true });
      doc.text('Cant.', M + 122, y + 1.5, { size: 7.8, bold: true, align: 'right' });
      doc.text('UDM', M + 126, y + 1.5, { size: 7.8, bold: true });
      doc.text('Variantes', M + 148, y + 1.5, { size: 7.8, bold: true });
    }
    y += 6.2;
  };

  drawInsumosHeader();
  if (lineas.length === 0) {
    doc.text('Sin insumos cargados en esta receta.', M + 2, y + 2, { size: 8.5, color: '#64748B' });
    y += 8;
  } else {
    lineas.forEach((l, idx) => {
      if (ensureSpace(7)) drawInsumosHeader();
      if (idx % 2 === 1) doc.rect(M, y, W, 5.6, { fill: '#F8FAFC' });
      doc.line(M, y + 5.6, M + W, y + 5.6, { color: '#E2E8F0', lineWidth: 0.25 });
      const varsTxt = l.variantes?.length
        ? l.variantes.map(v => (typeof v === 'string' ? v : `${v.atributo}: ${v.valor}`)).join(', ')
        : 'Todas';
      if (conCostos) {
        doc.text(String(l.producto_nombre || '').slice(0, 34), M + 2, y + 1.3, { size: 7.8 });
        doc.text(String(l.etapa_nombre || '-').slice(0, 15), M + 58, y + 1.3, { size: 7.6, color: '#475569' });
        doc.text(varsTxt.slice(0, 22), M + 84, y + 1.3, { size: 7.4, color: l.variantes?.length ? '#0F172A' : '#64748B' });
        doc.text(fmtNumAr(l.coeficiente, 4), M + 131, y + 1.3, { size: 7.8, align: 'right' });
        doc.text(String(l.udm_receta || l.udm || '').slice(0, 8), M + 134, y + 1.3, { size: 7.4, color: '#475569' });
        doc.text(fmtMoneyPdf(l.precio), M + 163, y + 1.3, { size: 7.8, align: 'right' });
        doc.text(fmtMoneyPdf(l.costo_par), M + W - 2, y + 1.3, { size: 7.8, bold: true, align: 'right' });
      } else {
        doc.text(String(l.producto_nombre || '').slice(0, 42), M + 2, y + 1.3, { size: 8 });
        doc.text(String(l.etapa_nombre || '-').slice(0, 22), M + 72, y + 1.3, { size: 7.8, color: '#475569' });
        doc.text(fmtNumAr(l.coeficiente, 4), M + 122, y + 1.3, { size: 8, align: 'right' });
        doc.text(String(l.udm_receta || l.udm || ''), M + 126, y + 1.3, { size: 7.8, color: '#475569' });
        doc.text(varsTxt.slice(0, 26), M + 148, y + 1.3, { size: 7.8, color: l.variantes?.length ? '#0F172A' : '#64748B' });
      }
      y += 5.6;
    });
  }

  if (conCostos && desgloseVariantes.length > 0) {
    ensureSpace(22);
    y += 4;
    doc.rect(M, y, W, 6.5, { fill: '#0F1F2A' });
    doc.text('DESGLOSE DE COSTOS POR VARIANTE', M + 3, y + 1.6, { size: 8.2, bold: true, color: '#FFFFFF' });
    y += 7.5;

    const drawVarHeader = () => {
      doc.rect(M, y, W, 6, { fill: theme.fillHeader, stroke: '#CBD5E1', lineWidth: 0.3 });
      doc.text('Variante', M + 2, y + 1.5, { size: 7.8, bold: true });
      doc.text('Materiales / u.', M + 116, y + 1.5, { size: 7.8, bold: true, align: 'right' });
      doc.text('Procesos / u.', M + 150, y + 1.5, { size: 7.8, bold: true, align: 'right' });
      doc.text('Costo Total / u.', M + W - 2, y + 1.5, { size: 7.8, bold: true, align: 'right' });
      y += 6.2;
    };
    drawVarHeader();
    desgloseVariantes.forEach((dv, idx) => {
      if (ensureSpace(6.5)) drawVarHeader();
      if (idx % 2 === 1) doc.rect(M, y, W, 5.6, { fill: '#F8FAFC' });
      doc.line(M, y + 5.6, M + W, y + 5.6, { color: '#E2E8F0', lineWidth: 0.25 });
      doc.text(String(dv.nombre || '').slice(0, 52), M + 2, y + 1.3, { size: 8, bold: true, color: '#0F172A' });
      doc.text(fmtMoneyPdf(dv.materiales), M + 116, y + 1.3, { size: 8, align: 'right' });
      doc.text(fmtMoneyPdf(dv.procesos), M + 150, y + 1.3, { size: 8, align: 'right' });
      doc.text(fmtMoneyPdf(dv.total), M + W - 2, y + 1.3, { size: 8.2, bold: true, color: '#0F172A', align: 'right' });
      y += 5.6;
    });
  }

  if (conCostos) {
    ensureSpace(20);
    y += 4;
    const matCost = Number(receta.costo_materiales ?? data.costoMateriales ?? data.costoBase ?? 0);
    const procCost = Number(receta.costo_procesos ?? data.costoProcesos ?? 0);
    const totCost = Number((matCost + procCost).toFixed(2));
    const hasDesglose = desgloseVariantes.length > 0;
    const boxW = 86;
    const boxX = M + W - boxW;
    doc.rect(boxX, y, boxW, 18.5, { fill: '#FFFFFF', stroke: '#CBD5E1', lineWidth: 0.4 });
    doc.text(hasDesglose ? 'Materiales prom. / u.:' : 'Materiales / u.:', boxX + 3, y + 2.2, { size: 8.2, color: '#475569' });
    doc.text(fmtMoneyPdf(matCost), boxX + boxW - 3, y + 2.2, { size: 8.2, align: 'right' });
    doc.text('Procesos / u.:', boxX + 3, y + 6.8, { size: 8.2, color: '#475569' });
    doc.text(fmtMoneyPdf(procCost), boxX + boxW - 3, y + 6.8, { size: 8.2, align: 'right' });
    doc.rect(boxX, y + 11.2, boxW, 7.3, { fill: theme.fillHeader, stroke: '#CBD5E1', lineWidth: 0.3 });
    doc.text(hasDesglose ? 'COSTO PROMEDIO / U.:' : 'COSTO TOTAL / U.:', boxX + 3, y + 13, { size: 8.6, bold: true, color: '#0F172A' });
    doc.text(fmtMoneyPdf(totCost), boxX + boxW - 3, y + 13, { size: 9, bold: true, color: '#0F172A', align: 'right' });
  }

    this.stampFooter(doc, empresa, { margin: M });
  }
}

export const defaultRecetaPdfService = new RecetaPdfService();

export function buildRecetaFichaPdf(recetaId, { conCostos = true } = {}) {
  return defaultRecetaPdfService.buildFicha(recetaId, { conCostos });
}
