/**
 * Genera un borrador de release notes desde los commits (sin tocar archivos
 * salvo --out). Pensado para revisar antes de pegar en CAMBIOS.md:
 * agrupa por tipo conventional-commit, destaca los cambios incompatibles
 * (líneas "Cambio incompatible:" o BREAKING CHANGE en el cuerpo) y puede
 * emitir el borrador de líneas para COMPLETADOS.md (--completados).
 *
 * Uso:
 *   node scripts/releaseNotes.mjs                       # desde el último tag
 *   node scripts/releaseNotes.mjs v0.9.1..HEAD          # rango explícito
 *   node scripts/releaseNotes.mjs --version 0.11.0      # encabezado de versión
 *   node scripts/releaseNotes.mjs --completados         # + líneas para COMPLETADOS.md
 *   node scripts/releaseNotes.mjs --out borrador.md
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (nombre) => args.includes(nombre);
const valorDe = (nombre) => {
  const idx = args.indexOf(nombre);
  return idx >= 0 ? args[idx + 1] : null;
};
const rangoArg = args.find((a) => !a.startsWith('--') && a.includes('..'));
const out = valorDe('--out');
const version = valorDe('--version');

function git(...commandArgs) {
  return execFileSync('git', commandArgs, { encoding: 'utf8' });
}

let rango = rangoArg;
let desdeTag = null;
if (!rango) {
  try {
    desdeTag = git('describe', '--tags', '--abbrev=0', 'HEAD').trim();
    rango = `${desdeTag}..HEAD`;
  } catch {
    rango = 'HEAD~20..HEAD';
  }
}

const crudo = git('log', rango, '--format=%H%x1f%s%x1f%b%x1e', '--no-merges');
const commits = crudo.split('\x1e').map((s) => s.trim()).filter(Boolean).map((bloque) => {
  const [hash, subject, ...resto] = bloque.split('\x1f');
  const body = resto.join(' ');
  const m = String(subject || '').match(/^(\w+)(?:\(([^)]+)\))?(!)?:\s*(.*)$/);
  const incompatibles = [];
  for (const linea of String(body || '').split(/\r?\n/)) {
    const limpia = linea.trim();
    if (/^Cambio incompatible:/i.test(limpia)) incompatibles.push(limpia.replace(/^Cambio incompatible:\s*/i, ''));
    if (/^BREAKING[ -]CHANGE:/i.test(limpia)) incompatibles.push(limpia.replace(/^BREAKING[ -]CHANGE:\s*/i, ''));
  }
  return {
    hash: String(hash || '').slice(0, 7),
    tipo: m?.[1] || 'otros',
    scope: m?.[2] || '',
    breaking: Boolean(m?.[3]) || incompatibles.length > 0,
    subject: m?.[4] || String(subject || ''),
    incompatibles,
    primeraLineaCuerpo: String(body || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '',
  };
});

const GRUPOS = [
  ['feat', 'Nuevas funciones'],
  ['fix', 'Arreglos y correcciones'],
  ['perf', 'Rendimiento'],
  ['refactor', 'Refactor'],
  ['docs', 'Documentación'],
  ['test', 'Tests'],
  ['chore', 'Mantenimiento'],
];
const titulos = new Map(GRUPOS);
const conTitulo = (c) => (c.scope ? `**${c.scope}:** ${c.subject}` : c.subject);

const lineas = [];
lineas.push(version ? `## v${version} - ${new Date().toISOString().slice(0, 10)}` : `## Sin publicar (borrador desde ${desdeTag || 'el rango pedido'})`);
lineas.push('');

const incompatibles = commits.flatMap((c) => c.incompatibles.map((detalle) => ({ detalle, asunto: c.subject, hash: c.hash })));
if (incompatibles.length) {
  lineas.push('### Cambios incompatibles');
  lineas.push('');
  for (const inc of incompatibles) lineas.push(`- **Cambio incompatible:** ${inc.detalle} (${inc.asunto}, \`${inc.hash}\`)`);
  lineas.push('');
}

const porGrupo = new Map();
for (const c of commits) {
  if (!porGrupo.has(c.tipo)) porGrupo.set(c.tipo, []);
  porGrupo.get(c.tipo).push(c);
}
for (const [tipo, titulo] of GRUPOS) {
  const items = porGrupo.get(tipo) || [];
  if (!items.length) continue;
  lineas.push(`### ${titulo}`);
  lineas.push('');
  for (const c of items) lineas.push(`- ${conTitulo(c)} (\`${c.hash}\`)`);
  lineas.push('');
}
const resto = commits.filter((c) => !titulos.has(c.tipo));
if (resto.length) {
  lineas.push('### Otros cambios');
  lineas.push('');
  for (const c of resto) lineas.push(`- ${conTitulo(c)} (\`${c.hash}\`)`);
  lineas.push('');
}

let salida = lineas.join('\n');
if (flag('--completados')) {
  salida += '\n<!-- Borrador para COMPLETADOS.md (revisar/redactar a mano) -->\n';
  for (const c of commits.filter((x) => ['feat', 'fix'].includes(x.tipo))) {
    const cuerpo = c.primeraLineaCuerpo && c.primeraLineaCuerpo !== c.subject ? ` ${c.primeraLineaCuerpo}` : '';
    salida += `- ✅ **${c.subject}**${c.scope ? ` (${c.scope})` : ''}: ${cuerpo.trim()} (\`${c.hash}\`)\n`;
  }
}

if (out) {
  fs.writeFileSync(out, salida, 'utf8');
  console.log(`Borrador escrito en ${out} (${commits.length} commits desde ${desdeTag || rango}).`);
} else {
  process.stdout.write(salida);
}
