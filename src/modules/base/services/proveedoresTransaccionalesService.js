import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { getEmpresaConfig } from './configService.js';

/**
 * Adaptadores de proveedores transaccionales (§9): email (smtp_propio,
 * Brevo, SendGrid) y SMS/WhatsApp (Twilio). Sin credenciales configuradas
 * degradan con estado `no_configurado` legible, sin romper nada.
 * Las credenciales viven cifradas en empresa_config (enc:v1:).
 */

const EMAIL_PROVIDERS = ['smtp_propio', 'brevo', 'sendgrid'];
const SMS_PROVIDERS = ['ninguno', 'twilio'];

function enmascarar(valorEnc) {
  return valorEnc ? '••••••••' : '';
}

export class BrevoEmailAdapter {
  constructor({ apiKey = '', sender = '', fetchFn = null } = {}) {
    this.apiKey = apiKey;
    this.sender = sender;
    this.fetchFn = fetchFn;
  }

  async enviar({ para, asunto, cuerpo, cuerpoHtml } = {}) {
    if (!this.apiKey) return { estado: 'no_configurado', detalle: 'Brevo no está configurado: falta la API key en Configuración → Integraciones → Proveedores.' };
    const fetcher = this.fetchFn || ((...a) => globalThis.fetch(...a));
    const res = await fetcher('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': this.apiKey },
      body: JSON.stringify({
        sender: { email: this.sender },
        to: [{ email: para }],
        subject: asunto || '',
        textContent: cuerpo || '',
        htmlContent: cuerpoHtml || undefined,
      }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!res?.ok) return { estado: 'error', detalle: `Brevo respondió ${res?.status || 'sin respuesta'}.` };
    return { estado: 'enviado', proveedor: 'brevo', id: (await res.json().catch(() => ({})))?.messageId || null };
  }
}

export class SendgridEmailAdapter {
  constructor({ apiKey = '', sender = '', fetchFn = null } = {}) {
    this.apiKey = apiKey;
    this.sender = sender;
    this.fetchFn = fetchFn;
  }

  async enviar({ para, asunto, cuerpo, cuerpoHtml } = {}) {
    if (!this.apiKey) return { estado: 'no_configurado', detalle: 'SendGrid no está configurado: falta la API key en Configuración → Integraciones → Proveedores.' };
    const fetcher = this.fetchFn || ((...a) => globalThis.fetch(...a));
    const res = await fetcher('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: para }] }],
        from: { email: this.sender },
        subject: asunto || '',
        content: [
          ...(cuerpo ? [{ type: 'text/plain', value: cuerpo }] : []),
          ...(cuerpoHtml ? [{ type: 'text/html', value: cuerpoHtml }] : []),
        ],
      }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!res?.ok) return { estado: 'error', detalle: `SendGrid respondió ${res?.status || 'sin respuesta'}.` };
    return { estado: 'enviado', proveedor: 'sendgrid' };
  }
}

export class TwilioSmsAdapter {
  constructor({ accountSid = '', authToken = '', from = '', fetchFn = null } = {}) {
    this.accountSid = accountSid;
    this.authToken = authToken;
    this.from = from;
    this.fetchFn = fetchFn;
  }

  async enviar({ para, cuerpo } = {}) {
    if (!this.accountSid || !this.authToken) return { estado: 'no_configurado', detalle: 'Twilio no está configurado: faltan Account SID / Auth Token en Configuración → Integraciones → Proveedores.' };
    const fetcher = this.fetchFn || ((...a) => globalThis.fetch(...a));
    const form = new URLSearchParams({ To: String(para || ''), From: this.from, Body: String(cuerpo || '') });
    const res = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.accountSid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!res?.ok) return { estado: 'error', detalle: `Twilio respondió ${res?.status || 'sin respuesta'}.` };
    return { estado: 'enviado', proveedor: 'twilio', id: (await res.json().catch(() => ({})))?.sid || null };
  }
}

export class ProveedoresTransaccionalesService {
  constructor(deps = {}) {
    this.empresaConfigRepo = deps.empresaConfigRepo || new BaseRepository({ model: MODELS.empresa_config });
    this.getConfigFn = deps.getConfigFn || getEmpresaConfig;
    this.fetchFn = deps.fetchFn || null;
  }

  _filaConfig() {
    return this.empresaConfigRepo.query().orderBy('id', 'ASC').get() || null;
  }

  _cfgPlano() {
    const fila = this._filaConfig();
    const descifrar = (v) => { try { return v ? decryptSecret(String(v)) : ''; } catch { return ''; } };
    return {
      email_provider: String(fila?.proveedor_email_activo || 'smtp_propio'),
      email_api_key: descifrar(fila?.proveedor_email_api_key_enc),
      email_sender: String(fila?.proveedor_email_sender || ''),
      sms_provider: String(fila?.proveedor_sms_activo || 'ninguno'),
      twilio_sid: descifrar(fila?.proveedor_twilio_sid_enc),
      twilio_token: descifrar(fila?.proveedor_twilio_token_enc),
      sms_from: String(fila?.proveedor_sms_from || ''),
    };
  }

  /** Config enmascarada para la UI (nunca secretos en claro). */
  getConfig() {
    const fila = this._filaConfig();
    return {
      email_provider: String(fila?.proveedor_email_activo || 'smtp_propio'),
      email_api_key: enmascarar(fila?.proveedor_email_api_key_enc),
      has_email_api_key: Boolean(fila?.proveedor_email_api_key_enc),
      email_sender: String(fila?.proveedor_email_sender || ''),
      sms_provider: String(fila?.proveedor_sms_activo || 'ninguno'),
      twilio_sid: enmascarar(fila?.proveedor_twilio_sid_enc),
      has_twilio_sid: Boolean(fila?.proveedor_twilio_sid_enc),
      twilio_token: enmascarar(fila?.proveedor_twilio_token_enc),
      has_twilio_token: Boolean(fila?.proveedor_twilio_token_enc),
      sms_from: String(fila?.proveedor_sms_from || ''),
    };
  }

  saveConfig(b = {}, user = null) {
    const fila = this._filaConfig();
    if (!fila) throw new Error('No hay configuración de empresa cargada.');
    const patch = {};
    const emailProv = String(b.email_provider || fila.proveedor_email_activo || 'smtp_propio');
    if (!EMAIL_PROVIDERS.includes(emailProv)) throw new Error(`Proveedor de email inválido: ${emailProv}.`);
    patch.proveedor_email_activo = emailProv;
    const smsProv = String(b.sms_provider || fila.proveedor_sms_activo || 'ninguno');
    if (!SMS_PROVIDERS.includes(smsProv)) throw new Error(`Proveedor de SMS inválido: ${smsProv}.`);
    patch.proveedor_sms_activo = smsProv;
    if (b.email_sender !== undefined) patch.proveedor_email_sender = String(b.email_sender || '').trim();
    if (b.sms_from !== undefined) patch.proveedor_sms_from = String(b.sms_from || '').trim();
    const cifrarSiNuevo = (valor, columna) => {
      const v = String(valor || '').trim();
      if (!v || v.includes('•')) return;
      patch[columna] = encryptSecret(v);
    };
    cifrarSiNuevo(b.email_api_key, 'proveedor_email_api_key_enc');
    cifrarSiNuevo(b.twilio_sid, 'proveedor_twilio_sid_enc');
    cifrarSiNuevo(b.twilio_token, 'proveedor_twilio_token_enc');
    this.empresaConfigRepo.update(fila.id, patch, user);
    return this.getConfig();
  }

  crearAdaptadorEmail(cfg = null) {
    const c = cfg || this._cfgPlano();
    if (c.email_provider === 'brevo') return new BrevoEmailAdapter({ apiKey: c.email_api_key, sender: c.email_sender, fetchFn: this.fetchFn });
    if (c.email_provider === 'sendgrid') return new SendgridEmailAdapter({ apiKey: c.email_api_key, sender: c.email_sender, fetchFn: this.fetchFn });
    return {
      async enviar() {
        return { estado: 'no_configurado', detalle: 'El correo sale por el SMTP propio configurado en Empresa (sin API externa).' };
      },
    };
  }

  crearAdaptadorSms(cfg = null) {
    const c = cfg || this._cfgPlano();
    if (c.sms_provider === 'twilio') return new TwilioSmsAdapter({ accountSid: c.twilio_sid, authToken: c.twilio_token, from: c.sms_from, fetchFn: this.fetchFn });
    return {
      async enviar() {
        return { estado: 'no_configurado', detalle: 'Ningún proveedor de SMS configurado: elegí Twilio en Configuración → Integraciones → Proveedores.' };
      },
    };
  }

  /** Estado de verificación sin hacer llamadas reales si no hay credenciales. */
  verificarEstado() {
    const cfg = this._cfgPlano();
    const emailOk = cfg.email_provider === 'smtp_propio' ? true : Boolean(cfg.email_api_key);
    const smsOk = cfg.sms_provider === 'twilio' ? Boolean(cfg.twilio_sid && cfg.twilio_token) : cfg.sms_provider === 'ninguno';
    return {
      email: {
        proveedor: cfg.email_provider,
        configurado: emailOk,
        detalle: cfg.email_provider === 'smtp_propio'
          ? 'SMTP propio: se usa la configuración de correo de la empresa.'
          : emailOk ? 'Credenciales presentes (no se exponen).' : 'Falta la API key del proveedor.',
      },
      sms: {
        proveedor: cfg.sms_provider,
        configurado: smsOk,
        detalle: cfg.sms_provider === 'ninguno'
          ? 'Sin proveedor de SMS activo.'
          : smsOk ? 'Credenciales presentes (no se exponen).' : 'Faltan Account SID / Auth Token de Twilio.',
      },
    };
  }
}

export const defaultProveedoresTransaccionalesService = new ProveedoresTransaccionalesService();
