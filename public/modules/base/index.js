import { renderAuthView } from './views/authView.js';
import { renderDatabasesView } from './views/databasesView.js';
import { renderConfigView } from './views/configView.js';
import { renderCatalogoPublicoView } from './views/catalogoPublicoView.js';
import { renderTiposComprobanteView } from './views/tiposComprobanteView.js';
import { renderGruposView, renderUsuariosView } from './views/usuariosPermisosView.js';
import { renderUsuarioDetalleView } from './views/usuarioDetalleView.js';
import { renderAppsConfigView } from './views/appsView.js';
import { renderImportacionView } from './views/importacionView.js';
import { renderIntegracionesView, renderWebhookDetalleView, renderApiKeyDetalleView, renderApiDocsView } from './views/integracionesView.js';
import { renderMailView } from './views/mailView.js';
import { renderMailPlantillaDetalleView } from './views/mailPlantillaDetalleView.js';
import { renderMailComposeView } from './views/mailComposeView.js';
import { renderConfigSlackView } from './views/configSlackView.js';
import { renderIaConfigView } from './views/iaConfigView.js';
import { renderMiPortalView, renderMiDatosView, renderMiTareaView } from './views/miPortalView.js';
import { renderPortalPublicView } from './views/portalPublicView.js';
import { renderSeguridadView, mountTotpEnrollment } from './views/totpView.js';
import { registerBaseTours } from './tour.js';

export { renderAuthView, mountTotpEnrollment };

export function registerBaseFrontend(registry, addRoute) {
  registry.register({ id: 'base-auth', label: 'Base Auth', kind: 'base' });
  registry.register({ id: 'base-config', label: 'Configuración', kind: 'base' });
  registry.register({ id: 'base-correo', label: 'Correo', kind: 'base' });
  registerBaseTours();

  addRoute('/configuracion', () => renderConfigView());
  addRoute('/mi-cuenta/seguridad', () => renderSeguridadView());
  addRoute('/config/comprobantes', () => renderTiposComprobanteView(), 'sistema.config');
  addRoute('/sistema/usuarios/nuevo', () => renderUsuarioDetalleView(), 'sistema.config');
  addRoute('/sistema/usuarios/:id', (c, { id }) => renderUsuarioDetalleView({ usuarioId: id }), 'sistema.config');
  addRoute('/sistema/usuarios', () => renderUsuariosView(), 'sistema.config');
  addRoute('/sistema/grupos', () => renderGruposView(), 'sistema.config');
  addRoute('/sistema/apps', () => renderAppsConfigView(), 'sistema.config');
  addRoute('/sistema/importacion', () => renderImportacionView(), 'sistema.config');
  addRoute('/sistema/integraciones/docs', () => renderApiDocsView(), 'sistema.config');
  addRoute('/sistema/integraciones/api-keys/nuevo', () => renderApiKeyDetalleView({}), 'sistema.config');
  addRoute('/sistema/integraciones/api-keys/:id', (c, { id }) => renderApiKeyDetalleView({ apiKeyId: id }), 'sistema.config');
  addRoute('/sistema/integraciones/webhooks/nuevo', () => renderWebhookDetalleView({}), 'sistema.config');
  addRoute('/sistema/integraciones/webhooks/:id', (c, { id }) => renderWebhookDetalleView({ webhookId: id }), 'sistema.config');
  addRoute('/sistema/integraciones', () => renderIntegracionesView(), 'sistema.config');
  addRoute('/configuracion/correo/nuevo', () => renderMailComposeView(), 'sistema.mail');
  addRoute('/configuracion/correo/borrador/:id', (c, { id }) => renderMailComposeView({ borradorId: id }), 'sistema.mail');
  addRoute('/configuracion/correo/plantillas/nueva', () => renderMailPlantillaDetalleView({}), 'sistema.mail');
  addRoute('/configuracion/correo/plantillas/:id', (c, { id }) => renderMailPlantillaDetalleView({ plantillaId: id }), 'sistema.mail');
  addRoute('/configuracion/correo', () => renderMailView(), 'sistema.mail');
  addRoute('/configuracion/slack', () => renderConfigSlackView(), 'sistema.config');
  addRoute('/configuracion/ia', () => renderIaConfigView(), 'sistema.config');
  addRoute('/catalogo/:slug', (c, { slug }) => renderCatalogoPublicoView(c || document.getElementById('app-view'), slug));
  addRoute('/portal/:token', (c, { token }) => renderPortalPublicView(c || document.getElementById('app-view'), token));
  addRoute('/mi-portal', () => renderMiPortalView(), 'portal.acceder');
  addRoute('/mi-portal/datos', () => renderMiDatosView(), 'portal.acceder');
  addRoute('/mi-portal/tareas/nueva', () => renderMiTareaView(), 'portal.acceder');
  addRoute('/mi-portal/tareas/:id', (c, { id }) => renderMiTareaView({ tareaId: id }), 'portal.acceder');
  addRoute('/bases-datos', (c) => renderDatabasesView(c));
  addRoute('/databases', (c) => renderDatabasesView(c));
}
