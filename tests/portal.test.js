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
    assert.match(pub1.pdf_url, /\/api\/portal\/public\/.+\/pdf(\?db=.+)?$/);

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
      decision: 'aprobado', nombre: 'Proveedor Portal', dni: '20-38449379-4', email: 'prov@ejemplo.com',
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
  await withIsolatedDb(async (dbName) => {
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
    const pub = await defaultPortalService.getPublico(enlace.token, { dbName });
    assert.equal(pub.es_portal_contacto, true);
    assert.equal(pub.documentos.length, 2);
    assert.equal(pub.total, 3500);
    assert.ok(pub.documentos.every(d => d.pdf_url.includes(enlace.token) && d.pdf_url.includes('/pdf/venta/') && !d.pdf_url.includes(`/pdf/venta/${d.id}?`)));
    assert.ok(pub.documentos.every(d => d.pdf_url.includes('?db=')), 'el PDF lleva la base de origen para abrirse en cualquier pestana');

    const pdf = await defaultPortalService.generarPdfDocumentoPorToken(enlace.token, 'venta', v1);
    assert.ok(pdf.buffer.length > 500);
    assert.match(pdf.filename, /^Venta_/);

    await assert.rejects(
      () => defaultPortalService.generarPdfDocumentoPorToken(enlace.token, 'venta', vAjeno),
      (err) => err.status === 403 || err.status === 404,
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
    const user = { id: admin.user.id, username: 'cliente_auth', nombre: 'Cliente Auth', contacto_id: cliId, permisos: ['portal.acceder'] };
    const resumen = await defaultPortalService.resumenContactoAutenticado(user);
    assert.equal(resumen.vinculado, true);
    assert.equal(resumen.contacto.es_cliente, true);
    assert.equal(resumen.ventas.length, 1);
    assert.equal(resumen.ventas[0].total, 1000);
    assert.equal(resumen.compras, null);

    // Usuario sin contacto vinculado pero con email de un contacto existente:
    // se auto-vincula solo, sin pedirle nada al administrador.
    const sinVinculo = { id: user.id, username: 'cliente_auth', nombre: 'Cliente Auth', email: 'auth@ejemplo.com', contacto_id: null, permisos: ['portal.acceder'] };
    const autoResumen = await defaultPortalService.resumenContactoAutenticado(sinVinculo);
    assert.equal(autoResumen.vinculado, true);
    assert.equal(autoResumen.ventas.length, 1);
    assert.equal(sinVinculo.contacto_id, cliId);
    // Sin el permiso fino del portal, ni el resumen ni los datos se entregan.
    await assert.rejects(() => defaultPortalService.resumenContactoAutenticado({ id: 2, contacto_id: cliId, permisos: [] }), (err) => err.status === 403);
    assert.throws(() => defaultPortalService.getMiContacto({ id: 2, contacto_id: cliId, permisos: ['ventas.ver'] }), (err) => err.status === 403);

    // Edición propia con lista blanca: el CUIT y el rol comercial no se tocan.
    const actualizado = defaultPortalService.actualizarMiContacto(user, {
      nombre: 'Cliente Auth SA', razon_social: 'Cliente Auth Sociedad Anónima', provincia: 'Córdoba',
      telefono: '222', direccion: 'Calle Nueva 123', banco: 'Banco Nación', cbu_cvu: '0110599520000001234567', alias: 'mi.alias.mp', titular_cuenta: 'Cliente Auth', cuit: '20-99999999-9', es_proveedor: 1, limite_credito: 500000,
    });
    assert.equal(actualizado.nombre, 'Cliente Auth SA');
    assert.equal(actualizado.razon_social, 'Cliente Auth Sociedad Anónima');
    assert.equal(actualizado.provincia, 'Córdoba');
    assert.equal(actualizado.telefono, '222');
    assert.equal(actualizado.direccion, 'Calle Nueva 123');
    assert.equal(actualizado.banco, 'Banco Nación');
    assert.equal(actualizado.cbu_cvu, '0110599520000001234567');
    assert.equal(actualizado.alias, 'mi.alias.mp');
    assert.equal(actualizado.titular_cuenta, 'Cliente Auth');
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
    const user = { id: admin.user.id, username: 'empleado_auth', nombre: 'Juan Empleado', contacto_id: cliId, permisos: ['portal.acceder'] };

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

    // Tipos LCT nuevos: nacen Pendiente y con goce por defecto.
    const solMatrimonio = await defaultPortalService.solicitarLicencia(user, {
      tipo: 'Licencia por Matrimonio', fecha_desde: '2027-03-01', fecha_hasta: '2027-03-10', motivo: 'Casamiento',
    });
    assert.ok(solMatrimonio.id > 0);
    const licMatrimonio = (await defaultPortalService.listMisLicencias(user)).find(l => Number(l.id) === Number(solMatrimonio.id));
    assert.equal(licMatrimonio.tipo, 'Licencia por Matrimonio');
    assert.equal(Number(licMatrimonio.con_goce), 1);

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

test('Portal autenticado: el alta de empleado crea su contacto persona y el legajo se enlaza por CUIL', async () => {
  const nominaSvc = await import('../src/modules/rrhh/services/nominaService.js');
  await withIsolatedDb(async () => {
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const empleadoRepo = new BaseRepository({ model: MODELS.empleados });

    // Alta de empleado sin contacto previo: se crea la ficha persona sola.
    const empId = nominaSvc.createEmpleado({
      nombre: 'María', apellido: 'Prueba', cuil: '27-30123456-8', fecha_ingreso: '2026-01-15', sector: 'Administración',
    });
    const emp = empleadoRepo.findById(empId);
    assert.ok(emp.contacto_id > 0, 'el empleado nace con su contacto vinculado');
    const contactoEmp = contactoRepo.findById(emp.contacto_id);
    assert.equal(String(contactoEmp.cuit).replace(/\D/g, ''), '27301234568');
    assert.equal(contactoEmp.nombre, 'Prueba María');

    // Segunda alta con el mismo CUIL reutiliza la misma ficha.
    const emp2Id = nominaSvc.createEmpleado({
      nombre: 'María', apellido: 'Prueba', cuil: '27301234568', fecha_ingreso: '2026-02-01', sector: 'Administración',
    });
    assert.equal(empleadoRepo.findById(emp2Id).contacto_id, emp.contacto_id);

    // Legajo histórico sin contacto: el portal lo enlaza por CUIL al entrar.
    const cliId = contactoSvc.createContacto({ nombre: 'Empleado Histórico', email: 'historico@ejemplo.com', es_cliente: true, cuit: '20-20998877-2' });
    const empHId = empleadoRepo.create({ nombre: 'Historico', apellido: 'Empleado', cuil: '20-20998877-2', contacto_id: null, sector: 'Producción' });
    const authSvc = await import('../src/modules/base/services/authService.js');
    const admin = authSvc.setupInitialAdmin({ username: 'historico_auth', nombre: 'Historico', password: 'Password123!' });
    const user = { id: admin.user.id, username: 'historico_auth', nombre: 'Historico', contacto_id: cliId, permisos: ['portal.acceder'] };
    const legajo = await defaultPortalService.getMiLegajo(user);
    assert.equal(legajo.empleado.id, empHId);
    assert.equal(empleadoRepo.findById(empHId).contacto_id, cliId);
  }, 'portal_emp_alta');
});

test('Portal autenticado: mi cuenta corriente suma ventas, compras, cobros y pagos propios', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Cuenta Corriente', email: 'cc@ejemplo.com', es_cliente: true, es_proveedor: true });
    const prod = crearProducto();
    ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    });
    const cobroRepo = new BaseRepository({ model: MODELS.cobros });
    cobroRepo.create({ fecha: '2026-12-10', contacto_id: cliId, numero: 'RC-CC-1', monto: 400, metodo: 'Transferencia', estado: 'Confirmado' });
    const pagoRepo = new BaseRepository({ model: MODELS.pagos });
    pagoRepo.create({ fecha: '2026-12-11', contacto_id: cliId, numero: 'OP-CC-1', monto: 200, metodo: 'Transferencia', estado: 'Confirmado' });

    const authSvc = await import('../src/modules/base/services/authService.js');
    const admin = authSvc.setupInitialAdmin({ username: 'cc_auth', nombre: 'CC Auth', password: 'Password123!' });
    const user = { id: admin.user.id, username: 'cc_auth', nombre: 'CC Auth', contacto_id: cliId, permisos: ['portal.acceder'] };

    const cc = await defaultPortalService.miCuentaCorriente(user);
    assert.equal(cc.movsCliente.length, 2);
    assert.equal(cc.saldoCliente, 600);
    assert.equal(cc.movsProveedor.length, 1);
    assert.equal(cc.saldoProveedor, -200);

    const pdf = await defaultPortalService.generarPdfCuentaCorriente(user);
    assert.ok(pdf.buffer.length > 500);
    assert.equal(pdf.buffer.toString('latin1').startsWith('%PDF'), true);
    assert.match(pdf.filename, /^CuentaCorriente_/);
  }, 'portal_cc');
});

test('Portal autenticado: mis archivos reúne adjuntos de la ficha, carpetas y proyectos, sin los ajenos', async () => {
  const metaSvc = await import('../src/modules/base/services/metaService.js');
  await withIsolatedDb(async () => {
    const fs = await import('node:fs');
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Archivos', email: 'archivos@ejemplo.com', es_cliente: true });
    const otroId = contactoSvc.createContacto({ nombre: 'Cliente Ajeno Archivos', email: 'ajeno-archivos@ejemplo.com', es_cliente: true });
    const authSvc = await import('../src/modules/base/services/authService.js');
    const admin = authSvc.setupInitialAdmin({ username: 'archivos_auth', nombre: 'Archivos Auth', password: 'Password123!' });
    const user = { id: admin.user.id, username: 'archivos_auth', nombre: 'Archivos Auth', contacto_id: cliId, permisos: ['portal.acceder'] };

    const carpetaRepo = new BaseRepository({ model: MODELS.carpetas });
    const proyectoRepo = new BaseRepository({ model: MODELS.proyectos });
    const carpetaId = carpetaRepo.create({ nombre: 'Carpeta del cliente', tipo: 'expediente', contacto_id: cliId });
    const proyId = proyectoRepo.create({ codigo: 'PR-ARCH-1', nombre: 'Proyecto archivos', contacto_id: cliId, tipo: 'cliente' });

    const adjFicha = metaSvc.saveAdjunto({ tipo: 'contacto', id: cliId, nombre: 'constancia.pdf', mime_type: 'application/pdf', data_base64: Buffer.from('%PDF-ficha').toString('base64'), user });
    const adjCarpeta = metaSvc.saveAdjunto({ tipo: 'carpeta', id: carpetaId, nombre: 'expediente.pdf', mime_type: 'application/pdf', data_base64: Buffer.from('%PDF-expediente').toString('base64'), user });
    const adjProyecto = metaSvc.saveAdjunto({ tipo: 'proyecto', id: proyId, nombre: 'presentacion.pdf', mime_type: 'application/pdf', data_base64: Buffer.from('%PDF-proyecto').toString('base64'), user });
    const adjAjeno = metaSvc.saveAdjunto({ tipo: 'contacto', id: otroId, nombre: 'secreto.pdf', mime_type: 'application/pdf', data_base64: Buffer.from('%PDF-ajeno').toString('base64'), user });

    const archivos = await defaultPortalService.listMisArchivos(user);
    assert.deepEqual(archivos.map(a => a.nombre).sort(), ['constancia.pdf', 'expediente.pdf', 'presentacion.pdf']);
    assert.ok(archivos.find(a => a.id === adjFicha).origen.match(/ficha/i));
    assert.ok(archivos.find(a => a.id === adjCarpeta).origen.match(/Carpeta/i));
    assert.ok(archivos.find(a => a.id === adjProyecto).origen.match(/Proyecto/i));

    const adj = await defaultPortalService.descargarArchivoAutenticado(user, adjFicha);
    assert.equal(fs.existsSync(adj.fullPath), true);
    await assert.rejects(
      () => defaultPortalService.descargarArchivoAutenticado(user, adjAjeno),
      (err) => err.status === 403,
    );
  }, 'portal_archivos');
});

test('Portal autenticado: tareas propias gestionables en pantalla propia y archivos subibles', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Tareas', email: 'tareas@ejemplo.com', es_cliente: true });
    const otroId = contactoSvc.createContacto({ nombre: 'Cliente Tareas Ajeno', email: 'tareas-ajeno@ejemplo.com', es_cliente: true });
    const authSvc = await import('../src/modules/base/services/authService.js');
    const admin = authSvc.setupInitialAdmin({ username: 'tareas_auth', nombre: 'Tareas Auth', password: 'Password123!' });
    const user = { id: admin.user.id, username: 'tareas_auth', nombre: 'Tareas Auth', contacto_id: cliId, permisos: ['portal.acceder'] };
    const sinPermiso = { id: admin.user.id, username: 'tareas_auth', nombre: 'Tareas Auth', contacto_id: cliId, permisos: [] };

    // Crear y gestionar la propia tarea.
    const creada = defaultPortalService.crearMiTarea(user, {
      titulo: 'Revisar pedido', descripcion: '<p>Detalle</p>', prioridad: 'Alta', fecha_inicio: '2026-12-20', fecha_vencimiento: '2026-12-22',
    });
    assert.ok(creada.id > 0);
    assert.equal(creada.contacto_id, cliId);
    assert.equal(creada.estado, 'Pendiente');

    const actualizada = defaultPortalService.actualizarMiTarea(user, creada.id, { estado: 'En Proceso', titulo: 'Revisar pedido urgente' });
    assert.equal(actualizada.estado, 'En Proceso');
    assert.equal(actualizada.titulo, 'Revisar pedido urgente');
    const completada = defaultPortalService.actualizarMiTarea(user, creada.id, { estado: 'Completada' });
    assert.ok(completada.completada_en);

    // Sin permiso del portal no hay gestión; tarea ajena tampoco.
    assert.throws(() => defaultPortalService.crearMiTarea(sinPermiso, { titulo: 'X' }), (err) => err.status === 403);
    const tareaRepo = new BaseRepository({ model: MODELS.tareas });
    const ajenaId = tareaRepo.create({ titulo: 'Ajena', contacto_id: otroId });
    assert.throws(() => defaultPortalService.actualizarMiTarea(user, ajenaId, { titulo: 'Hack' }), (err) => err.status === 403);
    assert.throws(() => defaultPortalService.getMiTarea(user, ajenaId), (err) => err.status === 403);

    // Archivos: subir a la propia ficha, renombrar y eliminar; el ajeno no se toca.
    const fs = await import('node:fs');
    const subida = await defaultPortalService.subirMiArchivo(user, {
      nombre: 'constancia-portal.pdf', mime_type: 'application/pdf',
      data_base64: Buffer.from('%PDF-subido').toString('base64'),
    });
    assert.ok(subida.id > 0);
    const renombrada = await defaultPortalService.renombrarMiArchivo(user, subida.id, { nombre: 'constancia-renombrada.pdf' });
    assert.equal(renombrada.nombre, 'constancia-renombrada.pdf');
    assert.equal(fs.existsSync((await defaultPortalService.descargarArchivoAutenticado(user, subida.id)).fullPath), true);
    assert.equal(await defaultPortalService.eliminarMiArchivo(user, subida.id), true);
    await assert.rejects(() => defaultPortalService.descargarArchivoAutenticado(user, subida.id), (err) => err.status === 403);
  }, 'portal_tarc');
});

test('Portal: el PDF se puede pedir por número visible en vez de por id interno', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Numero', email: 'numero@ejemplo.com', es_cliente: true });
    const prod = crearProducto();
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    });
    const venta = ventaSvc.getVentaById(ventaId).venta;
    assert.ok(venta.numero);

    const enlace = await defaultPortalService.crearEnlace({ entidad_tipo: 'cliente_ventas', entidad_id: cliId, contacto_id: cliId });
    const pdf = await defaultPortalService.generarPdfDocumentoPorToken(enlace.token, 'venta', venta.numero);
    assert.ok(pdf.buffer.length > 500);
    assert.match(pdf.filename, /^Venta_/);
  }, 'portal_numero');
});

test('Operaciones: el Incoterm se guarda junto al envío', async () => {
  const opStockSvc = await import('../src/modules/inventario/services/operacionStockService.js');
  await withIsolatedDb(async () => {
    const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
    const prod = crearProducto();
    const opId = opStockSvc.createOperacionStock({
      tipo: 'recepcion', ubicacion_destino_id: depCentral.id, estado: 'Borrador', motivo: 'Incoterm test',
      lineas: [{ producto_id: prod.id, cantidad: 1 }],
    });
    opStockSvc.updateOperacionStockMeta(opId, { incoterm: 'fob', envio: 'Buque', codigo_seguimiento: 'SEG-1' });
    const det = opStockSvc.getOperacionStockById(opId);
    assert.equal(det.operacion.incoterm, 'FOB');
    assert.equal(det.operacion.envio, 'Buque');
    assert.equal(det.operacion.codigo_seguimiento, 'SEG-1');
  }, 'op_incoterm');
});
