/**
 * Extracción de identificadores de Mercado Pago desde las meta keys que el
 * plugin de WooCommerce guarda en la orden:
 * - `_Mercado_Pago_Payment_IDs` (uno o más IDs de pago)
 * - `Mercado Pago - <payment_id> - <detalle>` y `Mercado Pago - Payment <id>`
 * - `_Mercado_Pago_Preference_IDs` (IDs de preferencia de Checkout Pro)
 */

const PAYMENT_ID_KEYS = new Set([
  '_Mercado_Pago_Payment_IDs',
  '_Mercado_Pago_Payment_ID',
  'mercado_pago_payment_ids',
  'mercado_pago_payment_id',
  '_mp_payment_ids',
  '_mp_payment_id',
]);

const PREFERENCE_ID_KEYS = new Set([
  '_Mercado_Pago_Preference_IDs',
  '_Mercado_Pago_Preference_ID',
  'mercado_pago_preference_ids',
  'mercado_pago_preference_id',
  '_mp_preference_ids',
  '_mp_preference_id',
]);

function parseJsonMaybe(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text || !['[', '{'].includes(text[0])) return value;
  try { return JSON.parse(text); } catch { return value; }
}

function flattenScalars(value, out = []) {
  const parsed = parseJsonMaybe(value);
  if (parsed === null || parsed === undefined) return out;
  if (Array.isArray(parsed)) {
    for (const item of parsed) flattenScalars(item, out);
    return out;
  }
  if (typeof parsed === 'object') {
    for (const item of Object.values(parsed)) flattenScalars(item, out);
    return out;
  }
  out.push(String(parsed));
  return out;
}

function metaEntries(metaData) {
  const parsed = parseJsonMaybe(metaData);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.meta_data)) return parsed.meta_data;
  return [];
}

function pushUnique(target, seen, value) {
  const clean = String(value || '').trim();
  if (!clean || seen.has(clean)) return;
  seen.add(clean);
  target.push(clean);
}

function paymentIdsFromValue(value) {
  const ids = [];
  for (const scalar of flattenScalars(value)) {
    const text = String(scalar).trim();
    if (/^\d+$/.test(text)) {
      ids.push(text);
    } else {
      for (const match of text.matchAll(/\d{4,}/g)) ids.push(match[0]);
    }
  }
  return ids;
}

function preferenceIdsFromValue(value) {
  const ids = [];
  for (const scalar of flattenScalars(value)) {
    for (const token of String(scalar).split(/[\s,;]+/)) {
      const clean = token.replace(/^["'\[\]]+|["'\[\]]+$/g, '');
      if (/^[A-Za-z0-9_-]{6,}$/.test(clean) && /\d/.test(clean)) ids.push(clean);
    }
  }
  return ids;
}

export function extraerIdsMpPagoDesdeMeta(metaData) {
  const ids = [];
  const seen = new Set();
  for (const entry of metaEntries(metaData)) {
    const key = String(entry?.key || '').trim();
    if (PAYMENT_ID_KEYS.has(key)) {
      for (const id of paymentIdsFromValue(entry.value)) pushUnique(ids, seen, id);
      continue;
    }
    const match = key.match(/^Mercado Pago - (\d+) - /i) || key.match(/^Mercado Pago - Payment (\d+)$/i);
    if (match) pushUnique(ids, seen, match[1]);
  }
  return ids;
}

export function extraerIdsMpPreferenciaDesdeMeta(metaData) {
  const ids = [];
  const seen = new Set();
  for (const entry of metaEntries(metaData)) {
    const key = String(entry?.key || '').trim();
    if (!PREFERENCE_ID_KEYS.has(key)) continue;
    for (const id of preferenceIdsFromValue(entry.value)) pushUnique(ids, seen, id);
  }
  return ids;
}

function idsFromJsonColumn(value) {
  return flattenScalars(value)
    .flatMap(scalar => String(scalar).split(/[\s,;]+/))
    .map(scalar => scalar.replace(/^["'\[\]]+|["'\[\]]+$/g, ''))
    .filter(Boolean);
}

export function extraerIdsMpPagoDePedido(pedido) {
  const ids = [];
  const seen = new Set();
  const add = (value) => { for (const id of paymentIdsFromValue(value)) pushUnique(ids, seen, id); };
  add(pedido?.mp_payment_id);
  for (const id of idsFromJsonColumn(pedido?.mp_payment_ids_json)) add(id);
  for (const id of extraerIdsMpPagoDesdeMeta(pedido?.meta_data)) add(id);
  for (const id of extraerIdsMpPagoDesdeMeta(pedido?.meta_data_json)) add(id);
  if (!ids.length && pedido?.raw_json) {
    for (const id of extraerIdsMpPagoDesdeMeta(pedido.raw_json)) add(id);
  }
  return ids;
}

export function extraerIdsMpPreferenciaDePedido(pedido) {
  const ids = [];
  const seen = new Set();
  const add = (value) => { for (const id of preferenceIdsFromValue(value)) pushUnique(ids, seen, id); };
  add(pedido?.mp_preference_id);
  for (const id of idsFromJsonColumn(pedido?.mp_preference_ids_json)) add(id);
  for (const id of extraerIdsMpPreferenciaDesdeMeta(pedido?.meta_data)) add(id);
  for (const id of extraerIdsMpPreferenciaDesdeMeta(pedido?.meta_data_json)) add(id);
  if (!ids.length && pedido?.raw_json) {
    for (const id of extraerIdsMpPreferenciaDesdeMeta(pedido.raw_json)) add(id);
  }
  return ids;
}

export function pedidoIncluyeMpPago(pedido, paymentId) {
  const target = String(paymentId || '').trim();
  if (!target) return false;
  return extraerIdsMpPagoDePedido(pedido).includes(target);
}

export function pedidoIncluyeMpPreferencia(pedido, preferenceId) {
  const target = String(preferenceId || '').trim();
  if (!target) return false;
  return extraerIdsMpPreferenciaDePedido(pedido).includes(target);
}
