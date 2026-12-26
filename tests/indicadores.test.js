import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import { defaultIndicadoresService } from '../src/modules/tesoreria/services/indicadoresService.js';

/**
 * Indicadores de ciclo: cobranza (DSO), pago (DPO), stock (DIO) y ciclo de
 * conversión de caja, con rotaciones, sobre el circuito completo
 * compra→recepción→venta→entrega→cobro/pago.
 */

const cerca = (actual, esperado) => Math.abs(Number(actual) - esperado) < 0.05;

test('Indicadores: DSO/DPO/DIO y CCC con rotaciones sobre saldos promedio del mayor', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Indicadores', es_proveedor: true });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Indicadores', es_cliente: true });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Indicadores', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 1000,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];
    const banco = tesSvc.listCuentas().find((c) => c.tipo === 'banco');
    assert.ok(banco?.id);

    // Compra 10 u a $100 neto (+IVA 21% = $1.210) y recepción.
    const cmpId = compraSvc.createCompra({
      contacto_id: provId, fecha: '2026-11-05', caracter: 'fiscal', tipo_comprobante: 'FA-A', numero: '0001-00000777',
      lineas: [{ producto_id: prod.id, cantidad: 10, precio_unitario: 100, alicuota_iva: 21 }],
    });
    const recepcion = opStockSvc.operacionStockRepo.query().where('referencia_tipo', 'compra').where('referencia_id', cmpId).get();
    opStockSvc.confirmarOperacionStock(recepcion.id);

    // Venta de 2 (neto 2000 + IVA = $2.420) y entrega (CMV 2 × 100 = 200).
    const vtaId = ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', tipo_comprobante: 'FA-B',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 21 }],
    });
    const entrega = opStockSvc.operacionStockRepo.query().where('referencia_tipo', 'venta').where('referencia_id', vtaId).get();
    opStockSvc.confirmarOperacionStock(entrega.id);

    // Cobro parcial $1.210 de la venta; pago parcial $610 de la compra.
    tesSvc.createCobro({
      contacto_id: cliId, venta_id: vtaId, fecha: '2026-11-20',
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 1210 }],
    });
    tesSvc.createPago({
      contacto_id: provId, compra_id: cmpId, fecha: '2026-11-21',
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 610 }],
    });

    const ind = defaultIndicadoresService.getIndicadores({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(ind.dias, 30);
    assert.equal(ind.ventas_brutas, 2420);
    assert.equal(ind.compras_brutas, 1210);
    assert.equal(ind.cmv, 200);

    // Cobranza: saldo 0 → 1210 (2420 − 1210 cobrado), promedio 605.
    assert.equal(ind.cobranza.saldo_final, 1210);
    assert.equal(ind.cobranza.promedio, 605);
    assert.ok(cerca(ind.cobranza.rotaciones, 4), `rotación cobranza ${ind.cobranza.rotaciones}`);
    assert.ok(cerca(ind.cobranza.dias, 7.5), `DSO ${ind.cobranza.dias}`);

    // Pago: saldo 0 → 600 (1210 − 610 pagado), promedio 300.
    assert.equal(ind.pago.saldo_final, 600);
    assert.equal(ind.pago.promedio, 300);
    assert.ok(cerca(ind.pago.dias, (300 / 1210) * 30), `DPO ${ind.pago.dias}`);

    // Stock: valorizado 0 → 800 (10×100 − 2×100), promedio 400; CMV 200.
    assert.equal(ind.inventario.saldo_final, 800);
    assert.equal(ind.inventario.promedio, 400);
    assert.ok(cerca(ind.inventario.rotaciones, 0.5), `rotación stock ${ind.inventario.rotaciones}`);
    assert.equal(ind.inventario.dias, 60);

    assert.ok(cerca(ind.ciclo_conversion_caja_dias, 60 + 7.5 - (300 / 1210) * 30), `CCC ${ind.ciclo_conversion_caja_dias}`);

    // Sin actividad en el período: ratios en null, nunca NaN ni división por cero.
    const vacio = defaultIndicadoresService.getIndicadores({ desde: '2030-01-01', hasta: '2030-01-31' });
    assert.equal(vacio.cobranza.dias, null);
    assert.equal(vacio.ciclo_conversion_caja_dias, null);
  });
});
