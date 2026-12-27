import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as condSvc from '../src/modules/comercial/services/condicionesComercialesService.js';
import * as wooSvc from '../src/modules/woocommerce/services/wooService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const listaPrecioItemRepo = new BaseRepository({ model: MODELS.lista_precio_items });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });

import { withIsolatedDb } from './helpers/isolatedDb.js';

function makeMockResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

test('WooCommerce config enmascara credenciales y preserva secretos si se reenvía valor enmascarado', async () => {
  await withIsolatedDb(() => {
    const saved = wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com/',
      consumer_key: 'ck_1234567890abcdef3456',
      consumer_secret: 'cs_abcdef12345678907890',
      activo: 1,
      polling_activo: 1,
      polling_intervalo_min: 5,
    });

    assert.equal(saved.store_url, 'https://tienda.ejemplo.com');
    assert.equal(saved.consumer_key, 'ck_****3456');
    assert.equal(saved.consumer_secret, 'cs_****7890');

    // Reenviar valor enmascarado NO pisa el secreto real en DB
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: saved.consumer_key,
      consumer_secret: saved.consumer_secret,
      meta_key_dni: '_billing_dni',
    });

    const raw = wooSvc.getWooConfig({ unmask: true });
    assert.equal(raw.consumer_key, 'ck_1234567890abcdef3456');
    assert.equal(raw.consumer_secret, 'cs_abcdef12345678907890');
    assert.equal(raw.meta_key_dni, '_billing_dni');
  });
});

test('WooCommerce extrae meta_key_dni, mapea provincia a jurisdicciones.letra y resuelve clientes idempotentemente', async () => {
  await withIsolatedDb(() => {
    const cfg = wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      meta_key_dni: 'billing_dni',
      activo: 1,
    });

    const c1 = wooSvc.resolveOrUpsertContactoFromWoo({
      id: 77,
      email: 'juan@ejemplo.com',
      first_name: 'Juan',
      last_name: 'Pérez',
      billing: {
        first_name: 'Juan',
        last_name: 'Pérez',
        email: 'juan@ejemplo.com',
        state: 'C',
        city: 'CABA',
        address_1: 'Av. Corrientes 1234',
      },
      meta_data: [{ key: 'billing_dni', value: '30.123.456' }],
    }, cfg);

    assert.equal(c1.woo_id, 77);
    assert.equal(c1.cuit, '30123456');
    assert.equal(c1.tipo_documento, 'DNI');
    assert.equal(c1.jurisdiccion_codigo, '901'); // C -> CABA 901

    // Segundo llamado sin woo_id pero mismo DNI debe resolver al mismo contacto sin duplicar
    const c2 = wooSvc.resolveOrUpsertContactoFromWoo({
      customer_id: 0,
      billing: {
        first_name: 'Juan',
        last_name: 'Pérez',
        email: 'otro@ejemplo.com',
        state: 'C',
      },
      meta_data: [{ key: 'billing_dni', value: '30123456' }],
    }, cfg);

    assert.equal(c2.id, c1.id);
    const allWithDni = contactoRepo.query().where('cuit', '30123456').all();
    assert.equal(allWithDni.length, 1);
  });
});

test('WooCommerce importa catálogo con variaciones, procesa pedidos atómicamente (Venta + Cobro) y garantiza idempotencia', async () => {
  await withIsolatedDb(async () => {
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      activo: 1,
      polling_activo: 1,
      auto_confirmar_venta: 1,
      auto_registrar_cobro: 1,
    });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Borcego Urbano',
      codigo: 'BOR-URB',
      tipo: 'almacenable',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'BOR-URB-42', precio: 50000 });

    const caja = planCuentaRepo.query().where('codigo', '1.1.1.01').get()
      || planCuentaRepo.query().where('imputable', 1).where('tipo', 'activo').get();
    assert.ok(caja?.id);

    const mockOrder = {
      id: 9001,
      number: '9001',
      status: 'processing',
      currency: 'ARS',
      date_created: '2026-11-20T12:00:00',
      date_modified_gmt: '2026-11-20T12:05:00Z',
      date_paid: '2026-11-20T12:01:00',
      customer_id: 55,
      payment_method: 'bacs',
      payment_method_title: 'Transferencia Bancaria',
      shipping_total: '5000',
      discount_total: '2000',
      total: '53000',
      billing: {
        first_name: 'Ana',
        last_name: 'Gómez',
        email: 'ana@ejemplo.com',
        state: 'B',
      },
      meta_data: [{ key: 'billing_dni', value: '27999888' }],
      line_items: [
        {
          id: 1,
          product_id: 500,
          variation_id: 501,
          sku: 'BOR-URB-42',
          name: 'Borcego Urbano - 42',
          quantity: 1,
          subtotal: '50000',
          total: '48000',
        },
      ],
      shipping_lines: [
        { method_id: 'flat_rate', method_title: 'Correo Argentino', total: '5000' },
      ],
      coupon_lines: [
        { code: 'BIENVENIDA', discount: '2000' },
      ],
      fee_lines: [],
    };

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/products/500/variations')) {
        return makeMockResponse([{ id: 501, sku: 'BOR-URB-42', regular_price: '50000', stock_quantity: 10, manage_stock: true, attributes: [{ name: 'Talle', option: '42' }] }]);
      }
      if (u.includes('/products')) {
        return makeMockResponse([{ id: 500, type: 'variable', sku: 'BOR-URB', name: 'Borcego Urbano', status: 'publish' }]);
      }
      if (u.includes('/orders')) {
        return makeMockResponse([mockOrder]);
      }
      return makeMockResponse([]);
    };

    try {
      const catRes = await wooSvc.importarProductos();
      assert.equal(catRes.count, 2);

      const prodAfter = productoRepo.findById(prod.id);
      assert.equal('woo_id' in prodAfter, false, 'el escalar woo_id ya no existe en productos');
      const vinc501 = prodSvc.resolverVinculoPorItem({ canal: 'woo', item_id: 501 });
      assert.equal(Number(vinc501?.producto_id), Number(prod.id));
      assert.equal(String(vinc501?.item_id), '501');

      // Primera corrida de polling: crea venta + cobro
      const poll1 = await wooSvc.runWooPollingCycleForCurrentDb({ force: true });
      assert.equal(poll1.count, 1);
      assert.equal(poll1.created, 1);

      const pedidos = wooSvc.listWooPedidos();
      assert.equal(pedidos.length, 1);
      assert.ok(pedidos[0].venta_id > 0);
      assert.ok(pedidos[0].cobro_id > 0);
      assert.equal(pedidos[0].sync_estado, 'procesado');

      const venta = ventaRepo.findById(pedidos[0].venta_id);
      assert.equal(venta.woo_id, 9001);
      assert.equal(venta.cupon_codigo, 'BIENVENIDA');

      const cobro = cobroRepo.findById(pedidos[0].cobro_id);
      assert.equal(cobro.venta_id, venta.id);
      assert.equal(Number(cobro.monto), 53000);

      // Segunda corrida de polling con el mismo pedido: idempotente (no duplica venta ni cobro)
      const poll2 = await wooSvc.runWooPollingCycleForCurrentDb({ force: true });
      assert.equal(poll2.created, 0);
      assert.equal(ventaRepo.query().where('woo_id', 9001).all().length, 1);
      assert.equal(cobroRepo.query().where('venta_id', venta.id).all().length, 1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test('WooCommerce calcula stock desde stock_quants y precios desde listas_precios al sincronizar saliente', async () => {
  await withIsolatedDb(async () => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    assert.ok(dep?.id);

    const listaNormalId = condSvc.createListaPrecio({ nombre: 'Web Normal', activo: 1 });
    const listaOfertaId = condSvc.createListaPrecio({ nombre: 'Web Oferta', activo: 1 });

    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      activo: 1,
      ubicacion_stock_id: dep.id,
      lista_precio_normal_id: listaNormalId,
      lista_precio_oferta_id: listaOfertaId,
    });

    const pltId = prodSvc.createPlantilla({ nombre: 'Zapato Clásico', codigo: 'ZAP-1', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'ZAP-1', precio: 10000 });
    prodSvc.upsertVinculoProductoTienda({ canal: 'woo', tienda_id: 0, producto_id: prod.id, item_id: 888 });

    // Ingresar stock vía operación de stock confirmada (15 unidades)
    opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 15 }],
    });

    listaPrecioItemRepo.create({ lista_precio_id: listaNormalId, producto_id: prod.id, precio_fijo: 12000, cantidad_minima: 1 });
    listaPrecioItemRepo.create({ lista_precio_id: listaOfertaId, producto_id: prod.id, precio_fijo: 9500, cantidad_minima: 1 });

    wooSvc.wooProductoRepo.create({
      woo_id: 888,
      woo_parent_id: 0,
      tipo: 'simple',
      plantilla_id: pltId,
      producto_id: prod.id,
      sku: 'ZAP-1',
      name: 'Zapato Clásico',
    });

    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      calls.push({ url: String(url), method: opts?.method, body: opts?.body ? JSON.parse(opts.body) : null });
      return makeMockResponse({ id: 888 });
    };

    try {
      await wooSvc.syncStockWoo([prod.id]);
      await wooSvc.syncPreciosWoo([prod.id]);

      assert.equal(calls.length, 2);
      assert.equal(calls[0].body.stock_quantity, 15);
      assert.equal(calls[0].body.manage_stock, true);
      assert.equal(calls[1].body.regular_price, '12000');
      assert.equal(calls[1].body.sale_price, '9500');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});


test('WooCommerce omite clientes no compradores (Fluent Affiliate) en importarClientes y procesa Guest Checkout con provincia canónica y subcontacto de entrega', async () => {
  await withIsolatedDb(async () => {
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      meta_key_dni: '_billing_dni',
      activo: 1,
      auto_confirmar_venta: 1,
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => makeMockResponse([
      {
        id: 101,
        email: 'afiliado@ejemplo.com',
        first_name: 'Afiliado',
        last_name: 'Uno',
        is_paying_customer: false,
        billing: { address_1: '', phone: '' },
        meta_data: [],
      },
      {
        id: 102,
        email: 'comprador@ejemplo.com',
        first_name: 'Comprador',
        last_name: 'Real',
        is_paying_customer: true,
        billing: {
          first_name: 'Comprador',
          last_name: 'Real',
          email: 'comprador@ejemplo.com',
          address_1: 'San Martín 450',
          city: 'Córdoba',
          state: 'X',
          postcode: '5000',
          country: 'AR',
          phone: '3515551234',
        },
        meta_data: [{ key: '_billing_dni', value: '33444555' }],
      },
    ]);

    try {
      const resImp = await wooSvc.importarClientes({ page: 1, per_page: 50 });
      assert.equal(resImp.count, 1);
      assert.equal(resImp.skipped, 1);

      const allAfterImp = contactoRepo.findAll();
      assert.equal(allAfterImp.length, 1);
      assert.equal(allAfterImp[0].email, 'comprador@ejemplo.com');
      assert.equal(allAfterImp[0].provincia, 'Córdoba');
      assert.equal(allAfterImp[0].jurisdiccion_codigo, '904');
      assert.equal(allAfterImp[0].categoria, 'WooCommerce');
    } finally {
      globalThis.fetch = origFetch;
    }

    // Pedido cancelled NO debe crear contacto ni venta
    const resCancel = wooSvc.procesarPedidoWoo({
      id: 9001,
      number: '9001',
      status: 'cancelled',
      customer_id: 0,
      total: '50000.00',
      billing: {
        first_name: 'Cancelado',
        last_name: 'Test',
        email: 'cancelado@ejemplo.com',
        address_1: 'Calle Falsa 123',
        state: 'B',
      },
      line_items: [{ name: 'Bota', quantity: 1, subtotal: '50000.00', total: '50000.00' }],
    });
    assert.equal(resCancel.created, false);
    assert.equal(resCancel.venta_id, null);
    assert.equal(contactoRepo.query().where('email', 'cancelado@ejemplo.com').get(), null);

    // Pedido Guest Checkout completed con shipping != billing crea cliente + subcontacto entrega + venta
    const resGuest = wooSvc.procesarPedidoWoo({
      id: 9002,
      number: '9002',
      status: 'completed',
      customer_id: 0,
      currency: 'ARS',
      total: '120000.00',
      billing: {
        first_name: 'Sofía',
        last_name: 'Gómez',
        email: 'sofia@ejemplo.com',
        address_1: 'Av. Colón 1000',
        city: 'Córdoba',
        state: 'X',
        postcode: '5000',
        country: 'AR',
        phone: '3514001122',
      },
      shipping: {
        first_name: 'Sofía',
        last_name: 'Gómez',
        address_1: 'Bv. Chacabuco 500',
        city: 'Córdoba',
        state: 'X',
        postcode: '5000',
        country: 'AR',
      },
      meta_data: [{ key: '_billing_dni', value: '35111222' }],
      line_items: [{ name: 'Bota Demo', quantity: 1, subtotal: '120000.00', total: '120000.00' }],
    });

    assert.equal(resGuest.created, true);
    assert.ok(resGuest.venta_id);

    const sofia = contactoRepo.query().where('email', 'sofia@ejemplo.com').get();
    assert.ok(sofia);
    assert.equal(sofia.provincia, 'Córdoba');
    assert.equal(sofia.jurisdiccion_codigo, '904');
    assert.equal(sofia.telefono, '3514001122');
    assert.equal(sofia.categoria, 'WooCommerce');

    const subEntrega = contactoRepo.query().where('parent_id', sofia.id).where('tipo_contacto', 'entrega').get();
    assert.ok(subEntrega);
    assert.equal(subEntrega.direccion, 'Bv. Chacabuco 500');
  });
});


test('WooCommerce Fase 1: corte histórico, modo mock ACID, desglose IVA fiscal y WOO_PEDIDO_SM', async () => {
  const { WOO_PEDIDO_SM, ESTADOS_WOO_PEDIDO } = await import('../src/core/stateMachine.js');
  assert.equal(WOO_PEDIDO_SM.canTransition(ESTADOS_WOO_PEDIDO.PROCESSING, ESTADOS_WOO_PEDIDO.COMPLETED), true);
  assert.equal(WOO_PEDIDO_SM.canTransition(ESTADOS_WOO_PEDIDO.REFUNDED, ESTADOS_WOO_PEDIDO.PROCESSING), false);

  await withIsolatedDb(() => {
    const diarioRepo = new BaseRepository({ model: MODELS.diarios });
    const diarioVenta = diarioRepo.query().where('tipo', 'ventas').get()
      || { id: diarioRepo.create({ nombre: 'Ventas Fiscal', codigo: 'VF1', tipo: 'ventas', activo: 1 }) };

    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      diario_venta_id: diarioVenta.id,
      fecha_corte_historico: '2026-12-01T00:00:00',
      activo: 1,
      auto_confirmar_venta: 1,
      auto_registrar_cobro: 0,
    });

    const pltId = prodSvc.createPlantilla({ nombre: 'Bota Cuero', codigo: 'BOT-1', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'BOT-1', precio: 121000 });
    prodSvc.upsertVinculoProductoTienda({ canal: 'woo', tienda_id: 0, producto_id: prod.id, item_id: 501 });

    // 1) Pedido anterior al corte histórico: guarda espejo pero NO crea venta ni reserva stock
    const resHist = wooSvc.procesarPedidoWoo({
      id: 7001,
      number: '7001',
      status: 'completed',
      date_created: '2026-11-15T10:00:00',
      total: '121000.00',
      prices_include_tax: true,
      total_tax: '0.00',
      billing: { first_name: 'Hist', last_name: 'Cliente', email: 'hist@ejemplo.com' },
      line_items: [{ product_id: 501, sku: 'BOT-1', name: 'Bota Cuero', quantity: 1, subtotal: '121000.00' }],
    });
    assert.equal(resHist.es_historico, true);
    assert.equal(resHist.venta_id, null);
    const pHist = wooSvc.wooPedidoRepo.findById(resHist.pedido_id);
    assert.equal(pHist.es_historico, 1);
    assert.equal(pHist.sync_estado, 'historico');
    // El histórico conserva el comprador para poder mostrar nombre/dirección.
    assert.ok(pHist.contacto_id > 0);

    // 2) Pedido posterior al corte en modo fiscal con prices_include_tax=true y total_tax=0: netea IVA para que total === order.total
    const resVig = wooSvc.procesarPedidoWoo({
      id: 7002,
      number: '7002',
      status: 'processing',
      date_created: '2026-12-02T12:00:00',
      total: '121000.00',
      prices_include_tax: true,
      total_tax: '0.00',
      customer_note: 'Entregar por la tarde',
      billing: { first_name: 'Ana', last_name: 'Fiscal', email: 'ana@ejemplo.com', state: 'C' },
      line_items: [{ product_id: 501, sku: 'BOT-1', name: 'Bota Cuero', quantity: 1, subtotal: '121000.00' }],
    });
    assert.equal(resVig.created, true);
    assert.ok(resVig.venta_id);
    const venta = ventaRepo.findById(resVig.venta_id);
    assert.equal(Number(venta.neto), 100000);
    assert.equal(Number(venta.iva_monto), 21000);
    assert.equal(Number(venta.total), 121000);
    assert.ok(venta.observaciones.includes('Entregar por la tarde'));

    const pVig = wooSvc.wooPedidoRepo.findById(resVig.pedido_id);
    assert.equal(pVig.has_backorder, 1);

    // 3) Importación Mock/Testing y limpieza ACID
    const resMock = wooSvc.importarPedidosMock([
      {
        id: 7003,
        number: '7003',
        status: 'completed',
        date_created: '2026-12-03T15:00:00',
        total: '50000.00',
        billing: { first_name: 'Mock', last_name: 'User', email: 'mock@ejemplo.com' },
        line_items: [{ name: 'Mock Item', quantity: 1, subtotal: '50000.00' }],
      },
    ]);
    assert.equal(resMock.count, 1);
    const pMock = wooSvc.wooPedidoRepo.query().where('woo_id', 7003).get();
    assert.equal(pMock.es_mock, 1);
    assert.equal(pMock.sync_estado, 'mock');
    assert.equal(pMock.venta_id, null);

    const cleared = wooSvc.limpiarPedidosMock();
    assert.equal(cleared.deleted, 1);
    assert.equal(wooSvc.wooPedidoRepo.query().where('woo_id', 7003).get(), null);
  });
});


test('WooCommerce Fase 2: stock_futuro en v_productos, woo_backorders, abastecimiento producción y retry de errores', async () => {
  const { domainBus } = await import('../src/core/eventBus.js');
  const { dispararAbastecimientoVenta } = await import('../src/modules/ventas/services/ventaEfectosHelper.js');

  await withIsolatedDb(async () => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const cliUbi = ubicacionRepo.query().where('codigo', 'VIRT-CLI').get();
    assert.ok(dep?.id);

    const pltId = prodSvc.createPlantilla({ nombre: 'Bota Fabricable', codigo: 'FAB-1', tipo: 'almacenable', se_fabrica: 1, se_compra: 0 });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'FAB-1', woo_backorders: 'notify' });
    prodSvc.upsertVinculoProductoTienda({ canal: 'woo', tienda_id: 0, producto_id: prod.id, item_id: 601 });

    const prodUdm = new BaseRepository({ model: { table: 'v_plantillas', fields: {} } }).query().where('id', pltId).get()?.udm || 'unidades';

    // 1) Stock físico = 10, recepción borrador = +6, entrega borrador = -4 => stock_futuro = 12
    opStockSvc.createOperacionStock({
      fecha: '2026-12-01',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 10, udm: prodUdm }],
    });
    opStockSvc.createOperacionStock({
      fecha: '2026-12-02',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 6, udm: prodUdm }],
    });
    opStockSvc.createOperacionStock({
      fecha: '2026-12-02',
      tipo: 'entrega',
      ubicacion_origen_id: dep.id,
      ubicacion_destino_id: cliUbi?.id || dep.id,
      estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 4, udm: prodUdm }],
    });

    const vProdRepo = new BaseRepository({ model: { table: 'v_productos', fields: {} } });
    const row = vProdRepo.query().where('id', prod.id).get();
    assert.equal(Number(row.stock_fisico), 10);
    assert.equal(Number(row.stock_entrante), 6);
    assert.equal(Number(row.stock_saliente), 4);
    assert.equal(Number(row.stock_futuro), 12);

    // 2) syncStockWoo envía backorders: 'notify'
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      ubicacion_stock_id: dep.id,
      activo: 1,
    });
    wooSvc.wooProductoRepo.create({
      woo_id: 601,
      woo_parent_id: 0,
      tipo: 'simple',
      plantilla_id: pltId,
      producto_id: prod.id,
      sku: 'FAB-1',
      name: 'Bota Fabricable',
    });

    const sent = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      sent.push(JSON.parse(opts.body));
      return makeMockResponse({ id: 601 });
    };
    try {
      await wooSvc.syncStockWoo([prod.id]);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].backorders, 'notify');
      assert.equal(sent[0].stock_quantity, 6); // 10 físico - 4 reservado por entrega borrador
    } finally {
      globalThis.fetch = origFetch;
    }

    // 3) Abastecimiento inteligente: se_fabrica = 1 emite evento de producción y NO crea OC de compra
    const prodEvents = [];
    const off = domainBus.on('venta.abastecimiento_produccion', (ev) => prodEvents.push(ev));
    try {
      const ocIds = dispararAbastecimientoVenta(
        { id: 99, numero: 'V-99', fecha: '2026-12-04', clase_documento: 'factura' },
        [{ producto_id: prod.id, cantidad: 15, udm: 'unidades' }],
      );
      assert.equal(ocIds.length, 0);
      assert.equal(prodEvents.length, 1);
      assert.equal(prodEvents[0].faltante, 5);
    } finally {
      if (typeof off === 'function') off();
    }

    // 4) reprocesarPedidosErrorWoo recupera pedidos en estado error
    const errOrder = {
      id: 8001,
      number: '8001',
      status: 'completed',
      date_created: '2026-12-04T10:00:00',
      total: '50000.00',
      billing: { first_name: 'Retry', last_name: 'Ok', email: 'retry@ejemplo.com' },
      line_items: [{ name: 'Bota', quantity: 1, subtotal: '50000.00' }],
    };
    wooSvc.wooPedidoRepo.create({
      woo_id: 8001,
      order_number: '8001',
      status: 'completed',
      sync_estado: 'error',
      sync_error: 'Timeout temporal',
      raw_json: JSON.stringify(errOrder),
    });
    const retryRes = wooSvc.reprocesarPedidosErrorWoo();
    assert.equal(retryRes.retried, 1);
    assert.equal(retryRes.fixed, 1);
    const recovered = wooSvc.wooPedidoRepo.query().where('woo_id', 8001).get();
    assert.equal(recovered.sync_estado, 'procesado');
    assert.ok(recovered.venta_id);
  });
});


test('WooCommerce Fase 3: analítica, detalle pedido + WOO_PEDIDO_SM, importarProductoDesdeWoo y exportar variable', async () => {
  await withIsolatedDb(async () => {
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      activo: 1,
      auto_confirmar_venta: 1,
      auto_registrar_cobro: 0,
    });

    // 1) Importar producto simple y variable desde espejo Woo -> ERP
    const simpleMirrorId = wooSvc.wooProductoRepo.create({
      woo_id: 910,
      woo_parent_id: 0,
      tipo: 'simple',
      sku: 'IMP-SIMPLE-1',
      name: 'Cinturón Cuero',
      regular_price: 25000,
      backorders: 'notify',
      raw_json: JSON.stringify({ id: 910, name: 'Cinturón Cuero', sku: 'IMP-SIMPLE-1', regular_price: '25000', backorders: 'notify' }),
    });
    const varParentMirrorId = wooSvc.wooProductoRepo.create({
      woo_id: 920,
      woo_parent_id: 0,
      tipo: 'variable',
      sku: 'IMP-VAR-920',
      name: 'Bota Texana',
      regular_price: 150000,
      raw_json: JSON.stringify({
        id: 920,
        name: 'Bota Texana',
        sku: 'IMP-VAR-920',
        regular_price: '150000',
        attributes: [{ name: 'Talle', variation: true, options: ['38', '39'] }],
      }),
    });
    wooSvc.wooProductoRepo.create({
      woo_id: 921,
      woo_parent_id: 920,
      tipo: 'variation',
      sku: 'IMP-VAR-38',
      name: 'Bota Texana - 38',
      regular_price: 150000,
      raw_json: JSON.stringify({ id: 921, sku: 'IMP-VAR-38', regular_price: '150000', attributes: [{ name: 'Talle', option: '38' }] }),
    });
    wooSvc.wooProductoRepo.create({
      woo_id: 922,
      woo_parent_id: 920,
      tipo: 'variation',
      sku: 'IMP-VAR-39',
      name: 'Bota Texana - 39',
      regular_price: 155000,
      raw_json: JSON.stringify({ id: 922, sku: 'IMP-VAR-39', regular_price: '155000', attributes: [{ name: 'Talle', option: '39' }] }),
    });

    const bulkImp = wooSvc.importarProductosDesdeWooMasivo();
    assert.equal(bulkImp.imported, 2);
    const simpleMirror = wooSvc.wooProductoRepo.findById(simpleMirrorId);
    assert.ok(simpleMirror.producto_id);
    const simpleProd = productoRepo.findById(simpleMirror.producto_id);
    assert.equal(simpleProd.woo_backorders, 'notify');

    const varParentMirror = wooSvc.wooProductoRepo.findById(varParentMirrorId);
    assert.ok(varParentMirror.plantilla_id);
    const childVars = productoRepo.query().where('plantilla_id', varParentMirror.plantilla_id).all();
    assert.equal(childVars.length, 2);

    // 2) Exportar plantilla variable ERP -> Woo
    const expPltId = prodSvc.createPlantilla({
      nombre: 'Borcego Urbano',
      codigo: 'BOR-URB',
      tipo: 'almacenable',
      atributos: [{ atributo: 'Talle', valores: ['40', '41'] }],
    });
    const origFetch = globalThis.fetch;
    let nextId = 3000;
    const calls = [];
    globalThis.fetch = async (url, opts) => {
      calls.push({ url: String(url), method: opts?.method, body: opts?.body ? JSON.parse(opts.body) : null });
      return makeMockResponse({ id: nextId++, sku: opts?.body ? JSON.parse(opts.body).sku : '' });
    };
    try {
      const expRes = await wooSvc.exportarProductoAWoo(expPltId);
      assert.equal(expRes.tipo, 'variable');
      assert.equal(expRes.variations, 2);
      assert.equal(calls.length, 3); // 1 parent + 2 variations
    } finally {
      globalThis.fetch = origFetch;
    }

    // 3) Detalle de pedido, WOO_PEDIDO_SM y analítica
    const resPed = wooSvc.procesarPedidoWoo({
      id: 9501,
      number: '9501',
      status: 'processing',
      date_created: '2026-12-04T11:00:00',
      total: '150000.00',
      shipping_total: '5000.00',
      discount_total: '10000.00',
      customer_note: 'Llamar al llegar',
      billing: { first_name: 'Lucas', last_name: 'Díaz', email: 'lucas@ejemplo.com', state: 'X' },
      shipping_lines: [{ method_id: 'flat_rate', method_title: 'Andreani', total: '5000.00' }],
      coupon_lines: [{ code: 'CYBER10', discount: '10000.00' }],
      meta_data: [{ key: '_billing_dni', value: '30111222' }],
      line_items: [{ product_id: 920, variation_id: 921, sku: 'IMP-VAR-38', name: 'Bota Texana - 38', quantity: 1, subtotal: '155000.00', total: '155000.00' }],
    });

    const det = wooSvc.getWooPedidoDetalle(resPed.pedido_id);
    assert.equal(det.has_backorder, 1);
    assert.equal(det.line_items[0].local_sku, 'IMP-VAR-38');
    assert.equal(det.meta_data[0].key, '_billing_dni');
    assert.ok(det.allowed_transitions.includes('completed'));

    await assert.rejects(
      () => wooSvc.updateWooPedidoEstado(resPed.pedido_id, 'pending'),
      /Transición inválida/,
    );
    const updatedDet = await wooSvc.updateWooPedidoEstado(resPed.pedido_id, 'completed');
    assert.equal(updatedDet.status, 'completed');

    const ana = wooSvc.getWooAnalytics();
    assert.equal(ana.kpis.total_pedidos, 1);
    assert.equal(ana.kpis.facturacion_total, 150000);
    assert.equal(ana.por_envio[0].metodo, 'Andreani');
    assert.equal(ana.por_provincia[0].provincia, 'Córdoba');
    assert.equal(ana.top_cupones[0].codigo, 'CYBER10');
    assert.equal(ana.alertas.backorder_count, 1);
  });
});


test('WooCommerce Fase 3b: vincularProductoWoo, getWooProductoDetalle y updateProducto woo_backorders', async () => {
  await withIsolatedDb(() => {
    const pltId = prodSvc.createPlantilla({ nombre: 'Bota Manual', codigo: 'BOT-MAN', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    prodSvc.updateProducto(prod.id, { woo_backorders: 'yes' });
    const updatedProd = productoRepo.findById(prod.id);
    assert.equal(updatedProd.woo_backorders, 'yes');

    const mirrorId = wooSvc.wooProductoRepo.create({
      woo_id: 999,
      woo_parent_id: 0,
      tipo: 'simple',
      sku: 'SKU-DIF',
      name: 'Bota Manual Woo',
      regular_price: 90000,
    });

    const linked = wooSvc.vincularProductoWoo(mirrorId, prod.id);
    assert.equal(linked.producto_id, prod.id);
    assert.equal(linked.local_backorders, 'yes');
    assert.equal('woo_id' in productoRepo.findById(prod.id), false, 'el escalar woo_id ya no existe en productos');
    assert.equal('woo_id' in new BaseRepository({ model: MODELS.producto_plantillas }).findById(pltId), false, 'el escalar woo_id ya no existe en plantillas');
    const vinc999 = prodSvc.resolverVinculoPorProducto({ canal: 'woo', tienda_id: 0, producto_id: prod.id });
    assert.equal(String(vinc999?.item_id), '999');
  });
});

test('WooCommerce: la sync manual pide los últimos pedidos, el cursor usa GMT y el espejo guarda tienda_id', async () => {
  await withIsolatedDb(async () => {
    const cfg = wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      activo: 1,
      polling_activo: 1,
      auto_confirmar_venta: 0,
      auto_registrar_cobro: 0,
    });

    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return makeMockResponse([{
        id: 7001,
        number: '7001',
        status: 'processing',
        date_created_gmt: '2026-12-10T12:00:00',
        date_modified_gmt: '2026-12-10T12:05:00',
        total: '121000',
        billing: {
          first_name: 'Lucía',
          last_name: 'Fernández',
          email: 'lucia@ejemplo.com',
          address_1: 'Av. Siempreviva 742',
          city: 'CABA',
          state: 'C',
          postcode: '1000',
        },
        shipping: {
          first_name: 'Lucía',
          last_name: 'Fernández',
          address_1: 'Av. Siempreviva 742',
          city: 'CABA',
          state: 'C',
          postcode: '1000',
        },
        line_items: [
          { id: 1, product_id: 900, sku: 'PROD-X', name: 'Producto X', quantity: 1, subtotal: '100000' },
        ],
        shipping_lines: [],
        coupon_lines: [],
      }]);
    };

    try {
      // Sin cursor: la sincronización manual debe priorizar los más recientes.
      await wooSvc.importarPedidos({ page: 1, per_page: 100 });
      assert.ok(calls[0].includes('order=desc'));
      assert.equal(new URL(calls[0]).searchParams.get('orderby'), 'modified');

      const pedido = wooSvc.listWooPedidos()[0];
      assert.equal(Number(pedido.tienda_id), Number(cfg.id));
      assert.ok(String(pedido.billing_json).includes('Lucía'));
      assert.equal('raw_json' in pedido, false, 'listWooPedidos no debe incluir raw_json');
      assert.ok(String(pedido.items_texto || '').includes('Producto X'), 'el listado trae el resumen de items sin raw_json');
      assert.ok(String(wooSvc.getWooPedidoDetalle(pedido.id).raw_json).includes('Producto X'));

      // Con cursor: paginación ascendente y fechas interpretadas en GMT.
      await wooSvc.importarPedidos({ modified_after: '2026-12-01T00:00:00.000Z', page: 1 });
      const incremental = new URL(calls[calls.length - 1]);
      assert.equal(incremental.searchParams.get('order'), 'asc');
      assert.equal(incremental.searchParams.get('dates_are_gmt'), 'true');
      assert.equal(incremental.searchParams.get('modified_after'), '2026-12-01T00:00:00.000Z');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test('WooCommerce: crear venta puntual desde un pedido espejo tras habilitar su estado', async () => {
  await withIsolatedDb(async () => {
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_manual1234',
      consumer_secret: 'cs_manual5678',
      activo: 1,
      estados_venta: 'processing,completed',
    });
    const cfg = wooSvc.getWooConfig({ unmask: true });
    const order = {
      id: 8801,
      number: '8801',
      status: 'on-hold',
      date_created: '2026-12-01T10:00:00',
      total: '5000.00',
      billing: { first_name: 'Ana', last_name: 'Paz', email: 'ana@ejemplo.com' },
      line_items: [{ name: 'Item manual', quantity: 1, subtotal: '5000.00' }],
    };
    const r1 = wooSvc.procesarPedidoWoo(order, cfg);
    assert.equal(r1.venta_id, null);
    assert.equal(r1.skipped_estado, true);

    wooSvc.saveWooConfig({ estados_venta: 'processing,completed,on-hold' });
    const r2 = wooSvc.crearVentaDesdePedidoWoo(r1.pedido_id);
    assert.equal(r2.created, true);
    assert.ok(r2.venta_id);

    const mirror = wooSvc.wooPedidoRepo.findById(r1.pedido_id);
    assert.equal(mirror.venta_id, r2.venta_id);

    const again = wooSvc.crearVentaDesdePedidoWoo(r1.pedido_id);
    assert.equal(again.created, false);
    assert.equal(again.venta_id, r2.venta_id);
  });
});

test('WooCommerce: la importación manual numera las ventas en orden cronológico, no inverso', async () => {
  await withIsolatedDb(async () => {
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_crono1234',
      consumer_secret: 'cs_crono5678',
      activo: 1,
    });

    // La API responde descendente (más nuevo primero), como en el sync manual.
    const ordenesDesc = [
      {
        id: 8802, number: '8802', status: 'completed',
        date_created: '2026-12-02T10:00:00', date_modified: '2026-12-02T10:00:00',
        total: '6000.00',
        billing: { first_name: 'Ana', last_name: 'Paz', email: 'ana@ejemplo.com' },
        line_items: [{ name: 'Item nuevo', quantity: 1, subtotal: '6000.00' }],
      },
      {
        id: 8801, number: '8801', status: 'completed',
        date_created: '2026-12-01T10:00:00', date_modified: '2026-12-01T10:00:00',
        total: '4000.00',
        billing: { first_name: 'Ana', last_name: 'Paz', email: 'ana@ejemplo.com' },
        line_items: [{ name: 'Item viejo', quantity: 1, subtotal: '4000.00' }],
      },
    ];

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/orders')) {
        assert.ok(u.includes('order=desc'), 'el sync manual sigue trayendo desc');
        return makeMockResponse(JSON.stringify(ordenesDesc));
      }
      return makeMockResponse('{}', 404);
    };
    try {
      const res = await wooSvc.importarPedidos({ page: 1, per_page: 100 });
      assert.equal(res.created, 2);
    } finally {
      globalThis.fetch = origFetch;
    }

    const ventaDe = (wooId) => {
      const mirror = wooSvc.wooPedidoRepo.query().where('woo_id', wooId).get();
      assert.ok(mirror?.venta_id, `pedido ${wooId} debe tener venta`);
      return ventaRepo.findById(mirror.venta_id);
    };
    const vieja = ventaDe(8801);
    const nueva = ventaDe(8802);
    assert.ok(vieja.numero.endsWith('-00000001'), `la primera desde el corte debe ser ..01, fue ${vieja.numero}`);
    assert.ok(nueva.numero.endsWith('-00000002'), `la ultima debe ser ..02, fue ${nueva.numero}`);
  });
});

test('WooCommerce P2: listWooPedidos soporta limit/offset y sin paginar devuelve todo', async () => {
  await withIsolatedDb(async () => {
    for (let i = 1; i <= 4; i++) {
      wooSvc.wooPedidoRepo.create({
        woo_id: 9100 + i,
        order_number: String(9100 + i),
        status: 'processing',
        date_created: `2026-12-0${i}T10:00:00`,
        total: i * 100,
      });
    }
    const todos = wooSvc.listWooPedidos();
    assert.equal(todos.length, 4);

    const pagina1 = wooSvc.listWooPedidos({ limit: 2, offset: 0 });
    assert.equal(pagina1.length, 2);
    assert.equal(Number(pagina1[0].woo_id), 9104);

    const pagina2 = wooSvc.listWooPedidos({ limit: 2, offset: 2 });
    assert.equal(pagina2.length, 2);
    assert.equal(Number(pagina2[0].woo_id), 9102);
    assert.equal(Number(pagina2[1].woo_id), 9101);
  });
});

test('WooCommerce backorders: el setting del producto gobierna la confirmación al importar sin stock', async () => {
  await withIsolatedDb(async () => {
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      activo: 1,
      auto_confirmar_venta: 1,
      auto_registrar_cobro: 0,
    });
    const pltId = prodSvc.createPlantilla({ nombre: 'Bota Back', codigo: 'BB-1', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    // Sin stock recepcionado: disponible = 0 para los tres casos.
    const pedido = (id) => wooSvc.procesarPedidoWoo({
      id,
      number: String(id),
      status: 'processing',
      date_created: '2026-12-05T10:00:00',
      total: '1000.00',
      prices_include_tax: false,
      total_tax: '0.00',
      billing: { first_name: 'Test', last_name: 'Backorder', email: 'back@test.com' },
      line_items: [{ product_id: 777, sku: 'BB-1', name: 'Bota Back', quantity: 2, subtotal: '1000.00' }],
    });

    productoRepo.update(prod.id, { sku: 'BB-1', woo_backorders: 'no' });
    const rNo = pedido(9301);
    assert.equal(rNo.created, true);
    assert.equal(ventaRepo.findById(rNo.venta_id).estado, 'Presupuesto');
    assert.equal(Number(wooSvc.wooPedidoRepo.findById(rNo.pedido_id).has_backorder), 1);

    productoRepo.update(prod.id, { woo_backorders: 'yes' });
    const rYes = pedido(9302);
    assert.equal(ventaRepo.findById(rYes.venta_id).estado, 'Confirmada');
    assert.equal(Number(wooSvc.wooPedidoRepo.findById(rYes.pedido_id).has_backorder), 1);

    productoRepo.update(prod.id, { woo_backorders: 'notify' });
    const rNotify = pedido(9303);
    const vNotify = ventaRepo.findById(rNotify.venta_id);
    assert.equal(vNotify.estado, 'Confirmada');
    assert.ok(vNotify.observaciones.includes('avisar al cliente'));
  });
});

test('WooCommerce multi-tienda: mismo cupón y mismo pedido en dos tiendas quedan aislados por tienda_id', async () => {
  await withIsolatedDb(async () => {
    const cfg1 = wooSvc.saveWooConfig({
      nombre_tienda: 'Tienda Uno',
      store_url: 'https://uno.ejemplo.com',
      consumer_key: 'ck_1',
      consumer_secret: 'cs_1',
      activo: 1,
      es_default: 1,
      auto_confirmar_venta: 0,
      auto_registrar_cobro: 0,
    });
    const cfg2 = wooSvc.saveWooConfig({
      crear_tienda: true,
      nombre_tienda: 'Tienda Dos',
      store_url: 'https://dos.ejemplo.com',
      consumer_key: 'ck_2',
      consumer_secret: 'cs_2',
      activo: 1,
      es_default: 0,
      auto_confirmar_venta: 0,
      auto_registrar_cobro: 0,
    });
    assert.ok(cfg1.id && cfg2.id && cfg1.id !== cfg2.id);

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      const code = u.includes('uno.ejemplo') ? 'UNO' : 'DOS';
      return makeMockResponse([{ id: 55, code, discount_type: 'percent', amount: '10', usage_count: 0 }]);
    };
    try {
      await wooSvc.importarCupones({ tienda_id: cfg1.id });
      await wooSvc.importarCupones({ tienda_id: cfg2.id });
      await wooSvc.importarCupones({ tienda_id: cfg1.id });
    } finally {
      globalThis.fetch = origFetch;
    }

    const cupones = wooSvc.wooCuponRepo.query().where('woo_id', 55).all();
    assert.equal(cupones.length, 2);
    assert.deepEqual(
      cupones.map(c => Number(c.tienda_id)).sort((a, b) => a - b),
      [Number(cfg1.id), Number(cfg2.id)].sort((a, b) => a - b),
    );
    assert.equal(cupones.find(c => Number(c.tienda_id) === Number(cfg1.id)).code, 'UNO');
    assert.equal(cupones.find(c => Number(c.tienda_id) === Number(cfg2.id)).code, 'DOS');

    const orden = () => ({
      id: 8800,
      number: '8800',
      status: 'processing',
      date_created: '2026-12-05T10:00:00',
      total: '1000.00',
      prices_include_tax: false,
      total_tax: '0.00',
      billing: { first_name: 'Multi', last_name: 'Tienda', email: 'multi@test.com' },
      line_items: [{ product_id: 999, sku: 'SKU-MULTI', name: 'Prod Multi', quantity: 1, subtotal: '1000.00' }],
    });
    const r1 = wooSvc.procesarPedidoWoo(orden(), wooSvc.getWooConfig({ unmask: true, tienda_id: cfg1.id }));
    const r2 = wooSvc.procesarPedidoWoo(orden(), wooSvc.getWooConfig({ unmask: true, tienda_id: cfg2.id }));
    assert.ok(r1.pedido_id && r2.pedido_id && r1.pedido_id !== r2.pedido_id);
    assert.equal(Number(wooSvc.wooPedidoRepo.findById(r1.pedido_id).tienda_id), Number(cfg1.id));
    assert.equal(Number(wooSvc.wooPedidoRepo.findById(r2.pedido_id).tienda_id), Number(cfg2.id));
  });
});

test('WooCommerce: procesar pedido indexa IDs de Mercado Pago desde meta keys', async () => {
  await withIsolatedDb(() => {
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_mpmeta1234',
      consumer_secret: 'cs_mpmeta1234',
      activo: 1,
      auto_confirmar_venta: 0,
      auto_registrar_cobro: 0,
    });

    const res = wooSvc.procesarPedidoWoo({
      id: 9100,
      number: '9100',
      status: 'cancelled',
      payment_method: 'woo-mercado-pago-basic',
      payment_method_title: 'Mercado Pago',
      total: '196500.00',
      meta_data: [
        { key: '_Mercado_Pago_Payment_IDs', value: '146247556995' },
        { key: 'Mercado Pago - 146247556995 - installments', value: '12' },
        { key: '_Mercado_Pago_Preference_IDs', value: '2941005783-abcdef123456' },
      ],
      line_items: [],
    }, wooSvc.getWooConfig({ unmask: true }));

    assert.equal(res.created, false);
    const ped = wooSvc.wooPedidoRepo.query().where('woo_id', 9100).get();
    assert.ok(ped);
    assert.equal(String(ped.mp_payment_id), '146247556995');
    assert.deepEqual(JSON.parse(ped.mp_payment_ids_json), ['146247556995']);
    assert.deepEqual(JSON.parse(ped.mp_preference_ids_json), ['2941005783-abcdef123456']);
  });
});

test('WooCommerce: el cobro directo de un pago MP guarda referencia y observación con el payment_id', async () => {
  await withIsolatedDb(() => {
    const cuentaId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Woo', tipo: 'billetera' });
    assert.ok(cuentaId);
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_mpcobro1234',
      consumer_secret: 'cs_mpcobro1234',
      activo: 1,
      auto_confirmar_venta: 1,
      auto_registrar_cobro: 1,
    });

    const res = wooSvc.procesarPedidoWoo({
      id: 9101,
      number: '9101',
      status: 'completed',
      date_created: '2026-12-01T10:00:00',
      date_paid: '2026-12-01T10:05:00',
      payment_method: 'woo-mercado-pago-basic',
      payment_method_title: 'Mercado Pago',
      currency: 'ARS',
      total: '196500.00',
      billing: {
        first_name: 'Ana',
        last_name: 'Pérez',
        email: 'ana.mp@test.com',
        address_1: 'Av. Siempre Viva 123',
        city: 'Córdoba',
        state: 'X',
        postcode: '5000',
        country: 'AR',
        phone: '3515550001',
      },
      meta_data: [
        { key: '_Mercado_Pago_Payment_IDs', value: '146247556995' },
        { key: '_billing_dni', value: '30123456' },
      ],
      line_items: [{ name: 'Bota MP', quantity: 1, subtotal: '196500.00', total: '196500.00' }],
    }, wooSvc.getWooConfig({ unmask: true }));

    assert.equal(res.created, true);
    assert.ok(res.cobro_id);
    const cobros = cobroRepo.findWhere({ venta_id: res.venta_id });
    assert.equal(cobros.length, 1);
    assert.ok(String(cobros[0].observaciones || '').includes('Pago Mercado Pago 146247556995'));

    const lineas = new BaseRepository({ model: MODELS.cobro_lineas }).findWhere({ cobro_id: res.cobro_id });
    assert.equal(lineas.length, 1);
    assert.equal(String(lineas[0].referencia), '146247556995');
  });
});

test('WooCommerce: la ubicación de stock no puede ser virtual', async () => {
  await withIsolatedDb(async () => {
    const virt = ubicacionRepo.query().where('codigo', 'VIRT-CLI').get()
      || ubicacionRepo.query().where('tipo', 'virtual').get();
    assert.ok(virt, 'existe una ubicación virtual sembrada');
    assert.throws(
      () => wooSvc.saveWooConfig({ store_url: 'https://tienda.ejemplo.com', ubicacion_stock_id: virt.id, crear_tienda: true }),
      /interna o dedicada/,
    );
    const dep = ubicacionRepo.query().where('tipo', 'interna').get();
    const saved = wooSvc.saveWooConfig({ store_url: 'https://tienda.ejemplo.com', ubicacion_stock_id: dep.id, crear_tienda: true });
    assert.equal(Number(saved.ubicacion_stock_id), Number(dep.id));
  });
});
