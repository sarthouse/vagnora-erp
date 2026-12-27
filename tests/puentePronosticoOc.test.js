import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { OrdenCompraService } from '../src/modules/compras/services/ordenCompraService.js';

/**
 * Puente pronóstico → OC (§33): desde la cantidad sugerida por
 * `getProyeccionVentas` se genera la orden de compra en borrador con el
 * proveedor habitual de la plantilla (o el indicado).
 */

test('Puente §33: el pronóstico genera la OC borrador con proveedor habitual o indicado', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Pronóstico', es_proveedor: 1 });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Pronóstico', es_cliente: 1 });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Pronóstico', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 100,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];
    assert.ok(prod?.id);

    const hace3 = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: hace3, caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ producto_id: prod.id, descripcion: prod.nombre, cantidad: 30, precio_unitario: 100, alicuota_iva: 0 }],
    });

    const svc = new OrdenCompraService();

    // Sin proveedor indicado ni habitual: error legible.
    await assert.rejects(
      () => svc.generarOrdenDesdePronostico({ plantilla_id: pltId }),
      /proveedor/i,
    );

    // Con proveedor habitual cargado: la OC nace en borrador con lo sugerido.
    new BaseRepository({ model: MODELS.producto_proveedores }).create({
      plantilla_id: pltId, producto_id: prod.id, contacto_id: provId,
      precio: 55, cantidad_minima: 1, multiplo_compra: 1, prioridad: 1, activo: 1,
    });

    const ocId = await svc.generarOrdenDesdePronostico({ plantilla_id: pltId });
    const det = svc.getOrdenCompraById(ocId);
    assert.equal(det.orden.estado, 'Borrador');
    assert.equal(det.orden.origen_tipo, 'pronostico_ventas');
    assert.equal(Number(det.orden.proveedor_id), Number(provId));
    assert.ok(det.lineas.length >= 1);
    assert.ok(det.lineas.every((l) => Number(l.cantidad) > 0), 'solo variantes con sugerido positivo');
    assert.ok(Number(det.orden.total_estimado) > 0);

    // Con proveedor indicado explícito también funciona.
    const ocId2 = await svc.generarOrdenDesdePronostico({ plantilla_id: pltId, proveedor_id: provId });
    assert.ok(ocId2 > 0);
    assert.notEqual(ocId2, ocId);
  });
});
