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

const ctrl = new Int32Array(workerData.ctrlSab);
const buf = new Uint8Array(workerData.bufSab);
const enc = new TextEncoder();
const dec = new TextDecoder();

// El import de `pg` y la conexión van dentro del try: si el arranque falla
// (p. ej. falta el paquete), el error se reporta por el buffer compartido
// (ctrl=3) porque el hilo principal está bloqueado en Atomics.wait y nunca
// recibiría el evento 'error' del worker a tiempo.
let client;
try {
  const pg = (await import('pg')).default;
  // Los IDENTITY bigint vuelven como number (los ids de la app entran en 2^53):
  // sin esto, cada id llegaría como string y rompería comparaciones estrictas.
  pg.types.setTypeParser(20, (v) => Number(v));
  // Track F: parsers estables para tipos nativos PG sin romper el contrato JS:
  // date (1082) como 'YYYY-MM-DD' sin corrimiento TZ, numeric (1700) como number
  // y json/jsonb (114/3802) como texto JSON para los JSON.parse existentes.
  pg.types.setTypeParser(1082, (v) => v);
  pg.types.setTypeParser(1700, (v) => Number(v));
  pg.types.setTypeParser(114, (v) => v);
  pg.types.setTypeParser(3802, (v) => v);
  client = new pg.Client({ connectionString: workerData.connectionString, connectionTimeoutMillis: 15_000 });
  await client.connect();
  if (workerData.searchPathSchema) {
    await client.query(`SET search_path TO "${workerData.searchPathSchema}", public`);
  }
} catch (err) {
  const bytes = enc.encode(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  buf.set(bytes);
  Atomics.store(ctrl, 1, bytes.byteLength);
  Atomics.store(ctrl, 0, 3);
  Atomics.notify(ctrl, 0);
  throw err;
}

const MAX_PREPARADAS = 500;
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
      if (nombre) {
        // LRU: mover al final del Map.
        cachePreparadas.delete(sql);
        cachePreparadas.set(sql, nombre);
      } else {
        if (cachePreparadas.size >= MAX_PREPARADAS) {
          const viejoSql = cachePreparadas.keys().next().value;
          const viejoNombre = cachePreparadas.get(viejoSql);
          cachePreparadas.delete(viejoSql);
          try { await client.query(`DEALLOCATE "${viejoNombre}"`); } catch { /* ya desalojado */ }
        }
        nombre = `pgstmt_${++contadorStmts}`;
        cachePreparadas.set(sql, nombre);
      }
      consulta = { name: nombre, text: sql, values: params };
    }
    let res;
    try {
      res = await client.query(consulta);
    } catch (errConsulta) {
      // Un ALTER TABLE posterior a la preparación invalida el plan cacheado
      // ("cached plan must not change result type", típico de SELECT *):
      // desalojar el statement y reintentar una vez sin nombre.
      const esPlanCacheado = /cached plan must not change result type/i.test(String(errConsulta?.message || ''));
      if (!esPlanCacheado || typeof consulta !== 'object' || !consulta?.name) throw errConsulta;
      cachePreparadas.delete(sql);
      try { await client.query(`DEALLOCATE "${consulta.name}"`); } catch { /* ya desalojado */ }
      res = await client.query({ text: sql, values: params });
    }
    // DDL (ALTER/CREATE/DROP…): los planes nombrados sobre tablas afectadas
    // quedan inválidos; desalojarlos solo si había sentencias cacheadas (en
    // migraciones masivas con cientos de ALTERs evita roundtrips inútiles).
    if (cachePreparadas.size > 0 && /^\s*(ALTER|CREATE|DROP|TRUNCATE)\b/i.test(String(sql))) {
      cachePreparadas.clear();
      try { await client.query('DEALLOCATE ALL'); } catch { /* best effort */ }
    }
    const ultimo = Array.isArray(res) ? res[res.length - 1] : res;
    responder({ rows: ultimo.rows || [], rowCount: ultimo.rowCount ?? 0 });
  } catch (err) {
    responder({ error: err instanceof Error ? err.message : String(err), code: err?.code || null });
  }
}
