import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { MODELS } from '../../../db/models.js';
import { createLogger } from '../../../core/logger.js';
import { agregarSeriePorPeriodo, normalizarAgrupacion, rangoUltimosDias } from '../../../core/analyticsSeries.js';
import { getCurrentDbName, runWithDatabase } from '../../../db.js';
import { getActiveEmpresaId, runWithEmpresa } from '../../../core/empresaContext.js';
import { listDatabases } from '../../base/services/dbManagerService.js';
import { createVenta, generarNotaCreditoDesdeVenta } from '../../ventas/services/ventaService.js';
import { createCobro } from '../../tesoreria/services/cobrosService.js';
import { resolverPrecioLista } from '../../comercial/services/condicionesComercialesService.js';
import { createContacto, updateContacto, buscarContactoPorIdentidad } from '../../contactos/services/contactoService.js';
import { buscarVentaPorClaveExterna } from '../../base/services/clavesExternasService.js';
import { normalizarCondicionIva } from '../../afip/services/fiscalRules.js';
import { extraerIdsMpPagoDesdeMeta, extraerIdsMpPreferenciaDesdeMeta } from './mpMeta.js';
import { createPlantilla, calcularStockDisponibleProducto, upsertVinculoProductoTienda, resolverVinculoPorItem, resolverVinculoPorProducto, vinculoProductoTiendaRepo } from '../../inventario/services/productoService.js';
import { getJurisdiccionByProvincia } from '../../../../public/lib/jurisdicciones.js';
import { TIPOS_DOCUMENTO_IDENTIDAD, normalizarTipoDocumentoIdentidad, ESTADOS_PEDIDO_WOO, ETIQUETAS_ESTADO_PEDIDO_WOO, ESTADOS_PEDIDO_WOO_VENTA_DEFAULT, ESTADOS_PEDIDO_WOO_VENTA_PERMITIDOS } from '../../../../public/lib/ssotConstants.js';
import {
  ESTADOS_VENTA,
  ESTADOS_COBRO,
  WOO_PEDIDO_SM,
  TIPOS_PRODUCTO,
  TIPOS_CONTACTO,
  TIPOS_CUENTA_TESORERIA,
  CARACTERES_DOCUMENTO,
  CLASES_DOCUMENTO,
  MOTIVOS_AJUSTE,
  REFERENCIAS_TIPO,
  TIPOS_OPERACION_STOCK,
  ESTADOS_OP_STOCK,
} from '../../../core/stateMachine.js';

const log = createLogger('WOO');

// Estados desde los que se puede importar y facturar (registro SSOT).
// Cancelado/agotado/borradores quedan fuera: se guardan como pendientes
// sin crear venta (skipStatuses en el importador).
export const WOO_PEDIDO_ESTADOS_VENTA = [...ESTADOS_PEDIDO_WOO_VENTA_PERMITIDOS];

export function parseWooEstadosVenta(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  const allowed = new Set(WOO_PEDIDO_ESTADOS_VENTA);
  const out = [];
  for (const item of raw) {
    const st = String(item || '').trim().toLowerCase();
    if (allowed.has(st) && !out.includes(st)) out.push(st);
  }
  return out.length ? out : [...ESTADOS_PEDIDO_WOO_VENTA_DEFAULT];
}

/** Gateways permitidos por tienda (§40 previo): vacío = todos. Tokens de gateway Woo (`bacs`, `mercadopago`, …). */
export function parseWooPaymentMethods(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  const out = [];
  for (const item of raw) {
    const tok = String(item || '').trim().toLowerCase();
    if (/^[a-z0-9_\-]+$/.test(tok) && !out.includes(tok)) out.push(tok);
  }
  return out.slice(0, 20);
}

export function wooPagoHabilitado(cfg, paymentMethod) {
  const permitidos = parseWooPaymentMethods(cfg?.payment_methods);
  if (!permitidos.length) return true;
  return permitidos.includes(String(paymentMethod || '').trim().toLowerCase());
}

export function wooEstadoVentaLabel(status) {
  const key = String(status || '').toLowerCase();
  return ETIQUETAS_ESTADO_PEDIDO_WOO[key] || status || '—';
}

export function wooTipoProductoLabel(tipo) {
  const map = {
    simple: 'Simple',
    variable: 'Variable',
    variation: 'Variación',
  };
  const key = String(tipo || '').toLowerCase();
  return map[key] || tipo || '—';
}

export const wooConfigRepo = new BaseRepository({ model: MODELS.woo_config });
export const wooClienteRepo = new BaseRepository({ model: MODELS.woo_clientes });
export const wooProductoRepo = new BaseRepository({ model: MODELS.woo_productos });
export const wooPedidoRepo = new BaseRepository({ model: MODELS.woo_pedidos });
export const wooCuponRepo = new BaseRepository({ model: MODELS.woo_cupones });
export const wooDescuentoRepo = new BaseRepository({ model: MODELS.woo_descuentos });
export const wooMetodoEnvioRepo = new BaseRepository({ model: MODELS.woo_metodos_envio });
export const wooMetodoPagoRepo = new BaseRepository({ model: MODELS.woo_metodos_pago });
export const wooSyncLogRepo = new BaseRepository({ model: MODELS.woo_sync_logs });

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const listaPrecioItemRepo = new BaseRepository({ model: MODELS.lista_precio_items });
const cuentaTesoreriaRepo = new BaseRepository({ model: MODELS.cuentas });
const metodoPagoRepo = new BaseRepository({ model: MODELS.metodos_pago });
const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const ventaRepoWoo = new BaseRepository({ model: MODELS.ventas });
const operacionStockRepoWoo = new BaseRepository({ model: MODELS.operaciones_stock });

const pollingLocks = new Map();
const lastPolledAt = new Map();
let pollingTimer = null;

function nowIso() {
  return new Date().toISOString();
}

function normalizeUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.includes('****')) return s;
  if (s.length <= 4) return '****';
  const prefixMatch = s.match(/^(ck_|cs_)/i);
  const prefix = prefixMatch ? prefixMatch[1] : '';
  return `${prefix}****${s.slice(-4)}`;
}

function isMaskedValue(val) {
  return String(val || '').includes('****');
}

export function logWooSync({ direccion = 'inbound', entidad = '', referencia = '', estado = 'ok', mensaje = '', payload = null, tienda_id = 0 } = {}) {
  try {
    wooSyncLogRepo.create({
      tienda_id: Number(tienda_id) || 0,
      direccion,
      entidad: String(entidad || ''),
      referencia: String(referencia || ''),
      estado,
      mensaje: String(mensaje || '').slice(0, 1000),
      payload_json: payload ? JSON.stringify(payload).slice(0, 8000) : '{}',
    });
  } catch (err) {
    log.warn('No se pudo guardar woo_sync_logs', { error: err.message });
  }
}

function cifrarCredencialWoo(valor) {
  const v = String(valor || '').trim();
  if (!v || v.startsWith('enc:v1:')) return v;
  return encryptSecret(v);
}

export function getWooConfig({ unmask = false, tienda_id = null } = {}) {
  const row = tienda_id
    ? wooConfigRepo.findById(Number(tienda_id))
    : wooConfigRepo.query().orderBy('es_default', 'DESC').orderBy('id', 'ASC').get();
  const base = row || {
    id: null,
    store_url: '',
    consumer_key: '',
    consumer_secret: '',
    activo: 0,
    polling_activo: 0,
    polling_intervalo_min: 3,
    ultimo_sync_pedidos_at: '',
    sync_stock_auto: 1,
    ubicacion_stock_id: null,
    lista_precio_normal_id: null,
    lista_precio_oferta_id: null,
    diario_venta_id: null,
    termino_pago_id: null,
    meta_key_dni: 'billing_dni',
    meta_key_cuit: '',
    meta_key_condicion_iva: '',
    meta_key_tipo_documento: '',
    validar_padron_afip: 0,
    auto_confirmar_venta: 1,
    auto_registrar_cobro: 1,
    estados_venta: ESTADOS_PEDIDO_WOO_VENTA_DEFAULT.join(','),
    payment_methods: '',
    fecha_corte_historico: '',
    modo_mock: 0,
  };
  if (unmask) {
    return {
      ...base,
      consumer_key: decryptSecret(base.consumer_key || ''),
      consumer_secret: decryptSecret(base.consumer_secret || ''),
      webhook_secreto: base.webhook_secreto_enc ? decryptSecret(base.webhook_secreto_enc) : '',
    };
  }
  return {
    ...base,
    consumer_key: maskSecret(decryptSecret(base.consumer_key || '')),
    consumer_secret: maskSecret(decryptSecret(base.consumer_secret || '')),
    webhook_secreto: base.webhook_secreto_enc ? maskSecret(decryptSecret(base.webhook_secreto_enc)) : '',
    has_webhook_secreto: Boolean(base.webhook_secreto_enc),
  };
}

export function saveWooConfig(b = {}, user = null) {
  const targetId = Number(b.tienda_id || b.id) || null;
  const existing = targetId
    ? wooConfigRepo.findById(targetId)
    : (b.crear_tienda ? null : wooConfigRepo.query().orderBy('es_default', 'DESC').orderBy('id', 'ASC').get());
  if (targetId && !existing) throw new Error('Tienda WooCommerce no encontrada');
  const nextConsumerKey = b.consumer_key !== undefined
    ? (isMaskedValue(b.consumer_key) ? (existing?.consumer_key || '') : String(b.consumer_key || '').trim())
    : (existing?.consumer_key || '');
  const nextConsumerSecret = b.consumer_secret !== undefined
    ? (isMaskedValue(b.consumer_secret) ? (existing?.consumer_secret || '') : String(b.consumer_secret || '').trim())
    : (existing?.consumer_secret || '');
  const nextWebhookSecret = b.webhook_secreto !== undefined
    ? (isMaskedValue(b.webhook_secreto) ? (existing?.webhook_secreto_enc ? decryptSecret(existing.webhook_secreto_enc) : '') : String(b.webhook_secreto || '').trim())
    : (existing?.webhook_secreto_enc ? decryptSecret(existing.webhook_secreto_enc) : '');

  const payload = {
    store_url: b.store_url !== undefined ? normalizeUrl(b.store_url) : (existing?.store_url || ''),
    consumer_key: cifrarCredencialWoo(nextConsumerKey),
    consumer_secret: cifrarCredencialWoo(nextConsumerSecret),
    webhook_secreto_enc: nextWebhookSecret ? cifrarCredencialWoo(nextWebhookSecret) : '',
    activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : (existing?.activo ?? 0),
    polling_activo: b.polling_activo !== undefined ? (Number(b.polling_activo) ? 1 : 0) : (existing?.polling_activo ?? 0),
    polling_intervalo_min: b.polling_intervalo_min !== undefined ? Math.max(1, Number(b.polling_intervalo_min) || 3) : (existing?.polling_intervalo_min ?? 3),
    ultimo_sync_pedidos_at: b.ultimo_sync_pedidos_at !== undefined ? String(b.ultimo_sync_pedidos_at || '') : (existing?.ultimo_sync_pedidos_at || ''),
    sync_stock_auto: b.sync_stock_auto !== undefined ? (Number(b.sync_stock_auto) ? 1 : 0) : (existing?.sync_stock_auto ?? 1),
    ubicacion_stock_id: b.ubicacion_stock_id !== undefined ? (b.ubicacion_stock_id ? Number(b.ubicacion_stock_id) : null) : (existing?.ubicacion_stock_id || null),
    lista_precio_normal_id: b.lista_precio_normal_id !== undefined ? (b.lista_precio_normal_id ? Number(b.lista_precio_normal_id) : null) : (existing?.lista_precio_normal_id || null),
    lista_precio_oferta_id: b.lista_precio_oferta_id !== undefined ? (b.lista_precio_oferta_id ? Number(b.lista_precio_oferta_id) : null) : (existing?.lista_precio_oferta_id || null),
    diario_venta_id: b.diario_venta_id !== undefined ? (b.diario_venta_id ? Number(b.diario_venta_id) : null) : (existing?.diario_venta_id || null),
    termino_pago_id: b.termino_pago_id !== undefined ? (b.termino_pago_id ? Number(b.termino_pago_id) : null) : (existing?.termino_pago_id || null),
    meta_key_dni: b.meta_key_dni !== undefined ? (String(b.meta_key_dni || '').trim() || 'billing_dni') : (existing?.meta_key_dni || 'billing_dni'),
    meta_key_cuit: b.meta_key_cuit !== undefined ? String(b.meta_key_cuit || '').trim() : (existing?.meta_key_cuit || ''),
    meta_key_condicion_iva: b.meta_key_condicion_iva !== undefined ? String(b.meta_key_condicion_iva || '').trim() : (existing?.meta_key_condicion_iva || ''),
    meta_key_tipo_documento: b.meta_key_tipo_documento !== undefined ? String(b.meta_key_tipo_documento || '').trim() : (existing?.meta_key_tipo_documento || ''),
    validar_padron_afip: b.validar_padron_afip !== undefined ? (Number(b.validar_padron_afip) ? 1 : 0) : (existing?.validar_padron_afip ?? 0),
    auto_confirmar_venta: b.auto_confirmar_venta !== undefined ? (Number(b.auto_confirmar_venta) ? 1 : 0) : (existing?.auto_confirmar_venta ?? 1),
    auto_registrar_cobro: b.auto_registrar_cobro !== undefined ? (Number(b.auto_registrar_cobro) ? 1 : 0) : (existing?.auto_registrar_cobro ?? 1),
    estados_venta: b.estados_venta !== undefined ? parseWooEstadosVenta(b.estados_venta).join(',') : parseWooEstadosVenta(existing?.estados_venta).join(','),
    payment_methods: b.payment_methods !== undefined ? parseWooPaymentMethods(b.payment_methods).join(',') : parseWooPaymentMethods(existing?.payment_methods).join(','),
    fecha_corte_historico: b.fecha_corte_historico !== undefined ? String(b.fecha_corte_historico || '').trim() : (existing?.fecha_corte_historico || ''),
    modo_mock: b.modo_mock !== undefined ? (Number(b.modo_mock) ? 1 : 0) : (existing?.modo_mock ?? 0),
  };

  if (b.ubicacion_stock_id) {
    const ubicStock = ubicacionRepo.findById(Number(b.ubicacion_stock_id));
    if (!ubicStock) throw new Error('La ubicación de stock indicada no existe.');
    if (!['interna', 'dedicada', ''].includes(String(ubicStock.tipo || ''))) {
      throw new Error('La ubicación de stock debe ser una ubicación interna o dedicada.');
    }
  }
  const nombreTienda = String(b.nombre_tienda ?? existing?.nombre_tienda ?? 'Tienda Principal').trim() || 'Tienda Principal';
  const esDefault = b.es_default !== undefined ? (b.es_default ? 1 : 0) : (existing ? (existing.es_default ?? 1) : 1);
  payload.nombre_tienda = nombreTienda;
  payload.es_default = esDefault;

  let savedId = existing?.id || null;
  if (existing) {
    wooConfigRepo.update(existing.id, payload, user);
  } else {
    savedId = wooConfigRepo.create(payload, user);
  }
  if (esDefault === 1 && savedId) {
    for (const s of wooConfigRepo.query().all()) {
      if (s.id !== savedId && Number(s.es_default)) {
        wooConfigRepo.update(s.id, { es_default: 0 }, user);
      }
    }
  }
  return getWooConfig({ unmask: false, tienda_id: savedId });
}

export function validarFirmaWebhookWoo(secreto, rawBody, firmaB64) {
  const sec = String(secreto || '');
  const firma = String(firmaB64 || '').trim();
  if (!sec || !firma) return false;
  const esperado = crypto.createHmac('sha256', sec).update(Buffer.from(rawBody || '')).digest('base64');
  const bufA = Buffer.from(esperado, 'utf8');
  const bufB = Buffer.from(firma, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function tiendasWooConSecretoWebhook() {
  return wooConfigRepo.query().where('activo', 1).all()
    .map((row) => ({ id: row.id, empresa_id: row.empresa_id || 1, secreto: row.webhook_secreto_enc ? decryptSecret(String(row.webhook_secreto_enc)) : '' }))
    .filter((c) => c.secreto);
}

export function listWooTiendas() {
  return wooConfigRepo.query()
    .orderBy('es_default', 'DESC')
    .orderBy('id', 'ASC')
    .all()
    .map(row => ({
      ...row,
      consumer_key: maskSecret(decryptSecret(row.consumer_key || '')),
      consumer_secret: maskSecret(decryptSecret(row.consumer_secret || '')),
    }));
}

export function deleteWooTienda(id, user = null) {
  const existing = wooConfigRepo.findById(Number(id));
  if (!existing) throw new Error('Tienda WooCommerce no encontrada');
  wooConfigRepo.delete(existing.id, user);
  if (Number(existing.es_default)) {
    const next = wooConfigRepo.query().orderBy('id', 'ASC').get();
    if (next) wooConfigRepo.update(next.id, { es_default: 1 }, user);
  }
  return { deleted: true, id: existing.id };
}

export async function wooFetch(endpoint, { method = 'GET', body = null, query = null, cfg = null } = {}) {
  const conf = cfg || getWooConfig({ unmask: true });
  if (!conf?.activo && method !== 'GET') {
    throw new Error('La integración con WooCommerce está desactivada.');
  }
  const baseUrl = normalizeUrl(conf?.store_url);
  if (!baseUrl) throw new Error('Debe configurar store_url de WooCommerce');
  if (!conf?.consumer_key || !conf?.consumer_secret) {
    throw new Error('Debe configurar consumer_key y consumer_secret de WooCommerce');
  }

  const cleanEp = String(endpoint || '').startsWith('/') ? endpoint : `/${endpoint}`;
  const url = new URL(`${baseUrl}/wp-json/wc/v3${cleanEp}`);
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const auth = Buffer.from(`${decryptSecret(conf.consumer_key || '')}:${decryptSecret(conf.consumer_secret || '')}`, 'utf8').toString('base64');
  const headers = {
    Authorization: `Basic ${auth}`,
    Accept: 'application/json',
  };
  const opts = {
    method,
    headers,
    signal: AbortSignal.timeout(30000),
  };
  if (body !== null && body !== undefined) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }

  const res = await globalThis.fetch(url.toString(), opts);
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    const errMsg = parsed?.message || parsed?.error || (typeof parsed === 'string' ? parsed : '') || `HTTP ${res.status}`;
    throw new Error(`WooCommerce API (${res.status}): ${errMsg}`);
  }
  return parsed;
}

export async function testWooConnection(tienda_id = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id: tienda_id || null });
  if (!cfg?.store_url) throw new Error('Configurá la URL de la tienda antes de probar la conexión.');
  try {
    const status = await wooFetch('/system_status', { cfg });
    const storeName = status?.settings?.general?.blogname || status?.environment?.site_url || cfg.store_url;
    const wcVersion = status?.environment?.version || '';
    logWooSync({
      tienda_id: Number(cfg?.id) || 0,
      direccion: 'outbound',
      entidad: 'conexion',
      estado: 'ok',
      mensaje: `Conexión exitosa (${storeName}${wcVersion ? ' · WC ' + wcVersion : ''})`,
    });
    return { ok: true, store_name: storeName, wc_version: wcVersion };
  } catch (err) {
    logWooSync({
      tienda_id: Number(cfg?.id) || 0,
      direccion: 'outbound',
      entidad: 'conexion',
      estado: 'error',
      mensaje: err.message,
    });
    throw err;
  }
}

const oportunidadWooRepo = new BaseRepository({ model: MODELS.crm_oportunidades });

const META_UTM_KEYS = {
  utm_source: ['_wc_order_attribution_utm_source', 'utm_source'],
  utm_medium: ['_wc_order_attribution_utm_medium', 'utm_medium'],
  utm_campaign: ['_wc_order_attribution_utm_campaign', 'utm_campaign'],
  utm_content: ['_wc_order_attribution_utm_content', 'utm_content'],
  utm_term: ['_wc_order_attribution_utm_term', 'utm_term'],
};
export const META_CLICK_ID_KEYS = ['fbclid', 'gclid', 'ttclid', 'msclkid', 'ctwa_clid'];
const META_CUIT_FALLBACKS = ['billing_cuit', '_billing_cuit', 'cuit', 'cuit_cuil'];
const META_COND_IVA_FALLBACKS = ['billing_condicion_iva', '_billing_condicion_iva', 'condicion_iva', 'iva_condition'];
const META_VALORES_VACIOS = new Set(['', '(none)', '(direct)', 'null', 'none', 'undefined', '-']);

function limpiarValorMeta(valor) {
  const t = String(valor ?? '').trim();
  return META_VALORES_VACIOS.has(t.toLowerCase()) ? '' : t;
}

export function mapearCondicionIvaMeta(valor) {
  return normalizarCondicionIva(valor);
}

/**
 * Extractor puro de atribución y datos fiscales desde `meta_data` de un
 * pedido de WooCommerce. No reemplaza a extractDniFromMeta ni a mpMeta.js:
 * solo promueve a campos las claves que hoy quedaban crudas en el JSON.
 */
export function extractWooOrderMeta(metaData, config = {}) {
  const mapa = new Map();
  if (Array.isArray(metaData)) {
    for (const entry of metaData) {
      const key = String(entry?.key || '').trim().toLowerCase();
      if (key && !mapa.has(key)) mapa.set(key, entry.value);
    }
  }
  const buscar = (claves) => {
    for (const clave of claves) {
      const valor = limpiarValorMeta(mapa.get(String(clave || '').trim().toLowerCase()));
      if (valor) return valor;
    }
    return '';
  };

  const atribucion = {};
  for (const [campo, claves] of Object.entries(META_UTM_KEYS)) {
    atribucion[campo] = buscar(claves);
  }
  atribucion.source_type = buscar(['_wc_order_attribution_source_type']);
  const click_ids = {};
  for (const clave of META_CLICK_ID_KEYS) {
    const valor = buscar([clave]);
    if (valor) click_ids[clave] = valor;
  }
  atribucion.click_ids = click_ids;
  atribucion.click_id = META_CLICK_ID_KEYS.map((k) => click_ids[k]).find(Boolean) || '';
  atribucion.ctwa_clid = click_ids.ctwa_clid || '';

  const cuitCrudo = buscar([
    ...(config?.meta_key_cuit ? [config.meta_key_cuit] : []),
    ...META_CUIT_FALLBACKS,
  ]);
  const condCruda = buscar([
    ...(config?.meta_key_condicion_iva ? [config.meta_key_condicion_iva] : []),
    ...META_COND_IVA_FALLBACKS,
  ]);
  const fiscal = {
    cuit: cuitCrudo.replace(/\D+/g, ''),
    condicion_iva_raw: condCruda,
    condicion_iva: mapearCondicionIvaMeta(condCruda),
    tipo_documento_raw: config?.meta_key_tipo_documento ? buscar([config.meta_key_tipo_documento]) : '',
  };

  return { atribucion, fiscal };
}

export function aplicarAtribucionWooAContacto(contactoId, atribucion) {
  if (!contactoId || !atribucion) return null;
  const tieneValores = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ctwa_clid']
    .some((c) => String(atribucion[c] || '').trim());
  if (!tieneValores) return null;
  const abierta = oportunidadWooRepo.query()
    .where('contacto_id', Number(contactoId))
    .orderBy('id', 'DESC')
    .all()
    .find((o) => o.etapa !== 'Ganado' && o.etapa !== 'Perdido');
  if (!abierta) return null;
  const actual = oportunidadWooRepo.findById(abierta.id);
  if (!actual) return null;
  const patch = {};
  for (const campo of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    if (!String(actual[campo] || '').trim() && atribucion[campo]) patch[campo] = atribucion[campo];
  }
  if (!String(actual.campana || '').trim() && atribucion.utm_campaign) patch.campana = atribucion.utm_campaign;
  if (!String(actual.ctwa_clid || '').trim() && atribucion.ctwa_clid) patch.ctwa_clid = atribucion.ctwa_clid;
  if (!Object.keys(patch).length) return actual;
  oportunidadWooRepo.update(actual.id, patch);
  return oportunidadWooRepo.findById(actual.id);
}

export function extractTipoDocumentoFromMeta(metaData, metaKey = '') {
  if (!Array.isArray(metaData) || !String(metaKey || '').trim()) return '';
  const targetKey = String(metaKey).trim();
  const entry = metaData.find(m => String(m?.key || '').trim() === targetKey);
  return entry ? String(entry.value || '').trim() : '';
}

export function extractDniFromMeta(metaData, metaKey = 'billing_dni') {
  if (!Array.isArray(metaData)) return '';
  const targetKey = String(metaKey || 'billing_dni').trim();
  const entry = metaData.find(m => String(m?.key || '').trim() === targetKey);
  if (!entry) return '';
  return String(entry.value || '').replace(/\D+/g, '');
}

export function mapProvinciaToJurisdiccion(stateCode) {
  return getJurisdiccionByProvincia(stateCode)?.codigo || '';
}

function normalizeDigits(val) {
  return String(val || '').replace(/\D+/g, '');
}

/**
 * Deriva tipo de documento y condición IVA desde lo que trae WooCommerce:
 * 11 dígitos → CUIT (la condición depende del padrón/meta), DNI → siempre
 * Consumidor Final. Sin padrón habilitado no se consulta ningún web service.
 */
export function derivarTipoYCondicionDocumento({ dni = '', cuit = '', condicionMeta = '', tipoMeta = '' } = {}) {
  const docFinal = normalizeDigits(cuit) || normalizeDigits(dni);
  const tipoExplicito = normalizarTipoDocumentoIdentidad(tipoMeta);
  // Los dígitos del campo documento son la fuente de verdad: 11 dígitos
  // es CUIT/CUIL y 7-8 dígitos es DNI, aunque la tienda declare otro tipo.
  // El tipo declarado solo decide fuera de esos rangos (Pasaporte/CDI) o
  // entre CUIT/CUIL cuando hay 11 dígitos.
  let tipoDocumento;
  if (docFinal.length === 11) {
    tipoDocumento = tipoExplicito === TIPOS_DOCUMENTO_IDENTIDAD.CUIL ? TIPOS_DOCUMENTO_IDENTIDAD.CUIL : TIPOS_DOCUMENTO_IDENTIDAD.CUIT;
  } else if (docFinal.length >= 7 && docFinal.length <= 8) {
    tipoDocumento = TIPOS_DOCUMENTO_IDENTIDAD.DNI;
  } else if (docFinal.length >= 9 && docFinal.length <= 10
    && tipoExplicito !== TIPOS_DOCUMENTO_IDENTIDAD.PASAPORTE
    && tipoExplicito !== TIPOS_DOCUMENTO_IDENTIDAD.CDI) {
    tipoDocumento = TIPOS_DOCUMENTO_IDENTIDAD.DNI;
  } else if (tipoExplicito) {
    tipoDocumento = tipoExplicito;
  } else {
    tipoDocumento = docFinal ? TIPOS_DOCUMENTO_IDENTIDAD.OTRO : '';
  }
  const condicionIva = tipoDocumento === TIPOS_DOCUMENTO_IDENTIDAD.DNI ? 'Consumidor Final' : (condicionMeta || 'Consumidor Final');
  return { docFinal, tipoDocumento, condicionIva };
}

/** Aplica el resultado del padrón AFIP (A5) sobre un contacto ya resuelto. */
export function aplicarPadronAContacto(contactoId, resultadoPadron) {
  if (!contactoId || !resultadoPadron) return null;
  const actual = contactoRepo.findById(Number(contactoId));
  if (!actual) return null;
  const patch = {};
  const cond = String(resultadoPadron.condicion_iva || '').trim();
  if (cond && cond !== 'Consumidor Final' && cond !== actual.condicion_iva) patch.condicion_iva = cond;
  if (!String(actual.tipo_documento || '').trim() || actual.tipo_documento === 'Otro') patch.tipo_documento = 'CUIT';
  if (!String(actual.razon_social || '').trim() && resultadoPadron.razon_social) patch.razon_social = resultadoPadron.razon_social;
  if (!Object.keys(patch).length) return actual;
  try {
    updateContacto(actual.id, patch);
  } catch {
    contactoRepo.update(actual.id, patch);
  }
  return contactoRepo.findById(actual.id);
}

/**
 * Enriquecimiento opt-in por padrón AFIP: solo si la empresa habilitó
 * `validar_padron_afip` y el documento es un CUIT. Nunca lanza: si el WS
 * no responde (sin certificado, sin red), el contacto queda como se importó.
 */
export async function enriquecerContactoPadronSiCorresponde(contactoId, cuitRaw, { habilitado = false } = {}) {
  try {
    if (!habilitado) return false;
    const cuit = normalizeDigits(cuitRaw);
    if (cuit.length !== 11) return false;
    const { consultarPadronAfip } = await import('../../afip/services/afipService.js');
    const resultado = await consultarPadronAfip(cuit);
    aplicarPadronAContacto(contactoId, resultado);
    return true;
  } catch {
    return false;
  }
}

export function resolveOrUpsertContactoFromWoo(wooObj, cfg = null, user = null) {
  const conf = cfg || getWooConfig({ unmask: true });
  const billing = wooObj?.billing || {};
  const shipping = wooObj?.shipping || {};
  const wooCustomerId = Number(wooObj?.customer_id !== undefined ? wooObj.customer_id : wooObj?.id) || 0;
  const email = String(wooObj?.email || billing.email || '').trim();
  const dni = extractDniFromMeta(wooObj?.meta_data, conf.meta_key_dni || 'billing_dni');
  const metaExtraida = extractWooOrderMeta(wooObj?.meta_data, conf);
  const fiscalCuit = metaExtraida.fiscal.cuit || '';
  const fullName = [billing.first_name || wooObj?.first_name || '', billing.last_name || wooObj?.last_name || '']
    .map(s => String(s || '').trim())
    .filter(Boolean)
    .join(' ') || billing.company || email || (wooCustomerId ? `Cliente Woo #${wooCustomerId}` : 'Cliente WooCommerce');

  const jur = getJurisdiccionByProvincia(billing.state || shipping.state || '');
  const jurisdiccionCodigo = jur?.codigo || '';
  const provinciaNombre = jur?.nombre || String(billing.state || shipping.state || '').trim();
  const direccion = [billing.address_1, billing.address_2].filter(Boolean).join(' ').trim();
  const localidad = String(billing.city || '').trim();
  const codigoPostal = String(billing.postcode || '').trim();
  const pais = billing.country === 'AR' || !billing.country ? 'Argentina' : String(billing.country);
  const telefono = normalizeDigits(billing.phone || '');

  // Identidad única entre canales: id externo → CUIT normalizado → email.
  let contacto = buscarContactoPorIdentidad({
    campoExterno: 'woo_id',
    idExterno: wooCustomerId,
    cuit: dni || fiscalCuit,
    email,
  });

  if (!contacto) {
    const derivado = derivarTipoYCondicionDocumento({ dni, cuit: fiscalCuit, condicionMeta: metaExtraida.fiscal.condicion_iva, tipoMeta: metaExtraida.fiscal.tipo_documento_raw });
    const newId = createContacto({
      nombre: fullName,
      razon_social: billing.company || fullName,
      tipo_documento: derivado.tipoDocumento || 'Otro',
      cuit: derivado.docFinal,
      condicion_iva: derivado.condicionIva,
      direccion,
      direccion_fiscal: direccion,
      localidad,
      provincia: provinciaNombre,
      jurisdiccion_codigo: jurisdiccionCodigo,
      codigo_postal: codigoPostal,
      pais,
      telefono,
      email,
      categoria: 'WooCommerce',
      es_cliente: 1,
      woo_id: wooCustomerId > 0 ? wooCustomerId : null,
      activo: 1,
    });
    contacto = contactoRepo.findById(newId);
  } else {
    const patch = {};
    if (wooCustomerId > 0 && !contacto.woo_id) patch.woo_id = wooCustomerId;
    if (jurisdiccionCodigo && !contacto.jurisdiccion_codigo) patch.jurisdiccion_codigo = jurisdiccionCodigo;
    if (provinciaNombre && (!contacto.provincia || String(contacto.provincia).trim().length <= 2)) {
      patch.provincia = provinciaNombre;
    }
    if (direccion && !contacto.direccion) {
      patch.direccion = direccion;
      if (!contacto.direccion_fiscal) patch.direccion_fiscal = direccion;
    }
    if (localidad && !contacto.localidad) patch.localidad = localidad;
    if (codigoPostal && !contacto.codigo_postal) patch.codigo_postal = codigoPostal;
    if (telefono && !contacto.telefono) patch.telefono = telefono;
    const docParaCompletar = fiscalCuit || dni;
    if (docParaCompletar && !contacto.cuit) {
      patch.cuit = docParaCompletar;
      patch.tipo_documento = docParaCompletar.length === 11 ? 'CUIT' : docParaCompletar.length >= 7 ? 'DNI' : contacto.tipo_documento;
    }
    // Tipo de documento siempre mapeado cuando el documento entrante es el
    // mismo que el guardado (o el contacto no tenía CUIT): antes quedaba
    // el valor cargado a mano aunque Woo trajera DNI/CUIT explícito.
    const derivadoPatch = derivarTipoYCondicionDocumento({ dni, cuit: fiscalCuit, condicionMeta: '', tipoMeta: metaExtraida.fiscal.tipo_documento_raw });
    const cuitDelContacto = normalizeDigits(contacto.cuit);
    const esDniSinCuit = derivadoPatch.tipoDocumento === 'DNI' && !cuitDelContacto;
    if (derivadoPatch.tipoDocumento && derivadoPatch.tipoDocumento !== contacto.tipo_documento
      && (!cuitDelContacto || cuitDelContacto === derivadoPatch.docFinal)) {
      patch.tipo_documento = derivadoPatch.tipoDocumento;
    }
    if (esDniSinCuit && contacto.condicion_iva !== 'Consumidor Final') {
      patch.condicion_iva = 'Consumidor Final';
    }
    const condIvaMeta = metaExtraida.fiscal.condicion_iva || '';
    if (condIvaMeta && condIvaMeta !== contacto.condicion_iva && !esDniSinCuit
      && (!String(contacto.condicion_iva || '').trim() || contacto.condicion_iva === 'Consumidor Final')) {
      patch.condicion_iva = condIvaMeta;
    }
    if (email && !contacto.email) patch.email = email;
    if (!contacto.categoria) patch.categoria = 'WooCommerce';
    if (!Number(contacto.es_cliente)) patch.es_cliente = 1;
    if (Object.keys(patch).length > 0) {
      try {
        updateContacto(contacto.id, patch);
      } catch {
        // Un dato legado del contacto (ej. CUIT con checksum inválido) no
        // debe tumbar la importación del pedido: el patch va por repo.
        contactoRepo.update(contacto.id, patch);
      }
      contacto = contactoRepo.findById(contacto.id);
    }
  }

  if (contacto) {
    try { aplicarAtribucionWooAContacto(contacto.id, metaExtraida.atribucion); } catch { /* la atribución nunca rompe la importación */ }
    // Padrón AFIP opt-in: con CUIT y la opción habilitada, se consulta A5
    // fuera de la transacción de importación (nunca la bloquea ni la tumba).
    const cuitContacto = normalizeDigits(contacto.cuit);
    const cuitEntrada = normalizeDigits(fiscalCuit) || normalizeDigits(dni);
    const docPadron = cuitContacto.length === 11 ? cuitContacto : (cuitEntrada.length === 11 ? cuitEntrada : '');
    if (docPadron && Number(conf?.validar_padron_afip)) {
      const contactoIdPadron = contacto.id;
      setImmediate(() => { enriquecerContactoPadronSiCorresponde(contactoIdPadron, docPadron, { habilitado: true }).catch(() => {}); });
    }
  }

  const shippingAddr = [shipping.address_1, shipping.address_2].filter(Boolean).join(' ').trim();
  if (contacto && shippingAddr && shippingAddr.toLowerCase() !== direccion.toLowerCase()) {
    const existingSub = contactoRepo.query()
      .where('parent_id', contacto.id)
      .where('tipo_contacto', TIPOS_CONTACTO.ENTREGA)
      .where('direccion', shippingAddr)
      .get();
    if (!existingSub) {
      const shipJur = getJurisdiccionByProvincia(shipping.state || billing.state || '');
      const shipName = [shipping.first_name, shipping.last_name]
        .map(s => String(s || '').trim())
        .filter(Boolean)
        .join(' ') || fullName;
      createContacto({
        parent_id: contacto.id,
        tipo_contacto: TIPOS_CONTACTO.ENTREGA,
        nombre: `${shipName} (Entrega)`,
        razon_social: shipping.company || shipName,
        direccion: shippingAddr,
        localidad: String(shipping.city || '').trim(),
        provincia: shipJur?.nombre || String(shipping.state || '').trim(),
        jurisdiccion_codigo: shipJur?.codigo || '',
        codigo_postal: String(shipping.postcode || '').trim(),
        pais: shipping.country === 'AR' || !shipping.country ? 'Argentina' : String(shipping.country),
        telefono: normalizeDigits(shipping.phone || telefono || ''),
        email,
        es_cliente: 1,
        activo: 1,
      });
    }
  }

  if (wooCustomerId > 0) {
    const tiendaId = Number(conf?.id) || 0;
    const mirrorQ = wooClienteRepo.query().where('woo_id', wooCustomerId);
    if (Number(conf?.es_default)) mirrorQ.whereIn('tienda_id', [tiendaId, 0]);
    else mirrorQ.where('tienda_id', tiendaId);
    const mirror = mirrorQ.get();
    const mirrorData = {
      tienda_id: tiendaId,
      woo_id: wooCustomerId,
      contacto_id: contacto.id,
      email,
      username: String(wooObj?.username || ''),
      first_name: String(wooObj?.first_name || billing.first_name || ''),
      last_name: String(wooObj?.last_name || billing.last_name || ''),
      dni,
      billing_json: JSON.stringify(billing || {}),
      shipping_json: JSON.stringify(shipping || {}),
      date_modified: String(wooObj?.date_modified_gmt || wooObj?.date_modified || ''),
      last_sync_at: nowIso(),
    };
    if (mirror) wooClienteRepo.update(mirror.id, mirrorData, user);
    else wooClienteRepo.create(mirrorData, user);
  }

  return contacto;
}

function upsertWooProductoMirror({ tiendaId = 0, esDefault = 0, wooId, wooParentId = 0, tipo = 'simple', plantillaId = null, productoId = null, data = {} }, user = null) {
  const cleanTiendaId = Number(tiendaId) || 0;
  // Las filas históricas quedaron con tienda_id = 0. Solo la tienda por defecto
  // puede "adoptarlas"; una tienda secundaria siempre crea su propio espejo.
  const scopeIds = cleanTiendaId > 0 && Number(esDefault) ? [cleanTiendaId, 0] : [cleanTiendaId];
  const existing = wooProductoRepo.query()
    .where('woo_id', wooId)
    .where('woo_parent_id', wooParentId)
    .whereIn('tienda_id', scopeIds)
    .get();

  const payload = {
    tienda_id: cleanTiendaId,
    woo_id: wooId,
    woo_parent_id: wooParentId,
    tipo,
    plantilla_id: plantillaId,
    producto_id: productoId,
    sku: String(data.sku || ''),
    name: String(data.name || ''),
    regular_price: Number(data.regular_price || data.price || 0) || 0,
    sale_price: data.sale_price !== '' && data.sale_price !== null && data.sale_price !== undefined ? Number(data.sale_price) : null,
    stock_quantity: data.stock_quantity !== null && data.stock_quantity !== undefined ? Number(data.stock_quantity) : null,
    manage_stock: data.manage_stock ? 1 : 0,
    backorders: ['no', 'notify', 'yes'].includes(data.backorders) ? data.backorders : 'no',
    status: String(data.status || 'publish'),
    attributes_json: JSON.stringify(data.attributes || []),
    raw_json: JSON.stringify(data || {}),
    last_sync_at: nowIso(),
  };

  if (existing) {
    wooProductoRepo.update(existing.id, payload, user);
    return existing.id;
  }
  return wooProductoRepo.create(payload, user);
}

function resolveLocalProducto({ wooId = 0, sku = '', tiendaId = 0 }) {
  let prod = null;
  if (Number(wooId) > 0) {
    const vinculo = resolverVinculoPorItem({ canal: 'woo', tienda_id: Number(tiendaId) || 0, item_id: Number(wooId) });
    if (vinculo?.producto_id) prod = productoRepo.findById(Number(vinculo.producto_id));
  }
  if (!prod && String(sku || '').trim()) {
    const cleanSku = String(sku || '').trim();
    prod = productoRepo.query().where('sku', cleanSku).get();
  }
  return prod;
}

export async function importarClientes({ page = 1, per_page = 50, tienda_id = null } = {}, user = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const customers = await wooFetch('/customers', { cfg, query: { page, per_page, role: 'all' } });
  const list = Array.isArray(customers) ? customers : [];

  let imported = 0;
  let skipped = 0;
  wooClienteRepo.transaction(() => {
    for (const c of list) {
      const b = c?.billing || {};
      const dni = extractDniFromMeta(c?.meta_data, cfg.meta_key_dni || 'billing_dni');
      const hasBillingData = Boolean(dni || String(b.address_1 || '').trim() || String(b.phone || '').trim());
      if (c?.is_paying_customer === false && !hasBillingData) {
        skipped++;
        continue;
      }
      resolveOrUpsertContactoFromWoo(c, cfg, user);
      imported++;
    }
  });

  logWooSync({
    direccion: 'inbound',
    entidad: 'clientes',
    estado: 'ok',
    mensaje: `Importados ${imported} clientes (${skipped} omitidos sin compras/datos, página ${page})`,
    tienda_id: cfg?.id || 0,
  });
  return { count: imported, skipped };
}

export async function importarProductos({ page = 1, per_page = 50, tienda_id = null } = {}, user = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const products = await wooFetch('/products', { cfg, query: { page, per_page } });
  const list = Array.isArray(products) ? products : [];

  const variationsMap = new Map();
  for (const p of list) {
    if (p.type === 'variable') {
      const vars = await wooFetch(`/products/${p.id}/variations`, { cfg, query: { per_page: 100 } });
      variationsMap.set(p.id, Array.isArray(vars) ? vars : []);
    }
  }

  let totalUpserted = 0;
  wooProductoRepo.transaction(() => {
    for (const p of list) {
      const isVar = p.type === 'variable';
      let localPlt = null;
      const vincPlt = resolverVinculoPorItem({ canal: 'woo', tienda_id: cfg.id || 0, item_id: p.id });
      if (vincPlt?.producto_id) {
        const prodVinc = productoRepo.findById(Number(vincPlt.producto_id));
        if (prodVinc?.plantilla_id) localPlt = plantillaRepo.findById(prodVinc.plantilla_id);
      }
      if (!localPlt && p.sku) {
        localPlt = plantillaRepo.query().where('codigo', String(p.sku).trim()).get();
      }
      const localProd = isVar ? null : resolveLocalProducto({ wooId: p.id, sku: p.sku, tiendaId: cfg.id });
      if (localProd) {
        upsertVinculoProductoTienda({ canal: 'woo', tienda_id: cfg.id, producto_id: localProd.id, item_id: p.id }, user);
      }
      const pltId = localPlt?.id || localProd?.plantilla_id || null;

      upsertWooProductoMirror({
        tiendaId: cfg.id,
        esDefault: cfg.es_default,
        wooId: p.id,
        wooParentId: 0,
        tipo: isVar ? 'variable' : 'simple',
        plantillaId: pltId,
        productoId: localProd?.id || null,
        data: p,
      }, user);
      totalUpserted++;

      if (isVar) {
        const vars = variationsMap.get(p.id) || [];
        for (const v of vars) {
          const vProd = resolveLocalProducto({ wooId: v.id, sku: v.sku, tiendaId: cfg.id });
          if (vProd) {
            upsertVinculoProductoTienda({ canal: 'woo', tienda_id: cfg.id, producto_id: vProd.id, item_id: v.id }, user);
          }
          upsertWooProductoMirror({
            tiendaId: cfg.id,
            esDefault: cfg.es_default,
            wooId: v.id,
            wooParentId: p.id,
            tipo: 'variation',
            plantillaId: vProd?.plantilla_id || pltId,
            productoId: vProd?.id || null,
            data: { ...v, name: `${p.name} - ${(v.attributes || []).map(a => a.option).join(' / ')}` },
          }, user);
          totalUpserted++;
        }
      }
    }
  });

  logWooSync({
    direccion: 'inbound',
    entidad: 'productos',
    estado: 'ok',
    mensaje: `Importados ${totalUpserted} registros de catálogo WooCommerce`,
    tienda_id: cfg?.id || 0,
  });
  return { count: totalUpserted };
}

export async function importarCupones({ page = 1, per_page = 50, tienda_id = null } = {}, user = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const coupons = await wooFetch('/coupons', { cfg, query: { page, per_page } });
  const list = Array.isArray(coupons) ? coupons : [];

  const tidCupones = Number(cfg?.id) || 0;
  const scopeCupones = tidCupones > 0 && Number(cfg?.es_default) ? [tidCupones, 0] : [tidCupones];
  wooCuponRepo.transaction(() => {
    for (const c of list) {
      const ex = wooCuponRepo.query().where('woo_id', c.id).whereIn('tienda_id', scopeCupones).orderBy('tienda_id', 'DESC').get();
      const data = {
        tienda_id: tidCupones,
        woo_id: c.id,
        code: String(c.code || ''),
        discount_type: String(c.discount_type || ''),
        amount: Number(c.amount || 0) || 0,
        usage_count: Number(c.usage_count || 0) || 0,
        date_expires: String(c.date_expires || ''),
        raw_json: JSON.stringify(c || {}),
        last_sync_at: nowIso(),
      };
      if (ex) wooCuponRepo.update(ex.id, data, user);
      else wooCuponRepo.create(data, user);
    }
  });

  logWooSync({
    direccion: 'inbound',
    entidad: 'cupones',
    estado: 'ok',
    mensaje: `Importados ${list.length} cupones`,
    tienda_id: tidCupones,
  });
  return { count: list.length };
}

export async function importarMetodosEnvio(opts = {}, user = null) {
  // compat: (user) legacy signature
  if (opts && typeof opts === 'object' && ('id' in opts || 'usuario' in opts) && !('tienda_id' in opts) && !('page' in opts)) {
    user = opts; opts = {};
  }
  const { tienda_id = null } = opts || {};
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const methods = await wooFetch('/shipping_methods', { cfg });
  const list = Array.isArray(methods) ? methods : [];

  const tidEnvio = Number(cfg?.id) || 0;
  const scopeEnvio = tidEnvio > 0 && Number(cfg?.es_default) ? [tidEnvio, 0] : [tidEnvio];
  wooMetodoEnvioRepo.transaction(() => {
    for (const m of list) {
      const methodId = String(m.id || '').trim();
      if (!methodId) continue;
      const ex = wooMetodoEnvioRepo.query().where('method_id', methodId).whereIn('tienda_id', scopeEnvio).orderBy('tienda_id', 'DESC').get();
      if (ex) {
        wooMetodoEnvioRepo.update(ex.id, { tienda_id: tidEnvio, title: String(m.title || ex.title || methodId) }, user);
      } else {
        wooMetodoEnvioRepo.create({
          tienda_id: tidEnvio,
          method_id: methodId,
          title: String(m.title || methodId),
          producto_servicio_id: null,
          activo: 1,
        }, user);
      }
    }
  });
  return { count: list.length };
}

export async function importarMetodosPago(opts = {}, user = null) {
  if (opts && typeof opts === 'object' && ('id' in opts || 'usuario' in opts) && !('tienda_id' in opts) && !('page' in opts)) {
    user = opts; opts = {};
  }
  const { tienda_id = null } = opts || {};
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const gateways = await wooFetch('/payment_gateways', { cfg });
  const list = Array.isArray(gateways) ? gateways : [];

  const tidPago = Number(cfg?.id) || 0;
  const scopePago = tidPago > 0 && Number(cfg?.es_default) ? [tidPago, 0] : [tidPago];
  wooMetodoPagoRepo.transaction(() => {
    for (const g of list) {
      const gwId = String(g.id || '').trim();
      if (!gwId) continue;
      const ex = wooMetodoPagoRepo.query().where('gateway_id', gwId).whereIn('tienda_id', scopePago).orderBy('tienda_id', 'DESC').get();
      if (ex) {
        wooMetodoPagoRepo.update(ex.id, {
          tienda_id: tidPago,
          title: String(g.title || g.method_title || ex.title || gwId),
          activo: g.enabled ? 1 : 0,
        }, user);
      } else {
        wooMetodoPagoRepo.create({
          tienda_id: tidPago,
          gateway_id: gwId,
          title: String(g.title || g.method_title || gwId),
          metodo_pago_id: null,
          cuenta_id: null,
          activo: g.enabled ? 1 : 0,
        }, user);
      }
    }
  });
  return { count: list.length };
}

function buildWooLineaPricing(rawTotal, qty, { isFiscal, pricesIncludeTax, orderHasTax = false, itemTax = 0, defaultAlicuota = 21 } = {}) {
  const safeQty = qty > 0 ? qty : 1;
  const totalNum = Number(rawTotal || 0);
  if (!isFiscal) {
    return {
      precio_unitario: Number((totalNum / safeQty).toFixed(4)),
      alicuota_iva: 0,
    };
  }
  const taxNum = Math.abs(Number(itemTax || 0));
  if (taxNum > 0 && Math.abs(totalNum) > 0) {
    const alicuota = Number(((taxNum / Math.abs(totalNum)) * 100).toFixed(2));
    return {
      precio_unitario: Number((totalNum / safeQty).toFixed(4)),
      alicuota_iva: alicuota,
    };
  }
  if (orderHasTax) {
    return {
      precio_unitario: Number((totalNum / safeQty).toFixed(4)),
      alicuota_iva: 0,
    };
  }
  if (pricesIncludeTax) {
    const netoTotal = totalNum / (1 + defaultAlicuota / 100);
    return {
      precio_unitario: Number((netoTotal / safeQty).toFixed(4)),
      alicuota_iva: defaultAlicuota,
    };
  }
  return {
    precio_unitario: Number((totalNum / safeQty).toFixed(4)),
    alicuota_iva: defaultAlicuota,
  };
}

function syncWooDescuentosMirror(pedidoId, ventaId, order, user = null) {
  const prev = wooDescuentoRepo.query().where('woo_pedido_id', pedidoId).all();
  for (const row of prev) wooDescuentoRepo.delete(row.id);
  for (const cl of (order.coupon_lines || [])) {
    wooDescuentoRepo.create({
      woo_pedido_id: pedidoId,
      venta_id: ventaId || null,
      tipo: 'coupon',
      codigo: String(cl.code || ''),
      descripcion: `Cupón ${cl.code || ''}`,
      monto: Number(cl.discount || 0) || 0,
    }, user);
  }
}

function crearNotaCreditoAutomaticaReembolsoWoo({ existente = null, order = null, conf = null, user = null } = {}) {
  try {
    const base = existente?.venta_id ? ventaRepoWoo.findById(Number(existente.venta_id)) : null;
    if (!base) return { omitido: true };
    if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(base.estado)) return { omitido: true };
    if (base.clase_documento && base.clase_documento !== CLASES_DOCUMENTO.FACTURA) return { omitido: true };

    let origen = base;
    if (base.caracter === CARACTERES_DOCUMENTO.INTERNO && base.facturado_por_id) {
      const fiscal = ventaRepoWoo.findById(Number(base.facturado_por_id));
      if (fiscal
        && fiscal.caracter === CARACTERES_DOCUMENTO.FISCAL
        && (!fiscal.clase_documento || fiscal.clase_documento === CLASES_DOCUMENTO.FACTURA)
        && [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(fiscal.estado)) {
        origen = fiscal;
      }
    }

    const ncPrevia = ventaRepoWoo.query()
      .where('comprobante_origen_id', Number(origen.id))
      .where('clase_documento', CLASES_DOCUMENTO.NOTA_CREDITO)
      .whereNotIn('estado', [ESTADOS_VENTA.ANULADA])
      .orderBy('id', 'DESC')
      .get();
    if (ncPrevia) return { ya_creada: true, nota_credito_id: ncPrevia.id };

    const entregaConfirmada = base.estado === ESTADOS_VENTA.ENTREGADA
      || operacionStockRepoWoo.query()
        .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
        .where('referencia_id', Number(base.id))
        .where('tipo', TIPOS_OPERACION_STOCK.ENTREGA)
        .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
        .count() > 0;
    const esFiscal = origen.caracter === CARACTERES_DOCUMENTO.FISCAL;
    const etiquetaEstado = String(order?.status || '').toLowerCase() === 'refunded' ? 'reembolso' : 'cancelación';
    const notaCreditoId = generarNotaCreditoDesdeVenta(Number(origen.id), {
      fecha: String(order?.date_modified || order?.date_created || '').slice(0, 10) || undefined,
      estado: esFiscal ? ESTADOS_VENTA.BORRADOR : ESTADOS_VENTA.CONFIRMADA,
      motivo_ajuste: entregaConfirmada ? MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA : MOTIVOS_AJUSTE.ERROR_FACTURACION,
      revierte_stock: entregaConfirmada,
      observaciones: `NC automática por ${etiquetaEstado} del pedido WooCommerce #${order?.number || order?.id || ''} sobre ${origen.numero || `#${origen.id}`}`,
    }, user);

    logWooSync({
      direccion: 'inbound',
      entidad: 'nota_credito_automatica',
      referencia: String(order?.id || ''),
      estado: 'ok',
      mensaje: esFiscal
        ? `Nota de crédito automática creada en Borrador por ${etiquetaEstado} del pedido: #${notaCreditoId}. Falta obtener el CAE.`
        : `Nota de crédito automática creada por ${etiquetaEstado} del pedido: #${notaCreditoId}`,
      payload: { nota_credito_id: notaCreditoId, venta_origen_id: Number(origen.id), revierte_stock: entregaConfirmada ? 1 : 0 },
      tienda_id: conf?.id || existente?.tienda_id || 0,
    });
    return { nota_credito_id: notaCreditoId, es_fiscal: esFiscal };
  } catch (err) {
    logWooSync({
      direccion: 'inbound',
      entidad: 'nota_credito_automatica',
      referencia: String(order?.id || ''),
      estado: 'warning',
      mensaje: `No se pudo crear la nota de crédito automática por ${String(order?.status || '')}: ${err.message}`,
      tienda_id: conf?.id || existente?.tienda_id || 0,
    });
    return { omitido: true, error: err.message };
  }
}

export function procesarPedidoWoo(order, cfg = null, user = null, opts = {}) {
  const conf = cfg || getWooConfig({ unmask: true });
  if (!order || !order.id) throw new Error('Pedido WooCommerce inválido');

  return wooPedidoRepo.transaction(() => {
    const tiendaId = Number(conf?.id) || 0;
    const existingQ = wooPedidoRepo.query().where('woo_id', Number(order.id));
    if (Number(conf?.es_default)) existingQ.whereIn('tienda_id', [tiendaId, 0]);
    else existingQ.where('tienda_id', tiendaId);
    const existing = existingQ.get();
    const couponCodes = Array.isArray(order.coupon_lines)
      ? order.coupon_lines.map(c => c.code).filter(Boolean).join(', ')
      : '';
    const orderDate = String(order.date_created_gmt || order.date_created || '');
    // La fecha de corte se configura como fecha calendario del sitio;
    // comparamos contra date_created (zona de la tienda) y no contra GMT.
    const orderCreated = String(order.date_created || order.date_created_gmt || '');
    const corte = String(conf.fecha_corte_historico || '').trim().slice(0, 10);
    const orderDay = orderCreated.slice(0, 10);
    const isHistorico = !opts.forzarVentaHistorica && Boolean(opts.historico || (corte && orderDay && orderDay < corte));
    const isMock = Boolean(opts.mock || conf.modo_mock);

    const mpPaymentIds = extraerIdsMpPagoDesdeMeta(order.meta_data);
    const mpPreferenceIds = extraerIdsMpPreferenciaDesdeMeta(order.meta_data);
    const pedidoBase = {
      tienda_id: tiendaId,
      woo_id: Number(order.id),
      order_number: String(order.number || order.id),
      status: String(order.status || ''),
      currency: String(order.currency || 'ARS'),
      date_created: orderDate,
      date_modified: String(order.date_modified_gmt || order.date_modified || ''),
      woo_customer_id: Number(order.customer_id || 0) || null,
      payment_method: String(order.payment_method || ''),
      payment_method_title: String(order.payment_method_title || ''),
      transaction_id: String(order.transaction_id || ''),
      mp_payment_id: mpPaymentIds[0] || '',
      mp_payment_ids_json: JSON.stringify(mpPaymentIds),
      mp_preference_ids_json: JSON.stringify(mpPreferenceIds),
      shipping_total: Number(order.shipping_total || 0) || 0,
      discount_total: Number(order.discount_total || 0) || 0,
      total: Number(order.total || 0) || 0,
      coupon_lines_json: JSON.stringify(order.coupon_lines || []),
      shipping_lines_json: JSON.stringify(order.shipping_lines || []),
      fee_lines_json: JSON.stringify(order.fee_lines || []),
      billing_json: JSON.stringify(order.billing || {}),
      shipping_json: JSON.stringify(order.shipping || {}),
      meta_data_json: JSON.stringify(order.meta_data || []),
      customer_note: String(order.customer_note || '').trim(),
      raw_json: JSON.stringify(order),
      es_historico: isHistorico ? 1 : 0,
      es_mock: isMock ? 1 : 0,
      last_sync_at: nowIso(),
    };

    let pedidoId = existing?.id;
    if (existing) {
      wooPedidoRepo.update(existing.id, pedidoBase, user);
    } else {
      pedidoId = wooPedidoRepo.create({
        ...pedidoBase,
        sync_estado: isMock ? 'mock' : (isHistorico ? 'historico' : 'pendiente'),
        sync_error: '',
      }, user);
    }

    // Reembolso/cancelación en WooCommerce sobre un pedido ya procesado:
    // generar la NC automática (idempotente) antes de cortar por venta_id.
    const statusNuevoWoo = String(order.status || '').toLowerCase();
    if (existing?.venta_id && (statusNuevoWoo === 'refunded' || statusNuevoWoo === 'cancelled')) {
      const ncAuto = crearNotaCreditoAutomaticaReembolsoWoo({ existente: existing, order, conf, user });
      const avisoNc = ncAuto.nota_credito_id
        ? `Pedido ${statusNuevoWoo === 'refunded' ? 'reembolsado' : 'cancelado'} en WooCommerce: se creó la nota de crédito #${ncAuto.nota_credito_id}.`
        : ncAuto.ya_creada
          ? `Pedido ${statusNuevoWoo === 'refunded' ? 'reembolsado' : 'cancelado'} en WooCommerce: ya existía una nota de crédito automática.`
          : `Pedido ${statusNuevoWoo === 'refunded' ? 'reembolsado' : 'cancelado'} en WooCommerce: no se pudo crear la nota de crédito automática${ncAuto.error ? ` (${ncAuto.error})` : ''}.`;
      wooPedidoRepo.update(pedidoId, {
        sync_error: `${avisoNc}${existing.cobro_id ? ' Revisá el cobro asociado: no se anuló automáticamente.' : ''}`,
      }, user);
      return { created: false, pedido_id: pedidoId, venta_id: existing.venta_id, cobro_id: existing.cobro_id || null, nota_credito_id: ncAuto.nota_credito_id || null };
    }

    // Idempotencia estricta: si ya tiene venta_id, no duplicar venta ni cobro
    if (existing?.venta_id) {
      return { created: false, pedido_id: pedidoId, venta_id: existing.venta_id, cobro_id: existing.cobro_id || null };
    }

    // Modo Mock o Corte Histórico: persistir para analítica/detalle sin crear venta, cobro ni mover/reservar stock
    if (isMock || isHistorico) {
      // En histórico sí vinculamos/creamos el contacto: son compradores reales y
      // hacen falta para mostrar nombre y dirección en el listado y en analítica.
      let contactoId = null;
      if (isHistorico && !isMock) {
        try {
          contactoId = resolveOrUpsertContactoFromWoo(order, conf, user)?.id || null;
        } catch (err) {
          logWooSync({
            direccion: 'inbound',
            entidad: 'pedidos',
            referencia: String(order.id),
            estado: 'warning',
            mensaje: `Pedido histórico sin contacto: ${err.message}`,
          });
        }
      }
      syncWooDescuentosMirror(pedidoId, null, order, user);
      wooPedidoRepo.update(pedidoId, {
        contacto_id: contactoId,
        sync_estado: isMock ? 'mock' : 'historico',
        sync_error: '',
      }, user);
      return {
        created: false,
        pedido_id: pedidoId,
        venta_id: null,
        cobro_id: null,
        es_historico: isHistorico,
        es_mock: isMock,
      };
    }

    const status = String(order.status || '').toLowerCase();
    const skipStatuses = new Set([
      ESTADOS_PEDIDO_WOO.TRASH, ESTADOS_PEDIDO_WOO.AUTO_DRAFT, ESTADOS_PEDIDO_WOO.CANCELLED,
      ESTADOS_PEDIDO_WOO.FAILED, ESTADOS_PEDIDO_WOO.REFUNDED, ESTADOS_PEDIDO_WOO.DRAFT,
    ]);
    if (skipStatuses.has(status)) {
      wooPedidoRepo.update(pedidoId, { sync_estado: 'pendiente', sync_error: '' }, user);
      return { created: false, pedido_id: pedidoId, venta_id: null, cobro_id: null };
    }

    const estadosVenta = parseWooEstadosVenta(conf.estados_venta);
    if (!estadosVenta.includes(status)) {
      wooPedidoRepo.update(pedidoId, {
        sync_estado: 'pendiente',
        sync_error: `Importado sin facturar: estado Woo "${wooEstadoVentaLabel(status)}" no está habilitado en configuración.`,
      }, user);
      return { created: false, pedido_id: pedidoId, venta_id: null, cobro_id: null, skipped_estado: true };
    }

    // Gate por método de pago (§40 previo): esta tienda solo factura los
    // gateways configurados; el resto queda pendiente para otra empresa.
    if (!wooPagoHabilitado(conf, String(order.payment_method || ''))) {
      wooPedidoRepo.update(pedidoId, {
        sync_estado: 'pendiente',
        sync_error: `Método de pago "${String(order.payment_method || '(sin método)').trim() || '(sin método)'}" no corresponde a esta tienda: se factura en otra empresa.`,
      }, user);
      return { created: false, pedido_id: pedidoId, venta_id: null, cobro_id: null, omitido_pago: true };
    }

    const contacto = resolveOrUpsertContactoFromWoo(order, conf, user);
    const isFiscal = Boolean(conf.diario_venta_id);
    const pricesIncludeTax = order.prices_include_tax !== false;
    const orderHasTax = Number(order.total_tax || 0) > 0;
    let hasBackorder = 0;
    // Necesidad agregada por producto (mismo producto en dos ítems suma) para
    // evaluar backorder contra el disponible real una sola vez.
    const stockNeed = new Map();

    // Construir líneas de venta
    const lineas = [];
    for (const item of (order.line_items || [])) {
      const qty = Number(item.quantity || 0) || 1;
      const prod = resolveLocalProducto({
        wooId: Number(item.variation_id || 0) || Number(item.product_id || 0),
        sku: item.sku || '',
      });
      if (prod?.id) {
        const prev = stockNeed.get(prod.id) || {
          cantidad: 0,
          backorders: ['no', 'notify', 'yes'].includes(prod.woo_backorders) ? prod.woo_backorders : 'no',
        };
        prev.cantidad += qty;
        stockNeed.set(prod.id, prev);
      }
      const itemSubtotal = Number(item.subtotal ?? item.total ?? 0);
      const itemTax = Number(item.subtotal_tax ?? item.total_tax ?? 0);
      const pricing = buildWooLineaPricing(itemSubtotal, qty, { isFiscal, pricesIncludeTax, orderHasTax, itemTax });
      lineas.push({
        producto_id: prod?.id || null,
        plantilla_id: prod?.plantilla_id || null,
        tipo_linea: 'producto',
        descripcion: String(item.name || prod?.nombre || 'Producto WooCommerce'),
        cantidad: qty,
        udm: 'unidades',
        precio_unitario: pricing.precio_unitario,
        alicuota_iva: pricing.alicuota_iva,
      });
    }

    for (const sl of (order.shipping_lines || [])) {
      const shTotal = Number(sl.total || 0);
      if (shTotal > 0) {
        const mapEnvio = wooMetodoEnvioRepo.query().where('method_id', String(sl.method_id || '')).whereIn('tienda_id', [Number(conf.id || 0), 0]).orderBy('tienda_id', 'DESC').get();
        const pricing = buildWooLineaPricing(shTotal, 1, {
          isFiscal,
          pricesIncludeTax,
          orderHasTax,
          itemTax: Number(sl.total_tax || 0),
        });
        lineas.push({
          producto_id: mapEnvio?.producto_servicio_id || null,
          tipo_linea: 'envio',
          descripcion: String(sl.method_title || sl.method_id || 'Envío WooCommerce'),
          cantidad: 1,
          udm: 'unidades',
          precio_unitario: pricing.precio_unitario,
          alicuota_iva: pricing.alicuota_iva,
        });
      }
    }

    for (const fl of (order.fee_lines || [])) {
      const feeTotal = Number(fl.total || 0);
      if (feeTotal !== 0) {
        const pricing = buildWooLineaPricing(feeTotal, 1, {
          isFiscal,
          pricesIncludeTax,
          orderHasTax,
          itemTax: Number(fl.total_tax || 0),
        });
        lineas.push({
          tipo_linea: feeTotal < 0 ? 'descuento' : 'recargo',
          descripcion: String(fl.name || 'Cargo / Ajuste WooCommerce'),
          cantidad: 1,
          udm: 'unidades',
          precio_unitario: pricing.precio_unitario,
          alicuota_iva: pricing.alicuota_iva,
        });
      }
    }

    const discountTotal = Number(order.discount_total || 0);
    if (discountTotal > 0) {
      const pricing = buildWooLineaPricing(-Math.abs(discountTotal), 1, {
        isFiscal,
        pricesIncludeTax,
        orderHasTax,
        itemTax: Number(order.discount_tax || 0),
      });
      lineas.push({
        tipo_linea: 'descuento',
        descripcion: couponCodes ? `Descuento cupón (${couponCodes})` : 'Descuento WooCommerce',
        cantidad: 1,
        udm: 'unidades',
        precio_unitario: pricing.precio_unitario,
        alicuota_iva: pricing.alicuota_iva,
      });
    }

    // Backorder según el setting del producto en WooCommerce (yes/no/notify):
    // - 'no': no se auto-confirma sin stock (queda en Presupuesto, sin reserva
    //   ni abastecimiento hasta confirmarla a mano cuando ingrese stock).
    // - 'notify': se confirma pero queda asentado el aviso al cliente.
    // - 'yes': se confirma con backorder normal (flag + abastecimiento).
    let bloqueaPorBackorderNo = false;
    let avisarBackorder = false;
    // Reparto físico/preventa por producto: primero el stock real, despues
    // el tope de preventa libre (tope menos lo ya asignado vigente).
    const repartoPreventa = new Map();
    for (const [prodId, need] of stockNeed) {
      const dispReal = Math.max(0, calcularStockDisponibleProducto(prodId, conf.ubicacion_stock_id));
      const prodRow = productoRepo.findById(Number(prodId));
      const topeLibre = Math.max(0, Math.round(Number(prodRow?.tope_preventa || 0)) - preventaVigenteProducto(prodId));
      const qtyFisica = Math.min(need.cantidad, dispReal);
      const qtyPreventa = Math.min(Math.max(0, need.cantidad - qtyFisica), topeLibre);
      repartoPreventa.set(prodId, { qtyFisica, qtyPreventa });
      if (need.cantidad > dispReal + topeLibre) {
        hasBackorder = 1;
        if (need.backorders === 'no') bloqueaPorBackorderNo = true;
        else if (need.backorders === 'notify') avisarBackorder = true;
      }
    }

    // Dedup declarativa (§29): si la venta ya existe por clave externa
    // (espejo perdido o restaurado), se reutiliza sin duplicar venta,
    // cobro ni asignación de preventa.
    const ventaPreviaWoo = buscarVentaPorClaveExterna('woocommerce', String(order.id));
    if (ventaPreviaWoo) {
      wooPedidoRepo.update(pedidoId, {
        contacto_id: contacto.id,
        venta_id: ventaPreviaWoo.id,
        sync_estado: 'procesado',
        sync_error: 'Recuperada por clave externa: la venta ya estaba importada',
      }, user);
      return { created: false, pedido_id: pedidoId, venta_id: ventaPreviaWoo.id, cobro_id: null, recuperada: true };
    }

    const fecha = String(order.date_created || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    const noteSuffix = order.customer_note ? ` — Nota cliente: ${String(order.customer_note).trim()}` : '';
    const ventaId = createVenta({
      contacto_id: contacto.id,
      fecha,
      caracter: isFiscal ? 'fiscal' : 'interno',
      diario_id: conf.diario_venta_id || undefined,
      termino_pago_id: conf.termino_pago_id || undefined,
      jurisdiccion_codigo: contacto.jurisdiccion_codigo || '',
      estado: conf.auto_confirmar_venta && !bloqueaPorBackorderNo ? ESTADOS_VENTA.CONFIRMADA : ESTADOS_VENTA.PRESUPUESTO,
      moneda: String(order.currency || 'ARS').toUpperCase(),
      cupon_codigo: couponCodes,
      external_source: 'woocommerce',
      external_id: String(order.id),
      woo_id: Number(order.id),
      observaciones: `Pedido WooCommerce #${order.number || order.id}${noteSuffix}${bloqueaPorBackorderNo ? ' [Sin stock: backorder no permitido, queda en Presupuesto]' : avisarBackorder ? ' [Sin stock suficiente: avisar al cliente]' : hasBackorder ? ' [Sin stock suficiente]' : ''}`,
      validar_fiscal: false,
      lineas,
    }, user);

    syncWooDescuentosMirror(pedidoId, ventaId, order, user);

    // Contador de preventa: la porción vendida por encima del stock físico
    // queda asignada a esta venta hasta que se anule o se reciba mercadería.
    for (const [prodId, reparto] of repartoPreventa.entries()) {
      if (reparto.qtyPreventa > 0) {
        try {
          preventaAsignacionRepo.create({
            venta_id: ventaId,
            producto_id: Number(prodId),
            qty_fisica: reparto.qtyFisica,
            qty_preventa: reparto.qtyPreventa,
          }, user);
        } catch { /* el contador nunca debe tumbar la importación ya creada */ }
      }
    }

    // Registrar cobro automático si el pedido está pago/confirmado y hay mapeo de cuenta
    let cobroId = null;
    let avisoFallbackCuentaWoo = '';
    const isPaid = Boolean(order.date_paid) || parseWooEstadosVenta(conf.estados_venta).includes(String(order.status || '').toLowerCase());
    if (conf.auto_registrar_cobro && isPaid && Number(order.total || 0) > 0) {
      const gwMap = order.payment_method
        ? wooMetodoPagoRepo.query().where('gateway_id', String(order.payment_method)).whereIn('tienda_id', [Number(conf.id || 0), 0]).orderBy('tienda_id', 'DESC').get()
        : null;
      let cuentaId = gwMap?.cuenta_id || null;
      let cuentaRow = cuentaId ? cuentaTesoreriaRepo.findById(cuentaId) : null;
      const usoFallbackCuenta = !cuentaRow;
      if (!cuentaRow) {
        cuentaRow = cuentaTesoreriaRepo.query().where('tipo', TIPOS_CUENTA_TESORERIA.BANCO).get()
          || cuentaTesoreriaRepo.query().where('tipo', TIPOS_CUENTA_TESORERIA.BILLETERA).get()
          || cuentaTesoreriaRepo.query().get();
        cuentaId = cuentaRow?.id || null;
      }
      if (cuentaId) {
        const mpRow = gwMap?.metodo_pago_id ? metodoPagoRepo.findById(gwMap.metodo_pago_id) : null;
        let metodoNombre = mpRow?.nombre || '';
        if (!metodoNombre) {
          const tipoCta = String(cuentaRow?.tipo || '').toLowerCase();
          if (tipoCta === 'efectivo') metodoNombre = 'Efectivo';
          else if (tipoCta === 'cheque') metodoNombre = 'Cheque';
          else metodoNombre = 'Transferencia';
        }
        const avisoFallback = usoFallbackCuenta
          ? `Cuenta usada por defecto (${cuentaRow.nombre || cuentaId}): falta configurar el mapeo gateway→cuenta en WooCommerce.`
          : '';
        avisoFallbackCuentaWoo = avisoFallback;
        cobroId = createCobro({
          fecha,
          contacto_id: contacto.id,
          venta_id: ventaId,
          cuenta_id: cuentaId,
          metodo_pago_id: gwMap?.metodo_pago_id || undefined,
          metodo: metodoNombre,
          monto: Number(order.total),
          moneda: String(order.currency || 'ARS').toUpperCase(),
          concepto: `Cobro Pedido WooCommerce #${order.number || order.id}`,
          observaciones: [mpPaymentIds.length ? `Pago Mercado Pago ${mpPaymentIds.join(', ')}` : '', avisoFallback].filter(Boolean).join(' · '),
          referencia: mpPaymentIds[0] || '',
          estado: ESTADOS_COBRO.CONFIRMADO,
        }, user);
      }
    }

    wooPedidoRepo.update(pedidoId, {
      contacto_id: contacto.id,
      venta_id: ventaId,
      cobro_id: cobroId,
      has_backorder: hasBackorder,
      sync_estado: 'procesado',
      sync_error: avisoFallbackCuentaWoo,
    }, user);

    return { created: true, pedido_id: pedidoId, venta_id: ventaId, cobro_id: cobroId };
  });
}

export async function importarPedidos({ modified_after = '', page = 1, per_page = 50, tienda_id = null, order = null } = {}, user = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  // Si hay cursor, paginamos hacia adelante (asc) por fecha de modificación.
  // Sin cursor (sincronización manual), traemos primero los más recientes.
  const sortOrder = order === 'asc' || order === 'desc' ? order : (modified_after ? 'asc' : 'desc');
  const query = { page, per_page, orderby: 'modified', order: sortOrder };
  if (modified_after) {
    // El cursor se guarda con date_modified_gmt; hay que decirle a Woo que
    // interprete el filtro en GMT o se pierden pedidos según el huso del sitio.
    query.modified_after = modified_after;
    query.dates_are_gmt = true;
  }

  const orders = await wooFetch('/orders', { cfg, query });
  const listCruda = Array.isArray(orders) ? orders : [];
  // La numeración correlativa de la venta sale del máximo existente +1 al
  // momento de crearla: si el lote viene descendente (sync manual), la
  // venta más nueva se lleva el primer número. Se procesa en orden
  // cronológico ascendente para que los números sigan la fecha del pedido.
  const list = [...listCruda].sort((a, b) => {
    const fa = String(a.date_created || a.date_modified || '');
    const fb = String(b.date_created || b.date_modified || '');
    return fa.localeCompare(fb) || (Number(a.id || 0) - Number(b.id || 0));
  });

  let createdCount = 0;
  let errorCount = 0;
  let maxModified = '';

  for (const order of list) {
    try {
      const res = procesarPedidoWoo(order, cfg, user);
      if (res.created) createdCount++;
      const mod = String(order.date_modified_gmt || order.date_modified || '');
      if (mod && mod > maxModified) maxModified = mod;
    } catch (err) {
      errorCount++;
      const exQ = wooPedidoRepo.query().where('woo_id', Number(order.id));
      if (Number(cfg?.es_default)) exQ.whereIn('tienda_id', [Number(cfg.id) || 0, 0]);
      else exQ.where('tienda_id', Number(cfg?.id) || 0);
      const ex = exQ.get();
      if (ex) {
        wooPedidoRepo.update(ex.id, { sync_estado: 'error', sync_error: err.message }, user);
      }
      logWooSync({
        direccion: 'inbound',
        entidad: 'pedidos',
        referencia: String(order.id),
        estado: 'error',
        mensaje: err.message,
        tienda_id: cfg?.id || 0,
      });
    }
  }

  logWooSync({
    direccion: 'inbound',
    entidad: 'pedidos',
    estado: errorCount > 0 ? 'warning' : 'ok',
    mensaje: `Pedidos procesados: ${list.length} (${createdCount} nuevas ventas, ${errorCount} errores)`,
    tienda_id: cfg?.id || 0,
  });

  return { count: list.length, created: createdCount, errors: errorCount, maxModified };
}

export function calcularPreciosProducto(productoId, cfg = null) {
  const conf = cfg || getWooConfig({ unmask: true });
  const prod = productoRepo.findById(Number(productoId));
  if (!prod) return { regular_price: '0', sale_price: '' };

  let regular = Number(prod.precio || 0);
  if (conf.lista_precio_normal_id) {
    const res = resolverPrecioLista({
      lista_precio_id: Number(conf.lista_precio_normal_id),
      producto_id: prod.id,
      cantidad: 1,
    });
    if (res && Number(res.precio_unitario) > 0) regular = Number(res.precio_unitario);
  }

  let salePrice = '';
  if (conf.lista_precio_oferta_id) {
    const ofertaItem = listaPrecioItemRepo.query()
      .where('lista_precio_id', Number(conf.lista_precio_oferta_id))
      .where('producto_id', prod.id)
      .get();
    if (ofertaItem && Number(ofertaItem.precio_fijo || 0) > 0 && Number(ofertaItem.precio_fijo) < regular) {
      salePrice = String(Number(ofertaItem.precio_fijo));
    } else {
      const resOferta = resolverPrecioLista({
        lista_precio_id: Number(conf.lista_precio_oferta_id),
        producto_id: prod.id,
        cantidad: 1,
      });
      if (resOferta && Number(resOferta.precio_unitario) > 0 && Number(resOferta.precio_unitario) < regular) {
        salePrice = String(Number(resOferta.precio_unitario));
      }
    }
  }

  return {
    regular_price: String(regular),
    sale_price: salePrice,
  };
}


const preventaAsignacionRepo = new BaseRepository({ model: MODELS.woo_preventa_asignaciones });
const ventaRepoPreventa = new BaseRepository({ model: MODELS.ventas });

/** Preventa ya asignada y vigente (ventas Woo no anuladas) por producto. */
export function preventaVigenteProducto(productoId) {
  try {
    const filas = preventaAsignacionRepo.query('pa')
      .select('pa.qty_preventa, v.estado as venta_estado')
      .innerJoin('ventas', 'v', 'v.id', 'pa.venta_id')
      .where('pa.producto_id', Number(productoId))
      .all();
    return filas.filter((f) => String(f.venta_estado || '') !== ESTADOS_VENTA.ANULADA)
      .reduce((acc, f) => acc + Math.max(0, Number(f.qty_preventa || 0)), 0);
  } catch {
    return 0;
  }
}

export function calcularStockPublicableWoo(productoId, ubicacionId) {
  const base = calcularStockDisponibleProducto(productoId, ubicacionId);
  const prod = productoRepo.findById(Number(productoId));
  const tope = Math.max(0, Math.round(Number(prod?.tope_preventa || 0)));
  const vigente = preventaVigenteProducto(productoId);
  return base + Math.max(0, tope - vigente);
}

/** Comparación pura de reconciliación: esperado (ERP) vs. publicado (Woo). */
export function compararDisponibilidadPublicada(filas = []) {
  const diferencias = [];
  for (const f of filas || []) {
    const esperado = Number(f.esperado || 0);
    const publicado = Number(f.publicado ?? 0);
    if (Math.abs(esperado - publicado) > 0.001) {
      diferencias.push({
        producto_id: Number(f.producto_id || 0),
        nombre: String(f.nombre || ''),
        esperado,
        publicado,
        diferencia: Number((publicado - esperado).toFixed(2)),
      });
    }
  }
  return diferencias;
}

/**
 * Reconciliación de disponibilidad: compara lo que WooCommerce tiene
 * publicado hoy contra lo que el ERP calcularía ahora (disponible + tope
 * de preventa libre). Con `corregir`, publica el valor esperado.
 */
export async function reconciliarStockWoo({ corregir = false, tienda_id = null } = {}, user = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const qb = wooProductoRepo.query().where('producto_id', 'IS NOT', null);
  if (cfg?.id) {
    if (Number(cfg.es_default)) qb.whereIn('tienda_id', [cfg.id, 0]);
    else qb.where('tienda_id', cfg.id);
  }
  const mirrors = qb.all();
  const filas = [];
  for (const m of mirrors) {
    const ep = m.woo_parent_id > 0
      ? `/products/${m.woo_parent_id}/variations/${m.woo_id}`
      : `/products/${m.woo_id}`;
    const real = await wooFetch(ep, { cfg });
    const prod = productoRepo.findById(m.producto_id);
    filas.push({
      producto_id: Number(m.producto_id),
      nombre: prod?.nombre || m.name || '',
      esperado: calcularStockPublicableWoo(m.producto_id, cfg.ubicacion_stock_id),
      publicado: Number(real?.stock_quantity ?? 0),
      mirror_id: m.id,
      endpoint: ep,
      backorders: ['no', 'notify', 'yes'].includes(prod?.woo_backorders) ? prod.woo_backorders : 'no',
    });
  }
  const diferencias = compararDisponibilidadPublicada(filas);
  let corregidos = 0;
  if (corregir && diferencias.length) {
    for (const dif of diferencias) {
      const fila = filas.find((f) => f.producto_id === dif.producto_id);
      if (!fila) continue;
      await wooFetch(fila.endpoint, {
        cfg,
        method: 'PUT',
        body: { manage_stock: true, stock_quantity: dif.esperado, backorders: fila.backorders },
      });
      wooProductoRepo.update(fila.mirror_id, { stock_quantity: dif.esperado, last_sync_at: nowIso() }, user);
      corregidos += 1;
    }
  }
  logWooSync({
    direccion: 'outbound',
    entidad: 'stock',
    referencia: 'reconciliacion',
    estado: diferencias.length ? 'diferencia' : 'ok',
    mensaje: `Reconciliación de stock: ${filas.length} revisados, ${diferencias.length} diferencias${corregidos ? `, ${corregidos} corregidas` : ''}`,
    tienda_id: cfg?.id || 0,
  });
  return { revisados: filas.length, diferencias, corregidos };
}

export async function syncStockWoo(productoIds = null, user = null, tienda_id = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  if (!cfg?.activo) return { synced: 0 };
  const qb = wooProductoRepo.query().where('producto_id', 'IS NOT', null);
  if (cfg?.id) {
    if (Number(cfg.es_default)) qb.whereIn('tienda_id', [cfg.id, 0]);
    else qb.where('tienda_id', cfg.id);
  }
  if (Array.isArray(productoIds) && productoIds.length > 0) {
    qb.whereIn('producto_id', productoIds.map(Number).filter(Boolean));
  }
  const mirrors = qb.all();

  let synced = 0;
  for (const m of mirrors) {
    const qty = calcularStockPublicableWoo(m.producto_id, cfg.ubicacion_stock_id);
    const prod = productoRepo.findById(m.producto_id);
    const backorders = ['no', 'notify', 'yes'].includes(prod?.woo_backorders) ? prod.woo_backorders : 'no';
    const ep = m.woo_parent_id > 0
      ? `/products/${m.woo_parent_id}/variations/${m.woo_id}`
      : `/products/${m.woo_id}`;
    await wooFetch(ep, {
      cfg,
      method: 'PUT',
      body: { manage_stock: true, stock_quantity: qty, backorders },
    });
    wooProductoRepo.update(m.id, { stock_quantity: qty, backorders, last_sync_at: nowIso() }, user);
    synced++;
  }

  logWooSync({
    direccion: 'outbound',
    entidad: 'stock',
    estado: 'ok',
    mensaje: `Stock sincronizado en WooCommerce (${synced} productos)`,
    tienda_id: cfg?.id || 0,
  });
  return { synced };
}

export async function syncPreciosWoo(productoIds = null, user = null, tienda_id = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const qb = wooProductoRepo.query().where('producto_id', 'IS NOT', null);
  if (cfg?.id) {
    if (Number(cfg.es_default)) qb.whereIn('tienda_id', [cfg.id, 0]);
    else qb.where('tienda_id', cfg.id);
  }
  if (Array.isArray(productoIds) && productoIds.length > 0) {
    qb.whereIn('producto_id', productoIds.map(Number).filter(Boolean));
  }
  const mirrors = qb.all();

  let synced = 0;
  for (const m of mirrors) {
    const prices = calcularPreciosProducto(m.producto_id, cfg);
    const ep = m.woo_parent_id > 0
      ? `/products/${m.woo_parent_id}/variations/${m.woo_id}`
      : `/products/${m.woo_id}`;
    await wooFetch(ep, {
      cfg,
      method: 'PUT',
      body: {
        regular_price: prices.regular_price,
        sale_price: prices.sale_price,
      },
    });
    wooProductoRepo.update(m.id, {
      regular_price: Number(prices.regular_price),
      sale_price: prices.sale_price ? Number(prices.sale_price) : null,
      last_sync_at: nowIso(),
    }, user);
    synced++;
  }

  logWooSync({
    direccion: 'outbound',
    entidad: 'precios',
    estado: 'ok',
    mensaje: `Precios sincronizados en WooCommerce (${synced} productos)`,
  });
  return { synced };
}

export async function exportarProductoAWoo(plantillaId, user = null) {
  const cfg = getWooConfig({ unmask: true });
  const plt = plantillaRepo.findById(Number(plantillaId));
  if (!plt) throw new Error('Plantilla no encontrada');
  const vars = productoRepo.query().where('plantilla_id', plt.id).where('activo', 1).all();
  if (vars.length === 0) throw new Error('La plantilla no tiene variantes activas');
  const vincVars = vars.map(v => resolverVinculoPorProducto({ canal: 'woo', tienda_id: cfg.id || 0, producto_id: v.id }));
  const yaVinculado = vincVars.some(Boolean);

  if (vars.length === 1 && !yaVinculado) {
    const v = vars[0];
    const prices = calcularPreciosProducto(v.id, cfg);
    const stockQty = calcularStockPublicableWoo(v.id, cfg.ubicacion_stock_id);
    const created = await wooFetch('/products', {
      cfg,
      method: 'POST',
      body: {
        name: plt.nombre,
        type: 'simple',
        sku: v.sku || plt.codigo || '',
        regular_price: prices.regular_price,
        sale_price: prices.sale_price,
        manage_stock: true,
        stock_quantity: stockQty,
        backorders: ['no', 'notify', 'yes'].includes(v.woo_backorders) ? v.woo_backorders : 'no',
        description: plt.descripcion || '',
      },
    });
    upsertVinculoProductoTienda({ canal: 'woo', tienda_id: cfg.id, producto_id: v.id, item_id: created.id }, user);
    upsertWooProductoMirror({
      tiendaId: cfg.id,
      esDefault: cfg.es_default,
      wooId: created.id,
      wooParentId: 0,
      tipo: 'simple',
      plantillaId: plt.id,
      productoId: v.id,
      data: created,
    }, user);
    return { woo_id: created.id };
  }

  // Sin vínculo en la tienda por defecto y con múltiples variantes (producto variable)
  if (!yaVinculado && vars.length > 1) {
    let rawAtribs = [];
    try { rawAtribs = JSON.parse(plt.atributos_json || '[]'); } catch { rawAtribs = []; }
    const wooAttrs = (Array.isArray(rawAtribs) ? rawAtribs : [])
      .filter(a => (a?.atributo || a?.nombre) && Array.isArray(a.valores) && a.valores.length > 0)
      .map((a, idx) => ({
        name: String(a.atributo || a.nombre),
        position: idx,
        visible: true,
        variation: true,
        options: a.valores.map(String),
      }));

    const createdParent = await wooFetch('/products', {
      cfg,
      method: 'POST',
      body: {
        name: plt.nombre,
        type: 'variable',
        sku: plt.codigo || '',
        description: plt.descripcion || '',
        attributes: wooAttrs,
      },
    });
    upsertWooProductoMirror({
      tiendaId: cfg.id,
      esDefault: cfg.es_default,
      wooId: createdParent.id,
      wooParentId: 0,
      tipo: 'variable',
      plantillaId: plt.id,
      productoId: null,
      data: createdParent,
    }, user);

    const varWooIds = [];
    for (const v of vars) {
      const prices = calcularPreciosProducto(v.id, cfg);
      const stockQty = calcularStockPublicableWoo(v.id, cfg.ubicacion_stock_id);
      let comb = {};
      try { comb = JSON.parse(v.combinacion_json || '{}'); } catch { comb = {}; }
      const vAttrs = Object.entries(comb).map(([name, option]) => ({ name, option: String(option) }));
      const createdVar = await wooFetch(`/products/${createdParent.id}/variations`, {
        cfg,
        method: 'POST',
        body: {
          sku: v.sku || '',
          regular_price: prices.regular_price,
          sale_price: prices.sale_price,
          manage_stock: true,
          stock_quantity: stockQty,
          backorders: ['no', 'notify', 'yes'].includes(v.woo_backorders) ? v.woo_backorders : 'no',
          attributes: vAttrs,
        },
      });
      upsertVinculoProductoTienda({ canal: 'woo', tienda_id: cfg.id, producto_id: v.id, item_id: createdVar.id }, user);
      upsertWooProductoMirror({
        tiendaId: cfg.id,
        esDefault: cfg.es_default,
        wooId: createdVar.id,
        wooParentId: createdParent.id,
        tipo: 'variation',
        plantillaId: plt.id,
        productoId: v.id,
        data: { ...createdVar, name: v.nombre },
      }, user);
      varWooIds.push(createdVar.id);
    }
    return { woo_id: createdParent.id, tipo: 'variable', variations: varWooIds.length };
  }

  // Si ya hay vínculo en la tienda, sincronizar stock y precios de sus variantes
  const prodIds = vars.map(v => v.id);
  await syncStockWoo(prodIds, user);
  await syncPreciosWoo(prodIds, user);
  return { woo_id: vincVars.find(Boolean)?.item_id || null, synced_variants: prodIds.length };
}

export async function sincronizarProductosMasivo({ plantilla_ids = null, producto_ids = null } = {}, user = null) {
  let exported = 0;
  if (Array.isArray(plantilla_ids) && plantilla_ids.length > 0) {
    for (const pid of plantilla_ids.map(Number).filter(Boolean)) {
      const plt = plantillaRepo.findById(pid);
      if (!plt) continue;
      const varsPlt = productoRepo.query().where('plantilla_id', pid).all();
      const vinculado = varsPlt.some(v => resolverVinculoPorProducto({ canal: 'woo', producto_id: v.id })
        || vinculoProductoTiendaRepo.query().where('canal', 'woo').where('producto_id', v.id).where('activo', 1).get());
      if (!vinculado) {
        await exportarProductoAWoo(pid, user);
        exported++;
      }
    }
  }
  const stockRes = await syncStockWoo(producto_ids, user);
  const priceRes = await syncPreciosWoo(producto_ids, user);
  return { exported, stock_synced: stockRes.synced, price_synced: priceRes.synced };
}

export function importarProductoDesdeWoo(wooProductoId, user = null) {
  const mirror = wooProductoRepo.findById(Number(wooProductoId));
  if (!mirror) throw new Error('Producto WooCommerce no encontrado en espejo');
  if (mirror.producto_id && mirror.plantilla_id) {
    return { created: false, plantilla_id: mirror.plantilla_id, producto_id: mirror.producto_id };
  }

  const raw = (() => { try { return JSON.parse(mirror.raw_json || '{}'); } catch { return {}; } })();
  const backorders = ['no', 'notify', 'yes'].includes(mirror.backorders || raw.backorders)
    ? (mirror.backorders || raw.backorders)
    : 'no';

  return wooProductoRepo.transaction(() => {
    if (mirror.tipo === 'variable') {
      const childMirrors = wooProductoRepo.query()
        .where('woo_parent_id', mirror.woo_id)
        .where('tipo', 'variation')
        .all();
      const rawAttrs = Array.isArray(raw.attributes) ? raw.attributes.filter(a => a?.variation !== false) : [];
      const atributos = rawAttrs
        .map(a => ({
          atributo: String(a.name || '').trim(),
          valores: Array.isArray(a.options) ? a.options.map(String) : [],
        }))
        .filter(a => a.atributo && a.valores.length > 0);

      const pltId = mirror.plantilla_id || createPlantilla({
        nombre: String(raw.name || mirror.name || `Producto Woo #${mirror.woo_id}`),
        codigo: String(raw.sku || mirror.sku || `WOO-${mirror.woo_id}`),
        descripcion: String(raw.short_description || raw.description || '').replace(/<[^>]+>/g, ' ').trim(),
        tipo: TIPOS_PRODUCTO.ALMACENABLE,
        precio: Number(raw.regular_price || mirror.regular_price || 0) || 0,
        se_compra: 1,
        se_fabrica: 0,
        atributos,
      });
      wooProductoRepo.update(mirror.id, { plantilla_id: pltId }, user);

      const localVars = productoRepo.query().where('plantilla_id', pltId).all();
      let linkedVars = 0;
      for (const cm of childMirrors) {
        const cRaw = (() => { try { return JSON.parse(cm.raw_json || '{}'); } catch { return {}; } })();
        const cAttrs = Array.isArray(cRaw.attributes) ? cRaw.attributes : [];
        let matched = localVars.find(v => cm.sku && v.sku === cm.sku);
        if (!matched && cAttrs.length > 0) {
          matched = localVars.find(v => {
            try {
              const comb = JSON.parse(v.combinacion_json || '{}');
              return cAttrs.every(ca => String(comb[ca.name] || '').toLowerCase() === String(ca.option || '').toLowerCase());
            } catch { return false; }
          });
        }
        if (matched) {
          productoRepo.update(matched.id, {
            sku: cm.sku || matched.sku,
            precio: Number(cm.regular_price || matched.precio || 0) || 0,
            woo_backorders: ['no', 'notify', 'yes'].includes(cm.backorders) ? cm.backorders : backorders,
          }, user);
          upsertVinculoProductoTienda({ canal: 'woo', tienda_id: mirror.tienda_id || 0, producto_id: matched.id, item_id: cm.woo_id }, user);
          wooProductoRepo.update(cm.id, { plantilla_id: pltId, producto_id: matched.id }, user);
          linkedVars++;
        }
      }
      return { created: true, plantilla_id: pltId, producto_id: localVars[0]?.id || null, variations_linked: linkedVars };
    }

    const pltId = mirror.plantilla_id || createPlantilla({
      nombre: String(raw.name || mirror.name || `Producto Woo #${mirror.woo_id}`),
      codigo: String(raw.sku || mirror.sku || `WOO-${mirror.woo_id}`),
      descripcion: String(raw.short_description || raw.description || '').replace(/<[^>]+>/g, ' ').trim(),
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      precio: Number(raw.regular_price || mirror.regular_price || 0) || 0,
      se_compra: 1,
      se_fabrica: 0,
    });
    const localProd = productoRepo.query().where('plantilla_id', pltId).get();
    if (localProd) {
      productoRepo.update(localProd.id, {
        sku: mirror.sku || localProd.sku,
        precio: Number(mirror.regular_price || localProd.precio || 0) || 0,
        woo_backorders: backorders,
      }, user);
      upsertVinculoProductoTienda({ canal: 'woo', tienda_id: mirror.tienda_id || 0, producto_id: localProd.id, item_id: mirror.woo_id }, user);
      wooProductoRepo.update(mirror.id, { plantilla_id: pltId, producto_id: localProd.id }, user);
    }
    return { created: true, plantilla_id: pltId, producto_id: localProd?.id || null };
  });
}

export function importarProductosDesdeWooMasivo(ids = null, user = null) {
  const qb = wooProductoRepo.query();
  if (Array.isArray(ids) && ids.length > 0) {
    qb.whereIn('id', ids.map(Number).filter(Boolean));
  } else {
    qb.whereNull('producto_id').whereIn('tipo', ['simple', 'variable']);
  }
  const rows = qb.all();
  let imported = 0;
  let skipped = 0;
  for (const r of rows) {
    if (r.tipo === 'variation' && !(Array.isArray(ids) && ids.length > 0)) {
      skipped++;
      continue;
    }
    const res = importarProductoDesdeWoo(r.id, user);
    if (res.created) imported++;
    else skipped++;
  }
  return { imported, skipped };
}

export function getWooProductoDetalle(id) {
  const row = wooProductoRepo.query('wp')
    .select('wp.*', 'p.nombre as local_nombre', 'p.sku as local_sku', 'p.precio as local_precio', 'p.woo_backorders as local_backorders')
    .leftJoin('productos', 'p', 'p.id', 'wp.producto_id')
    .where('wp.id', Number(id))
    .get();
  if (!row) return null;
  const parse = (s, fb) => { try { return JSON.parse(s || ''); } catch { return fb; } };
  const raw = parse(row.raw_json, {});
  const variations = row.tipo === 'variable'
    ? wooProductoRepo.query('wp')
      .select('wp.*', 'p.nombre as local_nombre', 'p.sku as local_sku')
      .leftJoin('productos', 'p', 'p.id', 'wp.producto_id')
      .where('wp.woo_parent_id', row.woo_id)
      .where('wp.tipo', 'variation')
      .all()
    : [];
  return {
    ...row,
    attributes: parse(row.attributes_json, raw.attributes || []),
    raw,
    variations,
  };
}

export function vincularProductoWoo(wooProductoId, productoId, user = null) {
  const mirror = wooProductoRepo.findById(Number(wooProductoId));
  if (!mirror) throw new Error('Producto WooCommerce no encontrado en espejo');
  const prod = productoRepo.findById(Number(productoId));
  if (!prod) throw new Error('Producto ERP no encontrado');

  return wooProductoRepo.transaction(() => {
    wooProductoRepo.update(mirror.id, {
      producto_id: prod.id,
      plantilla_id: prod.plantilla_id,
      last_sync_at: nowIso(),
    }, user);
    upsertVinculoProductoTienda({ canal: 'woo', tienda_id: mirror.tienda_id || 0, producto_id: prod.id, item_id: mirror.woo_id }, user);
    return getWooProductoDetalle(mirror.id);
  });
}

export function desvincularProductoWoo(wooProductoId, user = null) {
  const mirror = wooProductoRepo.findById(Number(wooProductoId));
  if (!mirror) throw new Error('Producto WooCommerce no encontrado en espejo');
  return wooProductoRepo.transaction(() => {
    wooProductoRepo.update(mirror.id, {
      producto_id: null,
      plantilla_id: null,
      last_sync_at: nowIso(),
    }, user);
    vinculoProductoTiendaRepo.query()
      .where('canal', 'woo')
      .where('tienda_id', Number(mirror.tienda_id || 0))
      .where('item_id', String(mirror.woo_id))
      .update({ activo: 0 });
    return getWooProductoDetalle(mirror.id);
  });
}

const pendingStockSyncTimers = new Map();
const pendingStockSyncIds = new Map();

export async function syncStockProductosPostCommit(productoIds = [], { immediate = false } = {}) {
  const cleanIds = [...new Set((productoIds || []).map(Number).filter(Boolean))];
  if (cleanIds.length === 0) return;

  const execSync = async (ids) => {
    try {
      const tiendas = wooConfigRepo.query().where('activo', 1).where('sync_stock_auto', 1).all();
      for (const t of tiendas) {
        const cfg = getWooConfig({ unmask: true, tienda_id: t.id });
        if (!cfg?.store_url) continue;
        await syncStockWoo(ids, null, t.id);
      }
    } catch (err) {
      log.warn('Error en syncStockProductosPostCommit', { error: err.message });
      logWooSync({
        direccion: 'outbound',
        entidad: 'stock',
        estado: 'error',
        mensaje: err.message,
      });
    }
  };

  if (immediate) {
    await execSync(cleanIds);
    return;
  }

  const dbName = getCurrentDbName() || 'default';
  const empresaId = getActiveEmpresaId() || 1;
  const bucketKey = `${dbName}:${empresaId}`;
  if (!pendingStockSyncIds.has(bucketKey)) pendingStockSyncIds.set(bucketKey, new Set());
  const bucket = pendingStockSyncIds.get(bucketKey);
  for (const id of cleanIds) bucket.add(id);

  if (pendingStockSyncTimers.has(bucketKey)) {
    clearTimeout(pendingStockSyncTimers.get(bucketKey));
  }
  const timer = setTimeout(() => {
    pendingStockSyncTimers.delete(bucketKey);
    const batch = [...(pendingStockSyncIds.get(bucketKey) || [])];
    pendingStockSyncIds.delete(bucketKey);
    if (batch.length > 0) {
      runWithDatabase(dbName, () => runWithEmpresa(empresaId, () => execSync(batch))).catch(() => {});
    }
  }, 400);
  if (typeof timer.unref === 'function') timer.unref();
  pendingStockSyncTimers.set(bucketKey, timer);
}

/** Crea (o reconcilia) la venta de un pedido puntual desde su espejo guardado. */
export function crearVentaDesdePedidoWoo(pedidoMirrorId, user = null, opts = {}) {
  const mirror = wooPedidoRepo.findById(Number(pedidoMirrorId));
  if (!mirror) throw new Error('Pedido de WooCommerce no encontrado.');
  if (mirror.venta_id) {
    return { created: false, pedido_id: mirror.id, venta_id: mirror.venta_id, cobro_id: mirror.cobro_id || null };
  }
  let raw = null;
  try { raw = mirror.raw_json ? JSON.parse(mirror.raw_json) : null; } catch { raw = null; }
  if (!raw?.id) throw new Error('El pedido no tiene datos crudos guardados para crear la venta. Sincronizá pedidos primero.');
  const cfg = getWooConfig({ unmask: true, tienda_id: mirror.tienda_id || null });
  return procesarPedidoWoo(raw, cfg, user, opts);
}

/**
 * Bulk de pedidos históricos (§21-premerge): crea las ventas de los espejos
 * sin venta_id cuyo estado está habilitado, forzando el corte histórico.
 * Idempotente (saltea los que ya tienen venta) y con reporte por ítem.
 */
export function crearVentasHistoricasWoo({ tienda_id = null, preview = false } = {}, user = null) {
  const mirrors = wooPedidoRepo.query().orderBy('id', 'ASC').limit(10000).all()
    .filter((m) => !m.venta_id && (!tienda_id || Number(m.tienda_id) === Number(tienda_id)));
  const reporte = { total_sin_venta: mirrors.length, elegibles: 0, creadas: 0, omitidas: [], errores: [] };
  const cfgPorTienda = new Map();
  const cfgDe = (tid) => {
    const clave = String(tid || 0);
    if (!cfgPorTienda.has(clave)) cfgPorTienda.set(clave, getWooConfig({ unmask: true, tienda_id: tid || null }));
    return cfgPorTienda.get(clave);
  };
  const skipStatuses = new Set([
    ESTADOS_PEDIDO_WOO.TRASH, ESTADOS_PEDIDO_WOO.AUTO_DRAFT, ESTADOS_PEDIDO_WOO.CANCELLED,
    ESTADOS_PEDIDO_WOO.FAILED, ESTADOS_PEDIDO_WOO.REFUNDED, ESTADOS_PEDIDO_WOO.DRAFT,
  ]);
  for (const m of mirrors) {
    const numero = m.order_number || `#${m.id}`;
    if (Number(m.es_mock) === 1 || m.sync_estado === 'mock') {
      reporte.omitidas.push({ pedido_id: m.id, numero, motivo: 'Pedido mock (no genera venta)' });
      continue;
    }
    let raw = null;
    try { raw = m.raw_json ? JSON.parse(m.raw_json) : null; } catch { raw = null; }
    if (!raw?.id) {
      reporte.omitidas.push({ pedido_id: m.id, numero, motivo: 'Sin datos crudos guardados (resincronizá el pedido)' });
      continue;
    }
    const status = String(raw.status || m.status || '').toLowerCase();
    if (skipStatuses.has(status)) {
      reporte.omitidas.push({ pedido_id: m.id, numero, motivo: `Estado "${status}" no facturable` });
      continue;
    }
    const cfg = cfgDe(m.tienda_id);
    if (!parseWooEstadosVenta(cfg?.estados_venta).includes(status)) {
      reporte.omitidas.push({ pedido_id: m.id, numero, motivo: `Estado "${wooEstadoVentaLabel(status)}" fuera de los estados de venta configurados` });
      continue;
    }
    if (!wooPagoHabilitado(cfg, String(raw.payment_method || ''))) {
      reporte.omitidas.push({ pedido_id: m.id, numero, motivo: `Método de pago "${String(raw.payment_method || '(sin método)').trim() || '(sin método)'}" no corresponde a esta tienda` });
      continue;
    }
    reporte.elegibles += 1;
    if (preview) continue;
    try {
      const r = crearVentaDesdePedidoWoo(m.id, user, { forzarVentaHistorica: true });
      if (r?.venta_id) reporte.creadas += 1;
      else reporte.omitidas.push({ pedido_id: m.id, numero, motivo: 'No se creó la venta (revisá el detalle del pedido)' });
    } catch (err) {
      reporte.errores.push({ pedido_id: m.id, numero, error: String(err?.message || err) });
    }
  }
  return reporte;
}

export function reprocesarPedidosErrorWoo(user = null) {
  const errRows = wooPedidoRepo.query().where('sync_estado', 'error').all();
  let fixed = 0;
  for (const row of errRows) {
    try {
      const cfg = getWooConfig({ unmask: true, tienda_id: row.tienda_id || null });
      const raw = row.raw_json ? JSON.parse(row.raw_json) : null;
      if (!raw || !raw.id) continue;
      procesarPedidoWoo(raw, cfg, user);
      fixed++;
    } catch (err) {
      wooPedidoRepo.update(row.id, { sync_error: err.message }, user);
    }
  }
  return { retried: errRows.length, fixed };
}

export async function sincronizarTodoWoo({ tienda_id = null } = {}, user = null) {
  const cfg = getWooConfig({ unmask: true, tienda_id });
  const tid = cfg?.id || undefined;
  const resumen = {};
  const paso = async (nombre, fn) => {
    try { resumen[nombre] = await fn(); }
    catch (err) { resumen[nombre] = { error: err.message }; }
  };
  await paso('clientes', () => importarClientes({ tienda_id: tid }, user));
  await paso('productos', () => importarProductos({ tienda_id: tid }, user));
  await paso('cupones', () => importarCupones({ tienda_id: tid }, user));
  await paso('metodosEnvio', () => importarMetodosEnvio({ tienda_id: tid }, user));
  await paso('metodosPago', () => importarMetodosPago({ tienda_id: tid }, user));
  await paso('pedidos', () => runWooPollingCycleForCurrentDb({ force: true }));
  await paso('stock', () => syncStockWoo(null, user, tid));
  await paso('precios', () => syncPreciosWoo(null, user, tid));
  const errores = Object.entries(resumen).filter(([, v]) => v && v.error).map(([k]) => k);
  logWooSync({
    direccion: 'inbound',
    entidad: 'sync-todo',
    estado: errores.length ? 'error' : 'ok',
    mensaje: errores.length
      ? `Sincronización completa con errores en: ${errores.join(', ')}`
      : 'Sincronización completa (clientes, productos, cupones, métodos, pedidos, stock y precios)',
    tienda_id: tid || 0,
  });
  return resumen;
}

export async function runWooPollingCycleForCurrentDb({ force = false } = {}) {
  const dbName = getCurrentDbName() || 'default';
  const empresaId = getActiveEmpresaId() || 1;
  const tiendas = wooConfigRepo.query().where('activo', 1).where('polling_activo', 1).all();
  if (tiendas.length === 0) {
    return { skipped: true, reason: 'inactive' };
  }

  const results = [];
  let totalCount = 0;
  let totalCreated = 0;
  let totalErrors = 0;

  for (const t of tiendas) {
    const lockKey = `${dbName}:${empresaId}:${t.id}`;
    if (pollingLocks.get(lockKey)) {
      results.push({ tienda_id: t.id, skipped: true, reason: 'locked' });
      continue;
    }
    pollingLocks.set(lockKey, true);
    try {
      const cfg = getWooConfig({ unmask: true, tienda_id: t.id });
      if (!cfg || !Number(cfg.activo) || !Number(cfg.polling_activo) || !cfg.store_url) {
        results.push({ tienda_id: t.id, skipped: true, reason: 'inactive' });
        continue;
      }

      const intervalMs = Math.max(1, Number(cfg.polling_intervalo_min) || 3) * 60 * 1000;
      const prevRun = lastPolledAt.get(lockKey) || 0;
      if (!force && prevRun > 0 && (Date.now() - prevRun) < intervalMs) {
        results.push({ tienda_id: t.id, skipped: true, reason: 'interval' });
        continue;
      }

      let modifiedAfter = '';
      if (cfg.ultimo_sync_pedidos_at) {
        const dt = new Date(cfg.ultimo_sync_pedidos_at);
        if (!Number.isNaN(dt.getTime())) {
          modifiedAfter = new Date(dt.getTime() - 5 * 60 * 1000).toISOString();
        }
      }

      let page = 1;
      let storeCount = 0;
      let storeCreated = 0;
      let storeErrors = 0;
      let maxMod = cfg.ultimo_sync_pedidos_at || '';

      while (true) {
        const res = await importarPedidos({ modified_after: modifiedAfter, page, per_page: 100, tienda_id: t.id });
        storeCount += res.count;
        storeCreated += res.created;
        storeErrors += res.errors;
        if (res.maxModified && res.maxModified > maxMod) maxMod = res.maxModified;
        if (res.count < 100) break;
        page++;
      }

      const nextCheckpoint = maxMod || nowIso();
      wooConfigRepo.update(t.id, { ultimo_sync_pedidos_at: nextCheckpoint });
      lastPolledAt.set(lockKey, Date.now());

      totalCount += storeCount;
      totalCreated += storeCreated;
      totalErrors += storeErrors;
      results.push({ tienda_id: t.id, count: storeCount, created: storeCreated, errors: storeErrors, checkpoint: nextCheckpoint });
    } catch (err) {
      log.error('Error en polling WooCommerce', err, { db: dbName, empresa_id: empresaId, tienda_id: t.id });
      logWooSync({
        direccion: 'polling',
        entidad: 'pedidos',
        referencia: `tienda:${t.id}`,
        estado: 'error',
        mensaje: err.message,
      });
      results.push({ tienda_id: t.id, error: err.message });
    } finally {
      pollingLocks.set(lockKey, false);
    }
  }

  const retryRes = reprocesarPedidosErrorWoo();
  logWooSync({
    direccion: 'polling',
    entidad: 'pedidos',
    estado: totalErrors > 0 ? 'warning' : 'ok',
    mensaje: `Polling completado (${tiendas.length} tiendas): ${totalCount} pedidos leídos, ${totalCreated} ventas nuevas` + (retryRes.fixed > 0 ? `, ${retryRes.fixed} errores reintentados` : ''),
  });

  return { count: totalCount, created: totalCreated, errors: totalErrors, retried: retryRes, tiendas: results };
}

export async function runWooPollingAcrossDatabases({ force = false } = {}) {
  const dbs = listDatabases();
  for (const dbInfo of dbs) {
    try {
      await runWithDatabase(dbInfo.name, async () => {
        const empresas = empresaRepo.query().where('activa', 1).all();
        const targets = empresas.length > 0 ? empresas : [{ id: 1 }];
        for (const emp of targets) {
          try {
            await runWithEmpresa(emp.id, () => runWooPollingCycleForCurrentDb({ force }));
          } catch (empErr) {
            log.warn('Error ejecutando polling Woo en empresa', { db: dbInfo.name, empresa_id: emp.id, error: empErr.message });
          }
        }
      });
    } catch (err) {
      log.warn('Error ejecutando polling en base', { db: dbInfo.name, error: err.message });
    }
  }
}

// Deprecado: el polling corre como cola `woo_polling` en dispatchWorkerService (§4.1).
export function startWooPollingWorker() {
  return null;
}

export function listWooPedidos({ tienda_id = null, limit = null, offset = null, facturacion = null } = {}) {
  const q = wooPedidoRepo.query('wp')
    .select('wp.*', 'c.nombre as contacto_nombre', 'v.numero as venta_numero', 'v.estado as venta_estado', 'co.numero as cobro_numero')
    .leftJoin('contactos', 'c', 'c.id', 'wp.contacto_id')
    .leftJoin('ventas', 'v', 'v.id', 'wp.venta_id')
    .leftJoin('cobros', 'co', 'co.id', 'wp.cobro_id');
  if (tienda_id) q.where('wp.tienda_id', Number(tienda_id));
  q.orderBy('wp.es_mock', 'ASC').orderBy('wp.date_created', 'DESC').orderBy('wp.id', 'DESC');
  // Paginación opcional: sin limit se devuelve todo (compatibilidad con la UI actual).
  const lim = Number(limit);
  if (Number.isFinite(lim) && lim > 0) {
    q.limit(Math.trunc(lim));
    const off = Number(offset);
    if (Number.isFinite(off) && off > 0) q.offset(Math.trunc(off));
  }
  const filas = q.all().map(({ raw_json, meta_data_json, ...rest }) => rest);
  // Estados derivados (§41): facturación (pendiente/facturada) y entrega
  // separados del estado de sincronización del espejo.
  const ventaIds = [...new Set(filas.map((f) => Number(f.venta_id || 0)).filter(Boolean))];
  const entregadas = new Set();
  if (ventaIds.length) {
    for (const op of operacionStockRepoWoo.query()
      .select('referencia_id')
      .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
      .whereIn('referencia_id', ventaIds)
      .where('tipo', TIPOS_OPERACION_STOCK.ENTREGA)
      .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
      .limit(100000).all()) {
      entregadas.add(Number(op.referencia_id));
    }
  }
  const conEstados = filas.map((f) => {
    const facturada = Boolean(f.venta_id) && f.venta_estado && f.venta_estado !== 'Anulada';
    return {
      ...f,
      estado_facturacion: facturada ? 'Facturada' : 'Pendiente',
      estado_entrega: !facturada ? 'Sin entrega' : (entregadas.has(Number(f.venta_id)) ? 'Entregada' : 'Pendiente de entrega'),
    };
  });
  const filtro = String(facturacion || '').trim().toLowerCase();
  if (filtro === 'pendiente') return conEstados.filter((f) => f.estado_facturacion === 'Pendiente');
  if (filtro === 'facturada') return conEstados.filter((f) => f.estado_facturacion === 'Facturada');
  return conEstados;
}

export function listWooProductos({ tienda_id = null } = {}) {
  const q = wooProductoRepo.query('wp')
    .select('wp.*', 'p.nombre as local_nombre', 'p.sku as local_sku', 'p.precio as local_precio')
    .leftJoin('productos', 'p', 'p.id', 'wp.producto_id');
  if (tienda_id) q.where('wp.tienda_id', Number(tienda_id));
  return q.orderBy('wp.id', 'DESC').all().map(({ raw_json, ...rest }) => rest);
}

export function listWooClientes({ tienda_id = null } = {}) {
  const q = wooClienteRepo.query('wc')
    .select('wc.*', 'c.nombre as contacto_nombre', 'c.cuit as contacto_cuit')
    .leftJoin('contactos', 'c', 'c.id', 'wc.contacto_id');
  if (tienda_id) q.where('wc.tienda_id', Number(tienda_id));
  return q.orderBy('wc.id', 'DESC').all().map(({ raw_json, ...rest }) => rest);
}

export function listWooCupones({ tienda_id = null } = {}) {
  const q = wooCuponRepo.query();
  if (tienda_id) q.where('tienda_id', Number(tienda_id));
  return q.orderBy('id', 'DESC').all().map(({ raw_json, ...rest }) => rest);
}

export function listWooDescuentos({ tienda_id = null } = {}) {
  const q = wooDescuentoRepo.query('wd')
    .select('wd.*', 'wp.order_number as woo_order_number', 'v.numero as venta_numero')
    .leftJoin('woo_pedidos', 'wp', 'wp.id', 'wd.woo_pedido_id')
    .leftJoin('ventas', 'v', 'v.id', 'wd.venta_id');
  if (tienda_id) q.where('wd.tienda_id', Number(tienda_id));
  return q.orderBy('wd.id', 'DESC').all();
}

export function listWooMetodosEnvio({ tienda_id = null } = {}) {
  const q = wooMetodoEnvioRepo.query('wme')
    .select('wme.*', 'p.nombre as producto_nombre')
    .leftJoin('productos', 'p', 'p.id', 'wme.producto_servicio_id');
  if (tienda_id) q.where('wme.tienda_id', Number(tienda_id));
  return q.orderBy('wme.method_id', 'ASC').all();
}

export function updateWooMetodoEnvio(id, b = {}, user = null) {
  wooMetodoEnvioRepo.update(Number(id), {
    producto_servicio_id: b.producto_servicio_id ? Number(b.producto_servicio_id) : null,
    activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : 1,
  }, user);
  return wooMetodoEnvioRepo.findById(Number(id));
}

export function listWooMetodosPago({ tienda_id = null } = {}) {
  const q = wooMetodoPagoRepo.query('wmp')
    .select('wmp.*', 'mp.nombre as metodo_pago_nombre', 'pc.nombre as cuenta_nombre')
    .leftJoin('metodos_pago', 'mp', 'mp.id', 'wmp.metodo_pago_id')
    .leftJoin('plan_cuentas', 'pc', 'pc.id', 'wmp.cuenta_id');
  if (tienda_id) q.where('wmp.tienda_id', Number(tienda_id));
  return q.orderBy('wmp.gateway_id', 'ASC').all();
}

export function updateWooMetodoPago(id, b = {}, user = null) {
  wooMetodoPagoRepo.update(Number(id), {
    metodo_pago_id: b.metodo_pago_id ? Number(b.metodo_pago_id) : null,
    cuenta_id: b.cuenta_id ? Number(b.cuenta_id) : null,
    activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : 1,
  }, user);
  return wooMetodoPagoRepo.findById(Number(id));
}

export function listWooSyncLogs({ tienda_id = null } = {}) {
  return defaultWooService.listWooSyncLogs({ tienda_id });
}

export function importarPedidosMock(orders = [], user = null, { tienda_id = null } = {}) {
  const cfg = getWooConfig({ unmask: true, tienda_id: tienda_id || null });
  const list = Array.isArray(orders) ? orders : (Array.isArray(orders?.pedidos) ? orders.pedidos : []);
  if (list.length === 0) return { count: 0, mock: true };

  let count = 0;
  wooPedidoRepo.transaction(() => {
    for (const order of list) {
      if (!order || !order.id) continue;
      procesarPedidoWoo(order, cfg, user, { mock: true });
      count++;
    }
  });
  logWooSync({
    direccion: 'inbound',
    entidad: 'pedidos',
    estado: 'ok',
    mensaje: `Importación Mock/Testing: ${count} pedidos cargados sin afectar stock ni contabilidad`,
  });
  return { count, mock: true };
}

export function limpiarPedidosMock({ tienda_id = null } = {}) {
  return wooPedidoRepo.transaction(() => {
    const q = wooPedidoRepo.query().where('es_mock', 1);
    if (tienda_id) q.where('tienda_id', Number(tienda_id));
    const rows = q.all();
    for (const r of rows) {
      wooPedidoRepo.delete(r.id);
    }
    return { deleted: rows.length };
  });
}

export function getWooPedidoDetalle(id) {
  const row = wooPedidoRepo.query('wp')
    .select('wp.*', 'c.nombre as contacto_nombre', 'c.cuit as contacto_cuit', 'v.numero as venta_numero', 'v.estado as venta_estado', 'co.numero as cobro_numero', 'co.estado as cobro_estado', 'co.monto as cobro_monto')
    .leftJoin('contactos', 'c', 'c.id', 'wp.contacto_id')
    .leftJoin('ventas', 'v', 'v.id', 'wp.venta_id')
    .leftJoin('cobros', 'co', 'co.id', 'wp.cobro_id')
    .where('wp.id', Number(id))
    .get();
  if (!row) return null;

  const parse = (s, fallback) => { try { return JSON.parse(s || ''); } catch { return fallback; } };
  const raw = parse(row.raw_json, {});
  const lineItems = (Array.isArray(raw.line_items) ? raw.line_items : []).map(item => {
    const prod = resolveLocalProducto({
      wooId: Number(item.variation_id || 0) || Number(item.product_id || 0),
      sku: item.sku || '',
    });
    return {
      ...item,
      local_producto_id: prod?.id || null,
      local_sku: prod?.sku || null,
      local_nombre: prod?.nombre || null,
    };
  });

  return {
    ...row,
    billing: parse(row.billing_json, {}),
    shipping: parse(row.shipping_json, {}),
    coupon_lines: parse(row.coupon_lines_json, []),
    shipping_lines: parse(row.shipping_lines_json, []),
    fee_lines: parse(row.fee_lines_json, []),
    mp_payment_ids: parse(row.mp_payment_ids_json, []),
    mp_preference_ids: parse(row.mp_preference_ids_json, []),
    meta_data: parse(row.meta_data_json, raw.meta_data || []),
    line_items: lineItems,
    allowed_transitions: WOO_PEDIDO_SM.allowedFrom(row.status),
  };
}

export async function updateWooPedidoEstado(id, nextStatus, { sync_woo = false } = {}, user = null) {
  const row = wooPedidoRepo.findById(Number(id));
  if (!row) throw new Error('Pedido WooCommerce no encontrado');
  const target = String(nextStatus || '').trim();
  WOO_PEDIDO_SM.assertTransition(row.status, target, { allowSame: true });

  if (sync_woo) {
    const cfg = getWooConfig({ unmask: true });
    if (cfg?.store_url && cfg?.consumer_key) {
      await wooFetch(`/orders/${row.woo_id}`, {
        cfg,
        method: 'PUT',
        body: { status: target },
      });
    }
  }
  wooPedidoRepo.update(row.id, { status: target, last_sync_at: nowIso() }, user);
  return getWooPedidoDetalle(row.id);
}

export async function getWooPedidoNotes(id) {
  const row = wooPedidoRepo.findById(Number(id));
  if (!row) throw new Error('Pedido WooCommerce no encontrado');
  const cfg = getWooConfig({ unmask: true });
  if (!cfg?.store_url || !cfg?.consumer_key) {
    return [];
  }
  const notes = await wooFetch(`/orders/${row.woo_id}/notes`, { cfg });
  return Array.isArray(notes) ? notes : [];
}

export async function addWooPedidoNote(id, { note, customer_note = false } = {}, user = null) {
  const row = wooPedidoRepo.findById(Number(id));
  if (!row) throw new Error('Pedido WooCommerce no encontrado');
  const text = String(note || '').trim();
  if (!text) throw new Error('El texto de la nota es obligatorio');
  const cfg = getWooConfig({ unmask: true });
  const created = await wooFetch(`/orders/${row.woo_id}/notes`, {
    cfg,
    method: 'POST',
    body: { note: text, customer_note: Boolean(customer_note) },
  });
  logWooSync({
    direccion: 'outbound',
    entidad: 'pedidos',
    referencia: String(row.woo_id),
    estado: 'ok',
    mensaje: `Nota ${customer_note ? 'al cliente' : 'interna'} enviada al pedido #${row.order_number}`,
  });
  return created;
}

export function getWooAnalytics({ desde = '', hasta = '', incluir_mock = false, tienda_id = null, agrupacion = 'dia', dias = null } = {}) {
  const agr = normalizarAgrupacion(agrupacion);
  const q = wooPedidoRepo.query();
  if (tienda_id) q.where('tienda_id', Number(tienda_id));
  const todas = q.all().filter(r => incluir_mock || Number(r.es_mock) !== 1);
  const desdeBase = String(desde || '').slice(0, 10);
  const hastaBase = String(hasta || '').slice(0, 10);
  const preset = (!desdeBase && !hastaBase) ? rangoUltimosDias(todas.map(r => r.date_created), dias) : null;
  const desdeAplicado = desdeBase || preset?.desde || '';
  const hastaAplicado = hastaBase || preset?.hasta || '';
  const rows = todas.filter(r => {
    const f = String(r.date_created || '').slice(0, 10);
    if (desdeAplicado && f && f < desdeAplicado) return false;
    if (hastaAplicado && f && f > hastaAplicado) return false;
    return true;
  });

  const skipFactStatuses = new Set([ESTADOS_PEDIDO_WOO.CANCELLED, ESTADOS_PEDIDO_WOO.FAILED, ESTADOS_PEDIDO_WOO.TRASH]);
  let facturacionTotal = 0;
  let enviosTotal = 0;
  let descuentosTotal = 0;
  let pedidosVigentes = 0;
  let pedidosHistoricos = 0;
  let pedidosMock = 0;
  let pedidosBackorder = 0;
  let pedidosError = 0;
  let cobradosCount = 0;
  let sinCobroCount = 0;

  const porEstado = new Map();
  const topProductos = new Map();
  const porEnvio = new Map();
  const porProvincia = new Map();
  const topCupones = new Map();
  const skusSinMapear = new Set();
  const serieDiaria = new Map();

  for (const r of rows) {
    const st = String(r.status || 'unknown');
    const total = Number(r.total || 0);
    const estEntry = porEstado.get(st) || { status: st, count: 0, total: 0 };
    estEntry.count++;
    estEntry.total = Number((estEntry.total + total).toFixed(2));
    porEstado.set(st, estEntry);

    if (Number(r.es_mock) === 1) pedidosMock++;
    else if (Number(r.es_historico) === 1) pedidosHistoricos++;
    else pedidosVigentes++;

    if (Number(r.has_backorder) === 1) pedidosBackorder++;
    if (r.sync_estado === 'error') pedidosError++;
    if (r.cobro_id) cobradosCount++;
    else if (r.venta_id && !skipFactStatuses.has(st)) sinCobroCount++;

    if (!skipFactStatuses.has(st)) {
      facturacionTotal += total;
      enviosTotal += Number(r.shipping_total || 0);
      descuentosTotal += Number(r.discount_total || 0);
      const fechaDia = String(r.date_created || '').slice(0, 10);
      if (fechaDia) {
        const sd = serieDiaria.get(fechaDia) || { fecha: fechaDia, count: 0, facturacion: 0, envios: 0, descuentos: 0 };
        sd.count++;
        sd.facturacion = Number((sd.facturacion + total).toFixed(2));
        sd.envios = Number((sd.envios + Number(r.shipping_total || 0)).toFixed(2));
        sd.descuentos = Number((sd.descuentos + Number(r.discount_total || 0)).toFixed(2));
        serieDiaria.set(fechaDia, sd);
      }
    }

    const parse = (s, fb) => { try { return JSON.parse(s || ''); } catch { return fb; } };
    const billing = parse(r.billing_json, {});
    const jur = getJurisdiccionByProvincia(billing.state || '');
    const provKey = jur?.nombre || String(billing.state || 'Sin provincia');
    const provEntry = porProvincia.get(provKey) || { provincia: provKey, count: 0, total: 0 };
    provEntry.count++;
    provEntry.total = Number((provEntry.total + total).toFixed(2));
    porProvincia.set(provKey, provEntry);

    for (const sl of parse(r.shipping_lines_json, [])) {
      const key = String(sl.method_title || sl.method_id || 'Envío');
      const e = porEnvio.get(key) || { metodo: key, count: 0, total: 0 };
      e.count++;
      e.total = Number((e.total + Number(sl.total || 0)).toFixed(2));
      porEnvio.set(key, e);
    }

    for (const cl of parse(r.coupon_lines_json, [])) {
      const code = String(cl.code || '').trim();
      if (!code) continue;
      const c = topCupones.get(code) || { codigo: code, usos: 0, monto: 0 };
      c.usos++;
      c.monto = Number((c.monto + Number(cl.discount || 0)).toFixed(2));
      topCupones.set(code, c);
    }

    const raw = parse(r.raw_json, {});
    for (const item of (Array.isArray(raw.line_items) ? raw.line_items : [])) {
      const prod = resolveLocalProducto({
        wooId: Number(item.variation_id || 0) || Number(item.product_id || 0),
        sku: item.sku || '',
      });
      if (!prod && item.sku) skusSinMapear.add(String(item.sku));
      const key = `${item.sku || ''}|${item.name || 'Producto'}`;
      const p = topProductos.get(key) || {
        sku: String(item.sku || ''),
        nombre: String(item.name || 'Producto'),
        matched: Boolean(prod),
        cantidad: 0,
        importe: 0,
      };
      p.cantidad += Number(item.quantity || 0) || 1;
      p.importe = Number((p.importe + Number(item.total || item.subtotal || 0)).toFixed(2));
      topProductos.set(key, p);
    }
  }

  const validCount = rows.filter(r => !skipFactStatuses.has(String(r.status || ''))).length;

  const fechasRows = todas.map(r => String(r.date_created || '').slice(0, 10)).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
  const hastaEff = hastaAplicado || fechasRows[fechasRows.length - 1] || '';
  const desdeEff = desdeAplicado || (hastaEff ? new Date(new Date(`${hastaEff}T00:00:00Z`).getTime() - (preset?.dias ? preset.dias - 1 : 29) * 86400000).toISOString().slice(0, 10) : '');
  let totalAnterior = 0;
  if (desdeEff && hastaEff) {
    const diasVentana = Math.max(1, Math.round((new Date(`${hastaEff}T00:00:00Z`) - new Date(`${desdeEff}T00:00:00Z`)) / 86400000) + 1);
    const prevHasta = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
    const prevDesde = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - diasVentana * 86400000).toISOString().slice(0, 10);
    for (const r of todas) {
      if (skipFactStatuses.has(String(r.status || ''))) continue;
      const f = String(r.date_created || '').slice(0, 10);
      if (f >= prevDesde && f <= prevHasta) totalAnterior += Number(r.total || 0);
    }
  }
  totalAnterior = Number(totalAnterior.toFixed(2));

  return {
    kpis: {
      total_pedidos: rows.length,
      pedidos_vigentes: pedidosVigentes,
      pedidos_historicos: pedidosHistoricos,
      pedidos_mock: pedidosMock,
      facturacion_total: Number(facturacionTotal.toFixed(2)),
      ticket_promedio: validCount > 0 ? Number((facturacionTotal / validCount).toFixed(2)) : 0,
      envios_total: Number(enviosTotal.toFixed(2)),
      descuentos_total: Number(descuentosTotal.toFixed(2)),
      cobrados_count: cobradosCount,
      pedidos_backorder: pedidosBackorder,
      pedidos_error: pedidosError,
    },
    agrupacion: agr,
    rango: { desde: desdeAplicado, hasta: hastaAplicado, dias: preset?.dias || null },
    serie: agregarSeriePorPeriodo([...serieDiaria.values()], agr),
    serie_diaria: [...serieDiaria.values()].sort((a, b) => a.fecha.localeCompare(b.fecha)),
    comparativo: {
      total_anterior: totalAnterior,
      variacion_pct: totalAnterior > 0 ? Number((((facturacionTotal - totalAnterior) / totalAnterior) * 100).toFixed(1)) : null,
    },
    por_estado: [...porEstado.values()].sort((a, b) => b.count - a.count),
    top_productos: [...topProductos.values()].sort((a, b) => b.cantidad - a.cantidad).slice(0, 15),
    por_envio: [...porEnvio.values()].sort((a, b) => b.count - a.count),
    por_provincia: [...porProvincia.values()].sort((a, b) => b.total - a.total),
    top_cupones: [...topCupones.values()].sort((a, b) => b.usos - a.usos),
    alertas: {
      backorder_count: pedidosBackorder,
      error_count: pedidosError,
      sin_cobro_count: sinCobroCount,
      skus_sin_mapear_count: skusSinMapear.size,
      skus_sin_mapear: [...skusSinMapear].slice(0, 20),
    },
  };
}

export class WooService {
  constructor(deps = {}) {
    this.wooConfigRepo = deps.wooConfigRepo || wooConfigRepo;
    this.wooProductoRepo = deps.wooProductoRepo || wooProductoRepo;
    this.wooClienteRepo = deps.wooClienteRepo || wooClienteRepo;
    this.wooPedidoRepo = deps.wooPedidoRepo || wooPedidoRepo;
    this.wooSyncLogRepo = deps.wooSyncLogRepo || wooSyncLogRepo;
  }

  getWooConfig(opts) {
    return getWooConfig(opts);
  }

  updateWooMetodoPago(id, b = {}, user = null) {
    return updateWooMetodoPago(id, b, user);
  }

  listWooSyncLogs({ tienda_id = null } = {}) {
    const q = this.wooSyncLogRepo.query();
    if (tienda_id) q.where('tienda_id', Number(tienda_id));
    return q.orderBy('id', 'DESC').limit(200).all();
  }
}

export const defaultWooService = new WooService();
