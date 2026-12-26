import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_CHEQUE, ESTADOS_VENTA, ORIGENES_CHEQUE } from '../../../core/stateMachine.js';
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

/**
 * Normaliza un teléfono a E.164 (+código de país). Los números locales
 * argentinos de 10 dígitos se asumen móviles (+54 9 …), que es como se
 * marcan en Argentina. Devuelve '' si no es un número usable.
 */
export function normalizarTelefonoE164(telefono, { pais = '54' } = {}) {
  const raw = String(telefono || '').trim();
  if (!raw) return '';
  const digitos = raw.replace(/\D/g, '');
  if (!digitos) return '';
  if (raw.startsWith('+')) return digitos.length >= 8 && digitos.length <= 15 ? `+${digitos}` : '';
  if (digitos.startsWith('00')) {
    const resto = digitos.slice(2);
    return resto.length >= 8 && resto.length <= 15 ? `+${resto}` : '';
  }
  const paisCod = String(pais || '54').replace(/\D/g, '');
  if (paisCod === '54') {
    if (digitos.length === 10) return `+549${digitos}`;
    if (digitos.length === 12 && digitos.startsWith('54')) return `+${digitos}`;
    if (digitos.length === 13 && digitos.startsWith('549')) return `+${digitos}`;
    return '';
  }
  if (digitos.startsWith(paisCod) && digitos.length >= 8) return `+${digitos}`;
  return digitos.length >= 10 ? `+${paisCod}${digitos}` : '';
}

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
    this.smsRepo = deps.smsRepo || new BaseRepository({ model: MODELS.sms_envios });
    this.chequeRepo = deps.chequeRepo || new BaseRepository({ model: MODELS.cheques });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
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
      sms_eventos: this._smsEventosDe(fila),
      cobranza_email_habilitado: Number(fila?.cobranza_email_habilitado) === 1,
    };
  }

  _smsEventosDe(fila) {
    try {
      const parsed = typeof fila?.sms_eventos_json === 'string'
        ? JSON.parse(fila.sms_eventos_json || '{}')
        : (fila?.sms_eventos_json || {});
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  }

  eventoSmsHabilitado(evento, cfg = null) {
    const eventos = cfg?.sms_eventos || this._smsEventosDe(this._filaConfig());
    return Boolean(eventos && eventos[String(evento || '')]);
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
      sms_eventos: this._smsEventosDe(fila),
      cobranza_email_habilitado: Number(fila?.cobranza_email_habilitado) === 1,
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
    if (b.cobranza_email_habilitado !== undefined) patch.cobranza_email_habilitado = b.cobranza_email_habilitado ? 1 : 0;
    if (b.sms_eventos !== undefined) {
      try {
        const parsed = typeof b.sms_eventos === 'string' ? JSON.parse(b.sms_eventos || '{}') : b.sms_eventos;
        patch.sms_eventos_json = JSON.stringify(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch { patch.sms_eventos_json = '{}'; }
    }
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

  /**
   * Encola un SMS transaccional (bindings opt-in por evento en
   * `sms_eventos_json`). Idempotente por evento+referencia+teléfono cuando
   * hay referencia; el envío real lo hace el worker (`sms_salientes`).
   */
  encolarSms({ telefono = '', cuerpo = '', evento = '', referencia = '', usuario = null } = {}) {
    const texto = String(cuerpo || '').trim().slice(0, 320);
    if (!texto) return { omitido: true, detalle: 'SMS sin cuerpo' };
    if (evento && !this.eventoSmsHabilitado(evento)) return { omitido: true, detalle: 'Evento SMS no habilitado' };
    const destino = normalizarTelefonoE164(telefono);
    const ref = String(referencia || '').trim();
    if (!destino) {
      if (ref) {
        const previoInv = this.smsRepo.query()
          .where('evento', String(evento)).where('referencia', ref).where('telefono', String(telefono || ''))
          .where('estado', 'omitido').get();
        if (previoInv) return { id: previoInv.id, omitido: true, existente: true };
      }
      const id = this.smsRepo.create({
        telefono: String(telefono || ''), cuerpo: texto, evento, referencia: ref,
        estado: 'omitido', detalle: 'Teléfono inválido para SMS (se requiere formato E.164)', intentos: 0,
      }, usuario);
      return { id, omitido: true };
    }
    if (ref) {
      const previo = this.smsRepo.query()
        .where('evento', String(evento)).where('referencia', ref).where('telefono', destino)
        .whereIn('estado', ['pendiente', 'enviado']).get();
      if (previo) return { id: previo.id, existente: true };
    }
    const id = this.smsRepo.create({
      telefono: destino, cuerpo: texto, evento, referencia: ref, estado: 'pendiente', intentos: 0,
    }, usuario);
    return { id };
  }

  async _despacharSms(row) {
    const intentos = Number(row.intentos || 0) + 1;
    const adaptador = this.crearAdaptadorSms();
    const res = await adaptador.enviar({ para: row.telefono, cuerpo: row.cuerpo }).catch((e) => ({
      estado: 'error', detalle: String(e?.message || e),
    }));
    const codigoHttp = Number(String(res?.detalle || '').match(/\b(401|403)\b/)?.[1] || 0);
    let patch;
    if (res?.estado === 'enviado') {
      patch = { estado: 'enviado', proveedor: res.proveedor || '', id_externo: res.id || '', detalle: '', intentos };
    } else if (res?.estado === 'no_configurado') {
      patch = { estado: 'omitido', detalle: res.detalle || '', intentos };
    } else if (codigoHttp === 401 || codigoHttp === 403 || intentos >= 3) {
      patch = { estado: 'fallido', detalle: res?.detalle || 'Error de envío', intentos };
    } else {
      patch = { estado: 'pendiente', detalle: res?.detalle || 'Error transitorio', intentos };
    }
    this.smsRepo.update(row.id, patch);
    return { ...res, estadoFila: patch.estado, intentos };
  }

  /** Envío inmediato (registra igual que la cola). */
  async enviarSms({ telefono = '', cuerpo = '', evento = '', referencia = '', usuario = null } = {}) {
    const encolado = this.encolarSms({ telefono, cuerpo, evento, referencia, usuario });
    if (encolado.omitido || encolado.existente) return encolado;
    const fila = this.smsRepo.findById(encolado.id);
    if (!fila) return encolado;
    const res = await this._despacharSms(fila);
    return { id: fila.id, ...res };
  }

  /**
   * Binding de vencimientos (§11): avisa por SMS los cheques de terceros en
   * cartera próximos a vencer y las facturas por cobrar próximas a vencer
   * (con saldo pendiente). Deduplica por referencia con la fecha de
   * vencimiento, así correrlo todos los días no repite avisos.
   */
  async encolarAvisosVencimientos({ dias = 3, hoy = new Date() } = {}) {
    if (!this.eventoSmsHabilitado('vencimientos')) return { encolados: 0 };
    const isoDia = (d) => d.toISOString().slice(0, 10);
    const desde = isoDia(new Date(hoy.getTime() - 7 * 86400000));
    const hasta = isoDia(new Date(hoy.getTime() + Math.max(0, Number(dias) || 0) * 86400000));
    const fmtM = (n) => `$ ${Number(n || 0).toLocaleString('es-AR')}`;
    let encolados = 0;
    const contar = (res) => { if (res?.id && !res.existente && !res.omitido) encolados += 1; };

    try {
      const cheques = this.chequeRepo.query()
        .where('origen', ORIGENES_CHEQUE.TERCEROS).where('estado', ESTADOS_CHEQUE.EN_CARTERA)
        .whereBetween('fecha_pago', [desde, hasta]).all();
      for (const ch of cheques) {
        const contacto = ch.contacto_origen_id ? this.contactoRepo.findById(Number(ch.contacto_origen_id)) : null;
        if (!contacto?.telefono) continue;
        contar(this.encolarSms({
          telefono: contacto.telefono,
          evento: 'vencimientos',
          referencia: `cheque:${ch.id}:${ch.fecha_pago}`,
          cuerpo: `Vagnora: tu cheque N° ${ch.numero} por ${fmtM(ch.monto)} vence el ${ch.fecha_pago}.`,
        }));
      }
    } catch { /* el aviso de vencimientos nunca bloquea la cola */ }

    try {
      let getFacturaImputado = null;
      try {
        const mod = await import('../../tesoreria/services/imputacionService.js');
        getFacturaImputado = mod.getFacturaImputado || null;
      } catch { getFacturaImputado = null; }
      const ventas = this.ventaRepo.query()
        .whereIn('estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA])
        .whereBetween('fecha_vencimiento', [desde, hasta]).all();
      for (const v of ventas) {
        const imputado = getFacturaImputado ? Number(getFacturaImputado('ventas', v.id) || 0) : 0;
        const saldo = Number((Number(v.total || 0) - Math.abs(imputado)).toFixed(2));
        if (!(saldo > 0)) continue;
        const contacto = v.contacto_id ? this.contactoRepo.findById(Number(v.contacto_id)) : null;
        if (!contacto?.telefono) continue;
        contar(this.encolarSms({
          telefono: contacto.telefono,
          evento: 'vencimientos',
          referencia: `venta:${v.id}:${v.fecha_vencimiento}`,
          cuerpo: `Vagnora: tu factura ${v.numero || `#${v.id}`} por ${fmtM(saldo)} vence el ${v.fecha_vencimiento}.`,
        }));
      }
    } catch { /* idem */ }

    return { encolados };
  }

  /** Procesa pendientes (cola `sms_salientes` del worker). */
  async procesarSmsPendientes({ limite = 20 } = {}) {
    await this.encolarAvisosVencimientos().catch(() => ({ encolados: 0 }));
    const filas = this.smsRepo.query().where('estado', 'pendiente').orderBy('id', 'ASC')
      .limit(Math.min(100, Math.max(1, Number(limite) || 20))).all();
    let enviados = 0;
    let fallidos = 0;
    let omitidos = 0;
    for (const fila of filas) {
      const res = await this._despacharSms(fila);
      if (res.estadoFila === 'enviado') enviados += 1;
      else if (res.estadoFila === 'fallido') fallidos += 1;
      else if (res.estadoFila === 'omitido') omitidos += 1;
    }
    return { procesados: filas.length, enviados, fallidos, omitidos };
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
