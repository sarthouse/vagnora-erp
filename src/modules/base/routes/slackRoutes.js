import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultSlackNotificacionesService } from '../services/slackNotificacionesService.js';
import { hasPermission } from '../services/authService.js';
import { defaultDispatchWorkerService } from '../services/dispatchWorkerService.js';
import { domainBus } from '../../../core/eventBus.js';
import { obtenerStatsDb } from '../../../db/queryStats.js';

const svc = defaultSlackNotificacionesService;

function exigirConfig(user) {
  if (user && !hasPermission(user, 'sistema.config')) {
    const err = new Error('Permiso denegado (sistema.config)');
    err.status = 403;
    throw err;
  }
}

const router = createRouter()
  .get('/api/slack/webhooks', ({ user }) => { exigirConfig(user); return svc.listWebhooks(); })
  .post('/api/slack/webhooks', ({ body, user }) => { exigirConfig(user); const r = svc.saveWebhook(body || {}, user); try { domainBus.emit('integracion.configurada', { integracion: 'un aviso de Slack', user: user ? { id: user.id, nombre: user.nombre } : undefined }); } catch { /* secundario */ } return r; }, { status: 201 })
  .get('/api/slack/webhooks/:id', ({ params, user }) => { exigirConfig(user); return orNotFound(svc.getWebhook(Number(params.id)), 'Webhook no encontrado'); })
  .put('/api/slack/webhooks/:id', ({ params, body, user }) => { exigirConfig(user); const r = orNotFound(svc.saveWebhook({ ...(body || {}), id: Number(params.id) }, user), 'Webhook no encontrado'); try { domainBus.emit('integracion.configurada', { integracion: 'un aviso de Slack', user: user ? { id: user.id, nombre: user.nombre } : undefined }); } catch { /* secundario */ } return r; })
  .del('/api/slack/webhooks/:id', ({ params, user }) => { exigirConfig(user); return { deleted: svc.deleteWebhook(Number(params.id), user) }; })
  .post('/api/slack/webhooks/:id/probar', ({ params, user }) => { exigirConfig(user); return orNotFound(svc.probarWebhook(Number(params.id), user), 'Webhook no encontrado'); }, { status: 200 })
  .get('/api/slack/reglas', ({ query, user }) => { exigirConfig(user); return svc.listReglas({ evento: query.get('evento') || null }); })
  .post('/api/slack/reglas', ({ body, user }) => { exigirConfig(user); return svc.saveRegla(body || {}, user); }, { status: 201 })
  .put('/api/slack/reglas/:id', ({ params, body, user }) => { exigirConfig(user); return orNotFound(svc.saveRegla({ ...(body || {}), id: Number(params.id) }, user), 'Regla no encontrada'); })
  .del('/api/slack/reglas/:id', ({ params, user }) => { exigirConfig(user); return { deleted: svc.deleteRegla(Number(params.id), user) }; })
  .get('/api/sistema/worker-status', ({ user }) => {
    exigirConfig(user);
    return { ...defaultDispatchWorkerService.getStatus(), consultas_db: obtenerStatsDb() };
  })
  .get('/api/notificaciones-salientes', ({ query, user }) => {
    exigirConfig(user);
    return svc.listNotificaciones({
      estado: query.get('estado') || null,
      evento: query.get('evento') || null,
      limit: query.get('limit') ? Number(query.get('limit')) : 100,
    });
  });

export const handleSlackRoutes = router.handler();

/**
 * Endpoint público de comandos Slack (§16 Fase 2): verifica la firma
 * `x-slack-signature` (HMAC + anti-replay 5 min) en el cuerpo crudo y
 * responde Block Kit efímero de solo lectura. Se monta antes del gate de
 * sesión, igual que el webhook de WhatsApp.
 */
export async function handlePublicSlackCommandRoutes(req, res, pathname) {
  if (pathname !== '/api/slack/comandos' || req.method !== 'POST') return false;
  const { parseBinaryBody } = await import('../../../routes/http.js');
  const { runWithEmpresa } = await import('../../../core/empresaContext.js');
  const responder = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  try {
    const rawBody = await parseBinaryBody(req);
    const rawTexto = rawBody.toString('utf8');
    const timestamp = req.headers?.['x-slack-request-timestamp'] || req.headers?.['X-Slack-Request-Timestamp'] || '';
    const signature = req.headers?.['x-slack-signature'] || req.headers?.['X-Slack-Signature'] || '';
    const validos = svc.webhooksQueVerifican(rawTexto, timestamp, signature);
    if (!validos.length) {
      responder(401, { error: 'Firma de Slack inválida o no configurada' });
      return true;
    }
    let texto = '';
    try {
      const campos = Object.fromEntries(new URLSearchParams(rawTexto));
      texto = String(campos.text || '');
      if (!texto && campos.payload) {
        const payload = JSON.parse(campos.payload);
        texto = String(payload?.text || payload?.command || '');
      }
    } catch { /* se intenta como JSON abajo */ }
    if (!texto) {
      try { texto = String(JSON.parse(rawTexto || '{}')?.text || ''); } catch { texto = ''; }
    }
    const empresaId = Number(validos[0].empresa_id) || 1;
    const respuesta = runWithEmpresa(empresaId, () => svc.ejecutarComando(texto));
    responder(200, respuesta);
  } catch (err) {
    responder(500, { error: 'Error procesando el comando de Slack' });
  }
  return true;
}
