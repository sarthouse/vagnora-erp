import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { MODELS } from '../../../db/models.js';
import { getCurrentDbName, runWithDatabase } from '../../../db.js';
import { getActiveEmpresaId, runWithEmpresa } from '../../../core/empresaContext.js';
import { listDatabases } from '../../base/services/dbManagerService.js';
import { createContacto, updateContacto, buscarContactoPorIdentidad } from '../../contactos/services/contactoService.js';
import { buscarVentaPorClaveExterna } from '../../base/services/clavesExternasService.js';
import { canonicalizeCondicionIva } from '../../afip/services/fiscalRules.js';
import { createVenta, generarNotaCreditoDesdeVenta, updateVenta } from '../../ventas/services/ventaService.js';
import { createCobro } from '../../tesoreria/services/tesoreriaService.js';
import { calcularStockDisponibleProducto, upsertVinculoProductoTienda, resolverVinculoPorItem, vinculoProductoTiendaRepo } from '../../inventario/services/productoService.js';
import { crearReservaPedido, liberarReservaPedido } from '../../inventario/services/reservaPedidoHelper.js';
import { ESTADOS_VENTA, ESTADOS_COBRO, ESTADOS_OP_STOCK, TIPOS_CUENTA_TESORERIA, TIPOS_OPERACION_STOCK, REFERENCIAS_TIPO, MOTIVOS_AJUSTE, CLASES_DOCUMENTO } from '../../../core/stateMachine.js';
import { CARACTERES_DOCUMENTO } from '../../../../public/lib/ssotConstants.js';
import { createLogger } from '../../../core/logger.js';
import { agregarSeriePorPeriodo, normalizarAgrupacion, rangoUltimosDias } from '../../../core/analyticsSeries.js';

const log = createLogger('meli');

export const meliConfigRepo = new BaseRepository({ model: MODELS.meli_config });
const ubicacionRepoMeli = new BaseRepository({ model: MODELS.ubicaciones });
export const meliPubRepo = new BaseRepository({ model: MODELS.meli_publicaciones });
export const meliOrdenRepo = new BaseRepository({ model: MODELS.meli_ordenes });
export const meliLogRepo = new BaseRepository({ model: MODELS.meli_sync_logs });
const meliMpConfigRepo = new BaseRepository({ model: MODELS.mp_config });

function mpAutoCobroActivo() {
  try {
    return meliMpConfigRepo.query().all()
      .some(c => Number(c.activo ?? 1) !== 0 && Number(c.auto_crear_cobros || 0) === 1);
  } catch {
    return false;
  }
}

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const listaPrecioItemRepo = new BaseRepository({ model: MODELS.lista_precio_items });
const jurisdiccionRepo = new BaseRepository({ model: MODELS.jurisdicciones });
const cuentaTesoreriaRepo = new BaseRepository({ model: MODELS.cuentas });
const metodoPagoRepo = new BaseRepository({ model: MODELS.metodos_pago });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const operacionStockRepo = new BaseRepository({ model: MODELS.operaciones_stock });
const empresaRepo = new BaseRepository({ model: MODELS.empresas });

const MELI_API_BASE = 'https://api.mercadolibre.com';
const MASK_PREFIX = '****';

const pollingLocks = new Map();
const lastPolledAt = new Map();
const refreshLocks = new Map();

function nowIso() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function toEpoch(value) {
  const t = Date.parse(String(value || ''));
  return Number.isNaN(t) ? 0 : t;
}

export function maskSecret(val) {
  const s = String(val || '');
  if (!s) return '';
  if (s.length <= 6) return `${MASK_PREFIX}${s.slice(-2)}`;
  return `${MASK_PREFIX}${s.slice(-4)}`;
}

function isMaskedValue(val) {
  return String(val || '').startsWith(MASK_PREFIX);
}

export function logMeliSync({ direccion = 'inbound', entidad = '', referencia = '', estado = 'ok', mensaje = '', payload = null, tienda_id = 0 } = {}) {
  try {
    meliLogRepo.create({
      tienda_id: Number(tienda_id) || 0,
      direccion,
      entidad: String(entidad || ''),
      referencia: String(referencia || ''),
      estado,
      mensaje: String(mensaje || '').slice(0, 500),
      payload_json: payload ? JSON.stringify(payload) : '{}',
    });
  } catch (err) {
    log.warn('No se pudo guardar meli_sync_logs', { error: err.message });
  }
}

function cifrarCredencialMeli(valor) {
  const v = String(valor || '').trim();
  if (!v || v.startsWith('enc:v1:')) return v;
  return encryptSecret(v);
}

function descifrarConfigMeli(row) {
  if (!row) return row;
  return {
    ...row,
    client_secret: decryptSecret(row.client_secret || ''),
    access_token: decryptSecret(row.access_token || ''),
    refresh_token: decryptSecret(row.refresh_token || ''),
  };
}

export function getMeliConfig({ unmask = false, tienda_id = null } = {}) {
  // Sin alta implícita: leer la config no debe crear filas. La primera
  // cuenta nace desde saveMeliConfig (crear_tienda o guardado inicial).
  const row = tienda_id
    ? meliConfigRepo.findById(Number(tienda_id))
    : meliConfigRepo.query().orderBy('es_default', 'DESC').orderBy('id', 'ASC').get();
  if (!row) return null;
  if (unmask) return descifrarConfigMeli(row);
  return {
    ...row,
    client_secret_masked: maskSecret(decryptSecret(row.client_secret || '')),
    client_secret: row.client_secret ? maskSecret(decryptSecret(row.client_secret || '')) : '',
    access_token: row.access_token ? maskSecret(decryptSecret(row.access_token || '')) : '',
    refresh_token: row.refresh_token ? maskSecret(decryptSecret(row.refresh_token || '')) : '',
    has_client_secret: Boolean(row.client_secret),
    has_oauth_tokens: Boolean(row.access_token && row.refresh_token),
    advertencia_doble_cobro_mp: Boolean(Number(row.auto_crear_cobros || 0) === 1 && Number(row.activo ?? 1) !== 0 && mpAutoCobroActivo()),
  };
}

export function saveMeliConfig(b = {}, user = null) {
  const targetId = Number(b.tienda_id || b.id) || null;
  let cur;
  if (targetId) {
    cur = meliConfigRepo.findById(targetId);
    if (!cur) throw new Error('Tienda Mercado Libre no encontrada');
  } else if (b.crear_tienda) {
    cur = {};
  } else {
    cur = getMeliConfig({ unmask: true }) || {};
  }

  if (b.ubicacion_stock_id) {
    const ubicStock = ubicacionRepoMeli.findById(Number(b.ubicacion_stock_id));
    if (!ubicStock) throw new Error('La ubicación de stock indicada no existe.');
    if (!['interna', 'dedicada', ''].includes(String(ubicStock.tipo || ''))) {
      throw new Error('La ubicación de stock debe ser una ubicación interna o dedicada.');
    }
  }

  const patch = {
    nombre_tienda: b.nombre_tienda !== undefined
      ? (String(b.nombre_tienda || '').trim() || 'Tienda Principal')
      : (cur.nombre_tienda || 'Tienda Principal'),
    es_default: b.es_default !== undefined ? (b.es_default ? 1 : 0) : (cur.id ? (cur.es_default ?? 1) : 1),
    app_id: b.app_id !== undefined ? String(b.app_id || '').trim() : (cur.app_id || ''),
    redirect_uri: b.redirect_uri !== undefined ? String(b.redirect_uri || '').trim() : (cur.redirect_uri || ''),
    seller_id: b.seller_id !== undefined ? (b.seller_id ? Number(b.seller_id) : null) : (cur.seller_id || null),
    site_id: b.site_id !== undefined ? String(b.site_id || 'MLA').trim().toUpperCase() : (cur.site_id || 'MLA'),
    ubicacion_stock_id: b.ubicacion_stock_id !== undefined ? (b.ubicacion_stock_id ? Number(b.ubicacion_stock_id) : null) : (cur.ubicacion_stock_id ?? null),
    lista_precio_id: b.lista_precio_id !== undefined ? (b.lista_precio_id ? Number(b.lista_precio_id) : null) : (cur.lista_precio_id ?? null),
    diario_venta_id: b.diario_venta_id !== undefined ? (b.diario_venta_id ? Number(b.diario_venta_id) : null) : (cur.diario_venta_id ?? null),
    cuenta_cobro_id: b.cuenta_cobro_id !== undefined ? (b.cuenta_cobro_id ? Number(b.cuenta_cobro_id) : null) : (cur.cuenta_cobro_id ?? null),
    metodo_pago_id: b.metodo_pago_id !== undefined ? (b.metodo_pago_id ? Number(b.metodo_pago_id) : null) : (cur.metodo_pago_id ?? null),
    auto_confirmar_ventas: b.auto_confirmar_ventas !== undefined ? (b.auto_confirmar_ventas ? 1 : 0) : (cur.auto_confirmar_ventas ?? 1),
    auto_crear_cobros: b.auto_crear_cobros !== undefined ? (b.auto_crear_cobros ? 1 : 0) : (cur.auto_crear_cobros ?? 1),
    auto_subir_factura_fiscal: b.auto_subir_factura_fiscal !== undefined ? (b.auto_subir_factura_fiscal ? 1 : 0) : (cur.auto_subir_factura_fiscal ?? 0),
    reservar_al_ingresar: b.reservar_al_ingresar !== undefined ? (b.reservar_al_ingresar ? 1 : 0) : (cur.reservar_al_ingresar ?? 0),
    sync_stock_auto: b.sync_stock_auto !== undefined ? (b.sync_stock_auto ? 1 : 0) : (cur.sync_stock_auto ?? 1),
    polling_activo: b.polling_activo !== undefined ? (b.polling_activo ? 1 : 0) : (cur.polling_activo ?? 0),
    polling_intervalo_min: b.polling_intervalo_min !== undefined ? Math.max(1, Number(b.polling_intervalo_min || 5)) : (cur.polling_intervalo_min ?? 5),
    fecha_corte_historico: b.fecha_corte_historico !== undefined ? String(b.fecha_corte_historico || '').trim().slice(0, 10) : (cur.fecha_corte_historico || ''),
    modo_mock: b.modo_mock !== undefined ? (b.modo_mock ? 1 : 0) : (cur.modo_mock ?? 0),
    activo: b.activo !== undefined ? (b.activo ? 1 : 0) : (cur.activo ?? 0),
  };
  const curRaw = cur.id ? meliConfigRepo.findById(cur.id) : null;
  if (b.client_secret !== undefined && !isMaskedValue(b.client_secret)) {
    patch.client_secret = cifrarCredencialMeli(b.client_secret);
  } else if (curRaw?.client_secret) {
    patch.client_secret = cifrarCredencialMeli(curRaw.client_secret);
  }
  if (b.access_token !== undefined && !isMaskedValue(b.access_token)) {
    patch.access_token = cifrarCredencialMeli(b.access_token);
  } else if (curRaw?.access_token) {
    patch.access_token = cifrarCredencialMeli(curRaw.access_token);
  }
  if (b.refresh_token !== undefined && !isMaskedValue(b.refresh_token)) {
    patch.refresh_token = cifrarCredencialMeli(b.refresh_token);
  } else if (curRaw?.refresh_token) {
    patch.refresh_token = cifrarCredencialMeli(curRaw.refresh_token);
  }
  let savedId = cur.id || null;
  if (cur.id) {
    meliConfigRepo.validate(patch, { partial: true });
    meliConfigRepo.update(cur.id, patch, user);
  } else {
    meliConfigRepo.validate(patch);
    savedId = meliConfigRepo.create(patch, user);
  }
  if (Number(patch.es_default) === 1 && savedId) {
    for (const s of meliConfigRepo.query().all()) {
      if (s.id !== savedId && Number(s.es_default)) {
        meliConfigRepo.update(s.id, { es_default: 0 }, user);
      }
    }
  }
  return getMeliConfig({ tienda_id: savedId });
}

export function listMeliTiendas() {
  return meliConfigRepo.query()
    .orderBy('es_default', 'DESC')
    .orderBy('id', 'ASC')
    .all()
    .map(row => ({
      ...row,
      client_secret_masked: maskSecret(decryptSecret(row.client_secret || '')),
      client_secret: row.client_secret ? maskSecret(decryptSecret(row.client_secret || '')) : '',
      access_token: row.access_token ? maskSecret(decryptSecret(row.access_token || '')) : '',
      refresh_token: row.refresh_token ? maskSecret(decryptSecret(row.refresh_token || '')) : '',
      has_client_secret: Boolean(row.client_secret),
      has_oauth_tokens: Boolean(row.access_token && row.refresh_token),
    }));
}

export function deleteMeliTienda(id, user = null) {
  const existing = meliConfigRepo.findById(Number(id));
  if (!existing) throw new Error('Tienda Mercado Libre no encontrada');
  meliConfigRepo.delete(existing.id, user);
  if (Number(existing.es_default)) {
    const next = meliConfigRepo.query().orderBy('id', 'ASC').get();
    if (next) meliConfigRepo.update(next.id, { es_default: 1 }, user);
  }
  return { deleted: true, id: existing.id };
}

export function getMeliOAuthUrl() {
  const cfg = getMeliConfig({ unmask: true });
  if (!cfg?.app_id) throw new Error('Configurá el App ID antes de conectar con Mercado Libre.');
  const redirect = cfg.redirect_uri || 'http://localhost:3000/api/meli/oauth/callback';
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: String(cfg.app_id),
    redirect_uri: redirect,
  });
  return `https://auth.mercadolibre.com.ar/authorization?${params.toString()}`;
}

export async function exchangeMeliOAuthCode(code, user = null) {
  const cfg = getMeliConfig({ unmask: true });
  if (!cfg?.app_id || !cfg?.client_secret) {
    throw new Error('Configurá App ID y Client Secret antes de intercambiar el código OAuth.');
  }
  const cleanCode = String(code || '').trim();
  if (!cleanCode) throw new Error('El código de autorización OAuth es obligatorio.');

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: String(cfg.app_id),
    client_secret: decryptSecret(cfg.client_secret || ''),
    code: cleanCode,
    redirect_uri: cfg.redirect_uri || 'http://localhost:3000/api/meli/oauth/callback',
  });

  const res = await fetch(`${MELI_API_BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.message || data.error_description || `Error OAuth Mercado Libre (${res.status})`);
  }

  const expiresAt = new Date(Date.now() + (Number(data.expires_in || 21600) * 1000)).toISOString();
  meliConfigRepo.update(cfg.id, {
    access_token: cifrarCredencialMeli(data.access_token),
    refresh_token: cifrarCredencialMeli(data.refresh_token || decryptSecret(cfg.refresh_token || '')),
    token_expires_at: expiresAt,
    seller_id: data.user_id ? Number(data.user_id) : cfg.seller_id,
    activo: 1,
  }, user);

  logMeliSync({
    direccion: 'inbound',
    entidad: 'oauth',
    referencia: String(data.user_id || ''),
    estado: 'ok',
    mensaje: 'Cuenta de Mercado Libre autorizada correctamente',
    tienda_id: cfg?.id || 0,
  });

  return getMeliConfig();
}

async function refreshMeliTokenLocked(cfg) {
  if (!cfg?.app_id || !cfg?.client_secret || !cfg?.refresh_token) {
    throw new Error('Faltan credenciales OAuth (App ID, Client Secret o Refresh Token) de Mercado Libre.');
  }
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: String(cfg.app_id),
    client_secret: decryptSecret(cfg.client_secret || ''),
    refresh_token: decryptSecret(cfg.refresh_token || ''),
  });
  const res = await fetch(`${MELI_API_BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    logMeliSync({
      direccion: 'outbound',
      entidad: 'oauth',
      estado: 'error',
      mensaje: data.message || data.error || `Error renovando token (${res.status})`,
      tienda_id: cfg?.id || 0,
    });
    throw new Error(data.message || data.error_description || `Error renovando token MeLi (${res.status})`);
  }
  const expiresAt = new Date(Date.now() + (Number(data.expires_in || 21600) * 1000)).toISOString();
  meliConfigRepo.update(cfg.id, {
    access_token: cifrarCredencialMeli(data.access_token),
    refresh_token: cifrarCredencialMeli(data.refresh_token || decryptSecret(cfg.refresh_token || '')),
    token_expires_at: expiresAt,
    seller_id: data.user_id ? Number(data.user_id) : cfg.seller_id,
  });
  return data.access_token;
}

export async function getValidAccessToken({ forceRefresh = false, cfg = null } = {}) {
  const conf = cfg || getMeliConfig({ unmask: true });
  const expMs = conf?.token_expires_at ? new Date(conf.token_expires_at).getTime() : 0;
  const needsRefresh = forceRefresh || !conf?.access_token || !expMs || (expMs - Date.now() < 15 * 60 * 1000);
  if (!needsRefresh) return decryptSecret(conf.access_token || '');

  const dbName = getCurrentDbName() || 'default';
  const empresaId = getActiveEmpresaId() || 1;
  const lockKey = `${dbName}:${empresaId}:${conf?.id || 0}`;
  if (!refreshLocks.has(lockKey)) {
    const p = refreshMeliTokenLocked(conf).finally(() => refreshLocks.delete(lockKey));
    refreshLocks.set(lockKey, p);
  }
  return refreshLocks.get(lockKey);
}

export const MELI_FETCH_TIMEOUT_MS = 30000;

export async function meliFetch(endpoint, { method = 'GET', body = null, query = null, headers = {}, cfg = null, _retried = false, fetchFn = null } = {}) {
  const conf = cfg || getMeliConfig({ unmask: true });
  if (!conf?.activo && method !== 'GET') {
    throw new Error('La integración con Mercado Libre está desactivada.');
  }
  const token = await getValidAccessToken({ cfg: conf });
  const cleanPath = String(endpoint || '').startsWith('/') ? endpoint : `/${endpoint}`;
  const url = new URL(`${MELI_API_BASE}${cleanPath}`);
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }

  const esFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await (fetchFn || fetch)(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== null && !esFormData ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== null ? { body: esFormData ? body : JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(MELI_FETCH_TIMEOUT_MS),
  });

  if (res.status === 401 && !_retried) {
    await getValidAccessToken({ forceRefresh: true });
    return meliFetch(endpoint, { method, body, query, headers, cfg: conf, _retried: true, fetchFn });
  }

  if (res.status === 429 && !_retried) {
    const retryAfterSec = Math.min(5, Math.max(1, Number(res.headers.get('retry-after')) || 1));
    await new Promise(r => setTimeout(r, retryAfterSec * 1000));
    return meliFetch(endpoint, { method, body, query, headers, cfg: conf, _retried: true, fetchFn });
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const msg = data?.message || data?.error || text || `HTTP ${res.status}`;
    throw new Error(`Mercado Libre API (${res.status}): ${msg}`);
  }
  return data;
}

export async function fetchMeliQuestions(config, { status = 'UNANSWERED', limit = 50, fetchFn = null } = {}) {
  const cfg = config || getMeliConfig({ unmask: true });
  const sellerId = cfg?.seller_id;
  if (!sellerId) throw new Error('Falta seller_id en la configuración de Mercado Libre.');
  const data = await meliFetch('/questions/search', {
    method: 'GET',
    query: { seller_id: sellerId, status, limit },
    cfg,
    fetchFn,
  });
  return Array.isArray(data?.questions) ? data.questions : [];
}

export async function answerMeliQuestion(config, questionId, text, { fetchFn = null } = {}) {
  const cfg = config || getMeliConfig({ unmask: true });
  const texto = String(text || '').trim();
  if (!texto) throw new Error('La respuesta para Mercado Libre es obligatoria.');
  const id = Number(questionId);
  if (!Number.isFinite(id) || id <= 0) throw new Error('La pregunta de Mercado Libre no tiene un id válido.');
  return meliFetch('/answers', {
    method: 'POST',
    body: { question_id: id, text: texto },
    cfg,
    fetchFn,
  });
}

export async function testMeliConnection(tienda_id = null) {
  const cfg = getMeliConfig({ unmask: true, tienda_id: tienda_id || null });
  const me = await meliFetch('/users/me', { cfg });
  if (me?.id && cfg?.id && !cfg.seller_id) {
    meliConfigRepo.update(cfg.id, { seller_id: Number(me.id) });
  }
  return {
    ok: true,
    seller_id: me?.id || cfg.seller_id || null,
    nickname: me?.nickname || '',
    site_id: me?.site_id || cfg.site_id || 'MLA',
  };
}

function extractItemSku(item, variation = null) {
  const attrs = variation?.attributes || item?.attributes || [];
  const skuAttr = Array.isArray(attrs) ? attrs.find(a => a.id === 'SELLER_SKU') : null;
  return String(
    skuAttr?.value_name
    || variation?.seller_custom_field
    || item?.seller_custom_field
    || ''
  ).trim();
}

function resolveLocalProductoMeli({ meliItemId, meliVariationId = 0, sku = '', tiendaId = 0 }) {
  if (meliItemId && Number(tiendaId) > 0) {
    const vinculo = resolverVinculoPorItem({ canal: 'meli', tienda_id: Number(tiendaId), item_id: String(meliItemId), variation_id: Number(meliVariationId || 0) });
    if (vinculo?.producto_id) {
      const linked = productoRepo.findById(Number(vinculo.producto_id));
      if (linked) return linked;
    }
  }
  if (meliItemId) {
    const mirrorQ = meliPubRepo.query()
      .where('meli_item_id', String(meliItemId))
      .where('meli_variation_id', Number(meliVariationId || 0));
    // Con tienda conocida se prefiere su espejo (legacy 0 como fallback).
    if (Number(tiendaId) > 0) mirrorQ.whereIn('tienda_id', [Number(tiendaId), 0]).orderBy('tienda_id', 'DESC');
    const mirror = mirrorQ.get();
    if (mirror?.producto_id) {
      const linked = productoRepo.findById(Number(mirror.producto_id));
      if (linked) return linked;
    }
  }
  if (meliVariationId > 0) {
    const vincVar = vinculoProductoTiendaRepo.query()
      .where('canal', 'meli')
      .where('variation_id', Number(meliVariationId))
      .where('activo', 1)
      .get();
    if (vincVar?.producto_id) {
      const byVar = productoRepo.findById(Number(vincVar.producto_id));
      if (byVar) return byVar;
    }
  }
  if (sku) {
    const bySku = productoRepo.query().where('sku', String(sku).trim()).get();
    if (bySku) return bySku;
  }
  if (meliItemId) {
    const vincItem = vinculoProductoTiendaRepo.query()
      .where('canal', 'meli')
      .where('item_id', String(meliItemId))
      .where('activo', 1)
      .orderBy('id', 'ASC')
      .get();
    if (vincItem?.producto_id) {
      const prodVinc = productoRepo.findById(Number(vincItem.producto_id));
      if (prodVinc?.plantilla_id) {
        return productoRepo.query().where('plantilla_id', prodVinc.plantilla_id).orderBy('id', 'ASC').get();
      }
    }
  }
  return null;
}

function upsertMeliPubMirror({ tiendaId = 0, esDefault = 0, itemId, variationId = 0, tipo = 'simple', sku = '', titulo = '', precio = 0, qty = 0, status = 'active', permalink = '', plantillaId = null, productoId = null, data = {} }, user = null) {
  const cleanTiendaId = Number(tiendaId) || 0;
  // Las filas históricas quedaron con tienda_id = 0. Solo la cuenta por defecto
  // puede "adoptarlas"; una cuenta secundaria siempre crea su propio espejo.
  const scopeIds = cleanTiendaId > 0 && Number(esDefault) ? [cleanTiendaId, 0] : [cleanTiendaId];
  const existing = meliPubRepo.query()
    .where('meli_item_id', String(itemId))
    .where('meli_variation_id', Number(variationId || 0))
    .whereIn('tienda_id', scopeIds)
    .get();
  const payload = {
    tienda_id: cleanTiendaId,
    meli_item_id: String(itemId),
    meli_variation_id: Number(variationId || 0),
    tipo,
    sku: String(sku || ''),
    titulo: String(titulo || ''),
    precio: Number(precio || 0),
    available_quantity: Number(qty || 0),
    status: String(status || 'active'),
    permalink: String(permalink || ''),
    plantilla_id: plantillaId || null,
    producto_id: productoId || null,
    raw_json: JSON.stringify(data || {}),
    last_sync_at: nowIso(),
  };
  if (existing) {
    meliPubRepo.update(existing.id, payload, user);
    return existing.id;
  }
  return meliPubRepo.create(payload, user);
}

export async function importarPublicacionesMeli({ offset = 0, limit = 50, tienda_id = null } = {}, user = null) {
  const cfg = getMeliConfig({ unmask: true, tienda_id });
  if (!cfg) throw new Error('Tienda Mercado Libre no encontrada');
  const sellerId = cfg.seller_id;
  if (!sellerId) throw new Error('Falta seller_id en la configuración de Mercado Libre.');

  const searchRes = await meliFetch(`/users/${sellerId}/items/search`, {
    cfg,
    query: { offset, limit },
  });
  const ids = Array.isArray(searchRes?.results) ? searchRes.results : [];
  if (!ids.length) return { count: 0 };

  const items = [];
  let useSingleFetch = false;
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    if (!useSingleFetch) {
      try {
        const multi = await meliFetch('/items', { cfg, query: { ids: chunk.join(',') } });
        for (const entry of (Array.isArray(multi) ? multi : [])) {
          if (entry?.code === 200 && entry?.body) items.push(entry.body);
        }
        continue;
      } catch (err) {
        if (!/deprecated|403/i.test(String(err?.message || ''))) throw err;
        useSingleFetch = true;
      }
    }
    for (let j = 0; j < chunk.length; j += 5) {
      const group = chunk.slice(j, j + 5);
      const fetched = await Promise.all(
        group.map(id => meliFetch(`/items/${encodeURIComponent(id)}`, { cfg }).catch(() => null))
      );
      for (const item of fetched) {
        if (item?.id) items.push(item);
      }
    }
  }

  let totalUpserted = 0;
  meliPubRepo.transaction(() => {
    for (const item of items) {
      const vars = Array.isArray(item.variations) ? item.variations : [];
      if (vars.length > 0) {
        let localPlt = null;
        const vincItem = resolverVinculoPorItem({ canal: 'meli', tienda_id: cfg?.id || 0, item_id: String(item.id) });
        if (vincItem?.producto_id) {
          const prodVinc = productoRepo.findById(Number(vincItem.producto_id));
          if (prodVinc?.plantilla_id) localPlt = plantillaRepo.findById(prodVinc.plantilla_id);
        }
        for (const v of vars) {
          const sku = extractItemSku(item, v);
          const prod = resolveLocalProductoMeli({ meliItemId: item.id, meliVariationId: v.id, sku, tiendaId: cfg?.id || 0 });
          if (prod) {
            upsertVinculoProductoTienda({ canal: 'meli', tienda_id: cfg.id, producto_id: prod.id, item_id: item.id, variation_id: v.id }, user);
          }
          if (!localPlt && prod?.plantilla_id) {
            localPlt = plantillaRepo.findById(prod.plantilla_id);
          }
          const attrNames = (v.attribute_combinations || []).map(a => a.value_name).filter(Boolean).join(' / ');
          upsertMeliPubMirror({
            tiendaId: cfg.id,
            esDefault: cfg.es_default,
            itemId: item.id,
            variationId: v.id,
            tipo: 'variation',
            sku,
            titulo: attrNames ? `${item.title} - ${attrNames}` : item.title,
            precio: Number(v.price ?? item.price ?? 0),
            qty: Number(v.available_quantity ?? 0),
            status: item.status,
            permalink: item.permalink || '',
            plantillaId: prod?.plantilla_id || localPlt?.id || null,
            productoId: prod?.id || null,
            data: v,
          }, user);
          totalUpserted++;
        }
      } else {
        const sku = extractItemSku(item);
        const prod = resolveLocalProductoMeli({ meliItemId: item.id, sku, tiendaId: cfg?.id || 0 });
        const plt = prod?.plantilla_id ? plantillaRepo.findById(prod.plantilla_id) : null;
        if (prod) {
          upsertVinculoProductoTienda({ canal: 'meli', tienda_id: cfg.id, producto_id: prod.id, item_id: item.id, variation_id: 0 }, user);
        }
        upsertMeliPubMirror({
          tiendaId: cfg.id,
          esDefault: cfg.es_default,
          itemId: item.id,
          variationId: 0,
          tipo: 'simple',
          sku,
          titulo: item.title,
          precio: Number(item.price || 0),
          qty: Number(item.available_quantity || 0),
          status: item.status,
          permalink: item.permalink || '',
          plantillaId: plt?.id || null,
          productoId: prod?.id || null,
          data: item,
        }, user);
        totalUpserted++;
      }
    }
  });

  logMeliSync({
    direccion: 'inbound',
    entidad: 'publicaciones',
    estado: 'ok',
    mensaje: `Importadas ${totalUpserted} publicaciones/variaciones de Mercado Libre`,
    tienda_id: cfg?.id || 0,
  });
  return { count: totalUpserted };
}

function billingInfoConContenido(billingInfo) {
  return Boolean(billingInfo && typeof billingInfo === 'object' && Object.keys(billingInfo).length > 0);
}

function jsonConContenido(texto) {
  try {
    const obj = JSON.parse(texto || '{}');
    return Boolean(obj && typeof obj === 'object' && Object.keys(obj).length > 0);
  } catch {
    return false;
  }
}

/**
 * La búsqueda de órdenes puede no traer buyer.billing_info.id: en ese caso
 * se busca la orden completa por id, que es de donde sale el identificador
 * para consultar los datos fiscales.
 */
export async function obtenerOrdenCompletaMeli(order, cfg) {
  if (!order?.id || order?.buyer?.billing_info?.id) return order;
  try {
    const completa = await meliFetch(`/orders/${order.id}`, { cfg });
    return completa?.id ? completa : order;
  } catch {
    return order;
  }
}

/**
 * Datos fiscales del comprador. El endpoint legado /orders/{id}/billing_info
 * fue deprecado (devuelve 404): el flujo vigente toma buyer.billing_info.id
 * de la orden y consulta /orders/billing-info/{site}/{billing_id}?order.id=.
 * El legado queda como respaldo por si el nuevo no responde.
 */
const billingInfoAvisos = new Set();

function avisarBillingInfoNoDisponible(order, cfg, err) {
  const clave = `${cfg?.id || 0}:${order?.id || ''}`;
  if (billingInfoAvisos.has(clave)) return;
  billingInfoAvisos.add(clave);
  logMeliSync({
    direccion: 'inbound',
    entidad: 'billing_info',
    referencia: String(order?.id || ''),
    estado: 'warning',
    mensaje: `No se pudieron obtener los datos fiscales del comprador: ${err?.message || 'sin respuesta de Mercado Libre'}. Si la respuesta es 403, falta habilitar el permiso funcional Facturación en la aplicación de Mercado Libre y reconectar la cuenta.`,
    tienda_id: cfg?.id || 0,
  });
}

export async function obtenerBillingInfoMeli(order, cfg) {
  let billingId = order?.buyer?.billing_info?.id;
  const siteId = String(cfg?.site_id || order?.site_id || 'MLA').trim().toUpperCase() || 'MLA';
  let ultimoError = null;
  if (order?.id && !billingId) {
    try {
      const completa = await meliFetch(`/orders/${order.id}`, { cfg });
      billingId = completa?.buyer?.billing_info?.id || null;
    } catch (err) { ultimoError = err; /* sigue el respaldo legado */ }
  }
  if (order?.id && billingId) {
    try {
      return await meliFetch(`/orders/billing-info/${siteId}/${encodeURIComponent(billingId)}`, {
        cfg,
        query: { 'order.id': Number(order.id) },
      });
    } catch (err) { ultimoError = err; /* respaldo legado */ }
  }
  if (order?.id) {
    try {
      return await meliFetch(`/orders/${order.id}/billing_info`, { cfg, headers: { 'x-version': '2' } });
    } catch (err) {
      avisarBillingInfoNoDisponible(order, cfg, err || ultimoError);
      return null;
    }
  }
  return null;
}

function mapBillingInfoToContacto(order, billingInfo, shipment = null) {
  const bi = billingInfo?.buyer?.billing_info || billingInfo?.billing_info || billingInfo || {};
  const buyerBi = order?.buyer?.billing_info || {};
  const addInfo = Array.isArray(bi.additional_info) ? bi.additional_info : [];
  const getAdd = (type) => addInfo.find(x => x.type === type)?.value || '';
  const docNumber = String(
    bi.identification?.number || getAdd('DOC_NUMBER') || buyerBi.doc_number || ''
  ).replace(/\D+/g, '');
  const docTypeRaw = String(
    bi.identification?.type || getAdd('DOC_TYPE') || buyerBi.doc_type || ''
  ).toUpperCase();
  const tipoDoc = docTypeRaw === 'CUIT' || docNumber.length === 11 ? 'CUIT' : 'DNI';
  const condRaw = String(
    getAdd('TAXPAYER_TYPE_ID')
    || bi.taxes?.taxpayer_type?.description
    || bi.taxes?.taxpayer_type?.id
    || bi.taxpayer_type?.id
    || ''
  ).toUpperCase();
  const condicionIva = canonicalizeCondicionIva(condRaw, 'Consumidor Final');

  const buyer = order?.buyer || {};
  const recv = shipment?.receiver_address || order?.shipping?.receiver_address || {};
  const fullName = getAdd('BUSINESS_NAME')
    || bi.business_name
    || [bi.name, bi.last_name].filter(Boolean).join(' ')
    || [getAdd('FIRST_NAME'), getAdd('LAST_NAME')].filter(Boolean).join(' ')
    || [buyer.first_name, buyer.last_name].filter(Boolean).join(' ')
    || recv.receiver_name
    || buyer.nickname
    || `Comprador MeLi ${buyer.id || ''}`.trim();

  const biAddr = bi.address || {};
  const stateName = String(getAdd('STATE_NAME') || biAddr.state?.name || recv.state?.name || '').trim();
  let jurCodigo = '';
  if (stateName) {
    const jur = jurisdiccionRepo.query().where('nombre', 'LIKE', `%${stateName}%`).get();
    if (jur) jurCodigo = jur.codigo;
  }

  const shipStreet = recv.address_line
    || [recv.street_name, recv.street_number].filter(Boolean).join(' ').trim()
    || '';
  const billingStreet = biAddr.street_name
    ? `${biAddr.street_name} ${biAddr.street_number || ''}`.trim()
    : (getAdd('STREET_NAME') ? `${getAdd('STREET_NAME')} ${getAdd('STREET_NUMBER')}`.trim() : '');
  const phone = buyer.phone?.number
    ? `${buyer.phone?.area_code ? `${buyer.phone.area_code} ` : ''}${buyer.phone.number}`.trim()
    : (recv.receiver_phone || '');

  return {
    nombre: fullName,
    razon_social: getAdd('BUSINESS_NAME') || bi.business_name || fullName,
    tipo_documento: tipoDoc,
    cuit: docNumber,
    condicion_iva: condicionIva,
    jurisdiccion_codigo: jurCodigo,
    direccion: billingStreet || shipStreet,
    localidad: getAdd('CITY_NAME') || biAddr.city_name || recv.city?.name || '',
    provincia: stateName,
    codigo_postal: getAdd('ZIP_CODE') || biAddr.zip_code || recv.zip_code || '',
    telefono: phone,
    email: buyer.email || '',
  };
}

/**
 * Nota de crédito automática por cancelación de la orden: solo cuando ya
 * hay una venta confirmada o entregada vinculada. Si existe factura fiscal
 * vinculada, la NC nace sobre ella en Borrador hasta obtener el CAE; si la
 * venta es interna, nace la NC interna confirmada. Revierte stock únicamente
 * cuando la mercadería llegó a salir con una entrega confirmada. Idempotente:
 * si el origen ya tiene una nota de crédito, no crea otra.
 */
function crearNotaCreditoAutomaticaCancelacionMeli({ existente = null, order = null, cfg = null, user = null } = {}) {
  try {
    const base = existente?.venta_id ? ventaRepo.findById(Number(existente.venta_id)) : null;
    if (!base) return { omitido: true };
    if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(base.estado)) return { omitido: true };
    if (base.clase_documento && base.clase_documento !== CLASES_DOCUMENTO.FACTURA) return { omitido: true };

    let origen = base;
    if (base.caracter === CARACTERES_DOCUMENTO.INTERNO && base.facturado_por_id) {
      const fiscal = ventaRepo.findById(Number(base.facturado_por_id));
      if (fiscal
        && fiscal.caracter === CARACTERES_DOCUMENTO.FISCAL
        && (!fiscal.clase_documento || fiscal.clase_documento === CLASES_DOCUMENTO.FACTURA)
        && [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(fiscal.estado)) {
        origen = fiscal;
      }
    }

    const ncPrevia = ventaRepo.query()
      .where('comprobante_origen_id', Number(origen.id))
      .where('clase_documento', CLASES_DOCUMENTO.NOTA_CREDITO)
      .whereNotIn('estado', [ESTADOS_VENTA.ANULADA])
      .orderBy('id', 'DESC')
      .get();
    if (ncPrevia) return { ya_creada: true, nota_credito_id: ncPrevia.id };

    const entregaConfirmada = base.estado === ESTADOS_VENTA.ENTREGADA
      || operacionStockRepo.query()
        .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
        .where('referencia_id', Number(base.id))
        .where('tipo', TIPOS_OPERACION_STOCK.ENTREGA)
        .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
        .count() > 0;
    const esFiscal = origen.caracter === CARACTERES_DOCUMENTO.FISCAL;
    const notaCreditoId = generarNotaCreditoDesdeVenta(Number(origen.id), {
      fecha: String(order?.date_last_updated || order?.date_created || '').slice(0, 10) || undefined,
      estado: esFiscal ? ESTADOS_VENTA.BORRADOR : ESTADOS_VENTA.CONFIRMADA,
      motivo_ajuste: entregaConfirmada ? MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA : MOTIVOS_AJUSTE.ERROR_FACTURACION,
      revierte_stock: entregaConfirmada,
      observaciones: `NC automática por cancelación de la orden de Mercado Libre #${order?.id || ''} sobre ${origen.numero || `#${origen.id}`}`,
    }, user);

    logMeliSync({
      direccion: 'inbound',
      entidad: 'nota_credito_automatica',
      referencia: String(order?.id || ''),
      estado: 'ok',
      mensaje: esFiscal
        ? `Nota de crédito automática creada en Borrador por cancelación de la orden: #${notaCreditoId}. Falta obtener el CAE.`
        : `Nota de crédito automática creada por cancelación de la orden: #${notaCreditoId}`,
      payload: { nota_credito_id: notaCreditoId, venta_origen_id: Number(origen.id), revierte_stock: entregaConfirmada ? 1 : 0 },
      tienda_id: cfg?.id || existente?.tienda_id || 0,
    });
    return { nota_credito_id: notaCreditoId, es_fiscal: esFiscal };
  } catch (err) {
    logMeliSync({
      direccion: 'inbound',
      entidad: 'nota_credito_automatica',
      referencia: String(order?.id || ''),
      estado: 'warning',
      mensaje: `No se pudo crear la nota de crédito automática por cancelación: ${err.message}`,
      tienda_id: cfg?.id || existente?.tienda_id || 0,
    });
    return { omitido: true, error: err.message };
  }
}

export function procesarOrdenMeli(order, { billingInfo = null, shipment = null, cfg = null } = {}, user = null, opts = {}) {
  const conf = cfg || getMeliConfig({ unmask: true });
  if (!order || !order.id) throw new Error('Orden de Mercado Libre inválida');

  return meliOrdenRepo.transaction(() => {
    const tiendaId = Number(conf?.id) || 0;
    const existingQ = meliOrdenRepo.query().where('meli_order_id', Number(order.id));
    if (Number(conf?.es_default)) existingQ.whereIn('tienda_id', [tiendaId, 0]);
    else existingQ.where('tienda_id', tiendaId);
    const existing = existingQ.get();
    const shipCost = Number(shipment?.shipping_option?.cost ?? order.shipping?.cost ?? 0) || 0;
    const corte = String(conf.fecha_corte_historico || '').trim().slice(0, 10);
    const orderDay = String(order.date_created || '').slice(0, 10);
    const esHistorico = !opts.forzarVentaHistorica && Boolean(corte && orderDay && orderDay < corte);
    const esMock = Boolean(Number(conf.modo_mock || 0) === 1);
    const ordenBase = {
      tienda_id: tiendaId,
      meli_order_id: Number(order.id),
      pack_id: order.pack_id ? Number(order.pack_id) : null,
      status: String(order.status || ''),
      date_created: String(order.date_created || ''),
      date_last_updated: String(order.date_last_updated || order.last_updated || ''),
      buyer_id: order.buyer?.id ? Number(order.buyer.id) : null,
      shipping_id: order.shipping?.id ? Number(order.shipping.id) : null,
      shipping_status: String(shipment?.status || order.shipping?.status || ''),
      shipping_cost: shipCost,
      total_amount: Number(order.total_amount || 0),
      currency_id: String(order.currency_id || 'ARS'),
      billing_info_json: billingInfoConContenido(billingInfo)
        ? JSON.stringify(billingInfo)
        : (jsonConContenido(existing?.billing_info_json) ? existing.billing_info_json : JSON.stringify(billingInfo || {})),
      shipping_json: JSON.stringify(shipment || order.shipping || {}),
      raw_json: JSON.stringify(order),
      es_historico: esHistorico ? 1 : 0,
      es_mock: esMock ? 1 : 0,
      last_sync_at: nowIso(),
    };

    let ordenMirrorId = existing?.id;
    if (existing) {
      meliOrdenRepo.update(existing.id, ordenBase, user);
    } else {
      ordenMirrorId = meliOrdenRepo.create({
        ...ordenBase,
        sync_estado: 'pendiente',
        sync_error: '',
      }, user);
    }

    if (esMock || esHistorico) {
      liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, ordenMirrorId, user);
      meliOrdenRepo.update(ordenMirrorId, { sync_estado: esMock ? 'mock' : 'historico', sync_error: '', reserva_operacion_id: null }, user);
      return {
        created: false,
        orden_id: ordenMirrorId,
        venta_id: existing?.venta_id || null,
        cobro_id: existing?.cobro_id || null,
        es_historico: esHistorico,
        es_mock: esMock,
      };
    }

    const status = String(order.status || '').toLowerCase();
    if (status === 'cancelled') {
      liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, ordenMirrorId, user);
      const ncAuto = crearNotaCreditoAutomaticaCancelacionMeli({ existente: existing, order, cfg: conf, user });
      meliOrdenRepo.update(ordenMirrorId, { sync_estado: 'pendiente', sync_error: '', reserva_operacion_id: null }, user);
      return {
        created: false,
        orden_id: ordenMirrorId,
        venta_id: existing?.venta_id || null,
        cobro_id: existing?.cobro_id || null,
        cancelled: true,
        nota_credito_id: ncAuto.nota_credito_id || null,
        nota_credito_error: ncAuto.error || null,
      };
    }

    // Reconciliar: si ya existe venta, actualizar estado/cobro cuando pasa a paid.
    if (existing?.venta_id) {
      let cobroId = existing.cobro_id || null;
      let avisoFallbackCuentaMeli = '';
      const isPaidNow = status === 'paid';
      const hasUnlinked = /requiere vincular producto/i.test(String(existing.venta_observaciones || ''));
      if (isPaidNow && !cobroId && Number(conf.auto_crear_cobros) && !hasUnlinked && Number(order.total_amount || 0) > 0) {
        let cuentaId = conf.cuenta_cobro_id || null;
        const usoFallbackCuenta = !cuentaId;
        if (!cuentaId) {
          cuentaId = cuentaTesoreriaRepo.query().where('tipo', TIPOS_CUENTA_TESORERIA.BANCO).get()?.id
            || cuentaTesoreriaRepo.query().where('tipo', TIPOS_CUENTA_TESORERIA.BILLETERA).get()?.id
            || cuentaTesoreriaRepo.query().get()?.id
            || null;
        }
        if (cuentaId) {
          const cuentaRow = cuentaTesoreriaRepo.findById(cuentaId);
          const mpRow = conf.metodo_pago_id ? metodoPagoRepo.findById(conf.metodo_pago_id) : null;
          let metodoNombre = mpRow?.nombre || '';
          if (!metodoNombre) {
            const tipoCta = String(cuentaRow?.tipo || '').toLowerCase();
            if (tipoCta === 'efectivo') metodoNombre = 'Efectivo';
            else if (tipoCta === 'cheque') metodoNombre = 'Cheque';
            else metodoNombre = 'Transferencia';
          }
          const fecha = String(order.date_created || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
          if (usoFallbackCuenta) {
            avisoFallbackCuentaMeli = `Cuenta usada por defecto (${cuentaRow.nombre || cuentaId}): falta configurar la cuenta de cobro en Mercado Libre.`;
          }
          cobroId = createCobro({
            fecha,
            contacto_id: existing.contacto_id || contactoRepo.query().where('meli_buyer_id', Number(order.buyer?.id || 0)).get()?.id || undefined,
            venta_id: existing.venta_id,
            cuenta_id: cuentaId,
            metodo_pago_id: conf.metodo_pago_id || undefined,
            metodo: metodoNombre,
            observaciones: avisoFallbackCuentaMeli,
            monto: Number(order.total_amount),
            moneda: String(order.currency_id || 'ARS').toUpperCase(),
            concepto: `Cobro Orden Mercado Libre #${order.id}`,
            estado: ESTADOS_COBRO.CONFIRMADO,
          }, user);
        }
      }
      // Veo si falta stock solo para marcar el flag de visibilidad en el
      // espejo: la venta de una orden pagada se confirma igual (ya ocurrió).
      const needReconciliar = new Map();
      for (const oi of (order.order_items || [])) {
        const p = resolveLocalProductoMeli({
          meliItemId: oi.item?.id,
          meliVariationId: Number(oi.item?.variation_id || 0),
          sku: oi.item?.seller_sku || oi.item?.seller_custom_field || '',
          tiendaId: conf?.id || 0,
        });
        if (p?.id) needReconciliar.set(p.id, (needReconciliar.get(p.id) || 0) + Number(oi.quantity || 1));
      }
      let sinStockNow = false;
      for (const [pid, qtyNeed] of needReconciliar) {
        if (calcularStockDisponibleProducto(pid, conf.ubicacion_stock_id) < qtyNeed) sinStockNow = true;
      }
      if (isPaidNow && Number(conf.auto_confirmar_ventas) && !hasUnlinked) {
        try {
          const v = ventaRepo.findById(existing.venta_id);
          if (v && v.estado === ESTADOS_VENTA.PRESUPUESTO) {
            // Por el servicio: la transición emite los efectos completos
            // (reserva de stock, asiento, abastecimiento) en vez de un flip directo.
            updateVenta(existing.venta_id, { estado: ESTADOS_VENTA.CONFIRMADA }, user);
          }
        } catch {}
      }
      // Completar los datos fiscales del contacto si esta pasada trajo el
      // documento y la primera importación no lo había traído.
      if (billingInfo) {
        try {
          const mappedCli = mapBillingInfoToContacto(order, billingInfo, shipment);
          const ventaActual = ventaRepo.findById(existing.venta_id);
          const contactoIdBackfill = ventaActual?.contacto_id
            || contactoRepo.query().where('meli_buyer_id', Number(order.buyer?.id || 0)).get()?.id;
          if (contactoIdBackfill && mappedCli.cuit) {
            const actual = contactoRepo.findById(Number(contactoIdBackfill));
            if (actual) {
              const patchBackfill = { tipo_documento: mappedCli.tipo_documento, cuit: mappedCli.cuit };
              if (order.buyer?.id) patchBackfill.meli_buyer_id = Number(order.buyer.id);
              const biTax = billingInfo?.buyer?.billing_info?.taxes?.taxpayer_type || billingInfo?.billing_info?.taxes?.taxpayer_type || null;
              if (biTax && (!actual.condicion_iva || actual.condicion_iva === 'Consumidor Final')) {
                patchBackfill.condicion_iva = mappedCli.condicion_iva;
              }
              if (!actual.direccion && mappedCli.direccion) patchBackfill.direccion = mappedCli.direccion;
              if (!actual.localidad && mappedCli.localidad) patchBackfill.localidad = mappedCli.localidad;
              if (!actual.provincia && mappedCli.provincia) patchBackfill.provincia = mappedCli.provincia;
              if (!actual.codigo_postal && mappedCli.codigo_postal) patchBackfill.codigo_postal = mappedCli.codigo_postal;
              if (!actual.telefono && mappedCli.telefono) patchBackfill.telefono = mappedCli.telefono;
              updateContacto(Number(contactoIdBackfill), patchBackfill, user);
            }
          }
        } catch (err) {
          log.warn('No se pudo completar el documento del contacto desde billing_info', { error: err.message });
        }
      }
      liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, ordenMirrorId, user);
      meliOrdenRepo.update(ordenMirrorId, { sync_estado: 'sincronizado', sync_error: avisoFallbackCuentaMeli, has_backorder: sinStockNow ? 1 : 0, cobro_id: cobroId || existing.cobro_id || null, reserva_operacion_id: null }, user);
      return { created: false, orden_id: ordenMirrorId, venta_id: existing.venta_id, cobro_id: cobroId || existing.cobro_id || null, reconciled: true };
    }

    // Dedup declarativa (§29): venta ya importada por clave externa aunque
    // el espejo haya quedado sin vínculo (restaurado, depurado).
    const ventaPreviaMeli = buscarVentaPorClaveExterna('mercadolibre', String(order.id));
    if (ventaPreviaMeli && ventaPreviaMeli.estado !== ESTADOS_VENTA.ANULADA) {
      liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, ordenMirrorId, user);
      meliOrdenRepo.update(ordenMirrorId, {
        venta_id: ventaPreviaMeli.id,
        contacto_id: ventaPreviaMeli.contacto_id,
        sync_estado: 'sincronizado',
        sync_error: 'Recuperada por clave externa: la venta ya estaba importada',
        reserva_operacion_id: null,
      }, user);
      return { created: false, orden_id: ordenMirrorId, venta_id: ventaPreviaMeli.id, cobro_id: existing?.cobro_id || null, reconciled: true, recuperada: true };
    }

    const mappedCli = mapBillingInfoToContacto(order, billingInfo, shipment);
    // Identidad única entre canales: id externo → CUIT normalizado → email
    // (antes Meli solo matcheaba por id y CUIT exacto, duplicando clientes
    // que ya existían por otro canal).
    let contacto = buscarContactoPorIdentidad({
      campoExterno: 'meli_buyer_id',
      idExterno: order.buyer?.id ? Number(order.buyer.id) : null,
      cuit: mappedCli.cuit,
      email: mappedCli.email,
    });
    if (contacto) {
      updateContacto(contacto.id, {
        ...mappedCli,
        meli_buyer_id: order.buyer?.id ? Number(order.buyer.id) : contacto.meli_buyer_id,
      });
      contacto = contactoRepo.findById(contacto.id);
    } else {
      const cliId = createContacto({
        ...mappedCli,
        es_cliente: 1,
        meli_buyer_id: order.buyer?.id ? Number(order.buyer.id) : null,
      });
      contacto = contactoRepo.findById(cliId);
    }

    const isFiscal = Boolean(conf.diario_venta_id);
    let hasUnlinkedProduct = false;
    const stockNeed = new Map();
    const lineas = [];
    for (const oi of (order.order_items || [])) {
      const qty = Number(oi.quantity || 1);
      const prod = resolveLocalProductoMeli({
        meliItemId: oi.item?.id,
        meliVariationId: Number(oi.item?.variation_id || 0),
        sku: oi.item?.seller_sku || oi.item?.seller_custom_field || '',
        tiendaId: conf?.id || 0,
      });
      if (!prod?.id) hasUnlinkedProduct = true;
      else stockNeed.set(prod.id, (stockNeed.get(prod.id) || 0) + qty);
      // Mercado Libre informa precios finales con IVA incluido. En ventas fiscales
      // desagregamos el neto para que neto + IVA coincida con total_amount y el cobro.
      const unitPrice = Number(oi.unit_price || 0);
      lineas.push({
        producto_id: prod?.id || null,
        tipo_linea: 'producto',
        descripcion: String(oi.item?.title || prod?.nombre || 'Ítem Mercado Libre'),
        cantidad: qty,
        udm: 'unidades',
        precio_unitario: isFiscal ? Number((unitPrice / 1.21).toFixed(4)) : unitPrice,
        alicuota_iva: isFiscal ? 21 : 0,
      });
    }

    if (shipCost > 0) {
      lineas.push({
        producto_id: null,
        tipo_linea: 'envio',
        descripcion: 'Envío Mercado Envíos',
        cantidad: 1,
        udm: 'unidades',
        precio_unitario: shipCost,
        alicuota_iva: 0,
      });
    }

    const fecha = String(order.date_created || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    const isPaid = String(order.status || '').toLowerCase() === 'paid';
    // Mercado Libre es la fuente de verdad: si la orden existe y está pagada,
    // la venta ya ocurrió y se crea Confirmada igual (con su reserva y el
    // abastecimiento que dispara). El faltante solo se marca (has_backorder)
    // para visibilidad; la prevención es outbound — publicar siempre el
    // disponible real (físico − reservado) para que no se venda sin stock.
    let sinStock = false;
    for (const [pid, qtyNeed] of stockNeed) {
      if (calcularStockDisponibleProducto(pid, conf.ubicacion_stock_id) < qtyNeed) sinStock = true;
    }
    const shouldAutoConfirm = isPaid && Number(conf.auto_confirmar_ventas) && !hasUnlinkedProduct;
    // Reserva al ingresar (§41): con la opción activa, la orden todavía no
    // pagada reserva el stock sin crear la venta; al acreditarse el pago la
    // venta asume la reserva (se libera acá al crearla) sin duplicar.
    if (Number(conf.reservar_al_ingresar) === 1 && !isPaid && !hasUnlinkedProduct && !opts.forzarVentaHistorica) {
      const reserva = crearReservaPedido({
        referencia_tipo: REFERENCIAS_TIPO.PEDIDO_MELI,
        referencia_id: ordenMirrorId,
        ubicacion_origen_id: conf.ubicacion_stock_id || null,
        contacto_id: contacto?.id || null,
        fecha,
        motivo: `Reserva orden Mercado Libre #${order.id}`,
        lineas: [...stockNeed.entries()].map(([producto_id, cantidad]) => ({ producto_id, cantidad, descripcion: String(order.order_items?.find((oi) => oi.item?.id)?.item?.title || '') })),
      }, user);
      meliOrdenRepo.update(ordenMirrorId, {
        has_backorder: sinStock ? 1 : 0,
        sync_estado: 'pendiente',
        sync_error: 'Stock reservado al ingresar: la venta se crea cuando se acredita el pago.',
        reserva_operacion_id: reserva?.id || null,
      }, user);
      return { created: false, orden_id: ordenMirrorId, venta_id: null, cobro_id: null, reservada: true, reserva_operacion_id: reserva?.id || null };
    }
    const ventaId = createVenta({
      contacto_id: contacto.id,
      fecha,
      caracter: isFiscal ? CARACTERES_DOCUMENTO.FISCAL : CARACTERES_DOCUMENTO.INTERNO,
      diario_id: conf.diario_venta_id || undefined,
      jurisdiccion_codigo: contacto.jurisdiccion_codigo || '',
      ubicacion_id: conf.ubicacion_stock_id || undefined,
      estado: shouldAutoConfirm ? ESTADOS_VENTA.CONFIRMADA : ESTADOS_VENTA.PRESUPUESTO,
      moneda: String(order.currency_id || 'ARS').toUpperCase(),
      external_source: 'mercadolibre',
      external_id: String(order.id),
      meli_order_id: Number(order.id),
      observaciones: hasUnlinkedProduct
        ? `Orden Mercado Libre #${order.id} [Requiere vincular producto]`
        : sinStock
          ? `Orden Mercado Libre #${order.id} [Sin stock suficiente]`
          : `Orden Mercado Libre #${order.id}`,
      validar_fiscal: false,
      lineas,
    }, user);

    let cobroId = null;
    let avisoFallbackCuentaMeli = '';
    if (isPaid && Number(conf.auto_crear_cobros) && !hasUnlinkedProduct && Number(order.total_amount || 0) > 0) {
      let cuentaId = conf.cuenta_cobro_id || null;
      const usoFallbackCuenta = !cuentaId;
      if (!cuentaId) {
        cuentaId = cuentaTesoreriaRepo.query().where('tipo', TIPOS_CUENTA_TESORERIA.BANCO).get()?.id
          || cuentaTesoreriaRepo.query().where('tipo', TIPOS_CUENTA_TESORERIA.BILLETERA).get()?.id
          || cuentaTesoreriaRepo.query().get()?.id
          || null;
      }
      if (cuentaId) {
        const cuentaRow = cuentaTesoreriaRepo.findById(cuentaId);
        const mpRow = conf.metodo_pago_id ? metodoPagoRepo.findById(conf.metodo_pago_id) : null;
        let metodoNombre = mpRow?.nombre || '';
        if (!metodoNombre) {
          const tipoCta = String(cuentaRow?.tipo || '').toLowerCase();
          if (tipoCta === 'efectivo') metodoNombre = 'Efectivo';
          else if (tipoCta === 'cheque') metodoNombre = 'Cheque';
          else metodoNombre = 'Transferencia';
        }
        if (usoFallbackCuenta) {
          avisoFallbackCuentaMeli = `Cuenta usada por defecto (${cuentaRow.nombre || cuentaId}): falta configurar la cuenta de cobro en Mercado Libre.`;
        }
        cobroId = createCobro({
          fecha,
          contacto_id: contacto.id,
          venta_id: ventaId,
          cuenta_id: cuentaId,
          metodo_pago_id: conf.metodo_pago_id || undefined,
          metodo: metodoNombre,
          observaciones: avisoFallbackCuentaMeli,
          monto: Number(order.total_amount),
          moneda: String(order.currency_id || 'ARS').toUpperCase(),
          concepto: `Cobro Orden Mercado Libre #${order.id}`,
          estado: ESTADOS_COBRO.CONFIRMADO,
        }, user);
      }
    }

    liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, ordenMirrorId, user);
    meliOrdenRepo.update(ordenMirrorId, {
      venta_id: ventaId,
      cobro_id: cobroId,
      has_backorder: sinStock ? 1 : 0,
      sync_estado: 'sincronizado',
      sync_error: avisoFallbackCuentaMeli,
      reserva_operacion_id: null,
    }, user);

    return { created: true, orden_id: ordenMirrorId, venta_id: ventaId, cobro_id: cobroId };
  });
}

/** Reprocesa las órdenes espejo con sync_estado='error' (equivalente Woo). */
export async function reprocesarOrdenesErrorMeli(user = null, { tienda_id = null } = {}) {
  const q = meliOrdenRepo.query().where('sync_estado', 'error');
  if (tienda_id) q.where('tienda_id', Number(tienda_id));
  const errRows = q.all();
  let fixed = 0;
  for (const row of errRows) {
    try {
      await crearVentaDesdeOrdenMeli(row.id, user);
      fixed++;
    } catch (err) {
      meliOrdenRepo.update(row.id, { sync_error: err.message }, user);
    }
  }
  return { retried: errRows.length, fixed };
}

/** Crea (o reconcilia) la venta de una orden puntual desde su espejo guardado. */
export async function crearVentaDesdeOrdenMeli(ordenMirrorId, user = null, opts = {}) {
  const mirror = meliOrdenRepo.findById(Number(ordenMirrorId));
  if (!mirror) throw new Error('Orden de Mercado Libre no encontrada.');
  const cfg = getMeliConfig({ unmask: true, tienda_id: mirror.tienda_id || null });
  if (!cfg?.access_token) throw new Error('Configurá la conexión con Mercado Libre antes de crear la venta.');
  const ord = await meliFetch(`/orders/${mirror.meli_order_id}`, { cfg });
  const billingInfo = await obtenerBillingInfoMeli(ord, cfg);
  let shipment = null;
  if (ord.shipping?.id) {
    try {
      shipment = await meliFetch(`/shipments/${ord.shipping.id}`, { cfg });
    } catch { /* shipment opcional */ }
  }
  return procesarOrdenMeli(ord, { billingInfo, shipment, cfg }, user, opts);
}

/** «Marcar no facturado» (§41): desvincula la venta anulada del espejo para poder re-facturarlo. */
export function desvincularVentaOrdenMeli(ordenMirrorId, user = null) {
  const mirror = meliOrdenRepo.findById(Number(ordenMirrorId));
  if (!mirror) throw new Error('Orden de Mercado Libre no encontrada.');
  if (!mirror.venta_id) throw new Error('La orden no tiene una venta vinculada.');
  const venta = ventaRepo.findById(Number(mirror.venta_id));
  if (venta && venta.estado !== ESTADOS_VENTA.ANULADA) {
    throw new Error('Solo se puede desvincular una venta anulada. Anulá la venta primero.');
  }
  meliOrdenRepo.update(mirror.id, {
    venta_id: null,
    cobro_id: null,
    sync_estado: 'pendiente',
    sync_error: 'Venta desvinculada: la orden quedó marcada no facturada y se puede re-facturar.',
  }, user);
  return { desvinculado: true, orden_id: mirror.id };
}

/** Libera manualmente la reserva al ingresar (§41). Idempotente. */
export function liberarReservaOrdenMeli(ordenMirrorId, user = null) {
  const mirror = meliOrdenRepo.findById(Number(ordenMirrorId));
  if (!mirror) throw new Error('Orden de Mercado Libre no encontrada.');
  const liberadas = liberarReservaPedido(REFERENCIAS_TIPO.PEDIDO_MELI, mirror.id, user);
  if (mirror.reserva_operacion_id) {
    meliOrdenRepo.update(mirror.id, { reserva_operacion_id: null }, user);
  }
  return { liberadas, orden_id: mirror.id };
}

/**
 * Bulk de órdenes históricas (§21-premerge): crea las ventas de los espejos
 * sin venta_id (saltea canceladas y mocks), forzando el corte histórico.
 * Cada orden se busca en vivo en Mercado Libre; los errores van por ítem.
 */
export async function crearVentasHistoricasMeli({ tienda_id = null, preview = false } = {}, user = null) {
  const mirrors = meliOrdenRepo.query().orderBy('id', 'ASC').limit(10000).all()
    .filter((m) => !m.venta_id && (!tienda_id || Number(m.tienda_id) === Number(tienda_id)));
  const reporte = { total_sin_venta: mirrors.length, elegibles: 0, creadas: 0, omitidas: [], errores: [] };
  for (const m of mirrors) {
    const numero = m.meli_order_id || `#${m.id}`;
    if (Number(m.es_mock) === 1 || m.sync_estado === 'mock') {
      reporte.omitidas.push({ orden_id: m.id, numero, motivo: 'Orden mock (no genera venta)' });
      continue;
    }
    const status = String(m.status || '').toLowerCase();
    if (status === 'cancelled') {
      reporte.omitidas.push({ orden_id: m.id, numero, motivo: 'Orden cancelada en Mercado Libre' });
      continue;
    }
    reporte.elegibles += 1;
    if (preview) continue;
    try {
      const r = await crearVentaDesdeOrdenMeli(m.id, user, { forzarVentaHistorica: true });
      if (r?.venta_id) reporte.creadas += 1;
      else reporte.omitidas.push({ orden_id: m.id, numero, motivo: 'No se creó la venta (revisá el detalle de la orden)' });
    } catch (err) {
      reporte.errores.push({ orden_id: m.id, numero, error: String(err?.message || err) });
    }
  }
  return reporte;
}

// --- Factura fiscal en Mercado Libre (emisión propia) ---
// MeLi admite un único PDF fiscal por pack (hasta 1 MB): la factura subida
// queda visible al comprador en el detalle de la compra. Una nota de crédito
// fiscal reemplaza a la factura subida (DELETE + POST), porque no pueden
// convivir dos PDF. Solo suben comprobantes fiscales ya generados: carácter
// fiscal, clase factura o nota de crédito, confirmados y con CAE.
export const FISCAL_MELI_MAX_BYTES = 1024 * 1024;

export function validarComprobanteFiscalSubible(venta) {
  if (!venta) throw new Error('Venta no encontrada.');
  if (venta.caracter !== CARACTERES_DOCUMENTO.FISCAL) {
    throw new Error('Solo se suben a Mercado Libre comprobantes fiscales. Esta venta es interna.');
  }
  const clase = venta.clase_documento || CLASES_DOCUMENTO.FACTURA;
  if (![CLASES_DOCUMENTO.FACTURA, CLASES_DOCUMENTO.NOTA_CREDITO].includes(clase)) {
    throw new Error('Solo se suben facturas y notas de crédito fiscales a Mercado Libre.');
  }
  if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(venta.estado)) {
    throw new Error('El comprobante debe estar confirmado para subirse a Mercado Libre.');
  }
  if (!String(venta.cae || '').trim()) {
    throw new Error('El comprobante todavía no tiene CAE: primero generá la factura fiscal.');
  }
  return true;
}

/**
 * Resuelve la orden espejo de Mercado Libre de una venta siguiendo la cadena
 * de vínculos: la venta misma, su factura fiscal solo documental
 * (ticket_origen_id) y la nota de crédito (comprobante_origen_id).
 */
export function resolverOrdenMeliDesdeVenta(ventaOrId) {
  let venta = (ventaOrId && typeof ventaOrId === 'object') ? ventaOrId : ventaRepo.findById(Number(ventaOrId));
  const vistos = new Set();
  for (let i = 0; venta && i < 6; i++) {
    if (vistos.has(Number(venta.id))) break;
    vistos.add(Number(venta.id));
    const porVenta = meliOrdenRepo.query().where('venta_id', Number(venta.id)).get();
    if (porVenta) return { orden: porVenta, ventaBase: venta };
    if (venta.meli_order_id) {
      const porOrden = meliOrdenRepo.query().where('meli_order_id', Number(venta.meli_order_id)).get();
      if (porOrden) return { orden: porOrden, ventaBase: venta };
    }
    const siguienteId = venta.ticket_origen_id || venta.comprobante_origen_id || null;
    if (!siguienteId) break;
    venta = ventaRepo.findById(Number(siguienteId));
  }
  return null;
}

async function pdfVentaMeliDefault(ventaId) {
  const { defaultPortalService } = await import('../../base/services/portalService.js');
  return defaultPortalService.generarPdfDocumento('venta', Number(ventaId));
}

export async function subirComprobanteFiscalMeli(ventaId, user = null, deps = {}) {
  const venta = ventaRepo.findById(Number(ventaId));
  validarComprobanteFiscalSubible(venta);
  const resuelto = resolverOrdenMeliDesdeVenta(venta);
  if (!resuelto) throw new Error('Esta venta no está vinculada a una orden de Mercado Libre.');
  const { orden } = resuelto;
  const cfg = getMeliConfig({ unmask: true, tienda_id: orden.tienda_id || null }) || getMeliConfig({ unmask: true });
  if (!cfg?.access_token) throw new Error('Configurá la conexión con Mercado Libre antes de subir la factura.');
  const packId = orden.pack_id || orden.meli_order_id;
  if (!packId) throw new Error('La orden de Mercado Libre no tiene pack_id ni order_id para adjuntar la factura.');

  const documentoPrevio = String(orden.factura_meli_documento_id || '');
  if (documentoPrevio && Number(orden.factura_meli_venta_id) === Number(venta.id)) {
    return { ya_subido: true, documento_id: documentoPrevio, orden_id: orden.id, pack_id: packId, venta_id: venta.id };
  }

  const esNotaCredito = (venta.clase_documento || CLASES_DOCUMENTO.FACTURA) === CLASES_DOCUMENTO.NOTA_CREDITO;
  let reemplazaFactura = false;
  if (documentoPrevio && !esNotaCredito) {
    throw new Error('Esta orden ya tiene un comprobante fiscal subido en Mercado Libre. Para corregirlo, bajalo primero o subí una nota de crédito fiscal.');
  }

  const pdfFn = deps.pdfFn || pdfVentaMeliDefault;
  const generado = await pdfFn(venta.id);
  const buffer = Buffer.isBuffer(generado?.buffer) ? generado.buffer : Buffer.from(generado?.buffer || []);
  if (!buffer.length) throw new Error('No se pudo generar el PDF del comprobante.');
  if (buffer.length > FISCAL_MELI_MAX_BYTES) {
    throw new Error(`El PDF del comprobante supera el máximo de 1 MB que acepta Mercado Libre (${(buffer.length / 1024).toFixed(0)} KB).`);
  }

  const fetchMeli = deps.fetchFn || meliFetch;
  if (esNotaCredito && documentoPrevio) {
    await fetchMeli(`/packs/${packId}/fiscal_documents`, { method: 'DELETE', cfg });
    meliOrdenRepo.update(orden.id, { factura_meli_documento_id: '', factura_meli_venta_id: null, factura_meli_subida_at: '' }, user);
    reemplazaFactura = true;
  }

  const form = new FormData();
  form.append('fiscal_document', new Blob([buffer], { type: 'application/pdf' }), generado?.filename || `Venta_${venta.numero || venta.id}.pdf`);
  const data = await fetchMeli(`/packs/${packId}/fiscal_documents`, { method: 'POST', body: form, cfg });
  const documentoId = String(data?.ids?.[0] || data?.id || '');
  if (!documentoId) throw new Error('Mercado Libre no devolvió el id del documento fiscal subido.');

  meliOrdenRepo.update(orden.id, {
    factura_meli_documento_id: documentoId,
    factura_meli_venta_id: Number(venta.id),
    factura_meli_subida_at: nowIso(),
  }, user);
  logMeliSync({
    direccion: 'outbound',
    entidad: 'factura_fiscal',
    referencia: String(venta.numero || venta.id),
    mensaje: `${esNotaCredito ? 'Nota de crédito' : 'Factura'} fiscal subida a Mercado Libre${reemplazaFactura ? ' (reemplaza a la factura anterior)' : ''}: documento ${documentoId}`,
    payload: { orden_id: orden.meli_order_id, pack_id: packId, venta_id: venta.id },
    tienda_id: orden.tienda_id || 0,
  });
  return { subido: true, documento_id: documentoId, orden_id: orden.id, pack_id: packId, venta_id: venta.id, reemplazada: reemplazaFactura };
}

export async function borrarComprobanteFiscalMeli(ventaId, user = null, deps = {}) {
  const venta = ventaRepo.findById(Number(ventaId));
  if (!venta) throw new Error('Venta no encontrada.');
  const resuelto = resolverOrdenMeliDesdeVenta(venta);
  if (!resuelto) throw new Error('Esta venta no está vinculada a una orden de Mercado Libre.');
  const { orden } = resuelto;
  if (!orden.factura_meli_documento_id) throw new Error('Esta orden no tiene ningún comprobante fiscal subido en Mercado Libre.');
  const cfg = getMeliConfig({ unmask: true, tienda_id: orden.tienda_id || null }) || getMeliConfig({ unmask: true });
  if (!cfg?.access_token) throw new Error('Configurá la conexión con Mercado Libre antes de bajar la factura.');
  const packId = orden.pack_id || orden.meli_order_id;
  const fetchMeli = deps.fetchFn || meliFetch;
  await fetchMeli(`/packs/${packId}/fiscal_documents`, { method: 'DELETE', cfg });
  meliOrdenRepo.update(orden.id, { factura_meli_documento_id: '', factura_meli_venta_id: null, factura_meli_subida_at: '' }, user);
  logMeliSync({
    direccion: 'outbound',
    entidad: 'factura_fiscal',
    referencia: String(venta.numero || venta.id),
    mensaje: `Comprobante fiscal bajado de Mercado Libre (orden ${orden.meli_order_id})`,
    payload: { orden_id: orden.meli_order_id, pack_id: packId },
    tienda_id: orden.tienda_id || 0,
  });
  return { bajado: true, orden_id: orden.id, pack_id: packId };
}

export async function subirComprobanteFiscalDesdeOrden(ordenMirrorId, user = null, deps = {}) {
  const orden = meliOrdenRepo.findById(Number(ordenMirrorId));
  if (!orden) throw new Error('Orden de Mercado Libre no encontrada.');
  const base = orden.venta_id ? ventaRepo.findById(Number(orden.venta_id)) : null;
  if (!base) throw new Error('La orden todavía no tiene una venta generada en el ERP.');
  let fiscalVenta = base.facturado_por_id
    ? ventaRepo.findById(Number(base.facturado_por_id))
    : (base.caracter === CARACTERES_DOCUMENTO.FISCAL ? base : null);
  if (!fiscalVenta && base.caracter !== CARACTERES_DOCUMENTO.FISCAL) {
    fiscalVenta = ventaRepo.query()
      .where('ticket_origen_id', Number(base.id))
      .where('caracter', CARACTERES_DOCUMENTO.FISCAL)
      .where('solo_documental', 1)
      .get() || null;
  }
  let candidato = fiscalVenta;
  if (fiscalVenta) {
    const notas = ventaRepo.query()
      .where('comprobante_origen_id', Number(fiscalVenta.id))
      .where('clase_documento', CLASES_DOCUMENTO.NOTA_CREDITO)
      .where('caracter', CARACTERES_DOCUMENTO.FISCAL)
      .all()
      .filter(nc => String(nc.cae || '').trim())
      .sort((a, b) => Number(b.id) - Number(a.id));
    if (notas.length) candidato = notas[0];
  }
  if (!candidato) {
    validarComprobanteFiscalSubible(base);
    throw new Error('La orden todavía no tiene una factura fiscal generada.');
  }
  return subirComprobanteFiscalMeli(candidato.id, user, deps);
}

export async function borrarComprobanteFiscalDesdeOrden(ordenMirrorId, user = null, deps = {}) {
  const orden = meliOrdenRepo.findById(Number(ordenMirrorId));
  if (!orden) throw new Error('Orden de Mercado Libre no encontrada.');
  const ventaId = orden.factura_meli_venta_id || orden.venta_id;
  if (!ventaId) throw new Error('La orden no tiene comprobante fiscal subido.');
  return borrarComprobanteFiscalMeli(Number(ventaId), user, deps);
}

/**
 * Subida automática post-CAE: solo si la tienda tiene la opción activa.
 * Nunca lanza: el CAE ya fue emitido, un fallo de subida queda registrado.
 */
export async function subirComprobanteFiscalMeliSiAuto(ventaId, user = null, deps = {}) {
  try {
    const resuelto = resolverOrdenMeliDesdeVenta(Number(ventaId));
    if (!resuelto) return { omitido: true };
    const cfg = getMeliConfig({ unmask: true, tienda_id: resuelto.orden.tienda_id || null });
    if (Number(cfg?.auto_subir_factura_fiscal || 0) !== 1) return { omitido: true };
    return await subirComprobanteFiscalMeli(Number(ventaId), user, deps);
  } catch (err) {
    logMeliSync({
      direccion: 'outbound',
      entidad: 'factura_fiscal',
      referencia: String(ventaId),
      estado: 'error',
      mensaje: `No se pudo subir el comprobante fiscal a Mercado Libre: ${err.message}`,
      tienda_id: 0,
    });
    return { error: err.message };
  }
}

export function estadoFacturaFiscalMeli(ventaId) {
  const venta = ventaRepo.findById(Number(ventaId));
  try {
    validarComprobanteFiscalSubible(venta);
  } catch (err) {
    return { elegible: false, motivo: err.message, venta_id: Number(ventaId) };
  }
  const resuelto = resolverOrdenMeliDesdeVenta(venta);
  if (!resuelto) {
    return { elegible: false, motivo: 'Esta venta no viene de una orden de Mercado Libre.', venta_id: Number(ventaId) };
  }
  const { orden } = resuelto;
  return {
    elegible: true,
    motivo: null,
    venta_id: Number(ventaId),
    orden_id: orden.id,
    pack_id: orden.pack_id || orden.meli_order_id,
    meli_order_id: orden.meli_order_id,
    documento_id: String(orden.factura_meli_documento_id || ''),
    venta_id_subida: orden.factura_meli_venta_id ? Number(orden.factura_meli_venta_id) : null,
    subida_at: String(orden.factura_meli_subida_at || ''),
    ya_subido: Boolean(orden.factura_meli_documento_id) && Number(orden.factura_meli_venta_id) === Number(ventaId),
  };
}

export function validarFirmaWebhookMeli(secreto, resourceId, requestId, ts, firmaV1) {
  const sec = String(secreto || '');
  const v1 = String(firmaV1 || '').trim().toLowerCase();
  if (!sec || !resourceId || !ts || !v1) return false;
  const manifiesto = `id:${resourceId};request-id:${requestId || ''};ts:${ts};`;
  const esperado = crypto.createHmac('sha256', sec).update(manifiesto).digest('hex');
  const bufA = Buffer.from(esperado, 'utf8');
  const bufB = Buffer.from(v1, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function tiendasMeliConSecretoWebhook() {
  return meliConfigRepo.query().where('activo', 1).all()
    .map((row) => ({ id: row.id, empresa_id: row.empresa_id || 1, seller_id: row.seller_id || null, secreto: row.client_secret ? decryptSecret(String(row.client_secret)) : '' }))
    .filter((c) => c.secreto);
}

export async function procesarNotificacionOrdenMeli(orderId, tienda_id = null, user = null) {
  const cfg = getMeliConfig({ unmask: true, tienda_id });
  if (!cfg?.id) throw new Error('Tienda Mercado Libre no encontrada');
  const ord = await meliFetch(`/orders/${encodeURIComponent(String(orderId))}`, { cfg });
  const ordCompleta = await obtenerOrdenCompletaMeli(ord, cfg);
  const billingInfo = await obtenerBillingInfoMeli(ordCompleta, cfg);
  let shipment = null;
  if (ordCompleta.shipping?.id) {
    try { shipment = await meliFetch(`/shipments/${ordCompleta.shipping.id}`, { cfg }); } catch { /* shipment opcional */ }
  }
  const res = procesarOrdenMeli(ordCompleta, { billingInfo, shipment, cfg }, user);
  return { order_id: String(orderId), created: Boolean(res?.created) };
}

export async function importarOrdenesMeli({ date_from = '', offset = 0, limit = 50, tienda_id = null } = {}, user = null) {
  const cfg = getMeliConfig({ unmask: true, tienda_id });
  if (!cfg) throw new Error('Tienda Mercado Libre no encontrada');
  const sellerId = cfg.seller_id;
  if (!sellerId) throw new Error('Falta seller_id en la configuración de Mercado Libre.');

  // Con filtro incremental paginamos por última actualización ascendente:
  // el cursor es maxUpdated y el filtro usa el mismo campo, así una orden
  // creada antes del checkpoint pero pagada/actualizada después no se pierde.
  const query = { seller: sellerId, sort: date_from ? 'date_asc' : 'date_desc', offset, limit };
  if (date_from) query['order.date_last_updated.from'] = date_from;

  const searchRes = await meliFetch('/orders/search', { cfg, query });
  const resultsCrudos = Array.isArray(searchRes?.results) ? searchRes.results : [];
  // Igual que en WooCommerce: procesar cronológicamente ascendente para que
  // la numeración correlativa de las ventas siga la fecha de la orden y no
  // la traiga invertida cuando el buscador responde date_desc.
  const results = [...resultsCrudos].sort((a, b) => {
    const fa = String(a.date_created || '');
    const fb = String(b.date_created || '');
    return fa.localeCompare(fb) || (Number(a.id || 0) - Number(b.id || 0));
  });
  let created = 0;
  let errors = 0;
  let maxCreated = '';
  let maxUpdated = '';

  for (const ord of results) {
    const createdRaw = String(ord.date_created || '');
    const updatedRaw = String(ord.date_last_updated || createdRaw);
    if (toEpoch(createdRaw) > toEpoch(maxCreated)) maxCreated = createdRaw;
    if (toEpoch(updatedRaw) > toEpoch(maxUpdated)) maxUpdated = updatedRaw;

    const ordCompleta = await obtenerOrdenCompletaMeli(ord, cfg);
    const billingInfo = await obtenerBillingInfoMeli(ordCompleta, cfg);

    let shipment = null;
    if (ordCompleta.shipping?.id) {
      try {
        shipment = await meliFetch(`/shipments/${ordCompleta.shipping.id}`, { cfg });
      } catch { /* shipment opcional */ }
    }

    try {
      const res = procesarOrdenMeli(ordCompleta, { billingInfo, shipment, cfg }, user);
      if (res.created) created++;
    } catch (err) {
      errors++;
      logMeliSync({
        direccion: 'inbound',
        entidad: 'ordenes',
        referencia: String(ord.id),
        estado: 'error',
        mensaje: err.message,
        tienda_id: cfg?.id || 0,
      });
    }
  }

  return { count: results.length, created, errors, maxCreated, maxUpdated };
}

function resolvePrecioMeli(productoId, cfg) {
  const prod = productoRepo.findById(Number(productoId));
  if (!prod) return 0;
  if (cfg?.lista_precio_id) {
    const lpi = listaPrecioItemRepo.query()
      .where('lista_precio_id', Number(cfg.lista_precio_id))
      .where('producto_id', prod.id)
      .get();
    if (lpi && Number(lpi.precio_fijo) > 0) return Number(lpi.precio_fijo);
  }
  return Number(prod.precio || 0);
}

export async function syncStockPreciosMeli(productoIds = null, { syncStock = true, syncPrice = true, tienda_id = null } = {}, user = null) {
  const cfg = getMeliConfig({ unmask: true, tienda_id });
  if (!cfg?.activo) return { synced: 0, errors: 0 };

  const qb = meliPubRepo.query();
  if (cfg?.id) {
    if (Number(cfg.es_default)) qb.whereIn('tienda_id', [cfg.id, 0]);
    else qb.where('tienda_id', cfg.id);
  }
  if (Array.isArray(productoIds) && productoIds.length > 0) {
    qb.whereIn('producto_id', productoIds.map(Number));
  }
  const pubs = qb.all().filter(m => m.producto_id);
  if (!pubs.length) return { synced: 0, errors: 0 };

  const byItem = new Map();
  for (const p of pubs) {
    if (!byItem.has(p.meli_item_id)) byItem.set(p.meli_item_id, []);
    byItem.get(p.meli_item_id).push(p);
  }

  let synced = 0;
  let errors = 0;
  for (const [itemId, list] of byItem.entries()) {
    try {
      const hasVar = list.some(m => Number(m.meli_variation_id) > 0);
      let body;
      if (hasVar) {
        body = {
          variations: list.map(m => {
            const v = { id: Number(m.meli_variation_id) };
            if (syncStock) v.available_quantity = Math.max(0, Math.floor(calcularStockDisponibleProducto(m.producto_id, cfg.ubicacion_stock_id)));
            if (syncPrice) v.price = resolvePrecioMeli(m.producto_id, cfg);
            return v;
          }),
        };
      } else {
        const m = list[0];
        body = {};
        if (syncStock) body.available_quantity = Math.max(0, Math.floor(calcularStockDisponibleProducto(m.producto_id, cfg.ubicacion_stock_id)));
        if (syncPrice) body.price = resolvePrecioMeli(m.producto_id, cfg);
      }

      await meliFetch(`/items/${itemId}`, { cfg, method: 'PUT', body });
      for (const m of list) {
        meliPubRepo.update(m.id, {
          ...(syncStock ? { available_quantity: Math.max(0, Math.floor(calcularStockDisponibleProducto(m.producto_id, cfg.ubicacion_stock_id))) } : {}),
          ...(syncPrice ? { precio: resolvePrecioMeli(m.producto_id, cfg) } : {}),
          last_sync_at: nowIso(),
        }, user);
        synced++;
      }
    } catch (err) {
      errors++;
      logMeliSync({
        direccion: 'outbound',
        entidad: syncStock ? 'stock' : 'precios',
        referencia: itemId,
        estado: 'error',
        mensaje: err.message,
        tienda_id: cfg?.id || 0,
      });
    }
  }
  return { synced, errors };
}

const pendingStockSyncTimers = new Map();
const pendingStockSyncIds = new Map();

export async function syncStockMeliPostCommit(productoIds = [], { immediate = false } = {}) {
  const cleanIds = [...new Set((productoIds || []).map(Number).filter(Boolean))];
  if (cleanIds.length === 0) return;

  const execSync = async (ids) => {
    const tiendas = meliConfigRepo.query().where('activo', 1).where('sync_stock_auto', 1).all();
    for (const t of tiendas) {
      try {
        await syncStockPreciosMeli(ids, { syncStock: true, syncPrice: false, tienda_id: t.id });
      } catch (err) {
        log.warn('Error en syncStockMeliPostCommit', { tienda_id: t.id, error: err.message });
      }
    }
  };

  if (immediate) {
    await execSync(cleanIds);
    return;
  }

  // Debounce por bucket DB/empresa (mismo patrón que Woo): las ventas en
  // ráfaga agrupan sus productos en una sola tanda de llamadas a la API.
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

export async function sincronizarTodoMeli({ tienda_id = null } = {}, user = null) {
  const cfg = getMeliConfig({ tienda_id });
  const tid = cfg?.id || undefined;
  const resumen = {};
  const paso = async (nombre, fn) => {
    try { resumen[nombre] = await fn(); }
    catch (err) { resumen[nombre] = { error: err.message }; }
  };
  await paso('publicaciones', () => importarPublicacionesMeli({ tienda_id: tid }, user));
  await paso('ordenes', () => runMeliPollingCycleForCurrentDb({ force: true }));
  await paso('reproceso', () => reprocesarOrdenesErrorMeli(user, { tienda_id: tid }));
  await paso('stockPrecios', () => syncStockPreciosMeli(null, { tienda_id: tid }, user));
  const errores = Object.entries(resumen).filter(([, v]) => v && v.error).map(([k]) => k);
  logMeliSync({
    direccion: 'inbound',
    entidad: 'sync-todo',
    estado: errores.length ? 'error' : 'ok',
    mensaje: errores.length
      ? `Sincronización completa con errores en: ${errores.join(', ')}`
      : 'Sincronización completa (publicaciones, órdenes, reproceso y stock/precios)',
    tienda_id: tid || 0,
  });
  return resumen;
}

export async function runMeliPollingCycleForCurrentDb({ force = false } = {}) {
  const dbName = getCurrentDbName() || 'default';
  const empresaId = getActiveEmpresaId() || 1;
  const tiendas = meliConfigRepo.query().where('activo', 1).where('polling_activo', 1).all();
  if (tiendas.length === 0) return { skipped: true, reason: 'inactive' };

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
      const cfg = getMeliConfig({ unmask: true, tienda_id: t.id });
      if (!cfg || !Number(cfg.activo) || !Number(cfg.polling_activo) || !cfg.seller_id) {
        results.push({ tienda_id: t.id, skipped: true, reason: 'inactive' });
        continue;
      }
      const intervalMs = Math.max(1, Number(cfg.polling_intervalo_min) || 5) * 60 * 1000;
      const prevRun = lastPolledAt.get(lockKey) || 0;
      if (!force && prevRun > 0 && (Date.now() - prevRun) < intervalMs) {
        results.push({ tienda_id: t.id, skipped: true, reason: 'interval' });
        continue;
      }

      let dateFrom = '';
      if (cfg.ultimo_sync_ordenes_at) {
        const dt = new Date(cfg.ultimo_sync_ordenes_at);
        if (!Number.isNaN(dt.getTime())) {
          dateFrom = new Date(dt.getTime() - 5 * 60 * 1000).toISOString();
        }
      }

      let offset = 0;
      let storeCount = 0;
      let storeCreated = 0;
      let storeErrors = 0;
      let maxUpdated = cfg.ultimo_sync_ordenes_at || '';

      while (true) {
        const res = await importarOrdenesMeli({ date_from: dateFrom, offset, limit: 50, tienda_id: t.id });
        storeCount += res.count;
        storeCreated += res.created;
        storeErrors += res.errors;
        if (toEpoch(res.maxUpdated) > toEpoch(maxUpdated)) maxUpdated = res.maxUpdated;
        if (res.count < 50) break;
        offset += 50;
      }

      try {
        const rep = await reprocesarOrdenesErrorMeli(null, { tienda_id: t.id });
        storeCreated += rep.fixed;
      } catch { /* el reproceso no debe tumbar el ciclo */ }

      const checkpoint = maxUpdated || new Date().toISOString();
      meliConfigRepo.update(t.id, { ultimo_sync_ordenes_at: checkpoint });
      lastPolledAt.set(lockKey, Date.now());

      totalCount += storeCount;
      totalCreated += storeCreated;
      totalErrors += storeErrors;
      results.push({ tienda_id: t.id, count: storeCount, created: storeCreated, errors: storeErrors, checkpoint });
    } catch (err) {
      log.error('Error en polling Mercado Libre', err, { db: dbName, empresa_id: empresaId, tienda_id: t.id });
      logMeliSync({ direccion: 'polling', entidad: 'ordenes', referencia: `tienda:${t.id}`, estado: 'error', mensaje: err.message, tienda_id: t.id });
      results.push({ tienda_id: t.id, error: err.message });
    } finally {
      pollingLocks.set(lockKey, false);
    }
  }

  logMeliSync({
    direccion: 'polling',
    entidad: 'ordenes',
    estado: totalErrors > 0 ? 'warning' : 'ok',
    mensaje: `Polling MeLi completado (${tiendas.length} tiendas): ${totalCount} órdenes leídas, ${totalCreated} ventas nuevas`,
  });
  return { count: totalCount, created: totalCreated, errors: totalErrors, tiendas: results };
}

export async function runMeliPollingAcrossDatabases({ force = false } = {}) {
  const dbs = listDatabases();
  for (const dbInfo of dbs) {
    try {
      await runWithDatabase(dbInfo.name, async () => {
        const empresas = empresaRepo.query().where('activa', 1).all();
        const targets = empresas.length > 0 ? empresas : [{ id: 1 }];
        for (const emp of targets) {
          try {
            await runWithEmpresa(emp.id, () => runMeliPollingCycleForCurrentDb({ force }));
          } catch (empErr) {
            log.warn('Error ejecutando polling MeLi en empresa', { db: dbInfo.name, empresa_id: emp.id, error: empErr.message });
          }
        }
      });
    } catch (err) {
      log.warn('Error ejecutando polling MeLi en base', { db: dbInfo.name, error: err.message });
    }
  }
}

let meliPollingTimer = null;
// Deprecado: el polling corre como cola `meli_polling` en dispatchWorkerService (§4.1).
export function startMeliPollingWorker() {
  return null;
}

export function getMeliAnalytics({ desde = '', hasta = '', tienda_id = null, agrupacion = 'dia', dias = null } = {}) {
  const agr = normalizarAgrupacion(agrupacion);
  const q = meliOrdenRepo.query('mo');
  if (tienda_id) q.where('mo.tienda_id', Number(tienda_id));
  const todas = q.all();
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

  const parse = (s, fb) => { try { return JSON.parse(s || ''); } catch { return fb; } };
  const skipFact = new Set(['cancelled']);
  let facturacionTotal = 0;
  let comisionesTotal = 0;
  let enviosTotal = 0;
  let ordenesPagas = 0;
  let cobradosCount = 0;
  let sinCobroCount = 0;
  let sinVentaCount = 0;
  let sinVincularCount = 0;
  let sinStockCount = 0;
  let errorCount = 0;

  const porEstado = new Map();
  const porProvincia = new Map();
  const topProductos = new Map();
  const porEnvio = new Map();
  const serieDiaria = new Map();

  for (const r of rows) {
    const st = String(r.status || 'unknown');
    const total = Number(r.total_amount || 0);
    const estEntry = porEstado.get(st) || { estado: st, count: 0, total: 0 };
    estEntry.count++;
    estEntry.total = Number((estEntry.total + total).toFixed(2));
    porEstado.set(st, estEntry);

    const esPaga = st === 'paid';
    if (esPaga) ordenesPagas++;
    if (r.cobro_id) cobradosCount++;
    else if (esPaga && r.venta_id) sinCobroCount++;
    if (esPaga && !r.venta_id) sinVentaCount++;
    if (String(r.sync_error || '').toLowerCase().includes('vincular')) sinVincularCount++;
    if (Number(r.has_backorder) === 1) sinStockCount++;
    if (r.sync_estado === 'error') errorCount++;

    if (!skipFact.has(st)) {
      facturacionTotal += total;
      enviosTotal += Number(r.shipping_cost || 0);
    }

    const raw = parse(r.raw_json, {});
    let feeRow = 0;
    for (const oi of (Array.isArray(raw.order_items) ? raw.order_items : [])) {
      const qty = Number(oi.quantity || 1);
      const fee = Number(oi.sale_fee || 0) * qty;
      if (!skipFact.has(st)) { comisionesTotal += fee; feeRow += fee; }
      const item = oi.item || {};
      const key = `${item.seller_sku || item.seller_custom_field || ''}|${item.title || item.id || 'Producto'}`;
      const p = topProductos.get(key) || {
        sku: String(item.seller_sku || item.seller_custom_field || ''),
        nombre: String(item.title || item.id || 'Producto'),
        cantidad: 0,
        importe: 0,
      };
      p.cantidad += qty;
      p.importe = Number((p.importe + Number(oi.unit_price || 0) * qty).toFixed(2));
      topProductos.set(key, p);
    }

    if (!skipFact.has(st)) {
      const fechaDia = String(r.date_created || '').slice(0, 10);
      if (fechaDia) {
        const sd = serieDiaria.get(fechaDia) || { fecha: fechaDia, count: 0, facturacion: 0, comisiones: 0, envios: 0 };
        sd.count++;
        sd.facturacion = Number((sd.facturacion + total).toFixed(2));
        sd.comisiones = Number((sd.comisiones + feeRow).toFixed(2));
        sd.envios = Number((sd.envios + Number(r.shipping_cost || 0)).toFixed(2));
        serieDiaria.set(fechaDia, sd);
      }
    }

    const ship = parse(r.shipping_json, {});
    const provNombre = ship.receiver_address?.state?.name || ship.receiver_address?.city?.name || 'Sin provincia';
    const provEntry = porProvincia.get(provNombre) || { provincia: provNombre, count: 0, total: 0 };
    provEntry.count++;
    provEntry.total = Number((provEntry.total + total).toFixed(2));
    porProvincia.set(provNombre, provEntry);

    const envioKey = ship.logistic_type || ship.shipping_option?.name || 'Envío';
    const envioEntry = porEnvio.get(envioKey) || { metodo: envioKey, count: 0, total: 0 };
    envioEntry.count++;
    envioEntry.total = Number((envioEntry.total + Number(r.shipping_cost || 0)).toFixed(2));
    porEnvio.set(envioKey, envioEntry);
  }

  const validCount = rows.filter(r => !skipFact.has(String(r.status || ''))).length;

  const fechasRows = todas.map(r => String(r.date_created || '').slice(0, 10)).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
  const hastaEff = hastaAplicado || fechasRows[fechasRows.length - 1] || '';
  const desdeEff = desdeAplicado || (hastaEff ? new Date(new Date(`${hastaEff}T00:00:00Z`).getTime() - (preset?.dias ? preset.dias - 1 : 29) * 86400000).toISOString().slice(0, 10) : '');
  let totalAnterior = 0;
  if (desdeEff && hastaEff) {
    const diasVentana = Math.max(1, Math.round((new Date(`${hastaEff}T00:00:00Z`) - new Date(`${desdeEff}T00:00:00Z`)) / 86400000) + 1);
    const prevHasta = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
    const prevDesde = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - diasVentana * 86400000).toISOString().slice(0, 10);
    for (const r of todas) {
      if (skipFact.has(String(r.status || ''))) continue;
      const f = String(r.date_created || '').slice(0, 10);
      if (f >= prevDesde && f <= prevHasta) totalAnterior += Number(r.total_amount || 0);
    }
  }
  totalAnterior = Number(totalAnterior.toFixed(2));

  return {
    kpis: {
      total_ordenes: rows.length,
      ordenes_pagas: ordenesPagas,
      facturacion_total: Number(facturacionTotal.toFixed(2)),
      ticket_promedio: validCount > 0 ? Number((facturacionTotal / validCount).toFixed(2)) : 0,
      comisiones_total: Number(comisionesTotal.toFixed(2)),
      envios_total: Number(enviosTotal.toFixed(2)),
      cobrados_count: cobradosCount,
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
    por_provincia: [...porProvincia.values()].sort((a, b) => b.total - a.total),
    por_envio: [...porEnvio.values()].sort((a, b) => b.count - a.count),
    alertas: {
      sin_cobro_count: sinCobroCount,
      sin_venta_count: sinVentaCount,
      sin_vincular_count: sinVincularCount,
      sin_stock_count: sinStockCount,
      error_count: errorCount,
    },
  };
}

export function listMeliOrdenes({ tienda_id = null, facturacion = null } = {}) {
  const q = meliOrdenRepo.query('mo')
    .select('mo.*', 'v.numero as venta_numero', 'v.estado as venta_estado', 'v.caracter as venta_caracter', 'v.clase_documento as venta_clase', 'v.cae as venta_cae', 'v.facturado_por_id as venta_facturado_por_id', 'fv.numero as fiscal_numero', 'fv.estado as fiscal_estado', 'fv.cae as fiscal_cae', 'sv.numero as factura_subida_numero', 'v.observaciones as venta_observaciones', 'c.numero as cobro_numero', 'ct.tipo_documento as contacto_tipo_documento', 'ct.cuit as contacto_cuit')
    .leftJoin('ventas', 'v', 'v.id', 'mo.venta_id')
    .leftJoin('ventas', 'fv', 'fv.id', 'v.facturado_por_id')
    .leftJoin('ventas', 'sv', 'sv.id', 'mo.factura_meli_venta_id')
    .leftJoin('cobros', 'c', 'c.id', 'mo.cobro_id')
    .leftJoin('contactos', 'ct', 'ct.id', 'v.contacto_id');
  if (tienda_id) q.where('mo.tienda_id', Number(tienda_id));
  const filas = q.orderBy('mo.id', 'DESC').limit(200).all();
  // Reserva viva al ingresar (§41): operación en borrador referenciando al espejo.
  const reservasVivasMeli = new Set(
    operacionStockRepo.query()
      .select('referencia_id')
      .where('referencia_tipo', REFERENCIAS_TIPO.PEDIDO_MELI)
      .where('tipo', TIPOS_OPERACION_STOCK.ENTREGA)
      .where('estado', ESTADOS_OP_STOCK.BORRADOR)
      .limit(100000).all()
      .map((op) => Number(op.referencia_id)),
  );
  for (const fila of filas) {
    // Estados derivados (§41): facturación y entrega separados de la
    // sincronización; la entrega sale del estado de envío de Mercado Libre.
    const facturadaMeli = Boolean(fila.venta_id) && fila.venta_estado && fila.venta_estado !== 'Anulada';
    fila.estado_facturacion = facturadaMeli ? 'Facturada' : 'Pendiente';
    fila.reserva_activa = reservasVivasMeli.has(Number(fila.id)) ? 1 : 0;
    const shipMeli = String(fila.shipping_status || '').toLowerCase();
    const statusMeli = String(fila.status || '').toLowerCase();
    fila.estado_entrega = !facturadaMeli
      ? 'Sin entrega'
      : (shipMeli === 'delivered' || statusMeli === 'delivered')
        ? 'Entregada'
        : (shipMeli === 'shipped' || statusMeli === 'shipped')
          ? 'En camino'
          : 'Pendiente de entrega';
    fila.nota_credito_id = null;
    fila.nota_credito_numero = '';
    fila.nota_credito_estado = '';
    fila.nota_credito_cae = '';
    const origenIds = [fila.venta_id, fila.venta_facturado_por_id].filter(Boolean).map(Number);
    if (!origenIds.length) continue;
    const nc = ventaRepo.query()
      .whereIn('comprobante_origen_id', origenIds)
      .where('clase_documento', CLASES_DOCUMENTO.NOTA_CREDITO)
      .orderBy('id', 'DESC')
      .get();
    if (!nc) continue;
    fila.nota_credito_id = nc.id;
    fila.nota_credito_numero = nc.numero || '';
    fila.nota_credito_estado = nc.estado || '';
    fila.nota_credito_cae = nc.cae || '';
  }
  const filtroFact = String(facturacion || '').trim().toLowerCase();
  if (filtroFact === 'pendiente') return filas.filter((f) => f.estado_facturacion === 'Pendiente');
  if (filtroFact === 'facturada') return filas.filter((f) => f.estado_facturacion === 'Facturada');
  return filas;
}

export function listMeliPublicaciones({ tienda_id = null } = {}) {
  return defaultMeliService.listMeliPublicaciones({ tienda_id });
}

export function listMeliSyncLogs({ tienda_id = null } = {}) {
  return defaultMeliService.listMeliSyncLogs({ tienda_id });
}

export function vincularPublicacionMeli(meliPubId, productoId, user = null) {
  return defaultMeliService.vincularPublicacionMeli(meliPubId, productoId, user);
}

export function desvincularPublicacionMeli(meliPubId, user = null) {
  return defaultMeliService.desvincularPublicacionMeli(meliPubId, user);
}

export async function simularCargoVentaMeli(meliPubId, price = null) {
  return defaultMeliService.simularCargoVentaMeli(meliPubId, price);
}

export class MeliService {
  constructor(deps = {}) {
    this.meliConfigRepo = deps.meliConfigRepo || meliConfigRepo;
    this.meliPubRepo = deps.meliPubRepo || meliPubRepo;
    this.meliOrdenRepo = deps.meliOrdenRepo || meliOrdenRepo;
    this.meliLogRepo = deps.meliLogRepo || meliLogRepo;
  }

  getMeliConfig(opts) {
    return getMeliConfig(opts);
  }

  vincularPublicacionMeli(meliPubId, productoId, user = null) {
    const mirror = this.meliPubRepo.findById(Number(meliPubId));
    if (!mirror) throw new Error('Publicación de Mercado Libre no encontrada.');
    const prod = productoRepo.findById(Number(productoId));
    if (!prod) throw new Error('Producto ERP no encontrado.');

    return this.meliPubRepo.transaction(() => {
      this.meliPubRepo.update(mirror.id, {
        producto_id: prod.id,
        plantilla_id: prod.plantilla_id || null,
        last_sync_at: nowIso(),
      }, user);

      upsertVinculoProductoTienda({ canal: 'meli', tienda_id: mirror.tienda_id || 0, producto_id: prod.id, item_id: mirror.meli_item_id, variation_id: mirror.meli_variation_id || 0 }, user);

      logMeliSync({
        direccion: 'inbound',
        entidad: 'publicaciones',
        referencia: String(mirror.meli_item_id),
        estado: 'ok',
        mensaje: `Publicación vinculada manualmente a ${prod.sku ? `${prod.sku} · ` : ''}${prod.nombre}`,
        tienda_id: mirror.tienda_id || 0,
      });

      return this.meliPubRepo.query('mp')
        .select('mp.*', 'pt.nombre as plantilla_nombre', 'p.nombre as local_nombre', 'p.sku as local_sku', 'p.precio as local_precio')
        .leftJoin('producto_plantillas', 'pt', 'pt.id', 'mp.plantilla_id')
        .leftJoin('productos', 'p', 'p.id', 'mp.producto_id')
        .where('mp.id', mirror.id)
        .get();
    });
  }

  desvincularPublicacionMeli(meliPubId, user = null) {
    const mirror = this.meliPubRepo.findById(Number(meliPubId));
    if (!mirror) throw new Error('Publicación de Mercado Libre no encontrada.');
    return this.meliPubRepo.transaction(() => {
      this.meliPubRepo.update(mirror.id, {
        producto_id: null,
        plantilla_id: null,
        last_sync_at: nowIso(),
      }, user);
      vinculoProductoTiendaRepo.query()
        .where('canal', 'meli')
        .where('tienda_id', Number(mirror.tienda_id || 0))
        .where('item_id', String(mirror.meli_item_id))
        .where('variation_id', Number(mirror.meli_variation_id || 0))
        .update({ activo: 0 });
      logMeliSync({
        direccion: 'inbound',
        entidad: 'publicaciones',
        referencia: String(mirror.meli_item_id),
        estado: 'ok',
        mensaje: `Publicación ${mirror.meli_item_id} desvinculada manualmente`,
        tienda_id: mirror.tienda_id || 0,
      });
      return { unlinked: true, id: mirror.id };
    });
  }

  async simularCargoVentaMeli(meliPubId, price = null) {
    const mirror = this.meliPubRepo.findById(Number(meliPubId));
    if (!mirror) throw new Error('Publicación de Mercado Libre no encontrada.');
    let raw = {};
    try { raw = JSON.parse(mirror.raw_json || '{}'); } catch { raw = {}; }
    const simPrice = Number(price ?? mirror.precio ?? raw.price ?? 0);
    if (!(simPrice > 0)) throw new Error('El precio a simular debe ser mayor a 0.');
    const listingType = raw.listing_type_id || 'gold_special';
    const categoryId = raw.category_id || '';
    const data = await meliFetch('/sites/MLA/listing_prices', {
      query: {
        price: simPrice,
        listing_type_id: listingType,
        ...(categoryId ? { category_id: categoryId } : {}),
      },
    });
    const row = Array.isArray(data) ? data[0] : data;
    const feeAmount = Number(row?.sale_fee_amount || 0);
    const details = row?.sale_fee_details || {};
    return {
      price: simPrice,
      listing_type_id: row?.listing_type_id || listingType,
      listing_type_name: row?.listing_type_name || listingType,
      category_id: categoryId,
      sale_fee_amount: feeAmount,
      percentage_fee: Number(details.percentage_fee || 0),
      fixed_fee: Number(details.fixed_fee || 0),
      financing_fee: Number(details.financing_add_on?.cost || 0),
      net_amount: Math.max(0, simPrice - feeAmount),
    };
  }

  listMeliPublicaciones() {
    return this.meliPubRepo.query('mp')
      .select('mp.*', 'pt.nombre as plantilla_nombre', 'p.nombre as local_nombre', 'p.sku as local_sku', 'p.precio as local_precio')
      .leftJoin('producto_plantillas', 'pt', 'pt.id', 'mp.plantilla_id')
      .leftJoin('productos', 'p', 'p.id', 'mp.producto_id')
      .orderBy('mp.id', 'DESC')
      .all()
      .map(({ raw_json, ...rest }) => rest);
  }

  listMeliSyncLogs({ tienda_id = null } = {}) {
    const q = this.meliLogRepo.query();
    if (tienda_id) q.where('tienda_id', Number(tienda_id));
    return q.orderBy('id', 'DESC').limit(200).all();
  }
}

export const defaultMeliService = new MeliService();
