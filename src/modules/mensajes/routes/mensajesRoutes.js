import fs from 'node:fs';
import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultMensajesInternosService } from '../services/mensajesInternosService.js';

const svc = defaultMensajesInternosService;

const router = createRouter()
  .get('/api/mensajes', ({ query, user }) => svc.listMensajes(user, { bandeja: query.get('bandeja') || 'recibidos' }))
  .get('/api/mensajes/no-leidos/count', ({ user }) => svc.contarNoLeidos(user))
  .get('/api/mensajes/conversaciones', ({ user }) => svc.listarConversaciones(user))
  .get('/api/mensajes/hilos/:usuarioId', ({ params, query, user }) => orNotFound(svc.listarHiloDM(user, Number(params.usuarioId), { antesId: Number(query.get('antes_id') || 0), limite: Number(query.get('limite') || 100) }), 'Conversación no encontrada'))
  .post('/api/mensajes/canales', ({ body, user }) => svc.crearCanal(user, body || {}), { status: 201 })
  .get('/api/mensajes/canales/:id/mensajes', ({ params, query, user }) => orNotFound(svc.listarMensajesCanal(user, Number(params.id), { antesId: Number(query.get('antes_id') || 0), limite: Number(query.get('limite') || 100) }), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/mensajes', ({ params, body, user }) => orNotFound(svc.enviarCanal(user, Number(params.id), body || {}), 'Canal no encontrado'), { status: 201 })
  .get('/api/mensajes/canales/:id/miembros', ({ params, user }) => orNotFound(svc.listarMiembrosCanal(user, Number(params.id)), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/miembros', ({ params, body, user }) => orNotFound(svc.agregarMiembroCanal(user, Number(params.id), Number(body?.usuario_id || 0)), 'Canal no encontrado'))
  .del('/api/mensajes/canales/:id/miembros/:usuarioId', ({ params, user }) => orNotFound(svc.quitarMiembroCanal(user, Number(params.id), Number(params.usuarioId)), 'Canal no encontrado'))
  .post('/api/mensajes/presencia', ({ body, user }) => svc.registrarPresencia(user, body || {}))
  .get('/api/mensajes/preferencias', ({ user }) => svc.obtenerPreferencias(user))
  .put('/api/mensajes/preferencias', ({ body, user }) => svc.guardarPreferencias(user, body || {}))
  .post('/api/mensajes/llamadas/senal', ({ body, user }) => svc.senalarLlamada(user, body || {}))
  .post('/api/mensajes/adjuntos', ({ body, user }) => { svc._validarParticipante(user); return svc.guardarAdjuntoArchivo(body || {}); }, { status: 201 })
  .get('/api/mensajes/preview-link', ({ query, user }) => { svc._validarParticipante(user); return svc.obtenerPreviewLink(query.get('url') || ''); })
  .get('/api/mensajes/entidad/:tipo/:id', ({ params, query, user }) => orNotFound(svc.listarMensajesEntidad(user, params.tipo, Number(params.id), { antesId: Number(query.get('antes_id') || 0), limite: Number(query.get('limite') || 100) }), 'Registro no encontrado'))
  .post('/api/mensajes/entidad/:tipo/:id', ({ params, body, user }) => svc.enviarMensajeEntidad(user, params.tipo, Number(params.id), body || {}), { status: 201 })
  .put('/api/mensajes/:id', ({ params, body, user }) => orNotFound(svc.editarMensaje(user, Number(params.id), body || {}), 'Mensaje no encontrado'))
  .get('/api/mensajes/recordatorios', ({ user }) => ({ recordatorios: svc.listarRecordatorios(user) }))
  .post('/api/mensajes/recordatorios', ({ body, user }) => svc.crearRecordatorio(user, body || {}), { status: 201 })
  .post('/api/mensajes/recordatorios/:id/hecho', ({ params, user }) => orNotFound(svc.completarRecordatorio(user, Number(params.id)), 'Recordatorio no encontrado'))
  .get('/api/mensajes/bandeja', ({ query, user }) => svc.listarNotificaciones(user, { soloNoLeidas: query.get('solo_no_leidas') === '1' }))
  .post('/api/mensajes/bandeja/leidas', ({ user }) => svc.marcarTodasLeidas(user))
  .post('/api/mensajes/bandeja/:id/leida', ({ params, user }) => orNotFound(svc.marcarNotificacionLeida(user, Number(params.id)), 'Notificación no encontrada'))
  .get('/api/mensajes/buscar', ({ query, user }) => svc.buscarMensajes(user, { q: query.get('q') || '', canalId: Number(query.get('canal_id') || 0), usuarioId: Number(query.get('usuario_id') || 0), desde: query.get('desde') || '', hasta: query.get('hasta') || '', limite: Number(query.get('limite') || 50) }))
  .get('/api/mensajes/fijados', ({ query, user }) => orNotFound(svc.listarFijados(user, { canalId: Number(query.get('canal_id') || 0), usuarioId: Number(query.get('usuario_id') || 0), entidadTipo: query.get('entidad_tipo') || '', entidadId: Number(query.get('entidad_id') || 0) }), 'Contexto no encontrado'))
  .post('/api/mensajes/:id/fijar', ({ params, user }) => orNotFound(svc.fijarMensaje(user, Number(params.id)), 'Mensaje no encontrado'))
  .post('/api/mensajes/:id/desfijar', ({ params, user }) => svc.desfijarMensaje(user, Number(params.id)))
  .post('/api/mensajes/:id/reacciones', ({ params, body, user }) => orNotFound(svc.alternarReaccion(user, Number(params.id), body?.emoji || ''), 'Mensaje no encontrado'))
  .get('/api/mensajes/:id/historial', ({ params, user }) => orNotFound(svc.historialEdiciones(user, Number(params.id)), 'Mensaje no encontrado'))
  .del('/api/mensajes/:id', ({ params, user }) => orNotFound(svc.eliminarMensaje(user, Number(params.id)), 'Mensaje no encontrado'))
  .post('/api/mensajes/escribiendo', ({ body, user }) => svc.registrarEscribiendo(user, body || {}))
  .get('/api/mensajes/eventos', ({ req, res, user }) => { svc.suscribirEventos(user, req, res); })
  .get('/api/mensajes/adjuntos/:nombre', ({ params, res, user }) => {
    const adjunto = svc.obtenerAdjunto(user, params.nombre);
    if (!adjunto) return null;
    const ext = adjunto.ruta.split('.').pop().toLowerCase();
    const tipos = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', zip: 'application/zip' };
    res.writeHead(200, {
      'Content-Type': tipos[ext] || 'application/octet-stream',
      'Content-Disposition': `inline; filename="${adjunto.nombre.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
    });
    res.end(fs.readFileSync(adjunto.ruta));
  })
  .post('/api/mensajes', ({ body, user }) => ({ id: svc.enviarMensaje(user, body || {}).id }), { status: 201 })
  .post('/api/mensajes/:id/leer', ({ params, user }) => orNotFound(svc.leerMensaje(user, Number(params.id)), 'Mensaje no encontrado'), { status: 200 });

export const handleMensajesRoutes = router.handler();
