import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { defaultMensajesInternosService } from '../src/modules/mensajes/services/mensajesInternosService.js';
import { defaultCrmPipelineService } from '../src/modules/crm/services/crmPipelineService.js';
import { ProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const presupuestoRepo = new BaseRepository({ model: MODELS.presupuestos });

function crearProducto(codigo) {
  const res = prodSvc.createPlantilla({
    nombre: `Prod ${codigo}`, codigo, tipo: 'almacenable', se_vende: true, se_compra: true, costo: 100, precio: 1000, udm: 'unidades',
  });
  const pltId = typeof res === 'object' ? (res.id ?? res.plantilla_id) : res;
  return productoRepo.query().where('plantilla_id', pltId).get();
}

test('§5: presupuesto desde portal scoped al contacto de sesión y conversión CRM preserva vendedor', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_r5', nombre: 'Admin R5', password: 'Password123!' });
    const comisionistaId = contactoSvc.createContacto({ nombre: 'Comisionista R5', es_proveedor: 1 });
    const clienteId = contactoSvc.createContacto({ nombre: 'Cliente R5', es_cliente: 1 });
    const otroId = contactoSvc.createContacto({ nombre: 'Otro Cliente R5', es_cliente: 1 });
    const userCliente = { id: admin.user.id, username: 'cli_r5', nombre: 'Cliente R5', contacto_id: clienteId, permisos: ['portal.acceder'] };
    const userOtro = { id: admin.user.id, username: 'otro_r5', nombre: 'Otro', contacto_id: otroId, permisos: ['portal.acceder'] };
    const prod = crearProducto('R5-01');

    const sol = await defaultPortalService.solicitarPresupuestoDesdePortal(userCliente, {
      items: [{ producto_id: prod.id, cantidad: 3 }], notas: 'Necesito cotización inmediata',
    });
    assert.ok(sol.id);
    const venta = ventaRepo.findById(sol.id);
    assert.equal(Number(venta.contacto_id), Number(clienteId), 'siempre el contacto de la sesión');
    assert.equal(venta.estado, 'Presupuesto');

    const mios = await defaultPortalService.listMisPresupuestos(userCliente);
    assert.equal(mios.length, 1);
    const ajenos = await defaultPortalService.listMisPresupuestos(userOtro);
    assert.equal(ajenos.length, 0, 'otro cliente no ve el presupuesto ajeno');

    // CRM: oportunidad con vendedor/comisionista -> convertirAPresupuesto los preserva.
    const op = defaultCrmPipelineService.createOportunidad({
      contacto_id: clienteId, titulo: 'Compra R5', vendedor_usuario_id: admin.user.id,
      comisionista_contacto_id: comisionistaId, proxima_accion: 'Llamar mañana', fecha_proxima_accion: '2026-08-10',
    }, admin.user);
    assert.equal(op.proxima_accion, 'Llamar mañana');
    const conv = defaultCrmPipelineService.convertirAPresupuesto(op.id, {}, admin.user);
    const pres = presupuestoRepo.findById(conv.presupuesto_id);
    assert.equal(Number(pres.vendedor_usuario_id), Number(admin.user.id));
    assert.equal(Number(pres.comisionista_contacto_id), Number(comisionistaId));

    // La próxima acción se proyecta al calendario (origen crm).
    const cal = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-08-01', hasta: '2026-08-31' });
    assert.ok(cal.some(e => e.origen === 'crm' && e.fecha === '2026-08-10' && e.id === op.id));
  });
});

test('§7b: fichaje portal entrada/salida con horas del día y bloqueo tras baja', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_fich', nombre: 'Admin Fich', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({ nombre: 'Fichador', apellido: 'Test', cuil: '20-30123456-3', sueldo_basico: 300000 });
    const emp = nominaSvc.getEmpleadoDetalle(empId).empleado;
    const userPortal = { id: admin.user.id, username: 'fich_portal', nombre: 'Fichador', contacto_id: emp.contacto_id, permisos: ['portal.acceder'] };

    await defaultPortalService.ficharSelf(userPortal, { tipo: 'entrada', notas: '' });
    const svc = await import('../src/modules/rrhh/services/nominaService.js');
    svc.ficharEmpleado(empId, { tipo: 'pausa_inicio', fecha_hora: '2026-12-20T13:00:00', origen: 'portal' }, admin.user);
    svc.ficharEmpleado(empId, { tipo: 'pausa_fin', fecha_hora: '2026-12-20T13:30:00', origen: 'portal' }, admin.user);
    svc.ficharEmpleado(empId, { tipo: 'salida', fecha_hora: '2026-12-20T17:00:00', origen: 'portal' }, admin.user);

    const lista = await defaultPortalService.listMisFichajes(userPortal, { desde: '2026-12-20', hasta: '2026-12-20' });
    assert.ok(lista.fichajes.length >= 3);
    const resumenHoy = (lista.resumen || []).find(r => r.fecha === '2026-12-20');
    // Entrada "ahora" sin hora explícita: la pausa de 30 min sí debe registrarse.
    assert.ok(resumenHoy.minutos_pausa >= 30);

    const resumenAdmin = nominaSvc.listFichajesEmpleado(empId, { desde: '2026-12-20', hasta: '2026-12-20' });
    assert.ok(resumenAdmin.resumen.some(r => r.fecha === '2026-12-20'));

    nominaSvc.darDeBajaEmpleado(empId, { fecha_baja: '2026-12-21', motivo_baja: 'renuncia' }, admin.user);
    await assert.rejects(() => defaultPortalService.ficharSelf(userPortal, { tipo: 'entrada' }), /legajo|vinculado/i);
    assert.throws(
      () => nominaSvc.ficharEmpleado(empId, { tipo: 'entrada', origen: 'portal' }, admin.user),
      /dado de baja/,
    );
  });
});

test('§6: licencia salud/ART con siniestro y proyección de alta médica en calendario', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_art', nombre: 'Admin ART', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({ nombre: 'Salud', apellido: 'Test', cuil: '27-30123456-8', sueldo_basico: 300000, fecha_ingreso: '2020-01-01' });
    const licId = nominaSvc.createLicencia({
      empleado_id: empId, tipo: 'Accidente de Trabajo',
      fecha_desde: '2026-08-01', fecha_hasta: '2026-08-20', dias: 20,
      estado: 'Aprobada',
      certificado_numero: 'CERT-778', institucion_medica: 'Clínica San Lucas',
      fecha_alta_medica: '2026-08-24', numero_siniestro_art: 'SIN-2026-991', reintegro_art: 1,
    }, admin.user);
    const lic = nominaSvc.listLicencias({ empleado_id: empId })[0];
    assert.equal(lic.id, licId);
    assert.equal(lic.numero_siniestro_art, 'SIN-2026-991');
    assert.equal(lic.fecha_alta_medica, '2026-08-24');
    assert.equal(Number(lic.reintegro_art), 1);

    const cal = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-08-01', hasta: '2026-08-31' });
    const alta = cal.find(e => e.estado === 'alta_medica' && e.id === empId);
    assert.ok(alta, `estados: ${cal.filter(e => e.origen === 'rrhh_vencimiento').map(e => e.estado).join(',')}`);
    assert.equal(alta.fecha, '2026-08-24');
  });
});

test('§10: mensajería interna con aislamiento (tercero no lee mensajes ajenos)', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_msg', nombre: 'Admin Msg', password: 'Password123!' });
    const usuario2Id = authSvc.createUsuario({ username: 'destinatario2', nombre: 'Destino Dos', password: 'Password123!' });
    const usuario3Id = authSvc.createUsuario({ username: 'tercero3', nombre: 'Tercero Tres', password: 'Password123!' });
    const userAdmin = { id: admin.user.id, username: 'admin_msg', permisos: ['*'] };
    const user2 = { id: usuario2Id, username: 'destinatario2', permisos: [] };
    const user3 = { id: usuario3Id, username: 'tercero3', permisos: [] };

    const enviado = defaultMensajesInternosService.enviarMensaje(userAdmin, {
      destinatario_usuario_id: usuario2Id, asunto: 'Reunión', cuerpo: 'Nos vemos a las 10.',
    });
    assert.ok(enviado.id);
    assert.equal(defaultMensajesInternosService.listMensajes(user2, { bandeja: 'recibidos' }).length, 1);
    assert.equal(defaultMensajesInternosService.contarNoLeidos(user2).no_leidos, 1);
    assert.equal(defaultMensajesInternosService.listMensajes(user3, { bandeja: 'recibidos' }).length, 0);
    assert.equal(defaultMensajesInternosService.leerMensaje(user3, enviado.id), null, 'un tercero no puede leerlo');

    const leido = defaultMensajesInternosService.leerMensaje(user2, enviado.id);
    assert.ok(leido.leido_en);
    assert.equal(defaultMensajesInternosService.contarNoLeidos(user2).no_leidos, 0);
    assert.equal(defaultMensajesInternosService.listMensajes(userAdmin, { bandeja: 'enviados' }).length, 1);
    void ventaSvc;
  });
});
