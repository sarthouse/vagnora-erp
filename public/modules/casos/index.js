import { renderCasosView } from './views/casosView.js';
import { renderCasoDetalleView } from './views/casoDetalleView.js';

export function registerCasosFrontend(registry, addRoute) {
  registry.register({ id: 'casos', label: 'Casos', kind: 'core' });

  addRoute('/casos', () => renderCasosView(), 'casos.ver');
  addRoute('/casos/:id', (_c, params) => renderCasoDetalleView(params), 'casos.ver');
}
