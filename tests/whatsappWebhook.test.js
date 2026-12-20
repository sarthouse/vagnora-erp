import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { handlePublicMetaWhatsAppWebhookRoutes } from '../src/modules/crm/routes/metaWebhookRoutes.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades });
const mensajeRepo = new BaseRepository({ model: MODELS.crm_mensajes });
const interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones });

const APP_SECRET = 'app-secret-real';
const VERIFY_TOKEN = 'verify-token-123';

function habilitarWhatsapp({ activo = 1, habilitado = true } = {}) {
  new CrmComunicacionesService().saveCanalConfig({
    canal: 'whatsapp',
    activo,
    api_key_enc: 'wa-token-real',
    api_secret_enc: APP_SECRET,
    sender_id: '1234567890',
    config_json: JSON.stringify({ webhook_habilitado: habilitado, webhook_verify_token: VERIFY_TOKEN }),
  });
}

function firmaDe(raw) {
  return `sha256=${crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
}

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
    text() { return rawBody; },
    json() { try { return JSON.parse(rawBody); } catch { return null; } },
  };
}

async function llamar(method, path, { rawBody = null, headers = {} } = {}) {
  const res = mockRes();
  const handlers = {};
  const req = {
    method,
    url: path,
    headers,
    destroy() {},
    on(ev, cb) {
      handlers[ev] = cb;
      if (ev === 'data') queueMicrotask(() => { cb(Buffer.from(rawBody || '', 'utf8')); handlers.end?.(); });
      return this;
    },
  };
  const handled = await handlePublicMetaWhatsAppWebhookRoutes(req, res, path.split('?')[0]);
  assert.equal(handled, true, `ruta manejada: ${method} ${path}`);
  return res;
}

const payloadTexto = (from, id, body, extra = {}) => JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{
    id: 'WABA-1',
    changes: [{
      field: 'messages',
      value: {
        messaging_product: 'whatsapp',
        metadata: { phone_number_id: '1234567890' },
        messages: [{
          from,
          id,
          timestamp: '1766256000',
          type: 'text',
          text: { body },
          ...extra,
        }],
      },
    }],
  }],
});

const postFirmado = (raw) => llamar('POST', '/api/webhooks/meta/whatsapp', {
  rawBody: raw,
  headers: { 'x-hub-signature-256': firmaDe(raw) },
});

const crearContactoWa = () => contactoRepo.create({
  nombre: 'Cliente WhatsApp', es_cliente: 1, telefono: '+54 9 11 4444-5555',
});

test('Webhook Meta: GET verify_token valido devuelve el challenge; invalido o deshabilitado 403', async () => {
  await withIsolatedDb(async () => {
    habilitarWhatsapp();
    const ok = await llamar('GET', `/api/webhooks/meta/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=CHALLENGE-123`);
    assert.equal(ok.status, 200);
    assert.equal(ok.text(), 'CHALLENGE-123');

    const mal = await llamar('GET', '/api/webhooks/meta/whatsapp?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=CHALLENGE-123');
    assert.equal(mal.status, 403);
  });
});

test('Webhook Meta: GET/POST con webhook deshabilitado no procesa', async () => {
  await withIsolatedDb(async () => {
    habilitarWhatsapp({ habilitado: false });
    const get = await llamar('GET', `/api/webhooks/meta/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=X`);
    assert.equal(get.status, 403);

    crearContactoWa();
    const raw = payloadTexto('5491144445555', 'wamid-off-1', 'Hola');
    const post = await postFirmado(raw);
    assert.equal(post.status, 401);
    assert.equal(mensajeRepo.query().all().length, 0);
  });
});

test('Webhook Meta: POST sin firma o con firma invalida responde 401 y no escribe nada', async () => {
  await withIsolatedDb(async () => {
    habilitarWhatsapp();
    crearContactoWa();
    const raw = payloadTexto('5491144445555', 'wamid-bad-1', 'Hola');

    const sinFirma = await llamar('POST', '/api/webhooks/meta/whatsapp', { rawBody: raw, headers: {} });
    assert.equal(sinFirma.status, 401);

    const firmaMal = await llamar('POST', '/api/webhooks/meta/whatsapp', {
      rawBody: raw,
      headers: { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` },
    });
    assert.equal(firmaMal.status, 401);
    assert.equal(mensajeRepo.query().all().length, 0);
    assert.equal(interaccionRepo.query().all().length, 0);
  });
});

test('Webhook Meta: POST valido de texto crea conversacion/mensaje entrante y espejo', async () => {
  await withIsolatedDb(async () => {
    habilitarWhatsapp();
    const ctoId = crearContactoWa();

    const res = await postFirmado(payloadTexto('5491144445555', 'wamid-ok-1', '¿Tienen stock?'));
    assert.equal(res.status, 200);
    assert.equal(res.json().recibidos, 1);

    const mensajes = mensajeRepo.query().all();
    assert.equal(mensajes.length, 1);
    assert.equal(mensajes[0].direccion, 'entrante');
    assert.equal(mensajes[0].canal, 'whatsapp');
    assert.equal(mensajes[0].cuerpo, '¿Tienen stock?');
    assert.equal(String(mensajes[0].external_message_id), 'wamid-ok-1');
    assert.equal(mensajes[0].contacto_id, ctoId);

    const inters = interaccionRepo.query().all();
    assert.equal(inters.length, 1, 'espejado en la bitacora');
  });
});

test('Webhook Meta: POST repetido con el mismo wamid es idempotente', async () => {
  await withIsolatedDb(async () => {
    habilitarWhatsapp();
    crearContactoWa();
    const raw = payloadTexto('5491144445555', 'wamid-dup-1', 'Hola de nuevo');

    const r1 = await postFirmado(raw);
    assert.equal(r1.json().recibidos, 1);
    const r2 = await postFirmado(raw);
    assert.equal(r2.status, 200);
    assert.equal(r2.json().duplicados, 1);
    assert.equal(mensajeRepo.query().all().length, 1);
    assert.equal(interaccionRepo.query().all().length, 1);
  });
});

test('Webhook Meta: referral CTWA completa la atribucion sin pisar valores cargados', async () => {
  await withIsolatedDb(async () => {
    habilitarWhatsapp();
    const ctoId = crearContactoWa();
    const opId = oportunidadRepo.create({ contacto_id: ctoId, titulo: 'Consulta anuncio', etapa: 'Lead' });

    const raw = payloadTexto('5491144445555', 'wamid-ctwa-1', 'Vi el anuncio', {
      referral: {
        ctwa_clid: 'CLID-987', source_id: 'FB-AD-1', source_type: 'ad',
        source_url: 'https://fb.me/x', headline: 'Promo verano',
      },
    });
    const res = await postFirmado(raw);
    assert.equal(res.status, 200);

    const msg = mensajeRepo.query().get();
    const payload = JSON.parse(msg.payload_json);
    assert.equal(payload.referral.ctwa_clid, 'CLID-987');
    assert.equal(payload.referral.source_id, 'FB-AD-1');

    const op = oportunidadRepo.findById(opId);
    assert.equal(String(op.ctwa_clid), 'CLID-987');
    assert.equal(op.utm_source, 'meta_ctwa');
    assert.equal(op.campana, 'FB-AD-1');

    // Un segundo referral no pisa lo ya cargado.
    const raw2 = payloadTexto('5491144445555', 'wamid-ctwa-2', 'Otra consulta', {
      referral: { ctwa_clid: 'CLID-OTRO', source_id: 'FB-OTRO' },
    });
    await postFirmado(raw2);
    const op2 = oportunidadRepo.findById(opId);
    assert.equal(String(op2.ctwa_clid), 'CLID-987');
    assert.equal(op2.campana, 'FB-AD-1');
  });
});

test('Webhook Meta: numero desconocido responde 200 y no inventa contacto', async () => {
  await withIsolatedDb(async () => {
    habilitarWhatsapp();
    const antes = contactoRepo.query().all().length;

    const res = await postFirmado(payloadTexto('5491999999999', 'wamid-desc-1', '¿Quién es?'));
    assert.equal(res.status, 200);
    assert.equal(res.json().omitidos, 1);
    assert.equal(contactoRepo.query().all().length, antes);
    assert.equal(mensajeRepo.query().all().length, 0);
  });
});
