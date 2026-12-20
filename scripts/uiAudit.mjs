#!/usr/bin/env node
/**
 * Auditoría visual del frontend (solo lectura).
 *
 * Escanea public/ y reporta por archivo: colores hardcodeados fuera de
 * tokens.css, z-index literales, !important, border-radius en px,
 * estilos inline en JS y clases sx-* emitidas sin definir en CSS.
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
  const ventana = lineas.slice(Math.max(0, idx - 6), idx + 1).join('\n');
  return /\[hidden\]|sr-only|visually-hidden|clip-path|clip:/.test(ventana);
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
};

if (soloJson) {
  console.log(JSON.stringify({ resumen, css: reporteCss, js: reporteJs, sxHuerfanas }, null, 2));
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
