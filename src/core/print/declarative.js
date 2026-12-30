import { PdfDocument, PAGE_SIZES_MM, fmtDateAr, fmtNumAr, wrapTextMm } from './pdfBuilder.js';
import {
  drawFiscalSheetHeader,
  drawTicketHeader,
  drawEmpresaBlock,
  stampUnifiedFooter,
  getPrintTheme,
  fmtMoneyAr,
} from './printLayout.js';
import { drawCode128 } from './code128.js';
import { drawEan13 } from './ean13.js';
import { encodeQrMatrix } from './qrEncoder.js';

/**
 * Constructor PDF declarativo (Fase 1 del §12 del roadmap): el servicio devuelve
 * el documento como datos puros y este renderer aplica la plantilla de página
 * con zonas reservadas (encabezado, contenido, código de barras y pie sellado).
 * Ningún bloque puede pisar al siguiente: cada bloque mide su alto real y el
 * cursor solo lo avanza el motor.
 */

const CODIGOS_AFIP = {
  A: { factura: '001', nota_debito: '002', nota_credito: '003' },
  B: { factura: '006', nota_debito: '007', nota_credito: '008' },
  C: { factura: '011', nota_debito: '012', nota_credito: '013' },
  M: { factura: '051', nota_debito: '052', nota_credito: '053' },
  E: { factura: '019', nota_debito: '020', nota_credito: '021' },
};

const LEYENDA_NO_FISCAL = 'DOCUMENTO NO VÁLIDO COMO FACTURA';

/**
 * Resolución única de letra/código/leyenda para venta, compra, remito y ticket.
 * Oficial solo con CAE o CAI vigente y letra fiscal válida; todo lo demás es X/099.
 */
export function resolverLetraFiscal({ tipoComprobante = '', clase = '', cae = '', cai = '', caracter = '' } = {}) {
  const tipo = String(tipoComprobante || '').toUpperCase();
  const claseNorm = clase || (tipo.startsWith('NC') ? 'nota_credito' : tipo.startsWith('ND') ? 'nota_debito' : 'factura');
  const letraRaw = tipo.split('-').pop()?.slice(0, 1).toUpperCase() || '';
  const oficial = Boolean(cae || cai) && CODIGOS_AFIP[letraRaw] && caracter !== 'interno';
  if (!oficial) {
    return { letra: 'X', codAfip: 'COD. 099', subLetra: LEYENDA_NO_FISCAL, esFiscalOficial: false, clase: claseNorm };
  }
  return {
    letra: letraRaw,
    codAfip: `COD. ${CODIGOS_AFIP[letraRaw][claseNorm] || CODIGOS_AFIP[letraRaw].factura}`,
    subLetra: 'COMPROBANTE FISCAL',
    esFiscalOficial: true,
    clase: claseNorm,
  };
}

export function resolverLetraRemito(cai = '') {
  const conCai = Boolean(String(cai || '').trim());
  return {
    letra: conCai ? 'R' : 'X',
    codAfip: conCai ? 'COD. 91' : 'COD. 099',
    subLetra: LEYENDA_NO_FISCAL,
    esFiscalOficial: conCai,
  };
}

function dividirNumero(numero) {
  const raw = String(numero || '').trim();
  const m = raw.match(/^(?:[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+\s+)?(\d{4,5})-(\d{6,8})$/);
  if (m) return { ptoVta: m[1].padStart(4, '0'), cbteNro: m[2] };
  // Sin patrón PV-número no se inventa un punto de venta: el documento se
  // identifica solo con su número completo (secuencias internas sin PV).
  return { ptoVta: null, cbteNro: raw || '-' };
}

function formatearCelda(valor, formato) {
  if (valor === null || valor === undefined) return '';
  if (formato === 'money') return fmtMoneyAr(Number(valor) || 0);
  if (formato === 'num') return fmtNumAr(Number(valor) || 0);
  if (formato === 'date') return fmtDateAr(valor) || String(valor);
  return String(valor);
}

export function renderDocument(spec = {}, emp = {}) {
  const theme = getPrintTheme(emp);
  const borderCol = theme.borderCol;
  const mutedCol = theme.mutedCol;
  const fillHeader = theme.fillHeader;
  const formato = spec.formato || 'A4';
  const pageSpec = PAGE_SIZES_MM[formato] || PAGE_SIZES_MM.A4;
  const isTicket = String(formato).startsWith('ticket');
  const isA5 = formato === 'A5';
  const { w: pageW, h: pageH, margin: m } = pageSpec;
  const w = pageW - m * 2;
  const baseSz = isA5 ? 7.2 : isTicket ? 7.5 : 8.2;
  const barcodePayload = typeof spec.codigoBarras === 'string'
    ? spec.codigoBarras
    : (spec.codigoBarras?.payload || null);
  const barcodeReserve = barcodePayload ? (isTicket ? 13 : 16) : 0;
  const stampReserve = isTicket ? 0 : 6;
  const contentBottom = pageH - m - stampReserve - barcodeReserve;
  const midX = m + w / 2;
  const copias = Array.isArray(spec.copias) && spec.copias.length ? spec.copias : ['ORIGINAL'];

  const doc = new PdfDocument();
  let curY = m;

  const dibujarMarco = () => {
    if (isTicket) return;
    doc.rect(m, m, w, contentBottom + barcodeReserve - m, { stroke: borderCol, lineWidth: 0.85 });
  };

  const dibujarEncabezado = (copyLabel) => {
    const enc = spec.encabezado;
    if (!enc || enc.tipo === null) return m + 2;
    if (enc.tipo === 'empresa') {
      let yEnc = m + 2.5;
      if (copias.length > 1 && copyLabel) {
        doc.text(String(copyLabel), midX, yEnc, { size: baseSz + 0.5, bold: true, align: 'center' });
        yEnc += 4.5;
      }
      const finIzq = drawEmpresaBlock(doc, emp, { x: m + 3, y: yEnc, maxW: w * 0.55, isCompact: true });
      if (enc.titulo) {
        doc.text(String(enc.titulo), m + w - 3, yEnc + 0.5, { size: isA5 ? 10 : 12, bold: true, align: 'right', color: borderCol, maxWidth: w * 0.42 });
      }
      const yLine = Math.max(finIzq, m + 14);
      doc.line(m, yLine, m + w, yLine, { color: borderCol, lineWidth: 0.7 });
      return yLine + 3;
    }
    // fiscal (hoja o ticket)
    const { ptoVta, cbteNro } = enc.sinPuntoDeVenta
      ? { ptoVta: null, cbteNro: String(enc.numero || '-') }
      : (enc.ptoVta && enc.cbteNro)
        ? { ptoVta: enc.ptoVta, cbteNro: enc.cbteNro }
        : dividirNumero(enc.numero || '');
    if (isTicket) {
      const { y } = drawTicketHeader(doc, {
        wMm: pageW,
        m,
        copyLabel: copyLabel || enc.copyLabel || 'ORIGINAL',
        titulo: enc.titulo || '',
        letra: enc.letra || 'X',
        codAfip: enc.codAfip || 'COD. 099',
        ptoVta,
        cbteNro,
        fecha: enc.fecha,
        emp,
      });
      return y;
    }
    const { curY: finHeader } = drawFiscalSheetHeader(doc, {
      m,
      w,
      yTop: m,
      isA5,
      copyLabel: copyLabel || enc.copyLabel || 'ORIGINAL',
      letra: enc.letra || 'X',
      codAfip: enc.codAfip || 'COD. 099',
      subLetra: enc.subLetra || LEYENDA_NO_FISCAL,
      titulo: enc.titulo || '',
      ptoVta,
      cbteNro,
      nroLabel: enc.nroLabel || 'Comp. Nro',
      fecha: enc.fecha,
      extraRightLines: enc.extraRightLines || [],
      emp,
    });
    return finHeader;
  };

  const nuevaPagina = (conEncabezado = false, copyLabel = 'ORIGINAL') => {
    doc.addPage(pageW, pageH);
    dibujarMarco();
    curY = conEncabezado ? dibujarEncabezado(copyLabel) : m + 3;
  };

  const asegurarEspacio = (alto) => {
    if (curY + alto > contentBottom && curY > m + 3) nuevaPagina(false);
  };

  const dibujarContraparte = (cp) => {
    const lineasNombre = wrapTextMm(String(cp.nombre || '-'), w - 6, baseSz, true);
    const lineasDatos = String(cp.datos || []).split('\n').filter(Boolean)
      .flatMap(d => wrapTextMm(d, w - 6, baseSz - 0.5, false));
    const alto = 4 + (cp.rotulo ? 3.4 : 0) + lineasNombre.length * 3.6 + lineasDatos.length * 3.4 + 2;
    asegurarEspacio(alto);
    if (!isTicket) doc.rect(m, curY, w, alto, { stroke: borderCol, lineWidth: 0.55 });
    let y = curY + 2;
    if (cp.rotulo) {
      doc.text(String(cp.rotulo), m + 3, y, { size: baseSz - 0.8, color: mutedCol });
      y += 3.4;
    }
    for (const ln of lineasNombre) { doc.text(ln, m + 3, y, { size: baseSz, bold: true }); y += 3.6; }
    for (const ln of lineasDatos) { doc.text(ln, m + 3, y, { size: baseSz - 0.5, color: mutedCol }); y += 3.4; }
    curY += alto + 3;
  };

  const dibujarTexto = (bloque) => {
    const size = bloque.size || baseSz;
    const alto = wrapTextMm(String(bloque.texto || ''), w - 6, size, Boolean(bloque.bold)).length * (size * 1.25) / 2.83 + 2;
    asegurarEspacio(alto);
    const align = bloque.align || 'left';
    curY = doc.textBlock(String(bloque.texto || ''), m + 3, curY, w - 6, {
      size,
      bold: Boolean(bloque.bold),
      color: bloque.color || '#0F1F2A',
      align,
      lineHeight: 1.25,
    }) + 1.5;
  };

  const dibujarSeccion = (bloque) => {
    const anchoValor = w - 46;
    let lineasTotal = bloque.lineas?.length || 0;
    for (const l of bloque.lineas || []) {
      lineasTotal += Math.max(0, wrapTextMm(String(l.valor ?? ''), anchoValor, baseSz - 0.3, false).length - 1);
    }
    const alto = (bloque.titulo ? 5 : 0) + lineasTotal * 4 + 3;
    asegurarEspacio(alto);
    if (bloque.titulo) {
      doc.text(String(bloque.titulo), m + 3, curY, { size: baseSz, bold: true });
      curY += 5;
    }
    for (const l of bloque.lineas || []) {
      doc.text(`${l.label}:`, m + 3, curY, { size: baseSz - 0.3, bold: true, color: mutedCol, maxWidth: 40 });
      curY = doc.textBlock(String(l.valor ?? '-'), m + 46, curY, anchoValor, { size: baseSz - 0.3, lineHeight: 1.2 });
      curY += 0.6;
    }
    curY += 2;
  };

  const dibujarTabla = (bloque) => {
    const columnas = bloque.columnas || [];
    const filas = bloque.filas || [];
    const totalW = columnas.reduce((s, c) => s + (Number(c.ancho) || 0), 0) || w;
    // La tabla ocupa siempre el ancho útil: achica si sobra y estira si falta
    // (sin estirar quedaban huecos en blanco a la derecha de tablas angostas).
    const escala = (w - 4) / totalW;
    const anchos = columnas.map(c => (Number(c.ancho) || 0) * escala);
    const x0 = m + 2;
    const xs = [];
    let acc = x0;
    for (const aw of anchos) { xs.push(acc); acc += aw; }
    const sizeCelda = baseSz - 0.3;
    const stepLinea = 3.4;

    const dibujarEncabezadoTabla = () => {
      // Rótulos envueltos al ancho de su columna: la banda crece con la mayor
      // cantidad de líneas para que ningún título se corte contra la vecina.
      const sizeEnc = baseSz - 0.4;
      const lineasEnc = columnas.map((c, i) => wrapTextMm(String(c.label || ''), Math.max(8, anchos[i] - 3), sizeEnc, true));
      const altoBanda = Math.max(6, Math.max(...lineasEnc.map(l => l.length), 1) * 3.2 + 2.4);
      doc.rect(m, curY, w, altoBanda, { fill: fillHeader, stroke: borderCol, lineWidth: 0.5 });
      columnas.forEach((c, i) => {
        lineasEnc[i].forEach((ln, k) => {
          doc.text(ln, c.align === 'right' ? xs[i] + anchos[i] - 2 : xs[i] + 1, curY + 1.8 + k * 3.2, {
            size: sizeEnc, bold: true, align: c.align || 'left',
          });
        });
      });
      curY += altoBanda + 1;
    };

    if (bloque.titulo) {
      asegurarEspacio(10);
      doc.text(String(bloque.titulo), m + 3, curY, { size: baseSz, bold: true });
      curY += 5;
    }
    dibujarEncabezadoTabla();

    for (const fila of filas) {
      const textos = columnas.map(c => formatearCelda(typeof c.valor === 'function' ? c.valor(fila) : fila[c.clave], c.formato));
      const lineasPorCol = textos.map((t, i) => wrapTextMm(t, Math.max(8, anchos[i] - 3), sizeCelda, false));
      const rowH = Math.max(5, Math.max(...lineasPorCol.map(l => l.length), 1) * stepLinea + 1.8);
      if (curY + rowH > contentBottom) {
        nuevaPagina(false);
        dibujarEncabezadoTabla();
      }
      columnas.forEach((c, i) => {
        doc.textBlock(textos[i], c.align === 'right' ? xs[i] + 2 : xs[i] + 1, curY + 1.2, Math.max(8, anchos[i] - 3), {
          size: sizeCelda, align: c.align || 'left', lineHeight: 1.15,
        });
      });
      curY += rowH;
    }

    if (columnas.some(c => c.total)) {
      asegurarEspacio(7);
      doc.rect(m, curY, w, 6, { fill: fillHeader, stroke: borderCol, lineWidth: 0.5 });
      columnas.forEach((c, i) => {
        if (!c.total) return;
        const suma = filas.reduce((s, f) => s + (Number(typeof c.valor === 'function' ? c.valor(f) : f[c.clave]) || 0), 0);
        doc.text(formatearCelda(suma, c.formato || 'money'), xs[i] + anchos[i] - 2, curY + 1.8, {
          size: baseSz - 0.4, bold: true, align: 'right',
        });
      });
      curY += 7.5;
    }
    curY += 1.5;
  };

  const dibujarTotales = (bloque) => {
    const lineas = bloque.lineas || [];
    const alto = lineas.length * 4.5 + 8 + 3;
    asegurarEspacio(alto);
    doc.rect(m, curY, w, alto - 3, { stroke: borderCol, lineWidth: 0.6 });
    let y = curY + 2;
    for (const l of lineas) {
      doc.text(String(l.label), m + 3, y, { size: baseSz - 0.3 });
      doc.text(formatearCelda(l.monto, 'money'), m + w - 3, y, { size: baseSz - 0.3, align: 'right' });
      y += 4.5;
    }
    if (bloque.total) {
      doc.rect(m, y, w, 7, { fill: theme.fillTotal, stroke: borderCol, lineWidth: 0.6 });
      doc.text(String(bloque.total.label), m + 3, y + 2, { size: baseSz + 0.3, bold: true, color: theme.totalTextCol });
      doc.text(formatearCelda(bloque.total.monto, 'money'), m + w - 3, y + 2, { size: baseSz + 0.3, bold: true, align: 'right', color: theme.totalTextCol });
    }
    curY += alto;
  };

  const dibujarNotaFiscal = (bloque) => {
    const tieneQr = Boolean(bloque.qrUrl);
    const alto = tieneQr ? 26 : 10;
    asegurarEspacio(alto);
    let y = curY;
    if (bloque.cae) doc.text(`${bloque.caeLabel || 'CAE'} N°: ${bloque.cae}${bloque.vtoCae ? ` · Vto. ${bloque.caeLabel || 'CAE'}: ${fmtDateAr(bloque.vtoCae)}` : ''}`, m + 3, y, { size: baseSz - 0.3, bold: true });
    else if (bloque.cai) doc.text(`CAI N°: ${bloque.cai}${bloque.vtoCai ? ` · Vto. CAI: ${fmtDateAr(bloque.vtoCai)}` : ''}`, m + 3, y, { size: baseSz - 0.3, bold: true });
    if (bloque.leyenda) {
      y += 4;
      doc.textBlock(String(bloque.leyenda), m + 3, y, w - 6, { size: baseSz - 0.8, color: mutedCol, lineHeight: 1.2 });
    }
    if (tieneQr) {
      const matrix = encodeQrMatrix(bloque.qrUrl);
      if (matrix?.length) {
        const qrMm = 20;
        const cell = qrMm / matrix.length;
        const qx = m + w - qrMm - 3;
        for (let r = 0; r < matrix.length; r++) {
          for (let c = 0; c < matrix.length; c++) {
            if (matrix[r][c]) doc.rect(qx + c * cell, curY + r * cell, cell + 0.05, cell + 0.05, { fill: '#000000' });
          }
        }
      }
      curY += alto;
    } else {
      curY = y + 6;
    }
  };

  const dibujarFirmas = (bloque) => {
    asegurarEspacio(24);
    const mitadX = m + w / 2;
    if (bloque.izquierda) {
      doc.text(String(bloque.izquierda), m + 3, curY, { size: baseSz - 0.5, color: mutedCol });
      doc.line(m + 3, curY + 14, mitadX - 4, curY + 14, { color: mutedCol, lineWidth: 0.4 });
      if (bloque.subIzquierda) doc.text(String(bloque.subIzquierda), m + 3, curY + 16, { size: baseSz - 1.2, color: mutedCol });
    }
    if (bloque.derecha) {
      doc.text(String(bloque.derecha), mitadX + 3, curY, { size: baseSz - 0.5, color: mutedCol });
      doc.line(mitadX + 3, curY + 14, m + w - 3, curY + 14, { color: mutedCol, lineWidth: 0.4 });
      if (bloque.subDerecha) doc.text(String(bloque.subDerecha), mitadX + 3, curY + 16, { size: baseSz - 1.2, color: mutedCol });
    }
    curY += 20;
  };

  const dibujarParrafos = (bloque) => {
    for (const item of bloque.items || []) {
      if (item.hr) {
        asegurarEspacio(6);
        doc.line(m, curY + 2, m + w, curY + 2, { color: borderCol, lineWidth: 0.5 });
        curY += 6;
        continue;
      }
      const size = item.heading ? baseSz + 2 : baseSz;
      const xItem = item.quote ? m + 9 : m + 3;
      const anchoItem = w - 6 - (item.quote ? 9 : 0);
      const alto = wrapTextMm(String(item.texto || item.text || ''), anchoItem, size, Boolean(item.heading || item.bold)).length * (size * 1.3) / 2.83 + 2;
      asegurarEspacio(alto);
      curY = doc.textBlock(String(item.texto || item.text || ''), xItem, curY, anchoItem, {
        size,
        bold: Boolean(item.heading || item.bold),
        color: item.quote ? mutedCol : '#0F1F2A',
        lineHeight: 1.3,
      }) + 1.5;
    }
    curY += 2;
  };

  const dibujarMetricas = (bloque) => {
    const items = bloque.items || [];
    const porFila = Math.min(4, Math.max(1, items.length));
    for (let i = 0; i < items.length; i += porFila) {
      const filaItems = items.slice(i, i + porFila);
      asegurarEspacio(16);
      const cw = (w - 6) / porFila;
      filaItems.forEach((it, idx) => {
        const bx = m + 3 + idx * cw;
        doc.rect(bx, curY, cw - 2, 13, { fill: '#F8FAFC', stroke: borderCol, lineWidth: 0.35 });
        doc.text(String(it.label || ''), bx + 3, curY + 2, { size: baseSz - 0.8, color: mutedCol, maxWidth: cw - 8 });
        doc.text(String(it.valor ?? '-'), bx + 3, curY + 7.5, { size: baseSz + 0.8, bold: true, maxWidth: cw - 8 });
      });
      curY += 15;
    }
    curY += 2;
  };

  const dibujarFirmasElectronicas = (bloque) => {
    const firmas = bloque.firmas || [];
    if (!firmas.length) return;
    asegurarEspacio(10);
    doc.text('CONSTANCIA DE FIRMA ELECTRÓNICA (LEY 25.506)', m + 3, curY, { size: baseSz - 0.3, bold: true, color: '#1D5FA8' });
    curY += 5;
    for (const f of firmas) {
      asegurarEspacio(19);
      const invalida = /inval/i.test(String(f.estado || ''));
      const docFra = f.firmante_dni ? ` · ${f.firmante_tipo_doc || 'Doc'}: ${f.firmante_dni}` : '';
      const hashTxt = invalida
        ? 'ALERTA: DOCUMENTO MODIFICADO POST-FIRMA'
        : (f.hash ? `SHA-256: ${String(f.hash).slice(0, 16)}...` : '');
      doc.rect(m, curY, w, 16, { fill: '#F8FAFC', stroke: borderCol, lineWidth: 0.35 });
      doc.text(`${f.firmante_nombre || '-'}${docFra}`, m + 3, curY + 2, { size: baseSz - 0.5, bold: true, maxWidth: w - 8 });
      doc.text(`${f.tipo || f.tipo_firma || 'Firma electrónica'} · ${f.fecha || f.fecha_firma || '-'}`, m + 3, curY + 6.5, { size: baseSz - 0.8, color: mutedCol, maxWidth: w - 8 });
      if (hashTxt) doc.text(hashTxt, m + 3, curY + 11, { size: baseSz - 1, color: invalida ? '#B91C1C' : mutedCol, maxWidth: w - 8 });
      curY += 18.5;
    }
    curY += 2;
  };

  const dibujarEtiquetasCodigo = (bloque) => {
    const items = bloque.items || [];
    for (const it of items) {
      asegurarEspacio(16);
      doc.text(String(it.nombre || '-'), m + 3, curY + 1.5, { size: baseSz + 0.8, bold: true, maxWidth: 92 });
      doc.text(String(it.codigo || ''), m + 3, curY + 6.5, { size: baseSz - 0.3, color: mutedCol, maxWidth: 92 });
      const bcX = m + 98;
      const bcW = Math.min(78, m + w - 6 - bcX);
      const drawn = drawEan13(doc, it.codigo, bcX, curY, bcW, 9, { fill: '#0F172A' })
        || drawCode128(doc, it.codigo, bcX, curY, bcW, 9, { fill: '#0F172A' });
      if (!drawn) doc.text(`(sin barcode válido: ${it.codigo})`, bcX, curY + 4, { size: baseSz - 0.8, color: mutedCol });
      curY += 13;
      doc.line(m + 2, curY, m + w - 5, curY, { color: borderCol, lineWidth: 0.4 });
      curY += 3;
    }
  };

  const dibujarImagen = (bloque) => {
    if (!bloque.dataUrl) return;
    const maxW = Math.min(Number(bloque.anchoMm) || 60, w - 6);
    const maxH = Number(bloque.altoMm) || 45;
    asegurarEspacio(maxH + 4);
    let drawn = null;
    try { drawn = doc.drawImage(bloque.dataUrl, m + 3, curY, maxW, maxH); } catch { drawn = null; }
    curY += (Number(drawn?.hMm) || maxH) + 3;
  };

  const dibujarBloque = (bloque) => {
    switch (bloque?.tipo) {
      case 'tabla': dibujarTabla(bloque); break;
      case 'seccion': dibujarSeccion(bloque); break;
      case 'totales': dibujarTotales(bloque); break;
      case 'notaFiscal': dibujarNotaFiscal(bloque); break;
      case 'firmas': dibujarFirmas(bloque); break;
      case 'parrafos': dibujarParrafos(bloque); break;
      case 'metricas': dibujarMetricas(bloque); break;
      case 'firmasElectronicas': dibujarFirmasElectronicas(bloque); break;
      case 'etiquetasCodigo': dibujarEtiquetasCodigo(bloque); break;
      case 'imagen': dibujarImagen(bloque); break;
      case 'texto':
      default:
        if (bloque?.texto) dibujarTexto(bloque);
        break;
    }
  };

  const dibujarCodigoBarrasEnUltimaPagina = () => {
    if (!barcodePayload || !doc.pages.length) return;
    doc.current = doc.pages[doc.pages.length - 1];
    const zoneTop = contentBottom + 1.5;
    const bcW = Math.min(120, w * 0.72);
    if (drawCode128(doc, barcodePayload, m + (w - bcW) / 2, zoneTop, bcW, isTicket ? 7 : 8.5, { fill: '#0F172A' })) {
      doc.text(barcodePayload, midX, zoneTop + (isTicket ? 8.8 : 10.8), {
        size: baseSz - 1.6, align: 'center', color: mutedCol,
      });
    }
  };

  for (const copyLabel of copias) {
    nuevaPagina(true, copyLabel);
    curY += 3;
    if (spec.contraparte) dibujarContraparte(spec.contraparte);
    for (const bloque of spec.bloques || []) dibujarBloque(bloque);
    if (spec.anulado) {
      asegurarEspacio(12);
      doc.line(m + 18, curY, m + w - 18, curY, { color: '#B91C1C', lineWidth: 0.7 });
      doc.text('ANULADO', midX, curY + 2, { size: isA5 ? 12 : 15, bold: true, align: 'center', color: '#B91C1C' });
      doc.line(m + 18, curY + 9, m + w - 18, curY + 9, { color: '#B91C1C', lineWidth: 0.7 });
      curY += 12;
    }
    dibujarCodigoBarrasEnUltimaPagina();
  }

  if (!isTicket) {
    doc.stampAllPages((pageNum, totalPages, page) => {
      const anchoUtil = page.wMm - m * 2;
      const y = page.hMm - m - 1.5;
      const txt = [spec.pieTexto || '', `Emitido: ${fmtDateAr(new Date().toISOString().slice(0, 10))}`, `Página ${pageNum} de ${totalPages}`]
        .filter(Boolean).join(' · ');
      if (txt) doc.text(txt, m + anchoUtil / 2, y, { size: 7.2, color: mutedCol, align: 'center', maxWidth: anchoUtil });
    });
  }

  return doc.toBuffer();
}
