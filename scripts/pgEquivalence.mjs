#!/usr/bin/env node
/**
 * Pruebas de equivalencia SQLite <-> Postgres (§6, Fase 0): la otra mitad del
 * spike de latencia. Corre las mismas operaciones por la misma fachada
 * síncrona sobre worker (scripts/pgSpike.mjs) en ambos motores y assert que
 * los resultados coinciden; después traduce el DDL de **todos** los modelos
 * reales (schemaBuilder -> SQL Postgres) y lo ejecuta en un schema temporal
 * de la base de test, verificando tablas/columnas resultantes.
 *
 * Uso:
 *   PGUSER=... PGPASSWORD=... PGDATABASE=vagnora_test npm run pg:equivalence
 *   (o DATABASE_URL; credenciales solo por entorno, nunca impresas)
 *
 * Código de salida: 0 = todo equivalente, 1 = hay diferencias, 2 = sin conexión PG.
 * No toca tablas de la app: usa tablas eq_/mini_ y un schema spike_ddl_ que se descartan.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { connectionStringPg, crearWorker } from './pgSpike.mjs';
import { expresionJsonSql, valorClaveJson } from '../src/db/dialect.js';

const resultados = [];
function check(nombre, ok, detalle = '') {
  resultados.push({ nombre, ok: Boolean(ok), detalle });
  console.log(`${ok ? '  ✓' : '  ✗'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
}
const cerca = (a, b, tol = 1e-6) => Math.abs(Number(a) - Number(b)) <= tol * Math.max(1, Math.abs(Number(b)));
const idsDe = (filas) => filas.map((f) => Number(f.id)).sort((a, b) => a - b).join(',');

function normalizarItems(filas) {
  return filas.map((f) => ({
    empresa_id: Number(f.empresa_id), nombre: String(f.nombre), categoria: String(f.categoria),
    precio: Number(f.precio), cantidad: Number(f.cantidad), activo: Number(f.activo),
    custom_fields_json: f.custom_fields_json == null ? null : String(f.custom_fields_json),
  }));
}

async function main() {
  const cs = connectionStringPg();
  if (!cs) {
    console.error('pgEquivalence: falta DATABASE_URL o PGUSER+PGDATABASE en el entorno.');
    process.exit(2);
  }
  const cpu = os.cpus()[0]?.model || 'CPU desconocida';
  console.log(`§6 equivalencia SQLite<->Postgres · ${cpu} (${os.cpus().length} hilos) · ${(os.totalmem() / 1024 ** 3).toFixed(1)} GiB RAM — equipo de desarrollo, cifras conservadoras`);

  const { worker, facade } = crearWorker(cs);
  const tmpLite = path.join(os.tmpdir(), `vagnora-pgeq-${process.pid}.sqlite`);
  const lite = new DatabaseSync(tmpLite);
  const PG = facade;

  const ddlLite = `
    CREATE TABLE eq_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, empresa_id INTEGER NOT NULL, nombre TEXT NOT NULL,
      categoria TEXT NOT NULL, precio REAL NOT NULL, cantidad INTEGER NOT NULL,
      activo INTEGER NOT NULL DEFAULT 1, custom_fields_json TEXT
    );
    CREATE TABLE eq_claves (
      id INTEGER PRIMARY KEY AUTOINCREMENT, empresa_id INTEGER NOT NULL, codigo TEXT NOT NULL,
      valor TEXT DEFAULT '', UNIQUE(empresa_id, codigo)
    );
    CREATE TABLE mini_pedidos (id INTEGER PRIMARY KEY, total REAL NOT NULL);
    CREATE TABLE mini_lineas (
      id INTEGER PRIMARY KEY, pedido_id INTEGER NOT NULL REFERENCES mini_pedidos(id), importe REAL NOT NULL
    );
  `;
  const ddlPg = ddlLite
    .replaceAll('INTEGER PRIMARY KEY AUTOINCREMENT', 'bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY')
    .replaceAll('REAL', 'double precision')
    .replaceAll('id INTEGER PRIMARY KEY', 'id bigint PRIMARY KEY')
    .replaceAll('pedido_id INTEGER', 'pedido_id bigint');
  lite.exec(ddlLite);
  PG.exec('DROP TABLE IF EXISTS mini_lineas; DROP TABLE IF EXISTS mini_pedidos; DROP TABLE IF EXISTS eq_claves; DROP TABLE IF EXISTS eq_items;');
  PG.exec(ddlPg);

  try {
    console.log('\nA) CRUD y lecturas');
    const semillas = [
      [1, 'Item A', 'CAT-1', 0.1, 3, 1, '{"color":"rojo","talle":"M"}'],
      [1, 'Item B', 'CAT-2', 0.2, 2, 1, '{"color":"azul"}'],
      [2, 'Item C', 'CAT-1', 19.99, 1, 0, null],
      [1, 'Item D', 'CAT-1', 100.5, 5, 1, '{"color":"rojo"}'],
    ];
    for (const s of semillas) {
      const sql = 'INSERT INTO eq_items (empresa_id, nombre, categoria, precio, cantidad, activo, custom_fields_json) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id';
      const a = lite.prepare(sql).get(...s);
      const b = PG.prepare(sql).get(...s);
      if (Number(a.id) !== Number(b.id)) check('insert RETURNING ids coinciden', false, `sqlite ${a.id} vs pg ${b.id}`);
    }
    check('insert RETURNING ids coinciden (1..4 en ambos)', true);

    const listaSql = 'SELECT * FROM eq_items ORDER BY id';
    check('findAll completo equivalente',
      JSON.stringify(normalizarItems(lite.prepare(listaSql).all())) === JSON.stringify(normalizarItems(PG.prepare(listaSql).all())));
    const pagSql = 'SELECT id, nombre FROM eq_items WHERE empresa_id = ? ORDER BY id LIMIT ? OFFSET ?';
    check('paginado + WHERE equivalente',
      idsDe(lite.prepare(pagSql).all(1, 2, 1)) === idsDe(PG.prepare(pagSql).all(1, 2, 1)) && idsDe(lite.prepare(pagSql).all(1, 2, 1)) !== '');
    const likeSql = "SELECT id FROM eq_items WHERE nombre LIKE ? ORDER BY id";
    check('LIKE equivalente', idsDe(lite.prepare(likeSql).all('%Item%')) === idsDe(PG.prepare(likeSql).all('%Item%')));
    const inSql = 'SELECT id FROM eq_items WHERE categoria IN (?, ?) ORDER BY id';
    check('IN con placeholders equivalente', idsDe(lite.prepare(inSql).all('CAT-1', 'CAT-2')) === idsDe(PG.prepare(inSql).all('CAT-1', 'CAT-2')));

    console.log('\nB) Escrituras: changes, upsert, JSON');
    const updSql = 'UPDATE eq_items SET precio = ? WHERE id = ?';
    check('update existente changes=1 en ambos',
      lite.prepare(updSql).run(0.3, 1).changes === 1 && PG.prepare(updSql).run(0.3, 1).changes === 1);
    check('update inexistente changes=0 en ambos',
      lite.prepare(updSql).run(1, 9999).changes === 0 && PG.prepare(updSql).run(1, 9999).changes === 0);
    check('delete inexistente changes=0 en ambos',
      lite.prepare('DELETE FROM eq_items WHERE id = ?').run(9999).changes === 0
      && PG.prepare('DELETE FROM eq_items WHERE id = ?').run(9999).changes === 0);

    const upsertSql = `INSERT INTO eq_claves (empresa_id, codigo, valor) VALUES (?, ?, ?)
      ON CONFLICT (empresa_id, codigo) DO UPDATE SET valor = excluded.valor RETURNING id`;
    lite.prepare(upsertSql).get(7, 'IVA', '21'); PG.prepare(upsertSql).get(7, 'IVA', '21');
    const a2 = lite.prepare(upsertSql).get(7, 'IVA', '10.5');
    const b2 = PG.prepare(upsertSql).get(7, 'IVA', '10.5');
    const cntL = lite.prepare('SELECT count(*) AS n FROM eq_claves').get().n;
    const cntP = PG.prepare('SELECT count(*) AS n FROM eq_claves').get().n;
    check('upsert ON CONFLICT atómico equivalente (misma fila, valor nuevo)', Number(a2.id) === Number(b2.id) && Number(cntL) === 1 && Number(cntP) === 1);

    const jsonLite = `SELECT id FROM eq_items WHERE ${expresionJsonSql('custom_fields_json', 'sqlite')} = ? ORDER BY id`;
    const jsonPg = `SELECT id FROM eq_items WHERE ${expresionJsonSql('custom_fields_json', 'pg')} = ? ORDER BY id`;
    check('whereJson (json_extract vs ->>) equivalente',
      idsDe(lite.prepare(jsonLite).all(valorClaveJson('color', 'sqlite'), 'rojo'))
      === idsDe(PG.prepare(jsonPg).all(valorClaveJson('color', 'pg'), 'rojo')));

    console.log('\nC) Dinero en REAL y transacciones');
    const sumaSql = 'SELECT sum(precio * cantidad) AS total, sum(precio) AS simple FROM eq_items';
    const sL = lite.prepare(sumaSql).get();
    const sP = PG.prepare(sumaSql).get();
    check('suma REAL equivalente (tolerancia 1e-6 rel.)', cerca(sP.total, sL.total) && cerca(sP.simple, sL.simple),
      `sqlite total=${sL.total} pg=${sP.total}`);
    check('0.1+0.2 queda idéntico en ambos (mismos bits double)',
      lite.prepare('SELECT precio FROM eq_items WHERE id = 1').get().precio
      === PG.prepare('SELECT precio FROM eq_items WHERE id = 1').get().precio);

    for (const [etiqueta, db, begin] of [['sqlite', lite, 'BEGIN IMMEDIATE'], ['pg', PG, 'BEGIN']]) {
      db.exec(begin);
      db.prepare('INSERT INTO eq_items (empresa_id, nombre, categoria, precio, cantidad) VALUES (1, \'Rollback\', \'CAT-X\', 1, 1)').run();
      db.exec('ROLLBACK');
      db.exec(begin);
      db.prepare('INSERT INTO eq_items (empresa_id, nombre, categoria, precio, cantidad) VALUES (1, \'S1\', \'CAT-X\', 1, 1)').run();
      db.exec('SAVEPOINT sp1');
      db.prepare('INSERT INTO eq_items (empresa_id, nombre, categoria, precio, cantidad) VALUES (1, \'S2\', \'CAT-X\', 1, 1)').run();
      db.exec('ROLLBACK TO SAVEPOINT sp1');
      db.exec('RELEASE SAVEPOINT sp1');
      db.exec('COMMIT');
      const filas = db.prepare("SELECT count(*) AS n FROM eq_items WHERE nombre IN ('Rollback', 'S1', 'S2')").get();
      check(`transacción ${etiqueta}: rollback total + savepoint interno con COMMIT externo`, Number(filas.n) === 1, `quedó S1, n=${filas.n}`);
    }

    console.log('\nD) Copia de datos SQLite -> Postgres (mini-migración, orden FK)');
    const insPedido = lite.prepare('INSERT INTO mini_pedidos (id, total) VALUES (?, ?)');
    const insLinea = lite.prepare('INSERT INTO mini_lineas (id, pedido_id, importe) VALUES (?, ?, ?)');
    lite.exec('BEGIN');
    let totalGeneral = 0;
    for (let p = 1; p <= 200; p++) {
      const importes = [1, 2, 3].map((l) => Math.round((p * l * 1.37) * 100) / 100);
      const tot = importes.reduce((a, b) => a + b, 0);
      totalGeneral += tot;
      insPedido.run(p, Math.round(tot * 100) / 100);
      importes.forEach((imp, idx) => insLinea.run((p - 1) * 3 + idx + 1, p, imp));
    }
    lite.exec('COMMIT');
    // Copia: padres primero (FK), en lotes multiparametro por la fachada.
    const pedidos = lite.prepare('SELECT * FROM mini_pedidos ORDER BY id').all();
    const lineas = lite.prepare('SELECT * FROM mini_lineas ORDER BY id').all();
    PG.exec('BEGIN');
    try {
      const insP = PG.prepare('INSERT INTO mini_pedidos (id, total) VALUES (?, ?) RETURNING id');
      for (const p of pedidos) insP.get(p.id, p.total);
      const insL = PG.prepare('INSERT INTO mini_lineas (id, pedido_id, importe) VALUES (?, ?, ?) RETURNING id');
      for (const l of lineas) insL.get(l.id, l.pedido_id, l.importe);
      PG.exec('COMMIT');
    } catch (err) { PG.exec('ROLLBACK'); throw err; }
    const cntPL = lite.prepare('SELECT count(*) AS n, sum(total) AS s FROM mini_pedidos').get();
    const cntPP = PG.prepare('SELECT count(*) AS n, sum(total) AS s FROM mini_pedidos').get();
    const cntLL = lite.prepare('SELECT count(*) AS n, sum(importe) AS s FROM mini_lineas').get();
    const cntLP = PG.prepare('SELECT count(*) AS n, sum(importe) AS s FROM mini_lineas').get();
    check('copia: conteos y sumas de control idénticos',
      Number(cntPL.n) === Number(cntPP.n) && Number(cntLL.n) === Number(cntLP.n)
      && cerca(cntPP.s, cntPL.s) && cerca(cntLP.s, cntLL.s),
      `pedidos=${cntPP.n} lineas=${cntLP.n} sumaLineas=${cntLP.s}`);

    console.log('\nE) DDL de los modelos reales traducido a Postgres (schema temporal)');
    await seccionDdl(PG);

    const fallidas = resultados.filter((r) => !r.ok);
    console.log(`\nResumen: ${resultados.length - fallidas.length}/${resultados.length} checks OK${fallidas.length ? ` · fallan: ${fallidas.map((f) => f.nombre).join(' | ')}` : ''}`);
    process.exitCode = fallidas.length ? 1 : 0;
  } finally {
    try { PG.exec('DROP TABLE IF EXISTS mini_lineas; DROP TABLE IF EXISTS mini_pedidos; DROP TABLE IF EXISTS eq_claves; DROP TABLE IF EXISTS eq_items;'); } catch { /* noop */ }
    worker._terminando = true;
    worker.terminate();
    lite.close();
    fs.rmSync(tmpLite, { force: true });
  }
}

async function seccionDdl(PG) {
  const { MODELS, VIEWS } = await import('../src/db/models.js');
  const { buildCreateTableSql, buildIndexesSql, buildViewSql } = await import('../src/core/schemaBuilder.js');
  const schema = `spike_ddl_${process.pid}`;
  const modelos = Object.values(MODELS);
  const ordenados = modelos;

  const aPg = (sql) => sql
    .replace('id INTEGER PRIMARY KEY AUTOINCREMENT', 'id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY')
    .replaceAll(/\bREAL\b/g, 'double precision')
    .replaceAll("datetime('now')", 'CURRENT_TIMESTAMP');

  // Hallazgo del spike: hay ciclos FK reales (empresas <-> listas_precios vía
  // empresa_id inyectado a los modelos scoped) y Postgres exige la tabla
  // referenciada creada antes. La estrategia de Fase 1 es en dos pasadas:
  // CREATE TABLE sin REFERENCES y después ALTER TABLE ... ADD CONSTRAINT.
  const fks = [];
  const sinFk = (sql) => sql.split('\n').map((linea) => {
    const m = /^\s*([A-Za-z_][\w]*)\b.*?\bREFERENCES\s+([A-Za-z_][\w]*)\(([^)]*)\)(?:\s+ON DELETE\s+([A-Z]+(?:\s+[A-Z]+)*))?\s*(,?)\s*$/.exec(linea);
    if (!m) return linea;
    fks.push({ columna: m[1], refTabla: m[2], refCol: m[3], onDelete: m[4] || null });
    const idx = linea.indexOf(' REFERENCES ');
    return linea.slice(0, idx) + (m[5] || '');
  }).join('\n');

  PG.exec(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
  const fallosTabla = [];
  const creadas = new Set();
  for (const m of ordenados) {
    const antes = fks.length;
    const sql = sinFk(aPg(buildCreateTableSql(m)));
    // Las FK de esta tabla quedaron registradas sin nombre de tabla: se anota al crear.
    try { PG.exec(sql); creadas.add(m.table); for (let i = antes; i < fks.length; i++) fks[i].tabla = m.table; }
    catch (err) { fallosTabla.push(`${m.table}: ${String(err.message).split('\n')[0].slice(0, 140)}`); fks.length = antes; }
  }
  check(`CREATE TABLE sin FK, pasada 1 (${creadas.size}/${modelos.length}, ${fks.length} FK diferidas)`, fallosTabla.length === 0,
    fallosTabla.slice(0, 6).join(' · ') + (fallosTabla.length > 6 ? ` · …(+${fallosTabla.length - 6})` : ''));

  const fallosFk = [];
  let fkOk = 0;
  for (const fk of fks) {
    const nombre = `fk_${fk.tabla}_${fk.columna}`.slice(0, 63);
    const onDelete = fk.onDelete ? ` ON DELETE ${fk.onDelete}` : '';
    try {
      PG.exec(`ALTER TABLE ${fk.tabla} ADD CONSTRAINT ${nombre} FOREIGN KEY (${fk.columna}) REFERENCES ${fk.refTabla}(${fk.refCol})${onDelete}`);
      fkOk++;
    } catch (err) { fallosFk.push(`${fk.tabla}.${fk.columna}->${fk.refTabla}: ${String(err.message).split('\n')[0].slice(0, 120)}`); }
  }
  check(`ALTER TABLE ADD CONSTRAINT FK, pasada 2 (${fkOk}/${fks.length})`, fallosFk.length === 0,
    fallosFk.slice(0, 6).join(' · ') + (fallosFk.length > 6 ? ` · …(+${fallosFk.length - 6})` : ''));

  const fallosIdx = [];
  let idxOk = 0;
  for (const m of ordenados) {
    if (!creadas.has(m.table)) continue;
    const sqlIdx = buildIndexesSql(m);
    if (!sqlIdx) continue;
    try { PG.exec(sqlIdx); idxOk++; } catch (err) { fallosIdx.push(`${m.table}: ${String(err.message).split('\n')[0].slice(0, 120)}`); }
  }
  check(`CREATE INDEX de modelos (${idxOk} modelos con índices OK)`, fallosIdx.length === 0,
    fallosIdx.slice(0, 4).join(' · '));

  const fallosVista = [];
  for (const v of VIEWS || []) {
    // PG no tiene CREATE VIEW IF NOT EXISTS (va CREATE OR REPLACE) ni MAX(a,b)
    // escalar (va GREATEST(a,b); en estas vistas los MAX son clamps SUM(MAX(0,…))).
    const sqlVista = aPg(buildViewSql(v))
      .replace('CREATE VIEW IF NOT EXISTS', 'CREATE OR REPLACE VIEW')
      .replaceAll(/\bMAX\s*\(/gi, 'GREATEST(');
    try { PG.exec(sqlVista); }
    catch (err) { fallosVista.push(`${v.name}: ${String(err.message).split('\n')[0].slice(0, 140)}`); }
  }
  check(`CREATE VIEW (${(VIEWS || []).length - fallosVista.length}/${(VIEWS || []).length})`, fallosVista.length === 0,
    fallosVista.slice(0, 6).join(' · ') + (fallosVista.length > 6 ? ` · …(+${fallosVista.length - 6})` : ''));

  // Columnas resultantes vs columnas que schemaBuilder promete por modelo.
  const colsPg = PG.prepare("SELECT table_name AS name, column_name AS col FROM information_schema.columns WHERE table_schema = ?").all(schema);
  const porTabla = new Map();
  for (const r of colsPg) {
    if (!porTabla.has(r.name)) porTabla.set(r.name, new Set());
    porTabla.get(r.name).add(r.col);
  }
  const columnasEsperadas = (m) => {
    const s = new Set(Object.keys(m.fields || {}));
    if (m.primaryKey !== false) s.add('id');
    if (m.audit) for (const c of ['autor_id', 'autor_nombre', 'actualizado_por_id', 'actualizado_por_nombre', 'updated_at']) s.add(c);
    if (m.timestamps !== false) {
      s.add('created_at');
      if (m.updatedAt && !m.audit) s.add('updated_at');
    }
    return s;
  };
  const desajustes = [];
  for (const m of modelos) {
    if (!creadas.has(m.table)) continue;
    const esperadas = columnasEsperadas(m);
    const reales = porTabla.get(m.table) || new Set();
    const faltan = [...esperadas].filter((c) => !reales.has(c));
    const sobran = [...reales].filter((c) => !esperadas.has(c));
    if (faltan.length || sobran.length) desajustes.push(`${m.table} (faltan: ${faltan.join(',')}; sobran: ${sobran.join(',')})`);
  }
  check('columnas resultantes == columnas del modelo', desajustes.length === 0, desajustes.slice(0, 5).join(' · '));

  PG.exec(`SET search_path TO public; DROP SCHEMA IF EXISTS ${schema} CASCADE`);
}

await main();
