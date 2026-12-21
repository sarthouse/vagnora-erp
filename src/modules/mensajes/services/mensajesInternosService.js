import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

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
    if (!url.startsWith('/uploads/imagenes/')) {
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
    return qb.all().filter(msg => !msg.canal_id);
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
    const id = this.mensajeRepo.create({
      remitente_usuario_id: uid,
      destinatario_usuario_id: destinatarioId,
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
        estado_presencia: otro?.estado_presencia || 'disponible',
        estado_texto: otro?.estado_texto || '',
        ultima_conexion_en: otro?.ultima_conexion_en || '',
        no_leidos: entrada.no_leidos,
        ultimo_mensaje: entrada.ultimo ? { cuerpo: entrada.ultimo.cuerpo, creado_en: entrada.ultimo.creado_en } : null,
      };
    }).sort((a, b) => String(b.ultimo_mensaje?.creado_en || '').localeCompare(String(a.ultimo_mensaje?.creado_en || '')));

    const usuarios = this.usuarioRepo.query()
      .select('id', 'nombre', 'username', 'estado_presencia', 'estado_texto', 'ultima_conexion_en')
      .all()
      .filter(u => Number(u.id) !== uid && Number(u.activo) !== 0)
      .map(u => ({
        id: u.id,
        nombre: this._nombreUsuario(u),
        estado_presencia: u.estado_presencia || 'disponible',
        estado_texto: u.estado_texto || '',
        ultima_conexion_en: u.ultima_conexion_en || '',
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));

    return { canales, directos, usuarios };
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
    return {
      otro: { id: otro.id, nombre: this._nombreUsuario(otro) },
      mensajes,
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
      mensajes,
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
    const ahora = new Date().toISOString();
    const id = this.mensajeRepo.create({
      remitente_usuario_id: uid,
      destinatario_usuario_id: uid,
      canal_id: canal.id,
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

  _conNombres(msg) {
    if (!msg) return null;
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
