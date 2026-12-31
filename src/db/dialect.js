/**
 * Dialecto SQL central (PostgreSQL): único lugar donde se resuelven las
 * particularidades PG que emite la capa repositorio (placeholders `$n`,
 * extracción de claves JSON con cast, `GREATEST`, `CURRENT_TIMESTAMP` e
 * introspección vía `information_schema`). SQLite fue removido del
 * runtime; el parámetro `driver` se conserva por compatibilidad de
 * firmas pero se ignora (todo es PG).
 */
export function driverActual() {
  return 'pg';
}

/** `?` -> `$1, $2…` en orden de aparición. */
export function convertirPlaceholders(sql) {
  const texto = String(sql || '');
  let n = 0;
  return texto.replace(/\?/g, () => `$${++n}`);
}

/** Lista de placeholders para `cantidad` valores de una sentencia. */
export function placeholders(cantidad) {
  const n = Math.max(0, Number(cantidad) || 0);
  return Array.from({ length: n }, (_, i) => `$${i + 1}`).join(', ');
}

/** Expresión de extracción de clave JSON: `(col)::jsonb ->> ?`. */
export function expresionJsonSql(columna) {
  // El operador ->> exige json/jsonb a la izquierda: las columnas JSON
  // viajan como TEXT en fase 1, así que van con cast (NULL se conserva NULL;
  // un texto que no es JSON válido lanza error en PG).
  return `(${columna})::jsonb ->> ?`;
}

/** Parámetro de clave JSON: la clave pelada (sin `$.`). */
export function valorClaveJson(clave) {
  return String(clave || '').trim();
}

/** Máximo escalar de dos valores: `GREATEST(col, ?)`. */
export function maximoSql(columna) {
  return `GREATEST(${columna}, ?)`;
}

/** Expresión SQL de “ahora” para defaults/escrituras. */
export function ahoraSql() {
  return 'CURRENT_TIMESTAMP';
}

const IDENT_OK = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Set de columnas de una tabla (information_schema). */
export function columnasDeTabla(db, tabla) {
  const nombre = String(tabla || '').trim();
  if (!IDENT_OK.test(nombre)) return new Set();
  const sql = convertirPlaceholders('SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?', 'pg');
  return new Set(db.prepare(sql).all(nombre).map((r) => r.name));
}

/** Existencia de tabla. */
export function existeTabla(db, tabla) {
  const nombre = String(tabla || '').trim();
  if (!IDENT_OK.test(nombre)) return false;
  const sql = convertirPlaceholders('SELECT 1 AS ok FROM information_schema.tables WHERE table_name = ? LIMIT 1', 'pg');
  return Boolean(db.prepare(sql).get(nombre));
}

/** Nombres de todas las tablas de usuario. */
export function listarTablas(db) {
  return db.prepare("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema()").all().map((r) => r.name);
}
