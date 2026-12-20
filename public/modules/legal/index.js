import { renderLegalView } from './views/legalView.js';

export function registerLegalFrontend(registry, addRoute) {
  registry.register({ id: 'legal', label: 'Legal', kind: 'app' });

  addRoute('/legal', () => renderLegalView(), 'legal.ver');
}
