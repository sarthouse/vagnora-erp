import { execFileSync } from 'node:child_process';
import { pgConnectionString, pgDatabaseName } from './connection.js';

/**
 * Dump/restore SQL plano vía binarios del servidor (`pg_dump`/`psql`,
 * co-ubicados con la app como exige §6). La credencial viaja por variables
 * de entorno libpq del proceso hijo, nunca por argv. Síncrono a propósito:
 * las operaciones de administración ya son bloqueantes en el camino SQLite
 * (copia de archivo, ZIP) y el servidor es monoinstancia.
 */

function envLibpq(nombrePg) {
  const u = new URL(pgConnectionString(nombrePg));
  const dec = (s) => { try { return decodeURIComponent(s || ''); } catch { return s || ''; } };
  return {
    ...process.env,
    PGHOST: u.hostname || '127.0.0.1',
    PGPORT: u.port || '5432',
    PGUSER: dec(u.username),
    PGPASSWORD: dec(u.password),
    PGDATABASE: nombrePg,
  };
}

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
  ejecutar('pg_dump', ['--no-owner', '--no-privileges', '-f', archivo, pgName], pgName, 'No se pudo generar el dump');
}

/** Restaura un dump SQL plano en la base de la app (debe existir, vacía o recreada). */
export function importarDumpPg(nombreApp, archivo) {
  const pgName = pgDatabaseName(nombreApp);
  ejecutar('psql', ['-v', 'ON_ERROR_STOP=1', '-q', '-f', archivo, pgName], pgName, 'No se pudo restaurar el dump');
}
