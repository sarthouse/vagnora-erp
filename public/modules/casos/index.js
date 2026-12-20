import { renderCasosView } from './views/casosView.js';
import { renderCasoDetalleView } from './views/casoDetalleView.js';
import { registerCasosTours } from './tour.js';

export function registerCasosFrontend(registry, addRoute) {
  registry.register({ id: 'casos', label: 'Casos', kind: 'core' });
  registerCasosTours();

  addRoute('/casos', () => renderCasosView(), 'casos.ver');
  addRoute('/casos/:id', (_c, params) => renderCasoDetalleView(params), 'casos.ver');
}
