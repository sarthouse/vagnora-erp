import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_MENSAJES_DIR = path.join(__dirname, '..', '..', '..', 'uploads', 'mensajes');
export { UPLOADS_MENSAJES_DIR };

/**
 * Mensajería interna entre usuarios (§10): bandeja por destinatario,
 * aislamiento estricto — solo remitente o destinatario pueden leer.
 * Canales: solo miembros leen y escriben. Transporte en tiempo real por
 * SSE en memoria (una instancia): los suscriptores reciben solo eventos
 * de su empresa y de canales donde son miembros.
 */
const suscriptoresTiempoReal = new Set();
export class MensajesInternosService {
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
    this.cambioRepo = deps.cambioRepo || new BaseRepository({ model: MODELS.entidad_cambios });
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
    const latido = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { /* cierre en curso */ }
    }, 25000);
    const limpiar = () => {
      clearInterval(latido);
      suscriptoresTiempoReal.delete(sub);
    };
    req.on('close', limpiar);
    res.on('close', limpiar);
    return { ok: true };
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
      enter_envia: Number(u?.pref_enter_envia ?? 0) !== 0,
      preview_enlaces: Number(u?.pref_preview_enlaces ?? 1) !== 0,
    };
  }

  guardarPreferencias(user, b = {}) {
    const uid = this._validarParticipante(user);
    const actuales = this.obtenerPreferencias(user);
    const patch = {};
    if (b.notificar_email !== undefined) patch.pref_notif_email = b.notificar_email ? 1 : 0;
    if (b.notificar_menciones !== undefined) patch.pref_notif_menciones = b.notificar_menciones ? 1 : 0;
    if (b.enter_envia !== undefined) patch.pref_enter_envia = b.enter_envia ? 1 : 0;
    if (b.preview_enlaces !== undefined) patch.pref_preview_enlaces = b.preview_enlaces ? 1 : 0;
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
    if (destinatarioId === uid) throw new Error('No podés enviarte un mensaje a vos mismo.');
    const dest = this.usuarioRepo.findById(destinatarioId);
    if (!dest) throw new Error('El destinatario indicado no existe.');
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
      leido_en: '',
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
      destinatarios: new Map([[destinatarioId, 'dm']]),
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

  listarConversaciones(user) {
    const uid = this._validarParticipante(user);
    this._tocarConexion(user);
    const empresaId = this._empresaActiva(user);

    const canales = [];
    for (const m of this.miembroRepo.query().where('usuario_id', uid).all()) {
      const canal = this.canalRepo.findById(Number(m.canal_id));
      if (!canal || Number(canal.activo) === 0) continue;
      const ultimo = this._ultimoDeCanal(canal.id);
      const noLeidos = this.mensajeRepo.query()
        .where('canal_id', Number(canal.id))
        .where('id', '>', Number(m.leido_hasta_id || 0))
        .where('remitente_usuario_id', '<>', uid)
        .count();
      canales.push({
        id: canal.id,
        nombre: canal.nombre,
        descripcion: canal.descripcion || '',
        no_leidos: noLeidos,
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
        directosPorUsuario.set(otroId, { ultimo: msg, no_leidos: 0 });
      }
      const entrada = directosPorUsuario.get(otroId);
      if (Number(msg.destinatario_usuario_id) === uid && !msg.leido_en) entrada.no_leidos++;
    }
    const directos = [...directosPorUsuario.entries()].map(([otroId, entrada]) => {
      const otro = this.usuarioRepo.findById(otroId);
      return {
        usuario_id: otroId,
        nombre: this._nombreUsuario(otro),
        username: otro?.username || '',
        email: otro?.email || '',
        estado_presencia: otro?.estado_presencia || 'disponible',
        estado_texto: otro?.estado_texto || '',
        ultima_conexion_en: otro?.ultima_conexion_en || '',
        no_leidos: entrada.no_leidos,
        ultimo_mensaje: entrada.ultimo ? { cuerpo: entrada.ultimo.cuerpo, creado_en: entrada.ultimo.creado_en } : null,
      };
    }).sort((a, b) => String(b.ultimo_mensaje?.creado_en || '').localeCompare(String(a.ultimo_mensaje?.creado_en || '')));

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
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));

    return {
      canales, directos, usuarios,
      bot: botFila ? {
        id: botFila.id, nombre: this._nombreUsuario(botFila), username: botFila.username,
        estado_presencia: botFila.estado_presencia || 'ocupado',
        estado_texto: botFila.estado_texto || 'Automatizaciones',
        ultima_conexion_en: botFila.ultima_conexion_en || '',
      } : null,
    };
  }

  listarHiloDM(user, otroId, { antesId = 0, limite = 100 } = {}) {
    const uid = this._validarParticipante(user);
    const otro = this.usuarioRepo.findById(Number(otroId));
    if (!otro || Number(otro.activo) === 0 || Number(otro.id) === uid) return null;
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
    for (const msg of mensajes) {
      if (Number(msg.destinatario_usuario_id) === uid && !msg.leido_en) {
        this.mensajeRepo.update(msg.id, { leido_en: ahora }, user);
        msg.leido_en = ahora;
      }
    }
    this._tocarConexion(user);
    this._marcarNotificacionesLeidasDe(user, { deUsuarioId: otro.id, tipoIn: ['dm', 'mencion', 'llamada'] });
    return {
      otro: { id: otro.id, nombre: this._nombreUsuario(otro) },
      mensajes: this._conReacciones(mensajes.map((m) => this._ocultarBorrado(m)), uid),
      hay_mas: hayMas,
    };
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
    if (mensajes.length && !antesId) {
      const maxId = Number(mensajes[mensajes.length - 1].id);
      if (maxId !== Number(miembro.leido_hasta_id || 0)) {
        this.miembroRepo.update(miembro.id, { leido_hasta_id: maxId }, user);
      }
    }
    return {
      canal: { id: canal.id, nombre: canal.nombre, descripcion: canal.descripcion || '' },
      mensajes: this._conReacciones(mensajes.map((m) => this._ocultarBorrado(m)), uid),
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

  senalarLlamada(user, b = {}) {
    const uid = this._validarParticipante(user);
    const destinoId = Number(b.destinatario_usuario_id || 0);
    const tipos = ['oferta', 'respuesta', 'ice', 'colgar'];
    if (!destinoId || destinoId === uid || !tipos.includes(String(b.tipo || ''))) {
      throw new Error('Señalización de llamada inválida.');
    }
    const destino = this.usuarioRepo.findById(destinoId);
    if (!destino || Number(destino.activo) === 0) throw new Error('El destinatario indicado no existe.');
    if (String(b.tipo) === 'oferta') {
      this._crearNotificaciones({
        empresaId: this._empresaActiva(user), mensajeId: null, canalId: null,
        destinatarios: new Map([[destinoId, 'llamada']]),
        cuerpoParaEmail: 'Te están llamando en Conversaciones.',
        remitenteNombre: this._nombreUsuario(user),
        asuntoEmail: 'Llamada entrante en Conversaciones',
      });
    }
    this._publicarEvento({
      tipo: 'llamada',
      empresa_id: this._empresaActiva(user),
      canal_id: null,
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
    this._validarParticipante(user);
    if (!tipo || !Number(entidadId)) return null;
    const limiteSeguro = Math.min(200, Math.max(1, Number(limite) || 100));
    const qb = this._hiloEntidadQuery(this._empresaActiva(user), tipo, entidadId);
    if (antesId) qb.where('m.id', '<', Number(antesId));
    const tomados = qb.limit(limiteSeguro + 1).all();
    return {
      entidad: { tipo: String(tipo), id: Number(entidadId) },
      mensajes: this._conReacciones(tomados.slice(0, limiteSeguro).reverse().map((m) => this._ocultarBorrado(m)), uid),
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
    return this._conNombres(this.mensajeRepo.findById(id));
  }

  _asegurarUsuarioBot() {
    const existente = this.usuarioRepo.query().where('username', 'vagnora.bot').get();
    if (existente) return existente;
    const id = this.usuarioRepo.create({
      username: 'vagnora.bot',
      nombre: 'Vagnora Bot',
      email: '',
      password_hash: 'sin-acceso',
      activo: 1,
      estado_presencia: 'ocupado',
      estado_texto: 'Automatizaciones',
    });
    return this.usuarioRepo.findById(id);
  }

  enviarSistema({ empresaId = 1, destinatarioId = null, canalId = null, asunto = '', cuerpo = '', tipoNotificacion = 'recordatorio' } = {}) {
    const bot = this._asegurarUsuarioBot();
    if (!String(cuerpo || '').trim() && !asunto) return null;
    const id = this.mensajeRepo.create({
      remitente_usuario_id: bot.id,
      destinatario_usuario_id: destinatarioId ? Number(destinatarioId) : bot.id,
      canal_id: canalId ? Number(canalId) : null,
      asunto: String(asunto || '').slice(0, 120),
      cuerpo: String(cuerpo || '').trim(),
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

  guardarAdjuntoArchivo({ dataUrl = '', nombre = '' } = {}) {
    const match = String(dataUrl || '').match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      const err = new Error('Formato de adjunto inválido.');
      err.status = 400;
      throw err;
    }
    const mime = match[1].toLowerCase();
    const extPorMime = {
      'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
      'application/pdf': 'pdf', 'text/plain': 'txt', 'application/zip': 'zip',
      'application/x-zip-compressed': 'zip',
    };
    const ext = extPorMime[mime];
    if (!ext) {
      const err = new Error('Tipo de archivo no permitido. Solo se aceptan imágenes, PDF, texto y ZIP.');
      err.status = 400;
      throw err;
    }
    const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (!buf.length || buf.length > 10 * 1024 * 1024) {
      const err = new Error('El archivo está vacío o supera los 10 MB.');
      err.status = 400;
      throw err;
    }
    if (ext === 'pdf' && buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      const err = new Error('El contenido del archivo no corresponde a un PDF válido.');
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
    fs.writeFileSync(path.join(UPLOADS_MENSAJES_DIR, stored), buf);
    const nombreLimpio = path.basename(String(nombre || stored)).slice(0, 120);
    return { url: `/uploads/mensajes/${stored}`, nombre: nombreLimpio };
  }

  async obtenerPreviewLink(urlCruda) {
    const esIpPrivada = (ip) => {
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
    };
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
      if (!direcciones.length || direcciones.some((d) => esIpPrivada(d.address))) {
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
      const tipo = String(resp.headers.get('content-type') || '');
      if (!tipo.includes('text/html')) {
        return { url: u.toString(), titulo: u.hostname, descripcion: '', imagen: '', dominio: u.hostname };
      }
      const texto = (await resp.text().catch(() => '')).slice(0, 512 * 1024);
      const buscar = (re) => { const m = texto.match(re); return m ? m[1].trim().replace(/\s+/g, ' ').slice(0, 300) : ''; };
      const decodificar = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      const titulo = decodificar(buscar(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
        || buscar(/<title[^>]*>([^<]+)<\/title>/i));
      const descripcion = decodificar(buscar(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)
        || buscar(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i));
      let imagen = decodificar(buscar(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i));
      if (imagen) { try { imagen = new URL(imagen, u).toString(); } catch { imagen = ''; } }
      return { url: u.toString(), titulo: titulo || u.hostname, descripcion, imagen, dominio: u.hostname };
    }
    const err = new Error('El enlace redirige demasiadas veces.');
    err.status = 400;
    throw err;
  }


  _ocultarBorrado(msg) {
    if (!msg || !msg.borrado_en) return msg;
    return { ...msg, cuerpo: '', adjunto_url: '', adjunto_nombre: '', borrado: true };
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

  _crearNotificaciones({ empresaId, mensajeId = null, canalId = null, destinatarios, cuerpoParaEmail = '', remitenteNombre = '', asuntoEmail = 'Nuevo mensaje en Conversaciones' }) {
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

  buscarMensajes(user, { q = '', canalId = 0, usuarioId = 0, desde = '', hasta = '', limite = 50 } = {}) {
    const uid = this._validarParticipante(user);
    const texto = String(q || '').trim().toLowerCase();
    if (texto.length < 2) throw new Error('Escribí al menos 2 caracteres para buscar.');
    const empresaId = this._empresaActiva(user);
    const misCanales = new Set(this.miembroRepo.query().where('usuario_id', uid).all().map((m) => Number(m.canal_id)));
    const filas = this.mensajeRepo.query('m')
      .select('m.*', "COALESCE(ru.nombre, ru.username, '') as remitente_nombre")
      .leftJoin('usuarios', 'ru', 'ru.id', 'm.remitente_usuario_id')
      .where('m.empresa_id', empresaId)
      .orderBy('m.id', 'DESC')
      .limit(1000)
      .all()
      .filter((m) => !m.borrado_en && String(m.cuerpo || '').toLowerCase().includes(texto))
      .filter((m) => {
        if (canalId && Number(m.canal_id) !== Number(canalId)) return false;
        if (usuarioId && Number(m.remitente_usuario_id) !== Number(usuarioId)) return false;
        if (desde && String(m.creado_en || '') < String(desde)) return false;
        if (hasta && String(m.creado_en || '') > `${hasta}T23:59:59.999Z`) return false;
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
    return { notificaciones, no_leidas: notificaciones.filter((n) => !n.leida_en).length };
  }

  marcarNotificacionLeida(user, id) {
    const uid = this._validarParticipante(user);
    const n = this.notificacionRepo.query().where('usuario_id', uid).where('id', Number(id)).get();
    if (!n) return null;
    if (!n.leida_en) this.notificacionRepo.update(n.id, { leida_en: new Date().toISOString() }, user);
    return { ok: true };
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
      ? path.join(__dirname, '..', '..', '..', 'uploads', 'imagenes')
      : UPLOADS_MENSAJES_DIR;
    const ruta = path.join(dir, nombre);
    if (!path.resolve(ruta).startsWith(path.resolve(dir) + path.sep)) return null;
    if (!fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) return null;
    return { ruta, nombre: mensaje.adjunto_nombre || nombre };
  }


  _responderComoBot(user, texto) {
    try {
      const respuesta = this.procesarComandoBot(user, texto);
      if (!respuesta) return;
      this.enviarSistema({
        empresaId: this._empresaActiva(user),
        destinatarioId: Number(user.id),
        asunto: '',
        cuerpo: respuesta,
        tipoNotificacion: 'dm',
      });
    } catch { /* el bot nunca debe tumbar el envio del usuario */ }
  }

  procesarComandoBot(user, textoCrudo) {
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

    if (!t || ['hola', 'ayuda', 'menu', 'que podes hacer', 'que sabes hacer'].includes(t) || t.startsWith('que podes')) {
      return [
        'Hola. Soy el **Vagnora Bot**. Puedo responderte esto por mensaje directo:',
        '- **stock** <nombre o código>: existencias de productos',
        '- **ventas**: ventas confirmadas de hoy',
        '- **caja**: sesiones de POS abiertas y su total vendido',
        '- **tareas**: tus tareas pendientes',
        '- **en linea**: quiénes están conectados ahora',
        '- **hora**: fecha y hora actual del servidor',
        'Escribime cualquiera de esas palabras.',
      ].join('\n');
    }

    if (t.startsWith('hora') || t.startsWith('fecha')) {
      const ahora = new Date();
      return `Son las ${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')} del ${ahora.toISOString().slice(0, 10)}.`;
    }

    if (t.startsWith('stock')) {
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
        return `- **${p.nombre}**${p.sku ? ` (${p.sku})` : ''}: ${fmtN(disp)} disponibles`;
      });
      return [`Stock para «${termino}»:`, ...lineas].join('\n');
    }

    if (t.includes('caja') || t.includes('arqueo') || t.includes('sesion')) {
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
        return `- ${quien}: vendido **${fmtM(s.total_ventas)}** desde ${String(s.fecha_apertura || '').slice(0, 16).replace('T', ' ')}`;
      });
      return ['Sesiones de caja abiertas:', ...lineas].join('\n');
    }

    if (t.includes('venta')) {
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

    if (t.includes('tarea') || t.includes('pendiente')) {
      const repo = new BaseRepository({ model: MODELS.tareas });
      const filas = repo.query()
        .where('empresa_id', empresaId)
        .where('responsable_id', uid)
        .all()
        .filter((x) => !['Completada', 'Cancelada'].includes(String(x.estado || '')))
        .sort((a, b) => String(a.fecha_vencimiento || '9999').localeCompare(String(b.fecha_vencimiento || '9999')))
        .slice(0, 10);
      if (!filas.length) return 'No tenés tareas pendientes asignadas.';
      const lineas = filas.map((x) => `- ${x.titulo}${x.fecha_vencimiento ? ` (vence ${String(x.fecha_vencimiento).slice(0, 10)})` : ''}`);
      return [`Tenés **${filas.length}** tareas pendientes:`, ...lineas].join('\n');
    }

    if (t.includes('en linea') || t.includes('conectados') || t.includes('quien esta')) {
      const ahora = Date.now();
      const enLinea = this.usuarioRepo.query().select('id', 'nombre', 'username', 'estado_presencia', 'ultima_conexion_en').all()
        .filter((u) => Number(u.activo) !== 0 && u.ultima_conexion_en && (ahora - new Date(u.ultima_conexion_en).getTime() < 45000));
      if (!enLinea.length) return 'No hay nadie conectado ahora además de vos.';
      const lineas = enLinea.map((u) => `- ${this._nombreUsuario(u)} (${u.estado_presencia || 'disponible'})`);
      return ['Están en línea ahora:', ...lineas].join('\n');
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

export const defaultMensajesInternosService = new MensajesInternosService();
