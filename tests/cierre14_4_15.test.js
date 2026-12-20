import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as posSvc from '../src/modules/pos/services/posService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';
import { puedeVenderSinStock } from '../src/modules/inventario/services/sinStockPolicy.js';
import { writeZipBuffer } from '../src/core/xlsxEngine.js';
import { cifrarBufferBackup } from '../src/core/backupCrypto.js';
import { BackupRestoreService, evaluarUmbralesOperativos } from '../src/modules/base/services/backupRestoreService.js';

const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });

test('§14: precedencia producto > canal > empresa en puedeVenderSinStock', () => {
  const bloqueaGlobal = { pos_bloquear_sin_stock: 1, venta_sin_stock_canales_json: '{}' };
  const permiteGlobal = { pos_bloquear_sin_stock: 0, venta_sin_stock_canales_json: '{}' };
  // Producto manda sobre todo.
  assert.equal(puedeVenderSinStock({ producto: { permitir_venta_sin_stock: 1 }, canal: 'pos', empresaConfig: bloqueaGlobal }), true);
  assert.equal(puedeVenderSinStock({ producto: { permitir_venta_sin_stock: 0 }, canal: 'pos', empresaConfig: permiteGlobal }), false);
  // Canal manda sobre el global.
  const canalPermite = { pos_bloquear_sin_stock: 1, venta_sin_stock_canales_json: JSON.stringify({ pos: true }) };
  assert.equal(puedeVenderSinStock({ producto: { permitir_venta_sin_stock: null }, canal: 'pos', empresaConfig: canalPermite }), true);
  const canalBloqueaWoo = { pos_bloquear_sin_stock: 0, venta_sin_stock_canales_json: JSON.stringify({ woo: false }) };
  assert.equal(puedeVenderSinStock({ producto: null, canal: 'woo', empresaConfig: canalBloqueaWoo }), false);
  // Default global: POS bloquea según pos_bloquear_sin_stock; ventas permite.
  assert.equal(puedeVenderSinStock({ producto: null, canal: 'pos', empresaConfig: bloqueaGlobal }), false);
  assert.equal(puedeVenderSinStock({ producto: null, canal: 'pos', empresaConfig: permiteGlobal }), true);
  assert.equal(puedeVenderSinStock({ producto: null, canal: 'ventas', empresaConfig: bloqueaGlobal }), true);
});

test('§14: procesarVentaPos respeta bloqueo/permitido por producto sobre la regla de empresa', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_sinstock', nombre: 'Admin Sin Stock', password: 'Password123!' });
    // Empresa permite vender sin stock en POS.
    updateEmpresaConfig({ pos_bloquear_sin_stock: 0 });
    const cajaId = cuentaRepo.create({ nombre: 'Caja Sin Stock', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-SS', nombre: 'Local Sin Stock', tipo: 'interna' });

    const mkProdSinStock = (codigo, flag) => {
      const res = prodSvc.createPlantilla({
        nombre: `Prod ${codigo}`, codigo, tipo: 'almacenable', se_vende: true,
        precio: 500, costo: 100, udm: 'unidades', permitir_venta_sin_stock: flag,
      });
      const pltId = typeof res === 'object' ? (res.id ?? res.plantilla_id) : res;
      return productoRepo.query().where('plantilla_id', pltId).get();
    };
    const prodBloqueado = mkProdSinStock('SS-BLOQ', 0);
    const prodPermitido = mkProdSinStock('SS-PERM', 1);
    assert.equal(Number(plantillaRepo.query().where('codigo', 'SS-BLOQ').get().permitir_venta_sin_stock), 0);

    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 }, admin.user);
    const payloadBase = (productoId) => ({
      caja_sesion_id: sesion.id, fecha: '2026-12-20',
      lineas: [{ producto_id: productoId, cantidad: 1, udm: 'unidades', precio_unitario: 500, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 500 }],
    });

    // Bloqueado por producto aunque la empresa permite.
    await assert.rejects(
      () => posSvc.procesarVentaPos(payloadBase(prodBloqueado.id), admin.user),
      /Sin stock suficiente/,
    );

    // Empresa bloquea (default) pero el producto permite explícitamente.
    updateEmpresaConfig({ pos_bloquear_sin_stock: 1 });
    const ok = await posSvc.procesarVentaPos(payloadBase(prodPermitido.id), admin.user);
    assert.ok(ok.venta_id, 'producto permitido vende sin stock');
  });
});

test('§15: ensayo de restore plano y cifrado con integrity ok, limpieza y error ante corrupto', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'vgn-test-src-'));
  try {
    const srcPath = path.join(tmpBase, 'origen.sqlite');
    const db = new DatabaseSync(srcPath);
    db.exec("CREATE TABLE usuarios (id INTEGER PRIMARY KEY); INSERT INTO usuarios VALUES (1),(2);");
    db.exec("CREATE TABLE contactos (id INTEGER PRIMARY KEY); INSERT INTO contactos VALUES (1);");
    db.exec("CREATE TABLE ventas (id INTEGER PRIMARY KEY);");
    db.exec("CREATE TABLE productos (id INTEGER PRIMARY KEY); INSERT INTO productos VALUES (1),(2),(3);");
    db.close();
    const zip = writeZipBuffer([['prueba.sqlite', fs.readFileSync(srcPath)]]);
    const svc = new BackupRestoreService({ secret: 'secreto-de-prueba' });

    const dirsAntes = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('vgn-restore-')).length;
    const plano = svc.verificarDesdeBuffer(zip);
    assert.equal(plano.ok, true);
    assert.equal(plano.integrity, 'ok');
    assert.deepEqual(plano.tablas, { usuarios: 2, contactos: 1, ventas: 0, productos: 3 });
    assert.equal(plano.cifrado, false);

    const cifradoBuf = cifrarBufferBackup(zip, 'secreto-de-prueba');
    const cifradoRes = svc.verificarDesdeBuffer(cifradoBuf);
    assert.equal(cifradoRes.ok, true);
    assert.equal(cifradoRes.cifrado, true);
    assert.equal(cifradoRes.tablas.productos, 3);

    assert.throws(() => svc.verificarDesdeBuffer(Buffer.from('esto no es un zip')), /corrupto|no es un ZIP/);
    assert.throws(() => svc.verificarDesdeBuffer(cifrarBufferBackup(zip, 'otra-clave')), /descifrar/);

    const dirsDespues = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('vgn-restore-')).length;
    assert.equal(dirsDespues, dirsAntes, 'el temporal se borra siempre');
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('§15: umbrales operativos disparan alertas al superarlos', async () => {
  const alertas = evaluarUmbralesOperativos(
    { ultimoBackupHoras: 50, mailErrores24h: 9, posPendientesCaE: 2, walMb: 80 },
    { alerta_backup_horas: 36, alerta_mail_errores: 5, alerta_wal_mb: 50 },
  );
  const codigos = alertas.map((a) => a.codigo);
  assert.ok(codigos.includes('backup_antiguo'));
  assert.ok(codigos.includes('mail_errores'));
  assert.ok(codigos.includes('wal_grande'));
  assert.ok(codigos.includes('pos_pendientes_cae'));
  assert.deepEqual(evaluarUmbralesOperativos(
    { ultimoBackupHoras: 1, mailErrores24h: 0, posPendientesCaE: 0, walMb: 1 },
    { alerta_backup_horas: 36, alerta_mail_errores: 5, alerta_wal_mb: 50 },
  ), []);

  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_umbrales', nombre: 'Admin Umbrales', password: 'Password123!' });
    const estado = new BackupRestoreService({ secret: 'x' }).getEstadoOperativo();
    assert.ok('db_mb' in estado.metricas);
    assert.ok(estado.alertas.some((a) => a.codigo === 'sin_backup'), 'sin backups registrados alerta');
  });
});
