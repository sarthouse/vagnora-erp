import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initDb, runWithDatabase, closeConnection, getDbPath, getConnection } from '../src/db.js';
import { seedBase } from '../src/db/seed.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import { createContacto } from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import { createPlantilla, getPlantillaById, updatePlantilla, listProductos } from '../src/modules/inventario/services/productoService.js';
import { getFlujoStockMatriz } from '../src/modules/inventario/services/inventarioService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { createVenta, getVentaById } from '../src/modules/ventas/services/ventaService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import * as ocSvc from '../src/modules/compras/services/ordenCompraService.js';
import { createCompra, getCompraById } from '../src/modules/compras/services/compraService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { getAsientoById } from '../src/modules/contabilidad/services/asientoService.js';
import { getFacturaImputado, getFacturasImputadasMap } from '../src/modules/tesoreria/services/imputacionService.js';
import { envioRepo, cuponRepo, recargoRepo, validarCupon } from '../src/modules/ventas/services/comercialReglasService.js';

const productosRepo = new BaseRepository({ model: MODELS.productos });
const operacionesStockRepo = new BaseRepository({ model: MODELS.operaciones_stock });
const opStockLineasRepo = new BaseRepository({ model: MODELS.operacion_stock_lineas });
const planCuentasRepo = new BaseRepository({ model: MODELS.plan_cuentas });
const asientoLineasRepo = new BaseRepository({ model: MODELS.asiento_lineas });
const cuentasRepo = new BaseRepository({ model: MODELS.cuentas });
const cobrosRepo = new BaseRepository({ model: MODELS.cobros });
const impuestosRepo = new BaseRepository({ model: MODELS.impuestos_config });
import {
  createTerminoPago,
  createMetodoPago,
  createListaPrecio,
  addListaPrecioItem,
  createProductoProveedor,
  getContactoCondiciones,
  resolverPrecioLista,
  resolverPrecioCompra,
} from '../src/modules/comercial/services/condicionesComercialesService.js';
import { createCobro } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { specRemito } from '../src/modules/inventario/print/remitoDeclarativo.js';
import { renderDocument } from '../src/core/print/declarative.js';


// === CMV y Notas de Crédito ===

const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const opStockRepo = new BaseRepository({ model: MODELS.operaciones_stock });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('CMV automático al confirmar entrega de venta y reversión al anular', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente CMV SA', cuit: '30-71111111-1', es_cliente: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Zapatilla CMV',
      codigo: 'ZAP-CMV',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 1200,
      precio: 3000,
      udm: 'pares',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    // Ingresar stock inicial vía ajuste confirmado para tener existencia
    const virtAjuste = ubicacionRepo.query().where('codigo', 'VIRT-AJUSTE').get().id;
    const prodTerm = ubicacionRepo.query().where('codigo', 'PROD-TERM').get().id;
    opStockSvc.createOperacionStock({
      tipo: 'ajuste',
      estado: 'Confirmado',
      ubicacion_origen_id: virtAjuste,
      ubicacion_destino_id: prodTerm,
      motivo: 'Stock inicial CMV',
      lineas: [{ producto_id: prod.id, cantidad: 10 }],
    });

    // Crear venta Confirmada (crea entrega Borrador) y luego entregarla
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 4, precio_unitario: 3000, alicuota_iva: 0 }],
    });

    const opEntrega = opStockRepo.query()
      .where('referencia_tipo', 'venta')
      .where('referencia_id', ventaId)
      .get();
    assert.ok(opEntrega);
    assert.equal(opEntrega.tipo, 'entrega');
    assert.equal(opEntrega.estado, 'Borrador');

    opStockSvc.confirmarOperacionStock(opEntrega.id);

    const opAfter = opStockRepo.findById(opEntrega.id);
    assert.ok(opAfter.cmv_asiento_id, 'Debe generar cmv_asiento_id en la operación de entrega');
    const vtaAfter = ventaRepo.findById(ventaId);
    assert.equal(vtaAfter.cmv_asiento_id, opAfter.cmv_asiento_id);

    const cmvAsiento = getAsientoById(opAfter.cmv_asiento_id);
    assert.equal(cmvAsiento.asiento.tipo_origen, 'operacion_stock_cmv');
    const totalDebe = cmvAsiento.lineas.reduce((s, l) => s + Number(l.debe || 0), 0);
    const totalHaber = cmvAsiento.lineas.reduce((s, l) => s + Number(l.haber || 0), 0);
    assert.equal(totalDebe, 4800); // 4 * 1200
    assert.equal(totalHaber, 4800);

    // Anular entrega debe revertir el asiento de CMV
    opStockSvc.anularOperacionStock(opEntrega.id);
    const cmvOrigAfter = getAsientoById(opAfter.cmv_asiento_id);
    assert.equal(cmvOrigAfter.asiento.estado, 'Revertido');
    assert.ok(cmvOrigAfter.asiento.asiento_reversion_id, 'Debe existir contra-asiento de reversión de CMV');
  });
});

test('Notas de Crédito vinculadas en Ventas y Compras: stock inverso, asiento invertido e imputación automática', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente NC SA', cuit: '30-72222222-5', es_cliente: 1 });
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor NC SA', cuit: '30-73333333-9', es_proveedor: 1 });

    const pltRes = prodSvc.createPlantilla({
      nombre: 'Insumo NC',
      codigo: 'INS-NC',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 500,
      precio: 1000,
      udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    // 1. Compra Confirmada con recepción inmediata (5 unidades a $500)
    const cmpId = compraSvc.createCompra({
      contacto_id: provId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmado',
      recibir_inmediato: true,
      lineas: [{ producto_id: prod.id, cantidad: 5, precio_unitario: 500, alicuota_iva: 0 }],
    });
    assert.equal(Number(productoRepo.findById(prod.id).stock), 5);

    // Emitir NC parcial desde Compra (devuelve 2 unidades = $1000)
    const ncCmpId = compraSvc.generarNotaCreditoDesdeCompra(cmpId, {
      lineas: [{ producto_id: prod.id, cantidad: 2 }],
    });
    const ncCmp = compraSvc.getCompraById(ncCmpId);
    assert.equal(ncCmp.compra.clase_documento, 'nota_credito');
    assert.equal(ncCmp.compra.comprobante_origen_id, cmpId);
    assert.equal(ncCmp.compra.tipo_comprobante, 'INT');
    assert.equal(Number(productoRepo.findById(prod.id).stock), 3); // 5 - 2 = 3
    assert.equal(getFacturaImputado('compras', cmpId), 1000);
    assert.ok(ncCmp.compra.asiento_id);

    // 2. Venta Entregada desde DEP-CENTRAL (3 unidades a $1000 = $3000)
    const depCentralId = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get().id;
    const vtaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      ubicacion_id: depCentralId,
      estado: 'Entregada',
      lineas: [{ producto_id: prod.id, cantidad: 3, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 0 }],
    });
    assert.equal(Number(productoRepo.findById(prod.id).stock), 0);

    // Emitir NC parcial desde Venta (devuelve 1 unidad = $1000)
    const ncVtaId = ventaSvc.generarNotaCreditoDesdeVenta(vtaId, {
      lineas: [{ producto_id: prod.id, cantidad: 1 }],
    });
    const ncVta = ventaSvc.getVentaById(ncVtaId);
    assert.equal(ncVta.venta.clase_documento, 'nota_credito');
    assert.equal(ncVta.venta.comprobante_origen_id, vtaId);
    assert.equal(ncVta.venta.tipo_comprobante, 'NC-X');
    assert.equal(Number(productoRepo.findById(prod.id).stock), 1); // 0 + 1 = 1
    assert.equal(getFacturaImputado('ventas', vtaId), 1000);
    assert.ok(ncVta.venta.asiento_id);
  });
});

test('Imputaciones batch: getFacturasImputadasMap coincide con getFacturaImputado por fila (incl. legado)', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Batch', es_cliente: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Insumo Batch', codigo: 'INS-BATCH', se_compra: true, se_vende: true,
      costo: 500, precio: 1000, udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const mkVenta = () => ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 0 }],
    });
    const v1 = mkVenta();
    const v2 = mkVenta();
    const cuenta = cuentasRepo.query().where('tipo', 'banco').get() || cuentasRepo.query().get();

    // v1: imputación normal por cobro. v2: cobro legado (sin fila de imputación).
    createCobro({ fecha: '2026-12-01', cuenta_id: cuenta.id, contacto_id: cliId, venta_id: v1, monto: 400, metodo: 'Transferencia' });
    const cobroLegadoId = createCobro({ fecha: '2026-12-01', cuenta_id: cuenta.id, contacto_id: cliId, venta_id: v2, monto: 250, metodo: 'Transferencia' });
    new BaseRepository({ model: MODELS.imputaciones }).query().where('comprobante_id', cobroLegadoId).delete();

    const mapa = getFacturasImputadasMap('ventas', [v1, v2, 999999]);
    assert.equal(mapa.get(v1), getFacturaImputado('ventas', v1));
    assert.equal(mapa.get(v2), getFacturaImputado('ventas', v2));
    assert.equal(mapa.get(v1), 400);
    assert.equal(mapa.get(v2), 250, 'el legado sin imputación también suma en batch');
    assert.equal(mapa.get(999999), 0);

    const lista = ventaSvc.listVentas({ contacto_id: cliId });
    const porId = new Map(lista.map((v) => [Number(v.id), v.cobrado]));
    assert.equal(porId.get(v1), 400);
    assert.equal(porId.get(v2), 250);
  });
});


// === Reglas Comerciales (Envíos, Cupones, Recargos) ===

const TEST_DB_REGLAS = 'test_suite_comercial_reglas';

function cleanupDb_REGLAS() {
  closeConnection(TEST_DB_REGLAS);
  for (const ext of ['', '-shm', '-wal']) {
    const f = `${getDbPath(TEST_DB_REGLAS)}${ext}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
}

test('Envíos, Cupones y Recargos: facturan en venta_lineas sin mover stock ni salir en remito', (t) => {
  cleanupDb_REGLAS();
  initDb(TEST_DB_REGLAS);
  t.after(() => cleanupDb_REGLAS());

  runWithDatabase(TEST_DB_REGLAS, () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Woo Test', es_cliente: true, condicion_iva: 'Consumidor Final' });
    const pltId = prodSvc.createPlantilla({ nombre: 'Zapatilla Urbana', tipo: 'almacenable', se_vende: 1, se_compra: 0 });
    const prod = productosRepo.query().where('plantilla_id', pltId).get();

    envioRepo.create({ nombre: 'Correo Argentino', tipo_tarifa: 'fijo', precio: 500, alicuota_iva: 21, activo: 1 });
    cuponRepo.create({ codigo: 'PROMO10', tipo: 'porcentaje', valor: 10, alicuota_iva: 21, usos_maximos: 5, activo: 1 });
    recargoRepo.create({ nombre: '3 Cuotas', tipo: 'porcentaje', valor: 5, alicuota_iva: 21, activo: 1 });

    const val = validarCupon({ codigo: 'promo10', subtotal: 1000 });
    assert.equal(val.descuento, 100);

    const vtaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-B',
      fecha: '2026-11-14',
      cupon_codigo: 'PROMO10',
      external_source: 'woocommerce',
      external_id: 'WC-1001',
      lineas: [
        { producto_id: prod.id, tipo_linea: 'producto', descripcion: 'Zapatilla Urbana', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 },
        { tipo_linea: 'envio', descripcion: 'Envío: Correo Argentino', cantidad: 1, precio_unitario: 500, alicuota_iva: 21 },
        { tipo_linea: 'descuento', descripcion: 'Descuento Cupón PROMO10', cantidad: 1, precio_unitario: -100, alicuota_iva: 21 },
        { tipo_linea: 'recargo', descripcion: 'Recargo: 3 Cuotas', cantidad: 1, precio_unitario: 70, alicuota_iva: 21 },
      ],
    });

    const vta = ventaSvc.getVentaById(vtaId);
    assert.equal(vta.venta.neto, 1470);
    assert.equal(vta.venta.external_source, 'woocommerce');
    assert.equal(vta.venta.external_id, 'WC-1001');
    assert.equal(vta.lineas.length, 4);

    // El cupón debe incrementar usos_actuales
    const cup = cuponRepo.query().where('codigo', 'PROMO10').get();
    assert.equal(cup.usos_actuales, 1);

    // La operación de stock / remito solo debe contener el producto físico (1 línea)
    const op = operacionesStockRepo.query().where('referencia_tipo', 'venta').where('referencia_id', vtaId).get();
    assert.ok(op);
    const opLineas = opStockLineasRepo.query().where('operacion_id', op.id).all();
    assert.equal(opLineas.length, 1);
    assert.equal(opLineas[0].producto_id, prod.id);
  });
});


// === Condiciones Comerciales ===

const TEST_DB_COND = 'test_suite_condiciones_comerciales';

test('Términos de pago (compra/venta), Métodos de pago, Tarifas por variante y Cuentas contables por plantilla', () => {
  for (const ext of ['', '-shm', '-wal']) {
    fs.rmSync(`${getDbPath(TEST_DB_COND)}${ext}`, { force: true });
  }
  initDb(TEST_DB_COND);
  try {
    runWithDatabase(TEST_DB_COND, () => {
      const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const tpVentaId = createTerminoPago({ nombre: `Test Venta 45d ${uid}`, dias: 45 });
      const tpCompraId = createTerminoPago({ nombre: `Test Compra 60d ${uid}`, dias: 60 });
      const mpId = createMetodoPago({ nombre: `Transferencia VIP ${uid}`, tipo: 'banco', requiere_referencia: true });

      const ctaVentaCustom = planCuentasRepo.query().where('tipo', 'ingreso').where('imputable', 1).orderBy('id', 'DESC').get();
      const ctaCompraCustom = planCuentasRepo.query().where('tipo', 'egreso').where('imputable', 1).orderBy('id', 'DESC').get();

      const ptId = createPlantilla({
        nombre: `Zapato Clásico Test ${uid}`,
        codigo: `ZCT-${uid}`,
        tipo: 'almacenable',
        se_vende: 1,
        se_compra: 1,
        precio: 1000,
        costo: 400,
        cuenta_venta_id: ctaVentaCustom?.id || null,
        cuenta_compra_id: ctaCompraCustom?.id || null,
      });
      const prod = productosRepo.query().where('plantilla_id', ptId).get();
      assert.ok(prod?.id);

      const lpId = createListaPrecio({
        nombre: `Lista Gremio Test ${uid}`,
        descuento_pct: 10,
        items: [
          { producto_id: prod.id, precio_fijo: 750, cantidad_minima: 10 },
        ],
      });

      const cliId = createContacto({
        nombre: 'Cliente/Proveedor Gremio SRL',
        es_cliente: 1,
        es_proveedor: 1,
        condicion_iva: 'Responsable Inscripto',
        termino_pago_id: tpVentaId,
        termino_pago_compra_id: tpCompraId,
        metodo_pago_id: mpId,
        lista_precio_id: lpId,
      });

      createProductoProveedor({
        plantilla_id: ptId,
        producto_id: prod.id,
        contacto_id: cliId,
        codigo_proveedor: 'PROV-ZCT-1',
        precio: 350,
        cantidad_minima: 1,
        lead_time_dias: 7,
      });
      createProductoProveedor({
        plantilla_id: ptId,
        producto_id: prod.id,
        contacto_id: cliId,
        codigo_proveedor: 'PROV-ZCT-10',
        precio: 310,
        cantidad_minima: 10,
        lead_time_dias: 5,
      });

      const cond = getContactoCondiciones(cliId);
      assert.equal(cond.termino_pago_id, tpVentaId);
      assert.equal(cond.termino_pago_compra_id, tpCompraId);
      assert.equal(cond.metodo_pago_id, mpId);
      assert.equal(cond.lista_precio_id, lpId);

      // Resolución de precio venta: qty 2 aplica 10% global ($900), qty 10 aplica regla fija ($750)
      assert.equal(resolverPrecioLista({ contacto_id: cliId, producto_id: prod.id, cantidad: 2 }).precio_unitario, 900);
      assert.equal(resolverPrecioLista({ contacto_id: cliId, producto_id: prod.id, cantidad: 10 }).precio_unitario, 750);

      // Resolución de precio compra por variante y cantidad mínima
      assert.equal(resolverPrecioCompra({ contacto_id: cliId, producto_id: prod.id, cantidad: 3 }).precio_unitario, 350);
      assert.equal(resolverPrecioCompra({ contacto_id: cliId, producto_id: prod.id, cantidad: 12 }).precio_unitario, 310);

      // Tarifa con cantidad_minima > 1 y multiplo_compra > 1 (ej. comprar de 10 en 10)
      const provPackId = createContacto({ nombre: 'Proveedor Pack 10 SA', es_proveedor: 1, condicion_iva: 'Responsable Inscripto' });
      createProductoProveedor({
        plantilla_id: ptId,
        producto_id: prod.id,
        contacto_id: provPackId,
        codigo_proveedor: 'PACK-10',
        precio: 290,
        cantidad_minima: 10,
        multiplo_compra: 10,
        lead_time_dias: 3,
      });
      const resPack1 = resolverPrecioCompra({ contacto_id: provPackId, producto_id: prod.id, cantidad: 1 });
      assert.equal(resPack1.cantidad_minima, 10);
      assert.equal(resPack1.multiplo_compra, 10);
      assert.equal(resPack1.precio_minimo_regla, 290);
      const resPack10 = resolverPrecioCompra({ contacto_id: provPackId, producto_id: prod.id, cantidad: 10 });
      assert.equal(resPack10.precio_unitario, 290);
      assert.equal(resPack10.cantidad_minima, 10);
      assert.equal(resPack10.multiplo_compra, 10);

      // Venta sin fecha_vencimiento ni precio_unitario: hereda condiciones del contacto e imputa cuenta_venta_id
      const ventaId = createVenta({
        fecha: '2026-11-01',
        contacto_id: cliId,
        caracter: 'interno',
        tipo_comprobante: 'FX',
        estado: 'Confirmada',
        lineas: [
          { producto_id: prod.id, descripcion: 'Zapato Clásico', cantidad: 10, udm: 'pares' },
        ],
      });
      const ventaData = getVentaById(ventaId);
      assert.equal(ventaData.venta.termino_pago_id, tpVentaId);
      assert.equal(ventaData.venta.metodo_pago_id, mpId);
      assert.equal(ventaData.venta.lista_precio_id, lpId);
      assert.equal(ventaData.venta.fecha_vencimiento, '2026-12-16'); // 2026-11-01 + 45 días
      assert.equal(ventaData.lineas[0].precio_unitario, 750);
      assert.equal(ventaData.venta.total, 7500);
      if (ctaVentaCustom?.id) {
        const vtaAsientoHaber = asientoLineasRepo.query('al')
          .select('al.plan_cuenta_id', 'al.haber')
          .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
          .where('a.tipo_origen', 'venta')
          .where('a.origen_id', ventaId)
          .all()
          .find(l => Number(l.haber) > 0);
        assert.equal(vtaAsientoHaber.plan_cuenta_id, ctaVentaCustom.id);
      }

      // Compra sin fecha_vencimiento ni precio_unitario: hereda termino_pago_compra_id (60d) y tarifa proveedor ($310)
      const compraId = createCompra({
        fecha: '2026-11-01',
        contacto_id: cliId,
        caracter: 'interno',
        tipo_comprobante: 'FX',
        estado: 'Confirmado',
        lineas: [
          { producto_id: prod.id, descripcion: 'Zapato Clásico', cantidad: 10, udm: 'pares', alicuota_iva: 0 },
        ],
      });
      const compraData = getCompraById(compraId);
      assert.equal(compraData.compra.termino_pago_id, tpCompraId);
      assert.equal(compraData.compra.metodo_pago_id, mpId);
      assert.equal(compraData.compra.fecha_vencimiento, '2026-12-31'); // 2026-11-01 + 60 días
      assert.equal(compraData.lineas[0].precio_unitario, 310);
      assert.equal(compraData.compra.total, 3100);
      if (ctaCompraCustom?.id) {
        assert.equal(compraData.lineas[0].plan_cuenta_id, ctaCompraCustom.id);
      }

      // Cobro con metodo_pago_id
      const ctaBanco = cuentasRepo.query().where('tipo', 'banco').get();
      const cobroId = createCobro({
        fecha: '2026-11-05',
        contacto_id: cliId,
        venta_id: ventaId,
        cuenta_id: ctaBanco.id,
        metodo_pago_id: mpId,
        metodo: 'Transferencia',
        monto: 7500,
      });
      const cobroRow = cobrosRepo.findById(cobroId);
      assert.equal(cobroRow.metodo_pago_id, mpId);
      assert.equal(cobroRow.metodo, 'Transferencia');

      // Impuestos 1-N de venta y compra en plantillas y propagación a productos
      const impIva105 = impuestosRepo.query().where('tipo', 'iva').where('alicuota_defecto', 10.5).get();
      const impIva27 = impuestosRepo.query().where('tipo', 'iva').where('alicuota_defecto', 27).get();
      const impPerc = impuestosRepo.query().where('tipo', 'percepcion').get();

      if (impIva105 && impIva27) {
        const ventaTaxIds = impPerc ? [impIva105.id, impPerc.id] : [impIva105.id];
        const compraTaxIds = [impIva27.id];
        updatePlantilla(ptId, {
          impuestos_venta_ids: ventaTaxIds,
          impuestos_compra_ids: compraTaxIds,
        });
        const ptLoaded = getPlantillaById(ptId);
        assert.deepEqual(ptLoaded.plantilla.impuestos_venta_ids, ventaTaxIds);
        assert.deepEqual(ptLoaded.plantilla.impuestos_compra_ids, compraTaxIds);
        assert.equal(ptLoaded.plantilla.alicuota_iva, 10.5);
        assert.equal(ptLoaded.plantilla.alicuota_iva_compra, 27);

        const prods = listProductos({ plantilla_id: ptId });
        assert.ok(prods.length >= 1);
        assert.deepEqual(prods[0].impuestos_venta_ids, ventaTaxIds);
        assert.deepEqual(prods[0].impuestos_compra_ids, compraTaxIds);
        assert.equal(prods[0].alicuota_iva, 10.5);
        assert.equal(prods[0].alicuota_iva_compra, 27);
      }

      // Flujo y Proyección de Stock (Matriz MRP + Serie para Gráfico)
      const flujoStock = getFlujoStockMatriz({
        granularidad: 'semana',
        hist_periodos: 2,
        proy_periodos: 4,
        producto_id: prod.id,
      });
      assert.ok(Array.isArray(flujoStock.periods));
      assert.equal(flujoStock.periods.length, 7); // 2 hist + 1 actual + 4 proy
      assert.ok(Array.isArray(flujoStock.rows));
      assert.ok(Array.isArray(flujoStock.product_rows));
      assert.equal(flujoStock.product_rows.length, 1);
      assert.equal(flujoStock.chart_series.length, 7);

      // Métodos de envío vinculados a Proveedor Logístico + Operaciones de entrega + Remito PDF
      const provLogId = createContacto({
        nombre: 'Correo Argentino SA',
        es_proveedor: 1,
        categoria: 'Logística / Envíos',
        condicion_iva: 'Responsable Inscripto',
      });
      const envId = envioRepo.create({
        nombre: 'Correo Argentino Clásico',
        tipo_tarifa: 'fijo',
        precio: 3500,
        proveedor_id: provLogId,
        activo: 1,
      });
      const opEntId = opStockSvc.createOperacionStock({
        tipo: 'entrega',
        estado: 'Borrador',
        contacto_id: cliId,
        metodo_envio_id: envId,
        codigo_seguimiento: 'CP123456789AR',
        lineas: [{ producto_id: prod.id, descripcion: 'Entrega Test', cantidad: 1, udm: 'unidades' }],
      });
      const opDet = opStockSvc.getOperacionStockById(opEntId);
      assert.equal(Number(opDet.operacion.transportista_resuelto_id), Number(provLogId));
      assert.equal(opDet.operacion.transportista_nombre, 'Correo Argentino SA');
      assert.equal(opDet.operacion.metodo_envio_nombre, 'Correo Argentino Clásico');
      assert.equal(opDet.operacion.codigo_seguimiento, 'CP123456789AR');

      const pdfBuf = renderDocument(specRemito(opDet, {}), {});
      assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.length > 500);
      assert.ok(pdfBuf.toString('latin1').includes('Correo Argentino'));
    });
  } finally {
    closeConnection(TEST_DB_COND);
    for (const ext of ['', '-shm', '-wal']) {
      fs.rmSync(`${getDbPath(TEST_DB_COND)}${ext}`, { force: true });
    }
  }
});

test('CMV por lote: la entrega consume al costo del lote recepcionado, no al costo del producto', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente CMV Lote SA', cuit: '30-71111111-1', es_cliente: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Zapatilla CMV Lote',
      codigo: 'ZAP-CMV-LOT',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 1200,
      precio: 3000,
      udm: 'pares',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const prodTerm = ubicacionRepo.query().where('codigo', 'PROD-TERM').get().id;

    // Recepción con lote y costo de lote 100 (el costo del producto es 1200).
    opStockSvc.createOperacionStock({
      tipo: 'recepcion',
      estado: 'Confirmado',
      ubicacion_destino_id: prodTerm,
      fecha: '2026-11-20',
      lineas: [{ producto_id: prod.id, cantidad: 5, lote: 'LOTE-CMV', fecha_vencimiento: '2028-06-01', costo_unitario: 100 }],
    });
    const loteRow = new BaseRepository({ model: MODELS.lotes }).query().where('codigo', 'LOTE-CMV').get();
    assert.ok(loteRow);
    assert.equal(Number(loteRow.costo_unitario), 100);

    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 3000, alicuota_iva: 0 }],
    });

    const opEntrega = opStockRepo.query()
      .where('referencia_tipo', 'venta')
      .where('referencia_id', ventaId)
      .get();
    assert.ok(opEntrega);

    opStockSvc.confirmarOperacionStock(opEntrega.id);

    const opAfter = opStockRepo.findById(opEntrega.id);
    assert.ok(opAfter.cmv_asiento_id, 'Debe generar cmv_asiento_id en la operación de entrega');
    const cmvAsiento = getAsientoById(opAfter.cmv_asiento_id);
    const totalDebe = cmvAsiento.lineas.reduce((s, l) => s + Number(l.debe || 0), 0);
    assert.equal(totalDebe, 200);
  });
});

test('Abastecimiento de fabricación: venta confirmada sin stock crea la orden de producción por el faltante', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Fab SA', cuit: '30-71111111-1', es_cliente: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Zapatilla Fabricable',
      codigo: 'ZAP-FAB-A',
      se_fabrica: true,
      se_compra: false,
      se_vende: true,
      costo: 1000,
      precio: 2500,
      udm: 'pares',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productosRepo.query().where('plantilla_id', pltId).get();

    const ordenRepoLocal = new BaseRepository({ model: MODELS.ordenes_produccion });
    const lineaRepoLocal = new BaseRepository({ model: MODELS.orden_lineas });
    assert.equal(ordenRepoLocal.query().where('plantilla_id', pltId).all().length, 0);

    ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 3, precio_unitario: 2500, alicuota_iva: 0 }],
    });

    const ordenes = ordenRepoLocal.query().where('plantilla_id', pltId).all();
    assert.equal(ordenes.length, 1);
    assert.ok(String(ordenes[0].notas || '').includes('Abastecimiento automático'));
    const lineas = lineaRepoLocal.query().where('orden_id', ordenes[0].id).all();
    assert.equal(lineas.length, 1);
    assert.equal(Number(lineas[0].producto_id), prod.id);
    assert.equal(Number(lineas[0].cantidad), 3);
  });
});

test('Lote en líneas de compra/venta: recepción de producto requiere_lote con lote cargado en la línea', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Lote SA', cuit: '30-72222222-5', es_proveedor: 1 });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Lote SA', cuit: '30-71111111-1', es_cliente: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Pegamento Loteado',
      codigo: 'PEG-LOTE',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      requiere_lote: true,
      costo: 100,
      precio: 300,
      udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productosRepo.query().where('plantilla_id', pltId).get();
    const depCentral = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get();
    assert.ok(depCentral?.id);

    const compraId = compraSvc.createCompra({
      contacto_id: provId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmado',
      recibir_inmediato: true,
      lineas: [{
        producto_id: prod.id,
        cantidad: 5,
        precio_unitario: 100,
        alicuota_iva: 0,
        lote: 'L-UNI-1',
        fecha_vencimiento: '2028-01-01',
      }],
    });
    assert.ok(compraId);

    const quantLote = new BaseRepository({ model: MODELS.stock_quants }).query()
      .where('producto_id', prod.id)
      .where('ubicacion_id', depCentral.id)
      .where('lote', 'L-UNI-1')
      .get();
    assert.ok(quantLote);
    assert.equal(Number(quantLote.cantidad), 5);

    const compraLinea = new BaseRepository({ model: MODELS.compra_lineas }).query().where('compra_id', compraId).get();
    assert.equal(compraLinea.lote, 'L-UNI-1');
    assert.equal(compraLinea.fecha_vencimiento, '2028-01-01');

    // La venta con lote en su línea propaga el lote a la operación de entrega.
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 300, alicuota_iva: 0, lote: 'L-UNI-1' }],
    });
    const opEntrega = operacionesStockRepo.query()
      .where('referencia_tipo', 'venta')
      .where('referencia_id', ventaId)
      .get();
    assert.ok(opEntrega);
    const opLinea = opStockLineasRepo.query().where('operacion_id', opEntrega.id).get();
    assert.equal(opLinea.lote, 'L-UNI-1');
  });
});

test('Numeración única: venta/compra duplicada en tipo, punto de venta y número se rechaza', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Dup SA', cuit: '30-71111111-1', es_cliente: 1 });
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Dup SA', cuit: '30-72222222-5', es_proveedor: 1 });

    const mkVenta = () => ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FX',
      punto_venta: '0001',
      numero: 'FX 0001-00000077',
      estado: 'Borrador',
      lineas: [{ descripcion: 'X', cantidad: 1, precio_unitario: 100, alicuota_iva: 0 }],
    });
    assert.ok(mkVenta());
    assert.throws(() => mkVenta(), /Ya existe un comprobante FX FX 0001-00000077/);

    const mkCompra = () => compraSvc.createCompra({
      contacto_id: provId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      punto_venta: '0002',
      numero: 'FC-X 0002-00000055',
      estado: 'Borrador',
      lineas: [{ descripcion: 'Y', cantidad: 1, precio_unitario: 50, alicuota_iva: 0 }],
    });
    assert.ok(mkCompra());
    assert.throws(() => mkCompra(), /Ya existe un comprobante INT FC-X 0002-00000055/);
  });
});

test('Paginación server-side: listVentas paginado excluye archivadas por defecto y trae KPIs', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Pag SA', cuit: '30-71111111-1', es_cliente: 1 });
    const mk = (numero, estado, total) => ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FX',
      numero,
      estado,
      lineas: [{ descripcion: 'X', cantidad: 1, precio_unitario: total, alicuota_iva: 0 }],
    });
    const v1 = mk('FX 0001-00000101', 'Confirmada', 1000);
    const v2 = mk('FX 0001-00000102', 'Confirmada', 500);
    ventaSvc.archivarVenta(v2, true);
    mk('FX 0001-00000103', 'Borrador', 200);

    const pag = ventaSvc.listVentas({ pagination: { page: 1, pageSize: 1, search: '', sortBy: null, sortDir: 'DESC' } });
    assert.equal(pag.total, 2);
    assert.equal(pag.items.length, 1);
    assert.equal(pag.kpis.confirmadas_total, 1000);
    assert.equal(pag.kpis.presupuestos, 1);
    assert.equal(pag.kpis.por_cobrar, 1200);

    const conArchivadas = ventaSvc.listVentas({ pagination: { page: 1, pageSize: 50, search: '', sortBy: null, sortDir: 'DESC' }, incluir_archivadas: true });
    assert.equal(conArchivadas.total, 3);
    assert.ok(conArchivadas.items.some(v => v.id === v2));
    assert.ok(v1 > 0);
  });
});

test('Categorías de contactos: alta, renombre con propagación, borrado bloqueado en uso y semilla', () => {
  withIsolatedDb((dbName) => {
    const catRepo = new BaseRepository({ model: MODELS.categorias_contactos });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Categoría', categoria: 'Mayorista', es_cliente: 1 });

    // Al reejecutar la semilla como en el arranque, la categoría ya usada queda en el catálogo.
    seedBase(getConnection(dbName));
    assert.ok(catRepo.query().where('nombre', 'Mayorista').get());

    const creada = contactoSvc.createCategoriaContacto({ nombre: '  Minorista  ', descripcion: 'Venta al detalle' });
    assert.equal(creada.nombre, 'Minorista');
    assert.throws(() => contactoSvc.createCategoriaContacto({ nombre: 'minorista' }), /Ya existe/);

    contactoSvc.updateContacto(cliId, { nombre: 'Cliente Categoría', categoria: 'Minorista' });
    const lista = contactoSvc.listCategoriasContactos();
    assert.equal(lista.find(c => c.nombre === 'Minorista').cantidad_contactos, 1);
    assert.throws(() => contactoSvc.deleteCategoriaContacto(creada.id), /contactos con ella/);

    const renombrada = contactoSvc.updateCategoriaContacto(creada.id, { nombre: 'Minorista Premium' });
    assert.equal(renombrada.nombre, 'Minorista Premium');
    assert.equal(contactoSvc.getContactoById(cliId).contacto.categoria || contactoSvc.getContactoById(cliId).categoria || '', 'Minorista Premium');

    contactoSvc.updateContacto(cliId, { nombre: 'Cliente Categoría', categoria: '' });
    assert.equal(contactoSvc.deleteCategoriaContacto(creada.id), true);
    assert.equal(catRepo.findById(creada.id), null);
  });
});

test('Líneas duplicadas mismo producto y lote se consolidan en ventas, compras y órdenes de compra', () => {
  withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Dup SA', cuit: '30-74444444-2', es_cliente: 1 });
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Dup SA', cuit: '30-75555555-6', es_proveedor: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Producto Dup', codigo: 'DUP-1', se_fabrica: false, se_compra: true, se_vende: true,
      costo: 500, precio: 1000, udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FX',
      estado: 'Confirmada',
      lineas: [
        { producto_id: prod.id, cantidad: 2, precio_unitario: 1000, lote: 'L-DUP', alicuota_iva: 0 },
        { producto_id: prod.id, cantidad: 3, precio_unitario: 1000, lote: 'L-DUP', alicuota_iva: 0 },
        { producto_id: prod.id, cantidad: 1, precio_unitario: 1000, lote: 'L-OTRO', alicuota_iva: 0 },
      ],
    });
    const ventaLineas = ventaSvc.getVentaById(ventaId).lineas;
    assert.equal(ventaLineas.length, 2);
    assert.equal(Number(ventaLineas.find(l => l.lote === 'L-DUP').cantidad), 5);

    const compraId = compraSvc.createCompra({
      contacto_id: provId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Borrador',
      lineas: [
        { producto_id: prod.id, cantidad: 2, precio_unitario: 500, lote: 'L-DUP', alicuota_iva: 0 },
        { producto_id: prod.id, cantidad: 4, precio_unitario: 500, lote: 'L-DUP', alicuota_iva: 0 },
      ],
    });
    const compraLineas = compraSvc.getCompraById(compraId).lineas;
    assert.equal(compraLineas.length, 1);
    assert.equal(Number(compraLineas[0].cantidad), 6);

    const ocId = ocSvc.createOrdenCompra({
      proveedor_id: provId,
      lineas: [
        { producto_id: prod.id, cantidad: 2, precio_unitario: 500, alicuota_iva: 0 },
        { producto_id: prod.id, cantidad: 3, precio_unitario: 500, alicuota_iva: 0 },
      ],
    });
    const ocLineas = ocSvc.getOrdenCompraById(ocId).lineas;
    assert.equal(ocLineas.length, 1);
    assert.equal(Number(ocLineas[0].cantidad), 5);
  });
});
