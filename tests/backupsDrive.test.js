import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { getCurrentDbName } from '../src/db.js';
import { purgarLogsAntiguos } from '../src/core/logger.js';
import { listZipEntries } from '../src/core/xlsxEngine.js';
import { DriveBackupService } from '../src/modules/base/services/driveBackupService.js';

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
    const registro = await svc.generarBackup({ user: admin });
    assert.equal(registro.estado, 'ok');
    assert.equal(registro.destino, 'google_drive');
    assert.equal(registro.drive_file_id, 'drive-file-1');
    const dbName = getCurrentDbName();
    const rutaLocal = path.join(svc._dirDeBackups(dbName), registro.archivo_nombre);
    assert.ok(fs.existsSync(rutaLocal), 'el ZIP local existe');
    const entradas = listZipEntries(fs.readFileSync(rutaLocal));
    assert.ok(entradas.includes(`${dbName}.sqlite`), `el ZIP contiene la base: ${entradas.join(', ')}`);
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
