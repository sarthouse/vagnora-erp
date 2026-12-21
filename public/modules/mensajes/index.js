import { renderMensajesView } from './views/mensajesView.js';

export function registerMensajesFrontend(registry, addRoute) {
  registry.register({ id: 'mensajes-internos', label: 'Conversaciones', kind: 'core' });
  addRoute('/mensajes', () => renderMensajesView());
}
