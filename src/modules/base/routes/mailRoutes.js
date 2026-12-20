import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultMailService } from '../services/mailService.js';
import { getMailBindingsService } from '../services/mailBindingsService.js';

const svc = defaultMailService;
const bindingsSvc = getMailBindingsService();

const router = createRouter()
  // Plantillas
  .get('/api/mail/plantillas', ({ query }) => svc.listPlantillas({ soloActivas: query.get('activas') === '1' }))
  .post('/api/mail/plantillas', ({ body, user }) => svc.createPlantilla(body || {}, user), { status: 201 })
  .get('/api/mail/plantillas/:id', ({ params }) => orNotFound(svc.getPlantilla(Number(params.id)), 'Plantilla no encontrada'))
  .put('/api/mail/plantillas/:id', ({ params, body, user }) => { orNotFound(svc.updatePlantilla(Number(params.id), body || {}, user), 'Plantilla no encontrada'); return { ok: true }; })
  .del('/api/mail/plantillas/:id', ({ params }) => { orNotFound(svc.deletePlantilla(Number(params.id)), 'Plantilla no encontrada'); return { ok: true }; })
  .post('/api/mail/plantillas/:id/preview', ({ params, body, user }) => orNotFound(
    svc.previewPlantilla(Number(params.id), { contacto_id: body?.contacto_id || null, variables: body?.variables || {}, user }),
    'Plantilla no encontrada',
  ), { status: 200 })

  // Envíos automáticos por evento (bindings plantilla↔evento)
  .get('/api/mail/bindings', ({ query }) => bindingsSvc.listBindings({ evento: query.get('evento') || null, soloActivos: query.get('activos') === '1' }))
  .post('/api/mail/bindings', ({ body, user }) => bindingsSvc.createBinding(body || {}, user), { status: 201 })
  .put('/api/mail/bindings/:id', ({ params, body, user }) => { orNotFound(bindingsSvc.updateBinding(Number(params.id), body || {}, user), 'Envío automático no encontrado'); return { ok: true }; })
  .del('/api/mail/bindings/:id', ({ params, user }) => { orNotFound(bindingsSvc.bindingRepo.findById(Number(params.id)), 'Envío automático no encontrado'); return { deleted: bindingsSvc.deleteBinding(Number(params.id), user) }; })

  // Firmas
  .get('/api/mail/firmas', ({ query }) => svc.listFirmas({ soloActivas: query.get('activas') === '1' }))
  .post('/api/mail/firmas', ({ body, user }) => svc.createFirma(body || {}, user), { status: 201 })
  .get('/api/mail/firmas/:id', ({ params }) => orNotFound(svc.getFirma(Number(params.id)), 'Firma no encontrada'))
  .put('/api/mail/firmas/:id', ({ params, body, user }) => { orNotFound(svc.updateFirma(Number(params.id), body || {}, user), 'Firma no encontrada'); return { ok: true }; })
  .del('/api/mail/firmas/:id', ({ params }) => { orNotFound(svc.deleteFirma(Number(params.id)), 'Firma no encontrada'); return { ok: true }; })

  // Envío y registro
  .post('/api/mail/borradores', ({ body, user }) => svc.guardarBorrador(body || {}, user), { status: 201 })
  .put('/api/mail/borradores/:id', ({ params, body, user }) => orNotFound(svc.actualizarBorrador(Number(params.id), body || {}, user), 'Borrador no encontrado'))
  .post('/api/mail/borradores/:id/enviar', ({ params, user }) => svc.enviarBorrador(Number(params.id), user), { status: 200 })
  .del('/api/mail/envios/:id', ({ params }) => { orNotFound(svc.eliminarEnvio(Number(params.id)), 'Envío no encontrado'); return { ok: true }; })
  .post('/api/mail/enviar', ({ body, user }) => svc.enviarMail(body || {}, user), { status: 200 })
  .post('/api/mail/envios/:id/reintentar', ({ params, user }) => orNotFound(svc.reintentarEnvio(Number(params.id), user), 'Envío no encontrado'), { status: 200 })
  .get('/api/mail/envios', ({ query }) => svc.listEnvios({
    contacto_id: query.get('contacto_id') ? Number(query.get('contacto_id')) : null,
    plantilla_id: query.get('plantilla_id') ? Number(query.get('plantilla_id')) : null,
    estado: query.get('estado') || '',
    q: query.get('q') || '',
  }))
  .get('/api/mail/envios/:id', ({ params }) => orNotFound(svc.getEnvio(Number(params.id)), 'Envío no encontrado'));

export const handleMailRoutes = router.handler();
