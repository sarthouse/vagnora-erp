import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import { MailService } from '../src/modules/base/services/mailService.js';
import { MailBindingsService } from '../src/modules/base/services/mailBindingsService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });

function setup() {
  const mailSvc = new MailService({
    isConfigured: () => true,
    sendViaSmtp: async () => { throw new Error('SMTP no debe llamarse desde el listener'); },
  });
  const bindings = new MailBindingsService({ mailService: mailSvc });
  const plantilla = mailSvc.createPlantilla({
    nombre: 'Venta confirmada',
    categoria: 'ventas',
    asunto: 'Venta {{numero}} confirmada',
    cuerpo_html: '<p>Hola {{contacto.nombre}}, tu total es {{total}}.</p>',
  });
  return { mailSvc, bindings, plantilla };
}

test('Mail bindings: CRUD con anti-spam por defecto, duplicados y aislamiento por empresa', async () => {
  await withIsolatedDb(async () => {
    const { mailSvc, bindings, plantilla } = setup();

    const creado = bindings.createBinding({
      evento: 'venta.confirmada', plantilla_id: plantilla.id, destinatario_tipo: 'contacto_entidad',
    });
    assert.equal(creado.activo, false, 'ningun binding nace activo');
    assert.ok(creado.creado_en && creado.actualizado_en);

    assert.throws(
      () => bindings.createBinding({ evento: 'venta.confirmada', plantilla_id: plantilla.id }),
      /Ya existe un envío automático/,
    );
    assert.throws(
      () => bindings.createBinding({ evento: 'evento.inventado', plantilla_id: plantilla.id }),
      /Evento no soportado/,
    );
    assert.throws(
      () => bindings.createBinding({ evento: 'crm.oportunidad_ganada', plantilla_id: plantilla.id, destinatario_tipo: 'email_fijo' }),
      /email fijo de destino no es válido/,
    );

    const actualizado = bindings.updateBinding(creado.id, { activo: 1 });
    assert.equal(actualizado.activo, true);
    assert.equal(bindings.listBindings({ evento: 'venta.confirmada', soloActivos: true }).length, 1);
    assert.equal(bindings.listBindings({ evento: 'venta.confirmada' }).length, 1);

    // Aislamiento multi-empresa.
    const otraId = empresaRepo.create({ razon_social: 'Otra SA Bindings' });
    const enOtra = await runWithEmpresa(otraId, async () => bindings.listBindings());
    assert.equal(enOtra.length, 0);
    await runWithEmpresa(otraId, async () => {
      const plantillaOtra = mailSvc.createPlantilla({
        nombre: 'Otra empresa', categoria: 'general', asunto: 'Aviso', cuerpo_html: '<p>Hola</p>',
      });
      bindings.createBinding({
        evento: 'crm.oportunidad_ganada', plantilla_id: plantillaOtra.id, destinatario_tipo: 'email_fijo', email_fijo: 'alertas@otra.test', activo: 1,
      });
    });
    const emp1Id = empresaRepo.query().orderBy('id', 'ASC').get().id;
    const enEmp1 = await runWithEmpresa(emp1Id, async () => bindings.listBindings());
    assert.equal(enEmp1.length, 1, 'la empresa actual no ve bindings de la otra');

    assert.equal(bindings.deleteBinding(creado.id), true);
    const trasBorrar = await runWithEmpresa(emp1Id, async () => bindings.listBindings());
    assert.equal(trasBorrar.length, 0);
    assert.ok(mailSvc);
  });
});

test('Mail bindings: venta.confirmada con binding activo encola en mail_envios con variables interpoladas', async () => {
  await withIsolatedDb(async () => {
    const { mailSvc, bindings, plantilla } = setup();
    const contactoId = contactoRepo.create({ nombre: 'Cliente Mail', es_cliente: 1, email: 'cliente@ejemplo.com' });
    bindings.createBinding({
      evento: 'venta.confirmada', plantilla_id: plantilla.id, destinatario_tipo: 'contacto_entidad', activo: 1,
    });

    const encolados = bindings.procesarEvento('venta.confirmada', {
      venta: { contacto_id: contactoId, numero: 'FA 0001-00000042', total: 1500, fecha: '2026-12-01', tipo_comprobante: 'FA-B' },
      user: { nombre: 'Operador' },
    });
    assert.equal(encolados.length, 1);
    const envio = mailSvc.getEnvio(encolados[0].id);
    assert.equal(envio.destinatario_email, 'cliente@ejemplo.com');
    assert.equal(envio.asunto, 'Venta FA 0001-00000042 confirmada');
    assert.ok(envio.cuerpo_html.includes('Hola Cliente Mail'));
    assert.ok(envio.cuerpo_html.includes('1500'));
    assert.equal(envio.estado, 'Fallido', 'queda encolado para el worker de correo');
    assert.equal(envio.pendiente_reintento, true);
    assert.equal(Number(envio.plantilla_id), Number(plantilla.id));
  });
});

test('Mail bindings: binding inactivo no envia; email fijo recibe oportunidad ganada; sin email no rompe ni encola', async () => {
  await withIsolatedDb(async () => {
    const { mailSvc, bindings, plantilla } = setup();
    const encoladosAntes = mailSvc.listEnvios({}).length;

    // Sin bindings: ningun evento dispara mails (anti-spam).
    assert.deepEqual(bindings.procesarEvento('venta.confirmada', { venta: { contacto_id: 1, numero: 'X' } }), []);

    // Binding inactivo: tampoco.
    bindings.createBinding({
      evento: 'venta.confirmada', plantilla_id: plantilla.id, destinatario_tipo: 'contacto_entidad', activo: 0,
    });
    const contactoId = contactoRepo.create({ nombre: 'Cliente Mail 2', es_cliente: 1, email: 'dos@ejemplo.com' });
    assert.deepEqual(
      bindings.procesarEvento('venta.confirmada', { venta: { contacto_id: contactoId, numero: 'FA 1', total: 10 } }),
      [],
    );

    // Activo pero contacto sin email: omite sin lanzar.
    bindings.updateBinding(bindings.listBindings()[0].id, { activo: 1 });
    const sinEmailId = contactoRepo.create({ nombre: 'Sin Email', es_cliente: 1, email: '' });
    assert.deepEqual(
      bindings.procesarEvento('venta.confirmada', { venta: { contacto_id: sinEmailId, numero: 'FA 2', total: 10 } }),
      [],
    );
    assert.equal(mailSvc.listEnvios({}).length, encoladosAntes, 'ningun registro de mas en mail_envios');

    // Email fijo interno para oportunidad ganada.
    bindings.createBinding({
      evento: 'crm.oportunidad_ganada', plantilla_id: plantilla.id, destinatario_tipo: 'email_fijo', email_fijo: 'alertas@ejemplo.com', activo: 1,
    });
    const encolados = bindings.procesarEvento('crm.oportunidad_ganada', {
      oportunidad: { contacto_id: contactoId, titulo: 'Gran venta', valor_estimado: 9000 },
      user: { nombre: 'Operador' },
    });
    assert.equal(encolados.length, 1);
    assert.equal(encolados[0].destinatario_email, 'alertas@ejemplo.com');
  });
});

test('Mail bindings: suscripcion.ciclo_generado encola con cliente, periodo, total y link_pago', async () => {
  await withIsolatedDb(async () => {
    const { mailSvc, bindings } = setup();
    const plantillaSusc = mailSvc.createPlantilla({
      nombre: 'Ciclo de suscripción',
      categoria: 'ventas',
      asunto: 'Ciclo {{periodo}} de {{descripcion}}',
      cuerpo_html: '<p>Hola {{cliente}}, tu ciclo {{periodo}} por {{total}} ya está generado (venta {{venta_id}}). Pagalo acá: {{link_pago}}</p>',
    });
    const contactoId = contactoRepo.create({ nombre: 'Cliente Susc Mail', es_cliente: 1, email: 'susc@ejemplo.com' });

    // Ningún binding nace activo.
    const creado = bindings.createBinding({
      evento: 'suscripcion.ciclo_generado', plantilla_id: plantillaSusc.id, destinatario_tipo: 'contacto_entidad',
    });
    assert.equal(creado.activo, false);
    assert.deepEqual(
      bindings.procesarEvento('suscripcion.ciclo_generado', { contacto_id: contactoId, descripcion: 'Abono', periodo: '2026-12', total: 1210, venta_id: 77, link_pago: 'https://mp.test/x' }),
      [],
      'inactivo no encola',
    );

    bindings.updateBinding(creado.id, { activo: 1 });
    const encolados = bindings.procesarEvento('suscripcion.ciclo_generado', {
      contacto_id: contactoId,
      descripcion: 'Abono mensual',
      periodo: '2026-12',
      total: 1210,
      venta_id: 77,
      link_pago: 'https://mp.test/link-susc',
      user: { nombre: 'Operador' },
    });
    assert.equal(encolados.length, 1);
    const envio = mailSvc.getEnvio(encolados[0].id);
    assert.equal(envio.destinatario_email, 'susc@ejemplo.com');
    assert.equal(envio.asunto, 'Ciclo 2026-12 de Abono mensual');
    assert.ok(envio.cuerpo_html.includes('Hola Cliente Susc Mail'));
    assert.ok(envio.cuerpo_html.includes('https://mp.test/link-susc'));
    assert.ok(envio.cuerpo_html.includes('venta 77'));
    assert.equal(envio.estado, 'Fallido', 'encolado para el worker de correo');
  });
});

test('Mail bindings: caso.cerrado, afip.error_emision y mp.pago_en_revision encolan con sus variables', async () => {
  await withIsolatedDb(async () => {
    const { mailSvc, bindings } = setup();
    const contactoId = contactoRepo.create({ nombre: 'Cliente Eventos', es_cliente: 1, email: 'eventos@ejemplo.com' });

    const plantillaCaso = mailSvc.createPlantilla({
      nombre: 'Caso cerrado', categoria: 'soporte',
      asunto: 'Tu caso {{numero}} fue cerrado',
      cuerpo_html: '<p>Hola {{cliente}}, el caso {{numero}} ({{titulo}}) quedó {{estado}}.</p>',
    });
    bindings.createBinding({
      evento: 'caso.cerrado', plantilla_id: plantillaCaso.id, destinatario_tipo: 'contacto_entidad', activo: 1,
    });
    const encCaso = bindings.procesarEvento('caso.cerrado', {
      caso: { numero: 'CAS-000001', titulo: 'Equipo no enciende', tipo: 'rma', estado: 'Resuelto', contacto_id: contactoId },
      user: { nombre: 'Operador' },
    });
    assert.equal(encCaso.length, 1);
    const envioCaso = mailSvc.getEnvio(encCaso[0].id);
    assert.equal(envioCaso.destinatario_email, 'eventos@ejemplo.com');
    assert.ok(envioCaso.cuerpo_html.includes('CAS-000001'));
    assert.ok(envioCaso.cuerpo_html.includes('Resuelto'));

    const plantillaAfip = mailSvc.createPlantilla({
      nombre: 'Alerta AFIP', categoria: 'general',
      asunto: 'Error AFIP {{tipo_comprobante}} {{numero}}',
      cuerpo_html: '<p>{{mensaje}} (código {{codigo}})</p>',
    });
    bindings.createBinding({
      evento: 'afip.error_emision', plantilla_id: plantillaAfip.id, destinatario_tipo: 'email_fijo', email_fijo: 'alertas@ejemplo.com', activo: 1,
    });
    const encAfip = bindings.procesarEvento('afip.error_emision', {
      tipo_comprobante: 'FA-B', numero: '0001-00000042', codigo: '10016', mensaje: 'CUIT no inscripto',
    });
    assert.equal(encAfip.length, 1);
    assert.equal(mailSvc.getEnvio(encAfip[0].id).destinatario_email, 'alertas@ejemplo.com');
    assert.ok(mailSvc.getEnvio(encAfip[0].id).cuerpo_html.includes('CUIT no inscripto'));

    const plantillaMp = mailSvc.createPlantilla({
      nombre: 'Pago MP en revisión', categoria: 'general',
      asunto: 'Pago MP en revisión {{payment_id}}',
      cuerpo_html: '<p>El pago {{payment_id}} pasó a {{estado}}.</p>',
    });
    bindings.createBinding({
      evento: 'mp.pago_en_revision', plantilla_id: plantillaMp.id, destinatario_tipo: 'email_fijo', email_fijo: 'ops@ejemplo.com', activo: 1,
    });
    const encMp = bindings.procesarEvento('mp.pago_en_revision', {
      payment_id: 777, estado: 'contracargo', monto_reembolsado: 1500,
    });
    assert.equal(encMp.length, 1);
    assert.ok(mailSvc.getEnvio(encMp[0].id).cuerpo_html.includes('777'));
  });
});

test('Mail bindings: orden.etapa_taller_asignada encola al taller con el enlace al portal', async () => {
  await withIsolatedDb(async () => {
    const { mailSvc, bindings } = setup();
    const tallerId = contactoRepo.create({ nombre: 'Taller Aparado SA', es_taller: 1, email: 'aparado@ejemplo.com' });
    const plantillaTaller = mailSvc.createPlantilla({
      nombre: 'Etapa asignada al taller', categoria: 'produccion',
      asunto: 'Nueva etapa en la orden {{orden}}',
      cuerpo_html: '<p>Hola {{taller}}, se te asignó la etapa {{etapa}} de la orden {{orden}}. Ver tus trabajos: {{link_portal}}</p>',
    });
    bindings.createBinding({
      evento: 'orden.etapa_taller_asignada', plantilla_id: plantillaTaller.id, destinatario_tipo: 'contacto_entidad', activo: 1,
    });

    const encolados = bindings.procesarEvento('orden.etapa_taller_asignada', {
      orden: { id: 9, codigo: 'OP-2026-00001-A' },
      etapa: { id: 5, nombre: 'Aparado', taller_id: tallerId },
      taller_id: tallerId,
      enlace_taller: '/portal/token-de-prueba',
      user: { nombre: 'Operador' },
    });
    assert.equal(encolados.length, 1);
    const envio = mailSvc.getEnvio(encolados[0].id);
    assert.equal(envio.destinatario_email, 'aparado@ejemplo.com');
    assert.ok(envio.cuerpo_html.includes('Aparado'));
    assert.ok(envio.cuerpo_html.includes('/portal/token-de-prueba'));
  });
});
