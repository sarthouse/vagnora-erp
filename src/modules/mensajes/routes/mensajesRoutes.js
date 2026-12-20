import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultMensajesInternosService } from '../services/mensajesInternosService.js';

const svc = defaultMensajesInternosService;

const router = createRouter()
  .get('/api/mensajes', ({ query, user }) => svc.listMensajes(user, { bandeja: query.get('bandeja') || 'recibidos' }))
  .get('/api/mensajes/no-leidos/count', ({ user }) => svc.contarNoLeidos(user))
  .get('/api/mensajes/conversaciones', ({ user }) => svc.listarConversaciones(user))
  .get('/api/mensajes/hilos/:usuarioId', ({ params, user }) => orNotFound(svc.listarHiloDM(user, Number(params.usuarioId)), 'Conversación no encontrada'))
  .post('/api/mensajes/canales', ({ body, user }) => svc.crearCanal(user, body || {}), { status: 201 })
  .get('/api/mensajes/canales/:id/mensajes', ({ params, user }) => orNotFound(svc.listarMensajesCanal(user, Number(params.id)), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/mensajes', ({ params, body, user }) => orNotFound(svc.enviarCanal(user, Number(params.id), body || {}), 'Canal no encontrado'), { status: 201 })
  .post('/api/mensajes', ({ body, user }) => ({ id: svc.enviarMensaje(user, body || {}).id }), { status: 201 })
  .post('/api/mensajes/:id/leer', ({ params, user }) => orNotFound(svc.leerMensaje(user, Number(params.id)), 'Mensaje no encontrado'), { status: 200 });

export const handleMensajesRoutes = router.handler();
