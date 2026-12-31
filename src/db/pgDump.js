import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { ENV } from '../config/env.js';
import { pgConnectionString, pgDatabaseName } from './connection.js';
import { PgConnection } from './pgFacade.js';

/**
 * Dump/restore SQL plano vía binarios del servidor (`pg_dump`/`psql`,
 * co-ubicados con la app como exige §6). La credencial viaja por variables
 * de entorno libpq del proceso hijo, nunca por argv. Síncrono a propósito:
 * las operaciones de administración ya son bloqueantes en el camino SQLite
 * (copia de archivo, ZIP) y el servidor es monoinstancia.
 */

function baseFisicaPara(nombrePg) {
  if (ENV.PG_DB_MODE !== 'schema') return nombrePg;
  // En modo schema el nombre pedido es el schema: la base física sale de la URL.
  const u = new URL(pgConnectionString(nombrePg));
  const limpia = u.pathname.replace(/^\//, '');
  try { return decodeURIComponent(limpia) || 'postgres'; } catch { return limpia || 'postgres'; }
}

function envLibpq(nombrePg) {
  const u = new URL(pgConnectionString(nombrePg));
  const dec = (s) => { try { return decodeURIComponent(s || ''); } catch { return s || ''; } };
  const baseFisica = baseFisicaPara(nombrePg);
  return {
    ...process.env,
    PGHOST: u.hostname || '127.0.0.1',
    PGPORT: u.port || '5432',
    PGUSER: dec(u.username),
    PGPASSWORD: dec(u.password),
    PGDATABASE: baseFisica,
  };
}

const esModoSchema = () => ENV.PG_DB_MODE === 'schema';

function ejecutar(bin, args, nombrePg, accion) {
  try {
    execFileSync(bin, args, { env: envLibpq(nombrePg), stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const detalle = String(err?.stderr || err?.stdout || err?.message || err).trim().split('\n').slice(0, 4).join(' · ');
    throw new Error(`${accion} (${bin}): ${detalle || 'error sin detalle'}`);
  }
}

/** pg_dump SQL plano de la base de la app hacia `archivo`. */
export function exportarDumpPg(nombreApp, archivo) {
  const pgName = pgDatabaseName(nombreApp);
  const args = ['--no-owner', '--no-privileges', '-f', archivo];
  if (esModoSchema()) args.push('--schema', pgName);
  args.push(baseFisicaPara(pgName));
  ejecutar('pg_dump', args, pgName, 'No se pudo generar el dump');
}

/** Restaura un dump SQL plano en la base de la app (debe existir, vacía o recreada). */
export function importarDumpPg(nombreApp, archivo, { schemaOrigen = null } = {}) {
  const pgName = pgDatabaseName(nombreApp);
  let archivoFinal = archivo;
  if (esModoSchema()) {
    // El dump pg_dump --schema trae su propio CREATE SCHEMA con el nombre
    // del schema origen: el destino tiene que estar vacío (se dropea) y,
    // si el schema origen difiere del destino, se renombra en el texto
    // del dump antes de importar (los nombres vagnora_<app> no aparecen
    // como datos en la práctica).
    if (!/^[a-z0-9_]+$/.test(pgName)) throw new Error('Nombre de schema PG inválido: ' + pgName);
    const conn = new PgConnection(pgConnectionString(pgName));
    try { conn.exec('DROP SCHEMA IF EXISTS "' + pgName + '" CASCADE'); } finally { conn.close(); }
    const origen = schemaOrigen || pgName;
    if (origen !== pgName) {
      const texto = fs.readFileSync(archivo, 'utf8').replaceAll(origen, pgName);
      archivoFinal = archivo + '.renombrado.sql';
      fs.writeFileSync(archivoFinal, texto);
    }
  }
  try {
    ejecutar('psql', ['-v', 'ON_ERROR_STOP=1', '-q', '-f', archivoFinal, baseFisicaPara(pgName)], pgName, 'No se pudo restaurar el dump');
  } finally {
    if (archivoFinal !== archivo) {
      try { fs.rmSync(archivoFinal, { force: true }); } catch { /* ignore */ }
    }
  }
}
