import test from 'node:test';
import assert from 'node:assert/strict';

import { AsientoService } from '../src/modules/contabilidad/services/asientoService.js';

function makeSvc() {
  const cuentas = {
    10: { id: 10, codigo: '1.1.05', nombre: 'Percepciones y Retenciones Sufridas' },
    20: { id: 20, codigo: '1.1.11', nombre: 'Percepciones IIBB CABA' },
    30: { id: 30, codigo: '1.1.12', nombre: 'Percepciones IIBB Buenos Aires' },
  };
  const impuestosCfg = {
    1: { id: 1, cuenta_contable_id: 20 },
    2: { id: 2, cuenta_contable_id: 30 },
    3: { id: 3, cuenta_contable_id: null },
  };
  const planCuentasFake = {
    findById: (id) => cuentas[Number(id)] || null,
    query: () => ({ where: () => ({ get: () => null }) }),
  };
  const svc = new AsientoService({
    planCuentas: planCuentasFake,
    impuestos: { findById: (id) => impuestosCfg[Number(id)] || null },
    diarios: { query: () => ({ where: () => ({ get: () => null }) }), findById: () => null },
    asientos: { query: () => ({ where: () => ({ get: () => null }) }) },
    lineas: {},
  });
  return { svc, cuentas };
}

test('Asiento: percepciones se agrupan por la cuenta propia de cada impuesto (jurisdicción)', () => {
  const { svc, cuentas } = makeSvc();
  const fallback = cuentas[10];
  const grupos = svc._agruparImpuestosPorCuenta([
    { impuesto_id: 1, tipo: 'percepcion', monto: 100 },
    { impuesto_id: 2, tipo: 'percepcion', monto: 50 },
    { impuesto_id: 1, tipo: 'percepcion', monto: 25 },
    { impuesto_id: 3, tipo: 'percepcion', monto: 10 },
    { impuesto_id: 1, tipo: 'retencion', monto: 999 },
  ], { esRetencion: false, fallbackPlan: fallback });

  const porCodigo = Object.fromEntries(grupos.map(g => [g.plan.codigo, g.monto]));
  assert.deepEqual(porCodigo, { '1.1.11': 125, '1.1.12': 50, '1.1.05': 10 });
});

test('Asiento: retenciones se separan de las percepciones y caen a su cuenta por defecto', () => {
  const { svc, cuentas } = makeSvc();
  const fallback = { id: 99, codigo: '2.1.03', nombre: 'Retenciones a Depositar' };
  const grupos = svc._agruparImpuestosPorCuenta([
    { impuesto_id: 1, tipo: 'retencion', monto: 40 },
    { impuesto_id: 3, tipo: 'retencion', monto: 15 },
    { impuesto_id: 2, tipo: 'percepcion', monto: 70 },
  ], { esRetencion: true, fallbackPlan: fallback });

  const porCodigo = Object.fromEntries(grupos.map(g => [g.plan.codigo, g.monto]));
  assert.deepEqual(porCodigo, { '1.1.11': 40, '2.1.03': 15 });
});
