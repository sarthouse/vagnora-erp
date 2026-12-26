#!/usr/bin/env node
/**
 * Auditoría visual del frontend (solo lectura).
 *
 * Escanea public/ y reporta por archivo: colores hardcodeados fuera de
 * tokens.css, z-index literales, !important, border-radius en px,
 * estilos inline en JS y clases sx-* emitidas sin definir en CSS.
 * Ademas: padding en tarjetas (selectores de respiro presentes en CSS y
 * antipatron de wrappers mt-md con botones o titulos sin padding lateral),
 * contraste calculado de tokens en modo oscuro (valor efectivo
 * tras resolver var() contra el bloque [data-theme="dark"]) y deteccion
 * de filtros apilados (label+control de ancho completo en bloque simple,
 * patron que rompe la fila de filtros de las listas).
 * Las excepciones documentadas (exportación a papel/canvas e HTML
 * imprimible) se reportan aparte, no cuentan como deuda.
 *
 * Uso: npm run ui:audit [-- --json] | npm run ui:screens [-- --json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirPublic = path.join(raiz, 'public');
const soloJson = process.argv.includes('--json');

const EXCEPCIONES_COLOR = new Set([
  'public/lib/engine/sheetExport.js',
  'public/modules/mrp/views/recetaDetalleView.js',
  'public/lib/engine/sheetEngine.js', // paleta de colores elegibles de celda (contenido, no chrome)
  'public/lib/engine/chartEngine.js', // SVG generado: fills de puntos y lineas de datos (contenido, no chrome)
]);

function listar(dir, filtro) {
  const out = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const completa = path.join(dir, entrada.name);
    if (entrada.isDirectory()) out.push(...listar(completa, filtro));
    else if (filtro(entrada.name)) out.push(completa);
  }
  return out;
}

const contar = (texto, re) => (texto.match(re) || []).length;
const rel = (f) => path.relative(raiz, f);

const cssFiles = listar(path.join(dirPublic, 'styles'), (n) => n.endsWith('.css'));
const jsFiles = [
  ...listar(path.join(dirPublic, 'lib', 'engine'), (n) => n.endsWith('.js')),
  ...listar(path.join(dirPublic, 'modules'), (n) => n.endsWith('.js')),
];
const tokensPath = path.join(dirPublic, 'styles', 'tokens.css');

const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const RGB_RE = /rgba?\([^)]*\)/g;

function esImportantLegitimo(lineas, idx) {
  // Categorias legitimas de !important: utilidades hidden y estados sin
  // navegacion, bloques sr-only, movimiento reducido, cursor de arrastre
  // de columnas, reset de inputs dentro de la celda en edicion de la hoja,
  // padding del input de contrasena con boton visible y la regla de
  // escritorio que oculta el sidebar en modo navbar.
  const ventana = lineas.slice(Math.max(0, idx - 40), idx + 1).join('\n');
  const linea = lineas[idx];
  if (/hidden|sin-navegacion|portal-publico|ve-col-resizing|clip-path|clip:/.test(linea)) return true;
  return /prefers-reduced-motion|sr-only|sr-hidden|sin-navegacion|portal-publico|ve-col-resizing|is-editing|password-wrap|\[hidden\]|\.hidden|@media \(min-width: 961px\)/.test(ventana);
}

function auditarArchivo(completa) {
  const texto = fs.readFileSync(completa, 'utf8');
  const relPath = rel(completa);
  const lineas = texto.split('\n');
  const esTokens = completa === tokensPath;
  const esExcepcion = EXCEPCIONES_COLOR.has(relPath);

  const hex = contar(texto, HEX_RE);
  const rgb = contar(texto, RGB_RE);
  const zLits = [...texto.matchAll(/z-index:\s*([^;]+);/g)]
    .map((m) => m[1].trim())
    .filter((v) => !v.includes('var(--z-'));
  let impLegit = 0;
  const impResto = [];
  lineas.forEach((linea, i) => {
    if (!linea.includes('!important')) return;
    if (esImportantLegitimo(lineas, i)) impLegit += 1;
    else impResto.push(i + 1);
  });

  return {
    archivo: relPath,
    exception: esExcepcion,
    hex: esTokens ? 0 : hex,
    rgb: esTokens ? 0 : rgb,
    coloresExcepcion: esExcepcion ? hex + rgb : 0,
    zLiterals: zLits,
    importantLegit: impLegit,
    importantResto: impResto,
    radiusPx: esTokens ? 0 : contar(texto, /border-radius:\s*\d+px/g),
    styleInline: contar(texto, /style="/g),
    declaraciones: contar(texto, /:\s*[^;{}]+;/g),
    varUsages: contar(texto, /var\(--/g),
  };
}

const reporteCss = cssFiles.map(auditarArchivo);
const reporteJs = jsFiles.map(auditarArchivo);

// Clases sx-* emitidas en JS sin definir en ningun CSS.
const sxDefinidas = new Set();
for (const f of cssFiles) {
  for (const m of fs.readFileSync(f, 'utf8').matchAll(/\.((?:sx|ve-sw)-[a-z0-9-]+)/g)) sxDefinidas.add(m[1]);
}
const sxEmitidas = new Map();
for (const f of jsFiles) {
  const texto = fs.readFileSync(f, 'utf8');
  for (const m of texto.matchAll(/\b(sx-[a-z0-9-]+)\b/g)) {
    if (!sxEmitidas.has(m[1])) sxEmitidas.set(m[1], rel(f));
  }
}
const sxHuerfanas = [...sxEmitidas.entries()]
  .filter(([clase]) => !sxDefinidas.has(clase))
  .map(([clase, archivo]) => ({ clase, archivo }));

// ---- Contraste de tokens en modo oscuro (calculado, WCAG) ----
const EXCEPCIONES_CONTRASTE = new Set(['--amber-ink', '--doc-paper-text']);
const esExcepcionContraste = (tok) =>
  EXCEPCIONES_CONTRASTE.has(tok)
  || tok.startsWith('--swatch-fg-')   // color de contenido elegido por el usuario, con su fondo par
  || tok.startsWith('--glass-');      // translucido sobre navy, no texto sobre superficie

function bloqueCss(texto, selector) {
  const i = texto.indexOf(selector);
  if (i < 0) return '';
  const j = texto.indexOf('{', i);
  let profundidad = 0;
  for (let k = j; k < texto.length; k++) {
    if (texto[k] === '{') profundidad++;
    else if (texto[k] === '}') { profundidad--; if (profundidad === 0) return texto.slice(j + 1, k); }
  }
  return '';
}

function auditarContrasteOscuro() {
  const textoTokens = fs.readFileSync(tokensPath, 'utf8');
  const parse = (txt) => Object.fromEntries(
    [...txt.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
  const efectivo = { ...parse(bloqueCss(textoTokens, ':root')), ...parse(bloqueCss(textoTokens, '[data-theme="dark"]')) };
  const resolver = (tok, vistos = new Set()) => {
    if (vistos.has(tok) || !(tok in efectivo)) return null;
    vistos.add(tok);
    const v = efectivo[tok];
    const m = v.match(/^var\((--[a-z0-9-]+)(?:,\s*([^)]+))?\)$/);
    return m ? (resolver(m[1], vistos) ?? (m[2] || '').trim()) : v;
  };
  const rgbDe = (v) => {
    if (!v) return null;
    const hex = v.match(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = [...h].map((c) => c + c).join('');
      return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    }
    const rgba = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return rgba ? [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])] : null;
  };
  const luminancia = (rgb) => {
    const lin = rgb.map((c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };
  const contraste = (a, b) => {
    const [hi, lo] = [Math.max(luminancia(a), luminancia(b)), Math.min(luminancia(a), luminancia(b))];
    return (hi + 0.05) / (lo + 0.05);
  };

  const fondos = ['--surface', '--bg-app', '--table-header-bg', '--input-bg']
    .map((f) => ({ token: f, valor: resolver(f), rgb: rgbDe(resolver(f)) }))
    .filter((f) => f.rgb);

  const usadosComoTexto = new Set();
  for (const f of cssFiles) {
    if (f === tokensPath) continue;
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?<![-\w])color:\s*var\((--[a-z0-9-]+)\)/g)) usadosComoTexto.add(m[1]);
  }

  const fallas = [];
  const justos = [];
  for (const tok of [...usadosComoTexto].sort()) {
    if (esExcepcionContraste(tok)) continue;
    const valor = resolver(tok);
    const rgb = rgbDe(valor);
    if (!rgb) continue;
    let peor = null;
    for (const fondo of fondos) {
      const c = contraste(rgb, fondo.rgb);
      if (!peor || c < peor.contraste) peor = { fondo: fondo.token, contraste: Math.round(c * 100) / 100 };
    }
    if (peor.contraste < 3) fallas.push({ token: tok, valorOscuro: valor, peor });
    else if (peor.contraste < 4.5) justos.push({ token: tok, valorOscuro: valor, peor });
  }

  const par = (textoTok, fondoTok) => {
    const a = rgbDe(resolver(textoTok));
    const b = rgbDe(resolver(fondoTok));
    return a && b ? Math.round(contraste(a, b) * 100) / 100 : null;
  };
  const paresClave = [
    { nombre: 'header de tabla (texto secundario)', contraste: par('--text-secondary', '--table-header-bg') },
    { nombre: 'header de tabla (legacy)', contraste: par('--color-secondary', '--table-header-bg') },
    { nombre: 'texto principal', contraste: par('--text-primary', '--surface') },
    { nombre: 'placeholder', contraste: par('--input-placeholder', '--input-bg') },
    { nombre: 'hoja documental fondo/texto', contraste: par('--doc-paper-text', '--doc-paper-bg') },
  ];
  return { fallas, justos, paresClave, fondos: fondos.map((f) => ({ token: f.token, valor: f.valor })) };
}

// ---- Filtros apilados: bloque simple con varias label+control a ancho completo ----
function auditarFiltrosApilados() {
  const hallazgos = [];
  for (const completa of jsFiles) {
    if (!rel(completa).startsWith('public/modules/')) continue;
    const texto = fs.readFileSync(completa, 'utf8');
    for (const m of texto.matchAll(/<div class="mb-sm">/g)) {
      const ventana = texto.slice(m.index, m.index + 1800);
      const labels = (ventana.match(/<label for=/g) || []).length;
      const controles = (ventana.match(/class="input"/g) || []).length;
      if (labels >= 2 && controles >= 2 && !/ve-filterbar|toolbar/.test(ventana)) {
        hallazgos.push({ archivo: rel(completa), linea: texto.slice(0, m.index).split('\n').length });
      }
    }
  }
  return hallazgos;
}

const conflictoContraste = auditarContrasteOscuro();
const filtrosApilados = auditarFiltrosApilados();


// ---- Padding en tarjetas: ningun texto, input o boton pegado al borde ----
// La tarjeta no tiene padding propio: el respiro lo dan reglas sobre sus
// hijos. Esta seccion verifica que la red de seguridad CSS exista para
// hijos directos y para contenido dentro de un div intermedio, y marca el
// antipatron de wrappers con solo margen superior (mt-md) que contienen
// botones o titulos directos sin padding lateral propio.
const SELECTORES_PADDING_TARJETA = [
  '.card > p', '.card > h2', '.card > h3',
  '.card > form', '.card > .form-grid', '.card > .actions', '.card > .toolbar',
  '.card > div > p', '.card > div > h2', '.card > div > h3',
  '.card > div > form', '.card > div > .form-grid', '.card > div > .actions', '.card > div > .toolbar',
  '.card-body',
];

function auditarPaddingTarjetas() {
  const cssComp = cssFiles.find((f) => f.endsWith('components.css'));
  const textoCss = cssComp ? fs.readFileSync(cssComp, 'utf8') : '';
  const faltantesCss = SELECTORES_PADDING_TARJETA.filter((sel) => !textoCss.includes(sel));

  const antipatrones = [];
  for (const completa of jsFiles) {
    if (!rel(completa).startsWith('public/modules/')) continue;
    const texto = fs.readFileSync(completa, 'utf8');
    for (const m of texto.matchAll(/<div class="mt-md">/g)) {
      const ventana = texto.slice(m.index, m.index + 400);
      const previo = texto.slice(Math.max(0, m.index - 300), m.index);
      if (/card-body|empty-state/.test(previo)) continue;
      if (/<button|<h3/.test(ventana.slice(0, 160))) {
        antipatrones.push({ archivo: rel(completa), linea: texto.slice(0, m.index).split('\n').length });
      }
    }
  }
  return { faltantesCss, antipatrones };
}

const paddingTarjetas = auditarPaddingTarjetas();

const total = (filas, campo) => filas.reduce((acc, r) => acc + (Array.isArray(r[campo]) ? r[campo].length : r[campo] || 0), 0);

const MOTORES_DETECT = [
  ['mountViewSchema', 'mountViewSchema'],
  ['mountEntityView', 'mountEntityView'],
  ['mountPageView', 'mountPageView'],
  ['mountDetailView', 'mountDetailView'],
  ['renderDataTable', 'renderDataTable'],
  ['renderSpreadsheetTable', 'renderSpreadsheetTable'],
  ['mountGoogleSheet', 'mountGoogleSheet'],
  ['mountRichEditor', 'richEditorEngine'],
  ['renderKanbanBoard', 'viewsEngine:kanban'],
  ['renderGanttChart', 'viewsEngine:gantt'],
  ['renderGroupedList', 'viewsEngine:lista'],
  ['renderHierarchyTree', 'viewsEngine:arbol'],
  ['renderComboFlowChart', 'chartEngine'],
  ['renderGroupedBarsChart', 'chartEngine'],
  ['renderCalendarView', 'calendarEngine'],
  ['createModal', 'modalEngine'],
  ['showFormModal', 'modalEngine'],
  ['showConfirmModal', 'modalEngine'],
  ['mountBlockEditor', 'blockEditorEngine'],
  ['renderMatrixTable', 'matrixEngine'],
  ['mountFormFields', 'formEngine'],
  ['mountGoogleSheet', undefined],
].filter(([, etiqueta]) => etiqueta);

const EXENTAS_S16 = new Set(['posView.js', 'authView.js', 'firmarPublicView.js', 'portalPublicView.js']);

function auditarPantallas() {
  const archivos = jsFiles.filter((f) => rel(f).startsWith('public/modules/'));
  return archivos.map((completa) => {
    const texto = fs.readFileSync(completa, 'utf8');
    const relPath = rel(completa);
    const base = path.basename(completa);
    const motores = [];
    for (const [token, etiqueta] of MOTORES_DETECT) {
      if (new RegExp(`\\b${token}\\b`).test(texto) && !motores.includes(etiqueta)) motores.push(etiqueta);
    }
    let clasificacion;
    if (EXENTAS_S16.has(base)) clasificacion = 'exenta/publica';
    else if (motores.includes('mountViewSchema') || motores.includes('mountEntityView')) clasificacion = 'declarativa (§16)';
    else if (motores.includes('mountPageView') || motores.includes('mountDetailView')) clasificacion = 'custom sobre motores';
    else clasificacion = 'custom sin carcasa de motor';

    const patrones = {};
    const contarPatron = (nombre, re) => {
      const c = (texto.match(re) || []).length;
      if (c > 0) patrones[nombre] = c;
    };
    contarPatron('badges', /class="[^"]*badge/g);
    contarPatron('toolbars', /toolbar|rich-tb-btn/g);
    contarPatron('empty-states', /emptyText|class="[^"]*empty/g);
    contarPatron('chips', /class="[^"]*chip/g);
    contarPatron('cards', /class="[^"]*\bcard\b/g);
    contarPatron('style-inline', /style="/g);

    return {
      archivo: relPath,
      modulo: relPath.split('/')[2] || 'raiz',
      clasificacion,
      motores,
      patrones,
    };
  });
}

if (process.argv.includes('--screens')) {
  const pantallas = auditarPantallas();
  const porClasificacion = {};
  for (const p of pantallas) porClasificacion[p.clasificacion] = (porClasificacion[p.clasificacion] || 0) + 1;
  if (soloJson) {
    console.log(JSON.stringify({ resumenClasificacion: porClasificacion, pantallas }, null, 2));
    process.exit(0);
  }
  console.log('UI AUDIT --screens: motores por pantalla en public/modules/\n');
  for (const [clase, cant] of Object.entries(porClasificacion).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${clase.padEnd(28)}${cant}`);
  }
  const porModulo = new Map();
  for (const p of pantallas) {
    if (!porModulo.has(p.modulo)) porModulo.set(p.modulo, []);
    porModulo.get(p.modulo).push(p);
  }
  for (const [modulo, items] of [...porModulo.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`\n## ${modulo}`);
    for (const p of items) {
      const patronesTxt = Object.entries(p.patrones).map(([k, v]) => `${k}×${v}`).join(' ');
      console.log(`  ${p.archivo} [${p.clasificacion}] motores: ${p.motores.join(', ') || '-'}${patronesTxt ? ` · patrones: ${patronesTxt}` : ''}`);
    }
  }
  process.exit(0);
}

const EXCEPCIONES_A11Y = [
  { patron: /h1\[tabindex="-1"\]/, motivo: 'foco programático al título al navegar (skip-link): sin recuadro a propósito' },
  { patron: /^\.gs-cell$/, motivo: 'celda de planilla: la activa se indica con borde/sombra (.gs-cell.active)' },
  { patron: /^\.gs-cell-input$/, motivo: 'input de edición dentro de la celda activa' },
];

function auditarAccesibilidad() {
  const reglas = [];
  for (const completa of cssFiles) {
    const texto = fs.readFileSync(completa, 'utf8');
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(texto)) !== null) {
      const selectores = m[1].split(',').map((s) => s.trim()).filter(Boolean);
      if (!selectores.length) continue;
      reglas.push({
        archivo: rel(completa).replaceAll('\\', '/'),
        linea: texto.slice(0, m.index).split('\n').length,
        selectores,
        cuerpo: m[2],
      });
    }
  }
  const reemplazoSinOutline = (cuerpo) => {
    const sinOutline = cuerpo.replace(/outline\s*:[^;}]+;?/g, '');
    return /box-shadow\s*:\s*(?!none)[^;}]+/.test(sinOutline)
      || /border(?:-(?:bottom|top|left|right))?(?:-color)?\s*:/.test(sinOutline)
      || /background\s*:\s*(?!transparent\b)[^;}]+/.test(sinOutline);
  };
  const quitarPseudosFoco = (sel) => sel.replace(/:(focus-visible|focus-within|focus)(\([^)]*\))?/g, '').trim();
  const basesFoco = new Set();
  const basesFocusWithin = new Set();
  let reglasFocusVisible = 0;
  for (const r of reglas) {
    const selTodo = r.selectores.join(' ');
    if (/:focus-visible\b/.test(selTodo)) reglasFocusVisible += 1;
    if (!reemplazoSinOutline(r.cuerpo) && !/outline\s*:\s*(?!none|0\b)[^;}]+/.test(r.cuerpo)) continue;
    for (const sel of r.selectores) {
      if (/:focus-within\b/.test(sel)) basesFocusWithin.add(quitarPseudosFoco(sel));
      else if (/:(focus-visible|focus)\b/.test(sel)) basesFoco.add(quitarPseudosFoco(sel));
    }
  }
  const hallazgos = [];
  const excepciones = [];
  for (const r of reglas) {
    if (!/outline\s*:\s*(none|0)(\s*!important)?\s*;/.test(r.cuerpo)) continue;
    if (reemplazoSinOutline(r.cuerpo)) continue;
    const bases = r.selectores.map(quitarPseudosFoco);
    if (bases.some((b) => basesFoco.has(b))) continue;
    const primerClase = (sel) => (sel.match(/\.[A-Za-z0-9_-]+/) || [''])[0];
    const dentroDeFocusWithin = bases.some((b) => {
      const clase = primerClase(b);
      return clase && [...basesFocusWithin].some((base) => clase.startsWith(base));
    });
    if (dentroDeFocusWithin) continue;
    const exc = EXCEPCIONES_A11Y.find((e) => r.selectores.some((s) => e.patron.test(s)));
    if (exc) {
      excepciones.push({ archivo: r.archivo, linea: r.linea, selector: r.selectores.join(', '), motivo: exc.motivo });
      continue;
    }
    hallazgos.push({ archivo: r.archivo, linea: r.linea, selector: r.selectores.join(', ').slice(0, 140) });
  }
  const imgSinAlt = [];
  for (const completa of jsFiles) {
    const texto = fs.readFileSync(completa, 'utf8');
    for (const m of texto.matchAll(/<img\b[^>]*>/gi)) {
      if (!/\balt\s*=/.test(m[0])) {
        imgSinAlt.push({ archivo: rel(completa).replaceAll('\\', '/'), linea: texto.slice(0, m.index).split('\n').length, extracto: m[0].slice(0, 120) });
      }
    }
  }
  const focoVisibleGlobal = reglas.some((r) => {
    const sel = r.selectores.join(' ');
    return /a:focus-visible/.test(sel) && /button:focus-visible/.test(sel) && /outline\s*:\s*2px/.test(r.cuerpo);
  });
  const modalTexto = fs.existsSync(path.join(dirPublic, 'lib', 'engine', 'modalEngine.js'))
    ? fs.readFileSync(path.join(dirPublic, 'lib', 'engine', 'modalEngine.js'), 'utf8')
    : '';
  const modalTrapOk = modalTexto.includes('Escape') && modalTexto.includes('focusables') && modalTexto.includes('elementoPrevio');
  return { focoVisibleGlobal, reglasFocusVisible, outlineNoneSinReemplazo: hallazgos, excepcionesA11y: excepciones, imgSinAlt, modalTrapOk };
}

const accesibilidad = auditarAccesibilidad();

const resumen = {
  css: {
    hexFueraDeTokens: total(reporteCss, 'hex'),
    rgbFueraDeTokens: total(reporteCss, 'rgb'),
    coloresEnExcepciones: total(reporteCss, 'coloresExcepcion'),
    zIndexLiterales: total(reporteCss, 'zLiterals'),
    importantLegitimos: total(reporteCss, 'importantLegit'),
    importantResto: total(reporteCss, 'importantResto'),
    radiusPx: total(reporteCss, 'radiusPx'),
  },
  js: {
    hex: total(reporteJs, 'hex'),
    rgb: total(reporteJs, 'rgb'),
    coloresEnExcepciones: total(reporteJs, 'coloresExcepcion'),
    styleInline: total(reporteJs, 'styleInline'),
    sxHuerfanas: sxHuerfanas.length,
  },
  contrasteOscuro: {
    fallas: conflictoContraste.fallas.length,
    justos: conflictoContraste.justos.length,
  },
  accesibilidad: {
    focoVisibleGlobal: accesibilidad.focoVisibleGlobal,
    reglasFocusVisible: accesibilidad.reglasFocusVisible,
    outlineNoneSinReemplazo: accesibilidad.outlineNoneSinReemplazo.length,
    excepcionesA11y: accesibilidad.excepcionesA11y.length,
    imgSinAlt: accesibilidad.imgSinAlt.length,
    modalTrapOk: accesibilidad.modalTrapOk,
  },
  filtrosApilados: filtrosApilados.length,
  paddingTarjetas: {
    faltantesCss: paddingTarjetas.faltantesCss.length,
    antipatrones: paddingTarjetas.antipatrones.length,
  },
};

if (soloJson) {
  console.log(JSON.stringify({ resumen, css: reporteCss, js: reporteJs, sxHuerfanas, contrasteOscuro: conflictoContraste, filtrosApilados, paddingTarjetas, accesibilidad }, null, 2));
  process.exit(0);
}

const linea = (titulo, valor) => console.log(`  ${titulo.padEnd(38)}${valor}`);
console.log('UI AUDIT — baseline visual de public/ (solo lectura)\n');
console.log('CSS (fuera de tokens.css):');
linea('hex hardcodeados', resumen.css.hexFueraDeTokens);
linea('rgb/rgba hardcodeados', resumen.css.rgbFueraDeTokens);
linea('z-index literales (sin var(--z-*))', resumen.css.zIndexLiterales);
linea('!important legitimos ([hidden]/sr-only)', resumen.css.importantLegitimos);
linea('!important resto', resumen.css.importantResto);
linea('border-radius en px', resumen.css.radiusPx);
console.log('\nJS (engine + modules):');
linea('hex hardcodeados', resumen.js.hex);
linea('rgb/rgba hardcodeados', resumen.js.rgb);
linea('style=" inline', resumen.js.styleInline);
linea('clases sx-* sin definir en CSS', resumen.js.sxHuerfanas);
console.log('\nExcepciones documentadas (impresion/canvas, no cuentan como deuda):');
linea('colores en archivos exceptuados', resumen.css.coloresEnExcepciones + resumen.js.coloresEnExcepciones);
for (const f of EXCEPCIONES_COLOR) console.log(`  - ${f}`);

console.log('\nContraste en modo oscuro (tokens usados como texto, WCAG calculado):');
for (const f of conflictoContraste.fallas) console.log(`  FALLA ${f.token} = ${f.valorOscuro} vs ${f.peor.fondo} -> ${f.peor.contraste}:1`);
for (const f of conflictoContraste.justos) console.log(`  justo ${f.token} = ${f.valorOscuro} vs ${f.peor.fondo} -> ${f.peor.contraste}:1`);
if (!conflictoContraste.fallas.length) console.log('  FALLA 0 tokens bajo 3:1 (excepciones documentadas: papel, ámbar sobre ámbar, contenido swatch, glass)');
for (const p of conflictoContraste.paresClave) console.log(`  par ${p.nombre}: ${p.contraste}:1`);
console.log('\nAccesibilidad (WCAG — foco visible, outline, imágenes, modal):');
linea('foco visible global (a/button/select)', accesibilidad.focoVisibleGlobal ? 'sí' : 'NO');
linea('reglas :focus-visible', accesibilidad.reglasFocusVisible);
linea('outline:none sin reemplazo visible', accesibilidad.outlineNoneSinReemplazo.length);
for (const h of accesibilidad.outlineNoneSinReemplazo) console.log(`  HALLAZGO ${h.archivo}:${h.linea} ${h.selector}`);
for (const e of accesibilidad.excepcionesA11y) console.log(`  excepción ${e.archivo}:${e.linea} ${e.selector} — ${e.motivo}`);
linea('img sin alt', accesibilidad.imgSinAlt.length);
for (const h of accesibilidad.imgSinAlt) console.log(`  HALLAZGO ${h.archivo}:${h.linea} ${h.extracto}`);
linea('modal con trap de foco + Esc + restaura', accesibilidad.modalTrapOk ? 'sí' : 'NO');
console.log('\nFiltros apilados (bloque simple con label+control a ancho completo):');
if (filtrosApilados.length) for (const h of filtrosApilados) console.log(`  ${h.archivo}:${h.linea}`);
else console.log('  0 hallazgos (patrón esperado: renderFilterBar / toolbar ve-filterbar)');
console.log('\nPadding en tarjetas (nada pegado al borde):');
if (paddingTarjetas.faltantesCss.length) for (const sel of paddingTarjetas.faltantesCss) console.log(`  FALTA CSS ${sel}`);
if (paddingTarjetas.antipatrones.length) for (const a of paddingTarjetas.antipatrones) console.log(`  wrapper mt-md sin padding lateral: ${a.archivo}:${a.linea}`);
if (!paddingTarjetas.faltantesCss.length && !paddingTarjetas.antipatrones.length) console.log('  OK red de respiro completa y sin antipatrones mt-md');
console.log('\nCobertura var(--...) por CSS:');
for (const r of reporteCss) {
  const cobertura = r.declaraciones ? Math.round((r.varUsages / r.declaraciones) * 100) : 0;
  console.log(`  ${r.archivo.padEnd(38)} var-use=${String(r.varUsages).padStart(4)}  declaraciones=${String(r.declaraciones).padStart(4)}  (${cobertura}%)`);
}

const top = (filas, campo, n = 6) => [...filas]
  .filter((r) => (Array.isArray(r[campo]) ? r[campo].length : r[campo]) > 0)
  .sort((a, b) => (Array.isArray(b[campo]) ? b[campo].length : b[campo]) - (Array.isArray(a[campo]) ? a[campo].length : a[campo]))
  .slice(0, n);
console.log('\nTop hex/rgb en CSS:');
for (const r of top(reporteCss, 'hex')) console.log(`  ${r.archivo}  hex=${r.hex} rgb=${r.rgb}`);
console.log('\nTop style= en JS:');
for (const r of top(reporteJs, 'styleInline')) console.log(`  ${r.archivo}  style=${r.styleInline}`);
if (sxHuerfanas.length) {
  console.log('\nClases sx-* huerfanas (emitidas en JS, sin CSS):');
  for (const h of sxHuerfanas) console.log(`  ${h.clase}  <- ${h.archivo}`);
}
const zDetalle = reporteCss.filter((r) => r.zLiterals.length);
if (zDetalle.length) {
  console.log('\nz-index literales por archivo:');
  for (const r of zDetalle) console.log(`  ${r.archivo}  ${r.zLiterals.join(', ')}`);
}
