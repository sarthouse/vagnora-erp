import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { resolverVinculoPorItem } from '../../inventario/services/productoService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });

export function resolveLocalProducto({ wooId = 0, sku = '', tiendaId = 0 }) {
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
