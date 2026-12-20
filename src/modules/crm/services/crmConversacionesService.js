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
}

export const defaultCrmConversacionesService = new CrmConversacionesService();

export const registrarMensajeConversacion = (...args) => defaultCrmConversacionesService.registrarMensaje(...args);
