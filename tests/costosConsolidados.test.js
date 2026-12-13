import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import { CostoConsolidadoService } from '../src/modules/mrp/services/costoConsolidadoService.js';
import { ProyectoHojaService } from '../src/modules/proyectos/services/hojaService.js';
import { writeXlsxBuffer } from '../src/core/xlsxEngine.js';

test('Costos consolidados: aplica IIBB, comision MP y financiacion con gross-up de IVA', async () => {
  await withIsolatedDb(() => {
    prodSvc.createPlantilla({
      nombre: 'Prod Consolidado',
      tipo: 'almacenable',
      udm: 'unidades',
      costo: 1000,
      precio: 5000,
      alicuota_iva: 21,
    });
    const svc = new CostoConsolidadoService();
    const { filas, resumen } = svc.calcularConsolidado({ canal: 'web', cuotas: 6 });
    assert.equal(filas.length, 1);
    const f = filas[0];
    assert.equal(f.precio, 5000);
    assert.equal(f.iibb, 150);
    assert.equal(f.comision, 350.3);
    assert.equal(f.financiacion, 623.15);
    assert.equal(f.adquisicion, 400);
    assert.equal(f.costo_civa, 1210);
    assert.equal(f.margen, 2266.55);
    assert.equal(resumen.financiacion_pct_aplicada, 10.3);

    // La configuración guardada pisa los defaults del canal.
    svc.saveConfig('web', { comision_pct: 10, financiacion_json: JSON.stringify({ 6: 20 }) });
    const f2 = svc.calcularConsolidado({ canal: 'web', cuotas: 6 }).filas[0];
    assert.equal(f2.comision, 605); // 5000 * 10% * 1.21
    assert.equal(f2.financiacion, 1210); // 5000 * 20% * 1.21
  });
});

test('Hojas: importar un XLSX crea una hoja por archivo con encabezados y filas tipadas', async () => {
  await withIsolatedDb(() => {
    const buf = writeXlsxBuffer([
      ['Concepto', 'Cantidad', 'Importe'],
      ['Cuero', '12.5', '1000'],
      ['Suelas', '3', '250.5'],
    ], { sheetName: 'Compras marzo' });
    const svc = new ProyectoHojaService();
    const res = svc.importarXlsx({ buffer: buf });
    assert.equal(res.created.length, 1);
    assert.equal(res.created[0].nombre, 'Compras marzo');
    assert.equal(res.created[0].filas, 2);

    const hoja = svc.getHoja(res.created[0].id);
    assert.deepEqual(hoja.columnas.map(c => c.nombre), ['Concepto', 'Cantidad', 'Importe']);
    assert.deepEqual(hoja.filas[0], ['Cuero', 12.5, 1000]);
  });
});

test('Hojas: solapas multiples dentro de la misma hoja (crear, leer, actualizar y parsear xlsx)', async () => {
  await withIsolatedDb(async () => {
    const svc = new ProyectoHojaService();
    const id = svc.createHoja({
      nombre: 'Libro multi',
      solapas: [
        { nombre: 'Enero', columnas: [{ key: 'c1', nombre: 'Concepto', tipo: 'text' }], filas: [['A', 1]], estilos: {}, freezeRows: 1, freezeCols: 2 },
        { nombre: 'Febrero', columnas: [{ key: 'c1', nombre: 'Concepto', tipo: 'text' }], filas: [['B', 2]], estilos: {} },
      ],
    });
    let hoja = svc.getHoja(id);
    assert.equal(hoja.solapas.length, 2);
    assert.equal(hoja.solapas[0].freezeRows, 1);
    assert.equal(hoja.solapas[0].freezeCols, 2);
    assert.equal(hoja.solapas[1].nombre, 'Febrero');
    assert.deepEqual(hoja.columnas.map(c => c.nombre), ['Concepto'], 'la primera solapa puebla los campos clasicos');
    assert.deepEqual(hoja.filas, [['A', 1]]);

    svc.updateHoja(id, {
      solapas: [
        { nombre: 'Enero', columnas: [{ key: 'c1', nombre: 'Concepto', tipo: 'text' }], filas: [['A', 1], ['C', 3]], estilos: {} },
        { nombre: 'Marzo', columnas: [{ key: 'c1', nombre: 'Concepto', tipo: 'text' }], filas: [['D', 4]], estilos: {} },
        { nombre: 'Abril', columnas: [{ key: 'c1', nombre: 'Concepto', tipo: 'text' }], filas: [], estilos: {} },
      ],
    });
    hoja = svc.getHoja(id);
    assert.equal(hoja.solapas.length, 3);
    assert.equal(hoja.solapas[1].nombre, 'Marzo');
    assert.deepEqual(hoja.filas, [['A', 1], ['C', 3]]);

    const buf = writeXlsxBuffer([['X'], ['1']], { sheetName: 'Parseada' });
    const parsed = svc.parseXlsxSolapas({ buffer: buf });
    assert.equal(parsed.solapas.length, 1);
    assert.equal(parsed.solapas[0].nombre, 'Parseada');
    assert.equal(svc.listHojas({}).length, 1, 'parsear no crea registros');
  });
});
