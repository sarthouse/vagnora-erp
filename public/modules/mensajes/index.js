import { renderMensajesView } from './views/mensajesView.js';
import { registerMensajesTours } from './tour.js';

export function registerMensajesFrontend(registry, addRoute) {
  registerMensajesTours();
  registry.register({ id: 'mensajes-internos', label: 'Conversaciones', kind: 'core' });
  addRoute('/mensajes', () => renderMensajesView());
  addRoute('/mensajes/canal/:id', () => renderMensajesView());
  addRoute('/mensajes/usuario/:slug', () => renderMensajesView());
  addRoute('/mensajes/:slug', () => renderMensajesView());
}
