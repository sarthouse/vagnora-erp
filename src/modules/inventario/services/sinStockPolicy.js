/**
 * Política de venta sin stock por producto/canal (§14).
 * Precedencia: 1) override del producto (plantilla), 2) override del canal,
 * 3) regla global de empresa. Pura y testeable.
 */

export function parsearCanalesSinStock(valor) {
  let obj = {};
  if (valor && typeof valor === 'object' && !Array.isArray(valor)) obj = valor;
  else if (typeof valor === 'string' && valor.trim()) {
    try { const parsed = JSON.parse(valor); if (parsed && typeof parsed === 'object') obj = parsed; } catch { obj = {}; }
  }
  const salida = { pos: null, ventas: null, woo: null, meli: null };
  for (const canal of Object.keys(salida)) {
    const v = obj[canal];
    salida[canal] = v === true || v === 1 || v === '1' ? true : (v === false || v === 0 || v === '0' ? false : null);
  }
  return salida;
}

export function sanitizarCanalesSinStock(valor) {
  return JSON.stringify(parsearCanalesSinStock(valor));
}

function flagProducto(producto) {
  if (!producto || typeof producto !== 'object') return null;
  const v = producto.permitir_venta_sin_stock;
  if (v === null || v === undefined || v === '') return null;
  return Number(v) === 1;
}

/**
 * ¿Se puede vender sin stock?
 * - producto: fila de producto o plantilla (con `permitir_venta_sin_stock`
 *   1/0/null) o directamente el flag.
 * - canal: 'pos' | 'ventas' | 'woo' | 'meli'.
 * - empresaConfig: fila de empresa_config (con pos_bloquear_sin_stock y
 *   venta_sin_stock_canales_json).
 * Global: en POS manda `pos_bloquear_sin_stock` (histórico); en el resto de
 * los canales el defecto es permitir (la operatoria actual no bloquea).
 */
export function puedeVenderSinStock({ producto = null, canal = 'ventas', empresaConfig = null } = {}) {
  const flag = typeof producto === 'number' || typeof producto === 'boolean' || producto === null || producto === undefined
    ? (producto === null || producto === undefined ? null : Number(producto) === 1 || producto === true)
    : flagProducto(producto);
  if (flag !== null) return flag;
  const canales = parsearCanalesSinStock(empresaConfig?.venta_sin_stock_canales_json);
  const canalKey = String(canal || 'ventas').toLowerCase();
  if (canales[canalKey] !== null && canales[canalKey] !== undefined) return canales[canalKey];
  if (canalKey === 'pos') {
    const bloquear = empresaConfig?.pos_bloquear_sin_stock;
    return !(Number(bloquear ?? 1) === 1);
  }
  return true;
}

export function canalDesdeExternalSource(externalSource) {
  const v = String(externalSource || '').trim().toLowerCase();
  if (v === 'pos') return 'pos';
  if (v === 'woocommerce' || v === 'woo') return 'woo';
  if (v === 'mercadolibre' || v === 'meli') return 'meli';
  return 'ventas';
}
