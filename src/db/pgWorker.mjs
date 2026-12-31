/**
 * Worker dueño de una conexión `pg` (Fase 1, §6): único hilo que habla con
 * Postgres por base. Protocolo mailbox síncrono sobre SharedArrayBuffer:
 *  - ctrl[0]: -1 arrancando, 0 libre, 1 pedido, 2 respuesta, 3 error
 *  - ctrl[1]: largo en bytes del payload JSON · ctrl[2]: acuse de consumo
 * El hilo principal bloquea con Atomics.wait; al ser el único dueño de la
 * conexión, una transacción abierta retiene al worker hasta su COMMIT
 * (afinidad de sesión sin reentrancia). Caché de sentencias preparadas por
 * texto SQL: la app repite las mismas formas con distintos parámetros.
 *
 * workerData: { ctrlSab, bufSab, connectionString }
 * Payload: { sql, params } · Respuesta: { rows, rowCount } | { error }
 */
import { workerData } from 'node:worker_threads';
import pg from 'pg';

// Los IDENTITY bigint vuelven como number (los ids de la app entran en 2^53):
// sin esto, cada id llegaría como string y rompería comparaciones estrictas.
pg.types.setTypeParser(20, (v) => Number(v));

const ctrl = new Int32Array(workerData.ctrlSab);
const buf = new Uint8Array(workerData.bufSab);
const enc = new TextEncoder();
const dec = new TextDecoder();

const client = new pg.Client({ connectionString: workerData.connectionString, connectionTimeoutMillis: 15_000 });
await client.connect();
if (workerData.searchPathSchema) {
  await client.query(`SET search_path TO "${workerData.searchPathSchema}", public`);
}

const cachePreparadas = new Map();
let contadorStmts = 0;

function leerPedido() {
  return JSON.parse(dec.decode(buf.subarray(0, Atomics.load(ctrl, 1))));
}

function responder(resultado) {
  const bytes = enc.encode(JSON.stringify(resultado));
  if (bytes.byteLength > buf.byteLength) {
    throw new Error(`Respuesta PG de ${bytes.byteLength} bytes supera el buffer (${buf.byteLength})`);
  }
  buf.set(bytes);
  Atomics.store(ctrl, 1, bytes.byteLength);
  Atomics.store(ctrl, 0, resultado.error ? 3 : 2);
  Atomics.notify(ctrl, 0);
  while (Atomics.load(ctrl, 2) === 0) Atomics.wait(ctrl, 2, 0);
  Atomics.store(ctrl, 2, 0);
}

for (;;) {
  Atomics.store(ctrl, 0, 0);
  Atomics.notify(ctrl, 0);
  while (Atomics.load(ctrl, 0) === 0) Atomics.wait(ctrl, 0, 0);
  try {
    const { sql, params } = leerPedido();
    let consulta = sql;
    if (params && params.length) {
      let nombre = cachePreparadas.get(sql);
      if (!nombre) {
        nombre = `pgstmt_${++contadorStmts}`;
        cachePreparadas.set(sql, nombre);
      }
      consulta = { name: nombre, text: sql, values: params };
    }
    const res = await client.query(consulta);
    const ultimo = Array.isArray(res) ? res[res.length - 1] : res;
    responder({ rows: ultimo.rows || [], rowCount: ultimo.rowCount ?? 0 });
  } catch (err) {
    responder({ error: err instanceof Error ? err.message : String(err) });
  }
}
