/**
 * Auditoría de archivos huérfanos: archivos .js sin ningún importador en todo
 * el repo (incluidos imports dinámicos de módulos lazy). Los tests cuentan como
 * importadores (conservador: un archivo usado solo por tests no se marca).
 * Uso: node scripts/codeAudit.mjs  (exit 1 si encuentra huérfanos)
 */
import fs from 'node:fs';
import path from 'node:path';

const ENTRYPOINTS = new Set(['server.js', 'public/app.js']);
const ROOTS = ['src', 'public', 'scripts', 'tests'];

const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(full); }
    else if (e.name.endsWith('.js') || e.name.endsWith('.mjs')) files.push(full);
  }
};
ROOTS.forEach(walk);

const byPath = new Map(files.map(f => [path.resolve(f), f]));
const importers = new Map(files.map(f => [f, new Set()]));
const importRe = /(?:from\s*|import\s*\(?\s*|require\(\s*)['"]([^'"]+)['"]/g;

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(importRe)) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const base = path.resolve(path.dirname(f), spec);
    for (const c of [base, `${base}.js`, `${base}.mjs`, path.join(base, 'index.js')]) {
      if (byPath.has(c)) { importers.get(byPath.get(c)).add(f); break; }
    }
  }
}

const orphans = files.filter(f =>
  !importers.get(f).size
  && !ENTRYPOINTS.has(f)
  && !f.startsWith('tests/')
  && !f.startsWith('scripts/'));

console.log(`[codeAudit] ${files.length} archivos JS revisados.`);
if (orphans.length) {
  console.log(`[codeAudit] HUÉRFANOS (${orphans.length}): sin importadores en todo el repo.`);
  for (const o of orphans) console.log(`  - ${o} (${fs.statSync(o).size} bytes)`);
  process.exit(1);
}
console.log('[codeAudit] OK: ningún archivo huérfano.');
