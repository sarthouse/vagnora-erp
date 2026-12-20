import fs from 'node:fs';
import path from 'node:path';

import { initDb, runWithDatabase, closeConnection, getConnection, getDbPath } from '../../src/db.js';

/**
 * Ejecuta fn(dbName, conn) contra una base SQLite efímera aislada y la borra
 * al terminar. El segundo argumento (conexión) es opcional: los archivos que
 * solo usan fn(dbName) no se ven afectados. Reemplaza las copias locales que
 * cada archivo de test definía.
 */
export async function withIsolatedDb(fn, label = 'test') {
  const safe = String(label || 'test').replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 10);
  const dbName = `test_${safe}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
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
