// Encoder EAN-13: 95 módulos (guardas + 12 dígitos con verificador Módulo-10).
// Devuelve el arreglo de módulos (1 = barra, 0 = espacio) o null si el valor
// no es un EAN-13 válido (acepta 12 dígitos y calcula el verificador).

const L_PATTERNS = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];
const G_PATTERNS = [
  '0100111', '0110011', '0011011', '0100001', '0011101',
  '0111001', '0000101', '0010001', '0001001', '0010111',
];
const R_PATTERNS = [
  '1110010', '1100110', '1101100', '1000010', '1011100',
  '1001110', '1010000', '1000100', '1001000', '1110100',
];
// Paridad (L/G) de los dígitos 2-7 según el primer dígito
const PARITY = [
  'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL',
];

export function ean13CheckDigit(body12) {
  const body = String(body12 || '');
  if (!/^\d{12}$/.test(body)) return null;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(body[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

export function encodeEan13Modules(value) {
  const raw = String(value || '').replace(/\D/g, '');
  let full = null;
  if (/^\d{12}$/.test(raw)) {
    const check = ean13CheckDigit(raw);
    if (check === null) return null;
    full = raw + check;
  } else if (/^\d{13}$/.test(raw)) {
    if (ean13CheckDigit(raw.slice(0, 12)) !== raw[12]) return null;
    full = raw;
  } else {
    return null;
  }
  const parity = PARITY[Number(full[0])];
  const left = [];
  for (let i = 0; i < 6; i++) {
    const d = Number(full[1 + i]);
    left.push(...(parity[i] === 'L' ? L_PATTERNS[d] : G_PATTERNS[d]));
  }
  const right = [];
  for (let i = 0; i < 6; i++) right.push(...R_PATTERNS[Number(full[7 + i])]);
  const modules = [
    '101',
    left.join(''),
    '01010',
    right.join(''),
    '101',
  ].join('');
  return modules.split('').map(ch => (ch === '1' ? 1 : 0));
}

/** Dibuja el código sobre un documento del motor PDF (doc.rect en mm). */
export function drawEan13(doc, value, xMm, yMm, wMm, hMm, { fill = '#111111' } = {}) {
  const modules = encodeEan13Modules(value);
  if (!modules || !doc?.rect) return false;
  const modW = wMm / modules.length;
  let runStart = -1;
  for (let i = 0; i <= modules.length; i++) {
    const on = modules[i] === 1;
    if (on && runStart < 0) runStart = i;
    if (!on && runStart >= 0) {
      doc.rect(xMm + runStart * modW, yMm, (i - runStart) * modW, hMm, { fill });
      runStart = -1;
    }
  }
  return true;
}
