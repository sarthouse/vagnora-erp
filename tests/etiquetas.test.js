import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import { LENGUAJES_IMPRESION, TIPOS_PRODUCTO, ESTADOS_OP_STOCK, TIPOS_OPERACION_STOCK } from '../src/core/stateMachine.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as labelSvc from '../src/modules/etiquetas/services/labelService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const loteRepo = new BaseRepository({ model: MODELS.lotes });

async function withIsolatedDb(fn) {
  const dbName = `test_etiq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  initDb(dbName);
  try {
    return await runWithDatabase(dbName, () => fn());
  } finally {
    closeConnection(dbName);
    for (const ext of ['', '-shm', '-wal']) {
      try { fs.rmSync(`${getDbPath(dbName)}${ext}`, { force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore transient Windows lock */ }
    }
  }
}

test('Etiquetas: exportación ZPL, TSPL y PDF multi-columna compatible con btw', async () => {
  await withIsolatedDb(() => {
    const pltId = prodSvc.createPlantilla({
      nombre: 'Borcego Ruta',
      codigo: 'BOR-RUT',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'BOR-RUT-42', codigo_barras: '7790001112223' });

    const zplRes = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.ZPL,
      entidad: 'producto',
      ids: [prod.id],
      copias: 3, // 2 columnas -> 2 páginas (^XA ... ^XZ)
    });
    assert.equal(zplRes.lenguaje, LENGUAJES_IMPRESION.ZPL);
    assert.ok(zplRes.output.includes('^XA'));
    assert.ok(zplRes.output.includes('^BCN,'));
    assert.ok(zplRes.output.includes('^FDBOR-RUT-42^FS'));
    assert.equal((zplRes.output.match(/\^XA/g) || []).length, 2);

    const tsplRes = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.TSPL,
      entidad: 'producto',
      ids: [prod.id],
      copias: 2, // 2 columnas -> 1 fila (1 PRINT 1)
    });
    assert.ok(tsplRes.output.includes('SIZE 83 mm,24 mm'));
    assert.ok(tsplRes.output.includes('GAP 3 mm,0'));
    assert.ok(tsplRes.output.includes('BARCODE '));
    assert.ok(tsplRes.output.includes('"BOR-RUT-42"'));
    assert.equal((tsplRes.output.match(/PRINT 1/g) || []).length, 1);

    const pdfRes = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.PDF,
      entidad: 'producto',
      ids: [prod.id],
      copias: 2,
    });
    assert.ok(Buffer.isBuffer(pdfRes.output));
    assert.equal(pdfRes.output.subarray(0, 5).toString('ascii'), '%PDF-');
  });
});

test('Etiquetas: CRUD de plantillas con aislamiento multiempresa y resolución por lote y operacion_stock', async () => {
  await withIsolatedDb(() => {
    const emp2Id = empresaRepo.create({
      nombre: 'Sucursal Sur',
      razon_social: 'Sucursal Sur SRL',
      cuit: '30744444449',
      condicion_iva: 'responsable_inscripto',
      activa: 1,
    });

    const tpl1 = runWithEmpresa(1, () => labelSvc.saveEtiquetaPlantilla({
      nombre: 'Zebra 50x30 Emp1',
      entidad: 'lote',
      ancho_mm: 50,
      alto_mm: 30,
      columnas: 1,
      es_default: 1,
    }));
    assert.equal(tpl1.es_default, 1);

    runWithEmpresa(emp2Id, () => {
      assert.equal(labelSvc.listEtiquetaPlantillas().length, 0);
    });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Guante Cuero',
      codigo: 'GUA-01',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'GUA-01-L' });

    const loteId = loteRepo.create({
      producto_id: prod.id,
      codigo: 'LOT-2026-09',
      fecha_vencimiento: '2027-12-31',
    });

    const zplLote = labelSvc.generarEtiquetas({
      plantilla_id: tpl1.id,
      lenguaje: LENGUAJES_IMPRESION.ZPL,
      entidad: 'lote',
      ids: [loteId],
      copias: 1,
    });
    assert.ok(zplLote.output.includes('LOT-2026-09'));
    assert.ok(zplLote.output.includes('GUA-01-L'));

    const ubiId = ubicacionRepo.create({ codigo: 'DEP-ETQ', nombre: 'Depósito Etiquetas', tipo: 'interna' });
    const opId = opStockSvc.createOperacionStock({
      tipo: TIPOS_OPERACION_STOCK.RECEPCION,
      ubicacion_destino_id: ubiId,
      estado: ESTADOS_OP_STOCK.CONFIRMADO,
      lineas: [{ producto_id: prod.id, cantidad: 3, lote: 'LOT-OP-1' }],
    });

    const tsplOp = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.TSPL,
      entidad: 'operacion_stock',
      ids: [opId],
    });
    assert.ok(tsplOp.output.includes('LOT-OP-1'));
    assert.equal((tsplOp.output.match(/PRINT 1/g) || []).length, 2); // 3 copias en 2 columnas = 2 filas
  });
});

test('Etiquetas Fase 6: presets con/sin precio, lista_precio_id, ubicacion y stock_quant', async () => {
  await withIsolatedDb(async () => {
    const presets = labelSvc.getPresetLabelTemplates();
    assert.ok(presets.some((p) => p.key === 'gondola_con_precio'));
    assert.ok(presets.some((p) => p.key === 'producto_sin_precio'));

    const pltId = prodSvc.createPlantilla({
      nombre: 'Casco Integral',
      codigo: 'CAS-01',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'CAS-01', codigo_barras: '7790000001237', precio: 100000 });

    const listaRepo = new BaseRepository({ model: MODELS.listas_precios });
    const listaItemRepo = new BaseRepository({ model: MODELS.lista_precio_items });
    const listaId = listaRepo.create({ nombre: 'Mayorista', activa: 1 });
    listaItemRepo.create({ lista_precio_id: listaId, producto_id: prod.id, precio_fijo: 85000 });

    const gondolaTpl = presets.find((p) => p.key === 'gondola_con_precio');
    const zplPrecio = labelSvc.generarEtiquetas({
      plantilla: gondolaTpl,
      lenguaje: LENGUAJES_IMPRESION.ZPL,
      entidad: 'producto',
      ids: [prod.id],
      lista_precio_id: listaId,
    });
    assert.equal(zplPrecio.items[0].precio, 85000);
    assert.ok(zplPrecio.output.includes('85.000,00'));

    const ubiId = ubicacionRepo.create({ codigo: 'PAS-A-E1', nombre: 'Pasillo A Estante 1', tipo: 'interna' });
    const zplUbi = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.ZPL,
      entidad: 'ubicacion',
      ids: [ubiId],
    });
    assert.ok(zplUbi.output.includes('PAS-A-E1'));
  });
});

test('Etiquetas: guardar plantilla valida tipos y campos de elementos', async () => {
  await withIsolatedDb(async () => {
    assert.throws(
      () => labelSvc.saveEtiquetaPlantilla({
        nombre: 'Mala campo',
        entidad: 'producto',
        elementos: [{ type: 'barcode', field: 'campo_inexistente', x: 0, y: 10 }],
      }),
      /no existe para producto/,
    );
    assert.throws(
      () => labelSvc.saveEtiquetaPlantilla({
        nombre: 'Malo tipo',
        entidad: 'producto',
        elementos: [{ type: 'imagen', field: 'sku', x: 0, y: 10 }],
      }),
      /no soportado/,
    );
    assert.throws(
      () => labelSvc.saveEtiquetaPlantilla({
        nombre: 'Malo barcode',
        entidad: 'producto',
        elementos: [{ type: 'barcode', x: 0, y: 10 }],
      }),
      /necesita un campo/,
    );
    const ok = labelSvc.saveEtiquetaPlantilla({
      nombre: 'Buena',
      entidad: 'stock_quant',
      elementos: [
        { type: 'text', field: 'modelo', x: 0, y: 6 },
        { type: 'text', field: 'fijo', text: 'LOTE:', x: 0, y: 40 },
        { type: 'barcode', field: 'lote', x: 0, y: 60 },
        { type: 'text', field: 'fecha_vencimiento', x: 0, y: 100 },
      ],
    });
    assert.ok(ok.id);
  });
});

test('Etiquetas: copias_segun_stock usa el disponible real (producto y quant)', async () => {
  await withIsolatedDb(async () => {
    const pltId = prodSvc.createPlantilla({
      nombre: 'Borcego Stock',
      codigo: 'BOR-STK',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const dep = ubicacionRepo.query().where('tipo', 'interna').get();
    assert.ok(dep?.id);

    opStockSvc.createOperacionStock({
      tipo: TIPOS_OPERACION_STOCK.RECEPCION,
      estado: ESTADOS_OP_STOCK.CONFIRMADO,
      ubicacion_destino_id: dep.id,
      fecha: '2026-11-20',
      lineas: [{ producto_id: prod.id, cantidad: 4, lote: 'L-STK-1', fecha_vencimiento: '2028-01-01' }],
    });

    const porProducto = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.PDF,
      entidad: 'producto',
      ids: [prod.id],
      copias: 1,
      copias_segun_stock: true,
    });
    assert.equal(porProducto.items[0].copias, 4);

    const quant = new BaseRepository({ model: MODELS.stock_quants }).query()
      .where('producto_id', prod.id)
      .where('lote', 'L-STK-1')
      .get();
    assert.ok(quant);
    const porQuant = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.PDF,
      entidad: 'stock_quant',
      ids: [quant.id],
      copias: 1,
      copias_segun_stock: true,
    });
    assert.equal(porQuant.items[0].copias, 4);

    // Con modo manual las copias se respetan como siempre.
    const manual = labelSvc.generarEtiquetas({
      lenguaje: LENGUAJES_IMPRESION.PDF,
      entidad: 'producto',
      ids: [prod.id],
      copias: 2,
    });
    assert.equal(manual.items[0].copias, 2);
  });
});
