// Encoder Code128 subset B (ISO/IEC 15417): texto ASCII imprimible (32-126),
// Start B + datos + checksum (módulo 103) + Stop. Devuelve módulos (1=barra).

// Anchos de los 106 símbolos (6 módulos c/u) + stop (7), tabla de la norma.
const COMPACT_PATTERNS = (
  '212222' + '222122' + '222221' + '121223' + '121322' + '131222' + '122213' + '122312' + '132212' + '221213'
  + '221312' + '231212' + '112232' + '122132' + '122231' + '113222' + '123122' + '123221' + '223211' + '221132'
  + '221231' + '213212' + '223112' + '312131' + '311222' + '321122' + '321221' + '312212' + '322112' + '322211'
  + '212123' + '212321' + '232121' + '111323' + '131123' + '131321' + '112313' + '132113' + '132311' + '211313'
  + '231113' + '231311' + '112133' + '112331' + '132131' + '113123' + '113321' + '133121' + '313121' + '211331'
  + '231131' + '213113' + '213311' + '213131' + '311123' + '311321' + '331121' + '312113' + '312311' + '332111'
  + '314111' + '221411' + '431111' + '111224' + '111422' + '121124' + '121421' + '141122' + '141221' + '112214'
  + '112412' + '122114' + '122411' + '142112' + '142211' + '241211' + '221114' + '413111' + '241112' + '134111'
  + '111242' + '121142' + '121241' + '114212' + '124112' + '124211' + '411212' + '421112' + '421211' + '212141'
  + '214121' + '412121' + '111143' + '111341' + '131141' + '114113' + '114311' + '411113' + '411311' + '113141'
  + '114131' + '311141' + '411131' + '211412' + '211214' + '211232' + '2331112'
);

const PATTERNS = [];
for (let i = 0; i < 106; i++) PATTERNS.push(COMPACT_PATTERNS.slice(i * 6, i * 6 + 6));
const STOP_PATTERN = COMPACT_PATTERNS.slice(636);

function pushSymbol(modules, value) {
  const widths = value === 106
    ? STOP_PATTERN.split('').map(Number)
    : PATTERNS[value].split('').map(Number);
  let bar = true;
  for (const w of widths) {
    for (let k = 0; k < w; k++) modules.push(bar ? 1 : 0);
    bar = !bar;
  }
}

export function code128Checksum(values) {
  // values: códigos de datos (sin Start); checksum = (StartB + Σ valor×posición) mod 103
  let sum = 104;
  values.forEach((v, idx) => { sum += v * (idx + 1); });
  return sum % 103;
}

export function encodeCode128Modules(text) {
  const str = String(text ?? '');
  if (!str) return null;
  const values = [];
  for (const ch of str) {
    const code = ch.codePointAt(0);
    if (code < 32 || code > 126) return null;
    values.push(code - 32);
  }
  const modules = [];
  pushSymbol(modules, 104); // Start B
  for (const v of values) pushSymbol(modules, v);
  pushSymbol(modules, code128Checksum(values));
  pushSymbol(modules, 106); // Stop
  return modules;
}

/** Dibuja el código sobre un documento del motor PDF (doc.rect en mm). */
export function drawCode128(doc, text, xMm, yMm, wMm, hMm, { fill = '#111111' } = {}) {
  const modules = encodeCode128Modules(text);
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
