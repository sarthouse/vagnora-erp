#!/usr/bin/env node
/**
 * Migración de datos SQLite -> Postgres (Fase 2, §6): CLI sobre
 * src/db/pgMigrateData.js. El origen se abre en solo-lectura.
 *
 * Uso:
 *   DB_DRIVER=pg PGUSER=... PGPASSWORD=... PGHOST=127.0.0.1 \
 *     node scripts/pgMigrateData.mjs --from db/vagner.sqlite --to cliente1
 *   # Corrida en seco (default si falta --to): carga en una base temporal,
 *   # valida y la borra. Agregá --keep para conservarla e inspeccionarla.
 *   node scripts/pgMigrateData.mjs --from db/demo.sqlite [--keep]
 *   # --force recrea el destino si ya tiene tablas (destructivo).
 *
 * Salida: informe JSON al final. Código 0 = validación sin diferencias,
 * 1 = diferencias o error, 2 = falta configuración/argumentos.
 */
process.env.DB_DRIVER = 'pg';

const args = process.argv.slice(2);
const opt = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const desde = opt('--from');
const hacia = opt('--to');
const force = args.includes('--force');
const keep = args.includes('--keep');

if (!desde) {
  console.error('pgMigrateData: falta --from <archivo.sqlite> (origen, solo lectura).');
  process.exit(2);
}

const { migrarSqliteAPg } = await import('../src/db/pgMigrateData.js');
const { borrarBasePg } = await import('../src/db/connection.js');

const esDryRun = !hacia;
const destino = hacia || `migraciondry-${Date.now().toString(36)}`;
let informe;
try {
  informe = migrarSqliteAPg({
    origenSqlite: desde,
    destinoApp: destino,
    force,
    dryRun: esDryRun,
    log: (m) => console.error(m),
  });
} catch (err) {
  console.error(`pgMigrateData: ${err.message}`);
  if (esDryRun && !keep) { try { borrarBasePg(destino); } catch { /* ignore */ } }
  process.exit(1);
}

const diffs = informe.conteosDiff.length + informe.sumasDiff.length;
console.log(JSON.stringify(informe, null, 2));
console.error(`pgMigrateData: ${informe.tablasCargadas} tablas, ${informe.filasTotales} filas, diferencias: ${diffs}${esDryRun ? ` (dry-run -> ${destino})` : ''}`);

if (esDryRun && !keep) {
  try { borrarBasePg(destino); } catch { /* ignore */ }
}
process.exitCode = diffs ? 1 : 0;
