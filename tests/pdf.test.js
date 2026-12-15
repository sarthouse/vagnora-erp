import test from 'node:test';
import assert from 'node:assert/strict';
import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { assertValidPdf } from './helpers/assertPdf.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as tareaSvc from '../src/modules/proyectos/services/tareaService.js';
import { generateCuentaCorrientePdf } from '../src/modules/tesoreria/print/cuentaCorrientePdfService.js';
import { generateExistenciasPdf } from '../src/modules/inventario/print/existenciasPdfService.js';
import { generateNominaPdf } from '../src/modules/rrhh/print/nominaPdfService.js';
import { generateTesoreriaPdf } from '../src/modules/tesoreria/print/tesoreriaPdfService.js';
import { generateRecibosSueldoPdf } from '../src/modules/rrhh/print/reciboSueldoPdfService.js';
import { generateRemitoPdf } from '../src/modules/inventario/print/remitoPdfService.js';
import { resolveRemitoCaiPayload } from '../src/modules/base/services/configService.js';
import { encodeQrMatrix } from '../src/core/print/qrEncoder.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { generateVentaPdf } from '../src/modules/ventas/print/ventaPdfService.js';
import { generateOrdenCompraPdf } from '../src/modules/compras/print/ordenCompraPdfService.js';
import { generateBalancePdf, generateLibroMayorPdf, generateEstadoResultadosPdf } from '../src/modules/contabilidad/print/reportesContablesPdfService.js';
import { generatePresupuestoPdf } from '../src/modules/mrp/print/presupuestoPdfService.js';
import { generateOrdenPdf } from '../src/modules/mrp/print/ordenPdfService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Impresión PDF nativa: Cuenta Corriente, Existencias (multipágina), Nómina y Tesorería generan PDFs válidos', () => {
  const emp = { nombre: 'Vagnora Calzados SA', cuit: '30-71234567-9', condicion_iva: 'Responsable Inscripto' };

  const ccPdf = generateCuentaCorrientePdf({
    contacto: { nombre: 'Cliente Mayorista', cuit: '30-70999888-1', tipo_documento: 'CUIT' },
    movimientos: Array.from({ length: 45 }, (_, i) => ({
      fecha: '2026-11-20',
      tipo: i % 2 === 0 ? 'Factura' : 'Cobro',
      numero: `0001-000000${i + 1}`,
      debe: i % 2 === 0 ? 15000 : 0,
      haber: i % 2 === 0 ? 0 : 15000,
      saldo: i % 2 === 0 ? 15000 : 0,
    })),
    saldo_actual: 0,
  }, emp);
  assertValidPdf(ccPdf, 'CuentaCorrientePdf');

  const exPdf = generateExistenciasPdf({
    filtros: { search: 'Bota' },
    items: Array.from({ length: 50 }, (_, i) => ({
      nombre: `Artículo Prueba #${i + 1}`,
      categoria: 'Calzado',
      stock_fisico: 20,
      stock_reservado: 5,
      stock_disponible: 15,
      stock_minimo: 10,
      costo: 12500,
    })),
  }, emp);
  assertValidPdf(exPdf, 'ExistenciasPdf');

  const nomPdf = generateNominaPdf({
    liquidacion: { periodo: '2026-11', fecha: '2026-11-30', estado: 'Confirmada', asiento_id: 10 },
    items: [
      { legajo: '001', nombre: 'Juan Pérez', sector: 'Producción', remunerativo: 800000, no_remunerativo: 0, retenciones: 136000, contribuciones: 192000, neto: 664000 },
    ],
  }, emp);
  assertValidPdf(nomPdf, 'NominaPdf');

  const tesPdf = generateTesoreriaPdf({
    titulo: 'RECIBO DE COBRO',
    doc: { id: 1, numero: 'RC-0001-00000001', fecha: '2026-11-20', estado: 'Confirmado', contacto_nombre: 'Cliente Uno', monto: 50000 },
    lineas: [{ cuenta_nombre: 'Banco Galicia', metodo: 'Transferencia', referencia: 'OP-991', monto: 50000 }],
  }, { ...emp, print_modo_economico: 1 });
  assertValidPdf(tesPdf, 'TesoreriaPdf');
  const tesStr = tesPdf.toString('latin1');
  assert.ok(tesStr.includes('Son pesos'), 'Tesorería debe incluir importe en letras');
  assert.ok(tesStr.includes('Recibí conforme') || tesStr.includes('Firma'), 'Tesorería debe incluir espacio de firma');

  // Recibo de sueldo LCT tomando datos de último depósito directamente desde empresa_config
  const recPdf = generateRecibosSueldoPdf({
    liquidacion: { periodo: '2026-11', fecha_pago: '2026-11-30' },
    recibos: [{
      id: 1,
      legajo: '001',
      nombre_completo: 'María López',
      cuil: '27-31555666-4',
      total_remunerativo: 500000,
      total_no_remunerativo: 0,
      total_descuentos: 85000,
      neto_a_pagar: 415000,
      lineas: [{ codigo_afip_lsd: '110000', descripcion: 'Sueldo Básico', cantidad: 30, importe_haber: 500000, importe_descuento: 0 }],
    }],
  }, {
    ...emp,
    print_modo_economico: 1,
    lct_ultimo_deposito_periodo: '2026-10',
    lct_ultimo_deposito_fecha: '2026-11-07',
    lct_ultimo_deposito_banco: 'Banco Nación',
  });
  assertValidPdf(recPdf, 'RecibosSueldoLctPdf');
  const recStr = recPdf.toString('latin1');
  assert.ok(recStr.includes('Banco Naci'), 'Recibo debe tomar banco de depósito LCT desde empresa_config');
  assert.ok(recStr.includes('2026-10'), 'Recibo debe tomar período de depósito LCT desde empresa_config');
});

test('Existencias PDF: valoriza por lote (valor_disponible) y muestra el costo del lote', () => {
  const emp = { nombre: 'Vagnora Calzados SA', cuit: '30-71234567-9', condicion_iva: 'Responsable Inscripto' };
  const pdf = generateExistenciasPdf({
    filtros: {},
    items: [
      { nombre: 'Bota Con Lote', categoria: 'Calzado', stock: 10, reservado: 0, disponible: 4, costo: 50, lote_costo_unitario: 81, valor_disponible: 123456 },
      { nombre: 'Bota Sin Lote', categoria: 'Calzado', stock: 10, reservado: 0, disponible: 10, costo: 50, valor_disponible: 500 },
    ],
  }, emp);
  assertValidPdf(pdf, 'ExistenciasLotePdf');
  const str = pdf.toString('latin1');
  // Total valorizado = 123.456 (lote) + 500 (sin lote) = 123.956, no stock × costo de producto.
  assert.ok(str.includes('123.956'), 'El total debe sumar valor_disponible por fila');
  // La columna de costo muestra el costo del lote (81), no el del producto (50).
  assert.ok(str.includes('$81,00'), 'La fila con lote debe mostrar su costo unitario');
});

test('Remito PDF resuelve CAI y vencimiento automáticamente desde puntos_venta cuando es letra R', () => {
  withIsolatedDb(() => {
    const pvRepo = new BaseRepository({ model: MODELS.puntos_venta });
    const pv1 = pvRepo.where('numero', 1).first();
    if (pv1) pvRepo.update(pv1.id, { cai: '74999888777666', cai_vto: '2027-06-30' });
    else pvRepo.create({ numero: 1, nombre: 'PV 0001', cai: '74999888777666', cai_vto: '2027-06-30', activo: 1 });

    const buf = generateRemitoPdf(resolveRemitoCaiPayload({
      numero: '0001-00000123',
      fecha: '2026-11-20',
      contraparteNombre: 'Cliente CAI DB',
      lineas: [{ nombre: 'Zapato Negro', cantidad: 3, udm: 'pares' }],
    }), { razon_social: 'Vagnora SA', cuit: '30-71234567-9' });

    assertValidPdf(buf, 'RemitoCaiDesdeDb');
    const str = buf.toString('latin1');
    assert.ok(str.includes('(R) Tj'), 'Debe emitir letra R automáticamente si PV tiene CAI');
    assert.ok(str.includes('74999888777666'), 'Debe imprimir el CAI obtenido de puntos_venta');
  });
});

test('qrEncoder genera matrices QR válidas para payloads fiscales AFIP/ARCA y strings largos/vacíos', () => {
  const payloadAfip = {
    ver: 1,
    fecha: '2026-11-20',
    cuit: 30712345679,
    ptoVta: 1,
    tipoCmp: 1,
    nroCmp: 42,
    importe: 12100.5,
    moneda: 'PES',
    ctz: 1,
    codAut: 74451234567890,
  };
  const qrUrl = `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(payloadAfip)).toString('base64')}`;
  const matrix = encodeQrMatrix(qrUrl);

  assert.ok(Array.isArray(matrix) && matrix.length >= 21);
  assert.equal(matrix.length, matrix[0].length, 'La matriz QR debe ser cuadrada');
  assert.ok(matrix.every(row => Array.from(row).every(v => v === 0 || v === 1)));

  const emptyMatrix = encodeQrMatrix('');
  assert.ok(Array.isArray(emptyMatrix) && emptyMatrix.length >= 21);

  const longMatrix = encodeQrMatrix('A'.repeat(220));
  assert.ok(Array.isArray(longMatrix) && longMatrix.length > emptyMatrix.length);

  // Superando la capacidad de versión 14 retorna null de forma controlada
  assert.equal(encodeQrMatrix('A'.repeat(500)), null);
});

test('tareaService ejecuta CRUD completo, transiciones de estado y listado filtrado', () => {
  withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_tar', nombre: 'Admin Tareas', password: 'Password123!' });

    const t1Id = tareaSvc.createTarea({
      titulo: 'Controlar stock de cueros',
      descripcion: 'Revisar depósito central',
      prioridad: 'Alta',
      estado: 'Pendiente',
      fecha_vencimiento: '2026-11-25',
      responsable_id: admin.user.id,
    }, admin.user);
    const t2Id = tareaSvc.createTarea({
      titulo: 'Emitir libro IVA',
      prioridad: 'Media',
      estado: 'En Progreso',
      responsable_id: admin.user.id,
    }, admin.user);

    const t1 = tareaSvc.getTareaById(t1Id);
    assert.equal(t1.titulo, 'Controlar stock de cueros');
    assert.equal(t1.prioridad, 'Alta');

    const soloAltas = tareaSvc.listTareas({ estado: 'Pendiente', q: 'cueros' });
    assert.equal(soloAltas.length, 1);
    assert.equal(soloAltas[0].id, t1Id);

    tareaSvc.updateTarea(t1Id, { estado: 'Completada', prioridad: 'Urgente' }, admin.user);
    const t1Updated = tareaSvc.getTareaById(t1Id);
    assert.equal(t1Updated.estado, 'Completada');
    assert.equal(t1Updated.prioridad, 'Urgente');
    assert.ok(t1Updated.completada_en);

    assert.equal(tareaSvc.deleteTarea(t2Id), true);
    assert.equal(tareaSvc.getTareaById(t2Id), null);
  });
});


test('Remito PDF: letra X sin CAI, letra R con CAI, fechas dd/mm/aaaa, datos cliente y Recibido Conforme', () => {
  const emp = {
    razon_social: 'Empresa Demo SRL',
    nombre_fantasia: 'DEMO',
    cuit: '20449379587',
    condicion_iva: 'Monotributo',
    inicio_actividades: '2026-10-01',
    direccion: 'Av. Demo 1234',
    localidad: 'CABA',
    provincia: 'Ciudad Autónoma de Buenos Aires',
    codigo_postal: '1406',
    telefono: '1153056615',
    email: 'shop@demo.example.com',
    print_formato: 'A4',
    print_copias: 'original',
  };

  const bufSinCai = generateRemitoPdf({
    tipoDoc: 'REMITO DE ENTREGA',
    numero: 'ENT 0001-00000001',
    fecha: '2026-11-14',
    contraparteLabel: 'Cliente / Destinatario',
    contraparteNombre: 'Zapatería Sur SRL',
    contraparteCuit: '30712345678',
    contraparteDireccion: 'Av. Rivadavia 1234',
    contraparteLocalidad: 'Morón',
    contraparteProvincia: 'Buenos Aires',
    contraparteCp: '1708',
    contraparteTelefono: '1144445555',
    contraparteEmail: 'compras@zapateriasur.ar',
    notasInternas: ['Entregar por portón lateral'],
    lineas: [{ nombre: 'Zapatilla Urbana', lote: 'L-01', cantidad: 12, udm: 'pares' }],
  }, emp);

  assertValidPdf(bufSinCai, 'Factura sin CAI');
  const strSinCai = bufSinCai.toString('latin1');
  assert.ok(strSinCai.includes('(X) Tj'), 'Sin CAI debe emitir letra X');
  assert.ok(strSinCai.includes('(COD. 099) Tj'), 'Sin CAI debe incluir COD. 099');
  assert.ok(!strSinCai.includes('(R) Tj'), 'Sin CAI no debe emitir letra R');
  assert.ok(strSinCai.includes('Punto de Venta: 0001') && strSinCai.includes('Remito Nro: 00000001'), 'Debe separar Punto de Venta y Remito Nro sin prefijo ENT');
  assert.ok(strSinCai.includes('14/11/2026'), 'Fecha debe estar en formato dd/mm/aaaa');
  assert.ok(strSinCai.includes('01/10/2026'), 'Inicio de actividades debe estar en formato dd/mm/aaaa');
  assert.ok(strSinCai.includes('Domicilio: Av. Rivadavia 1234'), 'Debe incluir domicilio del cliente');
  assert.ok(strSinCai.includes('Localidad: Mor') && strSinCai.includes('Provincia: Buenos Aires') && strSinCai.includes('CP: 1708'), 'Debe incluir localidad, provincia y CP separados');
  assert.ok(strSinCai.includes('CP 1406'), 'Debe incluir CP de la empresa');
  assert.ok(strSinCai.includes('compras@zapateriasur.ar'), 'Debe incluir email del cliente');
  assert.ok(strSinCai.includes('Entregar por port'), 'Debe incluir notas internas');
  assert.ok(strSinCai.includes('RECIB\\315 CONFORME') || strSinCai.includes('RECIB'), 'Debe incluir recuadro RECIBÍ CONFORME');
  assert.ok(strSinCai.includes('(DNI:) Tj'), 'Debe incluir campo DNI');
  assert.ok(!strSinCai.includes('Entregado por'), 'No debe incluir Entregado por');

  const bufConCai = generateRemitoPdf({
    tipoDoc: 'REMITO',
    numero: '0001-00000099',
    fecha: '2026-11-14',
    cai: '74123456789012',
    caiVto: '2026-12-31',
    contraparteNombre: 'Cliente Test',
    envio: 'Andreani',
    codigo_seguimiento: 'AR99887766',
    lineas: [{ nombre: 'Bota Cuero', cantidad: 5, udm: 'pares' }],
  }, emp);

  const strConCai = bufConCai.toString('latin1');
  assert.ok(strConCai.includes('(R) Tj'), 'Con CAI debe emitir letra R');
  assert.ok(strConCai.includes('(COD. 91) Tj'), 'Con CAI debe incluir COD. 91');
  assert.ok(strConCai.includes('CAI: 74123456789012'), 'Debe imprimir el CAI');
  assert.ok(strConCai.includes('31/12/2026'), 'Debe imprimir vencimiento del CAI en dd/mm/aaaa');
  assert.ok(strConCai.includes('Andreani'), 'Debe imprimir el envío en el pie del remito');
  assert.ok(strConCai.includes('AR99887766'), 'Debe imprimir el código de seguimiento en el pie del remito');

  const bufVenta = generateVentaPdf({
    venta: {
      id: 1,
      numero: 'FA 0001-00000001',
      fecha: '2026-11-14',
      caracter: 'fiscal',
      tipo_comprobante: 'FC-A',
      cliente_nombre: 'Zapatería Sur SRL',
      cliente_cuit: '30712345678',
      cliente_condicion_iva: 'Responsable Inscripto',
      cliente_direccion: 'Av. Rivadavia 1234',
      cliente_localidad: 'Morón',
      cliente_provincia: 'Buenos Aires',
      cliente_codigo_postal: '1708',
      neto: 1000,
      iva_monto: 210,
      total: 1210,
    },
    lineas: [{ producto_nombre: 'Zapatilla Urbana', cantidad: 2, udm: 'pares', precio_unitario: 500, subtotal: 1000 }],
  }, emp);
  assertValidPdf(bufVenta, 'Factura Venta');
  const strVenta = bufVenta.toString('latin1');
  assert.ok(strVenta.includes('(A) Tj') && strVenta.includes('(COD. 001) Tj'));
  assert.ok(strVenta.includes('Punto de Venta: 0001') && strVenta.includes('Comp. Nro: 00000001'));

  const bufPres = generatePresupuestoPdf({
    id: 42,
    titulo: 'Campaña Invierno',
    fecha: '2026-11-16',
    total_pares: 120,
    total_monto: 950000,
    items: [
      { nombre: 'Cuero Vacuno Negro', categoria: 'Cueros', proveedor_nombre: 'Curtiembre Sur', precio_unitario: 15000, a_comprar: 40, udm: 'metros', subtotal: 600000 },
    ],
  }, emp);
  assertValidPdf(bufPres, 'Presupuesto');
  const strPres = bufPres.toString('latin1');
  assert.ok(strPres.includes('Campaña Invierno') || strPres.includes('Campa'));
  assert.ok(strPres.includes('Cuero Vacuno Negro'));

  const bufOrden = generateOrdenPdf({
    orden: {
      id: 7,
      codigo: 'OP-0007',
      plantilla_nombre: 'Bota Chelsea',
      estado: 'En Proceso',
      cantidad: 60,
      fecha_inicio: '2026-11-16',
      fecha_objetivo: '2026-11-30',
      costo_procesos_est: 180000,
      costo_procesos_real: 90000,
    },
    lineas: [{ combinacion: 'Talle 40', cantidad: 30 }, { combinacion: 'Talle 41', cantidad: 30 }],
    etapas: [{ orden: 1, nombre: 'Corte', taller_nombre: 'Taller Norte', fecha_inicio_est: '2026-11-16', fecha_fin_est: '2026-11-20', cantidad_completada: 30, estado: 'En Proceso' }],
    insumos: [{ etapa_nombre: 'Corte', producto_nombre: 'Cuero Vacuno', categoria: 'Cueros', cantidad_requerida: 25, udm: 'metros', stock_actual: 50 }],
  }, emp);
  assertValidPdf(bufOrden, 'Orden Producción');
  const strOrden = bufOrden.toString('latin1');
  assert.ok(strOrden.includes('OP-0007') && strOrden.includes('Bota Chelsea'));
  assert.ok(strOrden.includes('Taller Norte') && strOrden.includes('Cuero Vacuno'));

  // Multi-página en comprobante largo (55 líneas) sin truncar ítems + footer unificado
  const muchasLineas = Array.from({ length: 55 }, (_, i) => ({
    nombre: `Artículo Largo N° ${i + 1}`,
    cantidad: 2,
    udm: 'pares',
    precio_unitario: 1000,
    subtotal: 2000,
    alicuota_iva: 21,
  }));
  const bufMultiVenta = generateVentaPdf({
    venta: {
      id: 2,
      numero: 'FA 0001-00000099',
      fecha: '2026-11-20',
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      cliente_nombre: 'Cliente Multipágina',
      total: 110000,
    },
    lineas: muchasLineas,
  }, { ...emp, print_modo_economico: 1, print_pie_comprobante: 'Gracias por su compra' });
  const strMultiVenta = bufMultiVenta.toString('latin1');
  assert.ok(strMultiVenta.includes('Artículo Largo N° 55') || strMultiVenta.includes('55'), 'No debe truncar la última línea');
  assert.ok(strMultiVenta.includes('de 2'), 'Debe generar más de 1 página e indicar Página X de Y');
  assert.ok(strMultiVenta.includes('Gracias por su compra'), 'Debe respetar print_pie_comprobante');
});

test('Venta PDF soporta ticket80 y ticket58 con CAE, QR fiscal y leyenda RG 5003/21', () => {
  const emp = {
    razon_social: 'Vagnora ERP SRL',
    cuit: '30712345679',
    condicion_iva: 'Responsable Inscripto',
    iibb: '901-123456-7',
    inicio_actividades: '2024-01-01',
    direccion: 'Av. Industrial 123',
    print_pie_comprobante: 'Conserve su ticket',
  };
  const payload = {
    venta: {
      id: 10,
      numero: 'FA 0001-00000123',
      fecha: '2026-11-23',
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      cliente_nombre: 'Comercio Monotributo',
      cliente_cuit: '20301112223',
      cliente_condicion_iva: 'Monotributo',
      neto: 10000,
      iva: 2100,
      total: 12100,
      cae: '74445556667778',
      cae_vencimiento: '2026-12-03',
    },
    lineas: [
      { descripcion: 'Zapatilla Urbana T40', cantidad: 2, precio_unitario: 5000, subtotal: 10000, alicuota_iva: 21 },
    ],
  };

  for (const formato of ['ticket80', 'ticket58']) {
    const buf = generateVentaPdf({ ...payload, formato }, emp);
    assertValidPdf(buf, formato);
    const str = buf.toString('latin1');
    assert.ok(str.includes('74445556667778'), `${formato} debe incluir CAE`);
    assert.ok(str.includes('Vto CAE: 03/12/2026'), `${formato} debe incluir Vto CAE`);
    assert.ok(str.includes('Conserve su ticket'), `${formato} debe incluir print_pie_comprobante`);
    assert.ok(str.includes('27.618'), `${formato} debe incluir leyenda RG 5003/21 para Factura A a Monotributo`);
    assert.ok(str.includes(' re\n') || str.includes('re\nf\n') || str.includes(' re '), `${formato} debe dibujar el QR fiscal AFIP`);
  }
});

test('Ticket de venta discrimina Otros Impuestos cuando hay percepciones cargadas', () => {
  const emp = {
    razon_social: 'Vagnora ERP SRL',
    cuit: '30712345679',
    condicion_iva: 'Responsable Inscripto',
    direccion: 'Av. Industrial 123',
  };
  const buf = generateVentaPdf({
    formato: 'ticket80',
    venta: {
      id: 11,
      numero: 'FA 0001-00000124',
      fecha: '2026-11-23',
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      cliente_nombre: 'Cliente RI',
      cliente_cuit: '20301112223',
      cliente_condicion_iva: 'Responsable Inscripto',
      neto: 10000,
      iva_monto: 2100,
      otros_impuestos_monto: 321,
      total: 12421,
      cae: '74445556667779',
      cae_vencimiento: '2026-12-03',
    },
    lineas: [
      { descripcion: 'Zapatilla Urbana T40', cantidad: 2, precio_unitario: 5000, subtotal: 10000, alicuota_iva: 21 },
    ],
  }, emp);
  assertValidPdf(buf, 'TicketPercepciones');
  const str = buf.toString('latin1');
  assert.ok(str.includes('Otros Impuestos'), 'El ticket debe discriminar otros impuestos/percepciones');
  assert.ok(str.includes('321,00'), 'El ticket debe mostrar el monto de otros impuestos');
});

test('Orden de Compra PDF: proveedor, ítems, total estimado y firmas', () => {
  const emp = { razon_social: 'Vagnora ERP SRL', cuit: '30712345679', condicion_iva: 'Responsable Inscripto', direccion: 'Av. Industrial 123' };
  const buf = generateOrdenCompraPdf({
    orden: {
      numero: 'OC 0001-00000042',
      fecha: '2026-11-23',
      proveedor_nombre: 'Proveedor de Cuero SA',
      proveedor_cuit: '30-70999888-1',
      estado: 'Enviada',
      total_estimado: 1500,
    },
    lineas: [
      { descripcion: 'Cuero vacuno', cantidad: 10, udm: 'unidades', precio_unitario: 100, subtotal: 1000 },
      { descripcion: 'Hebillas', cantidad: 20, udm: 'unidades', precio_unitario: 25, subtotal: 500 },
    ],
  }, emp);
  assertValidPdf(buf, 'OrdenCompraPdf');
  const str = buf.toString('latin1');
  assert.ok(str.includes('ORDEN DE COMPRA'), 'Debe titular Orden de Compra');
  assert.ok(str.includes('Proveedor de Cuero SA'), 'Debe incluir el proveedor');
  assert.ok(str.includes('Cuero vacuno'), 'Debe incluir los ítems');
  assert.ok(str.includes('Hebillas'), 'Debe incluir los ítems');
  assert.ok(str.includes('1.500,00'), 'Debe mostrar el total estimado');
  assert.ok(str.includes('Proveedor'), 'Debe incluir línea de firma del proveedor');
  assert.ok(str.includes('U.M.'), 'La unidad de medida va en columna propia, sin invadir la descripción');
  assert.ok(str.includes('DOCUMENTO NO V') && str.includes('COMO FACTURA'), 'La leyenda bajo la letra fiscal es la unificada y se corta dentro de su columna');
  assert.ok(!str.includes('COMERCIAL'), 'La leyenda unificada no dice comercial');
});

test('Reportes contables PDF: Balance, Libro Mayor y Estado de Resultados válidos con totales', () => {
  const emp = { razon_social: 'Vagnora ERP SRL', cuit: '30712345679', condicion_iva: 'Responsable Inscripto', direccion: 'Av. Industrial 123' };

  const balPdf = generateBalancePdf({
    filtros: { desde: '2026-11-01', hasta: '2026-11-30' },
    items: [
      { codigo: '1.1.01', nombre: 'Caja Tesorería', tipo: 'Activo', total_debe: 5000, total_haber: 1250, saldo: 3750 },
      { codigo: '5.1.01', nombre: 'Costo de Ventas', tipo: 'Egreso', total_debe: 2000, total_haber: 0, saldo: 2000 },
    ],
  }, emp);
  assertValidPdf(balPdf, 'BalancePdf');
  const balStr = balPdf.toString('latin1');
  assert.ok(balStr.includes('Caja Tesorer'), 'Balance debe listar las cuentas');
  assert.ok(balStr.includes('7.000,00'), 'Balance debe totalizar sumas');

  const lmPdf = generateLibroMayorPdf({
    cuenta: { codigo: '1.1.01', nombre: 'Caja Tesorería' },
    filtros: { desde: '2026-11-01', hasta: '2026-11-30' },
    total_debe: 5000,
    total_haber: 1250,
    saldo_final: 3750,
    movimientos: [
      { fecha: '2026-11-05', asiento_numero: '0001-00000001', concepto: 'Apertura', debe: 5000, haber: 0, saldo_acumulado: 5000 },
      { fecha: '2026-11-20', asiento_numero: '0001-00000002', concepto: 'Pago proveedor', debe: 0, haber: 1250, saldo_acumulado: 3750 },
    ],
  }, emp);
  assertValidPdf(lmPdf, 'LibroMayorPdf');
  const lmStr = lmPdf.toString('latin1');
  assert.ok(lmStr.includes('Pago proveedor'), 'Libro Mayor debe listar los movimientos');
  assert.ok(lmStr.includes('3.750,00'), 'Libro Mayor debe mostrar el saldo acumulado/final');

  const erPdf = generateEstadoResultadosPdf({
    filtros: { desde: '2026-11-01', hasta: '2026-11-30' },
    ingresos: [{ codigo: '4.1.01', nombre: 'Ventas', importe: 9000 }],
    egresos: [{ codigo: '5.1.01', nombre: 'Costo de Ventas', importe: 3200 }],
    total_ingresos: 9000,
    total_egresos: 3200,
    resultado_neto: 5800,
  }, emp);
  assertValidPdf(erPdf, 'EstadoResultadosPdf');
  const erStr = erPdf.toString('latin1');
  assert.ok(erStr.includes('Ventas'), 'Estado de Resultados debe listar ingresos');
  assert.ok(erPdf.toString('latin1').includes('5.800,00'), 'Estado de Resultados debe mostrar el resultado neto');
});
