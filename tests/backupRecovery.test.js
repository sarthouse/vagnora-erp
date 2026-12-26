import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { getDbPath, closeConnection } from '../src/db.js';
import { verificarSqliteEnDisco } from '../src/db/restoreCheck.js';
import { listZipEntries } from '../src/core/xlsxEngine.js';
import { DriveBackupService, defaultDriveBackupService } from '../src/modules/base/services/driveBackupService.js';
import { BackupRestoreService, evaluarUmbralesOperativos } from '../src/modules/base/services/backupRestoreService.js';
import { UPLOADS_DIR } from '../src/modules/base/services/metaService.js';
import { handleConfigRoutes } from '../src/modules/base/routes/configRoutes.js';
import * as authSvc from '../src/modules/base/services/authService.js';

function limpiarDestino(nombre) {
  try { closeConnection(nombre); } catch { /* ya cerrada */ }
  for (const sufijo of ['', '-wal', '-shm']) {
    try { fs.rmSync(`${getDbPath(nombre)}${sufijo}`, { force: true }); } catch { /* best effort */ }
  }
  try { fs.rmSync(path.join(UPLOADS_DIR, nombre), { recursive: true, force: true }); } catch { /* best effort */ }
}

test('Recuperación: descargar un registro local y restaurarlo en una base nueva (con uploads), sin pisar destino', async () => {
  await withIsolatedDb(async (dbName) => {
    const dirUploads = path.join(UPLOADS_DIR, dbName);
    fs.mkdirSync(dirUploads, { recursive: true });
    fs.writeFileSync(path.join(dirUploads, 'prueba.txt'), 'contenido demo');

    const svc = new DriveBackupService({
      s3Service: { subirBackupParaRegistro: async (registro) => registro },
    });
    const registro = await svc.generarBackup({ user: { id: 1 }, subirADrive: false });
    assert.equal(registro.estado, 'ok');

    const restoreSvc = new BackupRestoreService({ driveBackupService: svc });
    const descarga = await restoreSvc.descargarRegistro(registro.id);
    assert.equal(descarga.archivo_nombre, registro.archivo_nombre);
    const rutaLocal = path.join(svc._dirDeBackups(dbName), registro.archivo_nombre);
    assert.equal(descarga.buffer.length, fs.statSync(rutaLocal).size, 'la descarga es el ZIP local completo');
    assert.ok(listZipEntries(descarga.buffer).includes(`${dbName}.sqlite`));

    try {
      const res = await restoreSvc.restaurarRegistro(registro.id, { nombreDestino: 'recuperada-demo' });
      assert.equal(res.ok, true);
      assert.equal(res.base_destino, 'recuperada-demo');
      assert.equal(res.uploads_restaurados, 1);
      assert.ok(fs.existsSync(getDbPath('recuperada-demo')), 'la base nueva existe');
      assert.equal(fs.readFileSync(path.join(UPLOADS_DIR, 'recuperada-demo', 'prueba.txt'), 'utf8'), 'contenido demo');
      const verificacion = verificarSqliteEnDisco(getDbPath('recuperada-demo'), ['usuarios']);
      assert.equal(verificacion.integrity, 'ok');
      await assert.rejects(
        restoreSvc.restaurarRegistro(registro.id, { nombreDestino: 'recuperada-demo' }),
        /Ya existe una base/,
        'restaurar sobre un destino existente se rechaza',
      );
    } finally {
      limpiarDestino('recuperada-demo');
    }
  });
});

test('Recuperación: un archivo corrupto no crea la base destino', async () => {
  await withIsolatedDb(async () => {
    const restoreSvc = new BackupRestoreService();
    assert.throws(
      () => restoreSvc.restaurarDesdeBuffer(Buffer.from('esto no es un zip'), { nombreDestino: 'recuperada-rota' }),
      /ZIP|corrupto|integridad/,
    );
    assert.equal(fs.existsSync(getDbPath('recuperada-rota')), false, 'no queda archivo de destino');
    limpiarDestino('recuperada-rota');
  });
});

test('Rutas: GET descargar sirve el ZIP del registro y POST restaurar-archivo crea la base desde el binario', async () => {
  await withIsolatedDb(async (dbName) => {
    // Usuario real: restaurar desde archivo exige re-autenticación (step-up).
    const adminReal = authSvc.setupInitialAdmin({ username: 'bkadmin', nombre: 'BK Admin', password: 'Password123!' });
    const admin = { ...adminReal.user, es_admin: true };
    const { registro } = defaultDriveBackupService.generarBackupLocal({ user: admin });
    assert.equal(registro.estado, 'ok');

    // Descarga por ruta.
    {
      const req = {
        method: 'GET',
        url: `/api/config/backups/${registro.id}/descargar`,
        headers: { host: 'erp.local:3000' },
        socket: { remoteAddress: '127.0.0.1' },
      };
      let statusCode = 200;
      const partes = [];
      const res = {
        writableEnded: false,
        headers: {},
        setHeader(k, v) { this.headers[k] = v; },
        writeHead(code, headers = {}) { statusCode = code; Object.assign(this.headers, headers); },
        end(chunk = '') { if (chunk) partes.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); this.writableEnded = true; },
      };
      const handled = await handleConfigRoutes(req, res, `/api/config/backups/${registro.id}/descargar`, admin);
      assert.equal(handled, true);
      assert.equal(statusCode, 200);
      assert.match(String(res.headers['Content-Disposition'] || ''), new RegExp(registro.archivo_nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      const buffer = Buffer.concat(partes);
      assert.ok(listZipEntries(buffer).includes(`${dbName}.sqlite`), 'el ZIP descargado trae la base');
    }

    // Restauración desde archivo subido (binario).
    try {
      const rutaLocal = path.join(defaultDriveBackupService._dirDeBackups(dbName), registro.archivo_nombre);
      const bufferZip = fs.readFileSync(rutaLocal);
      const req = Readable.from([bufferZip]);
      req.method = 'POST';
      req.url = '/api/config/backups/restaurar-archivo?confirmar=1&nombre_destino=recuperada-archivo&archivo=subido.zip';
      req.headers = { 'x-confirm-password': 'Password123!' };
      req.socket = { remoteAddress: '127.0.0.1' };
      let statusCode = 200;
      let rawBody = '';
      const res = {
        writableEnded: false,
        headers: {},
        setHeader(k, v) { this.headers[k] = v; },
        writeHead(code) { statusCode = code; },
        end(chunk = '') { rawBody += chunk ? String(chunk) : ''; this.writableEnded = true; },
      };
      const handled = await handleConfigRoutes(req, res, '/api/config/backups/restaurar-archivo', admin);
      assert.equal(handled, true);
      assert.equal(statusCode, 200, rawBody);
      const cuerpo = JSON.parse(rawBody);
      assert.equal(cuerpo.base_destino, 'recuperada-archivo');
      assert.ok(fs.existsSync(getDbPath('recuperada-archivo')), 'la base restaurada desde archivo existe');
    } finally {
      limpiarDestino('recuperada-archivo');
    }
  });
});

test('Restore drills §27: ensayo real con evidencia, temporal borrada, objetivo mensual y alertas', async () => {
  await withIsolatedDb(async () => {
    const svc = new BackupRestoreService();

    // Sin respaldo correcto: se asienta fallido, no rompe.
    const sinRespaldo = await svc.ejecutarRestoreDrill({ ahora: new Date(2026, 10, 1, 10, 0) });
    assert.equal(sinRespaldo.ok, false);
    assert.match(sinRespaldo.detalle, /respaldo correcto/);

    const adminReal = authSvc.setupInitialAdmin({ username: 'drilladmin', nombre: 'Drill Admin', password: 'Password123!' });
    const admin = { ...adminReal.user, es_admin: true };
    const { registro } = defaultDriveBackupService.generarBackupLocal({ user: admin });
    assert.equal(registro.estado, 'ok');

    const ahoraOk = new Date(2026, 10, 2, 10, 0);
    const ok = await svc.ejecutarRestoreDrill({ ahora: ahoraOk });
    assert.equal(ok.ok, true, ok.detalle);
    assert.ok(ok.drill_id);
    assert.match(ok.detalle, /Restauró/);
    const destinoDrill = `drill-${ahoraOk.getTime().toString(36)}`;
    assert.equal(fs.existsSync(getDbPath(destinoDrill)), false, 'la base temporal del ensayo se borra');

    const drills = svc.listarRestoreDrills();
    assert.equal(drills[0].resultado, 'ok');
    assert.ok(drills.some((d) => d.resultado === 'fallido'), 'el intento sin respaldo quedó asentado');
    assert.ok(Number(drills[0].duracion_ms) >= 0);

    // Dentro del objetivo mensual no repite; vencido el objetivo vuelve a correr.
    const repetido = await svc.procesarRestoreDrills({ ahora: new Date(2026, 10, 3, 10, 0) });
    assert.equal(repetido.procesados, 0);
    const vencido = await svc.procesarRestoreDrills({ ahora: new Date(2026, 11, 10, 10, 0) });
    assert.equal(vencido.procesados, 1);
    assert.equal(vencido.ok, true);

    // Alertas del estado operativo (puras).
    assert.ok(evaluarUmbralesOperativos({ restoreDrillHorasDesde: null }, {})
      .some((a) => a.codigo === 'sin_restore_drill'));
    const alertas = evaluarUmbralesOperativos({ restoreDrillHorasDesde: 40 * 24, restoreDrillFallido: true }, {});
    assert.ok(alertas.some((a) => a.codigo === 'restore_drill_vencido'));
    assert.ok(alertas.some((a) => a.codigo === 'restore_drill_fallido'));
  });
});
