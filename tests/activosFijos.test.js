import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import * as activoSvc from '../src/modules/contabilidad/services/activoFijoService.js';
import { getAsientoById } from '../src/modules/contabilidad/services/asientoService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import { ventaRepo } from '../src/modules/ventas/services/ventaService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Activos Fijos: cálculo de cuota, asiento consolidado, prevención de doble amortización y transición a Amortizado', () => {
  withIsolatedDb(() => {
    const id1 = activoSvc.createActivoFijo({
      codigo: 'MAQ-01',
      nombre: 'Prensa Hidráulica',
      categoria: 'Maquinaria y Equipos',
      fecha_alta: '2026-01-01',
      valor_origen: 120000,
      valor_residual: 0,
      vida_util_meses: 12,
    });
    const id2 = activoSvc.createActivoFijo({
      codigo: 'PC-01',
      nombre: 'Notebook Diseño',
      categoria: 'Equipos de Computación',
      fecha_alta: '2026-01-01',
      valor_origen: 5000,
      valor_residual: 1000,
      vida_util_meses: 2, // cuota = (5000 - 1000)/2 = 2000/mes
    });

    const det1 = activoSvc.getActivoFijoById(id1);
    assert.equal(det1.activo.cuota_mensual, 10000);

    // Primera corrida período 2026-11: debe consolidar 10000 + 2000 = 12000 en un solo asiento
    const run1 = activoSvc.amortizarPeriodo('2026-11', { fecha: '2026-11-30' });
    assert.equal(run1.amortizados, 2);
    assert.equal(run1.total_monto, 12000);
    assert.ok(run1.asiento_id);

    const asiento = getAsientoById(run1.asiento_id);
    assert.equal(asiento.asiento.tipo_origen, 'amortizacion');
    const debe = asiento.lineas.reduce((s, l) => s + Number(l.debe || 0), 0);
    const haber = asiento.lineas.reduce((s, l) => s + Number(l.haber || 0), 0);
    assert.equal(debe, 12000);
    assert.equal(haber, 12000);

    // Re-ejecutar mismo período 2026-11 no debe duplicar amortización
    const runDup = activoSvc.amortizarPeriodo('2026-11', { fecha: '2026-11-30' });
    assert.equal(runDup.amortizados, 0);
    assert.equal(runDup.total_monto, 0);
    assert.equal(runDup.asiento_id, null);

    // Período 2026-12: PC-01 completa su vida útil (2/2) y pasa a 'Amortizado'
    const run2 = activoSvc.amortizarPeriodo('2026-12', { fecha: '2026-12-31' });
    assert.equal(run2.amortizados, 2);
    const det2After = activoSvc.getActivoFijoById(id2);
    assert.equal(det2After.activo.amortizacion_acumulada, 4000);
    assert.equal(det2After.activo.estado, 'Amortizado');
    assert.equal(det2After.activo.valor_neto_contable, 1000);
  });
});

test('Activos Fijos: baja contable con valor residual y bloqueo de doble baja por StateMachine', async () => {
  await withIsolatedDb(async () => {
    const id = activoSvc.createActivoFijo({
      codigo: 'ROD-01',
      nombre: 'Utilitario Reparto',
      categoria: 'Rodados',
      fecha_alta: '2026-01-01',
      valor_origen: 100000,
      valor_residual: 10000,
      vida_util_meses: 10, // cuota = 9000/mes
    });

    activoSvc.amortizarPeriodo('2026-11', { fecha: '2026-11-30' });
    const baja = await activoSvc.darDeBajaActivo(id, { fecha: '2026-12-05', motivo: 'Venta de unidad' });
    assert.equal(baja.ok, true);
    assert.equal(baja.valor_residual_contable, 91000); // 100000 - 9000
    assert.ok(baja.asiento_id);

    const asientoBaja = getAsientoById(baja.asiento_id);
    assert.equal(asientoBaja.asiento.tipo_origen, 'baja_activo');
    const debe = asientoBaja.lineas.reduce((s, l) => s + Number(l.debe || 0), 0);
    const haber = asientoBaja.lineas.reduce((s, l) => s + Number(l.haber || 0), 0);
    assert.equal(debe, 100000); // 9000 amort acum + 91000 residual
    assert.equal(haber, 100000); // 100000 valor origen

    const detAfter = activoSvc.getActivoFijoById(id);
    assert.equal(detAfter.activo.estado, 'Dado de Baja');

    await assert.rejects(
      () => activoSvc.darDeBajaActivo(id, { fecha: '2026-12-06' }),
      /Transición inválida/,
    );
  });
});

test('Activos Fijos §23: amortización automática del mes anterior es idempotente y no amortiza altas posteriores', () => {
  withIsolatedDb(() => {
    activoSvc.createActivoFijo({
      codigo: 'AUT-01', nombre: 'Automatizable', fecha_alta: '2026-01-01',
      valor_origen: 12000, valor_residual: 0, vida_util_meses: 12,
    });
    activoSvc.createActivoFijo({
      codigo: 'AUT-02', nombre: 'Alta posterior', fecha_alta: '2026-12-01',
      valor_origen: 12000, valor_residual: 0, vida_util_meses: 12,
    });
    // El 1° de diciembre corre la automática: amortiza noviembre (solo AUT-01).
    const run1 = activoSvc.procesarAmortizacionAutomatica({ hoy: new Date(2026, 11, 1) });
    assert.equal(run1.periodo, '2026-11');
    assert.equal(run1.amortizados, 1);
    assert.equal(run1.total_monto, 1000);
    // Correr todos los días del mes siguiente no duplica.
    const run2 = activoSvc.procesarAmortizacionAutomatica({ hoy: new Date(2026, 11, 15) });
    assert.equal(run2.amortizados, 0);
    assert.equal(run2.asiento_id, null);
  });
});

test('Activos Fijos §23: baja por venta genera la venta de contado asociada y el resultado contra el valor neto', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Comprador Bien', es_cliente: 1 });
    const id = activoSvc.createActivoFijo({
      codigo: 'VEN-01', nombre: 'Camioneta', categoria: 'Rodados', fecha_alta: '2026-01-01',
      valor_origen: 100000, valor_residual: 10000, vida_util_meses: 10,
    });
    activoSvc.amortizarPeriodo('2026-11', { fecha: '2026-11-30' }); // acum. 9000, neto 91000

    // Sin cliente comprador, la baja por venta no avanza.
    await assert.rejects(
      () => activoSvc.darDeBajaActivo(id, { fecha: '2026-12-05', precio_venta: 120000 }),
      /cliente comprador/,
    );

    const baja = await activoSvc.darDeBajaActivo(id, {
      fecha: '2026-12-05', precio_venta: 120000, contacto_id: cliId, motivo: 'Venta de unidad',
    });
    assert.equal(baja.ok, true);
    assert.ok(baja.venta_id);
    assert.equal(baja.resultado_venta_contable, 29000); // 120000 − 91000

    const det = activoSvc.getActivoFijoById(id);
    assert.equal(det.activo.estado, 'Dado de Baja');
    assert.equal(Number(det.activo.venta_baja_id), Number(baja.venta_id));
    assert.match(det.activo.observaciones, /Baja por venta/);

    const venta = ventaRepo.findById(baja.venta_id);
    assert.ok(venta);
    assert.equal(Number(venta.total), 120000);
    assert.equal(Number(venta.contacto_id), Number(cliId));

    const asientoBaja = getAsientoById(baja.asiento_id);
    const debe = asientoBaja.lineas.reduce((s, l) => s + Number(l.debe || 0), 0);
    const haber = asientoBaja.lineas.reduce((s, l) => s + Number(l.haber || 0), 0);
    assert.equal(debe, 100000);
    assert.equal(haber, 100000);
  });
});

test('Activos Fijos §23: revalúo positivo a reserva y negativo a resultado, sin reescribir la historia', async () => {
  await withIsolatedDb(async () => {
    const id = activoSvc.createActivoFijo({
      codigo: 'REV-01', nombre: 'Inmueble', categoria: 'Inmuebles', fecha_alta: '2026-01-01',
      valor_origen: 100000, valor_residual: 0, vida_util_meses: 10,
    });
    activoSvc.amortizarPeriodo('2026-11', { fecha: '2026-11-30' }); // acum. 10000, neto 90000

    // Sin diferencia no hay asiento.
    assert.throws(
      () => activoSvc.revaluarActivo(id, { fecha: '2026-12-01', valor_neto_destino: 90000 }),
      /coincide con el actual/,
    );

    const up = activoSvc.revaluarActivo(id, { fecha: '2026-12-01', valor_neto_destino: 110000, motivo: 'Tasación' });
    assert.equal(up.diferencia, 20000);
    assert.equal(up.valor_neto_nuevo, 110000);
    const asientoUp = getAsientoById(up.asiento_id);
    assert.equal(asientoUp.asiento.tipo_origen, 'revaluo_activo');
    const detUp = activoSvc.getActivoFijoById(id);
    assert.equal(detUp.activo.valor_origen, 120000);
    assert.equal(detUp.activo.amortizacion_acumulada, 10000);
    assert.match(detUp.activo.observaciones, /Revalúo \(2026-12-01\)/);

    const down = activoSvc.revaluarActivo(id, { fecha: '2026-12-10', valor_neto_destino: 100000 });
    assert.equal(down.diferencia, -10000);
    const detDown = activoSvc.getActivoFijoById(id);
    assert.equal(detDown.activo.valor_origen, 110000);
    assert.equal(detDown.activo.valor_neto_contable, 100000);

    // Revaluar un bien dado de baja está bloqueado.
    await activoSvc.darDeBajaActivo(id, { fecha: '2026-12-15', motivo: 'Descarte' });
    assert.throws(
      () => activoSvc.revaluarActivo(id, { fecha: '2026-12-16', valor_neto_destino: 50000 }),
      /dado de baja/,
    );
  });
});
