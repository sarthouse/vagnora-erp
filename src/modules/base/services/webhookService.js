import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { CryptoVault } from '../../../core/cryptoVault.js';
import { getCurrentDbName, runWithDatabase } from '../../../db.js';
import { getActiveEmpresaId, runWithEmpresa } from '../../../core/empresaContext.js';
import { WEBHOOK_EVENTS } from './apiDocsService.js';

const ALLOWED_EVENTS = new Set(['*', ...WEBHOOK_EVENTS.map(e => e.id)]);

function parseJson(raw, fallback) {
  try {
    return JSON.parse(raw || '') ?? fallback;
  } catch {
    return fallback;
  }
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

export function validateWebhookUrl(rawUrl, { allowLocal = process.env.NODE_ENV !== 'production' } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('La URL del webhook no es válida.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('La URL del webhook debe usar http:// o https://');
  }
  if (!allowLocal && isPrivateHost(parsed.hostname)) {
    throw new Error('No se permiten direcciones internas o privadas como destino de webhook.');
  }
  return parsed.toString();
}

export function signWebhookPayload(secret, timestampSec, rawBody) {
  const mac = crypto.createHmac('sha256', String(secret || ''))
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

export class WebhookService {
  constructor({ webhookRepo, deliveryRepo, vault, fetchFn } = {}) {
    this.webhookRepo = webhookRepo || new BaseRepository({ model: MODELS.webhooks });
    this.deliveryRepo = deliveryRepo || new BaseRepository({ model: MODELS.webhook_deliveries });
    this.vault = vault || new CryptoVault();
    this.fetchFn = fetchFn || ((...args) => globalThis.fetch(...args));
  }

  _sanitizeWebhook(row) {
    if (!row) return null;
    const plainSecret = row.secret_enc ? this.vault.decrypt(row.secret_enc) : '';
    const { secret_enc: _omit, ...rest } = row;
    return {
      ...rest,
      eventos: parseJson(row.eventos_json, []),
      headers: parseJson(row.headers_json, {}),
      secret_masked: plainSecret ? `whsec_••••${plainSecret.slice(-4)}` : '',
    };
  }

  _normalizeEvents(eventos) {
    const arr = Array.isArray(eventos) ? eventos.map(e => String(e).trim()).filter(Boolean) : [];
    if (!arr.length) throw new Error('Debe seleccionar al menos un evento para el webhook.');
    for (const ev of arr) {
      if (!ALLOWED_EVENTS.has(ev)) throw new Error(`Evento de webhook desconocido: ${ev}`);
    }
    return [...new Set(arr)];
  }

  listWebhooks() {
    return this.webhookRepo.query().orderBy('id', 'DESC').all().map(r => this._sanitizeWebhook(r));
  }

  createWebhook(data = {}) {
    const nombre = String(data.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del webhook es obligatorio.');
    const url = validateWebhookUrl(data.url);
    const eventos = this._normalizeEvents(data.eventos);
    const plainSecret = String(data.secret || '').trim() || `whsec_${crypto.randomBytes(24).toString('hex')}`;
    const headersObj = (data.headers && typeof data.headers === 'object' && !Array.isArray(data.headers)) ? data.headers : {};

    const id = this.webhookRepo.create({
      nombre,
      url,
      secret_enc: this.vault.encrypt(plainSecret),
      eventos_json: JSON.stringify(eventos),
      headers_json: JSON.stringify(headersObj),
      activo: data.activo === false || Number(data.activo) === 0 ? 0 : 1,
      max_reintentos: Math.min(10, Math.max(1, Number(data.max_reintentos) || 5)),
      timeout_ms: Math.min(30000, Math.max(1000, Number(data.timeout_ms) || 8000)),
    });
    return {
      id,
      secret: plainSecret,
      webhook: this._sanitizeWebhook(this.webhookRepo.findById(id)),
    };
  }

  updateWebhook(id, data = {}) {
    const existing = this.webhookRepo.findById(Number(id));
    if (!existing) return false;
    const patch = {};
    if (data.nombre !== undefined) {
      const n = String(data.nombre || '').trim();
      if (!n) throw new Error('El nombre es obligatorio.');
      patch.nombre = n;
    }
    if (data.url !== undefined) patch.url = validateWebhookUrl(data.url);
    if (data.eventos !== undefined) patch.eventos_json = JSON.stringify(this._normalizeEvents(data.eventos));
    if (data.headers !== undefined && typeof data.headers === 'object' && !Array.isArray(data.headers)) {
      patch.headers_json = JSON.stringify(data.headers);
    }
    if (data.activo !== undefined) patch.activo = (data.activo === true || Number(data.activo) === 1) ? 1 : 0;
    if (data.max_reintentos !== undefined) patch.max_reintentos = Math.min(10, Math.max(1, Number(data.max_reintentos) || 5));
    if (data.timeout_ms !== undefined) patch.timeout_ms = Math.min(30000, Math.max(1000, Number(data.timeout_ms) || 8000));
    if (data.secret && !String(data.secret).includes('••••')) {
      patch.secret_enc = this.vault.encrypt(String(data.secret).trim());
    }
    return this.webhookRepo.update(Number(id), patch);
  }

  rotateWebhookSecret(id) {
    const existing = this.webhookRepo.findById(Number(id));
    if (!existing) return null;
    const plainSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    this.webhookRepo.update(Number(id), { secret_enc: this.vault.encrypt(plainSecret) });
    return {
      id: Number(id),
      secret: plainSecret,
      webhook: this._sanitizeWebhook(this.webhookRepo.findById(Number(id))),
    };
  }

  deleteWebhook(id) {
    return this.webhookRepo.delete(Number(id));
  }

  listDeliveries(webhookId, { limit = 50 } = {}) {
    return this.deliveryRepo.query()
      .where('webhook_id', Number(webhookId))
      .orderBy('id', 'DESC')
      .limit(Math.min(200, Math.max(1, Number(limit) || 50)))
      .all();
  }

  async deliverById(deliveryId) {
    const deliv = this.deliveryRepo.findById(Number(deliveryId));
    if (!deliv) return null;
    const wh = this.webhookRepo.findById(Number(deliv.webhook_id));
    if (!wh) return null;

    const secret = wh.secret_enc ? this.vault.decrypt(wh.secret_enc) : '';
    const ts = Math.floor(Date.now() / 1000);
    const rawBody = deliv.payload_json || '{}';
    const sig = signWebhookPayload(secret, ts, rawBody);
    const extraHeaders = parseJson(wh.headers_json, {});
    const started = Date.now();
    const intento = Number(deliv.intentos || 0) + 1;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Number(wh.timeout_ms) || 8000);
      let resp;
      try {
        resp = await this.fetchFn(wh.url, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            ...extraHeaders,
            'Content-Type': 'application/json',
            'User-Agent': 'Vagnora-ERP-Webhooks/1.0',
            'X-Vagnora-Event': deliv.evento,
            'X-Vagnora-Delivery': deliv.event_id || String(deliv.id),
            'X-Vagnora-Signature': sig,
          },
          body: rawBody,
        });
      } finally {
        clearTimeout(timer);
      }

      const text = await resp.text().catch(() => '');
      const dur = Date.now() - started;
      const ok = resp.ok || (resp.status >= 200 && resp.status < 300);

      if (ok) {
        this.deliveryRepo.update(deliv.id, {
          estado: 'enviado',
          intentos: intento,
          http_status: resp.status,
          response_preview: String(text || '').slice(0, 1000),
          error_msg: '',
          duracion_ms: dur,
          enviado_at: new Date().toISOString(),
        });
      } else {
        const maxRetries = Number(wh.max_reintentos) || 5;
        const exhausted = intento >= maxRetries;
        const delayMs = 60_000 * (2 ** (intento - 1));
        this.deliveryRepo.update(deliv.id, {
          estado: exhausted ? 'fallido' : 'reintentando',
          intentos: intento,
          http_status: resp.status,
          response_preview: String(text || '').slice(0, 1000),
          error_msg: `HTTP ${resp.status}`,
          proximo_intento_at: exhausted ? null : new Date(Date.now() + delayMs).toISOString(),
          duracion_ms: dur,
        });
      }
      return this.deliveryRepo.findById(deliv.id);
    } catch (err) {
      const dur = Date.now() - started;
      const maxRetries = Number(wh.max_reintentos) || 5;
      const exhausted = intento >= maxRetries;
      const delayMs = 60_000 * (2 ** (intento - 1));
      this.deliveryRepo.update(deliv.id, {
        estado: exhausted ? 'fallido' : 'reintentando',
        intentos: intento,
        error_msg: String(err?.message || 'Error de red').slice(0, 500),
        proximo_intento_at: exhausted ? null : new Date(Date.now() + delayMs).toISOString(),
        duracion_ms: dur,
      });
      return this.deliveryRepo.findById(deliv.id);
    }
  }

  async dispatchEvent(evento, data = {}, { empresaId = null, sync = false } = {}) {
    const empId = Number(empresaId || getActiveEmpresaId() || 1);
    const hooks = this.webhookRepo.query()
      .where('activo', 1)
      .all()
      .filter(h => Number(h.empresa_id || 1) === empId)
      .filter(h => {
        const evs = parseJson(h.eventos_json, []);
        return evs.includes('*') || evs.includes(evento);
      });

    if (!hooks.length) return [];
    const results = [];
    for (const wh of hooks) {
      const eventId = crypto.randomUUID();
      const payload = JSON.stringify({
        id: eventId,
        event: evento,
        timestamp: new Date().toISOString(),
        empresa_id: empId,
        data,
      });
      const delivId = this.deliveryRepo.create({
        empresa_id: empId,
        webhook_id: wh.id,
        evento,
        event_id: eventId,
        payload_json: payload,
        estado: 'pendiente',
        intentos: 0,
      });
      if (sync) {
        results.push(await this.deliverById(delivId));
      } else {
        const dbName = getCurrentDbName();
        setImmediate(() => {
          const run = () => runWithEmpresa(empId, () => this.deliverById(delivId)).catch(() => {});
          if (dbName) runWithDatabase(dbName, run);
          else run();
        });
        results.push({ id: delivId, estado: 'pendiente' });
      }
    }
    return results;
  }

  async sendTestPing(webhookId) {
    const wh = this.webhookRepo.findById(Number(webhookId));
    if (!wh) throw new Error('Webhook no encontrado');
    const eventId = crypto.randomUUID();
    const payload = JSON.stringify({
      id: eventId,
      event: 'webhook.test',
      timestamp: new Date().toISOString(),
      empresa_id: Number(wh.empresa_id || 1),
      data: { mensaje: 'Prueba de conectividad desde Vagnora ERP', webhook_id: wh.id },
    });
    const delivId = this.deliveryRepo.create({
      empresa_id: Number(wh.empresa_id || 1),
      webhook_id: wh.id,
      evento: 'webhook.test',
      event_id: eventId,
      payload_json: payload,
      estado: 'pendiente',
      intentos: 0,
    });
    return this.deliverById(delivId);
  }
}

export const defaultWebhookService = new WebhookService();
export const listWebhooks = (...args) => defaultWebhookService.listWebhooks(...args);
export const createWebhook = (...args) => defaultWebhookService.createWebhook(...args);
export const updateWebhook = (...args) => defaultWebhookService.updateWebhook(...args);
export const rotateWebhookSecret = (...args) => defaultWebhookService.rotateWebhookSecret(...args);
export const deleteWebhook = (...args) => defaultWebhookService.deleteWebhook(...args);
export const listWebhookDeliveries = (...args) => defaultWebhookService.listDeliveries(...args);
export const dispatchWebhookEvent = (...args) => defaultWebhookService.dispatchEvent(...args);
export const retryWebhookDelivery = (id) => defaultWebhookService.deliverById(id);
export const testWebhook = (id) => defaultWebhookService.sendTestPing(id);
