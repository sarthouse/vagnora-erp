import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as wooSvc from '../src/modules/woocommerce/services/wooService.js';
import * as meliSvc from '../src/modules/mercadolibre/services/meliService.js';
import * as pedidoVentaSvc from '../src/modules/ventas/services/pedidoVentaService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { buscarReservaPedido } from '../src/modules/inventario/services/reservaPedidoHelper.js';
import { REFERENCIAS_TIPO } from '../src/core/stateMachine.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const productoRepoT = new BaseRepository({ model: MODELS.productos });
const ubicacionRepoT = new BaseRepository({ model: MODELS.ubicaciones });
const ventaRepoT = new BaseRepository({ model: MODELS.ventas });

function crearProductoSku(sku, nombre) {
  const pltId = prodSvc.createPlantilla({
    nombre, tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
    se_compra: true, se_fabrica: false, se_vende: true, precio: 1000,
  });
  const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];
  productoRepoT.update(prod.id, { sku });
  return prod;
}

function ordenWoo(id, { status = 'processing', payment_method = 'bacs', sku = 'GLOBAL-001', qty = 1, total = '1000' } = {}) {
  return {
    id, number: String(id), status, currency: 'ARS',
    date_created: '2026-01-05T10:00:00', date_modified: '2026-01-05T10:00:00',
    customer_id: 0, payment_method, payment_method_title: payment_method,
    total, total_tax: '0',
    billing: { first_name: 'Ana', last_name: 'Global', email: `g${id}@ejemplo.com` },
    meta_data: [],
    line_items: [{ id: 1, product_id: 0, variation_id: 0, sku, name: 'Producto Global', quantity: qty, subtotal: String(total), total: String(total) }],
    shipping_lines: [], coupon_lines: [], fee_lines: [],
  };
}

test('§40: tienda global despacho por gateway a dos empresas con una sola ingesta', async () => {
  await withIsolatedDb(async () => {
    const emp2Id = empresaRepo.create({ razon_social: 'Monotributo Dos' });
    crearProductoSku('GLOBAL-001', 'Producto Global');

    const global = wooSvc.saveTiendaGlobalWoo({
      nombre_tienda: 'Tienda Física Única',
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_global123456',
      consumer_secret: 'cs_global123456',
      webhook_secreto: 'secreto-webhook-global',
      activo: 1,
      polling_activo: 1,
    });
    assert.ok(global.id);

    runWithEmpresa(1, () => wooSvc.saveWooConfig({
      nombre_tienda: 'Perfil Banco',
      tienda_global_id: global.id,
      payment_methods: 'bacs',
      activo: 1,
      publica_stock: 1,
      publica_precio: 0,
      auto_registrar_cobro: 0,
    }));
    runWithEmpresa(emp2Id, () => wooSvc.saveWooConfig({
      nombre_tienda: 'Perfil Checkout',
      tienda_global_id: global.id,
      payment_methods: 'mercadopago',
      activo: 1,
      publica_stock: 0,
      publica_precio: 1,
      auto_registrar_cobro: 0,
    }));

    // Solape de gateways entre perfiles de la misma global: rechazado.
    assert.throws(() => runWithEmpresa(emp2Id, () => wooSvc.saveWooConfig({
      nombre_tienda: 'Perfil Pisado',
      tienda_global_id: global.id,
      payment_methods: 'bacs',
      activo: 1,
      publica_stock: 0,
      publica_precio: 0,
      crear_tienda: true,
    })), /solapa métodos de pago/);

    // El overlay de la global pisa conexión en el perfil.
    const cfgEmp1 = runWithEmpresa(1, () => wooSvc.getWooConfig({ unmask: true }));
    assert.equal(cfgEmp1.store_url, 'https://tienda.ejemplo.com');
    assert.equal(cfgEmp1.consumer_key, 'ck_global123456');

    const r1 = wooSvc.despacharPedidoGlobal(ordenWoo(910001, { payment_method: 'bacs' }), global.id);
    assert.equal(r1.perfiles, 2);
    assert.ok(r1.despachos.some((d) => Number(d.empresa_id) === 1 && d.venta_id), 'la venta nace en la empresa del perfil bacs');

    const r2 = wooSvc.despacharPedidoGlobal(ordenWoo(910002, { payment_method: 'mercadopago' }), global.id);
    assert.ok(r2.despachos.some((d) => Number(d.empresa_id) === emp2Id && d.venta_id), 'la venta nace en la empresa del perfil checkout');
    assert.ok(!r2.despachos.some((d) => Number(d.empresa_id) === 1 && d.venta_id));

    // Una sola ingesta global por pedido; puente por empresa con su venta.
    const globales = new BaseRepository({ model: MODELS.woo_pedidos_globales }).query().limit(100).all();
    assert.equal(globales.length, 2, 'un espejo global crudo por pedido físico');
    const puenteRepo = new BaseRepository({ model: MODELS.woo_pedido_empresas });
    const pgBacs = globales.find((g) => Number(g.woo_id) === 910001);
    const ventaEmp1 = runWithEmpresa(1, () => puenteRepo.query().where('pedido_global_id', pgBacs.id).get());
    assert.ok(ventaEmp1?.venta_id, 'puente de la empresa 1 con venta');
    const ventaEmp2 = runWithEmpresa(emp2Id, () => puenteRepo.query().where('pedido_global_id', pgBacs.id).get());
    assert.ok(!ventaEmp2?.venta_id, 'la empresa 2 no factura el gateway ajeno');
    assert.match(String(ventaEmp2?.sync_error || ''), /otra empresa/);

    // Gateway sin perfil: espejado global sin venta, con motivo.
    const r3 = wooSvc.despacharPedidoGlobal(ordenWoo(910003, { payment_method: 'pagofacil' }), global.id);
    assert.ok(!r3.despachos.some((d) => d.venta_id));
    assert.match(String(r3.sin_perfil || ''), /Ningún perfil facturó/);
  });
});

test('§41 Woo: reserva al ingresar sin venta, traspaso al facturar y liberación al cancelar', async () => {
  await withIsolatedDb(async () => {
    crearProductoSku('RES-001', 'Producto Reserva');
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_reserva123456',
      consumer_secret: 'cs_reserva123456',
      activo: 1,
      reservar_al_ingresar: 1,
      auto_registrar_cobro: 0,
      estados_venta: 'processing,completed',
    });
    const cfg = wooSvc.getWooConfig({ unmask: true });

    // Pedido pendiente de pago (estado no facturable): reserva sin venta.
    const rPend = wooSvc.procesarPedidoWoo(ordenWoo(920001, { status: 'pending', sku: 'RES-001' }), cfg);
    assert.equal(rPend.venta_id, null);
    assert.ok(rPend.reserva_operacion_id, 'reserva creada al ingresar');
    const mirror = new BaseRepository({ model: MODELS.woo_pedidos }).query().where('woo_id', 920001).get();
    assert.ok(mirror.reserva_operacion_id);
    assert.ok(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_WOO, mirror.id), 'reserva viva en borrador');
    assert.equal(mirror.venta_id, null);

    // Al pasar a processing se crea la venta y la reserva se libera una vez.
    const rProc = wooSvc.procesarPedidoWoo(ordenWoo(920001, { status: 'processing', sku: 'RES-001' }), cfg);
    assert.ok(rProc.venta_id);
    assert.equal(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_WOO, mirror.id), null, 'reserva traspasada a la venta');
    const mirror2 = new BaseRepository({ model: MODELS.woo_pedidos }).findById(mirror.id);
    assert.equal(mirror2.reserva_operacion_id, null);

    // Cancelación posterior: pedido nuevo reservado y luego cancelado.
    const rPend2 = wooSvc.procesarPedidoWoo(ordenWoo(920002, { status: 'pending', sku: 'RES-001' }), cfg);
    assert.ok(rPend2.reserva_operacion_id);
    const mirrorB = new BaseRepository({ model: MODELS.woo_pedidos }).query().where('woo_id', 920002).get();
    wooSvc.procesarPedidoWoo(ordenWoo(920002, { status: 'cancelled', sku: 'RES-001' }), cfg);
    assert.equal(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_WOO, mirrorB.id), null, 'la cancelación libera la reserva');
  });
});

test('§41 Woo: desvincular solo con venta anulada y generación revisable con opciones', async () => {
  await withIsolatedDb(async () => {
    crearProductoSku('REV-001', 'Producto Revisable');
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_rev123456789',
      consumer_secret: 'cs_rev123456789',
      activo: 1,
      auto_confirmar_venta: 0,
      auto_registrar_cobro: 0,
    });
    const cfg = wooSvc.getWooConfig({ unmask: true });
    const r = wooSvc.procesarPedidoWoo(ordenWoo(930001, { sku: 'REV-001' }), cfg);
    assert.ok(r.venta_id);
    const mirror = new BaseRepository({ model: MODELS.woo_pedidos }).findById(r.pedido_id);

    assert.throws(() => wooSvc.desvincularVentaPedidoWoo(mirror.id), /venta anulada/);

    ventaSvc.updateVenta(r.venta_id, { estado: 'Anulada' });
    const desv = wooSvc.desvincularVentaPedidoWoo(mirror.id);
    assert.equal(desv.desvinculado, true);
    assert.equal(new BaseRepository({ model: MODELS.woo_pedidos }).findById(mirror.id).venta_id, null);

    // Re-facturar desde el espejo desvinculado (manual revisable fuerza estado,
    // y entrega_inmediata=false deja la venta en Presupuesto).
    const r2 = wooSvc.crearVentaDesdePedidoWoo(mirror.id, null, { entrega_inmediata: false, registrar_cobro: false });
    assert.ok(r2.venta_id && Number(r2.venta_id) !== Number(r.venta_id));
    assert.equal(ventaRepoT.findById(r2.venta_id).estado, 'Presupuesto');
  });
});

test('§41 Meli: reserva al ingresar la orden no pagada y desvincular con venta anulada', async () => {
  await withIsolatedDb(async () => {
    crearProductoSku('MELI-RES-001', 'Producto Meli Reserva');
    meliSvc.saveMeliConfig({
      nombre_tienda: 'Cuenta Meli',
      activo: 1,
      auto_confirmar_ventas: 1,
      auto_crear_cobros: 0,
      reservar_al_ingresar: 1,
      crear_tienda: true,
    });
    const cfg = meliSvc.getMeliConfig({ unmask: true });

    const orden = (status, id) => ({
      id, status, total_amount: 1000, currency_id: 'ARS',
      date_created: '2026-01-05T10:00:00',
      buyer: { id: 555, nickname: 'compradora' },
      order_items: [{ quantity: 2, unit_price: 500, item: { id: 'MLA-RES', title: 'Producto Meli Reserva', seller_sku: 'MELI-RES-001' } }],
      shipping: { id: 777, status: 'pending' },
    });

    const rPend = meliSvc.procesarOrdenMeli(orden('payment_required', 940001), { cfg });
    assert.equal(rPend.venta_id, null);
    assert.ok(rPend.reserva_operacion_id, 'reserva creada al ingresar la orden no pagada');
    assert.ok(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, rPend.orden_id));

    const rPaid = meliSvc.procesarOrdenMeli(orden('paid', 940001), { cfg });
    assert.ok(rPaid.venta_id, 'al pagarse se crea la venta');
    assert.equal(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, rPend.orden_id), null, 'la reserva se traspasa a la venta');

    assert.throws(() => meliSvc.desvincularVentaOrdenMeli(rPend.orden_id), /venta anulada/);
    ventaSvc.updateVenta(rPaid.venta_id, { estado: 'Anulada' });
    assert.equal(meliSvc.desvincularVentaOrdenMeli(rPend.orden_id).desvinculado, true);
  });
});

test('§41 Pedido interno: reserva, remito parcial, facturación sin duplicar stock y duplicar', async () => {
  await withIsolatedDb(async () => {
    const prod = crearProductoSku('PEDINT-001', 'Producto Pedido Interno');
    const depId = ubicacionRepoT.query().where('codigo', 'DEP-CENTRAL').get().id;
    opStockSvc.createOperacionStock({
      tipo: 'recepcion', estado: 'Confirmado', ubicacion_destino_id: depId,
      fecha: '2026-11-20', lineas: [{ producto_id: prod.id, cantidad: 50 }],
    });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Pedido Interno', es_cliente: 1 });

    const pedido = pedidoVentaSvc.crearPedidoVenta({
      contacto_id: cliId,
      ubicacion_stock_id: depId,
      etiqueta: 'retira en sucursal',
      lineas: [{ producto_id: prod.id, descripcion: 'Producto Pedido Interno', cantidad: 10, precio_unitario: 100, alicuota_iva: 0 }],
    });
    assert.equal(pedido.estado, 'Abierto');
    assert.equal(pedido.pendiente_remitir, 10);
    assert.ok(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_VENTA, pedido.id), 'reserva viva al crear el pedido');

    const itemId = pedido.items[0].id;
    const remito1 = pedidoVentaSvc.generarRemitoPedidoVenta(pedido.id, { cantidades: [{ item_id: itemId, cantidad: 4 }] });
    assert.ok(remito1.operacion_id);
    assert.equal(remito1.pedido.items[0].cantidad_remitida, 4);
    assert.equal(Number(prodSvc.calcularStockDisponibleProducto(prod.id, depId)), 40, '50 − 4 remitidos − 6 reservados = 40');

    // Facturar el total sin entrega inmediata: no mueve stock otra vez.
    const fact = pedidoVentaSvc.generarVentaPedidoVenta(pedido.id, { cantidades: [{ item_id: itemId, cantidad: 10 }] });
    assert.ok(fact.venta_id);
    assert.equal(fact.pedido.items[0].cantidad_facturada, 10);
    assert.equal(Number(prodSvc.calcularStockDisponibleProducto(prod.id, depId)), 40, 'la facturación documental no duplica la salida');

    assert.throws(
      () => pedidoVentaSvc.generarVentaPedidoVenta(pedido.id, { cantidades: [{ item_id: itemId, cantidad: 1 }] }),
      /supera el pendiente de facturación/,
    );

    const remito2 = pedidoVentaSvc.generarRemitoPedidoVenta(pedido.id, { cantidades: [{ item_id: itemId, cantidad: 6 }] });
    assert.equal(remito2.pedido.items[0].cantidad_remitida, 10);
    assert.equal(remito2.pedido.estado, 'Cerrado', 'facturado y remitido completo: cierre automático');
    assert.equal(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_VENTA, pedido.id), null);
    assert.equal(Number(prodSvc.calcularStockDisponibleProducto(prod.id, depId)), 40, 'quedan las 40 no pedidas');

    const duplicado = pedidoVentaSvc.duplicarPedidoVenta(pedido.id);
    assert.equal(duplicado.estado, 'Abierto');
    assert.notEqual(duplicado.id, pedido.id);
    assert.equal(duplicado.pendiente_facturar, 10);
    assert.ok(buscarReservaPedido(REFERENCIAS_TIPO.PEDIDO_VENTA, duplicado.id), 'el duplicado nace con su reserva');

    // Facturar con entrega inmediata: el stock sale por la venta.
    const itemDup = duplicado.items[0].id;
    const factDup = pedidoVentaSvc.generarVentaPedidoVenta(duplicado.id, {
      cantidades: [{ item_id: itemDup, cantidad: 10 }],
      entrega_inmediata: true,
    });
    assert.equal(factDup.pedido.items[0].cantidad_remitida, 10);
    assert.equal(Number(prodSvc.calcularStockDisponibleProducto(prod.id, depId)), 30, 'la entrega inmediata descuenta el stock');

    const mail = pedidoVentaSvc.armarMailPedidoVenta(pedido.id);
    assert.match(mail.asunto, /PV-/);
    assert.match(mail.cuerpo, /pendiente/i);
  });
});
