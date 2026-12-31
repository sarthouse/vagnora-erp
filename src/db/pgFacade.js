import { Worker } from 'node:worker_threads';
import { convertirPlaceholders } from './dialect.js';

/**
 * Fachada síncrona de Postgres con la misma superficie prepare/exec histórica
 * (prepare().get/all/run + exec), para que BaseRepository y los ~3.000 call
 * sites no cambien al activar DB_DRIVER=pg (Fase 1, §6). El hilo principal
 * bloquea en Atomics.wait mientras el worker (pgWorker.mjs) ejecuta.
 * - `?` se traduce a `$n` acá (la capa repo ya convierte; esto cubre el SQL
 *   directo de migraciones/servicios y es no-op si ya viene convertido).
 * - run() devuelve { changes, lastInsertRowid } con la misma forma histórica
 *   (changes = rowCount; lastInsertRowid desde RETURNING id cuando viene).
 * - isTransaction refleja BEGIN/COMMIT/ROLLBACK ejecutados, igual que la
 *   propiedad homónima histórica que usa BaseRepository.transaction().
 */
const BUF_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 120_000;

function actualizarTx(sql) {
  const t = String(sql || '').trim().toUpperCase();
  if (/^BEGIN\b/.test(t)) return true;
  if (/^COMMIT\b/.test(t)) return false;
  if (/^ROLLBACK\s+TO\b/.test(t)) return null; // savepoint: sigue en transacción
  if (/^ROLLBACK\b/.test(t)) return false;
  return null;
}

/**
 * Resincroniza las secuencias IDENTITY al máximo id cargado. Necesario tras
 * inserts con id explícito (seeds/migraciones, igual que en SQLite
 * AUTOINCREMENT que sigue al rowid máximo): en PG la secuencia solo avanza
 * con el DEFAULT, así que sin esto el próximo alta choca con el PK.
 */
export function sincronizarSecuenciasPg(conn) {
  const columnas = conn.prepare(
    "SELECT table_name AS tabla, column_name AS columna FROM information_schema.columns WHERE table_schema = current_schema() AND is_identity = 'YES'",
  ).all();
  for (const { tabla, columna } of columnas) {
    const fila = conn.prepare('SELECT COALESCE(MAX(' + columna + '), 0) AS mx FROM ' + tabla).get();
    const max = Number(fila?.mx || 0);
    conn.prepare("SELECT setval(pg_get_serial_sequence(?, ?), ?, ?)").get(tabla, columna, Math.max(max, 1), max > 0);
  }
}

export class PgConnection {
  constructor(connectionString, { searchPathSchema = null, timeoutMs = TIMEOUT_MS } = {}) {
    if (searchPathSchema !== null && !/^[a-zA-Z0-9_]+$/.test(searchPathSchema)) {
      throw new Error(`Schema PG inválido: ${searchPathSchema}`);
    }
    this.timeoutMs = timeoutMs;
    this.searchPathSchema = searchPathSchema;
    this.ctrlSab = new SharedArrayBuffer(16);
    this.bufSab = new SharedArrayBuffer(BUF_BYTES);
    Atomics.store(new Int32Array(this.ctrlSab), 0, -1);
    this.ctrl = new Int32Array(this.ctrlSab);
    this.buf = new Uint8Array(this.bufSab);
    this.enc = new TextEncoder();
    this.dec = new TextDecoder();
    this.enTransaccion = false;
    this.errorWorker = null;
    this._arrancando = true;
    this.worker = new Worker(new URL('./pgWorker.mjs', import.meta.url), {
      workerData: { ctrlSab: this.ctrlSab, bufSab: this.bufSab, connectionString, searchPathSchema },
      // Evita heredar flags del proceso padre (p. ej. --input-type=module en
      // node -e), que hacen morir al worker al instante sin poder reportarlo
      // mientras el hilo principal bloquea en Atomics.wait.
      execArgv: [],
    });
    this.worker.on('error', (err) => { this.errorWorker = err; });
    // Sin ref: el worker no debe impedir que el proceso salga cuando el
    // trabajo terminó (tests/scripts cortos). Durante una llamada el hilo
    // principal está bloqueado en Atomics.wait, así que no hay salida prematura.
    this.worker.unref();
    this.esperarLibre();
    this._arrancando = false;
  }

  get isTransaction() {
    return this.enTransaccion;
  }

  esperarLibre() {
    const hasta = Date.now() + this.timeoutMs;
    // Capturar el valor una sola vez: si se relee para Atomics.wait y el worker
    // pasa a idle (0) entre la condición y el wait, el wait bloquea el timeout
    // completo (nadie notifica: deadlock de ~200 ms por consulta esporádica).
    let valor;
    while ((valor = Atomics.load(this.ctrl, 0)) !== 0) {
      if (this.errorWorker) throw this.errorWorker;
      if (valor === 3 && this._arrancando) {
        // Error de arranque reportado por el worker vía buffer (su evento
        // 'error' no puede entregarse mientras bloqueamos en Atomics.wait).
        // Fuera del arranque, el 3 es la respuesta de error de la consulta
        // anterior ya consumida: la conexión está ocupada hasta que el worker
        // vuelva a idle (0), no es un error de arranque y se espera como busy.
        let mensaje = 'error de arranque del worker PG';
        try { mensaje = JSON.parse(this.dec.decode(this.buf.subarray(0, Atomics.load(this.ctrl, 1)))).error || mensaje; } catch { /* ignore */ }
        throw new Error(`Postgres: ${mensaje}`);
      }
      if (Date.now() > hasta) throw new Error('Postgres: timeout esperando al worker de conexión (revisá DATABASE_URL/PG* y que el servidor esté arriba)');
      Atomics.wait(this.ctrl, 0, valor, 200);
    }
  }

  llamar(sql, params = []) {
    this.esperarLibre();
    const bytes = this.enc.encode(JSON.stringify({ sql, params }));
    if (bytes.byteLength > this.buf.byteLength) throw new Error('Postgres: pedido supera el buffer de la fachada');
    this.buf.set(bytes);
    Atomics.store(this.ctrl, 1, bytes.byteLength);
    Atomics.store(this.ctrl, 0, 1);
    Atomics.notify(this.ctrl, 0);
    const hasta = Date.now() + this.timeoutMs;
    while (Atomics.load(this.ctrl, 0) === 1) {
      if (this.errorWorker) throw this.errorWorker;
      if (Date.now() > hasta) throw new Error(`Postgres: timeout ejecutando consulta: ${String(sql).slice(0, 80)}`);
      Atomics.wait(this.ctrl, 0, 1, 250);
    }
    const estado = Atomics.load(this.ctrl, 0);
    if (estado !== 2 && estado !== 3) throw new Error(`Postgres: respuesta inesperada del worker (estado ${estado})`);
    const salida = JSON.parse(this.dec.decode(this.buf.subarray(0, Atomics.load(this.ctrl, 1))));
    Atomics.store(this.ctrl, 2, 1);
    Atomics.notify(this.ctrl, 2);
    if (estado === 3 || salida.error) {
      let mensaje = salida.error || 'error desconocido de Postgres';
      // 23505 unique_violation: el texto PG ("duplicate key…"/"llave duplicada…")
      // no contiene "UNIQUE" y la capa histórica lo detecta por mensaje.
      if (salida.code === '23505' && !mensaje.includes('UNIQUE')) mensaje += ' (UNIQUE constraint)';
      const err = new Error(mensaje);
      if (salida.code) err.code = salida.code;
      err.sql = String(sql).slice(0, 300);
      throw err;
    }
    return salida;
  }

  prepare(sql) {
    const sqlPg = convertirPlaceholders(String(sql), 'pg');
    const self = this;
    return {
      all(...params) { return self.llamar(sqlPg, params).rows; },
      get(...params) { return self.llamar(sqlPg, params).rows[0]; },
      run(...params) {
        const r = self.llamar(sqlPg, params);
        const idPrimero = r.rows[0]?.id;
        return { changes: r.rowCount, lastInsertRowid: idPrimero != null ? Number(idPrimero) : null };
      },
    };
  }

  exec(sql) {
    // BEGIN IMMEDIATE es sintaxis SQLite (adquiere lock de escritura ya):
    // en Postgres el BEGIN simple es el equivalente en la conexión serializada.
    const normalizado = String(sql).replace(/^\s*BEGIN\s+IMMEDIATE\b/i, 'BEGIN');
    const r = this.llamar(normalizado, []);
    const tx = actualizarTx(normalizado);
    if (tx !== null) this.enTransaccion = tx;
    return r;
  }

  close() {
    try { this.worker.terminate(); } catch { /* ignore */ }
  }
}
