import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

/**
 * Mensajería interna entre usuarios (§10): bandeja por destinatario,
 * aislamiento estricto — solo remitente o destinatario pueden leer.
 */
export class MensajesInternosService {
  constructor(deps = {}) {
    this.mensajeRepo = deps.mensajeRepo || new BaseRepository({ model: MODELS.mensajes_internos });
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
    return Number(msg.remitente_usuario_id) === uid || Number(msg.destinatario_usuario_id) === uid;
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
    return qb.all();
  }

  contarNoLeidos(user) {
    const uid = this._validarParticipante(user);
    const total = this.mensajeRepo.query()
      .where('destinatario_usuario_id', uid)
      .where('leido_en', '')
      .count();
    return { no_leidos: total };
  }

  enviarMensaje(user, b = {}) {
    const uid = this._validarParticipante(user);
    const destinatarioId = Number(b.destinatario_usuario_id || 0);
    if (!destinatarioId) throw new Error('Debe seleccionar un destinatario.');
    if (destinatarioId === uid) throw new Error('No podés enviarte un mensaje a vos mismo.');
    const dest = this.usuarioRepo.findById(destinatarioId);
    if (!dest) throw new Error('El destinatario indicado no existe.');
    const cuerpo = String(b.cuerpo || '').trim();
    if (!cuerpo) throw new Error('El cuerpo del mensaje es obligatorio.');
    const id = this.mensajeRepo.create({
      remitente_usuario_id: uid,
      destinatario_usuario_id: destinatarioId,
      asunto: String(b.asunto || '').trim(),
      cuerpo,
      entidad_tipo: String(b.entidad_tipo || '').trim(),
      entidad_id: b.entidad_id ? Number(b.entidad_id) : null,
      leido_en: '',
      creado_en: new Date().toISOString(),
    }, user);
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
