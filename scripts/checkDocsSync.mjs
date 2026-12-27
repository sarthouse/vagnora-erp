/**
 * Sincronía documental (recordatorio con enforcement, sin dependencias):
 * compara el cambio actual (staged o vs HEAD) y avisa qué documentación
 * quedó sin tocar por módulo, según la regla de sincronía de DEVELOPMENT_RULES.
 *
 * Uso:
 *   node scripts/checkDocsSync.mjs              # staged + sin stagear vs HEAD
 *   node scripts/checkDocsSync.mjs --staged     # solo lo staged (pre-commit)
 *   node scripts/checkDocsSync.mjs --base <ref> # rango ref..HEAD
 *   node scripts/checkDocsSync.mjs --warn-only  # nunca sale con error
 *
 * Bypass: CHECK_DOCS_SYNC=0 (emergencia; el hook de .githooks lo respeta).
 * Salida 1 si hay huecos (salvo --warn-only): pensada para pre-commit.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const warnOnly = args.includes('--warn-only') || process.env.CHECK_DOCS_SYNC === '0';
const stagedOnly = args.includes('--staged');
const baseIdx = args.indexOf('--base');
const base = baseIdx >= 0 ? args[baseIdx + 1] : null;

function git(...commandArgs) {
  return execFileSync('git', commandArgs, { encoding: 'utf8' }).trim();
}

function archivosCambiados() {
  const set = new Set();
  const agregar = (salida) => {
    for (const linea of String(salida || '').split(/\r?\n/)) {
      const limpia = linea.trim().replace(/^"|"$/g, '');
      if (limpia) set.add(limpia);
    }
  };
  if (base) {
    agregar(git('diff', '--name-only', `${base}...HEAD`));
    agregar(git('ls-files', '--others', '--exclude-standard'));
    return set;
  }
  if (stagedOnly) {
    agregar(git('diff', '--cached', '--name-only'));
    return set;
  }
  agregar(git('diff', '--name-only', 'HEAD'));
  agregar(git('ls-files', '--others', '--exclude-standard'));
  return set;
}

const cambiados = archivosCambiados();
if (!cambiados.size) {
  console.log('[check:docs] Sin cambios para revisar.');
  process.exit(0);
}

const esDoc = (p) => p.startsWith('docs/') || p === 'README.md' || p === 'CONTRIBUTING.md';
const tocóDocs = [...cambiados].some(esDoc);

const modulos = new Map();
function marcarModulo(nombre, categoria) {
  if (!modulos.has(nombre)) modulos.set(nombre, new Set());
  modulos.get(nombre).add(categoria);
}

for (const p of cambiados) {
  const mSrc = p.match(/^src\/modules\/([^/]+)\//);
  const mPub = p.match(/^public\/modules\/([^/]+)\//);
  const mod = mSrc?.[1] || mPub?.[1];
  if (!mod) continue;
  if (p.endsWith('/tour.js')) continue; // el tour cuenta como documentación del módulo
  if (p.includes('/routes/')) marcarModulo(mod, 'rutas');
  else if (p.includes('/models.js')) marcarModulo(mod, 'modelos');
  else if (mPub && p.includes('/views/')) marcarModulo(mod, 'vistas');
  else marcarModulo(mod, 'código');
}

const tourDelModulo = (mod) => cambiados.has(`public/modules/${mod}/tour.js`);
const docsGenerales = ['docs/MANUAL.md', 'docs/MODULOS.md', 'docs/SPECS_TECNICAS.md', 'docs/FLUJOS_FUNCIONALES.md', 'docs/INTEGRACIONES.md'];
const tocóDocGeneral = docsGenerales.some((d) => cambiados.has(d));

// Capturas del manual atadas al diff: si cambiaron vistas de un módulo con
// captura asociada y el PNG no se regeneró en este cambio, se recuerda el
// comando exacto (scripts/capturasManual.mjs contra la demo local).
const capturasPorModulo = new Map();
try {
  const scriptCapturas = fs.readFileSync(path.join(process.cwd(), 'scripts/capturasManual.mjs'), 'utf8');
  const capturas = [...scriptCapturas.matchAll(/'([^']+)':\s*\{\s*ruta:\s*'([^']+)',\s*archivo:\s*'([^']+)'/g)]
    .map((m) => ({ nombre: m[1], ruta: m[2], archivo: m[3] }));
  const idxModulos = fs.readFileSync(path.join(process.cwd(), 'public/modules/index.js'), 'utf8');
  const prefijosPorDir = new Map();
  for (const m of idxModulos.matchAll(/\{\s*id:\s*'([^']+)'[\s\S]*?prefixes:\s*\[([^\]]*)\][\s\S]*?import\('\.\/([^']+)\/index\.js'\)/g)) {
    prefijosPorDir.set(m[3], [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  }
  for (const cap of capturas) {
    for (const [dir, prefijos] of prefijosPorDir.entries()) {
      if (prefijos.some((p) => cap.ruta === p || cap.ruta.startsWith(`${p}/`))) {
        if (!capturasPorModulo.has(dir)) capturasPorModulo.set(dir, []);
        capturasPorModulo.get(dir).push(cap);
      }
    }
  }
} catch { /* sin script de capturas: no hay recordatorio */ }

const huecos = [];
for (const [mod, categorias] of [...modulos.entries()].sort()) {
  const sugerencias = [];
  if (categorias.has('rutas') && !cambiados.has('docs/SPECS_TECNICAS.md')) {
    sugerencias.push('SPECS_TECNICAS.md (endpoints nuevos/cambiados)');
  }
  if (categorias.has('modelos') && !cambiados.has('docs/SPECS_TECNICAS.md')) {
    sugerencias.push('SPECS_TECNICAS.md (mapa de tablas)');
  }
  if (categorias.has('vistas') && !tourDelModulo(mod) && !cambiados.has('docs/MANUAL.md')) {
    sugerencias.push(`tour del módulo (public/modules/${mod}/tour.js) o MANUAL.md (pantalla nueva/cambiada)`);
  }
  // La doc general solo se exige ante cambios visibles (rutas, modelos o
  // vistas); un refactor interno de servicios no obliga a tocar docs.
  if (!tocóDocGeneral && !tourDelModulo(mod)
    && (categorias.has('rutas') || categorias.has('modelos') || categorias.has('vistas'))) {
    sugerencias.push(...docsGenerales.map((d) => d));
  }
  if (categorias.has('vistas')) {
    const caps = capturasPorModulo.get(mod) || [];
    const sinRegenerar = caps.filter((c) => !cambiados.has(`docs/assets/manual/${c.archivo}`));
    if (caps.length && sinRegenerar.length === caps.length) {
      sugerencias.push(`regenerar capturas del manual: node scripts/capturasManual.mjs ${sinRegenerar.map((c) => c.nombre).join(' ')}`);
    }
  }
  const unicas = [...new Set(sugerencias)];
  if (unicas.length) {
    huecos.push({ mod, categorias: [...categorias].join(', '), sugerencias: unicas });
  }
}

if (!huecos.length) {
  console.log('[check:docs] OK: la documentación acompaña el cambio' + (tocóDocs ? ' (docs tocados en el mismo cambio).' : ' (sin cambios de código que documentar).'));
  process.exit(0);
}

console.log('[check:docs] Faltan toques de documentación para estos módulos:');
for (const h of huecos) {
  console.log(`\n  ${h.mod} (${h.categorias}) — revisar:`);
  for (const s of h.sugerencias) console.log(`    - ${s}`);
}
console.log('\nBypass de emergencia: CHECK_DOCS_SYNC=0 git commit ... (dejar constancia del porqué en el mensaje).');
process.exit(warnOnly ? 0 : 1);
