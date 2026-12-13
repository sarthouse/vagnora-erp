import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..', '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

function loadDotEnv() {
  if (!fs.existsSync(ENV_PATH)) return;
  const lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function ensurePersistentSecret() {
  if (process.env.SECRET_TOKEN) return process.env.SECRET_TOKEN;
  const generated = crypto.randomBytes(32).toString('hex');
  const isTestRun = Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test';
  if (!isTestRun) {
    try {
      const prefix = fs.existsSync(ENV_PATH) && !fs.readFileSync(ENV_PATH, 'utf8').endsWith('\n') ? '\n' : '';
      fs.appendFileSync(ENV_PATH, `${prefix}SECRET_TOKEN=${generated}\n`, { encoding: 'utf8', mode: 0o600 });
      process.env.SECRET_TOKEN = generated;
      console.log('[ENV] SECRET_TOKEN generado y guardado en .env para persistir sesiones y cifrado.');
      return generated;
    } catch {
      console.warn('[ENV] No se pudo escribir SECRET_TOKEN en .env; usando secreto efímero en memoria.');
    }
  }
  return generated;
}

const resolvedSecret = ensurePersistentSecret();

export const ENV = {
  PORT: Number(process.env.PORT) || 3000,
  ALLOWED_HOSTS: String(process.env.ALLOWED_HOSTS || 'localhost,127.0.0.1')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean),
  SECRET_TOKEN: resolvedSecret,
  DB_MASTER_KEY: process.env.DB_MASTER_KEY || '',
  DEFAULT_DB: (process.env.DEFAULT_DB || 'database').replace(/[^a-zA-Z0-9_-]/g, '') || 'database',
  DB_DIR: process.env.DB_DIR ? path.resolve(ROOT_DIR, process.env.DB_DIR) : '',
  IS_TEST: Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test',
  NODE_ENV: String(process.env.NODE_ENV || '').trim().toLowerCase(),
  COOKIE_SECURE: String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true',
  DEMO_MODE: String(process.env.DEMO_MODE || '').toLowerCase() === 'true',
  DEMO_TTL_HOURS: Math.max(1, Number(process.env.DEMO_TTL_HOURS) || 2),
  DEMO_MAX_INSTANCES: Math.max(5, Number(process.env.DEMO_MAX_INSTANCES) || 50),
  LOG_LEVEL: String(process.env.LOG_LEVEL || 'info').trim().toLowerCase(),
  LOG_CONSOLE: String(process.env.LOG_CONSOLE || 'true').toLowerCase() !== 'false',
  LOG_TO_FILE: String(process.env.LOG_TO_FILE || 'true').toLowerCase() !== 'false',
  LOG_DIR: process.env.LOG_DIR ? path.resolve(ROOT_DIR, process.env.LOG_DIR) : path.join(ROOT_DIR, 'logs'),
};

/**
 * Host local/privado: loopback, LAN, Tailscale (100.64.0.0/10 y *.ts.net) o
 * hostname sin dominio (ej. `antonia`, `glados`). Esos despliegues corren por
 * HTTP dentro de la red/tailnet — COOKIE_SECURE=true rompería la sesión ahí,
 * porque el navegador no envía una cookie `Secure` sobre HTTP. La advertencia
 * de abajo queda solo para hosts públicos o `*`, donde sí hace falta HTTPS.
 */
export function isLocalOrPrivateHost(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const bare = host.includes(':') && (host.match(/:/g) || []).length === 1 ? host.split(':')[0] : host;
  if (!bare || bare === '*') return false;
  if (bare === 'localhost' || bare.endsWith('.localhost')) return true;
  if (bare === '::1') return true;
  if (!bare.includes('.') && !bare.includes(':')) return true;
  if (/\.(local|lan|home|internal|intranet)$/.test(bare)) return true;
  if (bare.endsWith('.ts.net')) return true;
  const ipv4 = bare.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some(octet => octet > 255)) return false;
    const [a, b] = octets;
    return a === 10 || a === 127
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254);
  }
  if (bare.includes(':')) {
    const first = parseInt(bare.split(':')[0] || '0', 16);
    return (first >= 0xfc00 && first <= 0xfdff) || (first >= 0xfe80 && first <= 0xfebf);
  }
  return false;
}

const externalHosts = ENV.ALLOWED_HOSTS.filter(h => !isLocalOrPrivateHost(h));
if (externalHosts.length && !ENV.COOKIE_SECURE) {
  console.warn(`[ENV][ADVERTENCIA] ALLOWED_HOSTS incluye hosts externos (${externalHosts.join(', ')}) sin COOKIE_SECURE=true. Usá HTTPS + reverse proxy y activá COOKIE_SECURE=true.`);
}

export function isAllowedHost(hostHeader) {
  if (ENV.ALLOWED_HOSTS.includes('*')) return true;
  if (!hostHeader) return false;
  const hostOnly = String(hostHeader).split(':')[0].trim().toLowerCase();
  return ENV.ALLOWED_HOSTS.includes(hostOnly) || ENV.ALLOWED_HOSTS.includes(String(hostHeader).trim().toLowerCase());
}
