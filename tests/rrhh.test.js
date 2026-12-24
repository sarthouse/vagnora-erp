import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import {
  ESTADOS_CONTRATO,
  TIPOS_CONTRATO_LCT,
  TIPOS_AUSENCIA,
  ESTADOS_AUSENCIA,
  TIPOS_ENTRADA_TRABAJO,
  ESTADOS_ENTRADA_TRABAJO,
  TIPOS_FERIADO,
} from '../src/core/stateMachine.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { defaultCctService } from '../src/modules/rrhh/services/cctService.js';
import * as lsdSvc from '../src/modules/rrhh/services/libroSueldosDigitalService.js';
import { getAsientoById } from '../src/modules/contabilidad/services/asientoService.js';
import { specRecibos, numeroALetrasPesos } from '../src/modules/rrhh/print/rrhhDeclarativo.js';
import { renderDocument } from '../src/core/print/declarative.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import * as produccionSvc from '../src/modules/mrp/services/produccionService.js';
import * as pedidoSvc from '../src/modules/mrp/services/requerimientoService.js';
import * as wooSvc from '../src/modules/woocommerce/services/wooService.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import { defaultFirmaElectronicaService } from '../src/modules/proyectos/services/firmaService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const stockQuantRepo = new BaseRepository({ model: MODELS.stock_quants });
const asientoRepo = new BaseRepository({ model: MODELS.asientos });

test('Nómina Argentina: topes previsionales, devengamiento por sector, TXT LSD ARCA (01-04), F.931 y Recibo LCT Art. 140', () => {
  withIsolatedDb(() => {
    // Configurar tope máximo previsional en $1.000.000 para probar topeo SICOSS
    nominaSvc.updateParametrosPrevisionales({
      nomina_base_min: 100000,
      nomina_base_max: 1000000,
      nomina_art_fija: 1500,
      nomina_art_pct: 2,
      nomina_scvo_monto: 1000,
      nomina_ultimo_dep_periodo: '2026-10',
      nomina_ultimo_dep_fecha: '2026-11-10',
      nomina_ultimo_dep_banco: 'Banco Nación',
    });

    const empProd = nominaSvc.createEmpleado({
      legajo: '001',
      apellido: 'Pérez',
      nombre: 'Juan',
      cuil: '20301112220',
      fecha_ingreso: '2022-03-01',
      puesto: 'Cortador',
      sector: 'Producción',
      cbu: '0110599520000012345678',
      sueldo_basico: 500000,
    });
    const empAdmin = nominaSvc.createEmpleado({
      legajo: '002',
      apellido: 'Gómez',
      nombre: 'Ana',
      cuil: '27312223339',
      fecha_ingreso: '2021-01-15',
      puesto: 'Gerente Admin',
      sector: 'Administración',
      cbu: '0110599520000087654321',
      sueldo_basico: 1500000, // Supera tope máximo de 1.000.000
    });

    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-11',
      tipo_liquidacion: 'Mensual',
      fecha_liquidacion: '2026-11-30',
      fecha_pago: '2026-12-03',
    });

    let det = nominaSvc.getLiquidacionById(liqId);
    assert.equal(det.liquidacion.estado, 'Borrador');
    assert.equal(det.recibos.length, 2);

    const recAdmin = det.recibos.find(r => r.empleado_id === empAdmin);
    assert.equal(recAdmin.base_imponible_1, 1000000, 'Base 1 debe topearse en nomina_base_max');
    assert.equal(recAdmin.base_imponible_2, 1500000, 'Base 2 (contribuciones) no lleva tope máximo');

    // Agregar novedad no remunerativa al operario y recalcular
    const recProd = det.recibos.find(r => r.empleado_id === empProd);
    const noRemConc = nominaSvc.listConceptos().find(c => c.codigo_interno === 'NO_REM');
    nominaSvc.addReciboNovedad(recProd.id, {
      concepto_id: noRemConc.id,
      descripcion: 'Viático No Remunerativo',
      importe_haber: 50000,
    });
    det = nominaSvc.getLiquidacionById(liqId);
    assert.equal(det.liquidacion.total_no_remunerativo, 50000);

    // Confirmar -> asiento balanceado desagregado por sector
    nominaSvc.confirmarLiquidacion(liqId);
    det = nominaSvc.getLiquidacionById(liqId);
    assert.equal(det.liquidacion.estado, 'Confirmada');
    assert.ok(det.liquidacion.asiento_id);

    const asiento = getAsientoById(det.liquidacion.asiento_id);
    assert.equal(asiento.asiento.tipo_origen, 'nomina');
    const debe = asiento.lineas.reduce((s, l) => s + Number(l.debe || 0), 0);
    const haber = asiento.lineas.reduce((s, l) => s + Number(l.haber || 0), 0);
    assert.equal(Number(debe.toFixed(2)), Number(haber.toFixed(2)));
    assert.ok(asiento.lineas.filter(l => Number(l.debe) > 0).length >= 2);

    // Bloqueo de borrado físico en Confirmada
    assert.throws(() => nominaSvc.deleteLiquidacion(liqId), /No se puede eliminar físicamente/);

    // TXT ARCA LSD: Conceptos y Liquidación (Registros 01, 02, 03 y 04)
    const concTxt = lsdSvc.exportarConceptosLsdTxt();
    assert.ok(concTxt.split('\r\n').length >= 10);

    const lsdTxt = lsdSvc.exportarLiquidacionLsdTxt(liqId);
    const lsdLines = lsdTxt.split('\r\n');
    const reg01 = lsdLines.filter(l => l.startsWith('01'));
    const reg02 = lsdLines.filter(l => l.startsWith('02'));
    const reg03 = lsdLines.filter(l => l.startsWith('03'));
    const reg04 = lsdLines.filter(l => l.startsWith('04'));

    assert.equal(reg01.length, 1);
    assert.equal(reg01[0].length, 35); // 2 + 11 + 2 + 6 + 1 + 5 + 2 + 6
    assert.equal(reg02.length, 2);
    assert.equal(reg02[0].length, 135); // 2 + 11 + 10 + 50 + 22 + 3 + 8 + 8 + 1 + 2 + 2 + 3 + 6 + 2 + 3 + 2
    assert.ok(reg03.length >= 10);
    assert.equal(reg04.length, 2);
    assert.equal(reg04[0].length, 170); // 35 + 9 * 15 = 170

    // Papel de trabajo F.931
    const f931 = lsdSvc.getPapelTrabajoF931(liqId);
    assert.equal(f931.cantidad_empleados, 2);
    assert.ok(f931.total_f931_arca > 0);
    assert.ok(f931.total_sindicato > 0);

    // Recibos PDF LCT Art. 140: Hoja 1 ORIGINAL, Hoja 2 DUPLICADO
    assert.ok(numeroALetrasPesos(1250.5).includes('mil doscientos cincuenta con 50/100'));
    const pdfBuf = renderDocument(specRecibos(det, { razon_social: 'Vagnora SRL', cuit: '30-71111111-1' }, { reciboId: det.recibos[0].id, params: nominaSvc.getParametrosPrevisionales() }), { razon_social: 'Vagnora SRL', cuit: '30-71111111-1' });
    assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.subarray(0, 5).toString('utf8') === '%PDF-');
    const pdfStr = pdfBuf.toString('latin1');
    assert.ok(pdfStr.includes('(ORIGINAL) Tj') && pdfStr.includes('(DUPLICADO) Tj'), 'Debe incluir ORIGINAL en hoja 1 y DUPLICADO en hoja 2');
    assert.ok(pdfStr.includes('COSTO TOTAL EMPLEADOR'), 'Debe incluir sección Costo Total Empleador');
    assert.ok(pdfStr.includes('de 2'), 'Un recibo debe generar 2 páginas (Original + Duplicado)');

    // Anulación con contra-asiento y bloqueo de borrado en Anulada
    nominaSvc.anularLiquidacion(liqId);
    assert.equal(nominaSvc.getLiquidacionById(liqId).liquidacion.estado, 'Anulada');
    const asientoAfter = getAsientoById(det.liquidacion.asiento_id);
    assert.equal(asientoAfter.asiento.estado, 'Revertido');
    assert.throws(() => nominaSvc.deleteLiquidacion(liqId), /No se puede eliminar físicamente/);
  });
});

test('RRHH: detalle de empleado, ausencias sin goce descontadas automáticamente y liquidación individual vs masiva', () => {
  withIsolatedDb(() => {
    const e1 = nominaSvc.createEmpleado({
      legajo: 'RRHH-1',
      nombre: 'Laura',
      apellido: 'Méndez',
      cuil: '27-30111222-5',
      sueldo_basico: 600000,
      observaciones: 'Turno mañana',
      notas: 'Excelente asistencia previa',
      activo: 1,
    });
    const e2 = nominaSvc.createEmpleado({
      legajo: 'RRHH-2',
      nombre: 'Pedro',
      apellido: 'Sosa',
      cuil: '20-31222333-4',
      sueldo_basico: 500000,
      activo: 1,
    });

    // Registrar vacaciones (con goce) y ausencia injustificada (sin goce, 3 días) para e1 en 2026-11
    nominaSvc.createLicencia({
      empleado_id: e1,
      tipo: 'Vacaciones',
      fecha_desde: '2026-11-02',
      fecha_hasta: '2026-11-06',
      dias: 5,
      con_goce: 1,
      estado: 'Aprobada',
    });
    nominaSvc.createLicencia({
      empleado_id: e1,
      tipo: 'Ausencia Injustificada',
      fecha_desde: '2026-11-10',
      fecha_hasta: '2026-11-12',
      dias: 3,
      con_goce: 0,
      estado: 'Aprobada',
    });

    // Liquidación individual solo para e1: debe descontar los 3 días sin goce (27 días trabajados) y guardar fecha
    const liqIndId = nominaSvc.createLiquidacion({
      periodo: '2026-11',
      tipo_liquidacion: 'Mensual',
      fecha_liquidacion: '2026-11-30',
      empleado_ids: [e1],
    });
    const detInd = nominaSvc.getLiquidacionById(liqIndId);
    assert.equal(detInd.liquidacion.fecha, '2026-11-30');
    assert.equal(detInd.recibos.length, 1);
    assert.equal(detInd.recibos[0].empleado_id, e1);
    assert.equal(detInd.recibos[0].dias_trabajados, 27);

    // Liquidación masiva (sin empleado_ids): incluye ambos empleados activos
    const liqMasId = nominaSvc.createLiquidacion({
      periodo: '2026-11',
      tipo_liquidacion: 'Vacaciones',
      fecha_liquidacion: '2026-11-30',
    });
    const detMas = nominaSvc.getLiquidacionById(liqMasId);
    assert.equal(detMas.recibos.length, 2);

    // Detalle del empleado e1 incluye licencias, recibos y notas
    const empDet = nominaSvc.getEmpleadoDetalle(e1);
    assert.equal(empDet.empleado.observaciones, 'Turno mañana');
    assert.equal(empDet.empleado.notas, 'Excelente asistencia previa');
    assert.equal(empDet.licencias.length, 2);
    assert.equal(empDet.recibos.length, 2);
  });
});

test('RRHH: contratos sincronizan legajo y finalizan contrato vigente anterior', async () => {
  await withIsolatedDb(() => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'EMP-100',
      nombre: 'Laura',
      apellido: 'Gomez',
      fecha_ingreso: '2020-01-10',
      sueldo_basico: 500000,
    });

    const c1 = nominaSvc.createContrato({
      empleado_id: empId,
      tipo_contrato: TIPOS_CONTRATO_LCT.PLAZO_FIJO,
      puesto: 'Operario',
      sueldo_basico: 600000,
      fecha_inicio: '2026-01-01',
      estado: ESTADOS_CONTRATO.VIGENTE,
    });
    assert.equal(c1.estado, ESTADOS_CONTRATO.VIGENTE);

    const emp1 = nominaSvc.getEmpleadoDetalle(empId).empleado;
    assert.equal(Number(emp1.sueldo_basico), 600000);
    assert.equal(emp1.puesto, 'Operario');

    const c2 = nominaSvc.createContrato({
      empleado_id: empId,
      tipo_contrato: TIPOS_CONTRATO_LCT.INDETERMINADO,
      puesto: 'Encargado',
      sueldo_basico: 850000,
      fecha_inicio: '2026-06-01',
      estado: ESTADOS_CONTRATO.VIGENTE,
    });

    const contratos = nominaSvc.listContratos({ empleado_id: empId });
    const c1Updated = contratos.find((c) => c.id === c1.id);
    assert.equal(c1Updated.estado, ESTADOS_CONTRATO.FINALIZADO);
    assert.equal(c2.estado, ESTADOS_CONTRATO.VIGENTE);

    const emp2 = nominaSvc.getEmpleadoDetalle(empId).empleado;
    assert.equal(Number(emp2.sueldo_basico), 850000);
    assert.equal(emp2.puesto, 'Encargado');
  });
});

test('RRHH: feriados, saldos LCT, solapamiento de licencias y calendario mensual', async () => {
  await withIsolatedDb(() => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'EMP-200',
      nombre: 'Carlos',
      apellido: 'Perez',
      fecha_ingreso: '2020-01-01', // >= 5 años en 2026 => 21 días LCT
      sueldo_basico: 700000,
    });

    nominaSvc.createFeriado({
      fecha: '2026-05-01',
      nombre: 'Día del Trabajador',
      tipo: TIPOS_FERIADO.NACIONAL,
    });

    const habiles = nominaSvc.defaultNominaService.contarDiasHabilesSinFeriados('2026-04-30', '2026-05-04');
    // Jue 30/04 (1), Vie 01/05 feriado (0), Sab/Dom (0), Lun 04/05 (1) => 2 días hábiles
    assert.equal(habiles, 2);

    const gen = nominaSvc.generarAsignacionesVacacionesAnuales(2026);
    assert.ok(gen.generadas >= 1);

    const asigs = nominaSvc.listAsignacionesLicencia({ empleado_id: empId, anio: 2026 });
    const vacAsig = asigs.find((a) => a.tipo === TIPOS_AUSENCIA.VACACIONES);
    assert.equal(vacAsig.dias_asignados, 21);
    assert.equal(vacAsig.saldo_disponible, 21);

    // Solicitud pendiente de 5 días
    const licId = nominaSvc.createLicencia({
      empleado_id: empId,
      tipo: TIPOS_AUSENCIA.VACACIONES,
      fecha_desde: '2026-05-11',
      fecha_hasta: '2026-05-15',
      dias: 5,
      estado: ESTADOS_AUSENCIA.PENDIENTE,
    });

    // Bloquea solapamiento
    assert.throws(() => nominaSvc.createLicencia({
      empleado_id: empId,
      tipo: TIPOS_AUSENCIA.LICENCIA_MEDICA,
      fecha_desde: '2026-05-13',
      fecha_hasta: '2026-05-14',
      dias: 2,
      estado: ESTADOS_AUSENCIA.APROBADA,
    }), /superpone/i);

    // Aprobar descuenta saldo disponible (21 - 5 = 16)
    nominaSvc.cambiarEstadoLicencia(licId, ESTADOS_AUSENCIA.APROBADA);
    const asigPost = nominaSvc.listAsignacionesLicencia({ empleado_id: empId, anio: 2026 })
      .find((a) => a.tipo === TIPOS_AUSENCIA.VACACIONES);
    assert.equal(asigPost.dias_tomados, 5);
    assert.equal(asigPost.saldo_disponible, 16);

    // Bloquea aprobar licencia mayor al saldo restante (16)
    const licExceso = nominaSvc.createLicencia({
      empleado_id: empId,
      tipo: TIPOS_AUSENCIA.VACACIONES,
      fecha_desde: '2026-08-01',
      fecha_hasta: '2026-08-20',
      dias: 20,
      estado: ESTADOS_AUSENCIA.PENDIENTE,
    });
    assert.throws(
      () => nominaSvc.cambiarEstadoLicencia(licExceso, ESTADOS_AUSENCIA.APROBADA),
      /Saldo insuficiente/i,
    );

    const cal = nominaSvc.getCalendarioAusencias({ mes: '2026-05' });
    assert.equal(cal.feriados.length, 1);
    assert.ok(cal.licencias.some((l) => l.id === licId));
  });
});

test('RRHH: entradas de trabajo (horas extras 50%) se liquidan automáticamente en recibo', async () => {
  await withIsolatedDb(() => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'EMP-300',
      nombre: 'Martin',
      apellido: 'Rojas',
      sueldo_basico: 400000, // valor hora = 2000; 50% = 3000/h
    });

    nominaSvc.createEntradaTrabajo({
      empleado_id: empId,
      periodo: '2026-07',
      fecha: '2026-07-10',
      tipo: TIPOS_ENTRADA_TRABAJO.HORAS_EXTRA_50,
      cantidad: 4, // 4 * 3000 = 12000
      estado: ESTADOS_ENTRADA_TRABAJO.CONFIRMADA,
    });

    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-07',
      empleado_ids: [empId],
    });

    const det = nominaSvc.getLiquidacionById(liqId);
    const rec = det.recibos[0];
    const lineaExtra = rec.lineas.find((l) => String(l.descripcion).includes('Horas Extras 50%'));
    assert.ok(lineaExtra, 'Debe generar la línea de Horas Extras 50%');
    assert.equal(Number(lineaExtra.importe_haber), 12000);
  });
});

function makeMockResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

test('Nómina: anulación genera contra-asiento contable y recibos calculan novedades múltiples', async () => {
  await withIsolatedDb(() => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'NOV-001',
      nombre: 'María',
      apellido: 'López',
      cuil: '27-31555666-5',
      sueldo_basico: 800000,
      activo: 1,
    });

    const conceptos = nominaSvc.listConceptos({ soloActivos: true });
    const conceptoExtra = conceptos.find(c => c.tipo === 'remunerativo') || conceptos[0];
    assert.ok(conceptoExtra?.id);

    const liqId = nominaSvc.createLiquidacion({ periodo: '2026-11', fecha: '2026-11-30' });
    const det1 = nominaSvc.getLiquidacionById(liqId);
    const recibo = det1.recibos.find(r => r.empleado_id === empId);
    assert.ok(recibo);

    // Agregar novedad remunerativa (ej. horas extra / presentismo)
    nominaSvc.addReciboNovedad(recibo.id, {
      concepto_id: conceptoExtra.id,
      descripcion: 'Presentismo / Horas Extra',
      cantidad: 1,
      importe_haber: 50000,
    });

    const det2 = nominaSvc.getLiquidacionById(liqId);
    const rec2 = det2.recibos.find(r => r.id === recibo.id);
    assert.ok(Number(rec2.total_remunerativo) > 800000);

    nominaSvc.confirmarLiquidacion(liqId);
    const detConf = nominaSvc.getLiquidacionById(liqId);
    assert.ok(detConf.liquidacion.asiento_id > 0);
    const asientoOrig = getAsientoById(detConf.liquidacion.asiento_id);
    assert.equal(asientoOrig.asiento.estado, 'Confirmado');

    const asientosAntes = asientoRepo.findAll().length;
    nominaSvc.anularLiquidacion(liqId);
    const detAnul = nominaSvc.getLiquidacionById(liqId);
    assert.equal(detAnul.liquidacion.estado, 'Anulada');
    assert.ok(asientoRepo.findAll().length > asientosAntes);
  });
});

test('Producción: ingreso parcial y CRUD de pedidoService con cálculo de pendientes', async () => {
  await withIsolatedDb(() => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    const cliId = contactoSvc.createContacto({ nombre: 'Zapatería Sur', cuit: '30-79999888-9', es_cliente: 1 });
    const ptPltId = prodSvc.createPlantilla({ nombre: 'Zapatilla Runner', codigo: 'ZAP-RUN', tipo: 'almacenable' });
    const ptProd = productoRepo.query().where('plantilla_id', ptPltId).get();

    // CRUD pedidoService + entrega + pendientes
    const pedCreated = pedidoSvc.createPedido({
      contacto_id: cliId,
      plantilla_id: ptPltId,
      fecha: '2026-11-20',
      lineas: [{ producto_id: ptProd.id, cantidad: 10 }],
    });
    const pedidoId = typeof pedCreated === 'object' ? pedCreated.id : pedCreated;
    const pedDet = pedidoSvc.getPedidoDetalle(pedidoId);
    assert.equal(pedDet.pedido?.estado || pedDet.estado, 'Borrador');

    const pend1 = pedidoSvc.computePendientes();
    assert.ok(Array.isArray(pend1));

    // Receta + Orden con ingreso parcial
    const recId = recetaSvc.createReceta({
      nombre: 'Receta Runner',
      plantilla_id: ptPltId,
      etapas: [{ nombre: 'Armado', orden: 1 }],
    });
    const ordenId = produccionSvc.createOrden({
      plantilla_id: ptPltId,
      receta_id: recId,
      fecha_inicio: '2026-11-20',
      lineas: [{ producto_id: ptProd.id, cantidad: 10 }],
    });
    produccionSvc.registrarIngresoParcialOrden(ordenId, {
      fecha: '2026-11-20',
      ubicacion_destino_id: dep.id,
      lineas: [{ producto_id: ptProd.id, cantidad: 6 }],
    });

    const quant = stockQuantRepo.query().where('producto_id', ptProd.id).where('ubicacion_id', dep.id).get();
    assert.equal(Number(quant.cantidad), 6);

    pedidoSvc.cancelarPedido(pedidoId);
    const pedAnul = pedidoSvc.getPedidoDetalle(pedidoId);
    assert.equal(pedAnul.pedido?.estado || pedAnul.estado, 'Cancelado');
  });
});

test('WooCommerce extendido: exportarProductoAWoo, importarClientes/Cupones/Envios/Pagos, testWooConnection y fallo 500 no revierte stock local', async () => {
  await withIsolatedDb(async () => {
    const dep = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get()
      || ubicacionRepo.query().where('tipo', 'interna').get();
    wooSvc.saveWooConfig({
      store_url: 'https://tienda.ejemplo.com',
      consumer_key: 'ck_test1234',
      consumer_secret: 'cs_test5678',
      activo: 1,
      sync_stock_auto: 1,
      ubicacion_stock_id: dep.id,
    });

    const pltId = prodSvc.createPlantilla({ nombre: 'Mocasín Export', codigo: 'MOC-EXP', tipo: 'almacenable' });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'MOC-EXP-1', precio: 25000 });

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes('/system_status')) return makeMockResponse({ environment: { version: '9.0.0' }, settings: { general: { blogname: 'Tienda Test' } } });
      if (u.includes('/customers')) return makeMockResponse([{ id: 301, email: 'cli@woo.com', first_name: 'Carlos', last_name: 'Ruiz', billing: { state: 'X' }, meta_data: [{ key: 'billing_dni', value: '28111222' }] }]);
      if (u.includes('/coupons')) return makeMockResponse([{ id: 401, code: 'PROMO10', discount_type: 'percent', amount: '10', usage_count: 2 }]);
      if (u.includes('/shipping_methods')) return makeMockResponse([{ id: 'flat_rate', title: 'Envío Fijo' }]);
      if (u.includes('/payment_gateways')) return makeMockResponse([{ id: 'mercadopago', title: 'Mercado Pago', enabled: true }]);
      if (u.includes('/products') && opts?.method === 'POST') return makeMockResponse({ id: 777, sku: 'MOC-EXP-1', regular_price: '25000', stock_quantity: 0 });
      if (u.includes('/products/777') && opts?.method === 'PUT') return makeMockResponse({ message: 'Internal Server Error' }, 500);
      return makeMockResponse([]);
    };

    try {
      const conn = await wooSvc.testWooConnection();
      assert.equal(conn.ok, true);
      assert.equal(conn.store_name, 'Tienda Test');

      const cRes = await wooSvc.importarClientes();
      assert.equal(cRes.count, 1);
      assert.equal(wooSvc.listWooClientes().length, 1);

      const cupRes = await wooSvc.importarCupones();
      assert.equal(cupRes.count, 1);
      assert.equal(wooSvc.listWooCupones().length, 1);

      await wooSvc.importarMetodosEnvio();
      await wooSvc.importarMetodosPago();
      assert.equal(wooSvc.listWooMetodosEnvio().length, 1);
      assert.equal(wooSvc.listWooMetodosPago().length, 1);

      const expRes = await wooSvc.exportarProductoAWoo(pltId);
      assert.equal(expRes.woo_id, 777);

      // Operación de stock local + error HTTP 500 en syncStockProductosPostCommit NO debe revertir el stock local
      opStockSvc.createOperacionStock({
        fecha: '2026-11-20',
        tipo: 'recepcion',
        ubicacion_destino_id: dep.id,
        estado: 'Confirmado',
        lineas: [{ producto_id: prod.id, cantidad: 9 }],
      });
      await wooSvc.syncStockProductosPostCommit([prod.id]);

      const quant = stockQuantRepo.query().where('producto_id', prod.id).where('ubicacion_id', dep.id).get();
      assert.equal(Number(quant.cantidad), 9);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test('Legajo: sueldo con formato argentino, códigos AFIP normalizados y CBU de 22 dígitos', async () => {
  await withIsolatedDb(async () => {
    const empRepo = new BaseRepository({ model: MODELS.empleados });
    const id = nominaSvc.createEmpleado({
      nombre: 'Formato', apellido: 'Ar', cuil: '27-30123456-8',
      fecha_ingreso: '2026-01-15', sector: 'Administración', puesto: 'Administrativa',
      sueldo_basico: '1.234,56', modalidad_contrato_afip: '8', situacion_revista_afip: '1',
      cbu: '2850590940090418138012',
    });
    const emp = empRepo.findById(id);
    assert.equal(Number(emp.sueldo_basico), 1234.56);
    assert.equal(emp.modalidad_contrato_afip, '008');
    assert.equal(emp.situacion_revista_afip, '01');

    assert.throws(() => nominaSvc.updateEmpleado(id, { modalidad_contrato_afip: 'ABC' }), /modalidad de contratación/i);
    assert.throws(() => nominaSvc.updateEmpleado(id, { situacion_revista_afip: '123' }), /situación de revista/i);
    assert.throws(() => nominaSvc.updateEmpleado(id, { cbu: '12345' }), /22 dígitos/);
  });
});

test('Licencias: el alta sin estado nace Pendiente y el portal no las aprueba solo', async () => {
  await withIsolatedDb(async () => {
    const empId = nominaSvc.createEmpleado({
      nombre: 'Pendiente', apellido: 'Default', cuil: '27-30123456-8',
      fecha_ingreso: '2026-01-15', sector: 'Administración', puesto: 'Administrativa',
    });
    const licId = nominaSvc.createLicencia({
      empleado_id: empId, tipo: TIPOS_AUSENCIA.AUSENCIA_JUSTIFICADA,
      fecha_desde: '2026-06-01', fecha_hasta: '2026-06-02',
    });
    const lic = new BaseRepository({ model: MODELS.empleado_licencias }).findById(licId);
    assert.equal(lic.estado, ESTADOS_AUSENCIA.PENDIENTE);
    assert.equal(Number(lic.dias), 2);
  });
});

test('Licencias: el conteo de días lo manda el convenio (corridos o hábiles)', async () => {
  await withIsolatedDb(async () => {
    const convHabiles = defaultCctService.createConvenio({ nombre: 'Convenio Habiles Test', modo_dias_licencia: 'habiles' });
    const convDefault = defaultCctService.createConvenio({ nombre: 'Convenio Default Test' });
    assert.equal(convDefault.modo_dias_licencia, 'corridos', 'el modo por defecto es corridos');
    const empId = nominaSvc.createEmpleado({
      nombre: 'Habiles', apellido: 'Test', cuil: '27-30123456-8',
      fecha_ingreso: '2026-01-15', sector: 'Administración', puesto: 'Administrativa',
      convenio_cct_id: convHabiles.id,
    });
    // Viernes 2026-05-08 a lunes 2026-05-11: hábiles = 2 (vie + lun), corridos = 4.
    const licHab = nominaSvc.createLicencia({
      empleado_id: empId, tipo: TIPOS_AUSENCIA.VACACIONES,
      fecha_desde: '2026-05-08', fecha_hasta: '2026-05-11', estado: ESTADOS_AUSENCIA.PENDIENTE,
    });
    assert.equal(Number(new BaseRepository({ model: MODELS.empleado_licencias }).findById(licHab).dias), 2);

    const convCorridos = defaultCctService.createConvenio({ nombre: 'Convenio Corridos Test', modo_dias_licencia: 'corridos' });
    const empId2 = nominaSvc.createEmpleado({
      nombre: 'Corridos', apellido: 'Test', cuil: '27-30111222-5',
      fecha_ingreso: '2026-01-15', sector: 'Administración', puesto: 'Administrativa',
      convenio_cct_id: convCorridos.id,
    });
    const licCorr = nominaSvc.createLicencia({
      empleado_id: empId2, tipo: TIPOS_AUSENCIA.LICENCIA_MEDICA,
      fecha_desde: '2026-05-08', fecha_hasta: '2026-05-11', estado: ESTADOS_AUSENCIA.PENDIENTE,
    });
    assert.equal(Number(new BaseRepository({ model: MODELS.empleado_licencias }).findById(licCorr).dias), 4);
  });
});

test('ART: póliza única activa, siniestro vinculado, días pagos por ART fuera del básico y situación 20 en LSD', () => {
  withIsolatedDb(() => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'ART-1', apellido: 'Siniestro', nombre: 'Luis', cuil: '20301112220',
      fecha_ingreso: '2024-01-01', sector: 'Producción',
      cbu: '0110599520000012345678', sueldo_basico: 300000,
    });

    const poliza1 = nominaSvc.createPolizaArt({
      aseguradora: 'Aseguradora Uno', numero_poliza: 'P-1', cuota_fija: 1500,
      alicuota_variable_pct: 2, vigencia_desde: '2026-01-01', activo: 1,
    });
    nominaSvc.createPolizaArt({
      aseguradora: 'Aseguradora Dos', numero_poliza: 'P-2', cuota_fija: 2000,
      alicuota_variable_pct: 2.5, vigencia_desde: '2026-06-01', activo: 1,
    });
    assert.equal(Number(nominaSvc.listPolizasArt().find(p => p.id === poliza1.id).activo), 0);

    const licId = nominaSvc.createLicencia({
      empleado_id: empId, tipo: TIPOS_AUSENCIA.ACCIDENTE_TRABAJO,
      fecha_desde: '2026-11-10', fecha_hasta: '2026-11-19',
      periodo: '2026-11', estado: ESTADOS_AUSENCIA.APROBADA,
      certificado_vencimiento: '2026-12-31',
    });
    const licRepo = new BaseRepository({ model: MODELS.empleado_licencias });
    assert.equal(Number(licRepo.findById(licId).paga_art), 1);
    assert.equal(Number(licRepo.findById(licId).dias), 10);

    const siniestro = nominaSvc.createSiniestroArt({
      empleado_id: empId, licencia_id: licId, fecha_siniestro: '2026-11-10',
      tipo: 'Accidente de trabajo', descripcion: 'Accidente en planta',
    });
    assert.equal(Number(licRepo.findById(licId).siniestro_id), Number(siniestro.id));

    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-11', tipo_liquidacion: 'Mensual', fecha_liquidacion: '2026-11-30',
    });
    const det = nominaSvc.getLiquidacionById(liqId);
    const rec = det.recibos.find(r => r.empleado_id === empId);
    assert.ok(rec);
    assert.equal(Number(rec.dias_art), 10);
    assert.equal(Number(rec.importe_art), 100000);
    assert.equal(Number(rec.dias_trabajados), 20);

    const lineas = lsdSvc.exportarLiquidacionLsdTxt(liqId).split('\r\n');
    const reg02 = lineas.find(l => l.startsWith('02'));
    const reg04 = lineas.find(l => l.startsWith('04'));
    assert.equal(reg02.slice(115, 117), '20');
    assert.equal(reg04.slice(21, 23), '20');
  });
});

test('Nómina: anticipo pendiente se descuenta en la liquidación y revierte al anular', async () => {
  await withIsolatedDb(() => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'ANT-01', apellido: 'Perez', nombre: 'Juan', cuil: '20222222223',
      fecha_ingreso: '2024-01-01', sueldo_basico: 300000, cbu: '0110599520000087654321',
    });
    const anticipo = nominaSvc.createAnticipo({ empleado_id: empId, fecha: '2026-12-10', monto: 50000, motivo: 'Gastos' });
    assert.equal(anticipo.estado, 'Pendiente');

    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-12', tipo_liquidacion: 'Mensual', fecha_liquidacion: '2026-12-31', fecha_pago: '2027-01-05',
      empleado_ids: [empId],
    });
    const det = nominaSvc.getLiquidacionById(liqId);
    assert.equal(det.recibos.length, 1);
    const lineaAnticipo = det.recibos[0].lineas.find((l) => String(l.descripcion || '').includes('Anticipo'));
    assert.ok(lineaAnticipo, 'la línea de anticipo entra al recibo');
    assert.equal(Number(lineaAnticipo.importe_descuento), 50000);

    const anticipoPost = nominaSvc.listAnticipos({ empleado_id: empId })[0];
    assert.equal(anticipoPost.estado, 'Descontado');
    assert.equal(Number(anticipoPost.liquidacion_id), Number(liqId));

    nominaSvc.confirmarLiquidacion(liqId);
    nominaSvc.anularLiquidacion(liqId);
    const anticipoRevertido = nominaSvc.listAnticipos({ empleado_id: empId })[0];
    assert.equal(anticipoRevertido.estado, 'Pendiente');
    assert.ok(!anticipoRevertido.liquidacion_id);
  });
});

test('Nómina: liquidación final — SAC proporcional, vacaciones e indemnización art. 245 solo sin causa, y baja al confirmar', async () => {
  await withIsolatedDb(() => {
    const sueldo = 182500;
    const calcSinCausa = nominaSvc.calcularLiquidacionFinal({
      sueldoBasico: sueldo, mejorRemuneracion: sueldo,
      fechaIngreso: '2020-01-01', fechaEgreso: '2026-06-15', motivoEgreso: 'despido_sin_causa',
    });
    // Semestre: 1 ene–15 jun = 166 días; SAC = 182500 × 166/182.5
    assert.equal(calcSinCausa.dias_trabajados_semestre, 166);
    assert.equal(calcSinCausa.sac_proporcional, 166000);
    // Antigüedad 6 años y fracción > 3 meses => 7 años art. 245; preaviso 2 meses (>=5 años)
    assert.equal(calcSinCausa.indemnizacion_antiguedad, 7 * sueldo);
    assert.equal(calcSinCausa.preaviso, 2 * sueldo);
    assert.ok(calcSinCausa.vacaciones_no_gozadas > 0);
    assert.ok(calcSinCausa.sac_sobre_vacaciones > 0);
    assert.ok(calcSinCausa.sac_sobre_preaviso > 0);
    assert.equal(calcSinCausa.dias_trabajados_mes, 15);

    const calcRenuncia = nominaSvc.calcularLiquidacionFinal({
      sueldoBasico: sueldo, mejorRemuneracion: sueldo,
      fechaIngreso: '2020-01-01', fechaEgreso: '2026-06-15', motivoEgreso: 'renuncia',
    });
    assert.equal(calcRenuncia.indemnizacion_antiguedad, 0, 'renuncia: sin indemnización');
    assert.equal(calcRenuncia.preaviso, 0, 'renuncia: sin preaviso');
    assert.equal(calcRenuncia.sac_proporcional, 166000, 'los proporcionales sí se pagan');

    // Integración: confirmar la liquidación final da de baja al empleado.
    const empId = nominaSvc.createEmpleado({
      legajo: 'FIN-01', apellido: 'Diaz', nombre: 'Maria', cuil: '27222222228',
      fecha_ingreso: '2020-01-01', sueldo_basico: sueldo, cbu: '0110599520000087654321',
    });
    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-06', tipo_liquidacion: 'Liquidación Final',
      fecha_liquidacion: '2026-06-30', fecha_pago: '2026-07-05',
      fecha_egreso: '2026-06-15', motivo_egreso: 'renuncia', empleado_ids: [empId],
    });
    const det = nominaSvc.getLiquidacionById(liqId);
    assert.ok(det.recibos[0].lineas.some((l) => String(l.descripcion || '').includes('SAC proporcional')));
    nominaSvc.confirmarLiquidacion(liqId);
    const empPost = nominaSvc.getEmpleadoDetalle(empId).empleado;
    assert.equal(Number(empPost.activo), 0, 'la baja quedó registrada al confirmar');
    assert.equal(String(empPost.fecha_egreso).slice(0, 10), '2026-06-15');
  });
});

test('Nómina: solicitar firma de recibo crea el enlace en documento_firmas y firmar lo deja Firmado', async () => {
  await withIsolatedDb(async () => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'FIR-01', apellido: 'Lopez', nombre: 'Ana', cuil: '27222222228',
      fecha_ingreso: '2024-01-01', sueldo_basico: 200000, cbu: '0110599520000087654321',
    });
    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-12', tipo_liquidacion: 'Mensual', fecha_liquidacion: '2026-12-31', fecha_pago: '2027-01-05',
      empleado_ids: [empId],
    });
    const det = nominaSvc.getLiquidacionById(liqId);
    const recibo = det.recibos[0];
    assert.equal(recibo.firma_estado, 'Pendiente');

    const solicitud = await nominaSvc.solicitarFirmaRecibo(recibo.id);
    assert.ok(solicitud.token && solicitud.url.includes('/firmar/'));
    const tokenRepo = new BaseRepository({ model: MODELS.documento_firma_tokens });
    const tk = tokenRepo.query().where('token', solicitud.token).get();
    assert.ok(tk, 'el enlace quedó persistido');
    assert.equal(tk.entidad_tipo, 'liquidacion_recibo');
    assert.equal(Number(tk.entidad_id), Number(liqId));

    assert.equal(nominaSvc.estadoFirmaRecibo(recibo.id), 'Pendiente', 'todavía sin firmar');

    defaultFirmaElectronicaService.firmarConToken(solicitud.token, {
      firmante_nombre: 'Lopez Ana', firmante_dni: '27222222228',
    });
    assert.equal(nominaSvc.estadoFirmaRecibo(recibo.id), 'Firmado');
    const detPost = nominaSvc.getLiquidacionById(liqId);
    assert.equal(detPost.recibos[0].firma_estado, 'Firmado');
  });
});

test('Nómina §11: costo laboral del período (bruto + contribuciones + SAC + vacaciones) y ausentismo', async () => {
  await withIsolatedDb(async () => {
    const empId = nominaSvc.createEmpleado({
      legajo: 'CL-01', apellido: 'Sosa', nombre: 'Clara', cuil: '27222222228',
      fecha_ingreso: '2024-06-01', sueldo_basico: 120000, cbu: '0110599520000087654321',
    });
    const costo = nominaSvc.getCostoLaboralPeriodo('2026-12');
    const fila = costo.por_empleado.find((r) => r.empleado_id === empId);
    assert.ok(fila);
    assert.equal(fila.bruto, 120000);
    assert.equal(fila.contribuciones_patronales, 28800, '24% por defecto');
    assert.equal(fila.provision_sac, 10000, 'bruto/12');
    assert.equal(fila.dias_vacaciones_anuales, 14, 'menos de 5 años de antigüedad');
    assert.equal(fila.provision_vacaciones, Number(((120000 * 14) / 365).toFixed(2)));
    assert.equal(fila.costo_laboral_total, Number((120000 + 28800 + 10000 + (120000 * 14) / 365).toFixed(2)));
    assert.equal(costo.totales.costo_laboral_total, fila.costo_laboral_total);

    // Ausentismo: licencia aprobada con goce 3 días + ausencia injustificada 2 días vía entrada.
    const licRepo = new BaseRepository({ model: MODELS.empleado_licencias });
    licRepo.create({
      empleado_id: empId, tipo: 'Licencia Médica', periodo: '2026-12',
      fecha_desde: '2026-12-03', fecha_hasta: '2026-12-05', dias: 3, con_goce: 1, estado: 'Aprobada',
    });
    const entradaRepo = new BaseRepository({ model: MODELS.nomina_entradas_trabajo });
    entradaRepo.create({
      empleado_id: empId, periodo: '2026-12', fecha: '2026-12-10', tipo: 'ausencia_injustificada',
      cantidad: 2, estado: 'Confirmada',
    });
    const aus = nominaSvc.getAusentismoPeriodo('2026-12');
    assert.ok(aus.dias_habiles >= 20 && aus.dias_habiles <= 23);
    const filaAus = aus.por_empleado.find((r) => r.empleado_id === empId);
    assert.equal(filaAus.dias_justificados, 3);
    assert.equal(filaAus.dias_injustificados, 2);
    assert.equal(filaAus.total_dias_ausencia, 5);
    assert.ok(filaAus.pct_ausentismo > 0);
  });
});

test('Nómina §11: vencimiento legal del empleado aparece en el calendario unificado', async () => {
  await withIsolatedDb(async () => {
    const { ProyectoEventoService } = await import('../src/modules/proyectos/services/eventoService.js');
    const empId = nominaSvc.createEmpleado({
      legajo: 'LEG-01', apellido: 'Vega', nombre: 'Victor', cuil: '27222222228',
      fecha_ingreso: '2024-01-01', sueldo_basico: 100000, cbu: '0110599520000087654321',
      examen_medico_vto: '2026-12-18',
    });
    const cal = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-12-01', hasta: '2026-12-31' });
    const item = cal.find((e) => e.origen === 'rrhh_vencimiento' && e.id === empId);
    assert.ok(item, `origenes: ${[...new Set(cal.map((e) => e.origen))].join(',')}`);
    assert.equal(item.fecha, '2026-12-18');
    assert.ok(item.titulo.includes('Examen médico'));
  });
});
