import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { domainBus } from '../src/core/eventBus.js';
import * as wooSvc from '../src/modules/woocommerce/services/wooService.js';
import * as meliSvc from '../src/modules/mercadolibre/services/meliService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { createCobro } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { MercadoPagoService, saveMpConfig } from '../src/modules/mercadopago/services/mpService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });

const revisionesMp = [];
domainBus.on('mp.pago_en_revision', (payload) => { revisionesMp.push(payload); });

function pedidoWoo({ status = 'completed', id = 9101 } = {}) {
  return {
    id,
    number: String(id),
    status,
    customer_id: 0,
    currency: 'ARS',
    total: '120000.00',
    date_created: '2026-12-10T10:00:00',
    date_modified: '2026-12-10T10:00:00',
    billing: {
      first_name: 'Cliente', last_name: 'Reembolso', email: 'reembolso@ejemplo.com',
      address_1: 'Calle 1', city: 'Córdoba', state: 'X', postcode: '5000', country: 'AR', phone: '3514001122',
    },
    shipping: {},
    line_items: [{ name: 'Bota Demo', quantity: 1, subtotal: '120000.00', total: '120000.00' }],
  };
}

test('Woo: reembolso sobre pedido procesado genera NC automatica idempotente', async () => {
  await withIsolatedDb(async () => {
    const res1 = wooSvc.procesarPedidoWoo(pedidoWoo());
    assert.equal(res1.created, true);
    assert.ok(res1.venta_id);

    const res2 = wooSvc.procesarPedidoWoo(pedidoWoo({ status: 'refunded' }));
    assert.ok(res2.nota_credito_id, 'se genero la NC automatica');

    const ncs = ventaRepo.query().where('clase_documento', 'nota_credito').whereNotIn('estado', ['Anulada']).all();
    assert.equal(ncs.length, 1);
    assert.equal(Number(ncs[0].comprobante_origen_id), Number(res1.venta_id));

    const res3 = wooSvc.procesarPedidoWoo(pedidoWoo({ status: 'refunded' }));
    assert.equal(res3.nota_credito_id, res2.nota_credito_id, 'reimportar no duplica la NC');
    assert.equal(ventaRepo.query().where('clase_documento', 'nota_credito').all().length, 1);

    const pedido = wooSvc.wooPedidoRepo.findById(res2.pedido_id);
    assert.ok(pedido.sync_error.includes('reembolsado'), pedido.sync_error);
  });
});

test('Woo: fallback de cuenta por defecto deja advertencia en espejo y en el cobro', async () => {
  await withIsolatedDb(async () => {
    const planId = planRepo.create({ codigo: '1.1.02.91', nombre: 'Billetera Fallback Test', tipo: 'activo', naturaleza: 'deudora', imputable: 1 });
    cuentaRepo.create({ nombre: 'Billetera Fallback Test', tipo: 'billetera', cuenta_contable_id: planId, activo: 1 });

    const res = wooSvc.procesarPedidoWoo(pedidoWoo({ id: 9102 }));
    assert.equal(res.created, true);

    const pedido = wooSvc.wooPedidoRepo.findById(res.pedido_id);
    assert.ok(String(pedido.sync_error || '').includes('Cuenta usada por defecto'), pedido.sync_error);

    if (res.cobro_id) {
      const cobro = cobroRepo.findById(res.cobro_id);
      assert.ok(String(cobro.observaciones || '').includes('Cuenta usada por defecto'), cobro.observaciones);
    }
  });
});

function setupMeliFixture() {
  const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
  const pltId = prodSvc.createPlantilla({
    nombre: 'Bota Meli Fallback', codigo: 'BOTA-ML-FB', se_fabrica: false, se_compra: true, se_vende: true, costo: 10000, precio: 25000, udm: 'pares',
  });
  const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
  new BaseRepository({ model: MODELS.productos }).update(prod.id, { sku: 'BOTA-ML-FB-40' });
  opStockSvc.createOperacionStock({
    tipo: 'recepcion', fecha: '2026-11-26', ubicacion_destino_id: depCentral.id, estado: 'Confirmado',
    lineas: [{ producto_id: prod.id, cantidad: 10 }],
  });
  meliSvc.saveMeliConfig({
    app_id: '111222', client_secret: 'sec', access_token: 'APP_USR-valid', refresh_token: 'TG-valid',
    seller_id: 555000, ubicacion_stock_id: depCentral.id, activo: 1,
  });
  const cfg = meliSvc.getMeliConfig({ unmask: true });
  meliSvc.meliConfigRepo.update(cfg.id, { token_expires_at: new Date(Date.now() + 3600 * 1000).toISOString(), cuenta_cobro_id: null });
  meliSvc.meliPubRepo.create({
    tienda_id: cfg.id, meli_item_id: 'MLA2002', meli_variation_id: 77002, tipo: 'variation',
    sku: 'BOTA-ML-FB-40', titulo: 'Bota Meli Fallback', precio: 25000, available_quantity: 5,
    status: 'active', producto_id: prod.id, plantilla_id: pltId, last_sync_at: '2026-11-26 12:00:00',
  });
  const billingInfo = { billing_info: { identification: { type: 'CUIT', number: '20301112220' }, additional_info: [] } };
  const orden = {
    id: 9200999, status: 'paid', date_created: '2026-12-05T10:00:00.000-03:00', date_last_updated: '2026-12-05T10:00:00.000-03:00',
    total_amount: 25000, currency_id: 'ARS',
    buyer: { id: 888222, nickname: 'COMPRADOR_FB', email: 'fb@ml.test' },
    order_items: [{ item: { id: 'MLA2002', variation_id: 77002, title: 'Bota Meli Fallback', seller_sku: 'BOTA-ML-FB-40' }, quantity: 1, unit_price: 25000, sale_fee: 0 }],
  };
  return { cfg, billingInfo, orden };
}

test('MeLi: fallback de cuenta de cobro deja advertencia en la orden y en el cobro', async () => {
  await withIsolatedDb(async () => {
    const { cfg, billingInfo, orden } = setupMeliFixture();
    const res = meliSvc.procesarOrdenMeli(orden, { billingInfo, cfg });
    assert.equal(res.created, true);

    const espejo = meliSvc.meliOrdenRepo.findById(res.orden_id);
    assert.ok(String(espejo.sync_error || '').includes('Cuenta usada por defecto'), espejo.sync_error);
    if (res.cobro_id) {
      const cobro = cobroRepo.findById(res.cobro_id);
      assert.ok(String(cobro.observaciones || '').includes('Cuenta usada por defecto'), cobro.observaciones);
    }
  });
});

test('MP: pago vinculado a cobro bruto de Woo/MeLi no duplica y asienta comisiones/retenciones (idempotente)', async () => {
  await withIsolatedDb(async () => {
    const bancoCtaId = planRepo.create({ codigo: '1.1.02.92', nombre: 'Billetera MP Test B', tipo: 'activo', naturaleza: 'deudora', imputable: 1 });
    const bancoId = cuentaRepo.create({ nombre: 'Mercado Pago Test B', tipo: 'billetera', cuenta_contable_id: bancoCtaId });
    const contactoId = contactoRepo.create({ nombre: 'Cliente MP B' });
    const ventaId = ventaRepo.create({
      fecha: '2026-11-10', numero: 'FX 0001-00000002', contacto_id: contactoId, estado: 'Confirmada', total: 12100,
    });
    const ctaRetId = planRepo.create({ codigo: '1.1.13', nombre: 'Percepciones IIBB SIRTAC CABA B', tipo: 'activo', naturaleza: 'deudora', imputable: 1 });
    new BaseRepository({ model: MODELS.impuestos_config }).create({
      nombre: 'Percepción IIBB SIRTAC CABA B', tipo: 'percepcion', aplica_a: 'ambos',
      jurisdiccion_codigo: '901', codigo_regimen: 'SIRTAC', cuenta_contable_id: ctaRetId,
    });
    saveMpConfig({ nombre_cuenta: 'Cuenta Principal B', access_token: 'APP_USR-token-b', cuenta_tesoreria_id: bancoId, activo: 1 });

    // Cobro automático bruto previo (como el de Woo/MeLi).
    const cobroPrevioId = createCobro({
      fecha: '2026-11-10', contacto_id: contactoId, venta_id: ventaId, cuenta_id: bancoId,
      metodo: 'Transferencia', monto: 12100, estado: 'Confirmado',
      concepto: 'Cobro Orden Mercado Libre #1947000222',
    });

    const pagoApi = {
      id: 555000222,
      order: { id: 1947000222 },
      external_reference: 'FX 0001-00000002',
      status: 'approved',
      payment_method_id: 'visa',
      payment_type_id: 'credit_card',
      installments: 1,
      date_created: '2026-11-10T10:00:00.000-03:00',
      money_release_date: '2026-11-11T00:00:00.000-03:00',
      total_paid_amount: 12100,
      fee_details: [],
      charges_details: [
        { name: 'mercadopago_fee', type: 'fee', amounts: { original: 1000, refunded: 0 } },
        { name: 'digital_services-null', type: 'tax', amounts: { original: 100, refunded: 0 } },
        { name: 'tax_withholding_sirtac-caba', type: 'tax', rate: 1.65, base_amount: 12100, amounts: { original: 200, refunded: 0 } },
      ],
      transaction_details: { net_received_amount: 10800 },
      additional_info: { items: [{ title: 'Producto MP', quantity: 1 }] },
    };
    const svc = new MercadoPagoService({
      sleepImpl: async () => {},
      fetchImpl: async (url) => {
        if (String(url).includes('/v1/payments/search')) {
          return new Response(JSON.stringify({ paging: { total: 1, limit: 50, offset: 0 }, results: [pagoApi] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 404 });
      },
    });

    await svc.importarPagos({ dias: 30 });
    const pagoRow = svc.listarPagos({}).find((p) => String(p.payment_id) === '555000222');
    assert.ok(pagoRow);

    const res = svc.crearCobroDesdePago(pagoRow.id, { venta_id: ventaId });
    assert.equal(res.creado, false, 'no crea un segundo cobro');
    assert.equal(Number(res.cobro_id), Number(cobroPrevioId));
    assert.equal(cobroRepo.query().where('venta_id', ventaId).all().length, 1, 'sigue habiendo un solo cobro');

    const pagoTras = new BaseRepository({ model: MODELS.mp_pagos }).findById(pagoRow.id);
    assert.equal(Number(pagoTras.cargos_asentados), 1, `cargos asentados (error: ${pagoTras.cargos_error || 'sin error'})`);

    const asientoRepo = new BaseRepository({ model: MODELS.asientos });
    const asientos = asientoRepo.query().where('concepto', 'Cargos Mercado Pago 555000222').all();
    assert.equal(asientos.length, 1, 'un solo asiento de ajuste');
    const lineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
    const lineas = lineaRepo.query().where('asiento_id', asientos[0].id).all();
    const totalDebe = lineas.reduce((a, l) => a + Number(l.debe || 0), 0);
    const totalHaber = lineas.reduce((a, l) => a + Number(l.haber || 0), 0);
    assert.equal(Math.round(totalDebe * 100) / 100, 1300);
    assert.equal(Math.round(totalHaber * 100) / 100, 1300);

    // Idempotencia: una segunda pasada no duplica el asiento.
    svc.crearCobroDesdePago(pagoRow.id, { venta_id: ventaId });
    assert.equal(asientoRepo.query().where('concepto', 'Cargos Mercado Pago 555000222').all().length, 1);
  });
});

test('MP: pago ya cobrado que pasa a reembolsado emite mp.pago_en_revision', async () => {
  await withIsolatedDb(async () => {
    revisionesMp.length = 0;
    const bancoCtaId = planRepo.create({ codigo: '1.1.02.93', nombre: 'Billetera MP Test C', tipo: 'activo', naturaleza: 'deudora', imputable: 1 });
    const bancoId = cuentaRepo.create({ nombre: 'Mercado Pago Test C', tipo: 'billetera', cuenta_contable_id: bancoCtaId });
    const contactoId = contactoRepo.create({ nombre: 'Cliente MP C' });
    const ventaId = ventaRepo.create({
      fecha: '2026-11-10', numero: 'FX 0001-00000003', contacto_id: contactoId, estado: 'Confirmada', total: 5000,
    });
    saveMpConfig({ nombre_cuenta: 'Cuenta Principal C', access_token: 'APP_USR-token-c', cuenta_tesoreria_id: bancoId, activo: 1 });
    const cobroId = createCobro({
      fecha: '2026-11-10', contacto_id: contactoId, venta_id: ventaId, cuenta_id: bancoId,
      metodo: 'Transferencia', monto: 5000, estado: 'Confirmado', concepto: 'Cobro Mercado Pago 555000333',
    });

    const pagoBase = {
      id: 555000333,
      order: { id: 1947000333 },
      external_reference: 'FX 0001-00000003',
      payment_method_id: 'visa',
      payment_type_id: 'credit_card',
      installments: 1,
      date_created: '2026-11-10T10:00:00.000-03:00',
      money_release_date: '2026-11-11T00:00:00.000-03:00',
      total_paid_amount: 5000,
      fee_details: [],
      charges_details: [{ name: 'mercadopago_fee', type: 'fee', amounts: { original: 500, refunded: 0 } }],
      transaction_details: { net_received_amount: 4500 },
      additional_info: { items: [{ title: 'Producto MP', quantity: 1 }] },
    };
    let estadoActual = 'approved';
    const svc = new MercadoPagoService({
      sleepImpl: async () => {},
      fetchImpl: async (url) => {
        if (String(url).includes('/v1/payments/search')) {
          return new Response(JSON.stringify({
            paging: { total: 1, limit: 50, offset: 0 },
            results: [{ ...pagoBase, status: estadoActual }],
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 404 });
      },
    });

    await svc.importarPagos({ dias: 30 });
    const pagoRow = svc.listarPagos({}).find((p) => String(p.payment_id) === '555000333');
    assert.ok(pagoRow);
    // Vincular el pago al cobro existente (como haría la vinculación manual/MP).
    new BaseRepository({ model: MODELS.mp_pagos }).update(pagoRow.id, { cobro_id: cobroId, venta_id: ventaId });

    estadoActual = 'refunded';
    await svc.importarPagos({ dias: 30 });

    assert.equal(revisionesMp.length, 1, 'se emitió el aviso de revisión una vez');
    assert.equal(String(revisionesMp[0].payment_id), '555000333');
    assert.equal(revisionesMp[0].estado, 'refunded');
    assert.equal(Number(revisionesMp[0].cobro_id), Number(cobroId));
    assert.equal(Number(revisionesMp[0].venta_id), Number(ventaId));
  });
});
