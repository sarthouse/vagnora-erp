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
  .post('/api/eop/declaraciones', ({ body, user }) => eop.registrarDeclaracion({
    contactoId: user?.contacto_id || null,
    etapaId: Number(body?.orden_etapa_id || 0),
    b: body || {},
    user,
  }), { status: 201 });

export const handleEopRoutes = eopRouter.handler();
