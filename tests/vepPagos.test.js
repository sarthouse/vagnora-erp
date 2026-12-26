import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import { crearPresupuesto, compararPresupuesto } from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';

/**
 * VEP impositivos cargados como pagos de tesorería: número de volante,
 * período, jurisdicción (IIBB convenio/provincial/municipal), componentes
 * del monotributo validados contra el total y cancelación de la cuenta
 * pasiva a depositar (2.1.03) cuando el VEP deposita lo retenido.
 */

test('VEP monotributo: persiste volante, período y componentes que suman el total', async () => {
  await withIsolatedDb(async () => {
    const banco = tesSvc.listCuentas().find((c) => c.tipo === 'banco');
    assert.ok(banco?.id, 'hay una cuenta bancaria sembrada');

    const pagoId = tesSvc.createPago({
      fecha: '2026-11-14',
      categoria_gasto: 'Monotributo',
      concepto: 'Monotributo 11/2026',
      numero_vep: '12345678901234',
      periodo_impuesto: '2026-11',
      monto_impuesto_integrado: 500,
      monto_jubilacion: 300,
      monto_obra_social: 200,
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 1000 }],
    });
    const pago = new BaseRepository({ model: MODELS.pagos }).findById(pagoId);
    assert.equal(pago.numero_vep, '12345678901234');
    assert.equal(pago.periodo_impuesto, '2026-11');
    assert.equal(Number(pago.monto_impuesto_integrado), 500);
    assert.equal(Number(pago.monto_jubilacion), 300);
    assert.equal(Number(pago.monto_obra_social), 200);

    // Componentes que no suman el total: se rechaza.
    assert.throws(() => tesSvc.createPago({
      fecha: '2026-11-14',
      categoria_gasto: 'Monotributo',
      monto_impuesto_integrado: 500,
      monto_jubilacion: 300,
      monto_obra_social: 100,
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 1000 }],
    }), /componentes del monotributo/);

    // Período con formato inválido: se rechaza.
    assert.throws(() => tesSvc.createPago({
      fecha: '2026-11-14',
      categoria_gasto: 'IIBB Convenio Multilateral',
      periodo_impuesto: '2026-13',
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 100 }],
    }), /período del impuesto/);
  });
});

test('VEP convenio multilateral: deposita contra la pasiva 2.1.03 con jurisdicción', async () => {
  await withIsolatedDb(async () => {
    const banco = tesSvc.listCuentas().find((c) => c.tipo === 'banco');
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const cta203 = planRepo.query().where('codigo', '2.1.03').get();
    assert.ok(cta203?.id, 'la plantilla RI trae Retenciones y Percepciones a Depositar');

    const pagoId = tesSvc.createPago({
      fecha: '2026-11-14',
      categoria_gasto: 'IIBB Convenio Multilateral',
      concepto: 'IIBB CM 11/2026',
      numero_vep: '9988776655',
      periodo_impuesto: '2026-11',
      jurisdiccion_codigo: '902',
      plan_cuenta_id: cta203.id,
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 750 }],
    });

    const pago = new BaseRepository({ model: MODELS.pagos }).findById(pagoId);
    assert.equal(pago.numero_vep, '9988776655');
    assert.equal(pago.jurisdiccion_codigo, '902');

    const asiento = new BaseRepository({ model: MODELS.asientos }).query()
      .where('tipo_origen', 'pago').where('origen_id', pagoId).get();
    assert.ok(asiento?.id, 'el pago generó su asiento');
    const lineas = new BaseRepository({ model: MODELS.asiento_lineas }).findWhere({ asiento_id: asiento.id });
    const lineaPasiva = lineas.find((l) => Number(l.plan_cuenta_id) === Number(cta203.id));
    assert.equal(lineaPasiva?.debe, 750, 'el VEP cancela la obligación en la pasiva 2.1.03');
  });
});

test('Pago directo con centro de costo: entra al real del presupuesto por centro', async () => {
  await withIsolatedDb(async () => {
    const banco = tesSvc.listCuentas().find((c) => c.tipo === 'banco');
    crearPresupuesto({ periodo: '2026-11', centro_costo: 'Administración', cuenta_codigo: '', monto_presupuestado: 500 });

    const pagoId = tesSvc.createPago({
      fecha: '2026-11-14',
      categoria_gasto: 'Servicios',
      centro_costo: 'Administración',
      concepto: 'Luz del taller',
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 400 }],
    });
    const pago = new BaseRepository({ model: MODELS.pagos }).findById(pagoId);
    assert.equal(pago.centro_costo, 'Administración');

    const asiento = new BaseRepository({ model: MODELS.asientos }).query()
      .where('tipo_origen', 'pago').where('origen_id', pagoId).get();
    const lineas = new BaseRepository({ model: MODELS.asiento_lineas }).findWhere({ asiento_id: asiento.id });
    assert.equal(lineas.find((l) => Number(l.debe) === 400)?.centro_costo, 'Administración');

    const comparativa = compararPresupuesto({ periodo: '2026-11' });
    const fila = comparativa.find((c) => c.centro_costo === 'Administración');
    assert.ok(fila, 'el comparativo incluye el centro');
    assert.equal(Number(fila.real), 400, 'el pago directo cuenta como real del presupuesto');
    assert.equal(Number(fila.desviacion), -100);
  });
});
