import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import { ESTADOS_CAJA_SESION, ESTADOS_VENTA, ESTADOS_COBRO } from '../src/core/stateMachine.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as posSvc from '../src/modules/pos/services/posService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('POS E2E: apertura de caja, búsqueda por código de barras, venta multipago con baja de stock, movimientos y arqueo', async () => {
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({
      nombre: 'Caja Mostrador',
      tipo: 'caja',
      moneda: 'ARS',
      saldo_inicial: 0,
      activa: 1,
    });
    const bancoId = cuentaRepo.create({
      nombre: 'Banco Galicia',
      tipo: 'banco',
      moneda: 'ARS',
      saldo_inicial: 0,
      activa: 1,
    });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS', nombre: 'Local Mostrador', tipo: 'interna' });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Casco Integral',
      codigo: 'CAS-01',
      tipo: 'almacenable',
      se_vende: 1,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, {
      sku: 'CAS-01',
      codigo_barras: '7791234567890',
      precio: 10000,
    });

    // Ingresar 10 unidades en la ubicación del POS
    opStockSvc.createOperacionStock({
      tipo: 'ingreso',
      ubicacion_destino_id: ubiId,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 10 }],
    });

    // Abrir sesión POS
    const sesion = posSvc.abrirSesionPos({
      cuenta_id: cajaId,
      ubicacion_id: ubiId,
      saldo_inicial: 5000,
    });
    assert.equal(sesion.estado, ESTADOS_CAJA_SESION.ABIERTA);
    assert.equal(Number(sesion.saldo_esperado_efectivo), 5000);

    // Bloquea segunda sesión abierta sobre la misma caja
    assert.throws(
      () => posSvc.abrirSesionPos({ cuenta_id: cajaId, saldo_inicial: 0 }),
      /ya tiene una sesión POS abierta/i,
    );

    // Búsqueda por código de barras exacto
    const found = posSvc.buscarProductosPos({ q: '7791234567890', ubicacion_id: ubiId });
    assert.equal(found.length, 1);
    assert.equal(found[0].exact_match, true);
    assert.equal(found[0].stock_disponible, 10);

    // Procesar venta POS (2 unidades = $20.000, pago mixto $12.000 efectivo + $8.000 transferencia)
    const ventaRes = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id,
      caracter: 'interno',
      tipo_comprobante: 'FX',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 10000, alicuota_iva: 21 }],
      pagos: [
        { cuenta_id: cajaId, metodo: 'Efectivo', monto: 12000 },
        { cuenta_id: bancoId, metodo: 'Transferencia', monto: 8000 },
      ],
    });

    assert.equal(ventaRes.venta.estado, ESTADOS_VENTA.ENTREGADA);
    const cobro = cobroRepo.findById(ventaRes.cobro_id);
    assert.equal(cobro.estado, ESTADOS_COBRO.CONFIRMADO);
    assert.equal(Number(cobro.monto), 20000);

    // Stock bajó de 10 a 8
    const afterStock = posSvc.buscarProductosPos({ q: '7791234567890', ubicacion_id: ubiId });
    assert.equal(afterStock[0].stock_disponible, 8);

    // Movimientos manuales: +1000 ingreso, -2500 retiro
    posSvc.registrarMovimientoCajaPos(sesion.id, { tipo: 'ingreso', monto: 1000, concepto: 'Cambio' });
    const movRes = posSvc.registrarMovimientoCajaPos(sesion.id, { tipo: 'retiro', monto: 2500, concepto: 'Flete' });
    // Esperado = 5000 + 12000 + 1000 - 2500 = 15500
    assert.equal(Number(movRes.sesion.saldo_esperado_efectivo), 15500);

    // Cerrar caja con $15.300 contado -> diferencia -$200
    const closed = posSvc.cerrarSesionPos(sesion.id, { saldo_contado_efectivo: 15300, observaciones: 'Faltante menor' });
    assert.equal(closed.sesion.estado, ESTADOS_CAJA_SESION.CERRADA);
    assert.equal(Number(closed.sesion.diferencia_arqueo), -200);

    // StateMachine bloquea re-cierre
    assert.throws(
      () => posSvc.cerrarSesionPos(sesion.id, { saldo_contado_efectivo: 15300 }),
      /Transición inválida/i,
    );
  });
});

test('POS aislamiento multiempresa en caja_sesiones', async () => {
  await withIsolatedDb(() => {
    const emp2Id = empresaRepo.create({
      nombre: 'Sucursal Norte',
      razon_social: 'Sucursal Norte SRL',
      cuit: '30733333339',
      condicion_iva: 'responsable_inscripto',
      activa: 1,
    });

    const ses1 = runWithEmpresa(1, () => {
      const c1 = cuentaRepo.create({ nombre: 'Caja Emp1', tipo: 'caja', moneda: 'ARS', activa: 1 });
      return posSvc.abrirSesionPos({ cuenta_id: c1, saldo_inicial: 1000 });
    });

    runWithEmpresa(emp2Id, () => {
      assert.equal(posSvc.getSesionAbierta(), null);
      assert.equal(posSvc.listSesionesPos().length, 0);
      const c2 = cuentaRepo.create({ nombre: 'Caja Emp2', tipo: 'caja', moneda: 'ARS', activa: 1 });
      const ses2 = posSvc.abrirSesionPos({ cuenta_id: c2, saldo_inicial: 2500 });
      assert.notEqual(ses2.id, ses1.id);
      assert.equal(posSvc.listSesionesPos().length, 1);
    });
  });
});
