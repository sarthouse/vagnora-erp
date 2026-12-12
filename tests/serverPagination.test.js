import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { createContacto } from '../src/modules/contactos/services/contactoService.js';
import { listVentas, createVenta } from '../src/modules/ventas/services/ventaService.js';
import { listCompras, createCompra } from '../src/modules/compras/services/compraService.js';
import { listAsientos, createAsiento } from '../src/modules/contabilidad/services/asientoService.js';
import { listOperacionesStock, createOperacionStock } from '../src/modules/inventario/services/operacionStockService.js';
import { listMovimientosStock, listUbicaciones, registrarMovimientoStock } from '../src/modules/inventario/services/inventarioService.js';
import { createPlantilla, listProductos } from '../src/modules/inventario/services/productoService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Paginación Server-Side: ventas, compras, asientos, operaciones_stock y movimientos_stock', async () => {
  await withIsolatedDb(async () => {
    const cliId = createContacto({ nombre: 'Cliente Paginacion', es_cliente: 1 });
    const provId = createContacto({ nombre: 'Proveedor Paginacion', es_proveedor: 1 });
    const tplId = createPlantilla({ nombre: 'Remera Paginacion', tipo: 'almacenable', se_vende: 1, se_compra: 1 });
    const prod = listProductos({ plantilla_id: tplId })[0];
    const ubic = listUbicaciones().find(u => u.tipo === 'interna');
    const ubicOrigen = listUbicaciones().find(u => u.tipo === 'virtual' || u.tipo === 'proveedor') || ubic;

    for (let i = 1; i <= 5; i++) {
      createVenta({
        contacto_id: cliId,
        numero: `0001-0000000${i}`,
        fecha: `2026-12-0${i}`,
        total: i * 100,
        estado: 'Borrador',
        lineas: [{ producto_id: prod.id, descripcion: `Item ${i}`, cantidad: 1, precio_unitario: i * 100 }],
      });
      createCompra({
        contacto_id: provId,
        numero: `0001-0000010${i}`,
        fecha: `2026-12-0${i}`,
        total: i * 50,
        estado: 'Borrador',
        lineas: [{ producto_id: prod.id, descripcion: `Compra ${i}`, cantidad: 1, precio_unitario: i * 50 }],
      });
      createAsiento({
        fecha: `2026-12-0${i}`,
        concepto: `Asiento Pag ${i}`,
        estado: 'Confirmado',
        lineas: [
          { cuenta_contable: 'Caja', debe: 100, haber: 0 },
          { cuenta_contable: 'Ventas', debe: 0, haber: 100 },
        ],
      });
      createOperacionStock({
        tipo: 'ajuste',
        fecha: `2026-12-0${i}`,
        ubicacion_origen_id: ubicOrigen.id,
        ubicacion_destino_id: ubic.id,
        motivo: `Motivo Pag ${i}`,
        lineas: [{ producto_id: prod.id, cantidad: 1 }],
      });
      registrarMovimientoStock({
        producto_id: prod.id,
        tipo: 'ajuste',
        cantidad: 1,
        fecha: `2026-12-0${i}`,
        ubicacion_destino_id: ubic.id,
        nota: `Mov Pag ${i}`,
      });
    }

    // Retrocompatibilidad: sin pagination devuelve Array
    assert.ok(Array.isArray(listVentas()));
    assert.ok(Array.isArray(listCompras()));
    assert.ok(Array.isArray(listAsientos()));
    assert.ok(Array.isArray(listOperacionesStock()));
    assert.ok(Array.isArray(listMovimientosStock()));

    // Con pagination devuelve { items, total, page, pageSize }
    const pVentas = listVentas({ pagination: { page: 2, pageSize: 2, sortBy: 'total', sortDir: 'ASC', search: '' } });
    assert.equal(pVentas.page, 2);
    assert.equal(pVentas.pageSize, 2);
    assert.equal(pVentas.total, 5);
    assert.equal(pVentas.items.length, 2);
    assert.equal(pVentas.items[0].numero, '0001-00000003');
    assert.equal(pVentas.items[0].total, 363);

    const pCompras = listCompras({ pagination: { page: 1, pageSize: 2, search: '00000103', sortBy: 'fecha', sortDir: 'DESC' } });
    assert.equal(pCompras.total, 1);
    assert.equal(pCompras.items[0].numero, '0001-00000103');

    const pAsientos = listAsientos({ pagination: { page: 1, pageSize: 3, search: 'Asiento Pag', sortBy: 'fecha', sortDir: 'DESC' } });
    assert.equal(pAsientos.total, 5);
    assert.equal(pAsientos.items.length, 3);
    assert.ok(Array.isArray(pAsientos.items[0].lineas));

    const pOps = listOperacionesStock({ pagination: { page: 2, pageSize: 2, search: 'Motivo Pag', sortBy: 'fecha', sortDir: 'ASC' } });
    assert.equal(pOps.total, 5);
    assert.equal(pOps.items.length, 2);

    const pMovs = listMovimientosStock({ pagination: { page: 1, pageSize: 2, search: 'Mov Pag 4', sortBy: 'fecha', sortDir: 'DESC' } });
    assert.equal(pMovs.total, 1);
    assert.equal(pMovs.items[0].nota, 'Mov Pag 4');
  });
});
