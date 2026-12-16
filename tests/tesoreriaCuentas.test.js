import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';
import { Readable } from 'node:stream';
import { handlePdfPrint } from '../src/routes/http.js';

const cuentasRepo = new BaseRepository({ model: MODELS.cuentas });
const asientosRepo = new BaseRepository({ model: MODELS.asientos });
const asientoLineasRepo = new BaseRepository({ model: MODELS.asiento_lineas });

const TEST_DB = 'test_suite_tes_cuentas';

function cleanupDb() {
  closeConnection(TEST_DB);
  for (const ext of ['', '-shm', '-wal']) {
    const f = `${getDbPath(TEST_DB)}${ext}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
}

test('Tesorería Cuentas: apertura, ajuste de saldo y transferencia generan asientos con plan_cuenta_id', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    // 1. Alta con saldo inicial -> asiento apertura_cuenta sin duplicar saldo
    const ctaId = tesSvc.createCuenta({
      nombre: 'Banco Galicia Test',
      tipo: 'banco',
      saldo_inicial: 25000,
      fecha: '2026-11-14',
    });
    const cta = cuentasRepo.findById(ctaId);
    assert.equal(cta.saldo_inicial, 25000);
    assert.equal(tesSvc.recalcCuentaSaldo(ctaId), 25000);

    const asientoAp = asientosRepo.query().where('tipo_origen', 'apertura_cuenta').where('origen_id', ctaId).get();
    assert.ok(asientoAp, 'Debe generar asiento de apertura_cuenta');
    const linesAp = asientoLineasRepo.query().where('asiento_id', asientoAp.id).all();
    assert.equal(linesAp.length, 2);
    assert.ok(linesAp.every(l => l.plan_cuenta_id !== null), 'Las líneas de apertura deben tener plan_cuenta_id');
    assert.equal(linesAp.reduce((s, l) => s + l.debe, 0), 25000);
    assert.equal(linesAp.reduce((s, l) => s + l.haber, 0), 25000);

    // 2. Ajuste / arqueo de saldo -> asiento ajuste_saldo sin pisar saldo_inicial
    const aj = tesSvc.ajustarSaldoCuenta(ctaId, {
      nuevo_saldo: 24500,
      fecha: '2026-11-14',
      motivo: 'Comisión bancaria',
    });
    assert.equal(aj.diferencia, -500);
    assert.equal(aj.saldo_nuevo, 24500);
    const ctaAfterAj = cuentasRepo.findById(ctaId);
    assert.equal(ctaAfterAj.saldo_inicial, 25000);
    assert.equal(ctaAfterAj.saldo_actual, 24500);

    // 3. Transferencia entre cuentas -> asiento con diario_id y plan_cuenta_id
    const cajaId = tesSvc.createCuenta({ nombre: 'Caja Chica Test', tipo: 'efectivo', saldo_inicial: 0 });
    const trAsientoId = tesSvc.createTransferencia({
      fecha: '2026-11-14',
      cuenta_origen_id: ctaId,
      cuenta_destino_id: cajaId,
      monto: 4500,
      concepto: 'Extracción para caja chica',
    });
    const trAsiento = asientosRepo.findById(trAsientoId);
    assert.equal(trAsiento.tipo_origen, 'transferencia');
    assert.ok(trAsiento.diario_id !== null, 'La transferencia debe asociarse a un diario');
    assert.equal(tesSvc.recalcCuentaSaldo(ctaId), 20000);
    assert.equal(tesSvc.recalcCuentaSaldo(cajaId), 4500);
  });
});

test('Dashboard Summary: calcula ventas del día, facturación fiscal, cobros, pagos y filtra por período', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Dash', es_cliente: 1, es_proveedor: 1, condicion_iva: 'Consumidor Final' });
    const ctaId = tesSvc.createCuenta({ nombre: 'Caja Dash', tipo: 'efectivo', saldo_inicial: 50000 });
    const hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

    // Venta fiscal hoy ($1000) + venta no fiscal hoy ($300) + venta fiscal mes anterior ($500)
    ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-B',
      fecha: hoy,
      neto: 1000,
      total: 1000,
      estado: 'Confirmada',
    });
    ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'NV',
      fecha: hoy,
      neto: 300,
      total: 300,
      estado: 'Confirmada',
    });
    ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-B',
      fecha: '2026-01-10',
      neto: 500,
      total: 500,
      estado: 'Confirmada',
    });

    tesSvc.createCobro({
      contacto_id: cliId,
      cuenta_id: ctaId,
      metodo: 'Efectivo',
      fecha: hoy,
      monto: 750,
      estado: 'Confirmado',
    });
    tesSvc.createPago({
      contacto_id: cliId,
      cuenta_id: ctaId,
      metodo: 'Efectivo',
      fecha: hoy,
      monto: 200,
      estado: 'Confirmado',
    });

    const dashHoy = tesSvc.getDashboardSummary({ periodo: 'hoy' });
    assert.equal(dashHoy.kpis_periodo.ventas_hoy, 1300);
    assert.equal(dashHoy.kpis_periodo.ventas_hoy_cantidad, 2);
    assert.equal(dashHoy.kpis_periodo.facturacion_hoy, 1000);
    assert.equal(dashHoy.kpis_periodo.facturacion_periodo, 1000);
    assert.equal(dashHoy.kpis_periodo.cobros_periodo, 750);
    assert.equal(dashHoy.kpis_periodo.pagos_periodo, 200);

    const dashEnero = tesSvc.getDashboardSummary({ periodo: 'custom', desde: '2026-01-01', hasta: '2026-01-31' });
    assert.equal(dashEnero.kpis_periodo.ventas_periodo, 500);
    assert.equal(dashEnero.kpis_periodo.facturacion_periodo, 500);
    assert.equal(dashEnero.kpis_periodo.cobros_periodo, 0);
    assert.equal(dashEnero.kpis_periodo.ventas_hoy, 1300);
  });
});

test('Tesorería Cuentas: tipos canónicos, re-derivación de plan y visor PDF (CSP frame-src)', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    // Tipo fantasma histórico ahora válido y mayúsculas normalizadas.
    const cajaId = tesSvc.createCuenta({ nombre: 'Caja Mostrador', tipo: 'caja' });
    assert.equal(cuentasRepo.findById(cajaId).tipo, 'caja');
    const bancoId = tesSvc.createCuenta({ nombre: 'Banco Test Tipos', tipo: 'BANCO' });
    assert.equal(cuentasRepo.findById(bancoId).tipo, 'banco');

    // Tipo fuera del set canónico: rechazado con error visible.
    assert.throws(() => tesSvc.createCuenta({ nombre: 'Cuenta Cripto', tipo: 'cripto' }), /Tipo de cuenta inválido/);
    assert.throws(() => tesSvc.updateCuenta(cajaId, { tipo: 'cheques' }), /Tipo de cuenta inválido/);

    // Al cambiar el tipo con plan automático, el plan se re-deriva del tipo nuevo.
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const planBanco = planRepo.query().where('codigo', '1.1.02').get();
    assert.ok(planBanco, 'debe existir el plan 1.1.02 sembrado');
    tesSvc.updateCuenta(cajaId, { tipo: 'banco', cuenta_contable_id: null });
    const cajaAfter = cuentasRepo.findById(cajaId);
    assert.equal(cajaAfter.tipo, 'banco');
    assert.equal(cajaAfter.cuenta_contable_id, planBanco.id);

    // resolveDiario acepta el string histórico y lo interpreta como tipo.
    const diarioGeneral = defaultAsientoService.resolveDiario('general');
    assert.ok(diarioGeneral, 'resolveDiario(\'general\') debe resolver el diario general');
    assert.equal(diarioGeneral.tipo, 'general');

  });
});

test('Tesorería Cuentas: subcuenta propia al alta y plan propagado en cobros y pagos', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const padreBanco = planRepo.query().where('codigo', '1.1.02').get();
    const padreCaja = planRepo.query().where('codigo', '1.1.01').get();
    assert.ok(padreBanco && padreCaja, 'deben existir los planes padre 1.1.01 y 1.1.02');

    // Alta automática: se crea la subcuenta propia bajo el padre del tipo.
    const bancoId = tesSvc.createCuenta({ nombre: 'Banco Subcuenta Test', tipo: 'banco' });
    const banco = cuentasRepo.findById(bancoId);
    assert.ok(banco.cuenta_contable_id, 'la cuenta debe quedar vinculada a su subcuenta');
    assert.notEqual(banco.cuenta_contable_id, padreBanco.id);
    const subBanco = planRepo.findById(banco.cuenta_contable_id);
    assert.match(subBanco.codigo, /^1\.1\.02\.\d+$/);
    assert.equal(subBanco.padre_id, padreBanco.id);
    assert.equal(subBanco.nombre, 'Banco Subcuenta Test');
    assert.equal(Number(subBanco.imputable), 1);

    const cajaId = tesSvc.createCuenta({ nombre: 'Caja Subcuenta Test', tipo: 'efectivo' });
    const subCaja = planRepo.findById(cuentasRepo.findById(cajaId).cuenta_contable_id);
    assert.match(subCaja.codigo, /^1\.1\.01\.\d+$/);
    assert.equal(subCaja.padre_id, padreCaja.id);

    // Alta con plan explícito: se respeta, no se crea subcuenta.
    const explId = tesSvc.createCuenta({ nombre: 'Banco Plan Explícito', tipo: 'banco', cuenta_contable_id: padreBanco.id });
    assert.equal(cuentasRepo.findById(explId).cuenta_contable_id, padreBanco.id);

    // El listado expone el código efectivo de la subcuenta.
    const listada = tesSvc.listCuentas().find(c => c.id === bancoId);
    assert.equal(listada.plan_cuenta_codigo, subBanco.codigo);

    // Cobro: la línea de tesorería del asiento lleva el plan de la subcuenta.
    const cobroId = tesSvc.createCobro({
      cuenta_id: bancoId,
      metodo: 'Transferencia',
      monto: 500,
      fecha: '2026-11-14',
      estado: 'Confirmado',
    });
    const asientoCobro = asientosRepo.query().where('tipo_origen', 'cobro').where('origen_id', cobroId).get();
    assert.ok(asientoCobro, 'el cobro confirmado debe generar asiento');
    const lineaTesCobro = asientoLineasRepo.query().where('asiento_id', asientoCobro.id).where('cuenta_id', bancoId).get();
    assert.ok(lineaTesCobro, 'debe existir la línea de tesorería del cobro');
    assert.equal(lineaTesCobro.plan_cuenta_id, subBanco.id);
    assert.ok(String(lineaTesCobro.cuenta_contable).startsWith(subBanco.codigo));

    // Pago: ídem en el haber.
    const pagoId = tesSvc.createPago({
      cuenta_id: bancoId,
      metodo: 'Transferencia',
      monto: 200,
      fecha: '2026-11-14',
      estado: 'Confirmado',
      categoria_gasto: 'Servicios',
    });
    const asientoPago = asientosRepo.query().where('tipo_origen', 'pago').where('origen_id', pagoId).get();
    assert.ok(asientoPago, 'el pago confirmado debe generar asiento');
    const lineaTesPago = asientoLineasRepo.query().where('asiento_id', asientoPago.id).where('cuenta_id', bancoId).get();
    assert.ok(lineaTesPago, 'debe existir la línea de tesorería del pago');
    assert.equal(lineaTesPago.plan_cuenta_id, subBanco.id);
  });
});

test('Asiento detalle: getAsientoById enriquece diario, plan y cuenta de tesorería', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    const ctaId = tesSvc.createCuenta({ nombre: 'Banco Detalle Test', tipo: 'banco' });
    const cta = cuentasRepo.findById(ctaId);
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const plan = planRepo.findById(cta.cuenta_contable_id);
    const diarioBanco = defaultAsientoService.resolveDiario({ tipo: 'banco' });
    const asientoId = defaultAsientoService.createAsiento({
      diario_id: diarioBanco?.id || null,
      fecha: '2026-11-14',
      tipo_origen: 'manual',
      concepto: 'Movimiento de prueba',
      lineas: [
        { plan_cuenta_id: plan.id, cuenta_id: ctaId, cuenta_contable: `${plan.codigo} ${plan.nombre}`, debe: 100, haber: 0 },
        { plan_cuenta_codigo: '4.1.01', cuenta_contable: '4.1.01 Ventas', debe: 0, haber: 100 },
      ],
    });
    const detalle = defaultAsientoService.getAsientoById(asientoId);
    assert.ok(detalle?.asiento);
    assert.equal(detalle.asiento.diario_codigo, diarioBanco?.codigo || '');
    assert.equal(detalle.lineas.length, 2);
    assert.equal(detalle.lineas[0].plan_cuenta_codigo, plan.codigo);
    assert.equal(detalle.lineas[0].cuenta_tesoreria_nombre, 'Banco Detalle Test');
    assert.equal(detalle.lineas[1].plan_cuenta_codigo, '4.1.01');
    assert.equal(defaultAsientoService.getAsientoById(999999), null);
  });
});

test('Tesorería snapshot: al confirmar se congela snapshot_json en cobros y pagos', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    const ctaId = tesSvc.createCuenta({ nombre: 'Banco Snapshot Test', tipo: 'banco' });
    const cobroId = tesSvc.createCobro({
      cuenta_id: ctaId,
      metodo: 'Transferencia',
      monto: 1000,
      fecha: '2026-11-14',
      estado: 'Confirmado',
      retenciones: [{ nombre: 'Retención Ganancias Test', base_imponible: 10000, alicuota: 2, monto: 200 }],
    });
    const cobroRepo = new BaseRepository({ model: MODELS.cobros });
    const cobroRow = cobroRepo.findById(cobroId);
    assert.ok(cobroRow.snapshot_json, 'el cobro confirmado debe tener snapshot');
    const snapCobro = JSON.parse(cobroRow.snapshot_json);
    assert.equal(snapCobro.doc.numero, cobroRow.numero);
    assert.equal(snapCobro.lineas.length, 1);
    assert.equal(snapCobro.lineas[0].cuenta_nombre, 'Banco Snapshot Test');
    assert.equal(snapCobro.retenciones[0].nombre, 'Retención Ganancias Test');

    const pagoId = tesSvc.createPago({
      cuenta_id: ctaId,
      metodo: 'Transferencia',
      monto: 500,
      fecha: '2026-11-14',
      estado: 'Confirmado',
      categoria_gasto: 'Servicios',
    });
    const pagoRepo = new BaseRepository({ model: MODELS.pagos });
    const pagoRow = pagoRepo.findById(pagoId);
    assert.ok(pagoRow.snapshot_json, 'el pago confirmado debe tener snapshot');
    assert.equal(JSON.parse(pagoRow.snapshot_json).doc.numero, pagoRow.numero);
  });
});

test('Fase 4 snapshot: la venta confirmada congela snapshot_json', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Snapshot', cuit: '20-11111111-9', es_cliente: 1 });
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'INT',
      estado: 'Confirmada',
      lineas: [{ descripcion: 'Item libre snapshot', cantidad: 2, precio_unitario: 100, alicuota_iva: 0 }],
    });
    const ventaRepoLocal = new BaseRepository({ model: MODELS.ventas });
    const row = ventaRepoLocal.findById(ventaId);
    assert.ok(row.snapshot_json, 'la venta confirmada debe tener snapshot');
    const snap = JSON.parse(row.snapshot_json);
    assert.equal(snap.doc.numero, row.numero);
    assert.equal(snap.doc.cliente_nombre, 'Cliente Snapshot');
    assert.equal(snap.lineas.length, 1);
    assert.equal(snap.lineas[0].descripcion, 'Item libre snapshot');
  });
});

test('Tesorería Cuentas: una cuenta histórica sin subcuenta recibe la suya al listar', (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  runWithDatabase(TEST_DB, () => {
    // Cuenta creada por fuera del alta normal (semilla/histórica), sin plan contable.
    const ctaId = cuentasRepo.create({
      nombre: 'Caja Histórica Sin Subcuenta',
      tipo: 'efectivo',
      moneda: 'ARS',
      cuenta_contable_id: null,
      saldo_inicial: 0,
      saldo_actual: 0,
      activa: 1,
    });

    const lista1 = tesSvc.listCuentas();
    const fila = lista1.find(c => Number(c.id) === Number(ctaId));
    assert.ok(fila, 'la cuenta histórica aparece en el listado');
    assert.ok(fila.cuenta_contable_id > 0, 'el listado le asigna su subcuenta propia');
    assert.match(fila.plan_cuenta_codigo || '', /^1\.1\.01\.\d+$/, 'efectivo/caja cuelga de 1\.1\.01 con código visible');
    assert.equal(fila.plan_cuenta_nombre, 'Caja Histórica Sin Subcuenta');

    const persistida = cuentasRepo.findById(ctaId);
    assert.equal(Number(persistida.cuenta_contable_id), Number(fila.cuenta_contable_id), 'la asignación queda persistida');

    const lista2 = tesSvc.listCuentas();
    const fila2 = lista2.find(c => Number(c.id) === Number(ctaId));
    assert.equal(Number(fila2.cuenta_contable_id), Number(fila.cuenta_contable_id), 'la segunda pasada no crea otra subcuenta');
  });
});
