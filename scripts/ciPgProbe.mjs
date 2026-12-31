#!/usr/bin/env node
/**
 * Probe de conectividad PG para CI: aisla en qué capa se cuelga la conexión
 * desde el runner (TCP crudo -> cliente pg -> nuestra fachada con worker).
 * Cada etapa imprime su tiempo; la primera que no responda queda a la vista.
 * Uso: DATABASE_URL=postgres://ci:ci@127.0.0.1:5432/postgres node scripts/ciPgProbe.mjs
 */
import net from 'node:net';
import pg from 'pg';
import { PgConnection } from '../src/db/pgFacade.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('probe: falta DATABASE_URL');
  process.exit(2);
}
const u = new URL(url);
const host = u.hostname || '127.0.0.1';
const port = Number(u.port || 5432);
const t0 = Date.now();
const paso = (msg) => console.log(`[probe +${Date.now() - t0}ms] ${msg}`);

async function probeTcp() {
  await new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('TCP timeout 10s')); }, 10_000);
    sock.once('connect', () => { clearTimeout(timer); paso(`TCP ${host}:${port} OK`); sock.end(); resolve(); });
    sock.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

async function probePgCrudo() {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
  await client.connect();
  paso('pg.Client connect OK');
  const r = await client.query('SELECT 1 AS ok');
  paso(`pg.Client SELECT 1 OK (${JSON.stringify(r.rows[0])})`);
  await client.end();
}

function probeFachada() {
  paso('creando PgConnection (worker)...');
  const conn = new PgConnection(url);
  paso('PgConnection listo (worker conectado)');
  const fila = conn.prepare('SELECT 1 AS ok').get();
  paso(`PgConnection SELECT 1 OK (${JSON.stringify(fila)})`);
  conn.close();
}

try {
  paso(`inicio probe -> ${host}:${port}`);
  await probeTcp();
  await probePgCrudo();
  probeFachada();
  paso('probe completo OK');
  process.exit(0);
} catch (err) {
  console.error(`[probe +${Date.now() - t0}ms] FALLÓ: ${err?.message || err}`);
  process.exit(1);
}
