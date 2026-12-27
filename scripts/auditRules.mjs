import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import * as r01 from './audit/01-orm.mjs';
import * as r02 from './audit/02-srp-print.mjs';
import * as r03 from './audit/03-ui.mjs';
import * as r04 from './audit/04-poo.mjs';
import * as r05 from './audit/05-docs-numeracion.mjs';
import * as r06 from './audit/06-ssot.mjs';
import * as r07 from './audit/07-frontend.mjs';
import * as r08 from './audit/08-import-exchange.mjs';
import * as r09 from './audit/09-ssot-territorial-print.mjs';
import * as r10 from './audit/10-poo-print.mjs';
import * as r11 from './audit/11-docs-consistencia.mjs';
import * as r12 from './audit/12-desacoplamiento.mjs';
import * as r13 from './audit/13-es-modules.mjs';
import * as r14 from './audit/14-dag.mjs';
import * as r15 from './audit/15-ciclos.mjs';
import * as r16 from './audit/16-registro-modelos.mjs';
import * as r17 from './audit/17-cambio-empresa.mjs';
import * as r18 from './audit/18-handlers-grilla.mjs';
import * as r19 from './audit/19-ssot-registros.mjs';
import * as r20 from './audit/20-lazy-tours.mjs';
import * as r21 from './audit/21-integridad-docs.mjs';
import * as r22 from './audit/22-specs-tablas.mjs';
import * as r24 from './audit/24-alt-tours.mjs';
import * as r25 from './audit/25-legacy-print.mjs';
import * as r27 from './audit/27-trazabilidad.mjs';
import * as r28 from './audit/28-paridad.mjs';
import * as r29 from './audit/29-tamanos.mjs';
import * as r30 from './audit/30-presentaciones.mjs';

/**
 * Auditoría de reglas del repo (punto de entrada único).
 * Cada regla vive en scripts/audit/NN-*.mjs y exporta run(ctx).
 * Uso: node scripts/auditRules.mjs [--only 8,20] [--changed|--staged] [--timing] [--update-baseline]
 */
const REGLAS = [r01, r02, r03, r04, r05, r06, r07, r08, r09, r10, r11, r12, r13, r14, r15, r16, r17, r18, r19, r20, r21, r22, r24, r25, r27, r28, r29, r30];

const ROOT = process.cwd();

async function walkFiles(dir, exts = ['.js', '.mjs'], acc = []) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walkFiles(full, exts, acc);
      } else if (entry.isFile() && exts.some(e => entry.name.endsWith(e))) {
        acc.push(full);
      }
    }));
  } catch { /* ignore missing dir */ }
  return acc;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replaceAll('\\', '/');
}

function stripComments(line) {
  const idx = line.indexOf('//');
  return idx >= 0 ? line.slice(0, idx) : line;
}

function gitSalidas(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

async function main() {
  const t0 = Date.now();
  const argv = process.argv.slice(2);
  const soloIdx = argv.indexOf('--only');
  const solo = soloIdx >= 0 ? new Set(String(argv[soloIdx + 1] || '').split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const conTiming = argv.includes('--timing');
  const actualizarBaseline = argv.includes('--update-baseline');
  const modoCambio = argv.includes('--changed') || argv.includes('--staged');

  const [
    srcAllFiles,
    publicJsFiles,
    publicEngineFiles,
    cssFiles,
    docFiles,
    testFiles,
  ] = await Promise.all([
    walkFiles(path.join(ROOT, 'src')),
    walkFiles(path.join(ROOT, 'public')),
    walkFiles(path.join(ROOT, 'public/lib/engine')),
    walkFiles(path.join(ROOT, 'public/styles'), ['.css']),
    walkFiles(path.join(ROOT, 'docs'), ['.md']),
    walkFiles(path.join(ROOT, 'tests')),
  ]);
  const publicViewFiles = publicJsFiles.filter(f => /^public\/modules\/[^/]+\/views\//.test(rel(f)));
  const srcServiceFiles = srcAllFiles.filter(f => /^src\/modules\/[^/]+\/services\//.test(rel(f)));
  const srcRouteFiles = srcAllFiles.filter(f => /^src\/(routes\/|modules\/[^/]+\/routes\/)/.test(rel(f)));
  const srcPrintFiles = srcAllFiles.filter(f => /^src\/(core|modules\/[^/]+)\/print\//.test(rel(f)));

  const fileContents = new Map();
  const allToRead = new Set([
    ...srcServiceFiles,
    ...srcRouteFiles,
    ...srcPrintFiles,
    ...srcAllFiles,
    ...publicJsFiles,
    ...cssFiles,
    ...docFiles,
    ...testFiles,
    path.join(ROOT, 'docs', 'DEVELOPMENT_RULES.md'),
    path.join(ROOT, 'tsconfig.json'),
  ]);
  await Promise.all(Array.from(allToRead).map(async (f) => {
    try {
      fileContents.set(f, await fs.readFile(f, 'utf8'));
    } catch { /* ignore */ }
  }));

  // Modo --changed/--staged: los módulos por-archivo solo recorren los
  // archivos tocados; los estructurales (filtrarPorCambio=false) van completos.
  let cambiados = null;
  if (modoCambio) {
    cambiados = new Set();
    const salida = argv.includes('--staged')
      ? gitSalidas('diff', '--cached', '--name-only')
      : `${gitSalidas('diff', '--name-only', 'HEAD')}\n${gitSalidas('ls-files', '--others', '--exclude-standard')}`;
    for (const linea of salida.split(/\r?\n/)) {
      const limpia = linea.trim().replace(/^"|"$/g, '');
      if (limpia) cambiados.add(limpia);
    }
  }
  const filtrar = (archivos) => (cambiados
    ? archivos.filter((f) => cambiados.has(rel(f)))
    : archivos);

  const errors = [];
  const warnings = [];
  const infos = [];

  const setsCompletos = {
    srcAllFiles, publicJsFiles, publicViewFiles, srcServiceFiles,
    srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles, publicEngineFiles,
  };
  const setsFiltrados = cambiados ? {
    srcAllFiles: filtrar(srcAllFiles),
    publicJsFiles: filtrar(publicJsFiles),
    publicViewFiles: filtrar(publicViewFiles),
    srcServiceFiles: filtrar(srcServiceFiles),
    srcRouteFiles: filtrar(srcRouteFiles),
    srcPrintFiles: filtrar(srcPrintFiles),
    cssFiles: filtrar(cssFiles),
    docFiles: filtrar(docFiles),
    testFiles: filtrar(testFiles),
    publicEngineFiles: filtrar(publicEngineFiles),
  } : setsCompletos;

  const ctxBase = {
    ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents,
    ...setsCompletos,
  };

  for (const modulo of REGLAS) {
    if (solo && !(modulo.reglas || []).some((r) => solo.has(r) || solo.has(modulo.id))) continue;
    const ctx = {
      ...ctxBase,
      ...(modulo.filtrarPorCambio && cambiados ? setsFiltrados : {}),
    };
    const tRegla = Date.now();
    await modulo.run(ctx);
    if (conTiming) infos.push(`[Timing] ${modulo.id} (${(modulo.reglas || []).join(', ')}): ${Date.now() - tRegla} ms`);
  }

  // Regla 26: Ratchet de warnings. El baseline (scripts/audit-baseline.json)
  // congela las firmas normalizadas vigentes; un warning nuevo sobre el
  // baseline es error. Actualizar con --update-baseline al aceptar deuda nueva.
  const normalizarWarning = (w) => String(w).replace(/:\d+/g, ':N').replace(/\b\d[\d.,]*\b/g, '#').trim();
  const baselinePath = path.join(ROOT, 'scripts/audit-baseline.json');
  if (actualizarBaseline) {
    const firmadas = warnings.map(normalizarWarning).sort();
    await fs.writeFile(baselinePath, JSON.stringify({ warnings: firmadas }, null, 2) + '\n', 'utf8');
    infos.push(`[Regla 26 - Ratchet] Baseline actualizado: ${firmadas.length} warning(s) normalizados`);
  } else if (existsSync(baselinePath)) {
    try {
      const baseline = JSON.parse(await fs.readFile(baselinePath, 'utf8'));
      const conteoBase = new Map();
      for (const w of baseline.warnings || []) conteoBase.set(w, (conteoBase.get(w) || 0) + 1);
      for (const w of warnings) {
        const firma = normalizarWarning(w);
        const quedan = conteoBase.get(firma) || 0;
        if (quedan > 0) conteoBase.set(firma, quedan - 1);
        else errors.push(`[Regla 26 - Ratchet] Warning nuevo sobre el baseline: ${w} (actualizar con --update-baseline solo aceptando la deuda)`);
      }
    } catch (err) {
      errors.push(`[Regla 26 - Ratchet] Baseline ilegible: ${err.message}`);
    }
  } else {
    infos.push('[Regla 26 - Ratchet] Sin scripts/audit-baseline.json: correr una vez con --update-baseline para congelar');
  }

  console.log(`=== Auditoría de Reglas (vagnora-erp) [${Date.now() - t0} ms] ===`);
  for (const info of infos) console.log(`INFO: ${info}`);
  for (const warn of warnings) console.log(`WARN: ${warn}`);
  for (const err of errors) console.error(`ERROR: ${err}`);

  if (errors.length === 0) {
    console.log('OK: Todas las reglas críticas se cumplen (0 errores).');
    process.exit(0);
  } else {
    console.error(`FALLO: Se encontraron ${errors.length} violaciones críticas.`);
    process.exit(1);
  }
}

main();
