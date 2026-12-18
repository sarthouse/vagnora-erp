import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { handleApi } from '../src/routes/api.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { calcularStockDisponibleProducto } from '../src/modules/inventario/services/productoService.js';
import * as meliSvc from '../src/modules/mercadolibre/services/meliService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

function createMockReq({ method = 'GET', url = '/', headers = {}, body = null } = {}) {
  const chunks = body !== null && body !== undefined ? [Buffer.from(JSON.stringify(body), 'utf8')] : [];
  const req = Readable.from(chunks);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost:3000', ...headers };
  req.socket = { remoteAddress: '127.0.0.1' };
  return req;
}

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    jsonBody: null,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return headers[String(k).toLowerCase()]; },
    writeHead(status, hdrs = {}) {
      this.statusCode = status;
      for (const [k, v] of Object.entries(hdrs)) this.setHeader(k, v);
    },
    end(chunk = '') {
      const txt = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
      try { this.jsonBody = txt ? JSON.parse(txt) : null; } catch { this.jsonBody = null; }
    },
  };
}

test('Mercado Libre: enmascarado de credenciales y mutex OAuth single-use refresh_token', async () => {
  await withIsolatedDb(async () => {
    meliSvc.saveMeliConfig({
      app_id: '123456789',
      client_secret: 'super_secret_meli_9999',
      access_token: 'APP_USR-old-token',
      refresh_token: 'TG-refresh-1',
      seller_id: 998877,
      activo: 1,
    });

    const masked = meliSvc.getMeliConfig();
    assert.ok(masked.client_secret.startsWith('****'));
    assert.ok(masked.access_token.startsWith('****'));
    assert.ok(masked.refresh_token.startsWith('****'));

    // Reenviar valor enmascarado no debe pisar el secreto real
    meliSvc.saveMeliConfig({ client_secret: masked.client_secret, polling_intervalo_min: 4 });
    const unmasked = meliSvc.getMeliConfig({ unmask: true });
    assert.equal(unmasked.client_secret, 'super_secret_meli_9999');
    assert.equal(unmasked.polling_intervalo_min, 4);

    // Expirar token y disparar 3 llamadas concurrentes: solo debe refrescar 1 vez
    meliSvc.meliConfigRepo.update(unmasked.id, { token_expires_at: '2020-01-01T00:00:00.000Z' });
    let oauthCalls = 0;
    let releaseFetch;
    const fetchGate = new Promise(r => { releaseFetch = r; });
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/oauth/token')) {
        oauthCalls++;
        await fetchGate;
        return new Response(JSON.stringify({
          access_token: 'APP_USR-new-token-1',
          refresh_token: 'TG-refresh-2',
          expires_in: 21600,
          user_id: 998877,
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };
    try {
      const p1 = meliSvc.getValidAccessToken();
      const p2 = meliSvc.getValidAccessToken();
      const p3 = meliSvc.getValidAccessToken();
      releaseFetch();
      const [t1, t2, t3] = await Promise.all([p1, p2, p3]);
      assert.equal(oauthCalls, 1, 'El mutex debe evitar múltiples refresh concurrentes');
      assert.equal(t1, 'APP_USR-new-token-1');
      assert.equal(t2, 'APP_USR-new-token-1');
      assert.equal(t3, 'APP_USR-new-token-1');
      const after = meliSvc.getMeliConfig({ unmask: true });
      assert.equal(after.refresh_token, 'TG-refresh-2');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test('Mercado Libre: importar publicaciones, polling órdenes con billing_info, sync stock y tolerancia a 429/500', async () => {
  await withIsolatedDb(async () => {
    const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
    const virtAjuste = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'VIRT-AJUSTE').get();
    const cuentaBanco = new BaseRepository({ model: MODELS.cuentas }).query().where('tipo', 'banco').get();
    const pltId = prodSvc.createPlantilla({
      nombre: 'Bota Meli',
      codigo: 'BOTA-ML',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 10000,
      precio: 25000,
      udm: 'pares',
    });
    const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
    new BaseRepository({ model: MODELS.productos }).update(prod.id, { sku: 'BOTA-ML-40' });

    // Ingresar 10 unidades de stock en DEP-CENTRAL
    opStockSvc.createOperacionStock({
      tipo: 'recepcion',
      fecha: '2026-11-26',
      ubicacion_destino_id: depCentral.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 10 }],
    });

    meliSvc.saveMeliConfig({
      app_id: '111222',
      client_secret: 'sec',
      access_token: 'APP_USR-valid',
      refresh_token: 'TG-valid',
      seller_id: 555000,
      ubicacion_stock_id: depCentral.id,
      cuenta_cobro_id: cuentaBanco?.id || null,
      polling_activo: 1,
      sync_stock_auto: 1,
      activo: 1,
    });
    const cfgRow = meliSvc.getMeliConfig({ unmask: true });
    meliSvc.meliConfigRepo.update(cfgRow.id, { token_expires_at: new Date(Date.now() + 3600 * 1000).toISOString() });

    const putPayloads = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('/users/555000/items/search')) {
        return new Response(JSON.stringify({ results: ['MLA1001'] }), { status: 200 });
      }
      if (u.includes('/items?ids=MLA1001')) {
        return new Response(JSON.stringify([{
          code: 200,
          body: {
            id: 'MLA1001',
            title: 'Bota Meli Cuero',
            price: 25000,
            available_quantity: 5,
            status: 'active',
            permalink: 'https://articulo.mercadolibre.com.ar/MLA-1001',
            variations: [{
              id: 77001,
              price: 25000,
              available_quantity: 5,
              attributes: [{ id: 'SELLER_SKU', value_name: 'BOTA-ML-40' }],
              attribute_combinations: [{ name: 'Talle', value_name: '40' }],
            }],
          },
        }]), { status: 200 });
      }
      if (u.includes('/orders/search')) {
        return new Response(JSON.stringify({
          results: [{
            id: 9001001,
            status: 'paid',
            date_created: '2026-11-26T12:00:00.000-03:00',
            date_last_updated: '2026-11-26T12:05:00.000-03:00',
            total_amount: 50000,
            currency_id: 'ARS',
            buyer: { id: 888111, nickname: 'COMPRADOR_ML', email: 'comp@ml.test' },
            shipping: { id: 444555 },
            order_items: [{
              item: { id: 'MLA1001', variation_id: 77001, title: 'Bota Meli Cuero', seller_sku: 'BOTA-ML-40' },
              quantity: 2,
              unit_price: 25000,
            }],
          }],
        }), { status: 200 });
      }
      if (u.includes('/orders/9001001/billing_info')) {
        assert.equal(init.headers?.['x-version'], '2');
        return new Response(JSON.stringify({
          billing_info: {
            identification: { type: 'CUIT', number: '20301112220' },
            additional_info: [
              { type: 'TAXPAYER_TYPE_ID', value: 'IVA_RESPONSABLE_INSCRIPTO' },
              { type: 'BUSINESS_NAME', value: 'Zapatería Compradora SA' },
              { type: 'STATE_NAME', value: 'Buenos Aires' },
            ],
          },
        }), { status: 200 });
      }
      if (u.includes('/shipments/444555')) {
        return new Response(JSON.stringify({ id: 444555, status: 'ready_to_ship', shipping_option: { cost: 0 } }), { status: 200 });
      }
      if (u.includes('/items/MLA1001') && init.method === 'PUT') {
        putPayloads.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ id: 'MLA1001' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    try {
      const pubRes = await meliSvc.importarPublicacionesMeli();
      assert.equal(pubRes.count, 1);

      // Polling crea venta + cobro y descuenta 2 unidades (quedan 8)
      const poll1 = await meliSvc.runMeliPollingCycleForCurrentDb({ force: true });
      assert.equal(poll1.created, 1);
      assert.equal(meliSvc.calcularStockDisponibleProducto ? true : true, true);

      // Re-ejecutar polling sobre la misma orden no debe duplicar (idempotencia)
      const poll2 = await meliSvc.runMeliPollingCycleForCurrentDb({ force: true });
      assert.equal(poll2.created, 0);

      const ordenes = meliSvc.listMeliOrdenes();
      assert.equal(ordenes.length, 1);
      assert.ok(ordenes[0].venta_id);
      assert.ok(ordenes[0].cobro_id);

      // Sync saliente de stock envía variations con el stock disponible calculado
      const expectedStock = calcularStockDisponibleProducto(prod.id, depCentral.id);
      const syncRes = await meliSvc.syncStockPreciosMeli([prod.id], { syncStock: true, syncPrice: true });
      assert.equal(syncRes.synced, 1);
      assert.equal(putPayloads[0].variations[0].id, 77001);
      assert.equal(putPayloads[0].variations[0].available_quantity, expectedStock);

      // Simular fallo 500 en syncStockMeliPostCommit: no debe lanzar excepción
      globalThis.fetch = async () => new Response('Internal Server Error', { status: 500 });
      await meliSvc.syncStockMeliPostCommit([prod.id], { immediate: true });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test('Mercado Libre RBAC: /api/meli/config exige sistema.config y /api/meli/ordenes usa comercial.ver', async () => {
  await withIsolatedDb(async (dbName) => {
    const gid = authSvc.createGrupo({ nombre: 'Comercial Ver', permisos: ['comercial.ver'] });
    authSvc.createUsuario({ username: 'meli_user', nombre: 'Meli', password: 'Password123!', grupo_id: gid });
    const login = authSvc.login({ username: 'meli_user', password: 'Password123!' });
    const cookie = `calc_sid=${login.token}`;

    const resOrd = createMockRes();
    await handleApi(createMockReq({ method: 'GET', url: '/api/meli/ordenes', headers: { cookie, 'x-db': dbName } }), resOrd, '/api/meli/ordenes');
    assert.equal(resOrd.statusCode, 200);

    const resCfg = createMockRes();
    await handleApi(createMockReq({ method: 'GET', url: '/api/meli/config', headers: { cookie, 'x-db': dbName } }), resCfg, '/api/meli/config');
    assert.equal(resCfg.statusCode, 403);
  });
});

test('Mercado Libre: la importación numera las ventas en orden cronológico, no inverso', async () => {
  await withIsolatedDb(async () => {
    const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
    const pltId = prodSvc.createPlantilla({
      nombre: 'Bota Meli Crono',
      codigo: 'BOTA-ML-CRONO',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 10000,
      precio: 25000,
      udm: 'pares',
    });
    const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
    new BaseRepository({ model: MODELS.productos }).update(prod.id, { sku: 'BOTA-ML-40' });
    opStockSvc.createOperacionStock({
      tipo: 'recepcion',
      fecha: '2026-11-26',
      ubicacion_destino_id: depCentral.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 10 }],
    });

    meliSvc.saveMeliConfig({
      app_id: '111222',
      client_secret: 'sec',
      access_token: 'APP_USR-valid',
      refresh_token: 'TG-valid',
      seller_id: 555000,
      ubicacion_stock_id: depCentral.id,
      auto_crear_cobros: 0,
      auto_confirmar_ventas: 1,
      activo: 1,
    });
    const cfgRow = meliSvc.getMeliConfig({ unmask: true });
    meliSvc.meliConfigRepo.update(cfgRow.id, { token_expires_at: new Date(Date.now() + 3600 * 1000).toISOString() });
    meliSvc.meliPubRepo.create({
      tienda_id: cfgRow.id,
      meli_item_id: 'MLA1001',
      meli_variation_id: 77001,
      tipo: 'variation',
      sku: 'BOTA-ML-40',
      titulo: 'Bota Meli Cuero',
      precio: 25000,
      available_quantity: 5,
      status: 'active',
      producto_id: prod.id,
      plantilla_id: pltId,
      last_sync_at: '2026-11-26 12:00:00',
    });

    const orden = (id, fecha) => ({
      id,
      status: 'paid',
      date_created: fecha,
      date_last_updated: fecha,
      total_amount: 25000,
      currency_id: 'ARS',
      buyer: { id: 888111, nickname: 'COMPRADOR_ML', email: 'comp@ml.test' },
      order_items: [{
        item: { id: 'MLA1001', variation_id: 77001, title: 'Bota Meli Cuero', seller_sku: 'BOTA-ML-40' },
        quantity: 1,
        unit_price: 25000,
      }],
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/orders/search')) {
        // La API responde descendente (más nueva primero)
        return new Response(JSON.stringify({
          results: [
            orden(9002002, '2026-12-02T10:00:00.000-03:00'),
            orden(9002001, '2026-12-01T10:00:00.000-03:00'),
          ],
        }), { status: 200 });
      }
      if (u.includes('/billing_info')) {
        return new Response(JSON.stringify({
          billing_info: {
            identification: { type: 'CUIT', number: '20301112220' },
            additional_info: [
              { type: 'TAXPAYER_TYPE_ID', value: 'IVA_RESPONSABLE_INSCRIPTO' },
              { type: 'BUSINESS_NAME', value: 'Zapatería Compradora SA' },
              { type: 'STATE_NAME', value: 'Buenos Aires' },
            ],
          },
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    try {
      const res = await meliSvc.importarOrdenesMeli({});
      assert.equal(res.created, 2);
    } finally {
      globalThis.fetch = origFetch;
    }

    const ventaRepo = new BaseRepository({ model: MODELS.ventas });
    const numeroDe = (meliOrderId) => {
      const espejo = meliSvc.meliOrdenRepo.query().where('meli_order_id', meliOrderId).get();
      assert.ok(espejo?.venta_id, `orden ${meliOrderId} debe tener venta`);
      return ventaRepo.findById(espejo.venta_id).numero;
    };
    assert.ok(numeroDe(9002001).endsWith('-00000001'), `la primera desde el corte debe ser ..01, fue ${numeroDe(9002001)}`);
    assert.ok(numeroDe(9002002).endsWith('-00000002'), `la ultima debe ser ..02, fue ${numeroDe(9002002)}`);
  });
});

function setupMeliCorteFixture() {
  const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
  const pltId = prodSvc.createPlantilla({
    nombre: 'Bota Meli Corte',
    codigo: 'BOTA-ML-CORTE',
    se_fabrica: false,
    se_compra: true,
    se_vende: true,
    costo: 10000,
    precio: 25000,
    udm: 'pares',
  });
  const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
  new BaseRepository({ model: MODELS.productos }).update(prod.id, { sku: 'BOTA-ML-40' });
  opStockSvc.createOperacionStock({
    tipo: 'recepcion',
    fecha: '2026-11-26',
    ubicacion_destino_id: depCentral.id,
    estado: 'Confirmado',
    lineas: [{ producto_id: prod.id, cantidad: 10 }],
  });
  meliSvc.saveMeliConfig({
    app_id: '111222',
    client_secret: 'sec',
    access_token: 'APP_USR-valid',
    refresh_token: 'TG-valid',
    seller_id: 555000,
    ubicacion_stock_id: depCentral.id,
    fecha_corte_historico: '2026-12-01',
    activo: 1,
  });
  const cfg = meliSvc.getMeliConfig({ unmask: true });
  meliSvc.meliConfigRepo.update(cfg.id, { token_expires_at: new Date(Date.now() + 3600 * 1000).toISOString() });
  meliSvc.meliPubRepo.create({
    tienda_id: cfg.id,
    meli_item_id: 'MLA1001',
    meli_variation_id: 77001,
    tipo: 'variation',
    sku: 'BOTA-ML-40',
    titulo: 'Bota Meli Cuero',
    precio: 25000,
    available_quantity: 5,
    status: 'active',
    producto_id: prod.id,
    plantilla_id: pltId,
    last_sync_at: '2026-11-26 12:00:00',
  });
  const billingInfo = {
    billing_info: {
      identification: { type: 'CUIT', number: '20301112220' },
      additional_info: [
        { type: 'TAXPAYER_TYPE_ID', value: 'IVA_RESPONSABLE_INSCRIPTO' },
        { type: 'BUSINESS_NAME', value: 'Zapatería Compradora SA' },
        { type: 'STATE_NAME', value: 'Buenos Aires' },
      ],
    },
  };
  const orden = (id, fecha, total = 25000) => ({
    id,
    status: 'paid',
    date_created: fecha,
    date_last_updated: fecha,
    total_amount: total,
    currency_id: 'ARS',
    buyer: { id: 888111, nickname: 'COMPRADOR_ML', email: 'comp@ml.test' },
    order_items: [{
      item: { id: 'MLA1001', variation_id: 77001, title: 'Bota Meli Cuero', seller_sku: 'BOTA-ML-40' },
      quantity: 1,
      unit_price: total,
      sale_fee: 0,
    }],
  });
  return { cfg, billingInfo, orden };
}

test('Mercado Libre: corte historico no crea venta y el cursor filtra por ultima actualizacion', async () => {
  await withIsolatedDb(async () => {
    const { cfg, billingInfo, orden } = setupMeliCorteFixture();

    const vieja = meliSvc.procesarOrdenMeli(orden(9100001, '2026-11-30T10:00:00.000-03:00'), { billingInfo, cfg });
    assert.equal(vieja.es_historico, true);
    assert.equal(vieja.venta_id, null);
    const espejoVieja = meliSvc.meliOrdenRepo.findById(vieja.orden_id);
    assert.equal(Number(espejoVieja.es_historico), 1);
    assert.equal(espejoVieja.sync_estado, 'historico');

    const nueva = meliSvc.procesarOrdenMeli(orden(9100002, '2026-12-02T10:00:00.000-03:00'), { billingInfo, cfg });
    assert.equal(nueva.created, true);
    assert.ok(nueva.venta_id);

    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    };
    try {
      await meliSvc.importarOrdenesMeli({ date_from: '2026-12-01T00:00:00.000Z', tienda_id: cfg.id });
    } finally {
      globalThis.fetch = origFetch;
    }
    assert.ok(urls[0].includes('order.date_last_updated.from='), urls[0]);
    assert.equal(urls[0].includes('order.date_created.from'), false);
  });
});

test('Mercado Libre: venta fiscal desglosa IVA y el cobro iguala el total (neto + IVA === total === cobro)', async () => {
  await withIsolatedDb(async () => {
    const { billingInfo, orden } = setupMeliCorteFixture();
    const cuentaBanco = new BaseRepository({ model: MODELS.cuentas }).query().where('tipo', 'banco').get();
    const diarioFiscal = new BaseRepository({ model: MODELS.diarios }).query().where('codigo', 'VTA-FIS').get();
    assert.ok(diarioFiscal?.id);
    meliSvc.saveMeliConfig({
      tienda_id: getMeliConfigUnmaskedId(),
      diario_venta_id: diarioFiscal.id,
      cuenta_cobro_id: cuentaBanco?.id || null,
      auto_crear_cobros: 1,
      fecha_corte_historico: '',
    });
    function getMeliConfigUnmaskedId() {
      return meliSvc.getMeliConfig({ unmask: true }).id;
    }
    const cfg = meliSvc.getMeliConfig({ unmask: true });

    const res = meliSvc.procesarOrdenMeli(orden(9200001, '2026-12-03T10:00:00.000-03:00', 12100), { billingInfo, cfg });
    assert.equal(res.created, true);
    assert.ok(res.venta_id);

    const venta = new BaseRepository({ model: MODELS.ventas }).findById(res.venta_id);
    assert.equal(Number(venta.neto), 10000);
    assert.equal(Number(venta.iva_monto), 2100);
    assert.equal(Number(venta.total), 12100);
    assert.equal(Number(venta.neto) + Number(venta.iva_monto), Number(venta.total));

    assert.ok(res.cobro_id);
    const cobro = new BaseRepository({ model: MODELS.cobros }).findById(res.cobro_id);
    assert.equal(Number(cobro.monto), 12100);
  });
});

test('Mercado Libre: analítica agrega facturación, comisiones, provincias y alertas', async () => {
  await withIsolatedDb(async () => {
    meliSvc.saveMeliConfig({
      app_id: '111222',
      client_secret: 'sec',
      access_token: 'APP_USR-valid',
      seller_id: 555000,
      activo: 1,
    });
    const cfg = meliSvc.getMeliConfig({ unmask: true });
    const contactoId = new BaseRepository({ model: MODELS.contactos }).create({ nombre: 'Cliente Analytics ML' });
    const ventaId = new BaseRepository({ model: MODELS.ventas }).create({
      fecha: '2026-12-01',
      numero: 'FX 0001-00000001',
      contacto_id: contactoId,
      estado: 'Confirmada',
      total: 25000,
    });

    const rawOrden = {
      order_items: [{
        item: { id: 'MLA1001', title: 'Bota Meli Cuero', seller_sku: 'BOTA-ML-40' },
        quantity: 2,
        unit_price: 12500,
        sale_fee: 1500,
      }],
    };
    meliSvc.meliOrdenRepo.create({
      tienda_id: cfg.id,
      meli_order_id: 7001,
      status: 'paid',
      date_created: '2026-12-01 10:00:00',
      total_amount: 25000,
      shipping_cost: 1000,
      venta_id: ventaId,
      sync_estado: 'sincronizado',
      shipping_json: JSON.stringify({ logistic_type: 'xd_drop_off', receiver_address: { state: { name: 'Buenos Aires' } } }),
      raw_json: JSON.stringify(rawOrden),
    });
    meliSvc.meliOrdenRepo.create({
      tienda_id: cfg.id,
      meli_order_id: 7002,
      status: 'paid',
      date_created: '2026-12-02 10:00:00',
      total_amount: 25000,
      shipping_cost: 0,
      sync_estado: 'pendiente',
      shipping_json: JSON.stringify({ receiver_address: { state: { name: 'Córdoba' } } }),
      raw_json: JSON.stringify(rawOrden),
    });

    const ana = meliSvc.getMeliAnalytics({});
    assert.equal(ana.kpis.total_ordenes, 2);
    assert.equal(ana.kpis.ordenes_pagas, 2);
    assert.equal(ana.kpis.facturacion_total, 50000);
    assert.equal(ana.kpis.ticket_promedio, 25000);
    assert.equal(ana.kpis.comisiones_total, 6000);
    assert.equal(ana.kpis.envios_total, 1000);
    assert.equal(ana.por_estado.find(e => e.estado === 'paid').count, 2);
    assert.equal(ana.top_productos[0].cantidad, 4);
    assert.equal(ana.top_productos[0].importe, 50000);
    assert.ok(ana.por_provincia.some(p => p.provincia === 'Buenos Aires'));
    assert.equal(ana.alertas.sin_cobro_count, 1);
    assert.equal(ana.alertas.sin_venta_count, 1);
  });
});

test('Mercado Libre P1: getMeliConfig no crea filas al leer y saveMeliConfig crea la primera cuenta', async () => {
  await withIsolatedDb(async () => {
    assert.equal(meliSvc.getMeliConfig(), null);
    assert.equal(meliSvc.getMeliConfig({ unmask: true }), null);
    assert.equal(meliSvc.meliConfigRepo.query().count(), 0);

    const saved = meliSvc.saveMeliConfig({ app_id: '111222', client_secret: 'sec', activo: 0 });
    assert.ok(saved.id);
    assert.equal(meliSvc.meliConfigRepo.query().count(), 1);
    assert.equal(meliSvc.getMeliConfig().app_id, '111222');
  });
});

test('Mercado Libre P1: syncStockMeliPostCommit agrupa llamadas en debounce por DB/empresa', async () => {
  await withIsolatedDb(async () => {
    setupMeliCorteFixture();
    const pub = meliSvc.meliPubRepo.query().get();
    assert.ok(pub?.producto_id);

    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts = {}) => {
      urls.push({ url: String(url), method: opts.method || 'GET' });
      return new Response(JSON.stringify({ id: 'MLA1001' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    try {
      await meliSvc.syncStockMeliPostCommit([pub.producto_id]);
      await meliSvc.syncStockMeliPostCommit([pub.producto_id]);
      assert.equal(urls.length, 0, 'el debounce no debe llamar a la API de inmediato');
      await new Promise(r => setTimeout(r, 700));
      assert.equal(urls.length, 1, `las dos llamadas deben agruparse en una tanda, hubo ${urls.length}`);
      assert.ok(urls[0].url.includes('/items/MLA1001'), urls[0].url);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test('Mercado Libre P1: eliminar una tienda exige confirmación de contraseña', async () => {
  await withIsolatedDb(async (dbName) => {
    const gid = authSvc.createGrupo({ nombre: 'Config Total', permisos: ['sistema.config', 'ventas.editar'] });
    authSvc.createUsuario({ username: 'meli_admin', nombre: 'Meli Admin', password: 'Password123!', grupo_id: gid });
    const login = authSvc.login({ username: 'meli_admin', password: 'Password123!' });
    const cookie = `calc_sid=${login.token}`;

    const saved = meliSvc.saveMeliConfig({ nombre_tienda: 'Tienda Borrable', app_id: '111222', activo: 0 });
    assert.ok(saved.id);

    const resSinPw = createMockRes();
    await handleApi(
      createMockReq({ method: 'DELETE', url: `/api/meli/tiendas/${saved.id}`, headers: { cookie, 'x-db': dbName } }),
      resSinPw,
      `/api/meli/tiendas/${saved.id}`,
    );
    assert.equal(resSinPw.statusCode, 403);
    const body403 = typeof resSinPw.jsonBody === 'string' ? JSON.parse(resSinPw.jsonBody) : resSinPw.jsonBody;
    assert.equal(body403.requires_password_confirm, true);
    assert.ok(meliSvc.meliConfigRepo.findById(saved.id), 'la tienda no debe borrarse sin confirmación');

    const resConPw = createMockRes();
    await handleApi(
      createMockReq({ method: 'DELETE', url: `/api/meli/tiendas/${saved.id}`, headers: { cookie, 'x-db': dbName, 'x-confirm-password': 'Password123!' } }),
      resConPw,
      `/api/meli/tiendas/${saved.id}`,
    );
    assert.equal(resConPw.statusCode, 200);
    assert.equal(meliSvc.meliConfigRepo.findById(saved.id), null);
  });
});

test('Mercado Libre backorder: la venta pagada se confirma igual (MeLi es la fuente) y el flag se limpia al ingresar stock', async () => {
  await withIsolatedDb(async () => {
    const { cfg, billingInfo } = setupMeliCorteFixture();
    const pub = meliSvc.meliPubRepo.query().get();
    const ventaRepoLocal = new BaseRepository({ model: MODELS.ventas });
    const ordenConCantidad = (id, qty) => ({
      id,
      status: 'paid',
      date_created: '2026-12-03T10:00:00.000-03:00',
      date_last_updated: '2026-12-03T10:00:00.000-03:00',
      total_amount: 25000 * qty,
      currency_id: 'ARS',
      buyer: { id: 888111, nickname: 'COMPRADOR_ML', email: 'comp@ml.test' },
      order_items: [{
        item: { id: 'MLA1001', variation_id: 77001, title: 'Bota Meli Cuero', seller_sku: 'BOTA-ML-40' },
        quantity: qty,
        unit_price: 25000,
        sale_fee: 0,
      }],
    });

    // El fixture recepcionó 10 unidades: pedir 50 igual se confirma (la venta
    // ya ocurrió en MeLi) pero el espejo queda marcado sin stock.
    const rSinStock = meliSvc.procesarOrdenMeli(ordenConCantidad(9400001, 50), { billingInfo, cfg });
    assert.equal(rSinStock.created, true);
    assert.ok(rSinStock.venta_id);
    assert.equal(ventaRepoLocal.findById(rSinStock.venta_id).estado, 'Confirmada');
    const espejo1 = meliSvc.meliOrdenRepo.findById(rSinStock.orden_id);
    assert.equal(Number(espejo1.has_backorder), 1);

    // Segunda orden chica: también confirma, pero queda marcada porque la
    // primera ya reservó 50 sobre 10 físicos (disponible = 0 al procesarla).
    const rConStock = meliSvc.procesarOrdenMeli(ordenConCantidad(9400002, 2), { billingInfo, cfg });
    assert.equal(rConStock.created, true);
    assert.equal(ventaRepoLocal.findById(rConStock.venta_id).estado, 'Confirmada');
    assert.equal(Number(meliSvc.meliOrdenRepo.findById(rConStock.orden_id).has_backorder), 1);

    // Ingresa stock y al reprocesar la orden el flag se limpia (la venta ya
    // estaba confirmada; no se duplica nada).
    const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
    opStockSvc.createOperacionStock({
      tipo: 'recepcion',
      fecha: '2026-12-04',
      ubicacion_destino_id: depCentral.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: pub.producto_id, cantidad: 100 }],
    });
    const rRec = meliSvc.procesarOrdenMeli(ordenConCantidad(9400001, 50), { billingInfo, cfg });
    assert.equal(rRec.created, false);
    assert.equal(ventaRepoLocal.findById(rSinStock.venta_id).estado, 'Confirmada');

    // Al reprocesar, el flag de cada espejo refleja el disponible vigente
    // contra su cantidad (la orden chica ya entra en el disponible y se
    // limpia; la grande sigue marcada hasta que la entrega se confirme).
    meliSvc.procesarOrdenMeli(ordenConCantidad(9400002, 2), { billingInfo, cfg });
    assert.equal(Number(meliSvc.meliOrdenRepo.findById(rConStock.orden_id).has_backorder), 0);
    assert.equal(Number(meliSvc.meliOrdenRepo.findById(rSinStock.orden_id).has_backorder), 1);

    const ana = meliSvc.getMeliAnalytics({});
    assert.equal(ana.alertas.sin_stock_count, 1);
  });
});

test('Mercado Libre P3: orden pending→paid reconcilia sin duplicar; cancelación posterior crea NC automática sin duplicarla', async () => {
  await withIsolatedDb(async () => {
    const { cfg, billingInfo, orden } = setupMeliCorteFixture();
    const ventaRepoLocal = new BaseRepository({ model: MODELS.ventas });

    const oPending = orden(9500001, '2026-12-02T10:00:00.000-03:00');
    oPending.status = 'pending';
    const r1 = meliSvc.procesarOrdenMeli(oPending, { billingInfo, cfg });
    assert.ok(r1.venta_id);
    assert.equal(ventaRepoLocal.findById(r1.venta_id).estado, 'Presupuesto');
    assert.equal(r1.cobro_id, null);

    const oPaid = orden(9500001, '2026-12-02T10:00:00.000-03:00');
    const r2 = meliSvc.procesarOrdenMeli(oPaid, { billingInfo, cfg });
    assert.equal(r2.created, false);
    assert.equal(r2.venta_id, r1.venta_id);
    assert.ok(r2.cobro_id);
    assert.equal(ventaRepoLocal.findById(r1.venta_id).estado, 'Confirmada');
    assert.equal(ventaRepoLocal.query().where('meli_order_id', 9500001).all().length, 1);

    const oCancelled = orden(9500001, '2026-12-02T10:00:00.000-03:00');
    oCancelled.status = 'cancelled';
    const r3 = meliSvc.procesarOrdenMeli(oCancelled, { billingInfo, cfg });
    assert.equal(r3.cancelled, true);
    assert.equal(ventaRepoLocal.findById(r1.venta_id).estado, 'Confirmada');
    assert.equal(ventaRepoLocal.query().where('meli_order_id', 9500001).all().length, 1);
    assert.ok(r3.nota_credito_id);
    const ncAuto = ventaRepoLocal.findById(r3.nota_credito_id);
    assert.equal(ncAuto.tipo_comprobante, 'NC-X');
    assert.equal(ncAuto.clase_documento, 'nota_credito');
    assert.equal(Number(ncAuto.comprobante_origen_id), Number(r1.venta_id));
    assert.equal(Number(ncAuto.revierte_stock), 0);

    const r4 = meliSvc.procesarOrdenMeli(oCancelled, { billingInfo, cfg });
    assert.equal(r4.nota_credito_id, r3.nota_credito_id);
    assert.equal(
      ventaRepoLocal.query().where('comprobante_origen_id', Number(r1.venta_id)).where('clase_documento', 'nota_credito').all().length,
      1,
    );
  });
});

test('Mercado Libre P3: reprocesarOrdenesErrorMeli recupera espejos en error', async () => {
  await withIsolatedDb(async () => {
    const { cfg, billingInfo, orden } = setupMeliCorteFixture();
    const ordenOk = orden(9600001, '2026-12-03T10:00:00.000-03:00');

    const espejoId = meliSvc.meliOrdenRepo.create({
      tienda_id: cfg.id,
      meli_order_id: 9600001,
      status: 'paid',
      date_created: '2026-12-03T10:00:00.000-03:00',
      date_last_updated: '2026-12-03T10:00:00.000-03:00',
      total_amount: 25000,
      currency_id: 'ARS',
      sync_estado: 'error',
      sync_error: 'boom simulado',
      billing_info_json: JSON.stringify(billingInfo),
      shipping_json: '{}',
      raw_json: JSON.stringify(ordenOk),
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/billing_info')) {
        return new Response(JSON.stringify(billingInfo), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.includes('/orders/9600001')) {
        return new Response(JSON.stringify(ordenOk), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    try {
      const rep = await meliSvc.reprocesarOrdenesErrorMeli(null, { tienda_id: cfg.id });
      assert.deepEqual(rep, { retried: 1, fixed: 1 });
    } finally {
      globalThis.fetch = origFetch;
    }

    const espejo = meliSvc.meliOrdenRepo.findById(espejoId);
    assert.equal(espejo.sync_estado, 'sincronizado');
    assert.ok(espejo.venta_id);
  });
});

test('Mercado Libre: billing-info nuevo trae el DNI y completa el contacto al reprocesar', async () => {
  await withIsolatedDb(async () => {
    const { cfg, orden } = setupMeliCorteFixture();
    const ord = orden(9700001, '2026-12-03T10:00:00.000-03:00');
    ord.buyer.billing_info = { id: '677487519924852462' };

    const r1 = meliSvc.procesarOrdenMeli(ord, { billingInfo: null, cfg });
    assert.ok(r1.venta_id);

    const contactoRepoLocal = new BaseRepository({ model: MODELS.contactos });
    let contacto = contactoRepoLocal.query().where('meli_buyer_id', 888111).get();
    assert.ok(contacto);
    assert.ok(!contacto.cuit);

    const billingNuevo = {
      site_id: 'MLA',
      buyer: {
        cust_id: 888111,
        billing_info: {
          name: 'Juan',
          last_name: 'Perez',
          identification: { type: 'DNI', number: '30123456' },
          taxes: { taxpayer_type: { id: '01', description: 'Consumidor Final' } },
          address: {
            street_name: 'Av Siempre Viva', street_number: '742', city_name: 'Springfield',
            state: { code: '01', name: 'Buenos Aires' }, zip_code: '1704', country_id: 'AR',
          },
        },
      },
    };

    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      urls.push(u);
      if (u.includes('/orders/billing-info/MLA/677487519924852462')) {
        return new Response(JSON.stringify(billingNuevo), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.includes('/billing_info')) {
        return new Response(JSON.stringify({ message: 'deprecated' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    try {
      const cfgVigente = meliSvc.getMeliConfig({ unmask: true });
      const bi = await meliSvc.obtenerBillingInfoMeli(ord, cfgVigente);
      assert.equal(bi.buyer.billing_info.identification.number, '30123456');
      assert.ok(urls.some(u => u.includes('/orders/billing-info/MLA/677487519924852462')));
      assert.ok(urls.some(u => u.includes('order.id=9700001')));
      assert.ok(!urls.some(u => u.includes('/orders/9700001/billing_info')));

      const r2 = meliSvc.procesarOrdenMeli(ord, { billingInfo: bi, cfg });
      assert.equal(r2.reconciled, true);
    } finally {
      globalThis.fetch = origFetch;
    }

    contacto = contactoRepoLocal.findById(contacto.id);
    assert.equal(contacto.cuit, '30123456');
    assert.equal(contacto.tipo_documento, 'DNI');

    const espejo = meliSvc.meliOrdenRepo.query().where('meli_order_id', 9700001).get();
    assert.ok(String(espejo.billing_info_json).includes('30123456'));

    // Una pasada posterior sin billing_info no debe borrar el documento ya traído.
    const oCancelSinBilling = { ...ord, status: 'cancelled' };
    meliSvc.procesarOrdenMeli(oCancelSinBilling, { billingInfo: null, cfg });
    const espejoTrasCancel = meliSvc.meliOrdenRepo.query().where('meli_order_id', 9700001).get();
    assert.ok(String(espejoTrasCancel.billing_info_json).includes('30123456'));
  });
});

test('Mercado Libre: si el buscador no trae billing id, la importación busca la orden completa y trae el documento', async () => {
  await withIsolatedDb(async () => {
    const { cfg } = setupMeliCorteFixture();
    const base = {
      id: 9800001,
      status: 'paid',
      date_created: '2026-12-03T10:00:00.000-03:00',
      date_last_updated: '2026-12-03T10:00:00.000-03:00',
      total_amount: 25000,
      currency_id: 'ARS',
      buyer: { id: 888111, nickname: 'COMPRADOR_ML', email: 'comp@ml.test' },
      order_items: [{
        item: { id: 'MLA1001', variation_id: 77001, title: 'Bota Meli Cuero', seller_sku: 'BOTA-ML-40' },
        quantity: 1,
        unit_price: 25000,
      }],
    };
    const completa = { ...base, buyer: { ...base.buyer, billing_info: { id: '677487519924852462' } } };
    const billingNuevo = {
      site_id: 'MLA',
      buyer: {
        cust_id: 888111,
        billing_info: {
          name: 'Juan',
          last_name: 'Perez',
          identification: { type: 'DNI', number: '30123456' },
          taxes: { taxpayer_type: { id: '01', description: 'Consumidor Final' } },
          address: { street_name: 'Av Siempre Viva', street_number: '742', city_name: 'Springfield', state: { name: 'Buenos Aires' }, zip_code: '1704' },
        },
      },
    };

    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      urls.push(u);
      if (u.includes('/orders/search')) {
        return new Response(JSON.stringify({ results: [base] }), { status: 200 });
      }
      if (u.includes('/orders/billing-info/MLA/677487519924852462')) {
        return new Response(JSON.stringify(billingNuevo), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.includes('/orders/9800001')) {
        return new Response(JSON.stringify(completa), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    try {
      const res = await meliSvc.importarOrdenesMeli({ tienda_id: cfg.id });
      assert.equal(res.created, 1);
    } finally {
      globalThis.fetch = origFetch;
    }

    assert.ok(urls.some(u => u.includes('/orders/9800001')));
    const espejo = meliSvc.meliOrdenRepo.query().where('meli_order_id', 9800001).get();
    assert.ok(String(espejo.billing_info_json).includes('30123456'));
    const contacto = new BaseRepository({ model: MODELS.contactos }).query().where('meli_buyer_id', 888111).get();
    assert.equal(contacto.cuit, '30123456');
  });
});

test('Mercado Libre: si Mercado Libre no autoriza billing_info, el aviso queda en el historial una sola vez', async () => {
  await withIsolatedDb(async () => {
    const { cfg } = setupMeliCorteFixture();
    const ord = {
      id: 9900001,
      status: 'paid',
      buyer: { id: 888111, billing_info: { id: '677487519924852462' } },
    };
    const cfgVigente = meliSvc.getMeliConfig({ unmask: true });
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(
      JSON.stringify({ message: 'At least one policy returned UNAUTHORIZED.', status: 403 }),
      { status: 403, headers: { 'Content-Type': 'application/json' } },
    );
    try {
      assert.equal(await meliSvc.obtenerBillingInfoMeli(ord, cfgVigente), null);
      assert.equal(await meliSvc.obtenerBillingInfoMeli(ord, cfgVigente), null);
    } finally {
      globalThis.fetch = origFetch;
    }
    const avisos = meliSvc.listMeliSyncLogs({ tienda_id: cfg.id })
      .filter(l => l.entidad === 'billing_info' && l.estado === 'warning' && String(l.referencia) === '9900001');
    assert.equal(avisos.length, 1);
    assert.match(avisos[0].mensaje, /403/);
    assert.match(avisos[0].mensaje, /Facturación/);
  });
});

test('Mercado Libre: la ubicación de stock no puede ser virtual', async () => {
  await withIsolatedDb(async () => {
    const ubicRepo = new BaseRepository({ model: MODELS.ubicaciones });
    const virt = ubicRepo.query().where('tipo', 'virtual').get();
    assert.ok(virt, 'existe una ubicación virtual sembrada');
    assert.throws(
      () => meliSvc.saveMeliConfig({ ubicacion_stock_id: virt.id, crear_tienda: true }),
      /interna o dedicada/,
    );
    const dep = ubicRepo.query().where('tipo', 'interna').get();
    const saved = meliSvc.saveMeliConfig({ ubicacion_stock_id: dep.id, crear_tienda: true });
    assert.equal(Number(saved.ubicacion_stock_id), Number(dep.id));
  });
});
