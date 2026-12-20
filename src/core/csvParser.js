/**
 * Parser CSV canónico sin dependencias: soporta `,` o `;`, campos
 * entrecomillados (con comillas escapadas `""` y saltos de línea dentro
 * del campo), encabezado opcional y mapeo por nombre o índice.
 * Es la única implementación CSV del repo: xlsxEngine, conciliación
 * bancaria y pdfToolkit delegan acá.
 */

export function detectarDelimitadorCsv(texto) {
  const primera = String(texto || '').split(/\r?\n/)[0] || '';
  const comas = (primera.match(/,/g) || []).length;
  const puntosComa = (primera.match(/;/g) || []).length;
  return puntosComa > comas ? ';' : ',';
}

/** Parsea texto CSV a filas de strings (respeta comillas y saltos internos). */
export function parseCsvRows(text) {
  const limpio = String(text || '').replace(/^\uFEFF/, '');
  if (!limpio.trim()) return [];
  const delim = detectarDelimitadorCsv(limpio);
  const filas = [];
  let fila = [];
  let celda = '';
  let enComillas = false;
  for (let i = 0; i < limpio.length; i++) {
    const ch = limpio[i];
    if (enComillas) {
      if (ch === '"') {
        if (limpio[i + 1] === '"') { celda += '"'; i++; }
        else enComillas = false;
      } else celda += ch;
    } else if (ch === '"' && celda === '') {
      enComillas = true;
    } else if (ch === delim) {
      fila.push(celda); celda = '';
    } else if (ch === '\n') {
      fila.push(celda); celda = '';
      filas.push(fila); fila = [];
    } else if (ch !== '\r') {
      celda += ch;
    }
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  return filas.filter((f) => f.some((c) => String(c || '').trim() !== ''));
}

export function normalizarNombreColumna(nombre) {
  return String(nombre || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

/** Monto en formato AR (`1.234,56`) o plano (`1234.56` / `1234,56`). */
export function parseMontoCsv(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  let t = String(raw).replace(/[$\s]/g, '');
  if (t.includes(',') && t.includes('.')) t = t.replace(/\./g, '').replace(',', '.');
  else if (t.includes(',')) t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

export function parseFechaCsv(raw) {
  const t = String(raw || '').trim();
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return '';
}

export const ALIAS_COLUMNA_CSV = Object.freeze({
  fecha: ['fecha', 'date', 'dia'],
  concepto: ['concepto', 'descripcion', 'detalle', 'description', 'glosa'],
  referencia: ['referencia', 'reference', 'nro', 'numero', 'comprobante'],
  monto: ['monto', 'importe', 'amount', 'valor'],
  debe: ['debe', 'debito', 'egreso', 'salida'],
  haber: ['haber', 'credito', 'ingreso', 'entrada'],
  saldo: ['saldo', 'balance', 'saldo_parcial'],
});

/**
 * Parser de extracto bancario: filas CSV a movimientos
 * {fecha, descripcion, referencia, monto, saldo_parcial, periodo}.
 * Debe/haber se combinan en monto = haber − debe.
 */
export function parseCsvExtracto(csvText, mapping = {}) {
  const filas = parseCsvRows(csvText);
  if (!filas.length) return [];

  const esHeader = (celda) => {
    const n = normalizarNombreColumna(celda);
    return Object.values(ALIAS_COLUMNA_CSV).some((alias) => alias.includes(n));
  };
  const header = filas[0].some(esHeader) ? filas[0] : null;
  const datos = header ? filas.slice(1) : filas;

  const resolverIndice = (campo) => {
    const mapVal = mapping?.[campo];
    if (typeof mapVal === 'number' && Number.isInteger(mapVal)) return mapVal;
    if (typeof mapVal === 'string' && mapVal.trim()) {
      if (header) {
        const buscado = normalizarNombreColumna(mapVal);
        const idx = header.findIndex((h) => normalizarNombreColumna(h) === buscado);
        if (idx >= 0) return idx;
      }
      const n = Number(mapVal);
      if (Number.isInteger(n)) return n;
    }
    if (header) {
      const aliases = ALIAS_COLUMNA_CSV[campo] || [];
      const idx = header.findIndex((h) => aliases.includes(normalizarNombreColumna(h)));
      if (idx >= 0) return idx;
    }
    return null;
  };

  const idxFecha = resolverIndice('fecha') ?? 0;
  const idxConcepto = resolverIndice('concepto') ?? 1;
  const idxReferencia = resolverIndice('referencia');
  const idxMonto = resolverIndice('monto');
  const idxDebe = resolverIndice('debe');
  const idxHaber = resolverIndice('haber');
  const idxSaldo = resolverIndice('saldo');

  const movimientos = [];
  for (const cols of datos) {
    const fecha = parseFechaCsv(cols[idxFecha]);
    if (!fecha) continue;
    let monto = 0;
    if (idxDebe !== null && idxHaber !== null && idxDebe !== undefined && idxHaber !== undefined) {
      monto = parseMontoCsv(cols[idxHaber]) - parseMontoCsv(cols[idxDebe]);
    } else if (idxMonto !== null && idxMonto !== undefined) {
      monto = parseMontoCsv(cols[idxMonto]);
    } else if (cols.length >= 4) {
      monto = parseMontoCsv(cols[3]) - parseMontoCsv(cols[2]);
    } else {
      monto = parseMontoCsv(cols[cols.length - 1]);
    }
    monto = Number(monto.toFixed(2));
    if (!Number.isFinite(monto) || monto === 0) continue;
    const referencia = idxReferencia !== null && idxReferencia !== undefined
      ? String(cols[idxReferencia] || '').trim()
      : (cols.length >= 4 && idxMonto === 2 ? '' : String(cols[2] || '').trim());
    movimientos.push({
      fecha,
      descripcion: String(cols[idxConcepto] || 'Movimiento bancario').trim() || 'Movimiento bancario',
      referencia,
      monto,
      saldo_parcial: idxSaldo !== null && idxSaldo !== undefined ? parseMontoCsv(cols[idxSaldo]) : 0,
      periodo: fecha.slice(0, 7),
    });
  }
  return movimientos;
}
