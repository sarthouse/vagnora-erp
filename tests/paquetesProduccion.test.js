import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import * as ocSvc from '../src/modules/compras/services/ordenCompraService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import * as configSvc from '../src/modules/base/services/configService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { ProduccionService } from '../src/modules/mrp/services/produccionService.js';
import {
  createProductoProveedor,
  resolverPrecioCompra,
  listPresentacionesPorTarifa,
} from '../src/modules/comercial/services/condicionesComercialesService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const quantRepo = new BaseRepository({ table: 'stock_quants' });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const empleadoRepo = new BaseRepository({ model: MODELS.empleados });

function crearInsumo({ nombre, codigo, proveedor_id, costo = 10 }) {
  const pltId = prodSvc.createPlantilla({
    nombre, codigo, proveedor_id, se_fabrica: false, se_compra: true, se_vende: true,
    costo, precio: costo * 2, udm: 'unidades',
  });
  return productoRepo.query().where('plantilla_id', pltId).get();
}

function tarifaConPresentaciones(provId, prod, { multiplo = 1, presentaciones } = {}) {
  const tarifaId = createProductoProveedor({
    contacto_id: provId,
    producto_id: prod.id,
    precio: 10,
    cantidad_minima: 1,
    multiplo_compra: multiplo,
    presentaciones,
  });
  const pres = listPresentacionesPorTarifa(tarifaId);
  return { tarifaId, pres };
}

test('Paquetes: dos presentaciones resuelven precio por unidad y normalizan cantidad', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Paq SA', es_proveedor: true });
    const prod = crearInsumo({ nombre: 'Tornillos Paq', codigo: 'TOR-PAQ', proveedor_id: provId });
    const { pres } = tarifaConPresentaciones(provId, prod, {
      presentaciones: [
        { denominacion: 'Caja x12', cantidad_paquete: 12, precio_paquete: 120 },
        { denominacion: 'Caja x24', cantidad_paquete: 24, precio_paquete: 216 },
      ],
    });
    const caja12 = pres.find(p => p.denominacion === 'Caja x12');
    const caja24 = pres.find(p => p.denominacion === 'Caja x24');
    assert.ok(caja12 && caja24);

    const r12 = resolverPrecioCompra({ contacto_id: provId, producto_id: prod.id, cantidad: 13, presentacion_id: caja12.id });
    assert.equal(r12.precio_unitario, 10);
    assert.equal(r12.cantidad_normalizada, 24);
    assert.equal(r12.cantidad_paquetes, 2);
    assert.equal(r12.presentacion_denominacion, 'Caja x12');

    const r24 = resolverPrecioCompra({ contacto_id: provId, producto_id: prod.id, cantidad: 13, presentacion_id: caja24.id });
    assert.equal(r24.precio_unitario, 9);
    assert.equal(r24.cantidad_normalizada, 24);

    const auto = resolverPrecioCompra({ contacto_id: provId, producto_id: prod.id, cantidad: 30, auto_presentacion: true });
    assert.equal(auto.presentacion_denominacion, 'Caja x24', 'auto elige menor costo por unidad alcanzable');
  }, 'paq_resolver');
});

test('Paquetes: compra y OC normalizan en backend con snapshot; la NC conserva la cantidad', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Paq2 SA', es_proveedor: true });
    const prod = crearInsumo({ nombre: 'Clavos Paq', codigo: 'CLA-PAQ', proveedor_id: provId });
    const { pres } = tarifaConPresentaciones(provId, prod, {
      multiplo: 5,
      presentaciones: [{ denominacion: 'Caja x12', cantidad_paquete: 12, precio_paquete: 120 }],
    });
    const caja12 = pres[0];

    // Sin presentación: manda el múltiplo de la tarifa (7 -> 10).
    const compraId = compraSvc.createCompra({
      contacto_id: provId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 7, alicuota_iva: 0 }],
    });
    let det = compraSvc.getCompraById(compraId);
    assert.equal(det.lineas[0].cantidad, 10);
    assert.equal(det.lineas[0].presentacion_id, null);

    // Confirmar también normaliza (la cantidad guardada ya venía normalizada).
    compraSvc.confirmarCompra(compraId, {});
    det = compraSvc.getCompraById(compraId);
    assert.equal(det.lineas[0].cantidad, 10);

    // Con presentación: paquetes enteros + snapshot completo.
    const compraPeq = compraSvc.createCompra({
      contacto_id: provId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 13, presentacion_id: caja12.id, alicuota_iva: 0 }],
    });
    const detPeq = compraSvc.getCompraById(compraPeq);
    assert.equal(detPeq.lineas[0].cantidad, 60, '13 -> multiplo 5 + paquete 12 = 60 (mcm)');
    assert.equal(detPeq.lineas[0].presentacion_denominacion, 'Caja x12');
    assert.equal(detPeq.lineas[0].cantidad_paquete, 12);
    assert.equal(detPeq.lineas[0].cantidad_paquetes, 5);
    assert.equal(detPeq.lineas[0].precio_paquete, 120);

    // La nota de crédito no se normaliza.
    const ncId = compraSvc.createCompra({
      contacto_id: provId, caracter: 'interno', tipo_comprobante: 'NCX', clase_documento: 'nota_credito',
      estado: 'Borrador', motivo_ajuste: 'devolucion_mercaderia', revierte_stock: false,
      lineas: [{ producto_id: prod.id, cantidad: 7, alicuota_iva: 0 }],
    });
    const detNc = compraSvc.getCompraById(ncId);
    assert.equal(detNc.lineas[0].cantidad, 7);

    // OC: misma normalización y la conversión arrastra el snapshot.
    const ocId = ocSvc.createOrdenCompra({
      proveedor_id: provId,
      lineas: [{ producto_id: prod.id, cantidad: 13, presentacion_id: caja12.id, precio_unitario: 10, udm: 'unidades' }],
    });
    const ocDet = ocSvc.getOrdenCompraById(ocId);
    assert.equal(ocDet.lineas[0].cantidad, 60);
    assert.equal(ocDet.lineas[0].presentacion_denominacion, 'Caja x12');

    const conv = ocSvc.convertirOrdenCompraACompra(ocId, { caracter: 'interno', estado: 'Borrador' });
    const compraConv = compraSvc.getCompraById(conv.compra_id);
    assert.equal(compraConv.lineas[0].cantidad, 60);
    assert.equal(compraConv.lineas[0].presentacion_denominacion, 'Caja x12');
  }, 'paq_compra');
});

test('Paquetes: la recepción ingresa unidades base y el último costo no se contamina con el paquete', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Paq3 SA', es_proveedor: true });
    const prod = crearInsumo({ nombre: 'Remaches Paq', codigo: 'REM-PAQ', proveedor_id: provId, costo: 1 });
    const { pres } = tarifaConPresentaciones(provId, prod, {
      presentaciones: [{ denominacion: 'Caja x12', cantidad_paquete: 12, precio_paquete: 120 }],
    });
    // Precio de tarifa 10/unidad; el paquete también da 10/unidad: el último
    // costo del producto debe quedar en 10, no en 120.
    compraSvc.createCompra({
      contacto_id: provId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmado',
      recibir_inmediato: true,
      lineas: [{ producto_id: prod.id, cantidad: 13, presentacion_id: pres[0].id, alicuota_iva: 0 }],
    });

    const depCentral = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get();
    const stock = Number(quantRepo.query()
      .where('ubicacion_id', depCentral.id)
      .where('producto_id', prod.id)
      .sum('cantidad') || 0);
    assert.equal(stock, 24, '2 paquetes de 12 ingresan 24 unidades base');
    const prodAfter = productoRepo.findById(prod.id);
    assert.equal(Number(prodAfter.costo), 10);
  }, 'paq_recepcion');
});

test('Paquetes: MRP genera la OC con presentación automática y cantidad normalizada', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Paq4 SA', es_proveedor: true });
    const insumo = crearInsumo({ nombre: 'Hilo Paq', codigo: 'HIL-PAQ', proveedor_id: provId, costo: 100 });
    tarifaConPresentaciones(provId, insumo, {
      presentaciones: [
        { denominacion: 'Rollo x10', cantidad_paquete: 10, precio_paquete: 900 },
        { denominacion: 'Rollo x50', cantidad_paquete: 50, precio_paquete: 4000 },
      ],
    });

    const modPltId = prodSvc.createPlantilla({
      nombre: 'Zapato Paq MRP', codigo: 'ZAP-PAQ', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] },
    });
    const modProd = productoRepo.query().where('plantilla_id', modPltId).get();
    const recId = recetaSvc.createReceta({ plantilla_id: modPltId, nombre: 'Receta Paq MRP', activa: true });
    recetaSvc.addRecetaLinea(recId, { producto_id: insumo.id, coeficiente: 3, udm_receta: 'unidades' });

    const produccion = new ProduccionService();
    const ordenId = produccion.createOrden({
      plantilla_id: modPltId, receta_id: recId, fecha_inicio: '2026-11-20',
      lineas: [{ producto_id: modProd.id, cantidad: 4 }],
    });

    const ocs = ocSvc.listOrdenesCompra({ proveedor_id: provId });
    assert.equal(ocs.length, 1);
    const det = ocSvc.getOrdenCompraById(ocs[0].id);
    assert.equal(det.orden.origen_id, ordenId);
    // Faltante 12 (4 pares x 3): la presentación automática alcanzable más
    // barata por unidad es Rollo x10 (90/u vs 80/u el x50, pero 50 > 12 no
    // es alcanzable) -> 20 unidades en 2 rollos.
    assert.equal(det.lineas[0].cantidad, 20);
    assert.equal(det.lineas[0].presentacion_denominacion, 'Rollo x10');
    assert.equal(det.lineas[0].cantidad_paquetes, 2);
  }, 'paq_mrp');
});

test('Portal taller externo: enlace por token, aviso de terminación y rechazo del segundo aviso', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(async () => {
    const produccion = new ProduccionService();
    const tallerId = contactoSvc.createContacto({ nombre: 'Taller Externo SA', es_taller: true, es_proveedor: true });
    configSvc.createEtapa({
      nombre: 'Aparado externo', descripcion: '', orden: 91, dias_estimados: 2, costo_unidad: 50,
      minutos_por_unidad: 30, taller_id: tallerId,
    });
    const modPltId = prodSvc.createPlantilla({
      nombre: 'Zapato Taller Ext', codigo: 'ZAP-TEXT', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] },
    });
    const modProd = productoRepo.query().where('plantilla_id', modPltId).get();
    const ordenId = produccion.createOrden({
      plantilla_id: modPltId, fecha_inicio: '2026-11-20', generar_documentos: false,
      lineas: [{ producto_id: modProd.id, cantidad: 4 }],
    });
    const det = produccion.getOrdenDetalle(ordenId);
    const etapa = det.etapas.find(e => e.nombre === 'Aparado externo');
    assert.ok(etapa);
    assert.equal(Number(etapa.taller_id), tallerId);

    const enlace = await defaultPortalService.crearEnlace({
      entidad_tipo: 'taller_etapa', entidad_id: etapa.id, contacto_id: tallerId,
    });
    const pub = await defaultPortalService.getPublico(enlace.token);
    assert.equal(pub.es_taller, true);
    assert.equal(pub.taller_etapa.nombre, 'Aparado externo');
    assert.equal(pub.pdf_url, '');

    const aviso = await defaultPortalService.avisarTaller(enlace.token, {
      cantidad_presentada: 4, cantidad_merma: 0, notas: 'Listo', nombre: 'Juan Taller',
    }, { ip: '10.0.0.1' });
    assert.equal(aviso.decision, 'terminada');
    const etapaAfter = produccion.getOrdenDetalle(ordenId).etapas.find(e => e.id === etapa.id);
    assert.equal(etapaAfter.estado, 'Terminada');

    await assert.rejects(
      () => defaultPortalService.avisarTaller(enlace.token, { cantidad_presentada: 4 }),
      /ya avisó/,
    );
  }, 'portal_taller');
});

test('Capacidad y rendimiento: centro con límite diario, excedente detectado y horas contra estándar', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(async () => {
    const produccion = new ProduccionService();
    const tallerId = contactoSvc.createContacto({ nombre: 'Taller Capacidad SA', es_taller: true, es_proveedor: true });
    produccion.createCentroTrabajo({ nombre: 'Taller Capacidad', tipo: 'taller', contacto_id: tallerId, capacidad_unidades_dia: 10 });
    configSvc.createEtapa({
      nombre: 'Costura capacidad', descripcion: '', orden: 92, dias_estimados: 2, costo_unidad: 50,
      minutos_por_unidad: 30, taller_id: tallerId,
    });
    const empleadoId = empleadoRepo.create({ nombre: 'Ana', apellido: 'Operaria', sector: 'Producción' });

    const modPltId = prodSvc.createPlantilla({
      nombre: 'Zapato Capacidad', codigo: 'ZAP-CAP', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] },
    });
    const modProd = productoRepo.query().where('plantilla_id', modPltId).get();
    const ordenId = produccion.createOrden({
      plantilla_id: modPltId, fecha_inicio: '2026-11-20', generar_documentos: false,
      lineas: [{ producto_id: modProd.id, cantidad: 40 }],
    });
    const det = produccion.getOrdenDetalle(ordenId);
    const etapa = det.etapas.find(e => e.nombre === 'Costura capacidad');
    assert.ok(etapa);
    // 30 min/unidad x 40 unidades = 20 horas estándar (snapshot al crear).
    assert.equal(Number(etapa.horas_estandar), 20);

    // Capacidad: 40 unidades en 2 días = 20/día contra límite 10/día. La
    // ventana de la etapa arranca después de las etapas semilla, así que se
    // busca el primer día excedido en un rango amplio.
    const cap = produccion.getCapacidadTrabajo({ desde: '2026-11-20', hasta: '2026-12-31' });
    const dia1 = cap.dias.find(d => d.excedido);
    assert.ok(dia1);
    assert.equal(dia1.carga_unidades, 20);
    assert.equal(dia1.capacidad_diaria, 10);
    assert.equal(dia1.excedido, true);
    assert.equal(dia1.porcentaje, 200);

    // Rendimiento: 20 h estándar contra 10 h trabajadas = 200%.
    produccion.updateOrdenEtapa(etapa.id, { empleado_id: empleadoId, horas_trabajadas: 10 });
    const det2 = produccion.getOrdenDetalle(ordenId);
    const etapa2 = det2.etapas.find(e => e.id === etapa.id);
    assert.equal(etapa2.empleado_nombre, 'Operaria Ana');
    assert.equal(etapa2.rendimiento_pct, 200);

    const rend = produccion.getRendimientoTrabajo({});
    assert.equal(rend.items.length, 1);
    assert.equal(rend.items[0].empleado_id, empleadoId);
    assert.equal(rend.items[0].rendimiento_pct, 200);
    assert.equal(rend.total_horas_trabajadas, 10);
  }, 'cap_rend');
});

test('Centro explícito: la carga interna va al centro de la etapa, no al primer interno', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(async () => {
    const produccion = new ProduccionService();
    const corte = produccion.createCentroTrabajo({ nombre: 'Corte Interno', tipo: 'interno', capacidad_unidades_dia: 50 });
    const montado = produccion.createCentroTrabajo({ nombre: 'Montado Interno', tipo: 'interno', capacidad_unidades_dia: 10 });
    const corteId = typeof corte === 'object' ? (corte.id ?? corte.centro_trabajo_id) : corte;
    const montadoId = typeof montado === 'object' ? (montado.id ?? montado.centro_trabajo_id) : montado;

    const modPltId = prodSvc.createPlantilla({
      nombre: 'Zapato Centro', codigo: 'ZAP-CEN', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] },
    });
    const modProd = productoRepo.query().where('plantilla_id', modPltId).get();
    const recId = recetaSvc.createReceta({ plantilla_id: modPltId, nombre: 'Receta centro', activa: true });
    recetaSvc.addRecetaEtapa(recId, { nombre: 'Montado centro', orden: 1, dias_estimados: 2, costo_unidad: 10, centro_trabajo_id: montadoId });

    const ordenId = produccion.createOrden({
      plantilla_id: modPltId, receta_id: recId, fecha_inicio: '2026-11-20', generar_documentos: false,
      lineas: [{ producto_id: modProd.id, cantidad: 40 }],
    });
    const det = produccion.getOrdenDetalle(ordenId);
    const etapa = det.etapas.find(e => e.nombre === 'Montado centro');
    assert.ok(etapa);
    assert.equal(Number(etapa.centro_trabajo_id), Number(montadoId), 'snapshot del centro explícito en la orden');
    assert.equal(etapa.centro_nombre, 'Montado Interno');

    const cap = produccion.getCapacidadTrabajo({ desde: '2026-11-20', hasta: '2026-12-31' });
    const enMontado = cap.dias.filter(d => Number(d.centro_id) === Number(montadoId) && Number(d.carga_unidades) > 0);
    const enCorte = cap.dias.filter(d => Number(d.centro_id) === Number(corteId) && Number(d.carga_unidades) > 0);
    assert.ok(enMontado.length > 0, 'la carga cae en Montado');
    assert.equal(enCorte.length, 0, 'y no en el primer interno (Corte)');
    assert.ok(enMontado.some(d => d.excedido), '40 u. en 2 días contra 10/día excede en Montado');
  }, 'centro_expl');
});

test('Presentaciones en ventas y operaciones: apagado no cambia nada; encendido normaliza', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Paq5 SA', es_proveedor: true });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Paq5', es_cliente: true });
    const prod = crearInsumo({ nombre: 'Hebillas Paq', codigo: 'HEB-PAQ', proveedor_id: provId });
    const { pres } = tarifaConPresentaciones(provId, prod, {
      presentaciones: [{ denominacion: 'Caja x12', cantidad_paquete: 12, precio_paquete: 120 }],
    });

    // Apagado (default): la venta conserva cantidad y snapshot vacío.
    const ventaOff = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 13, precio_unitario: 10, alicuota_iva: 0, presentacion_id: pres[0].id }],
    });
    let detOff = ventaSvc.getVentaById(ventaOff);
    assert.equal(detOff.lineas[0].cantidad, 13);
    assert.equal(detOff.lineas[0].presentacion_id, null);

    updateEmpresaConfig({ usa_presentaciones_ventas: 1 });
    const ventaOn = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 13, precio_unitario: 10, alicuota_iva: 0, presentacion_id: pres[0].id }],
    });
    const detOn = ventaSvc.getVentaById(ventaOn);
    assert.equal(detOn.lineas[0].cantidad, 24);
    assert.equal(detOn.lineas[0].presentacion_denominacion, 'Caja x12');
    assert.equal(detOn.lineas[0].cantidad_paquetes, 2);

    // Operaciones de stock con la opción encendida.
    const opId = opStockSvc.createOperacionStock({
      fecha: '2026-11-20', tipo: 'recepcion', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 13, presentacion_id: pres[0].id }],
    });
    const opDet = opStockSvc.getOperacionStockById(opId);
    assert.equal(opDet.lineas[0].cantidad, 24);
    assert.equal(opDet.lineas[0].presentacion_denominacion, 'Caja x12');
  }, 'paq_ventas');
});

test('Recetas: editar etapas e insumos actualiza la auditoría de la receta con el usuario', async () => {
  await withIsolatedDb(async () => {
    const user = { id: 7, nombre: 'Usuario Prueba' };
    const pltId = prodSvc.createPlantilla({ nombre: 'Prod Auditable', codigo: 'AUD-1', se_fabrica: true, se_vende: true, udm: 'unidades' });
    const recId = recetaSvc.createReceta({ plantilla_id: pltId, nombre: 'Receta Auditable', activa: true }, user);
    const creada = recetaSvc.getRecetaById(recId).receta;
    assert.equal(creada.autor_nombre, 'Usuario Prueba');

    const insumo = crearInsumo({ nombre: 'Insumo Auditable', codigo: 'IA-OK', costo: 10 });
    const etapaId = recetaSvc.addRecetaEtapa(recId, { nombre: 'Corte', orden: 1, dias_estimados: 2, costo_unidad: 100 }, user);
    const lineaId = recetaSvc.addRecetaLinea(recId, { producto_id: insumo.id, coeficiente: 1, udm_receta: 'unidades' }, user);
    let trasHijos = recetaSvc.getRecetaById(recId).receta;
    assert.equal(trasHijos.actualizado_por_nombre, 'Usuario Prueba');

    await new Promise(resolve => setTimeout(resolve, 1100));
    recetaSvc.updateRecetaEtapa(etapaId, { dias_estimados: 5 }, user);
    trasHijos = recetaSvc.getRecetaById(recId).receta;
    assert.equal(trasHijos.actualizado_por_nombre, 'Usuario Prueba');
    assert.ok(trasHijos.updated_at > (creada.updated_at || creada.created_at), 'la edición de etapa mueve el updated_at de la receta');

    recetaSvc.updateRecetaLinea(lineaId, { coeficiente: 3 }, user);
    trasHijos = recetaSvc.getRecetaById(recId).receta;
    assert.equal(trasHijos.actualizado_por_nombre, 'Usuario Prueba');

    recetaSvc.updateReceta(recId, { notas: 'Nota nueva' }, user);
    trasHijos = recetaSvc.getRecetaById(recId).receta;
    assert.equal(trasHijos.actualizado_por_nombre, 'Usuario Prueba');
  });
});
