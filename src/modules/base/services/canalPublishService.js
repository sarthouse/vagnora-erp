import { isModuleEnabledForCurrentDb } from '../../moduleConfigService.js';

/**
 * Publicación unificada de catálogo (§29 integraciones): un solo punto
 * que empuja stock y precio de productos a todos los canales habilitados
 * (WooCommerce y Mercado Libre), respetando el mapeo producto↔publicación
 * de cada tienda. Los servicios de canal se cargan lazy (imports
 * dinámicos) para no crear ciclos base↔canales, igual que el worker.
 * Sin configuración en un canal, ese canal responde sin mover nada.
 */
export class CanalPublishService {
  constructor(deps = {}) {
    this.habilitadoFn = deps.habilitadoFn || ((moduleId) => {
      try { return Boolean(isModuleEnabledForCurrentDb(moduleId)); } catch { return false; }
    });
    this._woo = null;
    this._meli = null;
    this._pendientes = new Set();
    this._timer = null;
  }

  async _moduloWoo() {
    if (!this._woo) this._woo = await import('../../woocommerce/services/wooService.js');
    return this._woo;
  }

  async _moduloMeli() {
    if (!this._meli) this._meli = await import('../../mercadolibre/services/meliService.js');
    return this._meli;
  }

  /**
   * Publica stock + precio de los productos dados en los canales habilitados.
   * Nunca lanza: cada canal devuelve su resultado o su error como dato.
   */
  async publicarProductoEnCanales(productoIds = []) {
    const ids = [...new Set((Array.isArray(productoIds) ? productoIds : []).map(Number).filter((n) => n > 0))];
    const canales = [];
    if (!ids.length) return { canales };

    if (this.habilitadoFn('woocommerce')) {
      try {
        const woo = await this._moduloWoo();
        const stock = await woo.syncStockWoo(ids);
        const precios = await woo.syncPreciosWoo(ids);
        canales.push({ canal: 'woocommerce', ok: true, stock, precios });
      } catch (err) {
        canales.push({ canal: 'woocommerce', ok: false, error: String(err?.message || err) });
      }
    }

    if (this.habilitadoFn('mercadolibre')) {
      try {
        const meli = await this._moduloMeli();
        const resultado = await meli.syncStockPreciosMeli(ids, { syncStock: true, syncPrice: true });
        canales.push({ canal: 'mercadolibre', ok: true, resultado });
      } catch (err) {
        canales.push({ canal: 'mercadolibre', ok: false, error: String(err?.message || err) });
      }
    }

    return { canales };
  }

  /** Debounce para agrupar ráfagas de cambios de precio (edición masiva). */
  programarPublicacionCanales(productoIds = []) {
    for (const id of (Array.isArray(productoIds) ? productoIds : [])) {
      const n = Number(id);
      if (n > 0) this._pendientes.add(n);
    }
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._timer = null;
      const ids = [...this._pendientes];
      this._pendientes.clear();
      this.publicarProductoEnCanales(ids).catch(() => { /* secundario */ });
    }, 800);
    if (typeof this._timer.unref === 'function') this._timer.unref();
  }
}

export const defaultCanalPublishService = new CanalPublishService();
export const publicarProductoEnCanales = (ids) => defaultCanalPublishService.publicarProductoEnCanales(ids);
export const programarPublicacionCanales = (ids) => defaultCanalPublishService.programarPublicacionCanales(ids);
