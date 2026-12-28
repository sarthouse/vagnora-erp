import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENV, isAllowedHost } from './src/config/env.js';
import { DB_DIR, resolveRequestDatabase, runWithDatabase, closeAllConnections } from './src/db.js';
import { parseCookies, unsignValue, signValue } from './src/modules/base/services/authService.js';
import { cookieFlags } from './src/routes/http.js';
import { applySecurityHeaders, getClientIp } from './src/middlewares/security.js';
import { handleApi, json } from './src/routes/api.js';
import { UPLOADS_IMAGES_DIR } from './src/modules/base/services/uploadService.js';
import { UPLOADS_MENSAJES_DIR } from './src/modules/mensajes/services/conversacionesService.js';
import { createLogger } from './src/core/logger.js';
import { startDemoCleanupWorker } from './src/modules/base/services/demoSandboxService.js';
import { startExportWorker } from './src/modules/comercial/services/exportJobService.js';
import { startDispatchWorker, stopDispatchWorker } from './src/modules/base/services/dispatchWorkerService.js';
import { startTurnServer, stopTurnServer } from './src/modules/mensajes/services/turnServerService.js';
import { iniciarPurgaCacheHostinger } from './src/modules/base/services/hostingerCacheService.js';
import { capturarFotoDisponibilidadHoy } from './src/modules/inventario/services/stockProyeccionHelper.js';
import { registerMailBindings } from './src/modules/base/services/mailBindingsService.js';
import { purgarLogsAntiguos } from './src/core/logger.js';

const log = createLogger('SERVER');
const httpLog = createLogger('HTTP');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = ENV.PORT;

fs.mkdirSync(DB_DIR, { recursive: true });

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function escHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function enviarPaginaError(res, status, titulo, mensaje, ruta) {
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${status} · Vagnora ERP</title>
<style>
  body { margin:0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background:#eef1f5; color:#1c2b3a; display:flex; align-items:center; justify-content:center; min-height:100vh; }
  .card { background:#fff; border:1px solid #d8e0e8; border-radius:10px; padding:40px 44px; text-align:center; max-width:520px; margin:16px; box-shadow:0 10px 30px rgba(15,31,42,.10); }
  .code { font-size:13px; font-weight:700; letter-spacing:.14em; color:#8a97a5; }
  h1 { font-size:26px; margin:10px 0 8px; }
  p { color:#52616e; line-height:1.5; margin:0 0 10px; }
  .ruta { font-size:13px; color:#8a97a5; word-break:break-all; }
  a.btn { display:inline-block; margin-top:18px; background:#175c8a; color:#fff; text-decoration:none; padding:10px 20px; border-radius:6px; font-weight:600; }
  a.btn:hover { background:#124a70; }
</style>
</head>
<body>
  <main class="card">
    <div class="code">${escHtml(status)}</div>
    <h1>${escHtml(titulo)}</h1>
    <p>${escHtml(mensaje)}</p>
    <p class="ruta">Ruta solicitada: <code>${escHtml(ruta || '')}</code></p>
    <a class="btn" href="/">Volver al inicio</a>
  </main>
</body>
</html>`;
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

const server = http.createServer(async (req, res) => {
  try {
    applySecurityHeaders(res, req);
    if (!isAllowedHost(req.headers.host)) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Host no permitido');
    }

    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;

    if (pathname === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, service: 'vagnora-erp' }));
    }

    if (pathname.startsWith('/api/')) {
      const start = process.hrtime.bigint();
      const cookies = parseCookies(req);
      const cookieDb = cookies.calc_db ? unsignValue(cookies.calc_db) : null;
      // Selección de base por parámetro ?db= (links de recupero): si es válida, manda sobre la cookie.
      const paramDb = url.searchParams.get('db');
      const paramDbOk = Boolean(paramDb && resolveRequestDatabase(paramDb) === paramDb);
      const selectedDb = paramDbOk ? paramDb : resolveRequestDatabase(cookieDb);
      if (paramDbOk) {
        res.setHeader('Set-Cookie', `calc_db=${encodeURIComponent(signValue(paramDb))}; ${cookieFlags(2592000, req)}`);
      }
      const ip = getClientIp(req);
      res.on('finish', () => {
        const ms = Number((Number(process.hrtime.bigint() - start) / 1e6).toFixed(1));
        const meta = { method: req.method, path: pathname, status: res.statusCode, ms, ip, db: selectedDb || undefined };
        if (res.statusCode >= 500) httpLog.error(`${req.method} ${pathname}`, meta);
        else if (res.statusCode >= 400) httpLog.warn(`${req.method} ${pathname}`, meta);
        else httpLog.info(`${req.method} ${pathname}`, meta);
      });
      return await runWithDatabase(selectedDb, () => handleApi(req, res, pathname));
    }

    if ((pathname.startsWith('/uploads/imagenes/') || pathname.startsWith('/uploads/mensajes/')) && (req.method === 'GET' || req.method === 'HEAD')) {
      const esMensajes = pathname.startsWith('/uploads/mensajes/');
      const uploadsDir = esMensajes ? UPLOADS_MENSAJES_DIR : UPLOADS_IMAGES_DIR;
      const rel = pathname.slice(esMensajes ? '/uploads/mensajes/'.length : '/uploads/imagenes/'.length);
      if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\')) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      const imgPath = path.join(uploadsDir, rel);
      const resolvedDir = path.resolve(uploadsDir) + path.sep;
      if (!path.resolve(imgPath).startsWith(resolvedDir)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      if (!fs.existsSync(imgPath) || !fs.statSync(imgPath).isFile()) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const imgExt = path.extname(imgPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[imgExt] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400',
        ...(esMensajes ? { 'Content-Disposition': `attachment; filename="${path.basename(imgPath)}"` } : {}),
      });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(imgPath).pipe(res);
    }

    let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const extRuta = path.extname(pathname).toLowerCase();
      const esRutaConversacion = pathname.startsWith('/mensajes/');
      if (extRuta && !esRutaConversacion) {
        if (extRuta === '.html') {
          return enviarPaginaError(res, 404, 'Página no encontrada', 'La página solicitada no existe.', pathname);
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }

    const ext = path.extname(filePath);
    if (filePath.endsWith('index.html')) {
      const html = fs.readFileSync(filePath, 'utf8');
      const proto = req.headers['x-forwarded-proto'] || (ENV.COOKIE_SECURE ? 'https' : 'http');
      const base = `${proto}://${req.headers.host || 'localhost'}`;
      const esFirma = /^\/firmar\/[\w-]+/.test(pathname);
      const ogTitle = esFirma ? 'Documento para firmar' : 'Vagnora ERP';
      const ogDesc = esFirma
        ? 'Ingresá para revisar y firmar el documento de forma segura.'
        : 'ERP con MRP, MES, contabilidad y facturación ARCA para PyMEs argentinas.';
      const ogTags = [
        '<meta property="og:type" content="website" />',
        '<meta property="og:site_name" content="Vagnora ERP" />',
        `<meta property="og:title" content="${ogTitle}" />`,
        `<meta property="og:description" content="${ogDesc}" />`,
        `<meta property="og:url" content="${base}${pathname}" />`,
        `<meta property="og:image" content="${base}/og-image.png" />`,
        '<meta property="og:image:alt" content="Vagnora ERP — El ERP completo para tu PyME, de la primera venta al balance." />',
        '<meta property="og:image:width" content="1200" />',
        '<meta property="og:image:height" content="630" />',
        '<meta name="twitter:card" content="summary_large_image" />',
        `<meta name="twitter:title" content="${ogTitle}" />`,
        `<meta name="twitter:description" content="${ogDesc}" />`,
        `<meta name="twitter:image" content="${base}/og-image.png" />`,
      ].join('\n  ');
      const statIndex = fs.statSync(filePath);
      const etagIndex = `W/"${statIndex.size}-${Math.trunc(statIndex.mtimeMs)}"`;
      if (req.headers['if-none-match'] === etagIndex) {
        res.writeHead(304, { ETag: etagIndex, 'Cache-Control': 'no-cache' });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: etagIndex });
      return res.end(html.replace('</head>', `${ogTags}\n</head>`));
    }
    const statArchivo = fs.statSync(filePath);
    const etag = `W/"${statArchivo.size}-${Math.trunc(statArchivo.mtimeMs)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ETag: etag,
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    log.error('Error no manejado en request HTTP', err, { method: req.method, url: req.url, ip: getClientIp(req) });
    if (!res.headersSent) {
      const rutaCatch = String(req.url || '').split('?')[0];
      if (rutaCatch.startsWith('/api/')) {
        json(res, 500, { error: 'Error interno del servidor' });
      } else {
        enviarPaginaError(res, 500, 'Algo salió mal', 'Ocurrió un error inesperado en el servidor. El detalle quedó registrado para revisarlo.', rutaCatch);
      }
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.listen(PORT, ENV.HOST || undefined, () => {
  log.info(`Servidor corriendo en http://localhost:${PORT}`, {
    logLevel: ENV.LOG_LEVEL,
    logToFile: ENV.LOG_TO_FILE,
    logDir: ENV.LOG_TO_FILE ? ENV.LOG_DIR : undefined,
  });
  // Correo por evento (§4 Fase A): listeners de bindings (fuera de
  // domainEvents para cortar el ciclo mailService -> portal -> bindings).
  registerMailBindings();
  purgarLogsAntiguos();
  // exportJobService mantiene su worker propio por ahora (fuera de la unificación §4.1).
  startExportWorker();
  startDispatchWorker();
  startTurnServer();
  // Cada deploy reinicia el proceso: purgar la caché del hosting acá
  // garantiza que el CDN sirva la versión nueva sin pasos manuales.
  iniciarPurgaCacheHostinger();
  // Foto diaria de disponibilidad para la velocidad des-censurada del pronóstico.
  try { capturarFotoDisponibilidadHoy(); } catch { /* sin foto hoy: el pronóstico cae al promedio */ }
  startDemoCleanupWorker();
});

function shutdown(signal) {
  log.info(`[${signal}] Cerrando servidor y conexiones SQLite...`);
  stopTurnServer();
  stopDispatchWorker();
  server.close(() => {
    closeAllConnections();
    process.exit(0);
  });
  setTimeout(() => {
    closeAllConnections();
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  log.error('Unhandled Promise Rejection', reason instanceof Error ? reason : new Error(String(reason)));
});
process.on('uncaughtException', (err) => {
  log.error('Uncaught Exception', err);
  closeAllConnections();
  process.exit(1);
});
