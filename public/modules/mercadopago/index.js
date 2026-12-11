import { createModuleGuard } from '../../lib/moduleRegistry.js';
import { renderMpView } from './views/mpView.js';
import { registerMpTours } from './tour.js';

export function registerMercadopagoFrontend(registry, addRoute) {
  registry.register({ id: 'mercadopago', label: 'Mercado Pago', kind: 'app' });
  registerMpTours();
  const guard = createModuleGuard(registry, 'mercadopago', 'Mercado Pago');

  addRoute('/mercadopago', guard(() => renderMpView()), 'tesoreria.ver');
}
