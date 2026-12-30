import {
  buildCreateTableSql,
  buildTablesSql,
  buildForeignKeysSql,
  buildAllIndexesSql,
  buildViewsSql,
  quitarReferenciasSql,
  syncModelColumns,
} from '../core/schemaBuilder.js';
import { MODELS, VIEWS } from './models.js';
import { driverActual } from './dialect.js';
import { runSchemaDataMigrations, runPostSchemaMigrations, renombrarTablasPedidosARequerimientos, instalarTriggersIntegridad, ejecutarPasoMigracion } from './migrations.js';

export function applySchema(db) {
  // Antes de crear el schema nuevo: las bases existentes renombran sus
  // tablas pedidos→requerimientos conservando los datos (ver migrations.js).
  renombrarTablasPedidosARequerimientos(db);
  const models = Object.values(MODELS);
  const esPg = driverActual() === 'pg';
  db.exec('BEGIN');
  try {
    if (esPg) {
      // Dos pasadas (§6): Postgres exige la tabla referenciada creada antes
      // y hay ciclos FK reales (empresas <-> listas_precios). Primero las
      // tablas sin REFERENCES, después las constraints FK.
      for (const model of models) db.exec(quitarReferenciasSql(buildCreateTableSql(model, 'pg')));
      db.exec(buildForeignKeysSql(models));
    } else {
      db.exec(buildTablesSql(models));
    }
    syncModelColumns(db, models);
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
    throw err;
  }
  runPostSchemaMigrations(db);
}
