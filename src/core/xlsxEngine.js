import zlib from 'node:zlib';

/**
 * Motor XLSX mínimo sin dependencias (ZIP + XML con zlib).
 * Lectura: primera hoja como array de filas de strings (sharedStrings e inlineStr).
 * Escritura: ZIP almacenado (sin compresión) con CRC32, celdas inlineStr para
 * textos y numéricas para números — compatible con Excel/LibreOffice.
 */

const XML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXml(str) {
  return str
    .replace(/&(amp|lt|gt|quot|apos);/g, (m, e) => XML_ENTITIES[e] || m)
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)));
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function readZipEntries(buf, targetNames) {
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Archivo XLSX inválido: no se encontró el índice del ZIP.');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const result = new Map();

  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const compression = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
    const name = buf.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);

    if (!targetNames || targetNames.has(name)) {
      const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      const rawSlice = buf.subarray(dataStart, dataStart + compSize);
      const content = compression === 8 ? zlib.inflateRawSync(rawSlice) : rawSlice;
      result.set(name, content);
    }

    cdOffset += 46 + nameLen + extraLen + commentLen;
  }

  return result;
}

function colRefToIndex(ref) {
  const letters = ref.replace(/\d+/g, '');
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function colIndexToLetters(idx) {
  let n = idx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const strings = [];
  const siRegex = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRegex.exec(xml)) !== null) {
    const inner = m[1];
    const tParts = [];
    const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let tm;
    while ((tm = tRegex.exec(inner)) !== null) {
      tParts.push(decodeXml(tm[1]));
    }
    strings.push(tParts.join(''));
  }
  return strings;
}

/**
 * Lee la primera hoja de un .xlsx en memoria.
 * @param {Buffer} buf Contenido completo del archivo .xlsx
 * @returns {Array<Array<string>>} Filas de la primera hoja
 */
function argbToHex(v) {
  const raw = String(v || '').trim();
  if (!/^(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})$/.test(raw)) return null;
  return `#${raw.slice(-6).toUpperCase()}`;
}

/** styles.xml: fuentes (negrita/cursiva/color), rellenos y bordes por índice. */
function parseStylesXml(xml) {
  const out = { fonts: [], fills: [], borders: [], xfs: [] };
  if (!xml) return out;
  for (const m of xml.matchAll(/<font>([\s\S]*?)<\/font>/g)) {
    const inner = m[1];
    out.fonts.push({
      bold: /<b[\s/>]/.test(inner),
      italic: /<i[\s/>]/.test(inner),
      color: argbToHex(/\brgb="([^"]+)"/.exec(inner)?.[1]),
    });
  }
  for (const m of xml.matchAll(/<fill>([\s\S]*?)<\/fill>/g)) {
    const fg = /<fgColor[^>]*\brgb="([^"]+)"/.exec(m[1]);
    out.fills.push(fg ? argbToHex(fg[1]) : null);
  }
  const borderWidth = (style) => ({ thin: 1, hair: 1, dotted: 1, dashed: 1, double: 2, medium: 2, thick: 3 }[style] || 1);
  for (const m of xml.matchAll(/<border\b[^>]*>([\s\S]*?)<\/border>/g)) {
    let chosen = null;
    for (const edge of ['left', 'right', 'top', 'bottom']) {
      const em = new RegExp(`<${edge}\\b([^>]*)>([\\s\\S]*?)</${edge}>`).exec(m[1]);
      if (!em) continue;
      const style = /\bstyle="([^"]+)"/.exec(em[1])?.[1];
      if (!style) continue;
      chosen = { color: argbToHex(/\brgb="([^"]+)"/.exec(em[2])?.[1]) || '#9AA3AD', width: borderWidth(style) };
      break;
    }
    out.borders.push(chosen);
  }
  const xfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] || '';
  for (const m of xfsBlock.matchAll(/<xf\b([^>]*?)(?:\/>|>)/g)) {
    const attrs = m[1];
    out.xfs.push({
      fontId: Number(/\bfontId="(\d+)"/.exec(attrs)?.[1] || 0),
      fillId: Number(/\bfillId="(\d+)"/.exec(attrs)?.[1] || 0),
      borderId: Number(/\bborderId="(\d+)"/.exec(attrs)?.[1] || 0),
    });
  }
  return out;
}

function styleObjFromXf(styles, xfIdx) {
  if (xfIdx === null || xfIdx === undefined) return null;
  const xf = styles.xfs[xfIdx];
  if (!xf) return null;
  const font = styles.fonts[xf.fontId] || {};
  const style = {};
  if (font.bold) style.bold = true;
  if (font.italic) style.italic = true;
  if (font.color) style.fgHex = font.color;
  if (xf.fillId >= 2 && styles.fills[xf.fillId]) style.bgHex = styles.fills[xf.fillId];
  const borde = xf.borderId > 0 ? styles.borders[xf.borderId] : null;
  if (borde) { style.bordeColor = borde.color; style.bordeAncho = borde.width; }
  return Object.keys(style).length ? style : null;
}

function parseSheetRows(sheetXmlRaw, sharedStrings, collectStyles = false) {
  // Las celdas de estilo sin valor vienen auto-cerradas (<c .../>): el regex de
  // filas/celdas las salteaba y desalineaba las columnas siguientes.
  const sheetXml = String(sheetXmlRaw || '').replace(/<c\b([^>]*?)\s*\/>/g, '<c$1></c>');

  const rows = [];
  const styleIdxRows = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRegex.exec(sheetXml)) !== null) {
    const row = [];
    const styleRow = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cm;
    while ((cm = cellRegex.exec(rm[1])) !== null) {
      const attrs = cm[1];
      const body = cm[2];
      const rMatch = /\br="([A-Z]+\d+)"/.exec(attrs);
      const tMatch = /\bt="([^"]+)"/.exec(attrs);
      const colIdx = rMatch ? colRefToIndex(rMatch[1]) : row.length;
      const cellType = tMatch ? tMatch[1] : '';

      let val = '';
      if (cellType === 'inlineStr') {
        const tParts = [];
        const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRegex.exec(body)) !== null) tParts.push(decodeXml(tm[1]));
        val = tParts.join('');
      } else {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
        if (vMatch) {
          const rawV = decodeXml(vMatch[1]);
          val = cellType === 's' ? (sharedStrings[Number(rawV)] ?? '') : rawV;
        }
      }

      const sMatch = collectStyles ? /\bs="(\d+)"/.exec(attrs) : null;
      while (row.length < colIdx) { row.push(''); styleRow.push(null); }
      row[colIdx] = val;
      styleRow[colIdx] = sMatch ? Number(sMatch[1]) : null;
    }
    if (row.length > 0) {
      rows.push(row);
      styleIdxRows.push(styleRow);
    }
  }
  return collectStyles ? { rows, styleIdxRows } : rows;
}

export function readXlsxRowsFromBuffer(buf) {
  const buffer = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const entries = readZipEntries(buffer, new Set(['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']));
  const sheetBuf = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetBuf) throw new Error('El XLSX no contiene la primera hoja (sheet1.xml).');
  const ssBuf = entries.get('xl/sharedStrings.xml');
  const sharedStrings = ssBuf ? parseSharedStrings(ssBuf.toString('utf8')) : [];
  return parseSheetRows(sheetBuf.toString('utf8'), sharedStrings);
}

/**
 * Lee todas las hojas de un .xlsx en memoria, en el orden del libro.
 * @param {Buffer} buf Contenido completo del archivo .xlsx
 * @returns {Record<string, Array<Array<string>>>} nombre de hoja -> filas
 */
function readAllSheetsStyled(buf) {
  const buffer = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const entries = readZipEntries(buffer, null);
  const workbookXml = entries.get('xl/workbook.xml')?.toString('utf8') || '';
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const relMap = new Map();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*)>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[1])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(m[1])?.[1];
    if (id && target) relMap.set(id, target.startsWith('xl/') ? target : `xl/${target.replace(/^\//, '')}`);
  }
  const ssBuf = entries.get('xl/sharedStrings.xml');
  const sharedStrings = ssBuf ? parseSharedStrings(ssBuf.toString('utf8')) : [];
  const styles = parseStylesXml(entries.get('xl/styles.xml')?.toString('utf8') || '');
  const sheets = {};
  for (const m of workbookXml.matchAll(/<sheet\b([^>]*)>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[1])?.[1];
    const rid = /\br:id="([^"]+)"/.exec(m[1])?.[1] || /\bid="([^"]+)"/.exec(m[1])?.[1];
    const entryName = rid ? relMap.get(rid) : null;
    const sheetBuf = entryName ? entries.get(entryName) : null;
    if (!name || !sheetBuf) continue;
    const { rows, styleIdxRows } = parseSheetRows(sheetBuf.toString('utf8'), sharedStrings, true);
    const styleCache = new Map();
    const styleRows = styleIdxRows.map(srow => (srow || []).map(xfIdx => {
      if (xfIdx === null || xfIdx === undefined) return null;
      if (!styleCache.has(xfIdx)) styleCache.set(xfIdx, styleObjFromXf(styles, xfIdx));
      return styleCache.get(xfIdx);
    }));
    sheets[decodeXml(name)] = { rows, styles: styleRows };
  }
  return sheets;
}

export function readXlsxSheetsFromBuffer(buf) {
  const styled = readAllSheetsStyled(buf);
  const sheets = {};
  for (const [name, data] of Object.entries(styled)) sheets[name] = data.rows;
  return sheets;
}

/**
 * Lee todas las hojas con estilos por celda (negrita, cursiva, colores de
 * texto/fondo y borde completo de la celda cuando la planilla lo define).
 * @returns {Record<string, {rows: Array<Array<string>>, styles: Array<Array<object|null>>}>}
 */
export function readXlsxSheetsStyledFromBuffer(buf) {
  return readAllSheetsStyled(buf);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC32 estándar de ZIP, exportado para verificación en tests. */
export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStoredBuffer(entries) {
  const DOS_TIME = 0;
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const chunks = [];
  const centrals = [];
  let offset = 0;

  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += 30 + nameBuf.length + data.length;
  }

  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, cd, eocd]);
}

const FORMULA_FN_EN = {
  SUMA: 'SUM', PROMEDIO: 'AVERAGE', AVG: 'AVERAGE', MIN: 'MIN', MAX: 'MAX',
  CONTAR: 'COUNT', 'CONTAR.SI': 'COUNTIF', 'SUMAR.SI': 'SUMIF', SI: 'IF',
  'SI.ERROR': 'IFERROR', Y: 'AND', O: 'OR', NO: 'NOT', REDONDEAR: 'ROUND',
  ABS: 'ABS', RAIZ: 'SQRT', POTENCIA: 'POWER', ENTERO: 'INT', RESIDUO: 'MOD',
  CONCATENAR: 'CONCATENATE', MAYUSC: 'UPPER', MINUSC: 'LOWER', LARGO: 'LEN',
  HOY: 'TODAY', AHORA: 'NOW', TRANSPONER: 'TRANSPOSE',
};

/**
 * Traduce una formula en espanol al ingles para OOXML: quita el `=` inicial,
 * reemplaza nombres de funcion solo ante `(` y convierte `;` en `,` como
 * separador de argumentos, siempre fuera de las cadenas entre comillas.
 */
export function translateFormulaToEn(raw = '', { rowOffset = 0 } = {}) {
  let str = String(raw || '');
  if (str.startsWith('=')) str = str.slice(1);
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < str.length) {
    const ch = str[i];
    if (inStr) {
      out += ch;
      if (ch === '"') {
        if (str[i + 1] === '"') { out += '"'; i += 2; continue; }
        inStr = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') { inStr = true; out += ch; i += 1; continue; }
    if (ch === ';') { out += ','; i += 1; continue; }
    const refM = rowOffset ? /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)/.exec(str.slice(i)) : null;
    if (refM && !/[A-Za-z0-9_.(]/.test(str[i + refM[0].length] || '')) {
      out += `${refM[1]}${refM[2].toUpperCase()}${refM[3]}${Number(refM[4]) + rowOffset}`;
      i += refM[0].length;
      continue;
    }
    const m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(str.slice(i));
    if (m) {
      const name = m[0];
      out += str[i + name.length] === '(' ? (FORMULA_FN_EN[name.toUpperCase()] || name) : name;
      i += name.length;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function sanitizarNombreHoja(nombre, usados, fallback = 'Datos') {
  let base = String(nombre || '').replace(/[\\/?*\[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || fallback;
  if (!usados.has(base.toLowerCase())) { usados.add(base.toLowerCase()); return base; }
  for (let n = 2; n < 1000; n++) {
    const sufijo = ` (${n})`;
    const candidato = `${base.slice(0, 31 - sufijo.length)}${sufijo}`;
    if (!usados.has(candidato.toLowerCase())) { usados.add(candidato.toLowerCase()); return candidato; }
  }
  return base;
}

const COLORES_NOMBRADOS_XLSX = { yellow: '#FEF9C3', green: '#DCFCE7', blue: '#DBEAFE', red: '#FEE2E2' };
function colorArgb(v) {
  if (!v) return null;
  let raw = String(v).trim();
  if (COLORES_NOMBRADOS_XLSX[raw.toLowerCase()]) raw = COLORES_NOMBRADOS_XLSX[raw.toLowerCase()];
  const hex = /^#?([0-9a-f]{6})$/i.exec(raw)?.[1] || /^#?([0-9a-f]{3})$/i.exec(raw)?.[1]?.split('').map(c => c + c).join('');
  return hex ? `FF${hex.toUpperCase()}` : null;
}

const ERROR_XLSX_MAP = { '#DIV/0!': '#DIV/0!', '#CICLO!': '#REF!', '#ERROR!': '#VALUE!', '#DESBORDAMIENTO!': '#SPILL!' };

/**
 * Escribe filas como XLSX (sin compresion). Modo clasico: filas planas como
 * texto inline/numeros. Modo rico (solapas con `columnas`): primera fila =
 * encabezados, resto = datos, con estilos deduplicados, freeze panes y
 * celdas formula (`<f>`) con valor cacheado opcional por coordenada A1 de datos.
 * @param {Array<Array<string|number>>} rows
 * @param {{ sheetName?: string, sheets?: Array<object> }} [opts]
 * @returns {Buffer}
 */
export function writeXlsxBuffer(rows = [], { sheetName = 'Datos', sheets = null } = {}) {
  const usados = new Set();
  const hojasRaw = (Array.isArray(sheets) && sheets.length) ? sheets : [{ name: sheetName, rows }];
  const hojas = hojasRaw.map((sh, idx) => {
    const esRica = Array.isArray(sh?.columnas) || Array.isArray(sh?.filas) || (sh?.estilos && typeof sh.estilos === 'object');
    return {
      nombre: sanitizarNombreHoja(sh?.nombre || sh?.name || sh?.sheetName || (esRica ? `Hoja ${idx + 1}` : 'Datos'), usados, esRica ? `Hoja ${idx + 1}` : 'Datos'),
      esRica,
      columnas: esRica && Array.isArray(sh.columnas) ? sh.columnas : null,
      filas: esRica ? (Array.isArray(sh.filas) ? sh.filas : []) : (Array.isArray(sh.rows) ? sh.rows : []),
      estilos: esRica && sh.estilos && typeof sh.estilos === 'object' ? sh.estilos : {},
      freezeRows: Math.max(0, Math.min(10, Number(sh?.freezeRows) || 0)),
      freezeCols: Math.max(0, Math.min(6, Number(sh?.freezeCols) || 0)),
      cachedValues: esRica && sh.cachedValues && typeof sh.cachedValues === 'object' ? sh.cachedValues : null,
    };
  });

  // Registro de estilos deduplicado (fonts/fills/borders/numFmts/cellXfs).
  const fonts = [{ bold: false, italic: false, color: null }];
  const fontPorClave = new Map([['0|0|', 0]]);
  const fills = [null, null];
  const fillPorClave = new Map([['none', 0], ['gray125', 1]]);
  const borders = [{ color: null, width: 0 }];
  const bordePorClave = new Map([['|0', 0]]);
  const numFmtPorCodigo = new Map();
  let proxNumFmtId = 164;
  const cellXfs = [{ fontId: 0, fillId: 0, borderId: 0, numFmtId: 0, align: null }];
  const xfPorClave = new Map([['0|0|0|0|', 0]]);

  const fmtIdPara = (st) => {
    const fmt = String(st?.fmt || '');
    const custom = fmt === 'custom' ? String(st.customFmt || '').replaceAll('{v}', '0.00') : '';
    const fijo = {
      number: '#,##0.00',
      currency: '"$"#,##0.00',
      accounting: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
      percent: '0.00%',
      units: custom || '#,##0.00',
      date: 'dd/mm/yyyy',
    }[fmt];
    const code = fmt === 'custom' ? (custom || 'General') : fijo;
    if (!code) return 0;
    if (!numFmtPorCodigo.has(code)) numFmtPorCodigo.set(code, proxNumFmtId++);
    return numFmtPorCodigo.get(code);
  };

  const xfParaEstilo = (st) => {
    if (!st || typeof st !== 'object') return 0;
    const colorFont = colorArgb(st.fgHex || st.fg);
    const fontClave = `${st.bold ? 1 : 0}|${st.italic ? 1 : 0}|${colorFont || ''}`;
    if (!fontPorClave.has(fontClave)) { fontPorClave.set(fontClave, fonts.length); fonts.push({ bold: !!st.bold, italic: !!st.italic, color: colorFont }); }
    const fontId = fontPorClave.get(fontClave);

    const fillArgb = colorArgb(st.bgHex || st.bg);
    const fillClave = fillArgb || 'none';
    if (!fillPorClave.has(fillClave)) { fillPorClave.set(fillClave, fills.length); fills.push(fillArgb); }
    const fillId = fillPorClave.get(fillClave);

    const bordeAncho = Math.max(0, Number(st.bordeAncho) || 0);
    const bordeColor = bordeAncho > 0 ? colorArgb(st.bordeColor) : null;
    const bordeClave = `${bordeColor || ''}|${bordeAncho}`;
    if (!bordePorClave.has(bordeClave)) { bordePorClave.set(bordeClave, borders.length); borders.push({ color: bordeColor, width: bordeAncho }); }
    const borderId = bordePorClave.get(bordeClave);

    const numFmtId = fmtIdPara(st);
    const align = ['left', 'center', 'right'].includes(st.align) ? st.align : null;
    const xfClave = `${fontId}|${fillId}|${borderId}|${numFmtId}|${align || ''}`;
    if (!xfPorClave.has(xfClave)) { xfPorClave.set(xfClave, cellXfs.length); cellXfs.push({ fontId, fillId, borderId, numFmtId, align }); }
    return xfPorClave.get(xfClave);
  };

  const celdaXml = (val, ref, styleIdx, cached, esRica) => {
    const sAttr = styleIdx > 0 ? ` s="${styleIdx}"` : '';
    if (esRica && typeof val === 'string' && val.startsWith('=')) {
      let tAttr = '';
      let vXml = '';
      if (cached !== undefined && cached !== null && cached !== '') {
        if (typeof cached === 'number' && Number.isFinite(cached)) vXml = `<v>${cached}</v>`;
        else if (typeof cached === 'boolean') { tAttr = ' t="b"'; vXml = `<v>${cached ? 1 : 0}</v>`; }
        else if (typeof cached === 'string' && cached.startsWith('#')) { tAttr = ' t="e"'; vXml = `<v>${ERROR_XLSX_MAP[cached] || '#VALUE!'}</v>`; }
        else { tAttr = ' t="str"'; vXml = `<v>${escapeXml(String(cached))}</v>`; }
      }
      return `<c r="${ref}"${sAttr}${tAttr}><f>${escapeXml(translateFormulaToEn(val, { rowOffset: esRica ? 1 : 0 }))}</f>${vXml}</c>`;
    }
    if (typeof val === 'boolean') return `<c r="${ref}"${sAttr} t="b"><v>${val ? 1 : 0}</v></c>`;
    if (typeof val === 'number' && Number.isFinite(val)) return `<c r="${ref}"${sAttr}><v>${val}</v></c>`;
    if (val === null || val === undefined || val === '') {
      return styleIdx > 0 ? `<c r="${ref}"${sAttr}/>` : '';
    }
    return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(val))}</t></is></c>`;
  };

  const paneXml = (h) => {
    if (!h.esRica || (!h.freezeRows && !h.freezeCols)) return '';
    const ySplit = h.freezeRows + 1;
    const topLeft = `${colIndexToLetters(h.freezeCols)}${ySplit + 1}`;
    const activePane = h.freezeCols > 0 ? 'bottomRight' : 'bottomLeft';
    const attrs = [
      h.freezeCols > 0 ? `xSplit="${h.freezeCols}"` : '',
      `ySplit="${ySplit}"`,
      `topLeftCell="${topLeft}"`,
      `activePane="${activePane}"`,
      'state="frozen"',
    ].filter(Boolean).join(' ');
    return `<sheetViews><sheetView workbookViewId="0"><pane ${attrs}/><selection pane="${activePane}" activeCell="${topLeft}" sqref="${topLeft}"/></sheetView></sheetViews>`;
  };

  const sheetXmlDe = (h) => {
    const rowXml = (excelRow, valores, conEstilos) => {
      const cells = [];
      (valores || []).forEach((val, ci) => {
        const dataRow = excelRow - (h.esRica ? 1 : 0);
        const coordDatos = `${colIndexToLetters(ci)}${dataRow}`;
        const styleIdx = conEstilos ? xfParaEstilo(h.estilos?.[coordDatos]) : 0;
        if (!h.esRica && (val === null || val === undefined || val === '')) return;
        cells.push(celdaXml(val, `${colIndexToLetters(ci)}${excelRow}`, styleIdx, h.cachedValues?.[coordDatos], h.esRica));
      });
      return `<row r="${excelRow}">${cells.join('')}</row>`;
    };
    let rowsXml = '';
    if (h.esRica) {
      rowsXml += rowXml(1, (h.columnas || []).map(c => String(c?.nombre || '')), false);
      h.filas.forEach((fila, di) => { rowsXml += rowXml(di + 2, fila || [], true); });
    } else {
      h.filas.forEach((fila, ri) => { rowsXml += rowXml(ri + 1, fila || [], false); });
    }
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${paneXml(h)}<sheetData>${rowsXml}</sheetData></worksheet>`;
  };

  const sheetXmls = hojas.map(sheetXmlDe);
  const hayEstilos = cellXfs.length > 1;

  const stylesXml = hayEstilos ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmtPorCodigo.size ? `<numFmts count="${numFmtPorCodigo.size}">${Array.from(numFmtPorCodigo.entries()).map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${escapeXml(code)}"/>`).join('')}</numFmts>` : ''}<fonts count="${fonts.length}">${fonts.map(f => `<font>${f.bold ? '<b/>' : ''}${f.italic ? '<i/>' : ''}${f.color ? `<color rgb="${f.color}"/>` : '<color theme="1"/>'}<sz val="11"/><name val="Calibri"/><family val="2"/></font>`).join('')}</fonts><fills count="${fills.length}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.slice(2).map(argb => `<fill><patternFill patternType="solid"><fgColor rgb="${argb}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills><borders count="${borders.length}">${borders.map(b => { const estiloBorde = b.width >= 3 ? 'thick' : b.width === 2 ? 'medium' : 'thin'; const ladoXml = (style) => b.width > 0 ? `<${style} style="${estiloBorde}">${b.color ? `<color rgb="${b.color}"/>` : ''}</${style}>` : `<${style}/>`; return `<border>${ladoXml('left')}${ladoXml('right')}${ladoXml('top')}${ladoXml('bottom')}<diagonal/></border>`; }).join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${cellXfs.length}">${cellXfs.map((xf, i) => i === 0 ? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' : `<xf numFmtId="${xf.numFmtId}" fontId="${xf.fontId}" fillId="${xf.fillId}" borderId="${xf.borderId}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${xf.align ? ` applyAlignment="1"` : ''}>${xf.align ? `<alignment horizontal="${xf.align}"/>` : ''}</xf>`).join('')}</cellXfs></styleSheet>` : null;

  const overrides = hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
    + (stylesXml ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' : '');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${hojas.map((h, i) => `<sheet name="${escapeXml(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}${stylesXml ? `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` : ''}</Relationships>`;

  return zipStoredBuffer([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rels],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', workbookRels],
    ...(stylesXml ? [['xl/styles.xml', stylesXml]] : []),
    ...sheetXmls.map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml]),
  ]);
}

/** Escribe un ZIP sin compresión desde entradas [nombre, contenido]. */
export function writeZipBuffer(entries = []) {
  return zipStoredBuffer(entries.map(([name, content]) => [String(name), content]));
}

/** Lista los nombres de las entradas de un ZIP desde su directorio central. */
export function listZipEntries(buf) {
  const names = [];
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) return names;
  const b = Buffer.from(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= 0; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return names;
  const count = b.readUInt16LE(eocd + 10);
  let offset = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (offset + 46 > b.length || b.readUInt32LE(offset) !== 0x02014b50) break;
    const nameLen = b.readUInt16LE(offset + 28);
    const extraLen = b.readUInt16LE(offset + 30);
    const commentLen = b.readUInt16LE(offset + 32);
    names.push(b.subarray(offset + 46, offset + 46 + nameLen).toString('utf8'));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/**
 * Parsea texto CSV (coma o punto y coma, con comillas) a filas de strings.
 * @param {string} text
 * @returns {Array<Array<string>>}
 */
export function parseCsvRows(text) {
  const limpio = String(text || '').replace(/^\uFEFF/, '');
  if (!limpio.trim()) return [];
  const primera = limpio.split(/\r?\n/)[0] || '';
  const delim = (primera.match(/;/g) || []).length > (primera.match(/,/g) || []).length ? ';' : ',';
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
  return filas.filter(f => f.some(c => String(c || '').trim() !== ''));
}

/** Convierte filas (arrays) en objetos usando la primera fila como encabezado. */
export function filasToObjects(filas = []) {
  if (!Array.isArray(filas) || filas.length < 1) return [];
  const headers = (filas[0] || []).map(h => String(h || '').trim().toLowerCase());
  return filas.slice(1)
    .filter(r => Array.isArray(r) && r.some(c => String(c ?? '').trim() !== ''))
    .map(r => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
}
