import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contAvSvc from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { getCobroById } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { getFacturaImputado } from '../src/modules/tesoreria/services/imputacionService.js';
import {
  MercadoPagoService,
  getMpConfig,
  saveMpConfig,
  listMpCuentas,
  deleteMpCuenta,
  parseExtractoMensualMpCsv,
  parseNumeroAr,
  procesarMovimientosCsv,
  clasificarConceptoMp,
  calcularResumenMp,
  normalizarPagoMp,
  parsePagosCsv,
} from '../src/modules/mercadopago/services/mpService.js';
import { RUBROS_MP, SENTIDOS_MP } from '../src/core/stateMachine.js';

async function withIsolatedDb(fn) {
  const dbName = `test_mp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  initDb(dbName);
  try {
    return await runWithDatabase(dbName, () => fn(dbName));
  } finally {
    closeConnection(dbName);
    for (const ext of ['', '-shm', '-wal']) {
      try { fs.rmSync(`${getDbPath(dbName)}${ext}`, { force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore transient Windows lock */ }
    }
  }
}

const EXTRACTO_MES_1 = [
  'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
  '10.000,00;1.500,00;-500,00;11.000,00',
  'FECHA DE LIBERACIÓN;TIPO DE OPERACIÓN;ID DE REFERENCIA;MONTO;SALDO',
  '01-08-2026;Liquidación de ventas;REF1;1.500,00;11.500,00',
  '02-08-2026;Transferencia enviada a Proveedor X;REF2;-500,00;11.000,00',
].join('\n');

const EXTRACTO_MES_2_OK = [
  'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
  '11.000,00;100,00;0,00;11.100,00',
  'FECHA DE LIBERACIÓN;TIPO DE OPERACIÓN;ID DE REFERENCIA;MONTO;SALDO',
  '01-09-2026;Rendimientos;REF3;100,00;11.100,00',
].join('\n');

const EXTRACTO_MES_2_CORTO = [
  'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
  '9.999,00;100,00;0,00;10.099,00',
  'FECHA DE LIBERACIÓN;TIPO DE OPERACIÓN;ID DE REFERENCIA;MONTO;SALDO',
  '01-09-2026;Rendimientos;REF3;100,00;10.099,00',
].join('\n');

const SETTLEMENT_CSV = [
  'SOURCE_ID;PAYMENT_METHOD_TYPE;TRANSACTION_TYPE;TRANSACTION_AMOUNT;TRANSACTION_DATE;FEE_AMOUNT;SETTLEMENT_DATE;REAL_AMOUNT;TAXES_AMOUNT;BUSINESS_UNIT;SUB_UNIT;MONEY_RELEASE_DATE',
  '111;credit_card;SETTLEMENT;12100.00;2026-12-01T10:15:00.000-03:00;-1600.00;2026-12-02T00:00:00.000-03:00;9600.00;-900.00;Mercado Pago;Checkout Pro;2026-12-02T00:00:00.000-03:00',
  '222;available_money;SETTLEMENT;-50000.00;2026-12-03T09:00:00.000-03:00;0.00;2026-12-03T00:00:00.000-03:00;-50000.00;0.00;;;',
  '333;account_money;SETTLEMENT;-1000.00;2026-12-04T08:00:00.000-03:00;0.00;2026-12-04T00:00:00.000-03:00;-1000.00;0.00;;;',
].join('\n');

test('Mercado Pago: parsers puros (números AR, extracto, rubros y resumen)', () => {
  assert.equal(parseNumeroAr('1.250,50'), 1250.5);
  assert.equal(parseNumeroAr('1250.50'), 1250.5);
  assert.equal(parseNumeroAr('-50.000,00'), -50000);
  assert.equal(parseNumeroAr(''), 0);
  assert.equal(parseNumeroAr(null), 0);

  const filas = procesarMovimientosCsv(SETTLEMENT_CSV, {
    111: { descripcion: 'Bota Moto (x2)', ref: 'VENTA-0001' },
    333: { descripcion: 'Facebk *abc123', ref: '' },
  });
  assert.equal(filas.length, 3);

  const venta = filas.find(f => f.source_id === '111');
  assert.equal(venta.detalle, 'Bota Moto (x2)');
  assert.equal(venta.referencia_externa, 'VENTA-0001');
  assert.equal(venta.sentido, SENTIDOS_MP.INGRESO);
  assert.equal(venta.monto_neto, 9600);
  assert.equal(venta.comision, -1600);
  assert.equal(venta.impuestos, -900);
  assert.equal(venta.categoria, RUBROS_MP.COBROS_RECIBIDOS);

  const pauta = filas.find(f => f.source_id === '333');
  assert.equal(pauta.categoria, RUBROS_MP.PUBLICIDAD);
  assert.equal(pauta.sentido, SENTIDOS_MP.EGRESO);

  const resumen = calcularResumenMp(filas);
  assert.equal(resumen.cantidad, 3);
  assert.equal(resumen.ingresos_netos, 9600);
  assert.equal(resumen.egresos_netos, 51000);
  assert.equal(resumen.flujo_neto, -41400);
  assert.equal(resumen.total_comisiones, 1600);
  assert.equal(resumen.total_impuestos, 900);

  assert.equal(clasificarConceptoMp({ detalle: 'Rendimientos', sentido: SENTIDOS_MP.INGRESO }), RUBROS_MP.RENDIMIENTOS);
  assert.equal(clasificarConceptoMp({ detalle: 'Pago ARCA', sentido: SENTIDOS_MP.EGRESO }), RUBROS_MP.IMPUESTOS);
  assert.equal(clasificarConceptoMp({ detalle: 'Suscripción Dux', sentido: SENTIDOS_MP.EGRESO }), RUBROS_MP.SOFTWARE);
});

test('Mercado Pago: normalización de pagos (fee_details) y CSV de órdenes', () => {
  const pago = normalizarPagoMp({
    id: 9991,
    order: { id: 555 },
    external_reference: 'VENTA-0001',
    status: 'approved',
    payment_method_id: 'visa',
    payment_type_id: 'credit_card',
    installments: 3,
    date_created: '2026-12-01T10:15:00.000-03:00',
    money_release_date: '2026-12-02T00:00:00.000-03:00',
    total_paid_amount: 12100,
    transaction_amount: 12100,
    fee_details: [
      { type: 'mercadopago_fee', amount: 1600 },
      { type: 'financing_fee', amount: 300 },
      { type: 'taxes', amount: 200 },
    ],
    transaction_details: { net_received_amount: 10000 },
    additional_info: { items: [{ title: 'Bota Moto', quantity: 2 }] },
  });
  assert.equal(pago.payment_id, '9991');
  assert.equal(pago.order_id, '555');
  assert.equal(pago.descripcion, 'Bota Moto (x2)');
  assert.equal(pago.comision_mp, 1600);
  assert.equal(pago.costo_cuotas, 300);
  assert.equal(pago.impuestos, 200);
  assert.equal(pago.neto_recibido, 10000);
  assert.equal(pago.cuotas, 3);

  // Formato actual de la API: fee_details vacío y cargos en charges_details
  const pagoCharges = normalizarPagoMp({
    id: 187809782537,
    status: 'approved',
    payment_method_id: 'account_money',
    payment_type_id: 'account_money',
    installments: 6,
    date_created: '2026-11-10T14:30:34.000-04:00',
    total_paid_amount: 254880,
    fee_details: [],
    charges_details: [
      { name: 'meli_percentage_fee', type: 'fee', amounts: { original: 36957.6, refunded: 0 } },
      { name: 'financing_add_on_fee', type: 'fee', amounts: { original: 21664.8, refunded: 0 } },
      { name: 'shp_cross_docking', type: 'shipping', amounts: { original: 10890, refunded: 0 } },
      { name: 'tax_withholding_sirtac_sobretasa-entre_rios', type: 'tax', amounts: { original: 3823.2, refunded: 0 } },
      { name: 'coupon_code', type: 'coupon', amounts: { original: 7000, refunded: 0 } },
    ],
    transaction_details: { net_received_amount: 181544.4 },
  });
  assert.equal(pagoCharges.comision_mp, 36957.6);
  assert.equal(pagoCharges.costo_cuotas, 21664.8);
  assert.equal(pagoCharges.costo_envio, 10890);
  assert.equal(pagoCharges.impuestos, 3823.2);
  assert.equal(pagoCharges.neto_recibido, 181544.4);

  const csvOk = [
    'payment_id;order_id;external_reference;fecha_creacion;fecha_liberacion;estado;medio_pago;cuotas;productos;bruto;comision_mp;costo_cuotas;impuestos;neto_recibido',
    '777;888;VENTA-9;2026-12-05 10:00:00;2026-12-06 00:00:00;approved;master;6;Casco (x1);50000;4000;1500;1000;',
  ].join('\n');
  const filas = parsePagosCsv(csvOk);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].payment_id, '777');
  assert.equal(filas[0].neto_recibido, 43500);
});

test('Mercado Pago: configuración enmascarada, extracto y pagos espejo con API simulada', async () => {
  await withIsolatedDb(async () => {
    saveMpConfig({ nombre_cuenta: 'Cuenta Principal', access_token: 'APP_USR-token-secreto-1234', activo: 1 });
    const masked = getMpConfig();
    assert.ok(masked.access_token.startsWith('****'));
    assert.equal(masked.has_access_token, true);

    saveMpConfig({ access_token: masked.access_token, nombre_cuenta: 'Cuenta MP' });
    const unmasked = getMpConfig({ unmask: true });
    assert.equal(unmasked.access_token, 'APP_USR-token-secreto-1234');
    assert.equal(unmasked.nombre_cuenta, 'Cuenta MP');

    const pagosApi = [
      {
        id: 111,
        external_reference: 'VENTA-0001',
        status: 'approved',
        payment_method_id: 'visa',
        payment_type_id: 'credit_card',
        installments: 1,
        date_created: '2026-12-01T10:15:00.000-03:00',
        total_paid_amount: 12100,
        fee_details: [
          { type: 'mercadopago_fee', amount: 1600 },
          { type: 'taxes', amount: 900 },
        ],
        transaction_details: { net_received_amount: 9600 },
        additional_info: { items: [{ title: 'Bota Moto', quantity: 2 }] },
      },
      {
        id: 222,
        external_reference: '',
        status: 'rejected',
        payment_method_id: 'account_money',
        payment_type_id: 'account_money',
        installments: 1,
        date_created: '2026-12-03T09:00:00.000-03:00',
        total_paid_amount: 50000,
        fee_details: [],
        transaction_details: { net_received_amount: 0 },
        additional_info: { items: [] },
      },
    ];

    const fetchImpl = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/v1/account/settlement_report') && opts.method === 'POST') {
        return new Response('{}', { status: 202 });
      }
      if (u.includes('/v1/account/settlement_report/list')) {
        return new Response(JSON.stringify([
          { file_name: 'extracto_test.csv', date_created: new Date().toISOString() },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.includes('/v1/account/settlement_report/')) {
        return new Response(SETTLEMENT_CSV, { status: 200, headers: { 'Content-Type': 'text/csv' } });
      }
      if (u.includes('/v1/payments/search')) {
        return new Response(JSON.stringify({
          paging: { total: pagosApi.length, limit: 50, offset: 0 },
          results: pagosApi,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.includes('/users/me')) {
        return new Response(JSON.stringify({ id: 4242, nickname: 'tienda_test', site_id: 'MLA' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const svc = new MercadoPagoService({ fetchImpl, sleepImpl: async () => {} });

    const conn = await svc.testMpConnection();
    assert.equal(conn.ok, true);
    assert.equal(conn.nickname, 'tienda_test');

    const imp1 = await svc.importarExtracto({ dias: 30 });
    assert.equal(imp1.total, 3);
    assert.equal(imp1.creados, 3);
    assert.equal(imp1.resumen.ingresos_netos, 9600);

    const imp2 = await svc.importarExtracto({ dias: 30 });
    assert.equal(imp2.creados, 0);
    assert.equal(imp2.actualizados, 3);

    const movs = svc.listarMovimientos({});
    assert.equal(movs.length, 3);
    const ventaMov = movs.find(m => m.source_id === '111');
    assert.equal(ventaMov.detalle, 'Bota Moto (x2)');
    assert.equal(ventaMov.referencia_externa, 'VENTA-0001');

    const impPagos = await svc.importarPagos({ dias: 30 });
    assert.equal(impPagos.total, 2);
    assert.equal(impPagos.creados, 2);
    const pagos = svc.listarPagos({});
    assert.equal(pagos.length, 2);
    const pago111 = pagos.find(p => p.payment_id === '111');
    assert.equal(pago111.comision_mp, 1600);
    assert.equal(pago111.impuestos, 900);
    assert.equal(pago111.neto_recibido, 9600);

    const dry = svc.importarExtractoCsv({ csvText: SETTLEMENT_CSV, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.total, 3);
    assert.equal(svc.listarMovimientos({}).length, 3);

    const resumen = svc.resumenMp({});
    assert.equal(resumen.extracto.flujo_neto, -41400);
    assert.equal(resumen.pagos.neto_recibido, 9600);

    const logs = svc.listMpSyncLogs();
    assert.ok(logs.length >= 2);
    assert.ok(logs.some(l => l.entidad === 'extracto'));
    assert.ok(logs.some(l => l.entidad === 'pagos'));
  });
});

test('Mercado Pago: varias cuentas con espejos separados por cuenta_id', async () => {
  await withIsolatedDb(async () => {
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-cuenta-A-1111',
      activo: 1,
      es_default: 1,
    });
    const cuentaA = getMpConfig({ unmask: true });
    assert.ok(cuentaA.id);

    const cuentaB = saveMpConfig({
      crear_cuenta: true,
      nombre_cuenta: 'Tienda Online',
      access_token: 'APP_USR-token-cuenta-B-2222',
      activo: 1,
      es_default: 0,
    });
    assert.ok(cuentaB.id && cuentaB.id !== cuentaA.id);
    assert.ok(cuentaB.access_token.startsWith('****'));

    const cuentas = listMpCuentas();
    assert.equal(cuentas.length, 2);
    assert.equal(Number(cuentas.find(c => c.id === cuentaA.id).es_default), 1);
    assert.equal(Number(cuentas.find(c => c.id === cuentaB.id).es_default), 0);
    assert.equal(getMpConfig({ cuenta_id: cuentaB.id, unmask: true }).access_token, 'APP_USR-token-cuenta-B-2222');
    assert.equal(getMpConfig({ unmask: true }).access_token, 'APP_USR-token-cuenta-A-1111');

    // Reenviar el token enmascarado de B no pisa el secreto real de B
    saveMpConfig({ cuenta_id: cuentaB.id, access_token: cuentaB.access_token, nombre_cuenta: 'Tienda Online 2' });
    assert.equal(getMpConfig({ cuenta_id: cuentaB.id, unmask: true }).access_token, 'APP_USR-token-cuenta-B-2222');

    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const csvPago = [
      'payment_id;order_id;external_reference;fecha_creacion;fecha_liberacion;estado;medio_pago;cuotas;productos;bruto;comision_mp;costo_cuotas;impuestos;neto_recibido',
      '777;888;VENTA-9;2026-12-05 10:00:00;2026-12-06 00:00:00;approved;master;1;Casco (x1);50000;4000;0;1000;45000',
    ].join('\n');

    svc.importarPagosCsv({ csvText: csvPago, cuenta_id: cuentaB.id });
    assert.equal(svc.listarPagos({ cuenta_id: cuentaB.id }).length, 1);
    assert.equal(svc.listarPagos({ cuenta_id: cuentaA.id }).length, 0);

    // El mismo payment_id en la otra cuenta no colisiona (unicidad compuesta)
    svc.importarPagosCsv({ csvText: csvPago, cuenta_id: cuentaA.id });
    assert.equal(svc.listarPagos({ cuenta_id: cuentaA.id }).length, 1);
    assert.equal(svc.listarPagos({}).length, 2);

    // Borrar la cuenta no-default no promueve a nadie; borrar la default sí
    deleteMpCuenta(cuentaB.id);
    assert.equal(listMpCuentas().length, 1);
    saveMpConfig({ crear_cuenta: true, nombre_cuenta: 'Cuenta C', access_token: 'APP_USR-token-cuenta-C-3333', es_default: 1 });
    assert.equal(Number(getMpConfig({ unmask: true }).es_default), 1);
    assert.equal(getMpConfig({ unmask: true }).access_token, 'APP_USR-token-cuenta-C-3333');
  });
});

test('Mercado Pago: parser de extracto mensual valida header y cadena de saldos', () => {
  const parsed = parseExtractoMensualMpCsv(EXTRACTO_MES_1, { nombreArchivo: '202608.csv' });
  assert.equal(parsed.summary.periodo, '2026-08');
  assert.equal(parsed.summary.initialBalance, 10000);
  assert.equal(parsed.summary.finalBalance, 11000);
  assert.equal(parsed.summary.txCount, 2);
  assert.equal(parsed.movimientos[0].fecha, '2026-08-01');
  assert.equal(parsed.movimientos[0].referencia, 'REF1');
  assert.equal(parsed.movimientos[0].monto, 1500);
  assert.equal(parsed.movimientos[0].saldo_parcial, 11500);
  assert.equal(parsed.movimientos[1].monto, -500);

  const headerRoto = EXTRACTO_MES_1.replace('10.000,00;1.500,00;-500,00;11.000,00', '10.000,00;9.999,00;-500,00;11.000,00');
  assert.throws(() => parseExtractoMensualMpCsv(headerRoto, { nombreArchivo: '202608.csv' }), /créditos del encabezado no coincide/);

  const cadenaRota = EXTRACTO_MES_1.replace('REF2;-500,00;11.000,00', 'REF2;-500,00;10.999,00');
  assert.throws(() => parseExtractoMensualMpCsv(cadenaRota, { nombreArchivo: '202608.csv' }), /Saldo parcial no coincide/);
});

test('Mercado Pago: extracto mensual a conciliación con deduplicación y continuidad', async () => {
  await withIsolatedDb(async () => {
    const banco = new BaseRepository({ model: MODELS.cuentas }).query().where('tipo', 'banco').get();
    assert.ok(banco?.id, 'se espera una cuenta bancaria de seed para conciliar');

    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-extracto-4444',
      cuenta_tesoreria_id: banco.id,
      activo: 1,
    });

    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const imp1 = svc.importarExtractoMensualCsv({ csvText: EXTRACTO_MES_1, nombre_archivo: '202608.csv' });
    assert.equal(imp1.imported, 2);
    assert.equal(imp1.duplicados, 0);
    assert.equal(imp1.resumen.finalBalance, 11000);
    assert.equal(imp1.cuenta_tesoreria_id, banco.id);

    const extractos = contAvSvc.listExtractoMovimientos({ cuenta_id: banco.id });
    assert.equal(extractos.length, 2);
    const liq = extractos.find(e => e.referencia === 'REF1');
    assert.equal(liq.monto, 1500);
    assert.equal(liq.saldo_parcial, 11500);
    assert.equal(liq.periodo, '2026-08');
    assert.equal(liq.estado, 'pendiente');

    const imp2 = svc.importarExtractoMensualCsv({ csvText: EXTRACTO_MES_1, nombre_archivo: '202608.csv' });
    assert.equal(imp2.imported, 0);
    assert.equal(imp2.duplicados, 2);
    assert.equal(contAvSvc.listExtractoMovimientos({ cuenta_id: banco.id }).length, 2);

    assert.throws(
      () => svc.importarExtractoMensualCsv({ csvText: EXTRACTO_MES_2_CORTO, nombre_archivo: '202609.csv' }),
      /Continuidad de saldo interrumpida/,
    );

    const imp3 = svc.importarExtractoMensualCsv({ csvText: EXTRACTO_MES_2_OK, nombre_archivo: '202609.csv' });
    assert.equal(imp3.imported, 1);
    assert.equal(contAvSvc.listExtractoMovimientos({ cuenta_id: banco.id }).length, 3);
  });
});

test('Mercado Pago: cobro desde pago con retenciones sufridas, transitoria e imputación a la venta', async () => {
  await withIsolatedDb(async () => {
    const bancoId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Test', tipo: 'billetera' });
    const banco = { id: bancoId };
    const contactoId = new BaseRepository({ model: MODELS.contactos }).create({ nombre: 'Cliente MP Test' });
    const ventaId = new BaseRepository({ model: MODELS.ventas }).create({
      fecha: '2026-11-10',
      numero: 'FX 0001-00000001',
      contacto_id: contactoId,
      estado: 'Confirmada',
      total: 12100,
    });

    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-cobro-5555',
      cuenta_tesoreria_id: banco.id,
      activo: 1,
    });

    const pagoApi = {
      id: 555000111,
      external_reference: 'FX 0001-00000001',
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
        { name: 'digital_services-caba', type: 'tax', amounts: { original: 100, refunded: 0 } },
        { name: 'tax_withholding_sirtac-caba', type: 'tax', rate: 1.65, base_amount: 12100, amounts: { original: 200, refunded: 0 } },
      ],
      transaction_details: { net_received_amount: 10800 },
      additional_info: { items: [{ title: 'Producto MP', quantity: 1 }] },
    };
    const svc = new MercadoPagoService({
      sleepImpl: async () => {},
      fetchImpl: async (url) => {
        if (String(url).includes('/v1/payments/search')) {
          return new Response(JSON.stringify({
            paging: { total: 1, limit: 50, offset: 0 },
            results: [pagoApi],
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 404 });
      },
    });

    await svc.importarPagos({ dias: 30 });
    const [pagoRow] = svc.listarPagos({});
    assert.equal(pagoRow.payment_id, '555000111');
    assert.equal(pagoRow.comision_mp, 1000);
    assert.equal(pagoRow.impuestos, 300);

    const sugerencia = svc.sugerirVentaParaPago(pagoRow.id);
    assert.ok(sugerencia.sugerencias.some(s => s.venta_id === ventaId && s.motivo === 'referencia_exacta'));

    const resCobro = svc.crearCobroDesdePago(pagoRow.id, { venta_id: ventaId });
    assert.equal(resCobro.creado, true);
    assert.ok(resCobro.cobro_id);

    const actualizado = svc.listarPagos({}).find(p => p.id === pagoRow.id);
    assert.equal(actualizado.venta_id, ventaId);
    assert.equal(actualizado.cobro_id, resCobro.cobro_id);

    const { cobro, retenciones } = getCobroById(resCobro.cobro_id);
    assert.equal(Number(cobro.monto), 10800);
    assert.equal(Number(cobro.total_retenciones), 200);
    assert.equal(Number(cobro.total_bruto), 12100);
    assert.equal(retenciones.length, 1);
    assert.equal(Number(retenciones[0].monto), 200);
    assert.equal(retenciones[0].jurisdiccion_codigo, '901');
    assert.equal(retenciones[0].codigo_regimen, 'SIRTAC');

    const asiento = new BaseRepository({ model: MODELS.asientos }).query()
      .where('tipo_origen', 'cobro').where('origen_id', resCobro.cobro_id).get();
    assert.ok(asiento, 'el cobro debe generar asiento');
    const lineasAsiento = new BaseRepository({ model: MODELS.asiento_lineas }).query()
      .where('asiento_id', asiento.id).all();
    const sumDebe = lineasAsiento.reduce((s, l) => s + Number(l.debe || 0), 0);
    const sumHaber = lineasAsiento.reduce((s, l) => s + Number(l.haber || 0), 0);
    assert.equal(sumDebe, 12100);
    assert.equal(sumHaber, 12100);
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const codigosDebe = lineasAsiento
      .filter(l => Number(l.debe || 0) > 0 && l.plan_cuenta_id)
      .map(l => planRepo.findById(l.plan_cuenta_id)?.codigo);
    assert.ok(codigosDebe.includes('1.1.09'), `transitoria en debe: ${codigosDebe}`);
    assert.ok(codigosDebe.includes('1.1.05'), `percepciones sufridas en debe: ${codigosDebe}`);
    assert.ok(codigosDebe.includes('5.2.05'), `servicios digitales a gasto: ${codigosDebe}`);

    assert.equal(getFacturaImputado('ventas', ventaId), 12100);

    const otra = svc.crearCobroDesdePago(pagoRow.id, { venta_id: ventaId });
    assert.equal(otra.creado, false);
    assert.equal(otra.cobro_id, resCobro.cobro_id);
  });
});
