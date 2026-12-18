import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import * as chequeSvc from '../src/modules/tesoreria/services/chequeService.js';
import * as asientoSvc from '../src/modules/contabilidad/services/asientoService.js';
import { getAsientoById } from '../src/modules/contabilidad/services/asientoService.js';
import { puntuarCoincidenciaConciliacion, conciliarExtractoItem, cerrarMes, reabrirMes, getResumenCentrosCosto } from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';

const TEST_DB = 'test_suite_cheques';

function cleanupDb() {
  closeConnection(TEST_DB);
  for (const ext of ['', '-shm', '-wal']) {
    const f = `${getDbPath(TEST_DB)}${ext}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
}

test('Cartera de Cheques (Fase 1) y validación Caja Efectivo', async (t) => {
  cleanupDb();
  initDb(TEST_DB);
  t.after(() => cleanupDb());

  await t.test('restringe métodos de cobro/pago según el tipo de cuenta', () => {
    runWithDatabase(TEST_DB, () => {
      const cuentas = tesSvc.listCuentas();
      const caja = cuentas.find(c => c.tipo === 'efectivo');
      const banco = cuentas.find(c => c.tipo === 'banco');
      assert.ok(caja, 'Debe existir Caja Efectivo');
      assert.ok(banco, 'Debe existir cuenta Banco');

      // La caja registradora cobra hoy efectivo, transferencia y otro;
      // MercadoPago sigue reservado a las billeteras.
      const cobroTransferenciaId = tesSvc.createCobro({
        fecha: '2026-11-14',
        lineas: [{ cuenta_id: caja.id, metodo: 'Transferencia', monto: 1000 }],
      });
      assert.ok(cobroTransferenciaId > 0);

      assert.throws(() => {
        tesSvc.createCobro({
          fecha: '2026-11-14',
          lineas: [{ cuenta_id: caja.id, metodo: 'MercadoPago', monto: 1000 }],
        });
      }, /solo admite: Efectivo, Transferencia, Otro/i);

      assert.throws(() => {
        tesSvc.createPago({
          fecha: '2026-11-14',
          lineas: [{ cuenta_id: caja.id, metodo: 'Cheque', monto: 500 }],
        });
      }, /solo admite: Efectivo, Transferencia, Otro/i);

      for (const metodoInvalido of ['Efectivo', 'MercadoPago', 'Otro']) {
        assert.throws(() => {
          tesSvc.createPago({
            fecha: '2026-11-14',
            lineas: [{ cuenta_id: banco.id, metodo: metodoInvalido, monto: 500 }],
          });
        }, /solo admite: Transferencia, Cheque, Tarjeta de Débito, Tarjeta de Crédito/i);
      }

      const cobroCajaId = tesSvc.createCobro({
        fecha: '2026-11-14',
        lineas: [{ cuenta_id: caja.id, metodo: 'Efectivo', monto: 1000 }],
      });
      assert.ok(cobroCajaId > 0);

      const cobroBancoId = tesSvc.createCobro({
        fecha: '2026-11-14',
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 1500 }],
      });
      assert.ok(cobroBancoId > 0);
    });
  });

  await t.test('cheques de terceros: cartera, depósito acreditado, endoso y rechazo', () => {
    runWithDatabase(TEST_DB, () => {
      const cliId = contactoSvc.createContacto({ nombre: 'Cliente Cheques', es_cliente: true });
      const provId = contactoSvc.createContacto({ nombre: 'Proveedor Cheques', es_proveedor: true });
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      assert.ok(banco, 'Debe existir cuenta bancaria');
      const saldoInicialBanco = Number(banco.saldo_actual);

      // 1. Ingreso y depósito de cheque tercero
      const ch1Id = chequeSvc.registrarChequeTercero({
        numero: '10001234',
        banco: 'Banco Galicia',
        fecha_emision: '2026-11-14',
        fecha_pago: '2026-12-14',
        monto: 50000,
        contacto_origen_id: cliId,
      });
      let ch1 = chequeSvc.getChequeById(ch1Id);
      assert.equal(ch1.estado, 'En Cartera');

      ch1 = chequeSvc.depositarCheque(ch1Id, { cuenta_id: banco.id, fecha: '2026-12-15', acreditar: true });
      assert.equal(ch1.estado, 'Acreditado');
      const bancoPostDep = tesSvc.listCuentas().find(c => c.id === banco.id);
      assert.equal(Number(bancoPostDep.saldo_actual), saldoInicialBanco + 50000);

      // 2. Ingreso y endoso a proveedor
      const ch2Id = chequeSvc.registrarChequeTercero({
        numero: '20005678',
        banco: 'Banco Macro',
        fecha_emision: '2026-11-14',
        fecha_pago: '2026-12-20',
        monto: 30000,
        contacto_origen_id: cliId,
      });
      const ch2End = chequeSvc.endosarCheque(ch2Id, { contacto_destino_id: provId, fecha: '2026-11-15' });
      assert.equal(ch2End.estado, 'Endosado');
      assert.equal(ch2End.contacto_destino_id, provId);

      // 3. Rechazo de cheque acreditado (descuenta banco + gastos y re-imputa a cliente)
      const ch1Rech = chequeSvc.rechazarCheque(ch1Id, { fecha: '2026-12-18', motivo: 'Sin fondos', gastos_bancarios: 1500 });
      assert.equal(ch1Rech.estado, 'Rechazado');
      const bancoPostRech = tesSvc.listCuentas().find(c => c.id === banco.id);
      assert.equal(Number(bancoPostRech.saldo_actual), saldoInicialBanco - 1500);
    });
  });

  await t.test('cheques propios diferidos: emisión no toca banco hasta debitar', () => {
    runWithDatabase(TEST_DB, () => {
      const provId = contactoSvc.createContacto({ nombre: 'Curtiembre Cheques', es_proveedor: true });
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const saldoAntes = Number(banco.saldo_actual);

      const chPropioId = chequeSvc.registrarChequePropio({
        numero: '99001122',
        modalidad: 'diferido',
        fecha_emision: '2026-11-14',
        fecha_pago: '2026-12-30',
        monto: 20000,
        cuenta_bancaria_id: banco.id,
        contacto_origen_id: provId,
      });
      let ch = chequeSvc.getChequeById(chPropioId);
      assert.equal(ch.estado, 'Emitido');

      const bancoAlEmitir = tesSvc.listCuentas().find(c => c.id === banco.id);
      assert.equal(Number(bancoAlEmitir.saldo_actual), saldoAntes, 'Emitir cheque diferido no debe descontar banco');

      ch = chequeSvc.debitarCheque(chPropioId, { fecha: '2026-12-30' });
      assert.equal(ch.estado, 'Debitado');
      const bancoAlDebitar = tesSvc.listCuentas().find(c => c.id === banco.id);
      assert.equal(Number(bancoAlDebitar.saldo_actual), saldoAntes - 20000);

      // Verificar que todos los asientos generados estén balanceados (Debe == Haber)
      const asientos = asientoSvc.listAsientos();
      assert.ok(asientos.length >= 6);
      for (const a of asientos) {
        const debe = a.lineas.reduce((s, l) => s + Number(l.debe || 0), 0);
        const haber = a.lineas.reduce((s, l) => s + Number(l.haber || 0), 0);
        assert.equal(Math.round(debe * 100), Math.round(haber * 100));
      }
    });
  });

  await t.test('Fase 2: createCobro, createPago (propio y endoso) y getFlujoProyectado integran cheques', () => {
    runWithDatabase(TEST_DB, () => {
      const cliId = contactoSvc.createContacto({ nombre: 'Zapatería Sur', es_cliente: true });
      const provId = contactoSvc.createContacto({ nombre: 'Suelas SA', es_proveedor: true });
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const saldoInicial = Number(banco.saldo_actual);

      // 1. Cobro con cheque de tercero (entra En Cartera, no suma Banco)
      const cobroId = tesSvc.createCobro({
        fecha: '2026-11-14',
        cliente_id: cliId,
        lineas: [{
          cuenta_id: null,
          metodo: 'Cheque',
          monto: 12000,
          cheque: { numero: '555001', banco: 'BBVA', modalidad: 'diferido', fecha_pago: '2026-11-28', librador_nombre: 'Zapatería Sur' },
        }],
      });
      assert.ok(cobroId > 0);
      const cobroDet = tesSvc.getCobroById(cobroId);
      assert.ok(cobroDet.lineas[0].cheque_id, 'cobro_lineas debe enlazar cheque_id');
      let chTerc = chequeSvc.getChequeById(cobroDet.lineas[0].cheque_id);
      assert.equal(chTerc.estado, 'En Cartera');
      assert.equal(Number(tesSvc.listCuentas().find(c => c.id === banco.id).saldo_actual), saldoInicial);

      // 2. Pago emitiendo cheque propio diferido (no descuenta Banco hasta debitar)
      const pagoPropioId = tesSvc.createPago({
        fecha: '2026-11-14',
        proveedor_id: provId,
        lineas: [{
          cuenta_id: banco.id,
          metodo: 'Cheque',
          monto: 7500,
          cheque: { numero: '888001', modalidad: 'diferido', fecha_pago: '2026-12-02' },
        }],
      });
      assert.ok(pagoPropioId > 0);
      const pagoDet = tesSvc.getPagoById(pagoPropioId);
      assert.ok(pagoDet.lineas[0].cheque_id, 'pago_lineas debe enlazar cheque_id');
      const chPropio = chequeSvc.getChequeById(pagoDet.lineas[0].cheque_id);
      assert.equal(chPropio.origen, 'propio');
      assert.equal(chPropio.estado, 'Emitido');
      assert.equal(Number(tesSvc.listCuentas().find(c => c.id === banco.id).saldo_actual), saldoInicial);

      // 3. Flujo proyectado incluye el cheque de tercero En Cartera (+12000) y el propio Emitido (-7500)
      const flujo = tesSvc.getFlujoProyectado({ desde: '2026-11-14', hasta: '2026-12-10' });
      const evTerc = flujo.eventos.find(e => e.origen === 'cheque_tercero' && e.origen_id === chTerc.id);
      const evProp = flujo.eventos.find(e => e.origen === 'cheque_propio' && e.origen_id === chPropio.id);
      assert.ok(evTerc && evTerc.monto === 12000);
      assert.ok(evProp && evProp.monto === -7500);

      // 4. Pago endosando el cheque de tercero
      const pagoEndosoId = tesSvc.createPago({
        fecha: '2026-11-15',
        proveedor_id: provId,
        lineas: [{
          cuenta_id: null,
          metodo: 'Endoso Cheque',
          cheque_id: chTerc.id,
          monto: 12000,
        }],
      });
      assert.ok(pagoEndosoId > 0);
      chTerc = chequeSvc.getChequeById(chTerc.id);
      assert.equal(chTerc.estado, 'Endosado');
      assert.equal(chTerc.pago_id, pagoEndosoId);

      // 5. getFlujoMatriz devuelve siempre columnas continuas (históricas + actual + proyectadas) y arrastra saldos
      const matriz = tesSvc.getFlujoMatriz({ granularidad: 'semana', hist_periodos: 3, proy_periodos: 4 });
      assert.equal(matriz.periods.length, 8, '3 históricas + 1 actual + 4 proyectadas = 8 columnas');
      const rowIni = matriz.rows.find(r => r.id === 'saldo_inicial');
      const rowFin = matriz.rows.find(r => r.id === 'saldo_final');
      const rowNet = matriz.rows.find(r => r.id === 'flujo_neto');
      assert.ok(rowIni && rowFin && rowNet);
      for (let i = 0; i < matriz.periods.length; i++) {
        const pk = matriz.periods[i].key;
        assert.equal(
          Number((rowIni.values[pk] + rowNet.values[pk]).toFixed(2)),
          rowFin.values[pk],
          `Saldo final de ${pk} debe coincidir con Saldo Inicial + Flujo Neto`,
        );
        if (i + 1 < matriz.periods.length) {
          const nextPk = matriz.periods[i + 1].key;
          assert.equal(rowFin.values[pk], rowIni.values[nextPk], 'Saldo Final pasa a ser Saldo Inicial de la semana siguiente');
        }
      }
    });
  });

  await t.test('cheque sin datos se rechaza, alias cliente/proveedor y contacto derivado de la compra', () => {
    runWithDatabase(TEST_DB, () => {
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const cliId = contactoSvc.createContacto({ nombre: 'Cliente Alias', es_cliente: true });
      const provId = contactoSvc.createContacto({ nombre: 'Proveedor Alias', es_proveedor: true });

      assert.throws(() => tesSvc.createCobro({
        fecha: '2026-11-16', cliente_id: cliId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Cheque', monto: 1000 }],
      }), /datos del cheque/i);

      assert.throws(() => tesSvc.createPago({
        fecha: '2026-11-16', proveedor_id: provId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Cheque', monto: 1000 }],
      }), /datos del cheque/i);

      assert.throws(() => tesSvc.createPago({
        fecha: '2026-11-16', proveedor_id: provId,
        lineas: [{ cuenta_id: null, metodo: 'Endoso Cheque', monto: 1000 }],
      }), /elegí el cheque/i);

      const cobroId = tesSvc.createCobro({
        fecha: '2026-11-16', cliente_id: cliId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 2000 }],
      });
      const cobroListado = tesSvc.listCobros().find(c => c.id === cobroId);
      assert.equal(cobroListado.cliente_id, cliId);
      assert.equal(cobroListado.cliente_nombre, 'Cliente Alias');

      const pltRes = prodSvc.createPlantilla({ nombre: 'Insumo Alias', codigo: 'INS-ALIAS', se_fabrica: false, se_compra: true, se_vende: true, costo: 800, precio: 1200, udm: 'unidades' });
      const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
      const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
      const cmpId = compraSvc.createCompra({
        contacto_id: provId, caracter: 'interno', tipo_comprobante: 'FC-X', estado: 'Confirmado',
        lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 800, alicuota_iva: 0 }],
      });
      assert.equal(compraSvc.getCompraById(cmpId).compra.proveedor_id, provId);

      const pagoId = tesSvc.createPago({
        fecha: '2026-11-16', compra_id: cmpId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 800 }],
      });
      const pagoDet = tesSvc.getPagoById(pagoId);
      assert.equal(pagoDet.pago.contacto_id, provId, 'el proveedor se deriva de la compra');
      assert.equal(pagoDet.pago.proveedor_id, provId);
      assert.equal(pagoDet.pago.categoria_gasto, 'Proveedores');
      assert.equal(tesSvc.listPagos().find(p => p.id === pagoId).proveedor_id, provId);
    });
  });

  await t.test('otros ingresos: el cobro discrimina su cuenta de ingreso elegida', () => {
    runWithDatabase(TEST_DB, () => {
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
      const customId = planRepo.create({
        codigo: '4.1.90',
        nombre: 'Intereses Percibidos Prueba',
        tipo: 'ingreso',
        naturaleza: 'acreedora',
        imputable: 1,
        activo: 1,
      });
      const default401 = planRepo.query().where('codigo', '4.1.01').get();

      const contrapartidaDe = (cobroId) => {
        const listado = tesSvc.listCobros().find(c => c.id === cobroId);
        const asiento = getAsientoById(listado.asiento_id);
        return asiento.lineas.find(l => Number(l.haber) > 0);
      };

      const sinClienteElegida = tesSvc.createCobro({
        fecha: '2026-11-17',
        plan_cuenta_id: customId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 5000 }],
      });
      assert.equal(tesSvc.getCobroById(sinClienteElegida).cobro.plan_cuenta_id, customId);
      assert.equal(contrapartidaDe(sinClienteElegida).plan_cuenta_id, customId, 'sin cliente manda la cuenta elegida');

      const sinClienteDefault = tesSvc.createCobro({
        fecha: '2026-11-17',
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 6000 }],
      });
      assert.equal(contrapartidaDe(sinClienteDefault).plan_cuenta_id, default401.id, 'sin elegir sigue la cuenta por defecto de otros ingresos');

      const cliId = contactoSvc.createContacto({ nombre: 'Cliente Cuenta Ingreso', es_cliente: true });
      const conClienteElegida = tesSvc.createCobro({
        fecha: '2026-11-17',
        cliente_id: cliId,
        plan_cuenta_id: customId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 7000 }],
      });
      assert.equal(contrapartidaDe(conClienteElegida).plan_cuenta_id, customId, 'con cliente la elegida también manda');
    });
  });

  await t.test('mayor por cuenta de tesorería: movimientos con saldo corrido y apertura por fecha', () => {
    runWithDatabase(TEST_DB, () => {
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const cobroId = tesSvc.createCobro({
        fecha: '2026-11-18',
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 4321 }],
      });
      assert.ok(cobroId > 0);

      const mayor = tesSvc.listMayorCuentaTesoreria(banco.id, { desde: '2026-11-18', hasta: '2026-11-18' });
      assert.equal(mayor.cuenta.id, banco.id);
      const fila = mayor.filas.find(f => Number(f.debe) === 4321);
      assert.ok(fila, 'el cobro del día aparece en el mayor');
      assert.equal(fila.saldo, Number((mayor.saldo_inicial + 4321).toFixed(2)));
      assert.equal(mayor.saldo_final, Number((mayor.saldo_inicial + mayor.total_debe - mayor.total_haber).toFixed(2)));
      assert.equal(tesSvc.listMayorCuentaTesoreria(999999), null);
    });
  });

  await t.test('chequeras propias: rango, correlatividad, anulación y marcas cruzado y no a la orden', () => {
    runWithDatabase(TEST_DB, () => {
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const chequeraId = chequeSvc.createChequera({
        cuenta_bancaria_id: banco.id,
        numero_desde: 100,
        numero_hasta: 109,
      });
      assert.ok(chequeraId > 0);

      assert.throws(() => chequeSvc.registrarChequePropio({
        numero: '00000101', cuenta_bancaria_id: banco.id, monto: 1000, fecha_pago: '2026-12-01', generar_asiento: false,
      }), /próximo número de la chequera es 100/);

      const primeroId = chequeSvc.registrarChequePropio({
        numero: '00000100', cuenta_bancaria_id: banco.id, monto: 1000, fecha_pago: '2026-12-01', generar_asiento: false,
        cruzado: true, no_a_la_orden: true,
      });
      const primero = chequeSvc.getChequeById(primeroId);
      assert.equal(Number(primero.cruzado), 1);
      assert.equal(Number(primero.no_a_la_orden), 1);

      chequeSvc.anularNumeroChequera(chequeraId, { numero: 101 });
      assert.throws(() => chequeSvc.registrarChequePropio({
        numero: '00000101', cuenta_bancaria_id: banco.id, monto: 1000, fecha_pago: '2026-12-01', generar_asiento: false,
      }), /fue anulado/);

      assert.throws(() => chequeSvc.registrarChequePropio({
        numero: '00000200', cuenta_bancaria_id: banco.id, monto: 1000, fecha_pago: '2026-12-01', generar_asiento: false,
      }), /fuera de la chequera/);

      const trasAnular = chequeSvc.listChequeras().find(ch => ch.id === chequeraId);
      assert.equal(Number(trasAnular.siguiente_numero), 102, 'al anular el próximo, el siguiente salta al próximo libre');

      const terceroId = chequeSvc.registrarChequeTercero({
        numero: '555777', banco: 'Banco Prueba', monto: 2000, fecha_pago: '2026-12-20', cruzado: true,
      });
      assert.equal(Number(chequeSvc.getChequeById(terceroId).cruzado), 1);
    });
  });

  await t.test('auto-imputación de anticipos al confirmar venta y compra, con reversa al anular', async () => {
    const { getFacturaImputado: imputadoDe, getComprobanteDisponible: disponibleDe } = await import('../src/modules/tesoreria/services/imputacionService.js');
    const ventaSvc = await import('../src/modules/ventas/services/ventaService.js');
    runWithDatabase(TEST_DB, () => {
      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const cliId = contactoSvc.createContacto({ nombre: 'Cliente Anticipo', es_cliente: true });
      const provId = contactoSvc.createContacto({ nombre: 'Proveedor Anticipo', es_proveedor: true });
      const pltRes = prodSvc.createPlantilla({ nombre: 'Insumo Anticipo', codigo: 'INS-ANT', se_fabrica: false, se_compra: true, se_vende: true, costo: 100, precio: 200, udm: 'unidades' });
      const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
      const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();

      const cobroId = tesSvc.createCobro({
        fecha: '2026-11-19', cliente_id: cliId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 2000 }],
      });
      const ventaId = ventaSvc.createVenta({
        contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
        lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 5000, alicuota_iva: 0 }],
      });
      assert.equal(imputadoDe('ventas', ventaId), 2000, 'el anticipo se imputó solo al confirmar la venta');
      assert.equal(disponibleDe('ventas', 'cobro', cobroId).disponible, 0);

      ventaSvc.updateVenta(ventaId, { estado: 'Anulada' });
      assert.equal(disponibleDe('ventas', 'cobro', cobroId).disponible, 2000, 'al anular la venta el anticipo vuelve a estar disponible');

      const pagoId = tesSvc.createPago({
        fecha: '2026-11-19', proveedor_id: provId,
        lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 3000 }],
      });
      const compraId = compraSvc.createCompra({
        contacto_id: provId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmado',
        lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 4000, alicuota_iva: 0 }],
      });
      assert.equal(imputadoDe('compras', compraId), 3000, 'el pago anticipado se imputó solo al confirmar la compra');

      assert.equal(compraSvc.anularCompra(compraId), true, 'anular la compra revierte la auto-imputación en vez de bloquear');
      assert.equal(disponibleDe('compras', 'pago', pagoId).disponible, 3000);
    });
  });

  await t.test('cartera: antigüedad por buckets y promesa de pago registrada', async () => {
    const { getCartera, registrarPromesaPago } = await import('../src/modules/tesoreria/services/imputacionService.js');
    const ventaSvc = await import('../src/modules/ventas/services/ventaService.js');
    runWithDatabase(TEST_DB, () => {
      const cliId = contactoSvc.createContacto({ nombre: 'Cliente Cartera', es_cliente: true });
      const pltRes = prodSvc.createPlantilla({ nombre: 'Insumo Cartera', codigo: 'INS-CART', se_fabrica: false, se_compra: true, se_vende: true, costo: 100, precio: 200, udm: 'unidades' });
      const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
      const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
      ventaSvc.createVenta({
        contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
        fecha: '2026-01-01', fecha_vencimiento: '2026-01-15',
        lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 0 }],
      });

      const filas = getCartera({ dominio: 'ventas', fecha_corte: '2026-11-20' });
      const fila = filas.find(f => f.contacto_id === cliId);
      assert.ok(fila, 'el cliente con saldo vencido aparece en cartera');
      assert.equal(fila.saldo, 2000);
      assert.equal(fila.mas_90, 2000);
      assert.ok(fila.dias_mora_max > 90);
      assert.equal(fila.promesa, null);

      registrarPromesaPago({ contacto_id: cliId, dominio: 'ventas', fecha_promesa: '2026-12-01', monto: 2000, nota: 'Paga con el aguinaldo' });
      const conPromesa = getCartera({ dominio: 'ventas', fecha_corte: '2026-11-20' }).find(f => f.contacto_id === cliId);
      assert.equal(conPromesa.promesa.fecha_promesa, '2026-12-01');
      assert.equal(Number(conPromesa.promesa.monto), 2000);
    });
  });

  await t.test('conciliación con scoring y parcial: puntaje por monto, fecha y texto', () => {
    runWithDatabase(TEST_DB, () => {
      const puntaje = puntuarCoincidenciaConciliacion(
        { monto: 1000, fecha: '2026-11-10', descripcion: 'Pago proveedor X', referencia: 'OP 0001' },
        { monto: 1000, fecha: '2026-11-11', concepto: 'Pago proveedor X', numero: 'OP 0001', entidad_tipo: 'pago' },
      );
      assert.equal(puntaje.monto_puntos, 50);
      assert.equal(puntaje.fecha_puntos, 20);
      assert.ok(puntaje.score >= 75 && puntaje.score <= 100, `puntaje alto esperado, fue ${puntaje.score}`);

      const banco = tesSvc.listCuentas().find(c => c.tipo === 'banco');
      const extRepo = new BaseRepository({ model: MODELS.extracto_movimientos });
      const extId = extRepo.create({
        cuenta_id: banco.id, fecha: '2026-11-20', descripcion: 'Transferencia recibida', referencia: 'REF-PARCIAL', monto: 1000, saldo_parcial: 1000, periodo: '2026-11',
      });
      conciliarExtractoItem(extId, { entidad_tipo: 'cobro', entidad_id: 123, monto_parcial: 400 });
      const ext = extRepo.findById(extId);
      assert.equal(ext.estado, 'conciliado_parcial');
      assert.equal(Number(ext.monto_conciliado), 400);
    });
  });

  await t.test('cierre mensual bloquea asientos del mes y el centro de costo agrupa en el resumen', () => {
    runWithDatabase(TEST_DB, () => {
      const cierreId = cerrarMes({ periodo: '2026-11', descripcion: 'Cierre de prueba' });
      const asientoNov = (centro) => asientoSvc.defaultAsientoService.createAsiento({
        fecha: '2026-11-15',
        concepto: 'Prueba cierre mensual',
        lineas: [
          { plan_cuenta_codigo: '5.1.01', cuenta_contable: '5.1.01 Compras y Costo de Mercadería', debe: 100, haber: 0, centro_costo: centro },
          { plan_cuenta_codigo: '1.1.02', cuenta_contable: '1.1.02 Bancos Cuenta Corriente', debe: 0, haber: 100 },
        ],
      });
      assert.throws(() => asientoNov('Taller A'), /período 2026-11 está cerrado/);

      reabrirMes(cierreId);
      const asientoId = asientoNov('Taller A');
      assert.ok(asientoId > 0);

      const resumen = getResumenCentrosCosto({ desde: '2026-11-01', hasta: '2026-11-30' });
      const taller = resumen.find(r => r.centro_costo === 'Taller A');
      assert.ok(taller, 'el centro de costo aparece en el resumen');
      assert.equal(taller.total_debe, 100);
      assert.equal(taller.neto, 100);
    });
  });

  await t.test('plantilla recurrente de sueldos crea la proyección mensual', () => {
    runWithDatabase(TEST_DB, () => {
      const id = tesSvc.crearProyeccionDesdePlantilla('sueldos', { monto: 250000, fecha_inicio: '2026-12-05' });
      const fila = tesSvc.listProyecciones().find(p => p.id === id);
      assert.ok(fila);
      assert.equal(fila.concepto, 'Sueldos');
      assert.equal(fila.frecuencia, 'mensual');
      assert.equal(Number(fila.monto), 250000);
    });
  });
});
