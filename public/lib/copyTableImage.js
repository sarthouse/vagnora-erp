import { fmtMoney, fmtNum, claseMargenPct } from './format.js';

const TONOS_MARGEN_IMG = {
  'badge-ok': { fondo: '#dcfce7', texto: '#166534' },
  'badge-warn': { fondo: '#fef9c3', texto: '#854d0e' },
  'badge-danger': { fondo: '#fee2e2', texto: '#991b1b' },
};

export function copiarTablaComoImagen({ titulo = 'Tabla', subtitulo = '', columnas = [], filas: filasSel = [], cfg = {}, nombreArchivo = 'copia.png' } = {}) {
  return new Promise((resolve, reject) => {

    const escala = 2;
    const pad = 16;
    const altoFila = 26;
    const altoTitulo = 34;
    const anchoTotal = columnas.reduce((s, c) => s + c.ancho, 0) + pad * 2;
    const canvas = document.createElement('canvas');
    canvas.width = anchoTotal * escala;
    canvas.height = (altoTitulo + altoFila * (filasSel.length + 1) + pad * 2) * escala;
    const ctx = canvas.getContext('2d');
    ctx.scale(escala, escala);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, anchoTotal, canvas.height / escala);
    ctx.fillStyle = '#111827';
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(titulo, pad, pad + altoTitulo / 2 - 4);
    ctx.font = '400 12px system-ui, sans-serif';
    ctx.fillStyle = '#6b7280';
    if (subtitulo) ctx.fillText(subtitulo, pad, pad + altoTitulo - 8);

    let y = pad + altoTitulo;
    const dibujarFila = (items, esHeader) => {
      let x = pad;
      for (let ci = 0; ci < columnas.length; ci++) {
        const col = columnas[ci];
        if (esHeader) {
          ctx.fillStyle = '#f3f4f6';
          ctx.fillRect(x, y, col.ancho, altoFila);
        }
        ctx.font = esHeader ? '600 12px system-ui, sans-serif' : '13px system-ui, sans-serif';
        ctx.fillStyle = esHeader ? '#374151' : '#111827';
        const txt = esHeader ? col.label : (col.texto ? String(col.texto(items)) : (col.money ? fmtMoney(items[col.key]) : (col.pct ? `${fmtNum(items[col.key], 1)}%` : (col.num ? fmtNum(items[col.key]) : String(items[col.key] ?? '')))));
        const txtCorto = txt.length > 34 ? txt.slice(0, 33) + '…' : txt;
        if (col.align === 'right') {
          ctx.textAlign = 'right';
          ctx.fillText(txtCorto, x + col.ancho - 8, y + altoFila / 2 + 1);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(txtCorto, x + 8, y + altoFila / 2 + 1);
        }
        x += col.ancho;
      }
      ctx.textAlign = 'left';
      y += altoFila;
    };

    dibujarFila(null, true);
    let zebra = false;
    for (const f of filasSel) {
      const y0 = y;
      const clase = f.margen_pct >= Number(cfg.margen_verde_min_pct ?? 20) ? 'badge-ok'
        : f.margen_pct >= Number(cfg.margen_amarillo_min_pct ?? 10) ? 'badge-warn' : 'badge-danger';
      const tono = TONOS_MARGEN_IMG[clase];
      let x = pad;
      if (zebra) {
        ctx.fillStyle = '#f9fafb';
        ctx.fillRect(x, y0, anchoTotal - pad * 2, altoFila);
      }
      for (const col of columnas) {
        if (col.margen) {
          ctx.fillStyle = tono.fondo;
          ctx.fillRect(x, y0, col.ancho, altoFila);
        }
        x += col.ancho;
      }
      ctx.fillStyle = '#111827';
      ctx.font = '13px system-ui, sans-serif';
      x = pad;
      for (const col of columnas) {
        const esMargen = !!col.margen;
        ctx.fillStyle = esMargen ? tono.texto : (col.color || '#111827');
        ctx.font = (esMargen || col.negrita) ? '600 13px system-ui, sans-serif' : '13px system-ui, sans-serif';
        const txt = col.texto ? String(col.texto(f)) : (col.money ? fmtMoney(f[col.key]) : (col.pct ? `${fmtNum(f[col.key], 1)}%` : (col.num ? fmtNum(f[col.key]) : (col.key === 'nombre' ? `${f.nombre}${f.sku ? ` (${f.sku})` : ''}` : String(f[col.key] ?? '')))));
        const txtCorto = txt.length > 36 ? txt.slice(0, 35) + '…' : txt;
        if (col.align === 'right') {
          ctx.textAlign = 'right';
          ctx.fillText(txtCorto, x + col.ancho - 8, y0 + altoFila / 2 + 1);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(txtCorto, x + 8, y0 + altoFila / 2 + 1);
        }
        x += col.ancho;
      }
      ctx.textAlign = 'left';
      zebra = !zebra;
      y += altoFila;
    }

    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error('No se pudo generar la imagen.'));
      try {
        if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          return resolve('copiada');
        }
        throw new Error('clipboard no disponible');
      } catch {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        return resolve('descargada');
      }
    }, 'image/png');
  });
}

const TONO_POR_CLASE = {
  'badge-ok': { fondo: '#dcfce7', texto: '#166534' },
  'badge-warn': { fondo: '#fef9c3', texto: '#854d0e' },
  'badge-danger': { fondo: '#fee2e2', texto: '#991b1b' },
};

/**
 * Comparativo transpuesto: conceptos en filas y un producto/modelo por columna,
 * con signo explícito (lo que suma y lo que descuenta) y el margen destacado.
 */
export function copiarComparativoComoImagen({ titulo = 'Comparativo', subtitulo = '', filas = [], cfg = {}, nombreArchivo = 'comparativo.png' } = {}) {
  return new Promise((resolve, reject) => {
    const escala = 2;
    const pad = 16;
    const altoFila = 26;
    const altoTitulo = subtitulo ? 52 : 34;
    const anchoConcepto = 230;
    const anchoCol = 150;
    const anchoTotal = anchoConcepto + anchoCol * filas.length + pad * 2;
    const conceptos = [
      { label: 'Precio normal', signo: '+', valor: f => Number(f.precio_lista ?? f.precio ?? 0), negrita: true },
      { label: 'Descuento', signo: '−', valor: f => Number(f.precio_lista ?? f.precio ?? 0) - Number(f.precio ?? 0), ocultarSiCero: true },
      { label: 'Precio cobrado', signo: '=', valor: f => Number(f.precio ?? 0), negrita: true },
      { label: 'IIBB', signo: '−', valor: f => Number(f.iibb || 0) },
      { label: 'Comisión', signo: '−', valor: f => Number(f.comision || 0) },
      { label: 'Financiación', signo: '−', valor: f => Number(f.financiacion || 0) },
      { label: 'Adquisición', signo: '−', valor: f => Number(f.adquisicion || 0) },
      { label: 'Envío', signo: '−', valor: f => Number(f.envio || 0) },
      { label: 'Gestión', signo: '−', valor: f => Number(f.gestion || 0) },
      { label: 'Costo del producto', signo: '−', valor: f => Number(f.costo_civa ?? f.costo_neto ?? 0) },
      { label: 'MARGEN', signo: '=', valor: f => Number(f.margen || 0), margen: true },
      { label: 'Margen %', signo: '', valor: f => Number(f.margen_pct || 0), margen: true, pct: true },
    ];
    const canvas = document.createElement('canvas');
    canvas.width = anchoTotal * escala;
    canvas.height = (altoTitulo + altoFila * (conceptos.length + 1) + pad * 2) * escala;
    const ctx = canvas.getContext('2d');
    ctx.scale(escala, escala);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, anchoTotal, canvas.height / escala);
    ctx.fillStyle = '#111827';
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(titulo, pad, pad + 17);
    if (subtitulo) {
      ctx.font = '400 12px system-ui, sans-serif';
      ctx.fillStyle = '#6b7280';
      ctx.fillText(subtitulo, pad, pad + 40);
    }
    let y = pad + altoTitulo;
    // Encabezado: concepto + un modelo por columna
    ctx.fillStyle = '#f3f4f6';
    ctx.fillRect(pad, y, anchoTotal - pad * 2, altoFila);
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillStyle = '#374151';
    ctx.textAlign = 'left';
    ctx.fillText('Concepto', pad + 8, y + altoFila / 2 + 1);
    let x = pad + anchoConcepto;
    for (const f of filas) {
      let nombreCol = String(f.nombre || '').replace(/\s*\(promedio\)\s*$/, '');
      ctx.textAlign = 'right';
      while (nombreCol.length > 1 && ctx.measureText(nombreCol).width > anchoCol - 16) {
        nombreCol = nombreCol.slice(0, -1);
      }
      if (ctx.measureText(nombreCol).width > anchoCol - 16) nombreCol = '';
      const txtCol = nombreCol ? (nombreCol !== String(f.nombre || '').replace(/\s*\(promedio\)\s*$/, '') ? nombreCol + '…' : nombreCol) : '…';
      ctx.fillText(txtCol, x + anchoCol - 8, y + altoFila / 2 + 1);
      x += anchoCol;
    }
    ctx.textAlign = 'left';
    y += altoFila;

    let zebra = false;
    for (const concepto of conceptos) {
      const esMargen = !!concepto.margen;
      if (zebra && !esMargen) {
        ctx.fillStyle = '#f9fafb';
        ctx.fillRect(pad, y, anchoTotal - pad * 2, altoFila);
      }
      ctx.font = esMargen || concepto.negrita ? '600 13px system-ui, sans-serif' : '13px system-ui, sans-serif';
      ctx.fillStyle = '#111827';
      ctx.fillText(concepto.label, pad + 8, y + altoFila / 2 + 1);
      let x2 = pad + anchoConcepto;
      for (const f of filas) {
        const valor = concepto.valor(f);
        if (esMargen) {
          const tono = TONO_POR_CLASE[claseMargenPct(f.margen_pct, cfg)] || TONO_POR_CLASE['badge-ok'];
          ctx.fillStyle = tono.fondo;
          ctx.fillRect(x2, y, anchoCol, altoFila);
          ctx.fillStyle = tono.texto;
        } else {
          ctx.fillStyle = '#111827';
        }
        ctx.font = esMargen || concepto.negrita ? '600 13px system-ui, sans-serif' : '13px system-ui, sans-serif';
        const txt = concepto.pct ? `${fmtNum(valor, 1)}%` : fmtMoney(valor);
        const txtFinal = concepto.ocultarSiCero && Number(valor || 0) === 0 ? '-' : txt;
        ctx.textAlign = 'right';
        ctx.fillText(txtFinal, x2 + anchoCol - 8, y + altoFila / 2 + 1);
        x2 += anchoCol;
      }
      ctx.textAlign = 'left';
      zebra = !zebra;
      y += altoFila;
    }

    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error('No se pudo generar la imagen.'));
      try {
        if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          return resolve('copiada');
        }
        throw new Error('clipboard no disponible');
      } catch {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        return resolve('descargada');
      }
    }, 'image/png');
  });
}

