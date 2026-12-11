import zlib from 'node:zlib';

/**
 * Lector XLSX mínimo sin dependencias (ZIP + XML con zlib), portado desde
 * `utils/resumen-cuenta/herramientas/src/xlsxReader.js`.
 * Lee la primera hoja de un .xlsx en memoria como array de filas de strings.
 */

const XML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

function decodeXml(str) {
  return str
    .replace(/&(amp|lt|gt|quot|apos);/g, (m, e) => XML_ENTITIES[e] || m)
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)));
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

    if (targetNames.has(name)) {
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
 * @param {Buffer} buf Contenido completo del archivo .xlsx
 * @returns {Array<Array<string>>} Filas de la primera hoja
 */
export function readXlsxRowsFromBuffer(buf) {
  const buffer = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const entries = readZipEntries(buffer, new Set(['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']));
  const sheetBuf = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetBuf) throw new Error('El XLSX no contiene la primera hoja (sheet1.xml).');

  const ssBuf = entries.get('xl/sharedStrings.xml');
  const sharedStrings = ssBuf ? parseSharedStrings(ssBuf.toString('utf8')) : [];
  const sheetXml = sheetBuf.toString('utf8');

  const rows = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRegex.exec(sheetXml)) !== null) {
    const row = [];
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

      while (row.length < colIdx) row.push('');
      row[colIdx] = val;
    }
    if (row.length > 0) rows.push(row);
  }
  return rows;
}
