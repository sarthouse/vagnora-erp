import { fmtDateAr, fmtNumAr } from '../../../core/print/pdfBuilder.js';

/**
 * Fase 6 (§12): contrato y documento de proyecto como spec declarativo.
 * El contenido ya vive como HTML almacenado: es su propio snapshot.
 */

function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function htmlToBlocks(html) {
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

function bloquesContenido(html) {
  const blocks = htmlToBlocks(html);
  if (!blocks.length) return [{ tipo: 'texto', texto: 'Sin contenido redactado.' }];
  return [{ tipo: 'parrafos', items: blocks }];
}

function bloquesFirmas(firmas) {
  if (!Array.isArray(firmas) || !firmas.length) return [];
  return [{ tipo: 'firmasElectronicas', firmas }];
}

export function specDocumento(docData = {}, emp = {}) {
  const bloques = [];
  const lineasDoc = [
    { label: 'Estado', valor: docData.estado || '-' },
    ...(docData.autor_nombre ? [{ label: 'Autor', valor: docData.autor_nombre }] : []),
    ...(docData.periodo_desde || docData.periodo_hasta
      ? [{ label: 'Período', valor: `${fmtDateAr(docData.periodo_desde) || '-'} a ${fmtDateAr(docData.periodo_hasta) || '-'}` }]
      : []),
  ];
  bloques.push({ tipo: 'seccion', titulo: 'Documento', lineas: lineasDoc });

  const m = docData.metricas || {};
  if (m.tareas_total !== undefined) {
    bloques.push({
      tipo: 'metricas',
      items: [
        { label: 'Avance', valor: `${m.avance_pct || 0}% (${m.tareas_completadas || 0}/${m.tareas_total || 0})` },
        { label: 'Atrasadas', valor: String(m.tareas_atrasadas || 0) },
        { label: 'Puntualidad', valor: m.puntualidad_pct !== null && m.puntualidad_pct !== undefined ? `${m.puntualidad_pct}%` : '-' },
        { label: 'Horas Reales / Est.', valor: `${fmtNumAr(m.horas_reales || 0, 1)} / ${fmtNumAr(m.horas_estimadas || 0, 1)} h` },
      ],
    });
  }

  bloques.push(...bloquesContenido(docData.contenido_html));
  bloques.push(...bloquesFirmas(docData.firmas));

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: docData.titulo || 'Documento' },
    contraparte: docData.proyecto_nombre ? {
      rotulo: 'Proyecto:',
      nombre: docData.proyecto_nombre,
      datos: docData.proyecto_codigo ? `Código: ${docData.proyecto_codigo}` : '',
    } : null,
    bloques,
    codigoBarras: null,
    anulado: /cancelad/i.test(String(docData.estado || '')),
  };
}

export function specContrato(ctr = {}, firmas = [], emp = {}) {
  const bloques = [
    {
      tipo: 'seccion',
      titulo: 'Contrato',
      lineas: [
        { label: 'Número', valor: ctr.numero || '-' },
        { label: 'Estado', valor: ctr.estado || '-' },
        ...(ctr.fecha_inicio ? [{ label: 'Vigencia', valor: `${fmtDateAr(ctr.fecha_inicio) || '-'} a ${fmtDateAr(ctr.fecha_fin) || '-'}` }] : []),
      ],
    },
    ...bloquesContenido(ctr.documento_html),
    ...bloquesFirmas(firmas),
    { tipo: 'firmas', izquierda: 'Firma de la contraparte', derecha: 'Firma de la empresa' },
  ];

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: ctr.titulo || 'Contrato' },
    contraparte: ctr.contacto_nombre ? {
      rotulo: 'Contraparte:',
      nombre: ctr.contacto_nombre,
      datos: ctr.proyecto_nombre ? `Proyecto: ${ctr.proyecto_nombre}` : '',
    } : null,
    bloques,
    codigoBarras: null,
    anulado: /cancelad/i.test(String(ctr.estado || '')),
  };
}
