import { renderLegalView } from './views/legalView.js';
import { registerLegalTours } from './tour.js';

export function registerLegalFrontend(registry, addRoute) {
  registry.register({ id: 'legal', label: 'Legal', kind: 'app' });
  registerLegalTours();

  addRoute('/legal', () => renderLegalView(), 'legal.ver');
}
