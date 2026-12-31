/**
 * Micro-caché en memoria para catálogos casi estáticos de BaseRepository.
 * Clave scoped por (base, tabla, empresaId) con TTL corto (60 s) e
 * invalidación inmediata ante cualquier escritura del repositorio.
 */
export const CATALOGOS_CACHEABLES = new Set([
  'jurisdicciones',
  'bancos',
  'tipos_comprobante',
  'impuestos_config',
  'terminos_pago',
  'metodos_pago',
  'unidades_medida',
  'categorias',
  'empresa_config',
  'grupos',
]);

const TTL_CATALOGO_MS = 60_000;
const MAX_ENTRADAS = 250;
const store = new Map();

export function esCatalogoCacheable(tabla) {
  return CATALOGOS_CACHEABLES.has(String(tabla || ''));
}

function clave(dbName, tabla, empresaId) {
  return `${dbName || 'default'}:${tabla}:${empresaId ?? 'global'}`;
}

function clonarFilas(rows) {
  return rows.map((r) => (r && typeof r === 'object' ? { ...r } : r));
}

export function getCatalogoCache(dbName, tabla, empresaId) {
  const k = clave(dbName, tabla, empresaId);
  const entry = store.get(k);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    store.delete(k);
    return null;
  }
  return clonarFilas(entry.rows);
}

export function setCatalogoCache(dbName, tabla, empresaId, rows) {
  if (!Array.isArray(rows)) return;
  if (store.size >= MAX_ENTRADAS) {
    const primera = store.keys().next().value;
    if (primera !== undefined) store.delete(primera);
  }
  store.set(clave(dbName, tabla, empresaId), {
    expires: Date.now() + TTL_CATALOGO_MS,
    rows: clonarFilas(rows),
  });
}

export function invalidarCatalogoCache(dbName, tabla) {
  if (!esCatalogoCacheable(tabla)) return;
  const prefijo = `${dbName || 'default'}:${tabla}:`;
  for (const k of store.keys()) {
    if (k.startsWith(prefijo)) store.delete(k);
  }
}

export function clearCatalogoCache() {
  store.clear();
}
