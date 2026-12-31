import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import {
  buildCreateTableSql,
  buildForeignKeysSql,
  buildAllIndexesSql,
  buildViewsSql,
  quitarReferenciasSql,
} from '../core/schemaBuilder.js';
import { MODELS, VIEWS } from './models.js';
import { PgConnection, sincronizarSecuenciasPg } from './pgFacade.js';
import { ENV } from '../config/env.js';
import { pgDatabaseName, pgConnectionString, existeBasePg, crearBasePg, borrarBasePg } from './connection.js';
import { instalarTriggersIntegridad } from './migrations.js';

/**
 * Migración de datos SQLite -> Postgres (Fase 2, §6): carga una base origen
 * (solo lectura) en una base PG destino recién creada, en este orden:
 * tablas sin FK -> datos en lotes -> secuencias resincronizadas ->
 * FKs (con validación) -> índices -> vistas -> triggers. Los ciclos FK
 * reales (empresas <-> listas_precios) se resuelven cargando sin FK.
 * Devuelve un informe de validación: conteos por tabla exactos y sumas
 * por columna numérica (enteros exactos, REAL con tolerancia 1e-6 rel.).
 * Requiere DB_DRIVER=pg en el entorno (los builders de schema y los
 * triggers se emiten para PG); la conexión va solo por entorno.
 */

function columnasDeModelo(model) {
  const cols = [];
  if (model.primaryKey !== false) cols.push('id');
  cols.push(...Object.keys(model.fields || {}));
  if (model.audit) cols.push('autor_id', 'autor_nombre', 'actualizado_por_id', 'actualizado_por_nombre', 'updated_at');
  if (model.timestamps !== false) {
    if (!cols.includes('created_at')) cols.push('created_at');
    if (model.updatedAt && !model.audit && !cols.includes('updated_at')) cols.push('updated_at');
  }
  return [...new Set(cols)];
}

function abrirFuente(origenSqlite) {
  if (!fs.existsSync(origenSqlite)) throw new Error(`No existe el archivo origen: ${origenSqlite}`);
  try {
    return new DatabaseSync(origenSqlite, { readOnly: true });
  } catch {
    return new DatabaseSync(origenSqlite);
  }
}

function tablasDeFuente(src) {
  const filas = src.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return new Set(filas.map((f) => f.name));
}

function columnasDeFuente(src, tabla) {
  return src.prepare('PRAGMA table_info(' + tabla + ')').all().map((c) => c.name);
}

function contarEn(connOC, tabla, esFuente) {
  const sql = 'SELECT count(*) AS n FROM ' + tabla;
  return Number(connOC.prepare(sql).get().n);
}

function sumaColumna(connOC, tabla, columna) {
  const sql = 'SELECT COALESCE(SUM(' + columna + '), 0) AS s FROM ' + tabla;
  return Number(connOC.prepare(sql).get().s);
}

export function migrarSqliteAPg({ origenSqlite, destinoApp, force = false, dryRun = false, log = null } = {}) {
  const destino = String(destinoApp || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(destino)) throw new Error('Nombre destino inválido (1-40: letras, números, "-" o "_").');
  const src = abrirFuente(origenSqlite);
  const models = Object.values(MODELS);
  const tablasFuente = tablasDeFuente(src);
  let conn = null;
  try {
    if (existeBasePg(destino)) {
      // ¿Tiene tablas de usuario? Averiguar sin inicializar la app.
      const chequeo = new PgConnection(pgConnectionString(pgDatabaseName(destino)));
      try {
        const schemaChequeo = ENV.PG_DB_MODE === 'schema' ? pgDatabaseName(destino) : 'public';
        const fila = chequeo.prepare(
          "SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
        ).get(schemaChequeo);
        if (Number(fila.n) > 0) {
          if (!force) throw new Error(`La base destino "${destino}" ya tiene tablas; usá --force para recrearla o elegí otro nombre.`);
          borrarBasePg(destino);
        }
      } finally {
        chequeo.close();
      }
    }
    crearBasePg(destino);
    conn = new PgConnection(
      pgConnectionString(pgDatabaseName(destino)),
      ENV.PG_DB_MODE === 'schema' ? { searchPathSchema: pgDatabaseName(destino) } : {},
    );

    const informe = {
      destino,
      origen: origenSqlite,
      dryRun,
      tablasCargadas: 0,
      tablasOmitidas: [],
      filasTotales: 0,
      conteosDiff: [],
      sumasDiff: [],
      columnasIgnoradas: {},
      schemaMigracionesCopiadas: 0,
    };

    conn.exec('BEGIN');
    try {
      for (const model of models) {
        conn.exec(quitarReferenciasSql(buildCreateTableSql(model, 'pg')));
      }
      for (const model of models) {
        const tabla = model.table;
        if (!tablasFuente.has(tabla)) {
          informe.tablasOmitidas.push(tabla);
          continue;
        }
        const colsFuente = columnasDeFuente(src, tabla);
        const cols = columnasDeModelo(model).filter((c) => colsFuente.includes(c));
        const ignoradas = colsFuente.filter((c) => !cols.includes(c));
        if (ignoradas.length) informe.columnasIgnoradas[tabla] = ignoradas;
        if (!cols.length) continue;
        const filas = src.prepare('SELECT ' + cols.join(', ') + ' FROM ' + tabla).all();
        if (filas.length) {
          const colsBool = new Set(
            Object.entries(model.fields || {})
              .filter(([, f]) => f?.boolean)
              .map(([nombre]) => nombre),
          );
          const porLote = Math.max(1, Math.min(200, Math.floor(5000 / cols.length) || 1));
          const tuple = '(' + cols.map(() => '?').join(', ') + ')';
          for (let i = 0; i < filas.length; i += porLote) {
            const lote = filas.slice(i, i + porLote);
            const sql = 'INSERT INTO ' + tabla + ' (' + cols.join(', ') + ') VALUES ' + lote.map(() => tuple).join(', ');
            const valores = [];
            for (const fila of lote) {
              for (const c of cols) {
                const raw = fila[c] ?? null;
                if (raw !== null && colsBool.has(c)) {
                  valores.push(raw === true || raw === 1 || raw === '1' || raw === 'true');
                } else {
                  valores.push(raw);
                }
              }
            }
            conn.prepare(sql).run(...valores);
          }
        }
        informe.tablasCargadas++;
        informe.filasTotales += filas.length;
        if (log) log(`[pgMigrate] ${tabla}: ${filas.length} filas`);
      }
      sincronizarSecuenciasPg(conn);
      conn.exec(buildForeignKeysSql(models));
      const idxSql = buildAllIndexesSql(models);
      if (idxSql) conn.exec(idxSql);
      conn.exec(buildViewsSql(VIEWS, 'pg'));
      instalarTriggersIntegridad(conn);
      conn.exec("CREATE TABLE IF NOT EXISTS schema_migraciones (id TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP), detalle TEXT DEFAULT '')");
      if (tablasFuente.has('schema_migraciones')) {
        const colsMig = columnasDeFuente(src, 'schema_migraciones').filter((c) => ['id', 'aplicada_en', 'detalle'].includes(c));
        if (colsMig.includes('id')) {
          const filasMig = src.prepare('SELECT ' + colsMig.join(', ') + ' FROM schema_migraciones').all();
          if (filasMig.length) {
            const tuple = '(' + colsMig.map(() => '?').join(', ') + ')';
            const sqlMig = 'INSERT INTO schema_migraciones (' + colsMig.join(', ') + ') VALUES ' + tuple + ' ON CONFLICT (id) DO NOTHING';
            const stmtMig = conn.prepare(sqlMig);
            for (const fila of filasMig) stmtMig.run(...colsMig.map((c) => fila[c] ?? null));
          }
          informe.schemaMigracionesCopiadas = filasMig.length;
        }
      }
      conn.exec('COMMIT');
    } catch (err) {
      try { conn.exec('ROLLBACK'); } catch { /* ignore */ }
      throw new Error(`Migración fallida hacia "${destino}": ${err.message}`);
    }

    // Validación: conteos exactos y sumas numéricas por columna.
    for (const model of models) {
      const tabla = model.table;
      const nSrc = tablasFuente.has(tabla) ? contarEn(src, tabla, true) : 0;
      const nDst = contarEn(conn, tabla, false);
      if (nSrc !== nDst) informe.conteosDiff.push({ tabla, origen: nSrc, destino: nDst });
      if (!nSrc) continue;
      const colsFuente = columnasDeFuente(src, tabla);
      for (const [campo, f] of Object.entries(model.fields || {})) {
        if (f.boolean) continue; // SUM(boolean) no existe en PG; el conteo ya cubre filas
        const tipo = String(f.type || '').toUpperCase();
        if (tipo !== 'INTEGER' && tipo !== 'REAL') continue;
        if (!colsFuente.includes(campo)) continue;
        const sSrc = sumaColumna(src, tabla, campo);
        const sDst = sumaColumna(conn, tabla, campo);
        const tol = tipo === 'INTEGER' ? 0 : 1e-6 * Math.max(1, Math.abs(sSrc));
        if (Math.abs(sDst - sSrc) > tol) informe.sumasDiff.push({ tabla, columna: campo, origen: sSrc, destino: sDst });
      }
    }
    return informe;
  } finally {
    if (conn) conn.close();
    src.close();
  }
}
