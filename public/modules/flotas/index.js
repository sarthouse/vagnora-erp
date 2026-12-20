import { renderFlotasView, renderHojaRutaDetalleView } from './views/flotasView.js';
import { registerFlotasTours } from './tour.js';

export function registerFlotasFrontend(registry, addRoute) {
  registry.register({ id: 'flotas', label: 'Flotas', kind: 'core' });
  registerFlotasTours();

  addRoute('/flotas', () => renderFlotasView(), 'flotas.ver');
  addRoute('/flotas/hojas/:id', (_c, params) => renderHojaRutaDetalleView(params), 'flotas.ver');
}
