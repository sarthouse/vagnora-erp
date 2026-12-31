import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { initDb, runWithDatabase, closeConnection, getConnection, crearBasePg, crearBasePgDesdeTemplate, borrarBasePg, existeBasePg, pgDatabaseName } from '../../src/db.js';
import { exportarDumpPg, importarDumpPg } from '../../src/db/pgDump.js';
import { ENV } from '../../src/config/env.js';
import { BaseRepository } from '../../src/core/BaseRepository.js';
import { MODELS } from '../../src/db/models.js';

const drillRepo = new BaseRepository({ model: MODELS.restore_drills });

/**
 * Base aislada PG por test (único motor): una plantilla PG por proceso
 * (schema completo + seed + drill ok, cerrada) y cada test recibe una
 * copia con CREATE DATABASE ... TEMPLATE, borrada al terminar. Requiere
 * un usuario PG con CREATEDB (en dev: cluster local; en CI: servicio PG).
 */

function initDbSinGate(nombre) {
  const previo = process.env.VAGNORA_SKIP_BACKUP_GATE;
  process.env.VAGNORA_SKIP_BACKUP_GATE = '1';
  try { return initDb(nombre); } finally {
    if (previo === undefined) delete process.env.VAGNORA_SKIP_BACKUP_GATE;
    else process.env.VAGNORA_SKIP_BACKUP_GATE = previo;
  }
}

let plantillaPg = null;

/**
 * Plantilla compartida por corrida: se crea UNA vez (idealmente en un paso
 * previo de CI con scripts/prepareTestTemplate.mjs) y todos los procesos
 * clonan de ahí. El nombre por defecto persiste entre corridas locales:
 * si el esquema cambió y la plantilla quedó vieja, borrar la base a mano
 * (DROP DATABASE vagnora_testtplshared) para regenerarla. En CI se usa un
 * nombre único por run vía TEST_PG_TEMPLATE.
 */
export function asegurarPlantillaPg() {
  const nombre = process.env.TEST_PG_TEMPLATE || 'testtplshared';
  if (plantillaPg && existeBasePg(plantillaPg)) return plantillaPg;
  if (existeBasePg(nombre)) {
    plantillaPg = nombre;
    return plantillaPg;
  }
  try {
    initDbSinGate(nombre);
  } catch (err) {
    if (existeBasePg(nombre)) { plantillaPg = nombre; return plantillaPg; }
    throw err;
  }
  runWithDatabase(nombre, () => drillRepo.create({
    ejecutado_en: new Date().toISOString(),
    resultado: 'ok',
    detalle: 'Semilla de la plantilla PG de tests (drill para el gate).',
  }));
  closeConnection(nombre);
  plantillaPg = nombre;
  return plantillaPg;
}

/**
 * Ejecuta fn(dbName, conn) contra una base PG efímera aislada y la borra
 * al terminar. El segundo argumento (conexión) es opcional.
 */
export async function withIsolatedDb(fn, label = 'test') {
  const safe = String(label || 'test').replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 10);
  const dbName = `test_${safe}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 40);
  const tpl = asegurarPlantillaPg();
  if (ENV.PG_DB_MODE === 'schema') {
    // Sin CREATE DATABASE ... TEMPLATE: clonar la plantilla por dump/restore del schema.
    const tmpDump = path.join(os.tmpdir(), `vgn-tpl-${dbName}.sql`);
    try {
      exportarDumpPg(tpl, tmpDump);
      crearBasePg(dbName);
      importarDumpPg(dbName, tmpDump, { schemaOrigen: pgDatabaseName(tpl) });
    } finally {
      try { fs.rmSync(tmpDump, { force: true }); } catch { /* ignore */ }
    }
  } else {
    crearBasePgDesdeTemplate(dbName, tpl);
  }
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
