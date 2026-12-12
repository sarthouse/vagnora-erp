import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { ESTADOS_VENTA, ESTADOS_COBRO } from '../src/core/stateMachine.js';
import { getMonedaAfipCode, normalizeMoneda } from '../src/modules/afip/services/fiscalRules.js';
import * as contAvSvc from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as cobrosSvc from '../src/modules/tesoreria/services/cobrosService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Multimoneda: SSOT AFIP, resolución de tipo de cambio, asiento en ARS y saldos de contacto', async () => {
  assert.equal(normalizeMoneda('pes'), 'ARS');
  assert.equal(normalizeMoneda('dol'), 'USD');
  assert.equal(getMonedaAfipCode('ARS'), 'PES');
  assert.equal(getMonedaAfipCode('USD'), 'DOL');
  assert.equal(getMonedaAfipCode('EUR'), '060');

  await withIsolatedDb(() => {
    assert.equal(contAvSvc.resolveTipoCambio('ARS', '2026-12-05'), 1);
    assert.throws(
      () => contAvSvc.resolveTipoCambio('USD', '2026-12-05'),
      /No hay cotización vigente/,
    );

    contAvSvc.upsertCotizacion({ moneda: 'USD', fecha: '2026-12-05', cotizacion: 1150, fuente: 'bna' });
    assert.equal(contAvSvc.resolveTipoCambio('USD', '2026-12-05'), 1150);

    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Exportación', es_cliente: 1 });
    const diarioRepo = new BaseRepository({ model: MODELS.diarios });
    const diario = diarioRepo.query().where('tipo', 'ventas').get()
      || { id: diarioRepo.create({ nombre: 'Ventas', codigo: 'VT1', tipo: 'ventas', activo: 1 }) };
    const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
    const cta = cuentaRepo.query().where('tipo', 'banco').get()
      || { id: cuentaRepo.create({ nombre: 'Banco USD', tipo: 'banco', moneda: 'USD', activo: 1 }) };

    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      fecha: '2026-12-05',
      caracter: 'fiscal',
      validar_fiscal: false,
      diario_id: diario.id,
      estado: ESTADOS_VENTA.CONFIRMADA,
      moneda: 'USD',
      lineas: [{ descripcion: 'Servicio Exportación', cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    });

    const ventaDet = ventaSvc.getVentaById(ventaId);
    assert.equal(ventaDet.venta.moneda, 'USD');
    assert.equal(Number(ventaDet.venta.tipo_cambio), 1150);
    assert.ok(ventaDet.venta.asiento_id);

    const asientoLineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
    const aLineas = asientoLineaRepo.findWhere({ asiento_id: ventaDet.venta.asiento_id });
    const sumDebe = aLineas.reduce((s, l) => s + Number(l.debe || 0), 0);
    const sumHaber = aLineas.reduce((s, l) => s + Number(l.haber || 0), 0);
    assert.equal(sumDebe, 1150000);
    assert.equal(sumHaber, 1150000);
    assert.equal(aLineas[0].moneda_origen, 'USD');
    assert.equal(Number(aLineas[0].monto_origen), 1000);
    assert.equal(Number(aLineas[0].tipo_cambio), 1150);

    // Cobro parcial en USD a distinto tipo de cambio (1200)
    cobrosSvc.createCobro({
      fecha: '2026-12-06',
      contacto_id: cliId,
      cuenta_id: cta.id,
      metodo: 'Transferencia',
      monto: 500,
      moneda: 'USD',
      tipo_cambio: 1200,
      estado: ESTADOS_COBRO.CONFIRMADO,
    });

    const cliDet = contactoSvc.getContactoById(cliId);
    assert.equal(cliDet.saldo_cliente, 550000); // 1.150.000 - 600.000
    assert.equal(cliDet.saldos_por_moneda.USD.saldo_cliente, 500);
  });
});
