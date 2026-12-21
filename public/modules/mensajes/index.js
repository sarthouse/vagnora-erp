import { renderMensajesView } from './views/mensajesView.js';

export function registerMensajesFrontend(registry, addRoute) {
  registry.register({ id: 'mensajes-internos', label: 'Conversaciones', kind: 'core' });
  addRoute('/mensajes', () => renderMensajesView());
  addRoute('/mensajes/canal/:id', () => renderMensajesView());
  addRoute('/mensajes/usuario/:slug', () => renderMensajesView());
  addRoute('/mensajes/:slug', () => renderMensajesView());
}
