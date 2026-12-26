import { isModuleEnabledForCurrentDb } from '../../moduleConfigService.js';

/**
 * Publicación unificada de catálogo (§29 integraciones): un solo punto
 * que empuja stock y precio de productos a todos los canales habilitados
 * (WooCommerce y Mercado Libre), respetando el mapeo producto↔publicación
 * de cada tienda. Los servicios de canal se cargan lazy (imports
 * dinámicos) para no crear ciclos base↔canales, igual que el worker.
 * Sin configuración en un canal, ese canal responde sin mover nada.
 */

let cargadoWoo = null;
let cargadoMeli = null;

async function moduloWoo() {
  if (!cargadoWoo) cargadoWoo = await import('../../woocommerce/services/wooService.js');
  return cargadoWoo;
}

async function moduloMeli() {
  if (!cargadoMeli) cargadoMeli = await import('../../mercadolibre/services/meliService.js');
  return cargadoMeli;
}

function habilitado(moduleId) {
  try { return Boolean(isModuleEnabledForCurrentDb(moduleId)); } catch { return false; }
}

/**
 * Publica stock + precio de los productos dados en los canales habilitados.
 * Nunca lanza: cada canal devuelve su resultado o su error como dato.
 */
export async function publicarProductoEnCanales(productoIds = []) {
  const ids = [...new Set((Array.isArray(productoIds) ? productoIds : []).map(Number).filter((n) => n > 0))];
  const canales = [];
  if (!ids.length) return { canales };

  if (habilitado('woocommerce')) {
    try {
      const woo = await moduloWoo();
      const stock = await woo.syncStockWoo(ids);
      const precios = await woo.syncPreciosWoo(ids);
      canales.push({ canal: 'woocommerce', ok: true, stock, precios });
    } catch (err) {
      canales.push({ canal: 'woocommerce', ok: false, error: String(err?.message || err) });
    }
  }

  if (habilitado('mercadolibre')) {
    try {
      const meli = await moduloMeli();
      const resultado = await meli.syncStockPreciosMeli(ids, { syncStock: true, syncPrice: true });
      canales.push({ canal: 'mercadolibre', ok: true, resultado });
    } catch (err) {
      canales.push({ canal: 'mercadolibre', ok: false, error: String(err?.message || err) });
    }
  }

  return { canales };
}

// Debounce para agrupar rafagas de cambios de precio (edición masiva):
// acumula ids unos instantes y publica una sola vez.
const pendientes = new Set();
let timer = null;

export function programarPublicacionCanales(productoIds = []) {
  for (const id of (Array.isArray(productoIds) ? productoIds : [])) {
    const n = Number(id);
    if (n > 0) pendientes.add(n);
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const ids = [...pendientes];
    pendientes.clear();
    publicarProductoEnCanales(ids).catch(() => { /* secundario */ });
  }, 800);
  if (typeof timer.unref === 'function') timer.unref();
}
