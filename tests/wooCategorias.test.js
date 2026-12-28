import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import {
  getWooAnalytics,
  getWooCurvaAsistente,
  wooProductoRepo,
  wooCategoriaRepo,
  listWooCategorias,
  mapearWooCategoria,
  listWooProductos,
  importarProductoDesdeWoo,
} from '../src/modules/woocommerce/services/wooService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const wooPedidoRepo = new BaseRepository({ model: MODELS.woo_pedidos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const categoriaErpRepo = new BaseRepository({ model: MODELS.categorias });

test('WooCommerce categorías: mapeo ERP alimenta analítica, asistente, listado e importación', async () => {
  await withIsolatedDb(() => {
    const erpCatId = categoriaErpRepo.create({ nombre: 'Calzado' });
    const otraCatId = categoriaErpRepo.create({ nombre: 'Indumentaria' });

    const padreWoo = wooCategoriaRepo.create({ tienda_id: 1, woo_id: 70, nombre: 'General', slug: 'general', padre_woo_id: 0, cuenta_productos: 3 });
    const catWooId = wooCategoriaRepo.create({ tienda_id: 1, woo_id: 77, nombre: 'Calzado Woo', slug: 'calzado-woo', padre_woo_id: 70, cuenta_productos: 2 });

    // Sin mapeo ERP todavía: el listado muestra padre pero no nombre ERP.
    let listadas = listWooCategorias({ tienda_id: 1 });
    const fila77 = listadas.find(c => Number(c.woo_id) === 77);
    assert.equal(fila77.padre_nombre, 'General');
    assert.ok(!fila77.erp_categoria_nombre);

    mapearWooCategoria(catWooId, erpCatId);
    assert.throws(() => mapearWooCategoria(catWooId, 999999), /inexistente/);

    listadas = listWooCategorias({ tienda_id: 1 });
    assert.equal(listadas.find(c => Number(c.woo_id) === 77).erp_categoria_nombre, 'Calzado');

    const pltId = plantillaRepo.create({ nombre: 'Zapatilla Runner', codigo: 'ZR' });
    productoRepo.create({ plantilla_id: pltId, sku: 'ZR-38', nombre: 'Runner - 38' });
    wooProductoRepo.create({
      tienda_id: 1,
      woo_id: 500,
      woo_parent_id: 0,
      tipo: 'variable',
      sku: 'ZR',
      name: 'Zapatilla Runner',
      categorias_json: JSON.stringify([{ woo_id: 77, nombre: 'Calzado Woo', slug: 'calzado-woo' }]),
      raw_json: JSON.stringify({ categories: [{ id: 77, name: 'Calzado Woo', slug: 'calzado-woo' }] }),
    });
    wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: 920,
      order_number: '920',
      status: 'processing',
      date_created: '2026-06-20T10:00:00',
      total: 2000,
      raw_json: JSON.stringify({ line_items: [{ product_id: 500, variation_id: 501, sku: 'ZR-38', name: 'Zapatilla Runner - 38', quantity: 2, total: '2000' }] }),
    });

    // Listado de productos: categorías normalizadas parseadas, sin raw_json.
    const prods = listWooProductos();
    const prod500 = prods.find(p => Number(p.woo_id) === 500);
    assert.deepEqual(prod500.categorias, [{ woo_id: 77, nombre: 'Calzado Woo', slug: 'calzado-woo' }]);
    assert.ok(!('raw_json' in prod500));

    // Analítica: filtro por categoría ERP mapeada + disponibles.
    const ana = getWooAnalytics({ categoria_erp_id: erpCatId });
    assert.equal(ana.top_productos.length, 1);
    assert.equal(ana.top_productos[0].categoria_erp, 'Calzado');
    assert.deepEqual(ana.categorias_erp_disponibles, [{ id: erpCatId, nombre: 'Calzado' }]);
    const anaOtra = getWooAnalytics({ categoria_erp_id: otraCatId });
    assert.equal(anaOtra.top_productos.length, 0);

    // Asistente de curva: mismo filtro.
    const curva = getWooCurvaAsistente({ categoria_erp_id: erpCatId });
    assert.equal(curva.filas.length, 1);
    assert.equal(curva.filas[0].categoria_erp, 'Calzado');
    assert.equal(getWooCurvaAsistente({ categoria_erp_id: otraCatId }).filas.length, 0);

    // Importar al ERP: la plantilla nace con la categoría ERP mapeada.
    const mirrorImp = wooProductoRepo.create({
      tienda_id: 1,
      woo_id: 600,
      woo_parent_id: 0,
      tipo: 'simple',
      sku: 'IMP-1',
      name: 'Imp Uno',
      regular_price: 1000,
      raw_json: JSON.stringify({ name: 'Imp Uno', sku: 'IMP-1', regular_price: '1000', categories: [{ id: 77, name: 'Calzado Woo', slug: 'calzado-woo' }] }),
    });
    const res = importarProductoDesdeWoo(mirrorImp);
    assert.ok(res.plantilla_id);
    assert.equal(plantillaRepo.findById(res.plantilla_id).categoria_id, erpCatId);
  });
});
