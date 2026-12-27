import fs from 'node:fs';
import { createRouter, json, orNotFound, sendPdf } from '../../../routes/http.js';
import { getCurrentDbName } from '../../../db.js';
import { defaultPortalService } from '../services/portalService.js';
import * as authSvc from '../services/authService.js';
import { getClientIp, checkRateLimit } from '../../../middlewares/security.js';

/** Rate-limit por IP del portal público: devuelve true si ya respondió 429. */
function limitarPortalPublico(req, res, scope, max, windowMs) {
  const rl = checkRateLimit(req, scope, { max, windowMs });
  if (rl.allowed) return false;
  res.setHeader('Retry-After', String(rl.retryAfterSec));
  json(res, 429, { error: `Demasiadas solicitudes. Probá en ${rl.retryAfterSec}s.` });
  return true;
}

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

export const portalAuthRouter = createRouter()
  .get('/api/portal-auth/resumen', ({ user }) => defaultPortalService.resumenContactoAutenticado(user))
  .get('/api/portal-auth/mi-contacto', ({ user }) => defaultPortalService.getMiContacto(user))
  .put('/api/portal-auth/mi-contacto', ({ body, user }) => defaultPortalService.actualizarMiContacto(user, body || {}))
  .get('/api/portal-auth/mis-proyectos', ({ user }) => defaultPortalService.listMisProyectos(user))
  .get('/api/portal-auth/mis-tareas', ({ user }) => defaultPortalService.listMisTareas(user))
  .get('/api/portal-auth/mi-legajo', ({ user }) => defaultPortalService.getMiLegajo(user))
  .get('/api/portal-auth/mis-liquidaciones', ({ user }) => defaultPortalService.listMisLiquidaciones(user))
  .get('/api/portal-auth/mis-licencias', ({ user }) => defaultPortalService.listMisLicencias(user))
  .get('/api/portal-auth/mis-anticipos', ({ user }) => defaultPortalService.listMisAnticipos(user))
  .get('/api/portal-auth/mis-casos', ({ user }) => defaultPortalService.listMisCasos(user))
  .post('/api/portal-auth/mis-casos', ({ body, user }) => defaultPortalService.crearMiCaso(user, body || {}), { status: 201 })
  .post('/api/portal-auth/mis-casos/:id/comentarios', ({ params, body, user }) => defaultPortalService.comentarMiCaso(user, Number(params.id), body || {}), { status: 201 })
  .post('/api/portal-auth/solicitar-licencia', ({ body, user }) => defaultPortalService.solicitarLicencia(user, body || {}), { status: 201 })
  .get('/api/portal-auth/mis-expedientes', ({ user }) => defaultPortalService.listMisExpedientes(user))
  .get('/api/portal-auth/mis-archivos', ({ user }) => defaultPortalService.listMisArchivos(user))
  .get('/api/portal-auth/archivos/:id/download', async ({ params, user, res }) => {
    const adj = await defaultPortalService.descargarArchivoAutenticado(user, Number(params.id));
    if (!fs.existsSync(adj.fullPath)) return orNotFound(null, 'Archivo no encontrado');
    const safeInline = /^(image\/(png|jpeg|jpg|webp|gif)|application\/pdf|text\/plain)$/i.test(adj.mime_type || '');
    res.writeHead(200, {
      'Content-Type': safeInline ? adj.mime_type : 'application/octet-stream',
      'Content-Disposition': `${safeInline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(adj.nombre_original)}"`,
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(adj.fullPath).pipe(res);
  })
  .get('/api/portal-auth/mi-cuenta-corriente', ({ user }) => defaultPortalService.miCuentaCorriente(user))
  .get('/api/portal-auth/pdf/cuenta-corriente', async ({ user, res }) => {
    const { buffer, filename } = await defaultPortalService.generarPdfCuentaCorriente(user);
    return sendPdf(res, buffer, filename);
  })
  .get('/api/portal-auth/pdf/:tipo/:docId', async ({ params, user, res }) => {
    const { buffer, filename } = await defaultPortalService.generarPdfAutenticado(user, params.tipo, params.docId);
    return sendPdf(res, buffer, filename);
  })
  .get('/api/portal-auth/mis-tareas/:id', ({ params, user }) => defaultPortalService.getMiTarea(user, Number(params.id)))
  .post('/api/portal-auth/mis-tareas', ({ body, user }) => defaultPortalService.crearMiTarea(user, body || {}), { status: 201 })
  .get('/api/portal-auth/mis-pedidos', ({ user }) => defaultPortalService.listMisPedidos(user))
  .post('/api/portal-auth/mis-pedidos', ({ body, user }) => defaultPortalService.crearMiPedido(user, body || {}), { status: 201 })
  .get('/api/portal-auth/mis-remitos', ({ user }) => defaultPortalService.listMisRemitos(user))
  .get('/api/portal/pedidos', ({ user }) => defaultPortalService.listMisPedidos(user))
  .post('/api/portal/pedidos', ({ body, user }) => defaultPortalService.crearMiPedido(user, body || {}), { status: 201 })
  .get('/api/portal/remitos', ({ user }) => defaultPortalService.listMisRemitos(user))
  .get('/api/portal-auth/mis-presupuestos', ({ user }) => defaultPortalService.listMisPresupuestos(user))
  .post('/api/portal-auth/mis-presupuestos', ({ body, user }) => defaultPortalService.solicitarPresupuestoDesdePortal(user, body || {}), { status: 201 })
  .get('/api/portal/presupuestos', ({ user }) => defaultPortalService.listMisPresupuestos(user))
  .post('/api/portal/presupuestos', ({ body, user }) => defaultPortalService.solicitarPresupuestoDesdePortal(user, body || {}), { status: 201 })
  .post('/api/portal-auth/fichajes', ({ body, user }) => defaultPortalService.ficharSelf(user, body || {}), { status: 201 })
  .get('/api/portal-auth/fichajes', ({ query, user }) => defaultPortalService.listMisFichajes(user, { desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined }))
  .post('/api/portal/fichajes', ({ body, user }) => defaultPortalService.ficharSelf(user, body || {}), { status: 201 })
  .get('/api/portal/fichajes', ({ query, user }) => defaultPortalService.listMisFichajes(user, { desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined }))
  .put('/api/portal-auth/mis-tareas/:id', ({ params, body, user }) => defaultPortalService.actualizarMiTarea(user, Number(params.id), body || {}))
  .post('/api/portal-auth/mis-archivos', ({ body, user }) => defaultPortalService.subirMiArchivo(user, body || {}), { status: 201, maxBytes: 150e6 })
  .put('/api/portal-auth/mis-archivos/:id', ({ params, body, user }) => defaultPortalService.renombrarMiArchivo(user, Number(params.id), body || {}))
  .del('/api/portal-auth/mis-archivos/:id', ({ params, user }) => { defaultPortalService.eliminarMiArchivo(user, Number(params.id)); return { ok: true }; });

export const handlePortalAuthRoutes = portalAuthRouter.handler();

export const handlePortalRoutes = portalRouter.handler();

export const portalPublicRouter = createRouter()
  .get('/api/portal/public/:token', ({ params, req, res }) => {
    if (limitarPortalPublico(req, res, 'portal-public-lectura', 60, 60 * 1000)) return;
    return defaultPortalService.getPublico(params.token, { dbName: getCurrentDbName() });
  })
  .post('/api/portal/public/:token/aviso', ({ params, body, req, res }) => {
    if (limitarPortalPublico(req, res, 'portal-public-escritura', 20, 10 * 60 * 1000)) return;
    return defaultPortalService.avisarTaller(params.token, body || {}, {
      ip: getClientIp(req),
    });
  }, { status: 200 })
  .post('/api/portal/public/:token/decision', ({ params, body, req, res }) => {
    if (limitarPortalPublico(req, res, 'portal-public-escritura', 20, 10 * 60 * 1000)) return;
    return defaultPortalService.decidir(params.token, body || {}, {
      ip: getClientIp(req),
      user_agent: String(req.headers['user-agent'] || '').slice(0, 240),
    });
  }, { status: 200 })
  .get('/api/portal/public/:token/pdf/:tipo/:docId', async ({ params, req, res }) => {
    if (limitarPortalPublico(req, res, 'portal-public-lectura', 60, 60 * 1000)) return;
    const { buffer, filename } = await defaultPortalService.generarPdfDocumentoPorToken(params.token, params.tipo, params.docId);
    return sendPdf(res, buffer, filename);
  })
  .get('/api/portal/public/:token/descargar', async ({ params, req, res }) => {
    if (limitarPortalPublico(req, res, 'portal-public-lectura', 60, 60 * 1000)) return;
    const { adjunto } = await defaultPortalService.resolverDescargaAdjunto(params.token);
    const fs = await import('node:fs');
    if (!adjunto.fullPath || !fs.existsSync(adjunto.fullPath)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Archivo no encontrado' }));
      return;
    }
    const safeInline = /^(image\/(png|jpeg|jpg|webp|gif)|application\/pdf|text\/plain)$/i.test(adjunto.mime_type || '');
    res.writeHead(200, {
      'Content-Type': safeInline ? adjunto.mime_type : 'application/octet-stream',
      'Content-Disposition': `${safeInline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(adjunto.nombre_original || 'archivo')}"`,
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(adjunto.fullPath).pipe(res);
  })
  .get('/api/portal/public/:token/pdf', async ({ params, req, res }) => {
    if (limitarPortalPublico(req, res, 'portal-public-lectura', 60, 60 * 1000)) return;
    const { buffer, filename } = await defaultPortalService.generarPdfPorToken(params.token);
    return sendPdf(res, buffer, filename);
  });

export const handlePublicPortalRoutes = portalPublicRouter.handler();
