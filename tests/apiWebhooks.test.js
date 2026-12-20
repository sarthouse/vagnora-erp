import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { handleApi } from '../src/routes/api.js';
import { ApiKeyService, authenticateApiKeyRequest, createApiKey } from '../src/modules/base/services/apiKeyService.js';
import { WebhookService, signWebhookPayload, validateWebhookUrl } from '../src/modules/base/services/webhookService.js';
import { buildOpenApiSpec, getIntegracionesDocs } from '../src/modules/base/services/apiDocsService.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';
import { domainBus } from '../src/core/eventBus.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

function makeMockReq({ method = 'GET', url = '/api/v1/ventas', headers = {}, body = null, remoteAddress = '127.0.0.1' } = {}) {
  const raw = body !== null ? JSON.stringify(body) : '';
  return {
    method,
    url,
    headers,
    socket: { remoteAddress },
    async *[Symbol.asyncIterator]() {
      if (raw) yield Buffer.from(raw, 'utf8');
    },
  };
}

function makeMockRes() {
  let statusCode = 200;
  let rawBody = '';
  return {
    writableEnded: false,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    writeHead(code, hdrs = {}) { statusCode = code; Object.assign(this.headers, hdrs); },
    end(chunk = '') { rawBody += String(chunk); this.writableEnded = true; },
    get status() { return statusCode; },
    json() { return rawBody ? JSON.parse(rawBody) : null; },
  };
}

test('ApiKeyService: creación, anti-escalación, rotación, whitelist IP, expiración y rate limit', async () => {
  await withIsolatedDb(async () => {
    const svc = new ApiKeyService({
      apiKeyRepo: new BaseRepository({ model: MODELS.api_keys }),
    });
    const editorUser = { id: 2, es_admin: false, permisos: ['ventas.ver', 'inventario.ver'] };
    const adminUser = { id: 1, es_admin: true, permisos: ['*'] };

    // Solo administradores pueden gestionar API Keys
    assert.throws(() => svc.createApiKey({
      nombre: 'No Admin',
      permisos: ['ventas.ver'],
    }, editorUser), /administradores/);

    const created = svc.createApiKey({
      nombre: 'Integracion ERP',
      permisos: ['ventas.ver'],
      rate_limit_rpm: 2,
      ip_whitelist: '10.0.0.5',
    }, adminUser);
    assert.ok(created.token.startsWith('vg_live_'));
    assert.equal(created.apiKey.key_hash, undefined);

    // IP bloqueada
    const resIp = svc.authenticateRequest(makeMockReq({
      headers: { authorization: `Bearer ${created.token}` },
      remoteAddress: '192.168.1.99',
    }));
    assert.equal(resIp.ok, false);
    assert.equal(resIp.status, 403);

    // IP permitida (2 req ok, 3ra rate-limited 429)
    const ok1 = svc.authenticateRequest(makeMockReq({
      headers: { authorization: `Bearer ${created.token}` },
      remoteAddress: '10.0.0.5',
    }));
    assert.equal(ok1.ok, true);
    assert.equal(ok1.user.es_api_key, true);

    const ok2 = svc.authenticateRequest(makeMockReq({
      headers: { authorization: `Bearer ${created.token}` },
      remoteAddress: '10.0.0.5',
    }));
    assert.equal(ok2.ok, true);

    const rl = svc.authenticateRequest(makeMockReq({
      headers: { authorization: `Bearer ${created.token}` },
      remoteAddress: '10.0.0.5',
    }));
    assert.equal(rl.ok, false);
    assert.equal(rl.status, 429);

    // Rotación invalida token previo
    const rotated = svc.rotateApiKey(created.id, adminUser);
    assert.notEqual(rotated.token, created.token);
    const oldCheck = svc.authenticateRequest(makeMockReq({
      headers: { authorization: `Bearer ${created.token}` },
      remoteAddress: '10.0.0.5',
    }));
    assert.equal(oldCheck.status, 401);

    // Expiración
    svc.updateApiKey(created.id, { expira_at: '2020-01-01', rate_limit_rpm: 100 }, adminUser);
    const expCheck = svc.authenticateRequest(makeMockReq({
      headers: { authorization: `Bearer ${rotated.token}` },
      remoteAddress: '10.0.0.5',
    }));
    assert.equal(expCheck.status, 401);
  });
});

test('REST API /api/v1/* con API Key: ACL por permiso, bloqueo de rutas admin y OpenAPI docs', async () => {
  await withIsolatedDb(async () => {
    const adminUser = { id: 1, es_admin: true, permisos: ['*'] };
    const { token } = createApiKey({
      nombre: 'Solo Lectura Ventas',
      permisos: ['ventas.ver'],
    }, adminUser);

    // GET /api/v1/ventas permitido
    const resGet = makeMockRes();
    await handleApi(makeMockReq({
      method: 'GET',
      url: '/api/v1/ventas?page=1&pageSize=10',
      headers: { authorization: `Bearer ${token}` },
    }), resGet, '/api/v1/ventas');
    assert.equal(resGet.status, 200);
    assert.equal(resGet.json().page, 1);

    // POST /api/v1/ventas denegado (solo tiene comercial.ver)
    const resPost = makeMockRes();
    await handleApi(makeMockReq({
      method: 'POST',
      url: '/api/v1/ventas',
      headers: { authorization: `Bearer ${token}` },
      body: {},
    }), resPost, '/api/v1/ventas');
    assert.equal(resPost.status, 403);

    // Rutas administrativas bloqueadas incluso con API Key
    const resAdmin = makeMockRes();
    await handleApi(makeMockReq({
      method: 'GET',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${token}` },
    }), resAdmin, '/api/api-keys');
    assert.equal(resAdmin.status, 403);

    // OpenAPI spec
    const spec = buildOpenApiSpec({ baseUrl: 'https://erp.test' });
    assert.equal(spec.openapi, '3.0.3');
    assert.ok(spec.paths['/api/v1/ventas']?.get);
    const docs = getIntegracionesDocs();
    assert.ok(docs.webhookEvents.some(e => e.id === 'venta.confirmada'));
  });
});

test('WebhookService: cifrado de secreto, firma HMAC-SHA256, reintentos y dispatch por domainBus', async () => {
  await withIsolatedDb(async () => {
    assert.throws(() => validateWebhookUrl('http://169.254.169.254/latest', { allowLocal: false }), /internas/);

    const deliveredCalls = [];
    let shouldFail = false;
    const whSvc = new WebhookService({
      webhookRepo: new BaseRepository({ model: MODELS.webhooks }),
      deliveryRepo: new BaseRepository({ model: MODELS.webhook_deliveries }),
      fetchFn: async (url, opts) => {
        deliveredCalls.push({ url, opts });
        if (shouldFail) {
          return { ok: false, status: 500, text: async () => 'Internal Error' };
        }
        return { ok: true, status: 200, text: async () => '{"ok":true}' };
      },
    });

    const created = whSvc.createWebhook({
      nombre: 'Hook Ventas',
      url: 'https://hooks.ejemplo.com/vanguard',
      eventos: ['venta.confirmada'],
      max_reintentos: 2,
    });
    assert.ok(created.secret.startsWith('whsec_'));
    assert.ok(created.webhook.secret_masked.startsWith('whsec_••••'));

    // Envío exitoso + verificación HMAC
    const [deliv1] = await whSvc.dispatchEvent('venta.confirmada', { venta_id: 42 }, { empresaId: 1, sync: true });
    assert.equal(deliv1.estado, 'enviado');
    assert.equal(deliv1.http_status, 200);
    const sent = deliveredCalls[0];
    const sigHdr = sent.opts.headers['X-Vagnora-Signature'];
    const parts = Object.fromEntries(sigHdr.split(',').map(p => p.split('=')));
    const expectedSig = signWebhookPayload(created.secret, parts.t, sent.opts.body).split('v1=')[1];
    assert.ok(crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expectedSig)));

    // Fallo HTTP -> reintentando -> reintento fallido -> fallido
    shouldFail = true;
    const [delivFail] = await whSvc.dispatchEvent('venta.confirmada', { venta_id: 43 }, { empresaId: 1, sync: true });
    assert.equal(delivFail.estado, 'reintentando');
    const delivFail2 = await whSvc.deliverById(delivFail.id);
    assert.equal(delivFail2.estado, 'fallido');

    // Test ping
    shouldFail = false;
    const ping = await whSvc.sendTestPing(created.id);
    assert.equal(ping.estado, 'enviado');
    assert.equal(ping.evento, 'webhook.test');

    // Suscripción real en domainBus -> crea delivery en webhook_deliveries
    registerDomainSubscribers();
    whSvc.updateWebhook(created.id, { eventos: ['venta.confirmada', 'crm.oportunidad_ganada'] });
    domainBus.emit('crm.oportunidad_ganada', { id: 99 });
    const delivs = whSvc.listDeliveries(created.id);
    assert.ok(delivs.some(d => d.evento === 'crm.oportunidad_ganada'));
  });
});

test('REST API Metakeys (cf_*) + paginación contactos y CRM multi-producto se_vende=1', async () => {
  await withIsolatedDb(async () => {
    const { createContacto } = await import('../src/modules/contactos/services/contactoService.js');
    const { createCustomFieldDef } = await import('../src/modules/base/services/customFieldService.js');
    const { createPlantilla, listProductos } = await import('../src/modules/inventario/services/productoService.js');
    const { defaultCrmPipelineService } = await import('../src/modules/crm/services/crmPipelineService.js');

    createCustomFieldDef({ entidad: 'contactos', nombre_tecnico: 'rubro', etiqueta: 'Rubro', tipo: 'text' });
    const cliTextil = createContacto({ nombre: 'Textil Norte', es_cliente: 1, custom_fields: { rubro: 'textil' } });
    createContacto({ nombre: 'Metal Sur', es_cliente: 1, custom_fields: { rubro: 'metal' } });

    const adminUser = { id: 1, es_admin: true, permisos: ['*'] };
    const { token } = createApiKey({ nombre: 'API Metakeys', permisos: ['contactos.ver'] }, adminUser);

    const resCf = makeMockRes();
    await handleApi(makeMockReq({
      method: 'GET',
      url: '/api/v1/contactos?es_cliente=true&page=1&pageSize=10&cf_rubro=textil',
      headers: { authorization: `Bearer ${token}` },
    }), resCf, '/api/v1/contactos');
    assert.equal(resCf.status, 200);
    assert.equal(resCf.json().total, 1);
    const ctoItem = resCf.json().items[0];
    assert.equal(ctoItem.nombre, 'Textil Norte');
    assert.strictEqual(ctoItem.es_cliente, true);
    assert.strictEqual(ctoItem.es_proveedor, false);
    assert.strictEqual(ctoItem.es_taller, false);

    const tplVend = createPlantilla({ nombre: 'Producto Vendible', tipo: 'almacenable', se_vende: 1 });
    const tplInsumo = createPlantilla({ nombre: 'Insumo Interno', tipo: 'almacenable', se_vende: 0, se_compra: 1 });
    const prodVend = listProductos({ plantilla_id: tplVend })[0];
    const prodInsumo = listProductos({ plantilla_id: tplInsumo })[0];

    assert.throws(() => defaultCrmPipelineService.createOportunidad({
      contacto_id: cliTextil,
      titulo: 'Op Insumo Inválida',
      productos_interes_ids: [prodInsumo.id],
    }), /vendible/);

    const op = defaultCrmPipelineService.createOportunidad({
      contacto_id: cliTextil,
      titulo: 'Op Multi Vendible',
      productos_interes_ids: [prodVend.id],
    });
    assert.deepEqual(op.productos_interes_ids, [prodVend.id]);
    assert.equal(op.productos_interes.length, 1);
  });
});

test('WebhookService tipo slack: payload {text} con canal y worker de pendientes', async () => {
  await withIsolatedDb(async () => {
    const calls = [];
    const deliveryRepo = new BaseRepository({ model: MODELS.webhook_deliveries });
    const whSvc = new WebhookService({
      webhookRepo: new BaseRepository({ model: MODELS.webhooks }),
      deliveryRepo,
      fetchFn: async (url, opts) => {
        calls.push({ url, opts });
        return { ok: true, status: 200, text: async () => 'ok' };
      },
    });

    const created = whSvc.createWebhook({
      nombre: 'Slack Operaciones',
      url: 'https://hooks.slack.com/services/T000/B000/XXXX',
      tipo: 'slack',
      canal: '#operaciones',
      eventos: ['venta.confirmada'],
      max_reintentos: 2,
    });
    assert.equal(created.webhook.tipo, 'slack');
    assert.equal(created.webhook.canal, '#operaciones');
    assert.equal(created.webhook.url, '');
    assert.ok(created.webhook.url_masked.endsWith('XXXX'));
    assert.equal(created.webhook.url_configurada, true);

    const [deliv] = await whSvc.dispatchEvent('venta.confirmada', { venta: { numero: 'FX00000004', total: 624000 } }, { empresaId: 1, sync: true });
    assert.equal(deliv.estado, 'enviado');
    const bodySlack = JSON.parse(calls[0].opts.body);
    assert.equal(bodySlack.channel, '#operaciones');
    assert.ok(bodySlack.text.includes('FX00000004'));
    assert.ok(bodySlack.text.includes('624.000'));
    assert.equal(bodySlack.event, undefined);
    assert.equal(calls[0].opts.redirect, 'error');

    // El worker toma las entregas pendientes (p. ej. tras un reinicio del servidor).
    const pendId = deliveryRepo.create({
      empresa_id: 1,
      webhook_id: created.id,
      evento: 'venta.confirmada',
      event_id: 'evt-test-slack',
      payload_json: JSON.stringify({ text: 'Venta confirmada FX00000005' }),
      estado: 'pendiente',
      intentos: 0,
    });
    const procesadas = await whSvc.procesarPendientes(10);
    assert.ok(procesadas >= 1);
    assert.equal(deliveryRepo.findById(pendId).estado, 'enviado');
  });
});

test('WebhookService tipo slack: plantilla personalizada con variables del evento', async () => {
  await withIsolatedDb(async () => {
    const calls = [];
    const whSvc = new WebhookService({
      webhookRepo: new BaseRepository({ model: MODELS.webhooks }),
      deliveryRepo: new BaseRepository({ model: MODELS.webhook_deliveries }),
      fetchFn: async (url, opts) => {
        calls.push({ url, opts });
        return { ok: true, status: 200, text: async () => 'ok' };
      },
    });

    const created = whSvc.createWebhook({
      nombre: 'Slack Plantilla',
      url: 'https://hooks.slack.com/services/T000/B000/YYYY',
      tipo: 'slack',
      mensaje_template: 'Venta {{venta.numero}} por {{venta.total}} ({{evento}}){{noexiste}}',
      eventos: ['venta.confirmada'],
    });
    assert.equal(created.webhook.mensaje_template, 'Venta {{venta.numero}} por {{venta.total}} ({{evento}}){{noexiste}}');

    const [deliv] = await whSvc.dispatchEvent('venta.confirmada', { venta: { numero: 'FX00000009', total: 900000 } }, { empresaId: 1, sync: true });
    assert.equal(deliv.estado, 'enviado');
    const bodySlack = JSON.parse(calls[0].opts.body);
    assert.ok(bodySlack.text.startsWith('Venta FX00000009 por'));
    assert.ok(bodySlack.text.includes('900.000'));
    assert.ok(bodySlack.text.includes('(venta.confirmada)'));
    assert.ok(!bodySlack.text.includes('{{'));
  });
});

test('Configuracion de empresa: URL publica normalizada para ejemplos de API', async () => {
  await withIsolatedDb(async () => {
    const { updateEmpresaConfig, getEmpresaConfig, normalizarUrlPublica } = await import('../src/modules/base/services/configService.js');
    assert.equal(normalizarUrlPublica('https://erp.ejemplo.com/'), 'https://erp.ejemplo.com');
    assert.equal(normalizarUrlPublica(''), '');
    assert.throws(() => normalizarUrlPublica('ftp://erp.ejemplo.com'), /http/);
    assert.throws(() => normalizarUrlPublica('no-es-url'), /válida/);

    updateEmpresaConfig({ url_publica: 'https://erp.ejemplo.com/' });
    assert.equal(getEmpresaConfig().url_publica, 'https://erp.ejemplo.com');
  });
});

test('WebhookService tipo slack: textos de los eventos operativos nuevos', async () => {
  await withIsolatedDb(async () => {
    const calls = [];
    const whSvc = new WebhookService({
      webhookRepo: new BaseRepository({ model: MODELS.webhooks }),
      deliveryRepo: new BaseRepository({ model: MODELS.webhook_deliveries }),
      fetchFn: async (url, opts) => {
        calls.push({ url, opts });
        return { ok: true, status: 200, text: async () => 'ok' };
      },
    });
    whSvc.createWebhook({
      nombre: 'Slack Eventos',
      url: 'https://hooks.slack.com/services/T000/B000/ZZZZ',
      tipo: 'slack',
      eventos: ['caja.cerrada', 'venta.facturada', 'presupuesto.decision', 'pago.creado', 'licencia.solicitada', 'orden_compra.enviada'],
    });

    await whSvc.dispatchEvent('caja.cerrada', { sesion: { id: 7, diferencia_arqueo: -1500 } }, { empresaId: 1, sync: true });
    await whSvc.dispatchEvent('caja.cerrada', { sesion: { id: 8, diferencia_arqueo: 0 } }, { empresaId: 1, sync: true });
    await whSvc.dispatchEvent('venta.facturada', { venta: { numero: 'FB 0001-00000001' }, cae: '12345678901234' }, { empresaId: 1, sync: true });
    await whSvc.dispatchEvent('presupuesto.decision', { decision: 'aprobado', numero: '00000003', total: 250000, nombre: 'Ana Pérez' }, { empresaId: 1, sync: true });
    await whSvc.dispatchEvent('pago.creado', { pago: { numero: 'OP00000009', monto: 80000, metodo: 'Transferencia' } }, { empresaId: 1, sync: true });
    await whSvc.dispatchEvent('licencia.solicitada', { licencia: { tipo: 'Licencia Médica' } }, { empresaId: 1, sync: true });
    await whSvc.dispatchEvent('orden_compra.enviada', { orden: { numero: 'OC00000002', total: 450000 } }, { empresaId: 1, sync: true });

    const textos = calls.map(c => JSON.parse(c.opts.body).text);
    assert.ok(textos[0].includes('Cierre de caja con diferencia'));
    assert.ok(textos[0].includes('Sesión #7'));
    assert.ok(textos[1].includes('sin diferencias'));
    assert.ok(textos[2].includes('Factura fiscal emitida'));
    assert.ok(textos[2].includes('FB 0001-00000001'));
    assert.ok(textos[2].includes('CAE 12345678901234'));
    assert.ok(textos[3].includes('Presupuesto aprobado'));
    assert.ok(textos[3].includes('250.000'));
    assert.ok(textos[4].includes('Pago confirmado'));
    assert.ok(textos[4].includes('OP00000009'));
    assert.ok(textos[5].includes('Licencia solicitada'));
    assert.ok(textos[5].includes('Licencia Médica'));
    assert.ok(textos[6].includes('Orden de compra enviada'));
    assert.ok(textos[6].includes('OC00000002'));
  });
});

test('Documentacion API: parametros de filtro por estado y fechas en listados v1', async () => {
  const { buildOpenApiSpec } = await import('../src/modules/base/services/apiDocsService.js');
  const spec = buildOpenApiSpec({ baseUrl: 'https://erp.ejemplo.com' });
  const nombres = (path) => (spec.paths[path]?.get?.parameters || []).map(prm => prm.name);
  assert.ok(nombres('/api/v1/ventas').includes('estado'));
  assert.ok(nombres('/api/v1/ventas').includes('desde'));
  assert.ok(nombres('/api/v1/ventas').includes('hasta'));
  assert.ok(nombres('/api/v1/ventas').includes('contacto_id'));
  assert.ok(nombres('/api/v1/compras').includes('estado'));
  assert.ok(nombres('/api/v1/contactos').includes('es_cliente'));
  assert.ok(nombres('/api/v1/productos').includes('se_vende'));
  assert.ok(nombres('/api/v1/operaciones-stock').includes('tipo'));
  assert.ok(nombres('/api/v1/tesoreria/asientos').includes('diario_id'));
  assert.ok(nombres('/api/v1/ordenes').includes('estado'));
  assert.ok(nombres('/api/v1/ordenes').includes('desde'));
  assert.ok(nombres('/api/v1/proyectos').includes('responsable_id'));
  assert.equal(spec.servers[0].url, 'https://erp.ejemplo.com');
});
