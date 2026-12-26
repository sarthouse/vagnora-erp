import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';
import { crearPresupuesto } from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { defaultProyectoService as proyectos } from '../src/modules/proyectos/services/proyectoService.js';

const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });

function asegurarPlan(codigo, nombre, tipo, naturaleza) {
  const existente = planRepo.query().where('codigo', codigo).get();
  if (existente) return existente;
  return planRepo.findById(planRepo.create({ codigo, nombre, tipo, naturaleza, imputable: 1, activo: 1 }));
}

test('§36 Presupuesto vs. real por proyecto: centro de costo conecta presupuestos_cc con la ficha', async () => {
  await withIsolatedDb(async () => {
    const egreso = asegurarPlan('5.9.36', 'Gasto Proyecto Test', 'egreso', 'deudora');
    const caja = asegurarPlan('1.9.36', 'Caja Proyecto Test', 'activo', 'deudora');

    const proyectoId = proyectos.createProyecto({
      nombre: 'Proyecto Presupuesto', centro_costo: 'PRY36', presupuesto_monto: 5000,
      fecha_inicio: '2026-01-01', fecha_fin_estimada: '2026-03-31',
    });
    crearPresupuesto({ periodo: '2026-01', centro_costo: 'PRY36', monto_presupuestado: 10000 });
    crearPresupuesto({ periodo: '2026-02', centro_costo: 'PRY36', monto_presupuestado: 2000 });

    defaultAsientoService.createAsiento({
      fecha: '2026-01-15', tipo_origen: 'manual', concepto: 'Gasto enero proyecto', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 3000, haber: 0, centro_costo: 'PRY36', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 3000, descripcion: 'salida' },
      ],
    });
    defaultAsientoService.createAsiento({
      fecha: '2026-02-10', tipo_origen: 'manual', concepto: 'Gasto febrero proyecto', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 500, haber: 0, centro_costo: 'PRY36', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 500, descripcion: 'salida' },
      ],
    });
    // Gasto de otro centro: no cuenta.
    defaultAsientoService.createAsiento({
      fecha: '2026-01-20', tipo_origen: 'manual', concepto: 'Gasto otro centro', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 777, haber: 0, centro_costo: 'OTRO36', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 777, descripcion: 'salida' },
      ],
    });

    const resumen = proyectos.resumenPresupuestoProyecto(proyectoId);
    assert.equal(resumen.centro_costo, 'PRY36');
    assert.equal(resumen.fuente_presupuestado, 'centro_costo');
    assert.equal(resumen.presupuestado, 12000);
    assert.equal(resumen.real, 3500);
    assert.equal(resumen.desviacion, -8500);
    assert.equal(resumen.detalle.length, 2);
    assert.equal(resumen.detalle.find((d) => d.periodo === '2026-01').real, 3000);

    // Sin presupuestos por centro: manda el presupuesto de la ficha y el real de asientos del centro.
    const otroId = proyectos.createProyecto({
      nombre: 'Proyecto Sin Filas CC', centro_costo: 'PRY36B', presupuesto_monto: 4000, fecha_inicio: '2026-01-01',
    });
    defaultAsientoService.createAsiento({
      fecha: '2026-01-18', tipo_origen: 'manual', concepto: 'Gasto proyecto B', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 1000, haber: 0, centro_costo: 'PRY36B', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 1000, descripcion: 'salida' },
      ],
    });
    const resumenB = proyectos.resumenPresupuestoProyecto(otroId);
    assert.equal(resumenB.fuente_presupuestado, 'ficha_proyecto');
    assert.equal(resumenB.presupuestado, 4000);
    assert.equal(resumenB.real, 1000);
    assert.equal(resumenB.desviacion_pct, -75);
  });
});
