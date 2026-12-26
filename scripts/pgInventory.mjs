#!/usr/bin/env node
/**
 * Spike Fase 0 (§6 Postgres): inventario dialectal SQLite -> Postgres.
 *
 * Recorre src/ y cuenta dónde aparece SQL propio de SQLite (PRAGMA,
 * INSERT OR, strftime, API síncrona de node:sqlite, etc.), separado en:
 *   - capa central (src/core + src/db): se traduce en pocos lugares.
 *   - módulos (src/modules): call sites; si pasan por BaseRepository/
 *     QueryBuilder, no hay que tocarlos al migrar el motor.
 *
 * Uso:
 *   node scripts/pgInventory.mjs            informe legible
 *   node scripts/pgInventory.mjs --json     JSON para procesar
 *   node scripts/pgInventory.mjs --top=10   / --dir=src (default)
 *
 * Cero dependencias, solo lectura. No es una auditoría que bloquee:
 * siempre sale con código 0 (es una foto para planificar, no un gate).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PATRONES = [
  { id: 'pragma', titulo: 'PRAGMA (ajustes propios de SQLite)', regex: /\bPRAGMA\b/gi, accion: 'traducir o descartar segun el caso (wal_checkpoint no existe en Postgres)' },
  { id: 'insert-or', titulo: 'INSERT OR IGNORE/REPLACE (sintaxis SQLite)', regex: /\bINSERT\s+OR\s+(IGNORE|REPLACE|ABORT|FAIL|ROLLBACK)\b/gi, accion: 'traducir a ON CONFLICT DO NOTHING / DO UPDATE' },
  { id: 'on-conflict', titulo: 'ON CONFLICT (parecido, no identico)', regex: /\bON\s+CONFLICT\b/gi, accion: 'revisar blanco de conflicto y columnas' },
  { id: 'strftime', titulo: 'strftime() (formato de fecha SQLite)', regex: /\bstrftime\s*\(/gi, accion: 'traducir a to_char/date_trunc' },
  { id: 'fechas-sqlite', titulo: 'DATE()/DATETIME()/JULIANDAY() en SQL', regex: /\b(?:DATE|DATETIME|JULIANDAY|UNIXEPOCH)\s*\(/g, accion: 'traducir a funciones de fecha de Postgres (en mayuscula: en strings SQL, no el Date() de JS)' },
  { id: 'ifnull', titulo: 'IFNULL() (en Postgres es COALESCE)', regex: /\bIFNULL\s*\(/gi, accion: 'traducir a COALESCE' },
  { id: 'autoincrement', titulo: 'AUTOINCREMENT en DDL', regex: /\bAUTOINCREMENT\b/gi, accion: 'traducir a GENERATED ALWAYS AS IDENTITY (schemaBuilder)' },
  { id: 'glob', titulo: 'GLOB (patrones estilo Unix, solo SQLite)', regex: /\bGLOB\b/gi, accion: 'traducir a LIKE/SIMILAR TO' },
  { id: 'group-concat', titulo: 'group_concat() (agregado solo SQLite)', regex: /\bgroup_concat\s*\(/gi, accion: 'traducir a string_agg' },
  { id: 'collate-nocase', titulo: 'COLLATE NOCASE', regex: /\bCOLLATE\s+NOCASE\b/gi, accion: 'traducir a LOWER() o collation CITEXT' },
  { id: 'randomblob', titulo: 'randomblob()', regex: /\brandomblob\s*\(/gi, accion: 'traducir a gen_random_bytes' },
  { id: 'lastinsert', titulo: 'lastInsertRowid (API node:sqlite)', regex: /\blastInsertRowid\b/g, accion: 'reemplazar por RETURNING id (ideal: solo en la capa central)' },
  { id: 'returning', titulo: 'RETURNING (portable, revisar)', regex: /\bRETURNING\b/gi, accion: 'compatible con Postgres; verificar forma' },
  { id: 'tx-explicita', titulo: 'BEGIN/SAVEPOINT escritos a mano', regex: /\b(?:BEGIN\s+IMMEDIATE|SAVEPOINT|RELEASE\s+SAVEPOINT|ROLLBACK\s+TO\s+SAVEPOINT)\b/gi, accion: 'centralizar en BaseRepository.transaction (savepoints PG son compatibles)' },
  { id: 'api-prepare', titulo: 'db.prepare() sincrono (API node:sqlite)', regex: /\.prepare\s*\(/g, accion: 'lo reemplaza la fachada sincrona sobre worker, sin tocar call sites' },
  { id: 'api-exec', titulo: 'db.exec() sincrono (API node:sqlite)', regex: /(?:\bdb|\bconn|\bconnDb|getConnection\([^)]*\))\.exec\s*\(/g, accion: 'idem prepare; ojo falsos positivos de RegExp.exec ya filtrados' },
  { id: 'api-changes', titulo: 'info.changes (API node:sqlite)', regex: /\.changes\b/g, accion: 'equivalente rowCount del driver pg, resuelto en la fachada' },
];

const REGEX_EXT = /\.js$/i;

function listarJs(dir, base = dir, out = []) {
  let entradas;
  try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entradas) {
    const completa = path.join(dir, e.name);
    if (e.isDirectory()) listarJs(completa, base, out);
    else if (e.isFile() && REGEX_EXT.test(e.name)) out.push(path.relative(base, completa).replaceAll('\\', '/'));
  }
  return out;
}

/** Blanquea comentarios conservando líneas y columnas (el SQL vive en strings). */
function sinComentarios(texto) {
  const sinBloques = texto.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  return sinBloques.split('\n').map((linea) => {
    let desde = 0;
    for (;;) {
      const idx = linea.indexOf('//', desde);
      if (idx < 0) return linea;
      if (linea[idx - 1] === ':') { desde = idx + 2; continue; } // es el :// de una URL en un string
      return linea.slice(0, idx);
    }
  }).join('\n');
}

function contarEn(texto, regex) {
  const r = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let total = 0;
  let m;
  while ((m = r.exec(texto)) !== null) {
    total += 1;
    if (m.index === r.lastIndex) r.lastIndex += 1;
  }
  return total;
}

function capaDe(archivoRel) {
  if (archivoRel.startsWith('core/') || archivoRel.startsWith('db/') || archivoRel.startsWith('routes/')) return 'central';
  if (archivoRel.startsWith('modules/')) return 'modulos';
  return 'src';
}

export function inventariar(dirSrc) {
  const archivos = listarJs(dirSrc).sort();
  const porPatron = {};
  for (const p of PATRONES) porPatron[p.id] = { titulo: p.titulo, accion: p.accion, total: 0, central: 0, modulos: 0, src: 0, archivos: 0, ejemplos: [] };
  const porArchivo = new Map();
  const metricasRepo = {
    newBaseRepository: { ocurrencias: 0, archivos: 0 },
    repoQuery: { ocurrencias: 0, archivos: 0 },
    repoTransaction: { ocurrencias: 0, archivos: 0 },
  };

  for (const rel of archivos) {
    const ruta = path.join(dirSrc, rel);
    const crudo = fs.readFileSync(ruta, 'utf8');
    const texto = sinComentarios(crudo);
    const lineas = texto.split('\n');
    const capa = capaDe(rel);
    let hitsArchivo = 0;

    for (const patron of PATRONES) {
      const r = new RegExp(patron.regex.source, patron.regex.flags.includes('g') ? patron.regex.flags : `${patron.regex.flags}g`);
      let m;
      let hits = 0;
      while ((m = r.exec(texto)) !== null) {
        const hasta = texto.slice(0, m.index);
        const lineaNro = hasta.split('\n').length;
        hits += 1;
        hitsArchivo += 1;
        const slot = porPatron[patron.id];
        slot.total += 1;
        slot[capa] += 1;
        if (slot.ejemplos.length < 3) {
          slot.ejemplos.push({ archivo: rel, linea: lineaNro, extracto: (lineas[lineaNro - 1] || '').trim().slice(0, 140) });
        }
        if (m.index === r.lastIndex) r.lastIndex += 1;
      }
      if (hits > 0) porPatron[patron.id].archivos += 1;
    }
    if (hitsArchivo > 0) porArchivo.set(rel, hitsArchivo);

    const contarMetrica = (clave, regex) => {
      const n = contarEn(texto, regex);
      if (n > 0) { metricasRepo[clave].ocurrencias += n; metricasRepo[clave].archivos += 1; }
    };
    contarMetrica('newBaseRepository', /new\s+BaseRepository\s*\(/g);
    contarMetrica('repoQuery', /\.query\s*\(/g);
    contarMetrica('repoTransaction', /\.transaction\s*\(/g);
  }

  const porArchivoTop = [...porArchivo.entries()]
    .map(([archivo, hits]) => ({ archivo, hits, capa: capaDe(archivo) }))
    .sort((a, b) => b.hits - a.hits);

  const central = { archivos: 0, hits: 0 };
  const modulos = { archivos: 0, hits: 0 };
  for (const f of porArchivoTop) {
    if (f.capa === 'central') { central.archivos += 1; central.hits += f.hits; }
    else if (f.capa === 'modulos') { modulos.archivos += 1; modulos.hits += f.hits; }
  }

  return {
    dir: dirSrc,
    archivosEscaneados: archivos.length,
    porPatron,
    porArchivoTop,
    capaCentral: central,
    capaModulos: modulos,
    metricasRepo,
  };
}

function imprimirInforme(inv, top = 20) {
  const totalHits = Object.values(inv.porPatron).reduce((acc, p) => acc + p.total, 0);
  console.log('Inventario dialectal SQLite -> Postgres (spike Fase 0, §6)');
  console.log(`Archivos JS escaneados: ${inv.archivosEscaneados} · coincidencias totales: ${totalHits}`);
  console.log('');
  console.log('Por patrón (central = src/core+db+routes, se traduce en pocos lugares; módulos = call sites):');
  for (const p of PATRONES.map((x) => x.id)) {
    const s = inv.porPatron[p];
    if (!s.total) { console.log(`  ${s.titulo.padEnd(48)} 0`); continue; }
    console.log(`  ${s.titulo.padEnd(48)} ${String(s.total).padStart(4)}  (central ${s.central} · módulos ${s.modulos} · ${s.archivos} archivos)`);
    console.log(`      -> ${s.accion}`);
    for (const ej of s.ejemplos) console.log(`         ej: ${ej.archivo}:${ej.linea} ${ej.extracto}`);
  }
  console.log('');
  console.log(`Capa central: ${inv.capaCentral.hits} hits en ${inv.capaCentral.archivos} archivos. Módulos: ${inv.capaModulos.hits} hits en ${inv.capaModulos.archivos} archivos.`);
  console.log('Lectura: si lo dialectal vive en la capa central, se profundiza BaseRepository/QueryBuilder/schemaBuilder y los módulos no se tocan.');
  console.log('');
  console.log('Uso de la capa repositorio (palanca para profundizarla, sin ORM):');
  console.log(`  new BaseRepository: ${inv.metricasRepo.newBaseRepository.ocurrencias} en ${inv.metricasRepo.newBaseRepository.archivos} archivos`);
  console.log(`  repo.query(): ${inv.metricasRepo.repoQuery.ocurrencias} en ${inv.metricasRepo.repoQuery.archivos} archivos`);
  console.log(`  repo.transaction(): ${inv.metricasRepo.repoTransaction.ocurrencias} en ${inv.metricasRepo.repoTransaction.archivos} archivos`);
  console.log('');
  console.log(`Archivos con más dialecto/API (top ${top}):`);
  for (const f of inv.porArchivoTop.slice(0, top)) console.log(`  ${String(f.hits).padStart(4)}  ${f.archivo}`);
}

function main() {
  const args = process.argv.slice(2);
  const soloJson = args.includes('--json');
  const topArg = args.find((a) => a.startsWith('--top='));
  const dirArg = args.find((a) => a.startsWith('--dir='));
  const top = topArg ? Math.max(1, Number(topArg.slice('--top='.length)) || 20) : 20;
  const raizRepo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dirSrc = dirArg ? path.resolve(dirArg.slice('--dir='.length)) : path.join(raizRepo, 'src');
  const inv = inventariar(dirSrc);
  if (soloJson) console.log(JSON.stringify(inv, null, 2));
  else imprimirInforme(inv, top);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
