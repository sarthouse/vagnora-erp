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

export const ENV_TEMPLATE_FIELDS = [
  ['PORT', 'Puerto donde escucha la app (detrás de reverse proxy puede quedar interno)', '3000'],
  ['HOST', 'Interfaz de escucha: vacío = todas; 127.0.0.1 detrás de un proxy en la misma máquina', ''],
  ['ALLOWED_HOSTS', 'Hosts públicos permitidos separados por coma (o * solo en desarrollo); los locales, LAN y *.ts.net se aceptan siempre', 'localhost,127.0.0.1'],
  ['DB_MASTER_KEY', 'Clave maestra para administrar las bases de datos (gestión de instancias)', ''],
  ['DEFAULT_DB', 'Base por defecto (nombre logico de la instancia)', 'database'],
  ['DB_DIR', 'Directorio de trabajo (backups, XML de AFIP y rutas legadas) (relativo a la raíz del repo)', './db'],
  ['DB_SLOW_QUERY_MS', 'Umbral en ms para registrar una consulta lenta de la capa repositorio (0 = registrar todas)', '200'],
  ['NODE_ENV', 'production en despliegue real (baja el ruido de log)', 'production'],
  ['COOKIE_SECURE', 'true = cookie Secure siempre; false = Secure solo cuando el request llega por HTTPS (directo o detrás de proxy con TRUST_PROXY), sin Secure en HTTP plano', 'false'],
  ['TRUST_PROXY', 'true solo si hay un reverse proxy de confianza delante (Nginx/Caddy/Cloudflare Tunnel/tailscale serve) que fija X-Forwarded-For y X-Forwarded-Proto; habilita la cookie Secure automática por HTTPS', 'false'],
  ['DEMO_MODE', 'Modo demo aislado por visitante (clona la plantilla demo en PG)', 'false'],
  ['DEMO_TTL_HOURS', 'Vigencia de cada demo aislada, en horas', '2'],
  ['DEMO_MAX_INSTANCES', 'Máximo de demos aisladas simultáneas', '50'],
  ['LOG_LEVEL', 'Nivel de log: info, warn, error o debug', 'info'],
  ['LOG_DIR', 'Carpeta de logs (relativa a la raíz del repo)', 'logs/'],
  ['UPLOADS_DIR', 'Directorio de archivos subidos (relativo a la raíz del repo o absoluto); en despliegues que reemplazan la carpeta de la app, apuntarlo fuera de ella', ''],
  ['LOG_RETENTION_DAYS', 'Días de retención de archivos de log (purga al arrancar)', '30'],
  ['BACKUP_DIR', 'Directorio de backups locales (vacío = DB_DIR/backups)', ''],
  ['VAGNORA_SKIP_BACKUP_GATE', 'Gate de respaldo pre-migracion: 1 = fuerza el arranque sin drill verificado (solo emergencia transitoria)', ''],
  ['VAGNORA_BACKUP_GATE_DIAS', 'Ventana en dias del drill verificado que exige el gate de respaldo (vacio = 35)', ''],
  ['MAIL_WEBHOOK_SECRET', 'Secreto compartido para la ingesta de correo entrante por webhook (vacío = deshabilitado)', ''],
  ['ALLOW_REGISTRATION', 'true habilita el registro público de cuentas pendientes (/api/auth/register); vacío = cerrado salvo demo o primera instalación', ''],
  ['HOSTINGER_API_TOKEN', 'Token personal de la API de Hostinger (vacío = no se purga la caché del hosting al arrancar)', ''],
  ['HOSTINGER_USERNAME', 'Usuario de la cuenta de hosting de Hostinger, ej. u123456789 (solo si HOSTINGER_API_TOKEN está cargado)', ''],
  ['HOSTINGER_DOMAIN', 'Dominio del sitio en Hostinger a purgar al arrancar tras cada deploy (solo si HOSTINGER_API_TOKEN está cargado)', ''],
  ['SECRET_TOKEN', 'Secreto persistente de la app: cifra credenciales en reposo y firma sesiones/cookies. Si está vacío, el servidor genera uno y lo guarda en .env con permisos 0600. Nunca lo compartas entre entornos.', ''],
  ['DISPATCH_INTERVAL_MS', 'Intervalo del worker de despacho compartido, en milisegundos (vacío = 60000)', ''],
  ['DISPATCH_WORKER', 'off apaga el worker de despacho compartido (vacío = activo)', ''],
  ['TURN_URLS', 'Servidores TURN para llamadas de Conversaciones, separados por coma (ej. turn:turn.tuempresa.com:3478?transport=udp). Vacío = solo STUN público.', ''],
  ['TURN_USERNAME', 'Usuario del servidor TURN propio (opcional)', ''],
  ['TURN_CREDENTIAL', 'Credencial del servidor TURN propio (opcional)', ''],
  ['TURN_ENABLED', 'off apaga el servidor TURN propio que el servidor levanta al arrancar (vacio = activo si el binario coturn esta instalado)', ''],
  ['TURN_EXTERNAL_IP', 'IP publica que el TURN anuncia en sus candidatas relay (necesaria detras de NAT)', ''],
];

function asegurarBloqueEnvComentado() {
  const isTestRun = Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test';
  if (isTestRun) return;
  try {
    const contenido = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
    const faltantes = ENV_TEMPLATE_FIELDS.filter(([key]) => !new RegExp(`^#?${key}=`, 'm').test(contenido));
    if (!faltantes.length) return;
    const bloque = ['',
      '# --- Configuración del servidor (descomentá lo que necesites; el resto usa estos defaults) ---',
      ...faltantes.flatMap(([key, descripcion, defecto]) => [`# ${descripcion}`, `#${key}=${defecto}`]),
      '',
    ].join('\n');
    const prefix = contenido && !contenido.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(ENV_PATH, `${prefix}${bloque}`, { encoding: 'utf8', mode: 0o600 });
  } catch {
    console.warn('[ENV] No se pudo completar el .env con la plantilla comentada.');
  }
}

asegurarBloqueEnvComentado();

export const ENV = {
  PORT: Number(process.env.PORT) || 3000,
  HOST: String(process.env.HOST || '').trim(),
  ALLOWED_HOSTS: String(process.env.ALLOWED_HOSTS || 'localhost,127.0.0.1')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean),
  SECRET_TOKEN: resolvedSecret,
  DB_MASTER_KEY: process.env.DB_MASTER_KEY || '',
  DEFAULT_DB: (process.env.DEFAULT_DB || 'database').replace(/[^a-zA-Z0-9_-]/g, '') || 'database',
  DB_DIR: process.env.DB_DIR ? path.resolve(ROOT_DIR, process.env.DB_DIR) : '',
  DB_SLOW_QUERY_MS: (() => { const n = Number(process.env.DB_SLOW_QUERY_MS); return Number.isFinite(n) && n >= 0 ? n : 200; })(),
  // PostgreSQL es el único motor (default histórico invertido): DB_DRIVER=sqlite ya no existe.
  DB_DRIVER: (() => {
    const v = String(process.env.DB_DRIVER || '').trim().toLowerCase();
    if (v === 'sqlite') throw new Error('SQLite fue removido del runtime: configurá DB_DRIVER=pg con DATABASE_URL (PostgreSQL).');
    return 'pg';
  })(),
  // Fase 1 PG (§6): credenciales solo por entorno. DATABASE_URL es la base
  // servidor (host/puerto/usuario/clave); cada base de la app se llama
  // PG_DB_PREFIX + nombre (una base por cliente, como el archivo .sqlite).
  DATABASE_URL: String(process.env.DATABASE_URL || '').trim(),
  PG_DB_PREFIX: String(process.env.PG_DB_PREFIX || 'vagnora_').trim(),
  // Modo de instancias PG: 'database' (default, una base por cliente) o 'schema'
  // (una base física con un schema por cliente; para Supabase y administrados
  // que no permiten CREATE DATABASE).
  PG_DB_MODE: String(process.env.PG_DB_MODE || '').trim().toLowerCase() === 'schema' ? 'schema' : 'database',
  PG_MAINTENANCE_DB: String(process.env.PG_MAINTENANCE_DB || 'postgres').trim() || 'postgres',
  IS_TEST: Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test',
  NODE_ENV: String(process.env.NODE_ENV || '').trim().toLowerCase(),
  COOKIE_SECURE: String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true',
  TRUST_PROXY: String(process.env.TRUST_PROXY || '').toLowerCase() === 'true',
  DEMO_MODE: String(process.env.DEMO_MODE || '').toLowerCase() === 'true',
  DEMO_TTL_HOURS: Math.max(1, Number(process.env.DEMO_TTL_HOURS) || 2),
  DEMO_MAX_INSTANCES: Math.max(5, Number(process.env.DEMO_MAX_INSTANCES) || 50),
  LOG_LEVEL: String(process.env.LOG_LEVEL || 'info').trim().toLowerCase(),
  LOG_CONSOLE: String(process.env.LOG_CONSOLE || 'true').toLowerCase() !== 'false',
  LOG_TO_FILE: String(process.env.LOG_TO_FILE || 'true').toLowerCase() !== 'false',
  LOG_DIR: process.env.LOG_DIR ? path.resolve(ROOT_DIR, process.env.LOG_DIR) : path.join(ROOT_DIR, 'logs'),
  UPLOADS_DIR: process.env.UPLOADS_DIR ? path.resolve(ROOT_DIR, process.env.UPLOADS_DIR) : '',
  LOG_RETENTION_DAYS: Math.max(1, Number(process.env.LOG_RETENTION_DAYS) || 30),
  BACKUP_DIR: process.env.BACKUP_DIR ? path.resolve(ROOT_DIR, process.env.BACKUP_DIR) : '',
  MAIL_WEBHOOK_SECRET: String(process.env.MAIL_WEBHOOK_SECRET || '').trim(),
  ALLOW_REGISTRATION: String(process.env.ALLOW_REGISTRATION || '').toLowerCase() === 'true',
  HOSTINGER_API_TOKEN: String(process.env.HOSTINGER_API_TOKEN || '').trim(),
  HOSTINGER_USERNAME: String(process.env.HOSTINGER_USERNAME || '').trim(),
  HOSTINGER_DOMAIN: String(process.env.HOSTINGER_DOMAIN || '').trim(),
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
// Con TRUST_PROXY el proxy termina TLS y la cookie sale Secure sola en los
// requests HTTPS: la advertencia queda para el caso sin proxy confiable.
if (externalHosts.length && !ENV.COOKIE_SECURE && !ENV.TRUST_PROXY) {
  console.warn(`[ENV][ADVERTENCIA] ALLOWED_HOSTS incluye hosts externos (${externalHosts.join(', ')}) sin COOKIE_SECURE=true. Usá HTTPS + reverse proxy y activá COOKIE_SECURE=true.`);
}

export function isAllowedHost(hostHeader) {
  if (ENV.ALLOWED_HOSTS.includes('*')) return true;
  if (!hostHeader) return false;
  // Locales, LAN y Tailscale (*.ts.net, 100.64.0.0/10) se aceptan siempre:
  // son nombres que solo resuelven adentro de la red/tailnet propia. Los
  // hosts públicos siguen necesitando estar listados en ALLOWED_HOSTS.
  if (isLocalOrPrivateHost(hostHeader)) return true;
  const hostOnly = String(hostHeader).split(':')[0].trim().toLowerCase();
  return ENV.ALLOWED_HOSTS.includes(hostOnly) || ENV.ALLOWED_HOSTS.includes(String(hostHeader).trim().toLowerCase());
}
