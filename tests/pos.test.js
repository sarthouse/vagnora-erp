import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import { ESTADOS_CAJA_SESION, ESTADOS_VENTA, ESTADOS_COBRO } from '../src/core/stateMachine.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as posSvc from '../src/modules/pos/services/posService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';
import net from 'node:net';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const serialRepo = new BaseRepository({ model: MODELS.stock_seriales });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const cajaMovRepo = new BaseRepository({ model: MODELS.caja_movimientos });
const impresoraRepo = new BaseRepository({ model: MODELS.impresoras_config });

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { ENV } from '../src/config/env.js';

test('POS E2E: apertura de caja, búsqueda por código de barras, venta multipago con baja de stock, movimientos y arqueo', async () => {
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({
      nombre: 'Caja Mostrador',
      tipo: 'caja',
      moneda: 'ARS',
      saldo_inicial: 0,
      activa: 1,
    });
    const bancoId = cuentaRepo.create({
      nombre: 'Banco Galicia',
      tipo: 'banco',
      moneda: 'ARS',
      saldo_inicial: 0,
      activa: 1,
    });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS', nombre: 'Local Mostrador', tipo: 'interna' });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Casco Integral',
      codigo: 'CAS-01',
      tipo: 'almacenable',
      se_vende: 1,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, {
      sku: 'CAS-01',
      codigo_barras: '7791234567890',
      precio: 10000,
    });

    // Ingresar 10 unidades en la ubicación del POS
    opStockSvc.createOperacionStock({
      tipo: 'ingreso',
      ubicacion_destino_id: ubiId,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 10 }],
    });

    // Abrir sesión POS
    const sesion = posSvc.abrirSesionPos({
      cuenta_id: cajaId,
      ubicacion_id: ubiId,
      saldo_inicial: 5000,
    });
    assert.equal(sesion.estado, ESTADOS_CAJA_SESION.ABIERTA);
    assert.equal(Number(sesion.saldo_esperado_efectivo), 5000);

    // Bloquea segunda sesión abierta sobre la misma caja
    assert.throws(
      () => posSvc.abrirSesionPos({ cuenta_id: cajaId, saldo_inicial: 0 }),
      /ya tiene una sesión POS abierta/i,
    );

    // Búsqueda por código de barras exacto
    const found = posSvc.buscarProductosPos({ q: '7791234567890', ubicacion_id: ubiId });
    assert.equal(found.length, 1);
    assert.equal(found[0].exact_match, true);
    assert.equal(found[0].stock_disponible, 10);

    // Procesar venta POS (2 unidades = $20.000, pago mixto $12.000 efectivo + $8.000 transferencia)
    const ventaRes = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id,
      caracter: 'interno',
      tipo_comprobante: 'FX',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 10000, alicuota_iva: 21 }],
      pagos: [
        { cuenta_id: cajaId, metodo: 'Efectivo', monto: 12000 },
        { cuenta_id: bancoId, metodo: 'Transferencia', monto: 8000 },
      ],
    });

    assert.equal(ventaRes.venta.estado, ESTADOS_VENTA.ENTREGADA);
    const cobro = cobroRepo.findById(ventaRes.cobro_id);
    assert.equal(cobro.estado, ESTADOS_COBRO.CONFIRMADO);
    assert.equal(Number(cobro.monto), 20000);

    // Stock bajó de 10 a 8
    const afterStock = posSvc.buscarProductosPos({ q: '7791234567890', ubicacion_id: ubiId });
    assert.equal(afterStock[0].stock_disponible, 8);

    // Movimientos manuales: +1000 ingreso, -2500 retiro
    posSvc.registrarMovimientoCajaPos(sesion.id, { tipo: 'ingreso', monto: 1000, concepto: 'Cambio' });
    const movRes = posSvc.registrarMovimientoCajaPos(sesion.id, { tipo: 'retiro', monto: 2500, concepto: 'Flete' });
    // Esperado = 5000 + 12000 + 1000 - 2500 = 15500
    assert.equal(Number(movRes.sesion.saldo_esperado_efectivo), 15500);

    // Cerrar caja con $15.300 contado -> diferencia -$200
    const closed = posSvc.cerrarSesionPos(sesion.id, { saldo_contado_efectivo: 15300, observaciones: 'Faltante menor' });
    assert.equal(closed.sesion.estado, ESTADOS_CAJA_SESION.CERRADA);
    assert.equal(Number(closed.sesion.diferencia_arqueo), -200);

    // StateMachine bloquea re-cierre
    assert.throws(
      () => posSvc.cerrarSesionPos(sesion.id, { saldo_contado_efectivo: 15300 }),
      /Transición inválida/i,
    );
  });
});

test('POS aislamiento multiempresa en caja_sesiones', async () => {
  await withIsolatedDb(() => {
    const emp2Id = empresaRepo.create({
      nombre: 'Sucursal Norte',
      razon_social: 'Sucursal Norte SRL',
      cuit: '30733333339',
      condicion_iva: 'responsable_inscripto',
      activa: 1,
    });

    const ses1 = runWithEmpresa(1, () => {
      const c1 = cuentaRepo.create({ nombre: 'Caja Emp1', tipo: 'caja', moneda: 'ARS', activa: 1 });
      return posSvc.abrirSesionPos({ cuenta_id: c1, saldo_inicial: 1000 });
    });

    runWithEmpresa(emp2Id, () => {
      assert.equal(posSvc.getSesionAbierta(), null);
      assert.equal(posSvc.listSesionesPos().length, 0);
      const c2 = cuentaRepo.create({ nombre: 'Caja Emp2', tipo: 'caja', moneda: 'ARS', activa: 1 });
      const ses2 = posSvc.abrirSesionPos({ cuenta_id: c2, saldo_inicial: 2500 });
      assert.notEqual(ses2.id, ses1.id);
      assert.equal(posSvc.listSesionesPos().length, 1);
    });
  });
});

test('POS: venta con lote y series escaneadas (buscador, lookup por serie y entrega)', async () => {
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({ nombre: 'Caja Lote Serie', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS-LS', nombre: 'Local Lote Serie', tipo: 'interna' });

    const pltRes = prodSvc.createPlantilla({
      nombre: 'Taladro Lote Serie',
      codigo: 'TAL-LS-01',
      tipo: 'almacenable',
      se_vende: 1,
      se_compra: 1,
      udm: 'unidades',
      requiere_lote: 1,
      requiere_serial: 1,
      costo: 3000,
      precio: 5000,
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'TAL-LS-01', codigo_barras: '7790000001234', precio: 5000 });

    opStockSvc.createOperacionStock({
      tipo: 'recepcion',
      ubicacion_destino_id: ubiId,
      estado: 'Confirmado',
      lineas: [{
        producto_id: prod.id, cantidad: 2, udm: 'unidades', costo_unitario: 3000,
        lote: 'LOTE-POS-1', fecha_vencimiento: '2028-06-01', seriales: ['SN-POS-1', 'SN-POS-2'],
      }],
    });

    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 });

    const found = posSvc.buscarProductosPos({ q: '7790000001234', ubicacion_id: ubiId });
    assert.equal(found.length, 1);
    assert.equal(found[0].requiere_serial, 1);
    assert.equal(found[0].requiere_lote, 1);
    assert.equal(found[0].lotes.length, 1);
    assert.equal(found[0].lotes[0].lote, 'LOTE-POS-1');
    assert.ok(found[0].lotes[0].lote_id, 'el lote disponible trae su id');
    const loteId = found[0].lotes[0].lote_id;

    const porSerie = posSvc.buscarSerialPos('sn-pos-1');
    assert.ok(porSerie, 'el lookup por serie encuentra la unidad (sin importar mayúsculas)');
    assert.equal(Number(porSerie.producto_id), prod.id);
    assert.equal(porSerie.lote, 'LOTE-POS-1');
    assert.equal(porSerie.estado, 'en_stock');

    const base = {
      caja_sesion_id: sesion.id,
      caracter: 'interno',
      tipo_comprobante: 'FX',
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 10000 }],
    };

    await assert.rejects(
      () => posSvc.procesarVentaPos({
        ...base,
        lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 5000, alicuota_iva: 21, seriales: ['SN-POS-1', 'SN-POS-2'] }],
      }),
      /lote/i,
    );

    await assert.rejects(
      () => posSvc.procesarVentaPos({
        ...base,
        lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 5000, alicuota_iva: 21, lote_id: loteId, lote: 'LOTE-POS-1' }],
      }),
      /serie/i,
    );

    const res = await posSvc.procesarVentaPos({
      ...base,
      lineas: [{
        producto_id: prod.id, cantidad: 2, precio_unitario: 5000, alicuota_iva: 21,
        lote_id: loteId, lote: 'LOTE-POS-1', seriales: ['SN-POS-1', 'SN-POS-2'],
      }],
    });
    assert.equal(res.venta.estado, ESTADOS_VENTA.ENTREGADA);

    const detalleVenta = ventaSvc.getVentaById(res.venta_id);
    assert.deepEqual((detalleVenta.seriales || []).map(s => s.codigo).sort(), ['SN-POS-1', 'SN-POS-2']);
    assert.equal(detalleVenta.lineas[0].lote, 'LOTE-POS-1');

    const series = serialRepo.query().where('producto_id', prod.id).all();
    assert.ok(series.every(s => s.estado === 'vendido'), 'las series quedan vendidas');

    const after = posSvc.buscarProductosPos({ q: '7790000001234', ubicacion_id: ubiId });
    assert.equal(after[0].stock_disponible, 0);
  });
});

function esperarHasta(fn, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const inicio = Date.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (Date.now() - inicio > timeoutMs) return reject(new Error('Tiempo de espera agotado'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

test('POS: cobro mixto con fiado a cliente identificado y bloqueo de venta sin stock', async () => {
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({ nombre: 'Caja Fiado', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const bancoId = cuentaRepo.create({ nombre: 'Banco Fiado', tipo: 'banco', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS-FI', nombre: 'Local Fiado', tipo: 'interna' });
    const clienteId = contactoRepo.create({
      nombre: 'Cliente Fiado POS', tipo: 'persona', condicion_iva: 'responsable_inscripto', es_cliente: 1, es_proveedor: 0,
    });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Fiado', codigo: 'FI-01', tipo: 'almacenable', se_vende: 1, udm: 'unidades', precio: 5000,
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'FI-01', precio: 5000 });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 5 }],
    });

    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 1000 });
    const linea = [{ producto_id: prod.id, cantidad: 2, precio_unitario: 5000, alicuota_iva: 21 }];

    await assert.rejects(
      () => posSvc.procesarVentaPos({
        caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX', lineas: linea,
        pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 3000 }],
      }),
      /coincidir/,
    );

    await assert.rejects(
      () => posSvc.procesarVentaPos({
        caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX', lineas: linea, permitir_fiado: true,
        pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 3000 }],
      }),
      /cliente identificado/,
    );

    const res = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id, contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', lineas: linea,
      permitir_fiado: true,
      pagos: [
        { cuenta_id: cajaId, metodo: 'Efectivo', monto: 3000 },
        { cuenta_id: bancoId, metodo: 'Transferencia', monto: 2000 },
      ],
    });
    assert.equal(res.total_pagado, 5000);
    assert.equal(res.saldo_pendiente, 5000);
    assert.equal(Number(cobroRepo.findById(res.cobro_id).monto), 5000);
    assert.equal(Number(res.sesion.total_ventas), 10000);
    assert.equal(Number(res.sesion.total_cobrado_efectivo), 3000);
    assert.equal(Number(res.sesion.total_cobrado_otros), 2000);
    assert.equal(Number(res.sesion.saldo_esperado_efectivo), 4000);

    const plt2Id = prodSvc.createPlantilla({
      nombre: 'Producto Escaso', codigo: 'ESC-01', tipo: 'almacenable', se_vende: 1, udm: 'unidades', precio: 1000,
    });
    const prod2 = productoRepo.query().where('plantilla_id', plt2Id).get();
    productoRepo.update(prod2.id, { sku: 'ESC-01', precio: 1000 });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado',
      lineas: [{ producto_id: prod2.id, cantidad: 1 }],
    });

    await assert.rejects(
      () => posSvc.procesarVentaPos({
        caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX',
        lineas: [{ producto_id: prod2.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 21 }],
        pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 2000 }],
      }),
      /Sin stock suficiente/,
    );

    empresaRepo.update(1, { pos_bloquear_sin_stock: 0 });
    const sinBloqueo = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ producto_id: prod2.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 2000 }],
    });
    assert.ok(sinBloqueo.venta_id, 'con el bloqueo apagado la venta sin stock pasa');
  });
});

test('POS: tickets de la sesión, anulación con reverso de cobro y stock, NC con devolución y arqueo por denominaciones', async () => {
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({ nombre: 'Caja Tickets', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS-TK', nombre: 'Local Tickets', tipo: 'interna' });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Tickets', codigo: 'TK-01', tipo: 'almacenable', se_vende: 1, udm: 'unidades', precio: 1000,
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'TK-01', precio: 1000 });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 10 }],
    });

    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 500 });
    const vender = (cantidad) => posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ producto_id: prod.id, cantidad, precio_unitario: 1000, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: cantidad * 1000 }],
    });

    const v1 = await vender(2);
    let tickets = posSvc.listVentasSesionPos(sesion.id);
    assert.equal(tickets.length, 1);
    assert.equal(Number(tickets[0].total), 2000);
    assert.equal(Number(tickets[0].cobrado), 2000);

    const anulada = posSvc.anularVentaPos(v1.venta_id, { motivo: 'Error de carga' });
    assert.equal(anulada.estado, 'Anulada');
    assert.equal(cobroRepo.findById(v1.cobro_id).estado, 'Anulado');
    assert.equal(Number(anulada.sesion.total_ventas), 0);
    assert.equal(Number(anulada.sesion.total_cobrado_efectivo), 0);
    assert.equal(Number(anulada.sesion.saldo_esperado_efectivo), 500);
    tickets = posSvc.listVentasSesionPos(sesion.id);
    assert.equal(tickets.length, 1, 'el ticket anulado sigue en el listado de la sesión');
    assert.equal(tickets[0].estado, 'Anulada');
    const stockTrasAnular = posSvc.buscarProductosPos({ q: 'TK-01', ubicacion_id: ubiId });
    assert.equal(stockTrasAnular[0].stock_disponible, 10, 'el stock volvió tras anular');

    assert.throws(() => posSvc.anularVentaPos(v1.venta_id, {}), /ya está anulada/i);

    const v2 = await vender(3);
    const ncRes = posSvc.notaCreditoPos(v2.venta_id, { monto_devolucion: 3000, metodo: 'Efectivo' });
    assert.equal(ncRes.nc.clase_documento, 'nota_credito');
    assert.equal(ncRes.nc.estado, 'Confirmada');
    assert.equal(Number(ncRes.total_nc), 3000);
    assert.equal(Number(ncRes.monto_devolucion), 3000);
    assert.equal(Number(ncRes.sesion.total_ventas), 0);
    assert.equal(Number(ncRes.sesion.total_cobrado_efectivo), 0);
    assert.equal(Number(ncRes.sesion.saldo_esperado_efectivo), 500);
    const stockTrasNc = posSvc.buscarProductosPos({ q: 'TK-01', ubicacion_id: ubiId });
    assert.equal(stockTrasNc[0].stock_disponible, 10, 'la NC devolvió la mercadería al stock');
    const retiroNc = cajaMovRepo.query().where('caja_sesion_id', sesion.id).where('tipo', 'retiro').all()
      .find(m => String(m.concepto || '').includes('Devolución NC'));
    assert.ok(retiroNc, 'la devolución quedó como movimiento de caja');
    assert.equal(Number(retiroNc.monto), 3000);

    const cerrada = posSvc.cerrarSesionPos(sesion.id, {
      arqueo: [
        { denominacion: 1000, cantidad: 1 },
        { denominacion: 500, cantidad: 2 },
      ],
    });
    assert.equal(Number(cerrada.sesion.saldo_contado_efectivo), 2000);
    assert.equal(Number(cerrada.sesion.diferencia_arqueo), 1500);
    const arqueoGuardado = JSON.parse(cerrada.sesion.arqueo_json);
    assert.equal(arqueoGuardado.reduce((s, d) => s + d.subtotal, 0), 2000);

    assert.throws(() => posSvc.anularVentaPos(v2.venta_id, {}), /caja.*cerrada/i);
  });
});

test('POS: impresión térmica ESC/POS con pulso de cajón por TCP y respaldo sin impresora', async (t) => {
  // PG Fase 1: print_jobs.payload_raw es TEXT y Postgres no admite el byte
  // NUL del pulso ESC/POS (\\x1B\\x70\\x00…); pasa a bytea/encoding en Fase 2.
  if (ENV.DB_DRIVER === 'pg') {
    t.skip('ESC/POS payload_raw con NUL no representable en TEXT PG (Fase 2)');
    return;
  }
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({ nombre: 'Caja Termica', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS-TM', nombre: 'Local Termica', tipo: 'interna' });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Termica', codigo: 'TM-01', tipo: 'almacenable', se_vende: 1, udm: 'unidades', precio: 2500,
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'TM-01', precio: 2500 });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 4 }],
    });
    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 });
    const venta = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 2500, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 2500 }],
    });

    const sinImpresora = await posSvc.imprimirTicketPos(venta.venta_id, {});
    assert.equal(sinImpresora.modo, 'sin_impresora');
    const cajonSin = await posSvc.abrirCajonPos({});
    assert.equal(cajonSin.modo, 'sin_impresora');

    const recibidos = [];
    const server = net.createServer((socket) => {
      socket.on('data', (chunk) => recibidos.push(Buffer.from(chunk)));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const puerto = server.address().port;
      impresoraRepo.create({
        nombre: 'Termica Mostrador', rol: 'ticket', lenguaje: 'ESC_POS', driver: 'tcp_ip',
        destino: `127.0.0.1:${puerto}`, puerto, es_default: 1, activa: 1,
      });

      const imp = await posSvc.imprimirTicketPos(venta.venta_id, { abrir_cajon: true });
      assert.equal(imp.modo, 'termica');
      await esperarHasta(() => Buffer.concat(recibidos).toString('latin1').includes('TOTAL'));
      const bytes1 = Buffer.concat(recibidos);
      assert.ok(bytes1.includes(0x1b) && bytes1.includes(0x70), 'el trabajo trae el pulso de cajón ESC p');

      const antes = Buffer.concat(recibidos).length;
      const cajon = await posSvc.abrirCajonPos({});
      assert.equal(cajon.modo, 'termica');
      await esperarHasta(() => Buffer.concat(recibidos).length > antes);
      const bytes2 = Buffer.concat(recibidos).subarray(antes);
      assert.ok(bytes2.includes(0x1b) && bytes2.includes(0x70), 'el comando suelto abre el cajón');
    } finally {
      server.close();
    }
  });
});

test('POS: descuento y precio editable por linea, y venta sin stock con permiso por operacion', async () => {
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({ nombre: 'Caja Descuento', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS-DC', nombre: 'Local Descuento', tipo: 'interna' });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Descuento', codigo: 'DC-01', tipo: 'almacenable', se_vende: 1, udm: 'unidades', precio: 1000,
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'DC-01', precio: 1000 });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 2 }],
    });
    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 });

    // Sin stock y sin permiso: bloquea (hay 2, se piden 5)
    await assert.rejects(
      () => posSvc.procesarVentaPos({
        caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX',
        lineas: [{ producto_id: prod.id, cantidad: 5, precio_unitario: 1000, alicuota_iva: 21 }],
        pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 5000 }],
      }),
      /Sin stock suficiente/,
    );

    // Con permiso por operacion, precio cambiado y descuento del 10%: total 5 * 2000 * 0.9 = 9000
    const res = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX', permitir_sin_stock: true,
      lineas: [{ producto_id: prod.id, cantidad: 5, precio_unitario: 2000, descuento_pct: 10, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 9000 }],
    });
    assert.equal(Number(res.venta.total), 9000);
    assert.equal(res.saldo_pendiente, 0);
  });
});

test('POS: el medio de pago se valida segun el tipo de la cuenta destino antes de crear la venta', async () => {
  await withIsolatedDb(async () => {
    const cajaId = cuentaRepo.create({ nombre: 'Caja Metodo', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const bancoId = cuentaRepo.create({ nombre: 'Banco Metodo', tipo: 'banco', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-POS-MP', nombre: 'Local Metodo', tipo: 'interna' });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Metodo', codigo: 'MP-01', tipo: 'almacenable', se_vende: 1, udm: 'unidades', precio: 1000,
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'MP-01', precio: 1000 });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 5 }],
    });
    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 });
    const ventaRepoLocal = new BaseRepository({ model: MODELS.ventas });
    const ventasAntes = ventaRepoLocal.query().all().length;

    await assert.rejects(
      () => posSvc.procesarVentaPos({
        caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX',
        lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
        pagos: [{ cuenta_id: bancoId, metodo: 'Efectivo', monto: 1000 }],
      }),
      /solo admite: Transferencia, Cheque, Tarjeta de Débito, Tarjeta de Crédito/i,
    );
    assert.equal(ventaRepoLocal.query().all().length, ventasAntes, 'no debe crearse la venta si el medio no es valido para la cuenta');

    const res = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id, caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: bancoId, metodo: 'Tarjeta de Crédito', monto: 1000 }],
    });
    assert.equal(Number(res.venta.total), 1000);
    assert.equal(res.saldo_pendiente, 0);
  });
});

test('POS: medio de pago por defecto y tope de Consumidor Final configuran el contexto', async () => {
  await withIsolatedDb(async () => {
    let ctx = posSvc.getContextoPos();
    assert.equal(ctx.pos_config.medio_pago_defecto, 'Efectivo');
    assert.equal(ctx.pos_config.tope_consumidor_final, 0);

    updateEmpresaConfig({ pos_medio_pago_defecto: 'Transferencia', pos_tope_consumidor_final: 250000 });
    ctx = posSvc.getContextoPos();
    assert.equal(ctx.pos_config.medio_pago_defecto, 'Transferencia');
    assert.equal(ctx.pos_config.tope_consumidor_final, 250000);

    // Un medio que no esta en el catalogo vuelve al efectivo por defecto.
    updateEmpresaConfig({ pos_medio_pago_defecto: 'MetodoInexistente' });
    ctx = posSvc.getContextoPos();
    assert.equal(ctx.pos_config.medio_pago_defecto, 'Efectivo');
  });
});
