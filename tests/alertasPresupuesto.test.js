import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';
import {
  crearPresupuesto,
  detectarDesviosPresupuesto,
} from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { evaluarUmbralesOperativos } from '../src/modules/base/services/backupRestoreService.js';

/**
 * Alertas de desvío de presupuesto (§32): umbral % por presupuesto; al
 * superarlo, la detección alimenta el endpoint de alertas y la alerta del
 * estado operativo. Umbral 0 = sin alerta.
 */

const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
function asegurarPlan(codigo, nombre, tipo, naturaleza) {
  const existente = planRepo.query().where('codigo', codigo).get();
  if (existente) return existente;
  return planRepo.findById(planRepo.create({ codigo, nombre, tipo, naturaleza, imputable: 1, activo: 1 }));
}

test('Alertas §32: desvío sobre el umbral se detecta; umbral 0 nunca alerta', async () => {
  await withIsolatedDb(async () => {
    const egreso = asegurarPlan('5.9.01', 'Gasto Alerta Test', 'egreso', 'deudora');
    const caja = asegurarPlan('1.9.01', 'Caja Alerta Test', 'activo', 'deudora');

    crearPresupuesto({ periodo: '2026-11', centro_costo: 'Taller', monto_presupuestado: 1000, umbral_desvio_pct: 20 });
    crearPresupuesto({ periodo: '2026-11', centro_costo: 'SinAlerta', monto_presupuestado: 100, umbral_desvio_pct: 0 });

    assert.throws(
      () => crearPresupuesto({ periodo: '2026-11', centro_costo: 'Malo', monto_presupuestado: 10, umbral_desvio_pct: -5 }),
      /umbral/i,
    );

    defaultAsientoService.createAsiento({
      fecha: '2026-11-10', tipo_origen: 'manual', concepto: 'Gasto taller', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 1300, haber: 0, centro_costo: 'Taller', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 1300, descripcion: 'salida' },
      ],
    });
    defaultAsientoService.createAsiento({
      fecha: '2026-11-11', tipo_origen: 'manual', concepto: 'Gasto sin umbral', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 500, haber: 0, centro_costo: 'SinAlerta', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 500, descripcion: 'salida' },
      ],
    });

    const alertas = detectarDesviosPresupuesto({ periodo: '2026-11' });
    assert.equal(alertas.length, 1);
    assert.equal(alertas[0].codigo, 'presupuesto_desvio');
    assert.equal(alertas[0].centro_costo, 'Taller');
    assert.equal(alertas[0].desviacion_pct, 30);
    assert.match(alertas[0].mensaje, /Taller/);

    // La alerta llega al estado operativo como agregado.
    const ops = evaluarUmbralesOperativos({ presupuestosDesvioCantidad: alertas.length, presupuestosDesvioDetalle: alertas[0].mensaje }, {});
    assert.ok(ops.some((a) => a.codigo === 'presupuesto_desvio'));
  });
});
