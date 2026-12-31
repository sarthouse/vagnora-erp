import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENV } from '../config/env.js';
import { PgConnection } from './pgFacade.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultDbDir = path.join(__dirname, '..', '..', 'db');
export const DB_DIR = ENV.DB_DIR
  ? (ENV.IS_TEST && ENV.DB_DIR === defaultDbDir ? path.join(os.tmpdir(), 'vagnora-erp-test-db') : ENV.DB_DIR)
  : (ENV.IS_TEST ? path.join(os.tmpdir(), 'vagnora-erp-test-db') : defaultDbDir);
// Ruta legada (archivos .sqlite de origen): solo referencia para tooling/migración, el runtime ya no la usa.
export const DB_PATH = path.join(DB_DIR, `${ENV.DEFAULT_DB}.sqlite`);

fs.mkdirSync(DB_DIR, { recursive: true });

const dbStorage = new AsyncLocalStorage();
const pool = new Map();
let initializerFn = null;
let maintenanceConn = null;

export function registerDbInitializer(fn) {
  initializerFn = fn;
}

export function isValidDbName(name) {
  return typeof name === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(name);
}

/** Ruta legada de un archivo .sqlite (solo tooling de migración/importación). */
export function getDbPath(name = ENV.DEFAULT_DB) {
  if (!isValidDbName(name)) throw new Error('Nombre de base de datos inválido (solo letras, números, - y _)');
  return path.join(DB_DIR, `${name}.sqlite`);
}

/** Nombre de la base PG de una base de la app (una base por cliente). */
export function pgDatabaseName(name = ENV.DEFAULT_DB) {
  const limpio = String(name || '').replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
  return `${ENV.PG_DB_PREFIX}${limpio}`;
}

const esModoSchema = () => ENV.PG_DB_MODE === 'schema';

function connectionStringPara(baseDatosPg) {
  if (esModoSchema()) {
    // Una única base física: el nombre pedido es el schema y va por search_path.
    if (ENV.DATABASE_URL) return ENV.DATABASE_URL;
    const user = process.env.PGUSER;
    if (user) {
      const host = process.env.PGHOST || '127.0.0.1';
      const port = process.env.PGPORT || '5432';
      const pass = process.env.PGPASSWORD ? `:${encodeURIComponent(process.env.PGPASSWORD)}@` : '@';
      const dbName = process.env.PGDATABASE || 'postgres';
      return `postgres://${encodeURIComponent(user)}${pass}${host}:${port}/${encodeURIComponent(dbName)}`;
    }
    throw new Error('PostgreSQL (modo schema) requiere DATABASE_URL o PGUSER/PGPASSWORD/PGHOST en el entorno');
  }
  if (ENV.DATABASE_URL) {
    try {
      const u = new URL(ENV.DATABASE_URL);
      u.pathname = `/${baseDatosPg}`;
      return u.toString();
    } catch { /* cae al armado por PG* */ }
  }
  const user = process.env.PGUSER;
  if (user) {
    const host = process.env.PGHOST || '127.0.0.1';
    const port = process.env.PGPORT || '5432';
    const pass = process.env.PGPASSWORD ? `:${encodeURIComponent(process.env.PGPASSWORD)}@` : '@';
    return `postgres://${encodeURIComponent(user)}${pass}${host}:${port}/${encodeURIComponent(baseDatosPg)}`;
  }
  throw new Error('PostgreSQL requiere DATABASE_URL o PGUSER/PGPASSWORD/PGHOST en el entorno');
}

function conexionMantenimiento() {
  if (!maintenanceConn) {
    // Timeout largo: CREATE DATABASE ... TEMPLATE copia la base entera y
    // bajo contención (CI) puede superar el timeout de consultas normales.
    maintenanceConn = new PgConnection(connectionStringPara(ENV.PG_MAINTENANCE_DB), { timeoutMs: 600_000 });
  }
  return maintenanceConn;
}

function pgExisteBase(nombrePg) {
  if (esModoSchema()) {
    const fila = conexionMantenimiento().prepare('SELECT 1 AS ok FROM information_schema.schemata WHERE schema_name = ?').get(nombrePg);
    return Boolean(fila);
  }
  const fila = conexionMantenimiento().prepare('SELECT 1 AS ok FROM pg_database WHERE datname = ?').get(nombrePg);
  return Boolean(fila);
}

function asegurarBasePg(nombrePg) {
  if (!/^[a-z0-9_]+$/.test(nombrePg)) throw new Error(`Nombre de base PG inválido: ${nombrePg}`);
  if (!pgExisteBase(nombrePg)) {
    conexionMantenimiento().exec(esModoSchema()
      ? `CREATE SCHEMA "${nombrePg}"`
      : `CREATE DATABASE "${nombrePg}"`);
  }
}

/** String de conexión para una base PG cruda (mantenimiento/dump): solo servidor, nunca al cliente. */
export function pgConnectionString(nombrePg) {
  return connectionStringPara(nombrePg);
}

export function existeBasePg(name) {
  return pgExisteBase(pgDatabaseName(name));
}

export function crearBasePg(name) {
  asegurarBasePg(pgDatabaseName(name));
}

/** Crea la base PG de la app como copia de otra (plantilla de tests: debe estar sin conexiones). */
export function crearBasePgDesdeTemplate(name, templateAppName) {
  const nombrePg = pgDatabaseName(name);
  const plantillaPg = pgDatabaseName(templateAppName);
  if (!/^[a-z0-9_]+$/.test(nombrePg) || !/^[a-z0-9_]+$/.test(plantillaPg)) {
    throw new Error(`Nombre de base PG inválido: ${nombrePg} / ${plantillaPg}`);
  }
  if (esModoSchema()) {
    throw new Error('CREATE DATABASE ... TEMPLATE no aplica en modo schema: clonar por dump/restore (ver tests/helpers/isolatedDb.js)');
  }
  conexionMantenimiento().exec(`CREATE DATABASE "${nombrePg}" TEMPLATE "${plantillaPg}"`);
}

/** Borra la base PG de la app (con FORCE: corta conexiones abiertas de esa base). */
export function borrarBasePg(name) {
  const nombrePg = pgDatabaseName(name);
  conexionMantenimiento().exec(esModoSchema()
    ? `DROP SCHEMA IF EXISTS "${nombrePg}" CASCADE`
    : `DROP DATABASE IF EXISTS "${nombrePg}" WITH (FORCE)`);
}

/** Bases de la app en el servidor: [{ name (sin prefijo), pgName, sizeBytes }]. */
export function listarBasesPg() {
  if (esModoSchema()) {
    const filas = conexionMantenimiento().prepare(
      "SELECT n.nspname AS nombre, COALESCE(SUM(pg_total_relation_size(c.oid)), 0) AS tamano "
      + "FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relkind IN ('r', 'i', 'S') "
      + "WHERE n.nspname LIKE ? GROUP BY n.nspname",
    ).all(ENV.PG_DB_PREFIX + '%');
    return filas
      .filter((f) => String(f.nombre).startsWith(ENV.PG_DB_PREFIX))
      .map((f) => ({
        name: String(f.nombre).slice(ENV.PG_DB_PREFIX.length),
        pgName: String(f.nombre),
        sizeBytes: Number(f.tamano || 0),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  const filas = conexionMantenimiento().prepare(
    'SELECT datname AS nombre, pg_database_size(datname) AS tamano FROM pg_database',
  ).all();
  return filas
    .filter((f) => String(f.nombre).startsWith(ENV.PG_DB_PREFIX))
    .map((f) => ({
      name: String(f.nombre).slice(ENV.PG_DB_PREFIX.length),
      pgName: String(f.nombre),
      sizeBytes: Number(f.tamano || 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function existeBaseDeApp(name) {
  try { return pgExisteBase(pgDatabaseName(name)); } catch { return false; }
}

export function getCurrentDbName() {
  const store = dbStorage.getStore();
  if (store === undefined) return ENV.DEFAULT_DB;
  return store;
}

export function hasActiveDatabase() {
  const name = getCurrentDbName();
  return Boolean(name && isValidDbName(name) && existeBaseDeApp(name));
}

export function resolveRequestDatabase(cookieDbName) {
  if (isValidDbName(cookieDbName) && existeBaseDeApp(cookieDbName)) {
    return cookieDbName;
  }
  if (existeBaseDeApp(ENV.DEFAULT_DB)) {
    return ENV.DEFAULT_DB;
  }
  return null;
}

export function getConnection(name = ENV.DEFAULT_DB) {
  const safeName = isValidDbName(name) ? name : ENV.DEFAULT_DB;
  if (pool.has(safeName)) return pool.get(safeName);

  const nombrePg = pgDatabaseName(safeName);
  asegurarBasePg(nombrePg);
  const conn = new PgConnection(connectionStringPara(nombrePg), esModoSchema() ? { searchPathSchema: nombrePg } : {});
  pool.set(safeName, conn);
  if (typeof initializerFn === 'function') {
    initializerFn(conn);
  }
  return conn;
}

export function closeConnection(name) {
  const conn = pool.get(name);
  if (conn) {
    try { conn.close(); } catch { /* ignore */ }
    pool.delete(name);
  }
}

export function closeAllConnections() {
  for (const [name, conn] of pool.entries()) {
    try { conn.close(); } catch { /* ignore */ }
    pool.delete(name);
  }
  if (maintenanceConn) {
    try { maintenanceConn.close(); } catch { /* ignore */ }
    maintenanceConn = null;
  }
}

export function runWithDatabase(name, fn) {
  const safeName = (isValidDbName(name) && existeBaseDeApp(name)) ? name : null;
  return dbStorage.run(safeName, fn);
}

export const db = new Proxy({}, {
  get(_, prop) {
    const target = getConnection(getCurrentDbName());
    const val = target[prop];
    return typeof val === 'function' ? val.bind(target) : val;
  },
});
