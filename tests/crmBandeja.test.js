import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { CANALES_COMUNICACION, ESTADOS_OUTBOX_CRM } from '../src/core/stateMachine.js';
import { CrmConversacionesService } from '../src/modules/crm/services/crmConversacionesService.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { createCrmChannelAdapter } from '../src/modules/crm/services/crmChannelAdapters.js';
import { handleCrmRoutes } from '../src/modules/crm/routes/crmRoutes.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const conversacionRepo = new BaseRepository({ model: MODELS.crm_conversaciones });

function mockRes() {
  let statusCode = 200;
  let rawBody = '';
  return {
    writableEnded: false,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    writeHead(code) { statusCode = code; },
    end(chunk = '') { rawBody += String(chunk); this.writableEnded = true; },
    get status() { return statusCode; },
    json() { try { return JSON.parse(rawBody); } catch { return null; } },
  };
}

async function getApi(path) {
  const res = mockRes();
  const handled = await handleCrmRoutes({ method: 'GET', url: path }, res, path.split('?')[0], { id: 1, es_admin: true });
  assert.equal(handled, true, `ruta manejada: ${path}`);
  return res;
}

test('Bandeja: GET /api/crm/conversaciones con sin_responder=1 lista solo las pendientes por espera', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmConversacionesService();
    const ctoA = contactoRepo.create({ nombre: 'Cliente Espera A', es_cliente: 1, telefono: '+54 9 11 1000-0001' });
    const ctoB = contactoRepo.create({ nombre: 'Cliente Espera B', es_cliente: 1, telefono: '+54 9 11 1000-0002' });
    svc.registrarMensaje({ contacto_id: ctoA, canal: 'whatsapp', direccion: 'entrante', cuerpo: 'Consulta A', external_message_id: 'wa-bandeja-a', sent_at: '2026-12-20T08:00:00.000Z' });
    const convB = svc.registrarMensaje({ contacto_id: ctoB, canal: 'whatsapp', direccion: 'entrante', cuerpo: 'Consulta B', external_message_id: 'wa-bandeja-b', sent_at: '2026-12-20T09:00:00.000Z' });
    svc.registrarMensaje({ contacto_id: ctoB, canal: 'whatsapp', direccion: 'saliente', cuerpo: 'Respuesta B', external_message_id: 'wa-bandeja-b2', sent_at: '2026-12-20T09:10:00.000Z' });

    const res = await getApi('/api/crm/conversaciones?sin_responder=1');
    assert.equal(res.status, 200);
    const filas = res.json();
    assert.equal(filas.length, 1);
    assert.equal(filas[0].contacto_nombre, 'Cliente Espera A');
    assert.equal(filas[0].sin_responder, true);
    assert.ok(filas[0].espera_minutos >= 0);
    assert.equal(filas[0].ultimo_cuerpo, 'Consulta A');
    assert.ok(convB.conversacion.id !== filas[0].id);

    const resHilo = await getApi(`/api/crm/conversaciones/${convB.conversacion.id}/mensajes`);
    const hilo = resHilo.json();
    assert.equal(hilo.mensajes.length, 2);
    assert.equal(hilo.mensajes[0].direccion, 'entrante');
    assert.equal(hilo.mensajes[1].direccion, 'saliente');
  });
});

test('Bandeja: responder estampa primera_respuesta_at y saca la conversacion de sin responder', async () => {
  await withIsolatedDb(async () => {
    const convSvc = new CrmConversacionesService();
    const ctoId = contactoRepo.create({ nombre: 'Cliente Responde', es_cliente: 1, telefono: '+54 9 11 2000-0001' });
    const r = convSvc.registrarMensaje({
      contacto_id: ctoId, canal: 'whatsapp', direccion: 'entrante', cuerpo: '¿Precio del modelo?',
      external_message_id: 'wa-resp-1', sent_at: '2026-12-20T10:00:00.000Z',
    });
    assert.equal(convSvc.listarConversaciones({ sin_responder: 1 }).length, 1);

    const mockFetch = async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid-responde' }] }) });
    const comm = new CrmComunicacionesService({
      adapterFactory: (canal) => createCrmChannelAdapter(canal, { fetchFn: mockFetch }),
    });
    comm.saveCanalConfig({ canal: 'whatsapp', activo: 1, api_key_enc: 'tok-real', sender_id: '12345' });

    const out = await comm.responderConversacion(r.conversacion.id, 'Te confirmo el precio');
    assert.equal(out.outbox.estado, ESTADOS_OUTBOX_CRM.ACCEPTED, out.outbox.error_msg);

    const actualizada = conversacionRepo.findById(r.conversacion.id);
    assert.ok(actualizada.primera_respuesta_at, 'quedo estampada la primera respuesta');
    assert.equal(convSvc.listarConversaciones({ sin_responder: 1 }).length, 0, 'ya no figura como sin responder');
  });
});

test('FRT: GET /api/crm/analytics/frt calcula promedio, mediana, SLA y serie por canal', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmConversacionesService();
    const mk = (nombre, tel, canal, extIn, extOut, minutos) => {
      const ctoId = contactoRepo.create({ nombre, es_cliente: 1, telefono: tel });
      svc.registrarMensaje({ contacto_id: ctoId, canal, direccion: 'entrante', cuerpo: 'Hola', external_message_id: extIn, sent_at: '2026-12-20T10:00:00.000Z' });
      svc.registrarMensaje({
        contacto_id: ctoId, canal, direccion: 'saliente', cuerpo: 'Respuesta', external_message_id: extOut,
        sent_at: new Date(Date.parse('2026-12-20T10:00:00.000Z') + minutos * 60000).toISOString(),
      });
    };
    mk('Cliente FRT Uno', '+54 9 11 3000-0001', CANALES_COMUNICACION.WHATSAPP, 'wa-frt-1', 'wa-frt-2', 30);
    mk('Cliente FRT Dos', '+54 9 11 3000-0002', CANALES_COMUNICACION.WHATSAPP, 'wa-frt-3', 'wa-frt-4', 120);
    const cto3 = contactoRepo.create({ nombre: 'Cliente FRT Tres', es_cliente: 1, telefono: '+54 9 11 3000-0003' });
    svc.registrarMensaje({ contacto_id: cto3, canal: 'telegram', direccion: 'entrante', cuerpo: 'Sin respuesta', external_message_id: 'tg-frt-1', identificador_externo: '777001', sent_at: '2026-12-20T11:00:00.000Z' });

    const res = await getApi('/api/crm/analytics/frt');
    assert.equal(res.status, 200);
    const frt = res.json();
    assert.equal(frt.total_conversaciones, 3);
    assert.equal(frt.sin_responder, 1);
    assert.equal(frt.frt_promedio_min, 75);
    assert.equal(frt.frt_mediana_min, 75);
    assert.equal(frt.dentro_sla_pct, 50);
    assert.equal(frt.sla_minutos, 60);
    const wa = frt.por_canal.find((c) => c.canal === 'whatsapp');
    assert.equal(wa.conversaciones, 2);
    assert.equal(wa.frt_promedio_min, 75);
    const tg = frt.por_canal.find((c) => c.canal === 'telegram');
    assert.equal(tg.sin_responder, 1);
  });
});
