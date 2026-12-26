import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

/**
 * Dedup declarativa de importaciones (§29): la clave natural de cada
 * fuente externa se declara acá como dato (fuente → entidad), en vez de
 * repetirse como lógica en cada importador. Hoy cubre las ventas
 * importadas de WooCommerce y Mercado Libre; una fuente nueva se suma
 * al registro sin tocar los importadores existentes.
 */
export const FUENTES_EXTERNAS = {
  woocommerce: { entidad: 'venta' },
  mercadolibre: { entidad: 'venta' },
};

export class ClavesExternasService {
  constructor({ ventas = new BaseRepository({ model: MODELS.ventas }) } = {}) {
    this.ventas = ventas;
  }

  /**
   * Busca la venta ya importada para una (fuente, clave). Devuelve la fila
   * más antigua si hubiera duplicados legados, o null si no existe.
   */
  buscarVentaPorClaveExterna(fuente, claveExterna) {
    const fuenteNorm = String(fuente || '').trim().toLowerCase();
    const clave = String(claveExterna ?? '').trim();
    if (!FUENTES_EXTERNAS[fuenteNorm] || !clave) return null;
    return this.ventas.query()
      .where('external_source', fuenteNorm)
      .where('external_id', clave)
      .orderBy('id', 'ASC')
      .get() || null;
  }
}

export const defaultClavesExternasService = new ClavesExternasService();
export const buscarVentaPorClaveExterna = (fuente, clave) => defaultClavesExternasService.buscarVentaPorClaveExterna(fuente, clave);
