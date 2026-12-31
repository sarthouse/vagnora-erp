import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { MailService } from '../src/modules/base/services/mailService.js';
import * as metaSvc from '../src/modules/base/services/metaService.js';

test('Correo: plantilla + firma por defecto, envio registrado y variables escapadas en HTML', async () => {
  await withIsolatedDb(async () => {
    const enviados = [];
    const svc = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async (args) => {
        enviados.push(args);
        return { ok: true, response: '250 OK id=abc123' };
      },
    });
    const admin = authSvc.setupInitialAdmin({ username: 'admin_mail', nombre: 'Admin Mail', password: 'Password123!' });
    const contactoId = contactoSvc.createContacto({
      nombre: 'Cliente <b>Prueba</b>',
      email: 'cliente@ejemplo.com',
      es_cliente: true,
    });

    const firmaVieja = svc.createFirma({ nombre: 'Firma vieja', contenido_html: '<p>Vieja</p>', es_default: 1 });
    const firma = svc.createFirma({
      nombre: 'Firma principal',
      contenido_html: '<p>Equipo de <strong>Vagnora</strong></p>',
      es_default: 1,
    });
    assert.equal(svc.getFirma(firmaVieja.id).es_default, false, 'solo una firma puede ser la predeterminada');

    const plantilla = svc.createPlantilla({
      nombre: 'Saludo',
      categoria: 'general',
      asunto: 'Hola {{contacto.nombre}}',
      cuerpo_html: '<p>Bienvenido/a, {{contacto.nombre}}. Tu email es {{contacto.email}}.</p>',
      firma_id: firma.id,
    });
    assert.deepEqual(plantilla.variables.sort(), ['contacto.email', 'contacto.nombre']);

    const preview = svc.previewPlantilla(plantilla.id, { contacto_id: contactoId });
    assert.match(preview.asunto, /Hola Cliente/);
    assert.ok(preview.cuerpo_html.includes('Cliente &lt;b&gt;Prueba&lt;/b&gt;'), 'el valor de la variable se escapa en el HTML');
    assert.ok(preview.cuerpo_html.includes('Equipo de <strong>Vagnora</strong>'), 'la firma se agrega al final');

    const res = await svc.enviarMail(
      { contacto_id: contactoId, plantilla_id: plantilla.id },
      admin.user,
    );
    assert.equal(res.estado, 'Enviado');
    assert.ok(res.id > 0);
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].to[0], 'cliente@ejemplo.com');
    assert.match(enviados[0].subject, /Hola Cliente/);

    const envios = svc.listEnvios({ contacto_id: contactoId });
    assert.equal(envios.length, 1);
    assert.equal(envios[0].estado, 'Enviado');
    assert.equal(envios[0].plantilla_nombre, 'Saludo');
    const detalle = svc.getEnvio(res.id);
    assert.match(detalle.cuerpo_texto, /Bienvenido\/a/);
    assert.match(detalle.cuerpo_texto, /Equipo de Vagnora/);
  });
});

test('Correo: si el SMTP falla o no esta configurado, el intento queda registrado como Fallido', async () => {
  await withIsolatedDb(async () => {
    const contactoId = contactoSvc.createContacto({ nombre: 'Sin SMTP', email: 'x@ejemplo.com', es_cliente: true });

    const sinConfigurar = new MailService({ isConfigured: () => false, sendViaSmtp: async () => ({ ok: true }) });
    await assert.rejects(
      () => sinConfigurar.enviarMail({ contacto_id: contactoId, asunto: 'Hola', cuerpo_html: '<p>Uno</p>' }),
      /SMTP no está configurado/,
    );
    let envios = sinConfigurar.listEnvios({ contacto_id: contactoId });
    assert.equal(envios.length, 1);
    assert.equal(envios[0].estado, 'Fallido');
    assert.match(envios[0].error, /SMTP no está configurado/);

    const conFalla = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async () => { throw new Error('SMTP error (550) tras RCPT TO'); },
    });
    await assert.rejects(
      () => conFalla.enviarMail({ contacto_id: contactoId, asunto: 'Hola', cuerpo_html: '<p>Dos</p>' }),
      /550/,
    );
    envios = conFalla.listEnvios({ contacto_id: contactoId });
    assert.equal(envios.length, 2);
    assert.equal(envios[0].estado, 'Fallido');

    const sinEmailId = contactoSvc.createContacto({ nombre: 'Sin Email', es_cliente: true });
    await assert.rejects(
      () => conFalla.enviarMail({ contacto_id: sinEmailId, asunto: 'Hola', cuerpo_html: '<p>X</p>' }),
      /email válido/,
    );
    const repo = new BaseRepository({ model: MODELS.mail_envios });
    assert.equal(repo.query().where('contacto_id', sinEmailId).count(), 0);
  });
});

test('Correo: adjuntos del servidor y nuevos persisten para reintentar un envio fallido', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_adj', nombre: 'Admin Adj', password: 'Password123!' });
    const contactoId = contactoSvc.createContacto({ nombre: 'Con Adjuntos', email: 'adj@ejemplo.com', es_cliente: true });

    const adjServidorId = metaSvc.saveAdjunto({
      tipo: 'contacto',
      id: contactoId,
      nombre: 'remito.pdf',
      mime_type: 'application/pdf',
      data_base64: Buffer.from('%PDF-servidor').toString('base64'),
      user: admin.user,
    });

    let falla = true;
    const capturados = [];
    const svc = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async (args) => {
        if (falla) throw new Error('SMTP caido temporalmente');
        capturados.push(args);
        return { ok: true, response: '250 OK reintento' };
      },
    });

    await assert.rejects(
      () => svc.enviarMail({
        contacto_id: contactoId,
        asunto: 'Con adjuntos',
        cuerpo_html: '<p>Adjunto remito y nota.</p>',
        adjuntos: [
          { adjunto_id: adjServidorId },
          { nombre: 'nota.txt', mime_type: 'text/plain', data_base64: Buffer.from('hola adjunto').toString('base64') },
        ],
      }, admin.user),
      /caido/,
    );

    let envios = svc.listEnvios({ contacto_id: contactoId });
    assert.equal(envios.length, 1);
    assert.equal(envios[0].estado, 'Fallido');
    assert.equal(envios[0].pendiente_reintento, true);
    assert.equal(envios[0].intentos, 1);
    assert.ok(envios[0].proximo_reintento_at, 'queda programado el proximo reintento');
    assert.equal(envios[0].adjuntos.length, 2);
    assert.ok(envios[0].adjuntos.every(a => a.adjunto_id > 0), 'ambos adjuntos quedan persistidos con id');
    const idNuevo = envios[0].adjuntos.find(a => a.nombre === 'nota.txt')?.adjunto_id;
    assert.ok(metaSvc.getAdjunto(idNuevo), 'el adjunto nuevo se guarda como archivo del envio');

    falla = false;
    const reintento = await svc.reintentarEnvio(envios[0].id, admin.user);
    assert.equal(reintento.estado, 'Enviado');
    assert.equal(reintento.intentos, 2);
    assert.equal(reintento.pendiente_reintento, false);
    assert.equal(capturados.length, 1);
    assert.deepEqual(
      capturados[0].attachments.map(a => a.filename).sort(),
      ['nota.txt', 'remito.pdf'],
    );
    const nota = capturados[0].attachments.find(a => a.filename === 'nota.txt');
    assert.equal(nota.content.toString('utf8'), 'hola adjunto');
  });
});

test('Correo: borrador guardable, editable y enviable con variables renderizadas', async () => {
  await withIsolatedDb(async () => {
    const contactoId = contactoSvc.createContacto({ nombre: 'Cliente Borrador', email: 'borrador@ejemplo.com', es_cliente: true });
    const capturados = [];
    const svc = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async (args) => { capturados.push(args); return { ok: true, response: '250 OK borrador' }; },
    });

    // Guardar con asunto y cuerpo incompletos: el borrador lo permite.
    const borrador = await svc.guardarBorrador({
      contacto_id: contactoId,
      asunto: 'Hola {{contacto.nombre}}',
      cuerpo_html: '',
    }, null);
    assert.equal(borrador.estado, 'Borrador');
    assert.equal(borrador.destinatario_email, 'borrador@ejemplo.com');

    // Enviar sin cuerpo todavía falla y no pierde el borrador.
    await assert.rejects(() => svc.enviarBorrador(borrador.id, null), /cuerpo/i);
    assert.equal(svc.getEnvio(borrador.id).estado, 'Borrador');

    // Completar el cuerpo editando el borrador.
    const editado = await svc.actualizarBorrador(borrador.id, {
      cuerpo_html: '<p>Hola {{contacto.nombre}}, tu pedido salió.</p>',
    }, null);
    assert.equal(editado.estado, 'Borrador');

    // No se puede editar ni enviar dos veces un correo ya enviado.
    const enviado = await svc.enviarBorrador(borrador.id, null);
    assert.equal(enviado.estado, 'Enviado');
    assert.equal(capturados.length, 1);
    assert.match(capturados[0].subject, /Cliente Borrador/);
    assert.match(capturados[0].html, /tu pedido salió/);
    await assert.rejects(() => svc.enviarBorrador(borrador.id, null), /no es un borrador/i);

    // Eliminar solo borradores: el enviado no se puede borrar por esta vía.
    assert.throws(() => svc.eliminarEnvio(borrador.id), /borradores/i);
    const otro = await svc.guardarBorrador({ destinatario_email: 'x@ejemplo.com', asunto: 'tmp' }, null);
    assert.equal(svc.eliminarEnvio(otro.id), true);
    assert.equal(svc.getEnvio(otro.id), null);
  }, 'mail_borrador');
});

test('Correo: firma personal del usuario se anexa al enviar (y el opt-out la excluye)', async () => {
  await withIsolatedDb(async () => {
    const enviados = [];
    const svc = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async (args) => { enviados.push(args); return { ok: true, response: '250 OK' }; },
    });
    const admin = authSvc.setupInitialAdmin({ username: 'admin_firma', nombre: 'Admin Firma', password: 'Password123!' });
    authSvc.updateUsuario(admin.user.id, { firma_correo: '<p>Firma de <strong>Admin</strong></p>' });

    await svc.enviarMail({
      destinatario_email: 'destino@ejemplo.com', asunto: 'Hola', cuerpo_html: '<p>Cuerpo</p>',
    }, { id: admin.user.id, nombre: 'Admin Firma' });
    assert.ok(enviados[0].html.includes('Firma de <strong>Admin</strong>'), 'la firma del usuario se anexa');

    await svc.enviarMail({
      destinatario_email: 'destino@ejemplo.com', asunto: 'Hola', cuerpo_html: '<p>Cuerpo</p>', incluir_firma_usuario: false,
    }, { id: admin.user.id, nombre: 'Admin Firma' });
    assert.ok(!enviados[1].html.includes('Firma de <strong>Admin</strong>'), 'con opt-out no se anexa');
  });
});

test('Correo: adjunto al vuelo desde Buffer en memoria llega al SMTP sin archivo previo', async () => {
  await withIsolatedDb(async () => {
    const enviados = [];
    const svc = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async (args) => { enviados.push(args); return { ok: true, response: '250 OK' }; },
    });
    authSvc.setupInitialAdmin({ username: 'admin_adj', nombre: 'Admin Adj', password: 'Password123!' });
    const buf = Buffer.from('%PDF-1.4 contenido-falso');
    const res = await svc.enviarMail({
      destinatario_email: 'destino@ejemplo.com', asunto: 'Con adjunto', cuerpo_html: '<p>Adjunto</p>',
      adjuntos: [{ buffer: buf, nombre: 'factura.pdf', mime_type: 'application/pdf' }],
    }, { id: 1, nombre: 'Admin Adj' });
    assert.equal(enviados[0].attachments.length, 1);
    assert.equal(enviados[0].attachments[0].filename, 'factura.pdf');
    assert.ok(Buffer.compare(enviados[0].attachments[0].content, buf) === 0);
    const registro = svc.getEnvio(res.id);
    const specs = JSON.parse(registro.adjuntos_json || '[]');
    assert.ok(specs[0].adjunto_id > 0, 'el adjunto quedó persistido para reintentos');
  });
});

test('Campañas: segmento de clientes encola en mail_envios respetando empresa', async () => {
  await withIsolatedDb(async () => {
    const svc = new MailService({
      isConfigured: () => true,
      sendViaSmtp: async () => { throw new Error('no debe enviar en esta prueba'); },
    });
    authSvc.setupInitialAdmin({ username: 'admin_camp', nombre: 'Admin Camp', password: 'Password123!' });
    contactoSvc.createContacto({ nombre: 'Cliente Uno', email: 'uno@ejemplo.com', es_cliente: true });
    contactoSvc.createContacto({ nombre: 'Cliente Dos', email: 'dos@ejemplo.com', es_cliente: true });
    contactoSvc.createContacto({ nombre: 'Cliente Sin Email', es_cliente: true });
    contactoSvc.createContacto({ nombre: 'Proveedor Uno', email: 'prov@ejemplo.com', es_proveedor: true });

    const { MailCampanasService } = await import('../src/modules/base/services/mailCampanasService.js');
    const campanas = new MailCampanasService({ mailService: svc });
    const preview = campanas.previewDestinatarios({ es_cliente: 1 });
    assert.equal(preview.total, 2, 'solo clientes con email');

    const campana = campanas.createCampana({
      nombre: 'Promo diciembre', asunto: 'Promo {{contacto.nombre}}', cuerpo_html: '<p>Hola {{contacto.nombre}}</p>',
      segmento: { es_cliente: 1 },
    });
    const enviada = campanas.enviarCampana(campana.id);
    assert.equal(enviada.estado, 'Encolada');
    assert.equal(enviada.total_destinatarios, 2);
    const encolados = svc.envios.query().where('estado', 'Fallido').all().filter((e) => Number(e.pendiente_reintento) === 1 && String(e.asunto || '').startsWith('Promo'));
    assert.equal(encolados.length, 2);
  });
});
