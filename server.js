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
import { createLogger } from './src/core/logger.js';
import { startWooPollingWorker } from './src/modules/woocommerce/services/wooService.js';
import { startMeliPollingWorker } from './src/modules/mercadolibre/services/meliService.js';
import { startDemoCleanupWorker } from './src/modules/base/services/demoSandboxService.js';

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

const server = http.createServer(async (req, res) => {
  try {
    applySecurityHeaders(res);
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
        res.setHeader('Set-Cookie', `calc_db=${encodeURIComponent(signValue(paramDb))}; ${cookieFlags(2592000)}`);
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

    if (pathname.startsWith('/uploads/imagenes/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const rel = pathname.slice('/uploads/imagenes/'.length);
      if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\')) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      const imgPath = path.join(UPLOADS_IMAGES_DIR, rel);
      const resolvedDir = path.resolve(UPLOADS_IMAGES_DIR) + path.sep;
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
        `<meta property="og:image" content="${base}/og-image.png" />`,
        '<meta property="og:image:width" content="1200" />',
        '<meta property="og:image:height" content="630" />',
        '<meta name="twitter:card" content="summary_large_image" />',
        `<meta name="twitter:title" content="${ogTitle}" />`,
        `<meta name="twitter:description" content="${ogDesc}" />`,
        `<meta name="twitter:image" content="${base}/og-image.png" />`,
      ].join('\n  ');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html.replace('</head>', `${ogTags}\n</head>`));
    }
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    log.error('Error no manejado en request HTTP', err, { method: req.method, url: req.url, ip: getClientIp(req) });
    if (!res.headersSent) {
      json(res, 500, { error: err.message || 'Error interno del servidor' });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.listen(PORT, () => {
  log.info(`Servidor corriendo en http://localhost:${PORT}`, {
    logLevel: ENV.LOG_LEVEL,
    logToFile: ENV.LOG_TO_FILE,
    logDir: ENV.LOG_TO_FILE ? ENV.LOG_DIR : undefined,
  });
  startWooPollingWorker();
  startMeliPollingWorker();
  startDemoCleanupWorker();
});

function shutdown(signal) {
  log.info(`[${signal}] Cerrando servidor y conexiones SQLite...`);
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
