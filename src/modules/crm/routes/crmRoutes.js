import { createRouter, orNotFound } from '../../../routes/http.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import { defaultCrmPipelineService } from '../services/crmPipelineService.js';
import { defaultCrmComunicacionesService } from '../services/crmComunicacionesService.js';
import { defaultCrmAnalyticsService } from '../services/crmAnalyticsService.js';
import { defaultCrmConversacionesService } from '../services/crmConversacionesService.js';
import { defaultComisionService } from '../../ventas/services/comisionService.js';

const pipe = defaultCrmPipelineService;
const comm = defaultCrmComunicacionesService;
const ana = defaultCrmAnalyticsService;
const com = defaultComisionService;
const conv = defaultCrmConversacionesService;
const numOrNull = (v) => (v ? Number(v) : null);

const router = createRouter();

router.get('/api/crm/etapas', ({ query }) => pipe.listEtapas({ incluir_inactivas: query.get('incluir_inactivas') === '1' }));
router.post('/api/crm/etapas', ({ body, user }) => pipe.createEtapa(body || {}, user), { status: 201 });
router.post('/api/crm/etapas/reordenar', ({ body, user }) => pipe.reordenarEtapas(body?.etapas || body?.items || [], user), { status: 200 });
router.put('/api/crm/etapas/:id', ({ params, body, user }) => orNotFound(pipe.updateEtapa(Number(params.id), body || {}, user), 'Etapa no encontrada'));

router.get('/api/crm/oportunidades', ({ query }) => pipe.listOportunidades({
  etapa: query.get('etapa') || null,
  contacto_id: numOrNull(query.get('contacto_id')),
  motivo_perdida: query.get('motivo_perdida') || null,
}));
router.post('/api/crm/oportunidades', ({ body, user }) => pipe.createOportunidad(body, user));
router.get('/api/crm/oportunidades/:id', ({ params }) => orNotFound(pipe.getOportunidadById(Number(params.id)), 'Oportunidad no encontrada'));
router.put('/api/crm/oportunidades/:id', ({ params, body, user }) => orNotFound(pipe.updateOportunidad(Number(params.id), body, user), 'Oportunidad no encontrada'));
router.del('/api/crm/oportunidades/:id', ({ params }) => ({ deleted: orNotFound(pipe.deleteOportunidad(Number(params.id)), 'Oportunidad no encontrada') }));
router.post('/api/crm/oportunidades/:id/etapa', ({ params, body, user }) => pipe.moverEtapa(Number(params.id), body, user), { status: 200 });
router.post('/api/crm/oportunidades/:id/convertir-presupuesto', ({ params, body, user }) => pipe.convertirAPresupuesto(Number(params.id), body, user));

router.get('/api/crm/interacciones', ({ query }) => pipe.listInteracciones({
  contacto_id: numOrNull(query.get('contacto_id')),
  oportunidad_id: numOrNull(query.get('oportunidad_id')),
}));
router.post('/api/crm/interacciones', ({ body, user }) => pipe.createInteraccion(body, user));

router.get('/api/crm/lista-espera', ({ query }) => pipe.listListaEspera({
  producto_id: numOrNull(query.get('producto_id')),
  soloPendientes: query.get('pendientes') === '1',
}));
router.get('/api/crm/contactos/:id/timeline', ({ params }) => pipe.getContactoTimeline(Number(params.id)));

router.get('/api/crm/canales', () => comm.listCanalesConfig());
router.put('/api/crm/canales', ({ req, res, body, user }) => {
  if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'guardar credenciales de canales CRM' })) return;
  return comm.saveCanalConfig(body, user);
});

router.get('/api/crm/outbox', ({ query }) => comm.listOutbox({
  estado: query.get('estado') || null,
  canal: query.get('canal') || null,
  limit: query.get('limit') ? Number(query.get('limit')) : 50,
}));
router.post('/api/crm/outbox/encolar', ({ body, user }) => comm.encolarMensaje(body, user));
router.post('/api/crm/outbox/despachar', ({ body, user }) => comm.despacharPendientes({ limit: body.limit || 20 }, user), { status: 200 });
router.post('/api/crm/outbox/:id/reintentar', ({ params, user }) => comm.reintentarOutbox(Number(params.id), user), { status: 200 });

router.get('/api/crm/conversaciones', ({ query }) => conv.listarConversaciones({
  canal: query.get('canal') || null,
  estado: query.get('estado') || null,
  sin_responder: query.get('sin_responder') === '1' ? 1 : 0,
  contacto_id: numOrNull(query.get('contacto_id')),
  q: query.get('q') || query.get('search') || '',
}));
router.get('/api/crm/conversaciones/:id/mensajes', ({ params }) => orNotFound(conv.listarMensajes(Number(params.id)), 'Conversación no encontrada'));
router.post('/api/crm/conversaciones/:id/responder', ({ params, body, user }) => comm.responderConversacion(Number(params.id), body?.cuerpo, user), { status: 200 });
router.get('/api/crm/analytics/frt', ({ query }) => conv.metricasFrt({
  desde: query.get('desde') || null,
  hasta: query.get('hasta') || null,
  canal: query.get('canal') || null,
  sla_minutos: query.get('sla_minutos') ? Number(query.get('sla_minutos')) : 60,
}));
router.get('/api/crm/analytics', ({ query }) => ana.getAnalyticsSummary({ desde: query.get('desde') || null, hasta: query.get('hasta') || null }));
router.post('/api/crm/analytics/reactivacion', ({ body, user }) => ana.encolarCampanaReactivacion(body, user), { status: 200 });
router.post('/api/crm/vincular-contacto', ({ body, user }) => com.vincularOCrearContacto(body, user), { status: 200 });

router.get('/api/crm/comisiones/planes', ({ query }) => com.listPlanes({ soloActivos: query.get('activos') === '1' }));
router.post('/api/crm/comisiones/planes', ({ body, user }) => com.savePlan(body, user));
router.get('/api/crm/comisiones/reglas', ({ query }) => com.listReglas(numOrNull(query.get('plan_id'))));
router.post('/api/crm/comisiones/reglas', ({ body, user }) => com.saveRegla(body, user));
router.del('/api/crm/comisiones/reglas/:id', ({ params }) => ({ ok: com.deleteRegla(Number(params.id)) }));
router.get('/api/crm/comisiones/movimientos', ({ query }) => com.listMovimientos({
  estado: query.get('estado') || null,
  vendedor_usuario_id: numOrNull(query.get('vendedor_usuario_id')),
  comisionista_contacto_id: numOrNull(query.get('comisionista_contacto_id')),
}));
router.post('/api/crm/comisiones/calcular/:id', ({ params, body, user }) => com.calcularComisionParaVenta(Number(params.id), body, user), { status: 200 });
router.post('/api/crm/comisiones/movimientos/:id/estado', ({ params, body, user }) => com.cambiarEstadoMovimiento(Number(params.id), body.estado, user), { status: 200 });
router.post('/api/crm/comisiones/liquidar', ({ body, user }) => com.liquidarComisiones(body, user), { status: 200 });

export const handleCrmRoutes = router.handler();
