import {
  buildCreateTableSql,
  buildForeignKeysSql,
  buildAllIndexesSql,
  buildViewsSql,
  quitarReferenciasSql,
  syncModelColumns,
} from '../core/schemaBuilder.js';
import { MODELS, VIEWS } from './models.js';
import { createLogger } from '../core/logger.js';
import { runSchemaDataMigrations, runPostSchemaMigrations, renombrarTablasPedidosARequerimientos, instalarTriggersIntegridad, ejecutarPasoMigracion, convertirBooleanosNativos } from './migrations.js';

const log = createLogger('SCHEMA');

export function applySchema(db) {
  const t0 = Date.now();
  // Antes de crear el schema nuevo: las bases existentes renombran sus
  // tablas pedidos→requerimientos conservando los datos (ver migrations.js).
  renombrarTablasPedidosARequerimientos(db);
  const models = Object.values(MODELS);
  db.exec('BEGIN');
  try {
    // Dos pasadas: Postgres exige la tabla referenciada creada antes
    // y hay ciclos FK reales (empresas <-> listas_precios). Primero las
    // tablas sin REFERENCES, después las constraints FK.
    for (const model of models) db.exec(quitarReferenciasSql(buildCreateTableSql(model)));
    db.exec(buildForeignKeysSql(models));
    syncModelColumns(db, models);
    // Convertir booleanos bigint -> boolean ANTES de crear índices parciales,
    // vistas (`IS NOT TRUE`) y correr migraciones de datos pre-schema.
    ejecutarPasoMigracion(db, 'booleanos_nativos_pg', () => convertirBooleanosNativos(db));
    db.exec(buildAllIndexesSql(models));
    db.exec(buildViewsSql(VIEWS));
    instalarTriggersIntegridad(db);
    // Datos pre/post-schema también quedan registrados por paso (§18): la
    // primera corrida con este código los registra (son idempotentes) y
    // cualquier ajuste nuevo va como paso nuevo (…_v2), nunca editando este.
    ejecutarPasoMigracion(db, 'schema_data_migraciones_v1', () => runSchemaDataMigrations(db));
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore rollback error */ }
    log.error('Error aplicando esquema', err, { duracion_ms: Date.now() - t0 });
    throw err;
  }
  const resultados = runPostSchemaMigrations(db);
  const aplicadas = resultados.filter((r) => r.estado === 'aplicada').length;
  const fallidas = resultados.filter((r) => r.estado === 'fallida').length;
  log.info('Esquema aplicado', { tablas: models.length, vistas: VIEWS.length, migraciones_aplicadas: aplicadas, migraciones_fallidas: fallidas, duracion_ms: Date.now() - t0 });
}
