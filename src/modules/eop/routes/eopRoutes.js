import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultEopService } from '../services/eopService.js';

const eop = defaultEopService;

export const eopRouter = createRouter()
  .get('/api/eop/hitos', ({ query }) => eop.listHitos({
    orden_id: query.get('orden_id') || undefined,
    taller_id: query.get('taller_id') || undefined,
    estado: query.get('estado') || undefined,
  }))
  .post('/api/eop/ordenes/:id/hitos/generar', ({ params, body, user }) => eop.generarHitosDesdeOrden(Number(params.id), body || {}, user), { status: 201 })
  .post('/api/eop/hitos/:id/depositar', ({ params, user }) => orNotFound(eop.depositarHito(Number(params.id), user), 'Hito no encontrado'), { status: 200 })
  .post('/api/eop/hitos/:id/liberar', async ({ params, body, user }) => orNotFound(await eop.liberarHito(Number(params.id), body || {}, user), 'Hito no encontrado'), { status: 200 })
  .post('/api/eop/timelocks/procesar', () => eop.procesarTimelocks(), { status: 200 })
  .get('/api/eop/declaraciones', ({ query, user }) => eop.listDeclaraciones({
    contacto_id: query.get('contacto_id') || (user?.contacto_id ? String(user.contacto_id) : undefined),
    orden_id: query.get('orden_id') || undefined,
  }))
  .get('/api/eop/talleres-diligencia', () => eop.listDiligencias())
  .post('/api/eop/talleres/:contactoId/diligencia/asegurar', ({ params, user }) => eop.asegurarDiligencia(Number(params.contactoId), user), { status: 201 })
  .get('/api/eop/talleres/:contactoId/diligencia', ({ params }) => eop.getDiligencia(Number(params.contactoId)))
  .put('/api/eop/diligencias/items/:itemId', ({ params, body, user }) => orNotFound(eop.actualizarItemDiligencia(Number(params.itemId), body || {}, user), 'Ítem de diligencia no encontrado'))
  .get('/api/eop/comunicaciones', ({ query, user }) => eop.listComunicaciones({
    contacto_id: query.get('contacto_id') || (user?.contacto_id ? String(user.contacto_id) : undefined),
    estado: query.get('estado') || undefined,
  }))
  .post('/api/eop/comunicaciones', async ({ body, user }) => eop.crearComunicacion(body || {}, user), { status: 201 })
  .post('/api/eop/comunicaciones/:id/acusar', ({ params, user }) => orNotFound(
    eop.acusarComunicacion(Number(params.id), { contactoId: user?.contacto_id || null, user }),
    'Comunicación no encontrada',
  ), { status: 200 })
  .post('/api/eop/declaraciones', ({ body, user }) => eop.registrarDeclaracion({
    contactoId: user?.contacto_id || null,
    etapaId: Number(body?.orden_etapa_id || 0),
    b: body || {},
    user,
  }), { status: 201 });

eopRouter
  .get('/api/portal-auth/mis-comunicaciones', ({ user }) => (
    user?.contacto_id ? eop.listComunicaciones({ contacto_id: user.contacto_id }) : []
  ))
  .post('/api/portal-auth/comunicaciones/:id/acusar', ({ params, user }) => orNotFound(
    eop.acusarComunicacion(Number(params.id), { contactoId: user?.contacto_id || null, user }),
    'Comunicación no encontrada',
  ), { status: 200 })
  .get('/api/portal-auth/mi-diligencia', ({ user }) => (
    user?.contacto_id ? eop.getDiligencia(Number(user.contacto_id)) : null
  ));

export const handleEopRoutes = eopRouter.handler();
