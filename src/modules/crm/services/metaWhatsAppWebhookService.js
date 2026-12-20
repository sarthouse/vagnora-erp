import crypto from 'node:crypto';

import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { CANALES_COMUNICACION } from '../../../core/stateMachine.js';
import { decryptSecret } from '../../../core/cryptoVault.js';
import { createLogger } from '../../../core/logger.js';
import { defaultCrmConversacionesService } from './crmConversacionesService.js';

const log = createLogger('whatsapp-webhook');

function digitos(raw) {
  return String(raw || '').replace(/\D+/g, '');
}

function igualEnTiempoConstante(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseConfigJson(config) {
  try {
    const parsed = JSON.parse(config?.config_json || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function estaHabilitado(config) {
  if (!config || Number(config.activo) !== 1) return false;
  const cfg = parseConfigJson(config);
  return cfg.webhook_habilitado === true || cfg.webhook_habilitado === 'true' || cfg.webhook_habilitado === 1;
}

function cuerpoPorTipo(msg = {}) {
  const caption = String(msg.image?.caption || msg.document?.caption || msg.video?.caption || '').trim();
  switch (msg.type) {
    case 'text':
      return String(msg.text?.body || '').trim();
    case 'image':
      return caption ? `[Imagen] ${caption}` : '[Imagen]';
    case 'audio':
      return '[Audio]';
    case 'document':
      return caption ? `[Documento] ${caption}` : '[Documento]';
    case 'video':
      return caption ? `[Video] ${caption}` : '[Video]';
    case 'sticker':
      return '[Sticker]';
    case 'location': {
      const loc = msg.location || {};
      const detalle = [loc.name, loc.address].filter(Boolean).join(' ');
      return detalle ? `[Ubicación] ${detalle}` : '[Ubicación]';
    }
    case 'contacts':
      return '[Contacto]';
    case 'button':
      return String(msg.button?.text || msg.text?.body || '[Botón]').trim();
    case 'interactive': {
      const inter = msg.interactive || {};
      const titulo = inter.button_reply?.title || inter.list_reply?.title || '';
      return titulo ? String(titulo).trim() : '[Respuesta]';
    }
    case 'reaction':
      return msg.reaction?.emoji ? `[Reacción] ${msg.reaction.emoji}` : '[Reacción]';
    default:
      return caption ? `[${msg.type || 'mensaje'}] ${caption}` : `[${msg.type || 'mensaje'}]`;
  }
}

function referralDelMensaje(msg = {}) {
  const ref = msg.referral || {};
  const out = {};
  for (const clave of ['ctwa_clid', 'source_id', 'source_type', 'source_url', 'headline']) {
    if (ref[clave] !== undefined && ref[clave] !== null && String(ref[clave]) !== '') {
      out[clave] = String(ref[clave]);
    }
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Webhook público opt-in de WhatsApp/Meta (§8 Fase 3): verifica la firma
 * HMAC-SHA256 sobre el raw body con el App Secret descifrado, y registra los
 * entrantes vía `crmConversacionesService` (dedupe por wamid). Si el número
 * no coincide con ningún contacto/conversación, no inventa contactos.
 */
export class MetaWhatsAppWebhookService {
  constructor({
    canalRepo = new BaseRepository({ model: MODELS.crm_canales_config }),
    conversacionRepo = new BaseRepository({ model: MODELS.crm_conversaciones }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades }),
    conversacionesService = defaultCrmConversacionesService,
  } = {}) {
    this.canalRepo = canalRepo;
    this.conversacionRepo = conversacionRepo;
    this.contactoRepo = contactoRepo;
    this.oportunidadRepo = oportunidadRepo;
    this.conversacionesService = conversacionesService;
  }

  configsHabilitadas() {
    return this.canalRepo.query()
      .where('canal', CANALES_COMUNICACION.WHATSAPP)
      .where('activo', 1)
      .all()
      .filter(estaHabilitado);
  }

  verifyTokenValido(token) {
    const buscado = String(token || '');
    if (!buscado) return false;
    return this.configsHabilitadas().some((cfg) => {
      const esperado = String(parseConfigJson(cfg).webhook_verify_token || '');
      return esperado !== '' && igualEnTiempoConstante(buscado, esperado);
    });
  }

  verificarFirma(rawBody, signatureHeader, secretPlano) {
    const header = String(signatureHeader || '');
    if (!header.startsWith('sha256=') || !secretPlano || !rawBody) return false;
    const hexRecibido = header.slice('sha256='.length).trim();
    const esperado = crypto.createHmac('sha256', secretPlano).update(rawBody).digest('hex');
    return igualEnTiempoConstante(hexRecibido, esperado);
  }

  configQueVerifica(rawBody, signatureHeader) {
    for (const cfg of this.configsHabilitadas()) {
      if (!String(cfg.api_secret_enc || '').trim()) continue;
      let secret = '';
      try { secret = decryptSecret(cfg.api_secret_enc); } catch { secret = ''; }
      if (secret && this.verificarFirma(rawBody, signatureHeader, secret)) return cfg;
    }
    return null;
  }

  _resolverContacto(identificador) {
    const conv = this.conversacionRepo.query()
      .where('canal', CANALES_COMUNICACION.WHATSAPP)
      .where('identificador_externo', identificador)
      .get();
    if (conv?.contacto_id) {
      return { contactoId: conv.contacto_id, conversacion: conv, identificadorUsar: identificador };
    }
    const ultimos10 = identificador.slice(-10);
    if (ultimos10.length === 10) {
      for (const contacto of this.contactoRepo.query().all()) {
        if (digitos(contacto.telefono).slice(-10) === ultimos10) {
          const convDelContacto = this.conversacionRepo.query()
            .where('contacto_id', contacto.id)
            .where('canal', CANALES_COMUNICACION.WHATSAPP)
            .orderBy('id', 'DESC')
            .get();
          return {
            contactoId: contacto.id,
            conversacion: convDelContacto || null,
            identificadorUsar: convDelContacto?.identificador_externo || identificador,
          };
        }
      }
    }
    return null;
  }

  _aplicarAtribucion({ contactoId, conversacion, referral }) {
    if (!referral?.ctwa_clid) return;
    let oportunidadId = Number(conversacion?.oportunidad_id || 0) || null;
    if (!oportunidadId) {
      const abierta = this.oportunidadRepo.query()
        .where('contacto_id', contactoId)
        .orderBy('id', 'DESC')
        .all()
        .find((o) => o.etapa !== 'Ganado' && o.etapa !== 'Perdido');
      oportunidadId = abierta?.id || null;
    }
    if (!oportunidadId) return;
    const actual = this.oportunidadRepo.findById(oportunidadId);
    if (!actual) return;
    const patch = {};
    if (!String(actual.ctwa_clid || '').trim()) patch.ctwa_clid = referral.ctwa_clid;
    if (!String(actual.utm_source || '').trim()) patch.utm_source = 'meta_ctwa';
    if (!String(actual.campana || '').trim()) {
      patch.campana = referral.source_id || referral.headline || 'ctwa';
    }
    if (Object.keys(patch).length) this.oportunidadRepo.update(oportunidadId, patch);
  }

  procesarPayload(body = {}) {
    let recibidos = 0;
    let omitidos = 0;
    let duplicados = 0;
    const entries = Array.isArray(body?.entry) ? body.entry : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        if (change?.field !== 'messages') continue;
        const value = change.value || {};
        // value.statuses (recibos de entrega) se ignora en esta pasada.
        const messages = Array.isArray(value.messages) ? value.messages : [];
        for (const msg of messages) {
          const identificador = digitos(msg?.from);
          const externalId = String(msg?.id || '').trim();
          const cuerpo = cuerpoPorTipo(msg);
          if (!identificador || !externalId || !cuerpo) {
            omitidos += 1;
            continue;
          }
          const resuelto = this._resolverContacto(identificador);
          if (!resuelto) {
            log.warn('Mensaje de WhatsApp entrante sin contacto vinculado; se omite sin crear contacto', {
              desdeUltimos4: identificador.slice(-4),
            });
            omitidos += 1;
            continue;
          }
          const referral = referralDelMensaje(msg);
          const payload = {
            type: msg.type || 'text',
            ...(msg.timestamp ? { timestamp: msg.timestamp } : {}),
            ...(referral ? { referral } : {}),
          };
          const sentAt = msg.timestamp && Number(msg.timestamp) > 0
            ? new Date(Number(msg.timestamp) * 1000).toISOString()
            : undefined;
          const resultado = this.conversacionesService.registrarMensaje({
            contacto_id: resuelto.contactoId,
            oportunidad_id: resuelto.conversacion?.oportunidad_id || null,
            canal: CANALES_COMUNICACION.WHATSAPP,
            direccion: 'entrante',
            cuerpo,
            payload,
            estado_envio: 'recibido',
            external_message_id: externalId,
            identificador_externo: resuelto.identificadorUsar,
            sent_at: sentAt,
          });
          if (resultado.duplicado) duplicados += 1;
          else recibidos += 1;
          this._aplicarAtribucion({ contactoId: resuelto.contactoId, conversacion: resuelto.conversacion, referral });
        }
      }
    }
    return { recibidos, omitidos, duplicados };
  }
}

export const defaultMetaWhatsAppWebhookService = new MetaWhatsAppWebhookService();
