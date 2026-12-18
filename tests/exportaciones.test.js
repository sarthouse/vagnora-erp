import test from 'node:test';
import assert from 'node:assert/strict';

import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import {
  buildComprobantesReport,
  crearExportacion,
  procesarExportacion,
  obtenerExportacion,
  leerArchivoExportacion,
} from '../src/modules/comercial/services/exportJobService.js';
import { readXlsxSheetsFromBuffer, listZipEntries } from '../src/core/xlsxEngine.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Exportaciones: reporte contable de ventas en XLSX y ZIP con PDF separados en segundo plano', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Exportable', cuit: '30-74444444-2', es_cliente: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Producto Exportable', codigo: 'EXP-1', se_fabrica: false, se_compra: true, se_vende: true,
      costo: 500, precio: 1000, udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();

    const venta1 = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 0 }],
    });
    const venta2 = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    });

    const reporte = buildComprobantesReport('ventas', {});
    assert.equal(reporte.cantidad, 2);
    assert.deepEqual(reporte.hojas.map(h => h.name), ['Cabecera', 'Líneas', 'Impuestos']);
    assert.equal(reporte.hojas[0].rows.length, 3);
    assert.equal(reporte.hojas[1].rows.length, 3);

    const jobXlsx = crearExportacion('comprobantes_ventas', {}, null);
    const procesadoXlsx = await procesarExportacion(jobXlsx.id);
    assert.equal(procesadoXlsx.estado, 'Listo');
    const bufXlsx = leerArchivoExportacion(obtenerExportacion(jobXlsx.id));
    assert.ok(Buffer.isBuffer(bufXlsx) && bufXlsx.length > 0);
    const hojasLeidas = readXlsxSheetsFromBuffer(bufXlsx);
    assert.deepEqual(Object.keys(hojasLeidas), ['Cabecera', 'Líneas', 'Impuestos']);
    assert.equal(hojasLeidas.Cabecera.length, 3);


    const jobZip = crearExportacion('zip_ventas', { ids: [venta1, venta2] }, null);
    const procesadoZip = await procesarExportacion(jobZip.id);
    assert.equal(procesadoZip.estado, 'Listo');
    const bufZip = leerArchivoExportacion(obtenerExportacion(jobZip.id));
    assert.ok(Buffer.isBuffer(bufZip) && bufZip.length > 0);
    const entradas = listZipEntries(bufZip);
    assert.equal(entradas.length, 3, `entradas del ZIP: ${entradas.join(', ')}`);
    assert.equal(entradas.filter(n => n.toLowerCase().endsWith('.pdf')).length, 2);
    assert.equal(entradas.filter(n => n.toLowerCase().endsWith('.xlsx')).length, 1);
  });
});
