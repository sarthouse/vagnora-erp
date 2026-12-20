import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { CANALES_COMUNICACION, ESTADOS_OUTBOX_CRM } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { createCrmChannelAdapter } from './crmChannelAdapters.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { defaultCrmConversacionesService } from './crmConversacionesService.js';

const MASK = '********';

function isMasked(val) {
  const s = String(val || '').trim();
  return !s || s === MASK || /^\*+$/.test(s);
}

function sanitizeCanalConfig(row) {
  if (!row) return null;
  return {
    ...row,
    api_key_enc: row.api_key_enc ? MASK : '',
    api_secret_enc: row.api_secret_enc ? MASK : '',
    has_api_key: Boolean(row.api_key_enc),
    has_api_secret: Boolean(row.api_secret_enc),
  };
}

export class CrmComunicacionesService {
  constructor({
    canalRepo = new BaseRepository({ model: MODELS.crm_canales_config }),
    outboxRepo = new BaseRepository({ model: MODELS.crm_outbox }),
    interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    adapterFactory = createCrmChannelAdapter,
    listaEsperaRepo = new BaseRepository({ model: MODELS.crm_lista_espera_stock }),
    conversacionesService = defaultCrmConversacionesService,
    answerMeliQuestionFn = null,
    getMeliConfigFn = null,
  } = {}) {
    this.canalRepo = canalRepo;
    this.outboxRepo = outboxRepo;
    this.interaccionRepo = interaccionRepo;
    this.contactoRepo = contactoRepo;
    this.adapterFactory = adapterFactory;
    this.listaEsperaRepo = listaEsperaRepo;
    this.conversacionesService = conversacionesService;
    this.answerMeliQuestionFn = answerMeliQuestionFn;
    this.getMeliConfigFn = getMeliConfigFn;
  }

  _cifrarSiNuevo(valor, existente) {
    if (isMasked(valor)) return existente || '';
    const limpio = String(valor).trim();
    return limpio ? encryptSecret(limpio) : '';
  }

  _descifrarConfig(config) {
    if (!config) return config;
    const descifrar = (v) => {
      if (!v) return '';
      try { return decryptSecret(v); } catch { return String(v); }
    };
    return {
      ...config,
      api_key_enc: descifrar(config.api_key_enc),
      api_secret_enc: descifrar(config.api_secret_enc),
    };
  }

  listCanalesConfig() {
    const existing = this.canalRepo.query().orderBy('id', 'ASC').all();
    const byCanal = new Map(existing.map((r) => [r.canal, sanitizeCanalConfig(r)]));
    return Object.values(CANALES_COMUNICACION).map((canal) => byCanal.get(canal) || {
      id: null,
      canal,
      activo: canal === CANALES_COMUNICACION.NOTA_INTERNA ? 1 : 0,
      endpoint_url: '',
      api_key_enc: '',
      api_secret_enc: '',
      has_api_key: false,
      has_api_secret: false,
      sender_id: '',
      config_json: '{}',
    });
  }

  saveCanalConfig(b = {}, user = null) {
    const canal = String(b.canal || '').trim();
    if (!Object.values(CANALES_COMUNICACION).includes(canal)) {
      throw new Error(`Canal inválido: ${canal}`);
    }
    const existing = this.canalRepo.query().where('canal', canal).get();
    const payload = {
      canal,
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : (existing ? Number(existing.activo) : 1),
      endpoint_url: b.endpoint_url !== undefined ? String(b.endpoint_url || '').trim() : (existing?.endpoint_url || ''),
      api_key_enc: this._cifrarSiNuevo(b.api_key_enc, existing?.api_key_enc || ''),
      api_secret_enc: this._cifrarSiNuevo(b.api_secret_enc, existing?.api_secret_enc || ''),
      sender_id: b.sender_id !== undefined ? String(b.sender_id || '').trim() : (existing?.sender_id || ''),
      config_json: typeof b.config_json === 'string'
        ? b.config_json
        : JSON.stringify(b.config || (existing ? JSON.parse(existing.config_json || '{}') : {})),
    };

    if (existing) {
      this.canalRepo.validate(payload, { partial: true });
      this.canalRepo.update(existing.id, payload, user);
      return sanitizeCanalConfig(this.canalRepo.findById(existing.id));
    }
    this.canalRepo.validate(payload);
    const id = this.canalRepo.create(payload, user);
    return sanitizeCanalConfig(this.canalRepo.findById(id));
  }

  listOutbox({ estado = null, canal = null, limit = 50 } = {}) {
    const qb = this.outboxRepo.query('o')
      .select('o.*', 'c.nombre as contacto_nombre', 'c.email as contacto_email', 'c.telefono as contacto_telefono')
      .leftJoin('contactos', 'c', 'c.id', 'o.contacto_id')
      .orderBy('o.id', 'DESC')
      .limit(Math.max(1, Math.min(200, Number(limit || 50))));
    if (estado) qb.where('o.estado', String(estado).trim());
    if (canal) qb.where('o.canal', String(canal).trim());
    return qb.all();
  }

  encolarMensaje({
    contacto_id = null,
    oportunidad_id = null,
    evento = 'manual',
    canal = CANALES_COMUNICACION.NOTA_INTERNA,
    asunto = '',
    mensaje = '',
    payload = {},
    idempotency_key = null,
    transaccional = false,
  } = {}, user = null) {
    const cleanMsg = String(mensaje || '').trim();
    if (!cleanMsg) throw new Error('El mensaje es obligatorio.');
    const key = String(idempotency_key || `${evento}:${canal}:${contacto_id || 0}:${crypto.randomUUID()}`).trim();

    const yaExiste = this.outboxRepo.query().where('idempotency_key', key).get();
    if (yaExiste) return { outbox: yaExiste, deduplicated: true };

    const contacto = contacto_id ? this.contactoRepo.findById(Number(contacto_id)) : null;
    let estado = ESTADOS_OUTBOX_CRM.QUEUED;
    let errorMsg = '';

    if (!transaccional && contacto && Number(contacto.acepta_marketing ?? 1) === 0 && canal !== CANALES_COMUNICACION.NOTA_INTERNA && canal !== CANALES_COMUNICACION.TELEGRAM) {
      estado = ESTADOS_OUTBOX_CRM.SUPPRESSED;
      errorMsg = 'Contacto con opt-out de marketing (acepta_marketing = 0).';
    } else if ((canal === CANALES_COMUNICACION.EMAIL || canal === CANALES_COMUNICACION.EMAIL_FLUENTCRM || canal === CANALES_COMUNICACION.EMAIL_MAILCHIMP) && (!contacto || !String(contacto.email || '').trim())) {
      estado = ESTADOS_OUTBOX_CRM.SUPPRESSED;
      errorMsg = 'El contacto no tiene email registrado.';
    } else if (canal === CANALES_COMUNICACION.WHATSAPP && (!contacto || !String(contacto.telefono || '').trim())) {
      estado = ESTADOS_OUTBOX_CRM.SUPPRESSED;
      errorMsg = 'El contacto no tiene teléfono registrado.';
    }

    const rowPayload = {
      idempotency_key: key,
      contacto_id: contacto_id ? Number(contacto_id) : null,
      oportunidad_id: oportunidad_id ? Number(oportunidad_id) : null,
      evento: String(evento || 'manual').trim(),
      canal,
      transaccional: transaccional ? 1 : 0,
      asunto: String(asunto || '').trim(),
      mensaje: cleanMsg,
      payload_json: typeof payload === 'string' ? payload : JSON.stringify(payload || {}),
      estado,
      intentos: 0,
      external_message_id: '',
      error_msg: errorMsg,
      sent_at: '',
    };
    this.outboxRepo.validate(rowPayload);
    const id = this.outboxRepo.create(rowPayload, user);
    return { outbox: this.outboxRepo.findById(id), deduplicated: false };
  }

  async _despacharItem(item, user = null) {
    const config = this.canalRepo.query().where('canal', item.canal).get();
    if (item.canal !== CANALES_COMUNICACION.NOTA_INTERNA && (!config || Number(config.activo) === 0)) {
      this.outboxRepo.update(item.id, {
        estado: ESTADOS_OUTBOX_CRM.FAILED,
        intentos: Number(item.intentos || 0) + 1,
        error_msg: `Canal "${item.canal}" no está activo/configurado.`,
      }, user);
      return this.outboxRepo.findById(item.id);
    }

    const contacto = item.contacto_id ? this.contactoRepo.findById(item.contacto_id) : null;
    let payloadObj = {};
    try { payloadObj = JSON.parse(item.payload_json || '{}'); } catch { payloadObj = {}; }

    const adapter = this.adapterFactory(item.canal);
    try {
      const res = await adapter.send({
        config: this._descifrarConfig(config),
        contacto,
        evento: item.evento,
        asunto: item.asunto,
        mensaje: item.mensaje,
        payload: payloadObj,
        user,
      });

      if (res?.sin_configurar) {
        this.outboxRepo.update(item.id, {
          estado: ESTADOS_OUTBOX_CRM.UNCERTAIN,
          intentos: Number(item.intentos || 0) + 1,
          external_message_id: '',
          error_msg: 'WhatsApp sin configurar: se generó el enlace wa.me para envío manual; no se confirmó envío.',
          sent_at: '',
        }, user);
        if (item.contacto_id) {
          this.interaccionRepo.create({
            contacto_id: item.contacto_id,
            oportunidad_id: item.oportunidad_id || null,
            canal: item.canal,
            direccion: 'saliente',
            asunto: item.asunto,
            mensaje: item.mensaje,
            estado_envio: ESTADOS_OUTBOX_CRM.UNCERTAIN,
            referencia_externa: `wa-link:${item.id}`,
            usuario_id: user?.id || null,
          }, user);
        }
        const actualizadoWa = this.outboxRepo.findById(item.id);
        return res.wa_link ? { ...actualizadoWa, wa_link: res.wa_link } : actualizadoWa;
      }

      const nowIso = new Date().toISOString();
      this.outboxRepo.update(item.id, {
        estado: ESTADOS_OUTBOX_CRM.ACCEPTED,
        intentos: Number(item.intentos || 0) + 1,
        external_message_id: String(res?.external_message_id || ''),
        error_msg: '',
        sent_at: nowIso,
      }, user);

      // Los canales externos se espejan en la bitacora via registrarMensaje (abajo).
      if (item.contacto_id && item.canal === CANALES_COMUNICACION.NOTA_INTERNA) {
        this.interaccionRepo.create({
          contacto_id: item.contacto_id,
          oportunidad_id: item.oportunidad_id || null,
          canal: item.canal,
          direccion: item.canal === CANALES_COMUNICACION.NOTA_INTERNA ? 'interno' : 'saliente',
          asunto: item.asunto,
          mensaje: item.mensaje,
          estado_envio: ESTADOS_OUTBOX_CRM.ACCEPTED,
          referencia_externa: String(res?.external_message_id || `outbox:${item.id}`),
          usuario_id: user?.id || null,
        }, user);
      }

      if (item.canal !== CANALES_COMUNICACION.NOTA_INTERNA && item.contacto_id) {
        try {
          this.conversacionesService.registrarMensaje({
            contacto_id: item.contacto_id,
            oportunidad_id: item.oportunidad_id || null,
            canal: item.canal,
            direccion: 'saliente',
            asunto: item.asunto,
            cuerpo: item.mensaje,
            payload: payloadObj,
            estado_envio: ESTADOS_OUTBOX_CRM.ACCEPTED,
            external_message_id: String(res?.external_message_id || ''),
            usuario_id: user?.id || null,
            identificador_externo: payloadObj.identificador_externo || payloadObj.chat_id || (item.canal === CANALES_COMUNICACION.TELEGRAM ? (config?.sender_id || null) : null),
            sent_at: nowIso,
          }, user);
        } catch (errConv) {
          this.outboxRepo.update(item.id, {
            error_msg: `Aviso aceptado; no se pudo espejar en conversaciones: ${String(errConv?.message || errConv).slice(0, 200)}`,
          }, user);
        }
      }

      if (item.evento === 'stock_repuesto' && payloadObj.waitlist_id) {
        try {
          this.listaEsperaRepo.update(Number(payloadObj.waitlist_id), {
            notificado: 1,
            fecha_notificacion: new Date().toISOString().slice(0, 10),
          }, user);
        } catch (err) {
          this.outboxRepo.update(item.id, {
            error_msg: `Aviso aceptado, pero la lista de espera no se marcó notificada: ${String(err?.message || err).slice(0, 200)}`,
          }, user);
        }
      }

      const updated = this.outboxRepo.findById(item.id);
      return res?.wa_link ? { ...updated, wa_link: res.wa_link } : updated;
    } catch (err) {
      const nextEstado = /timeout|network|fetch failed|ECONNRESET/i.test(err.message)
        ? ESTADOS_OUTBOX_CRM.UNCERTAIN
        : ESTADOS_OUTBOX_CRM.FAILED;
      this.outboxRepo.update(item.id, {
        estado: nextEstado,
        intentos: Number(item.intentos || 0) + 1,
        error_msg: String(err.message || 'Error al despachar').slice(0, 500),
      }, user);
      return this.outboxRepo.findById(item.id);
    }
  }

  async despacharPendientes({ limit = 20 } = {}, user = null) {
    const items = this.outboxRepo.query()
      .where('estado', ESTADOS_OUTBOX_CRM.QUEUED)
      .orderBy('id', 'ASC')
      .limit(Math.max(1, Math.min(100, Number(limit || 20))))
      .all();
    const results = [];
    for (const item of items) {
      results.push(await this._despacharItem(item, user));
    }
    return { procesados: results.length, resultados: results };
  }

  async responderConversacion(conversacionId, cuerpo, user = null) {
    const conv = this.conversacionesService.conversacionRepo.findById(Number(conversacionId));
    if (!conv) {
      const err = new Error('Conversación no encontrada.');
      err.status = 404;
      throw err;
    }
    const texto = String(cuerpo || '').trim();
    if (!texto) throw new Error('El mensaje de respuesta es obligatorio.');

    if (conv.canal === CANALES_COMUNICACION.MERCADOLIBRE) {
      const mensajes = this.conversacionesService.mensajeRepo.query()
        .where('conversacion_id', conv.id)
        .orderBy('id', 'DESC')
        .all();
      const ultimaEntranteIdx = mensajes.findIndex((m) => m.direccion === 'entrante' && String(m.external_message_id || '').trim());
      const ultimaEntrante = ultimaEntranteIdx >= 0 ? mensajes[ultimaEntranteIdx] : null;
      const yaRespondida = ultimaEntranteIdx > 0 && mensajes.slice(0, ultimaEntranteIdx).some((m) => m.direccion === 'saliente');
      if (!ultimaEntrante || yaRespondida) {
        throw new Error('Esta conversación de Mercado Libre no tiene una pregunta pendiente de respuesta.');
      }
      let payloadPregunta = {};
      try { payloadPregunta = JSON.parse(ultimaEntrante.payload_json || '{}'); } catch { payloadPregunta = {}; }
      const meliMod = (!this.answerMeliQuestionFn || !this.getMeliConfigFn)
        ? await import('../../mercadolibre/services/meliService.js')
        : null;
      const cfg = this.getMeliConfigFn
        ? this.getMeliConfigFn({ unmask: true, tienda_id: payloadPregunta.tienda_id || null })
        : meliMod.getMeliConfig({ unmask: true, tienda_id: payloadPregunta.tienda_id || null });
      if (!cfg?.access_token) {
        throw new Error('La cuenta de Mercado Libre no está configurada para responder preguntas.');
      }
      const responderFn = this.answerMeliQuestionFn || meliMod.answerMeliQuestion;
      const respuesta = await responderFn(cfg, Number(ultimaEntrante.external_message_id), texto);
      const r = this.conversacionesService.registrarMensaje({
        contacto_id: conv.contacto_id,
        oportunidad_id: conv.oportunidad_id || null,
        canal: conv.canal,
        direccion: 'saliente',
        cuerpo: texto,
        payload: { question_id: Number(ultimaEntrante.external_message_id), item_id: payloadPregunta.item_id ?? null },
        estado_envio: ESTADOS_OUTBOX_CRM.ACCEPTED,
        external_message_id: '',
        identificador_externo: conv.identificador_externo || '',
      }, user);
      return { conversacion: r.conversacion, mensaje: r.mensaje, outbox: null, respuesta_meli: respuesta };
    }

    if (conv.canal === CANALES_COMUNICACION.NOTA_INTERNA) {
      const r = this.conversacionesService.registrarMensaje({
        contacto_id: conv.contacto_id,
        oportunidad_id: conv.oportunidad_id || null,
        canal: conv.canal,
        direccion: 'interno',
        cuerpo: texto,
        estado_envio: ESTADOS_OUTBOX_CRM.ACCEPTED,
        identificador_externo: conv.identificador_externo || '',
      }, user);
      return { conversacion: r.conversacion, mensaje: r.mensaje, outbox: null };
    }

    const { outbox } = this.encolarMensaje({
      contacto_id: conv.contacto_id,
      oportunidad_id: conv.oportunidad_id || null,
      evento: 'respuesta_manual',
      canal: conv.canal,
      mensaje: texto,
      payload: { conversacion_id: conv.id, identificador_externo: conv.identificador_externo || '' },
      transaccional: true,
    }, user);
    await this.despacharPendientes({ limit: 20 }, user).catch(() => {});
    return {
      outbox: this.outboxRepo.findById(outbox.id),
      conversacion: this.conversacionesService.conversacionRepo.findById(conv.id),
    };
  }

  async reintentarOutbox(id, user = null) {
    const item = this.outboxRepo.findById(Number(id));
    if (!item) {
      const err = new Error('Registro de outbox no encontrado.');
      err.status = 404;
      throw err;
    }
    if (item.estado === ESTADOS_OUTBOX_CRM.ACCEPTED) {
      throw new Error('El mensaje ya fue aceptado/enviado.');
    }
    return this._despacharItem(item, user);
  }
}

export const defaultCrmComunicacionesService = new CrmComunicacionesService();
