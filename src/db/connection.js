import { DatabaseSync } from 'node:sqlite';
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

export function getDbPath(name = ENV.DEFAULT_DB) {
  if (!isValidDbName(name)) throw new Error('Nombre de base de datos inválido (solo letras, números, - y _)');
  return path.join(DB_DIR, `${name}.sqlite`);
}

/** Nombre de la base PG de una base de la app (Fase 1: una base por cliente). */
export function pgDatabaseName(name = ENV.DEFAULT_DB) {
  const limpio = String(name || '').replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
  return `${ENV.PG_DB_PREFIX}${limpio}`;
}

function connectionStringPara(baseDatosPg) {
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
  throw new Error('DB_DRIVER=pg requiere DATABASE_URL o PGUSER/PGPASSWORD/PGHOST en el entorno');
}

function conexionMantenimiento() {
  if (!maintenanceConn) {
    maintenanceConn = new PgConnection(connectionStringPara(ENV.PG_MAINTENANCE_DB));
  }
  return maintenanceConn;
}

function pgExisteBase(nombrePg) {
  const fila = conexionMantenimiento().prepare('SELECT 1 AS ok FROM pg_database WHERE datname = ?').get(nombrePg);
  return Boolean(fila);
}

function asegurarBasePg(nombrePg) {
  if (!/^[a-z0-9_]+$/.test(nombrePg)) throw new Error(`Nombre de base PG inválido: ${nombrePg}`);
  if (!pgExisteBase(nombrePg)) {
    conexionMantenimiento().exec(`CREATE DATABASE "${nombrePg}"`);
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
  conexionMantenimiento().exec(`CREATE DATABASE "${nombrePg}" TEMPLATE "${plantillaPg}"`);
}

/** Borra la base PG de la app (con FORCE: corta conexiones abiertas de esa base). */
export function borrarBasePg(name) {
  const nombrePg = pgDatabaseName(name);
  conexionMantenimiento().exec(`DROP DATABASE IF EXISTS "${nombrePg}" WITH (FORCE)`);
}

/** Bases de la app en el servidor: [{ name (sin prefijo), pgName, sizeBytes }]. */
export function listarBasesPg() {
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
  if (ENV.DB_DRIVER === 'pg') {
    try { return pgExisteBase(pgDatabaseName(name)); } catch { return false; }
  }
  return fs.existsSync(getDbPath(name));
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

  let conn;
  if (ENV.DB_DRIVER === 'pg') {
    const nombrePg = pgDatabaseName(safeName);
    asegurarBasePg(nombrePg);
    conn = new PgConnection(connectionStringPara(nombrePg));
  } else {
    const filePath = getDbPath(safeName);
    conn = new DatabaseSync(filePath);
    conn.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
  }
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
    try {
      if (ENV.DB_DRIVER !== 'pg') conn.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      conn.close();
    } catch { /* ignore */ }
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
