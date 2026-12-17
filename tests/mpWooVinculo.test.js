import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { ESTADOS_VENTA } from '../src/core/stateMachine.js';
import { crearCobroDesdePagoMp, sugerirVentaParaPago } from '../src/modules/mercadopago/services/mpService.js';
import { PLAN_CUENTAS_TEMPLATES } from '../src/modules/contabilidad/services/planCuentasTemplates.js';
import {
  extraerIdsMpPagoDesdeMeta,
  extraerIdsMpPreferenciaDesdeMeta,
} from '../src/modules/woocommerce/services/mpMeta.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { db } from '../src/db.js';
import { backfillWooMercadoPagoIds } from '../src/db/migrations.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const wooPedidoRepo = new BaseRepository({ model: MODELS.woo_pedidos });
const mpPagoRepo = new BaseRepository({ model: MODELS.mp_pagos });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const cobroLineaRepo = new BaseRepository({ model: MODELS.cobro_lineas });

test('MP↔Woo: la sugerencia por pedido Woo vincula el pago con su venta', async () => {
  await withIsolatedDb(() => {
    const cliId = contactoRepo.create({ nombre: 'Cliente Woo', es_cliente: 1, cuit: '20301112220', condicion_iva: 'Consumidor Final' });
    const ventaId = ventaRepo.create({
      numero: 'FX 0001-00000077',
      fecha: '2026-12-01',
      contacto_id: cliId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      caracter: 'interno',
      neto: 1000,
      total: 1000,
    });
    wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: 5555,
      order_number: '5555',
      status: 'completed',
      date_created: '2026-12-01T10:00:00',
      venta_id: ventaId,
      total: 1000,
    });
    const pagoId = mpPagoRepo.create({
      cuenta_id: 0,
      payment_id: 'MP-WOO-1',
      order_id: '5555',
      external_reference: '',
      estado: 'approved',
      fecha_creacion: '2026-12-01T11:00:00',
      bruto: 1000,
      neto_recibido: 880,
    });

    const r = sugerirVentaParaPago(pagoId);
    const sug = (r.sugerencias || []).find(s => s.motivo === 'orden_woo');
    assert.ok(sug, `se esperaba sugerencia orden_woo; sugerencias: ${JSON.stringify(r.sugerencias)}`);
    assert.equal(Number(sug.venta_id), Number(ventaId));
    assert.equal(Number(sug.woo_order_id), 5555);
  });
});

test('MP↔Woo: si la venta ya tiene cobro, el pago se ata a ese cobro y al pedido Woo', async () => {
  await withIsolatedDb(() => {
    const cliId = contactoRepo.create({ nombre: 'Cliente Woo Cobrado', es_cliente: 1, cuit: '20301112220', condicion_iva: 'Consumidor Final' });
    const ventaId = ventaRepo.create({
      numero: 'FX 0001-00000078',
      fecha: '2026-12-01',
      contacto_id: cliId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      caracter: 'interno',
      neto: 1000,
      total: 1000,
    });
    const cobroId = cobroRepo.create({
      fecha: '2026-12-01',
      contacto_id: cliId,
      venta_id: ventaId,
      concepto: 'Cobro WooCommerce',
      metodo: 'MercadoPago',
      monto: 1000,
      total_bruto: 1000,
      estado: 'Confirmado',
    });
    const wooPedidoId = wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: 5556,
      order_number: '5556',
      status: 'completed',
      date_created: '2026-12-01T10:00:00',
      venta_id: ventaId,
      total: 1000,
    });
    const pagoId = mpPagoRepo.create({
      cuenta_id: 0,
      payment_id: 'MP-WOO-2',
      order_id: '5556',
      external_reference: '',
      estado: 'approved',
      fecha_creacion: '2026-12-01T11:00:00',
      bruto: 1000,
      neto_recibido: 880,
    });

    const res = crearCobroDesdePagoMp(pagoId, { venta_id: ventaId });
    assert.equal(res.creado, false);
    assert.equal(Number(res.cobro_id), Number(cobroId));

    const pedido = wooPedidoRepo.findById(wooPedidoId);
    assert.equal(Number(pedido.cobro_id), Number(cobroId));
  });
});

test('Woo MP meta: extrae payment y preference IDs desde las keys del plugin', () => {
  const meta = [
    { key: '_Mercado_Pago_Payment_IDs', value: '146247556995' },
    { key: 'Mercado Pago - 146247556995 - installments', value: '12' },
    { key: 'Mercado Pago - Payment 146247556995', value: '[Amount 196500]/[Paid 196500]' },
    { key: '_Mercado_Pago_Preference_IDs', value: '2941005783-2e94cdaa-c2d0-4f27-a940-c804a56d9f2e' },
    { key: '_billing_dni', value: '30123456' },
  ];
  assert.deepEqual(extraerIdsMpPagoDesdeMeta(meta), ['146247556995']);
  assert.deepEqual(extraerIdsMpPreferenciaDesdeMeta(meta), ['2941005783-2e94cdaa-c2d0-4f27-a940-c804a56d9f2e']);
});

test('MP↔Woo: el payment_id de Mercado Pago matchea por meta keys aunque no haya refs externas', async () => {
  await withIsolatedDb(() => {
    const cliId = contactoRepo.create({ nombre: 'Cliente Woo MP', es_cliente: 1, cuit: '20301112220', condicion_iva: 'Consumidor Final' });
    const ventaId = ventaRepo.create({
      numero: 'FX 0001-00000079',
      fecha: '2026-12-01',
      contacto_id: cliId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      caracter: 'interno',
      neto: 196500,
      total: 196500,
    });
    const cobroId = cobroRepo.create({
      fecha: '2026-12-01',
      contacto_id: cliId,
      venta_id: ventaId,
      concepto: 'Cobro WooCommerce MP',
      metodo: 'MercadoPago',
      monto: 196500,
      total_bruto: 196500,
      estado: 'Confirmado',
    });
    const cobroLineaId = cobroLineaRepo.create({
      cobro_id: cobroId,
      metodo: 'MercadoPago',
      referencia: '',
      monto: 196500,
    });
    const metaData = [
      { key: '_Mercado_Pago_Payment_IDs', value: '146247556995' },
      { key: 'Mercado Pago - 146247556995 - total_paid_amount', value: '196500' },
      { key: 'Mercado Pago - Payment 146247556995', value: '[Amount 196500]/[Paid 196500]' },
    ];
    const wooPedidoId = wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: 6001,
      order_number: '6001',
      status: 'completed',
      date_created: '2026-12-01T10:00:00',
      venta_id: ventaId,
      total: 196500,
      payment_method: 'woo-mercado-pago-basic',
      meta_data_json: JSON.stringify(metaData),
    });
    const pagoId = mpPagoRepo.create({
      cuenta_id: 0,
      payment_id: '146247556995',
      order_id: '',
      external_reference: '',
      estado: 'approved',
      fecha_creacion: '2026-12-01T11:00:00',
      bruto: 196500,
      neto_recibido: 180000,
    });

    const r = sugerirVentaParaPago(pagoId);
    const sug = (r.sugerencias || []).find(s => s.motivo === 'pago_mp_woo');
    assert.ok(sug, `se esperaba sugerencia pago_mp_woo; sugerencias: ${JSON.stringify(r.sugerencias)}`);
    assert.equal(Number(sug.venta_id), Number(ventaId));
    assert.equal(String(sug.mp_payment_id), '146247556995');

    // Sin venta_id explícito: la coincidencia exacta por payment_id debe
    // reutilizar el cobro existente y atar el pedido Woo (sin duplicar).
    const res = crearCobroDesdePagoMp(pagoId, {});
    assert.equal(res.creado, false);
    assert.equal(Number(res.cobro_id), Number(cobroId));
    assert.equal(Number(wooPedidoRepo.findById(wooPedidoId).cobro_id), Number(cobroId));

    // Sin duplicar cobros y con la referencia de Mercado Pago anotada.
    assert.equal(cobroRepo.findWhere({ venta_id: ventaId }).length, 1);
    const cobroDespues = cobroRepo.findById(cobroId);
    assert.ok(String(cobroDespues.observaciones || '').includes('Pago MP 146247556995'));
    assert.equal(String(cobroLineaRepo.findById(cobroLineaId).referencia), '146247556995');

    const res2 = crearCobroDesdePagoMp(pagoId, {});
    assert.equal(res2.creado, false);
    assert.equal(cobroRepo.findWhere({ venta_id: ventaId }).length, 1);
    assert.equal(String(cobroRepo.findById(cobroId).observaciones).split('Pago MP 146247556995').length, 2);
  });
});

test('Woo MP meta: el backfill indexa pedidos históricos y es idempotente', async () => {
  await withIsolatedDb(() => {
    const pedidoId = wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: 7001,
      order_number: '7001',
      status: 'completed',
      date_created: '2026-12-01T10:00:00',
      total: 1000,
      payment_method: 'woo-mercado-pago-basic',
      meta_data_json: JSON.stringify([
        { key: '_Mercado_Pago_Payment_IDs', value: '146111222333' },
        { key: '_Mercado_Pago_Preference_IDs', value: '2941005783-abcdef123456' },
      ]),
      raw_json: JSON.stringify({ transaction_id: '146111222333' }),
    });

    assert.equal(backfillWooMercadoPagoIds(db), 1);
    const pedido = wooPedidoRepo.findById(pedidoId);
    assert.equal(String(pedido.mp_payment_id), '146111222333');
    assert.deepEqual(JSON.parse(pedido.mp_payment_ids_json), ['146111222333']);
    assert.deepEqual(JSON.parse(pedido.mp_preference_ids_json), ['2941005783-abcdef123456']);
    assert.equal(String(pedido.transaction_id), '146111222333');
    assert.equal(backfillWooMercadoPagoIds(db), 0);
  });
});

test('Plan de cuentas base: todas las plantillas incluyen transitoria MP y comisiones de canales', () => {
  for (const tpl of Object.values(PLAN_CUENTAS_TEMPLATES)) {
    const codes = tpl.cuentas.map(c => c.codigo);
    assert.ok(codes.includes('1.1.09'), `${tpl.id} sin 1.1.09 Mercado Pago a Rendir`);
    assert.ok(codes.includes('5.2.10'), `${tpl.id} sin 5.2.10 Comisiones y costos de canales`);
  }
});
