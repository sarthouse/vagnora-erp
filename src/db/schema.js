import {
  buildTablesSql,
  buildAllIndexesSql,
  buildViewsSql,
  syncModelColumns,
} from '../core/schemaBuilder.js';
import { MODELS, VIEWS } from './models.js';
import { runSchemaDataMigrations, runPostSchemaMigrations, renombrarTablasPedidosARequerimientos, instalarTriggersIntegridad, ejecutarPasoMigracion } from './migrations.js';

export function applySchema(db) {
  // Antes de crear el schema nuevo: las bases existentes renombran sus
  // tablas pedidos→requerimientos conservando los datos (ver migrations.js).
  renombrarTablasPedidosARequerimientos(db);
  const models = Object.values(MODELS);
  db.exec('BEGIN');
  try {
    db.exec(buildTablesSql(models));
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
