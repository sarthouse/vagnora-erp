import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import { crearPresupuesto, compararPresupuesto } from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { getRetencionesSufridasAnalitico } from '../src/modules/afip/services/libroIvaService.js';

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

test('Retenciones sufridas: analítico por impuesto (compras percepciones + ventas retenciones) y cuenta de anticipos', async () => {
  await withIsolatedDb(async () => {
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    assert.ok(planRepo.query().where('codigo', '1.1.10').get()?.id, 'la plantilla RI trae Anticipos de Ganancias');

    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Retenciones', es_cliente: true });
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Retenciones', es_proveedor: true });
    const impRepo = new BaseRepository({ model: MODELS.impuestos_config });
    const impGan = impRepo.create({ nombre: 'Ret. Ganancias 31%', tipo: 'retencion', codigo_regimen: '31', alicuota_defecto: 31 });

    const vtaId = ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 1000 }],
    });
    new BaseRepository({ model: MODELS.venta_impuestos }).create({
      venta_id: vtaId, impuesto_id: impGan, nombre: 'Ret. Ganancias 31%', tipo: 'retencion', base: 1000, alicuota: 10, monto: 100,
    });

    const cmpId = compraSvc.createCompra({
      contacto_id: provId, fecha: '2026-11-11', caracter: 'fiscal', tipo_comprobante: 'FA-A', numero: '0001-00000666',
      lineas: [{ descripcion: 'Insumo', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
    });
    new BaseRepository({ model: MODELS.compra_impuestos }).create({
      compra_id: cmpId, impuesto_id: null, nombre: 'Perc. IIBB Buenos Aires', tipo: 'percepcion', base: 1000, alicuota: 5, monto: 50,
    });

    const analitico = getRetencionesSufridasAnalitico({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(analitico.total, 150);
    const gan = analitico.filas.find((f) => Number(f.impuesto_id) === Number(impGan));
    assert.equal(Number(gan.ventas), 100);
    assert.equal(gan.codigo_regimen, '31');
    const perc = analitico.filas.find((f) => f.nombre === 'Perc. IIBB Buenos Aires');
    assert.equal(Number(perc.compras), 50);

    const fuera = getRetencionesSufridasAnalitico({ desde: '2026-12-01', hasta: '2026-12-31' });
    assert.equal(fuera.total, 0);
  });
});
