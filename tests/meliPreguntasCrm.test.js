import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { getCurrentDbName } from '../src/db.js';
import { DispatchWorkerService } from '../src/modules/base/services/dispatchWorkerService.js';
import { CrmConversacionesService } from '../src/modules/crm/services/crmConversacionesService.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { fetchMeliQuestions, answerMeliQuestion } from '../src/modules/mercadolibre/services/meliService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const meliConfigRepo = new BaseRepository({ model: MODELS.meli_config });
const mensajeRepo = new BaseRepository({ model: MODELS.crm_mensajes });
const interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones });
const conversacionRepo = new BaseRepository({ model: MODELS.crm_conversaciones });

function crearConfigMeli() {
  return meliConfigRepo.create({
    nombre_tienda: 'Tienda Test',
    activo: 1,
    seller_id: 123456,
    access_token: 'tok-meli-real',
    refresh_token: 'refresh-real',
    token_expires_at: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
    site_id: 'MLA',
  });
}

function workerParaTest(deps = {}) {
  return new DispatchWorkerService({
    listDatabasesFn: () => [getCurrentDbName()],
    mailService: { procesarReintentosMail: async () => ({ procesados: 0, fallidosDefinitivos: 0 }) },
    comunicacionesService: { despacharPendientes: async () => ({ procesados: 0, resultados: [] }) },
    telegramFetchUpdates: async () => [],
    slackNotificacionesService: { procesarPendientes: async () => ({ procesados: 0, fallidos: 0 }) },
    ...deps,
  });
}

const pregunta = (buyerId = 777001, id = 555000111) => ({
  id,
  text: '¿Sigue disponible en talle 42?',
  date_created: '2026-12-20T10:00:00.000Z',
  status: 'UNANSWERED',
  item_id: 'MLA123456',
  from: { id: buyerId },
});

test('MeLi preguntas: meliFetch pasa AbortSignal y fetchMeliQuestions/answerMeliQuestion usan la API', async () => {
  await withIsolatedDb(async () => {
    const cfgId = crearConfigMeli();
    const cfg = meliConfigRepo.findById(cfgId);
    const calls = [];
    const fetchFn = async (url, opts) => {
      calls.push({ url, opts });
      const esAnswers = url.includes('/answers');
      return {
        ok: true,
        status: esAnswers ? 201 : 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(esAnswers ? { id: 999 } : { questions: [pregunta()] }),
      };
    };

    const qs = await fetchMeliQuestions(cfg, { fetchFn });
    assert.equal(qs.length, 1);
    assert.ok(calls[0].url.includes('/questions/search'));
    assert.ok(calls[0].url.includes('seller_id=123456'));
    assert.ok(calls[0].opts.signal instanceof AbortSignal, 'meliFetch lleva timeout de 30 s');

    const ans = await answerMeliQuestion(cfg, 555000111, 'Sí, sigue disponible', { fetchFn });
    assert.equal(ans.id, 999);
    assert.ok(calls[1].url.includes('/answers'));
    const body = JSON.parse(calls[1].opts.body);
    assert.equal(body.question_id, 555000111);
    assert.equal(body.text, 'Sí, sigue disponible');
    assert.ok(calls[1].opts.signal instanceof AbortSignal);
  });
});

test('MeLi preguntas: corrida del worker crea conversacion/mensaje entrante y espejo para comprador conocido', async () => {
  await withIsolatedDb(async () => {
    crearConfigMeli();
    const ctoId = contactoRepo.create({
      nombre: 'Comprador MeLi', es_cliente: 1, meli_buyer_id: 777001,
    });

    const worker = workerParaTest({
      fetchMeliQuestionsFn: async () => [pregunta()],
    });
    const status = await worker.runOnce();
    assert.equal(status.colas.meli_preguntas.procesados, 1);

    const convs = conversacionRepo.query().all();
    assert.equal(convs.length, 1);
    assert.equal(convs[0].canal, 'mercadolibre');
    assert.equal(String(convs[0].identificador_externo), '777001');

    const mensajes = mensajeRepo.query().all();
    assert.equal(mensajes.length, 1);
    assert.equal(mensajes[0].direccion, 'entrante');
    assert.equal(mensajes[0].cuerpo, '¿Sigue disponible en talle 42?');
    assert.equal(String(mensajes[0].external_message_id), '555000111');
    assert.equal(mensajes[0].contacto_id, ctoId);
    const payload = JSON.parse(mensajes[0].payload_json);
    assert.equal(payload.item_id, 'MLA123456');
    assert.equal(Number(payload.buyer_id), 777001);

    assert.equal(interaccionRepo.query().all().length, 1, 'espejado en la bitacora');
  });
});

test('MeLi preguntas: corrida repetida con el mismo id es idempotente', async () => {
  await withIsolatedDb(async () => {
    crearConfigMeli();
    contactoRepo.create({ nombre: 'Comprador MeLi 2', es_cliente: 1, meli_buyer_id: 777001 });
    const worker = workerParaTest({ fetchMeliQuestionsFn: async () => [pregunta()] });

    await worker.runOnce();
    await worker.runOnce();

    assert.equal(mensajeRepo.query().all().length, 1);
    assert.equal(interaccionRepo.query().all().length, 1);
    assert.equal(conversacionRepo.query().all().length, 1);
  });
});

test('MeLi preguntas: comprador desconocido no crea contacto silencioso', async () => {
  await withIsolatedDb(async () => {
    crearConfigMeli();
    const antes = contactoRepo.query().all().length;
    const worker = workerParaTest({
      fetchMeliQuestionsFn: async () => [pregunta(999999)],
    });
    const status = await worker.runOnce();

    assert.equal(status.colas.meli_preguntas.procesados, 1);
    assert.equal(contactoRepo.query().all().length, antes);
    assert.equal(mensajeRepo.query().all().length, 0);
    assert.equal(conversacionRepo.query().all().length, 0);
  });
});

test('MeLi preguntas: responderConversacion llama a /answers y estampa primera_respuesta_at', async () => {
  await withIsolatedDb(async () => {
    crearConfigMeli();
    const ctoId = contactoRepo.create({ nombre: 'Comprador MeLi 3', es_cliente: 1, meli_buyer_id: 777001 });
    const worker = workerParaTest({ fetchMeliQuestionsFn: async () => [pregunta()] });
    await worker.runOnce();
    const conv = conversacionRepo.query().get();
    assert.equal(conv.primera_respuesta_at, '');

    const convSvc = new CrmConversacionesService();
    assert.equal(convSvc.listarConversaciones({ sin_responder: 1 }).length, 1);

    const llamadas = [];
    const comm = new CrmComunicacionesService({
      answerMeliQuestionFn: async (cfg, questionId, text) => {
        llamadas.push({ questionId, text, token: cfg.access_token });
        return { id: 4242 };
      },
      getMeliConfigFn: () => ({ id: 1, access_token: 'tok-meli-real', seller_id: 123456 }),
    });
    const out = await comm.responderConversacion(conv.id, 'Sí, sigue disponible en talle 42');
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].questionId, 555000111);
    assert.equal(llamadas[0].text, 'Sí, sigue disponible en talle 42');
    assert.equal(out.respuesta_meli.id, 4242);

    const actualizada = conversacionRepo.findById(conv.id);
    assert.ok(actualizada.primera_respuesta_at, 'primera respuesta estampada');
    assert.equal(convSvc.listarConversaciones({ sin_responder: 1 }).length, 0, 'sale de sin responder');
    const salientes = mensajeRepo.query().where('direccion', 'saliente').all();
    assert.equal(salientes.length, 1);
    assert.equal(salientes[0].canal, 'mercadolibre');
    assert.equal(salientes[0].contacto_id, ctoId);
  });
});
