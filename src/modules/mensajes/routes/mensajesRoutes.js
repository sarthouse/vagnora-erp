import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultMensajesInternosService } from '../services/mensajesInternosService.js';

const svc = defaultMensajesInternosService;

const router = createRouter()
  .get('/api/mensajes', ({ query, user }) => svc.listMensajes(user, { bandeja: query.get('bandeja') || 'recibidos' }))
  .get('/api/mensajes/no-leidos/count', ({ user }) => svc.contarNoLeidos(user))
  .post('/api/mensajes', ({ body, user }) => ({ id: svc.enviarMensaje(user, body || {}).id }), { status: 201 })
  .post('/api/mensajes/:id/leer', ({ params, user }) => orNotFound(svc.leerMensaje(user, Number(params.id)), 'Mensaje no encontrado'), { status: 200 });

export const handleMensajesRoutes = router.handler();
