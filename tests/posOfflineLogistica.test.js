import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as posSvc from '../src/modules/pos/services/posService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';
import { linkSeguimientoEnvio } from '../public/lib/format.js';
import { calcularTotalesPos } from '../public/lib/posTotales.js';
import { encolarVentaOffline, leerColaOffline, sincronizarColaOffline, esErrorEncolableOffline } from '../public/lib/posOfflineQueue.js';
import { LogisticaProviderService, defaultLogisticaProviderService } from '../src/modules/flotas/services/logisticaProviderService.js';

const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const quantRepo = new BaseRepository({ model: MODELS.stock_quants });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const logisticaRepo = new BaseRepository({ model: MODELS.logistica_config });

test('§19 Fase 0: linkSeguimientoEnvio por proveedor (tolerante a mayúsculas/acentos) y desconocido', () => {
  const correo = linkSeguimientoEnvio({ codigo_seguimiento: 'AR123', transportista: 'CORREO ARGENTINO' });
  assert.equal(correo.proveedor, 'Correo Argentino');
  assert.ok(correo.url.includes('correoargentino.com.ar') && correo.url.includes('AR123'));
  const andreani = linkSeguimientoEnvio({ codigo_seguimiento: 'AND99', proveedor_envio: 'Andréani' });
  assert.equal(andreani.proveedor, 'Andreani');
  assert.ok(andreani.url.includes('andreani.com'));
  assert.equal(linkSeguimientoEnvio({ codigo_seguimiento: 'OCA1', metodo_envio: 'OCA' }).proveedor, 'OCA');
  assert.equal(linkSeguimientoEnvio({ codigo_seguimiento: 'OCS1', transportista: 'ocasa' }).proveedor, 'OCASA');
  const desc = linkSeguimientoEnvio({ codigo_seguimiento: 'XYZ', transportista: 'Transporte Pepe' });
  assert.equal(desc.url, null);
  assert.equal(desc.codigo, 'XYZ');
  assert.deepEqual(linkSeguimientoEnvio({}), { proveedor: null, url: null, codigo: null });
});

test('§19 Fase 1: logistica_config cifrada/enmascarada y consultarTracking mock (Correo/Andreani + stub OCA)', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_logistica', nombre: 'Admin Logística', password: 'Password123!' });
    defaultLogisticaProviderService.saveConfig('correo_argentino', {
      usuario: 'micorreo_user', password: 'secreto123', entorno: 'produccion', contrato: 'CT-1', activo: 1,
    }, admin.user);
    const row = logisticaRepo.query().where('proveedor', 'correo_argentino').get();
    assert.ok(row.usuario_enc.startsWith('enc:v1:'), 'usuario cifrado');
    assert.ok(row.password_enc.startsWith('enc:v1:'), 'clave cifrada');
    const vista = defaultLogisticaProviderService.getConfig('correo_argentino');
    assert.equal(vista.usuario, '••••••••');
    assert.equal(vista.activo, 1);
    const interna = defaultLogisticaProviderService.getConfigParaProveedor('correo_argentino');
    assert.equal(interna.usuario, 'micorreo_user');
    assert.equal(interna.password, 'secreto123');

    const svcCorreo = new LogisticaProviderService({
      fetchFn: async (url) => {
        assert.ok(url.includes('/v1/envios/AR123/tracking'));
        return { ok: true, json: async () => ({ estado: 'En reparto', detalle: 'Salió del centro' }) };
      },
    });
    const trackCorreo = await svcCorreo.consultarTracking(interna, 'AR123');
    assert.equal(trackCorreo.estado, 'En reparto');

    const svcAndreani = new LogisticaProviderService({
      fetchFn: async () => ({ ok: true, json: async () => ({ estado: { descripcion: 'Entregado' } }) }),
    });
    const trackAndreani = await svcAndreani.consultarTracking({ proveedor: 'andreani', api_url: 'https://api.andreani.com/v2', api_key: 'k' }, 'AND1');
    assert.equal(trackAndreani.estado, 'Entregado');

    await assert.rejects(
      () => svcAndreani.consultarTracking({ proveedor: 'oca', api_url: 'https://x' }, 'OCA1'),
      /contrato comercial/i,
    );
    await assert.rejects(
      () => svcAndreani.consultarTracking({ proveedor: 'ocasa', api_url: 'https://x' }, 'OCS1'),
      /contrato comercial/i,
    );
  });
});

test('§14: calcularTotalesPos recargo %, bonificación negativa y redondeo de vuelto', () => {
  const conRecargo = calcularTotalesPos({ subtotal: 1000, pagos: [{ metodo: 'Tarjeta', monto: 1100 }], recargos: { tarjeta: 10 } });
  assert.equal(conRecargo.recargo_total, 100);
  assert.equal(conRecargo.total_final, 1100);
  assert.equal(conRecargo.saldo_pendiente, 0);

  const conBonif = calcularTotalesPos({ subtotal: 1000, pagos: [{ metodo: 'Transferencia', monto: 950 }], recargos: { transferencia: -5 } });
  assert.equal(conBonif.recargo_total, -50);
  assert.equal(conBonif.total_final, 950);

  const conRedondeo = calcularTotalesPos({ subtotal: 1000, pagos: [{ metodo: 'Efectivo', monto: 1000 }], redondeoVuelto: 100, montoRecibido: 1180 });
  assert.equal(conRedondeo.vuelto, 180);
  assert.equal(conRedondeo.vuelto_redondeado, 100);
  assert.equal(conRedondeo.redondeo_diferencia, 80);

  const mixto = calcularTotalesPos({ subtotal: 1000, pagos: [{ metodo: 'Efectivo', monto: 550 }, { metodo: 'Tarjeta', monto: 550 }], recargos: { tarjeta: 10 } });
  assert.equal(mixto.recargo_total, 50);
});

test('§14: cola offline (encolar, reintentar FIFO y limpiar al confirmar)', async () => {
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  const payload = (id) => ({ client_tx_id: id, lineas: [], pagos: [] });

  // Error de red se encola; error 4xx no.
  encolarVentaOffline(payload('tx-1'), { storage, dbName: 'dbx', ahora: '2026-12-20T00:00:00.000Z' });
  encolarVentaOffline(payload('tx-1'), { storage, dbName: 'dbx' });
  assert.equal(leerColaOffline(storage, 'dbx').length, 1, 'sin duplicar por client_tx_id');
  assert.equal(esErrorEncolableOffline({ status: 0, isNetworkError: true }), true);
  assert.equal(esErrorEncolableOffline({ status: 500 }), true);
  assert.equal(esErrorEncolableOffline({ status: 422 }), false);

  // FIFO: tx-1 confirma y limpia; tx-2 queda marcada por 4xx.
  encolarVentaOffline(payload('tx-2'), { storage, dbName: 'dbx' });
  const orden = [];
  const r1 = await sincronizarColaOffline({
    storage, dbName: 'dbx',
    enviar: async (p) => {
      orden.push(p.client_tx_id);
      if (p.client_tx_id === 'tx-2') { const e = new Error('Sin stock'); e.status = 422; throw e; }
    },
  });
  assert.deepEqual(orden, ['tx-1', 'tx-2']);
  assert.equal(r1.enviadas, 1);
  assert.equal(r1.marcadas, 1);
  assert.equal(leerColaOffline(storage, 'dbx').length, 1);
  assert.equal(leerColaOffline(storage, 'dbx')[0].error, 'Sin stock');

  // Error de red corta el barrido y conserva el resto.
  encolarVentaOffline(payload('tx-3'), { storage, dbName: 'dbx' });
  const r2 = await sincronizarColaOffline({
    storage, dbName: 'dbx',
    enviar: async () => { const e = new Error('Sin conexión'); e.status = 0; e.isNetworkError = true; throw e; },
  });
  assert.equal(r2.enviadas, 0);
  assert.equal(leerColaOffline(storage, 'dbx').length, 2);
});

test('§14: procesarVentaPos idempotente por client_tx_id y recargo persistido sin duplicar', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_posoff', nombre: 'Admin POS Off', password: 'Password123!' });
    updateEmpresaConfig({ pos_recargos_json: JSON.stringify({ Efectivo: 10 }), pos_redondeo_vuelto: 50 });
    const cajaId = cuentaRepo.create({ nombre: 'Caja Offline', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Producto Offline', codigo: 'OFF-01', tipo: 'almacenable', se_vende: true, se_compra: true,
      costo: 100, precio: 1000, udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-OFF', nombre: 'Local Offline', tipo: 'interna' });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado', fecha: '2026-12-05',
      lineas: [{ producto_id: prod.id, cantidad: 10, udm: 'unidades', costo_unitario: 100 }],
    });
    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 }, admin.user);

    const payload = {
      client_tx_id: 'offline-tx-001',
      caja_sesion_id: sesion.id,
      fecha: '2026-12-20',
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 1100 }],
      monto_recibido: 1170,
    };
    const r1 = await posSvc.procesarVentaPos(payload, admin.user);
    assert.equal(r1.idempotente ?? false, false);
    assert.equal(Number(r1.recargo_monto), 100);
    const venta1 = ventaRepo.findById(r1.venta_id);
    assert.equal(Number(venta1.recargo_monto), 100);
    assert.equal(Number(venta1.total), 1100);
    assert.equal(venta1.client_tx_id, 'offline-tx-001');
    assert.equal(Number(venta1.redondeo_diferencia), 20, 'vuelto 70 redondeado a 50 con paso 50');

    const stockTrasPrimera = quantRepo.query().where('producto_id', prod.id).all()
      .reduce((s, q) => s + Number(q.cantidad_disponible ?? q.cantidad ?? 0), 0);
    const cobrosTrasPrimera = cobroRepo.query().where('venta_id', r1.venta_id).count();

    const r2 = await posSvc.procesarVentaPos(payload, admin.user);
    assert.equal(r2.idempotente, true);
    assert.equal(r2.venta_id, r1.venta_id);
    assert.equal(ventaRepo.query().where('client_tx_id', 'offline-tx-001').count(), 1);
    assert.equal(cobroRepo.query().where('venta_id', r1.venta_id).count(), cobrosTrasPrimera);
    const stockTrasSegunda = quantRepo.query().where('producto_id', prod.id).all()
      .reduce((s, q) => s + Number(q.cantidad_disponible ?? q.cantidad ?? 0), 0);
    assert.equal(stockTrasSegunda, stockTrasPrimera, 'sin doble baja de stock');
  });
});

test('Logística: listConfigs devuelve varios proveedores y deleteConfig quita uno', async () => {
  await withIsolatedDb(() => {
    const svc = new LogisticaProviderService({});
    svc.saveConfig('correo_argentino', { entorno: 'produccion', contrato: 'CTO-1', cliente_id: 'CLI-1', usuario: 'u1', password: 'p1', activo: 1 });
    svc.saveConfig('andreani', { entorno: 'homologacion', contrato: 'CTO-2', api_key: 'key-andreani', activo: 0 });
    const lista = svc.listConfigs();
    assert.equal(lista.length, 2);
    const correo = lista.find((c) => c.proveedor === 'correo_argentino');
    assert.equal(correo.activo, 1);
    assert.equal(correo.tiene_usuario, true);
    assert.equal(correo.tiene_password, true);
    assert.equal(correo.tiene_api_key, false);
    const andreani = lista.find((c) => c.proveedor === 'andreani');
    assert.equal(andreani.tiene_api_key, true);
    assert.ok(svc.deleteConfig('andreani'));
    assert.equal(svc.listConfigs().length, 1);
    assert.equal(svc.deleteConfig('andreani'), null);
  }, 'loglista');
});
