import fs from 'node:fs';
import { createRouter, orNotFound, json } from '../../../routes/http.js';
import { checkRateLimit, requirePasswordConfirmation } from '../../../middlewares/security.js';
import { defaultConversacionesService } from '../services/conversacionesService.js';
import { defaultPushService } from '../services/pushService.js';
import { defaultIaService } from '../services/iaService.js';

const svc = defaultConversacionesService;

const router = createRouter()
  .get('/api/mensajes', ({ query, user }) => svc.listMensajes(user, { bandeja: query.get('bandeja') || 'recibidos' }))
  .get('/api/mensajes/no-leidos/count', ({ user }) => svc.contarNoLeidos(user))
  .get('/api/mensajes/conversaciones', ({ user }) => svc.listarConversaciones(user))
  .post('/api/mensajes/archivadas', ({ body, user }) => svc.archivarConversacion(user, body || {}), { status: 201 })
  .del('/api/mensajes/archivadas/:tipo/:id', ({ params, user }) => svc.desarchivarConversacion(user, { tipo: params.tipo, id: Number(params.id) }))
  .get('/api/mensajes/hilos/:usuarioId', ({ params, query, user }) => orNotFound(svc.listarHiloDM(user, Number(params.usuarioId), { antesId: Number(query.get('antes_id') || 0), limite: Number(query.get('limite') || 100) }), 'Conversación no encontrada'))
  .post('/api/mensajes/canales', ({ body, user }) => svc.crearCanal(user, body || {}), { status: 201 })
  .put('/api/mensajes/canales/:id', ({ params, body, user }) => orNotFound(svc.editarCanal(user, Number(params.id), body || {}), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/salir', ({ params, user }) => orNotFound(svc.salirCanal(user, Number(params.id)), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/transferir', ({ params, body, user }) => orNotFound(svc.transferirCanal(user, Number(params.id), body || {}), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/encuesta', ({ params, body, user }) => orNotFound(svc.crearEncuesta(user, Number(params.id), body || {}), 'Canal no encontrado'), { status: 201 })
  .post('/api/mensajes/encuestas/:id/votar', ({ params, body, user }) => orNotFound(svc.votarEncuesta(user, Number(params.id), body || {}), 'Encuesta no encontrada'))
  .get('/api/mensajes/adjuntos-hilo', ({ query, user }) => orNotFound(svc.listarAdjuntosHilo(user, { tipo: query.get('tipo') || '', id: Number(query.get('id') || 0) }), 'Conversación no encontrada'))
  .get('/api/mensajes/papelera', ({ user }) => svc.listarPapelera(user))
  .get('/api/mensajes/stickers', ({ user }) => svc.listarStickers(user))
  .get('/api/mensajes/topicos', ({ user }) => svc.listarTopicos(user))
  .post('/api/mensajes/topicos', ({ body, user }) => svc.suscribirTopico(user, body || {}), { status: 201 })
  .del('/api/mensajes/topicos/:id', ({ params, user }) => orNotFound(svc.desuscribirTopico(user, Number(params.id)), 'Suscripción no encontrada'))
  .post('/api/mensajes/stickers', ({ body, user }) => svc.guardarSticker(user, body || {}), { status: 201 })
  .del('/api/mensajes/stickers/:id', ({ params, user }) => orNotFound(svc.borrarSticker(user, Number(params.id)), 'Sticker no encontrado'))
  .post('/api/mensajes/:id/restaurar', ({ params, user }) => orNotFound(svc.restaurarMensaje(user, Number(params.id)), 'Mensaje no encontrado'))
  .get('/api/mensajes/programados', ({ user }) => svc.listarProgramados(user))
  .post('/api/mensajes/programados', ({ body, user }) => svc.programarMensaje(user, body || {}), { status: 201 })
  .del('/api/mensajes/programados/:id', ({ params, user }) => orNotFound(svc.cancelarProgramado(user, Number(params.id)), 'Mensaje programado no encontrado'))
  .post('/api/mensajes/marcar-leido', ({ body, user }) => orNotFound(svc.marcarLeidos(user, body || {}), 'Conversación no encontrada'))
  .get('/api/mensajes/canales/:id/mensajes', ({ params, query, user }) => orNotFound(svc.listarMensajesCanal(user, Number(params.id), { antesId: Number(query.get('antes_id') || 0), limite: Number(query.get('limite') || 100) }), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/mensajes', ({ params, body, user }) => orNotFound(svc.enviarCanal(user, Number(params.id), body || {}), 'Canal no encontrado'), { status: 201 })
  .get('/api/mensajes/canales/:id/miembros', ({ params, user }) => orNotFound(svc.listarMiembrosCanal(user, Number(params.id)), 'Canal no encontrado'))
  .post('/api/mensajes/canales/:id/miembros', ({ params, body, user }) => orNotFound(svc.agregarMiembroCanal(user, Number(params.id), Number(body?.usuario_id || 0)), 'Canal no encontrado'))
  .del('/api/mensajes/canales/:id/miembros/:usuarioId', ({ params, user }) => orNotFound(svc.quitarMiembroCanal(user, Number(params.id), Number(params.usuarioId)), 'Canal no encontrado'))
  .post('/api/mensajes/presencia', ({ body, user }) => svc.registrarPresencia(user, body || {}))
  .get('/api/mensajes/preferencias', ({ user }) => svc.obtenerPreferencias(user))
  .get('/api/mensajes/push/vapid-public', ({ user }) => { svc._validarParticipante(user); return defaultPushService.vapidPublica(); })
  .post('/api/mensajes/push/suscribir', ({ body, user }) => defaultPushService.suscribir(user, body || {}), { status: 201 })
  .post('/api/mensajes/push/desuscribir', ({ body, user }) => defaultPushService.desuscribir(user, body?.endpoint || ''))
  .put('/api/mensajes/preferencias', ({ body, user }) => svc.guardarPreferencias(user, body || {}))
  .get('/api/mensajes/ia/config', ({ user }) => defaultIaService.obtenerConfig(user))
  .put('/api/mensajes/ia/config', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'guardar la configuración de IA del bot' })) return;
    return defaultIaService.guardarConfig(user, body || {});
  })
  .post('/api/mensajes/ia/resumir-hilo', async ({ body, user }) => orNotFound(await svc.resumirHiloIa(user, body || {}), 'Conversación no encontrada'), { status: 200 })
  .post('/api/mensajes/ia/sugerir-respuesta', async ({ body, user }) => orNotFound(await svc.sugerirRespuestaIa(user, body || {}), 'Conversación no encontrada'), { status: 200 })
  .get('/api/mensajes/llamadas/ice', ({ user }) => { svc._validarParticipante(user); return svc.getIceServers(); })
  .post('/api/mensajes/llamadas/senal', ({ body, user }) => svc.senalarLlamada(user, body || {}))
  .post('/api/mensajes/llamadas/grupo/unirse', ({ body, user }) => orNotFound(svc.unirseLlamadaGrupo(user, Number(body?.canal_id || 0), body || {}), 'Canal no encontrado'))
  .post('/api/mensajes/llamadas/grupo/salir', ({ body, user }) => orNotFound(svc.salirLlamadaGrupo(user, Number(body?.canal_id || 0)), 'Canal no encontrado'))
  .post('/api/mensajes/llamadas/registro', ({ body, user }) => svc.registrarLlamada(user, body || {}), { status: 201 })
  .get('/api/mensajes/llamadas/registro', ({ query, user }) => orNotFound(svc.listarLlamadasContexto(user, { tipo: query.get('tipo') || '', id: Number(query.get('id') || 0) }), 'Conversación no encontrada'))
  .post('/api/mensajes/adjuntos', ({ body, user }) => { svc._validarParticipante(user); return svc.guardarAdjuntoArchivo({ ...(body || {}), empresaId: svc._empresaActiva(user) }); }, { status: 201, maxBytes: 150e6 })
  .get('/api/mensajes/preview-link', ({ query, req, res, user }) => {
    svc._validarParticipante(user);
    const limite = checkRateLimit(req, 'mensajes-preview-link', { max: 60, windowMs: 60000 });
    if (!limite.allowed) { json(res, 429, { error: 'Demasiadas vistas previas. Probá de nuevo en un momento.' }); return undefined; }
    return svc.obtenerPreviewLink(query.get('url') || '');
  })
  .get('/api/mensajes/preview-imagen', async ({ query, req, res, user }) => {
    svc._validarParticipante(user);
    const limite = checkRateLimit(req, 'mensajes-preview-imagen', { max: 120, windowMs: 60000 });
    if (!limite.allowed) { json(res, 429, { error: 'Demasiadas imágenes de vista previa. Probá de nuevo en un momento.' }); return; }
    const { buf, contentType } = await svc.obtenerPreviewImagen(query.get('url') || '');
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=3600',
      'Content-Length': String(buf.length),
    });
    res.end(buf);
  })
  .get('/api/mensajes/entidad/:tipo/:id', ({ params, query, user }) => orNotFound(svc.listarMensajesEntidad(user, params.tipo, Number(params.id), { antesId: Number(query.get('antes_id') || 0), limite: Number(query.get('limite') || 100) }), 'Registro no encontrado'))
  .post('/api/mensajes/entidad/:tipo/:id', ({ params, body, user }) => svc.enviarMensajeEntidad(user, params.tipo, Number(params.id), body || {}), { status: 201 })
  .put('/api/mensajes/:id', ({ params, body, user }) => orNotFound(svc.editarMensaje(user, Number(params.id), body || {}), 'Mensaje no encontrado'))
  .get('/api/mensajes/recordatorios', ({ user }) => ({ recordatorios: svc.listarRecordatorios(user) }))
  .post('/api/mensajes/recordatorios', ({ body, user }) => svc.crearRecordatorio(user, body || {}), { status: 201 })
  .post('/api/mensajes/recordatorios/:id/hecho', ({ params, user }) => orNotFound(svc.completarRecordatorio(user, Number(params.id)), 'Recordatorio no encontrado'))
  .get('/api/mensajes/bandeja', ({ query, user }) => svc.listarNotificaciones(user, { soloNoLeidas: query.get('solo_no_leidas') === '1' }))
  .post('/api/mensajes/bandeja/leidas', ({ user }) => svc.marcarTodasLeidas(user))
  .post('/api/mensajes/bandeja/vaciar-leidas', ({ user }) => svc.vaciarLeidas(user))
  .post('/api/mensajes/bandeja/:id/leida', ({ params, user }) => orNotFound(svc.marcarNotificacionLeida(user, Number(params.id)), 'Notificación no encontrada'))
  .del('/api/mensajes/bandeja/:id', ({ params, user }) => orNotFound(svc.descartarNotificacion(user, Number(params.id)), 'Notificación no encontrada'))
  .get('/api/mensajes/buscar', ({ query, user }) => svc.buscarMensajes(user, { q: query.get('q') || '', canalId: Number(query.get('canal_id') || 0), usuarioId: Number(query.get('usuario_id') || 0), desde: query.get('desde') || '', hasta: query.get('hasta') || '', limite: Number(query.get('limite') || 50), de: query.get('de') || '', tipo_mensaje: query.get('tipo_mensaje') || '' }))
  .get('/api/mensajes/buscar-hilo', ({ query, user }) => orNotFound(svc.buscarEnConversacion(user, { tipo: query.get('tipo') || '', id: Number(query.get('id') || 0), q: query.get('q') || '', desde: query.get('desde') || '', hasta: query.get('hasta') || '', de: query.get('de') || '', tipo_mensaje: query.get('tipo_mensaje') || '' }), 'Conversación no encontrada'))
  .get('/api/mensajes/fijados', ({ query, user }) => orNotFound(svc.listarFijados(user, { canalId: Number(query.get('canal_id') || 0), usuarioId: Number(query.get('usuario_id') || 0), entidadTipo: query.get('entidad_tipo') || '', entidadId: Number(query.get('entidad_id') || 0) }), 'Contexto no encontrado'))
  .post('/api/mensajes/:id/fijar', ({ params, user }) => orNotFound(svc.fijarMensaje(user, Number(params.id)), 'Mensaje no encontrado'))
  .post('/api/mensajes/:id/desfijar', ({ params, user }) => svc.desfijarMensaje(user, Number(params.id)))
  .post('/api/mensajes/:id/reacciones', ({ params, body, user }) => orNotFound(svc.alternarReaccion(user, Number(params.id), body?.emoji || ''), 'Mensaje no encontrado'))
  .get('/api/mensajes/:id/historial', ({ params, user }) => orNotFound(svc.historialEdiciones(user, Number(params.id)), 'Mensaje no encontrado'))
  .del('/api/mensajes/:id', ({ params, user }) => orNotFound(svc.eliminarMensaje(user, Number(params.id)), 'Mensaje no encontrado'))
  .post('/api/mensajes/escribiendo', ({ body, user }) => svc.registrarEscribiendo(user, body || {}))
  .get('/api/mensajes/eventos', ({ req, res, user }) => { svc.suscribirEventos(user, req, res); })
  .get('/api/mensajes/adjuntos/:nombre', ({ params, req, res, user }) => {
    const adjunto = svc.obtenerAdjunto(user, params.nombre);
    if (!adjunto) return null;
    const ext = adjunto.ruta.split('.').pop().toLowerCase();
    const tipos = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', zip: 'application/zip', webm: 'audio/webm', ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime' };
    const buf = svc.leerAdjuntoContenido(adjunto);
    const rango = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    if (rango && (rango[1] || rango[2])) {
      let desde = rango[1] ? Number(rango[1]) : 0;
      let hasta = rango[2] ? Number(rango[2]) : buf.length - 1;
      if (!rango[1] && rango[2]) { desde = Math.max(0, buf.length - Number(rango[2])); hasta = buf.length - 1; }
      hasta = Math.min(hasta, buf.length - 1);
      if (desde <= hasta) {
        res.writeHead(206, {
          'Content-Type': tipos[ext] || 'application/octet-stream',
          'Content-Disposition': `inline; filename="${adjunto.nombre.replace(/"/g, '')}"`,
          'Cache-Control': 'private, no-store',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${desde}-${hasta}/${buf.length}`,
          'Content-Length': String(hasta - desde + 1),
        });
        res.end(buf.subarray(desde, hasta + 1));
        return undefined;
      }
    }
    res.writeHead(200, {
      'Content-Type': tipos[ext] || 'application/octet-stream',
      'Content-Disposition': `inline; filename="${adjunto.nombre.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(buf.length),
    });
    res.end(buf);
    return undefined;
  })
  .post('/api/mensajes', ({ body, user }) => ({ id: svc.enviarMensaje(user, body || {}).id }), { status: 201 })
  .post('/api/mensajes/:id/leer', ({ params, user }) => orNotFound(svc.leerMensaje(user, Number(params.id)), 'Mensaje no encontrado'), { status: 200 });

export const handleMensajesRoutes = router.handler();
