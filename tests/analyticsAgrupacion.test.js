import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { agregarSeriePorPeriodo, normalizarAgrupacion } from '../src/core/analyticsSeries.js';
import { getWooAnalytics } from '../src/modules/woocommerce/services/wooService.js';
import { getMeliAnalytics } from '../src/modules/mercadolibre/services/meliService.js';
import { getMpAnalytics } from '../src/modules/mercadopago/services/mpService.js';
import { getMonotributoControl } from '../src/modules/afip/services/libroIvaService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const wooPedidoRepo = new BaseRepository({ model: MODELS.woo_pedidos });
const meliOrdenRepo = new BaseRepository({ model: MODELS.meli_ordenes });
const mpPagoRepo = new BaseRepository({ model: MODELS.mp_pagos });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });

test('Segmentación de series: semana (lunes) y mes agregan correctamente', () => {
  assert.equal(normalizarAgrupacion('SEMANA'), 'semana');
  assert.equal(normalizarAgrupacion('otra'), 'dia');

  const filas = [
    { fecha: '2026-01-05', count: 1, facturacion: 100 },
    { fecha: '2026-01-07', count: 2, facturacion: 50 },
    { fecha: '2026-01-12', count: 1, facturacion: 200 },
    { fecha: '2026-02-02', count: 3, facturacion: 300 },
  ];

  const porSemana = agregarSeriePorPeriodo(filas, 'semana');
  assert.deepEqual(porSemana.map(r => [r.fecha, r.count, r.facturacion]), [
    ['2026-01-05', 3, 150],
    ['2026-01-12', 1, 200],
    ['2026-02-02', 3, 300],
  ]);
  assert.equal(porSemana[0].hasta, '2026-01-11');

  const porMes = agregarSeriePorPeriodo(filas, 'mes');
  assert.deepEqual(porMes.map(r => [r.fecha, r.count, r.facturacion]), [
    ['2026-01-01', 4, 350],
    ['2026-02-01', 3, 300],
  ]);
  assert.equal(porMes[0].hasta, '2026-01-31');
});

test('WooCommerce: analytics segmenta la evolución por semana sin perder la diaria', async () => {
  await withIsolatedDb(() => {
    const crear = (wooId, fecha, total) => wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: wooId,
      order_number: String(wooId),
      status: 'processing',
      date_created: fecha,
      total,
      shipping_total: 10,
      discount_total: 5,
    });
    crear(101, '2026-01-05T10:00:00', 1000);
    crear(102, '2026-01-08T10:00:00', 500);
    crear(103, '2026-01-12T10:00:00', 2000);

    const ana = getWooAnalytics({ agrupacion: 'semana' });
    assert.equal(ana.agrupacion, 'semana');
    assert.deepEqual(ana.serie.map(r => [r.fecha, r.count, r.facturacion]), [
      ['2026-01-05', 2, 1500],
      ['2026-01-12', 1, 2000],
    ]);
    assert.equal(ana.serie[0].envios, 20);
    assert.equal(ana.serie_diaria.length, 3);
  });
});

test('Mercado Libre: analytics segmenta la evolución por mes', async () => {
  await withIsolatedDb(() => {
    const crear = (orderId, fecha, total) => meliOrdenRepo.create({
      tienda_id: 1,
      meli_order_id: orderId,
      status: 'paid',
      date_created: fecha,
      total_amount: total,
      shipping_cost: 20,
    });
    crear(201, '2026-01-05T10:00:00', 1000);
    crear(202, '2026-01-20T10:00:00', 500);
    crear(203, '2026-02-03T10:00:00', 700);

    const ana = getMeliAnalytics({ agrupacion: 'mes' });
    assert.equal(ana.agrupacion, 'mes');
    assert.deepEqual(ana.serie.map(r => [r.fecha, r.count, r.facturacion]), [
      ['2026-01-01', 2, 1500],
      ['2026-02-01', 1, 700],
    ]);
    assert.equal(ana.serie_diaria.length, 3);
  });
});

test('Mercado Pago: analytics segmenta la evolución por semana', async () => {
  await withIsolatedDb(() => {
    const crear = (paymentId, fecha, bruto) => mpPagoRepo.create({
      cuenta_id: 0,
      payment_id: paymentId,
      estado: 'approved',
      sentido: 'ingreso',
      fecha_creacion: fecha,
      bruto,
      neto_recibido: bruto - 100,
    });
    crear('MP-AGR-1', '2026-01-05T10:00:00', 1000);
    crear('MP-AGR-2', '2026-01-09T10:00:00', 500);
    crear('MP-AGR-3', '2026-01-12T10:00:00', 2000);

    const ana = getMpAnalytics({ agrupacion: 'semana' });
    assert.equal(ana.agrupacion, 'semana');
    assert.deepEqual(ana.serie.map(r => [r.fecha, r.count, r.bruto, r.neto]), [
      ['2026-01-05', 2, 1500, 1300],
      ['2026-01-12', 1, 2000, 1900],
    ]);
    assert.equal(ana.serie_diaria.length, 3);
  });
});

test('Canales: preset de ultimos dias recorta la ventana y compara contra el periodo anterior', async () => {
  await withIsolatedDb(() => {
    const crear = (wooId, fecha, total) => wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: wooId,
      order_number: String(wooId),
      status: 'processing',
      date_created: fecha,
      total,
    });
    crear(301, '2026-01-05T10:00:00', 1000);
    crear(302, '2026-01-08T10:00:00', 500);
    crear(303, '2026-01-12T10:00:00', 2000);

    const ana = getWooAnalytics({ dias: 7 });
    assert.deepEqual(ana.rango, { desde: '2026-01-06', hasta: '2026-01-12', dias: 7 });
    assert.equal(ana.kpis.facturacion_total, 2500);
    assert.equal(ana.comparativo.total_anterior, 1000);
    assert.equal(ana.comparativo.variacion_pct, 150);
  });

  await withIsolatedDb(() => {
    const crear = (paymentId, fecha, bruto) => mpPagoRepo.create({
      cuenta_id: 0,
      payment_id: paymentId,
      estado: 'approved',
      sentido: 'ingreso',
      fecha_creacion: fecha,
      bruto,
      neto_recibido: bruto - 100,
    });
    crear('MP-DIAS-1', '2026-01-05T10:00:00', 1000);
    crear('MP-DIAS-2', '2026-01-12T10:00:00', 2000);

    const ana = getMpAnalytics({ dias: 7 });
    assert.deepEqual(ana.rango, { desde: '2026-01-06', hasta: '2026-01-12', dias: 7 });
    assert.equal(ana.kpis.bruto_total, 2000);
    assert.equal(ana.comparativo.total_anterior, 1000);
  });
});

test('Monotributo: el control suma solo facturas fiscales confirmadas del año (NC resta)', async () => {
  await withIsolatedDb(() => {
    updateEmpresaConfig({
      condicion_iva: 'Monotributo',
      monotributo_categoria: 'H',
      monotributo_limite_anual: 100000,
    });
    const cliId = contactoRepo.create({ nombre: 'Cliente Fiscal', es_cliente: 1, cuit: '20301112220', condicion_iva: 'Consumidor Final' });
    let seq = 0;
    const crearVenta = (extra) => ventaRepo.create({
      fecha: '2026-03-01',
      numero: `FA-B 0001-${String(100000 + (++seq))}`,
      contacto_id: cliId,
      caracter: 'fiscal',
      clase_documento: 'factura',
      tipo_comprobante: 'FA-B',
      estado: 'Confirmada',
      total: 1000,
      ...extra,
    });

    crearVenta({ total: 100000 });
    crearVenta({ clase_documento: 'nota_debito', tipo_comprobante: 'ND-B', total: 10000 });
    crearVenta({ clase_documento: 'nota_credito', tipo_comprobante: 'NC-B', total: 20000 });
    crearVenta({ caracter: 'interno', tipo_comprobante: 'FX', total: 999999 });
    crearVenta({ estado: 'Presupuesto', total: 500000 });
    crearVenta({ fecha: '2025-03-01', total: 777777 });

    const control = getMonotributoControl({ anio: '2026' });
    assert.equal(control.es_monotributista, true);
    assert.equal(control.categoria, 'H');
    assert.equal(control.limite_anual, 100000);
    assert.equal(control.acumulado, 90000);
    assert.equal(control.porcentaje, 90);
    assert.equal(control.restante, 10000);
    assert.equal(control.estado, 'critico');
    assert.equal(control.cantidad_comprobantes, 3);
  });
});

test('Configuración de empresa: decimales de monto, cantidad y porcentaje con clamp', async () => {
  await withIsolatedDb(async () => {
    const { getEmpresaConfig } = await import('../src/modules/base/services/configService.js');
    let cfg = getEmpresaConfig();
    assert.equal(Number(cfg.formato_decimales_monto ?? 2), 2);
    assert.equal(Number(cfg.formato_decimales_cantidad ?? 3), 3);
    assert.equal(Number(cfg.formato_decimales_porcentaje ?? 1), 1);

    updateEmpresaConfig({ formato_decimales_monto: 0, formato_decimales_cantidad: 2, formato_decimales_porcentaje: 2 });
    cfg = getEmpresaConfig();
    assert.equal(Number(cfg.formato_decimales_monto), 0);
    assert.equal(Number(cfg.formato_decimales_cantidad), 2);
    assert.equal(Number(cfg.formato_decimales_porcentaje), 2);

    updateEmpresaConfig({ formato_decimales_monto: 9, formato_decimales_porcentaje: 7 });
    cfg = getEmpresaConfig();
    assert.equal(Number(cfg.formato_decimales_monto), 4);
    assert.equal(Number(cfg.formato_decimales_porcentaje), 2);
  });
});

test('Configuración de empresa: decimales por dominio con clamp y dominios desconocidos ignorados', async () => {
  await withIsolatedDb(async () => {
    const { getEmpresaConfig, sanitizarDecimalesDominio } = await import('../src/modules/base/services/configService.js');
    assert.equal(
      sanitizarDecimalesDominio({ ventas: { monto: 0 }, stock: { cantidad: 9 }, otro: { monto: 1 }, costos: { porcentaje: 5, monto: -1 } }),
      JSON.stringify({ ventas: { monto: 0 }, stock: { cantidad: 4 }, costos: { porcentaje: 2 } }),
    );

    updateEmpresaConfig({ formato_decimales_dominio_json: { compras: { monto: 3 }, produccion: { cantidad: 1 } } });
    const cfg = getEmpresaConfig();
    const parsed = JSON.parse(cfg.formato_decimales_dominio_json);
    assert.deepEqual(parsed, { compras: { monto: 3 }, produccion: { cantidad: 1 } });
  });
});
