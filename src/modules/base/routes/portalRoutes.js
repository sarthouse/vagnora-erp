import { createRouter, orNotFound, sendPdf } from '../../../routes/http.js';
import { defaultPortalService } from '../services/portalService.js';
import * as authSvc from '../services/authService.js';
import { getClientIp } from '../../../middlewares/security.js';

function assertPermisoEntidad(user, tipo) {
  const def = defaultPortalService.defEntidad(tipo);
  if (!def) {
    const err = new Error(`Tipo de documento no habilitado para el portal: ${tipo}`);
    err.status = 400;
    throw err;
  }
  if (!authSvc.hasPermission(user, def.perm) && !authSvc.hasPermission(user, 'sistema.config')) {
    const err = new Error(`Permiso denegado (${def.perm})`);
    err.status = 403;
    throw err;
  }
}

export const portalRouter = createRouter()
  .post('/api/portal/enlaces', ({ body, user }) => {
    assertPermisoEntidad(user, body?.entidad_tipo);
    return defaultPortalService.crearEnlace(body || {}, user);
  })
  .get('/api/portal/enlaces', ({ query, user }) => {
    const tipo = query.get('entidad_tipo') || '';
    if (tipo) assertPermisoEntidad(user, tipo);
    else if (!authSvc.hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultPortalService.listarEnlaces({
      entidad_tipo: tipo || null,
      entidad_id: query.get('entidad_id') || null,
    });
  })
  .post('/api/portal/enlaces/:id/revocar', ({ params, user }) => {
    const enlaces = defaultPortalService.listarEnlaces({});
    const row = enlaces.find(e => Number(e.id) === Number(params.id));
    if (!row) throw Object.assign(new Error('Enlace no encontrado'), { status: 404 });
    assertPermisoEntidad(user, row.entidad_tipo);
    defaultPortalService.revocarEnlace(row.id);
    return { ok: true };
  });

export const handlePortalRoutes = portalRouter.handler();

export const portalPublicRouter = createRouter()
  .get('/api/portal/public/:token', ({ params }) => defaultPortalService.getPublico(params.token))
  .post('/api/portal/public/:token/aviso', ({ params, body, req }) => defaultPortalService.avisarTaller(params.token, body || {}, {
    ip: getClientIp(req),
  }), { status: 200 })
  .post('/api/portal/public/:token/decision', ({ params, body, req }) => defaultPortalService.decidir(params.token, body || {}, {
    ip: getClientIp(req),
    user_agent: String(req.headers['user-agent'] || '').slice(0, 240),
  }), { status: 200 })
  .get('/api/portal/public/:token/pdf', async ({ params, res }) => {
    const { buffer, filename } = await defaultPortalService.generarPdfPorToken(params.token);
    return sendPdf(res, buffer, filename);
  });

export const handlePublicPortalRoutes = portalPublicRouter.handler();
