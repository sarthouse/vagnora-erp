import { DatabaseSync } from 'node:sqlite';

/**
 * Capa de persistencia: verificación cruda de una base SQLite extraída
 * (integrity_check + conteos). Vive en src/db/ para no violar la Regla 1
 * (ORM) que prohíbe SQL crudo en src/modules/.
 */
export function verificarSqliteEnDisco(rutaSqlite, tablasClave = []) {
  const db = new DatabaseSync(rutaSqlite);
  try {
    let integrity = null;
    try {
      const fila = db.prepare('PRAGMA integrity_check').get();
      integrity = fila ? String(Object.values(fila)[0] ?? '') : null;
    } catch {
      const err = new Error('integrity');
      err.esErrorIntegridad = true;
      throw err;
    }
    const tablas = {};
    for (const tabla of tablasClave) {
      try {
        const existe = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name=?").get(tabla);
        if (!existe || Number(existe.n) === 0) { tablas[tabla] = null; continue; }
        const conteo = db.prepare(`SELECT COUNT(*) AS n FROM "${tabla}"`).get();
        tablas[tabla] = Number(conteo?.n || 0);
      } catch {
        tablas[tabla] = null;
      }
    }
    return { integrity, tablas };
  } finally {
    try { db.close(); } catch { /* ya cerrado */ }
  }
}
