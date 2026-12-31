import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { getCurrentDbName } from '../src/db.js';
import { MailService, MAX_INTENTOS_MAIL } from '../src/modules/base/services/mailService.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { createCrmChannelAdapter } from '../src/modules/crm/services/crmChannelAdapters.js';
import { DispatchWorkerService } from '../src/modules/base/services/dispatchWorkerService.js';
import { CANALES_COMUNICACION, ESTADOS_OUTBOX_CRM } from '../src/core/stateMachine.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });


const empresaRepoStub = {
  query: () => ({ where: () => ({ all: () => [{ id: 1 }] }) }),
};

function workerParaTest(deps = {}) {
  return new DispatchWorkerService({
    listDatabasesFn: () => [getCurrentDbName()],
    mailService: { procesarReintentosMail: async () => ({ procesados: 2, fallidosDefinitivos: 0 }) },
    comunicacionesService: { despacharPendientes: async () => ({ procesados: 0, resultados: [] }) },
    telegramFetchUpdates: async () => [],
    slackNotificacionesService: { procesarPendientes: async () => ({ procesados: 0, fallidos: 0 }) },
    empresaRepo: empresaRepoStub,
    ...deps,
  });
}

function workerConDeps(deps = {}) {
  return new DispatchWorkerService({
    listDatabasesFn: () => [getCurrentDbName()],
    ...deps,
  });
}

test('DispatchWorker: reintenta un mail vencido y corta al llegar al tope de intentos', async () => {
  await withIsolatedDb(async () => {
    let smtpCalls = 0;
    const mailSvc = new MailService({
      sendViaSmtp: async () => { smtpCalls += 1; return { response: '250 OK' }; },
      isConfigured: () => true,
    });
    const pasado = new Date(Date.now() - 3600 * 1000).toISOString();
    const idOk = mailSvc.envios.create({
      destinatario_email: 'ok@example.com', asunto: 'Hola', cuerpo_html: '<p>Hola</p>', cuerpo_texto: 'Hola',
      estado: 'Fallido', intentos: 1, pendiente_reintento: 1, proximo_reintento_at: pasado, adjuntos_json: '[]', error: 'SMTP caido',
    });
    const idTope = mailSvc.envios.create({
      destinatario_email: 'tope@example.com', asunto: 'Tope', cuerpo_html: '<p>Tope</p>', cuerpo_texto: 'Tope',
      estado: 'Fallido', intentos: MAX_INTENTOS_MAIL, pendiente_reintento: 1, proximo_reintento_at: pasado, adjuntos_json: '[]', error: 'SMTP caido',
    });
    const idFuturo = mailSvc.envios.create({
      destinatario_email: 'futuro@example.com', asunto: 'Futuro', cuerpo_html: '<p>Futuro</p>', cuerpo_texto: 'Futuro',
      estado: 'Fallido', intentos: 1, pendiente_reintento: 1, proximo_reintento_at: new Date(Date.now() + 3600000).toISOString(), adjuntos_json: '[]', error: 'SMTP caido',
    });

    const worker = workerConDeps({ mailService: mailSvc });
    const status = await worker.runOnce();

    const ok = mailSvc.envios.findById(idOk);
    assert.equal(ok.estado, 'Enviado');
    assert.equal(ok.intentos, 2);
    assert.equal(ok.pendiente_reintento, false);

    const tope = mailSvc.envios.findById(idTope);
    assert.equal(tope.pendiente_reintento, false, 'al llegar al tope deja de ser reintentable');
    assert.match(tope.error, /Reintentos agotados/);

    const futuro = mailSvc.envios.findById(idFuturo);
    assert.equal(futuro.pendiente_reintento, true, 'el no vencido no se toca');
    assert.equal(smtpCalls, 1, 'solo se reintento el vencido bajo el tope');

    assert.equal(status.colas.mail.procesados, 1);
    assert.equal(status.colas.mail.fallidos, 1, 'el del tope cuenta como fallido definitivo de la corrida');
    assert.ok(status.ultimaCorridaAt);
    assert.ok(typeof status.duracionMs === 'number');
  });
});

test('DispatchWorker: outbox CRM acepta pendientes y nunca reintenta Uncertain', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({
      nombre: 'Cliente WA', es_cliente: 1, email: 'wa@example.com', telefono: '+54 9 11 4444-5555',
    });
    const mockFetch = async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid-ok' }] }) });
    const crmSvc = new CrmComunicacionesService({
      adapterFactory: (canal) => createCrmChannelAdapter(canal, { fetchFn: mockFetch }),
    });
    // WhatsApp sin configurar: queda Uncertain y el worker no lo reintenta en loop.
    crmSvc.saveCanalConfig({ canal: CANALES_COMUNICACION.WHATSAPP, activo: 1 });
    const { outbox: waSinConf } = crmSvc.encolarMensaje({
      contacto_id: ctoId, evento: 'pedido_listo', canal: CANALES_COMUNICACION.WHATSAPP,
      mensaje: 'Tu pedido está listo', transaccional: true,
    });

    const worker = workerConDeps({
      comunicacionesService: crmSvc,
      mailService: { procesarReintentosMail: async () => ({ procesados: 0, fallidosDefinitivos: 0 }) },
    });
    await worker.runOnce();
    const trasPrimera = crmSvc.outboxRepo.findById(waSinConf.id);
    assert.equal(trasPrimera.estado, ESTADOS_OUTBOX_CRM.UNCERTAIN);
    assert.equal(trasPrimera.intentos, 1);

    // Con la configuracion completa, un mensaje nuevo se acepta y el incierto sigue intacto.
    crmSvc.saveCanalConfig({ canal: CANALES_COMUNICACION.WHATSAPP, activo: 1, api_key_enc: 'tok-real', sender_id: '12345' });
    const { outbox: waOk } = crmSvc.encolarMensaje({
      contacto_id: ctoId, evento: 'pedido_listo_2', canal: CANALES_COMUNICACION.WHATSAPP,
      mensaje: 'Tu pedido está listo (2)', transaccional: true,
    });
    await worker.runOnce();
    assert.equal(crmSvc.outboxRepo.findById(waOk.id).estado, ESTADOS_OUTBOX_CRM.ACCEPTED);
    const incierto = crmSvc.outboxRepo.findById(waSinConf.id);
    assert.equal(incierto.estado, ESTADOS_OUTBOX_CRM.UNCERTAIN);
    assert.equal(incierto.intentos, 1, 'Uncertain no se reintenta');
  });
});

test('Dispatch P1: getStatus incluye las 3 colas migradas junto a las existentes', async () => {
  await withIsolatedDb(async () => {
    const worker = workerParaTest({
      webhookService: { procesarPendientes: async () => 0 },
      wooPollingCycleFn: async () => ({ count: 0, errors: 0 }),
      meliPollingCycleFn: async () => ({ count: 0, errors: 0 }),
    });
    const status = worker.getStatus();
    for (const cola of [
      'mail', 'crm_outbox', 'telegram_polling', 'meli_preguntas', 'notificaciones_salientes',
      'webhooks_reintentos', 'woo_polling', 'meli_polling', 'suscripciones_billing',
      'backups',
    ]) {
      assert.ok(status.colas[cola], `cola presente: ${cola}`);
    }
  });
});

test('Dispatch P1: una cola que falla no bloquea a las demas', async () => {
  await withIsolatedDb(async () => {
    const worker = workerParaTest({
      webhookService: { procesarPendientes: async () => 7 },
      wooPollingCycleFn: async () => { throw new Error('Woo caido (simulado)'); },
      meliPollingCycleFn: async () => ({ count: 3, errors: 0 }),
    });
    const status = await worker.runOnce();

    assert.equal(status.colas.mail.procesados, 2, 'mail corrio');
    assert.equal(status.colas.webhooks_reintentos.procesados, 7, 'webhooks corrio');
    assert.equal(status.colas.meli_polling.procesados, 3, 'meli corrio pese a la falla de woo');
    assert.ok(status.colas.woo_polling.fallidos >= 1, 'woo quedo marcado con fallido');
    assert.ok(status.colas.woo_polling.ultimoError.includes('Woo caido'), status.colas.woo_polling.ultimoError);
  });
});

test('Dispatch P1: cadencia minima de 60 s en woo_polling y meli_polling', async () => {
  await withIsolatedDb(async () => {
    let wooCalls = 0;
    let meliCalls = 0;
    const worker = workerParaTest({
      webhookService: { procesarPendientes: async () => 0 },
      wooPollingCycleFn: async () => { wooCalls += 1; return { count: 1, errors: 0 }; },
      meliPollingCycleFn: async () => { meliCalls += 1; return { count: 1, errors: 0 }; },
    });

    const s1 = await worker.runOnce();
    assert.equal(s1.colas.woo_polling.procesados, 1);
    assert.equal(s1.colas.meli_polling.procesados, 1);

    const s2 = await worker.runOnce();
    assert.equal(wooCalls, 1, 'woo no se re-ejecuto dentro de la ventana de cadencia');
    assert.equal(meliCalls, 1, 'meli no se re-ejecuto dentro de la ventana de cadencia');
    assert.equal(s2.colas.woo_polling.procesados, 0);
    assert.equal(s2.colas.meli_polling.procesados, 0);
  });
});
