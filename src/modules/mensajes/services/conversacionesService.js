import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns';
import { createSocket } from 'node:dgram';
import { domainBus } from '../../../core/eventBus.js';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_CHEQUE, ESTADOS_VENTA, ORIGENES_CHEQUE } from '../../../core/stateMachine.js';
import { WEBHOOK_EVENTS } from '../../base/services/apiDocsService.js';
import { encryptBuffer, decryptBuffer, isEncryptedBuffer } from '../../../core/cryptoVault.js';
import { getAdjuntoMaxBytes } from '../../base/services/configService.js';
import { ENV } from '../../../config/env.js';
import { defaultPushService } from './pushService.js';
import { defaultIaService } from './iaService.js';
import { hasPermission } from '../../base/services/authService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_MENSAJES_DIR = ENV.UPLOADS_DIR ? path.join(ENV.UPLOADS_DIR, 'mensajes') : path.join(__dirname, '..', '..', '..', 'uploads', 'mensajes');
export { UPLOADS_MENSAJES_DIR };

/**
 * Mensajería interna entre usuarios (§10): bandeja por destinatario,
 * aislamiento estricto — solo remitente o destinatario pueden leer.
 * Canales: solo miembros leen y escriben. Transporte en tiempo real por
 * SSE en memoria (una instancia): los suscriptores reciben solo eventos
 * de su empresa y de canales donde son miembros.
 */
const suscriptoresTiempoReal = new Set();
export class ConversacionesService {
  constructor(deps = {}) {
    this.mensajeRepo = deps.mensajeRepo || new BaseRepository({ model: MODELS.mensajes_internos });
    this.canalRepo = deps.canalRepo || new BaseRepository({ model: MODELS.mensajes_canales });
    this.miembroRepo = deps.miembroRepo || new BaseRepository({ model: MODELS.mensajes_canal_miembros });
    this.usuarioRepo = deps.usuarioRepo || new BaseRepository({ model: MODELS.usuarios });
    this.recordatorioRepo = deps.recordatorioRepo || new BaseRepository({ model: MODELS.mensajes_recordatorios });
    this.edicionRepo = deps.edicionRepo || new BaseRepository({ model: MODELS.mensajes_ediciones });
    this.reaccionRepo = deps.reaccionRepo || new BaseRepository({ model: MODELS.mensajes_reacciones });
    this.fijadoRepo = deps.fijadoRepo || new BaseRepository({ model: MODELS.mensajes_fijados });
    this.notificacionRepo = deps.notificacionRepo || new BaseRepository({ model: MODELS.mensajes_notificaciones });
    this.vistoRepo = deps.vistoRepo || new BaseRepository({ model: MODELS.mensajes_vistos });
    this.programadoRepo = deps.programadoRepo || new BaseRepository({ model: MODELS.mensajes_programados });
    this.encuestaRepo = deps.encuestaRepo || new BaseRepository({ model: MODELS.mensajes_encuestas });
    this.votoRepo = deps.votoRepo || new BaseRepository({ model: MODELS.mensajes_encuesta_votos });
    this.stickerRepo = deps.stickerRepo || new BaseRepository({ model: MODELS.mensajes_stickers });
    this.topicoRepo = deps.topicoRepo || new BaseRepository({ model: MODELS.mensajes_topicos });
    this.llamadaRepo = deps.llamadaRepo || new BaseRepository({ model: MODELS.mensajes_llamadas });
    this._salasGrupo = new Map();
    this.cambioRepo = deps.cambioRepo || new BaseRepository({ model: MODELS.entidad_cambios });
    this.iaService = deps.iaService || defaultIaService;
    this.getEmpresaIdFn = deps.getEmpresaIdFn || null;
  }

  _empresaActiva(user) {
    if (this.getEmpresaIdFn) {
      const v = this.getEmpresaIdFn();
      if (v) return Number(v);
    }
    return Number(user?.empresa_id || 1) || 1;
  }

  _validarParticipante(user) {
    const uid = Number(user?.id || 0);
    if (!uid) {
      const err = new Error('Se requiere un usuario autenticado.');
      err.status = 401;
      throw err;
    }
    return uid;
  }

  _puedeVer(msg, user) {
    const uid = Number(user?.id || 0);
    if (msg.canal_id) return Boolean(this._miembroDe(uid, Number(msg.canal_id)));
    return Number(msg.remitente_usuario_id) === uid || Number(msg.destinatario_usuario_id) === uid;
  }

  _miembroDe(uid, canalId) {
    return this.miembroRepo.query()
      .where('canal_id', Number(canalId))
      .where('usuario_id', Number(uid))
      .get() || null;
  }

  _publicarEvento(evento) {
    for (const sub of suscriptoresTiempoReal) {
      if (Number(sub.empresaId) !== Number(evento.empresa_id)) continue;
      if (evento.canal_id && !this._miembroDe(sub.usuarioId, evento.canal_id)) continue;
      if (evento.destinatario_usuario_id && Number(evento.destinatario_usuario_id) !== Number(sub.usuarioId)
        && Number(evento.remitente_usuario_id) !== Number(sub.usuarioId)) continue;
      try {
        sub.res.write(`data: ${JSON.stringify(evento)}\n\n`);
      } catch { /* cliente desconectado: la limpieza corre por el cierre */ }
    }
  }

  suscribirEventos(user, req, res) {
    const uid = this._validarParticipante(user);
    let activasDelUsuario = 0;
    for (const sub of suscriptoresTiempoReal) if (Number(sub.usuarioId) === uid) activasDelUsuario++;
    if (activasDelUsuario >= 5) {
      const err = new Error('Ya hay demasiadas conexiones de mensajes abiertas para este usuario.');
      err.status = 429;
      throw err;
    }
    const empresaId = this._empresaActiva(user);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify({ tipo: 'conectado', empresa_id: empresaId })}\n\n`);
    const sub = { usuarioId: uid, empresaId, res };
    suscriptoresTiempoReal.add(sub);
    // Presencia verdadera: en línea = conexión SSE viva ahora (no un
    // timestamp). Se avisa a la empresa cuando es la primera conexión del
    // usuario y cuando se corta la última.
    if (activasDelUsuario === 0) {
      this._publicarEvento({ tipo: 'presencia', empresa_id: empresaId, usuario_id: uid, en_linea: true });
    }
    const latido = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { /* cierre en curso */ }
    }, 25000);
    const limpiar = () => {
      clearInterval(latido);
      suscriptoresTiempoReal.delete(sub);
      let quedan = 0;
      for (const s of suscriptoresTiempoReal) if (Number(s.usuarioId) === uid) quedan++;
      if (quedan === 0) {
        this._publicarEvento({ tipo: 'presencia', empresa_id: empresaId, usuario_id: uid, en_linea: false });
      }
    };
    req.on('close', limpiar);
    res.on('close', limpiar);
    return { ok: true };
  }

  /** En línea verdadero: el usuario tiene al menos una conexión SSE viva. */
  _estaEnLinea(usuarioId) {
    const uid = Number(usuarioId || 0);
    if (!uid) return false;
    for (const sub of suscriptoresTiempoReal) if (Number(sub.usuarioId) === uid) return true;
    return false;
  }

  _idsEnLinea() {
    const ids = new Set();
    for (const sub of suscriptoresTiempoReal) ids.add(Number(sub.usuarioId));
    return ids;
  }

  _tocarConexion(user) {
    try {
      this.usuarioRepo.update(Number(user.id), { ultima_conexion_en: new Date().toISOString() });
    } catch { /* la presencia nunca bloquea la mensajeria */ }
  }

  obtenerPreferencias(user) {
    const uid = this._validarParticipante(user);
    const u = this.usuarioRepo.findById(uid);
    return {
      notificar_email: Number(u?.pref_notif_email ?? 1) !== 0,
      notificar_menciones: Number(u?.pref_notif_menciones ?? 1) !== 0,
      enter_envia: Number(u?.pref_enter_envia ?? 1) !== 0,
      preview_enlaces: Number(u?.pref_preview_enlaces ?? 1) !== 0,
      auto_leido: Number(u?.pref_auto_leido ?? 1) !== 0,
      notif_escritorio: Number(u?.pref_notif_escritorio ?? 0) !== 0,
      mostrar_hora: Number(u?.pref_mostrar_hora ?? 1) !== 0,
      estado_texto: u?.estado_texto || '',
      estado_presencia: u?.estado_presencia || 'disponible',
    };
  }

  guardarPreferencias(user, b = {}) {
    const uid = this._validarParticipante(user);
    const actuales = this.obtenerPreferencias(user);
    const patch = {};
    if (b.notificar_email !== undefined) patch.pref_notif_email = b.notificar_email ? 1 : 0;
    if (b.notificar_menciones !== undefined) patch.pref_notif_menciones = b.notificar_menciones ? 1 : 0;
    if (b.enter_envia !== undefined) {
      patch.pref_enter_envia = b.enter_envia ? 1 : 0;
      patch.pref_enter_configurada = 1;
    }
    if (b.preview_enlaces !== undefined) patch.pref_preview_enlaces = b.preview_enlaces ? 1 : 0;
    if (b.auto_leido !== undefined) patch.pref_auto_leido = b.auto_leido ? 1 : 0;
    if (b.notif_escritorio !== undefined) patch.pref_notif_escritorio = b.notif_escritorio ? 1 : 0;
    if (b.mostrar_hora !== undefined) patch.pref_mostrar_hora = b.mostrar_hora ? 1 : 0;
    // El texto de estado también llega por acá (comando /estado del front):
    // sin esto el PUT respondía OK sin guardar nada.
    if (b.estado_texto !== undefined) patch.estado_texto = String(b.estado_texto || '').slice(0, 60);
    if (Object.keys(patch).length) this.usuarioRepo.update(uid, patch, user);
    return { ...actuales, ...b };
  }

  _preferenciasDe(usuarioId) {
    const u = this.usuarioRepo.findById(Number(usuarioId));
    return {
      notificar_email: Number(u?.pref_notif_email ?? 1) !== 0,
      notificar_menciones: Number(u?.pref_notif_menciones ?? 1) !== 0,
    };
  }

  registrarPresencia(user, b = {}) {
    const uid = this._validarParticipante(user);
    const datos = { ultima_conexion_en: new Date().toISOString() };
    const estados = ['disponible', 'ocupado', 'ausente'];
    if (b.estado && estados.includes(String(b.estado))) datos.estado_presencia = String(b.estado);
    if (b.texto !== undefined) datos.estado_texto = String(b.texto || '').slice(0, 60);
    else if (b.estado_texto !== undefined) datos.estado_texto = String(b.estado_texto || '').slice(0, 60);
    this.usuarioRepo.update(uid, datos, user);
    const u = this.usuarioRepo.findById(uid);
    return {
      estado: u?.estado_presencia || 'disponible',
      estado_texto: u?.estado_texto || '',
      ultima_conexion_en: u?.ultima_conexion_en || datos.ultima_conexion_en,
    };
  }

  _adjuntoValido(b = {}) {
    const url = String(b.adjunto_url || '').trim();
    const nombre = String(b.adjunto_nombre || '').trim().slice(0, 120);
    if (!url) return { adjunto_url: '', adjunto_nombre: '' };
    if (!url.startsWith('/uploads/imagenes/') && !url.startsWith('/uploads/mensajes/')) {
      throw new Error('El adjunto indicado no es válido.');
    }
    return { adjunto_url: url, adjunto_nombre: nombre };
  }

  _nombreUsuario(usuario) {
    if (!usuario) return '';
    return usuario.nombre || usuario.username || '';
  }

  listMensajes(user, { bandeja = 'recibidos' } = {}) {
    const uid = this._validarParticipante(user);
    const qb = this.mensajeRepo.query('m')
      .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre", "COALESCE(du.nombre, du.username, '') as destinatario_nombre")
      .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
      .leftJoin('usuarios', 'du', 'du.id', 'm.destinatario_usuario_id')
      .orderBy('m.id', 'DESC')
      .limit(200);
    if (bandeja === 'enviados') qb.where('m.remitente_usuario_id', uid);
    else qb.where('m.destinatario_usuario_id', uid);
    return qb.all().filter(msg => !msg.canal_id && !msg.entidad_tipo).map(msg => this._ocultarBorrado(msg));
  }

  contarNoLeidos(user) {
    const uid = this._validarParticipante(user);
    const directos = this.mensajeRepo.query()
      .where('destinatario_usuario_id', uid)
      .where('remitente_usuario_id', '<>', uid)
      .where('leido_en', '')
      .count();
    let canales = 0;
    for (const m of this.miembroRepo.query().where('usuario_id', uid).all()) {
      canales += this.mensajeRepo.query()
        .where('canal_id', Number(m.canal_id))
        .where('id', '>', Number(m.leido_hasta_id || 0))
        .where('remitente_usuario_id', '<>', uid)
        .count();
    }
    return { no_leidos: directos + canales };
  }

  enviarMensaje(user, b = {}) {
    const uid = this._validarParticipante(user);
    const destinatarioId = Number(b.destinatario_usuario_id || 0);
    if (!destinatarioId) throw new Error('Debe seleccionar un destinatario.');
    const dest = this.usuarioRepo.findById(destinatarioId);
    if (!dest || (dest.empresa_id && Number(dest.empresa_id) !== this._empresaActiva(user))) throw new Error('El destinatario indicado no existe.');
    const cuerpo = String(b.cuerpo || '').trim();
    const adjunto = this._adjuntoValido(b);
    if (!cuerpo && !adjunto.adjunto_url) throw new Error('El cuerpo del mensaje es obligatorio.');
    const respondeAId = this._validarRespuesta(b.responde_a_id, { canalId: null, par: [uid, destinatarioId] });
    const id = this.mensajeRepo.create({
      remitente_usuario_id: uid,
      destinatario_usuario_id: destinatarioId,
      responde_a_id: respondeAId,
      asunto: String(b.asunto || '').trim(),
      cuerpo,
      adjunto_url: adjunto.adjunto_url,
      adjunto_nombre: adjunto.adjunto_nombre,
      entidad_tipo: String(b.entidad_tipo || '').trim(),
      entidad_id: b.entidad_id ? Number(b.entidad_id) : null,
      leido_en: destinatarioId === uid ? new Date().toISOString() : '',
      creado_en: new Date().toISOString(),
    }, user);
    this._tocarConexion(user);
    this._publicarEvento({
      tipo: 'mensaje', empresa_id: this._empresaActiva(user), canal_id: null,
      remitente_usuario_id: uid, destinatario_usuario_id: destinatarioId, mensaje_id: id,
    });
    const destinoFila = this.usuarioRepo.findById(destinatarioId);
    if (destinoFila?.username === 'vagnora.bot' && cuerpo) {
      const textoUsuario = cuerpo;
      setImmediate(() => this._responderComoBot(user, textoUsuario));
    }
    this._crearNotificaciones({
      empresaId: this._empresaActiva(user), mensajeId: id, canalId: null,
      destinatarios: new Map(destinatarioId === uid ? [] : [[destinatarioId, 'dm']]),
      cuerpoParaEmail: cuerpo || adjunto.adjunto_nombre || 'Un adjunto',
      remitenteNombre: this._nombreUsuario(user),
    });
    const creado = this.mensajeRepo.findById(id);
    return this._conNombres(creado);
  }

  leerMensaje(user, id) {
    this._validarParticipante(user);
    const msg = this.mensajeRepo.findById(Number(id));
    if (!msg || !this._puedeVer(msg, user)) return null;
    if (Number(msg.destinatario_usuario_id) === Number(user.id) && !msg.leido_en) {
      this.mensajeRepo.update(msg.id, { leido_en: new Date().toISOString() }, user);
    }
    return this._conNombres(this.mensajeRepo.findById(msg.id));
  }

  _ultimoDeCanal(canalId) {
    const fila = this.mensajeRepo.query('m')
      .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre")
      .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
      .where('m.canal_id', Number(canalId))
      .orderBy('m.id', 'DESC')
      .limit(1)
      .get();
    return fila || null;
  }

  _repoArchivadas() {
    return new BaseRepository({ model: MODELS.mensajes_archivadas });
  }

  archivarConversacion(user, b = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const tipo = String(b.tipo || '').toLowerCase();
    const idDest = Number(b.id || 0);
    if (!idDest || !['dm', 'canal'].includes(tipo)) throw new Error('La conversacion indicada no es valida.');
    let contraparteId = null;
    let canalId = null;
    if (tipo === 'canal') {
      const canal = this.canalRepo.findById(idDest);
      if (!canal || !this._miembroDe(uid, canal.id)) throw new Error('El canal indicado no existe.');
      canalId = canal.id;
    } else {
      if (idDest === uid) throw new Error('La conversacion indicada no es valida.');
      const otro = this.usuarioRepo.findById(idDest);
      if (!otro || Number(otro.activo) === 0) throw new Error('La conversacion indicada no existe.');
      contraparteId = otro.id;
    }
    const repo = this._repoArchivadas();
    const previa = repo.query().where('usuario_id', uid)
      .where(tipo === 'canal' ? 'canal_id' : 'contraparte_id', idDest).get();
    const ahora = new Date().toISOString();
    if (previa) repo.update(previa.id, { archivado_en: ahora });
    else repo.create({ empresa_id: empresaId, usuario_id: uid, contraparte_id: contraparteId, canal_id: canalId, archivado_en: ahora }, user);
    return { ok: true };
  }

  desarchivarConversacion(user, b = {}) {
    const uid = this._validarParticipante(user);
    const tipo = String(b.tipo || '').toLowerCase();
    const idDest = Number(b.id || 0);
    if (!idDest || !['dm', 'canal'].includes(tipo)) return { ok: true };
    const repo = this._repoArchivadas();
    const fila = repo.query().where('usuario_id', uid)
      .where(tipo === 'canal' ? 'canal_id' : 'contraparte_id', idDest).get();
    if (fila) repo.delete(fila.id);
    return { ok: true };
  }

  listarConversaciones(user) {
    const uid = this._validarParticipante(user);
    this._tocarConexion(user);
    const empresaId = this._empresaActiva(user);
    try { this.asegurarCanalesPrincipales(empresaId); } catch { /* los canales se reaseguran en la próxima apertura */ }

    const archivadasFilas = this._repoArchivadas().query().where('usuario_id', uid).all();
    const archPorCanal = new Map(archivadasFilas.filter((a) => a.canal_id).map((a) => [Number(a.canal_id), String(a.archivado_en || '')]));
    const archPorDm = new Map(archivadasFilas.filter((a) => a.contraparte_id).map((a) => [Number(a.contraparte_id), String(a.archivado_en || '')]));
    const archivadas = [];

    const canales = [];
    const membresias = this.miembroRepo.query().where('usuario_id', uid).all();
    const canalIds = [...new Set(membresias.map((m) => Number(m.canal_id)).filter(Boolean))];
    const canalesPorId = new Map(
      canalIds.length
        ? this.canalRepo.whereIn('id', canalIds).all().map((c) => [Number(c.id), c])
        : [],
    );
    for (const m of membresias) {
      const canal = canalesPorId.get(Number(m.canal_id));
      if (!canal || Number(canal.activo) === 0) continue;
      const ultimo = this._ultimoDeCanal(canal.id);
      const archCanalEn = archPorCanal.get(Number(canal.id));
      if (archCanalEn && (!ultimo || String(ultimo.creado_en || '') <= archCanalEn)) {
        archivadas.push({
          tipo: 'canal', id: canal.id, nombre: canal.nombre,
          ultimo_mensaje: ultimo ? { cuerpo: ultimo.cuerpo, creado_en: ultimo.creado_en, remitente_nombre: ultimo.remitente_nombre } : null,
        });
        continue;
      }
      const noLeidos = this.mensajeRepo.query()
        .where('canal_id', Number(canal.id))
        .where('id', '>', Number(m.leido_hasta_id || 0))
        .where('remitente_usuario_id', '<>', uid)
        .count();
      const salaDeCanal = this._salaGrupo(canal.id);
      canales.push({
        id: canal.id,
        nombre: canal.nombre,
        descripcion: canal.descripcion || '',
        llamada_participantes: salaDeCanal ? salaDeCanal.size : 0,
        llamada_video: salaDeCanal ? [...salaDeCanal.values()].some((p) => p.video) : false,
        no_leidos: noLeidos,
        total_mensajes: this.mensajeRepo.query().where('canal_id', Number(canal.id)).where('borrado_en', '').count(),
        ultimo_mensaje: ultimo ? { cuerpo: ultimo.cuerpo, creado_en: ultimo.creado_en, remitente_nombre: ultimo.remitente_nombre } : null,
      });
    }
    canales.sort((a, b) => {
      const fa = a.ultimo_mensaje?.creado_en || '';
      const fb = b.ultimo_mensaje?.creado_en || '';
      return fb.localeCompare(fa) || a.nombre.localeCompare(b.nombre);
    });

    const directosPorUsuario = new Map();
    const todos = this.mensajeRepo.query()
      .where('empresa_id', empresaId)
      .orderBy('id', 'DESC')
      .limit(1000)
      .all()
      .filter(msg => !msg.canal_id
        && (Number(msg.remitente_usuario_id) === uid || Number(msg.destinatario_usuario_id) === uid));
    for (const msg of todos) {
      const otroId = Number(msg.remitente_usuario_id) === uid
        ? Number(msg.destinatario_usuario_id) : Number(msg.remitente_usuario_id);
      if (otroId === uid) continue;
      if (!directosPorUsuario.has(otroId)) {
        directosPorUsuario.set(otroId, { ultimo: msg, no_leidos: 0, total: 0 });
      }
      if (!msg.borrado_en) directosPorUsuario.get(otroId).total++;
      const entrada = directosPorUsuario.get(otroId);
      if (Number(msg.destinatario_usuario_id) === uid && !msg.leido_en) entrada.no_leidos++;
    }
    const directos = [];
    for (const d of [...directosPorUsuario.entries()].map(([otroId, entrada]) => {
      const otro = this.usuarioRepo.findById(otroId);
      return {
        usuario_id: otroId,
        nombre: this._nombreUsuario(otro),
        username: otro?.username || '',
        email: otro?.email || '',
        estado_presencia: otro?.estado_presencia || 'disponible',
        estado_texto: otro?.estado_texto || '',
        ultima_conexion_en: otro?.ultima_conexion_en || '',
        en_linea: this._estaEnLinea(otroId),
        no_leidos: entrada.no_leidos,
        total_mensajes: entrada.total,
        ultimo_mensaje: entrada.ultimo ? { cuerpo: entrada.ultimo.cuerpo, creado_en: entrada.ultimo.creado_en } : null,
      };
    })) {
      const archDmEn = archPorDm.get(Number(d.usuario_id));
      if (archDmEn && (!d.ultimo_mensaje || String(d.ultimo_mensaje.creado_en || '') <= archDmEn)) {
        archivadas.push({ tipo: 'dm', id: d.usuario_id, nombre: d.nombre, ultimo_mensaje: d.ultimo_mensaje });
      } else {
        directos.push(d);
      }
    }

    let botFila = null;
    try { botFila = this._asegurarUsuarioBot(); } catch { botFila = null; }
    const usuarios = this.usuarioRepo.query()
      .select('id', 'nombre', 'username', 'email', 'estado_presencia', 'estado_texto', 'ultima_conexion_en')
      .all()
      .filter(u => Number(u.id) !== uid && Number(u.activo) !== 0 && u.username !== 'vagnora.bot')
      .map(u => ({
        id: u.id,
        nombre: this._nombreUsuario(u),
        username: u.username || '',
        email: u.email || '',
        estado_presencia: u.estado_presencia || 'disponible',
        estado_texto: u.estado_texto || '',
        ultima_conexion_en: u.ultima_conexion_en || '',
        en_linea: this._estaEnLinea(u.id),
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));

    const yoFila = this.usuarioRepo.findById(uid);
    return {
      canales, directos, usuarios, archivadas,
      yo: yoFila ? {
        total_mensajes: this.mensajeRepo.query().where('destinatario_usuario_id', uid).where('remitente_usuario_id', uid).where('borrado_en', '').count(),
        id: yoFila.id, nombre: this._nombreUsuario(yoFila), username: yoFila.username || '',
        email: yoFila.email || '',
        estado_presencia: yoFila.estado_presencia || 'disponible',
        estado_texto: yoFila.estado_texto || '',
        ultima_conexion_en: yoFila.ultima_conexion_en || '',
        en_linea: this._estaEnLinea(yoFila.id),
      } : null,
      bot: botFila ? {
        total_mensajes: this.mensajeRepo.query().where('remitente_usuario_id', Number(botFila.id)).where('borrado_en', '').count()
          + this.mensajeRepo.query().where('destinatario_usuario_id', Number(botFila.id)).where('borrado_en', '').count(),
        id: botFila.id, nombre: this._nombreUsuario(botFila), username: botFila.username,
        estado_presencia: botFila.estado_presencia || 'disponible',
        estado_texto: botFila.estado_texto || 'Automatizaciones',
        ultima_conexion_en: botFila.ultima_conexion_en || '',
        en_linea: false,
      } : null,
    };
  }

  listarHiloDM(user, otroId, { antesId = 0, limite = 100 } = {}) {
    const uid = this._validarParticipante(user);
    const otro = this.usuarioRepo.findById(Number(otroId));
    if (!otro || Number(otro.activo) === 0) return null;
    const empresaId = this._empresaActiva(user);
    const limiteSeguro = Math.min(200, Math.max(1, Number(limite) || 100));
    const todos = this.mensajeRepo.query('m')
      .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre", "COALESCE(du.nombre, du.username, '') as destinatario_nombre")
      .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
      .leftJoin('usuarios', 'du', 'du.id', 'm.destinatario_usuario_id')
      .where('m.empresa_id', empresaId)
      .orderBy('m.id', 'DESC')
      .limit(2000)
      .all()
      .filter(msg => !msg.canal_id && (
        (Number(msg.remitente_usuario_id) === uid && Number(msg.destinatario_usuario_id) === Number(otro.id))
        || (Number(msg.remitente_usuario_id) === Number(otro.id) && Number(msg.destinatario_usuario_id) === uid)
      ))
      .filter(msg => !antesId || Number(msg.id) < Number(antesId));
    const hayMas = todos.length > limiteSeguro;
    const mensajes = todos.slice(0, limiteSeguro).reverse();
    const ahora = new Date().toISOString();
    const marcaAuto = this._autoLeido(uid);
    if (marcaAuto) {
      for (const msg of mensajes) {
        if (Number(msg.destinatario_usuario_id) === uid && !msg.leido_en) {
          this.mensajeRepo.update(msg.id, { leido_en: ahora }, user);
          msg.leido_en = ahora;
        }
      }
      this._marcarNotificacionesLeidasDe(user, { deUsuarioId: otro.id, tipoIn: ['dm', 'mencion', 'llamada'] });
      this._marcarVistos(user, mensajes);
    }
    this._tocarConexion(user);
    return {
      otro: { id: otro.id, nombre: this._nombreUsuario(otro), en_linea: this._estaEnLinea(otro.id) },
      mensajes: this._conVistos(this._conReacciones(mensajes.map((m) => this._ocultarBorrado(m)), uid), uid),
      hay_mas: hayMas,
    };
  }

  marcarLeidos(user, { tipo = '', id = 0 } = {}) {
    const uid = this._validarParticipante(user);
    const ahora = new Date().toISOString();
    if (tipo === 'canal') {
      const canal = this.canalRepo.findById(Number(id));
      if (!canal) return null;
      const miembro = this._miembroDe(uid, canal.id);
      if (!miembro) return null;
      const mensajes = this.mensajeRepo.query().where('canal_id', Number(canal.id)).orderBy('id', 'DESC').limit(1).all();
      const maxId = Number(mensajes[0]?.id || 0);
      if (maxId) this.miembroRepo.update(miembro.id, { leido_hasta_id: maxId }, user);
      const visibles = this.mensajeRepo.query().where('canal_id', Number(canal.id)).orderBy('id', 'DESC').limit(200).all();
      this._marcarVistos(user, visibles);
      return { ok: true };
    }
    const otro = this.usuarioRepo.findById(Number(id));
    if (!otro) return null;
    const mensajes = this.mensajeRepo.query('m')
      .select('m.*')
      .where('m.empresa_id', this._empresaActiva(user))
      .orderBy('m.id', 'DESC')
      .limit(2000)
      .all()
      .filter((msg) => !msg.canal_id && !msg.entidad_tipo && (
        (Number(msg.remitente_usuario_id) === uid && Number(msg.destinatario_usuario_id) === Number(otro.id))
        || (Number(msg.remitente_usuario_id) === Number(otro.id) && Number(msg.destinatario_usuario_id) === uid)
      ));
    for (const msg of mensajes) {
      if (Number(msg.destinatario_usuario_id) === uid && !msg.leido_en) this.mensajeRepo.update(msg.id, { leido_en: ahora }, user);
    }
    this._marcarNotificacionesLeidasDe(user, { deUsuarioId: otro.id, tipoIn: ['dm', 'mencion', 'llamada'] });
    this._marcarVistos(user, mensajes);
    return { ok: true };
  }

  editarCanal(user, canalId, b = {}) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    if (Number(canal.creado_por) !== uid) throw new Error('Solo el creador del canal puede editarlo.');
    const nombre = String(b.nombre ?? canal.nombre).trim().slice(0, 80);
    if (!nombre) throw new Error('El nombre del canal es obligatorio.');
    this.canalRepo.update(canal.id, { nombre, descripcion: String(b.descripcion ?? canal.descripcion ?? '').trim().slice(0, 300) }, user);
    return { ok: true, nombre };
  }

  salirCanal(user, canalId) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    const miembro = this._miembroDe(uid, canal.id);
    if (!miembro) return { ok: true, ya_no_era_miembro: true };
    this.miembroRepo.delete(miembro.id);
    if (Number(canal.creado_por) === uid) {
      const restantes = this.miembroRepo.query().where('canal_id', Number(canal.id)).orderBy('id', 'ASC').all();
      if (restantes.length) this.canalRepo.update(canal.id, { creado_por: Number(restantes[0].usuario_id) }, user);
      else this.canalRepo.update(canal.id, { activo: 0 }, user);
    }
    return { ok: true, ya_no_era_miembro: false };
  }

  transferirCanal(user, canalId, b = {}) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    if (Number(canal.creado_por) !== uid) throw new Error('Solo el creador del canal puede transferir la propiedad.');
    const destinoId = Number(b.usuario_id || 0);
    if (!destinoId || destinoId === uid) throw new Error('Elegí a quién transferirle el canal.');
    if (!this._miembroDe(destinoId, canal.id)) throw new Error('La persona indicada no es miembro del canal.');
    this.canalRepo.update(canal.id, { creado_por: destinoId }, user);
    return { ok: true };
  }

  _contextoDeDestino({ canalId = null, destinatarioId = null, entidadTipo = '', entidadId = null, uid }) {
    if (canalId) {
      const canal = this.canalRepo.findById(Number(canalId));
      return { tipo: 'canal', id: Number(canalId), nombre: canal?.nombre || 'Canal' };
    }
    if (entidadTipo) return { tipo: 'entidad', entidad_tipo: String(entidadTipo), entidad_id: Number(entidadId || 0), nombre: `${entidadTipo} #${entidadId}` };
    if (Number(destinatarioId) === Number(uid)) return { tipo: 'dm', id: Number(uid), nombre: 'Notas para mí' };
    const otro = this.usuarioRepo.findById(Number(destinatarioId));
    return { tipo: 'dm', id: Number(destinatarioId || 0), nombre: this._nombreUsuario(otro) || 'Usuario' };
  }

  listarAdjuntosHilo(user, { tipo = '', id = 0 } = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    let filas;
    if (tipo === 'canal') {
      const canal = this.canalRepo.findById(Number(id));
      if (!canal || !this._miembroDe(uid, canal.id)) return null;
      filas = this.mensajeRepo.query('m')
        .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre")
        .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
        .where('m.canal_id', Number(canal.id)).orderBy('m.id', 'DESC').limit(300).all();
    } else {
      const otroId = Number(id);
      if (!otroId) return null;
      filas = this.mensajeRepo.query('m')
        .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre")
        .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
        .where('m.empresa_id', empresaId).orderBy('m.id', 'DESC').limit(2000).all()
        .filter((msg) => !msg.canal_id && !msg.entidad_tipo && (
          (Number(msg.remitente_usuario_id) === uid && Number(msg.destinatario_usuario_id) === otroId)
          || (Number(msg.remitente_usuario_id) === otroId && Number(msg.destinatario_usuario_id) === uid)
        ));
    }
    const adjuntos = filas
      .filter((m) => m.adjunto_url && !m.borrado_en)
      .slice(0, 100)
      .map((m) => ({
        id: m.id, adjunto_url: m.adjunto_url, adjunto_nombre: m.adjunto_nombre || 'Adjunto',
        creado_en: m.creado_en, remitente_nombre: m.remitente_nombre,
      }));
    return { adjuntos, total: adjuntos.length };
  }

  listarPapelera(user) {
    const uid = this._validarParticipante(user);
    const filas = this.mensajeRepo.query('m')
      .select('m.*')
      .where('m.remitente_usuario_id', uid)
      .orderBy('m.borrado_en', 'DESC')
      .limit(400)
      .all()
      .filter((m) => m.borrado_en);
    const papelera = filas.slice(0, 100).map((m) => ({
      id: m.id,
      cuerpo: m.cuerpo || '',
      adjunto_url: m.adjunto_url || '',
      adjunto_nombre: m.adjunto_nombre || '',
      creado_en: m.creado_en,
      borrado_en: m.borrado_en,
      contexto: this._contextoDeDestino({ canalId: m.canal_id, destinatarioId: m.destinatario_usuario_id, entidadTipo: m.entidad_tipo, entidadId: m.entidad_id, uid }),
    }));
    return { papelera, total: papelera.length };
  }

  restaurarMensaje(user, id) {
    const uid = this._validarParticipante(user);
    const msg = this.mensajeRepo.findById(Number(id));
    if (!msg || !msg.borrado_en || Number(msg.remitente_usuario_id) !== uid) return null;
    this.mensajeRepo.update(msg.id, { borrado_en: '' }, user);
    return { ok: true };
  }

  programarMensaje(user, b = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const cuerpo = String(b.cuerpo || '').trim();
    const adjunto = this._adjuntoValido(b);
    if (!cuerpo && !adjunto.adjunto_url) throw new Error('El mensaje programado necesita texto o un adjunto.');
    const cuando = new Date(String(b.programado_en || ''));
    if (Number.isNaN(cuando.getTime()) || cuando.getTime() <= Date.now()) throw new Error('La fecha del mensaje programado debe ser futura.');
    const canalId = b.canal_id ? Number(b.canal_id) : null;
    const entidadTipo = String(b.entidad_tipo || '').trim();
    let destinatarioId = b.destinatario_usuario_id ? Number(b.destinatario_usuario_id) : null;
    if (canalId) {
      const canal = this.canalRepo.findById(canalId);
      if (!canal || !this._miembroDe(uid, canal.id)) throw new Error('Solo podés programar mensajes en canales donde sos miembro.');
    } else if (entidadTipo) {
      if (!Number(b.entidad_id)) throw new Error('La conversación indicada no es válida.');
    } else {
      if (!destinatarioId) throw new Error('Debe seleccionar un destinatario.');
      const dest = this.usuarioRepo.findById(destinatarioId);
      if (!dest || (dest.empresa_id && Number(dest.empresa_id) !== empresaId)) throw new Error('El destinatario indicado no existe.');
    }
    const id = this.programadoRepo.create({
      empresa_id: empresaId,
      usuario_id: uid,
      destinatario_usuario_id: canalId || entidadTipo ? uid : destinatarioId,
      canal_id: canalId,
      entidad_tipo: canalId ? '' : entidadTipo,
      entidad_id: entidadTipo ? Number(b.entidad_id) : null,
      cuerpo,
      adjunto_url: adjunto.adjunto_url,
      adjunto_nombre: adjunto.adjunto_nombre,
      asunto: String(b.asunto || '').trim().slice(0, 120),
      programado_en: cuando.toISOString(),
      enviado_en: '',
      mensaje_id: null,
      error_detalle: '',
    }, user);
    return { id, programado_en: cuando.toISOString() };
  }

  listarProgramados(user) {
    const uid = this._validarParticipante(user);
    const filas = this.programadoRepo.query()
      .where('usuario_id', uid)
      .where('enviado_en', '')
      .orderBy('programado_en', 'ASC')
      .limit(50)
      .all();
    return {
      programados: filas.map((p) => ({
        id: p.id,
        cuerpo: p.cuerpo || '',
        adjunto_nombre: p.adjunto_nombre || '',
        programado_en: p.programado_en,
        contexto: this._contextoDeDestino({ canalId: p.canal_id, destinatarioId: p.destinatario_usuario_id, entidadTipo: p.entidad_tipo, entidadId: p.entidad_id, uid }),
      })),
    };
  }

  cancelarProgramado(user, id) {
    const uid = this._validarParticipante(user);
    const fila = this.programadoRepo.findById(Number(id));
    if (!fila || fila.enviado_en || Number(fila.usuario_id) !== uid) return null;
    this.programadoRepo.delete(fila.id);
    return { ok: true };
  }

  procesarProgramados() {
    const ahora = new Date().toISOString();
    const vencidos = this.programadoRepo.query()
      .where('enviado_en', '')
      .where('programado_en', '<=', ahora)
      .orderBy('programado_en', 'ASC')
      .limit(100)
      .all();
    let procesados = 0;
    let fallidos = 0;
    for (const fila of vencidos) {
      const autor = this.usuarioRepo.findById(Number(fila.usuario_id));
      const user = { id: Number(fila.usuario_id), empresa_id: Number(fila.empresa_id || autor?.empresa_id || 1) };
      try {
        let enviado;
        const payload = { cuerpo: fila.cuerpo || '', adjunto_url: fila.adjunto_url || '', adjunto_nombre: fila.adjunto_nombre || '', asunto: fila.asunto || '' };
        if (fila.canal_id) enviado = this.enviarCanal(user, Number(fila.canal_id), payload);
        else if (fila.entidad_tipo) enviado = this.enviarMensajeEntidad(user, fila.entidad_tipo, Number(fila.entidad_id), payload);
        else enviado = this.enviarMensaje(user, { ...payload, destinatario_usuario_id: Number(fila.destinatario_usuario_id) });
        this.programadoRepo.update(fila.id, { enviado_en: new Date().toISOString(), mensaje_id: enviado?.id || null, error_detalle: '' });
        procesados++;
      } catch (err) {
        fallidos++;
        try { this.programadoRepo.update(fila.id, { error_detalle: String(err?.message || err).slice(0, 300) }); } catch { /* sigue */ }
      }
    }
    return { procesados, fallidos };
  }

  _estadoEncuesta(encuesta, uid) {
    let opciones = [];
    try { opciones = JSON.parse(encuesta.opciones_json || '[]'); } catch { opciones = []; }
    const votos = this.votoRepo.query().where('encuesta_id', Number(encuesta.id)).all();
    const total = votos.length;
    const mias = votos.find((v) => Number(v.usuario_id) === Number(uid));
    return {
      id: encuesta.id,
      canal_id: encuesta.canal_id,
      mensaje_id: encuesta.mensaje_id,
      pregunta: encuesta.pregunta,
      opciones: opciones.map((texto, idx) => {
        const cantidad = votos.filter((v) => Number(v.opcion_idx) === idx).length;
        return { texto, votos: cantidad, pct: total ? Math.round((cantidad / total) * 100) : 0 };
      }),
      total,
      mi_voto: mias ? Number(mias.opcion_idx) : null,
    };
  }

  _conEncuestas(mensajes, uid) {
    return (mensajes || []).map((m) => {
      if (!m.canal_id || m.borrado_en) return { ...m, encuesta: null };
      let encuesta = null;
      try { encuesta = this.encuestaRepo.query().where('mensaje_id', Number(m.id)).get(); } catch { encuesta = null; }
      return { ...m, encuesta: encuesta ? this._estadoEncuesta(encuesta, uid) : null };
    });
  }

  crearEncuesta(user, canalId, b = {}) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    if (!this._miembroDe(uid, canal.id)) throw new Error('Solo los miembros del canal pueden crear encuestas.');
    const pregunta = String(b.pregunta || '').trim().slice(0, 200);
    if (!pregunta) throw new Error('La pregunta de la encuesta es obligatoria.');
    const opciones = (Array.isArray(b.opciones) ? b.opciones : [])
      .map((o) => String(o || '').trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 6);
    if (opciones.length < 2) throw new Error('La encuesta necesita al menos dos opciones.');
    const mensaje = this.enviarCanal(user, canal.id, { cuerpo: pregunta });
    const id = this.encuestaRepo.create({
      empresa_id: this._empresaActiva(user),
      canal_id: Number(canal.id),
      mensaje_id: Number(mensaje.id),
      pregunta,
      opciones_json: JSON.stringify(opciones),
      creado_por: uid,
      creado_en: new Date().toISOString(),
    }, user);
    const fila = this.encuestaRepo.findById(id);
    return { encuesta: this._estadoEncuesta(fila, uid), mensaje_id: mensaje.id };
  }

  votarEncuesta(user, encuestaId, b = {}) {
    const uid = this._validarParticipante(user);
    const encuesta = this.encuestaRepo.findById(Number(encuestaId));
    if (!encuesta) return null;
    if (!this._miembroDe(uid, encuesta.canal_id)) throw new Error('Solo los miembros del canal pueden votar.');
    let opciones = [];
    try { opciones = JSON.parse(encuesta.opciones_json || '[]'); } catch { opciones = []; }
    const idx = Number(b.opcion_idx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= opciones.length) throw new Error('La opción elegida no es válida.');
    const mio = this.votoRepo.query().where('encuesta_id', Number(encuesta.id)).where('usuario_id', uid).get();
    if (mio && Number(mio.opcion_idx) === idx) this.votoRepo.delete(mio.id);
    else if (mio) this.votoRepo.update(mio.id, { opcion_idx: idx }, user);
    else this.votoRepo.create({ empresa_id: Number(encuesta.empresa_id || 1), encuesta_id: Number(encuesta.id), usuario_id: uid, opcion_idx: idx }, user);
    return { encuesta: this._estadoEncuesta(encuesta, uid) };
  }

  crearCanal(user, b = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del canal es obligatorio.');
    const ids = [uid];
    for (const raw of (Array.isArray(b.miembro_ids) ? b.miembro_ids : [])) {
      const mid = Number(raw || 0);
      if (mid && mid !== uid && !ids.includes(mid)) ids.push(mid);
    }
    for (const mid of ids) {
      const u = this.usuarioRepo.findById(mid);
      if (!u || Number(u.activo) === 0) throw new Error(`El usuario ${mid} no existe o está inactivo.`);
      if (mid !== uid && u.empresa_id && Number(u.empresa_id) !== empresaId) throw new Error('Solo podés invitar usuarios de tu empresa.');
    }
    const canalId = this.canalRepo.create({
      empresa_id: empresaId,
      nombre,
      descripcion: String(b.descripcion || '').trim(),
      creado_por: uid,
      activo: 1,
    }, user);
    for (const mid of ids) {
      this.miembroRepo.create({
        empresa_id: empresaId,
        canal_id: canalId,
        usuario_id: mid,
        leido_hasta_id: 0,
      }, user);
    }
    return { id: canalId, nombre, descripcion: String(b.descripcion || '').trim(), miembros: ids.length };
  }

  listarMensajesCanal(user, canalId, { antesId = 0, limite = 100 } = {}) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    const miembro = this._miembroDe(uid, canal.id);
    if (!miembro) return null;
    const limiteSeguro = Math.min(200, Math.max(1, Number(limite) || 100));
    const qbCanal = this.mensajeRepo.query('m')
      .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre")
      .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
      .where('m.canal_id', Number(canal.id))
      .orderBy('m.id', 'DESC');
    if (antesId) qbCanal.where('m.id', '<', Number(antesId));
    const tomados = qbCanal.limit(limiteSeguro + 1).all();
    const hayMas = tomados.length > limiteSeguro;
    const mensajes = tomados.slice(0, limiteSeguro).reverse();
    if (!antesId) this._tocarConexion(user);
    if (mensajes.length && !antesId && this._autoLeido(uid)) {
      const maxId = Number(mensajes[mensajes.length - 1].id);
      if (maxId !== Number(miembro.leido_hasta_id || 0)) {
        this.miembroRepo.update(miembro.id, { leido_hasta_id: maxId }, user);
      }
    }
    if (this._autoLeido(uid)) this._marcarVistos(user, mensajes);
    return {
      canal: { id: canal.id, nombre: canal.nombre, descripcion: canal.descripcion || '' },
      mensajes: this._conVistos(this._conEncuestas(this._conReacciones(mensajes.map((m) => this._ocultarBorrado(m)), uid), uid), uid),
      hay_mas: hayMas,
    };
  }

  enviarCanal(user, canalId, b = {}) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    const miembro = this._miembroDe(uid, canal.id);
    if (!miembro) {
      const err = new Error('Solo los miembros del canal pueden escribir en él.');
      err.status = 403;
      throw err;
    }
    const cuerpo = String(b.cuerpo || '').trim();
    const adjunto = this._adjuntoValido(b);
    if (!cuerpo && !adjunto.adjunto_url) throw new Error('El cuerpo del mensaje es obligatorio.');
    const respondeAId = this._validarRespuesta(b.responde_a_id, { canalId: canal.id, par: null });
    const ahora = new Date().toISOString();
    const id = this.mensajeRepo.create({
      remitente_usuario_id: uid,
      destinatario_usuario_id: uid,
      canal_id: canal.id,
      responde_a_id: respondeAId,
      asunto: '',
      cuerpo,
      adjunto_url: adjunto.adjunto_url,
      adjunto_nombre: adjunto.adjunto_nombre,
      entidad_tipo: '',
      entidad_id: null,
      leido_en: ahora,
      creado_en: ahora,
    }, user);
    this.miembroRepo.update(miembro.id, { leido_hasta_id: id }, user);
    this._notificarMencionesCanal({ empresaId: this._empresaActiva(user), mensajeId: id, canalId: canal.id, autorId: uid, cuerpo, user });
    this._tocarConexion(user);
    this._publicarEvento({
      tipo: 'mensaje', empresa_id: this._empresaActiva(user), canal_id: canal.id,
      remitente_usuario_id: uid, destinatario_usuario_id: null, mensaje_id: id,
    });
    try {
      const botFila = this.usuarioRepo.query().where('username', 'vagnora.bot').get();
      if (botFila && Number(uid) !== Number(botFila.id)) {
        const mencion = cuerpo.match(/@vagnora\.bot\b\s*[:]?\s*/i);
        if (mencion && mencion.index <= 3) {
          const comando = cuerpo.slice(mencion.index + mencion[0].length).trim() || 'ayuda';
          setImmediate(() => this._responderComoBot(user, comando, { canalId: canal.id }));
        }
      }
    } catch { /* la mencion al bot nunca tumba el envio */ }
    return this._conNombres(this.mensajeRepo.findById(id));
  }

  listarMiembrosCanal(user, canalId) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    if (!this._miembroDe(uid, canal.id)) return null;
    const miembros = this.miembroRepo.query()
      .where('canal_id', Number(canal.id))
      .all()
      .map(m => {
        const u = this.usuarioRepo.findById(Number(m.usuario_id));
        return {
          usuario_id: Number(m.usuario_id),
          nombre: this._nombreUsuario(u),
          estado_presencia: u?.estado_presencia || 'disponible',
          estado_texto: u?.estado_texto || '',
          ultima_conexion_en: u?.ultima_conexion_en || '',
          en_linea: this._estaEnLinea(m.usuario_id),
          es_creador: Number(m.usuario_id) === Number(canal.creado_por),
        };
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
    return {
      canal: { id: canal.id, nombre: canal.nombre, descripcion: canal.descripcion || '', creado_por: canal.creado_por },
      miembros,
    };
  }

  agregarMiembroCanal(user, canalId, usuarioId) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    if (!this._miembroDe(uid, canal.id)) {
      const err = new Error('Solo los miembros del canal pueden agregar integrantes.');
      err.status = 403;
      throw err;
    }
    const destino = this.usuarioRepo.findById(Number(usuarioId));
    if (!destino || Number(destino.activo) === 0) throw new Error('El usuario indicado no existe o está inactivo.');
    if (destino.empresa_id && Number(destino.empresa_id) !== empresaId) throw new Error('Solo podés invitar usuarios de tu empresa.');
    const empresaId = this._empresaActiva(user);
    const existente = this._miembroDe(destino.id, canal.id);
    if (!existente) {
      this.miembroRepo.create({
        empresa_id: empresaId,
        canal_id: canal.id,
        usuario_id: Number(destino.id),
        leido_hasta_id: 0,
      }, user);
    }
    return { ok: true, ya_era_miembro: Boolean(existente) };
  }

  quitarMiembroCanal(user, canalId, usuarioId) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || Number(canal.activo) === 0) return null;
    const actor = this._miembroDe(uid, canal.id);
    if (!actor) {
      const err = new Error('Solo los miembros del canal pueden gestionar integrantes.');
      err.status = 403;
      throw err;
    }
    const objetivoId = Number(usuarioId);
    if (objetivoId !== uid && Number(canal.creado_por) !== uid) {
      const err = new Error('Solo el creador del canal puede quitar a otros integrantes.');
      err.status = 403;
      throw err;
    }
    const miembro = this._miembroDe(objetivoId, canal.id);
    if (!miembro) return { ok: true, ya_no_era_miembro: true };
    this.miembroRepo.delete(miembro.id);
    return { ok: true, ya_no_era_miembro: false };
  }

  registrarLlamada(user, b = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const tipo = String(b.tipo || 'directa');
    const estadosValidos = ['completada', 'rechazada', 'sin_respuesta', 'iniciada', 'fallida'];
    const estado = estadosValidos.includes(String(b.estado || '')) ? String(b.estado) : 'completada';
    const canalId = b.canal_id ? Number(b.canal_id) : null;
    const otroId = b.otro_usuario_id ? Number(b.otro_usuario_id) : null;
    if (tipo === 'sala') {
      const canal = canalId ? this.canalRepo.findById(canalId) : null;
      if (!canal || !this._miembroDe(uid, canal.id)) throw new Error('Solo podés registrar reuniones de canales donde sos miembro.');
    } else {
      if (!otroId || otroId === uid) throw new Error('La llamada directa necesita la otra persona.');
      const otro = this.usuarioRepo.findById(otroId);
      if (!otro || (otro.empresa_id && Number(otro.empresa_id) !== empresaId)) throw new Error('El destinatario indicado no existe.');
    }
    const inicio = b.inicio_en ? new Date(b.inicio_en) : new Date();
    const fin = b.fin_en ? new Date(b.fin_en) : (estado === 'iniciada' ? null : new Date());
    const duracionSeg = fin && !Number.isNaN(inicio.getTime()) && !Number.isNaN(fin.getTime())
      ? Math.max(0, Math.round((fin.getTime() - inicio.getTime()) / 1000))
      : 0;
    const id = this.llamadaRepo.create({
      empresa_id: empresaId,
      tipo,
      canal_id: tipo === 'sala' ? canalId : null,
      otro_usuario_id: tipo === 'sala' ? null : otroId,
      iniciada_por: uid,
      video: b.video ? 1 : 0,
      estado,
      inicio_en: Number.isNaN(inicio.getTime()) ? new Date().toISOString() : inicio.toISOString(),
      fin_en: fin && !Number.isNaN(fin.getTime()) ? fin.toISOString() : '',
      duracion_seg: duracionSeg,
    }, user);
    return { id, duracion_seg: duracionSeg };
  }

  listarLlamadasContexto(user, { tipo = '', id = 0 } = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    let filas;
    if (tipo === 'canal') {
      const canal = this.canalRepo.findById(Number(id));
      if (!canal || !this._miembroDe(uid, canal.id)) return null;
      filas = this.llamadaRepo.query().where('empresa_id', empresaId).where('canal_id', Number(canal.id)).orderBy('inicio_en', 'DESC').limit(20).all();
    } else {
      const otroId = Number(id);
      if (!otroId) return null;
      filas = this.llamadaRepo.query().where('empresa_id', empresaId).where('tipo', 'directa').orderBy('inicio_en', 'DESC').limit(300).all()
        .filter((l) => (Number(l.iniciada_por) === uid && Number(l.otro_usuario_id) === otroId)
          || (Number(l.iniciada_por) === otroId && Number(l.otro_usuario_id) === uid));
      filas = filas.slice(0, 20);
    }
    return {
      llamadas: filas.map((l) => ({
        id: l.id,
        tipo: l.tipo,
        video: Boolean(l.video),
        estado: l.estado,
        inicio_en: l.inicio_en,
        fin_en: l.fin_en,
        duracion_seg: Number(l.duracion_seg || 0),
        iniciada_por_nombre: this._nombreUsuario(this.usuarioRepo.findById(Number(l.iniciada_por))),
      })),
    };
  }

  _salaGrupo(canalId, crear = false) {
    const clave = Number(canalId);
    if (!this._salasGrupo.has(clave) && crear) this._salasGrupo.set(clave, new Map());
    const sala = this._salasGrupo.get(clave) || null;
    if (sala) {
      const limiteMs = Date.now() - (2 * 60 * 1000);
      for (const [uid, p] of sala.entries()) {
        const ts = Date.parse(p.ultima_actividad_en || p.unido_en || 0) || 0;
        if (ts > 0 && ts < limiteMs) sala.delete(uid);
      }
      if (!sala.size && !crear) {
        this._salasGrupo.delete(clave);
        return null;
      }
    }
    return sala;
  }

  unirseLlamadaGrupo(user, canalId, b = {}) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal || !this._miembroDe(uid, canal.id)) throw new Error('Solo los miembros del canal pueden unirse a la llamada.');
    const sala = this._salaGrupo(canal.id, true);
    const ahora = new Date().toISOString();
    const participantes = [...sala.entries()]
      .filter(([otroId]) => Number(otroId) !== uid)
      .map(([otroId, p]) => ({ usuario_id: otroId, nombre: p.nombre, video: Boolean(p.video) }));
    sala.set(uid, { nombre: this._nombreUsuario(user), video: Boolean(b.video), unido_en: ahora, ultima_actividad_en: ahora });
    this._publicarEvento({
      tipo: 'llamada',
      empresa_id: this._empresaActiva(user),
      canal_id: Number(canal.id),
      remitente_usuario_id: uid,
      destinatario_usuario_id: null,
      senal: { tipo: 'grupo-unirse', video: Boolean(b.video), data: null },
    });
    return { participantes };
  }

  salirLlamadaGrupo(user, canalId) {
    const uid = this._validarParticipante(user);
    const canal = this.canalRepo.findById(Number(canalId));
    if (!canal) return null;
    const sala = this._salaGrupo(canal.id);
    const estaba = Boolean(sala?.delete(uid));
    if (sala && !sala.size) this._salasGrupo.delete(Number(canal.id));
    if (estaba) {
      this._publicarEvento({
        tipo: 'llamada',
        empresa_id: this._empresaActiva(user),
        canal_id: Number(canal.id),
        remitente_usuario_id: uid,
        destinatario_usuario_id: null,
        senal: { tipo: 'grupo-salio', video: false, data: null },
      });
    }
    return { ok: true, estaba };
  }

  _urlsTurnConfiguradas() {
    let urlsTurn = String(process.env.TURN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!urlsTurn.length && String(process.env.TURN_ENABLED || '').trim().toLowerCase() !== 'off' && String(process.env.TURN_EXTERNAL_IP || '').trim()) {
      urlsTurn = [`turn:${String(process.env.TURN_EXTERNAL_IP).trim()}:${Number(process.env.TURN_PORT || 3478) || 3478}`];
    }
    return urlsTurn;
  }

  getIceServers() {
    const servidores = [{ urls: 'stun:stun.l.google.com:19302' }];
    const urlsTurn = this._urlsTurnConfiguradas();
    let hasTurn = false;
    if (urlsTurn.length) {
      const turn = { urls: urlsTurn.length === 1 ? urlsTurn[0] : urlsTurn };
      if (process.env.TURN_USERNAME) turn.username = process.env.TURN_USERNAME;
      if (process.env.TURN_CREDENTIAL) turn.credential = process.env.TURN_CREDENTIAL;
      servidores.push(turn);
      hasTurn = true;
    }
    return { iceServers: servidores, hasTurn };
  }

  async _probarServidorStun(url, timeoutMs = 1500) {
    const m = /^(stuns?|turns?):([^:\/\?]+)(?::(\d+))?/.exec(String(url || '').trim());
    if (!m) return { ok: false, detalle: `URL no reconocida: ${url}` };
    const host = m[2];
    const port = Number(m[3] || 3478) || 3478;
    let address = host;
    try { address = (await dns.promises.lookup(host)).address; }
    catch { return { ok: false, detalle: `No se resolvió ${host}` }; }
    return await new Promise((resolve) => {
      const sock = createSocket('udp4');
      const txn = crypto.randomBytes(12);
      const req = Buffer.alloc(20);
      req.writeUInt16BE(0x0001, 0);
      req.writeUInt16BE(0, 2);
      req.writeUInt32BE(0x2112a442, 4);
      txn.copy(req, 8);
      let terminado = false;
      const terminar = (v) => {
        if (terminado) return;
        terminado = true;
        clearTimeout(timer);
        try { sock.close(); } catch { /* ya cerrado */ }
        resolve(v);
      };
      const timer = setTimeout(() => terminar({ ok: false, detalle: `Sin respuesta de ${host}:${port} (timeout)` }), timeoutMs);
      sock.on('error', (e) => terminar({ ok: false, detalle: String(e?.message || e) }));
      sock.on('message', (msg) => {
        const responde = msg.length >= 20 && msg.readUInt16BE(0) === 0x0101;
        terminar(responde
          ? { ok: true, detalle: `STUN respondió en ${host}:${port}` }
          : { ok: false, detalle: `Respuesta no-STUN de ${host}:${port}` });
      });
      sock.send(req, 0, req.length, port, address, (e) => {
        if (e) terminar({ ok: false, detalle: String(e?.message || e) });
      });
    });
  }

  /** Salud del TURN (§39): sonda STUN a los servidores configurados, cacheada para el estado operativo. */
  async verificarSaludTurn({ ahora = new Date(), timeoutMs = 1500 } = {}) {
    const urls = this._urlsTurnConfiguradas();
    if (!urls.length) {
      this._turnSaludCache = { configurado: false, ok: null, checkedAt: null, detalle: 'TURN sin configurar (solo STUN público)' };
      return this._turnSaludCache;
    }
    const servidores = [];
    let okAlguno = false;
    for (const url of urls.slice(0, 3)) {
      const r = await this._probarServidorStun(url, timeoutMs);
      servidores.push({ url, ok: r.ok, detalle: r.detalle });
      if (r.ok) okAlguno = true;
    }
    this._turnSaludCache = {
      configurado: true,
      ok: okAlguno,
      checkedAt: ahora.toISOString(),
      detalle: okAlguno
        ? `TURN operativo (${servidores.filter((s) => s.ok).length}/${servidores.length} servidores responden)`
        : `Sin respuesta TURN: ${servidores.map((s) => s.detalle).join(' · ')}`,
      servidores,
    };
    return this._turnSaludCache;
  }

  saludTurnCache() {
    if (this._turnSaludCache) return this._turnSaludCache;
    return {
      configurado: this._urlsTurnConfiguradas().length > 0,
      ok: null,
      checkedAt: null,
      detalle: 'Todavía no se hizo ningún chequeo del TURN',
    };
  }

  /** Cola `turn_salud`: sondea a lo sumo cada 5 min y avisa solo al caer. */
  async procesarSaludTurn({ ahora = new Date(), timeoutMs = 1500, minIntervaloMs = 5 * 60 * 1000 } = {}) {
    const cachePrevio = this._turnSaludCache;
    if (cachePrevio?.checkedAt) {
      const edadMs = ahora.getTime() - new Date(cachePrevio.checkedAt).getTime();
      if (Number.isFinite(edadMs) && edadMs >= 0 && edadMs < minIntervaloMs) {
        return { procesados: 0, omitido: true, configurado: cachePrevio.configurado, ok: cachePrevio.ok };
      }
    }
    const res = await this.verificarSaludTurn({ ahora, timeoutMs });
    if (res.configurado && res.ok === false && cachePrevio?.ok !== false) {
      try {
        domainBus.emit('sistema.alerta', {
          codigo: 'turn_caido',
          mensaje: `El servidor TURN no responde: ${res.detalle}`,
          valor: false,
          umbral: true,
        });
      } catch { /* el aviso nunca debe tumbar el job */ }
    }
    return { procesados: 1, configurado: res.configurado, ok: res.ok, detalle: res.detalle };
  }

  senalarLlamada(user, b = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const destinoId = Number(b.destinatario_usuario_id || 0);
    const canalId = b.canal_id ? Number(b.canal_id) : null;
    const tipos = ['oferta', 'respuesta', 'ice', 'colgar', 'grupo-oferta', 'grupo-respuesta', 'grupo-ice'];
    if (!destinoId || destinoId === uid || !tipos.includes(String(b.tipo || ''))) {
      throw new Error('Señalización de llamada inválida.');
    }
    const destino = this.usuarioRepo.findById(destinoId);
    if (!destino || Number(destino.activo) === 0 || (destino.empresa_id && Number(destino.empresa_id) !== empresaId)) {
      throw new Error('El destinatario indicado no existe.');
    }
    if (canalId) {
      const canal = this.canalRepo.findById(canalId);
      if (!canal || !this._miembroDe(uid, canal.id) || !this._miembroDe(destinoId, canal.id)) {
        throw new Error('La señalización grupal requiere miembros del canal.');
      }
      const sala = this._salaGrupo(canalId);
      const p = sala?.get(uid);
      if (p) p.ultima_actividad_en = new Date().toISOString();
    }
    if (String(b.tipo) === 'oferta') {
      this._crearNotificaciones({
        empresaId, mensajeId: null, canalId: canalId || null,
        destinatarios: new Map([[destinoId, 'llamada']]),
        cuerpoParaEmail: 'Te están llamando en Conversaciones.',
        remitenteNombre: this._nombreUsuario(user),
        asuntoEmail: 'Llamada entrante en Conversaciones',
      });
    } else if (String(b.tipo) === 'colgar' && !canalId) {
      const ultima = this.notificacionRepo.query()
        .where('empresa_id', empresaId)
        .where('usuario_id', destinoId)
        .where('tipo', 'llamada')
        .where('leida', 0)
        .orderBy('id', 'DESC')
        .limit(1)
        .all()[0];
      if (ultima) {
        this.notificacionRepo.update(ultima.id, {
          titulo: 'Llamada perdida',
          cuerpo: `Llamada perdida de ${this._nombreUsuario(user)}`,
        }, user);
      }
    }
    this._publicarEvento({
      tipo: 'llamada',
      empresa_id: empresaId,
      canal_id: canalId,
      remitente_usuario_id: uid,
      destinatario_usuario_id: destinoId,
      senal: { tipo: String(b.tipo), video: Boolean(b.video), data: b.data ?? null },
    });
    return { ok: true };
  }


  _validarRespuesta(respondeAId, { canalId = null, par = null } = {}) {
    const id = Number(respondeAId || 0);
    if (!id) return null;
    const original = this.mensajeRepo.findById(id);
    if (!original) throw new Error('El mensaje al que respondés no existe.');
    if (canalId) {
      if (Number(original.canal_id || 0) !== Number(canalId)) throw new Error('La respuesta debe pertenecer a este canal.');
    } else if (par) {
      const mismoPar = [Number(original.remitente_usuario_id), Number(original.destinatario_usuario_id)]
        .sort().join('-') === [...par].map(Number).sort().join('-');
      if (original.canal_id || !mismoPar) throw new Error('La respuesta debe pertenecer a esta conversación.');
    }
    return id;
  }

  editarMensaje(user, id, b = {}) {
    const uid = this._validarParticipante(user);
    const msg = this.mensajeRepo.findById(Number(id));
    if (!msg || msg.borrado_en || Number(msg.remitente_usuario_id) !== uid) return null;
    const antiguedadMs = Date.now() - new Date(msg.creado_en || 0).getTime();
    if (!Number.isFinite(antiguedadMs) || antiguedadMs > 3600000) throw new Error('Solo podés editar mensajes de hasta una hora de antigüedad.');
    const cuerpo = String(b.cuerpo || '').trim();
    if (!cuerpo && !msg.adjunto_url) throw new Error('El cuerpo del mensaje es obligatorio.');
    const ahora = new Date().toISOString();
    this.edicionRepo.create({
      empresa_id: this._empresaActiva(user),
      mensaje_id: msg.id,
      cuerpo_anterior: msg.cuerpo || '',
      editado_por: uid,
      editado_en: ahora,
    }, user);
    this.mensajeRepo.update(msg.id, { cuerpo, editado_en: ahora }, user);
    if (msg.entidad_tipo) {
      this._registrarCambioDirecto({
        empresaId: this._empresaActiva(user), tipoEntidad: msg.entidad_tipo, entidadId: msg.entidad_id,
        accion: 'mensaje_editado', campo: 'mensaje', valorAnterior: msg.cuerpo, valorNuevo: cuerpo, usuarioId: uid,
      });
    }
    this._publicarEvento({
      tipo: 'mensaje_editado', empresa_id: this._empresaActiva(user),
      canal_id: msg.canal_id ? Number(msg.canal_id) : null,
      remitente_usuario_id: uid, destinatario_usuario_id: Number(msg.destinatario_usuario_id), mensaje_id: msg.id,
    });
    return this._conNombres(this.mensajeRepo.findById(msg.id));
  }

  _hiloEntidadQuery(empresaId, tipo, entidadId) {
    return this.mensajeRepo.query('m')
      .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre")
      .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
      .where('m.empresa_id', Number(empresaId))
      .where('m.entidad_tipo', String(tipo))
      .where('m.entidad_id', Number(entidadId))
      .orderBy('m.id', 'DESC');
  }

  listarMensajesEntidad(user, tipo, entidadId, { antesId = 0, limite = 100 } = {}) {
    const uid = this._validarParticipante(user);
    if (!tipo || !Number(entidadId)) return null;
    const limiteSeguro = Math.min(200, Math.max(1, Number(limite) || 100));
    const qb = this._hiloEntidadQuery(this._empresaActiva(user), tipo, entidadId);
    if (antesId) qb.where('m.id', '<', Number(antesId));
    const tomados = qb.limit(limiteSeguro + 1).all();
    const visiblesEntidad = tomados.slice(0, limiteSeguro).reverse();
    if (this._autoLeido(uid)) this._marcarVistos(user, visiblesEntidad);
    return {
      entidad: { tipo: String(tipo), id: Number(entidadId) },
      mensajes: this._conVistos(this._conReacciones(visiblesEntidad.map((m) => this._ocultarBorrado(m)), uid), uid),
      hay_mas: tomados.length > limiteSeguro,
    };
  }

  enviarMensajeEntidad(user, tipo, entidadId, b = {}) {
    const uid = this._validarParticipante(user);
    if (!tipo || !Number(entidadId)) throw new Error('El registro indicado no es válido.');
    const cuerpo = String(b.cuerpo || '').trim();
    const adjunto = this._adjuntoValido(b);
    if (!cuerpo && !adjunto.adjunto_url) throw new Error('El cuerpo del mensaje es obligatorio.');
    let respondeAId = null;
    if (b.responde_a_id) {
      const original = this.mensajeRepo.findById(Number(b.responde_a_id));
      if (!original || String(original.entidad_tipo || '') !== String(tipo) || Number(original.entidad_id) !== Number(entidadId)) {
        throw new Error('La respuesta debe pertenecer a este registro.');
      }
      respondeAId = original.id;
    }
    const id = this.mensajeRepo.create({
      remitente_usuario_id: uid,
      destinatario_usuario_id: uid,
      canal_id: null,
      responde_a_id: respondeAId,
      asunto: '',
      cuerpo,
      adjunto_url: adjunto.adjunto_url,
      adjunto_nombre: adjunto.adjunto_nombre,
      entidad_tipo: String(tipo),
      entidad_id: Number(entidadId),
      leido_en: new Date().toISOString(),
      creado_en: new Date().toISOString(),
    }, user);
    this._tocarConexion(user);
    this._registrarCambioDirecto({
      empresaId: this._empresaActiva(user), tipoEntidad: String(tipo), entidadId: Number(entidadId),
      accion: 'mensaje', campo: 'mensaje', valorAnterior: '', valorNuevo: cuerpo, usuarioId: uid,
    });
    this._publicarEvento({
      tipo: 'mensaje', empresa_id: this._empresaActiva(user), canal_id: null,
      remitente_usuario_id: uid, destinatario_usuario_id: uid, mensaje_id: id,
      entidad_tipo: String(tipo), entidad_id: Number(entidadId),
    });
    if (String(tipo) === 'tareas') {
      try {
        const tareaConv = new BaseRepository({ model: MODELS.tareas }).findById(Number(entidadId));
        const segIds = new BaseRepository({ model: MODELS.tarea_seguidores }).query().where('tarea_id', Number(entidadId)).all().map((x) => Number(x.usuario_id));
        this.notificarTarea({
          empresaId: this._empresaActiva(user), tareaId: Number(entidadId), tituloTarea: tareaConv?.titulo || '',
          destinatarios: [tareaConv?.responsable_id, ...segIds], actorId: uid, actorNombre: this._nombreUsuario(user),
          texto: `${this._nombreUsuario(user)} comentó en la tarea: ${cuerpo || adjunto.adjunto_nombre || 'un adjunto'}`,
        });
      } catch { /* la notificacion nunca debe romper el comentario */ }
    }
    return this._conNombres(this.mensajeRepo.findById(id));
  }

  notificarTarea({ empresaId = 1, tareaId = null, tituloTarea = '', destinatarios = [], actorId = null, actorNombre = '', texto = '' } = {}) {
    const dest = new Map();
    for (const d of destinatarios || []) {
      const idDest = Number(d);
      if (idDest && idDest !== Number(actorId || 0)) dest.set(idDest, 'tarea');
    }
    if (!dest.size || !tareaId) return [];
    const cuerpoNotif = String(texto || `Tarea «${tituloTarea}»`).slice(0, 300);
    return this._crearNotificaciones({
      empresaId: Number(empresaId) || 1, mensajeId: null, canalId: null, destinatarios: dest,
      cuerpoParaEmail: cuerpoNotif, remitenteNombre: actorNombre || '', asuntoEmail: 'Tarea actualizada',
      entidadTipo: 'tareas', entidadId: Number(tareaId), titulo: tituloTarea ? `Tarea: ${tituloTarea}` : 'Tarea', cuerpo: cuerpoNotif,
    });
  }

  _asegurarUsuarioBot() {
    const existente = this.usuarioRepo.query().where('username', 'vagnora.bot').get();
    if (existente) {
      if (existente.estado_presencia !== 'disponible') {
        try { this.usuarioRepo.update(existente.id, { estado_presencia: 'disponible' }); } catch { /* el bot sigue disponible en la vista */ }
        existente.estado_presencia = 'disponible';
      }
      return existente;
    }
    const id = this.usuarioRepo.create({
      username: 'vagnora.bot',
      nombre: 'Vagnora Bot',
      email: '',
      password_hash: 'sin-acceso',
      activo: 1,
      estado_presencia: 'disponible',
      estado_texto: 'Automatizaciones',
    });
    return this.usuarioRepo.findById(id);
  }

  enviarSistema({ empresaId = 1, destinatarioId = null, canalId = null, asunto = '', cuerpo = '', tipoNotificacion = 'recordatorio', adjuntoUrl = '', adjuntoNombre = '' } = {}) {
    const bot = this._asegurarUsuarioBot();
    if (!String(cuerpo || '').trim() && !asunto) return null;
    const id = this.mensajeRepo.create({
      remitente_usuario_id: bot.id,
      destinatario_usuario_id: destinatarioId ? Number(destinatarioId) : bot.id,
      canal_id: canalId ? Number(canalId) : null,
      asunto: String(asunto || '').slice(0, 120),
      cuerpo: String(cuerpo || '').trim(),
      adjunto_url: String(adjuntoUrl || ''),
      adjunto_nombre: String(adjuntoNombre || ''),
      leido_en: '',
      creado_en: new Date().toISOString(),
    });
    this._publicarEvento({
      tipo: 'mensaje', empresa_id: Number(empresaId) || 1,
      canal_id: canalId ? Number(canalId) : null,
      remitente_usuario_id: bot.id,
      destinatario_usuario_id: destinatarioId ? Number(destinatarioId) : null,
      mensaje_id: id,
    });
    if (destinatarioId) {
      this._crearNotificaciones({
        empresaId: Number(empresaId) || 1, mensajeId: id, canalId: canalId ? Number(canalId) : null,
        destinatarios: new Map([[Number(destinatarioId), tipoNotificacion]]),
        cuerpoParaEmail: cuerpo, remitenteNombre: 'Vagnora Bot', asuntoEmail: 'Recordatorio de Conversaciones',
      });
    }
    return this.mensajeRepo.findById(id);
  }

  _asegurarCanalSistema(empresaId, nombre = 'sistema') {
    const bot = this._asegurarUsuarioBot();
    let canal = this.canalRepo.query().where('empresa_id', Number(empresaId)).where('nombre', nombre).get();
    if (!canal) {
      const canalId = this.canalRepo.create({
        empresa_id: Number(empresaId), nombre, descripcion: 'Avisos automáticos del sistema', creado_por: bot.id, activo: 1,
      });
      const todos = this.usuarioRepo.query().select('id').all();
      for (const u of todos) {
        this.miembroRepo.create({
          empresa_id: Number(empresaId), canal_id: canalId, usuario_id: Number(u.id), leido_hasta_id: 0,
        });
      }
      canal = this.canalRepo.findById(canalId);
    }
    return canal;
  }

  asegurarCanalesPrincipales(empresaId = 1) {
    const empId = Number(empresaId) || 1;
    const bot = this._asegurarUsuarioBot();
    const resultado = {};
    const definiciones = [
      ['principal', 'Canal principal de la empresa'],
      ['avisos', 'Avisos automáticos del sistema'],
    ];
    for (const [nombre, descripcion] of definiciones) {
      let canal = this.canalRepo.query().where('empresa_id', empId).where('nombre', nombre).get();
      const existia = Boolean(canal);
      if (!canal) {
        const canalId = this.canalRepo.create({ empresa_id: empId, nombre, descripcion, creado_por: bot.id, activo: 1 });
        canal = this.canalRepo.findById(canalId);
      }
      const yaMiembros = new Set(this.miembroRepo.query().where('canal_id', canal.id).all().map((m) => Number(m.usuario_id)));
      const linkRepo = new BaseRepository({ model: MODELS.usuario_empresas });
      const linksEmpresa = new Set(linkRepo.query().where('empresa_id', empId).select('usuario_id').all().map((l) => Number(l.usuario_id)));
      const linksTodos = new Set(linkRepo.query().select('usuario_id').all().map((l) => Number(l.usuario_id)));
      const primeraEmpresa = new BaseRepository({ model: MODELS.empresas }).query().where('activa', 1).orderBy('id', 'ASC').limit(1).all()[0]?.id;
      const esDeLaEmpresa = (u) => linksEmpresa.has(Number(u.id)) || (!linksTodos.has(Number(u.id)) && Number(primeraEmpresa) === empId);
      const nuevos = [];
      for (const u of this.usuarioRepo.query().select('id', 'nombre', 'username', 'activo').all()) {
        if (Number(u.activo) === 0) continue;
        if (!esDeLaEmpresa(u)) continue;
        if (yaMiembros.has(Number(u.id))) continue;
        this.miembroRepo.create({ empresa_id: empId, canal_id: canal.id, usuario_id: Number(u.id), leido_hasta_id: 0 });
        if (Number(u.id) !== Number(bot.id)) nuevos.push(u);
      }
      resultado[nombre] = canal;
      if (nombre === 'avisos' && existia && nuevos.length) {
        const nombres = nuevos.slice(0, 3).map((u) => this._nombreUsuario(u)).join(', ');
        this.avisarATodos(`Se sumó al equipo: ${nombres}${nuevos.length > 3 ? ` y ${nuevos.length - 3} más` : ''}. ¡Bienvenidos!`, empId, { sinAsegurar: true });
      }
    }
    return resultado;
  }

  avisarATodos(texto, empresaId = 1, { sinAsegurar = false } = {}) {
    const empId = Number(empresaId) || 1;
    const canal = sinAsegurar
      ? this.canalRepo.query().where('empresa_id', empId).where('nombre', 'avisos').get()
      : this.asegurarCanalesPrincipales(empId).avisos;
    if (!canal) return null;
    const msg = this.enviarSistema({ empresaId: empId, canalId: canal.id, cuerpo: String(texto || '') });
    if (!msg) return null;
    const bot = this._asegurarUsuarioBot();
    const destinatarios = new Map();
    for (const m of this.miembroRepo.query().where('canal_id', canal.id).all()) {
      if (Number(m.usuario_id) !== Number(bot.id)) destinatarios.set(Number(m.usuario_id), 'recordatorio');
    }
    if (destinatarios.size) {
      this._crearNotificaciones({
        empresaId: empId, mensajeId: msg.id, canalId: canal.id, destinatarios,
        cuerpoParaEmail: String(texto || ''), remitenteNombre: 'Vagnora Bot', asuntoEmail: 'Aviso para todos',
      });
    }
    return msg;
  }

  notificarCicloSuscripcion(payload = {}, empresaId = 1) {
    try {
      const canal = this._asegurarCanalSistema(empresaId, 'suscripciones');
      const partes = [
        `Nueva cuota de suscripción generada (periodo ${payload.periodo || 'sin periodo'})`,
        payload.descripcion ? `Detalle: ${payload.descripcion}` : '',
        payload.total != null ? `Total: ${payload.total}` : '',
        payload.link_pago ? `Link de pago: ${payload.link_pago}` : '',
      ].filter(Boolean);
      return this.enviarSistema({ empresaId, canalId: canal.id, asunto: 'Suscripciones', cuerpo: partes.join('\n') });
    } catch { return null; }
  }

  crearRecordatorio(user, b = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const texto = String(b.texto || '').trim();
    if (!texto) throw new Error('El texto del recordatorio es obligatorio.');
    let vence = String(b.vence_en || '').trim();
    if (!vence && b.en_minutos) {
      vence = new Date(Date.now() + Math.max(1, Number(b.en_minutos)) * 60000).toISOString();
    }
    if (!vence || Number.isNaN(new Date(vence).getTime())) throw new Error('Indicá cuándo querés que te lo recuerde.');
    const mensajeId = b.mensaje_id ? Number(b.mensaje_id) : null;
    if (mensajeId) {
      const msg = this.mensajeRepo.findById(mensajeId);
      if (!msg) throw new Error('El mensaje indicado no existe.');
    }
    const id = this.recordatorioRepo.create({
      empresa_id: empresaId,
      usuario_id: uid,
      mensaje_id: mensajeId,
      texto: texto.slice(0, 500),
      vence_en: new Date(vence).toISOString(),
      hecho: 0,
      hecho_en: '',
    }, user);
    return this.recordatorioRepo.findById(id);
  }

  listarRecordatorios(user) {
    const uid = this._validarParticipante(user);
    return this.recordatorioRepo.query()
      .where('usuario_id', uid)
      .where('hecho', 0)
      .orderBy('vence_en', 'ASC')
      .limit(50)
      .all();
  }

  completarRecordatorio(user, id) {
    const uid = this._validarParticipante(user);
    const rec = this.recordatorioRepo.query().where('usuario_id', uid).where('id', Number(id)).get();
    if (!rec) return null;
    this.recordatorioRepo.update(rec.id, { hecho: 1, hecho_en: new Date().toISOString() }, user);
    return { ok: true };
  }

  procesarRecordatoriosVencidos() {
    const ahora = new Date().toISOString();
    const vencidos = this.recordatorioRepo.query()
      .where('hecho', 0)
      .where('vence_en', '<=', ahora)
      .orderBy('vence_en', 'ASC')
      .limit(100)
      .all();
    let procesados = 0;
    for (const rec of vencidos) {
      let cita = '';
      if (rec.mensaje_id) {
        const original = this.mensajeRepo.findById(Number(rec.mensaje_id));
        if (original) {
          const autor = this._nombreUsuario(this.usuarioRepo.findById(Number(original.remitente_usuario_id)));
          cita = `\nSobre el mensaje de ${autor}: ${(original.cuerpo || original.adjunto_nombre || '').slice(0, 200)}`;
        }
      }
      this.enviarSistema({
        empresaId: rec.empresa_id,
        destinatarioId: rec.usuario_id,
        asunto: 'Recordatorio',
        cuerpo: `${rec.texto}${cita}`,
      });
      this.recordatorioRepo.update(rec.id, { hecho: 1, hecho_en: ahora });
      procesados++;
    }
    return { procesados };
  }

  leerAdjuntoContenido(adjunto) {
    const crudo = fs.readFileSync(adjunto.ruta);
    return isEncryptedBuffer(crudo) ? decryptBuffer(crudo) : crudo;
  }

  guardarAdjuntoArchivo({ dataUrl = '', nombre = '', empresaId = null } = {}) {
    const match = String(dataUrl || '').match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      const err = new Error('Formato de adjunto inválido.');
      err.status = 400;
      throw err;
    }
    const mime = match[1].toLowerCase();
    const mimeBase = mime.split(';')[0].trim();
    const extPorMime = {
      'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
      'application/pdf': 'pdf', 'text/plain': 'txt', 'application/zip': 'zip',
      'application/x-zip-compressed': 'zip',
      'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a',
      'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
      'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'image/svg+xml': 'svg',
    };
    const ext = extPorMime[mimeBase] || extPorMime[mime];
    if (!ext) {
      const err = new Error('Tipo de archivo no permitido. Solo se aceptan imágenes, PDF, texto, ZIP y audio.');
      err.status = 400;
      throw err;
    }
    const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    const maxBytesAdjunto = getAdjuntoMaxBytes(empresaId);
    if (!buf.length || buf.length > maxBytesAdjunto) {
      const err = new Error(`El archivo está vacío o supera el máximo de ${Math.round(maxBytesAdjunto / (1024 * 1024))} MB.`);
      err.status = 400;
      throw err;
    }
    if (ext === 'pdf' && buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      const err = new Error('El contenido del archivo no corresponde a un PDF válido.');
      err.status = 400;
      throw err;
    }
    if (ext === 'webm' && !buf.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
      const err = new Error('El contenido del audio no es válido.');
      err.status = 400;
      throw err;
    }
    if (ext === 'ogg' && buf.subarray(0, 4).toString('ascii') !== 'OggS') {
      const err = new Error('El contenido del audio no es válido.');
      err.status = 400;
      throw err;
    }
    if (ext === 'zip' && !(buf[0] === 0x50 && buf[1] === 0x4B)) {
      const err = new Error('El contenido del archivo no corresponde a un ZIP válido.');
      err.status = 400;
      throw err;
    }
    fs.mkdirSync(UPLOADS_MENSAJES_DIR, { recursive: true });
    const stored = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(UPLOADS_MENSAJES_DIR, stored), encryptBuffer(buf));
    const nombreLimpio = path.basename(String(nombre || stored)).slice(0, 120);
    return { url: `/uploads/mensajes/${stored}`, nombre: nombreLimpio };
  }

  _esIpPrivada(ip) {
    if (net.isIPv4(ip)) {
      const [a, b] = ip.split('.').map(Number);
      return a === 10 || a === 127 || a === 0
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168)
        || (a === 169 && b === 254)
        || (a === 100 && b >= 64 && b <= 127);
    }
    const baja = ip.toLowerCase();
    return baja === '::1' || baja.startsWith('fe80:') || baja.startsWith('fc') || baja.startsWith('fd');
  }

  async _fetchPublico(urlCruda) {
    let actual = String(urlCruda || '').trim();
    for (let salto = 0; salto <= 3; salto++) {
      let u;
      try { u = new URL(actual); } catch {
        const err = new Error('La dirección indicada no es válida.');
        err.status = 400;
        throw err;
      }
      if (!['http:', 'https:'].includes(u.protocol) || (u.port && !['80', '443', u.port].includes(u.port))) {
        const err = new Error('Solo se aceptan direcciones web públicas por http o https.');
        err.status = 400;
        throw err;
      }
      const host = u.hostname.toLowerCase();
      if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
        const err = new Error('No se pueden previsualizar direcciones locales.');
        err.status = 400;
        throw err;
      }
      let direcciones = [];
      if (net.isIP(host)) direcciones = [{ address: host }];
      else direcciones = await dns.promises.lookup(host, { all: true }).catch(() => []);
      if (!direcciones.length || direcciones.some((d) => this._esIpPrivada(d.address))) {
        const err = new Error('No se puede previsualizar esa dirección.');
        err.status = 400;
        throw err;
      }
      const resp = await fetch(u.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
        headers: { 'User-Agent': 'VagnoraLinkPreview/1.0' },
      }).catch(() => null);
      if (!resp) {
        const err = new Error('No se pudo abrir el enlace.');
        err.status = 502;
        throw err;
      }
      if (resp.status >= 300 && resp.status < 400 && resp.headers.get('location') && salto < 3) {
        actual = new URL(resp.headers.get('location'), u).toString();
        continue;
      }
      return { resp, u };
    }
    const err = new Error('El enlace redirige demasiadas veces.');
    err.status = 400;
    throw err;
  }

  async obtenerPreviewLink(urlCruda) {
    const { resp, u } = await this._fetchPublico(urlCruda);
    const tipo = String(resp.headers.get('content-type') || '');
    if (!tipo.includes('text/html')) {
      return { url: u.toString(), titulo: u.hostname, descripcion: '', imagen: '', dominio: u.hostname };
    }
    const bufCrudo = Buffer.from(await resp.arrayBuffer().catch(() => new ArrayBuffer(0)));
    const texto = bufCrudo.subarray(0, 2 * 1024 * 1024).toString('utf8');
    const buscar = (re) => { const m = texto.match(re); return m ? m[1].trim().replace(/\s+/g, ' ').slice(0, 300) : ''; };
    const decodificar = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const buscarMeta = (propiedades) => {
      for (const prop of propiedades) {
        const a = buscar(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i'));
        if (a) return a;
        const b = buscar(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i'));
        if (b) return b;
      }
      return '';
    };
    const titulo = decodificar(buscarMeta(['og:title', 'twitter:title'])
      || buscar(/<title[^>]*>([^<]+)<\/title>/i));
    const descripcion = decodificar(buscarMeta(['og:description', 'twitter:description'])
      || buscar(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i));
    let imagen = decodificar(buscarMeta(['og:image', 'twitter:image']));
    if (imagen) { try { imagen = new URL(imagen, u).toString(); } catch { imagen = ''; } }
    const esYoutube = /(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname.toLowerCase()) || u.hostname.toLowerCase() === 'youtu.be';
    let embedPermitido;
    if (esYoutube) {
      const idYt = u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop() || '';
      if (/^[\w-]{6,20}$/.test(idYt)) {
        try {
          const destinoOembed = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${idYt}`)}&format=json`;
          const { resp: respOembed } = await this._fetchPublico(destinoOembed);
          embedPermitido = respOembed.ok;
        } catch { embedPermitido = true; }
      }
    }
    return { url: u.toString(), titulo: titulo || u.hostname, descripcion, imagen, dominio: u.hostname, ...(embedPermitido === undefined ? {} : { embedPermitido }) };
  }

  async obtenerPreviewImagen(urlCruda) {
    const { resp } = await this._fetchPublico(urlCruda);
    const tipo = String(resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!tipo.startsWith('image/')) {
      const err = new Error('La dirección indicada no es una imagen pública.');
      err.status = 400;
      throw err;
    }
    const buf = Buffer.from(await resp.arrayBuffer().catch(() => new ArrayBuffer(0)));
    if (!buf.length || buf.length > 2 * 1024 * 1024) {
      const err = new Error('La imagen está vacía o supera los 2 MB.');
      err.status = 400;
      throw err;
    }
    return { buf, contentType: tipo };
  }


  _ocultarBorrado(msg) {
    if (!msg || !msg.borrado_en) return msg;
    return { ...msg, cuerpo: '', adjunto_url: '', adjunto_nombre: '', borrado: true };
  }

  _autoLeido(uid) {
    const u = this.usuarioRepo.findById(Number(uid));
    return Number(u?.pref_auto_leido ?? 1) !== 0;
  }

  _marcarVistos(user, mensajes) {
    const uid = this._validarParticipante(user);
    const ahora = new Date().toISOString();
    for (const msg of mensajes || []) {
      if (!msg?.id || Number(msg.remitente_usuario_id) === uid) continue;
      try {
        const existente = this.vistoRepo.query().where('mensaje_id', Number(msg.id)).where('usuario_id', uid).get();
        if (!existente) {
          this.vistoRepo.create({
            empresa_id: Number(msg.empresa_id || this._empresaActiva(user)) || 1,
            mensaje_id: Number(msg.id),
            usuario_id: uid,
            visto_en: ahora,
          }, user);
        }
      } catch { /* el registro de vistos nunca debe romper la lectura */ }
    }
  }

  _conVistos(mensajes, uid) {
    return (mensajes || []).map((m) => {
      let filas = [];
      try { filas = this.vistoRepo.query().where('mensaje_id', Number(m.id)).all(); } catch { filas = []; }
      const deOtros = filas.filter((f) => Number(f.usuario_id) !== Number(m.remitente_usuario_id));
      return { ...m, visto: deOtros.length > 0, vistos_cantidad: deOtros.length };
    });
  }

  _conReacciones(mensajes, uid) {
    if (!mensajes.length) return mensajes;
    const ids = mensajes.map((m) => Number(m.id));
    const filas = this.reaccionRepo.query().whereIn('mensaje_id', ids).all();
    const porMensaje = new Map();
    for (const f of filas) {
      if (!porMensaje.has(Number(f.mensaje_id))) porMensaje.set(Number(f.mensaje_id), new Map());
      const porEmoji = porMensaje.get(Number(f.mensaje_id));
      const entrada = porEmoji.get(f.emoji) || { emoji: f.emoji, total: 0, mia: false };
      entrada.total++;
      if (Number(f.usuario_id) === Number(uid)) entrada.mia = true;
      porEmoji.set(f.emoji, entrada);
    }
    return mensajes.map((m) => ({
      ...m,
      reacciones: [...(porMensaje.get(Number(m.id))?.values() || [])].sort((a, b) => b.total - a.total),
    }));
  }

  _registrarCambioDirecto({ empresaId, tipoEntidad, entidadId, accion, campo = 'mensaje', valorAnterior = '', valorNuevo = '', usuarioId }) {
    try {
      const truncar = (v) => { const t = String(v ?? ''); return t.length > 200 ? `${t.slice(0, 200)}…` : t; };
      const accionMapa = { mensaje: 'creacion', mensaje_editado: 'actualizacion', mensaje_eliminado: 'estado' };
      this.cambioRepo.create({
        empresa_id: Number(empresaId) || 1,
        tipo_entidad: String(tipoEntidad),
        entidad_id: Number(entidadId),
        accion: accionMapa[accion] || 'actualizacion',
        campo,
        valor_anterior: truncar(valorAnterior),
        valor_nuevo: truncar(valorNuevo),
        usuario_id: usuarioId ? Number(usuarioId) : null,
        creado_en: new Date().toISOString(),
      });
    } catch { /* el historial nunca debe romper la operación principal */ }
  }

  _crearNotificaciones({ empresaId, mensajeId = null, canalId = null, destinatarios, cuerpoParaEmail = '', remitenteNombre = '', asuntoEmail = 'Nuevo mensaje en Conversaciones', entidadTipo = '', entidadId = null, titulo = '', cuerpo = '' }) {
    const creadas = [];
    for (const [destId, tipo] of destinatarios.entries()) {
      if (!destId) continue;
      try {
        const prefs = this._preferenciasDe(destId);
        if ((tipo === 'mencion' || tipo === 'todos') && !prefs.notificar_menciones) continue;
        const id = this.notificacionRepo.create({
          empresa_id: Number(empresaId) || 1,
          usuario_id: Number(destId),
          mensaje_id: mensajeId ? Number(mensajeId) : null,
          canal_id: canalId ? Number(canalId) : null,
          tipo: String(tipo || 'mencion'),
          entidad_tipo: String(entidadTipo || ''),
          entidad_id: entidadId ? Number(entidadId) : null,
          titulo: String(titulo || ''),
          cuerpo: String(cuerpo || ''),
          leida_en: '',
          creado_en: new Date().toISOString(),
        });
        creadas.push(id);
        const usuario = this.usuarioRepo.findById(Number(destId));
        if (usuario?.email && prefs.notificar_email) {
          this._enviarEmailNotificacion({
            email: usuario.email,
            nombre: this._nombreUsuario(usuario),
            asunto: asuntoEmail,
            texto: `Hola ${this._nombreUsuario(usuario)}:\n\n${remitenteNombre ? `${remitenteNombre} escribió: ` : ''}${String(cuerpoParaEmail || '').slice(0, 500)}\n\nAbrí Conversaciones para responder.`,
          });
        }
      } catch { /* la notificacion nunca debe romper el envio */ }
    }
    if (creadas.length) {
      const idsPush = [...destinatarios.keys()].map(Number).filter(Boolean);
      if (idsPush.length) {
        void defaultPushService.enviarAUsuarios(idsPush, {
          title: titulo || 'Conversaciones',
          body: String(cuerpo || cuerpoParaEmail || 'Tenés una notificación nueva').slice(0, 180),
          url: canalId ? `/mensajes/canal/${Number(canalId)}` : '/mensajes/bandeja',
          tag: 'vagnora-notificacion',
        }).catch(() => null);
      }
    }
    return creadas;
  }

  _enviarEmailNotificacion({ email, nombre = '', asunto, texto }) {
    (async () => {
      try {
        const mod = await import('../../base/services/mailService.js');
        await mod.defaultMailService.enviarMail({
          destinatario_email: email,
          destinatario_nombre: nombre,
          asunto,
          cuerpo_texto: texto,
        });
      } catch { /* sin SMTP configurado la notificacion por correo no sale */ }
    })();
  }

  _notificarMencionesCanal({ empresaId, mensajeId, canalId, autorId, cuerpo, user }) {
    try {
      const tokens = new Set([...String(cuerpo || '').matchAll(/@([\w.-]+)/gi)].map((m) => m[1].toLowerCase()));
      if (!tokens.size) return;
      const destinatarios = new Map();
      const miembros = this.miembroRepo.query().where('canal_id', Number(canalId)).all();
      if (tokens.has('todos')) {
        for (const m of miembros) {
          if (Number(m.usuario_id) !== Number(autorId)) destinatarios.set(Number(m.usuario_id), 'todos');
        }
      }
      if (tokens.size) {
        const usuarios = this.usuarioRepo.query().select('id', 'username').all();
        for (const u of usuarios) {
          if (u.username && tokens.has(String(u.username).toLowerCase()) && Number(u.id) !== Number(autorId)) {
            destinatarios.set(Number(u.id), 'mencion');
          }
        }
      }
      if (destinatarios.size) {
        this._crearNotificaciones({
          empresaId, mensajeId, canalId, destinatarios,
          cuerpoParaEmail: cuerpo,
          remitenteNombre: this._nombreUsuario(user),
          asuntoEmail: 'Te mencionaron en un canal',
        });
      }
    } catch { /* la notificacion nunca debe romper el envio */ }
  }

  _marcarNotificacionesLeidasDe(user, { deUsuarioId = null, tipoIn = null } = {}) {
    try {
      const uid = Number(user.id);
      const filas = this.notificacionRepo.query().where('usuario_id', uid).where('leida_en', '').all()
        .filter(n => {
          if (tipoIn && !tipoIn.includes(n.tipo)) return false;
          if (deUsuarioId && n.mensaje_id) {
            const msg = this.mensajeRepo.findById(Number(n.mensaje_id));
            return msg && Number(msg.remitente_usuario_id) === Number(deUsuarioId);
          }
          return true;
        });
      const ahora = new Date().toISOString();
      for (const n of filas) this.notificacionRepo.update(n.id, { leida_en: ahora }, user);
    } catch { /* best effort */ }
  }

  eliminarMensaje(user, id) {
    const uid = this._validarParticipante(user);
    const msg = this.mensajeRepo.findById(Number(id));
    if (!msg || msg.borrado_en) return null;
    let puede = Number(msg.remitente_usuario_id) === uid;
    if (!puede && msg.canal_id) {
      const canal = this.canalRepo.findById(Number(msg.canal_id));
      puede = Boolean(canal && Number(canal.creado_por) === uid);
    }
    if (!puede) return null;
    this.mensajeRepo.update(msg.id, { borrado_en: new Date().toISOString() }, user);
    if (msg.entidad_tipo) {
      this._registrarCambioDirecto({
        empresaId: this._empresaActiva(user), tipoEntidad: msg.entidad_tipo, entidadId: msg.entidad_id,
        accion: 'mensaje_eliminado', campo: 'mensaje', valorAnterior: msg.cuerpo, valorNuevo: '', usuarioId: uid,
      });
    }
    this._publicarEvento({
      tipo: 'mensaje_editado', empresa_id: this._empresaActiva(user),
      canal_id: msg.canal_id ? Number(msg.canal_id) : null,
      remitente_usuario_id: uid, destinatario_usuario_id: Number(msg.destinatario_usuario_id), mensaje_id: msg.id,
    });
    return { ok: true };
  }

  historialEdiciones(user, id) {
    this._validarParticipante(user);
    const msg = this.mensajeRepo.findById(Number(id));
    if (!msg || !this._puedeVer(msg, user)) return null;
    const versiones = this.edicionRepo.query()
      .where('mensaje_id', Number(id))
      .orderBy('id', 'DESC')
      .all()
      .map((e) => ({
        cuerpo_anterior: e.cuerpo_anterior,
        editado_en: e.editado_en,
        editado_por_nombre: this._nombreUsuario(this.usuarioRepo.findById(Number(e.editado_por))),
      }));
    return { versiones };
  }

  alternarReaccion(user, mensajeId, emoji) {
    const uid = this._validarParticipante(user);
    const msg = this.mensajeRepo.findById(Number(mensajeId));
    if (!msg || !this._puedeVer(msg, user)) return null;
    const limpio = String(emoji || '').trim();
    if (!limpio || [...limpio].length > 8) throw new Error('La reacción indicada no es válida.');
    const existente = this.reaccionRepo.query()
      .where('mensaje_id', Number(msg.id))
      .where('usuario_id', uid)
      .where('emoji', limpio)
      .get();
    if (existente) this.reaccionRepo.delete(existente.id);
    else {
      this.reaccionRepo.create({
        empresa_id: this._empresaActiva(user),
        mensaje_id: msg.id,
        usuario_id: uid,
        emoji: limpio,
      }, user);
    }
    return { ok: true, reacciones: this._conReacciones([msg], uid)[0].reacciones };
  }

  _contextoDe(user, msg) {
    if (msg.canal_id) {
      const canal = this.canalRepo.findById(Number(msg.canal_id));
      return { tipo: 'canal', id: Number(msg.canal_id), nombre: canal?.nombre || 'Canal' };
    }
    if (msg.entidad_tipo) {
      return { tipo: 'entidad', entidad_tipo: msg.entidad_tipo, entidad_id: Number(msg.entidad_id), nombre: `${msg.entidad_tipo} #${msg.entidad_id}` };
    }
    const otroId = Number(msg.remitente_usuario_id) === Number(user.id)
      ? Number(msg.destinatario_usuario_id) : Number(msg.remitente_usuario_id);
    const otro = this.usuarioRepo.findById(otroId);
    return { tipo: 'dm', id: otroId, nombre: this._nombreUsuario(otro) };
  }

  fijarMensaje(user, mensajeId) {
    const uid = this._validarParticipante(user);
    const msg = this.mensajeRepo.findById(Number(mensajeId));
    if (!msg || msg.borrado_en || !this._puedeVer(msg, user)) return null;
    const ctx = this._contextoDe(user, msg);
    const existente = this.fijadoRepo.query().where('mensaje_id', Number(msg.id)).get();
    if (existente) return { ok: true, ya_fijado: true };
    this.fijadoRepo.create({
      empresa_id: this._empresaActiva(user),
      mensaje_id: msg.id,
      canal_id: ctx.tipo === 'canal' ? ctx.id : null,
      contraparte_id: ctx.tipo === 'dm' ? ctx.id : null,
      entidad_tipo: ctx.tipo === 'entidad' ? ctx.entidad_tipo : '',
      entidad_id: ctx.tipo === 'entidad' ? ctx.entidad_id : null,
      fijado_por: uid,
      fijado_en: new Date().toISOString(),
    }, user);
    return { ok: true, ya_fijado: false };
  }

  desfijarMensaje(user, mensajeId) {
    const uid = this._validarParticipante(user);
    const fijado = this.fijadoRepo.query().where('mensaje_id', Number(mensajeId)).get();
    if (!fijado) return { ok: true };
    const msg = this.mensajeRepo.findById(Number(mensajeId));
    const esCreadorCanal = Boolean(msg?.canal_id && this.canalRepo.findById(Number(msg.canal_id))?.creado_por === uid);
    if (Number(fijado.fijado_por) !== uid && Number(msg?.remitente_usuario_id) !== uid && !esCreadorCanal) {
      const err = new Error('Solo quien fijó el mensaje, su autor o el creador del canal puede desfijarlo.');
      err.status = 403;
      throw err;
    }
    this.fijadoRepo.delete(fijado.id);
    return { ok: true };
  }

  listarFijados(user, { canalId = 0, usuarioId = 0, entidadTipo = '', entidadId = 0 } = {}) {
    const uid = this._validarParticipante(user);
    let filas;
    if (canalId) {
      if (!this._miembroDe(uid, canalId)) return null;
      filas = this.fijadoRepo.query().where('canal_id', Number(canalId)).orderBy('fijado_en', 'ASC').all();
    } else if (usuarioId) {
      const par = [uid, Number(usuarioId)].sort((a, b) => a - b);
      filas = this.fijadoRepo.query().where('contraparte_id', par[0]).all()
        .filter((f) => Number(f.contraparte_id) === par[0]);
      const conMensajes = [];
      for (const f of filas) {
        const msg = this.mensajeRepo.findById(Number(f.mensaje_id));
        if (!msg) continue;
        const parMsg = [Number(msg.remitente_usuario_id), Number(msg.destinatario_usuario_id)].sort((a, b) => a - b);
        if (parMsg.join('-') === par.join('-')) conMensajes.push(f);
      }
      filas = conMensajes;
    } else if (entidadTipo && entidadId) {
      filas = this.fijadoRepo.query()
        .where('entidad_tipo', String(entidadTipo))
        .where('entidad_id', Number(entidadId))
        .orderBy('fijado_en', 'ASC')
        .all();
    } else {
      return { fijados: [] };
    }
    const mensajes = filas.map((f) => {
      const msg = this.mensajeRepo.findById(Number(f.mensaje_id));
      if (!msg) return null;
      return {
        ...this._conNombres(msg),
        fijado_en: f.fijado_en,
        fijado_por_nombre: this._nombreUsuario(this.usuarioRepo.findById(Number(f.fijado_por))),
      };
    }).filter(Boolean);
    return { fijados: this._conReacciones(mensajes.map((m) => this._ocultarBorrado(m)), uid) };
  }

  registrarEscribiendo(user, b = {}) {
    const uid = this._validarParticipante(user);
    this._publicarEvento({
      tipo: 'escribiendo',
      empresa_id: this._empresaActiva(user),
      canal_id: b.canal_id ? Number(b.canal_id) : null,
      remitente_usuario_id: uid,
      destinatario_usuario_id: b.destinatario_usuario_id ? Number(b.destinatario_usuario_id) : null,
    });
    return { ok: true };
  }

  _clasificarMensaje(m) {
    const adj = String(m.adjunto_url || '').toLowerCase();
    if (/\.(png|jpe?g|webp|gif)$/.test(adj)) return 'imagen';
    if (/\.(webm|ogg|mp3|wav|m4a)$/.test(adj)) return 'audio';
    if (adj) return 'documento';
    if (/https?:\/\//i.test(m.cuerpo || '')) return 'enlace';
    return 'texto';
  }

  _normalizarTipoBusqueda(tipo) {
    const t = String(tipo || '').trim().toLowerCase();
    const mapa = { img: 'imagen', imagenes: 'imagen', audios: 'audio', doc: 'documento', documentos: 'documento', archivo: 'documento', archivos: 'documento', link: 'enlace', links: 'enlace', enlaces: 'enlace', text: 'texto' };
    return mapa[t] || t;
  }

  _idsPorNombreUsuario(texto) {
    const q = String(texto || '').trim().toLowerCase();
    if (!q) return null;
    const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const nq = norm(q);
    return new Set(this.usuarioRepo.query().select('id', 'nombre', 'username').all()
      .filter((u) => norm(`${u.nombre} ${u.username}`).includes(nq))
      .map((u) => Number(u.id)));
  }

  _filtrosBusquedaOk(m, { texto, desde, hasta, tipoNormalizado, idsDe }) {
    if (texto) {
      const haystack = `${m.cuerpo || ''} ${m.asunto || ''} ${m.adjunto_nombre || ''}`.toLowerCase();
      if (!haystack.includes(texto)) return false;
    }
    if (idsDe && !idsDe.has(Number(m.remitente_usuario_id))) return false;
    if (desde && String(m.creado_en || '') < String(desde)) return false;
    if (hasta && String(m.creado_en || '') > `${hasta}T23:59:59.999Z`) return false;
    if (tipoNormalizado && this._clasificarMensaje(m) !== tipoNormalizado) return false;
    return true;
  }

  buscarMensajes(user, { q = '', canalId = 0, usuarioId = 0, desde = '', hasta = '', limite = 50, de = '', tipo_mensaje = '' } = {}) {
    const uid = this._validarParticipante(user);
    const texto = String(q || '').trim().toLowerCase();
    const tipoNormalizado = this._normalizarTipoBusqueda(tipo_mensaje);
    if (!texto && !desde && !hasta && !usuarioId && !de && !tipoNormalizado) throw new Error('Escribí al menos 2 caracteres para buscar.');
    if (texto.length === 1) throw new Error('Escribí al menos 2 caracteres para buscar.');
    const empresaId = this._empresaActiva(user);
    const idsDe = usuarioId ? null : this._idsPorNombreUsuario(de);
    const misCanales = new Set(this.miembroRepo.query().where('usuario_id', uid).all().map((m) => Number(m.canal_id)));
    const filas = this.mensajeRepo.query('m')
      .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre")
      .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
      .where('m.empresa_id', empresaId)
      .orderBy('m.id', 'DESC')
      .limit(1000)
      .all()
      .filter((m) => !m.borrado_en)
      .filter((m) => this._filtrosBusquedaOk(m, { texto, desde, hasta, tipoNormalizado, idsDe }))
      .filter((m) => {
        if (canalId && Number(m.canal_id) !== Number(canalId)) return false;
        if (usuarioId && Number(m.remitente_usuario_id) !== Number(usuarioId)) return false;
        if (m.canal_id) return misCanales.has(Number(m.canal_id));
        if (m.entidad_tipo) return true;
        return Number(m.remitente_usuario_id) === uid || Number(m.destinatario_usuario_id) === uid;
      });
    const limiteSeguro = Math.min(100, Math.max(1, Number(limite) || 50));
    const resultados = filas.slice(0, limiteSeguro).map((m) => ({
      ...m,
      contexto: this._contextoDe(user, m),
    }));
    return { resultados, total: filas.length };
  }

  buscarEnConversacion(user, { tipo = '', id = 0, q = '', desde = '', hasta = '', de = '', tipo_mensaje = '' } = {}) {
    const uid = this._validarParticipante(user);
    const texto = String(q || '').trim().toLowerCase();
    const tipoNormalizado = this._normalizarTipoBusqueda(tipo_mensaje);
    if (!texto && !desde && !hasta && !de && !tipoNormalizado) throw new Error('Escribí un texto o un filtro como desde:, hasta:, de: o tipo:.');
    if (texto.length === 1) throw new Error('Escribí al menos 2 caracteres para buscar.');
    const empresaId = this._empresaActiva(user);
    const idsDe = this._idsPorNombreUsuario(de);
    let filas;
    if (tipo === 'canal') {
      const canal = this.canalRepo.findById(Number(id));
      if (!canal || !this._miembroDe(uid, canal.id)) return null;
      filas = this.mensajeRepo.query('m')
        .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre", "COALESCE(du.nombre, du.username, '') as destinatario_nombre")
        .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
        .leftJoin('usuarios', 'du', 'du.id', 'm.destinatario_usuario_id')
        .where('m.canal_id', Number(canal.id)).orderBy('m.id', 'DESC').limit(2000).all();
    } else {
      const otroId = Number(id);
      if (!otroId) return null;
      filas = this.mensajeRepo.query('m')
        .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre", "COALESCE(du.nombre, du.username, '') as destinatario_nombre")
        .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
        .leftJoin('usuarios', 'du', 'du.id', 'm.destinatario_usuario_id')
        .where('m.empresa_id', empresaId)
        .orderBy('m.id', 'DESC').limit(2000).all()
        .filter((msg) => !msg.canal_id && !msg.entidad_tipo && (
          (Number(msg.remitente_usuario_id) === uid && Number(msg.destinatario_usuario_id) === otroId)
          || (Number(msg.remitente_usuario_id) === otroId && Number(msg.destinatario_usuario_id) === uid)
        ));
    }
    const hallados = filas
      .filter((m) => !m.borrado_en)
      .filter((m) => this._filtrosBusquedaOk(m, { texto, desde, hasta, tipoNormalizado, idsDe }))
      .reverse();
    const conTodo = tipo === 'canal'
      ? this._conVistos(this._conEncuestas(this._conReacciones(hallados.map((m) => this._ocultarBorrado(m)), uid), uid), uid)
      : this._conVistos(this._conReacciones(hallados.map((m) => this._ocultarBorrado(m)), uid), uid);
    return { resultados: conTodo, total: conTodo.length };
  }

  listarNotificaciones(user, { soloNoLeidas = false } = {}) {
    const uid = this._validarParticipante(user);
    const filas = this.notificacionRepo.query()
      .where('usuario_id', uid)
      .orderBy('id', 'DESC')
      .limit(100)
      .all()
      .filter((n) => !soloNoLeidas || !n.leida_en);
    const notificaciones = filas.map((n) => {
      const msg = n.mensaje_id ? this.mensajeRepo.findById(Number(n.mensaje_id)) : null;
      const canal = n.canal_id ? this.canalRepo.findById(Number(n.canal_id)) : null;
      return {
        ...n,
        mensaje: msg ? this._ocultarBorrado(this._conNombres(msg)) : null,
        canal_nombre: canal?.nombre || '',
      };
    });
    const noLeidasTotal = this.notificacionRepo.query().where('usuario_id', uid).where('leida_en', '').count();
    return { notificaciones, no_leidas: noLeidasTotal };
  }

  marcarNotificacionLeida(user, id) {
    const uid = this._validarParticipante(user);
    const n = this.notificacionRepo.query().where('usuario_id', uid).where('id', Number(id)).get();
    if (!n) return null;
    if (!n.leida_en) this.notificacionRepo.update(n.id, { leida_en: new Date().toISOString() }, user);
    return { ok: true };
  }

  descartarNotificacion(user, id) {
    const uid = this._validarParticipante(user);
    const n = this.notificacionRepo.query().where('usuario_id', uid).where('id', Number(id)).get();
    if (!n) return null;
    this.notificacionRepo.delete(n.id);
    return { ok: true };
  }

  vaciarLeidas(user) {
    const uid = this._validarParticipante(user);
    const filas = this.notificacionRepo.query().where('usuario_id', uid).all()
      .filter((n) => n.leida_en);
    for (const n of filas) this.notificacionRepo.delete(n.id);
    return { ok: true, eliminadas: filas.length };
  }

  marcarTodasLeidas(user) {
    const uid = this._validarParticipante(user);
    const ahora = new Date().toISOString();
    for (const n of this.notificacionRepo.query().where('usuario_id', uid).where('leida_en', '').all()) {
      this.notificacionRepo.update(n.id, { leida_en: ahora }, user);
    }
    return { ok: true };
  }

  obtenerAdjunto(user, nombreArchivo) {
    const uid = this._validarParticipante(user);
    const nombre = path.basename(String(nombreArchivo || ''));
    if (!nombre || nombre !== String(nombreArchivo || '')) return null;
    const mensaje = this.mensajeRepo.query()
      .where('adjunto_url', 'LIKE', `%/${nombre}`)
      .limit(1)
      .get();
    if (!mensaje || !this._puedeVer(mensaje, user)) return null;
    const esImagenes = String(mensaje.adjunto_url || '').startsWith('/uploads/imagenes/');
    const dir = esImagenes
      ? (ENV.UPLOADS_DIR ? path.join(ENV.UPLOADS_DIR, 'imagenes') : path.join(__dirname, '..', '..', '..', 'uploads', 'imagenes'))
      : UPLOADS_MENSAJES_DIR;
    const ruta = path.join(dir, nombre);
    if (!path.resolve(ruta).startsWith(path.resolve(dir) + path.sep)) return null;
    if (!fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) return null;
    return { ruta, nombre: mensaje.adjunto_nombre || nombre };
  }


  async _responderComoBot(user, texto, { canalId = null } = {}) {
    try {
      const respuesta = await this.procesarComandoBot(user, texto);
      if (!respuesta) return;
      const cuerpo = typeof respuesta === 'string' ? respuesta : respuesta.cuerpo;
      const adjuntos = [];
      if (respuesta && typeof respuesta === 'object') {
        if (respuesta.adjunto?.dataUrl) {
          const guardado = this.guardarAdjuntoArchivo({ dataUrl: respuesta.adjunto.dataUrl, nombre: respuesta.adjunto.nombre, empresaId: this._empresaActiva(user) });
          adjuntos.push({ url: guardado.url, nombre: guardado.nombre });
        }
        if (Array.isArray(respuesta.adjuntos)) {
          for (const a of respuesta.adjuntos) if (a?.url) adjuntos.push({ url: a.url, nombre: a.nombre || 'Adjunto' });
        }
      }
      if (!adjuntos.length) adjuntos.push(null);
      adjuntos.forEach((adj, i) => {
        this.enviarSistema({
          empresaId: this._empresaActiva(user),
          ...(canalId ? { canalId: Number(canalId), destinatarioId: null } : { destinatarioId: Number(user.id) }),
          asunto: '',
          cuerpo: i === 0 ? cuerpo : '',
          tipoNotificacion: 'dm',
          adjuntoUrl: adj?.url || '',
          adjuntoNombre: adj?.nombre || '',
        });
      });
    } catch { /* el bot nunca debe tumbar el envio del usuario */ }
  }

  _svgComparativoBot({ titulo, subtitulo, columnas }) {
    const escXml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fmtDinero = (v) => '$ ' + Number(v || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const fmtPct = (v) => Number(v || 0).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
    const anchoCol = 172;
    const W = 196 + columnas.length * anchoCol + 16;
    const conceptos = [
      { label: 'Precio normal', valor: (c) => fmtDinero(c.precio_lista), fuerte: true },
      { label: 'Descuento', valor: (c) => (c.precio_lista - c.precio) > 0 ? fmtDinero(c.precio_lista - c.precio) : '-' },
      { label: 'Precio cobrado', valor: (c) => fmtDinero(c.precio), fuerte: true },
      { label: 'IIBB', valor: (c) => fmtDinero(c.iibb) },
      { label: 'Comisión', valor: (c) => fmtDinero(c.comision) },
      { label: 'Financiación', valor: (c) => fmtDinero(c.financiacion) },
      { label: 'Adquisición', valor: (c) => fmtDinero(c.adquisicion) },
      { label: 'Envío', valor: (c) => fmtDinero(c.envio) },
      { label: 'Gestión', valor: (c) => fmtDinero(c.gestion) },
      { label: 'Costo del producto', valor: (c) => fmtDinero(c.costo_civa) },
      { label: 'MARGEN', valor: (c) => fmtDinero(c.margen), margen: true },
      { label: 'Margen %', valor: (c) => fmtPct(c.margen_pct), margen: true },
    ];
    const altoFila = 30;
    const H = 92 + conceptos.length * altoFila + 14;
    let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
    out += `<rect width="${W}" height="${H}" fill="#ffffff"/>`;
    out += `<text x="16" y="30" font-family="Arial, sans-serif" font-size="20" font-weight="700" fill="#0f172a">${escXml(titulo)}</text>`;
    out += `<text x="16" y="52" font-family="Arial, sans-serif" font-size="12" fill="#64748b">${escXml(subtitulo)}</text>`;
    let header = `<rect x="8" y="62" width="${W - 16}" height="26" fill="#f1f5f9"/>`;
    header += `<text x="16" y="80" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#334155">Concepto</text>`;
    columnas.forEach((c, i) => {
      header += `<text x="${196 + i * anchoCol + anchoCol - 12}" y="80" text-anchor="end" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#334155">${escXml(String(c.nombre).slice(0, 24))}</text>`;
    });
    out += header;
    conceptos.forEach((concepto, ri) => {
      const y = 88 + ri * altoFila;
      if (ri % 2 === 0) out += `<rect x="8" y="${y}" width="${W - 16}" height="${altoFila}" fill="#f8fafc"/>`;
      out += `<text x="16" y="${y + 20}" font-family="Arial, sans-serif" font-size="13" ${concepto.fuerte || concepto.margen ? 'font-weight="700"' : ''} fill="#1e293b">${escXml(concepto.label)}</text>`;
      columnas.forEach((c, i) => {
        let fill = '#1e293b';
        let fondo = '';
        if (concepto.margen) {
          fill = c.margen_pct >= 20 ? '#166534' : c.margen_pct >= 10 ? '#854d0e' : '#991b1b';
          fondo = `<rect x="${196 + i * anchoCol}" y="${y}" width="${anchoCol}" height="${altoFila}" fill="${c.margen_pct >= 20 ? '#dcfce7' : c.margen_pct >= 10 ? '#fef9c3' : '#fee2e2'}"/>`;
        }
        out += fondo + `<text x="${196 + i * anchoCol + anchoCol - 12}" y="${y + 20}" text-anchor="end" font-family="Arial, sans-serif" font-size="13" ${concepto.fuerte || concepto.margen ? 'font-weight="700"' : ''} fill="${fill}">${escXml(concepto.valor(c))}</text>`;
      });
    });
    out += `</svg>`;
    return out;
  }

  _svgListaBot({ titulo, filas }) {
    const escXml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const W = 720;
    const altoFila = 28;
    const H = 64 + Math.max(1, filas.length) * altoFila + 16;
    let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
    out += `<rect width="${W}" height="${H}" fill="#ffffff"/>`;
    out += `<text x="16" y="30" font-family="Arial, sans-serif" font-size="19" font-weight="700" fill="#0f172a">${escXml(titulo)}</text>`;
    out += `<line x1="16" y1="42" x2="${W - 16}" y2="42" stroke="#e2e8f0" stroke-width="1"/>`;
    filas.forEach((fila, i) => {
      const y = 64 + i * altoFila;
      if (i % 2 === 0) out += `<rect x="8" y="${y - 18}" width="${W - 16}" height="${altoFila}" fill="#f1f5f9"/>`;
      out += `<text x="16" y="${y + 2}" font-family="Arial, sans-serif" font-size="13" fill="#1e293b">${escXml(String(fila).slice(0, 96))}</text>`;
    });
    out += `</svg>`;
    return out;
  }

  _svgCuadroBot({ categorias }) {
    const escXml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fmt = (n) => Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 });
    const W = 720;
    const filas = [];
    for (const cat of categorias || []) {
      filas.push({ tipo: 'categoria', texto: cat.categoria, total: cat.total });
      for (const item of cat.items || []) {
        item.variantes.forEach((v, i) => {
          filas.push({ tipo: 'variante', item: i === 0 ? item.item : '', variante: `${v.nombre}${v.sku ? ` (${v.sku})` : ''}`, total: v.disponible });
        });
        filas.push({ tipo: 'totalItem', item: `${item.item} — Total`, variante: '', total: item.total });
      }
    }
    const visibles = filas.slice(0, 44);
    const resto = filas.length - visibles.length;
    const altoFila = 24;
    const H = 64 + visibles.length * altoFila + (resto > 0 ? altoFila : 0) + 16;
    let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
    out += `<rect width="${W}" height="${H}" fill="#ffffff"/>`;
    out += `<text x="16" y="30" font-family="Arial, sans-serif" font-size="19" font-weight="700" fill="#0f172a">Cuadro de stock</text>`;
    out += `<text x="${W - 16}" y="30" text-anchor="end" font-family="Arial, sans-serif" font-size="12" fill="#64748b">Unidades disponibles</text>`;
    out += `<line x1="16" y1="42" x2="${W - 16}" y2="42" stroke="#e2e8f0" stroke-width="1"/>`;
    visibles.forEach((f, i) => {
      const y = 64 + i * altoFila;
      if (f.tipo === 'categoria') {
        out += `<rect x="8" y="${y - 18}" width="${W - 16}" height="${altoFila}" fill="#e2e8f0"/>`;
        out += `<text x="16" y="${y + 2}" font-family="Arial, sans-serif" font-size="13" font-weight="700" fill="#0f172a">${escXml(String(f.texto).slice(0, 60))}</text>`;
        out += `<text x="${W - 16}" y="${y + 2}" text-anchor="end" font-family="Arial, sans-serif" font-size="13" font-weight="700" fill="#0f172a">${escXml(fmt(f.total))}</text>`;
      } else if (f.tipo === 'totalItem') {
        out += `<text x="16" y="${y + 2}" font-family="Arial, sans-serif" font-size="13" font-weight="700" fill="#1e293b">${escXml(String(f.item).slice(0, 70))}</text>`;
        out += `<text x="${W - 16}" y="${y + 2}" text-anchor="end" font-family="Arial, sans-serif" font-size="13" font-weight="700" fill="#1e293b">${escXml(fmt(f.total))}</text>`;
      } else {
        out += `<text x="16" y="${y + 2}" font-family="Arial, sans-serif" font-size="13" fill="#334155">${escXml(String(f.item).slice(0, 34))}</text>`;
        out += `<text x="300" y="${y + 2}" font-family="Arial, sans-serif" font-size="13" fill="#334155">${escXml(String(f.variante).slice(0, 52))}</text>`;
        out += `<text x="${W - 16}" y="${y + 2}" text-anchor="end" font-family="Arial, sans-serif" font-size="13" fill="#334155">${escXml(fmt(f.total))}</text>`;
      }
    });
    if (resto > 0) {
      const y = 64 + visibles.length * altoFila;
      out += `<text x="16" y="${y + 2}" font-family="Arial, sans-serif" font-size="13" fill="#64748b">…y ${resto} filas más. Mirá el cuadro completo en Inventario → Cuadro de stock.</text>`;
    }
    out += `</svg>`;
    return out;
  }

  _svgBarrasBot({ titulo, series }) {
    const escXml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const W = 720; const H = 400; const margenIzq = 70; const margenDer = 16; const margenSup = 54; const margenInf = 44;
    const urlDatos = series[0]?.datos || [];
    const n = urlDatos.length || 1;
    const maxVal = Math.max(1, ...series.flatMap((sr) => sr.datos.map((d) => Number(d.valor) || 0)));
    const anchoPlot = W - margenIzq - margenDer;
    const altoPlot = H - margenSup - margenInf;
    const anchoGrupo = anchoPlot / n;
    const anchoBarra = Math.min(34, (anchoGrupo / Math.max(1, series.length)) * 0.72);
    const fmtVal = (v) => Number(v || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 });
    let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
    out += `<rect width="${W}" height="${H}" fill="#ffffff"/>`;
    out += `<text x="16" y="28" font-family="Arial, sans-serif" font-size="19" font-weight="700" fill="#0f172a">${escXml(titulo)}</text>`;
    for (let i = 0; i <= 4; i++) {
      const v = (maxVal * i) / 4;
      const y = margenSup + altoPlot - (v / maxVal) * altoPlot;
      out += `<line x1="${margenIzq}" y1="${y}" x2="${W - margenDer}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/><text x="${margenIzq - 8}" y="${y + 4}" text-anchor="end" font-family="Arial, sans-serif" font-size="11" fill="#64748b">${escXml(fmtVal(v))}</text>`;
    }
    series.forEach((sr, si) => {
      sr.datos.forEach((d, di) => {
        const valor = Math.max(0, Number(d.valor) || 0);
        const h = (valor / maxVal) * altoPlot;
        const x = margenIzq + di * anchoGrupo + (anchoGrupo - anchoBarra * series.length) / 2 + si * anchoBarra;
        const y = margenSup + altoPlot - h;
        if (h > 0) out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${anchoBarra.toFixed(1)}" height="${h.toFixed(1)}" fill="${escXml(sr.color)}"/>`;
      });
    });
    urlDatos.forEach((d, di) => {
      const x = margenIzq + di * anchoGrupo + anchoGrupo / 2;
      out += `<text x="${x.toFixed(1)}" y="${H - 18}" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="#334155">${escXml(d.etiqueta)}</text>`;
    });
    let lx = margenIzq;
    for (const sr of series) {
      out += `<rect x="${lx}" y="38" width="12" height="12" fill="${escXml(sr.color)}"/><text x="${lx + 17}" y="48" font-family="Arial, sans-serif" font-size="12" fill="#334155">${escXml(sr.nombre)}</text>`;
      lx += 140;
    }
    out += `</svg>`;
    return out;
  }

  listarStickers(user) {
    const uid = this._validarParticipante(user);
    const filas = this.stickerRepo.query().where('usuario_id', uid).orderBy('id', 'DESC').limit(200).all();
    return { stickers: filas.map((s) => ({ id: s.id, url: s.url, nombre: s.nombre || 'Sticker', creado_en: s.creado_en || '' })) };
  }

  guardarSticker(user, b = {}) {
    const uid = this._validarParticipante(user);
    const adjunto = this._adjuntoValido({ adjunto_url: b.url || b.adjunto_url || '', adjunto_nombre: b.nombre || '' });
    if (!adjunto.adjunto_url) throw new Error('El sticker necesita una imagen válida.');
    const existente = this.stickerRepo.query().where('usuario_id', uid).where('url', adjunto.adjunto_url).get();
    if (existente) return { id: existente.id, url: existente.url, nombre: existente.nombre, ya_guardado: true };
    const id = this.stickerRepo.create({
      empresa_id: this._empresaActiva(user),
      usuario_id: uid,
      url: adjunto.adjunto_url,
      nombre: adjunto.adjunto_nombre || 'Sticker',
      creado_en: new Date().toISOString(),
    }, user);
    return { id, url: adjunto.adjunto_url, nombre: adjunto.adjunto_nombre || 'Sticker' };
  }

  borrarSticker(user, id) {
    const uid = this._validarParticipante(user);
    const fila = this.stickerRepo.findById(Number(id));
    if (!fila || Number(fila.usuario_id) !== uid) return null;
    this.stickerRepo.delete(fila.id);
    return { ok: true };
  }

  _catalogoTopicos() {
    return WEBHOOK_EVENTS.filter((e) => e.id !== 'webhook.test').map((e) => ({ id: e.id, modulo: e.modulo, descripcion: e.descripcion }));
  }

  listarTopicos(user) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const suscripciones = this.topicoRepo.query().where('empresa_id', empresaId).where('usuario_id', uid).all()
      .map((s) => ({ id: s.id, topico: s.topico, canal_id: s.canal_id ? Number(s.canal_id) : null, destino_usuario_id: s.destino_usuario_id ? Number(s.destino_usuario_id) : null }));
    return { topicos: this._catalogoTopicos(), suscripciones };
  }

  suscribirTopico(user, b = {}) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const topico = String(b.topico || '').trim();
    if (!this._catalogoTopicos().some((t) => t.id === topico)) throw new Error('El tópico indicado no existe.');
    const canalId = b.canal_id ? Number(b.canal_id) : null;
    let destinoUsuarioId = b.destino_usuario_id ? Number(b.destino_usuario_id) : null;
    if (destinoUsuarioId === uid) destinoUsuarioId = null;
    if (canalId) {
      const canal = this.canalRepo.findById(canalId);
      if (!canal || !this._miembroDe(uid, canal.id)) throw new Error('Solo podés suscribir tópicos a canales donde sos miembro.');
    } else if (destinoUsuarioId) {
      const destino = this.usuarioRepo.findById(destinoUsuarioId);
      if (!destino || destino.username === 'vagnora.bot' || (destino.empresa_id && Number(destino.empresa_id) !== empresaId)) {
        throw new Error('La persona elegida no existe o no puede recibir tópicos.');
      }
    }
    const existente = this.topicoRepo.query().where('empresa_id', empresaId).where('usuario_id', uid).where('topico', topico).all()
      .find((s) => (s.canal_id ? Number(s.canal_id) : null) === canalId
        && (s.destino_usuario_id ? Number(s.destino_usuario_id) : null) === destinoUsuarioId);
    if (existente) return { id: existente.id, ya_suscripto: true };
    const id = this.topicoRepo.create({
      empresa_id: empresaId,
      usuario_id: uid,
      topico,
      canal_id: canalId,
      destino_usuario_id: destinoUsuarioId,
      creado_en: new Date().toISOString(),
    }, user);
    return { id, topico, canal_id: canalId, destino_usuario_id: destinoUsuarioId };
  }

  desuscribirTopico(user, id) {
    const uid = this._validarParticipante(user);
    const fila = this.topicoRepo.findById(Number(id));
    if (!fila || Number(fila.usuario_id) !== uid) return null;
    this.topicoRepo.delete(fila.id);
    return { ok: true };
  }

  notificarTopico(topico, payload = {}, empresaId = 1) {
    try {
      const subs = this.topicoRepo.query().where('empresa_id', Number(empresaId) || 1).where('topico', String(topico)).all();
      if (!subs.length) return { procesados: 0 };
      const info = this._catalogoTopicos().find((t) => t.id === topico);
      const lineas = [];
      const resumir = (obj, prefijo = '') => {
        if (!obj || typeof obj !== 'object') return;
        for (const [clave, valor] of Object.entries(obj)) {
          if (clave === 'user' || clave === 'password_hash') continue;
          if (valor && typeof valor === 'object' && !Array.isArray(valor)) { resumir(valor, prefijo); continue; }
          if (['string', 'number', 'boolean'].includes(typeof valor) && String(valor).trim()) {
            lineas.push(`${clave}: ${String(valor).slice(0, 120)}`);
          }
          if (lineas.length >= 6) return;
        }
      };
      resumir(payload);
      const cuerpo = lineas.length ? lineas.join('\n') : 'Se registró el evento en el sistema.';
      const vistos = new Set();
      let procesados = 0;
      for (const sub of subs) {
        const destinatarioReal = sub.destino_usuario_id ? Number(sub.destino_usuario_id) : Number(sub.usuario_id);
        const claveDestino = sub.canal_id ? `canal:${sub.canal_id}` : `dm:${destinatarioReal}`;
        if (vistos.has(claveDestino)) continue;
        vistos.add(claveDestino);
        try {
          this.enviarSistema({
            empresaId: Number(empresaId) || 1,
            destinatarioId: sub.canal_id ? null : destinatarioReal,
            canalId: sub.canal_id ? Number(sub.canal_id) : null,
            asunto: info ? `${info.modulo}: ${topico}` : String(topico),
            cuerpo,
            tipoNotificacion: 'mencion',
          });
          procesados++;
        } catch { /* un destino fallido no frena al resto */ }
      }
      return { procesados };
    } catch { return { procesados: 0 }; }
  }


  /** Catálogo Bot v2 (§15): herramientas de solo lectura para la IA del bot. */
  _catalogoHerramientasIa() {
    return [
      { nombre: 'stock_producto', descripcion: 'Stock disponible y mínimo de un producto buscado por nombre, SKU o código de barras', parametros: { consulta: 'texto a buscar' } },
      { nombre: 'ventas_periodo', descripcion: 'Cantidad y total de ventas confirmadas en un período', parametros: { desde: 'fecha AAAA-MM-DD (opcional, default hace 29 días)', hasta: 'fecha AAAA-MM-DD (opcional, default hoy)' } },
      { nombre: 'saldo_caja', descripcion: 'Saldo total y por cuenta de caja, bancos y billeteras', parametros: {} },
      { nombre: 'vencimientos', descripcion: 'Cheques de terceros por vencer y facturas por cobrar próximas a vencer', parametros: { dias: 'días hacia adelante (default 7, máximo 30)' } },
      { nombre: 'ordenes_activas', descripcion: 'Órdenes de producción activas, cantidad por estado y próximas a objetivo', parametros: {} },
      { nombre: 'resumen_hoy', descripcion: 'Resumen de hoy: ventas, compras y cajas abiertas', parametros: {} },
    ];
  }

  async _ejecutarHerramientaIa(nombre, args = {}, user) {
    const empresaId = this._empresaActiva(user);
    const exigir = (permiso) => {
      if (!hasPermission(user, permiso)) {
        throw new Error(`No tenés permiso para eso (${permiso}). Pedile a un administrador que te lo asigne.`);
      }
    };
    const repoDe = (model) => new BaseRepository({ model });
    const isoFecha = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const normTxt = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const esFechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

    if (nombre === 'stock_producto') {
      exigir('inventario.ver');
      const consulta = String(args.consulta || '').trim();
      if (!consulta) throw new Error('Falta el producto a consultar.');
      const q = normTxt(consulta);
      const virtuales = new Set(repoDe(MODELS.ubicaciones).query().select('id', 'codigo', 'tipo').all()
        .filter((u) => u.tipo === 'virtual' || String(u.codigo || '').startsWith('VIRT-'))
        .map((u) => Number(u.id)));
      const productos = repoDe(MODELS.productos).query().where('empresa_id', empresaId).limit(500).all()
        .filter((p) => normTxt(`${p.nombre} ${p.sku} ${p.codigo_barras}`).includes(q)).slice(0, 5);
      const quants = repoDe(MODELS.stock_quants).query().limit(5000).all();
      return {
        productos: productos.map((p) => {
          const disp = quants.filter((x) => Number(x.producto_id) === Number(p.id) && !virtuales.has(Number(x.ubicacion_id)))
            .reduce((acc, x) => acc + Number(x.cantidad || 0) - Number(x.cantidad_reservada || 0), 0);
          return {
            nombre: p.nombre, sku: p.sku || '', disponibles: disp,
            stock_minimo: Number(p.stock_minimo || 0),
            bajo_minimo: Number(p.stock_minimo || 0) > 0 && disp <= Number(p.stock_minimo || 0),
          };
        }),
      };
    }

    if (nombre === 'ventas_periodo') {
      exigir('ventas.ver');
      const hoy = new Date();
      const hasta = esFechaValida(args.hasta) ? String(args.hasta) : isoFecha(hoy);
      let desde = esFechaValida(args.desde) ? String(args.desde) : '';
      if (!desde) { const d = new Date(hoy); d.setDate(d.getDate() - 29); desde = isoFecha(d); }
      if (desde > hasta) throw new Error('La fecha desde no puede ser posterior a la fecha hasta.');
      const filas = repoDe(MODELS.ventas).query().where('empresa_id', empresaId)
        .whereBetween('fecha', [desde, hasta]).limit(10000).all()
        .filter((v) => ['Confirmada', 'Entregada'].includes(String(v.estado || '')));
      const total = Number(filas.reduce((a, v) => a + Number(v.total || 0), 0).toFixed(2));
      return {
        desde, hasta, cantidad: filas.length, total,
        ticket_promedio: filas.length ? Number((total / filas.length).toFixed(2)) : 0,
      };
    }

    if (nombre === 'saldo_caja') {
      exigir('tesoreria.ver');
      const cuentas = repoDe(MODELS.cuentas).query().where('empresa_id', empresaId).where('activa', 1).all();
      return {
        total: Number(cuentas.reduce((a, c) => a + Number(c.saldo_actual || 0), 0).toFixed(2)),
        cuentas: cuentas.slice(0, 10).map((c) => ({ nombre: c.nombre, tipo: c.tipo, moneda: c.moneda, saldo: Number(c.saldo_actual || 0) })),
      };
    }

    if (nombre === 'vencimientos') {
      const hoy = new Date();
      const hoyStr = isoFecha(hoy);
      const dias = Math.min(30, Math.max(0, Math.trunc(Number(args.dias) || 7)));
      const hastaD = new Date(hoy); hastaD.setDate(hastaD.getDate() + dias);
      const hastaStr = isoFecha(hastaD);
      const salida = { desde: hoyStr, hasta: hastaStr };
      let vioAlguno = false;
      if (hasPermission(user, 'tesoreria.ver')) {
        vioAlguno = true;
        const cheques = repoDe(MODELS.cheques).query()
          .where('origen', ORIGENES_CHEQUE.TERCEROS).where('estado', ESTADOS_CHEQUE.EN_CARTERA)
          .whereBetween('fecha_pago', [hoyStr, hastaStr]).orderBy('fecha_pago', 'ASC').limit(10).all();
        salida.cheques_terceros = cheques.map((c) => ({ numero: c.numero, fecha_pago: c.fecha_pago, monto: Number(c.monto || 0) }));
        salida.cheques_total = Number(cheques.reduce((a, c) => a + Number(c.monto || 0), 0).toFixed(2));
      }
      if (hasPermission(user, 'ventas.ver')) {
        vioAlguno = true;
        const ventas = repoDe(MODELS.ventas).query().where('empresa_id', empresaId)
          .whereIn('estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA])
          .whereBetween('fecha_vencimiento', [hoyStr, hastaStr]).orderBy('fecha_vencimiento', 'ASC').limit(1000).all();
        salida.facturas_por_cobrar = ventas.slice(0, 10)
          .map((v) => ({ numero: v.numero || `#${v.id}`, fecha_vencimiento: v.fecha_vencimiento, total: Number(v.total || 0) }));
        salida.facturas_cantidad = ventas.length;
      }
      if (!vioAlguno) throw new Error('No tenés permiso para eso (tesoreria.ver). Pedile a un administrador que te lo asigne.');
      return salida;
    }

    if (nombre === 'ordenes_activas') {
      exigir('produccion.ver');
      const plantillas = new Map(repoDe(MODELS.producto_plantillas).query().where('empresa_id', empresaId)
        .select('id', 'nombre').limit(2000).all().map((x) => [Number(x.id), x.nombre || '']));
      const activas = repoDe(MODELS.ordenes_produccion).query().where('empresa_id', empresaId).limit(5000).all()
        .filter((o) => !['Completada', 'Entregada', 'Cancelada', 'Anulada'].includes(String(o.estado || '')))
        .sort((a, b) => String(a.fecha_objetivo || '9999').localeCompare(String(b.fecha_objetivo || '9999')));
      const porEstado = {};
      for (const o of activas) porEstado[o.estado || 'Sin estado'] = (porEstado[o.estado || 'Sin estado'] || 0) + 1;
      return {
        cantidad: activas.length,
        por_estado: porEstado,
        proximas: activas.slice(0, 5).map((o) => ({
          codigo: o.codigo || `#${o.id}`, producto: plantillas.get(Number(o.plantilla_id)) || '',
          estado: o.estado || '', fecha_objetivo: o.fecha_objetivo || '',
        })),
      };
    }

    if (nombre === 'resumen_hoy') {
      exigir('ventas.ver');
      const hoyStr = isoFecha(new Date());
      const ventasHoy = repoDe(MODELS.ventas).query().where('empresa_id', empresaId).where('fecha', hoyStr).limit(10000).all()
        .filter((v) => ['Confirmada', 'Entregada'].includes(String(v.estado || '')));
      const salida = {
        ventas_hoy: {
          cantidad: ventasHoy.length,
          total: Number(ventasHoy.reduce((a, v) => a + Number(v.total || 0), 0).toFixed(2)),
        },
      };
      if (hasPermission(user, 'compras.ver')) {
        const comprasHoy = repoDe(MODELS.compras).query().where('empresa_id', empresaId).where('fecha', hoyStr).limit(10000).all()
          .filter((c) => String(c.estado || '') === 'Confirmado');
        salida.compras_hoy = {
          cantidad: comprasHoy.length,
          total: Number(comprasHoy.reduce((a, c) => a + Number(c.total || 0), 0).toFixed(2)),
        };
      }
      if (hasPermission(user, 'tesoreria.ver')) {
        const abiertas = repoDe(MODELS.caja_sesiones).query().where('empresa_id', empresaId).where('estado', 'Abierta').all();
        salida.cajas_abiertas = abiertas.length;
      }
      return salida;
    }

    throw new Error(`Herramienta no soportada: ${nombre}.`);
  }

  _mensajesParaIa(user, { tipo = '', id = 0 } = {}) {
    if (tipo === 'canal') {
      const det = this.listarMensajesCanal(user, Number(id), { limite: 50 });
      return det ? (det.mensajes || []) : null;
    }
    if (tipo === 'dm') {
      const det = this.listarHiloDM(user, Number(id), { limite: 50 });
      return det ? (det.mensajes || []) : null;
    }
    return null;
  }

  /** Resumen IA del hilo actual (§39): contexto acotado a los últimos 50 mensajes. */
  async resumirHiloIa(user, destino = {}) {
    const mensajes = this._mensajesParaIa(user, destino);
    if (!mensajes) return null;
    const resumen = await this.iaService.resumirHilo(user, mensajes);
    return { resumen, mensajes_usados: mensajes.length };
  }

  /** Borrador IA de respuesta (§39): texto editable, nunca envío automático. */
  async sugerirRespuestaIa(user, destino = {}) {
    const mensajes = this._mensajesParaIa(user, destino);
    if (!mensajes) return null;
    let miNombre = '';
    try {
      const u = user?.id ? this.usuarioRepo.findById(Number(user.id)) : null;
      miNombre = u ? this._nombreUsuario(u) : (user?.nombre || '');
    } catch { miNombre = user?.nombre || ''; }
    const borrador = await this.iaService.sugerirRespuesta(user, mensajes, { miNombre });
    return { borrador, mensajes_usados: mensajes.length };
  }

  async procesarComandoBot(user, textoCrudo) {
    const uid = this._validarParticipante(user);
    const empresaId = this._empresaActiva(user);
    const texto = String(textoCrudo || '').trim();
    const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const t = norm(texto).replace(/^\//, '').trim();
    const fmtN = (n) => {
      const v = Number(n || 0);
      return Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ',');
    };
    const fmtM = (n) => `$ ${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
    const repoDe = (model) => new BaseRepository({ model });
    const isoDia = (d) => d.toISOString().slice(0, 10);
    const deMiEmpresa = (f) => !f?.empresa_id || Number(f.empresa_id) === empresaId;
    const ubicVirtuales = new Set(repoDe(MODELS.ubicaciones).query().select('id', 'codigo', 'tipo').all()
      .filter((u) => u.tipo === 'virtual' || String(u.codigo || '').startsWith('VIRT-'))
      .map((u) => Number(u.id)));
    const dispDeProducto = (pid) => repoDe(MODELS.stock_quants).query().where('producto_id', pid).all()
      .filter((q) => !ubicVirtuales.has(Number(q.ubicacion_id)))
      .reduce((acc, x) => acc + Number(x.cantidad || 0) - Number(x.cantidad_reservada || 0), 0);
    const nombresContacto = () => {
      const mapa = new Map();
      for (const c of repoDe(MODELS.contactos).query().select('id', 'nombre', 'empresa_id').limit(2000).all()) {
        if (deMiEmpresa(c)) mapa.set(Number(c.id), c.nombre || '');
      }
      return mapa;
    };
    const argTrasPrefijo = (prefijo) => {
      const m = texto.match(new RegExp(`^/?${prefijo}\\s+(.+)$`, 'i'));
      return m ? m[1].trim() : '';
    };
    // Gate de permisos por comando: el bot responde con los datos del ERP,
    // así que exige el mismo permiso que la pantalla correspondiente.
    const puede = (permiso) => { try { return hasPermission(user, permiso); } catch { return false; } };
    const sinPermiso = (permiso) => `No tenés permiso para eso (${permiso}). Pedile a un administrador que te lo asigne.`;

    const totalesPorDia = (repo, desdeIso, estadosOk) => {
      const mapa = new Map();
      const filas = repo.query().where('empresa_id', empresaId).where('fecha', '>=', desdeIso).all()
        .filter((x) => estadosOk.includes(String(x.estado || '')));
      for (const f of filas) {
        const dia = String(f.fecha || '').slice(0, 10);
        mapa.set(dia, (mapa.get(dia) || 0) + Number(f.total || 0));
      }
      return mapa;
    };

    if (!t || ['hola', 'ayuda', 'menu', 'que podes hacer', 'que sabes hacer'].includes(t) || t.startsWith('que podes')) {
      return [
        'Hola, soy **Vagnora Bot**. Escribí cualquiera de estos comandos:',
        '',
        '**Stock e inventario**',
        '`stock <nombre o código>` — consultar stock',
        '`stock bajo` — productos en mínimo',
        '`resumen stock` — imagen general',
        '`cuadro stock` — imagen por categoría',
        '',
        '**Ventas, compras y caja**',
        '`ventas` · `compras` · `caja` · `costos` · `vencimientos`',
        '`venta <número, cliente o ID>` — buscar venta',
        '`compra <número, proveedor o ID>` — buscar compra',
        '',
        '**Producción y agenda**',
        '`orden <código, nombre o ID>` — ver orden',
        '`cronograma` · `agenda` · `calendario`',
        '',
        '**Personas y trabajo**',
        '`contacto <nombre, CUIT, email o ID>`',
        '`en linea` · `tareas` · `casos`',
        '',
        '**Gráficos y utilidades**',
        '`grafico flujo|costos|cronograma|calendario`',
        '`reporte <nombre>` · `tablero <nombre>` — informes guardados',
        '`resumen` · `hora` · `adjunto <texto>`',
        '`ia <pregunta>` — consulta libre (si IA está activa)',
        '',
        'En cualquier canal, escribime con **@vagnora.bot** seguido del comando.',
      ].join('\n');
    }

    if (t.startsWith('hora') || t.startsWith('fecha')) {
      const ahora = new Date();
      return `Son las ${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')} del ${ahora.toISOString().slice(0, 10)}.`;
    }

    if ((t.includes('resumen') && !t.includes('stock')) || t === 'dia' || t.includes('como va')) {
      const hoy = new Date().toISOString().slice(0, 10);
      const ventasHoy = new BaseRepository({ model: MODELS.ventas }).query()
        .where('empresa_id', empresaId)
        .where('fecha', hoy)
        .all()
        .filter((v) => ['Confirmada', 'Entregada'].includes(String(v.estado || '')));
      const comprasHoy = new BaseRepository({ model: MODELS.compras }).query()
        .where('empresa_id', empresaId)
        .where('fecha', hoy)
        .all()
        .filter((c) => String(c.estado || '') === 'Confirmado');
      const cajas = new BaseRepository({ model: MODELS.caja_sesiones }).query().where('empresa_id', empresaId).where('estado', 'Abierta').all();
      const casosAbiertos = new BaseRepository({ model: MODELS.casos }).query()
        .where('empresa_id', empresaId)
        .all()
        .filter((c) => !['Resuelto', 'Cerrado', 'Cancelado'].includes(String(c.estado || '')));
      const misTareas = new BaseRepository({ model: MODELS.tareas }).query()
        .where('empresa_id', empresaId)
        .where('responsable_id', uid)
        .all()
        .filter((x) => !['Completada', 'Cancelada'].includes(String(x.estado || '')));
      const secciones = ['**Resumen de hoy**'];
      if (puede('ventas.ver')) secciones.push(`Ventas: **${ventasHoy.length}** por ${fmtM(ventasHoy.reduce((a, v) => a + Number(v.total || 0), 0))}`);
      if (puede('compras.ver')) secciones.push(`Compras: **${comprasHoy.length}** por ${fmtM(comprasHoy.reduce((a, c) => a + Number(c.total || 0), 0))}`);
      if (puede('tesoreria.ver')) secciones.push(`Cajas abiertas: **${cajas.length}** (vendido ${fmtM(cajas.reduce((a, c) => a + Number(c.total_ventas || 0), 0))})`);
      if (puede('casos.ver')) secciones.push(`Casos abiertos: **${casosAbiertos.length}**`);
      secciones.push(`Tus tareas pendientes: **${misTareas.length}**`);
      return secciones.join('\n');
    }

    if (t.includes('vencimiento')) {
      if (!puede('ventas.ver')) return sinPermiso('ventas.ver');
      const hoy = new Date().toISOString().slice(0, 10);
      const filas = new BaseRepository({ model: MODELS.ventas }).query()
        .where('empresa_id', empresaId)
        .all()
        .filter((v) => ['Confirmada', 'Entregada'].includes(String(v.estado || '')) && String(v.fecha_vencimiento || '').slice(0, 10) >= hoy)
        .sort((a, b) => String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento)))
        .slice(0, 10);
      if (!filas.length) return 'No tenés ventas por cobrar con vencimiento próximo.';
      const lineas = filas.map((v) => `Vence ${String(v.fecha_vencimiento).slice(0, 10)}: **${fmtM(v.total)}** (${v.estado})`);
      return ['Próximos vencimientos por cobrar:', ...lineas].join('\n');
    }

    if (t.includes('stock bajo') || t.includes('poco stock')) {
      if (!puede('inventario.ver')) return sinPermiso('inventario.ver');
      const quantRepo = new BaseRepository({ model: MODELS.stock_quants });
      const productos = new BaseRepository({ model: MODELS.productos }).query()
        .where('empresa_id', empresaId)
        .limit(500)
        .all()
        .filter((p) => Number(p.stock_minimo || 0) > 0);
      const bajos = productos
        .map((p) => ({ p, disp: dispDeProducto(p.id) }))
        .filter((x) => x.disp <= Number(x.p.stock_minimo || 0))
        .slice(0, 10);
      if (!bajos.length) return 'Ningún producto está en o bajo su stock mínimo.';
      const lineas = bajos.map((x) => `**${x.p.nombre}**: ${fmtN(x.disp)} disponibles (mínimo ${fmtN(x.p.stock_minimo)})`);
      return ['Productos en o bajo mínimo:', ...lineas].join('\n');
    }

    if (t.startsWith('contacto')) {
      if (!puede('contactos.ver')) return sinPermiso('contactos.ver');
      const termino = texto.replace(/^\/?contactos?\s*/i, '').trim();
      if (!termino) return 'Escribí **contacto** seguido del nombre, CUIT, email o ID, por ejemplo: `contacto maria` o `contacto 42`.';
      const repo = repoDe(MODELS.contactos);
      let filas = [];
      if (/^\d+$/.test(termino.trim())) filas = repo.query().where('id', Number(termino)).all().filter(deMiEmpresa);
      if (!filas.length) {
        const q = norm(termino);
        filas = repo.query().orderBy('id', 'DESC').limit(2000).all()
          .filter((c) => deMiEmpresa(c) && norm(`${c.nombre || ''} ${c.razon_social || ''} ${c.cuit || ''} ${c.email || ''} ${c.telefono || ''}`).includes(q)).slice(0, 5);
      }
      if (!filas.length) return `No encontré contactos que coincidan con «${termino}».`;
      const lineas = filas.map((c) => `[**${c.nombre}**](/contactos/${c.id})${c.cuit ? ` · CUIT ${c.cuit}` : ''}${c.telefono ? ` · ${c.telefono}` : ''}${c.email ? ` · ${c.email}` : ''} · ID ${c.id}`);
      return [`Contactos para «${termino}»:`, ...lineas].join('\n');
    }

    if (t.startsWith('adjunto') || t.startsWith('archivo')) {
      const termino = texto.replace(/^\/?(?:adjuntos?|archivos?)\s*/i, '').trim();
      if (!termino) return 'Escribí **adjunto** seguido de un texto del nombre del archivo, por ejemplo: `adjunto remito`.';
      const q = norm(termino);
      const filas = this.mensajeRepo.query().where('empresa_id', empresaId)
        .where('adjunto_url', '<>', '')
        .orderBy('id', 'DESC').limit(1000).all()
        .filter((m) => this._puedeVer(m, user) && norm(`${m.adjunto_nombre || ''} ${m.cuerpo || ''} ${m.asunto || ''}`).includes(q))
        .slice(0, 3);
      if (!filas.length) return `No encontré adjuntos que coincidan con «${termino}» en tus conversaciones.`;
      return {
        cuerpo: `Encontré **${filas.length}** adjunto(s) para «${termino}». Te los mando acá abajo:`,
        adjuntos: filas.map((m) => ({ url: m.adjunto_url, nombre: m.adjunto_nombre || 'Adjunto' })),
      };
    }

    if (t.startsWith('reporte') || t.startsWith('tablero')) {
      const esTablero = t.startsWith('tablero');
      const termino = texto.replace(/^\/?(?:reportes?|tableros?)\s*/i, '').trim();
      const modBi = await import('../../base/services/reportesBiService.js');
      const svcBi = modBi.defaultReportesBiService;
      const buscarPorNombre = (filas) => {
        const q = norm(termino);
        return filas.find((f) => norm(f.nombre || '') === q) || filas.find((f) => norm(f.nombre || '').includes(q)) || null;
      };
      const armarAdjuntoBi = (nombre, svg) => ({ dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`, nombre });
      const fmtValorBot = (v) => {
        if (v === null || v === undefined || v === '') return '—';
        return Number.isFinite(Number(v)) && typeof v === 'number' ? fmtN(v) : String(v);
      };
      try {
        if (!esTablero) {
          const disponibles = svcBi.listarDefiniciones(user);
          if (!termino) {
            const nombres = disponibles.slice(0, 10).map((d) => `**${d.nombre}**`).join(' · ');
            return `Escribí **reporte** seguido del nombre, por ejemplo: \`reporte ${disponibles[0]?.nombre || 'Ventas por canal'}\`. Disponibles: ${nombres || 'ninguno todavía (crealos en Configuración → Reportes a medida)'}.`;
          }
          const def = buscarPorNombre(disponibles);
          if (!def) return `No encontré un reporte guardado que coincida con «${termino}». Disponibles: ${disponibles.slice(0, 10).map((d) => `**${d.nombre}**`).join(' · ') || 'ninguno'}.`;
          const res = svcBi.ejecutarDefinicion(Number(def.id), user);
          const columnas = res.columnas || [];
          const lineas = columnas.length
            ? (res.filas || []).slice(0, 12).map((f) => columnas.map((c) => `${c.label || c.campo}: ${fmtValorBot(f[c.campo])}`).join(' · '))
            : [];
          const cuerpo = [`**${def.nombre}** (${res.filas.length} fila(s)):`, ...lineas].join('\n');
          const catCampo = columnas[0]?.campo;
          const seriesCols = columnas.slice(1).filter((c) => (res.filas || []).some((f) => Number.isFinite(Number(f[c.campo])))).slice(0, 2);
          if (catCampo && seriesCols.length && (res.filas || []).length) {
            const svg = this._svgBarrasBot({
              titulo: String(def.nombre).slice(0, 60),
              series: seriesCols.map((c, i) => ({
                nombre: c.label || c.campo,
                color: ['#2563eb', '#16a34a'][i] || '#2563eb',
                datos: (res.filas || []).slice(0, 14).map((f) => ({ etiqueta: String(f[catCampo] ?? '').slice(0, 14), valor: Number(f[c.campo]) || 0 })),
              })),
            });
            return { cuerpo, adjunto: armarAdjuntoBi('reporte.svg', svg) };
          }
          return cuerpo;
        }

        const disponibles = svcBi.listarTableros();
        if (!termino) {
          const nombres = disponibles.slice(0, 10).map((d) => `**${d.nombre}**`).join(' · ');
          return `Escribí **tablero** seguido del nombre, por ejemplo: \`tablero ${disponibles[0]?.nombre || 'Panel del dueño'}\`. Disponibles: ${nombres || 'ninguno todavía (crealos en Tableros e informes)'}.`;
        }
        const tab = buscarPorNombre(disponibles);
        if (!tab) return `No encontré un tablero que coincida con «${termino}». Disponibles: ${disponibles.slice(0, 10).map((d) => `**${d.nombre}**`).join(' · ') || 'ninguno'}.`;
        const res = svcBi.ejecutarTablero(Number(tab.id), user);
        const lineas = [];
        const filasSvg = [];
        for (const w of res.widgets || []) {
          if (w.error) { lineas.push(`**${w.titulo}**: no se pudo cargar (${w.error})`); continue; }
          if (w.tipo === 'kpi') {
            const v = fmtValorBot(w.valor);
            lineas.push(`**${w.titulo}**: ${v}`);
            filasSvg.push(`${w.titulo}: ${v}`);
          } else {
            const columnas = w.columnas || [];
            lineas.push(`**${w.titulo}**: ${w.total ?? (w.filas || []).length} fila(s)`);
            for (const f of (w.filas || []).slice(0, 3)) {
              const lineaFila = columnas.map((c) => `${c.label || c.campo}: ${fmtValorBot(f[c.campo])}`).join(' · ');
              lineas.push(`- ${lineaFila}`);
              if (filasSvg.length < 14) filasSvg.push(`${w.titulo}: ${lineaFila}`);
            }
          }
        }
        const cuerpo = [`**${res.tablero?.nombre || tab.nombre}**:`, ...lineas].join('\n');
        if (filasSvg.length) {
          const svg = this._svgListaBot({ titulo: String(res.tablero?.nombre || tab.nombre).slice(0, 60), filas: filasSvg.slice(0, 14) });
          return { cuerpo, adjunto: armarAdjuntoBi('tablero.svg', svg) };
        }
        return cuerpo;
      } catch (err) {
        return `No pude ejecutar el ${esTablero ? 'tablero' : 'reporte'}: ${String(err?.message || err)}`;
      }
    }

    const comparativoCostosBot = async () => {
      const modCostos = await import('../../mrp/services/costoConsolidadoService.js');
      const res = modCostos.defaultCostoConsolidadoService.calcularConsolidado({ canal: 'web', cuotas: 6 });
      const porPlantilla = new Map();
      for (const f of (res.filas || [])) {
        const k = f.plantilla_nombre || f.nombre || 'Sin modelo';
        if (!porPlantilla.has(k)) porPlantilla.set(k, []);
        porPlantilla.get(k).push(f);
      }
      const prom = (grupo, key) => grupo.length ? grupo.reduce((s2, r) => s2 + Number(r[key] || 0), 0) / grupo.length : 0;
      const columnas = [...porPlantilla.entries()].map(([nombre, grupo]) => ({
        nombre,
        precio_lista: prom(grupo, 'precio_lista'), precio: prom(grupo, 'precio'),
        iibb: prom(grupo, 'iibb'), comision: prom(grupo, 'comision'), financiacion: prom(grupo, 'financiacion'),
        adquisicion: prom(grupo, 'adquisicion'), envio: prom(grupo, 'envio'), gestion: prom(grupo, 'gestion'),
        costo_civa: prom(grupo, 'costo_civa'), margen: prom(grupo, 'margen'), margen_pct: prom(grupo, 'margen_pct'),
      })).sort((a, b) => b.precio - a.precio);
      return { res, columnas };
    };

    if (t.startsWith('grafico') || t.startsWith('imagen') || t === 'stock actual' || t === 'resumen stock' || t === 'imagen stock' || t === 'cuadro stock') {
      const tipo = (t === 'stock actual' || t === 'resumen stock' || t === 'imagen stock')
        ? 'stock'
        : norm(texto.replace(/^\/?(?:grafico|imagen)\s*/i, '').trim()).split(/\s+/)[0] || '';
      const hoyDate = new Date();
      const desdeDe = (dias) => { const d = new Date(hoyDate); d.setDate(d.getDate() - dias); return isoDia(d); };
      const dias14 = Array.from({ length: 14 }, (_, i) => { const d = new Date(hoyDate); d.setDate(d.getDate() - (13 - i)); return isoDia(d); });
      const etiquetaDia = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
      const armarAdjunto = (nombre, svg) => ({ dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`, nombre });
      if (tipo === 'flujo' || tipo === 'caja') {
        if (!puede('tesoreria.ver')) return sinPermiso('tesoreria.ver');
        const desde = desdeDe(13);
        const ventasPorDia = totalesPorDia(repoDe(MODELS.ventas), desde, ['Confirmada', 'Entregada']);
        const comprasPorDia = totalesPorDia(repoDe(MODELS.compras), desde, ['Confirmado']);
        const svg = this._svgBarrasBot({
          titulo: 'Flujo de caja — ventas vs compras (14 días)',
          series: [
            { nombre: 'Ventas', color: '#2563eb', datos: dias14.map((d) => ({ etiqueta: etiquetaDia(d), valor: ventasPorDia.get(d) || 0 })) },
            { nombre: 'Compras', color: '#16a34a', datos: dias14.map((d) => ({ etiqueta: etiquetaDia(d), valor: comprasPorDia.get(d) || 0 })) },
          ],
        });
        return { cuerpo: 'Acá va el gráfico de flujo de caja de los últimos 14 días.', adjunto: armarAdjunto('grafico-flujo.svg', svg) };
      }
      if (tipo === 'costos' || tipo === 'margen') {
        if (!puede('inventario.ver')) return sinPermiso('inventario.ver');
        const { res: resCostos, columnas: colsCostos } = await comparativoCostosBot();
        if (!colsCostos.length) return 'No hay productos con precio para armar el comparativo de costos.';
        const svg = this._svgComparativoBot({
          titulo: 'Web / Mercado Pago · 6 cuota(s) — Comparativo de costos',
          subtitulo: `Verde desde ${Number(resCostos.config?.margen_verde_min_pct ?? 20)}% · Amarillo desde ${Number(resCostos.config?.margen_amarillo_min_pct ?? 10)}%`,
          columnas: colsCostos.slice(0, 4),
        });
        return { cuerpo: `Acá va el comparativo de costos por modelo (promedios, canal Web · 6 cuotas): **${colsCostos.length}** modelos, margen promedio **${Number(resCostos.resumen?.margen_promedio_pct || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%**.`, adjunto: armarAdjunto('comparativo-costos.svg', svg) };
      }
      if (tipo === 'cronograma' || tipo === 'ordenes') {
        if (!puede('produccion.ver')) return sinPermiso('produccion.ver');
        const plantillasCron = new Map(repoDe(MODELS.producto_plantillas).query().select('id', 'nombre').limit(2000).all().filter(deMiEmpresa).map((x) => [Number(x.id), x.nombre || '']));
        const activas = repoDe(MODELS.ordenes_produccion).query().where('empresa_id', empresaId).all()
          .filter((o) => !['Completada', 'Entregada', 'Cancelada', 'Anulada'].includes(String(o.estado || '')))
          .sort((a, b) => String(a.fecha_objetivo || '9999').localeCompare(String(b.fecha_objetivo || '9999')));
        if (!activas.length) return 'No hay órdenes de producción activas para listar.';
        const filasCron = activas.slice(0, 14).map((o) => `${o.codigo || `#${o.id}`} · ${plantillasCron.get(Number(o.plantilla_id)) || 'Producto'} · ${o.estado || 'Sin estado'}${o.cantidad ? ` · ${o.cantidad} uds` : ''}${o.fecha_objetivo ? ` · objetivo ${String(o.fecha_objetivo).slice(0, 10)}` : ''}`);
        const svg = this._svgListaBot({ titulo: 'Cronograma — órdenes activas', filas: filasCron });
        return { cuerpo: `Acá va el cronograma: **${activas.length}** órdenes activas ordenadas por fecha objetivo.`, adjunto: armarAdjunto('cronograma.svg', svg) };
      }
      if (tipo === 'calendario' || tipo === 'agenda') {
        if (!puede('proyectos.ver')) return sinPermiso('proyectos.ver');
        const mod = await import('../../proyectos/services/eventoService.js');
        const desde = isoDia(hoyDate);
        const hastaDate = new Date(hoyDate); hastaDate.setDate(hastaDate.getDate() + 13);
        const eventos = (mod.defaultProyectoEventoService.getCalendarioUnificado({ desde, hasta: isoDia(hastaDate) }) || [])
          .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).slice(0, 14);
        if (!eventos.length) return 'No tenés eventos en el calendario en los próximos 14 días.';
        const filasCal = eventos.map((e) => `${String(e.fecha || '').slice(0, 10)} — ${e.titulo || 'Evento'}${e.proyecto_nombre ? ` (${e.proyecto_nombre})` : ''}${e.responsable_nombre ? ` · ${e.responsable_nombre}` : ''}`);
        const svg = this._svgListaBot({ titulo: 'Calendario — próximos 14 días', filas: filasCal });
        return { cuerpo: `Acá va el calendario: **${eventos.length}** eventos de los próximos 14 días.`, adjunto: armarAdjunto('calendario.svg', svg) };
      }
      if (tipo === 'cuadro') {
        if (!puede('inventario.ver')) return sinPermiso('inventario.ver');
        const { getCuadroStock } = await import('../../inventario/services/stockProyeccionHelper.js');
        const cuadro = getCuadroStock();
        if (!cuadro.categorias.length) return 'No hay productos con existencias para armar el cuadro de stock.';
        const svg = this._svgCuadroBot({ categorias: cuadro.categorias });
        return {
          cuerpo: `Acá va el cuadro de stock por categoría: **${cuadro.items_total}** ítems, **${cuadro.variantes_total}** variantes y **${fmtN(cuadro.total_general)}** unidades disponibles.`,
          adjunto: armarAdjunto('cuadro-stock.svg', svg),
        };
      }
      if (tipo === 'stock' || tipo === 'existencias' || tipo === 'inventario') {
        if (!puede('inventario.ver')) return sinPermiso('inventario.ver');
        const quantRepo = new BaseRepository({ model: MODELS.stock_quants });
        const productos = new BaseRepository({ model: MODELS.productos }).query()
          .limit(500)
          .all()
          .filter(deMiEmpresa);
        const conDisp = productos
          .map((p) => ({ p, disp: dispDeProducto(p.id) }))
          .filter((x) => x.disp > 0)
          .sort((a, b) => b.disp - a.disp);
        if (!conDisp.length) return 'No hay productos con existencias disponibles para graficar.';
        const top = conDisp.slice(0, 12);
        const bajosMinimo = productos.filter((p) => Number(p.stock_minimo || 0) > 0).length;
        const svg = this._svgBarrasBot({
          titulo: 'Stock actual — unidades disponibles por producto',
          series: [{ nombre: 'Disponible', color: '#2563eb', datos: top.map((x) => ({ etiqueta: String(x.p.nombre || x.p.codigo || '').slice(0, 14), valor: x.disp })) }],
        });
        const unidades = conDisp.reduce((acc, x) => acc + x.disp, 0);
        return {
          cuerpo: `Acá va el resumen de stock actual: **${conDisp.length}** productos con existencias (${fmtN(unidades)} unidades disponibles) y **${bajosMinimo}** con stock mínimo definido. Te muestro los 12 con más unidades.`,
          adjunto: armarAdjunto('grafico-stock.svg', svg),
        };
      }
      return 'Puedo graficarte: **grafico flujo**, **grafico costos**, **grafico cronograma**, **grafico calendario**, **grafico stock** o **grafico cuadro**.';
    }

    if (t === 'cronograma') {
      if (!puede('produccion.ver')) return sinPermiso('produccion.ver');
      const plantillasCronTxt = new Map(repoDe(MODELS.producto_plantillas).query().select('id', 'nombre').limit(2000).all().filter(deMiEmpresa).map((x) => [Number(x.id), x.nombre || '']));
      const activasTxt = repoDe(MODELS.ordenes_produccion).query().where('empresa_id', empresaId).all()
        .filter((o) => !['Completada', 'Entregada', 'Cancelada', 'Anulada'].includes(String(o.estado || '')))
        .sort((a, b) => String(a.fecha_objetivo || '9999').localeCompare(String(b.fecha_objetivo || '9999')));
      if (!activasTxt.length) return 'No hay órdenes de producción activas.';
      const lineasCronTxt = activasTxt.slice(0, 12).map((o) => `**${o.codigo || `#${o.id}`}** ${plantillasCronTxt.get(Number(o.plantilla_id)) || 'Producto'} (${o.estado || 'sin estado'})${o.cantidad ? ` · ${o.cantidad} uds` : ''}${o.fecha_objetivo ? ` · objetivo ${String(o.fecha_objetivo).slice(0, 10)}` : ''}`);
      if (activasTxt.length > 12) lineasCronTxt.push(`…y ${activasTxt.length - 12} más. Escribí **grafico cronograma** para verlas todas en imagen.`);
      return [`Cronograma de producción: **${activasTxt.length}** órdenes activas.`, ...lineasCronTxt].join('\n');
    }

    if (t === 'costos' || t === 'margen') {
      if (!puede('inventario.ver')) return sinPermiso('inventario.ver');
      const { columnas: colsCostosTxt } = await comparativoCostosBot();
      if (!colsCostosTxt.length) return 'No hay productos con precio para armar el comparativo de costos.';
      const lineasCostosTxt = colsCostosTxt.map((c) => `**${c.nombre}**: precio ${fmtM(c.precio)} · costo ${fmtM(c.costo_civa)} · margen **${fmtM(c.margen)} (${Number(c.margen_pct).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%)**`);
      return ['Comparativo de costos por modelo (promedios, Web · 6 cuotas):', ...lineasCostosTxt, 'Escribí **grafico costos** para verlo como imagen.'].join('\n');
    }

    if (t === 'agenda' || t === 'calendario' || t.startsWith('agenda ') || t.includes('que tengo hoy') || t.includes('que tengo manana')) {
      if (!puede('proyectos.ver')) return sinPermiso('proyectos.ver');
      const mod = await import('../../proyectos/services/eventoService.js');
      const hoyDate = new Date();
      const desde = isoDia(hoyDate);
      const hastaDate = new Date(hoyDate); hastaDate.setDate(hastaDate.getDate() + 14);
      const eventos = (mod.defaultProyectoEventoService.getCalendarioUnificado({ desde, hasta: isoDia(hastaDate) }) || [])
        .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).slice(0, 15);
      if (!eventos.length) return 'No tenés nada en el calendario en los próximos 14 días.';
      const lineas = eventos.map((e) => `${String(e.fecha || '').slice(0, 10)}: **${e.titulo}**${e.proyecto_nombre ? ` (${e.proyecto_nombre})` : ''}${e.responsable_nombre ? ` · ${e.responsable_nombre}` : ''}`);
      return [t === 'calendario' ? 'Tu calendario de los próximos 14 días:' : 'Tu agenda de los próximos 14 días:', ...lineas].join('\n');
    }

    if (t.startsWith('orden')) {
      if (!puede('produccion.ver')) return sinPermiso('produccion.ver');
      const termino = argTrasPrefijo('orden') || argTrasPrefijo('órden');
      if (!termino) return 'Escribí **orden** seguida del código, nombre o ID, por ejemplo: `orden OP-0012` o `orden 42`.';
      const repo = repoDe(MODELS.ordenes_produccion);
      const plantillas = new Map(repoDe(MODELS.producto_plantillas).query().where('empresa_id', empresaId).select('id', 'nombre').limit(2000).all().map((x) => [Number(x.id), x.nombre || '']));
      const nombreCombo = (o) => `${o.codigo || ''} ${plantillas.get(Number(o.plantilla_id)) || ''}`;
      let filas = [];
      if (/^\d+$/.test(termino.trim())) {
        const una = repo.query().where('id', Number(termino)).all().filter(deMiEmpresa);
        filas = una;
      }
      if (!filas.length) {
        const q = norm(termino);
        filas = repo.query().orderBy('id', 'DESC').limit(1000).all()
          .filter((o) => deMiEmpresa(o) && norm(nombreCombo(o)).includes(q)).slice(0, 5);
      }
      if (!filas.length) return `No encontré órdenes que coincidan con «${termino}».`;
      const lineas = filas.map((o) => `[**${o.codigo || `#${o.id}`}**](/ordenes/${o.id}) ${plantillas.get(Number(o.plantilla_id)) || ''} (${o.estado || 'sin estado'})${o.fecha_objetivo ? ` · objetivo ${String(o.fecha_objetivo).slice(0, 10)}` : ''}`);
      return [`Órdenes para «${termino}»:`, ...lineas].join('\n');
    }

    if (t.startsWith('compra ')) {
      if (!puede('compras.ver')) return sinPermiso('compras.ver');
      const termino = argTrasPrefijo('compra');
      if (termino) {
        const repo = repoDe(MODELS.compras);
        const nombres = nombresContacto();
        let filas = [];
        if (/^\d+$/.test(termino.trim())) filas = repo.query().where('id', Number(termino)).all().filter(deMiEmpresa);
        if (!filas.length) {
          const q = norm(termino);
          filas = repo.query().orderBy('id', 'DESC').limit(1000).all()
            .filter((c) => deMiEmpresa(c) && norm(`${c.numero || ''} ${nombres.get(Number(c.contacto_id)) || ''}`).includes(q)).slice(0, 5);
        }
        if (!filas.length) return `No encontré compras que coincidan con «${termino}».`;
        const lineas = filas.map((c) => `[**${c.numero || `#${c.id}`}**](/compras/${c.id}) ${nombres.get(Number(c.contacto_id)) || ''} (${c.estado || 'sin estado'}) · ${fmtM(c.total)} · ${String(c.fecha || '').slice(0, 10)}`);
        return [`Compras para «${termino}»:`, ...lineas].join('\n');
      }
    }

    if (t.includes('compra')) {
      if (!puede('compras.ver')) return sinPermiso('compras.ver');
      const hoy = new Date().toISOString().slice(0, 10);
      const filas = new BaseRepository({ model: MODELS.compras }).query()
        .where('empresa_id', empresaId)
        .where('fecha', hoy)
        .all()
        .filter((c) => String(c.estado || '') === 'Confirmado');
      const total = filas.reduce((acc, c) => acc + Number(c.total || 0), 0);
      return `Hoy van **${filas.length}** compras confirmadas por **${fmtM(total)}**.`;
    }

    if (t.includes('caso')) {
      if (!puede('casos.ver')) return sinPermiso('casos.ver');
      const filas = new BaseRepository({ model: MODELS.casos }).query()
        .where('empresa_id', empresaId)
        .all()
        .filter((c) => !['Resuelto', 'Cerrado', 'Cancelado'].includes(String(c.estado || '')))
        .slice(0, 5);
      if (!filas.length) return 'No hay casos abiertos ahora.';
      const lineas = filas.map((c) => `**${c.numero}** ${c.titulo} (${c.estado}, prioridad ${c.prioridad || 'media'})`);
      return [`Hay casos abiertos. Primeros ${filas.length}:`, ...lineas].join('\n');
    }

    if (t.startsWith('stock')) {
      if (!puede('inventario.ver')) return sinPermiso('inventario.ver');
      const termino = texto.replace(/^stock\s*/i, '').trim();
      if (!termino) return 'Escribí **stock** seguido del nombre o código, por ejemplo: `stock zapato`.';
      const q = norm(termino);
      const productos = new BaseRepository({ model: MODELS.productos }).query()
        .where('empresa_id', empresaId)
        .limit(500)
        .all()
        .filter((p) => norm(`${p.nombre} ${p.sku} ${p.codigo_barras}`).includes(q))
        .slice(0, 5);
      if (!productos.length) return `No encontré productos que coincidan con «${termino}».`;
      const quantRepo = new BaseRepository({ model: MODELS.stock_quants });
      const lineas = productos.map((p) => {
        const filas = quantRepo.query().where('producto_id', p.id).all();
        const disp = filas.reduce((acc, x) => acc + Number(x.cantidad || 0) - Number(x.cantidad_reservada || 0), 0);
        return `**${p.nombre}**${p.sku ? ` (${p.sku})` : ''}: ${fmtN(disp)} disponibles`;
      });
      return [`Stock para «${termino}»:`, ...lineas].join('\n');
    }

    if (t.includes('caja') || t.includes('arqueo') || t.includes('sesion')) {
      if (!puede('tesoreria.ver')) return sinPermiso('tesoreria.ver');
      const repo = new BaseRepository({ model: MODELS.caja_sesiones });
      const abiertas = repo.query()
        .where('empresa_id', empresaId)
        .where('estado', 'Abierta')
        .orderBy('fecha_apertura', 'DESC')
        .limit(10)
        .all();
      if (!abiertas.length) return 'No hay sesiones de caja abiertas ahora.';
      const lineas = abiertas.map((s) => {
        const quien = s.usuario_id ? this._nombreUsuario(this.usuarioRepo.findById(Number(s.usuario_id))) : 'Sin usuario';
        return `${quien}: vendido **${fmtM(s.total_ventas)}** desde ${String(s.fecha_apertura || '').slice(0, 16).replace('T', ' ')}`;
      });
      return ['Sesiones de caja abiertas:', ...lineas].join('\n');
    }

    if (t.includes('venta')) {
      if (!puede('ventas.ver')) return sinPermiso('ventas.ver');
      const terminoVenta = t.startsWith('venta ') ? argTrasPrefijo('venta') : '';
      if (terminoVenta && !/^(de hoy|del dia|hoy)$/.test(norm(terminoVenta))) {
        const repo = repoDe(MODELS.ventas);
        const nombres = nombresContacto();
        let filas = [];
        if (/^\d+$/.test(terminoVenta.trim())) filas = repo.query().where('id', Number(terminoVenta)).all().filter(deMiEmpresa);
        if (!filas.length) {
          const q = norm(terminoVenta);
          filas = repo.query().orderBy('id', 'DESC').limit(1000).all()
            .filter((v) => deMiEmpresa(v) && norm(`${v.numero || ''} ${nombres.get(Number(v.contacto_id)) || ''}`).includes(q)).slice(0, 5);
        }
        if (!filas.length) return `No encontré ventas que coincidan con «${terminoVenta}».`;
        const lineas = filas.map((v) => `[**${v.numero || `#${v.id}`}**](/ventas/${v.id}) ${nombres.get(Number(v.contacto_id)) || ''} (${v.estado || 'sin estado'}) · ${fmtM(v.total)} · ${String(v.fecha || '').slice(0, 10)}`);
        return [`Ventas para «${terminoVenta}»:`, ...lineas].join('\n');
      }
      const hoy = new Date().toISOString().slice(0, 10);
      const repo = new BaseRepository({ model: MODELS.ventas });
      const filas = repo.query()
        .where('empresa_id', empresaId)
        .where('fecha', hoy)
        .all()
        .filter((v) => ['Confirmada', 'Entregada'].includes(String(v.estado || '')));
      const total = filas.reduce((acc, v) => acc + Number(v.total || 0), 0);
      return `Hoy van **${filas.length}** ventas confirmadas por **${fmtM(total)}**.`;
    }

    if (t === 'tareas' || t.includes('pendiente')) {
      const repo = new BaseRepository({ model: MODELS.tareas });
      const filas = repo.query()
        .where('empresa_id', empresaId)
        .where('responsable_id', uid)
        .all()
        .filter((x) => !['Completada', 'Cancelada'].includes(String(x.estado || '')))
        .sort((a, b) => String(a.fecha_vencimiento || '9999').localeCompare(String(b.fecha_vencimiento || '9999')))
        .slice(0, 10);
      if (!filas.length) return 'No tenés tareas pendientes asignadas.';
      const lineas = filas.map((x) => `${x.titulo}${x.fecha_vencimiento ? ` (vence ${String(x.fecha_vencimiento).slice(0, 10)})` : ''}`);
      return [`Tenés **${filas.length}** tareas pendientes:`, ...lineas].join('\n');
    }

    if (t.includes('en linea') || t.includes('conectados') || t.includes('quien esta')) {
      const idsEnLinea = this._idsEnLinea();
      const enLinea = this.usuarioRepo.query().select('id', 'nombre', 'username', 'estado_presencia', 'ultima_conexion_en').all()
        .filter((u) => Number(u.activo) !== 0 && idsEnLinea.has(Number(u.id)));
      if (!enLinea.length) return 'No hay nadie conectado ahora además de vos.';
      const lineas = enLinea.map((u) => `${this._nombreUsuario(u)} (${u.estado_presencia || 'disponible'})`);
      return ['Están en línea ahora:', ...lineas].join('\n');
    }

    if (t === 'ia' || t.startsWith('ia ')) {
      const pregunta = argTrasPrefijo('ia');
      if (!pregunta) return 'Escribí tu pregunta después de ia: `ia <pregunta>`.';
      try {
        // Bot v2 (§15): la IA elige una herramienta de solo lectura (con su
        // propio permiso) y redacta solo con los datos que devuelve.
        return await this.iaService.preguntarConHerramientas(user, pregunta, {
          herramientas: this._catalogoHerramientasIa(),
          ejecutar: (nombre, argumentos) => this._ejecutarHerramientaIa(nombre, argumentos, user),
        });
      } catch (err) {
        return `No pude responder eso ahora: ${err.message}`;
      }
    }

    return 'No entendí el comando. Escribí **ayuda** para ver lo que puedo hacer.';
  }

  _conNombres(msg) {
    if (!msg) return null;
    if (msg.borrado_en) {
      return {
        ...msg,
        cuerpo: '',
        adjunto_url: '',
        adjunto_nombre: '',
        borrado: true,
        remitente_nombre: this._nombreUsuario(this.usuarioRepo.findById(Number(msg.remitente_usuario_id))),
        destinatario_nombre: '',
      };
    }
    const nombreDe = (uid) => {
      const u = this.usuarioRepo.findById(Number(uid));
      return u?.nombre || u?.username || '';
    };
    return {
      ...msg,
      remitente_nombre: nombreDe(msg.remitente_usuario_id),
      destinatario_nombre: nombreDe(msg.destinatario_usuario_id),
    };
  }
}

export const defaultConversacionesService = new ConversacionesService();
