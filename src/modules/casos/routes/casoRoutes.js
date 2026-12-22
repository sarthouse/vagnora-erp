import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultCasoService } from '../services/casoService.js';

const router = createRouter()
  .get('/api/casos', ({ query }) => defaultCasoService.listCasos({
    tipo: query.get('tipo') || undefined,
    estado: query.get('estado') || undefined,
    prioridad: query.get('prioridad') || undefined,
    contacto_id: query.get('contacto_id') || undefined,
  }))
  .post('/api/casos', ({ body, user }) => ({ id: defaultCasoService.createCaso(body || {}, user).id }), { status: 201 })
  .get('/api/casos/:id', ({ params }) => orNotFound(defaultCasoService.getCaso(Number(params.id)), 'Caso no encontrado'))
  .put('/api/casos/:id', ({ params, body, user }) => orNotFound(defaultCasoService.updateCaso(Number(params.id), body || {}, user), 'Caso no encontrado'))
  .post('/api/casos/:id/estado', ({ params, body, user }) => orNotFound(
    defaultCasoService.cambiarEstado(Number(params.id), body?.estado || '', { resolucion: body?.resolucion ?? null }, user),
    'Caso no encontrado',
  ), { status: 200 })
  .post('/api/casos/:id/generar-cambio', async ({ params, body, user }) => orNotFound(await defaultCasoService.generarCambioCaso(Number(params.id), body || {}, user), 'Caso no encontrado'), { status: 200 })
  .post('/api/casos/:id/resolver-qc', ({ params, body, user }) => orNotFound(defaultCasoService.resolverQcHoldCaso(Number(params.id), body || {}, user), 'Caso no encontrado'), { status: 200 })
  .del('/api/casos/:id', ({ params }) => { orNotFound(defaultCasoService.deleteCaso(Number(params.id)) ? true : null, 'Caso no encontrado'); return { ok: true }; });

export const handleCasoRoutes = router.handler();
