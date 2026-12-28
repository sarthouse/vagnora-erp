import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { normalizarDiasPreset } from '../src/core/analyticsSeries.js';
import { getWooAnalytics, getWooCurvaAsistente, wooProductoRepo } from '../src/modules/woocommerce/services/wooService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const wooPedidoRepo = new BaseRepository({ model: MODELS.woo_pedidos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });

test('WooCommerce: Top con categoría Woo y filtros q/categoría; preset 180', async () => {
  await withIsolatedDb(() => {
    const pltId = plantillaRepo.create({ nombre: 'Zapatilla Runner', codigo: 'ZR' });
    const prodId = productoRepo.create({ plantilla_id: pltId, sku: 'ZR-38', nombre: 'Runner - 38' });
    wooProductoRepo.create({
      tienda_id: 1,
      woo_id: 500,
      woo_parent_id: 0,
      tipo: 'variable',
      sku: 'ZR',
      name: 'Zapatilla Runner',
      raw_json: JSON.stringify({ categories: [{ name: 'Calzado' }, { name: 'Running' }] }),
    });
    const pedido = (wooId, fecha, qty, sku = 'ZR-38', productId = 500) => wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: wooId,
      order_number: String(wooId),
      status: 'processing',
      date_created: fecha,
      total: 1000 * qty,
      raw_json: JSON.stringify({ line_items: [{ product_id: productId, variation_id: 501, sku, name: 'Zapatilla Runner - 38', quantity: qty, total: String(1000 * qty) }] }),
    });
    pedido(901, '2026-06-20T10:00:00', 2);
    pedido(902, '2026-05-20T10:00:00', 3);
    pedido(903, '2026-03-20T10:00:00', 5);
    pedido(904, '2026-06-25T10:00:00', 7, 'OTRO-1', 999);

    assert.equal(normalizarDiasPreset(180), 180);

    const ana = getWooAnalytics({});
    assert.deepEqual(ana.categorias_woo, ['Calzado', 'Running']);
    const topZR = ana.top_productos.find(p => p.sku === 'ZR-38');
    assert.ok(topZR);
    assert.equal(topZR.producto_id, prodId);
    assert.equal(topZR.categoria, 'Calzado / Running');
    assert.equal(topZR.cantidad, 10);

    const porCat = getWooAnalytics({ categoria: 'Running' });
    assert.equal(porCat.top_productos.length, 1);
    assert.equal(porCat.top_productos[0].sku, 'ZR-38');

    const porQ = getWooAnalytics({ q: 'zr-38' });
    assert.equal(porQ.top_productos.length, 1);

    const sinResultados = getWooAnalytics({ q: 'inexistente' });
    assert.equal(sinResultados.top_productos.length, 0);
    // Los filtros del Top no acotan los KPIs del período.
    assert.equal(sinResultados.kpis.total_pedidos, 4);
  });
});

test('WooCommerce: asistente de curva agrega ventanas 30/60/90/180 y sugiere con cobertura', async () => {
  await withIsolatedDb(() => {
    const pltId = plantillaRepo.create({ nombre: 'Zapatilla Runner', codigo: 'ZR' });
    const prodId = productoRepo.create({ plantilla_id: pltId, sku: 'ZR-38', nombre: 'Runner - 38' });
    wooProductoRepo.create({
      tienda_id: 1,
      woo_id: 500,
      woo_parent_id: 0,
      tipo: 'variable',
      sku: 'ZR',
      name: 'Zapatilla Runner',
      raw_json: JSON.stringify({ categories: [{ name: 'Calzado' }] }),
    });
    const pedido = (wooId, fecha, qty, sku = 'ZR-38', productId = 500) => wooPedidoRepo.create({
      tienda_id: 1,
      woo_id: wooId,
      order_number: String(wooId),
      status: 'processing',
      date_created: fecha,
      total: 1000 * qty,
      raw_json: JSON.stringify({ line_items: [{ product_id: productId, variation_id: 501, sku, name: 'Zapatilla Runner - 38', quantity: qty, total: String(1000 * qty) }] }),
    });
    pedido(911, '2026-06-20T10:00:00', 2); // 10 días antes del corte
    pedido(912, '2026-05-20T10:00:00', 3); // 41 días: entra en 60/90/180
    pedido(913, '2026-03-20T10:00:00', 5); // 102 días: solo 180
    pedido(914, '2026-06-25T10:00:00', 7, 'OTRO-1', 999); // sin mapear: se excluye

    const curva = getWooCurvaAsistente({ ventana_dias: 30, objetivo_dias: 45 });
    assert.equal(curva.hasta, '2026-06-25');
    assert.equal(curva.filas.length, 1);
    const fila = curva.filas[0];
    assert.equal(fila.producto_id, prodId);
    assert.equal(fila.cantidad_30, 2);
    assert.equal(fila.cantidad_60, 5);
    assert.equal(fila.cantidad_90, 5);
    assert.equal(fila.cantidad_180, 10);
    assert.equal(fila.velocidad_diaria, 0.0667);
    // ceil(2/30 * 45) - 0 = 3
    assert.equal(fila.sugerido, 3);
    assert.equal(curva.total_sugerido, 3);
    assert.equal(curva.sin_mapear_count, 1);

    const porCat = getWooCurvaAsistente({ categoria: 'Calzado', ventana_dias: 90, objetivo_dias: 45 });
    assert.equal(porCat.filas.length, 1);
    const sinCat = getWooCurvaAsistente({ categoria: 'Inexistente' });
    assert.equal(sinCat.filas.length, 0);
  });
});
