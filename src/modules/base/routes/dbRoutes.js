import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getCurrentDbName, getDbPath, getConnection } from '../../../db.js';
import { ENV } from '../../../config/env.js';
import { exportarDumpPg } from '../../../db/pgDump.js';
import * as authSvc from '../services/authService.js';
import * as dbMgrSvc from '../services/dbManagerService.js';
import { defaultDemoSandboxService } from '../services/demoSandboxService.js';
import { checkRateLimit } from '../../../middlewares/security.js';
import { json, cookieFlags, createRouter } from '../../../routes/http.js';

function isMasterUnlocked(req, bodyKey = '') {
  const headerKey = req.headers['x-db-master-key'] || '';
  if (dbMgrSvc.verifyMasterKey(bodyKey || headerKey)) return true;
  const cookies = authSvc.parseCookies(req);
  if (!cookies.calc_db_mgr) return false;
  const val = authSvc.unsignValue(cookies.calc_db_mgr);
  return Boolean(val && Number(val) > Date.now());
}

function requireMaster(req, res, bodyKey = '') {
  if (isMasterUnlocked(req, bodyKey)) return true;
  json(res, 403, { error: 'Se requiere clave maestra' });
  return false;
}

const router = createRouter();

router
  .get('/api/databases/current', ({ req }) => ({ current: getCurrentDbName(), unlocked: isMasterUnlocked(req), driver: ENV.DB_DRIVER }))
  .post('/api/databases/unlock', ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'db-unlock', { max: 10, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    if (!dbMgrSvc.verifyMasterKey(body.master_key)) { json(res, 403, { error: 'Clave maestra incorrecta' }); return; }
    const signedMgr = authSvc.signValue(String(Date.now() + 3600 * 1000));
    res.setHeader('Set-Cookie', `calc_db_mgr=${encodeURIComponent(signedMgr)}; ${cookieFlags(3600, req)}`);
    return { ok: true, current: getCurrentDbName(), databases: dbMgrSvc.listDatabases() };
  }, { status: 200 })
  .get('/api/databases', ({ req, res }) => {
    if (!requireMaster(req, res)) return;
    return { current: getCurrentDbName(), driver: ENV.DB_DRIVER, databases: dbMgrSvc.listDatabases() };
  })
  .post('/api/databases/duplicate', ({ req, res, body }) => {
    if (!requireMaster(req, res, body.master_key)) return;
    return dbMgrSvc.duplicateDatabase(body.source, body.target);
  })
  .post('/api/databases/select', ({ req, res, body }) => {
    if (!requireMaster(req, res, body.master_key)) return;
    const target = String(body.name || '').trim();
    if (!dbMgrSvc.databaseExists(target)) { json(res, 404, { error: `La base "${target}" no existe` }); return; }
    const signedDb = authSvc.signValue(target);
    res.setHeader('Set-Cookie', [
      `calc_db=${encodeURIComponent(signedDb)}; ${cookieFlags(2592000, req)}`,
      `calc_sid=; ${cookieFlags(0, req)}`,
    ]);
    return { ok: true, current: target };
  }, { status: 200 })
  .post('/api/databases', ({ req, res, body }) => {
    if (!requireMaster(req, res, body.master_key)) return;
    return dbMgrSvc.createDatabase(body.name);
  })
  .get('/api/databases/:name/backup', ({ req, res, params }) => {
    if (!requireMaster(req, res)) return;
    if (!dbMgrSvc.databaseExists(params.name)) { json(res, 404, { error: 'Base no encontrada' }); return; }
    const stamp = new Date().toISOString().slice(0, 10);
    if (ENV.DB_DRIVER === 'pg') {
      // PG: descarga el dump SQL (restaurable con psql/pg_restore en un Postgres local).
      const tmpDump = path.join(os.tmpdir(), `vgn-dl-${params.name}-${Date.now()}.sql`);
      try {
        exportarDumpPg(params.name, tmpDump);
      } catch (err) {
        return json(res, 500, { error: `No se pudo generar el dump: ${err.message}` });
      }
      res.writeHead(200, {
        'Content-Type': 'application/sql',
        'Content-Disposition': `attachment; filename="${params.name}-backup-${stamp}.sql"`,
      });
      const stream = fs.createReadStream(tmpDump);
      stream.on('close', () => { try { fs.rmSync(tmpDump, { force: true }); } catch { /* ignore */ } });
      stream.pipe(res);
      return;
    }
    const dbPath = getDbPath(params.name);
    try { getConnection(params.name).exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* ignore */ }
    res.writeHead(200, {
      'Content-Type': 'application/x-sqlite3',
      'Content-Disposition': `attachment; filename="${params.name}-backup-${stamp}.sqlite"`,
    });
    fs.createReadStream(dbPath).pipe(res);
  })
  .del('/api/databases/:name', ({ req, res, params }) => {
    if (!requireMaster(req, res)) return;
    return dbMgrSvc.deleteDatabase(params.name);
  })
  .post('/api/demo/start', ({ req, res, body }) => {
    const rl = checkRateLimit(req, 'demo-start', { max: 15, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
    const cookies = authSvc.parseCookies(req);
    const existingDb = cookies.calc_db ? authSvc.unsignValue(cookies.calc_db) : '';
    const result = defaultDemoSandboxService.startDemoSession({ existingDb, reset: Boolean(body?.reset) });
    const signedDb = authSvc.signValue(result.dbName);
    const setCookies = [`calc_db=${encodeURIComponent(signedDb)}; ${cookieFlags(result.ttlHours * 3600, req)}`];
    if (!result.reused || body?.reset) setCookies.push(`calc_sid=; ${cookieFlags(0, req)}`);
    res.setHeader('Set-Cookie', setCookies);
    return { ok: true, db: result.dbName, reused: result.reused, ttl_hours: result.ttlHours };
  }, { status: 200 });

export const handleDbRoutes = router.handler();
