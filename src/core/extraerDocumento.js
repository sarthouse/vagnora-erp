import { inflateSync } from 'node:zlib';
import { extraerEntradasZip } from './xlsxEngine.js';
import { parseCsvRows } from './csvParser.js';
import { sanitizeRichHtml } from './sanitize.js';

/**
 * Importador local de documentos sin dependencias: extrae texto plano /
 * HTML mínimo de .docx, .pptx, .csv, .txt, .md y .html reutilizando el
 * lector ZIP propio (zlib). Los formatos Office se leen de su XML interno
 * sin librerías: se pierde formato rico (estilos, imágenes, animaciones).
 */

function decodificarEntidadesXml(texto) {
  return String(texto || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n) || 0))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => String.fromCodePoint(parseInt(n, 16) || 0))
    .replace(/&amp;/g, '&');
}

function escaparHtml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function textoDesdeXmlParrafos(xml, etiquetaParrafo) {
  const parrafos = [];
  const regex = new RegExp(`<${etiquetaParrafo}[\\s>]`, 'g');
  let m;
  const aperturas = [];
  while ((m = regex.exec(xml)) !== null) aperturas.push(m.index);
  for (const inicio of aperturas) {
    const fin = xml.indexOf(`</${etiquetaParrafo}>`, inicio);
    const bloque = fin >= 0 ? xml.slice(inicio, fin) : xml.slice(inicio);
    const textos = [...bloque.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>|<w:t[^>]*>([\s\S]*?)<\/w:t>/g)]
      .map((mm) => decodificarEntidadesXml(mm[1] ?? mm[2] ?? ''));
    const linea = textos.join('').trim();
    if (linea) parrafos.push(linea);
  }
  return parrafos;
}

function htmlDesdeParrafos(parrafos) {
  return parrafos.map((p) => `<p>${escaparHtml(p)}</p>`).join('\n');
}

function tituloDesdeTexto(texto, nombreArchivo) {
  const primera = String(texto || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (primera) return primera.slice(0, 120);
  return String(nombreArchivo || 'Documento importado').replace(/\.[^.]+$/, '').slice(0, 120) || 'Documento importado';
}

/**
 * Extracción liviana de texto de PDF (§38): infla los streams y rescata los
 * operadores de texto (Tj/TJ) tal cual —sin fuentes/ToUnicode ni OCR—. Si
 * el PDF codifica el texto con fuentes complejas, devuelve lo que se pueda
 * (best-effort): la búsqueda degrada a nombre de archivo, nunca rompe.
 */
export function extraerTextoPdf(buffer) {
  const buf = Buffer.from(buffer || '');
  const partes = [];
  const streamRe = /stream\r?\n/g;
  let m;
  while ((m = streamRe.exec(buf.toString('latin1'))) !== null) {
    const inicio = m.index + m[0].length;
    const fin = buf.indexOf('endstream', inicio);
    if (fin < 0) continue;
    const crudo = buf.subarray(inicio, fin);
    let contenido = null;
    try { contenido = inflateSync(crudo).toString('latin1'); } catch { contenido = crudo.toString('latin1'); }
    if (!/\bTj\b|\bTJ\b/.test(contenido)) continue;
    // Literales (…) con escapes y octales, en orden de aparición.
    const literales = [...contenido.matchAll(/\((?:\\.|[^\\()])*\)/g)].map((mm) => {
      const inner = mm[0].slice(1, -1);
      return inner
        .replace(/\\([nrtbf()\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[c] || c))
        .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
    });
    // Hex strings <...> en operadores TJ/Tj (sin los del diccionario del stream).
    const hexes = [...contenido.matchAll(/<([0-9a-fA-F\s]{4,})>/g)].map((mm) => {
      const hexLimpio = mm[1].replace(/\s+/g, '');
      let salida = '';
      for (let i = 0; i + 1 < hexLimpio.length; i += 2) {
        const byte = parseInt(hexLimpio.slice(i, i + 2), 16);
        if (byte >= 32 && byte < 127) salida += String.fromCharCode(byte);
      }
      return salida;
    }).filter((s) => s.trim().length >= 2);
    const linea = [...literales, ...hexes].join('').trim();
    if (linea) partes.push(linea);
  }
  return partes.join('\n').replace(/[ \t]{2,}/g, ' ').trim();
}

export function extraerTextoDocumento({ buffer, nombreArchivo = '' } = {}) {
  if (!buffer || !Buffer.from(buffer).length) throw new Error('El archivo está vacío o no se pudo leer.');
  const buf = Buffer.from(buffer);
  const nombre = String(nombreArchivo || '');
  const ext = nombre.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';

  if (ext === 'pdf') {
    const textoPlano = extraerTextoPdf(buf);
    if (!textoPlano) throw new Error('El PDF no tiene texto extraíble (puede ser escaneado/imagen).');
    const parrafos = textoPlano.split(/\n/).map((p) => p.trim()).filter(Boolean);
    return {
      formato: 'pdf',
      titulo: tituloDesdeTexto(textoPlano, nombre),
      texto_plano: textoPlano,
      contenido_html: sanitizeRichHtml(htmlDesdeParrafos(parrafos.length ? parrafos : [textoPlano])),
    };
  }

  if (ext === 'txt' || ext === 'md') {
    const texto = buf.toString('utf8').replace(/^\uFEFF/, '');
    const parrafos = texto.split(/\n\s*\n/).map((p) => p.replace(/\n/g, ' ').trim()).filter(Boolean);
    return {
      formato: ext,
      titulo: tituloDesdeTexto(texto, nombre),
      texto_plano: texto,
      contenido_html: sanitizeRichHtml(htmlDesdeParrafos(parrafos.length ? parrafos : [texto.trim()])),
    };
  }

  if (ext === 'html' || ext === 'htm') {
    const crudo = buf.toString('utf8');
    const cuerpo = crudo.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] || crudo;
    const tituloTag = crudo.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    const contenido = sanitizeRichHtml(cuerpo);
    const textoPlano = contenido.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      formato: 'html',
      titulo: tituloDesdeTexto(tituloTag ? decodificarEntidadesXml(tituloTag) : textoPlano, nombre),
      texto_plano: textoPlano,
      contenido_html: contenido,
    };
  }

  if (ext === 'csv') {
    const filas = parseCsvRows(buf.toString('utf8'));
    if (!filas.length) throw new Error('El archivo CSV está vacío.');
    const tabla = `<table>${filas.map((f) => `<tr>${f.map((c) => `<td>${escaparHtml(c)}</td>`).join('')}</tr>`).join('')}</table>`;
    return {
      formato: 'csv',
      titulo: tituloDesdeTexto(filas[0]?.join(' · '), nombre),
      texto_plano: filas.map((f) => f.join('\t')).join('\n'),
      contenido_html: sanitizeRichHtml(tabla),
    };
  }

  if (ext === 'docx' || ext === 'pptx') {
    let entradas;
    try {
      entradas = extraerEntradasZip(buf, ext === 'docx'
        ? (n) => n === 'word/document.xml'
        : (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    } catch {
      throw new Error(`El archivo .${ext} no es un ZIP válido o está dañado.`);
    }
    if (ext === 'docx') {
      const xml = entradas.get('word/document.xml')?.toString('utf8') || '';
      if (!xml) throw new Error('El documento Word no contiene texto (word/document.xml ausente).');
      const parrafos = textoDesdeXmlParrafos(xml, 'w:p');
      if (!parrafos.length) throw new Error('El documento Word no contiene párrafos de texto.');
      return {
        formato: 'docx',
        titulo: tituloDesdeTexto(parrafos[0], nombre),
        texto_plano: parrafos.join('\n'),
        contenido_html: sanitizeRichHtml(htmlDesdeParrafos(parrafos)),
      };
    }
    const nombres = [...entradas.keys()].sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml/)?.[1] || 0);
      return na - nb;
    });
    if (!nombres.length) throw new Error('La presentación no contiene diapositivas con texto.');
    const bloques = [];
    const textos = [];
    for (const nombreEntrada of nombres) {
      const xml = entradas.get(nombreEntrada)?.toString('utf8') || '';
      const parrafos = textoDesdeXmlParrafos(xml, 'a:p');
      const nro = Number(nombreEntrada.match(/slide(\d+)\.xml/)?.[1] || bloques.length + 1);
      bloques.push(`<h2>${escaparHtml(`Diapositiva ${nro}`)}</h2>`, ...parrafos.map((p) => `<p>${escaparHtml(p)}</p>`));
      textos.push(`Diapositiva ${nro}`, ...parrafos);
    }
    return {
      formato: 'pptx',
      titulo: tituloDesdeTexto(textos.find((t) => !/^Diapositiva \d+$/.test(t)) || '', nombre),
      texto_plano: textos.join('\n'),
      contenido_html: sanitizeRichHtml(bloques.join('\n')),
    };
  }

  throw new Error(`Formato no soportado para importar: .${ext || 'sin extensión'}. Usá .docx, .pptx, .csv, .txt, .md o .html.`);
}
