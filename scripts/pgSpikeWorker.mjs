/**
 * Spike Fase 0 (§6 Postgres): worker dueño de la conexión `pg`.
 *
 * Protocolo mailbox síncrono sobre SharedArrayBuffer:
 *  - ctrl[0]: 0 = libre (worker esperando trabajo), 1 = pedido, 2 = respuesta, 3 = error
 *  - ctrl[1]: largo en bytes del payload JSON en el buffer compartido
 * El hilo principal bloquea con Atomics.wait; el worker ejecuta la consulta
 * asíncrona con `pg` y deposita el resultado. Al ser el único dueño de la
 * conexión, las transacciones mantienen afinidad de sesión sin reentrancia:
 * un BEGIN abierto retiene al worker hasta su COMMIT/ROLLBACK.
 *
 * Recibe por workerData: { ctrlSab, bufSab, connectionString }.
 * Payload: { sql, params } · Respuesta: { rows, rowCount } | { error }
 */
import { parentPort, workerData } from 'node:worker_threads';
import pg from 'pg';

const ctrl = new Int32Array(workerData.ctrlSab);
const buf = new Uint8Array(workerData.bufSab);
const enc = new TextEncoder();
const dec = new TextDecoder();

const client = new pg.Client({ connectionString: workerData.connectionString });
await client.connect();

const cachePreparadas = new Map();
let contadorStmts = 0;

function leerPedido() {
  const largo = Atomics.load(ctrl, 1);
  return JSON.parse(dec.decode(buf.subarray(0, largo)));
}

function responder(resultado) {
  const bytes = enc.encode(JSON.stringify(resultado));
  if (bytes.byteLength > buf.byteLength) {
    throw new Error(`Respuesta de ${bytes.byteLength} bytes supera el buffer del spike (${buf.byteLength})`);
  }
  buf.set(bytes);
  Atomics.store(ctrl, 1, bytes.byteLength);
  Atomics.store(ctrl, 0, resultado.error ? 3 : 2);
  Atomics.notify(ctrl, 0);
  // Espera el acuse de consumo (ctrl[2]): sin esto, el worker vuelve a
  // «libre» y sobrescribe el estado antes de que el principal lea.
  while (Atomics.load(ctrl, 2) === 0) {
    Atomics.wait(ctrl, 2, 0);
  }
  Atomics.store(ctrl, 2, 0);
}

for (;;) {
  Atomics.store(ctrl, 0, 0);
  Atomics.notify(ctrl, 0);
  while (Atomics.load(ctrl, 0) === 0) {
    Atomics.wait(ctrl, 0, 0);
  }
  try {
    const { sql, params } = leerPedido();
    // Caché de sentencias preparadas por texto SQL: la app repite las mismas
    // formas con distintos parámetros; el parse por consulta es overhead puro.
    let consulta = sql;
    if (params && params.length) {
      let nombre = cachePreparadas.get(sql);
      if (!nombre) {
        nombre = `spike_stmt_${++contadorStmts}`;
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

parentPort?.close();
