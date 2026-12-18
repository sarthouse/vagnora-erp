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

/**
 * Escribe filas como XLSX de una sola hoja (sin compresión).
 * Celdas numéricas como número; el resto como texto inline.
 * @param {Array<Array<string|number>>} rows
 * @param {{ sheetName?: string }} [opts]
 * @returns {Buffer}
 */
export function writeXlsxBuffer(rows = [], { sheetName = 'Datos', sheets = null } = {}) {
  const hojas = (Array.isArray(sheets) && sheets.length)
    ? sheets.map(s => ({ nombre: String(s.name || s.sheetName || 'Datos').replace(/[\[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Datos', rows: s.rows || [] }))
    : [{ nombre: String(sheetName || 'Datos').replace(/[\[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Datos', rows }];
  const sheetXmlDe = (filas) => {
    const sheetRows = filas.map((row, ri) => {
      const cells = [];
      (row || []).forEach((val, ci) => {
        if (val === null || val === undefined || val === '') return;
        const ref = `${colIndexToLetters(ci)}${ri + 1}`;
        if (typeof val === 'number' && Number.isFinite(val)) {
          cells.push(`<c r="${ref}"><v>${val}</v></c>`);
        } else {
          cells.push(`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(val))}</t></is></c>`);
        }
      });
      return `<row r="${ri + 1}">${cells.join('')}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;
  };
  const overrides = hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${hojas.map((h, i) => `<sheet name="${escapeXml(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`;

  return zipStoredBuffer([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rels],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', workbookRels],
    ...hojas.map((h, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXmlDe(h.rows)]),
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
