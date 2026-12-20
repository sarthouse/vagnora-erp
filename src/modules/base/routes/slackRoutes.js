import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultSlackNotificacionesService } from '../services/slackNotificacionesService.js';
import { hasPermission } from '../services/authService.js';
import { defaultDispatchWorkerService } from '../services/dispatchWorkerService.js';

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
  .post('/api/slack/webhooks', ({ body, user }) => { exigirConfig(user); return svc.saveWebhook(body || {}, user); }, { status: 201 })
  .get('/api/slack/webhooks/:id', ({ params, user }) => { exigirConfig(user); return orNotFound(svc.getWebhook(Number(params.id)), 'Webhook no encontrado'); })
  .put('/api/slack/webhooks/:id', ({ params, body, user }) => { exigirConfig(user); return orNotFound(svc.saveWebhook({ ...(body || {}), id: Number(params.id) }, user), 'Webhook no encontrado'); })
  .del('/api/slack/webhooks/:id', ({ params, user }) => { exigirConfig(user); return { deleted: svc.deleteWebhook(Number(params.id), user) }; })
  .post('/api/slack/webhooks/:id/probar', ({ params, user }) => { exigirConfig(user); return orNotFound(svc.probarWebhook(Number(params.id), user), 'Webhook no encontrado'); }, { status: 200 })
  .get('/api/slack/reglas', ({ query, user }) => { exigirConfig(user); return svc.listReglas({ evento: query.get('evento') || null }); })
  .post('/api/slack/reglas', ({ body, user }) => { exigirConfig(user); return svc.saveRegla(body || {}, user); }, { status: 201 })
  .put('/api/slack/reglas/:id', ({ params, body, user }) => { exigirConfig(user); return orNotFound(svc.saveRegla({ ...(body || {}), id: Number(params.id) }, user), 'Regla no encontrada'); })
  .del('/api/slack/reglas/:id', ({ params, user }) => { exigirConfig(user); return { deleted: svc.deleteRegla(Number(params.id), user) }; })
  .get('/api/sistema/worker-status', ({ user }) => {
    exigirConfig(user);
    return defaultDispatchWorkerService.getStatus();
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
