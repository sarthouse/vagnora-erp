import { db, DB_PATH, DB_DIR, registerDbInitializer, getConnection, getCurrentDbName, hasActiveDatabase, resolveRequestDatabase, runWithDatabase, closeConnection, closeAllConnections, isValidDbName, getDbPath, pgDatabaseName, pgConnectionString, existeBasePg, crearBasePg, borrarBasePg, listarBasesPg } from './db/connection.js';
import { applySchema } from './db/schema.js';
import { runSeeds } from './db/seed.js';
import { consolidarSecuenciasCanonicas, verificarGateRespaldo } from './db/migrations.js';

function initializeConnection(conn) {
  // §18: en producción, una base existente no se migra sin restore drill
  // verificado reciente (no-op en bases nuevas y entornos no productivos).
  verificarGateRespaldo(conn);
  applySchema(conn);
  runSeeds(conn);
  // En bases nuevas la semilla corre después de las migraciones post-schema:
  // la consolidación de secuencias se repite acá y corta sola si ya aplicó.
  try {
    consolidarSecuenciasCanonicas(conn);
  } catch (err) {
    console.warn(`[migraciones] consolidación de secuencias omitida: ${err.message}`);
  }
}

registerDbInitializer(initializeConnection);

export { db, DB_PATH, DB_DIR, getConnection, getCurrentDbName, hasActiveDatabase, resolveRequestDatabase, runWithDatabase, closeConnection, closeAllConnections, isValidDbName, getDbPath, pgDatabaseName, pgConnectionString, existeBasePg, crearBasePg, borrarBasePg, listarBasesPg };

export function initDb(name) {
  return getConnection(name || getCurrentDbName());
}
