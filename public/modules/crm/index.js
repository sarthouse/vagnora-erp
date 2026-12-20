import { createModuleGuard } from '../../lib/moduleRegistry.js';
import { renderCrmPipelineView } from './views/crmPipelineView.js';
import { renderCrmOportunidadDetalleView } from './views/crmOportunidadDetalleView.js';
import { renderCrmAnalyticsView } from './views/crmAnalyticsView.js';
import { renderCrmBandejaView } from './views/crmBandejaView.js';
import { renderCrmComisionesView } from './views/crmComisionesView.js';
import { registerCrmTours } from './tour.js';

export function registerCrmFrontend(registry, addRoute) {
  registry.register({ id: 'crm', label: 'CRM Pipeline y Outbox', kind: 'app' });
  registerCrmTours();
  const guard = createModuleGuard(registry, 'crm', 'CRM Pipeline y Outbox');

  addRoute('/crm/pipeline', guard(() => renderCrmPipelineView()), 'ventas.ver');
  addRoute('/crm/oportunidades/:id', guard((container, { id }) => renderCrmOportunidadDetalleView(container, id)), 'ventas.ver');
  addRoute('/crm/analiticas', guard(() => renderCrmAnalyticsView()), 'ventas.ver');
  addRoute('/crm/bandeja', guard(() => renderCrmBandejaView()), 'ventas.ver');
  addRoute('/crm/comisiones', guard(() => renderCrmComisionesView()), 'ventas.ver');
}
