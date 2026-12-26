import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { buildCreateTableSql } from '../src/core/schemaBuilder.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { columnasDeTabla, existeTabla } from '../src/db/dialect.js';
import {
  renombrarTablasPedidosARequerimientos,
  backfillCctDesdeTextos,
  ejecutarPasoMigracion,
  listarMigracionesAplicadas,
  runPostSchemaMigrations,
} from '../src/db/migrations.js';

test('Base vieja: renombre pedidos→requerimientos conserva datos y es idempotente', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE pedidos (id INTEGER PRIMARY KEY AUTOINCREMENT, pedido TEXT NOT NULL);
    CREATE TABLE pedido_lineas (id INTEGER PRIMARY KEY AUTOINCREMENT, pedido_id INTEGER NOT NULL, cantidad REAL);
    CREATE TABLE pedido_insumos (id INTEGER PRIMARY KEY AUTOINCREMENT, pedido_id INTEGER NOT NULL);
    CREATE TABLE entregas (id INTEGER PRIMARY KEY AUTOINCREMENT, pedido_id INTEGER);
    INSERT INTO pedidos (pedido) VALUES ('PED-0001');
    INSERT INTO pedido_lineas (pedido_id, cantidad) VALUES (1, 3);
    INSERT INTO pedido_insumos (pedido_id) VALUES (1);
    INSERT INTO entregas (pedido_id) VALUES (1);
  `);
  renombrarTablasPedidosARequerimientos(db);
  renombrarTablasPedidosARequerimientos(db);

  const repoReq = new BaseRepository({ model: MODELS.requerimientos, db });
  assert.equal(repoReq.findById(1).requerimiento, 'PED-0001');
  assert.ok(columnasDeTabla(db, 'requerimientos').has('requerimiento'));
  assert.ok(columnasDeTabla(db, 'requerimiento_lineas').has('requerimiento_id'));
  assert.ok(columnasDeTabla(db, 'entregas').has('requerimiento_id'));
  assert.ok(!existeTabla(db, 'pedidos') && !existeTabla(db, 'pedido_lineas'), 'las tablas viejas ya no existen');
  db.close();
});

test('Base vieja: backfill CCT desde textos crea convenios/categorías por lote y enlaza FKs (idempotente)', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE empresas (id INTEGER PRIMARY KEY AUTOINCREMENT, activa INTEGER NOT NULL DEFAULT 1)');
  db.exec("INSERT INTO empresas (id, activa) VALUES (1, 1)");
  db.exec(buildCreateTableSql(MODELS.convenios_cct));
  db.exec(buildCreateTableSql(MODELS.cct_categorias));
  db.exec(`
    CREATE TABLE empleados (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL DEFAULT 1,
      convenio_cct TEXT DEFAULT '',
      categoria_laboral TEXT DEFAULT '',
      sueldo_basico REAL DEFAULT 0,
      convenio_cct_id INTEGER,
      categoria_cct_id INTEGER
    );
    INSERT INTO empleados (empresa_id, convenio_cct, categoria_laboral, sueldo_basico) VALUES
      (1, 'CCT 123/75 (Metalurgicos)', 'Oficial', 100),
      (1, 'CCT 123/75 (Metalurgicos)', 'Oficial', 150),
      (1, 'CCT 123/75 (Metalurgicos)', 'Ayudante', 80);
  `);

  const convenioRepo = new BaseRepository({ model: MODELS.convenios_cct, db });
  const categoriaRepo = new BaseRepository({ model: MODELS.cct_categorias, db });
  const empleadoRepo = new BaseRepository({ model: MODELS.empleados, db });
  const linked = backfillCctDesdeTextos(db);
  assert.equal(linked, 3);
  assert.equal(convenioRepo.query().count(), 1);
  assert.equal(categoriaRepo.query().count(), 2);
  const oficial = categoriaRepo.query().where('nombre', 'Oficial').get();
  assert.equal(oficial.sueldo_basico, 150, 'la categoría conserva el sueldo máximo relevado');
  const sinFk = empleadoRepo.query().whereNull('convenio_cct_id').count()
    + empleadoRepo.query().whereNull('categoria_cct_id').count();
  assert.equal(sinFk, 0);

  assert.equal(backfillCctDesdeTextos(db), 0, 'la segunda corrida no enlaza nada nuevo');
  assert.equal(convenioRepo.query().count(), 1);
  assert.equal(categoriaRepo.query().count(), 2);
  db.close();
});

test('Registro de migraciones: paso fallido hace rollback y no se registra; el aplicado se omite la próxima vez', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t_prueba (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)');

  const fallido = ejecutarPasoMigracion(db, 'paso_roto', () => {
    db.exec("INSERT INTO t_prueba (v) VALUES ('x')");
    throw new Error('boom de prueba');
  });
  assert.equal(fallido.estado, 'fallida');
  assert.equal(new QueryBuilder(db, 't_prueba').count(), 0, 'el paso fallido no deja filas');
  assert.ok(!listarMigracionesAplicadas(db).some((m) => m.id === 'paso_roto'), 'el paso fallido no queda registrado');

  const aplicado = ejecutarPasoMigracion(db, 'paso_ok', () => {
    db.exec("INSERT INTO t_prueba (v) VALUES ('y')");
    return 1;
  });
  assert.equal(aplicado.estado, 'aplicada');
  assert.equal(new QueryBuilder(db, 't_prueba').count(), 1);
  assert.ok(listarMigracionesAplicadas(db).some((m) => m.id === 'paso_ok' && m.aplicada_en));

  let ejecuciones = 0;
  const repetido = ejecutarPasoMigracion(db, 'paso_ok', () => { ejecuciones += 1; });
  assert.equal(repetido.estado, 'omitida');
  assert.equal(ejecuciones, 0, 'el paso registrado no se vuelve a ejecutar');
  db.close();
});

test('Base nueva: runPostSchemaMigrations registra los pasos y la segunda corrida los omite todos', async () => {
  await withIsolatedDb(async (_dbName, conn) => {
    const aplicadas = listarMigracionesAplicadas(conn).map((m) => m.id);
    for (const id of ['multi_empresa_legacy', 'backfill_vinculos_producto_tienda', 'backfill_cct_desde_textos', 'consolidar_secuencias_canonicas']) {
      assert.ok(aplicadas.includes(id), `el paso ${id} quedó registrado en el alta de la base`);
    }
    const segunda = runPostSchemaMigrations(conn);
    assert.ok(segunda.every((r) => r.estado === 'omitida'), `segunda corrida: ${JSON.stringify(segunda)}`);
  });
});
