import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { PARAMETROS_COSTO_CANAL } from '../public/lib/ssotConstants.js';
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

test('Costos consolidados: filtro por plantilla y ajuste propio por producto sobre el default del canal', async () => {
  await withIsolatedDb(async () => {
    const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
    const productoRepo = new BaseRepository({ model: MODELS.productos });
    const pltA = plantillaRepo.create({ nombre: 'Plantilla A', se_vende: 1, se_compra: 0, se_fabrica: 0 });
    const pltB = plantillaRepo.create({ nombre: 'Plantilla B', se_vende: 1, se_compra: 0, se_fabrica: 0 });
    const prodA = productoRepo.create({ nombre: 'Variante A', sku: 'A-1', plantilla_id: pltA, costo: 10000, precio: 12100, activo: 1 });
    productoRepo.create({ nombre: 'Variante B', sku: 'B-1', plantilla_id: pltB, costo: 5000, precio: 12100, activo: 1 });

    const svc = new CostoConsolidadoService();
    const filtrado = svc.calcularConsolidado({ canal: 'web', cuotas: 6, plantilla_id: pltA });
    assert.equal(filtrado.filas.length, 1);
    assert.equal(filtrado.filas[0].sku, 'A-1');
    const margenBase = filtrado.filas[0].margen;

    const cfgProd = svc.getConfigProducto(prodA, 'web');
    assert.equal(cfgProd.ajuste, null);
    assert.equal(cfgProd.efectiva.envio_fijo, cfgProd.defecto.envio_fijo);

    svc.saveConfigProducto(prodA, { canal: 'web', envio_fijo: 1000 });
    const cfgTrasAjuste = svc.getConfigProducto(prodA, 'web');
    assert.equal(Number(cfgTrasAjuste.ajuste.envio_fijo), 1000);
    assert.equal(Number(cfgTrasAjuste.efectiva.envio_fijo), 1000);

    const conAjuste = svc.calcularConsolidado({ canal: 'web', cuotas: 6, plantilla_id: pltA });
    assert.equal(conAjuste.filas.length, 1);
    assert.equal(conAjuste.filas[0].envio, 1210);
    assert.equal(conAjuste.filas[0].margen, Number((margenBase - 1210).toFixed(2)));

    svc.saveConfigProducto(prodA, { canal: 'web', envio_fijo: null });
    const limpio = svc.calcularConsolidado({ canal: 'web', cuotas: 6, plantilla_id: pltA });
    assert.equal(limpio.filas[0].margen, margenBase);
  });
});

test('Parámetros de costo: la lista única de definiciones alimenta los defaults de cada canal', async () => {
  await withIsolatedDb(async () => {
    const svc = new CostoConsolidadoService();
    for (const cfg of svc.listConfig()) {
      for (const def of PARAMETROS_COSTO_CANAL) {
        const esperado = def.mapaCuotas
          ? JSON.stringify(def.porDefecto[cfg.canal] || {})
          : def.porDefecto[cfg.canal];
        assert.equal(cfg[def.key], esperado, `${cfg.canal}.${def.key}`);
      }
    }
  });
});

test('Costos consolidados: umbrales de margen por canal configurables con validación', async () => {
  await withIsolatedDb(async () => {
    const svc = new CostoConsolidadoService();
    const inicial = svc.listConfig().find(c => c.canal === 'web');
    assert.equal(Number(inicial.margen_verde_min_pct), 20);
    assert.equal(Number(inicial.margen_amarillo_min_pct), 10);

    const guardada = svc.saveConfig('web', { margen_verde_min_pct: 30, margen_amarillo_min_pct: 15 });
    assert.equal(Number(guardada.margen_verde_min_pct), 30);
    assert.equal(Number(guardada.margen_amarillo_min_pct), 15);
    assert.equal(Number(svc.listConfig().find(c => c.canal === 'web').margen_verde_min_pct), 30);
    assert.equal(Number(svc.listConfig().find(c => c.canal === 'mercadolibre').margen_verde_min_pct), 20);

    assert.throws(
      () => svc.saveConfig('web', { margen_verde_min_pct: 5, margen_amarillo_min_pct: 15 }),
      /mayor o igual/,
    );

    const data = svc.calcularConsolidado({ canal: 'web', cuotas: 6 });
    assert.equal(Number(data.config.margen_verde_min_pct), 30);
    assert.equal(Number(data.config.margen_amarillo_min_pct), 15);
  });
});

test('Costos consolidados: el descuento reduce el precio cobrado y las deducciones se calculan sobre el neto', async () => {
  await withIsolatedDb(async () => {
    prodSvc.createPlantilla({
      nombre: 'Prod Descuento', tipo: 'almacenable', udm: 'unidades', costo: 1000, precio: 5000, alicuota_iva: 21,
    });
    const svc = new CostoConsolidadoService();
    const sinDesc = svc.calcularConsolidado({ canal: 'web', cuotas: 6 }).filas[0];
    const conDesc = svc.calcularConsolidado({ canal: 'web', cuotas: 6, descuento_pct: 10 }).filas[0];
    assert.equal(conDesc.precio_lista, 5000);
    assert.equal(conDesc.precio, 4500);
    assert.equal(conDesc.descuento_pct, 10);
    assert.equal(conDesc.iibb, 135);
    assert.equal(conDesc.comision, round2esperado(sinDesc.comision * 0.9));
    assert.equal(conDesc.financiacion, round2esperado(sinDesc.financiacion * 0.9));
    assert.equal(conDesc.adquisicion, round2esperado(sinDesc.adquisicion * 0.9));
    assert.equal(conDesc.costo_civa, sinDesc.costo_civa);
    assert.ok(conDesc.margen < sinDesc.margen);
    function round2esperado(n) { return Number(Number(n).toFixed(2)); }
  });
});

test('Costos consolidados: como monotributista no hay gross-up de IVA en costo ni en deducciones', async () => {
  await withIsolatedDb(async () => {
    const { updateEmpresaConfig } = await import('../src/modules/base/services/configService.js');
    prodSvc.createPlantilla({
      nombre: 'Prod Monotributo', tipo: 'almacenable', udm: 'unidades', costo: 1000, precio: 5000, alicuota_iva: 21,
    });
    const svc = new CostoConsolidadoService();
    const normal = svc.calcularConsolidado({ canal: 'web', cuotas: 6 });
    assert.equal(normal.monotributo, false);
    assert.equal(normal.filas[0].costo_civa, 1210);

    updateEmpresaConfig({ condicion_iva: 'Monotributo' });
    const mono = svc.calcularConsolidado({ canal: 'web', cuotas: 6 });
    assert.equal(mono.monotributo, true);
    const f = mono.filas[0];
    assert.equal(f.costo_civa, 1000);
    assert.equal(f.comision, 289.5); // 5000 * 5.79% sin gross-up
    assert.equal(f.financiacion, 515); // 5000 * 10.3% sin gross-up
    assert.equal(f.margen, round2mono(f.precio - f.iibb - f.comision - f.financiacion - f.adquisicion - f.envio - f.gestion - f.costo_civa));
    function round2mono(n) { return Number(Number(n).toFixed(2)); }
  });
});

test('Hojas: exportXlsx multi-solapa con formulas cacheadas y round-trip por parseXlsxSolapas', async () => {
  await withIsolatedDb(async () => {
    const svc = new ProyectoHojaService();
    const id = svc.createHoja({
      nombre: 'Libro exportable',
      solapas: [
        {
          nombre: 'Enero/2026',
          columnas: [
            { key: 'c1', nombre: 'Concepto', tipo: 'text' },
            { key: 'c2', nombre: 'Importe', tipo: 'currency' },
          ],
          filas: [['Cuero', 1000], ['Suelas', '=SUMA(B2:B2)']],
          estilos: { A2: { bold: true } },
          freezeRows: 1,
          freezeCols: 1,
        },
        {
          nombre: 'Febrero',
          columnas: [{ key: 'c1', nombre: 'Concepto', tipo: 'text' }],
          filas: [['Gastos', 500]],
          estilos: {},
        },
      ],
    });

    const out = svc.exportXlsx(id, null, { 0: { B2: 1000 } });
    assert.ok(out.buffer.length > 300);
    assert.equal(out.filename, 'Libro_exportable.xlsx');

    const xmlTxt = out.buffer.toString('utf8');
    assert.ok(xmlTxt.includes('<f>SUM(B3:B3)</f><v>1000</v>'));
    assert.ok(xmlTxt.includes('<calcPr fullCalcOnLoad="1"/>'));

    const parsed = svc.parseXlsxSolapas({ buffer: out.buffer });
    assert.equal(parsed.solapas.length, 2);
    assert.equal(parsed.solapas[0].columnas[0].nombre, 'Concepto');
    assert.equal(parsed.solapas[0].columnas[1].nombre, 'Importe');
    assert.deepEqual(parsed.solapas[0].filas[0], ['Cuero', 1000]);
    assert.equal(parsed.solapas[1].filas[0][0], 'Gastos');

    // Aislamiento por empresa: otra empresa no puede exportar la hoja.
    assert.equal(svc.exportXlsx(id, 999999, null), null);
  });
});
