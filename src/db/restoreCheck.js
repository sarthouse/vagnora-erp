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
    const existentes = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((f) => String(f.name || '')),
    );
    for (const tablaRaw of tablasClave) {
      const tabla = String(tablaRaw || '');
      // Nombre de tabla dinámico: whitelist estricta (formato + existencia real).
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(tabla) || !existentes.has(tabla)) {
        tablas[tabla] = null;
        continue;
      }
      try {
        const sqlConteo = 'SELECT COUNT(*) AS n FROM "' + tabla + '"';
        const conteo = db.prepare(sqlConteo).get();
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
