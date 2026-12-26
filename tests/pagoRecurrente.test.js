import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import {
  defaultAsientoService,
  crearRecurrente,
  generarAsientosRecurrentes,
} from '../src/modules/contabilidad/services/asientoService.js';

const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
const pagoRepo = new BaseRepository({ model: MODELS.pagos });

function asegurarPlan(codigo, nombre, tipo, naturaleza) {
  const existente = planRepo.query().where('codigo', codigo).get();
  if (existente) return existente;
  return planRepo.findById(planRepo.create({ codigo, nombre, tipo, naturaleza, imputable: 1, activo: 1 }));
}

/**
 * Pago automático de recurrentes (§32): confirmar el borrador recurrente
 * encadena el asiento y, si la plantilla lo pide, crea el pago vinculado
 * cancelando la cuenta por pagar acreditada. Sin la opción, no paga nada.
 */

test('Pago recurrente §32: confirmar crea el pago una sola vez; sin opción no paga', async () => {
  await withIsolatedDb(async () => {
    const egreso = asegurarPlan('5.9.11', 'Gasto Recurrente Test', 'egreso', 'deudora');
    const porPagar = asegurarPlan('2.9.11', 'Por Pagar Recurrente', 'pasivo', 'acreedora');
    const cajaTes = tesSvc.listCuentas().find((c) => c.tipo === 'efectivo');
    assert.ok(cajaTes, 'existe la caja de Tesorería sembrada');

    const tpl = crearRecurrente({
      nombre: 'Alquiler test', dia_mes: 10, concepto: 'Alquiler mensual',
      paga_automaticamente: 1, cuenta_tesoreria_id: cajaTes.id, metodo_pago: 'Efectivo',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 1000, haber: 0 },
        { plan_cuenta_id: porPagar.id, debe: 0, haber: 1000 },
      ],
    });
    assert.equal(Number(tpl.paga_automaticamente), 1);

    // Con pago automático sin cuenta de tesorería no se puede guardar.
    assert.throws(() => crearRecurrente({
      nombre: 'Sin cuenta', dia_mes: 5, paga_automaticamente: 1,
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 10, haber: 0 },
        { plan_cuenta_id: porPagar.id, debe: 0, haber: 10 },
      ],
    }), /cuenta de tesorería/);

    const gen = generarAsientosRecurrentes({ hoy: new Date(2026, 10, 15) });
    assert.equal(gen.generados.length, 1);
    const asientoId = gen.generados[0];
    const borrador = defaultAsientoService.getAsientoById(asientoId);
    assert.equal(borrador.asiento.estado, 'Borrador');
    assert.equal(Number(borrador.asiento.origen_id), Number(tpl.id));

    const conf = await defaultAsientoService.confirmarAsiento(asientoId);
    assert.equal(conf.estado, 'Confirmado');
    assert.ok(conf.pago_id, 'se creó el pago automático');
    assert.equal(conf.pago_error, null);

    const confirmado = defaultAsientoService.getAsientoById(asientoId);
    assert.equal(confirmado.asiento.estado, 'Confirmado');
    assert.ok(confirmado.asiento.hash_asiento, 'el asiento quedó encadenado');

    const pago = pagoRepo.findById(conf.pago_id);
    assert.equal(Number(pago.monto), 1000);
    assert.equal(Number(pago.cuenta_id), Number(cajaTes.id));
    assert.equal(Number(pago.plan_cuenta_id), Number(porPagar.id));
    assert.match(pago.observaciones, new RegExp(`Pago automático recurrente asiento:${asientoId}`));

    // Confirmar dos veces no duplica: la segunda es rechazada por estado.
    await assert.rejects(() => defaultAsientoService.confirmarAsiento(asientoId), /Borrador/);
    const pagosDelAsiento = pagoRepo.query().where('observaciones', 'LIKE', `%asiento:${asientoId}%`).all();
    assert.equal(pagosDelAsiento.length, 1);

    // Plantilla sin pago automático: confirmar no crea pago.
    const tpl2 = crearRecurrente({
      nombre: 'Sin pago auto', dia_mes: 10, concepto: 'Otro gasto',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 50, haber: 0 },
        { plan_cuenta_id: porPagar.id, debe: 0, haber: 50 },
      ],
    });
    const gen2 = generarAsientosRecurrentes({ hoy: new Date(2026, 10, 16) });
    const asiento2 = gen2.generados.find((id) => Number(defaultAsientoService.getAsientoById(id).asiento.origen_id) === Number(tpl2.id));
    assert.ok(asiento2);
    const conf2 = await defaultAsientoService.confirmarAsiento(asiento2);
    assert.equal(conf2.pago_id, null);
    assert.equal(conf2.pago_error, null);
  });
});
