import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { presupuestoRepo } from '../src/modules/mrp/services/presupuestoService.js';

const portalRepo = new BaseRepository({ model: MODELS.portal_enlaces });

function crearProducto() {
  const suf = Math.random().toString(36).slice(2, 7);
  const pltRes = prodSvc.createPlantilla({
    nombre: `Insumo Portal ${suf}`, codigo: `INS-PORTAL-${suf}`, se_fabrica: false, se_compra: true, se_vende: true,
    costo: 100, precio: 200, udm: 'unidades',
  });
  const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
  return new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
}

test('Portal de terceros: enlace valido, accesos registrados, revocacion y vencimiento', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Portal', es_cliente: true });
    const prod = crearProducto();
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 0 }],
    });

    const enlace = await defaultPortalService.crearEnlace({ entidad_tipo: 'venta', entidad_id: ventaId });
    assert.ok(enlace.token.length >= 32);
    assert.equal(enlace.url, `/portal/${enlace.token}`);

    const pub1 = await defaultPortalService.getPublico(enlace.token);
    assert.equal(pub1.entidad_tipo, 'venta');
    assert.equal(pub1.total, 2000);
    assert.equal(pub1.contacto_nombre, 'Cliente Portal');
    assert.equal(pub1.lineas.length, 1);
    assert.match(pub1.pdf_url, /\/api\/portal\/public\/.+\/pdf$/);

    const pub2 = await defaultPortalService.getPublico(enlace.token);
    assert.equal(pub2.entidad_tipo, 'venta');
    assert.equal(Number(portalRepo.findById(enlace.id).accesos_count), 2);

    const pdf = await defaultPortalService.generarPdfPorToken(enlace.token);
    assert.ok(pdf.buffer.length > 500);
    assert.match(pdf.filename, /^Venta_/);

    defaultPortalService.revocarEnlace(enlace.id);
    await assert.rejects(() => defaultPortalService.getPublico(enlace.token), /revocado/);

    const vence = await defaultPortalService.crearEnlace({ entidad_tipo: 'venta', entidad_id: ventaId, dias_validez: 1 });
    portalRepo.update(vence.id, { expira_at: '2000-01-01T00:00:00.000Z' });
    await assert.rejects(() => defaultPortalService.getPublico(vence.token), /expiró/);
  }, 'portal_venta');
});

test('Portal: compra valida contacto, tipo no habilitado rechazado y presupuesto decide con hash', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Portal', es_proveedor: true });
    const otroId = contactoSvc.createContacto({ nombre: 'Otro Portal', es_proveedor: true });
    const prod = crearProducto();
    const compraId = compraSvc.createCompra({
      contacto_id: provId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 3, precio_unitario: 700, alicuota_iva: 0 }],
    });

    await assert.rejects(
      () => defaultPortalService.crearEnlace({ entidad_tipo: 'compra', entidad_id: compraId, contacto_id: otroId }),
      /no coincide/,
    );
    await assert.rejects(
      () => defaultPortalService.crearEnlace({ entidad_tipo: 'cobro', entidad_id: compraId }),
      /no habilitado/,
    );

    const enlaceCompra = await defaultPortalService.crearEnlace({ entidad_tipo: 'compra', entidad_id: compraId });
    assert.equal((await defaultPortalService.getPublico(enlaceCompra.token)).total, 2100);

    const presId = presupuestoRepo.create({
      titulo: 'Presupuesto portal',
      fecha: '2026-12-15',
      contacto_id: provId,
      total_monto: 9000,
      estado: 'Borrador',
    });
    const enlacePres = await defaultPortalService.crearEnlace({ entidad_tipo: 'presupuesto', entidad_id: presId });
    const decision = await defaultPortalService.decidir(enlacePres.token, {
      decision: 'aprobado', nombre: 'Proveedor Portal', dni: '20-38449379-5', email: 'prov@ejemplo.com',
    }, { ip: '127.0.0.1' });
    assert.equal(decision.decision, 'aprobado');
    assert.ok(decision.decision_hash.length === 64);
    assert.equal(presupuestoRepo.findById(presId).estado, 'Aprobado');
    await assert.rejects(
      () => defaultPortalService.decidir(enlacePres.token, { decision: 'rechazado', nombre: 'X', dni: '1' }),
      /ya registró/,
    );
  }, 'portal_compra');
});

test('Correo: adjunto generado al vuelo desde el documento, sin archivo previo', async () => {
  const { MailService } = await import('../src/modules/base/services/mailService.js');
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Adjunto Gen', email: 'adjgen@ejemplo.com', es_cliente: true });
    const prod = crearProducto();
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1500, alicuota_iva: 0 }],
    });
    const capturados = [];
    const svc = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async (args) => { capturados.push(args); return { ok: true, response: '250 OK' }; },
    });
    await svc.enviarMail({
      contacto_id: cliId,
      asunto: 'Tu comprobante',
      cuerpo_html: '<p>Adjunto tu comprobante.</p>',
      adjuntos: [{ generado: { tipo: 'venta', id: ventaId } }],
    }, null);
    assert.equal(capturados.length, 1);
    assert.equal(capturados[0].attachments.length, 1);
    assert.match(capturados[0].attachments[0].filename, /^Venta_/);
    assert.equal(capturados[0].attachments[0].content.toString('latin1').startsWith('%PDF'), true);
    const envios = svc.listEnvios({ contacto_id: cliId });
    assert.equal(envios[0].adjuntos.length, 1);
    assert.ok(envios[0].adjuntos[0].adjunto_id > 0, 'el generado queda persistido como adjunto del envio para reintentar');
  }, 'portal_mailgen');
});

test('PDF remito: la marca de homologacion aparece con CAI en entorno de pruebas', async () => {
  const { specRemito } = await import('../src/modules/inventario/print/remitoDeclarativo.js');
  const spec = specRemito(
    { operacion: { numero: 'STK-00001', fecha: '2026-12-15', tipo: 'entrega', estado: 'Confirmado', cai: '71234567890123' }, lineas: [] },
    { afip_entorno: 'homologacion', cuit: '20-38449379-587' },
  );
  const textos = spec.bloques.filter(b => b.tipo === 'texto').map(b => b.texto || '');
  assert.ok(textos.some(t => t.includes('HOMOLOGACIÓN')), `bloques: ${textos.join(' | ')}`);
});

test('Portal por contacto: el cliente ve todas sus ventas y descarga cada PDF; otro contacto no', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Portal Lista', email: 'lista@ejemplo.com', es_cliente: true });
    const otroId = contactoSvc.createContacto({ nombre: 'Otro Cliente Lista', email: 'otro-lista@ejemplo.com', es_cliente: true });
    const prod = crearProducto();
    const mkVenta = (contacto_id, precio) => ventaSvc.createVenta({
      contacto_id, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: precio, alicuota_iva: 0 }],
    });
    const v1 = mkVenta(cliId, 1000);
    const v2 = mkVenta(cliId, 2500);
    const vAjeno = mkVenta(otroId, 500);

    const enlace = await defaultPortalService.crearEnlace({ entidad_tipo: 'cliente_ventas', entidad_id: cliId, contacto_id: cliId });
    const pub = await defaultPortalService.getPublico(enlace.token);
    assert.equal(pub.es_portal_contacto, true);
    assert.equal(pub.documentos.length, 2);
    assert.equal(pub.total, 3500);
    assert.ok(pub.documentos.every(d => d.pdf_url.includes(enlace.token) && d.pdf_url.includes(`/pdf/venta/${d.id}`)));

    const pdf = await defaultPortalService.generarPdfDocumentoPorToken(enlace.token, 'venta', v1);
    assert.ok(pdf.buffer.length > 500);
    assert.match(pdf.filename, /^Venta_/);

    await assert.rejects(
      () => defaultPortalService.generarPdfDocumentoPorToken(enlace.token, 'venta', vAjeno),
      (err) => err.status === 403,
    );
    void v2;
  }, 'portal_lista_cli');
});

test('Portal por contacto: el taller lista sus trabajos y avisa etapas desde la lista', async () => {
  const configSvc = await import('../src/modules/base/services/configService.js');
  const { ProduccionService } = await import('../src/modules/mrp/services/produccionService.js');
  await withIsolatedDb(async () => {
    const produccion = new ProduccionService();
    const tallerId = contactoSvc.createContacto({ nombre: 'Taller Lista SA', es_taller: true, es_proveedor: true });
    const suf = Math.random().toString(36).slice(2, 7);
    const nombreEtapa = `Aparado lista ${suf}`;
    configSvc.createEtapa({
      nombre: nombreEtapa, descripcion: '', orden: 93, dias_estimados: 2, costo_unidad: 50, taller_id: tallerId,
    });
    const modPltId = prodSvc.createPlantilla({
      nombre: `Zapato Lista ${suf}`, codigo: `ZAP-LISTA-${suf}`, se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] },
    });
    const modProd = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', modPltId).get();
    const ordenId = produccion.createOrden({
      plantilla_id: modPltId, fecha_inicio: '2026-11-20', generar_documentos: false,
      lineas: [{ producto_id: modProd.id, cantidad: 4 }],
    });
    const etapa = produccion.getOrdenDetalle(ordenId).etapas.find(e => e.nombre === nombreEtapa);
    assert.ok(etapa);

    const enlace = await defaultPortalService.crearEnlace({ entidad_tipo: 'taller_trabajos', entidad_id: tallerId, contacto_id: tallerId });
    const pub = await defaultPortalService.getPublico(enlace.token);
    assert.equal(pub.es_portal_contacto, true);
    assert.ok(Array.isArray(pub.taller_etapas) && pub.taller_etapas.length >= 1);
    assert.ok(pub.taller_etapas.some(e => Number(e.id) === Number(etapa.id)));

    const aviso = await defaultPortalService.avisarTaller(enlace.token, {
      etapa_id: etapa.id, cantidad_presentada: 4, cantidad_merma: 0, notas: 'Lista',
    }, { ip: '10.0.0.2' });
    assert.equal(aviso.decision, 'terminada');
    const etapaAfter = produccion.getOrdenDetalle(ordenId).etapas.find(e => e.id === etapa.id);
    assert.equal(etapaAfter.estado, 'Terminada');
  }, 'portal_lista_taller');
});

test('Portal autenticado: resumen por contacto de sesión, datos propios acotados y proyectos/tareas propias', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Autenticado', email: 'auth@ejemplo.com', es_cliente: true, telefono: '111' });
    const otroId = contactoSvc.createContacto({ nombre: 'Cliente Ajeno', email: 'ajeno@ejemplo.com', es_cliente: true });
    const prod = crearProducto();
    ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    });
    ventaSvc.createVenta({
      contacto_id: otroId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 9999, alicuota_iva: 0 }],
    });

    const authSvc = await import('../src/modules/base/services/authService.js');
    const admin = authSvc.setupInitialAdmin({ username: 'cliente_auth', nombre: 'Cliente Auth', password: 'Password123!' });
    const user = { id: admin.user.id, username: 'cliente_auth', nombre: 'Cliente Auth', contacto_id: cliId };
    const resumen = await defaultPortalService.resumenContactoAutenticado(user);
    assert.equal(resumen.vinculado, true);
    assert.equal(resumen.contacto.es_cliente, true);
    assert.equal(resumen.ventas.length, 1);
    assert.equal(resumen.ventas[0].total, 1000);
    assert.equal(resumen.compras, null);

    // Usuario sin contacto vinculado: sin resumen y sin edición de datos.
    assert.deepEqual(await defaultPortalService.resumenContactoAutenticado({ id: 1, contacto_id: null }), { vinculado: false });
    assert.throws(() => defaultPortalService.getMiContacto({ id: 1 }), /vinculado/);

    // Edición propia con lista blanca: el CUIT y el rol comercial no se tocan.
    const actualizado = defaultPortalService.actualizarMiContacto(user, {
      telefono: '222', direccion: 'Calle Nueva 123', cuit: '20-99999999-9', es_proveedor: 1, limite_credito: 500000,
    });
    assert.equal(actualizado.telefono, '222');
    assert.equal(actualizado.direccion, 'Calle Nueva 123');
    assert.notEqual(actualizado.cuit, '20-99999999-9');
    assert.equal(Number(actualizado.es_proveedor), 0);

    // Proyectos y tareas solo del contacto (o del usuario responsable).
    const proyectoRepo = new BaseRepository({ model: MODELS.proyectos });
    const tareaRepo = new BaseRepository({ model: MODELS.tareas });
    const proyId = proyectoRepo.create({ codigo: 'PR-AUTH-1', nombre: 'Proyecto del cliente', contacto_id: cliId, tipo: 'cliente' });
    proyectoRepo.create({ codigo: 'PR-AUTH-2', nombre: 'Proyecto ajeno', contacto_id: otroId, tipo: 'cliente' });
    tareaRepo.create({ titulo: 'Tarea del cliente', contacto_id: cliId, proyecto_id: proyId });
    tareaRepo.create({ titulo: 'Tarea ajena', contacto_id: otroId });
    tareaRepo.create({ titulo: 'Tarea como responsable', responsable_id: user.id });

    const proyectos = defaultPortalService.listMisProyectos(user);
    assert.equal(proyectos.length, 1);
    assert.equal(proyectos[0].id, proyId);
    const tareas = defaultPortalService.listMisTareas(user);
    assert.deepEqual(tareas.map(t => t.titulo).sort(), ['Tarea como responsable', 'Tarea del cliente']);
  }, 'portal_auth');
});

test('Portal autenticado empleado: legajo, solicitud de vacaciones pendiente y cobros/pagos/operaciones propias', async () => {
  const { defaultNominaService } = await import('../src/modules/rrhh/services/nominaService.js');
  await withIsolatedDb(async () => {
    const empleadoRepo = new BaseRepository({ model: MODELS.empleados });
    const cliId = contactoSvc.createContacto({ nombre: 'Empleado Portal', email: 'empleado@ejemplo.com', es_cliente: true, es_proveedor: true });
    const empId = empleadoRepo.create({ nombre: 'Juan', apellido: 'Empleado', contacto_id: cliId, sector: 'Producción', legajo: 'LEG-1' });
    const authSvc = await import('../src/modules/base/services/authService.js');
    const admin = authSvc.setupInitialAdmin({ username: 'empleado_auth', nombre: 'Juan Empleado', password: 'Password123!' });
    const user = { id: admin.user.id, username: 'empleado_auth', nombre: 'Juan Empleado', contacto_id: cliId };

    const resumen = await defaultPortalService.resumenContactoAutenticado(user);
    assert.equal(resumen.es_empleado, true);

    const legajo = await defaultPortalService.getMiLegajo(user);
    assert.equal(legajo.empleado.legajo, 'LEG-1');
    assert.ok('cct' in legajo);

    // Solicitud de vacaciones: nace Pendiente (la aprueba RRHH desde Nómina).
    const sol = await defaultPortalService.solicitarLicencia(user, {
      tipo: 'Vacaciones', fecha_desde: '2027-01-04', fecha_hasta: '2027-01-08', motivo: 'Descanso',
    });
    assert.ok(sol.id > 0);
    assert.equal(sol.estado, 'Pendiente');
    const licencias = await defaultPortalService.listMisLicencias(user);
    assert.equal(licencias.length, 1);
    assert.equal(licencias[0].estado, 'Pendiente');
    assert.equal(licencias[0].observaciones, 'Descanso');

    // No puede pedir una ausencia injustificada por esta vía.
    await assert.rejects(
      () => defaultPortalService.solicitarLicencia(user, { tipo: 'Ausencia Injustificada', fecha_desde: '2027-02-01' }),
      /no válido/i,
    );

    // Cobro y pago propios aparecen en el resumen; el ajeno no.
    const cobroRepo = new BaseRepository({ model: MODELS.cobros });
    const pagoRepo = new BaseRepository({ model: MODELS.pagos });
    cobroRepo.create({ fecha: '2026-12-01', contacto_id: cliId, numero: 'RC-1', monto: 1234, metodo: 'Transferencia', estado: 'Confirmado' });
    pagoRepo.create({ fecha: '2026-12-02', contacto_id: cliId, numero: 'OP-1', monto: 555, metodo: 'Transferencia', estado: 'Confirmado' });
    const resumen2 = await defaultPortalService.resumenContactoAutenticado(user);
    assert.equal(resumen2.cobros.length, 1);
    assert.equal(resumen2.cobros[0].numero, 'RC-1');
    assert.equal(resumen2.pagos.length, 1);
    assert.equal(resumen2.pagos[0].monto, 555);
    assert.ok(resumen2.operaciones_stock.length >= 0);

    // Liquidaciones del legajo (vacío hasta liquidar) no rompe.
    assert.deepEqual(await defaultPortalService.listMisLiquidaciones(user), []);
    assert.ok(defaultNominaService);
  }, 'portal_empleado');
});
