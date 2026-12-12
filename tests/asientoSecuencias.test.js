import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { registrarAsiento } from '../src/modules/tesoreria/services/cuentasService.js';
import { createCobro } from '../src/modules/tesoreria/services/cobrosService.js';
import { defaultVentaService } from '../src/modules/ventas/services/ventaService.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const asientoRepo = new BaseRepository({ model: MODELS.asientos });
const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const secuenciaRepo = new BaseRepository({ model: MODELS.secuencias });
const diarioRepo = new BaseRepository({ model: MODELS.diarios });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });

const lineasOk = () => ([
  { plan_cuenta_codigo: '1.1.01', cuenta_contable: '1.1.01 Caja Efectivo', debe: 100, haber: 0 },
  { plan_cuenta_codigo: '3.2.01', cuenta_contable: '3.2.01 Resultado del Ejercicio', debe: 0, haber: 100 },
]);

test('Asientos: Cobros/Pagos numeran por la secuencia asiento igual que Ventas/Compras', async () => {
  await withIsolatedDb(() => {
    const idCobro = registrarAsiento({ fecha: '2026-12-01', tipo_origen: 'cobro', origen_id: 1, concepto: 'Cobro test', lineas: lineasOk() });
    const idPago = registrarAsiento({ fecha: '2026-12-01', tipo_origen: 'pago', origen_id: 1, concepto: 'Pago test', lineas: lineasOk() });
    const idManual = defaultAsientoService.createAsiento({ fecha: '2026-12-01', tipo_origen: 'manual', concepto: 'Manual', lineas: lineasOk() });

    assert.equal(asientoRepo.findById(idCobro).numero, 'ASI-000001');
    assert.equal(asientoRepo.findById(idPago).numero, 'ASI-000002');
    assert.equal(asientoRepo.findById(idManual).numero, 'ASI-000003');

    const seq = secuenciaRepo.query().where('codigo', 'asiento').get();
    assert.equal(Number(seq.siguiente_numero), 4);
  });
});

test('Asientos: un cobro real deja su asiento numerado por secuencia', async () => {
  await withIsolatedDb(() => {
    const cuentaId = cuentaRepo.create({ nombre: 'Billetera Secuencia', tipo: 'billetera' });
    const cliId = contactoRepo.create({ nombre: 'Cliente Secuencia', es_cliente: 1, cuit: '20301112227', condicion_iva: 'Consumidor Final' });
    const ventaId = ventaRepo.create({
      fecha: '2026-12-01',
      numero: 'FX 0001-00000901',
      contacto_id: cliId,
      estado: 'Confirmada',
      caracter: 'interno',
      total: 5000,
    });

    const cobroId = createCobro({
      fecha: '2026-12-01',
      cuenta_id: cuentaId,
      metodo: 'Transferencia',
      monto: 5000,
      contacto_id: cliId,
      venta_id: ventaId,
      concepto: 'Cobro secuencia',
      estado: 'Confirmado',
    });

    const asiento = asientoRepo.query()
      .where('tipo_origen', 'cobro')
      .where('origen_id', cobroId)
      .get();
    assert.ok(asiento, 'el cobro debe generar asiento');
    assert.equal(asiento.numero, 'ASI-000001');
    const banco = diarioRepo.query().where('codigo', 'BANCO').get();
    assert.equal(Number(asiento.diario_id), Number(banco.id));
  });
});

test('Límite de crédito: bloquea la venta que supera el saldo permitido', async () => {
  await withIsolatedDb(() => {
    const cliId = contactoRepo.create({
      nombre: 'Cliente Credito',
      es_cliente: 1,
      cuit: '20301112228',
      condicion_iva: 'Consumidor Final',
      limite_credito: 10000,
    });
    ventaRepo.create({
      fecha: '2026-12-01',
      numero: 'FX 0001-00000902',
      contacto_id: cliId,
      estado: 'Confirmada',
      caracter: 'interno',
      total: 8000,
    });
    cobroRepo.create({
      fecha: '2026-12-01',
      contacto_id: cliId,
      venta_id: null,
      concepto: 'Cobro parcial',
      metodo: 'Transferencia',
      monto: 3000,
      total_bruto: 3000,
      estado: 'Confirmado',
    });

    // Saldo actual 5000: 4000 entra (9000), 6000 no (11000).
    defaultVentaService.assertLimiteCredito({ contactoId: cliId, total: 4000 });
    assert.throws(
      () => defaultVentaService.assertLimiteCredito({ contactoId: cliId, total: 6000 }),
      /Límite de crédito excedido/,
    );
  });
});
