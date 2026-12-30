import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { convertirPlaceholders, placeholders, driverActual } from '../src/db/dialect.js';
import { ENV } from '../src/config/env.js';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { envolverStatement, obtenerStatsDb, resetStatsDb } from '../src/db/queryStats.js';

test('Dialecto central: placeholders ? -> $n solo con driver pg; sqlite es identidad', () => {
  assert.equal(convertirPlaceholders('SELECT * FROM t WHERE a = ? AND b IN (?, ?)', 'sqlite'), 'SELECT * FROM t WHERE a = ? AND b IN (?, ?)');
  assert.equal(convertirPlaceholders('SELECT * FROM t WHERE a = ? AND b IN (?, ?)', 'pg'), 'SELECT * FROM t WHERE a = $1 AND b IN ($2, $3)');
  assert.equal(placeholders(3, 'pg'), '$1, $2, $3');
  assert.equal(placeholders(3, 'sqlite'), '?, ?, ?');
  assert.ok(['sqlite', 'pg'].includes(driverActual()));
});

test('QueryBuilder.whereJson: json_extract en sqlite y ->> en pg, mismo contrato', () => {
  const db = new DatabaseSync(':memory:');
  const previo = ENV.DB_DRIVER;
  try {
    ENV.DB_DRIVER = 'sqlite';
    const sqliteQb = new QueryBuilder(db, 'contactos').select('id').whereJson('custom_fields_json', 'color', 'rojo');
    const sqlLite = sqliteQb.toSelectSql();
    assert.match(sqlLite.sql, /json_extract\(custom_fields_json, \?\) = \?/);
    assert.deepEqual(sqlLite.params, ['$.color', 'rojo']);

    ENV.DB_DRIVER = 'pg';
    const pgQb = new QueryBuilder(db, 'contactos').select('id').whereJson('custom_fields_json', 'color', 'rojo');
    const sqlPg = pgQb.toSelectSql();
    assert.match(sqlPg.sql, /custom_fields_json\)::jsonb ->> \? = \?/);
    assert.deepEqual(sqlPg.params, ['color', 'rojo']);
  } finally {
    ENV.DB_DRIVER = previo;
    db.close();
  }
});

test('QueryBuilder.insertMany: ids en orden de entrada y filas persistidas', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL UNIQUE, precio REAL DEFAULT 0)');
  const ids = new QueryBuilder(db, 'items').insertMany([
    { nombre: 'A', precio: 10 },
    { nombre: 'B', precio: 20 },
    { nombre: 'C', precio: 30 },
  ]);
  assert.deepEqual(ids, [1, 2, 3]);
  assert.equal(new QueryBuilder(db, 'items').count(), 3);
  assert.throws(
    () => new QueryBuilder(db, 'items').insertMany([{ nombre: 'D' }, { precio: 1 }]),
    /mismas columnas/,
  );
  db.close();
});

test('Scope archivable: lecturas excluyen archivadas por defecto, findById no, e incluirArchivadas es el escape', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE documentos_demo (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, archivado INTEGER NOT NULL DEFAULT 0)');
  const modelo = {
    table: 'documentos_demo',
    archivable: true,
    fields: {
      nombre: { type: 'TEXT', required: true },
      archivado: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
    },
  };
  const repo = new BaseRepository({ model: modelo, db });
  const activoId = repo.create({ nombre: 'Activo' });
  const archivadoId = repo.create({ nombre: 'Archivado', archivado: 1 });

  assert.equal(repo.query().count(), 1, 'count excluye archivadas en modelos archivable');
  assert.equal(repo.query().incluirArchivadas().count(), 2, 'incluirArchivadas() vuelve a contar todo');
  assert.equal(repo.findAll().length, 1, 'findAll excluye archivadas por defecto');
  assert.equal(repo.findAll({ incluirArchivadas: true }).length, 2);
  assert.equal(repo.findById(archivadoId).nombre, 'Archivado', 'el detalle sigue abriendo el documento archivado');
  assert.equal(repo.findById(activoId).nombre, 'Activo');

  const sinModelo = new QueryBuilder(db, 'documentos_demo').excluirArchivadas();
  assert.equal(sinModelo.count(), 1, 'excluirArchivadas() fuerza el filtro sin modelo');
  db.close();
});

test('Instrumentación: envolverStatement cuenta por tipo y marca lentas según umbral', () => {
  const previo = ENV.DB_SLOW_QUERY_MS;
  try {
    ENV.DB_SLOW_QUERY_MS = 0;
    resetStatsDb();
    const stmt = envolverStatement({
      all: () => [1],
      get: () => ({ id: 1 }),
      run: () => ({ changes: 1 }),
    }, 'SELECT 1');
    assert.deepEqual(stmt.all(), [1]);
    assert.equal(stmt.get().id, 1);
    assert.equal(stmt.run().changes, 1);
    const stats = obtenerStatsDb();
    assert.equal(stats.total, 3);
    assert.deepEqual(stats.por_tipo, { all: 1, get: 1, run: 1 });
    assert.equal(stats.lentas, 3, 'con umbral 0 toda ejecución cuenta como lenta');
    assert.equal(stats.ultima_sql, 'SELECT 1');
  } finally {
    ENV.DB_SLOW_QUERY_MS = previo;
    resetStatsDb();
  }
});

test('BaseRepository.upsert atómico: ON CONFLICT sobre la UNIQUE declarada, sin duplicar', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE configuracion_demo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL,
      codigo TEXT NOT NULL,
      valor TEXT DEFAULT '',
      UNIQUE(empresa_id, codigo)
    );
  `);
  const repo = new BaseRepository({
    table: 'configuracion_demo',
    columns: ['empresa_id', 'codigo', 'valor'],
    model: {
      table: 'configuracion_demo',
      scopedByEmpresa: true,
      constraints: ['UNIQUE(empresa_id, codigo)'],
      fields: {
        empresa_id: { type: 'INTEGER', default: 1 },
        codigo: { type: 'TEXT', required: true },
        valor: { type: 'TEXT', default: '' },
      },
    },
    db,
    empresaId: 7,
  });

  const primero = repo.upsert({ codigo: 'IVA' }, { valor: '21', empresa_id: 99 });
  assert.equal(primero.valor, '21');
  assert.equal(primero.empresa_id, 7, 'la empresa del contexto manda');
  const segundo = repo.upsert({ codigo: 'IVA' }, { valor: '10.5' });
  assert.equal(segundo.id, primero.id, 'la segunda llamada actualiza la misma fila');
  assert.equal(segundo.valor, '10.5');
  assert.equal(repo.count(), 1);
  db.close();
});

test('Concurrencia optimista: version arranca en 1, incrementa en cada update y la esperada stale da 409', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE docs_demo (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL UNIQUE, valor TEXT DEFAULT \'\', version INTEGER NOT NULL DEFAULT 1)');
  const repo = new BaseRepository({
    table: 'docs_demo',
    columns: ['nombre', 'valor', 'version'],
    model: {
      table: 'docs_demo',
      fields: {
        nombre: { type: 'TEXT', required: true, unique: true },
        valor: { type: 'TEXT', default: '' },
        version: { type: 'INTEGER', notNull: true, default: 1 },
      },
    },
    db,
  });
  const id = repo.create({ nombre: 'Doc', valor: 'v1' });
  assert.equal(repo.findById(id).version, 1);

  repo.update(id, { valor: 'v2' });
  assert.equal(repo.findById(id).version, 2, 'update sin versión esperada también incrementa');

  assert.throws(
    () => repo.update(id, { valor: 'v3' }, null, { versionEsperada: 1 }),
    (err) => err.status === 409 && err.codigo === 'conflicto_version',
  );
  assert.equal(repo.findById(id).valor, 'v2', 'el update en conflicto no aplicó nada');

  repo.update(id, { valor: 'v3' }, null, { versionEsperada: 2 });
  const trasOk = repo.findById(id);
  assert.equal(trasOk.valor, 'v3');
  assert.equal(trasOk.version, 3);

  // Vía data.version (como manda el body de la API) también protege.
  assert.throws(() => repo.update(id, { valor: 'v4', version: 2 }), /modificado por otro usuario/);
  db.close();
});

test('createIfAbsent: la segunda llamada con la misma clave devuelve la fila existente sin tocarla', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE claves_demo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL,
      codigo TEXT NOT NULL,
      valor TEXT DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE(empresa_id, codigo)
    );
  `);
  const repo = new BaseRepository({
    table: 'claves_demo',
    columns: ['empresa_id', 'codigo', 'valor', 'version'],
    model: {
      table: 'claves_demo',
      scopedByEmpresa: true,
      constraints: ['UNIQUE(empresa_id, codigo)'],
      fields: {
        empresa_id: { type: 'INTEGER', default: 1 },
        codigo: { type: 'TEXT', required: true },
        valor: { type: 'TEXT', default: '' },
        version: { type: 'INTEGER', notNull: true, default: 1 },
      },
    },
    db,
    empresaId: 7,
  });
  const primero = repo.createIfAbsent({ codigo: 'IVA' }, { valor: '21' });
  assert.equal(primero.creado, true);
  const segundo = repo.createIfAbsent({ codigo: 'IVA' }, { valor: '99' });
  assert.equal(segundo.creado, false);
  assert.equal(segundo.id, primero.id);
  assert.equal(repo.findById(primero.id).valor, '21', 'el reintento no pisa el valor original');
  assert.equal(repo.count(), 1);

  // El upsert sobre la misma clave sí actualiza y suma versión (no la resetea).
  const actualizado = repo.upsert({ codigo: 'IVA' }, { valor: '10.5' });
  assert.equal(actualizado.id, primero.id);
  assert.equal(actualizado.valor, '10.5');
  assert.equal(actualizado.version, 2);
  db.close();
});

test('BaseRepository.insertMany: misma preparación que create (empresa forzada y auditoría) y lote atómico', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE contactos_demo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL,
      nombre TEXT NOT NULL UNIQUE,
      cuit TEXT DEFAULT '',
      autor_id INTEGER,
      autor_nombre TEXT DEFAULT '',
      actualizado_por_id INTEGER,
      actualizado_por_nombre TEXT DEFAULT ''
    );
  `);
  const repo = new BaseRepository({
    table: 'contactos_demo',
    columns: ['nombre', 'cuit', 'autor_id', 'autor_nombre', 'actualizado_por_id', 'actualizado_por_nombre'],
    model: {
      table: 'contactos_demo',
      scopedByEmpresa: true,
      audit: true,
      fields: {
        nombre: { type: 'TEXT', required: true },
        cuit: { type: 'TEXT', default: '' },
        empresa_id: { type: 'INTEGER', default: 1 },
      },
    },
    db,
    empresaId: 7,
  });
  const actor = { id: 42, nombre: 'Operadora' };

  const ids = repo.insertMany([
    { nombre: 'Demo Uno', cuit: '20-1', empresa_id: 99 },
    { nombre: 'Demo Dos', cuit: '20-2' },
  ], actor);
  assert.deepEqual(ids, [1, 2]);
  const filas = repo.findAll({ orderBy: 'id ASC' });
  assert.equal(filas.length, 2);
  assert.equal(filas[0].empresa_id, 7, 'la empresa del contexto manda sobre el payload');
  assert.equal(filas[0].autor_nombre, 'Operadora');
  assert.equal(filas[1].autor_id, 42);

  assert.throws(
    () => repo.insertMany([
      { nombre: 'Demo Tres' },
      { nombre: 'Demo Tres' },
    ], actor),
    /UNIQUE/,
  );
  assert.equal(repo.count(), 2, 'el lote duplicado se revierte entero');
  db.close();
});
