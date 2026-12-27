import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import * as activoSvc from '../src/modules/contabilidad/services/activoFijoService.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';
import {
  getEstadoFlujoEfectivo,
  getEstadoCambiosPatrimonio,
} from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';

const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });

function asegurarPlan(codigo, nombre, tipo, naturaleza) {
  const existente = planRepo.query().where('codigo', codigo).get();
  if (existente) return existente;
  const id = planRepo.create({ codigo, nombre, tipo, naturaleza, imputable: 1, activo: 1 });
  return planRepo.findById(id);
}

/**
 * EECC (§26): el flujo de efectivo clasifica por contraparte y concilia
 * caja/bancos contra el mayor; cambios en el patrimonio cuadra por cuenta.
 */
test('EECC §26: flujo de efectivo directo concilia y cambios en el patrimonio cuadra', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente EECC', es_cliente: 1 });
    const cajaPlan = asegurarPlan('1.1.01', 'Caja Efectivo', 'activo', 'deudora');
    const capitalPlan = asegurarPlan('3.1.01', 'Capital Social', 'patrimonio', 'acreedora');

    // Aporte de capital en efectivo (financiación) el 2026-11-01.
    defaultAsientoService.createAsiento({
      fecha: '2026-11-01',
      tipo_origen: 'manual',
      concepto: 'Aporte de capital',
      estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: cajaPlan.id, debe: 10000, haber: 0, descripcion: 'Aporte' },
        { plan_cuenta_id: capitalPlan.id, debe: 0, haber: 10000, descripcion: 'Aporte' },
      ],
    });

    // Venta interna y su cobro en efectivo (operativo) el 2026-11-10.
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 4000 }],
    });
    const cuentasTes = tesSvc.listCuentas();
    const cajaTes = cuentasTes.find((c) => c.tipo === 'efectivo');
    assert.ok(cajaTes, 'existe la cuenta de caja de Tesorería');
    tesSvc.createCobro({
      fecha: '2026-11-10', contacto_id: cliId,
      lineas: [{ cuenta_id: cajaTes.id, metodo: 'Efectivo', monto: 4000 }],
    });

    // Compra de maquinaria pagada desde caja (inversión): asiento manual
    // Debe Bienes de Uso (1.2) contra Caja.
    const activo = activoSvc.createActivoFijo({
      codigo: 'EECC-01', nombre: 'Torno', fecha_alta: '2026-11-15',
      valor_origen: 3000, valor_residual: 0, vida_util_meses: 60,
    });
    const detActivo = activoSvc.getActivoFijoById(activo);
    // La 1.1.01 quedó totalizadora tras el cobro: se asienta contra la
    // subcuenta contable de la caja de Tesorería.
    const cajaOperativa = planRepo.findById(cajaTes.cuenta_contable_id);
    assert.ok(cajaOperativa, 'la caja de Tesorería tiene cuenta contable propia');
    defaultAsientoService.createAsiento({
      fecha: '2026-11-15',
      tipo_origen: 'manual',
      concepto: 'Compra de maquinaria al contado',
      estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: detActivo.activo.cuenta_activo_id, debe: 3000, haber: 0, descripcion: 'Maquinaria' },
        { plan_cuenta_id: cajaOperativa.id, debe: 0, haber: 3000, descripcion: 'Pago contado' },
      ],
    });

    const efe = getEstadoFlujoEfectivo({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(efe.saldo_inicial, 0);
    assert.equal(efe.actividades.financiacion.entradas, 10000);
    assert.equal(efe.actividades.operativo.entradas, 4000);
    assert.equal(efe.actividades.inversion.salidas, 3000);
    assert.equal(efe.flujo_neto, 11000);
    assert.equal(efe.saldo_final, 11000);
    assert.equal(efe.cuadra, true);

    // Diciembre sin movimientos: saldo inicial = 11000 y todo en cero.
    const efeDic = getEstadoFlujoEfectivo({ desde: '2026-12-01', hasta: '2026-12-31' });
    assert.equal(efeDic.saldo_inicial, 11000);
    assert.equal(efeDic.flujo_neto, 0);
    assert.equal(efeDic.saldo_final, 11000);
    assert.equal(efeDic.cuadra, true);

    const cambios = getEstadoCambiosPatrimonio({ desde: '2026-11-01', hasta: '2026-11-30' });
    const capital = cambios.cuentas.find((c) => c.codigo === '3.1.01');
    assert.ok(capital, 'la cuenta de capital aparece en el estado');
    assert.equal(capital.saldo_inicial, 0);
    assert.equal(capital.aumentos, 10000);
    assert.equal(capital.saldo_final, 10000);
    assert.equal(cambios.totales.saldo_final, 10000);
    assert.equal(cambios.resultado_periodo, 4000);
  });
});
