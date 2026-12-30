#!/usr/bin/env node
/**
 * Spike Fase 0 (§6 Postgres): benchmark SQLite vs Postgres co-ubicado de la
 * fachada síncrona sobre worker (scripts/pgSpikeWorker.mjs).
 *
 * Siembra los mismos datos en ambos motores, corre las consultas calientes
 * por la misma superficie síncrona que usa la capa repositorio
 * (prepare().get/all/run + exec) y aplica la puerta numérica del roadmap:
 * ninguna consulta caliente degrada más de ~30% contra SQLite.
 *
 * Uso:
 *   DATABASE_URL=postgres://usuario:secreto@127.0.0.1:5432/vagnora_test \
 *     npm run pg:spike
 *   PGUSER=... MINIT... (alternativa: PGHOST/PGUSER/PGPASSWORD/PGDATABASE)
 *   node scripts/pgSpike.mjs --iters=1   (escala las iteraciones; 1 = rápido)
 *
 * Código de salida: 0 = puerta OK, 3 = alguna consulta caliente degrada >30%,
 * 2 = falta configuración de conexión. Las credenciales nunca se imprimen.
 * Las tablas spike_* de Postgres se descartan al terminar.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { convertirPlaceholders } from '../src/db/dialect.js';
import { pathToFileURL } from 'node:url';

const FILAS = 5000;
const BUF_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const PUERTA_DEGRADACION = 0.30;

export function connectionStringPg() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const user = process.env.PGUSER;
  const db = process.env.PGDATABASE;
  if (user && db) {
    const host = process.env.PGHOST || '127.0.0.1';
    const port = process.env.PGPORT || '5432';
    const pass = process.env.PGPASSWORD ? `:${encodeURIComponent(process.env.PGPASSWORD)}@` : '@';
    return `postgres://${encodeURIComponent(user)}${pass}${host}:${port}/${encodeURIComponent(db)}`;
  }
  return null;
}

/** Fachada síncrona mínima: misma superficie que node:sqlite (get/all/run/exec). */
export class PgFacadeSpike {
  constructor(worker) {
    this.ctrl = new Int32Array(worker.ctrlSab);
    this.buf = new Uint8Array(worker.bufSab);
    this.worker = worker;
    this.enc = new TextEncoder();
    this.dec = new TextDecoder();
  }

  esperarLibre() {
    const hasta = Date.now() + TIMEOUT_MS;
    while (Atomics.load(this.ctrl, 0) !== 0) {
      if (Date.now() > hasta) throw new Error('pgSpike: timeout esperando al worker');
      Atomics.wait(this.ctrl, 0, Atomics.load(this.ctrl, 0), 100);
    }
  }

  llamar(sql, params = []) {
    this.esperarLibre();
    const bytes = this.enc.encode(JSON.stringify({ sql, params }));
    if (bytes.byteLength > this.buf.byteLength) throw new Error('pgSpike: pedido supera el buffer');
    this.buf.set(bytes);
    Atomics.store(this.ctrl, 1, bytes.byteLength);
    Atomics.store(this.ctrl, 0, 1);
    Atomics.notify(this.ctrl, 0);
    const hasta = Date.now() + TIMEOUT_MS;
    while (Atomics.load(this.ctrl, 0) === 1) {
      if (Date.now() > hasta) throw new Error(`pgSpike: timeout ejecutando: ${sql.slice(0, 80)}`);
      Atomics.wait(this.ctrl, 0, 1, 250);
    }
    const estado = Atomics.load(this.ctrl, 0);
    if (estado !== 2 && estado !== 3) throw new Error(`pgSpike: respuesta inesperada del worker (estado ${estado})`);
    const salida = JSON.parse(this.dec.decode(this.buf.subarray(0, Atomics.load(this.ctrl, 1))));
    Atomics.store(this.ctrl, 2, 1); // acuse: la respuesta ya fue consumida
    Atomics.notify(this.ctrl, 2);
    if (estado === 3 || salida.error) throw new Error(`pgSpike: ${salida.error || 'error desconocido'} · SQL: ${sql.slice(0, 120)}`);
    return salida;
  }

  prepare(sql) {
    const sqlPg = convertirPlaceholders(sql, 'pg');
    return {
      all: (...params) => this.llamar(sqlPg, params).rows,
      get: (...params) => this.llamar(sqlPg, params).rows[0],
      run: (...params) => {
        const r = this.llamar(sqlPg, params);
        return { changes: r.rowCount, lastInsertRowid: r.rows[0]?.id != null ? Number(r.rows[0].id) : null };
      },
    };
  }

  exec(sql) {
    this.llamar(sql, []);
  }
}

export function crearWorker(connectionString) {
  const ctrlSab = new SharedArrayBuffer(16);
  // -1 = arrancando: sin esto, el 0 inicial del SAB se confunde con «libre»
  // y el primer pedido se pierde antes de que el worker conecte.
  Atomics.store(new Int32Array(ctrlSab), 0, -1);
  const bufSab = new SharedArrayBuffer(BUF_BYTES);
  const worker = new Worker(new URL('./pgSpikeWorker.mjs', import.meta.url), {
    workerData: { ctrlSab, bufSab, connectionString },
  });
  worker.on('exit', (code) => { if (code !== 0 && !worker._terminando) console.error(`pgSpikeWorker terminó con código ${code}`); });
  const facade = new PgFacadeSpike({ ctrlSab, bufSab });
  facade.esperarLibre();
  return { worker, facade };
}

function sembrarSqlite() {
  const tmp = path.join(os.tmpdir(), `vagnora-pgspike-${process.pid}.sqlite`);
  const db = new DatabaseSync(tmp);
  db.exec(`
    CREATE TABLE spike_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL, nombre TEXT NOT NULL,
      categoria TEXT NOT NULL, precio REAL NOT NULL, cantidad INTEGER NOT NULL
    );
    CREATE TABLE spike_ventas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL, item_id INTEGER NOT NULL, total REAL NOT NULL
    );
  `);
  const ins = db.prepare('INSERT INTO spike_items (empresa_id, nombre, categoria, precio, cantidad) VALUES (?, ?, ?, ?, ?)');
  const filas = [];
  for (let i = 1; i <= FILAS; i++) {
    filas.push([1 + (i % 3), `Item ${i}`, `CAT-${i % 10}`, Math.round(((i * 37) % 1000) + i / 100) / 10, 1 + (i % 7)]);
  }
  db.exec('BEGIN');
  try {
    for (const f of filas) ins.run(...f);
    const insV = db.prepare('INSERT INTO spike_ventas (empresa_id, item_id, total) VALUES (?, ?, ?)');
    for (let i = 1; i <= 2000; i++) insV.run(1 + (i % 3), 1 + (i % FILAS), Math.round(i * 1.37 * 100) / 100);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { db, tmp };
}

function sembrarPg(facade) {
  facade.exec(`
    DROP TABLE IF EXISTS spike_ventas;
    DROP TABLE IF EXISTS spike_items;
    CREATE TABLE spike_items (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      empresa_id integer NOT NULL, nombre text NOT NULL,
      categoria text NOT NULL, precio double precision NOT NULL, cantidad integer NOT NULL
    );
    CREATE TABLE spike_ventas (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      empresa_id integer NOT NULL, item_id bigint NOT NULL, total double precision NOT NULL
    );
    INSERT INTO spike_items (empresa_id, nombre, categoria, precio, cantidad)
      SELECT 1 + (g % 3), 'Item ' || g, 'CAT-' || (g % 10),
             round((((g * 37) % 1000) + g / 100.0) / 10, 2), 1 + (g % 7)
      FROM generate_series(1, ${FILAS}) AS g;
    INSERT INTO spike_ventas (empresa_id, item_id, total)
      SELECT 1 + (g % 3), 1 + (g % ${FILAS}), round(g * 1.37, 2)
      FROM generate_series(1, 2000) AS g;
  `);
}

function mediana(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}
function p95(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] ?? 0;
}

function casos() {
  return [
    {
      id: 'get-por-id', caliente: true, iters: 300,
      fn: (d, i) => d.prepare('SELECT id, nombre, precio FROM spike_items WHERE id = ?').get(1 + (i % FILAS)),
    },
    {
      id: 'listado-paginado-50', caliente: true, iters: 300,
      fn: (d, i) => d.prepare('SELECT id, nombre, categoria, precio FROM spike_items WHERE empresa_id = ? ORDER BY id LIMIT 50 OFFSET ?').all(1 + (i % 3), (i % 20) * 50),
    },
    {
      id: 'suma-por-empresa', caliente: true, iters: 300,
      fn: (d, i) => d.prepare('SELECT empresa_id, count(*) AS n, sum(precio * cantidad) AS total FROM spike_items GROUP BY empresa_id').all(),
    },
    {
      id: 'agrupado-categoria', caliente: true, iters: 300,
      fn: (d, i) => d.prepare('SELECT categoria, count(*) AS n, sum(precio) AS total FROM spike_items WHERE empresa_id = ? GROUP BY categoria ORDER BY categoria').all(1 + (i % 3)),
    },
    {
      id: 'busqueda-like', caliente: true, iters: 300,
      fn: (d, i) => d.prepare("SELECT id, nombre FROM spike_items WHERE nombre LIKE ? ORDER BY id LIMIT 50").all(`%${123 + (i % 50)}%`),
    },
    {
      id: 'n+1-100-gets', caliente: true, iters: 30,
      fn: (d, i) => { const s = d.prepare('SELECT id, nombre, precio FROM spike_items WHERE id = ?'); for (let k = 0; k < 100; k++) s.get(1 + ((i * 100 + k) % FILAS)); },
    },
    {
      id: 'insert-returning', caliente: false, iters: 300,
      fn: (d, i) => d.prepare('INSERT INTO spike_items (empresa_id, nombre, categoria, precio, cantidad) VALUES (?, ?, ?, ?, ?) RETURNING id').get(1, `Spike ${i}`, 'CAT-X', 9.99, 1),
    },
    {
      id: 'txn-insertx10-update', caliente: false, iters: 100,
      fn: (d, i) => {
        d.exec('BEGIN');
        try {
          const ins = d.prepare('INSERT INTO spike_ventas (empresa_id, item_id, total) VALUES (?, ?, ?) RETURNING id');
          let ultimo = null;
          for (let k = 0; k < 10; k++) ultimo = ins.get(1, 1 + (i % FILAS), 10 + k);
          d.prepare('UPDATE spike_items SET cantidad = cantidad + 1 WHERE id = ?').run(1 + (i % FILAS));
          d.exec('COMMIT');
          return ultimo;
        } catch (err) { d.exec('ROLLBACK'); throw err; }
      },
    },
  ];
}

function medir(db, caso, escala) {
  const total = Math.max(5, Math.round(caso.iters * escala));
  for (let i = 0; i < Math.min(20, total); i++) caso.fn(db, i);
  const tiempos = [];
  for (let i = 0; i < total; i++) {
    const t0 = performance.now();
    caso.fn(db, i);
    tiempos.push(performance.now() - t0);
  }
  return { mediana: mediana(tiempos), p95: p95(tiempos) };
}

async function main() {
  const escalaArg = process.argv.find((a) => a.startsWith('--iters='));
  const escala = escalaArg ? Math.max(0.05, Number(escalaArg.slice('--iters='.length)) || 1) : 1;
  const connectionString = connectionStringPg();
  if (!connectionString) {
    console.error('pgSpike: falta DATABASE_URL o PGUSER+PGDATABASE en el entorno (credenciales solo por entorno).');
    process.exit(2);
  }

  const { worker, facade } = crearWorker(connectionString);
  const lite = sembrarSqlite();
  console.log(`§6 spike Fase 0 · ${FILAS} items · worker síncrono (mailbox Atomics) + driver pg contra SQLite en proceso`);
  try {
    sembrarPg(facade);
    const casosRun = casos();
    console.log('\nConsulta'.padEnd(22), 'SQLite med'.padEnd(12), 'PG med'.padEnd(12), 'PG p95'.padEnd(12), 'Δ mediana'.padEnd(12), 'Δ absoluto vs SQLite');
    let puertaOk = true;
    for (const caso of casosRun) {
      const s = medir(lite.db, caso, escala);
      const p = medir(facade, caso, escala);
      const delta = s.mediana > 0 ? ((p.mediana - s.mediana) / s.mediana) * 100 : 0;
      const degrada = caso.caliente && delta > PUERTA_DEGRADACION * 100;
      if (degrada) puertaOk = false;
      console.log(
        caso.id.padEnd(22),
        `${s.mediana.toFixed(3)}ms`.padEnd(12),
        `${p.mediana.toFixed(3)}ms`.padEnd(12),
        `${p.p95.toFixed(3)}ms`.padEnd(12),
        `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%${caso.caliente ? (degrada ? '  ✗ >30%' : '  ✓') : '  (info)'}`.padEnd(12),
        `+${(p.mediana - s.mediana).toFixed(3)}ms/op${caso.caliente ? '' : ' (informativo)'}`,
      );
    }
    console.log(puertaOk
      ? `\nPUERTA FASE 0: OK — ninguna consulta caliente degrada >${PUERTA_DEGRADACION * 100}% con Postgres co-ubicado.`
      : `\nPUERTA FASE 0 (relativa): FALLA — consultas sub-ms degradan >>${PUERTA_DEGRADACION * 100}% contra SQLite en proceso por el piso de roundtrip+mailbox (~0,6 ms/consulta). La lectura útil es el Δ absoluto: presupuesto por pantalla = Σ Δ de sus consultas; los N+1 (100 roundtrips/op) se batchifican antes de la Fase 1.`);
    process.exitCode = puertaOk ? 0 : 3;
  } finally {
    try { facade.exec('DROP TABLE IF EXISTS spike_ventas; DROP TABLE IF EXISTS spike_items;'); } catch { /* el próximo run recrea */ }
    worker._terminando = true;
    worker.terminate();
    lite.db.close();
    fs.rmSync(lite.tmp, { force: true });
  }
}

// Importable (pgEquivalence.mjs reutiliza la fachada sin correr el benchmark).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
