import fs from 'node:fs';
import path from 'node:path';

import { initDb, runWithDatabase, closeConnection, getConnection, getDbPath, crearBasePgDesdeTemplate, borrarBasePg, existeBasePg } from '../../src/db.js';
import { BaseRepository } from '../../src/core/BaseRepository.js';
import { MODELS } from '../../src/db/models.js';
import { ENV } from '../../src/config/env.js';

const drillRepo = new BaseRepository({ model: MODELS.restore_drills });

/**
 * Plantilla de base aislada: el esquema completo (tablas, índices, vistas,
 * triggers y seed) se inicializa una sola vez por proceso y cada test
 * recibe una copia del archivo, en vez de reaplicar todo el esquema.
 * La copia sigue pasando por initDb (el initializer idempotente no inserta
 * nada sobre una base ya completa), así que el contrato del helper no
 * cambia para los archivos de test.
 */
let plantilla = null; // { nombre, ruta } del proceso actual

// La copia de la plantilla ya tiene usuarios y el gate de respaldo la trata
// como base existente: en entornos con NODE_ENV=production (el .env local lo
// trae) bloquearia cada initDb. El bypass es solo durante el init del helper;
// los tests del gate ejercitan verificarGateRespaldo con env explicito.
function initDbSinGate(nombre) {
  const previo = process.env.VAGNORA_SKIP_BACKUP_GATE;
  process.env.VAGNORA_SKIP_BACKUP_GATE = '1';
  try { return initDb(nombre); } finally {
    if (previo === undefined) delete process.env.VAGNORA_SKIP_BACKUP_GATE;
    else process.env.VAGNORA_SKIP_BACKUP_GATE = previo;
  }
}

function asegurarPlantilla() {
  if (plantilla && fs.existsSync(plantilla.ruta)) return plantilla;
  const nombre = `test_tpl_${process.pid}`;
  initDbSinGate(nombre);
  const conn = getConnection(nombre);
  // La plantilla nace con un drill ok sembrado: toda copia (y todo respaldo
  // generado desde una copia) pasa el gate de respaldo en entornos
  // production, sin depender del bypass del helper.
  runWithDatabase(nombre, () => drillRepo.create({
    ejecutado_en: new Date().toISOString(),
    resultado: 'ok',
    detalle: 'Semilla de la plantilla de tests (helper de DB aislada).',
  }));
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
/**
 * Rama PG (Fase 1 §6): plantilla PG por proceso (schema+seed+drill, cerrada)
 * y cada test recibe una base clonada con CREATE DATABASE ... TEMPLATE,
 * borrada al terminar. Requiere un usuario PG con CREATEDB (en dev alcanza
 * un cluster efímero local con superusuario; ver scripts/testPgSubset).
 */
let plantillaPg = null;

function asegurarPlantillaPg() {
  if (plantillaPg && existeBasePg(plantillaPg)) return plantillaPg;
  const nombre = `testtpl${process.pid}`;
  initDbSinGate(nombre);
  runWithDatabase(nombre, () => drillRepo.create({
    ejecutado_en: new Date().toISOString(),
    resultado: 'ok',
    detalle: 'Semilla de la plantilla PG de tests (drill para el gate).',
  }));
  closeConnection(nombre);
  plantillaPg = nombre;
  process.once('exit', () => {
    try { borrarBasePg(nombre); } catch { /* best effort */ }
  });
  return plantillaPg;
}

async function withIsolatedDbPg(fn, label = 'test') {
  const safe = String(label || 'test').replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 10);
  const dbName = `test_${safe}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 40);
  const tpl = asegurarPlantillaPg();
  crearBasePgDesdeTemplate(dbName, tpl);
  try {
    return await runWithDatabase(dbName, () => fn(dbName, getConnection(dbName)));
  } finally {
    closeConnection(dbName);
    try { borrarBasePg(dbName); } catch { /* best effort */ }
    try {
      const uploadsDir = path.join(process.cwd(), 'src', 'uploads', dbName);
      if (/^test_[a-z0-9_]+$/i.test(dbName) && uploadsDir.startsWith(path.join(process.cwd(), 'src', 'uploads'))) {
        fs.rmSync(uploadsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    } catch { /* ignore transient Windows lock */ }
  }
}

export async function withIsolatedDb(fn, label = 'test') {
  if (ENV.DB_DRIVER === 'pg') return withIsolatedDbPg(fn, label);
  const safe = String(label || 'test').replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 10);
  const dbName = `test_${safe}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const tpl = asegurarPlantilla();
  fs.copyFileSync(tpl.ruta, getDbPath(dbName));
  // La plantilla quedó checkpoint-eada y cerrada: el WAL no aporta datos y
  // el destino debe arrancar limpio.
  for (const ext of ['-wal', '-shm']) {
    try { fs.rmSync(`${getDbPath(dbName)}${ext}`, { force: true }); } catch { /* ignore */ }
  }
  initDbSinGate(dbName);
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
