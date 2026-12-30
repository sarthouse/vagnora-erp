import { ENV } from '../config/env.js';

/**
 * Dialecto SQL central (§6, spike Fase 0): único lugar donde se traducen
 * las diferencias SQLite <-> Postgres que emite la capa repositorio
 * (placeholders y extracción de claves JSON). Hoy el driver activo es
 * SQLite (identidad); cuando entre `pg`, la conversión `?` -> `$n` y el
 * operador `->>` quedan resueltos acá sin tocar servicios ni módulos.
 */
export function driverActual() {
  return ENV.DB_DRIVER === 'sqlite' ? 'sqlite' : 'pg';
}

/** `?` (SQLite) -> `$1, $2…` (Postgres) en orden de aparición. */
export function convertirPlaceholders(sql, driver = driverActual()) {
  const texto = String(sql || '');
  if (driver !== 'pg') return texto;
  let n = 0;
  return texto.replace(/\?/g, () => `$${++n}`);
}

/** Lista de placeholders para `cantidad` valores de una sentencia. */
export function placeholders(cantidad, driver = driverActual()) {
  const n = Math.max(0, Number(cantidad) || 0);
  return Array.from({ length: n }, (_, i) => (driver === 'pg' ? `$${i + 1}` : '?')).join(', ');
}

/** Expresión de extracción de clave JSON: `json_extract(col, ?)` vs `col ->> ?`. */
export function expresionJsonSql(columna, driver = driverActual()) {
  // En PG el operador ->> exige json/jsonb a la izquierda: las columnas JSON
  // viajan como TEXT en fase 1, así que van con cast (NULL se conserva NULL;
  // un texto que no es JSON válido lanza error en PG, donde SQLite devuelve NULL).
  return driver === 'pg' ? `(${columna})::jsonb ->> ?` : `json_extract(${columna}, ?)`;
}

/** Parámetro de clave JSON según dialecto: `$.clave` (SQLite) vs `clave` (Postgres). */
export function valorClaveJson(clave, driver = driverActual()) {
  const k = String(clave || '').trim();
  return driver === 'pg' ? k : `$.${k}`;
}

/** Máximo escalar de dos valores: `MAX(col, ?)` (SQLite) vs `GREATEST(col, ?)` (Postgres). */
export function maximoSql(columna, driver = driverActual()) {
  return driver === 'pg' ? `GREATEST(${columna}, ?)` : `MAX(${columna}, ?)`;
}

/** Expresión SQL de “ahora” para defaults/escrituras: `datetime('now')` vs `CURRENT_TIMESTAMP`. */
export function ahoraSql(driver = driverActual()) {
  return driver === 'pg' ? 'CURRENT_TIMESTAMP' : "datetime('now')";
}

const IDENT_OK = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Set de columnas de una tabla (PRAGMA en SQLite, information_schema en Postgres). */
export function columnasDeTabla(db, tabla, driver = driverActual()) {
  const nombre = String(tabla || '').trim();
  if (!IDENT_OK.test(nombre)) return new Set();
  if (driver === 'pg') {
    const sql = convertirPlaceholders('SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?', 'pg');
    return new Set(db.prepare(sql).all(nombre).map((r) => r.name));
  }
  return new Set(db.prepare(`PRAGMA table_info(${nombre})`).all().map((c) => c.name));
}

/** Existencia de tabla por dialecto. */
export function existeTabla(db, tabla, driver = driverActual()) {
  const nombre = String(tabla || '').trim();
  if (!IDENT_OK.test(nombre)) return false;
  if (driver === 'pg') {
    const sql = convertirPlaceholders('SELECT 1 AS ok FROM information_schema.tables WHERE table_name = ? LIMIT 1', 'pg');
    return Boolean(db.prepare(sql).get(nombre));
  }
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(nombre));
}

/** Nombres de todas las tablas de usuario, por dialecto. */
export function listarTablas(db, driver = driverActual()) {
  if (driver === 'pg') {
    return db.prepare("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'").all().map((r) => r.name);
  }
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
}
