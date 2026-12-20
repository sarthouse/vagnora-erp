import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { getCurrentDbName } from '../src/db.js';
import { DispatchWorkerService } from '../src/modules/base/services/dispatchWorkerService.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { fetchTelegramUpdates } from '../src/modules/crm/services/crmChannelAdapters.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const canalRepo = new BaseRepository({ model: MODELS.crm_canales_config });
const mensajeRepo = new BaseRepository({ model: MODELS.crm_mensajes });
const interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones });

const updateTexto = (updateId, messageId, chatId, text) => ({
  update_id: updateId,
  message: {
    message_id: messageId,
    date: 1766256000,
    text,
    from: { id: 4242, username: 'ana', first_name: 'Ana', last_name: 'Paz' },
    chat: { id: chatId, type: 'private' },
  },
});

function fakeUpdates(respuestas) {
  const calls = [];
  const cola = [...respuestas];
  const fn = async (config, { offset, timeout, limit } = {}) => {
    calls.push({ offset, timeout, limit, token: config.api_key_enc });
    return cola.length ? cola.shift() : [];
  };
  return { fn, calls };
}

function workerParaTest(deps = {}) {
  return new DispatchWorkerService({
    listDatabasesFn: () => [getCurrentDbName()],
    mailService: { procesarReintentosMail: async () => ({ procesados: 0, fallidosDefinitivos: 0 }) },
    comunicacionesService: { despacharPendientes: async () => ({ procesados: 0, resultados: [] }) },
    ...deps,
  });
}

test('Telegram polling: primera corrida sin offset crea la conversacion y persiste telegram_last_update_id', async () => {
  await withIsolatedDb(async () => {
    const { createContacto } = await import('../src/modules/contactos/services/contactoService.js');
    const { createCustomFieldDef } = await import('../src/modules/base/services/customFieldService.js');
    createCustomFieldDef({ entidad: 'contactos', nombre_tecnico: 'telegram_chat_id', etiqueta: 'Chat ID Telegram', tipo: 'text' });
    const ctoId = createContacto({
      nombre: 'Cliente Telegram', es_cliente: 1,
      custom_fields: { telegram_chat_id: '555001' },
    });
    new CrmComunicacionesService().saveCanalConfig({
      canal: 'telegram', activo: 1, api_key_enc: 'tok-real', sender_id: '555001',
    });

    const { fn, calls } = fakeUpdates([[updateTexto(10, 1, 555001, 'Hola, ¿tienen stock?')]]);
    const worker = workerParaTest({ telegramFetchUpdates: fn });
    const status = await worker.runOnce();

    assert.equal(calls.length, 1);
    assert.equal(calls[0].offset, undefined, 'sin offset previo no se manda offset');
    assert.equal(calls[0].token, 'tok-real', 'el token llega descifrado al helper');

    const mensajes = mensajeRepo.query().all();
    assert.equal(mensajes.length, 1);
    assert.equal(mensajes[0].direccion, 'entrante');
    assert.equal(mensajes[0].canal, 'telegram');
    assert.equal(mensajes[0].cuerpo, 'Hola, ¿tienen stock?');
    assert.equal(String(mensajes[0].external_message_id), '1');
    assert.equal(mensajes[0].contacto_id, ctoId);

    const inters = interaccionRepo.query().all();
    assert.equal(inters.length, 1, 'quedo espejado en la bitacora');

    const cfg = canalRepo.query().where('canal', 'telegram').get();
    assert.equal(JSON.parse(cfg.config_json).telegram_last_update_id, 10);
    assert.equal(status.colas.telegram_polling.procesados, 1);
  });
});

test('Telegram polling: segunda corrida manda offset = ultimo + 1 y deduplica message_id repetido', async () => {
  await withIsolatedDb(async () => {
    const { createContacto } = await import('../src/modules/contactos/services/contactoService.js');
    const { createCustomFieldDef } = await import('../src/modules/base/services/customFieldService.js');
    createCustomFieldDef({ entidad: 'contactos', nombre_tecnico: 'telegram_chat_id', etiqueta: 'Chat ID Telegram', tipo: 'text' });
    const ctoId = createContacto({
      nombre: 'Cliente Telegram 2', es_cliente: 1,
      custom_fields: { telegram_chat_id: '555002' },
    });
    new CrmComunicacionesService().saveCanalConfig({
      canal: 'telegram', activo: 1, api_key_enc: 'tok-real', sender_id: '555002',
    });
    const upd = updateTexto(20, 7, 555002, 'Gracias');
    const { fn, calls } = fakeUpdates([[upd], [upd]]);
    const worker = workerParaTest({ telegramFetchUpdates: fn });

    await worker.runOnce();
    await worker.runOnce();

    assert.equal(calls[1].offset, 21);
    assert.equal(mensajeRepo.query().all().length, 1, 'message_id repetido no duplica');
  });
});

test('Telegram polling: canal inactivo o sin token no llama a fetch y no falla', async () => {
  await withIsolatedDb(async () => {
    new CrmComunicacionesService().saveCanalConfig({ canal: 'telegram', activo: 0, api_key_enc: 'tok-real' });
    const { fn, calls } = fakeUpdates([[updateTexto(30, 1, 555003, 'Hola')]]);
    const worker = workerParaTest({ telegramFetchUpdates: fn });
    const status = await worker.runOnce();
    assert.equal(calls.length, 0);
    assert.equal(status.colas.telegram_polling.procesados, 0);
  });
});

test('Telegram polling: chat desconocido no inventa contacto pero avanza el offset', async () => {
  await withIsolatedDb(async () => {
    new CrmComunicacionesService().saveCanalConfig({
      canal: 'telegram', activo: 1, api_key_enc: 'tok-real', sender_id: '999',
    });
    const contactosAntes = contactoRepo.query().all().length;
    const { fn } = fakeUpdates([[updateTexto(12, 3, 999999, '¿Quién es?')]]);
    const worker = workerParaTest({ telegramFetchUpdates: fn });
    await worker.runOnce();

    assert.equal(contactoRepo.query().all().length, contactosAntes, 'sin contacto silencioso nuevo');
    assert.equal(mensajeRepo.query().all().length, 0);
    const cfg = canalRepo.query().where('canal', 'telegram').get();
    assert.equal(JSON.parse(cfg.config_json).telegram_last_update_id, 12, 'el offset avanza igual');
  });
});

test('fetchTelegramUpdates: arma la URL con offset/timeout/limit y valida ok', async () => {
  const calls = [];
  const fetchOk = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: [{ update_id: 1 }] }) };
  };
  const out = await fetchTelegramUpdates({ api_key_enc: 'tok123' }, { offset: 42, timeout: 0, limit: 10, fetchFn: fetchOk });
  assert.equal(out.length, 1);
  assert.ok(calls[0].url.startsWith('https://api.telegram.org/bottok123/getUpdates?'));
  assert.ok(calls[0].url.includes('offset=42'));
  assert.ok(calls[0].url.includes('timeout=0'));
  assert.ok(calls[0].opts.signal instanceof AbortSignal);

  await assert.rejects(
    () => fetchTelegramUpdates({ api_key_enc: 'tok123' }, { fetchFn: async () => ({ ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({ ok: false, description: 'Unauthorized' }) }) }),
    /401/,
  );
});
