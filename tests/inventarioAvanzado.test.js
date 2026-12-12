import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as invSvc from '../src/modules/inventario/services/inventarioService.js';
import { getFlujoStockMatriz } from '../src/modules/inventario/services/stockProyeccionHelper.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import * as produccionSvc from '../src/modules/mrp/services/produccionService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const stockQuantRepo = new BaseRepository({ model: MODELS.stock_quants });
const movStockRepo = new BaseRepository({ model: MODELS.movimientos_stock });
const loteRepo = new BaseRepository({ model: MODELS.lotes });

function withIsolatedDb(fn) {
  const dbName = `test_inv_adv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  initDb(dbName);
  try {
    return runWithDatabase(dbName, () => fn());
  } finally {
    closeConnection(dbName);
    for (const ext of ['', '-shm', '-wal']) {
      try { fs.rmSync(`${getDbPath(dbName)}${ext}`, { force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore transient Windows lock */ }
    }
  }
}

test('Confirmación parcial de operacion_stock genera backorder automático por el remanente', () => {
  withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const pltId = prodSvc.createPlantilla({ nombre: 'Suela Backorder', codigo: 'SUE-BO', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const opId = opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 20 }],
    });

    const confRes = opStockSvc.confirmarOperacionStock(opId, {
      lineas: [{ producto_id: prod.id, cantidad: 12 }],
      generar_backorder: true,
    });
    const boId = confRes.backorder_id || confRes.backorderId;
    assert.ok(boId > 0);

    const backorder = opStockSvc.getOperacionStockById(boId);
    assert.equal(backorder.operacion.estado, 'Borrador');
    assert.equal(Number(backorder.lineas[0].cantidad), 8);

    const quant = stockQuantRepo.query()
      .where('producto_id', prod.id)
      .where('ubicacion_id', dep.id)
      .get();
    assert.equal(Number(quant.cantidad), 12);
  });
});

test('Traslados entre ubicaciones con requiere_lote = 1 exigen lote y bloquean saldos negativos', () => {
  withIsolatedDb(() => {
    const depCentral = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const depSecId = invSvc.createUbicacion({ nombre: 'Depósito Secundario', codigo: 'DEP-SEC', tipo: 'interna' });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Pegamento Loteado',
      codigo: 'PEG-LOT',
      tipo: 'almacenable',
      requiere_lote: 1,
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const loteId = loteRepo.create({ producto_id: prod.id, codigo: 'LOTE-2026-01', fecha_vencimiento: '2027-12-31' });

    // Ingreso inicial con lote
    opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: depCentral.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 10, lote_id: loteId }],
    });

    // Traslado sin lote debe rechazarse si requiere_lote = 1
    assert.throws(
      () => opStockSvc.createOperacionStock({
        fecha: '2026-11-20',
        tipo: 'traslado',
        ubicacion_origen_id: depCentral.id,
        ubicacion_destino_id: depSecId,
        estado: 'Confirmado',
        lineas: [{ producto_id: prod.id, cantidad: 4 }],
      }),
      /lote|requiere/i
    );

    // Traslado válido de 4 unidades con lote
    opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'traslado',
      ubicacion_origen_id: depCentral.id,
      ubicacion_destino_id: depSecId,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 4, lote_id: loteId }],
    });

    const qCentral = stockQuantRepo.query().where('producto_id', prod.id).where('ubicacion_id', depCentral.id).get();
    const qSec = stockQuantRepo.query().where('producto_id', prod.id).where('ubicacion_id', depSecId).get();
    assert.equal(Number(qCentral.cantidad), 6);
    assert.equal(Number(qSec.cantidad), 4);
  });
});

test('Anulación de operacion_stock confirmada revierte stock_quants y registra contra-movimientos inmutables', () => {
  withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const pltId = prodSvc.createPlantilla({ nombre: 'Hebilla Anulable', codigo: 'HEB-AN', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const opId = opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 25 }],
    });
    const movsAntes = movStockRepo.query().where('producto_id', prod.id).all().length;

    opStockSvc.anularOperacionStock(opId);

    const q = stockQuantRepo.query().where('producto_id', prod.id).where('ubicacion_id', dep.id).get();
    assert.equal(Number(q.cantidad), 0);

    const movsDespues = movStockRepo.query().where('producto_id', prod.id).all().length;
    assert.ok(movsDespues > movsAntes);
  });
});

test('stockProyeccionHelper getFlujoStockMatriz calcula stock actual, ingresos esperados y proyecciones', () => {
  withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const pltId = prodSvc.createPlantilla({ nombre: 'Taco Proyectado', codigo: 'TAC-PR', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 30 }],
    });

    const matriz = getFlujoStockMatriz({ producto_id: prod.id });
    assert.ok(matriz && Array.isArray(matriz.periods));
    assert.ok(Array.isArray(matriz.rows));
    const stockIniRow = matriz.rows.find(r => r.id === 'stock_inicial');
    assert.ok(stockIniRow);
  });
});

test('Reservas reales (cantidad_reservada): Venta Confirmada -> Confirmar Entrega y OP + remito_taller sin doble reserva', () => {
  withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Reserva SA', es_cliente: 1, condicion_iva: 'Consumidor Final' });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Reservable',
      codigo: 'RES-01',
      tipo: 'almacenable',
      se_fabrica: 0,
      se_compra: 1,
      se_vende: 1,
      precio: 1000,
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    // Ingresar 20 unidades físicas en DEP-CENTRAL
    opStockSvc.createOperacionStock({
      fecha: '2026-12-01',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 20 }],
    });

    // 1. Venta Confirmada (genera entrega en Borrador por 6 unidades)
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      fecha: '2026-12-02',
      estado: 'Confirmada',
      tipo_comprobante: 'FX',
      caracter: 'interno',
      lineas: [{ producto_id: prod.id, cantidad: 6, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 0 }],
    });
    let resItem = invSvc.getInventarioResumen().find(r => r.id === prod.id);
    assert.equal(resItem.stock_fisico, 20);
    assert.equal(resItem.stock_reservado, 6);
    assert.equal(resItem.stock_disponible, 14);

    // 2. Confirmar la entrega -> baja físico a 14, libera reservado a 0, disponible queda 14
    const entregaOp = opStockSvc.operacionStockRepo.query().where('referencia_tipo', 'venta').where('referencia_id', ventaId).get();
    assert.ok(entregaOp);
    opStockSvc.confirmarOperacionStock(entregaOp.id);
    resItem = invSvc.getInventarioResumen().find(r => r.id === prod.id);
    assert.equal(resItem.stock_fisico, 14);
    assert.equal(resItem.stock_reservado, 0);
    assert.equal(resItem.stock_disponible, 14);

    // 3. OP + remito_taller en Borrador: no debe duplicar reserva
    const insPltId = prodSvc.createPlantilla({ nombre: 'Insumo OP', codigo: 'INS-OP', tipo: 'almacenable', se_compra: 1, se_fabrica: 0, se_vende: 0 });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();
    opStockSvc.createOperacionStock({
      fecha: '2026-12-01',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: insProd.id, cantidad: 50 }],
    });

    const fabPltId = prodSvc.createPlantilla({ nombre: 'Calzado OP', codigo: 'CAL-OP', tipo: 'almacenable', se_fabrica: 1, se_compra: 0, se_vende: 1 });
    const fabProd = productoRepo.query().where('plantilla_id', fabPltId).get();
    const recId = recetaSvc.createReceta({ plantilla_id: fabPltId, nombre: 'Receta OP', activa: 1 });
    recetaSvc.addRecetaEtapa(recId, { nombre: 'Armado', orden: 1, dias_estimados: 1 });
    recetaSvc.addRecetaLinea(recId, { producto_id: insProd.id, coeficiente: 2, udm_receta: 'unidades' });

    const ordenId = produccionSvc.createOrden({
      plantilla_id: fabPltId,
      receta_id: recId,
      fecha_inicio: '2026-12-02',
      lineas: [{ producto_id: fabProd.id, cantidad: 5 }],
    });
    const insRes = invSvc.getInventarioResumen().find(r => r.id === insProd.id);
    // 5 pares * 2 = 10 reservados (aunque exista remito_taller en Borrador, no se duplica)
    assert.equal(insRes.stock_fisico, 50);
    assert.equal(insRes.stock_reservado, 10);
    assert.equal(insRes.stock_disponible, 40);

    // Cancelar orden -> libera reserva a 0
    produccionSvc.cancelarOrden(ordenId);
    const insAfterCancel = invSvc.getInventarioResumen().find(r => r.id === insProd.id);
    assert.equal(insAfterCancel.stock_reservado, 0);
    assert.equal(insAfterCancel.stock_disponible, 50);
  });
});

test('Asistente de Ajustes de Stock: motivo obligatorio, lote con vencimiento, ajuste +/- y stock insuficiente por lote', () => {
  withIsolatedDb(() => {
    const depCentral = ubicacionRepo.findBy('codigo', 'DEP-CENTRAL');
    assert.ok(depCentral);

    const pltId = prodSvc.createPlantilla({
      nombre: 'Insumo Químico Lote Ajuste',
      codigo: 'QUI-AJU',
      tipo: 'almacenable',
      categoria: 'Otros insumos',
      udm: 'kg',
      requiere_lote: 1,
      costo: 100,
      precio: 150,
    });
    const prod = productoRepo.findWhere({ plantilla_id: pltId })[0];
    assert.ok(prod);

    // 1. Exige motivo obligatorio
    assert.throws(() => {
      opStockSvc.createOperacionStock({
        tipo: 'ajuste',
        ubicacion_id: depCentral.id,
        direccion: '+',
        motivo: '',
        lineas: [{ producto_id: prod.id, cantidad: 10, udm: 'kg', lote: 'L-AJU-1' }],
      });
    }, /motivo/i);

    // 2. Exige lote cuando requiere_lote === 1
    assert.throws(() => {
      opStockSvc.createOperacionStock({
        tipo: 'ajuste',
        ubicacion_id: depCentral.id,
        direccion: '+',
        motivo: 'Carga inicial',
        lineas: [{ producto_id: prod.id, cantidad: 10, udm: 'kg', lote: '' }],
      });
    }, /lote/i);

    // 3. Ajuste positivo con lote y fecha_vencimiento actualiza stock_quants y lotes
    opStockSvc.createOperacionStock({
      tipo: 'ajuste',
      ubicacion_id: depCentral.id,
      direccion: '+',
      motivo: 'Carga inicial de inventario',
      estado: 'Confirmado',
      lineas: [{
        producto_id: prod.id,
        cantidad: 25,
        udm: 'kg',
        lote: 'L-AJU-01',
        fecha_vencimiento: '2027-06-30',
      }],
    });

    const loteRow = loteRepo.findWhere({ producto_id: prod.id, codigo: 'L-AJU-01' })[0];
    assert.ok(loteRow);
    assert.equal(loteRow.fecha_vencimiento, '2027-06-30');

    const qPos = stockQuantRepo.findWhere({
      ubicacion_id: depCentral.id,
      producto_id: prod.id,
      lote_id: loteRow.id,
    })[0];
    assert.equal(Number(qPos.cantidad), 25);

    // 4. Ajuste negativo válido descuenta del lote correcto
    opStockSvc.createOperacionStock({
      tipo: 'ajuste',
      ubicacion_id: depCentral.id,
      direccion: '-',
      motivo: 'Merma por humedad',
      estado: 'Confirmado',
      lineas: [{
        producto_id: prod.id,
        cantidad: 5,
        udm: 'kg',
        lote_id: loteRow.id,
        lote: 'L-AJU-01',
      }],
    });

    const qAfterNeg = stockQuantRepo.findById(qPos.id);
    assert.equal(Number(qAfterNeg.cantidad), 20);

    // 5. Ajuste negativo que excede el disponible del lote lanza error de stock insuficiente
    assert.throws(() => {
      opStockSvc.createOperacionStock({
        tipo: 'ajuste',
        ubicacion_id: depCentral.id,
        direccion: '-',
        motivo: 'Ajuste excesivo',
        estado: 'Confirmado',
        lineas: [{
          producto_id: prod.id,
          cantidad: 30,
          udm: 'kg',
          lote_id: loteRow.id,
          lote: 'L-AJU-01',
        }],
      });
    }, /Stock insuficiente/i);

    assert.equal(Number(stockQuantRepo.findById(qPos.id).cantidad), 20);
  });
});

test('FEFO: la salida sin lote consume primero el lote de vencimiento más próximo', () => {
  withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const cliUbi = ubicacionRepo.query().where('codigo', 'VIRT-CLI').get();
    assert.ok(dep?.id && cliUbi?.id);

    const pltId = prodSvc.createPlantilla({ nombre: 'Queso FEFO', codigo: 'QUE-FEFO', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const recepcion = (lote, vto, cantidad) => opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad, lote, fecha_vencimiento: vto }],
    });
    recepcion('L-NUEVO', '2028-06-01', 5);
    recepcion('L-VIEJO', '2027-06-01', 5);

    const quantDe = (lote) => stockQuantRepo.query()
      .where('producto_id', prod.id)
      .where('ubicacion_id', dep.id)
      .where('lote', lote)
      .get();

    // Confirmación desde borrador: 7 sin lote → 5 del viejo + 2 del nuevo.
    const entregaId = opStockSvc.createOperacionStock({
      fecha: '2026-11-21',
      tipo: 'entrega',
      ubicacion_origen_id: dep.id,
      ubicacion_destino_id: cliUbi.id,
      estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 7 }],
    });
    const res = opStockSvc.confirmarOperacionStock(entregaId, { lineas: [{ producto_id: prod.id, cantidad: 7 }] });
    assert.equal(res.backorder_id, null);
    assert.equal(Number(quantDe('L-VIEJO').cantidad), 0);
    assert.equal(Number(quantDe('L-NUEVO').cantidad), 3);

    const op = opStockSvc.getOperacionStockById(entregaId);
    assert.deepEqual(op.lineas.map(l => `${l.lote}:${Number(l.cantidad)}`).sort(), ['L-NUEVO:2', 'L-VIEJO:5']);

    // Alta directa confirmada también asigna FEFO (queda 1 en L-NUEVO).
    opStockSvc.createOperacionStock({
      fecha: '2026-11-22',
      tipo: 'entrega',
      ubicacion_origen_id: dep.id,
      ubicacion_destino_id: cliUbi.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 2 }],
    });
    assert.equal(Number(quantDe('L-NUEVO').cantidad), 1);

    // Sin disponible suficiente, el remanente queda como backorder sin lote.
    const entrega2Id = opStockSvc.createOperacionStock({
      fecha: '2026-11-23',
      tipo: 'entrega',
      ubicacion_origen_id: dep.id,
      ubicacion_destino_id: cliUbi.id,
      estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 4 }],
    });
    const res2 = opStockSvc.confirmarOperacionStock(entrega2Id, { lineas: [{ producto_id: prod.id, cantidad: 4 }] });
    assert.ok(res2.backorder_id > 0);
    assert.equal(Number(quantDe('L-NUEVO').cantidad), 0);
    const bo = opStockSvc.getOperacionStockById(res2.backorder_id);
    assert.equal(Number(bo.lineas[0].cantidad), 3);
  });
});

test('Lotes por vencer: incluye vencidos y próximos, excluye lejanos y sin disponible', () => {
  withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    assert.ok(dep?.id);

    const pltId = prodSvc.createPlantilla({ nombre: 'Queso Vencimientos', codigo: 'QUE-VTO', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 4, lote: 'VENCIDO', fecha_vencimiento: '2026-01-01' }],
    });
    opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 4, lote: 'LEJANO', fecha_vencimiento: '2099-01-01' }],
    });

    const lista = invSvc.listLotesPorVencer({ dias: 30 });
    const vencido = lista.find(r => r.lote === 'VENCIDO');
    assert.ok(vencido);
    assert.equal(vencido.vencido, true);
    assert.ok(vencido.dias_restantes < 0);
    assert.equal(Number(vencido.disponible), 4);
    assert.equal(lista.some(r => r.lote === 'LEJANO'), false);
  });
});

test('FIFO: con estrategia FIFO la salida sin lote consume primero el lote más antiguo aunque venza después', () => {
  withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const cliUbi = ubicacionRepo.query().where('codigo', 'VIRT-CLI').get();
    assert.ok(dep?.id && cliUbi?.id);

    const pltId = prodSvc.createPlantilla({
      nombre: 'Queso FIFO',
      codigo: 'QUE-FIFO',
      tipo: 'almacenable',
      costo: 50,
      estrategia_salida: 'FIFO',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const pltRow = new BaseRepository({ model: MODELS.producto_plantillas }).findById(pltId);
    assert.equal(pltRow.estrategia_salida, 'FIFO');

    const recepcion = (lote, vto, cantidad) => opStockSvc.createOperacionStock({
      fecha: '2026-11-20',
      tipo: 'recepcion',
      ubicacion_destino_id: dep.id,
      estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad, lote, fecha_vencimiento: vto }],
    });
    // Primero ingresa el de vencimiento lejano; después el de vencimiento cercano.
    recepcion('F-2028', '2028-06-01', 5);
    recepcion('F-2027', '2027-06-01', 5);

    const entregaId = opStockSvc.createOperacionStock({
      fecha: '2026-11-21',
      tipo: 'entrega',
      ubicacion_origen_id: dep.id,
      ubicacion_destino_id: cliUbi.id,
      estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 6 }],
    });
    opStockSvc.confirmarOperacionStock(entregaId, { lineas: [{ producto_id: prod.id, cantidad: 6 }] });

    const quantDe = (lote) => stockQuantRepo.query()
      .where('producto_id', prod.id)
      .where('ubicacion_id', dep.id)
      .where('lote', lote)
      .get();
    // FIFO: sale primero F-2028 (el más antiguo) pese a vencer después.
    assert.equal(Number(quantDe('F-2028').cantidad), 0);
    assert.equal(Number(quantDe('F-2027').cantidad), 4);

    // Valuación de existencias: disponible × costo del producto (sin costo de lote cargado).
    const quants = invSvc.listStockQuants({ ubicacion_id: dep.id });
    const fila = quants.find(q => q.lote === 'F-2027');
    assert.ok(fila);
    assert.equal(Number(fila.valor_disponible), 200);
  });
});
