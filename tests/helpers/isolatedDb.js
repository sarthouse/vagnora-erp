import fs from 'node:fs';
import path from 'node:path';

import { initDb, runWithDatabase, closeConnection, getConnection, getDbPath } from '../../src/db.js';

/**
 * Plantilla de base aislada: el esquema completo (tablas, índices, vistas,
 * triggers y seed) se inicializa una sola vez por proceso y cada test
 * recibe una copia del archivo, en vez de reaplicar todo el esquema.
 * La copia sigue pasando por initDb (el initializer idempotente no inserta
 * nada sobre una base ya completa), así que el contrato del helper no
 * cambia para los archivos de test.
 */
let plantilla = null; // { nombre, ruta } del proceso actual

function asegurarPlantilla() {
  if (plantilla && fs.existsSync(plantilla.ruta)) return plantilla;
  const nombre = `test_tpl_${process.pid}`;
  initDb(nombre);
  const conn = getConnection(nombre);
  try { conn.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* el cierre también checkpoint-ea */ }
  closeConnection(nombre);
  plantilla = { nombre, ruta: getDbPath(nombre) };
  process.once('exit', () => {
    for (const ext of ['', '-wal', '-shm']) {
      try { fs.rmSync(`${plantilla.ruta}${ext}`, { force: true }); } catch { /* ignore */ }
    }
  });
  return plantilla;
}

/**
 * Ejecuta fn(dbName, conn) contra una base SQLite efímera aislada y la borra
 * al terminar. El segundo argumento (conexión) es opcional: los archivos que
 * solo usan fn(dbName) no se ven afectados. Reemplaza las copias locales que
 * cada archivo de test definía.
 */
export async function withIsolatedDb(fn, label = 'test') {
  const safe = String(label || 'test').replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 10);
  const dbName = `test_${safe}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const tpl = asegurarPlantilla();
  fs.copyFileSync(tpl.ruta, getDbPath(dbName));
  // La plantilla quedó checkpoint-eada y cerrada: el WAL no aporta datos y
  // el destino debe arrancar limpio.
  for (const ext of ['-wal', '-shm']) {
    try { fs.rmSync(`${getDbPath(dbName)}${ext}`, { force: true }); } catch { /* ignore */ }
  }
  initDb(dbName);
  try {
    return await runWithDatabase(dbName, () => fn(dbName, getConnection(dbName)));
  } finally {
    closeConnection(dbName);
    for (const ext of ['', '-wal', '-shm']) {
      try { fs.rmSync(`${getDbPath(dbName)}${ext}`, { force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore transient Windows lock */ }
    }
    // La carpeta de uploads de la DB efímera también se limpia (mismo criterio que metaService).
    try {
      const uploadsDir = path.join(process.cwd(), 'src', 'uploads', dbName);
      if (/^test_[a-z0-9_]+$/i.test(dbName) && uploadsDir.startsWith(path.join(process.cwd(), 'src', 'uploads'))) {
        fs.rmSync(uploadsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    } catch { /* ignore transient Windows lock */ }
  }
}
