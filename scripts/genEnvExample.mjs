// Regenera .env.example desde ENV_TEMPLATE_FIELDS (src/config/env.js), la
// unica fuente de verdad de variables del servidor: descripcion, default y
// seccion. Uso: node scripts/genEnvExample.mjs
process.env.NODE_ENV = 'test'; // importar env.js no debe escribir el .env real

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ENV_TEMPLATE_FIELDS } = await import('../src/config/env.js');

const porClave = new Map(ENV_TEMPLATE_FIELDS.map(([clave, descripcion, defecto]) => [clave, { descripcion, defecto }]));

const SECCIONES = [
  ['Servidor', ['PORT', 'HOST', 'ALLOWED_HOSTS', 'NODE_ENV', 'COOKIE_SECURE', 'TRUST_PROXY']],
  ['Secretos', ['SECRET_TOKEN', 'DB_MASTER_KEY']],
  ['Base de datos / instancias', ['DEFAULT_DB', 'DB_DIR', 'BACKUP_DIR', 'INSTALLED_APPS']],
  ['Worker de despacho', ['DISPATCH_INTERVAL_MS', 'DISPATCH_WORKER']],
  ['Demo aislada por visitante', ['DEMO_MODE', 'DEMO_TTL_HOURS', 'DEMO_MAX_INSTANCES']],
  ['Logs', ['LOG_LEVEL', 'LOG_CONSOLE', 'LOG_TO_FILE', 'LOG_DIR', 'LOG_RETENTION_DAYS']],
  ['Correo entrante por webhook (bandeja mínima)', ['MAIL_WEBHOOK_SECRET']],
  ['Llamadas de Conversaciones: servidor TURN propio (opcional)', ['TURN_URLS', 'TURN_USERNAME', 'TURN_CREDENTIAL', 'TURN_ENABLED', 'TURN_BINARY', 'TURN_PORT', 'TURN_EXTERNAL_IP', 'TURN_MIN_PORT', 'TURN_MAX_PORT']],
];

const notasIntegraciones = [
  'Integraciones: dónde se cargan las credenciales (sin valores acá)',
  'AFIP/ARCA: certificados y entorno, en Configuración → Facturación Electrónica',
  '  (clave privada cifrada en DB). Sin certificado, la emisión fiscal responde',
  '  error legible y se venden tickets X pendientes.',
  'Correo Argentino / Andreani (logística): Configuración → Logística, proveedor',
  '  por proveedor, cifradas (enc:v1:). Sin contrato activo, el tracking cae al',
  '  link público de seguimiento (Fase 0) y los adaptadores responden',
  '  «Requiere contrato comercial activo».',
  'Slack: webhook + signing secret en Configuración → Slack (cifrados). Sin',
  '  configurar, los avisos quedan en la cola sin enviar y sin romper nada.',
  'S3 compatible (backups): Configuración → Backups (claves cifradas). Sin',
  '  configurar, el backup local sigue funcionando.',
  'Brevo / SendGrid (inbound de correo): solo el secreto de webhook de arriba;',
  '  el parseo lo hace el proveedor, no necesitas sus API keys en el servidor.',
];

const lineas = [
  '# Vagnora ERP — variables de entorno del servidor (copiar a .env y completar).',
  '# Generado por scripts/genEnvExample.mjs desde ENV_TEMPLATE_FIELDS (src/config/env.js):',
  '# para cambiar una descripcion o default, edita env.js y regenera.',
  '# Nunca pongas credenciales reales de terceros en este archivo: las',
  '# integraciones (AFIP, correo, canales, Slack, S3, logística) guardan sus',
  '# credenciales cifradas en la base (cryptoVault, formato enc:v1:) y se',
  '# cargan desde Configuración. Sin credenciales, cada integración degrada',
  '# con un mensaje claro y la app arranca igual.',
  '#',
  '# Ninguna variable es estrictamente obligatoria para arrancar: todo tiene',
  '# default en env.js y SECRET_TOKEN se autogenera y persiste si esta vacio.',
  '# Las que importan en produccion: COOKIE_SECURE=true detras de HTTPS y',
  '# ALLOWED_HOSTS con tu dominio si es publico.',
  '',
];

const cubiertas = new Set();
for (const [titulo, claves] of SECCIONES) {
  lineas.push(`# --- ${titulo} ---`);
  for (const clave of claves) {
    const campo = porClave.get(clave);
    if (!campo) throw new Error(`genEnvExample: campo de plantilla no encontrado: ${clave}`);
    cubiertas.add(clave);
    lineas.push(`# ${campo.descripcion}`, `${clave}=${campo.defecto}`);
  }
  lineas.push('');
}

const sinSeccion = ENV_TEMPLATE_FIELDS.map(([clave]) => clave).filter((c) => !cubiertas.has(c));
if (sinSeccion.length) {
  lineas.push('# --- Otras ---');
  for (const clave of sinSeccion) {
    const campo = porClave.get(clave);
    lineas.push(`# ${campo.descripcion}`, `${clave}=${campo.defecto}`);
  }
  lineas.push('');
}

lineas.push('# --- Integraciones: dónde se cargan las credenciales (sin valores acá) ---');
for (const nota of notasIntegraciones) lineas.push(`# ${nota}`);
lineas.push('');

const destino = path.join(raiz, '.env.example');
fs.writeFileSync(destino, `${lineas.join('\n')}\n`);
console.log(`.env.example regenerado con ${ENV_TEMPLATE_FIELDS.length} variables.`);
