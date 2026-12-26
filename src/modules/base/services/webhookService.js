import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { CryptoVault } from '../../../core/cryptoVault.js';
import { getCurrentDbName, runWithDatabase } from '../../../db.js';
import { listDatabases } from './dbManagerService.js';
import { fmtMoneyAr } from '../../../core/print/printLayout.js';
import { getActiveEmpresaId, runWithEmpresa } from '../../../core/empresaContext.js';
import { WEBHOOK_EVENTS } from './apiDocsService.js';

const ALLOWED_EVENTS = new Set(['*', ...WEBHOOK_EVENTS.map(e => e.id)]);

export function formatearMensajeSlack(evento, data = {}) {
  const d = data && typeof data === 'object' ? data : {};
  const venta = d.venta || {};
  const compra = d.compra || {};
  const orden = d.orden || {};
  const etapa = d.etapa || {};
  const op = d.oportunidad || {};
  const liq = d.liquidacion || {};
  const unir = (...partes) => partes.filter(Boolean).join(' · ');
  const money = (n) => fmtMoneyAr(Number(n) || 0);
  switch (evento) {
    case 'venta.confirmada':
      return unir(':receipt: Venta confirmada', venta.numero || (venta.id ? `#${venta.id}` : ''), venta.total ? money(venta.total) : '', venta.cliente_nombre || venta.contacto_nombre || '');
    case 'venta.entregada':
      return unir(':truck: Venta entregada', venta.numero || (venta.id ? `#${venta.id}` : ''), venta.total ? money(venta.total) : '');
    case 'venta.anulada':
      return unir(':warning: Venta anulada', venta.numero || (d.id ? `#${d.id}` : ''));
    case 'venta.abastecimiento_produccion': {
      const prod = d.producto || {};
      return unir(':factory: Abastecimiento de producción por faltante', prod.nombre || prod.sku || '', d.faltante ? `faltan ${d.faltante}` : '');
    }
    case 'cobro.creado':
      return unir(':moneybag: Cobro registrado', Array.isArray(d.ventaIds) && d.ventaIds.length ? `para ${d.ventaIds.length} venta(s)` : '');
    case 'cobro.anulado':
      return unir(':warning: Cobro anulado', d.cobroId ? `#${d.cobroId}` : '');
    case 'compra.confirmada':
      return unir(':package: Compra confirmada', compra.numero || (compra.id ? `#${compra.id}` : ''), compra.total ? money(compra.total) : '', compra.proveedor_nombre || compra.contacto_nombre || '');
    case 'compra.anulada':
      return unir(':warning: Compra anulada', compra.numero || (d.id ? `#${d.id}` : ''));
    case 'pago.creado':
    case 'pago.confirmado': {
      const pago = d.pago || {};
      return unir(':outbox_tray: Pago confirmado', pago.numero || (d.pagoId ? `#${d.pagoId}` : ''), pago.monto ? money(pago.monto) : '', pago.metodo || '');
    }
    case 'caso.cerrado': {
      const caso = d.caso || {};
      return unir(':white_check_mark: Caso cerrado', caso.numero || d.numero || (caso.id ? `#${caso.id}` : ''), caso.titulo || '');
    }
    case 'mp.pago_en_revision': {
      const pago = d.pago || {};
      return unir(':warning: Pago de Mercado Pago en revisión', pago.id || d.pago_id || '', d.estado || pago.estado || '');
    }
    case 'sistema.alerta': {
      return unir(':warning: Alerta operativa', d.codigo || '', d.mensaje || '');
    }
    case 'backup.ok': {
      return unir(':white_check_mark: Respaldo generado', d.archivo_nombre || '', d.destino || '');
    }
    case 'backup.error': {
      return unir(':rotating_light: Error de respaldo', d.archivo_nombre || '', d.error_detalle || d.mensaje || '');
    }
    case 'caja.cerrada': {
      const ses = d.sesion || {};
      const dif = Number(ses.diferencia_arqueo || 0);
      const numSes = ses.id ? `Sesión #${ses.id}` : '';
      return Math.abs(dif) > 0.005
        ? unir(':warning: Cierre de caja con diferencia', numSes, `diferencia ${money(dif)}`)
        : unir(':white_check_mark: Cierre de caja sin diferencias', numSes);
    }
    case 'orden_compra.enviada': {
      const oc = d.orden || {};
      return unir(':mailbox_with_mail: Orden de compra enviada', oc.numero || (oc.id ? `#${oc.id}` : ''), oc.total ? money(oc.total) : '', oc.proveedor_nombre || oc.contacto_nombre || '');
    }
    case 'venta.facturada': {
      const fiscal = d.venta || {};
      return unir(':receipt: Factura fiscal emitida', fiscal.numero || (d.venta_fiscal_id ? `#${d.venta_fiscal_id}` : ''), d.cae ? `CAE ${d.cae}` : (fiscal.cae ? `CAE ${fiscal.cae}` : ''));
    }
    case 'presupuesto.decision': {
      const aprobada = String(d.decision || '') === 'aprobado';
      return unir(aprobada ? ':white_check_mark: Presupuesto aprobado' : ':x: Presupuesto rechazado', d.numero || (d.presupuesto_id ? `#${d.presupuesto_id}` : ''), d.total ? money(d.total) : '', d.nombre || '');
    }
    case 'licencia.solicitada': {
      const lic = d.licencia || {};
      return unir(':date: Licencia solicitada', lic.tipo || '', lic.empleado_nombre || '');
    }
    case 'orden.completada':
      return unir(':white_check_mark: Orden de producción completada', orden.codigo || orden.numero || (orden.id ? `#${orden.id}` : ''));
    case 'orden.etapa_terminada':
      return unir(':hammer: Etapa terminada (a recepcionar)', orden.codigo || orden.numero || '', etapa.nombre || etapa.etapa_nombre || '');
    case 'orden.etapa_completada':
      return unir(':white_check_mark: Etapa completada', orden.codigo || orden.numero || '', etapa.nombre || etapa.etapa_nombre || '');
    case 'crm.oportunidad_ganada': {
      const titulo = op.titulo || op.nombre || '';
      const valor = Number(op.valor_estimado ?? op.monto ?? 0);
      return unir(':trophy: Oportunidad ganada', titulo, valor > 0 ? money(valor) : '');
    }
    case 'nomina.confirmada':
      return unir(':busts_in_silhouette: Nómina liquidada', liq.periodo || '');
    case 'afip.error_emision':
      return unir(':warning: Error de emisión AFIP', [d.tipo_comprobante, d.numero].filter(Boolean).join(' '), d.mensaje ? String(d.mensaje).slice(0, 160) : '');
    case 'webhook.test':
      return String(d.mensaje || 'Prueba de conectividad desde Vagnora ERP');
    default:
      return `Evento ${evento}`;
  }
}

export function renderizarPlantillaMensaje(template, evento, data = {}) {
  const raiz = { evento, ...(data && typeof data === 'object' ? data : {}) };
  const moneyKeys = new Set(['total', 'monto', 'valor_estimado', 'valor', 'precio_unitario']);
  const buscar = (path) => String(path).split('.').reduce((acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined), raiz);
  return String(template || '')
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, path) => {
      const v = buscar(path);
      if (v === null || v === undefined || v === '') return '';
      const ultimo = String(path).split('.').pop();
      if (moneyKeys.has(ultimo) && Number.isFinite(Number(v))) return fmtMoneyAr(Number(v));
      return String(v);
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseJson(raw, fallback) {
  try {
    return JSON.parse(raw || '') ?? fallback;
  } catch {
    return fallback;
  }
}

function esIpPrivada(ip) {
  const h = String(ip || '').toLowerCase();
  return isPrivateHost(h) || /^(fc|fd|fe80)/.test(h);
}

async function assertDestinoPublico(urlStr) {
  if (process.env.NODE_ENV === 'production') {
    const u = new URL(urlStr);
    if (esIpPrivada(u.hostname)) throw new Error('Destino interno no permitido.');
    const esLiteralIp = /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.includes(':');
    if (!esLiteralIp) {
      const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
      if (addrs.some(a => esIpPrivada(a.address))) throw new Error('El destino resuelve a una dirección interna no permitida.');
    }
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
    const { secret_enc: _omit, url: urlRaw, ...rest } = row;
    const esSlack = String(row.tipo || 'generico').toLowerCase() === 'slack';
    const plainUrl = esSlack && urlRaw ? this.vault.decrypt(urlRaw) : (urlRaw || '');
    return {
      ...rest,
      url: esSlack ? '' : urlRaw,
      url_masked: esSlack ? (plainUrl ? `•••${plainUrl.slice(-4)}` : '') : undefined,
      url_configurada: esSlack ? Boolean(plainUrl) : undefined,
      tipo: row.tipo || 'generico',
      canal: row.canal || '',
      mensaje_template: row.mensaje_template || '',
      eventos: parseJson(row.eventos_json, []),
      headers: parseJson(row.headers_json, {}),
      secret_masked: plainSecret ? `whsec_••••${plainSecret.slice(-4)}` : '',
    };
  }

  _urlParaEntrega(wh) {
    if (String(wh.tipo || 'generico').toLowerCase() === 'slack' && wh.url) {
      return validateWebhookUrl(this.vault.decrypt(wh.url));
    }
    return validateWebhookUrl(wh.url);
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

  createWebhook(data = {}, user = null) {
    const nombre = String(data.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del webhook es obligatorio.');
    const url = validateWebhookUrl(data.url);
    const eventos = this._normalizeEvents(data.eventos);
    const plainSecret = String(data.secret || '').trim() || `whsec_${crypto.randomBytes(24).toString('hex')}`;
    const headersObj = (data.headers && typeof data.headers === 'object' && !Array.isArray(data.headers)) ? data.headers : {};
    const tipo = String(data.tipo || 'generico').trim().toLowerCase();
    if (!['generico', 'slack'].includes(tipo)) throw new Error('Tipo de webhook inválido: debe ser generico o slack.');
    const canal = String(data.canal || '').trim().slice(0, 100);
    const mensajeTemplate = String(data.mensaje_template || '').trim().slice(0, 1000);

    const id = this.webhookRepo.create({
      nombre,
      url: tipo === 'slack' ? this.vault.encrypt(url) : url,
      secret_enc: this.vault.encrypt(plainSecret),
      eventos_json: JSON.stringify(eventos),
      headers_json: JSON.stringify(headersObj),
      tipo,
      canal,
      mensaje_template: mensajeTemplate,
      activo: data.activo === false || Number(data.activo) === 0 ? 0 : 1,
      max_reintentos: Math.min(10, Math.max(1, Number(data.max_reintentos) || 5)),
      timeout_ms: Math.min(30000, Math.max(1000, Number(data.timeout_ms) || 8000)),
    }, user);
    return {
      id,
      secret: plainSecret,
      webhook: this._sanitizeWebhook(this.webhookRepo.findById(id)),
    };
  }

  updateWebhook(id, data = {}, user = null) {
    const existing = this.webhookRepo.findById(Number(id));
    if (!existing) return false;
    const patch = {};
    if (data.nombre !== undefined) {
      const n = String(data.nombre || '').trim();
      if (!n) throw new Error('El nombre es obligatorio.');
      patch.nombre = n;
    }
    const tipoEfectivo = String(patch.tipo || existing.tipo || 'generico').toLowerCase();
    if (data.url !== undefined) {
      const urlNueva = String(data.url || '').trim();
      if (urlNueva && !urlNueva.includes('••••')) {
        const validada = validateWebhookUrl(urlNueva);
        patch.url = tipoEfectivo === 'slack' ? this.vault.encrypt(validada) : validada;
      }
    }
    if (patch.tipo !== undefined && patch.url === undefined) {
      const urlActual = tipoEfectivo === 'slack' && existing.url && !this.vault.isEncrypted(existing.url)
        ? this.vault.encrypt(existing.url)
        : (tipoEfectivo !== 'slack' && existing.url && this.vault.isEncrypted(existing.url)
          ? this.vault.decrypt(existing.url)
          : existing.url);
      if (urlActual !== existing.url) patch.url = urlActual;
    }
    if (data.eventos !== undefined) patch.eventos_json = JSON.stringify(this._normalizeEvents(data.eventos));
    if (data.headers !== undefined && typeof data.headers === 'object' && !Array.isArray(data.headers)) {
      patch.headers_json = JSON.stringify(data.headers);
    }
    if (data.activo !== undefined) patch.activo = (data.activo === true || Number(data.activo) === 1) ? 1 : 0;
    if (data.max_reintentos !== undefined) patch.max_reintentos = Math.min(10, Math.max(1, Number(data.max_reintentos) || 5));
    if (data.timeout_ms !== undefined) patch.timeout_ms = Math.min(30000, Math.max(1000, Number(data.timeout_ms) || 8000));
    if (data.tipo !== undefined) {
      const tipo = String(data.tipo || 'generico').trim().toLowerCase();
      if (!['generico', 'slack'].includes(tipo)) throw new Error('Tipo de webhook inválido: debe ser generico o slack.');
      patch.tipo = tipo;
    }
    if (data.canal !== undefined) patch.canal = String(data.canal || '').trim().slice(0, 100);
    if (data.mensaje_template !== undefined) patch.mensaje_template = String(data.mensaje_template || '').trim().slice(0, 1000);
    if (data.secret && !String(data.secret).includes('••••')) {
      patch.secret_enc = this.vault.encrypt(String(data.secret).trim());
    }
    return this.webhookRepo.update(Number(id), patch, user);
  }

  rotateWebhookSecret(id, user = null) {
    const existing = this.webhookRepo.findById(Number(id));
    if (!existing) return null;
    const plainSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    this.webhookRepo.update(Number(id), { secret_enc: this.vault.encrypt(plainSecret) }, user);
    return {
      id: Number(id),
      secret: plainSecret,
      webhook: this._sanitizeWebhook(this.webhookRepo.findById(Number(id))),
    };
  }

  deleteWebhook(id, user = null) {
    return this.webhookRepo.delete(Number(id), user);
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
      const destino = this._urlParaEntrega(wh);
      await assertDestinoPublico(destino);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Number(wh.timeout_ms) || 8000);
      let resp;
      try {
        resp = await this.fetchFn(destino, {
          method: 'POST',
          redirect: 'error',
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
      const payload = this._payloadPara(wh, evento, data, eventId, empId);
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

  _payloadPara(wh, evento, data, eventId, empId) {
    if (String(wh.tipo || 'generico').toLowerCase() === 'slack') {
      const texto = String(wh.mensaje_template || '').trim()
        ? renderizarPlantillaMensaje(wh.mensaje_template, evento, data)
        : formatearMensajeSlack(evento, data);
      const payloadSlack = { text: texto || formatearMensajeSlack(evento, data) };
      const canal = String(wh.canal || '').trim();
      if (canal) payloadSlack.channel = canal;
      return JSON.stringify(payloadSlack);
    }
    return JSON.stringify({
      id: eventId,
      event: evento,
      timestamp: new Date().toISOString(),
      empresa_id: empId,
      data,
    });
  }

  async procesarPendientes(limitPerDb = 20) {
    const nowIso = new Date().toISOString();
    const rows = this.deliveryRepo.query()
      .whereIn('estado', ['pendiente', 'reintentando'])
      .orderBy('id', 'ASC')
      .limit(Math.min(100, Math.max(1, Number(limitPerDb) || 20)))
      .all()
      .filter(d => d.estado === 'pendiente' || !d.proximo_intento_at || String(d.proximo_intento_at) <= nowIso);
    for (const d of rows) {
      await this.deliverById(d.id).catch(() => {});
    }
    return rows.length;
  }

  // Deprecado: los reintentos corren como cola `webhooks_reintentos` en
  // dispatchWorkerService (§4.1). Se conserva el metodo como no-op por compatibilidad;
  // la corrida manual sigue disponible via procesarPendientes(limitPerDb).
  startWebhookRetryWorker() {
    return null;
  }

  async sendTestPing(webhookId) {
    const wh = this.webhookRepo.findById(Number(webhookId));
    if (!wh) throw new Error('Webhook no encontrado');
    const eventId = crypto.randomUUID();
    const payload = this._payloadPara(wh, 'webhook.test', { mensaje: 'Prueba de conectividad desde Vagnora ERP', webhook_id: wh.id }, eventId, Number(wh.empresa_id || 1));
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
export const procesarWebhooksPendientes = (...args) => defaultWebhookService.procesarPendientes(...args);
export const startWebhookRetryWorker = (...args) => defaultWebhookService.startWebhookRetryWorker(...args);
