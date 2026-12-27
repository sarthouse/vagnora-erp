/**
 * Regenera las capturas de docs/assets/manual/*.png contra una instancia
 * demo local (sin dependencias nuevas: CDP sobre Chromium/Edge headless).
 *
 * Uso:
 *   1) node scripts/demoSetup.mjs
 *   2) DEFAULT_DB=demo PORT=3100 npm start        (en otra terminal)
 *   3) node scripts/capturasManual.mjs [flujo-caja conversaciones planificacion]
 *
 * Variables: BASE_URL (default http://127.0.0.1:3100), CHROME_PATH (ruta al
 * ejecutable; si falta, se busca en %LOCALAPPDATA%/ms-playwright y en las
 * rutas estándar de Chrome/Edge).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3100').replace(/\/$/, '');
const SALIDA_DIR = path.join(process.cwd(), 'docs', 'assets', 'manual');
const ESPERA_MS = Number(process.env.CAPTURA_ESPERA_MS || 3500);

const CAPTURAS = {
  'flujo-caja': { ruta: '/tesoreria/flujo-caja', archivo: 'flujo-caja.png' },
  conversaciones: { ruta: '/mensajes', archivo: 'conversaciones.png' },
  planificacion: { ruta: '/contabilidad/planificacion', archivo: 'contabilidad-planificacion.png' },
  tesoreria: { ruta: '/tesoreria/cuentas', archivo: 'tesoreria.png' },
  woocommerce: { ruta: '/woo', archivo: 'woocommerce.png' },
  contabilidad: { ruta: '/contabilidad', archivo: 'contabilidad.png' },
  legal: { ruta: '/legal', archivo: 'legal.png' },
  'pedidos-venta': { ruta: '/pedidos-venta', archivo: 'pedidos-venta.png' },
  'conteo-ciclico': { ruta: '/inventario/conteos-ciclicos', archivo: 'conteo-ciclico.png' },
  dashboard: { ruta: '/', archivo: 'dashboard.png' },
  ventas: { ruta: '/ventas', archivo: 'ventas.png' },
  pos: { ruta: '/pos', archivo: 'pos.png' },
  proyectos: { ruta: '/proyectos', archivo: 'proyectos.png' },
  compras: { ruta: '/compras', archivo: 'compras.png' },
  productos: { ruta: '/productos', archivo: 'productos.png' },
  contactos: { ruta: '/contactos', archivo: 'contactos.png' },
  configuracion: { ruta: '/configuracion', archivo: 'configuracion.png' },
  'mi-portal': { ruta: '/mi-portal', archivo: 'mi-portal.png' },
  mercadolibre: { ruta: '/mercadolibre', archivo: 'mercadolibre.png' },
  mercadopago: { ruta: '/mercadopago', archivo: 'mercadopago.png' },
  nomina: { ruta: '/contabilidad/nomina', archivo: 'nomina.png' },
  empleados: { ruta: '/rrhh/empleados', archivo: 'empleados.png' },
  fichaje: { ruta: '/fichaje', archivo: 'fichaje.png' },
  ordenes: { ruta: '/ordenes', archivo: 'ordenes.png' },
  operaciones: { ruta: '/operaciones-stock', archivo: 'operaciones.png' },
  existencias: { ruta: '/inventario', archivo: 'existencias.png' },
  correo: { ruta: '/configuracion/correo', archivo: 'correo.png' },
  balance: { ruta: '/contabilidad/balance', archivo: 'balance.png' },
  prestamos: { ruta: '/tesoreria/prestamos', archivo: 'prestamos.png' },
};

function buscarChromium() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidatos = [
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.ProgramFiles || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.ProgramFiles || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  const pwRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  try {
    const dirs = fs.readdirSync(pwRoot)
      .filter((d) => /^chromium/.test(d))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const d of dirs) {
      candidatos.push(path.join(pwRoot, d, 'chrome-win64', 'chrome.exe'));
      candidatos.push(path.join(pwRoot, d, 'chrome-win', 'chrome.exe'));
      candidatos.push(path.join(pwRoot, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'));
      candidatos.push(path.join(pwRoot, d, 'chrome-win', 'headless_shell.exe'));
    }
  } catch { /* sin Playwright local */ }
  return candidatos.find((c) => c && fs.existsSync(c)) || null;
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function esperarHttp(url, intentos = 40) {
  for (let i = 0; i < intentos; i += 1) {
    try {
      const res = await fetch(url);
      if (res) return true;
    } catch { /* todavía no */ }
    await dormir(500);
  }
  return false;
}

async function loginDemo() {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  const setCookie = res.headers.getSetCookie?.() || (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  const par = String(setCookie[0] || '').split(';')[0];
  const idx = par.indexOf('=');
  if (!res.ok || idx < 0) throw new Error(`Login demo falló (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return { nombre: par.slice(0, idx), valor: par.slice(idx + 1) };
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pendientes = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pendientes.has(msg.id)) {
        const { resolve, reject } = this.pendientes.get(msg.id);
        this.pendientes.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result || {});
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pendientes.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function main() {
  const pedidos = process.argv.slice(2);
  const nombres = pedidos.length ? pedidos : Object.keys(CAPTURAS);
  const elegidas = nombres.map((n) => {
    const c = CAPTURAS[n];
    if (!c) throw new Error(`Captura desconocida: ${n}. Opciones: ${Object.keys(CAPTURAS).join(', ')}`);
    return { nombre: n, ...c };
  });

  if (!(await esperarHttp(`${BASE_URL}/api/auth/me`))) {
    throw new Error(`Sin servidor en ${BASE_URL}. Levantá la demo: node scripts/demoSetup.mjs && DEFAULT_DB=demo npm start`);
  }
  const cookie = await loginDemo();
  console.log(`Login demo OK (${cookie.nombre})`);

  const exe = buscarChromium();
  if (!exe) throw new Error('No se encontró Chromium/Chrome/Edge. Instalá Chrome o definí CHROME_PATH (o corré con Playwright instalado).');
  const esHeadlessShell = /headless[-_]shell/i.test(exe);
  const puerto = 9223;
  const userDataDir = path.join(os.tmpdir(), 'vagnora-capturas');
  const args = [
    ...(esHeadlessShell ? [] : ['--headless=new']),
    `--remote-debugging-port=${puerto}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--disable-gpu',
    '--window-size=1600,1000',
    'about:blank',
  ];
  console.log(`Lanzando ${path.basename(exe)}…`);
  const proc = spawn(exe, args, { stdio: 'ignore' });
  let fallos = 0;
  try {
    if (!(await esperarHttp(`http://127.0.0.1:${puerto}/json/version`, 40))) {
      throw new Error('Chromium no abrió el puerto de debugging.');
    }
    const nuevoRes = await fetch(`http://127.0.0.1:${puerto}/json/new?about:blank`, { method: 'PUT' });
    const target = await nuevoRes.json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new Cdp(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Network.setCookie', { name: cookie.nombre, value: cookie.valor, domain: '127.0.0.1', path: '/' });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

    for (const c of elegidas) {
      const url = `${BASE_URL}${c.ruta}`;
      await cdp.send('Page.navigate', { url });
      await dormir(ESPERA_MS);
      const titulo = await cdp.send('Runtime.evaluate', {
        expression: `({ titulo: document.title, ruta: location.pathname + location.search })`,
        returnByValue: true,
      }).catch(() => null);
      console.log(`- ${c.nombre}: ${titulo?.result?.value?.ruta || c.ruta} (${titulo?.result?.value?.titulo || ''})`);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      const destino = path.join(SALIDA_DIR, c.archivo);
      fs.mkdirSync(SALIDA_DIR, { recursive: true });
      fs.writeFileSync(destino, Buffer.from(shot.data, 'base64'));
      console.log(`  -> docs/assets/manual/${c.archivo}`);
    }
    ws.close();
  } catch (err) {
    fallos += 1;
    console.error('ERROR:', err?.message || err);
  } finally {
    proc.kill();
  }
  if (fallos) process.exit(1);
}

main().catch((err) => {
  console.error('ERROR:', err?.message || err);
  process.exit(1);
});
