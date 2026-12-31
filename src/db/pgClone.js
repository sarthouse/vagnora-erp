import { ENV } from '../config/env.js';
import { pgConnectionString, pgDatabaseName } from './connection.js';
import { PgConnection } from './pgFacade.js';
import { MODELS, VIEWS } from './models.js';
import { buildForeignKeysSql, buildViewsSql } from '../core/schemaBuilder.js';
import { instalarTriggersIntegridad } from './migrations.js';
import { sincronizarSecuenciasPg } from './pgFacade.js';

/**
 * Clona un schema PG entero dentro de la misma base física sin invocar
 * `pg_dump` ni `psql` (apto para entornos administrados sin binarios como
 * Hostinger Web Apps + Supabase).
 * - Estructura/defaults/checks/índices/identity: `CREATE TABLE ... LIKE ...`
 * - Datos: `INSERT INTO dst.t SELECT * FROM src.t` (100% server-side)
 * - Secuencias identity, FKs, vistas y triggers: recreados sobre el destino.
 */
export function clonarSchemaPg(sourceAppName, targetAppName) {
  if (ENV.PG_DB_MODE !== 'schema') {
    throw new Error('clonarSchemaPg solo aplica en PG_DB_MODE=schema');
  }
  const srcSchema = pgDatabaseName(sourceAppName);
  const dstSchema = pgDatabaseName(targetAppName);
  if (!/^[a-z0-9_]+$/.test(srcSchema) || !/^[a-z0-9_]+$/.test(dstSchema)) {
    throw new Error('Nombre de schema PG inválido.');
  }
  if (srcSchema === dstSchema) {
    throw new Error('El schema origen y destino deben ser distintos.');
  }

  const conn = new PgConnection(pgConnectionString(dstSchema), { searchPathSchema: dstSchema });
  try {
    conn.exec('BEGIN');
    try {
      conn.exec('CREATE SCHEMA "' + dstSchema + '"');
      const tablas = conn.prepare(
        "SELECT table_name AS tabla FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name",
      ).all(srcSchema).map((r) => r.tabla);

      if (!tablas.length) {
        throw new Error(`El schema origen "${srcSchema}" no tiene tablas.`);
      }

      for (const t of tablas) {
        if (!/^[a-z0-9_]+$/.test(t)) throw new Error('Nombre de tabla PG inválido: ' + t);
        conn.exec('CREATE TABLE "' + dstSchema + '"."' + t + '" (LIKE "' + srcSchema + '"."' + t + '" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES INCLUDING IDENTITY INCLUDING COMMENTS)');
      }
      for (const t of tablas) {
        conn.exec('INSERT INTO "' + dstSchema + '"."' + t + '" OVERRIDING SYSTEM VALUE SELECT * FROM "' + srcSchema + '"."' + t + '"');
      }

      const models = Object.values(MODELS);
      sincronizarSecuenciasPg(conn);
      conn.exec(buildForeignKeysSql(models));
      conn.exec(buildViewsSql(VIEWS));
      instalarTriggersIntegridad(conn);
      conn.exec('COMMIT');
    } catch (err) {
      try { conn.exec('ROLLBACK'); } catch { /* ignore */ }
      try { conn.exec('DROP SCHEMA IF EXISTS "' + dstSchema + '" CASCADE'); } catch { /* ignore */ }
      throw err;
    }
  } finally {
    conn.close();
  }
}
