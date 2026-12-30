#!/usr/bin/env node
/**
 * Inventario N+1 previo a la Fase 1 de Postgres (§6): encuentra llamadas a la
 * capa repositorio dentro de loops (for/while/forEach/map) en src/modules.
 * En SQLite cada llamada cuesta microsegundos; contra Postgres cada una es un
 * roundtrip (~0,5 ms medidos en el spike), así que los loops de lectura por
 * fila son la condición previa a batchificar antes del corte.
 *
 * Heurística léxica (como pgInventory): no es un gate, es una foto para
 * priorizar. Clasifica lecturas vs escrituras y cuenta por módulo/archivo.
 *
 * Uso:
 *   node scripts/pgN1Inventory.mjs            informe legible
 *   node scripts/pgN1Inventory.mjs --json     JSON para procesar
 *   node scripts/pgN1Inventory.mjs --dir=src  (default src/modules)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LECTURA = /\.(?:get|all|first|count|findById|findAll|findBy|paginate)\s*\(/;
const ESCRITURA = /\.(?:create|update|upsert|delete|insertMany|createIfAbsent|transaction)\s*\(/;
const REPO = /(?:\b\w*(?:[Rr]epo|Repositories)\w*|\bdb\b|\bconn\w*|\bstmt\w*|\bqb\b|\bstatement\w*)/;
const PREPARE = /\.prepare\s*\(/;
const LOOP_OPEN = /\b(?:for|while)\s*\(|\.forEach\s*\(|\.map\s*\(\s*(?:async\s*)?\(/;

function listar(dir, base = dir, out = []) {
  let entradas;
  try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entradas) {
    const completa = path.join(dir, e.name);
    if (e.isDirectory()) listar(completa, base, out);
    else if (e.name.endsWith('.js')) out.push(path.relative(base, completa).replaceAll('\\', '/'));
  }
  return out;
}

export function escanear(dir) {
  const hallazgos = [];
  for (const rel of listar(dir).sort()) {
    const lineas = fs.readFileSync(path.join(dir, rel), 'utf8').split('\n');
    const pila = [];
    let loopPendiente = false;
    lineas.forEach((linea, i) => {
      const enLoop = pila.some((p) => p.loop) || loopPendiente;
      const esRepo = REPO.test(linea) || PREPARE.test(linea);
      if (enLoop && esRepo && !linea.trim().startsWith('//')) {
        const tipo = PREPARE.test(linea) ? 'preparada' : ESCRITURA.test(linea) ? 'escritura' : LECTURA.test(linea) ? 'lectura' : null;
        if (tipo) hallazgos.push({ archivo: rel, linea: i + 1, tipo, extracto: linea.trim().slice(0, 140) });
      }
      if (LOOP_OPEN.test(linea)) loopPendiente = true;
      for (const ch of linea) {
        if (ch === '{') { pila.push({ loop: loopPendiente }); loopPendiente = false; }
        else if (ch === '}') pila.pop();
      }
      if (/;\s*$/.test(linea) && !/[{;]\s*$/.test(linea)) loopPendiente = false;
    });
  }
  const porModulo = {};
  const porArchivo = {};
  for (const h of hallazgos) {
    const mod = h.archivo.split('/')[0];
    porModulo[mod] = porModulo[mod] || { total: 0, lectura: 0, escritura: 0, preparada: 0 };
    porArchivo[h.archivo] = (porArchivo[h.archivo] || 0) + 1;
    porModulo[mod].total++;
    porModulo[mod][h.tipo]++;
  }
  return {
    dir,
    total: hallazgos.length,
    lecturas: hallazgos.filter((h) => h.tipo === 'lectura').length,
    escrituras: hallazgos.filter((h) => h.tipo === 'escritura').length,
    preparadas: hallazgos.filter((h) => h.tipo === 'preparada').length,
    porModulo,
    porArchivo,
    hallazgos,
  };
}

function imprimir(inv, top = 15) {
  console.log('Inventario N+1 (llamadas al repo dentro de loops, src/modules)');
  console.log(`Total: ${inv.total} (lecturas ${inv.lecturas} · escrituras ${inv.escrituras} · preparadas ${inv.preparadas})`);
  console.log('\nPor módulo:');
  for (const [mod, c] of Object.entries(inv.porModulo).sort((a, b) => b[1].total - a[1].total)) {
    console.log(`  ${mod.padEnd(18)} total ${String(c.total).padStart(3)} (lectura ${c.lectura} · escritura ${c.escritura} · preparada ${c.preparada})`);
  }
  console.log(`\nArchivos con más hits (top ${top}):`);
  for (const [archivo, n] of Object.entries(inv.porArchivo).sort((a, b) => b[1] - a[1]).slice(0, top)) {
    console.log(`  ${String(n).padStart(4)}  ${archivo}`);
  }
  console.log('\nLectura: las lecturas en loop son las que se batchifican antes del corte PG (cada una = 1 roundtrip); las escrituras por fila suelen ser el trabajo mismo (altas/updates de líneas del documento).');
}

function main() {
  const args = process.argv.slice(2);
  const raizRepo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dirArg = args.find((a) => a.startsWith('--dir='));
  const dir = dirArg ? path.resolve(dirArg.slice('--dir='.length)) : path.join(raizRepo, 'src', 'modules');
  const inv = escanear(dir);
  if (args.includes('--json')) console.log(JSON.stringify(inv, null, 2));
  else imprimir(inv);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
