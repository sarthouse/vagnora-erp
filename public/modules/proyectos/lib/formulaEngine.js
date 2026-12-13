/**
 * Evaluador seguro de fórmulas tipo hoja de cálculo en JS puro (sin eval ni Function).
 * Soporta:
 *  - Referencias A1..ZZ999 y rangos A1:C10
 *  - Aritmética (+, -, *, /), paréntesis y unarios
 *  - Comparaciones (=, <>, !=, <, <=, >, >=) para condiciones
 *  - Funciones: SUMA/SUM, PROMEDIO/AVG/AVERAGE, MIN, MAX, CONTAR/COUNT, CONTARA/COUNTA,
 *    CONTAR.SI/COUNTIF, SUMAR.SI/SUMIF, SI/IF, SI.ERROR/IFERROR, Y/AND, O/OR, NO/NOT,
 *    REDONDEAR/ROUND, ABS, RAIZ/SQRT, POTENCIA/POWER, ENTERO/INT, RESIDUO/MOD, PRODUCTO/PRODUCT,
 *    CONCAT/CONCATENAR, MAYUSC/UPPER, MINUSC/LOWER, LARGO/LEN, RECORTAR/TRIM, HOY/TODAY, AHORA/NOW
 *  - TRANSPONER/TRANSPOSE: devuelve la matriz transpuesta (filas por columnas); en una
 *    celda se derrama sobre las vecinas vacías y muestra #DESBORDAMIENTO! si algo lo bloquea
 */

function colLettersToIndex(letters) {
  let idx = 0;
  for (const ch of letters.toUpperCase()) {
    idx = idx * 26 + (ch.charCodeAt(0) - 64);
  }
  return idx - 1;
}

export function indexToColLetters(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function parseCellRef(ref) {
  const m = String(ref || '').trim().toUpperCase().match(/^([A-Z]{1,3})(\d{1,5})$/);
  if (!m) return null;
  return { col: colLettersToIndex(m[1]), row: Number(m[2]) - 1 };
}

function tokenize(expr) {
  const tokens = [];
  let i = 0;
  const s = String(expr || '');
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = '';
      while (i < s.length && s[i] !== quote) {
        str += s[i++];
      }
      i++;
      tokens.push({ type: 'STR', val: str });
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(s[i + 1] || ''))) {
      let num = '';
      while (i < s.length && /[\d.]/.test(s[i])) num += s[i++];
      tokens.push({ type: 'NUM', val: Number(num) });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = '';
      while (i < s.length && /[A-Za-z0-9_.]/.test(s[i])) id += s[i++];
      tokens.push({ type: 'ID', val: id.toUpperCase() });
      continue;
    }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '<>', '!='].includes(two)) {
      tokens.push({ type: 'OP', val: two });
      i += 2;
      continue;
    }
    if ('+-*/()=:;,<>'.includes(ch)) {
      tokens.push({ type: 'SYM', val: ch });
      i++;
      continue;
    }
    throw new Error(`Carácter no soportado: ${ch}`);
  }
  return tokens;
}

const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

function normalizeMatrix(v) {
  if (!Array.isArray(v)) return [[v ?? '']];
  if (v.length && v.every(f => Array.isArray(f))) {
    const width = Math.max(...v.map(f => f.length), 0);
    return v.map(f => Array.from({ length: width }, (_, i) => f[i] ?? ''));
  }
  return [v.map(x => (Array.isArray(x) ? (x[0]?.[0] ?? '') : x))];
}

function transposeMatrix(m) {
  const rows = m.length;
  const cols = rows ? Math.max(...m.map(f => f.length), 0) : 0;
  return Array.from({ length: cols }, (_, c) =>
    Array.from({ length: rows }, (_, r) => m[r][c] ?? ''));
}

const isNumericLike = (v) => {
  if (typeof v === 'number') return Number.isFinite(v);
  const s = String(v ?? '').trim();
  return s !== '' && Number.isFinite(Number(s.replace(',', '.')));
};

const FUNC_HANDLERS = {
  SUMA: (args) => args.flat(Infinity).reduce((a, v) => a + toNum(v), 0),
  SUM: (args) => FUNC_HANDLERS.SUMA(args),
  PROMEDIO: (args) => {
    const nums = args.flat(Infinity).filter(isNumericLike).map(toNum);
    return nums.length ? nums.reduce((a, v) => a + v, 0) / nums.length : 0;
  },
  AVG: (args) => FUNC_HANDLERS.PROMEDIO(args),
  AVERAGE: (args) => FUNC_HANDLERS.PROMEDIO(args),
  MIN: (args) => {
    const nums = args.flat(Infinity).filter(isNumericLike).map(toNum);
    return nums.length ? Math.min(...nums) : 0;
  },
  MAX: (args) => {
    const nums = args.flat(Infinity).filter(isNumericLike).map(toNum);
    return nums.length ? Math.max(...nums) : 0;
  },
  CONTAR: (args) => args.flat(Infinity).filter((v) => v !== '' && v !== null && v !== undefined && isNumericLike(v)).length,
  COUNT: (args) => FUNC_HANDLERS.CONTAR(args),
  CONTARA: (args) => args.flat(Infinity).filter((v) => v !== '' && v !== null && v !== undefined).length,
  COUNTA: (args) => FUNC_HANDLERS.CONTARA(args),
  CONTAR_SI: (args) => {
    const [range = [], crit = ''] = args;
    const arr = Array.isArray(range) ? range : [range];
    const cStr = String(crit ?? '').trim();
    const opMatch = cStr.match(/^(<=|>=|<>|!=|<|>|=)(.*)$/);
    return arr.filter((v) => {
      if (!opMatch) return String(v ?? '') == cStr; // eslint-disable-line eqeqeq
      const [, op, rhs] = opMatch;
      if (op === '=') return String(v ?? '') == rhs.trim(); // eslint-disable-line eqeqeq
      if (op === '<>' || op === '!=') return String(v ?? '') != rhs.trim(); // eslint-disable-line eqeqeq
      if (op === '<') return toNum(v) < toNum(rhs);
      if (op === '<=') return toNum(v) <= toNum(rhs);
      if (op === '>') return toNum(v) > toNum(rhs);
      if (op === '>=') return toNum(v) >= toNum(rhs);
      return false;
    }).length;
  },
  SUMAR_SI: (args) => {
    const [range = [], crit = '', sumRange = null] = args;
    const arr = Array.isArray(range) ? range : [range];
    const sArr = sumRange ? (Array.isArray(sumRange) ? sumRange : [sumRange]) : arr;
    const cStr = String(crit ?? '').trim();
    const opMatch = cStr.match(/^(<=|>=|<>|!=|<|>|=)(.*)$/);
    let total = 0;
    arr.forEach((v, idx) => {
      let ok = false;
      if (!opMatch) ok = String(v ?? '') == cStr; // eslint-disable-line eqeqeq
      else {
        const [, op, rhs] = opMatch;
        if (op === '=') ok = String(v ?? '') == rhs.trim(); // eslint-disable-line eqeqeq
        else if (op === '<>' || op === '!=') ok = String(v ?? '') != rhs.trim(); // eslint-disable-line eqeqeq
        else if (op === '<') ok = toNum(v) < toNum(rhs);
        else if (op === '<=') ok = toNum(v) <= toNum(rhs);
        else if (op === '>') ok = toNum(v) > toNum(rhs);
        else if (op === '>=') ok = toNum(v) >= toNum(rhs);
      }
      if (ok) total += toNum(sArr[idx]);
    });
    return total;
  },
  SI: (args) => {
    const [cond, whenTrue = '', whenFalse = ''] = args;
    return cond ? whenTrue : whenFalse;
  },
  IF: (args) => FUNC_HANDLERS.SI(args),
  SI_ERROR: (args) => {
    const [val, fallback = ''] = args;
    const s = String(val ?? '');
    return (s === '#ERROR!' || s === '#DIV/0!' || s === '#CICLO!' || s === '#DESBORDAMIENTO!') ? fallback : val;
  },
  Y: (args) => args.flat(Infinity).every(Boolean),
  AND: (args) => FUNC_HANDLERS.Y(args),
  O: (args) => args.flat(Infinity).some(Boolean),
  OR: (args) => FUNC_HANDLERS.O(args),
  NO: (args) => !args[0],
  NOT: (args) => !args[0],
  REDONDEAR: (args) => {
    const [n, dec = 0] = args;
    const factor = 10 ** Math.max(0, Math.min(10, Math.trunc(toNum(dec))));
    return Math.round(toNum(n) * factor) / factor;
  },
  ROUND: (args) => FUNC_HANDLERS.REDONDEAR(args),
  ABS: (args) => Math.abs(toNum(args[0])),
  RAIZ: (args) => {
    const v = toNum(args[0]);
    if (v < 0) throw new Error('#ERROR!');
    return Math.sqrt(v);
  },
  SQRT: (args) => FUNC_HANDLERS.RAIZ(args),
  POTENCIA: (args) => toNum(args[0]) ** toNum(args[1]),
  POWER: (args) => FUNC_HANDLERS.POTENCIA(args),
  ENTERO: (args) => Math.floor(toNum(args[0])),
  INT: (args) => FUNC_HANDLERS.ENTERO(args),
  RESIDUO: (args) => {
    const d = toNum(args[1]);
    if (d === 0) throw new Error('#DIV/0!');
    return toNum(args[0]) % d;
  },
  MOD: (args) => FUNC_HANDLERS.RESIDUO(args),
  PRODUCTO: (args) => args.flat(Infinity).filter(isNumericLike).reduce((p, v) => p * toNum(v), 1),
  PRODUCT: (args) => FUNC_HANDLERS.PRODUCTO(args),
  CONCATENAR: (args) => args.flat(Infinity).map((v) => String(v ?? '')).join(''),
  CONCAT: (args) => FUNC_HANDLERS.CONCATENAR(args),
  MAYUSC: (args) => String(args[0] ?? '').toUpperCase(),
  UPPER: (args) => FUNC_HANDLERS.MAYUSC(args),
  MINUSC: (args) => String(args[0] ?? '').toLowerCase(),
  LOWER: (args) => FUNC_HANDLERS.MINUSC(args),
  LARGO: (args) => String(args[0] ?? '').length,
  LEN: (args) => FUNC_HANDLERS.LARGO(args),
  RECORTAR: (args) => String(args[0] ?? '').trim(),
  TRIM: (args) => FUNC_HANDLERS.RECORTAR(args),
  HOY: () => new Date().toISOString().slice(0, 10),
  TODAY: () => FUNC_HANDLERS.HOY(),
  AHORA: () => new Date().toISOString().slice(0, 16).replace('T', ' '),
  NOW: () => FUNC_HANDLERS.AHORA(),
  TRANSPONER: (args) => transposeMatrix(normalizeMatrix(args[0])),
  TRANSPOSE: (args) => FUNC_HANDLERS.TRANSPONER(args),
};
FUNC_HANDLERS['CONTAR.SI'] = FUNC_HANDLERS.CONTAR_SI;
FUNC_HANDLERS['COUNTIF'] = FUNC_HANDLERS.CONTAR_SI;
FUNC_HANDLERS['SUMAR.SI'] = FUNC_HANDLERS.SUMAR_SI;
FUNC_HANDLERS['SUMIF'] = FUNC_HANDLERS.SUMAR_SI;
FUNC_HANDLERS['SI.ERROR'] = FUNC_HANDLERS.SI_ERROR;
FUNC_HANDLERS['IFERROR'] = FUNC_HANDLERS.SI_ERROR;

export const SUPPORTED_FUNCTIONS = [
  'SUMA', 'PROMEDIO', 'MIN', 'MAX', 'CONTAR', 'CONTARA', 'CONTAR.SI', 'SUMAR.SI',
  'SI', 'SI.ERROR', 'Y', 'O', 'NO', 'REDONDEAR', 'ABS', 'RAIZ', 'POTENCIA',
  'ENTERO', 'RESIDUO', 'PRODUCTO', 'CONCATENAR', 'MAYUSC', 'MINUSC', 'LARGO', 'RECORTAR', 'HOY', 'AHORA',
  'TRANSPONER',
];

/** Catálogo para el botón fx de la grilla: nombre, descripción breve y ejemplo. */
export const FUNCTION_CATALOG = [
  { name: 'SUMA', desc: 'Suma los valores de las celdas o rangos indicados.', example: '=SUMA(A1:A10)' },
  { name: 'PROMEDIO', desc: 'Calcula el promedio de los valores numéricos.', example: '=PROMEDIO(A1:A10)' },
  { name: 'MIN', desc: 'Devuelve el valor más bajo del rango.', example: '=MIN(A1:A10)' },
  { name: 'MAX', desc: 'Devuelve el valor más alto del rango.', example: '=MAX(A1:A10)' },
  { name: 'CONTAR', desc: 'Cuenta las celdas con números.', example: '=CONTAR(A1:A10)' },
  { name: 'CONTARA', desc: 'Cuenta las celdas no vacías.', example: '=CONTARA(A1:A10)' },
  { name: 'CONTAR.SI', desc: 'Cuenta las celdas del rango que cumplen la condición.', example: '=CONTAR.SI(A1:A10;">5")' },
  { name: 'SUMAR.SI', desc: 'Suma las celdas que cumplen la condición indicada.', example: '=SUMAR.SI(A1:A10;">5";B1:B10)' },
  { name: 'SI', desc: 'Devuelve un valor si la condición se cumple y otro si no.', example: '=SI(A1>0;"Positivo";"Negativo")' },
  { name: 'SI.ERROR', desc: 'Devuelve un valor alternativo si el cálculo da error.', example: '=SI.ERROR(A1/A2;0)' },
  { name: 'Y', desc: 'Es verdadero solo si todas las condiciones son verdaderas.', example: '=Y(A1>0;B1>0)' },
  { name: 'O', desc: 'Es verdadero si al menos una condición es verdadera.', example: '=O(A1>0;B1>0)' },
  { name: 'NO', desc: 'Niega una condición.', example: '=NO(A1>0)' },
  { name: 'REDONDEAR', desc: 'Redondea un número a la cantidad de decimales indicada.', example: '=REDONDEAR(A1;2)' },
  { name: 'ABS', desc: 'Devuelve el valor absoluto de un número.', example: '=ABS(A1)' },
  { name: 'RAIZ', desc: 'Calcula la raíz cuadrada.', example: '=RAIZ(A1)' },
  { name: 'POTENCIA', desc: 'Eleva un número a una potencia.', example: '=POTENCIA(A1;2)' },
  { name: 'ENTERO', desc: 'Devuelve la parte entera de un número.', example: '=ENTERO(A1)' },
  { name: 'RESIDUO', desc: 'Devuelve el resto de una división.', example: '=RESIDUO(A1;3)' },
  { name: 'PRODUCTO', desc: 'Multiplica todos los valores indicados.', example: '=PRODUCTO(A1:A5)' },
  { name: 'CONCATENAR', desc: 'Une textos y valores en un solo texto.', example: '=CONCATENAR(A1;" - ";B1)' },
  { name: 'MAYUSC', desc: 'Convierte un texto a mayúsculas.', example: '=MAYUSC(A1)' },
  { name: 'MINUSC', desc: 'Convierte un texto a minúsculas.', example: '=MINUSC(A1)' },
  { name: 'LARGO', desc: 'Cuenta los caracteres de un texto.', example: '=LARGO(A1)' },
  { name: 'RECORTAR', desc: 'Quita los espacios sobrantes de un texto.', example: '=RECORTAR(A1)' },
  { name: 'HOY', desc: 'Devuelve la fecha de hoy.', example: '=HOY()' },
  { name: 'AHORA', desc: 'Devuelve la fecha y la hora actuales.', example: '=AHORA()' },
  { name: 'TRANSPONER', desc: 'Gira el rango: las filas pasan a ser columnas y viceversa. El resultado ocupa las celdas vacías de abajo y de la derecha; si algo lo bloquea, muestra #DESBORDAMIENTO!.', example: '=TRANSPONER(A1:B3)' },
];

/**
 * Evalúa una matriz de filas/celdas (strings, números, booleanos o fórmulas `=...`).
 * Devuelve una nueva matriz con los valores evaluados (preservando `raw` aparte si el caller lo necesita).
 * @param {Array<Array<any>>} grid
 * @returns {Array<Array<any>>}
 */
export function evaluateGrid(grid = []) {
  const computeBase = (grid) => {
  const cache = new Map();
  const visiting = new Set();

  const evalCell = (r, c) => {
    const key = `${r}:${c}`;
    if (cache.has(key)) return cache.get(key);
    if (visiting.has(key)) return '#CICLO!';
    const raw = grid[r]?.[c];
    if (typeof raw !== 'string' || !raw.trim().startsWith('=')) {
      cache.set(key, raw ?? '');
      return raw ?? '';
    }
    visiting.add(key);
    let val;
    try {
      const tokens = tokenize(raw.trim().slice(1));
      val = evaluateTokens(tokens);
    } catch (e) {
      val = e.message === '#DIV/0!' ? '#DIV/0!' : (e.message === '#CICLO!' ? '#CICLO!' : '#ERROR!');
    } finally {
      visiting.delete(key);
    }
    cache.set(key, val);
    return val;
  };

  // Referencia escalar a una celda: si es ancla de un derrame, vale su primera celda.
  const evalCellScalar = (r, c) => {
    const v = evalCell(r, c);
    return Array.isArray(v) ? (v[0]?.[0] ?? '') : v;
  };

  const expandRange = (fromRef, toRef) => {
    const a = parseCellRef(fromRef);
    const b = parseCellRef(toRef);
    if (!a || !b) throw new Error('Rango inválido');
    const r1 = Math.min(a.row, b.row);
    const r2 = Math.max(a.row, b.row);
    const c1 = Math.min(a.col, b.col);
    const c2 = Math.max(a.col, b.col);
    const out = [];
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const v = evalCellScalar(r, c);
        if (v === '#CICLO!') throw new Error('#CICLO!');
        if (v === '#DIV/0!') throw new Error('#DIV/0!');
        out.push(v);
      }
    }
    return out;
  };

  const expandRange2D = (fromRef, toRef) => {
    const a = parseCellRef(fromRef);
    const b = parseCellRef(toRef);
    if (!a || !b) throw new Error('Rango inválido');
    const r1 = Math.min(a.row, b.row);
    const r2 = Math.max(a.row, b.row);
    const c1 = Math.min(a.col, b.col);
    const c2 = Math.max(a.col, b.col);
    const out = [];
    for (let r = r1; r <= r2; r++) {
      const rowArr = [];
      for (let c = c1; c <= c2; c++) {
        const v = evalCellScalar(r, c);
        if (v === '#CICLO!') throw new Error('#CICLO!');
        if (v === '#DIV/0!') throw new Error('#DIV/0!');
        rowArr.push(v);
      }
      out.push(rowArr);
    }
    return out;
  };

  function evaluateTokens(tokens) {
    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];
    const isSym = (t, v) => t && (t.type === 'SYM' || t.type === 'OP') && t.val === v;

    function parseComparison() {
      let left = parseAddSub();
      while (peek() && ['=', '<>', '!=', '<', '<=', '>', '>='].includes(peek().val)) {
        const op = next().val;
        const right = parseAddSub();
        if (op === '=') left = left == right; // eslint-disable-line eqeqeq
        else if (op === '<>' || op === '!=') left = left != right; // eslint-disable-line eqeqeq
        else if (op === '<') left = toNum(left) < toNum(right);
        else if (op === '<=') left = toNum(left) <= toNum(right);
        else if (op === '>') left = toNum(left) > toNum(right);
        else if (op === '>=') left = toNum(left) >= toNum(right);
      }
      return left;
    }

    function parseAddSub() {
      let left = parseMulDiv();
      while (isSym(peek(), '+') || isSym(peek(), '-')) {
        const op = next().val;
        const right = parseMulDiv();
        left = op === '+' ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
      }
      return left;
    }

    function parseMulDiv() {
      let left = parseUnary();
      while (isSym(peek(), '*') || isSym(peek(), '/')) {
        const op = next().val;
        const right = parseUnary();
        if (op === '*') left = toNum(left) * toNum(right);
        else {
          const den = toNum(right);
          if (den === 0) throw new Error('#DIV/0!');
          left = toNum(left) / den;
        }
      }
      return left;
    }

    function parseUnary() {
      if (isSym(peek(), '-')) { next(); return -toNum(parseUnary()); }
      if (isSym(peek(), '+')) { next(); return toNum(parseUnary()); }
      return parsePrimary();
    }

    function parsePrimary() {
      const t = peek();
      if (!t) throw new Error('Expresión incompleta');
      if (t.type === 'NUM' || t.type === 'STR') { next(); return t.val; }
      if (isSym(t, '(')) {
        next();
        const v = parseComparison();
        if (!isSym(next(), ')')) throw new Error('Falta paréntesis de cierre');
        return v;
      }
      if (t.type === 'ID') {
        next();
        if (isSym(peek(), '(')) {
          next();
          if (t.val === 'TRANSPONER' || t.val === 'TRANSPOSE') {
            // Conserva la forma 2D del rango para poder girarla.
            let matrix;
            if (peek()?.type === 'ID' && isSym(tokens[pos + 1], ':')) {
              const ini = next().val;
              next();
              const fin = next();
              if (!fin || fin.type !== 'ID') throw new Error('Rango inválido');
              matrix = expandRange2D(ini, fin.val);
            } else {
              matrix = normalizeMatrix(parseComparison());
            }
            while (isSym(peek(), ';') || isSym(peek(), ',')) { next(); parseComparison(); }
            if (!isSym(next(), ')')) throw new Error('Falta paréntesis de cierre');
            return transposeMatrix(matrix);
          }
          const args = [];
          if (!isSym(peek(), ')')) {
            args.push(parseArg());
            while (isSym(peek(), ';') || isSym(peek(), ',')) {
              next();
              args.push(parseArg());
            }
          }
          if (!isSym(next(), ')')) throw new Error('Falta paréntesis de cierre');
          const fn = FUNC_HANDLERS[t.val];
          if (!fn) throw new Error(`Función desconocida: ${t.val}`);
          return fn(args);
        }
        if (isSym(peek(), ':')) {
          next();
          const endTok = next();
          if (!endTok || endTok.type !== 'ID') throw new Error('Rango inválido');
          return expandRange(t.val, endTok.val);
        }
        const cell = parseCellRef(t.val);
        if (cell) {
          const v = evalCellScalar(cell.row, cell.col);
          if (v === '#CICLO!') throw new Error('#CICLO!');
          if (v === '#DIV/0!') throw new Error('#DIV/0!');
          return v;
        }
        if (t.val === 'VERDADERO' || t.val === 'TRUE') return true;
        if (t.val === 'FALSO' || t.val === 'FALSE') return false;
        throw new Error(`Identificador inválido: ${t.val}`);
      }
      throw new Error('Token inesperado');
    }

    function parseArg() {
      if (peek()?.type === 'ID' && isSym(tokens[pos + 1], ':')) {
        const start = next().val;
        next(); // :
        const end = next();
        if (!end || end.type !== 'ID') throw new Error('Rango inválido');
        return expandRange(start, end.val);
      }
      return parseComparison();
    }

    const res = parseComparison();
    if (pos < tokens.length) throw new Error('Tokens sobrantes');
    return res;
  }

  return grid.map((row, r) => (Array.isArray(row) ? row.map((_, c) => evalCell(r, c)) : []));
  };

  const esMatriz = (v) => Array.isArray(v) && v.length > 0 && v.every(f => Array.isArray(f));
  const rawBloqueante = (r, c) => String(grid[r]?.[c] ?? '').trim() !== '';

  // Vuelca cada matriz devuelta por una fórmula sobre las celdas vacías que siguen.
  const aplicarDerrames = (base) => {
    const out = base.map(row => (Array.isArray(row) ? [...row] : []));
    const derrame = new Map(); // "r:c" -> valor derramado (sin contar el ancla)
    const ocupadas = new Map(); // "r:c" ya ocupada por un derrame anterior
    base.forEach((row, r) => {
      if (!Array.isArray(row)) return;
      row.forEach((v, c) => {
        if (!esMatriz(v)) return;
        const ancla = `${r}:${c}`;
        let conflicto = false;
        const celdas = [];
        for (let dr = 0; dr < v.length && !conflicto; dr++) {
          for (let dc = 0; dc < (v[dr]?.length || 0); dc++) {
            if (dr === 0 && dc === 0) continue;
            const tr = r + dr;
            const tc = c + dc;
            if (tr >= out.length || tc >= (out[tr]?.length ?? 0) || rawBloqueante(tr, tc) || ocupadas.has(`${tr}:${tc}`)) {
              conflicto = true;
              break;
            }
            celdas.push([tr, tc, v[dr][dc] ?? '']);
          }
        }
        if (conflicto) {
          out[r][c] = '#DESBORDAMIENTO!';
          return;
        }
        out[r][c] = v[0]?.[0] ?? '';
        celdas.forEach(([tr, tc, val]) => {
          out[tr][tc] = val;
          derrame.set(`${tr}:${tc}`, val);
          ocupadas.set(`${tr}:${tc}`, ancla);
        });
      });
    });
    return { out, derrame };
  };

  let aplicado = aplicarDerrames(computeBase(grid));
  // Iteraciones: una referencia a una celda cubierta por el derrame debe ver el valor derramado.
  for (let iter = 0; iter < 3 && aplicado.derrame.size; iter++) {
    const efectiva = grid.map((row, r) => (Array.isArray(row) ? row.map((raw, c) => {
      const key = `${r}:${c}`;
      return aplicado.derrame.has(key) && String(raw ?? '').trim() === '' ? aplicado.derrame.get(key) : raw;
    }) : row));
    const nuevo = aplicarDerrames(computeBase(efectiva));
    const misma = nuevo.derrame.size === aplicado.derrame.size
      && [...nuevo.derrame].every(([k, val]) => aplicado.derrame.get(k) === val);
    aplicado = nuevo;
    if (misma) break;
  }
  return aplicado.out;
}
