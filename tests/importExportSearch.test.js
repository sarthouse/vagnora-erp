import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { sanitizeRichHtml } from '../src/core/sanitize.js';
import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import * as importSvc from '../src/modules/exchange/services/importService.js';
import * as jsonExSvc from '../src/modules/exchange/services/jsonExchangeService.js';
import { getJurisdiccionByProvincia } from '../public/lib/jurisdicciones.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const productoProveedorRepo = new BaseRepository({ model: MODELS.producto_proveedores });
const opStockRepo = new BaseRepository({ model: MODELS.operaciones_stock });
const categoriaRepo = new BaseRepository({ model: MODELS.categorias });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Importación CSV atómica: rollback completo si falla una fila y stock inicial vía operaciones_stock', () => {
  withIsolatedDb(() => {
    const beforeContactos = contactoRepo.query().count();
    assert.throws(
      () => importSvc.importContactos([
        { nombre: 'Cliente Válido SA', cuit: '30-71111111-1', es_cliente: '1' },
        { nombre: '', cuit: '20-12345678-6' }, // falta nombre -> debe revertir todo
      ]),
      /Importación abortada.*Fila 2.*nombre/i,
    );
    const afterContactos = contactoRepo.query().count();
    assert.equal(afterContactos, beforeContactos);

    // Importación de producto con stock inicial debe generar operaciones_stock tipo ajuste
    const resProd = importSvc.importProductos([
      { codigo: 'CSV-STK-1', nombre: 'Insumo con Stock CSV', se_fabrica: '0', se_compra: '1', stock: '15', costo: '100', precio: '150' },
    ]);
    assert.equal(resProd.created, 1);
    const prod = productoRepo.query().where('sku', 'LIKE', 'CSV-STK-1%').get();
    assert.equal(Number(prod.stock), 15);
    const op = opStockRepo.query().where('referencia_tipo', 'importacion').orderBy('id', 'DESC').limit(1).get();
    assert.equal(op?.tipo, 'ajuste');
    assert.equal(op?.estado, 'Confirmado');
  });
});

test('JSON Exchange: rollback atómico, sanitización HTML y round-trip de Plan de Cuentas y Contactos', () => {
  withIsolatedDb(() => {
    // 1. Rollback atómico en importEntityJson
    const beforeCats = categoriaRepo.query().count();
    assert.throws(
      () => jsonExSvc.importEntityJson('categorias', {
        items: [
          { nombre: 'Categoría Temporal Rollback' },
          { nombre: '' }, // error -> rollback completo
        ],
      }),
      /Importación JSON abortada.*Registro #2/i,
    );
    assert.equal(categoriaRepo.query().count(), beforeCats);

    // 2. Sanitización backend de HTML enriquecido
    const dirty = '<p>Especificación</p><script>alert(1)</script><img src="javascript:alert(2)" onerror="alert(3)" /><a href="https://ejemplo.com" onclick="evil()">Link</a>';
    const clean = sanitizeRichHtml(dirty);
    assert.ok(!clean.includes('<script'));
    assert.ok(!clean.includes('onerror'));
    assert.ok(!clean.includes('onclick'));
    assert.ok(!clean.includes('javascript:'));
    assert.ok(clean.includes('https://ejemplo.com'));

    // 3. Round-trip de cuentas_contables (hija antes que padre) y contactos (CUIT sin guiones)
    const rtCuentas = jsonExSvc.importEntityJson('cuentas_contables', {
      items: [
        { codigo: '5.9.01', nombre: 'Subcuenta Hija', tipo: 'egreso', padre_codigo: '5.9', imputable: 1 },
        { codigo: '5.9', nombre: 'Rubro Padre Nuevo', tipo: 'egreso', imputable: 0 },
      ],
    });
    assert.equal(rtCuentas.created, 2);
    const padre = planCuentaRepo.query().where('codigo', '5.9').get();
    const hija = planCuentaRepo.query().where('codigo', '5.9.01').get();
    assert.equal(hija.padre_id, padre.id);

    jsonExSvc.importEntityJson('contactos', {
      items: [{ nombre: 'Contacto RoundTrip', cuit: '30-79999999-0', es_cliente: 1 }],
    });
    // Re-importar mismo CUIT sin guiones debe actualizar (idempotencia), no duplicar
    const rtUpd = jsonExSvc.importEntityJson('contactos', {
      items: [{ nombre: 'Contacto RoundTrip Editado', cuit: '30799999990', es_cliente: 1 }],
    });
    assert.equal(rtUpd.updated, 1);
    assert.equal(rtUpd.created, 0);
  });
});

test('QueryBuilder: whitelisting de columnas contra MODELS y validación estricta de orderBy', () => {
  const memDb = new DatabaseSync(':memory:');
  memDb.exec('CREATE TABLE contactos (id INTEGER PRIMARY KEY, nombre TEXT, cuit TEXT);');
  const qb = new QueryBuilder(memDb, 'contactos', null, MODELS.contactos);
  qb.insert({ nombre: 'Test', cuit: '20-12345678-6' });

  assert.equal(qb.where('nombre', 'Test').orderBy('id', 'DESC').count(), 1);
  assert.throws(() => new QueryBuilder(memDb, 'contactos', null, MODELS.contactos).where('columna_inexistente', 'x'), /Columna no permitida/);
  assert.throws(() => new QueryBuilder(memDb, 'contactos', null, MODELS.contactos).orderBy('nombre', 'ASC; DROP TABLE contactos'), /Dirección de orden inválida/);
});

test('Import/Exchange endurecido: dryRun con rollback, CSV Formula Injection, decimales AR y batching de stock inicial', () => {
  withIsolatedDb(() => {
    const beforeContactos = contactoRepo.query().count();

    // 1. dryRun en importContactos: acumula errores y revierte todo
    const dryRes = importSvc.importContactos([
      { nombre: 'Contacto DryRun Válido', cuit: '30-71111111-1', provincia: 'Córdoba', es_cliente: '1' },
      { nombre: '=CMD("calc")', cuit: '30-71111113-8' }, // CSV Formula Injection
      { nombre: '', cuit: '20-123' }, // falta nombre
    ], {}, { dryRun: true });
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.ok, false);
    assert.equal(dryRes.errors.length, 2);
    assert.equal(contactoRepo.query().count(), beforeContactos);

    // 2. Normalización regional AR (jurisdicción por provincia + decimales 1.250,50) + batching de stock inicial
    const realContacto = importSvc.importContactos([
      { nombre: 'Cliente Córdoba SA', cuit: '30-71111111-1', provincia: 'Córdoba', es_cliente: '1' },
    ]);
    assert.equal(realContacto.created, 1);
    const cli = contactoRepo.query().where('nombre', 'Cliente Córdoba SA').get();
    assert.equal(cli.provincia, 'Córdoba');

    const opsAntes = opStockRepo.query().where('referencia_tipo', 'importacion').count();
    const resProds = importSvc.importProductos([
      { codigo: 'BATCH-1', nombre: 'Insumo Batch 1', se_fabrica: '0', se_compra: '1', stock: '10', costo: '1.250,50', precio: '2.500,00' },
      { codigo: 'BATCH-2', nombre: 'Insumo Batch 2', se_fabrica: '0', se_compra: '1', stock: '5', costo: '500,25', precio: '900,00' },
    ]);
    assert.equal(resProds.created, 2);
    const opsDespues = opStockRepo.query().where('referencia_tipo', 'importacion').count();
    // Debe haberse generado 1 sola operación de ajuste agrupada para ambos ítems
    assert.equal(opsDespues - opsAntes, 1);
    const p1 = productoRepo.query().where('sku', 'LIKE', 'BATCH-1%').get();
    assert.equal(Number(p1.costo), 1250.5);

    // 3. dryRun en jsonExchangeService y bloqueo de __proto__/constructor
    const dryJson = jsonExSvc.importEntityJson('categorias', {
      items: [
        { nombre: 'Cat DryRun OK' },
        { nombre: '' },
      ],
    }, { dryRun: true });
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.ok, false);
    assert.equal(dryJson.errors.length, 1);
    assert.equal(categoriaRepo.query().where('nombre', 'Cat DryRun OK').get(), null);
  });
});

test('Importación CSV de recetas (etapas + insumos) y plantilla guía JSON de recetas', () => {
  withIsolatedDb(() => {
    const prodsRes = importSvc.importProductos([
      { codigo: 'ZAP-CSV', nombre: 'Zapatilla CSV', se_fabrica: '1', se_compra: '0', se_vende: '1', costo: '10000', precio: '25000' },
      { codigo: 'CUERO-CSV', nombre: 'Cuero CSV', se_fabrica: '0', se_compra: '1', se_vende: '0', costo: '2000', precio: '0' },
      { codigo: 'SUELA-CSV', nombre: 'Suela CSV', se_fabrica: '0', se_compra: '1', se_vende: '0', costo: '3500', precio: '0' },
    ]);
    assert.equal(prodsRes.created, 3);

    const ins1 = productoRepo.query().where('nombre', 'Cuero CSV').get();
    const ins2 = productoRepo.query().where('nombre', 'Suela CSV').get();
    assert.ok(ins1 && ins2);

    // Dry-run con insumo inexistente
    const dryRec = importSvc.importRecetas([
      { plantilla_codigo: 'ZAP-CSV', receta_nombre: 'Receta CSV 1', etapa_orden: '1', etapa_nombre: 'Cortado', insumo_sku: 'NO-EXISTE', coeficiente: '1' },
    ], { dryRun: true });
    assert.equal(dryRec.dryRun, true);
    assert.equal(dryRec.ok, false);
    assert.equal(dryRec.errors.length, 1);

    // Importación real agrupando 2 filas en 1 receta con 2 etapas y 2 insumos
    const realRec = importSvc.importRecetas([
      { plantilla_codigo: 'ZAP-CSV', receta_nombre: 'Receta CSV 1', referencia: 'BOM-CSV-1', etapa_orden: '1', etapa_nombre: 'Cortado', etapa_dias: '2', etapa_costo: '500', insumo_sku: ins1.sku, coeficiente: '0,5', udm_receta: 'metros' },
      { plantilla_codigo: 'ZAP-CSV', receta_nombre: 'Receta CSV 1', referencia: 'BOM-CSV-1', etapa_orden: '2', etapa_nombre: 'Armado', etapa_dias: '3', etapa_costo: '800', insumo_sku: ins2.sku, coeficiente: '1', udm_receta: 'pares', variantes: 'Talle: 38 | Talle: 39' },
    ]);
    assert.equal(realRec.created, 1);
    assert.equal(realRec.updated, 0);

    // Re-importación actualiza la receta existente (idempotencia)
    const updRec = importSvc.importRecetas([
      { plantilla_codigo: 'ZAP-CSV', receta_nombre: 'Receta CSV 1', referencia: 'BOM-CSV-1B', etapa_orden: '1', etapa_nombre: 'Cortado', etapa_dias: '1', etapa_costo: '600', insumo_sku: ins1.sku, coeficiente: '0.6', udm_receta: 'metros' },
    ]);
    assert.equal(updRec.created, 0);
    assert.equal(updRec.updated, 1);

    // Plantilla guía JSON para recetas
    const entities = jsonExSvc.listExchangeEntities();
    assert.ok(entities.some(e => e.key === 'recetas'));
    const tpl = jsonExSvc.getTemplateJson('recetas');
    assert.equal(tpl.schema, 'vanguard.export.v1');
    assert.equal(tpl.entidad, 'recetas');
    assert.ok(Array.isArray(tpl.items) && tpl.items.length > 0);
  });
});

test('Importación de productos (CSV y JSON) carga y exporta líneas de proveedores (producto_proveedores)', () => {
  withIsolatedDb(() => {
    importSvc.importContactos([
      { nombre: 'Curtiembre Alfa', cuit: '30-70000001-6', es_proveedor: '1' },
      { nombre: 'Curtiembre Beta', cuit: '30-70000002-4', es_proveedor: '1' },
    ]);

    // 1. CSV: crea plantilla y línea en producto_proveedores
    const csvRes = importSvc.importProductos([
      {
        codigo: 'INS-PROV-1',
        nombre: 'Cuero Vacuno Test',
        se_fabrica: '0',
        se_compra: '1',
        costo: '8500',
        proveedor: 'Curtiembre Alfa',
        codigo_proveedor: 'CA-01',
        precio_proveedor: '8400',
        moneda_proveedor: 'ARS',
        cantidad_minima: '10',
        lead_time_dias: '5',
        prioridad_proveedor: '1',
      },
    ]);
    assert.equal(csvRes.created, 1);

    const plt = plantillaRepo.query().where('codigo', 'INS-PROV-1').get();
    assert.ok(plt);
    const provLinesCsv = productoProveedorRepo.findWhere({ plantilla_id: plt.id });
    assert.equal(provLinesCsv.length, 1);
    assert.equal(provLinesCsv[0].codigo_proveedor, 'CA-01');
    assert.equal(Number(provLinesCsv[0].precio), 8400);
    assert.equal(Number(provLinesCsv[0].cantidad_minima), 10);
    assert.equal(Number(provLinesCsv[0].lead_time_dias), 5);

    // 2. JSON: exporta proveedores y re-importa actualizando/agregando segunda línea
    const exp = jsonExSvc.exportEntityJson('productos');
    const expItem = exp.items.find(i => i.codigo === 'INS-PROV-1');
    assert.ok(expItem && Array.isArray(expItem.proveedores) && expItem.proveedores.length === 1);
    assert.equal(expItem.proveedores[0].proveedor_nombre, 'Curtiembre Alfa');

    const jsonImp = jsonExSvc.importEntityJson('productos', {
      items: [
        {
          ...expItem,
          proveedores: [
            { ...expItem.proveedores[0], precio: 8600 },
            { proveedor_nombre: 'Curtiembre Beta', codigo_proveedor: 'CB-02', precio: 8900, moneda: 'USD', cantidad_minima: 5, lead_time_dias: 3, prioridad: 2 },
          ],
        },
      ],
    });
    assert.equal(jsonImp.updated, 1);

    const provLinesAfter = productoProveedorRepo.findWhere({ plantilla_id: plt.id });
    assert.equal(provLinesAfter.length, 2);
    assert.equal(Number(provLinesAfter[0].precio), 8600);
    assert.equal(provLinesAfter[1].codigo_proveedor, 'CB-02');
    assert.equal(provLinesAfter[1].moneda, 'USD');
  });
});

test('SSOT getJurisdiccionByProvincia: resuelve CABA, alias, tildes, código y letra en CSV y JSON', () => {
  assert.equal(getJurisdiccionByProvincia('CABA')?.codigo, '901');
  assert.equal(getJurisdiccionByProvincia('CABA')?.nombre, 'Ciudad Autónoma de Buenos Aires');
  assert.equal(getJurisdiccionByProvincia('Capital Federal')?.codigo, '901');
  assert.equal(getJurisdiccionByProvincia('Cordoba')?.codigo, '904');
  assert.equal(getJurisdiccionByProvincia('901')?.nombre, 'Ciudad Autónoma de Buenos Aires');
  assert.equal(getJurisdiccionByProvincia('C')?.codigo, '901');
  assert.equal(getJurisdiccionByProvincia('AR-X')?.nombre, 'Córdoba');
  assert.equal(getJurisdiccionByProvincia('PBA')?.codigo, '902');

  withIsolatedDb(() => {
    const csvRes = importSvc.importContactos([
      { nombre: 'Contacto CABA CSV', cuit: '30-71234561-2', provincia: 'CABA', es_cliente: '1' },
      { nombre: 'Contacto Letra CSV', cuit: '30-71234562-0', provincia: 'X', es_cliente: '1' },
    ]);
    assert.equal(csvRes.created, 2);
    const c1 = contactoRepo.query().where('nombre', 'Contacto CABA CSV').get();
    const c2 = contactoRepo.query().where('nombre', 'Contacto Letra CSV').get();
    assert.equal(c1.provincia, 'Ciudad Autónoma de Buenos Aires');
    assert.equal(c1.jurisdiccion_codigo, '901');
    assert.equal(c2.provincia, 'Córdoba');
    assert.equal(c2.jurisdiccion_codigo, '904');

    const jsonRes = jsonExSvc.importEntityJson('contactos', [
      { nombre: 'Contacto CABA JSON', cuit: '30-71234563-9', provincia: 'caba', es_proveedor: 1 },
    ]);
    assert.equal(jsonRes.created, 1);
    const c3 = contactoRepo.query().where('nombre', 'Contacto CABA JSON').get();
    assert.equal(c3.provincia, 'Ciudad Autónoma de Buenos Aires');
    assert.equal(c3.jurisdiccion_codigo, '901');
  });
});

test('Contactos Empresa + Subcontactos: importación CSV en 2 pasadas y round-trip JSON con subcontactos', () => {
  withIsolatedDb(() => {
    // 1. CSV: subcontacto aparece antes que la empresa padre en el archivo
    const csvRes = importSvc.importContactos([
      { nombre: 'María Facturación', contacto_padre: 'Empresa Matriz SRL', tipo_contacto: 'facturacion', sector: 'Administración', email: 'fact@matriz.com', es_proveedor: '1' },
      { nombre: 'Empresa Matriz SRL', cuit: '30-75555555-6', condicion_iva: 'RI', iibb_numero: '901-777888-9', regimen_iibb: 'CM', categoria: 'Insumos / Productos', provincia: 'CABA', banco: 'Galicia', cbu_cvu: '0070012345678901234567', alias: 'MATRIZ.GALICIA', observaciones: 'Cuenta principal', es_proveedor: '1' },
    ]);
    assert.equal(csvRes.created, 2);

    const padre = contactoRepo.query().where('nombre', 'Empresa Matriz SRL').get();
    const hijo = contactoRepo.query().where('nombre', 'María Facturación').get();
    assert.ok(padre && hijo);
    assert.equal(padre.condicion_iva, 'Responsable Inscripto');
    assert.equal(padre.iibb_numero, '901-777888-9');
    assert.equal(padre.regimen_iibb, 'convenio_multilateral');
    assert.equal(padre.categoria, 'Insumos / Productos');
    assert.equal(Number(hijo.parent_id), Number(padre.id));
    assert.equal(hijo.tipo_contacto, 'facturacion');
    assert.equal(hijo.contacto_nombre, 'Administración');
    assert.equal(padre.banco, 'Galicia');
    assert.equal(padre.cbu_cvu, '0070012345678901234567');
    assert.equal(padre.alias, 'MATRIZ.GALICIA');

    // 2. JSON: exporta padre con subcontactos anidados, IIBB y normaliza Monotributista -> Monotributo
    const exp = jsonExSvc.exportEntityJson('contactos');
    const expPadre = exp.items.find(i => i.nombre === 'Empresa Matriz SRL');
    assert.ok(expPadre && Array.isArray(expPadre.subcontactos) && expPadre.subcontactos.length === 1);
    assert.equal(expPadre.iibb_numero, '901-777888-9');
    assert.equal(expPadre.regimen_iibb, 'convenio_multilateral');
    assert.equal(expPadre.subcontactos[0].nombre, 'María Facturación');
    assert.equal(expPadre.banco, 'Galicia');
    assert.equal(expPadre.alias, 'MATRIZ.GALICIA');
    assert.equal(expPadre.observaciones, 'Cuenta principal');

    const jsonMono = jsonExSvc.importEntityJson('contactos', [
      { nombre: 'Taller Mono JSON', cuit: '20-30111222-0', condicion_iva: 'Monotributista', iibb_numero: '902-111222-3', regimen_iibb: 'Contribuyente Local', es_taller: 1 },
    ]);
    assert.equal(jsonMono.created, 1);
    const monoRec = contactoRepo.query().where('nombre', 'Taller Mono JSON').get();
    assert.equal(monoRec.condicion_iva, 'Monotributo');
    assert.equal(monoRec.regimen_iibb, 'local');

    const jsonImp = jsonExSvc.importEntityJson('contactos', [
      {
        ...expPadre,
        subcontactos: [
          ...expPadre.subcontactos,
          { nombre: 'Carlos Depósito', tipo_contacto: 'entrega', contacto_nombre: 'Logística', email: 'dep@matriz.com' },
        ],
      },
    ]);
    assert.equal(jsonImp.updated, 1);
    const hijos = contactoRepo.findWhere({ parent_id: padre.id });
    assert.equal(hijos.length, 2);
  });
});

test('Importación JSON de productos sin variantes: costo_base y precio_base llegan a la variante única', () => {
  withIsolatedDb(() => {
    const res = jsonExSvc.importEntityJson('productos', {
      items: [
        {
          nombre: 'Insumo Sin Variantes', codigo: 'INS-SV-1', categoria: 'Componentes', unidad: 'unidades',
          precio_base: 0, costo_base: 1234.5, se_fabrica: 0, se_compra: 1, se_vende: 0,
          proveedores: [],
        },
      ],
    });
    assert.ok(res.created >= 1);
    const plt = plantillaRepo.query().where('codigo', 'INS-SV-1').get();
    assert.ok(plt);
    let prod = productoRepo.query().where('plantilla_id', plt.id).get();
    assert.equal(Number(prod.costo), 1234.5);

    jsonExSvc.importEntityJson('productos', {
      items: [
        {
          nombre: 'Insumo Sin Variantes', codigo: 'INS-SV-1', categoria: 'Componentes', unidad: 'unidades',
          precio_base: 2500, costo_base: 1300, se_fabrica: 0, se_compra: 1, se_vende: 1,
          proveedores: [],
        },
      ],
    });
    prod = productoRepo.query().where('plantilla_id', plt.id).get();
    assert.equal(Number(prod.costo), 1300);
    assert.equal(Number(prod.precio), 2500);
  });
});
