import { CANALES_COMUNICACION } from '../../../core/stateMachine.js';

export const FETCH_TIMEOUT_MS = 10000;

function cleanPhone(raw) {
  return String(raw || '').replace(/\D+/g, '');
}

export class NotaInternaAdapter {
  async send({ asunto, mensaje }) {
    return {
      external_message_id: `nota-${Date.now()}`,
      raw: { asunto, mensaje },
    };
  }
}

export class FluentCrmAdapter {
  constructor({ fetchFn = fetch } = {}) {
    this.fetchFn = fetchFn;
  }

  async send({ config, contacto, evento, asunto, mensaje, payload = {} }) {
    const endpoint = String(config?.endpoint_url || '').trim();
    if (!endpoint) throw new Error('FluentCRM: falta endpoint_url (webhook o REST URL).');
    const headers = { 'Content-Type': 'application/json' };
    if (config.api_key_enc) headers.Authorization = `Bearer ${config.api_key_enc}`;

    const res = await this.fetchFn(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers,
      body: JSON.stringify({
        evento,
        email: contacto?.email || '',
        nombre: contacto?.nombre || '',
        asunto,
        mensaje,
        payload,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`FluentCRM HTTP ${res.status}: ${txt || res.statusText}`);
    }
    const data = await res.json().catch(() => ({}));
    return {
      external_message_id: String(data.id || data.message_id || `fc-${Date.now()}`),
      raw: data,
    };
  }
}

export class MailchimpAdapter {
  constructor({ fetchFn = fetch } = {}) {
    this.fetchFn = fetchFn;
  }

  async send() {
    throw new Error('Mailchimp ya no se usa para enviar avisos desde el CRM: el correo sale por el servicio de correo (canal email).');
  }
}

export class EmailBaseAdapter {
  constructor({ mailService = null } = {}) {
    this.mailService = mailService;
  }

  async send({ contacto, asunto, mensaje, payload = {}, user = null }) {
    const mailService = this.mailService || (await import('../../base/services/mailService.js')).defaultMailService;
    const email = String(contacto?.email || '').trim();
    if (!email) throw new Error('Email: el contacto no tiene email registrado.');
    const res = await mailService.enviarMail({
      contacto_id: contacto?.id || null,
      destinatario_email: email,
      asunto: String(asunto || '').trim() || 'Aviso de Vagnora ERP',
      cuerpo_texto: String(mensaje || ''),
      variables: (payload && typeof payload === 'object' && payload.variables) || {},
    }, user);
    return {
      external_message_id: `mail-${res?.id || Date.now()}`,
      raw: res,
    };
  }
}

export class WhatsAppAdapter {
  constructor({ fetchFn = fetch } = {}) {
    this.fetchFn = fetchFn;
  }

  async send({ config, contacto, mensaje }) {
    const phone = cleanPhone(contacto?.telefono);
    if (!phone) throw new Error('WhatsApp: el contacto no tiene teléfono.');
    const token = String(config?.api_key_enc || '').trim();
    const phoneId = String(config?.sender_id || '').trim();

    if (!token || !phoneId) {
      return {
        external_message_id: '',
        sin_configurar: true,
        wa_link: `https://wa.me/${phone}?text=${encodeURIComponent(mensaje || '')}`,
        raw: { mode: 'wa_link' },
      };
    }

    const base = String(config?.endpoint_url || `https://graph.facebook.com/v19.0/${phoneId}/messages`).trim();
    const res = await this.fetchFn(base, {
      method: 'POST',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone,
        type: 'text',
        text: { body: mensaje || '' },
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`WhatsApp HTTP ${res.status}: ${txt || res.statusText}`);
    }
    const data = await res.json().catch(() => ({}));
    return {
      external_message_id: String(data?.messages?.[0]?.id || `wa-${Date.now()}`),
      raw: data,
    };
  }
}

export class TelegramAdapter {
  constructor({ fetchFn = fetch } = {}) {
    this.fetchFn = fetchFn;
  }

  async send({ config, asunto, mensaje }) {
    const botToken = String(config?.api_key_enc || '').trim();
    const chatId = String(config?.sender_id || '').trim();
    if (!botToken || !chatId) throw new Error('Telegram: requiere Bot Token y Chat ID.');
    const base = String(config?.endpoint_url || `https://api.telegram.org/bot${botToken}/sendMessage`).trim();
    const text = asunto ? `*${asunto}*\n${mensaje || ''}` : (mensaje || '');
    const res = await this.fetchFn(base, {
      method: 'POST',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Telegram HTTP ${res.status}: ${txt || res.statusText}`);
    }
    const data = await res.json().catch(() => ({}));
    return {
      external_message_id: String(data?.result?.message_id || `tg-${Date.now()}`),
      raw: data,
    };
  }
}

export async function fetchTelegramUpdates(config, { offset = undefined, timeout = 0, limit = 50, fetchFn = fetch } = {}) {
  const token = String(config?.api_key_enc || '').trim();
  if (!token) throw new Error('Telegram: falta el token del bot (api_key_enc).');
  let base = String(config?.endpoint_url || '').trim().replace(/\/+$/, '');
  if (base.endsWith('/sendMessage')) base = base.slice(0, -'/sendMessage'.length);
  if (!base) base = `https://api.telegram.org/bot${token}`;
  const params = new URLSearchParams();
  if (offset !== undefined && offset !== null && Number(offset) > 0) params.set('offset', String(Math.trunc(Number(offset))));
  params.set('timeout', String(Math.max(0, Math.min(60, Number(timeout) || 0))));
  params.set('limit', String(Math.max(1, Math.min(100, Number(limit) || 50))));
  const url = `${base}/getUpdates?${params.toString()}`;
  const res = await (fetchFn || fetch)(url, { method: 'GET', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(`Telegram getUpdates HTTP ${res.status}: ${data?.description || res.statusText || 'error'}`);
  }
  return Array.isArray(data?.result) ? data.result : [];
}

export function createCrmChannelAdapter(canal, deps = {}) {
  switch (canal) {
    case CANALES_COMUNICACION.EMAIL:
      return new EmailBaseAdapter(deps);
    case CANALES_COMUNICACION.EMAIL_FLUENTCRM:
      return new FluentCrmAdapter(deps);
    case CANALES_COMUNICACION.EMAIL_MAILCHIMP:
      return new MailchimpAdapter(deps);
    case CANALES_COMUNICACION.WHATSAPP:
      return new WhatsAppAdapter(deps);
    case CANALES_COMUNICACION.TELEGRAM:
      return new TelegramAdapter(deps);
    case CANALES_COMUNICACION.NOTA_INTERNA:
    default:
      return new NotaInternaAdapter(deps);
  }
}
