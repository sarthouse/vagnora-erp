import { db, DB_PATH, DB_DIR, registerDbInitializer, getConnection, getCurrentDbName, hasActiveDatabase, resolveRequestDatabase, runWithDatabase, closeConnection, closeAllConnections, isValidDbName, getDbPath } from './db/connection.js';
import { applySchema } from './db/schema.js';
import { runSeeds } from './db/seed.js';
import { consolidarSecuenciasCanonicas } from './db/migrations.js';

function initializeConnection(conn) {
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

export { db, DB_PATH, DB_DIR, getConnection, getCurrentDbName, hasActiveDatabase, resolveRequestDatabase, runWithDatabase, closeConnection, closeAllConnections, isValidDbName, getDbPath };

export function initDb(name) {
  return getConnection(name || getCurrentDbName());
}
