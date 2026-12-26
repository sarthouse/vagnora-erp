import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import {
  crearVentasHistoricasWoo,
  procesarPedidoWoo,
  getWooConfig,
  listWooPedidos,
} from '../src/modules/woocommerce/services/wooService.js';
import { crearVentasHistoricasMeli, listMeliOrdenes } from '../src/modules/mercadolibre/services/meliService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';

/**
 * Bulk de pedidos históricos (pre-merge): crea las ventas de espejos Woo
 * sin venta_id en estado facturable, forzando el corte histórico, con
 * reporte por ítem. Idempotente: lo ya creado no se duplica.
 */

test('Bulk históricos Woo: preview, creación forzada, omitidos por estado/raw e idempotencia', async () => {
  await withIsolatedDb(async () => {
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Histórico', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 1000,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];
    assert.ok(prod?.id);
    if (!prod.sku) {
      new BaseRepository({ model: MODELS.productos }).update(prod.id, { sku: 'HIST-001' });
      prod.sku = 'HIST-001';
    }

    const rawOrden = (id, status) => ({
      id,
      number: String(id),
      status,
      currency: 'ARS',
      date_created: '2026-01-05T10:00:00',
      date_modified_gmt: '2026-01-05T10:05:00Z',
      customer_id: 0,
      payment_method: 'bacs',
      payment_method_title: 'Transferencia',
      shipping_total: '0',
      discount_total: '0',
      total: '1000',
      billing: { first_name: 'Ana', last_name: 'Histórica', email: 'ana@ejemplo.com' },
      meta_data: [],
      line_items: [{
        id: 1, product_id: 0, variation_id: 0, sku: prod.sku,
        name: prod.nombre, quantity: 1, subtotal: '1000', total: '1000',
      }],
      shipping_lines: [],
      coupon_lines: [],
      fee_lines: [],
    });

    const mirrorRepo = new BaseRepository({ model: MODELS.woo_pedidos });
    const sembrar = (wooId, status, raw) => mirrorRepo.create({
      tienda_id: 0,
      woo_id: wooId,
      order_number: String(wooId),
      status,
      currency: 'ARS',
      date_created: '2026-01-05T10:00:00',
      total: 1000,
      raw_json: raw ? JSON.stringify(raw) : '{}',
      es_historico: 1,
      sync_estado: 'historico',
    });

    const espejoOk = sembrar(777001, 'processing', rawOrden(777001, 'processing'));
    sembrar(777002, 'cancelled', rawOrden(777002, 'cancelled'));
    sembrar(777003, 'processing', null);

    const preview = crearVentasHistoricasWoo({ preview: true });
    assert.equal(preview.total_sin_venta, 3);
    assert.equal(preview.elegibles, 1);
    assert.equal(preview.omitidas.length, 2);
    assert.equal(mirrorRepo.findById(espejoOk).venta_id, null, 'el preview no crea nada');

    const reporte = crearVentasHistoricasWoo({});
    assert.equal(reporte.creadas, 1);
    assert.equal(reporte.errores.length, 0);
    const espejoCreado = mirrorRepo.findById(espejoOk);
    assert.ok(espejoCreado.venta_id, 'el espejo quedó vinculado a su venta');

    const segunda = crearVentasHistoricasWoo({});
    assert.equal(segunda.creadas, 0);
    assert.equal(segunda.total_sin_venta, 2, 'el ya creado sale del universo');
  });
});

test('Gate por método de pago (§40 previo): tienda que solo factura checkout no crea venta por transferencia', async () => {
  await withIsolatedDb(async () => {
    const cfg = { ...getWooConfig({ unmask: true }), payment_methods: 'mercadopago' };
    const orden = (id, paymentMethod) => ({
      id,
      number: String(id),
      status: 'completed',
      payment_method: paymentMethod,
      customer_id: 0,
      currency: 'ARS',
      date_created: '2026-12-20T10:00:00',
      total: '1000',
      billing: { first_name: 'Ana', last_name: 'Gate', email: `gate${id}@ejemplo.com` },
      meta_data: [],
      line_items: [{ name: 'Producto gate', quantity: 1, subtotal: '1000', total: '1000' }],
    });

    const porTransferencia = procesarPedidoWoo(orden(778001, 'bacs'), cfg);
    assert.equal(porTransferencia.created, false);
    assert.equal(porTransferencia.omitido_pago, true);
    assert.equal(porTransferencia.venta_id, null);

    const mirrorRepo = new BaseRepository({ model: MODELS.woo_pedidos });
    const espejo = mirrorRepo.query().where('woo_id', 778001).get();
    assert.match(espejo.sync_error, /no corresponde a esta tienda/);

    const porCheckout = procesarPedidoWoo(orden(778002, 'mercadopago'), cfg);
    assert.ok(porCheckout.venta_id, 'el gateway configurado sí crea la venta');
  });
});

test('Listados §41: estado_facturacion y estado_entrega derivados, con filtro', async () => {
  await withIsolatedDb(async () => {
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Estados', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 1000,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];
    new BaseRepository({ model: MODELS.productos }).update(prod.id, { sku: 'EST-001' });

    const mirrorRepo = new BaseRepository({ model: MODELS.woo_pedidos });
    const raw = {
      id: 779001, number: '779001', status: 'processing', currency: 'ARS',
      date_created: '2026-01-05T10:00:00', customer_id: 0, payment_method: 'bacs',
      total: '1000',
      billing: { first_name: 'Ana', last_name: 'Estados', email: 'estados@ejemplo.com' },
      meta_data: [],
      line_items: [{ id: 1, product_id: 0, variation_id: 0, sku: 'EST-001', name: prod.nombre, quantity: 1, subtotal: '1000', total: '1000' }],
      shipping_lines: [], coupon_lines: [], fee_lines: [],
    };
    mirrorRepo.create({
      tienda_id: 0, woo_id: 779001, order_number: '779001', status: 'processing',
      raw_json: JSON.stringify(raw), es_historico: 1, sync_estado: 'historico',
    });
    mirrorRepo.create({
      tienda_id: 0, woo_id: 779002, order_number: '779002', status: 'processing',
      raw_json: '{}', es_historico: 1, sync_estado: 'historico',
    });

    crearVentasHistoricasWoo({});

    const todos = listWooPedidos({});
    const facturado = todos.find((r) => Number(r.woo_id) === 779001);
    const pendiente = todos.find((r) => Number(r.woo_id) === 779002);
    assert.equal(facturado.estado_facturacion, 'Facturada');
    assert.equal(facturado.estado_entrega, 'Pendiente de entrega');
    assert.equal(pendiente.estado_facturacion, 'Pendiente');
    assert.equal(pendiente.estado_entrega, 'Sin entrega');

    const soloPendientes = listWooPedidos({ facturacion: 'pendiente' });
    assert.ok(soloPendientes.every((r) => r.estado_facturacion === 'Pendiente'));
    assert.ok(soloPendientes.some((r) => Number(r.woo_id) === 779002));
    assert.ok(!soloPendientes.some((r) => Number(r.woo_id) === 779001));

    // Mercado Libre: entrega derivada del estado de envío del espejo.
    const meliRepo = new BaseRepository({ model: MODELS.meli_ordenes });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Estados ML', es_cliente: 1 });
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 500, alicuota_iva: 0 }],
    });
    meliRepo.create({ tienda_id: 0, meli_order_id: 885001, status: 'paid', shipping_status: 'shipped', venta_id: ventaId });
    meliRepo.create({ tienda_id: 0, meli_order_id: 885002, status: 'paid', shipping_status: 'ready_to_ship' });

    const ordenes = listMeliOrdenes({});
    const conVenta = ordenes.find((r) => Number(r.meli_order_id) === 885001);
    const sinVenta = ordenes.find((r) => Number(r.meli_order_id) === 885002);
    assert.equal(conVenta.estado_facturacion, 'Facturada');
    assert.equal(conVenta.estado_entrega, 'En camino');
    assert.equal(sinVenta.estado_facturacion, 'Pendiente');
    assert.equal(sinVenta.estado_entrega, 'Sin entrega');

    const meliPendientes = listMeliOrdenes({ facturacion: 'pendiente' });
    assert.ok(meliPendientes.some((r) => Number(r.meli_order_id) === 885002));
    assert.ok(!meliPendientes.some((r) => Number(r.meli_order_id) === 885001));
  });
});

test('Bulk históricos Meli (preview): cuenta elegibles y omite canceladas/mock sin tocar la red', async () => {
  await withIsolatedDb(async () => {
    const repo = new BaseRepository({ model: MODELS.meli_ordenes });
    repo.create({ tienda_id: 0, meli_order_id: 880001, status: 'paid', sync_estado: 'historico', es_historico: 1 });
    repo.create({ tienda_id: 0, meli_order_id: 880002, status: 'cancelled', sync_estado: 'historico', es_historico: 1 });
    repo.create({ tienda_id: 0, meli_order_id: 880003, status: 'paid', sync_estado: 'mock', es_mock: 1 });

    const preview = await crearVentasHistoricasMeli({ preview: true });
    assert.equal(preview.total_sin_venta, 3);
    assert.equal(preview.elegibles, 1);
    assert.equal(preview.omitidas.length, 2);
    assert.equal(preview.creadas, 0);
  });
});
