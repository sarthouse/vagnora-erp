import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { getCurrentDbName } from '../src/db.js';
import { SlackNotificacionesService, renderPlantilla, SLACK_EVENTS } from '../src/modules/base/services/slackNotificacionesService.js';
import { DispatchWorkerService } from '../src/modules/base/services/dispatchWorkerService.js';
import { handleSlackRoutes } from '../src/modules/base/routes/slackRoutes.js';

const webhookRepo = new BaseRepository({ model: MODELS.slack_webhooks });
const notifRepo = new BaseRepository({ model: MODELS.notificaciones_salientes });

const HOOK_URL = 'https://hooks.slack.com/services/T000/B000/secret-token-x';

function setup({ fetchFn, umbral = 100000, plantilla = '' } = {}) {
  const svc = new SlackNotificacionesService({ fetchFn: fetchFn || (async () => ({ ok: true, status: 200 })) });
  const wh = svc.saveWebhook({ nombre: 'Ventas', webhook_url: HOOK_URL, canal_default: '#ventas', activa: 1 });
  const regla = svc.saveRegla({ evento: 'venta.confirmada', webhook_id: wh.id, umbral_monto: umbral, plantilla, activa: 1 });
  return { svc, wh, regla };
}

test('Slack: la URL se guarda cifrada (enc:v1) y la lectura devuelve mascara', async () => {
  await withIsolatedDb(async () => {
    const { svc } = setup();
    const fila = webhookRepo.query().get();
    assert.ok(fila.webhook_url_enc.startsWith('enc:v1:'), 'guardada cifrada');
    assert.ok(!fila.webhook_url_enc.includes('secret-token-x'));

    const lista = svc.listWebhooks();
    assert.equal(lista[0].webhook_url_enc, '********');
    assert.equal(lista[0].has_webhook_url, true);
    assert.ok(!JSON.stringify(lista).includes('secret-token-x'));
  });
});

test('Slack: venta.confirmada bajo el umbral no encola y sobre el umbral encola sin fetch', async () => {
  await withIsolatedDb(async () => {
    let llamadas = 0;
    const { svc } = setup({
      fetchFn: async () => { llamadas += 1; return { ok: true, status: 200 }; },
    });

    const bajo = svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 9, numero: 'FA-0001-00000042', total: 50000 } });
    assert.equal(bajo.encoladas, 0);
    assert.equal(notifRepo.query().all().length, 0);

    const sobre = svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 9, numero: 'FA-0001-00000042', total: 150000 } });
    assert.equal(sobre.encoladas, 1);
    assert.equal(llamadas, 0, 'el encolado nunca llama a Slack');

    const notif = notifRepo.query().get();
    assert.equal(notif.estado, 'Pendiente');
    assert.equal(notif.canal_destino, '#ventas');
    assert.ok(notif.texto.includes('FA-0001-00000042'), 'texto con numero visible');
    assert.ok(notif.texto.includes('150.000') || notif.texto.includes('150000'));
  });
});

test('Slack: corrida del worker con 200 marca Enviado y getStatus refleja la cola', async () => {
  await withIsolatedDb(async () => {
    const seen = [];
    const { svc } = setup({
      fetchFn: async (url, opts) => {
        seen.push({ url, opts });
        return { ok: true, status: 200 };
      },
    });
    svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 3, numero: 'FA-0001-00000007', total: 200000 } });

    const worker = new DispatchWorkerService({
      listDatabasesFn: () => [getCurrentDbName()],
      mailService: { procesarReintentosMail: async () => ({ procesados: 0, fallidosDefinitivos: 0 }) },
      comunicacionesService: { despacharPendientes: async () => ({ procesados: 0, resultados: [] }) },
      telegramFetchUpdates: async () => [],
      slackNotificacionesService: svc,
    });
    const status = await worker.runOnce();

    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, HOOK_URL, 'el worker descifra la URL solo para enviar');
    assert.ok(seen[0].opts.signal instanceof AbortSignal);
    const body = JSON.parse(seen[0].opts.body);
    assert.equal(body.channel, '#ventas');
    assert.ok(body.text.includes('FA-0001-00000007'));

    const notif = notifRepo.query().get();
    assert.equal(notif.estado, 'Enviado');
    assert.ok(notif.enviado_at);
    assert.equal(status.colas.notificaciones_salientes.procesados, 1);
    assert.equal(worker.getStatus().colas.notificaciones_salientes.acumuladoProcesados, 1);
  });
});

test('Slack: HTTP 500 reprograma con backoff y al agotar intentos marca Error sin filtrar la URL', async () => {
  await withIsolatedDb(async () => {
    const { svc } = setup({ fetchFn: async () => ({ ok: false, status: 500 }) });
    svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 4, numero: 'FA-0001-00000008', total: 200000 } });
    const id = notifRepo.query().get().id;
    notifRepo.update(id, { max_intentos: 2 });

    const r1 = await svc.procesarPendientes();
    assert.equal(r1.fallidos, 1);
    let notif = notifRepo.findById(id);
    assert.equal(notif.estado, 'Pendiente');
    assert.equal(notif.intentos, 1);
    assert.ok(notif.proximo_intento_at > new Date().toISOString(), 'reprogramada a futuro');
    assert.ok(notif.ultimo_error.includes('500'));
    assert.ok(!notif.ultimo_error.includes('hooks.slack.com'), 'el error nunca incluye la URL');

    notifRepo.update(id, { proximo_intento_at: '' });
    const r2 = await svc.procesarPendientes();
    assert.equal(r2.fallidos, 1);
    notif = notifRepo.findById(id);
    assert.equal(notif.estado, 'Error');
    assert.equal(notif.intentos, 2);
    assert.ok(notif.ultimo_error.includes('500'));
  });
});

test('Slack: timeout de red cuenta como intento y reprograma', async () => {
  await withIsolatedDb(async () => {
    const { svc } = setup({
      fetchFn: async () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; },
    });
    svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 5, numero: 'FA-0001-00000009', total: 200000 } });
    const r = await svc.procesarPendientes();
    assert.equal(r.fallidos, 1);
    const notif = notifRepo.query().get();
    assert.equal(notif.estado, 'Pendiente');
    assert.equal(notif.intentos, 1);
    assert.ok(notif.proximo_intento_at);
  });
});

test('Slack API: POST webhooks devuelve la mascara y nunca la URL en claro', async () => {
  await withIsolatedDb(async () => {
    const raw = JSON.stringify({ nombre: 'Caja', webhook_url: HOOK_URL, canal_default: '#caja' });
    const handlers = {};
    const req = {
      method: 'POST',
      url: '/api/slack/webhooks',
      headers: { 'content-type': 'application/json' },
      destroy() {},
      on(ev, cb) {
        handlers[ev] = cb;
        if (ev === 'data') queueMicrotask(() => { cb(Buffer.from(raw, 'utf8')); handlers.end?.(); });
        return this;
      },
    };
    let statusCode = 200;
    let rawBody = '';
    const res = {
      writableEnded: false,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      writeHead(code) { statusCode = code; },
      end(chunk = '') { rawBody += String(chunk); this.writableEnded = true; },
    };
    const handled = await handleSlackRoutes(req, res, '/api/slack/webhooks', { id: 1, es_admin: true });
    assert.equal(handled, true);
    assert.equal(statusCode, 201, rawBody);
    const creada = JSON.parse(rawBody);
    assert.equal(creada.webhook_url_enc, '********');
    assert.equal(creada.has_webhook_url, true);
    assert.ok(!rawBody.includes('secret-token-x'));
    assert.ok(webhookRepo.query().get().webhook_url_enc.startsWith('enc:v1:'));
  });
});

test('Slack plantilla: renderPlantilla reemplaza conocidas y elimina desconocidas', () => {
  assert.equal(renderPlantilla('Hola {{nombre}} {{faltante}}!', { nombre: 'Ana' }), 'Hola Ana !');
  assert.equal(renderPlantilla('{{ numero }}', { numero: 'FA-1' }), 'FA-1');
  assert.equal(renderPlantilla('sin variables', {}), 'sin variables');
});

test('Slack plantilla: custom usa numero visible, cliente y total del evento', async () => {
  await withIsolatedDb(async () => {
    const { svc } = setup({ plantilla: 'Nueva venta {{numero}} para {{cliente}} por {{total}}' });
    const r = svc.encolarPorEvento(1, 'venta.confirmada', {
      venta: { id: 9, numero: 'FA-0001-00000042', cliente_nombre: 'Distribuidora Sur', total: 150000 },
    });
    assert.equal(r.encoladas, 1);
    const notif = notifRepo.query().get();
    assert.ok(notif.texto.includes('Nueva venta FA-0001-00000042 para Distribuidora Sur por '), notif.texto);
    assert.ok(notif.texto.includes('150.000'), notif.texto);
    assert.ok(!notif.texto.includes('{{'), 'sin llaves crudas');
  });
});

test('Slack plantilla: variable inexistente queda vacia, sin llaves crudas', async () => {
  await withIsolatedDb(async () => {
    const { svc } = setup({ plantilla: 'Aviso {{numero}} {{inexistente}} fin' });
    svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 9, numero: 'FA-0001-00000042', total: 150000 } });
    const notif = notifRepo.query().get();
    assert.ok(notif.texto.includes('Aviso FA-0001-00000042'), notif.texto);
    assert.ok(notif.texto.includes('fin'), notif.texto);
    assert.ok(!notif.texto.includes('{{') && !notif.texto.includes('}}'), notif.texto);
    assert.ok(!notif.texto.includes('inexistente'), notif.texto);
  });
});

test('Slack plantilla: vacia usa el fallback por defecto y no reescribe lo ya encolado', async () => {
  await withIsolatedDb(async () => {
    const { svc, wh, regla } = setup();
    svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 9, numero: 'FA-0001-00000042', total: 150000 } });
    const primera = notifRepo.query().orderBy('id', 'ASC').get();
    assert.ok(primera.texto.includes('Venta confirmada') && primera.texto.includes('FA-0001-00000042'), primera.texto);

    svc.saveRegla({ id: regla.id, evento: 'venta.confirmada', webhook_id: wh.id, plantilla: 'Cambiada {{numero}}', umbral_monto: 100000, activa: 1 });
    svc.encolarPorEvento(1, 'venta.confirmada', { venta: { id: 10, numero: 'FA-0001-00000043', total: 160000 } });

    const filas = notifRepo.query().orderBy('id', 'ASC').all();
    assert.equal(filas.length, 2);
    assert.equal(filas[0].texto, primera.texto, 'el mensaje ya encolado no se modifica');
    assert.ok(filas[1].texto.startsWith('Cambiada FA-0001-00000043'), filas[1].texto);
  });
});

test('Slack API: GET /api/sistema/worker-status expone las colas del worker', async () => {
  await withIsolatedDb(async () => {
    const req = { method: 'GET', url: '/api/sistema/worker-status', headers: {} };
    let statusCode = 200;
    let rawBody = '';
    const res = {
      writableEnded: false,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      writeHead(code) { statusCode = code; },
      end(chunk = '') { rawBody += String(chunk); this.writableEnded = true; },
    };
    const handled = await handleSlackRoutes(req, res, '/api/sistema/worker-status', { id: 1, es_admin: true });
    assert.equal(handled, true);
    assert.equal(statusCode, 200);
    const status = JSON.parse(rawBody);
    assert.ok(status.colas?.notificaciones_salientes, 'cola de Slack presente en el snapshot');
    assert.ok('mail' in status.colas && 'crm_outbox' in status.colas && 'telegram_polling' in status.colas);
  });
});

test('Slack eventos: pos.cierre_diferencia ya no existe y estan caja.cerrada, presupuesto.decision y afip.error_emision', () => {
  assert.ok(!SLACK_EVENTS.includes('pos.cierre_diferencia'));
  assert.ok(SLACK_EVENTS.includes('caja.cerrada'));
  assert.ok(SLACK_EVENTS.includes('presupuesto.decision'));
  assert.ok(SLACK_EVENTS.includes('afip.error_emision'));
});

test('Slack: caja.cerrada encola y destaca la diferencia cuando corresponde', async () => {
  await withIsolatedDb(async () => {
    const { svc, wh } = setup({ umbral: 0 });
    svc.saveRegla({ evento: 'caja.cerrada', webhook_id: wh.id, activa: 1 });

    const conDif = svc.encolarPorEvento(1, 'caja.cerrada', {
      sesion: { id: 7, diferencia_arqueo: -1500, saldo_esperado_efectivo: 100000, saldo_contado_efectivo: 98500 },
    });
    assert.equal(conDif.encoladas, 1);
    let notif = notifRepo.query().orderBy('id', 'DESC').get();
    assert.ok(notif.texto.includes('Cierre de caja con diferencia'), notif.texto);
    assert.ok(notif.texto.includes('1.500'), notif.texto);

    svc.encolarPorEvento(1, 'caja.cerrada', { sesion: { id: 8, diferencia_arqueo: 0 } });
    notif = notifRepo.query().orderBy('id', 'DESC').get();
    assert.ok(notif.texto.includes('sin diferencias'), notif.texto);
  });
});

test('Slack: presupuesto.decision encola con numero visible, decision y total', async () => {
  await withIsolatedDb(async () => {
    const { svc, wh } = setup({ umbral: 0 });
    svc.saveRegla({ evento: 'presupuesto.decision', webhook_id: wh.id, activa: 1 });

    const r = svc.encolarPorEvento(1, 'presupuesto.decision', {
      decision: 'aprobado', numero: 'PR-0001-00000009', total: 250000, nombre: 'Cliente X',
    });
    assert.equal(r.encoladas, 1);
    const notif = notifRepo.query().get();
    assert.ok(notif.texto.includes('Presupuesto aprobado'), notif.texto);
    assert.ok(notif.texto.includes('PR-0001-00000009'), notif.texto);
    assert.ok(notif.texto.includes('250.000'), notif.texto);
    assert.ok(notif.texto.includes('Cliente X'), notif.texto);
  });
});

test('Slack: afip.error_emision encola con numero y mensaje, sin datos sensibles', async () => {
  await withIsolatedDb(async () => {
    const { svc, wh } = setup({ umbral: 0 });
    svc.saveRegla({ evento: 'afip.error_emision', webhook_id: wh.id, activa: 1 });

    const r = svc.encolarPorEvento(1, 'afip.error_emision', {
      empresa_id: 1, tipo_comprobante: 'FA-A', numero: 'FA 0001-00000003',
      codigo: '10007', mensaje: '[10007] Error simulado de emisión',
    });
    assert.equal(r.encoladas, 1);
    const notif = notifRepo.query().get();
    assert.ok(notif.texto.includes('Error de emisión AFIP'), notif.texto);
    assert.ok(notif.texto.includes('FA 0001-00000003'), notif.texto);
    assert.ok(notif.texto.includes('Error simulado'), notif.texto);
    const todo = `${notif.texto} ${notif.payload_json}`;
    assert.ok(!todo.includes('BEGIN') && !todo.includes('PRIVATE KEY') && !todo.toLowerCase().includes('certificado'), 'sin claves ni certificados');
  });
});
