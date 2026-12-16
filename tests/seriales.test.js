import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';

const serialRepo = new BaseRepository({ model: MODELS.stock_seriales });
const opRepo = new BaseRepository({ model: MODELS.operaciones_stock });
const ubicRepo = new BaseRepository({ model: MODELS.ubicaciones });

function crearProductoSerializable(sufijo) {
  const pltRes = prodSvc.createPlantilla({
    nombre: `Producto Serial ${sufijo}`,
    codigo: `SER-${sufijo}`,
    se_fabrica: false,
    se_compra: true,
    se_vende: true,
    costo: 100,
    precio: 200,
    udm: 'unidades',
    requiere_serial: 1,
  });
  const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
  const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
  const det = prodSvc.getPlantillaById(pltId);
  prod.udmBase = det?.plantilla?.udm || det?.udm || 'unidades';
  return prod;
}

function recepcionar(prodId, codigos, ubicDestinoId, prodUdm = 'unidades') {
  return opStockSvc.createOperacionStock({
    tipo: 'recepcion',
    estado: 'Confirmado',
    fecha: '2026-12-01',
    ...(ubicDestinoId ? { ubicacion_destino_id: ubicDestinoId } : {}),
    lineas: [{ producto_id: prodId, cantidad: codigos.length, udm: prodUdm, costo_unitario: 100, seriales: codigos }],
  });
}

test('Series: recepción única, entrega obligatoria y sin doble venta de la misma serie', async () => {
  await withIsolatedDb(() => {
    const prod = crearProductoSerializable('A');
    const depCentral = ubicRepo.query().where('codigo', 'DEP-CENTRAL').get();
    recepcionar(prod.id, ['SN-A1', 'SN-A2'], null, prod.udmBase);

    const filas = serialRepo.query().where('producto_id', prod.id).all();
    assert.equal(filas.length, 2);
    assert.ok(filas.every(f => f.estado === 'en_stock'));

    assert.throws(
      () => recepcionar(prod.id, ['SN-A1'], null, prod.udmBase),
      /ya existe/,
    );

    const entregaId = opStockSvc.createOperacionStock({
      tipo: 'entrega',
      estado: 'Borrador',
      fecha: '2026-12-02',
      ubicacion_origen_id: depCentral.id,
      lineas: [{ producto_id: prod.id, cantidad: 2, udm: prod.udmBase }],
    });
    assert.throws(
      () => opStockSvc.confirmarOperacionStock(entregaId),
      /requiere series/,
    );
    assert.throws(
      () => opStockSvc.confirmarOperacionStock(entregaId, {
        lineas: [{ producto_id: prod.id, cantidad: 2, udm: prod.udmBase, seriales: ['SN-999', 'SN-A2'] }],
      }),
      /no existe/,
    );

    const detalle = opStockSvc.getOperacionStockById(entregaId);
    opStockSvc.confirmarOperacionStock(entregaId, {
      lineas: [{ id: detalle.lineas[0].id, cantidad: 2, udm: prod.udmBase, seriales: ['SN-A1', 'SN-A2'] }],
    });
    const vendidas = serialRepo.query().where('producto_id', prod.id).all();
    assert.ok(vendidas.every(f => f.estado === 'vendido'));

    assert.throws(
      () => opStockSvc.createOperacionStock({
        tipo: 'entrega',
        estado: 'Confirmado',
        fecha: '2026-12-03',
        ubicacion_origen_id: depCentral.id,
        lineas: [{ producto_id: prod.id, cantidad: 1, udm: prod.udmBase, seriales: ['SN-A1'] }],
      }),
      /no está disponible/,
    );
  }, 'ser_directa');
});

test('Series: la venta lista las series por linea, la NC las reingresa y anular la entrega las revierte', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Series', es_cliente: true });
    const prod = crearProductoSerializable('B');
    const prodTerm = ubicRepo.query().where('codigo', 'PROD-TERM').get();
    recepcionar(prod.id, ['SN-B1', 'SN-B2'], prodTerm.id, prod.udmBase);

    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'INT',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 0, udm: prod.udmBase }],
    });
    const entrega = opRepo.query()
      .where('referencia_tipo', 'venta')
      .where('referencia_id', ventaId)
      .where('tipo', 'entrega')
      .get();
    assert.ok(entrega, 'la venta genera su operación de entrega');

    const detalleEntrega = opStockSvc.getOperacionStockById(entrega.id);
    opStockSvc.confirmarOperacionStock(entrega.id, {
      lineas: [{ id: detalleEntrega.lineas[0].id, cantidad: 2, udm: prod.udmBase, seriales: ['SN-B1', 'SN-B2'] }],
    });

    const detalleVenta = ventaSvc.getVentaById(ventaId);
    assert.equal((detalleVenta.seriales || []).length, 2, 'la venta lista las series entregadas');
    assert.deepEqual((detalleVenta.seriales || []).map(s => s.codigo).sort(), ['SN-B1', 'SN-B2']);

    const ncId = ventaSvc.generarNotaCreditoDesdeVenta(ventaId, {
      lineas: [{ producto_id: prod.id, cantidad: 2, udm: prod.udmBase }],
    });
    ventaSvc.updateVenta(ncId, { estado: 'Confirmada' });
    const devolucion = opRepo.query()
      .where('referencia_tipo', 'venta')
      .where('referencia_id', ncId)
      .where('tipo', 'recepcion')
      .get();
    assert.ok(devolucion, 'la NC genera su operación de devolución');
    assert.equal(devolucion.estado, 'Confirmado', 'la devolución nace confirmada con las series de la venta origen');

    const reingresadas = serialRepo.query().where('producto_id', prod.id).all();
    assert.ok(reingresadas.every(f => f.estado === 'devuelto'), 'las series devueltas quedan en estado devuelto');

    opStockSvc.anularOperacionStock(devolucion.id);
    const trasAnularDev = serialRepo.query().where('producto_id', prod.id).all();
    assert.ok(trasAnularDev.every(f => f.estado === 'vendido'), 'anular la devolución vuelve las series a vendidas');

    opStockSvc.anularOperacionStock(entrega.id);
    const trasAnularEntrega = serialRepo.query().where('producto_id', prod.id).all();
    assert.ok(trasAnularEntrega.every(f => f.estado === 'en_stock'), 'anular la entrega devuelve las series a stock');
    assert.equal((ventaSvc.getVentaById(ventaId).seriales || []).length, 0, 'la trazabilidad de la venta se limpia al anular la entrega');
  }, 'ser_venta');
});
