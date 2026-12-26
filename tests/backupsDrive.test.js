import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { getCurrentDbName } from '../src/db.js';
import { purgarLogsAntiguos } from '../src/core/logger.js';
import { listZipEntries, writeZipBuffer, extraerEntradasZip } from '../src/core/xlsxEngine.js';
import { domainBus } from '../src/core/eventBus.js';
import { DriveBackupService } from '../src/modules/base/services/driveBackupService.js';
import { CalendarFeedService, handlePublicCalendarFeedRoutes } from '../src/modules/proyectos/services/calendarFeedService.js';
import { ProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';

const configRepo = new BaseRepository({ model: MODELS.google_drive_config });
const jsonRes = (data, status = 200) => ({
  ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data),
});

test('Logs: purgarLogsAntiguos borra solo los archivos fuera de la retención', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vagnora-logs-'));
  try {
    fs.writeFileSync(path.join(dir, 'app-2000-01-01.log'), 'viejo');
    fs.writeFileSync(path.join(dir, 'error-2000-01-01.log'), 'viejo');
    const hoy = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(path.join(dir, `app-${hoy}.log`), 'actual');
    fs.writeFileSync(path.join(dir, 'otro.txt'), 'no tocar');

    const borrados = purgarLogsAntiguos({ dias: 30, logDir: dir });
    assert.equal(borrados, 2);
    assert.equal(fs.existsSync(path.join(dir, 'app-2000-01-01.log')), false);
    assert.equal(fs.existsSync(path.join(dir, 'error-2000-01-01.log')), false);
    assert.equal(fs.existsSync(path.join(dir, `app-${hoy}.log`)), true);
    assert.equal(fs.existsSync(path.join(dir, 'otro.txt')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ZIP con deflate: achica, redondea exacto por el lector propio y la variante sin comprimir no cambia', () => {
  const grande = Buffer.alloc(200000, 65);
  const sinComprimir = writeZipBuffer([['a.bin', grande], ['b.txt', 'hola']]);
  const comprimido = writeZipBuffer([['a.bin', grande], ['b.txt', 'hola']], { comprimir: true });
  assert.ok(comprimido.length < sinComprimir.length / 10, `deflate achica (${comprimido.length} vs ${sinComprimir.length})`);
  const entradas = extraerEntradasZip(comprimido);
  assert.ok(entradas.get('a.bin')?.equals(grande), 'la entrada grande deflactada se recupera exacta');
  assert.equal(entradas.get('b.txt')?.toString(), 'hola');
  assert.ok(extraerEntradasZip(sinComprimir).get('a.bin')?.equals(grande), 'sin comprimir sigue exacto');
});

test('Drive Fase 1: OAuth cifrado, refresh, backup ZIP local + subida multipart y fallo que no pierde el local', async () => {
  await withIsolatedDb(async () => {
    const llamadas = [];
    let fallarSubida = false;
    const fetchMock = async (url, opts = {}) => {
      const u = String(url);
      llamadas.push({ url: u, method: opts.method || 'GET', body: opts.body });
      if (u.includes('oauth2.googleapis.com/token')) {
        const body = String(opts.body || '');
        if (body.includes('grant_type=refresh_token')) {
          assert.ok(body.includes('refresh_token=REFRESH-1'), 'el refresh usa el refresh token guardado');
          return jsonRes({ access_token: 'ACCESS-2', expires_in: 3600 });
        }
        return jsonRes({ access_token: 'ACCESS-1', refresh_token: 'REFRESH-1', expires_in: 3600 });
      }
      if (u.includes('/upload/drive/v3/files')) {
        if (fallarSubida) return jsonRes({ error: { message: 'boom de Drive' } }, 500);
        return jsonRes({ id: 'drive-file-1' });
      }
      if (u === 'https://www.googleapis.com/drive/v3/files' && opts.method === 'POST') {
        return jsonRes({ id: 'folder-1' });
      }
      if (u.includes('/drive/v3/files?')) {
        return jsonRes({ files: [{ id: 'drive-file-1', createdTime: '2026-12-20T00:00:00.000Z' }] });
      }
      if (opts.method === 'DELETE') return jsonRes({});
      return jsonRes({}, 404);
    };
    const svc = new DriveBackupService({ fetchFn: fetchMock });
    const admin = { id: 1, es_admin: true };

    // Config: el secreto queda cifrado en BD y enmascarado al leer.
    svc.saveConfig({ client_id: 'CID-TEST', client_secret: 'SECRET-GOOGLE', frecuencia_backup: 'diario', retencion_remota: 14 }, admin);
    const fila = configRepo.query().get();
    assert.ok(fila.client_secret_enc.startsWith('enc:v1:'), 'el secreto se guarda cifrado');
    assert.ok(!fila.client_secret_enc.includes('SECRET-GOOGLE'));
    const publica = svc.getConfig();
    assert.equal(publica.client_secret, '••••••••');
    assert.equal(publica.access_token_enc, undefined);
    assert.equal(publica.conectado, false);

    // OAuth: el intercambio guarda tokens cifrados y activa la conexión.
    const trasOAuth = await svc.exchangeCode('code-de-google', admin);
    assert.equal(trasOAuth.conectado, true);
    const filaTokens = configRepo.query().get();
    assert.ok(filaTokens.access_token_enc.startsWith('enc:v1:'));
    assert.ok(filaTokens.refresh_token_enc.startsWith('enc:v1:'));
    assert.equal(Number(filaTokens.activo), 1);

    // Refresh: con el access vencido, getValidAccessToken renueva una vez.
    configRepo.update(fila.id, { token_expires_at: '2000-01-01T00:00:00.000Z' });
    const token = await svc.getValidAccessToken();
    assert.equal(token, 'ACCESS-2');

    // Backup completo: ZIP local (con la base) + subida a la carpeta creada.
    const eventosOk = [];
    domainBus.on('backup.ok', (p) => eventosOk.push(p));
    const registro = await svc.generarBackup({ user: admin });
    assert.equal(registro.estado, 'ok');
    assert.equal(registro.destino, 'google_drive');
    assert.equal(registro.drive_file_id, 'drive-file-1');
    const dbName = getCurrentDbName();
    const rutaLocal = path.join(svc._dirDeBackups(dbName), registro.archivo_nombre);
    assert.ok(fs.existsSync(rutaLocal), 'el ZIP local existe');
    const entradas = listZipEntries(fs.readFileSync(rutaLocal));
    assert.ok(entradas.includes(`${dbName}.sqlite`), `el ZIP contiene la base: ${entradas.join(', ')}`);
    const extraidas = extraerEntradasZip(fs.readFileSync(rutaLocal));
    assert.ok((extraidas.get(`${dbName}.sqlite`)?.length || 0) > 0, 'la base deflactada se lee con el lector propio (restore)');
    assert.ok(eventosOk.some((p) => p.archivo_nombre === registro.archivo_nombre), 'backup.ok emitido al generar bien');
    domainBus.clear('backup.ok');
    assert.equal(configRepo.query().get().folder_id, 'folder-1', 'carpeta de backups creada y persistida');
    const subida = llamadas.find((l) => l.url.includes('/upload/drive/v3/files'));
    assert.ok(String(subida.body).includes('folder-1'), 'la subida apunta a la carpeta');
    assert.ok(svc.getConfig().ultimo_backup_en, 'ultimo_backup_en actualizado');

    // Programación: con ultimo_backup_en de hoy no vence; forzando la fecha, sí.
    assert.equal((await svc.procesarBackupsProgramados()).procesados, 0);
    configRepo.update(fila.id, { ultimo_backup_en: '2000-01-01T00:00:00.000Z' });
    assert.equal((await svc.procesarBackupsProgramados()).procesados, 1);

    // Fallo de Drive: el backup local se conserva y el error queda registrado.
    fallarSubida = true;
    const registroFallido = await svc.generarBackup({ user: admin });
    assert.equal(registroFallido.estado, 'ok', 'el backup local no se pierde');
    assert.equal(registroFallido.destino, 'local');
    assert.match(registroFallido.error_detalle, /Google Drive: boom de Drive/);
    assert.ok(fs.existsSync(path.join(svc._dirDeBackups(dbName), registroFallido.archivo_nombre)));

    const registros = svc.listRegistros({ limit: 10 });
    assert.ok(registros.length >= 3);
    assert.ok(registros.every((r) => r.archivo_nombre.endsWith('.zip')));
  });
});

test('Feed .ics: token solo hasheado, 200 text/calendar con CRLF y UID, rotación y revocación', async () => {
  await withIsolatedDb(async () => {
    const svc = new CalendarFeedService({ eventoService: new ProyectoEventoService() });
    const creado = svc.createFeed({ nombre: 'Mi agenda' }, {});
    assert.ok(creado.token.length >= 32);
    const fila = new BaseRepository({ model: MODELS.calendar_feeds }).findById(creado.feed.id);
    assert.notEqual(fila.token_hash, creado.token, 'el token en claro nunca se persiste');
    assert.equal(fila.token_hash, crypto.createHash('sha256').update(creado.token).digest('hex'));

    const invocar = async (token) => {
      const headers = {};
      let status = 0; let body = '';
      const res = {
        writableEnded: false,
        setHeader(k, v) { headers[k] = v; },
        writeHead(code) { status = code; },
        end(chunk = '') { body += String(chunk); this.writableEnded = true; },
      };
      const req = {
        method: 'GET', url: `/api/calendario/feed/${token}.ics`, headers: {},
        socket: { remoteAddress: '203.0.113.44' },
      };
      const handled = await handlePublicCalendarFeedRoutes(req, res, `/api/calendario/feed/${token}.ics`);
      return { handled, status, headers, body };
    };

    const ok1 = await invocar(creado.token);
    assert.equal(ok1.handled, true);
    assert.equal(ok1.status, 200);
    assert.match(ok1.headers['Content-Type'], /text\/calendar/);
    assert.ok(ok1.body.includes('BEGIN:VCALENDAR'));
    assert.ok(ok1.body.includes('\r\n'), 'líneas CRLF');
    assert.ok(ok1.body.includes('END:VCALENDAR'));

    const invalido = await invocar('token-que-no-existe');
    assert.equal(invalido.status, 404);

    const rotado = svc.rotateFeed(creado.feed.id, { id: 1 });
    assert.notEqual(rotado.token, creado.token);
    assert.equal((await invocar(creado.token)).status, 404, 'el token anterior deja de servir');
    assert.equal((await invocar(rotado.token)).status, 200);

    svc.revokeFeed(creado.feed.id, { id: 1 });
    assert.equal((await invocar(rotado.token)).status, 404, 'revocado no descarga');
  });
});

test('Backups programados §17: con solo S3 activo manda su frecuencia (semanal no vence a los 3 días, sí a los 8)', async () => {
  await withIsolatedDb(async () => {
    const haceDias = (d) => new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
    let cfgS3 = { activo: 1, frecuencia_backup: 'semanal', ultimo_backup_en: haceDias(3) };
    const s3Stub = {
      _filaConfig: () => cfgS3,
      subirBackupParaRegistro: async (registro) => registro,
    };
    const svc = new DriveBackupService({ s3Service: s3Stub });
    assert.equal((await svc.procesarBackupsProgramados()).procesados, 0, 'con ultimo hace 3 dias y frecuencia semanal no vence');
    cfgS3 = { ...cfgS3, ultimo_backup_en: haceDias(8) };
    assert.equal((await svc.procesarBackupsProgramados()).procesados, 1, 'con ultimo hace 8 dias la semanal vence');
    cfgS3 = { activo: 1, frecuencia_backup: 'manual', ultimo_backup_en: haceDias(30) };
    assert.equal((await svc.procesarBackupsProgramados()).procesados, 0, 'frecuencia manual en S3 nunca vence sola');
  });
});
