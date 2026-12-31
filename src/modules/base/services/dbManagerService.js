import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ENV } from '../../../config/env.js';
import { DB_DIR, getConnection, getCurrentDbName, closeConnection, isValidDbName, existeBasePg, crearBasePg, borrarBasePg, listarBasesPg, pgDatabaseName } from '../../../db.js';
import { exportarDumpPg, importarDumpPg } from '../../../db/pgDump.js';
import { clonarSchemaPg } from '../../../db/pgClone.js';
import { UPLOADS_DIR } from './metaService.js';

/** Existencia de la base PG de la app. */
export function databaseExists(name) {
  if (!isValidDbName(name)) return false;
  return existeBasePg(name);
}

export function verifyMasterKey(inputKey) {
  const expected = String(ENV.DB_MASTER_KEY || '');
  const provided = String(inputKey || '');
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function listDatabases() {
  const current = getCurrentDbName();
  return listarBasesPg().map((b) => ({
    name: b.name,
    sizeBytes: b.sizeBytes,
    updatedAt: null,
    isActive: b.name === current,
    isDefault: b.name === ENV.DEFAULT_DB,
  }));
}

export function createDatabase(name) {
  const clean = String(name || '').trim();
  if (!isValidDbName(clean)) {
    throw new Error('Nombre inválido. Usá entre 1 y 40 caracteres (letras, números, "-" o "_").');
  }
  if (databaseExists(clean)) {
    throw new Error(`La base de datos "${clean}" ya existe.`);
  }
  crearBasePg(clean);
  getConnection(clean);
  return { name: clean };
}

export function duplicateDatabase(sourceName, targetName) {
  const src = String(sourceName || '').trim();
  const dst = String(targetName || '').trim();
  if (!isValidDbName(src) || !isValidDbName(dst)) {
    throw new Error('Nombre de base de datos inválido.');
  }
  if (!databaseExists(src)) throw new Error(`La base origen "${src}" no existe.`);
  if (databaseExists(dst)) throw new Error(`La base destino "${dst}" ya existe.`);

  if (ENV.PG_DB_MODE === 'schema') {
    // En modo schema clonamos server-side sin depender de pg_dump/psql
    // (compatible con hostings administrados como Hostinger Web Apps + Supabase).
    clonarSchemaPg(src, dst);
  } else {
    // Dump del origen -> alta del destino -> restore (las secuencias
    // identity viajan en el dump). Los adjuntos siguen en disco.
    const tmpDump = path.join(os.tmpdir(), `vgn-dup-${dst}-${Date.now()}.sql`);
    try {
      exportarDumpPg(src, tmpDump);
      crearBasePg(dst);
      importarDumpPg(dst, tmpDump, { schemaOrigen: pgDatabaseName(src) });
    } catch (err) {
      try { borrarBasePg(dst); } catch { /* best effort */ }
      throw err;
    } finally {
      try { fs.rmSync(tmpDump, { force: true }); } catch { /* ignore */ }
    }
  }

  const srcUploads = path.join(UPLOADS_DIR, src);
  const dstUploads = path.join(UPLOADS_DIR, dst);
  if (fs.existsSync(srcUploads)) {
    fs.cpSync(srcUploads, dstUploads, { recursive: true });
  }
  return { name: dst };
}

export function deleteDatabase(name) {
  const clean = String(name || '').trim();
  if (!isValidDbName(clean)) throw new Error('Nombre inválido.');
  if (clean === ENV.DEFAULT_DB) {
    throw new Error(`No se puede eliminar la base por defecto (${ENV.DEFAULT_DB}).`);
  }
  if (clean === getCurrentDbName()) {
    throw new Error('No podés eliminar la base de datos que estás usando en esta sesión. Cambiá a otra primero.');
  }

  if (!databaseExists(clean)) {
    throw new Error(`La base de datos "${clean}" no existe.`);
  }

  closeConnection(clean);
  borrarBasePg(clean);
  const dbUploads = path.join(UPLOADS_DIR, clean);
  if (fs.existsSync(dbUploads)) {
    fs.rmSync(dbUploads, { recursive: true, force: true });
  }
  return { ok: true };
}

export class DbManagerService {
  constructor(deps = {}) {
    this.fs = deps.fs || fs;
    this.dbDir = deps.dbDir || DB_DIR;
    this.defaultDb = deps.defaultDb || ENV.DEFAULT_DB;
    this.masterKey = deps.masterKey ?? ENV.DB_MASTER_KEY;
    this.getCurrentDbName = deps.getCurrentDbName || getCurrentDbName;
  }

  verifyMasterKey(inputKey) {
    const expected = String(this.masterKey || '');
    const provided = String(inputKey || '');
    if (!expected || !provided) return false;
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  listDatabases() {
    return listDatabases();
  }
}

export const defaultDbManagerService = new DbManagerService();
