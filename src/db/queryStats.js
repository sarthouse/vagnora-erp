import { AsyncLocalStorage } from 'node:async_hooks';
import { createLogger } from '../core/logger.js';
import { ENV } from '../config/env.js';

const log = createLogger('db');

/**
 * Instrumentación mínima de la capa repositorio (§6, Fase 0): conteo por
 * tipo de sentencia, duración máxima/última y registro de consultas lentas.
 * En memoria por proceso; sirve para medir antes del driver pg y no tiene
 * costo cuando el umbral no se supera (solo performance.now()).
 */
const estado = {
  total: 0,
  porTipo: { all: 0, get: 0, run: 0 },
  lentas: 0,
  lentasEn: [],
  maxMs: 0,
  ultimaMs: 0,
  ultimaSql: '',
  desde: null,
  porRuta: new Map(),
};

const contextoAls = new AsyncLocalStorage();

/** Ejecuta fn etiquetando sus consultas con la ruta (ej. `GET /api/ventas/:id`). */
export function conContextoConsulta(clave, fn) {
  const k = String(clave || '').trim();
  if (!k) return fn();
  return contextoAls.run(k, fn);
}

export function contextoConsultaActual() {
  return contextoAls.getStore() || null;
}

export function consultasDeRuta(clave) {
  const cur = estado.porRuta.get(String(clave || ''));
  return cur ? { total: cur.total, lentas: cur.lentas, max_ms: cur.maxMs } : { total: 0, lentas: 0, max_ms: 0 };
}

function lentasUltimaHora(ahora = Date.now()) {
  const desde = ahora - 60 * 60 * 1000;
  estado.lentasEn = estado.lentasEn.filter((t) => t >= desde);
  return estado.lentasEn.length;
}

export function umbralLentaMs() {
  const n = Number(ENV.DB_SLOW_QUERY_MS);
  return Number.isFinite(n) && n >= 0 ? n : 200;
}

function recortarSql(sql) {
  return String(sql || '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

export function registrarConsulta({ sql = '', tipo = 'run', duracionMs = 0 } = {}) {
  const duracion = Math.max(0, Number(duracionMs) || 0);
  if (!estado.desde) estado.desde = new Date().toISOString();
  estado.total += 1;
  if (Object.hasOwn(estado.porTipo, tipo)) estado.porTipo[tipo] += 1;
  estado.ultimaMs = Math.round(duracion * 100) / 100;
  estado.maxMs = Math.max(estado.maxMs, estado.ultimaMs);
  estado.ultimaSql = recortarSql(sql);
  const ruta = contextoConsultaActual();
  if (ruta) {
    const cur = estado.porRuta.get(ruta) || { total: 0, lentas: 0, maxMs: 0 };
    cur.total += 1;
    if (duracion >= umbralLentaMs()) cur.lentas += 1;
    cur.maxMs = Math.max(cur.maxMs, estado.ultimaMs);
    estado.porRuta.set(ruta, cur);
  }
  if (duracion >= umbralLentaMs()) {
    estado.lentas += 1;
    estado.lentasEn.push(Date.now());
    if (estado.lentasEn.length > 500) estado.lentasEn = estado.lentasEn.slice(-500);
    log.warn('Consulta lenta', { sql: estado.ultimaSql, duracion_ms: estado.ultimaMs, tipo });
  }
}

export function obtenerStatsDb() {
  return {
    desde: estado.desde,
    total: estado.total,
    por_tipo: { ...estado.porTipo },
    lentas: estado.lentas,
    lentas_ultima_hora: lentasUltimaHora(),
    max_ms: estado.maxMs,
    ultima_ms: estado.ultimaMs,
    ultima_sql: estado.ultimaSql,
    umbral_lenta_ms: umbralLentaMs(),
    por_ruta: [...estado.porRuta.entries()]
      .map(([ruta, c]) => ({ ruta, total: c.total, lentas: c.lentas, max_ms: c.maxMs }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 20),
  };
}

export function resetStatsDb() {
  estado.total = 0;
  estado.porTipo = { all: 0, get: 0, run: 0 };
  estado.lentas = 0;
  estado.lentasEn = [];
  estado.maxMs = 0;
  estado.ultimaMs = 0;
  estado.ultimaSql = '';
  estado.desde = null;
  estado.porRuta = new Map();
}

function medir(tipo, sql, fn) {
  const inicio = performance.now();
  try {
    return fn();
  } finally {
    registrarConsulta({ sql, tipo, duracionMs: performance.now() - inicio });
  }
}

/** Envuelve el statement de node:sqlite registrando cada ejecución all/get/run. */
export function envolverStatement(stmt, sql = '') {
  if (!stmt || typeof stmt !== 'object') return stmt;
  return {
    all: (...args) => medir('all', sql, () => stmt.all(...args)),
    get: (...args) => medir('get', sql, () => stmt.get(...args)),
    run: (...args) => medir('run', sql, () => stmt.run(...args)),
  };
}
