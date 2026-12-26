import test from 'node:test';
import assert from 'node:assert/strict';

import { db } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { columnasDeTabla } from '../src/db/dialect.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import { backfillVinculosProductoTienda, retirarEscalaresMapeoTienda } from '../src/db/migrations.js';
import { vincularPublicacionMeli } from '../src/modules/mercadolibre/services/meliService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const wooConfigRepo = new BaseRepository({ model: MODELS.woo_config });
const meliConfigRepo = new BaseRepository({ model: MODELS.meli_config });
const wooProductoRepo = new BaseRepository({ model: MODELS.woo_productos });
const meliPubRepo = new BaseRepository({ model: MODELS.meli_publicaciones });
const vinculoRepo = new BaseRepository({ model: MODELS.vinculos_producto_tienda });

test('Mapeo pasos 1 y 3: backfill desde escalares legacy, retiro de columnas e idempotencia', async () => {
  await withIsolatedDb(() => {
    const wooCfgId = wooConfigRepo.create({
      nombre_tienda: 'Tienda Principal',
      es_default: 1,
      store_url: 'https://tienda.ejemplo.com',
      activo: 1,
    });
    const meliCfgId = meliConfigRepo.create({
      nombre_tienda: 'Cuenta Principal',
      es_default: 1,
      activo: 1,
    });

    // Producto con escalares legacy: se recrean las columnas viejas a mano
    // (el modelo ya no las declara) para probar backfill + retiro del paso 3.
    const plt1 = prodSvc.createPlantilla({ nombre: 'Zapato' });
    const p1 = productoRepo.create({ plantilla_id: plt1, nombre: 'Zapato 42' });
    db.exec('ALTER TABLE productos ADD COLUMN woo_id INTEGER');
    db.exec('ALTER TABLE productos ADD COLUMN meli_variation_id INTEGER');
    db.exec('ALTER TABLE producto_plantillas ADD COLUMN woo_id INTEGER');
    db.exec("ALTER TABLE producto_plantillas ADD COLUMN meli_item_id TEXT DEFAULT ''");
    new QueryBuilder(db, 'producto_plantillas').where('id', plt1).update({ woo_id: 555, meli_item_id: 'MLA555' });
    new QueryBuilder(db, 'productos').where('id', p1).update({ woo_id: 777, meli_variation_id: 55 });

    // Producto sin escalares, vinculado solo vía espejo Woo de otra tienda
    const plt2 = prodSvc.createPlantilla({ nombre: 'Botín' });
    const p2 = productoRepo.create({ plantilla_id: plt2, nombre: 'Botín 40' });
    wooProductoRepo.create({ tienda_id: 9, woo_id: 888, producto_id: p2, tipo: 'simple' });

    // Producto vinculado solo vía espejo MeLi
    const plt3 = prodSvc.createPlantilla({ nombre: 'Sandalia' });
    const p3 = productoRepo.create({ plantilla_id: plt3, nombre: 'Sandalia 38' });
    meliPubRepo.create({ tienda_id: 3, meli_item_id: 'MLA999', meli_variation_id: 7, producto_id: p3 });

    // Producto sin ningún vínculo: no debe generar filas
    const plt4 = prodSvc.createPlantilla({ nombre: 'Ojota' });
    const p4 = productoRepo.create({ plantilla_id: plt4, nombre: 'Ojota 41' });

    const created = backfillVinculosProductoTienda(db);
    // Al menos: p1 woo + p1 meli + espejo woo p2 + espejo meli p3 (el producto
    // base que crea createPlantilla para plt1 suma sus vínculos por fan-out).
    assert.ok(created >= 4, `se esperaban al menos 4 vínculos, se crearon ${created}`);

    const all = vinculoRepo.query().all();
    assert.equal(all.length, created);

    const byProducto = (pid) => all.filter((v) => Number(v.producto_id) === Number(pid));

    const vP1Woo = byProducto(p1).find((v) => v.canal === 'woo');
    assert.ok(vP1Woo, 'falta vínculo Woo del producto con escalar');
    assert.equal(Number(vP1Woo.tienda_id), Number(wooCfgId));
    assert.equal(String(vP1Woo.item_id), '777');

    const vP1Meli = byProducto(p1).find((v) => v.canal === 'meli');
    assert.ok(vP1Meli, 'falta vínculo MeLi (ítem de plantilla + variación del producto)');
    assert.equal(Number(vP1Meli.tienda_id), Number(meliCfgId));
    assert.equal(vP1Meli.item_id, 'MLA555');
    assert.equal(Number(vP1Meli.variation_id), 55);

    const vP2 = byProducto(p2);
    assert.equal(vP2.length, 1);
    assert.equal(Number(vP2[0].tienda_id), 9);
    assert.equal(String(vP2[0].item_id), '888');

    const vP3 = byProducto(p3);
    assert.equal(vP3.length, 1);
    assert.equal(vP3[0].canal, 'meli');
    assert.equal(vP3[0].item_id, 'MLA999');
    assert.equal(Number(vP3[0].variation_id), 7);

    assert.equal(byProducto(p4).length, 0);

    // Paso 3: con los vínculos ya poblados, las columnas escalares se retiran
    assert.equal(retirarEscalaresMapeoTienda(db), 4);
    const colsProd = columnasDeTabla(db, 'productos');
    const colsPlt = columnasDeTabla(db, 'producto_plantillas');
    assert.equal(colsProd.has('woo_id'), false);
    assert.equal(colsProd.has('meli_variation_id'), false);
    assert.equal(colsPlt.has('woo_id'), false);
    assert.equal(colsPlt.has('meli_item_id'), false);
    assert.equal(retirarEscalaresMapeoTienda(db), 0, 'el retiro es idempotente');

    // Idempotencia: una segunda corrida de backfill no crea duplicados
    assert.equal(backfillVinculosProductoTienda(db), 0);
    assert.equal(vinculoRepo.query().all().length, created);

    // Unicidad (empresa, canal, tienda, producto)
    assert.throws(() => vinculoRepo.create({
      canal: 'woo',
      tienda_id: wooCfgId,
      producto_id: p1,
      item_id: 'OTRO',
      variation_id: 0,
    }), /UNIQUE/);
  });
});

test('Mapeo paso 2: el mismo producto resuelve a publicaciones distintas por tienda y canal', async () => {
  await withIsolatedDb(() => {
    const plt = prodSvc.createPlantilla({ nombre: 'Zapatilla' });
    const p1 = productoRepo.create({ plantilla_id: plt, nombre: 'Zapatilla 42', sku: 'ZAP-42' });

    // Dos tiendas Woo con publicaciones distintas para el mismo producto
    prodSvc.upsertVinculoProductoTienda({ canal: 'woo', tienda_id: 10, producto_id: p1, item_id: 111 });
    prodSvc.upsertVinculoProductoTienda({ canal: 'woo', tienda_id: 20, producto_id: p1, item_id: 222 });
    // Y una MeLi con variación
    prodSvc.upsertVinculoProductoTienda({ canal: 'meli', tienda_id: 30, producto_id: p1, item_id: 'MLA777', variation_id: 55 });

    assert.equal(String(prodSvc.resolverVinculoPorItem({ canal: 'woo', tienda_id: 10, item_id: 111 }).producto_id), String(p1));
    assert.equal(String(prodSvc.resolverVinculoPorItem({ canal: 'woo', tienda_id: 20, item_id: 222 }).producto_id), String(p1));
    assert.equal(prodSvc.resolverVinculoPorItem({ canal: 'woo', tienda_id: 10, item_id: 222 }), null);
    assert.equal(String(prodSvc.resolverVinculoPorProducto({ canal: 'woo', tienda_id: 20, producto_id: p1 }).item_id), '222');
    const meliVinc = prodSvc.resolverVinculoPorItem({ canal: 'meli', tienda_id: 30, item_id: 'MLA777', variation_id: 55 });
    assert.equal(String(meliVinc.producto_id), String(p1));
    assert.equal(Number(meliVinc.variation_id), 55);

    // Re-upsert en la misma tienda actualiza el ítem sin duplicar
    prodSvc.upsertVinculoProductoTienda({ canal: 'woo', tienda_id: 10, producto_id: p1, item_id: 113 });
    assert.equal(vinculoRepo.query().where('canal', 'woo').where('tienda_id', 10).all().length, 1);
    assert.equal(String(prodSvc.resolverVinculoPorProducto({ canal: 'woo', tienda_id: 10, producto_id: p1 }).item_id), '113');
    assert.equal(prodSvc.resolverVinculoPorItem({ canal: 'woo', tienda_id: 10, item_id: 111 }), null);
  });
});

test('Mapeo paso 2: vincular una publicación MeLi crea/actualiza su vínculo por tienda', async () => {
  await withIsolatedDb(() => {
    const plt = prodSvc.createPlantilla({ nombre: 'Botín' });
    const p1 = productoRepo.create({ plantilla_id: plt, nombre: 'Botín 40', sku: 'BOT-40' });
    const pubId = meliPubRepo.create({
      tienda_id: 4, meli_item_id: 'MLA444', meli_variation_id: 9, titulo: 'Botín', precio: 100, available_quantity: 3,
    });

    vincularPublicacionMeli(pubId, p1);

    const vinc = prodSvc.resolverVinculoPorProducto({ canal: 'meli', tienda_id: 4, producto_id: p1 });
    assert.ok(vinc, 'vincular la publicación debió crear el vínculo');
    assert.equal(vinc.item_id, 'MLA444');
    assert.equal(Number(vinc.variation_id), 9);
    assert.equal(String(prodSvc.resolverVinculoPorItem({ canal: 'meli', tienda_id: 4, item_id: 'MLA444', variation_id: 9 }).producto_id), String(p1));
  });
});
