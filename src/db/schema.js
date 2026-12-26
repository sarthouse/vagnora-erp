import {
  buildTablesSql,
  buildAllIndexesSql,
  buildViewsSql,
  syncModelColumns,
} from '../core/schemaBuilder.js';
import { MODELS, VIEWS } from './models.js';
import { runSchemaDataMigrations, runPostSchemaMigrations, renombrarTablasPedidosARequerimientos, instalarTriggersIntegridad } from './migrations.js';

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
    runSchemaDataMigrations(db);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore rollback error */ }
    throw err;
  }
  runPostSchemaMigrations(db);
}
