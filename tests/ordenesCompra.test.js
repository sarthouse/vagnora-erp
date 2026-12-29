import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import * as ocSvc from '../src/modules/compras/services/ordenCompraService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import * as opSvc from '../src/modules/mrp/services/produccionService.js';
import * as pedSvc from '../src/modules/mrp/services/requerimientoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { domainBus } from '../src/core/eventBus.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const compraRepo = new BaseRepository({ model: MODELS.compras });

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Abastecimiento Retail (Venta) genera Orden de Compra en Borrador y conversión a Factura de Compra', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Retail SA', cuit: '30-74444444-2', es_proveedor: 1 });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Retail SA', cuit: '30-75555555-6', es_cliente: 1 });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Cordón Importado',
      codigo: 'CORD-1',
      proveedor_id: provId,
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 200,
      precio: 500,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const comprasAntes = compraRepo.query().count();

    // Venta Confirmada con faltante de 6 unidades -> debe disparar OC en Borrador, NO Compra fiscal
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 6, udm: 'unidades', precio_unitario: 500, alicuota_iva: 0 }],
    });

    assert.equal(compraRepo.query().count(), comprasAntes, 'No debe crear Compra fiscal en abastecimiento automático');
    const ocs = ocSvc.listOrdenesCompra({ proveedor_id: provId });
    assert.equal(ocs.length, 1);
    assert.equal(ocs[0].estado, 'Borrador');
    assert.equal(ocs[0].origen_tipo, 'venta');
    assert.equal(ocs[0].origen_id, ventaId);

    // Enviar OC -> Enviada
    ocSvc.enviarOrdenCompra(ocs[0].id);
    assert.equal(ocSvc.getOrdenCompraById(ocs[0].id).orden.estado, 'Enviada');

    // Convertir OC a Factura de Compra -> Facturada y compra vinculada
    const conv = ocSvc.convertirOrdenCompraACompra(ocs[0].id, {
      caracter: 'interno',
      estado: 'Confirmado',
      recibir_inmediato: true,
    });
    assert.ok(conv.compra_id);
    const ocAfter = ocSvc.getOrdenCompraById(ocs[0].id).orden;
    assert.equal(ocAfter.estado, 'Facturada');
    assert.equal(ocAfter.compra_id, conv.compra_id);

    const cmpDet = compraSvc.getCompraById(conv.compra_id);
    assert.equal(cmpDet.compra.orden_compra_id, ocs[0].id);
    assert.equal(cmpDet.lineas[0].cantidad, 6);
  });
});

test('Abastecimiento Producción genera Orden de Compra en Borrador sin ensuciar Compras fiscales', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Cuero SA', cuit: '30-76666667-8', es_proveedor: 1 });
    const insPltId = prodSvc.createPlantilla({
      nombre: 'Cuero Vacuno OC',
      codigo: 'CUERO-OC',
      proveedor_id: provId,
      se_fabrica: false,
      se_compra: true,
      se_vende: false,
      costo: 1000,
      udm: 'unidades',
    });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();

    const ptPltId = prodSvc.createPlantilla({
      nombre: 'Bota OC',
      codigo: 'BOTA-OC',
      se_fabrica: true,
      se_compra: false,
      se_vende: true,
      precio: 15000,
      udm: 'pares',
    });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();

    const recId = recetaSvc.createReceta({
      plantilla_id: ptPltId,
      nombre: 'Receta Bota OC',
      activa: true,
    });
    recetaSvc.addRecetaLinea(recId, {
      producto_id: insProd.id,
      coeficiente: 2,
      udm_receta: 'unidades',
    });

    const comprasAntes = compraRepo.query().count();
    const ordenId = opSvc.createOrden({
      plantilla_id: ptPltId,
      receta_id: recId,
      fecha_inicio: '2026-11-22',
      lineas: [{ producto_id: ptProd.id, cantidad: 5 }],
    });

    assert.equal(compraRepo.query().count(), comprasAntes);
    const ocs = ocSvc.listOrdenesCompra({ proveedor_id: provId });
    assert.equal(ocs.length, 1);
    assert.equal(ocs[0].origen_tipo, 'orden');
    assert.equal(ocs[0].origen_id, ordenId);
    assert.equal(ocs[0].estado, 'Borrador');
  });
});

test('Lanzar orden desde requerimiento: insumo marcado Comprado no genera OC duplicada', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Cuero Comprado SA', cuit: '30-76666668-6', es_proveedor: 1 });
    const insPltId = prodSvc.createPlantilla({
      nombre: 'Cuero Vacuno Comprado',
      codigo: 'CUERO-COMP',
      proveedor_id: provId,
      se_fabrica: false,
      se_compra: true,
      se_vende: false,
      costo: 1000,
      udm: 'unidades',
    });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();

    const ptPltId = prodSvc.createPlantilla({
      nombre: 'Bota Comprada',
      codigo: 'BOTA-COMP',
      se_fabrica: true,
      se_compra: false,
      se_vende: true,
      precio: 15000,
      udm: 'pares',
    });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();

    const recId = recetaSvc.createReceta({ plantilla_id: ptPltId, nombre: 'Receta Bota Comprada', activa: true });
    recetaSvc.addRecetaLinea(recId, { producto_id: insProd.id, coeficiente: 2, udm_receta: 'unidades' });

    // Requerimiento confirmado con el único insumo ya encargado por fuera (tilde Comprado),
    // sin stock en DEP-CENTRAL: al lanzar, el faltante NO debe generar una OC duplicada.
    const creado = pedSvc.createRequerimiento({
      plantilla_id: ptPltId,
      receta_id: recId,
      estado: 'Confirmado',
      lineas: [{ producto_id: ptProd.id, cantidad: 5 }],
    });
    const reqId = typeof creado === 'object' ? (creado.id ?? creado.requerimiento_id) : creado;
    const det = pedSvc.getRequerimientoDetalle(reqId);
    assert.equal(det.snapshot.length, 1);
    pedSvc.toggleSnapshotComprado(det.snapshot[0].id, true);

    const ordenId = opSvc.createOrden({
      plantilla_id: ptPltId,
      receta_id: recId,
      requerimiento_id: reqId,
      fecha_inicio: '2026-11-22',
    });

    assert.ok(ordenId, 'la orden se crea igual');
    assert.equal(pedSvc.getRequerimientoDetalle(reqId).requerimiento.estado, 'En Producción');
    assert.equal(ocSvc.listOrdenesCompra({ proveedor_id: provId }).length, 0, 'sin OC automática para el insumo marcado Comprado');
  });
});

test('Reparto en tareas: bulk crea órdenes con lote propio, valida pendiente y el ingreso entra con ese lote', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Reparto SA', cuit: '30-76666667-8', es_proveedor: 1 });
    const insPltId = prodSvc.createPlantilla({
      nombre: 'Cuero Reparto',
      codigo: 'CUERO-REP',
      proveedor_id: provId,
      se_fabrica: false,
      se_compra: true,
      se_vende: false,
      costo: 1000,
      udm: 'unidades',
    });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();

    const ptPltId = prodSvc.createPlantilla({
      nombre: 'Bota Reparto',
      codigo: 'BOTA-REP',
      se_fabrica: true,
      se_compra: false,
      se_vende: true,
      requiere_lote: 1,
      precio: 15000,
      udm: 'pares',
    });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();

    const recId = recetaSvc.createReceta({ plantilla_id: ptPltId, nombre: 'Receta Bota Reparto', activa: true });
    recetaSvc.addRecetaLinea(recId, { producto_id: insProd.id, coeficiente: 2, udm_receta: 'unidades' });

    const creado = pedSvc.createRequerimiento({
      plantilla_id: ptPltId,
      receta_id: recId,
      estado: 'Confirmado',
      lineas: [{ producto_id: ptProd.id, cantidad: 10 }],
    });
    const reqId = typeof creado === 'object' ? (creado.id ?? creado.requerimiento_id) : creado;
    const detReq = pedSvc.getRequerimientoDetalle(reqId);
    const anio = new Date().getFullYear();
    const codigoReq = detReq.requerimiento.codigo;
    assert.equal(codigoReq, `REQ-${anio}-000001`);

    const created = opSvc.crearOrdenesDesdeRequerimiento(reqId, [
      { lineas: [{ producto_id: ptProd.id, cantidad: 4 }] },
      { lineas: [{ producto_id: ptProd.id, cantidad: 6 }] },
    ]);
    assert.equal(created.length, 2);
    assert.equal(created[0].lote_personalizado, '', 'sin lote explícito: el ingreso usa el código de la orden');
    assert.equal(created[0].cantidad, 4);
    assert.equal(created[1].lote_personalizado, '');
    assert.equal(created[1].cantidad, 6);
    assert.notEqual(created[0].codigo, created[1].codigo);
    const mBase = created[0].codigo.match(new RegExp(`^OP-${anio}-(\\d+)-A$`));
    assert.ok(mBase, `código de la primera tarea con año y sufijo: ${created[0].codigo}`);
    assert.equal(created[1].codigo, `OP-${anio}-${mBase[1]}-B`, 'la segunda tarea comparte la base y suma el sufijo B');
    assert.equal(pedSvc.getRequerimientoDetalle(reqId).requerimiento.estado, 'En Producción');

    // Cada lote generó su OC del mismo proveedor (fragmentación visible, sin stock).
    assert.equal(ocSvc.listOrdenesCompra({ proveedor_id: provId }).length, 2);

    // Ni una unidad más: el pendiente ya quedó repartido completo.
    assert.throws(
      () => opSvc.crearOrdenesDesdeRequerimiento(reqId, [{ lote_personalizado: `${codigoReq}-Z`, lineas: [{ producto_id: ptProd.id, cantidad: 1 }] }]),
      /supera el pendiente/,
    );
    // Ni un lote custom repetido dentro del reparto.
    assert.throws(
      () => opSvc.crearOrdenesDesdeRequerimiento(reqId, [
        { lote_personalizado: 'LOTE-DUP', lineas: [{ producto_id: ptProd.id, cantidad: 1 }] },
        { lote_personalizado: 'LOTE-DUP', lineas: [{ producto_id: ptProd.id, cantidad: 1 }] },
      ]),
      /está repetido en el reparto/,
    );

    // El ingreso de terminado de la tarea A entra al quant con su lote y vínculo a la orden;
    // el estado del requerimiento se deriva de los ingresos (sin registro de entregas aparte).
    const ingresoA = opSvc.registrarIngresoParcialOrden(created[0].id, {
      fecha: '2026-11-22',
      lineas: [{ producto_id: ptProd.id, cantidad: 4 }],
    });
    assert.ok(ingresoA.operacion_id > 0);
    const detParcial = pedSvc.getRequerimientoDetalle(reqId);
    assert.equal(detParcial.requerimiento.estado, 'Entrega Parcial');
    assert.equal(Number(detParcial.pendiente.lineas[0].pendiente), 6, 'pendiente = requerido − ingresado por las órdenes');
    const prodTerm = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'PROD-TERM').get();
    const quant = new BaseRepository({ model: MODELS.stock_quants }).query()
      .where('producto_id', ptProd.id).where('ubicacion_id', prodTerm.id).where('lote', created[0].codigo).get();
    assert.ok(quant, 'quant en PROD-TERM con el lote = código de la orden de la tarea');
    assert.equal(Number(quant.cantidad), 4);
    const loteRow = new BaseRepository({ model: MODELS.lotes }).query()
      .where('producto_id', ptProd.id).where('codigo', created[0].codigo).get();
    assert.equal(Number(loteRow.orden_id), Number(created[0].id), 'el lote queda vinculado a su orden');

    // Al ingresar la tarea B completa, el requerimiento pasa solo a Entregado.
    opSvc.registrarIngresoParcialOrden(created[1].id, {
      fecha: '2026-11-23',
      lineas: [{ producto_id: ptProd.id, cantidad: 6 }],
    });
    const detFinal = pedSvc.getRequerimientoDetalle(reqId);
    assert.equal(detFinal.requerimiento.estado, 'Entregado');
    assert.equal(detFinal.requerimiento.compl, '2026-11-23');
    assert.equal(Number(detFinal.pendiente.total), 0);

    // La orden simple siguiente consume el correlativo inmediato, sin sufijo.
    const ordenSiguiente = opSvc.createOrden({
      plantilla_id: ptPltId,
      receta_id: recId,
      fecha_inicio: '2026-11-22',
      lineas: [{ producto_id: ptProd.id, cantidad: 1 }],
    });
    const detSiguiente = opSvc.getOrdenDetalle(ordenSiguiente);
    assert.equal(
      detSiguiente.orden.codigo,
      `OP-${anio}-${String(Number(mBase[1]) + 1).padStart(mBase[1].length, '0')}`,
      'el reparto consumió un solo número y la orden simple sigue sin sufijo',
    );
    assert.equal(detSiguiente.orden.lote_personalizado || '', '', 'sin lote explícito ni heredado del requerimiento');
  });
});

test('Faltante sin proveedor: nace OC borrador «Proveedor a definir» bloqueada hasta asignar el real', () => {
  withIsolatedDb(() => {
    const provRealId = contactoSvc.createContacto({ nombre: 'Proveedor Real SA', cuit: '30-76666669-4', es_proveedor: 1 });
    const insPltId = prodSvc.createPlantilla({
      nombre: 'Cuero Sin Proveedor',
      codigo: 'CUERO-SP',
      proveedor_id: null,
      se_fabrica: false,
      se_compra: true,
      se_vende: false,
      costo: 300,
      udm: 'unidades',
    });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();

    const ptPltId = prodSvc.createPlantilla({
      nombre: 'Bota Sin Proveedor',
      codigo: 'BOTA-SP',
      se_fabrica: true,
      se_compra: false,
      se_vende: true,
      precio: 15000,
      udm: 'pares',
    });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();

    const recId = recetaSvc.createReceta({ plantilla_id: ptPltId, nombre: 'Receta Bota SP', activa: true });
    recetaSvc.addRecetaLinea(recId, { producto_id: insProd.id, coeficiente: 2, udm_receta: 'unidades' });

    const creado = pedSvc.createRequerimiento({
      plantilla_id: ptPltId,
      receta_id: recId,
      estado: 'Confirmado',
      lineas: [{ producto_id: ptProd.id, cantidad: 5 }],
    });
    const reqId = typeof creado === 'object' ? (creado.id ?? creado.requerimiento_id) : creado;

    const ordenId = opSvc.createOrden({
      plantilla_id: ptPltId,
      receta_id: recId,
      requerimiento_id: reqId,
      fecha_inicio: '2026-11-22',
    });
    assert.ok(ordenId);

    const placeholderId = ocSvc.asegurarProveedorADefinir();
    const ocs = ocSvc.listOrdenesCompra({ proveedor_id: placeholderId });
    assert.equal(ocs.length, 1, 'una OC borrador del placeholder con el faltante');
    assert.equal(ocs[0].estado, 'Borrador');
    assert.equal(Number(ocs[0].proveedor_a_definir), 1);
    assert.match(ocs[0].observaciones, /completar el proveedor real antes de enviar/);
    const detPlaceholder = ocSvc.getOrdenCompraById(ocs[0].id);
    assert.equal(detPlaceholder.lineas[0].cantidad, 10);
    assert.equal(Number(detPlaceholder.lineas[0].precio_unitario), 300, 'precio provisorio de catálogo');

    // Candados: ni enviar ni convertir a compra con el placeholder.
    assert.throws(() => ocSvc.enviarOrdenCompra(ocs[0].id), /proveedor real antes de enviar/);
    assert.throws(() => ocSvc.convertirOrdenCompraACompra(ocs[0].id, {}), /proveedor real antes de facturar/);
    // Y el contacto sistema no se puede eliminar.
    assert.throws(() => contactoSvc.deleteContacto(placeholderId), /no se puede eliminar/);

    // Tarifa del proveedor real → al asignarlo, los precios provisorios se recalculan.
    new BaseRepository({ model: MODELS.producto_proveedores }).create({
      plantilla_id: insPltId,
      producto_id: insProd.id,
      contacto_id: provRealId,
      precio: 250,
      cantidad_minima: 1,
      multiplo_compra: 1,
      prioridad: 1,
      activo: 1,
    });
    ocSvc.updateOrdenCompra(ocs[0].id, { proveedor_id: provRealId });
    const detReal = ocSvc.getOrdenCompraById(ocs[0].id);
    assert.equal(Number(detReal.orden.proveedor_id), Number(provRealId));
    assert.equal(Number(detReal.orden.proveedor_a_definir), 0);
    assert.equal(Number(detReal.lineas[0].precio_unitario), 250, 'precio recalculado con la tarifa del proveedor real');
    assert.equal(Number(detReal.orden.total_estimado), 3025, 'total estimado con IVA: 10 x $250 x 1,21');

    ocSvc.enviarOrdenCompra(ocs[0].id);
    assert.equal(ocSvc.getOrdenCompraById(ocs[0].id).orden.estado, 'Enviada');
  });
});

test('Comprado por etapa: al lanzar solo se saltea la OC de la etapa marcada', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Etapa SA', cuit: '30-76666667-8', es_proveedor: 1 });
    const insPltId = prodSvc.createPlantilla({
      nombre: 'Cuero por Etapa OC',
      codigo: 'CUERO-ETOC',
      proveedor_id: provId,
      se_fabrica: false,
      se_compra: true,
      se_vende: false,
      costo: 1000,
      udm: 'unidades',
    });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();

    const ptPltId = prodSvc.createPlantilla({
      nombre: 'Bota por Etapa',
      codigo: 'BOTA-ETOC',
      se_fabrica: true,
      se_compra: false,
      se_vende: true,
      precio: 15000,
      udm: 'pares',
    });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();

    const recId = recetaSvc.createReceta({ plantilla_id: ptPltId, nombre: 'Receta Bota Etapa', activa: true });
    const corteId = recetaSvc.addRecetaEtapa(recId, { nombre: 'Corte', orden: 1, dias_estimados: 1, costo_unidad: 10 });
    const armadoId = recetaSvc.addRecetaEtapa(recId, { nombre: 'Armado', orden: 2, dias_estimados: 1, costo_unidad: 10 });
    recetaSvc.addRecetaLinea(recId, { producto_id: insProd.id, coeficiente: 2, udm_receta: 'unidades', receta_etapa_id: corteId });
    recetaSvc.addRecetaLinea(recId, { producto_id: insProd.id, coeficiente: 1, udm_receta: 'unidades', receta_etapa_id: armadoId });

    const creado = pedSvc.createRequerimiento({
      plantilla_id: ptPltId,
      receta_id: recId,
      estado: 'Confirmado',
      lineas: [{ producto_id: ptProd.id, cantidad: 5 }],
    });
    const reqId = typeof creado === 'object' ? (creado.id ?? creado.requerimiento_id) : creado;
    const det = pedSvc.getRequerimientoDetalle(reqId);
    assert.equal(det.snapshot.length, 2, 'snapshot por etapa: Corte y Armado');
    const filaCorte = det.snapshot.find((s) => s.etapa_nombre === 'Corte');
    pedSvc.toggleSnapshotComprado(filaCorte.id, true);

    const ordenId = opSvc.createOrden({
      plantilla_id: ptPltId,
      receta_id: recId,
      requerimiento_id: reqId,
      fecha_inicio: '2026-11-22',
    });
    assert.ok(ordenId);
    const ocs = ocSvc.listOrdenesCompra({ proveedor_id: provId });
    assert.equal(ocs.length, 1, 'solo la etapa no comprada genera OC');
    const ocDet = ocSvc.getOrdenCompraById(ocs[0].id);
    assert.equal(ocDet.lineas.length, 1);
    assert.equal(Number(ocDet.lineas[0].cantidad), 5, 'faltante de Armado: 5 pares x coeficiente 1 (Corte ya comprado: 10)');
  });
});

test('OC: cambiar proveedor real por otro recalcula precios de línea con la tarifa nueva', () => {
  withIsolatedDb(() => {
    const provAId = contactoSvc.createContacto({ nombre: 'Proveedor A SA', cuit: '30-76666667-8', es_proveedor: 1 });
    const provBId = contactoSvc.createContacto({ nombre: 'Proveedor B SA', cuit: '30-74444444-2', es_proveedor: 1 });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Insumo Cambio Prov',
      codigo: 'INS-CP',
      proveedor_id: provAId,
      se_fabrica: false,
      se_compra: true,
      se_vende: false,
      costo: 300,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const ppRepo = new BaseRepository({ model: MODELS.producto_proveedores });
    ppRepo.create({ plantilla_id: pltId, producto_id: prod.id, contacto_id: provAId, precio: 250, cantidad_minima: 1, multiplo_compra: 1, prioridad: 1, activo: 1 });
    ppRepo.create({ plantilla_id: pltId, producto_id: prod.id, contacto_id: provBId, precio: 200, cantidad_minima: 1, multiplo_compra: 1, prioridad: 1, activo: 1 });

    const ocId = ocSvc.createOrdenCompra({
      proveedor_id: provAId,
      lineas: [{ producto_id: prod.id, descripcion: 'Insumo', cantidad: 10, precio_unitario: 250, udm: 'unidades' }],
    });
    assert.equal(Number(ocSvc.getOrdenCompraById(ocId).lineas[0].precio_unitario), 250);

    ocSvc.updateOrdenCompra(ocId, { proveedor_id: provBId });
    const det = ocSvc.getOrdenCompraById(ocId);
    assert.equal(Number(det.orden.proveedor_id), Number(provBId));
    assert.equal(Number(det.lineas[0].precio_unitario), 200, 'precio recalculado con la tarifa del proveedor nuevo');
  });
});

test('Aviso al taller: crear con etapa de taller emite evento con enlace y reasignar emite el del nuevo taller', () => {
  withIsolatedDb(() => {
    const eventos = [];
    domainBus.on('orden.etapa_taller_asignada', (p) => eventos.push(p), { id: 'test-taller-asignada' });

    const taller1Id = contactoSvc.createContacto({ nombre: 'Taller Uno SA', cuit: '30-76666667-8', es_taller: 1, email: 'uno@ejemplo.com' });
    const taller2Id = contactoSvc.createContacto({ nombre: 'Taller Dos SA', cuit: '30-74444444-2', es_taller: 1, email: 'dos@ejemplo.com' });
    const insPltId = prodSvc.createPlantilla({
      nombre: 'Cuero Aviso', codigo: 'CUERO-AV', proveedor_id: null, se_fabrica: false, se_compra: true, se_vende: false, costo: 100, udm: 'unidades',
    });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();
    const ptPltId = prodSvc.createPlantilla({
      nombre: 'Bota Aviso', codigo: 'BOTA-AV', se_fabrica: true, se_compra: false, se_vende: true, precio: 15000, udm: 'pares',
    });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();
    const recId = recetaSvc.createReceta({ plantilla_id: ptPltId, nombre: 'Receta Aviso', activa: true });
    const etapaId = recetaSvc.addRecetaEtapa(recId, { nombre: 'Aparado', orden: 1, dias_estimados: 2, costo_unidad: 50, taller_id: taller1Id });
    recetaSvc.addRecetaLinea(recId, { producto_id: insProd.id, coeficiente: 1, udm_receta: 'unidades', receta_etapa_id: etapaId });

    const ordenId = opSvc.createOrden({
      plantilla_id: ptPltId, receta_id: recId, fecha_inicio: '2026-11-22',
      lineas: [{ producto_id: ptProd.id, cantidad: 3 }],
    });
    assert.ok(ordenId);
    assert.equal(eventos.length, 1, 'un evento por taller al crear');
    assert.equal(Number(eventos[0].taller_id), Number(taller1Id));
    assert.match(eventos[0].enlace_taller, /^\/portal\/[0-9a-f]{48}$/);
    const token1 = eventos[0].enlace_taller.split('/').pop();
    const enlaceRow = new BaseRepository({ model: MODELS.portal_enlaces }).query().where('token', token1).get();
    assert.ok(enlaceRow, 'el enlace quedó persistido');
    assert.equal(Number(enlaceRow.entidad_id), Number(eventos[0].etapa.id));
    assert.equal(Number(enlaceRow.contacto_id), Number(taller1Id));

    // Sin cambio de taller no hay aviso nuevo; al reasignar, sí (y con enlace del nuevo taller).
    opSvc.updateOrdenEtapa(eventos[0].etapa.id, { taller_id: taller1Id });
    assert.equal(eventos.length, 1);
    opSvc.updateOrdenEtapa(eventos[0].etapa.id, { taller_id: taller2Id });
    assert.equal(eventos.length, 2, 'reasignar avisa al taller nuevo');
    assert.equal(Number(eventos[1].taller_id), Number(taller2Id));
    assert.notEqual(eventos[1].enlace_taller, eventos[0].enlace_taller);
  });
});

test('Fase 3 declarativo: snapshot al confirmar compra y al enviar orden de compra', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Snapshot SA', cuit: '30-72222222-5', es_proveedor: 1, telefono: '11-5555-0000', email: 'prov@example.com' });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Suela Snapshot',
      codigo: 'SUE-9',
      proveedor_id: provId,
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 100,
      precio: 250,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const ocId = ocSvc.createOrdenCompra({
      proveedor_id: provId,
      fecha_entrega_est: '2026-12-20',
      estado: 'Enviada',
      lineas: [{ producto_id: prod.id, descripcion: 'Suela', cantidad: 4, precio_unitario: 100, udm: 'unidades' }],
    });
    const ocRepoLocal = new BaseRepository({ model: MODELS.ordenes_compra });
    const ocRow = ocRepoLocal.findById(ocId);
    assert.ok(ocRow.snapshot_json, 'la OC creada como Enviada debe congelar snapshot');
    const snapOc = JSON.parse(ocRow.snapshot_json);
    assert.equal(snapOc.doc.numero, ocRow.numero);
    assert.equal(snapOc.lineas[0].codigo, prod.sku || snapOc.lineas[0].codigo);

    const compraId = compraSvc.createCompra({
      contacto_id: provId,
      caracter: 'interno',
      tipo_comprobante: 'FC-X',
      estado: 'Confirmado',
      numero_remito_proveedor: 'REM-778',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 100, alicuota_iva: 0 }],
    });
    const compraRow = compraRepo.findById(compraId);
    assert.equal(compraRow.numero_remito_proveedor, 'REM-778');
    assert.ok(compraRow.snapshot_json, 'la compra confirmada debe congelar snapshot');
    const snapCompra = JSON.parse(compraRow.snapshot_json);
    assert.equal(snapCompra.doc.numero_remito_proveedor, 'REM-778');
    assert.equal(snapCompra.doc.proveedor_nombre, 'Proveedor Snapshot SA');
    assert.equal(snapCompra.lineas[0].codigo, prod.sku || '');
  });
});

test('Fase 6 snapshot: operación confirmada y liquidación confirmada congelan snapshot_json', () => {
  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Op SA', cuit: '30-73333333-9', es_proveedor: 1 });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Suela Op',
      codigo: 'SUE-OP',
      proveedor_id: provId,
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 100,
      precio: 250,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const opId = opStockSvc.createOperacionStock({
      tipo: 'recepcion',
      fecha: '2026-12-15',
      contacto_id: provId,
      patente: 'AA123BB',
      bultos: 2,
      codigo_seguimiento: 'TRK-1',
      lineas: [{ producto_id: prod.id, descripcion: 'Suela', lote: 'LOTE-OP-1', cantidad: 10, udm: 'unidades' }],
    });
    const opRepoLocal = new BaseRepository({ model: MODELS.operaciones_stock });
    const opRow = opRepoLocal.findById(opId);
    assert.ok(opRow.snapshot_json, 'la operación confirmada debe tener snapshot');
    const snapOp = JSON.parse(opRow.snapshot_json);
    assert.equal(snapOp.doc.patente, 'AA123BB');
    assert.equal(snapOp.doc.codigo_seguimiento, 'TRK-1');
    assert.equal(snapOp.lineas[0].lote, 'LOTE-OP-1');
    assert.equal(snapOp.lineas[0].codigo, prod.sku || '');
  });
});

test('Requerimiento: updatePedido recalcula snapshot de insumos, createOrden pasa pedido a En Producción y OP usa fallback producto_proveedores', () => {
  const prodProvRepo = new BaseRepository({ model: MODELS.producto_proveedores });

  withIsolatedDb(() => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Tarifa MRP', es_proveedor: 1 });
    const insPltId = prodSvc.createPlantilla({
      nombre: 'Hilo Encerado',
      codigo: 'HILO-ENC',
      proveedor_id: null,
      se_fabrica: false,
      se_compra: true,
      se_vende: false,
      costo: 300,
      udm: 'unidades',
    });
    const insProd = productoRepo.query().where('plantilla_id', insPltId).get();
    prodProvRepo.create({
      plantilla_id: insPltId,
      producto_id: insProd.id,
      contacto_id: provId,
      precio: 320,
      cantidad_minima: 1,
      multiplo_compra: 1,
      prioridad: 1,
      activo: 1,
    });

    const ptPltId = prodSvc.createPlantilla({
      nombre: 'Zapato Requerimiento',
      codigo: 'ZAP-REQ',
      se_fabrica: true,
      se_compra: false,
      se_vende: true,
      precio: 20000,
      udm: 'pares',
    });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();

    const recId = recetaSvc.createReceta({
      plantilla_id: ptPltId,
      nombre: 'Receta Zapato Req',
      activa: true,
    });
    recetaSvc.addRecetaLinea(recId, {
      producto_id: insProd.id,
      coeficiente: 2,
      udm_receta: 'unidades',
    });

    const { id: pedId } = pedSvc.createPedido({
      plantilla_id: ptPltId,
      receta_id: recId,
      estado: 'Borrador',
      lineas: [{ producto_id: ptProd.id, cantidad: 3 }],
    });

    let det = pedSvc.getPedidoDetalle(pedId);
    assert.equal(det.snapshot.length, 1);
    assert.equal(det.snapshot[0].cantidad_requerida, 6);

    pedSvc.updatePedido(pedId, {
      estado: 'Confirmado',
      lineas: [{ producto_id: ptProd.id, cantidad: 5 }],
    });
    det = pedSvc.getPedidoDetalle(pedId);
    assert.equal(det.pedido.estado, 'Confirmado');
    assert.equal(det.snapshot[0].cantidad_requerida, 10, 'updatePedido debe recalcular snapshot');

    const ordenId = opSvc.createOrden({
      plantilla_id: ptPltId,
      pedido_id: pedId,
      receta_id: recId,
      fecha_inicio: '2026-12-20',
    });

    det = pedSvc.getPedidoDetalle(pedId);
    assert.equal(det.pedido.estado, 'En Producción', 'createOrden debe pasar el pedido a En Producción');

    const ocs = ocSvc.listOrdenesCompra({ proveedor_id: provId });
    assert.equal(ocs.length, 1, 'debe generar OC usando fallback producto_proveedores');
    assert.equal(ocs[0].origen_tipo, 'orden');
    assert.equal(ocs[0].origen_id, ordenId);
    const ocDet = ocSvc.getOrdenCompraById(ocs[0].id);
    assert.equal(ocDet.lineas[0].cantidad, 10);
  });
});
