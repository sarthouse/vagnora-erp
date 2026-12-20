import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { CANALES_COMUNICACION, ESTADOS_OUTBOX_CRM } from '../src/core/stateMachine.js';
import { CrmConversacionesService } from '../src/modules/crm/services/crmConversacionesService.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { createCrmChannelAdapter, WhatsAppAdapter, TelegramAdapter, FluentCrmAdapter, FETCH_TIMEOUT_MS } from '../src/modules/crm/services/crmChannelAdapters.js';
import { defaultCrmPipelineService } from '../src/modules/crm/services/crmPipelineService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades });
const interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones });
const mensajeRepo = new BaseRepository({ model: MODELS.crm_mensajes });

test('Conversaciones: crea conversacion, deduplica por external_message_id y espeja en interacciones', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmConversacionesService();
    const ctoId = contactoRepo.create({
      nombre: 'Cliente Conv', es_cliente: 1, email: 'conv@example.com', telefono: '+54 9 11 4444-5555',
    });

    const primero = svc.registrarMensaje({
      contacto_id: ctoId,
      canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'entrante',
      cuerpo: 'Hola, ¿tienen stock?',
      external_message_id: 'wamid-001',
    });
    assert.equal(primero.duplicado, false);
    assert.ok(primero.conversacion.id > 0);
    assert.equal(primero.conversacion.identificador_externo, '5491144445555');
    assert.ok(primero.conversacion.ultima_entrante_at);

    const duplicado = svc.registrarMensaje({
      contacto_id: ctoId,
      canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'entrante',
      cuerpo: 'Hola, ¿tienen stock?',
      external_message_id: 'wamid-001',
    });
    assert.equal(duplicado.duplicado, true);
    assert.equal(duplicado.mensaje.id, primero.mensaje.id);
    assert.equal(mensajeRepo.query().all().length, 1, 'sin duplicar el mensaje');
    assert.equal(interaccionRepo.query().all().length, 1, 'sin duplicar el espejo');
    assert.equal(interaccionRepo.query().get().mensaje, 'Hola, ¿tienen stock?');
  });
});

test('Conversaciones: primera_respuesta_at se estampa una sola vez y se espeja en la oportunidad', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmConversacionesService();
    const ctoId = contactoRepo.create({
      nombre: 'Cliente FRT', es_cliente: 1, email: 'frt@example.com', telefono: '+54 9 11 7777-8888',
    });
    const opId = oportunidadRepo.create({ contacto_id: ctoId, titulo: 'Consulta FRT' });

    const r1 = svc.registrarMensaje({
      contacto_id: ctoId, oportunidad_id: opId, canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'entrante', cuerpo: '¿Precio?', external_message_id: 'wamid-frt-1',
      sent_at: '2026-12-20T10:00:00.000Z',
    });
    assert.equal(r1.conversacion.primera_respuesta_at, '');

    const r2 = svc.registrarMensaje({
      contacto_id: ctoId, oportunidad_id: opId, canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'saliente', cuerpo: 'Te confirmo el precio.', external_message_id: 'wamid-frt-2',
      sent_at: '2026-12-20T10:05:00.000Z',
    });
    assert.equal(r2.conversacion.primera_respuesta_at, '2026-12-20T10:05:00.000Z');
    assert.equal(oportunidadRepo.findById(opId).primera_respuesta_at, '2026-12-20T10:05:00.000Z');

    const r3 = svc.registrarMensaje({
      contacto_id: ctoId, oportunidad_id: opId, canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'saliente', cuerpo: 'Sumo un detalle.', external_message_id: 'wamid-frt-3',
      sent_at: '2026-12-20T10:09:00.000Z',
    });
    assert.equal(r3.conversacion.primera_respuesta_at, '2026-12-20T10:05:00.000Z', 'no se sobrescribe');
    assert.equal(mensajeRepo.query().all().length, 3);
  });
});

test('Conversaciones: el despacho Accepted del outbox espeja en mensajes con timeout', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({
      nombre: 'Cliente Despacho', es_cliente: 1, email: 'despacho@example.com', telefono: '+54 9 11 2222-3333',
    });
    const signals = [];
    const mockFetch = async (url, opts) => {
      signals.push(opts?.signal);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid-despacho' }] }) };
    };
    const svc = new CrmComunicacionesService({
      adapterFactory: (canal) => createCrmChannelAdapter(canal, { fetchFn: mockFetch }),
    });
    svc.saveCanalConfig({ canal: CANALES_COMUNICACION.WHATSAPP, activo: 1, api_key_enc: 'tok-real', sender_id: '12345' });
    svc.encolarMensaje({
      contacto_id: ctoId, evento: 'pedido_listo', canal: CANALES_COMUNICACION.WHATSAPP,
      mensaje: 'Tu pedido está listo', transaccional: true,
    });
    const res = await svc.despacharPendientes();
    assert.equal(res.resultados[0].estado, ESTADOS_OUTBOX_CRM.ACCEPTED);
    assert.ok(signals[0] instanceof AbortSignal, 'el fetch saliente lleva timeout');

    const mensajes = mensajeRepo.query().all();
    assert.equal(mensajes.length, 1);
    assert.equal(mensajes[0].direccion, 'saliente');
    assert.equal(mensajes[0].external_message_id, 'wamid-despacho');
    const inters = interaccionRepo.query().all();
    assert.equal(inters.length, 1, 'una sola fila en la bitacora (sin doble espejo)');
  });
});

test('Adapters: timeouts en WhatsApp, Telegram y FluentCRM', async () => {
  const signals = [];
  const fetchOk = async (url, opts) => {
    signals.push(opts?.signal);
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: '1' }], result: { message_id: 5 }, id: 'fc-1' }), text: async () => '' };
  };
  const contacto = { email: 'a@b.com', nombre: 'A', telefono: '+54 9 11 5555-6666' };
  await new WhatsAppAdapter({ fetchFn: fetchOk }).send({ config: { api_key_enc: 'tok', sender_id: '999' }, contacto, mensaje: 'hola' });
  await new TelegramAdapter({ fetchFn: fetchOk }).send({ config: { api_key_enc: 'tok', sender_id: '42' }, contacto, asunto: 'Aviso', mensaje: 'hola' });
  await new FluentCrmAdapter({ fetchFn: fetchOk }).send({ config: { endpoint_url: 'https://hook.example.com/x', api_key_enc: 'k' }, contacto, evento: 'manual', asunto: 'Aviso', mensaje: 'hola' });
  assert.equal(signals.length, 3);
  assert.ok(signals.every((sg) => sg instanceof AbortSignal));
  assert.ok(FETCH_TIMEOUT_MS > 0);
});

test('Interacciones: llamada y reunion son canales validos de la bitacora', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({ nombre: 'Cliente Llamada', es_cliente: 1 });
    const llamada = defaultCrmPipelineService.createInteraccion({
      contacto_id: ctoId, canal: 'llamada', direccion: 'saliente', mensaje: 'Llamada de seguimiento',
    });
    assert.equal(llamada.canal, 'llamada');
    const reunion = defaultCrmPipelineService.createInteraccion({
      contacto_id: ctoId, canal: 'reunion', direccion: 'interno', mensaje: 'Reunion de relevamiento',
    });
    assert.equal(reunion.canal, 'reunion');
  });
});
