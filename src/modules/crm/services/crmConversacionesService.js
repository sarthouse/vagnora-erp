import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { CANALES_COMUNICACION, ESTADOS_OUTBOX_CRM } from '../../../core/stateMachine.js';

function cleanPhone(raw) {
  return String(raw || '').replace(/\D+/g, '');
}

/**
 * Base de conversaciones bidireccionales del CRM (§8): agrupa mensajes por
 * (contacto, canal, identificador externo), deduplica por id del proveedor
 * y estampa la primera respuesta. Cada mensaje registrado se espeja en
 * `crm_interacciones` para no romper el timeline ni los reportes actuales.
 */
export class CrmConversacionesService {
  constructor({
    conversacionRepo = new BaseRepository({ model: MODELS.crm_conversaciones }),
    mensajeRepo = new BaseRepository({ model: MODELS.crm_mensajes }),
    interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades }),
  } = {}) {
    this.conversacionRepo = conversacionRepo;
    this.mensajeRepo = mensajeRepo;
    this.interaccionRepo = interaccionRepo;
    this.contactoRepo = contactoRepo;
    this.oportunidadRepo = oportunidadRepo;
  }

  _resolverIdentificador({ canal, contacto_id, identificador_externo = null, payload = {} } = {}) {
    const explicito = String(identificador_externo || payload?.identificador_externo || payload?.chat_id || '').trim();
    if (explicito) return explicito;
    const contacto = contacto_id ? this.contactoRepo.findById(Number(contacto_id)) : null;
    if (canal === CANALES_COMUNICACION.WHATSAPP) return cleanPhone(contacto?.telefono);
    if (canal === CANALES_COMUNICACION.EMAIL || canal === CANALES_COMUNICACION.EMAIL_FLUENTCRM || canal === CANALES_COMUNICACION.EMAIL_MAILCHIMP) {
      return String(contacto?.email || '').trim().toLowerCase();
    }
    return String(contacto_id || '');
  }

  buscarOCrearConversacion({ contacto_id, oportunidad_id = null, canal, identificador_externo = null, payload = {} } = {}) {
    const identificador = this._resolverIdentificador({ canal, contacto_id, identificador_externo, payload });
    const existente = this.conversacionRepo.query()
      .where('contacto_id', Number(contacto_id))
      .where('canal', canal)
      .where('identificador_externo', identificador)
      .get();
    if (existente) {
      if (oportunidad_id && !existente.oportunidad_id) {
        this.conversacionRepo.update(existente.id, { oportunidad_id: Number(oportunidad_id) });
        return this.conversacionRepo.findById(existente.id);
      }
      return existente;
    }
    const id = this.conversacionRepo.create({
      contacto_id: Number(contacto_id),
      oportunidad_id: oportunidad_id ? Number(oportunidad_id) : null,
      canal,
      estado: 'abierta',
      identificador_externo: identificador,
      ultimo_mensaje_at: '',
      ultima_entrante_at: '',
      primera_respuesta_at: '',
    });
    return this.conversacionRepo.findById(id);
  }

  registrarMensaje({
    contacto_id = null,
    oportunidad_id = null,
    canal = CANALES_COMUNICACION.NOTA_INTERNA,
    direccion = 'saliente',
    asunto = '',
    cuerpo = '',
    mensaje = null,
    payload = {},
    estado_envio = null,
    external_message_id = '',
    usuario_id = null,
    identificador_externo = null,
    sent_at = null,
  } = {}, user = null) {
    const contactoId = Number(contacto_id || 0);
    if (!contactoId || !this.contactoRepo.findById(contactoId)) {
      throw new Error('Debe seleccionar un contacto válido.');
    }
    const cuerpoFinal = String(mensaje ?? cuerpo ?? '').trim();
    if (!cuerpoFinal) throw new Error('El mensaje es obligatorio.');

    const extId = String(external_message_id || '').trim();
    if (extId) {
      const dup = this.mensajeRepo.query()
        .where('canal', canal)
        .where('external_message_id', extId)
        .get();
      if (dup) {
        return {
          conversacion: this.conversacionRepo.findById(dup.conversacion_id),
          mensaje: dup,
          duplicado: true,
        };
      }
    }

    const conversacion = this.buscarOCrearConversacion({
      contacto_id: contactoId,
      oportunidad_id,
      canal,
      identificador_externo,
      payload,
    });

    const ahora = new Date().toISOString();
    const sentAt = String(sent_at || ahora);
    const estadoFinal = estado_envio || (direccion === 'entrante' ? 'recibido' : ESTADOS_OUTBOX_CRM.ACCEPTED);
    const mensajeId = this.mensajeRepo.create({
      conversacion_id: conversacion.id,
      contacto_id: contactoId,
      oportunidad_id: oportunidad_id ? Number(oportunidad_id) : (conversacion.oportunidad_id || null),
      canal,
      direccion,
      asunto: String(asunto || '').trim(),
      cuerpo: cuerpoFinal,
      payload_json: typeof payload === 'string' ? payload : JSON.stringify(payload || {}),
      estado_envio: estadoFinal,
      external_message_id: extId,
      usuario_id: usuario_id ? Number(usuario_id) : (user?.id || null),
      sent_at: sentAt,
    }, user);

    const patchConv = { ultimo_mensaje_at: sentAt };
    if (direccion === 'entrante') patchConv.ultima_entrante_at = sentAt;
    let primeraRespuesta = String(conversacion.primera_respuesta_at || '');
    if (direccion === 'saliente' && conversacion.ultima_entrante_at && !primeraRespuesta) {
      patchConv.primera_respuesta_at = sentAt;
      primeraRespuesta = sentAt;
    }
    this.conversacionRepo.update(conversacion.id, patchConv, user);

    const oportunidadFinal = oportunidad_id ? Number(oportunidad_id) : (conversacion.oportunidad_id || null);
    if (primeraRespuesta && oportunidadFinal) {
      const opActual = this.oportunidadRepo.findById(oportunidadFinal);
      if (opActual && !opActual.primera_respuesta_at) {
        this.oportunidadRepo.update(oportunidadFinal, { primera_respuesta_at: primeraRespuesta }, user);
      }
    }

    this.interaccionRepo.create({
      contacto_id: contactoId,
      oportunidad_id: oportunidadFinal,
      canal,
      direccion,
      asunto: String(asunto || '').trim(),
      mensaje: cuerpoFinal,
      estado_envio: estadoFinal === 'recibido' ? ESTADOS_OUTBOX_CRM.ACCEPTED : estadoFinal,
      referencia_externa: extId || `conv:${conversacion.id}`,
      usuario_id: usuario_id ? Number(usuario_id) : (user?.id || null),
    }, user);

    return {
      conversacion: this.conversacionRepo.findById(conversacion.id),
      mensaje: this.mensajeRepo.findById(mensajeId),
      duplicado: false,
    };
  }

  _enriquecerConversaciones(rows) {
    const ids = rows.map((r) => r.id);
    const ultimoPorConv = new Map();
    const ultimoSalientePorConv = new Map();
    if (ids.length) {
      const msgs = this.mensajeRepo.query().whereIn('conversacion_id', ids).orderBy('id', 'ASC').all();
      for (const m of msgs) {
        ultimoPorConv.set(m.conversacion_id, m);
        if (m.direccion === 'saliente') ultimoSalientePorConv.set(m.conversacion_id, new Date(m.sent_at || m.created_at).getTime());
      }
    }
    const ahora = Date.now();
    return rows.map((r) => {
      const ult = ultimoPorConv.get(r.id);
      const ultSaliente = ultimoSalientePorConv.get(r.id) || 0;
      const sinResponder = Boolean(r.ultima_entrante_at && (!ultSaliente || new Date(r.ultima_entrante_at).getTime() > ultSaliente));
      const esperaMinutos = sinResponder
        ? Math.max(0, Math.floor((ahora - new Date(r.ultima_entrante_at).getTime()) / 60000))
        : 0;
      return {
        ...r,
        ultimo_cuerpo: ult ? String(ult.cuerpo || '').slice(0, 140) : '',
        ultimo_direccion: ult?.direccion || '',
        sin_responder: sinResponder,
        espera_minutos: esperaMinutos,
      };
    });
  }

  listarConversaciones({ canal = null, estado = null, sin_responder = 0, contacto_id = null, q = '', search = '' } = {}) {
    const qb = this.conversacionRepo.query('cv')
      .select('cv.*', "COALESCE(c.nombre, '') as contacto_nombre", "COALESCE(o.titulo, '') as oportunidad_titulo")
      .leftJoin('contactos', 'c', 'c.id', 'cv.contacto_id')
      .leftJoin('crm_oportunidades', 'o', 'o.id', 'cv.oportunidad_id')
      .orderBy('cv.ultimo_mensaje_at', 'DESC')
      .orderBy('cv.id', 'DESC');
    if (canal) qb.where('cv.canal', canal);
    if (estado) qb.where('cv.estado', estado);
    if (contacto_id) qb.where('cv.contacto_id', Number(contacto_id));
    let out = this._enriquecerConversaciones(qb.all());
    const term = String(q || search || '').trim().toLowerCase();
    if (term) {
      out = out.filter((r) => `${r.contacto_nombre || ''} ${r.identificador_externo || ''} ${r.ultimo_cuerpo || ''} ${r.oportunidad_titulo || ''}`.toLowerCase().includes(term));
    }
    const soloSinResponder = sin_responder === 1 || sin_responder === '1' || sin_responder === true;
    if (soloSinResponder) {
      out = out.filter((r) => r.sin_responder);
      out.sort((a, b) => b.espera_minutos - a.espera_minutos);
    }
    return out;
  }

  listarMensajes(conversacionId) {
    const conversacion = this.conversacionRepo.findById(Number(conversacionId));
    if (!conversacion) return null;
    const mensajes = this.mensajeRepo.query()
      .where('conversacion_id', Number(conversacionId))
      .orderBy('id', 'ASC')
      .all();
    return { conversacion, mensajes };
  }

  metricasFrt({ desde = null, hasta = null, canal = null, sla_minutos = 60 } = {}) {
    const sla = Math.max(1, Number(sla_minutos) || 60);
    const desdeTxt = desde ? String(desde).slice(0, 10) : '';
    const hastaTxt = hasta ? String(hasta).slice(0, 10) : '';
    const enRango = (ts) => {
      if (!ts) return false;
      const dia = String(ts).slice(0, 10);
      return (!desdeTxt || dia >= desdeTxt) && (!hastaTxt || dia <= hastaTxt);
    };
    let convs = this.conversacionRepo.query().orderBy('id', 'ASC').all();
    if (canal) convs = convs.filter((c) => c.canal === canal);
    const base = convs.filter((c) => c.ultima_entrante_at && enRango(c.ultima_entrante_at));
    const enriquecidas = this._enriquecerConversaciones(base);

    const msgs = this.mensajeRepo.query().orderBy('id', 'ASC').all();
    const primeraEntrantePorConv = new Map();
    for (const m of msgs) {
      if (m.direccion !== 'entrante') continue;
      if (!primeraEntrantePorConv.has(m.conversacion_id)) {
        primeraEntrantePorConv.set(m.conversacion_id, new Date(m.sent_at || m.created_at).getTime());
      }
    }
    const frtDe = (conv) => {
      if (!conv.primera_respuesta_at) return null;
      const desdeTs = primeraEntrantePorConv.get(conv.id) ?? new Date(conv.ultima_entrante_at).getTime();
      const hastaTs = new Date(conv.primera_respuesta_at).getTime();
      if (!Number.isFinite(desdeTs) || !Number.isFinite(hastaTs)) return null;
      return Math.max(0, Math.round(((hastaTs - desdeTs) / 60000) * 100) / 100);
    };

    const frts = enriquecidas.map(frtDe).filter((v) => v !== null);
    const promedio = frts.length ? Math.round((frts.reduce((a, b) => a + b, 0) / frts.length) * 100) / 100 : 0;
    const ordenadas = [...frts].sort((a, b) => a - b);
    const mediana = ordenadas.length
      ? (ordenadas.length % 2
        ? ordenadas[Math.floor(ordenadas.length / 2)]
        : Math.round(((ordenadas[ordenadas.length / 2 - 1] + ordenadas[ordenadas.length / 2]) / 2) * 100) / 100)
      : 0;
    const dentroSla = frts.filter((v) => v <= sla).length;

    const porCanalMap = new Map();
    for (const conv of enriquecidas) {
      const key = conv.canal || 'sin_canal';
      if (!porCanalMap.has(key)) porCanalMap.set(key, { canal: key, conversaciones: 0, sin_responder: 0, frts: [] });
      const grupo = porCanalMap.get(key);
      grupo.conversaciones += 1;
      if (conv.sin_responder) grupo.sin_responder += 1;
      const f = frtDe(conv);
      if (f !== null) grupo.frts.push(f);
    }
    const por_canal = Array.from(porCanalMap.values()).map((g) => ({
      canal: g.canal,
      conversaciones: g.conversaciones,
      sin_responder: g.sin_responder,
      frt_promedio_min: g.frts.length ? Math.round((g.frts.reduce((a, b) => a + b, 0) / g.frts.length) * 100) / 100 : 0,
    })).sort((a, b) => b.conversaciones - a.conversaciones);

    return {
      total_conversaciones: base.length,
      abiertas: convs.filter((c) => c.estado === 'abierta').length,
      sin_responder: enriquecidas.filter((c) => c.sin_responder).length,
      frt_promedio_min: promedio,
      frt_mediana_min: mediana,
      dentro_sla_pct: frts.length ? Math.round((dentroSla / frts.length) * 1000) / 10 : 100,
      sla_minutos: sla,
      por_canal,
    };
  }
}

export const defaultCrmConversacionesService = new CrmConversacionesService();

export const registrarMensajeConversacion = (...args) => defaultCrmConversacionesService.registrarMensaje(...args);
