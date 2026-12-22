import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contAvSvc from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { getCobroById, createCobro, getFlujoProyectado, getPagoById } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';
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
  procesarFilasDetalleTransacciones,
  clasificarCargosMp,
  determinarSentidoMp,
  eliminarLinkPagoMp,
} from '../src/modules/mercadopago/services/mpService.js';
import { RUBROS_MP, SENTIDOS_MP } from '../src/core/stateMachine.js';
import { JURISDICCIONES_AR } from '../public/lib/jurisdicciones.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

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

  // Mediación, reembolso total y reembolso parcial: estado, detalle y monto.
  const enMediacion = normalizarPagoMp({
    id: 7001, status: 'in_mediation', status_detail: 'pending',
    total_paid_amount: 12100, transaction_amount: 12100, transaction_amount_refunded: 0,
    fee_details: [], transaction_details: { net_received_amount: 0 },
  });
  assert.equal(enMediacion.estado, 'in_mediation');
  assert.equal(enMediacion.estado_detalle, 'pending');
  assert.equal(enMediacion.monto_reembolsado, 0);

  const reembolsadoTotal = normalizarPagoMp({
    id: 7002, status: 'refunded', status_detail: 'refunded',
    total_paid_amount: 12100, transaction_amount: 12100, transaction_amount_refunded: 12100,
    fee_details: [], transaction_details: { net_received_amount: 0 },
  });
  assert.equal(reembolsadoTotal.estado, 'refunded');
  assert.equal(reembolsadoTotal.monto_reembolsado, 12100);

  const reembolsoParcial = normalizarPagoMp({
    id: 7003, status: 'approved', status_detail: 'partially_refunded',
    total_paid_amount: 12100, transaction_amount: 12100, transaction_amount_refunded: 2100,
    charges_details: [
      { name: 'mercadopago_fee', type: 'fee', amounts: { original: 1000, refunded: 100 } },
    ],
    fee_details: [], transaction_details: { net_received_amount: 9100 },
  });
  assert.equal(reembolsoParcial.estado, 'approved');
  assert.equal(reembolsoParcial.estado_detalle, 'partially_refunded');
  assert.equal(reembolsoParcial.monto_reembolsado, 2100);
  assert.equal(reembolsoParcial.comision_mp, 900);

  // Sentido: cobrador = cuenta => ingreso; pagador = cuenta => egreso;
  // cobrador = otro (Facebk) => egreso; sin usuario, respaldo por cargos.
  assert.equal(determinarSentidoMp({ collector: { id: 3706991242 }, payer: { id: 555 }, description: 'Venta' }, 3706991242), 'ingreso');
  assert.equal(determinarSentidoMp({ collector: { id: 246176764 }, payer: {}, description: 'Facebk *zeqxmm2gr4' }, 3706991242), 'egreso');
  assert.equal(determinarSentidoMp({ collector: { id: 111 }, payer: { id: 3706991242 }, description: 'Pago servicio' }, 3706991242), 'egreso');
  assert.equal(determinarSentidoMp({ description: 'Facebk *x' }), 'egreso');
  assert.equal(determinarSentidoMp({ description: 'Venta', charges_details: [{ name: 'meli_percentage_fee', type: 'fee', amounts: { original: 100 } }] }), 'ingreso');
  // Transferencia bancaria entrante a la CVU: pagador = la propia cuenta, pero es INGRESO (top-up)
  assert.equal(determinarSentidoMp({ collector: null, payer: { id: 3706991242 }, payment_method_id: 'cvu', payment_type: 'bank_transfer', description: 'Bank Transfer' }, 3706991242), 'ingreso');

  const csvOk = [
    'payment_id;order_id;external_reference;fecha_creacion;fecha_liberacion;estado;medio_pago;cuotas;productos;bruto;comision_mp;costo_cuotas;impuestos;neto_recibido',
    '777;888;VENTA-9;2026-12-05 10:00:00;2026-12-06 00:00:00;approved;master;6;Casco (x1);50000;4000;1500;1000;',
  ].join('\n');
  const filas = parsePagosCsv(csvOk);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].payment_id, '777');
  assert.equal(filas[0].neto_recibido, 43500);

  const csvRiesgo = [
    'payment_id;order_id;external_reference;fecha_creacion;fecha_liberacion;estado;medio_pago;cuotas;productos;bruto;comision_mp;costo_cuotas;impuestos;neto_recibido;estado_detalle;monto_reembolsado',
    '701;801;;2026-12-05 10:00:00;;in_mediation;visa;1;Casco;12100;1000;0;0;0;pending;0',
    '702;802;;2026-12-05 11:00:00;;refunded;visa;1;Casco;12100;1000;0;0;0;refunded;12100',
  ].join('\n');
  const filasRiesgo = parsePagosCsv(csvRiesgo);
  assert.equal(filasRiesgo.length, 2);
  assert.equal(filasRiesgo[0].estado_detalle, 'pending');
  assert.equal(filasRiesgo[0].monto_reembolsado, 0);
  assert.equal(filasRiesgo[1].estado_detalle, 'refunded');
  assert.equal(filasRiesgo[1].monto_reembolsado, 12100);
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
    const bancoId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Extracto', tipo: 'billetera' });
    const banco = { id: bancoId };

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

    const planRepoSetup = new BaseRepository({ model: MODELS.plan_cuentas });
    const ctaComunId = planRepoSetup.create({
      codigo: '1.1.11', nombre: 'Percepciones IIBB CABA', tipo: 'activo', naturaleza: 'deudora', imputable: 1,
    });
    const ctaSirtacId = planRepoSetup.create({
      codigo: '1.1.12', nombre: 'Percepciones IIBB SIRTAC CABA', tipo: 'activo', naturaleza: 'deudora', imputable: 1,
    });
    const ctaSirtacVentasId = planRepoSetup.create({
      codigo: '2.1.03.01', nombre: 'Percepciones IIBB SIRTAC CABA a Depositar', tipo: 'pasivo', naturaleza: 'acreedora', imputable: 1,
    });
    const impuestoRepoSetup = new BaseRepository({ model: MODELS.impuestos_config });
    impuestoRepoSetup.create({
      nombre: 'Percepción IIBB CABA', tipo: 'percepcion', aplica_a: 'ambos',
      jurisdiccion_codigo: '901', codigo_regimen: 'IIBB', cuenta_contable_id: ctaComunId,
    });
    impuestoRepoSetup.create({
      nombre: 'Percepción IIBB SIRTAC CABA a Depositar', tipo: 'percepcion', aplica_a: 'ventas',
      jurisdiccion_codigo: '901', codigo_regimen: 'SIRTAC', cuenta_contable_id: ctaSirtacVentasId,
    });
    const impuestoSirtacId = impuestoRepoSetup.create({
      nombre: 'Percepción IIBB SIRTAC CABA', tipo: 'percepcion', aplica_a: 'ambos',
      jurisdiccion_codigo: '901', codigo_regimen: 'SIRTAC', cuenta_contable_id: ctaSirtacId,
    });

    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-cobro-5555',
      cuenta_tesoreria_id: banco.id,
      activo: 1,
    });

    const pagoApi = {
      id: 555000111,
      order: { id: 1947000111 },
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

    const meliOrdenId = new BaseRepository({ model: MODELS.meli_ordenes }).create({
      meli_order_id: 1947000111,
      status: 'paid',
      total_amount: 12100,
      venta_id: ventaId,
      sync_estado: 'sincronizado',
    });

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
    assert.equal(Number(retenciones[0].impuesto_id), Number(impuestoSirtacId));
    assert.equal(Number(retenciones[0].plan_cuenta_id), Number(ctaSirtacId));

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
    assert.ok(codigosDebe.includes('1.1.09.01'), `transitoria por cuenta en debe: ${codigosDebe}`);
    assert.ok(codigosDebe.includes('1.1.12'), `percepción SIRTAC CABA en debe: ${codigosDebe}`);
    assert.ok(!codigosDebe.includes('1.1.05'), `no debe caer en la genérica: ${codigosDebe}`);
    assert.ok(codigosDebe.includes('5.2.11'), `servicios digitales a gasto: ${codigosDebe}`);

    assert.equal(getFacturaImputado('ventas', ventaId), 12100);

    const otra = svc.crearCobroDesdePago(pagoRow.id, { venta_id: ventaId });
    assert.equal(otra.creado, false);
    assert.equal(otra.cobro_id, resCobro.cobro_id);

    const espejoMeli = new BaseRepository({ model: MODELS.meli_ordenes }).findById(meliOrdenId);
    assert.equal(espejoMeli.cobro_id, resCobro.cobro_id);

    const egresoId = new BaseRepository({ model: MODELS.mp_pagos }).create({
      cuenta_id: pagoRow.cuenta_id,
      payment_id: '9999',
      external_reference: '',
      order_id: '',
      estado: 'approved',
      medio_pago: 'account_money',
      tipo_medio: 'account_money',
      cuotas: 1,
      descripcion: 'Facebk *test',
      fecha_creacion: '2026-11-12 10:00:00',
      fecha_liberacion: '2026-11-16 00:00:00',
      bruto: 35000,
      comision_mp: 0,
      costo_cuotas: 0,
      impuestos: 0,
      costo_envio: 0,
      neto_recibido: 35000,
      sentido: 'egreso',
      sync_estado: 'sincronizado',
    });
    assert.throws(() => svc.crearCobroDesdePago(egresoId, { venta_id: ventaId }), /egreso\/gasto/);
    assert.throws(() => svc.vincularPagoAVenta(egresoId, ventaId), /egreso\/gasto/);

    const pyl = svc.resumenPylMp({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(pyl.cantidad, 1);
    assert.equal(pyl.bruto, 12100);
    assert.equal(pyl.comision_mp, 1000);
    assert.equal(pyl.percepciones, 200);
    assert.equal(pyl.servicios_digitales, 100);
    assert.equal(pyl.impuestos_total, 300);
    assert.equal(pyl.neto_recibido, 10800);

    const flujo = svc.flujoLiberacionesMp({ desde: '2026-11-01', dias: 30 });
    assert.equal(flujo.total, 10800);
    assert.equal(flujo.liberaciones.length, 1);
    assert.equal(flujo.liberaciones[0].fecha, '2026-11-11');
    assert.equal(flujo.liberaciones[0].pagos[0].cobro_id, resCobro.cobro_id);
  });
});

test('Tesoreria: el flujo proyectado incluye liberaciones MP sin duplicar el cobro de la venta', async () => {
  await withIsolatedDb(async () => {
    const billeteraId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Test', tipo: 'billetera' });
    const contactoId = new BaseRepository({ model: MODELS.contactos }).create({ nombre: 'Cliente Flujo Test' });
    const ventaId = new BaseRepository({ model: MODELS.ventas }).create({
      fecha: '2026-11-10',
      fecha_vencimiento: '2026-11-20',
      numero: 'FX 0001-00000002',
      contacto_id: contactoId,
      estado: 'Confirmada',
      total: 12100,
    });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-test-flujo',
      cuenta_tesoreria_id: billeteraId,
      activo: 1,
    });
    const cfg = getMpConfig({ unmask: true });
    new BaseRepository({ model: MODELS.mp_pagos }).create({
      cuenta_id: cfg.id,
      payment_id: '7777',
      external_reference: '',
      order_id: '',
      estado: 'approved',
      medio_pago: 'visa',
      tipo_medio: 'credit_card',
      cuotas: 1,
      descripcion: 'Producto flujo',
      fecha_creacion: '2026-11-10 10:00:00',
      fecha_liberacion: '2026-11-15 00:00:00',
      bruto: 12100,
      comision_mp: 1000,
      costo_cuotas: 0,
      impuestos: 300,
      costo_envio: 0,
      neto_recibido: 10800,
      venta_id: ventaId,
      cobro_id: null,
      sync_estado: 'sincronizado',
    });

    const flow = getFlujoProyectado({ desde: '2026-11-01', dias: 30 });
    const eventosMp = flow.eventos.filter(e => e.origen === 'mercadopago');
    assert.equal(eventosMp.length, 1);
    assert.equal(eventosMp[0].fecha, '2026-11-15');
    assert.equal(eventosMp[0].monto, 10800);
    assert.equal(flow.eventos.some(e => e.origen === 'venta' && e.origen_id === ventaId), false);
  });
});

test('Mercado Pago: detalle de transacciones deduplica y enriquece movimientos', async () => {
  const headersEs = ['ID DE OPERACIÓN EN MERCADO PAGO', 'TIPO DE OPERACIÓN', 'FECHA DE ORIGEN', 'TIPO DE MEDIO DE PAGO', 'MEDIO DE PAGO', 'VALOR DE LA COMPRA', 'COMISIONES + IVA', 'IMPUESTOS COBRADOS POR RETENCIONES DE IIBB', 'MONTO NETO DE LA OPERACIÓN', 'FECHA DE APROBACIÓN', 'FECHA DE LIQUIDACIÓN DEL DINERO', 'CANAL DE VENTA', 'PLATAFORMA DE COBRO', 'NOMBRE DEL EMISOR', 'PAGADOR'];
  const filaCorta = ['888001', 'Pago aprobado', '2026-11-05', 'credit_card', 'Visa', '10000', '-1500', '-200', '8300'];
  const filaRica = [...filaCorta.slice(0, 8), '8300', '2026-11-05', '2026-11-06', 'Checkout', 'Checkout Pro', 'Banco Ejemplo', 'Cliente Ejemplo'];
  const detalle = procesarFilasDetalleTransacciones([headersEs, filaCorta, filaRica]);
  assert.equal(detalle.length, 1);
  assert.equal(detalle[0].issuer, 'Banco Ejemplo');
  assert.equal(detalle[0].payer, 'Cliente Ejemplo');
  assert.equal(detalle[0].paymentType, 'Tarjeta de crédito');
  assert.equal(detalle[0].netAmount, 8300);

  await withIsolatedDb(async () => {
    saveMpConfig({ nombre_cuenta: 'Cuenta Principal', access_token: 'APP_USR-test-detalle', activo: 1 });
    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const cfg = svc.getMpConfig({ unmask: true });
    const csvText = [headersEs.join(';'), filaRica.join(';')].join('\n');
    const res = svc.importarDetalleCsv({ csvText, cuenta_id: cfg.id });
    assert.equal(res.creados, 1);

    const movs = svc.listarMovimientos({});
    assert.equal(movs.length, 1);
    assert.equal(movs[0].emisor, 'Banco Ejemplo');
    assert.equal(movs[0].pagador, 'Cliente Ejemplo');
    assert.equal(movs[0].marca_medio, 'Visa');
    assert.equal(movs[0].tipo_operacion, 'Pago aprobado');
    assert.equal(movs[0].comision, -1500);
    assert.equal(movs[0].impuestos, -200);
    assert.equal(movs[0].monto_neto, 8300);

    const res2 = svc.importarDetalleCsv({ csvText, cuenta_id: cfg.id });
    assert.equal(res2.creados, 0);
    assert.equal(res2.actualizados, 1);
    assert.equal(svc.listarMovimientos({}).length, 1);
  });
});

function buildXlsxStoredBuffer(sheetXml) {
  const entries = [['xl/worksheets/sheet1.xml', sheetXml]];
  let offset = 0;
  const locals = [];
  const centrals = [];
  for (const [name, content] of entries) {
    const data = Buffer.from(content, 'utf8');
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test('Mercado Pago: importar detalle XLSX enriquece movimientos', async () => {
  await withIsolatedDb(async () => {
    saveMpConfig({ nombre_cuenta: 'Cuenta Principal', access_token: 'APP_USR-test-xlsx', activo: 1 });
    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const cfg = svc.getMpConfig({ unmask: true });

    const inline = (ref, txt) => `<c r="${ref}" t="inlineStr"><is><t>${txt}</t></is></c>`;
    const num = (ref, v) => `<c r="${ref}"><v>${v}</v></c>`;
    const headers = ['ID DE OPERACIÓN EN MERCADO PAGO', 'TIPO DE OPERACIÓN', 'FECHA DE ORIGEN', 'FECHA DE APROBACIÓN', 'FECHA DE LIQUIDACIÓN DEL DINERO', 'TIPO DE MEDIO DE PAGO', 'MEDIO DE PAGO', 'NOMBRE DEL EMISOR', 'PAGADOR', 'VALOR DE LA COMPRA', 'COMISIONES + IVA', 'IMPUESTOS COBRADOS POR RETENCIONES DE IIBB', 'MONTO NETO DE LA OPERACIÓN', 'CANAL DE VENTA', 'PLATAFORMA DE COBRO'];
    const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];
    const headerRow = `<row r="1">${headers.map((h, i) => inline(`${cols[i]}1`, h)).join('')}</row>`;
    const dataRow = `<row r="2">${num('A2', 777001)}${inline('B2', 'Pago aprobado')}${inline('C2', '2026-11-05')}${inline('D2', '2026-11-05')}${inline('E2', '2026-11-06')}${inline('F2', 'credit_card')}${inline('G2', 'Visa')}${inline('H2', 'Banco Ejemplo')}${inline('I2', 'Cliente Ejemplo')}${num('J2', 10000)}${num('K2', -1500)}${num('L2', -200)}${num('M2', 8300)}${inline('N2', 'Checkout')}${inline('O2', 'Checkout Pro')}</row>`;
    const sheetXml = `<worksheet><sheetData>${headerRow}${dataRow}</sheetData></worksheet>`;
    const buf = buildXlsxStoredBuffer(sheetXml);

    const res = svc.importarDetalleXlsx({ archivo_base64: buf.toString('base64'), cuenta_id: cfg.id });
    assert.equal(res.creados, 1);
    const [mov] = svc.listarMovimientos({});
    assert.equal(mov.source_id, '777001');
    assert.equal(mov.emisor, 'Banco Ejemplo');
    assert.equal(mov.pagador, 'Cliente Ejemplo');
    assert.equal(mov.marca_medio, 'Visa');
  });
});

test('Mercado Pago: factura mensual de servicio cancela la transitoria y deja IVA credito', async () => {
  await withIsolatedDb(async () => {
    const billeteraId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Test', tipo: 'billetera' });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-test-factura',
      cuenta_tesoreria_id: billeteraId,
      activo: 1,
    });
    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const transitoria = svc._asegurarCuentaTransitoriaComisiones();
    assert.ok(transitoria?.id);

    // Saldo inicial en transitoria (como si viniera de cobros MP)
    defaultAsientoService.createAsiento({
      fecha: '2026-11-30',
      tipo_origen: 'manual',
      concepto: 'Saldo transitoria test',
      lineas: [
        { plan_cuenta_id: transitoria.id, cuenta_contable: `${transitoria.codigo} ${transitoria.nombre}`, debe: 1000, haber: 0 },
        { plan_cuenta_codigo: '3.2.01', cuenta_contable: '3.2.01 Resultado del Ejercicio', debe: 0, haber: 1000 },
      ],
    });

    const res = svc.cargarFacturaMensualServicio({
      concepto: 'mp_comisiones',
      proveedor_nombre: 'Mercado Pago Test SA',
      proveedor_cuit: '30-12345678-1',
      fecha: '2026-11-30',
      numero: 'FA-A 0001-00000100',
      periodo: '2026-11',
      neto: 1000,
      alicuota_iva: 21,
      transitoria_monto: 1000,
    });

    assert.ok(res.compra_id);
    assert.equal(res.total, 1210);
    assert.equal(res.transitoria_monto, 1000);
    assert.equal(res.resto_caja, 210);

    const compraDespues = new BaseRepository({ model: MODELS.compras }).findById(res.compra_id);
    assert.equal(Number(compraDespues.total), 1210);
    assert.equal(Number(compraDespues.iva_monto), 210);

    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const lineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
    const saldoTransitoria = lineaRepo.findWhere({ plan_cuenta_id: transitoria.id })
      .reduce((s, l) => s + Number(l.debe || 0) - Number(l.haber || 0), 0);
    assert.equal(saldoTransitoria, 0);

    assert.throws(() => svc.cargarFacturaMensualServicio({
      concepto: 'mp_comisiones',
      proveedor_nombre: 'Mercado Pago Test SA',
      fecha: '2026-11-30',
      numero: 'FA-A 0001-00000100',
      neto: 500,
      alicuota_iva: 21,
      transitoria_monto: 0,
      cuenta_tesoreria_id: billeteraId,
    }), /ya está cargada/);

    assert.ok(planRepo.query().where('codigo', '1.1.09').get());
  });
});

test('Mercado Pago: factura mensual con percepciones por jurisdicción suma en analítica', async () => {
  await withIsolatedDb(async () => {
    const billeteraId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Test', tipo: 'billetera' });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-test-factura-perc',
      cuenta_tesoreria_id: billeteraId,
      activo: 1,
    });

    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const ctaPercId = planRepo.create({
      codigo: '1.1.11', nombre: 'Percepciones IIBB CABA', tipo: 'activo', naturaleza: 'deudora', imputable: 1,
    });
    const impuestoId = new BaseRepository({ model: MODELS.impuestos_config }).create({
      nombre: 'Percepción IIBB CABA',
      tipo: 'percepcion',
      aplica_a: 'compras',
      jurisdiccion_codigo: '901',
      codigo_regimen: 'IIBB',
      cuenta_contable_id: ctaPercId,
    });

    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const transitoria = svc._asegurarCuentaTransitoriaComisiones();
    defaultAsientoService.createAsiento({
      fecha: '2026-11-05',
      tipo_origen: 'manual',
      concepto: 'Saldo transitoria test percepciones',
      lineas: [
        { plan_cuenta_id: transitoria.id, cuenta_contable: `${transitoria.codigo} ${transitoria.nombre}`, debe: 1000, haber: 0 },
        { plan_cuenta_codigo: '3.2.01', cuenta_contable: '3.2.01 Resultado del Ejercicio', debe: 0, haber: 1000 },
      ],
    });

    const res = svc.cargarFacturaMensualServicio({
      concepto: 'meli_comisiones',
      proveedor_nombre: 'MercadoLibre S.R.L.',
      proveedor_cuit: '30-70308853-4',
      fecha: '2026-11-05',
      numero: 'A 0011-05471659',
      periodo: '2026-11',
      neto: 1000,
      alicuota_iva: 21,
      cae: '86451587958102',
      cae_vto: '2026-11-15',
      percepciones: [{ nombre: 'Percepción IIBB CABA', jurisdiccion_codigo: '901', monto: 30 }],
      transitoria_monto: 1000,
    });

    assert.equal(res.total, 1240);
    const compra = new BaseRepository({ model: MODELS.compras }).findById(res.compra_id);
    assert.equal(String(compra.cae), '86451587958102');
    assert.equal(Number(compra.otros_impuestos_monto), 30);
    const imps = new BaseRepository({ model: MODELS.compra_impuestos }).findWhere({ compra_id: res.compra_id });
    assert.equal(imps.length, 1);
    assert.equal(Number(imps[0].impuesto_id), Number(impuestoId));

    const ana = svc.getMpAnalytics({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(ana.facturacion_mensual.cantidad, 1);
    assert.equal(ana.facturacion_mensual.neto, 1000);
    assert.equal(ana.facturacion_mensual.iva, 210);
    assert.equal(ana.facturacion_mensual.percepciones, 30);
    assert.equal(ana.facturacion_mensual.total, 1240);
    assert.equal(ana.facturacion_mensual.facturas[0].concepto, 'Comisiones Mercado Libre');
  });
});

test('Mercado Pago: factura mensual con items sin producto genera la compra espejo', async () => {
  await withIsolatedDb(async () => {
    const billeteraId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Test', tipo: 'billetera' });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-test-factura-items',
      cuenta_tesoreria_id: billeteraId,
      activo: 1,
    });
    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const transitoria = svc._asegurarCuentaTransitoriaComisiones();
    defaultAsientoService.createAsiento({
      fecha: '2026-11-05',
      tipo_origen: 'manual',
      concepto: 'Saldo transitoria items',
      lineas: [
        { plan_cuenta_id: transitoria.id, cuenta_contable: `${transitoria.codigo} ${transitoria.nombre}`, debe: 1200, haber: 0 },
        { plan_cuenta_codigo: '3.2.01', cuenta_contable: '3.2.01 Resultado del Ejercicio', debe: 0, haber: 1200 },
      ],
    });

    const res = svc.cargarFacturaMensualServicio({
      concepto: 'meli_comisiones',
      proveedor_nombre: 'MercadoLibre S.R.L.',
      proveedor_cuit: '30-70308853-4',
      fecha: '2026-11-05',
      numero: 'A 0011-05472000',
      periodo: '2026-11',
      items: [
        { descripcion: 'Cargos por venta', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 },
        { descripcion: 'Cargo por envio', cantidad: 2, precio_unitario: 100, alicuota_iva: 10.5 },
      ],
      transitoria_monto: 1200,
    });

    assert.equal(res.total, 1431);
    const compra = new BaseRepository({ model: MODELS.compras }).findById(res.compra_id);
    assert.equal(Number(compra.neto), 1200);
    assert.equal(Number(compra.iva_monto), 231);
    const lineas = new BaseRepository({ model: MODELS.compra_lineas }).findWhere({ compra_id: res.compra_id }).sort((a, b) => a.id - b.id);
    assert.equal(lineas.length, 2);
    assert.equal(lineas[0].descripcion, 'Cargos por venta');
    assert.equal(lineas[0].producto_id, null);
    assert.equal(Number(lineas[1].alicuota_iva), 10.5);
  });
});

test('Mercado Pago: conciliacion agrupada de liquidaciones del extracto', async () => {
  await withIsolatedDb(async () => {
    const billeteraId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Test', tipo: 'billetera' });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-test-agrupada',
      cuenta_tesoreria_id: billeteraId,
      activo: 1,
    });
    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const cfg = svc.getMpConfig({ unmask: true });

    const csvPagos = [
      'payment_id;order_id;external_reference;fecha_creacion;fecha_liberacion;estado;medio_pago;cuotas;productos;bruto;comision_mp;costo_cuotas;impuestos;neto_recibido',
      '9001;;REF-A;2026-11-10 10:00:00;2026-11-11 00:00:00;approved;account_money;1;Prod A;6000;0;0;0;6000',
      '9002;;REF-B;2026-11-10 11:00:00;2026-11-11 00:00:00;approved;account_money;1;Prod B;4800;0;0;0;4800',
    ].join('\n');
    svc.importarPagosCsv({ csvText: csvPagos, cuenta_id: cfg.id });

    const pagoRepo = new BaseRepository({ model: MODELS.mp_pagos });
    for (const pago of svc.listarPagos({})) {
      const cobroId = createCobro({
        fecha: '2026-11-11',
        cuenta_id: billeteraId,
        metodo: 'MercadoPago',
        monto: Number(pago.neto_recibido),
        concepto: `Cobro test ${pago.payment_id}`,
        estado: 'Confirmado',
      });
      pagoRepo.update(pago.id, { cobro_id: cobroId });
    }

    const extractoCsv = [
      'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
      '0,00;10.800,00;0,00;10.800,00',
      'FECHA DE LIBERACIÓN;TIPO DE OPERACIÓN;ID DE REFERENCIA;MONTO;SALDO',
      '11-11-2026;Liquidación de ventas;LIQ-1;10.800,00;10.800,00',
    ].join('\n');
    svc.importarExtractoMensualCsv({ csvText: extractoCsv, nombre_archivo: '202611.csv', cuenta_id: cfg.id });

    const res = svc.conciliarLiquidacionesAgrupadas({ cuenta_id: cfg.id, periodo: '2026-11' });
    assert.equal(res.conciliados, 1);
    assert.equal(res.detalle[0].pagos, 2);

    const extractos = contAvSvc.listExtractoMovimientos({ cuenta_id: billeteraId });
    assert.equal(extractos[0].estado, 'conciliado');
    assert.equal(extractos[0].entidad_tipo, 'mp_liquidacion');

    const resumenes = svc.resumenesMensuales({ cuenta_id: cfg.id });
    assert.equal(resumenes.length, 1);
    assert.equal(resumenes[0].periodo, '2026-11');
    assert.equal(resumenes[0].saldo_final, 10800);
  });
});

test('Mercado Pago: analitica agrega ingresos por medio/rubro y excluye egresos', async () => {
  await withIsolatedDb(async () => {
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-test-analytics',
      activo: 1,
    });
    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    const cfg = svc.getMpConfig({ unmask: true });

    const csvPagos = [
      'payment_id;order_id;external_reference;fecha_creacion;fecha_liberacion;estado;medio_pago;cuotas;productos;bruto;comision_mp;costo_cuotas;impuestos;neto_recibido',
      '9101;;REF-A;2026-11-10 10:00:00;2026-11-11 00:00:00;approved;master;1;Prod A;6000;600;0;100;5300',
      '9102;;REF-B;2026-11-10 11:00:00;2026-11-11 00:00:00;approved;master;1;Prod B;4800;480;0;0;4320',
    ].join('\n');
    svc.importarPagosCsv({ csvText: csvPagos, cuenta_id: cfg.id });

    new BaseRepository({ model: MODELS.mp_pagos }).create({
      cuenta_id: cfg.id,
      payment_id: '9103',
      external_reference: '',
      order_id: '',
      estado: 'approved',
      medio_pago: 'account_money',
      tipo_medio: 'account_money',
      cuotas: 1,
      descripcion: 'Facebk *test',
      fecha_creacion: '2026-11-12 10:00:00',
      fecha_liberacion: '2026-11-12 00:00:00',
      bruto: 35000,
      comision_mp: 0,
      costo_cuotas: 0,
      impuestos: 0,
      costo_envio: 0,
      neto_recibido: 35000,
      sentido: 'egreso',
      sync_estado: 'sincronizado',
    });

    svc.importarExtractoCsv({
      csvText: SETTLEMENT_CSV,
      cuenta_id: cfg.id,
      mapa_descripciones: { 333: { descripcion: 'Facebk *abc123', ref: '' } },
    });

    const ana = svc.getMpAnalytics({ desde: '2026-11-01', hasta: '2026-12-31' });
    assert.equal(ana.kpis.operaciones_ingreso, 2);
    assert.equal(ana.kpis.operaciones_egreso, 1);
    assert.equal(ana.kpis.bruto_total, 10800);
    assert.equal(ana.kpis.neto_total, 9620);
    assert.equal(ana.kpis.deducciones_total, 1180);
    assert.equal(ana.kpis.gastos_egresos_total, 35000);
    assert.equal(ana.por_medio.length, 1);
    assert.equal(ana.por_medio[0].medio, 'master');
    assert.equal(ana.por_medio[0].count, 2);
    assert.ok(ana.por_rubro.some(r => r.categoria === RUBROS_MP.PUBLICIDAD && r.egresos === 1000));
    assert.equal(ana.serie_diaria.length, 1);
    assert.equal(ana.serie_diaria[0].neto, 9620);
    assert.equal(ana.alertas.sin_vincular_count, 2);
    assert.equal(ana.alertas.egresos_count, 1);
  });
});

test('Mercado Pago: gasto desde egreso crea Pago con plan publicidad y advierte doble cobro', async () => {
  await withIsolatedDb(async () => {
    const billeteraId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Test', tipo: 'billetera' });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-test-gasto',
      cuenta_tesoreria_id: billeteraId,
      auto_crear_cobros: 1,
      activo: 1,
    });
    new BaseRepository({ model: MODELS.meli_config }).create({
      nombre_tienda: 'Tienda test',
      access_token: 'x',
      auto_crear_cobros: 1,
      activo: 1,
    });
    const svc = new MercadoPagoService({ sleepImpl: async () => {} });
    assert.equal(svc.getMpConfig().advertencia_doble_cobro, true);

    const cfg = svc.getMpConfig({ unmask: true });
    const egresoId = new BaseRepository({ model: MODELS.mp_pagos }).create({
      cuenta_id: cfg.id,
      payment_id: '9999001',
      external_reference: '',
      order_id: '',
      estado: 'approved',
      medio_pago: 'account_money',
      tipo_medio: 'account_money',
      cuotas: 1,
      descripcion: 'Facebk *gasto-test',
      fecha_creacion: '2026-11-12 10:00:00',
      fecha_liberacion: '2026-11-12 00:00:00',
      bruto: 35000,
      comision_mp: 0,
      costo_cuotas: 0,
      impuestos: 0,
      costo_envio: 0,
      neto_recibido: 35000,
      sentido: 'egreso',
      sync_estado: 'sincronizado',
    });

    const res = svc.crearGastoDesdeOperacionMp(egresoId, { proveedor_nombre: 'Meta' });
    assert.ok(res.pago_gasto_id);

    const { pago } = getPagoById(res.pago_gasto_id);
    assert.equal(Number(pago.monto), 35000);
    assert.equal(Number(pago.cuenta_id), billeteraId);
    assert.equal(Number(pago.plan_cuenta_id) > 0, true);
    const planGasto = new BaseRepository({ model: MODELS.plan_cuentas }).findById(pago.plan_cuenta_id);
    assert.equal(planGasto.codigo, '5.2.10');

    const pagoRow = new BaseRepository({ model: MODELS.mp_pagos }).findById(egresoId);
    assert.equal(pagoRow.pago_gasto_id, res.pago_gasto_id);

    assert.throws(() => svc.crearGastoDesdeOperacionMp(egresoId, { proveedor_nombre: 'Meta' }), /ya tiene un pago de gasto/);
    assert.throws(() => svc.crearCobroDesdePago(egresoId, { venta_id: 1 }), /egreso\/gasto/);

    // Egreso autorizado sin capturar: el neto todavía es 0 y el gasto va por el bruto.
    const autorizadoId = new BaseRepository({ model: MODELS.mp_pagos }).create({
      cuenta_id: cfg.id,
      payment_id: '9999002',
      external_reference: '',
      order_id: '',
      estado: 'authorized',
      estado_detalle: 'pending_capture',
      medio_pago: 'account_money',
      tipo_medio: 'account_money',
      cuotas: 1,
      descripcion: 'Facebk *autorizado',
      fecha_creacion: '2026-12-12 10:00:00',
      fecha_liberacion: '2026-12-12 00:00:00',
      bruto: 35035.16,
      comision_mp: 3774.99,
      costo_cuotas: 0,
      impuestos: 8058.08,
      costo_envio: 0,
      monto_reembolsado: 0,
      neto_recibido: 0,
      sentido: 'egreso',
      sync_estado: 'sincronizado',
    });
    const resAutorizado = svc.crearGastoDesdeOperacionMp(autorizadoId, { proveedor_nombre: 'Meta' });
    assert.equal(Number(getPagoById(resAutorizado.pago_gasto_id).pago.monto), 35035.16);

    const pendienteId = new BaseRepository({ model: MODELS.mp_pagos }).create({
      cuenta_id: cfg.id,
      payment_id: '9999003',
      external_reference: '',
      order_id: '',
      estado: 'pending',
      estado_detalle: 'pending_waiting_payment',
      medio_pago: 'account_money',
      cuotas: 1,
      descripcion: 'Facebk *pendiente',
      fecha_creacion: '2026-12-12 11:00:00',
      bruto: 1000,
      neto_recibido: 0,
      sentido: 'egreso',
      sync_estado: 'sincronizado',
    });
    assert.throws(() => svc.crearGastoDesdeOperacionMp(pendienteId, { proveedor_nombre: 'Meta' }), /aprobada o autorizada/);
  });
});

test('Mercado Pago: cobro online crea preferencia con items con IVA y guarda el link en la venta', async () => {
  await withIsolatedDb(async () => {
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-cobro-online',
      activo: 1,
      url_notificacion: 'https://example.com/mp/notificaciones',
    });

    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const clienteId = contactoRepo.create({ nombre: 'Cliente Cobro Online', email: 'cliente@test.com' });
    const ventaRepo = new BaseRepository({ model: MODELS.ventas });
    const lineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
    const ventaId = ventaRepo.create({
      fecha: '2026-12-10',
      numero: 'FA-B 0001-00000077',
      contacto_id: clienteId,
      tipo_comprobante: 'FA-B',
      estado: 'Confirmada',
      neto: 10000,
      iva_monto: 2100,
      total: 12100,
    });
    lineaRepo.create({
      venta_id: ventaId,
      descripcion: 'Bota Moto',
      cantidad: 1,
      precio_unitario: 10000,
      alicuota_iva: 21,
    });

    const llamadas = [];
    const fetchImpl = async (url, opts = {}) => {
      llamadas.push({ url: String(url), opts });
      return new Response(JSON.stringify({
        id: 'pref-123',
        init_point: 'https://mpago.la/link-cobro-123',
        sandbox_init_point: 'https://sandbox.mpago.la/link-cobro-123',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const svc = new MercadoPagoService({ fetchImpl, sleepImpl: async () => {} });

    const res = await svc.crearPreferenciaPagoMp(ventaId);
    assert.equal(res.preference_id, 'pref-123');
    assert.equal(res.init_point, 'https://mpago.la/link-cobro-123');

    const ventaTras = ventaRepo.findById(ventaId);
    assert.equal(ventaTras.mp_preference_id, 'pref-123');
    assert.equal(ventaTras.mp_link_pago, 'https://mpago.la/link-cobro-123');

    assert.equal(llamadas.length, 1);
    assert.ok(llamadas[0].url.includes('/checkout/preferences'));
    const body = JSON.parse(llamadas[0].opts.body);
    assert.equal(body.external_reference, 'FA-B 0001-00000077');
    assert.equal(body.notification_url, 'https://example.com/mp/notificaciones');
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].title, 'Bota Moto');
    assert.equal(body.items[0].unit_price, 12100);

    const borradorId = ventaRepo.create({
      fecha: '2026-12-10',
      numero: 'FA-B 0001-00000078',
      contacto_id: clienteId,
      tipo_comprobante: 'FA-B',
      estado: 'Borrador',
      total: 5000,
    });
    lineaRepo.create({
      venta_id: borradorId,
      descripcion: 'Bota Moto',
      cantidad: 1,
      precio_unitario: 5000,
      alicuota_iva: 0,
    });
    await assert.rejects(() => svc.crearPreferenciaPagoMp(borradorId), /confirmadas o entregadas/);
  });
});

test('Mercado Pago: quitar el link de pago limpia la venta y es idempotente', async () => {
  await withIsolatedDb(async () => {
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-links',
      activo: 1,
    });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const clienteId = contactoRepo.create({ nombre: 'Cliente Links', email: 'links@test.com' });
    const ventaRepo = new BaseRepository({ model: MODELS.ventas });
    const lineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
    const ventaId = ventaRepo.create({
      fecha: '2026-12-10',
      numero: 'FA-B 0001-00000090',
      contacto_id: clienteId,
      tipo_comprobante: 'FA-B',
      estado: 'Confirmada',
      neto: 10000,
      iva_monto: 2100,
      total: 12100,
    });
    lineaRepo.create({
      venta_id: ventaId,
      descripcion: 'Bota Moto',
      cantidad: 1,
      precio_unitario: 10000,
      alicuota_iva: 21,
    });

    const svc = new MercadoPagoService({
      fetchImpl: async () => new Response(JSON.stringify({
        id: 'pref-999',
        init_point: 'https://mpago.la/link-999',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      sleepImpl: async () => {},
    });
    const creada = await svc.crearPreferenciaPagoMp(ventaId);
    assert.equal(creada.preference_id, 'pref-999');
    assert.equal(ventaRepo.findById(ventaId).mp_link_pago, 'https://mpago.la/link-999');

    const quitada = eliminarLinkPagoMp(ventaId);
    assert.equal(quitada.ok, true);
    assert.equal(quitada.removed, true);
    const trasQuitar = ventaRepo.findById(ventaId);
    assert.equal(trasQuitar.mp_link_pago, '');
    assert.equal(trasQuitar.mp_preference_id, '');

    const segunda = eliminarLinkPagoMp(ventaId);
    assert.equal(segunda.ok, true);
    assert.equal(segunda.removed, false);

    assert.throws(() => eliminarLinkPagoMp(999999), /Venta no encontrada/);
  });
});

test('Mercado Pago §9 ítem 6: la cuenta vinculada debe ser billetera activa de la empresa', async () => {
  await withIsolatedDb(async () => {
    const cuentasRepo = new BaseRepository({ model: MODELS.cuentas });
    const bancoId = cuentasRepo.create({ nombre: 'Banco Común Test', tipo: 'banco' });
    assert.throws(
      () => saveMpConfig({ nombre_cuenta: 'Cuenta Principal', access_token: 'APP_USR-token-billetera-1', cuenta_tesoreria_id: bancoId, activo: 1 }),
      /debe ser de tipo billetera/,
    );

    const billeteraId = cuentasRepo.create({ nombre: 'Mercado Pago Billetera Test', tipo: 'billetera' });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-billetera-2',
      cuenta_tesoreria_id: billeteraId,
      activo: 1,
    });
    assert.equal(getMpConfig().cuenta_tesoreria_id, billeteraId);
  });
});

test('Mercado Pago: mediación y reembolso no crean cobro; el parcial cobra el retenido y la entrada en revisión con cobro avisa', async () => {
  await withIsolatedDb(async () => {
    const billeteraId = new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Mercado Pago Riesgo Test', tipo: 'billetera' });
    const contactoId = new BaseRepository({ model: MODELS.contactos }).create({ nombre: 'Cliente MP Riesgo' });
    const ventaId = new BaseRepository({ model: MODELS.ventas }).create({
      fecha: '2026-12-10',
      numero: 'FX 0001-00000099',
      contacto_id: contactoId,
      estado: 'Confirmada',
      total: 12100,
    });
    saveMpConfig({
      nombre_cuenta: 'Cuenta Principal',
      access_token: 'APP_USR-token-riesgo-7777',
      cuenta_tesoreria_id: billeteraId,
      auto_crear_cobros: 1,
      activo: 1,
    });

    const pagoBase = (id, extra) => ({
      id,
      external_reference: 'FX 0001-00000099',
      payment_method_id: 'visa',
      payment_type_id: 'credit_card',
      installments: 1,
      date_created: '2026-12-10T10:00:00.000-03:00',
      money_release_date: '2026-12-11T00:00:00.000-03:00',
      total_paid_amount: 12100,
      additional_info: { items: [{ title: 'Producto MP', quantity: 1 }] },
      ...extra,
    });
    const pagosApi = [
      pagoBase(7001, {
        status: 'in_mediation',
        status_detail: 'pending',
        transaction_amount_refunded: 0,
        fee_details: [],
        charges_details: [{ name: 'mercadopago_fee', type: 'fee', amounts: { original: 1000, refunded: 0 } }],
        transaction_details: { net_received_amount: 11100 },
      }),
      pagoBase(7002, {
        status: 'refunded',
        status_detail: 'refunded',
        transaction_amount_refunded: 12100,
        fee_details: [],
        charges_details: [{ name: 'mercadopago_fee', type: 'fee', amounts: { original: 1000, refunded: 1000 } }],
        transaction_details: { net_received_amount: 0 },
      }),
      pagoBase(7003, {
        status: 'approved',
        status_detail: 'partially_refunded',
        transaction_amount_refunded: 2100,
        fee_details: [],
        charges_details: [{ name: 'mercadopago_fee', type: 'fee', amounts: { original: 1000, refunded: 100 } }],
        transaction_details: { net_received_amount: 9100 },
      }),
    ];

    const svc = new MercadoPagoService({
      sleepImpl: async () => {},
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('/users/me')) {
          return new Response(JSON.stringify({ id: 4242, nickname: 'tienda_test', site_id: 'MLA' }), { status: 200 });
        }
        if (u.includes('/v1/payments/search')) {
          return new Response(JSON.stringify({
            paging: { total: pagosApi.length, limit: 50, offset: 0 },
            results: pagosApi,
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 404 });
      },
    });

    await svc.importarPagos({ dias: 30 });
    const porPaymentId = (pid) => svc.listarPagos({}).find(p => p.payment_id === pid);

    const enMediacion = porPaymentId('7001');
    assert.equal(enMediacion.estado, 'in_mediation');
    assert.equal(enMediacion.estado_detalle, 'pending');
    assert.equal(enMediacion.cobro_id, null);
    assert.throws(() => svc.crearCobroDesdePago(enMediacion.id, { venta_id: ventaId }), /mediación/);

    const reembolsado = porPaymentId('7002');
    assert.equal(reembolsado.estado, 'refunded');
    assert.equal(Number(reembolsado.monto_reembolsado), 12100);
    assert.equal(reembolsado.cobro_id, null);
    assert.throws(() => svc.crearCobroDesdePago(reembolsado.id, { venta_id: ventaId }), /reembolsado/);

    const parcial = porPaymentId('7003');
    assert.equal(parcial.estado_detalle, 'partially_refunded');
    assert.equal(Number(parcial.monto_reembolsado), 2100);
    assert.ok(parcial.cobro_id, 'el reembolso parcial aprobado crea el cobro por el retenido');
    const cobroParcial = getCobroById(parcial.cobro_id).cobro;
    assert.equal(Number(cobroParcial.monto), 9100);

    const pyl = svc.resumenPylMp({ desde: '2026-12-01', hasta: '2026-12-31' });
    assert.equal(pyl.monto_reembolsado, 2100);

    const ana = svc.getMpAnalytics({ desde: '2026-12-01', hasta: '2026-12-31' });
    assert.equal(ana.kpis.reembolsos_total, 2100);
    assert.equal(ana.alertas.en_mediacion_count, 1);
    assert.equal(ana.alertas.reembolsados_count, 1);
    assert.equal(ana.alertas.con_cobro_en_revision_count, 0);

    // El pago parcial pasa a reembolsado total con el cobro ya creado.
    pagosApi[2] = pagoBase(7003, {
      status: 'refunded',
      status_detail: 'refunded',
      transaction_amount_refunded: 12100,
      fee_details: [],
      charges_details: [{ name: 'mercadopago_fee', type: 'fee', amounts: { original: 1000, refunded: 1000 } }],
      transaction_details: { net_received_amount: 0 },
    });
    await svc.importarPagos({ dias: 30 });

    assert.throws(
      () => svc.crearCobroDesdePago(parcial.id, { venta_id: ventaId }),
      /ya tiene un cobro, pero entró en mediación, reembolso o contracargo/,
    );
    const logs = svc.listMpSyncLogs();
    assert.ok(logs.some(l => l.entidad === 'cobros' && l.estado === 'warning' && String(l.referencia) === '7003'));

    const ana2 = svc.getMpAnalytics({ desde: '2026-12-01', hasta: '2026-12-31' });
    assert.equal(ana2.alertas.reembolsados_count, 2);
    assert.equal(ana2.alertas.con_cobro_en_revision_count, 1);
  });
});

test('Mercado Pago: tax_withholding por jurisdicción y servicios digitales se mapean a percepciones sembradas', async () => {
  await withIsolatedDb(async () => {
    const cargos = clasificarCargosMp({
      total_paid_amount: 222800,
      charges_details: [
        { name: 'tax_withholding-santa_fe', type: 'tax', rate: 5, base_amount: 167400, amounts: { original: 8370, refunded: 0 } },
        { name: 'digital_services-null', type: 'tax', rate: 21, base_amount: 35035.16, amounts: { original: 7357.38, refunded: 0 } },
        { name: 'digital_services-caba', type: 'tax', rate: 2, base_amount: 35035.16, amounts: { original: 700.7, refunded: 0 } },
      ],
    });
    assert.equal(cargos.digital_monto, 7357.38);
    assert.equal(cargos.retenciones.length, 2);

    const santaFe = cargos.retenciones.find(r => r.jurisdiccion_codigo === '921');
    assert.ok(santaFe);
    assert.equal(santaFe.nombre, 'Percepción IIBB Santa Fe');
    assert.equal(santaFe.codigo_regimen, 'IIBB');
    assert.equal(santaFe.monto, 8370);

    const digitalCaba = cargos.retenciones.find(r => r.charge_name === 'digital_services-caba');
    assert.ok(digitalCaba);
    assert.equal(digitalCaba.nombre, 'Percepción IIBB servicios digitales Ciudad Autónoma de Buenos Aires');
    assert.equal(digitalCaba.codigo_regimen, 'IIBB');
    assert.equal(digitalCaba.monto, 700.7);

    assert.equal(cargos.impuestos, 16428.08);

    const impRepo = new BaseRepository({ model: MODELS.impuestos_config });
    const percepciones = impRepo.query().where('tipo', 'percepcion').where('jurisdiccion_codigo', '!=', '').all();
    const retencionesIIBB = impRepo.query().where('tipo', 'retencion').where('jurisdiccion_codigo', '!=', '').all();
    for (const jur of JURISDICCIONES_AR) {
      assert.ok(
        percepciones.some(p => p.jurisdiccion_codigo === jur.codigo),
        `falta la percepción IIBB sembrada para ${jur.nombre}`,
      );
      assert.ok(
        retencionesIIBB.some(p => p.jurisdiccion_codigo === jur.codigo),
        `falta la retención IIBB sembrada para ${jur.nombre}`,
      );
    }
    const percCaba = impRepo.query().where('codigo', 'PERC-IIBB-CABA').get();
    assert.equal(percCaba.nombre, 'Percepción IIBB Ciudad Autónoma de Buenos Aires');
    assert.equal(percCaba.codigo_regimen, 'IIBB');
    const retBa = impRepo.query().where('codigo', 'RET-IIBB-ARBA').get();
    assert.equal(retBa.nombre, 'Retención IIBB Buenos Aires');
    assert.equal(retBa.codigo_regimen, 'IIBB');
  });
});

test('settlement: rangos mayores a 30 dias se piden en ventanas y se unen los CSV', async () => {
  let posts = 0;
  const rangos = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/v1/account/settlement_report') && opts.method === 'POST') {
      posts += 1;
      rangos.push(JSON.parse(opts.body));
      return new Response('{}', { status: 202 });
    }
    if (u.includes('/v1/account/settlement_report/list')) {
      return new Response(JSON.stringify([
        { file_name: `extracto_${posts}.csv`, date_created: new Date().toISOString() },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/v1/account/settlement_report/')) {
      const n = /extracto_(\d+)\.csv/.exec(u)?.[1] || posts;
      return new Response(`SOURCE_ID,MONTO\nS${n},100\n`, { status: 200, headers: { 'Content-Type': 'text/csv' } });
    }
    return new Response('{}', { status: 404 });
  };
  const svc = new MercadoPagoService({ fetchImpl, sleepImpl: async () => {} });
  const inicio = new Date('2026-09-22T00:00:00.000Z');
  const fin = new Date('2026-12-21T12:00:00.000Z');
  const res = await svc._descargarSettlementCsv('tok', inicio, fin);
  assert.equal(posts, 3);
  assert.ok(res.csvText.includes('S1,100') && res.csvText.includes('S3,100'));
  assert.equal(res.csvText.split('SOURCE_ID').length - 1, 1);
  for (const rango of rangos) {
    const dias = (new Date(rango.end_date) - new Date(rango.begin_date)) / 86400000;
    assert.ok(dias <= 31, `ventana de ${dias} dias`);
  }
});
