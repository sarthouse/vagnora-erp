import { renderMensajesView } from './views/mensajesView.js';

export function registerMensajesFrontend(registry, addRoute) {
  registry.register({ id: 'mensajes-internos', label: 'Mensajes internos', kind: 'core' });
  addRoute('/mensajes', () => renderMensajesView());
}
