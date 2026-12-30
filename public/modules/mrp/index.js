import { createModuleGuard } from '../../lib/moduleRegistry.js';
import { renderPresupuestoDetalleView } from './views/presupuestoDetalleView.js';
import { renderRequerimientosView } from './views/requerimientosView.js';
import { renderRequerimientoFormView } from './views/requerimientoFormView.js';
import { renderRequerimientoDetalleView } from './views/requerimientoDetalleView.js';
import { renderRecetasView, renderRecetaNuevaView } from './views/recetasView.js';
import { renderRecetaDetalleView } from './views/recetaDetalleView.js';
import { renderOrdenesView, renderOrdenNuevaView } from './views/ordenesView.js';
import { renderOrdenDetalleView } from './views/ordenDetalleView.js';
import { renderPendientesView } from './views/pendientesView.js';
import { renderEtapasView } from './views/etapasView.js';
import { renderTallerPortalView } from './views/tallerPortalView.js';
import { renderCronogramaView } from './views/cronogramaView.js';
import { renderSeguimientoProduccionView } from './views/seguimientoProduccionView.js';
import { registerMrpTours } from './tour.js';

export function registerMrpFrontend(registry, addRoute) {
  registry.register({ id: 'mrp', label: 'Producción (MRP)', kind: 'app' });
  registerMrpTours();
  const guard = createModuleGuard(registry, 'mrp', 'Producción (MRP)');

  addRoute('/presupuestos/:id', guard(renderPresupuestoDetalleView), 'produccion.ver');
  addRoute('/recetas', guard(() => renderRecetasView()), 'produccion.ver');
  addRoute('/recetas/nueva', guard(() => renderRecetaNuevaView()), 'produccion.editar');
  addRoute('/recetas/:id', guard((_c, params) => renderRecetaDetalleView(params)), 'produccion.ver');
  addRoute('/produccion/etapas', guard(() => renderEtapasView()), 'produccion.ver');
  addRoute('/produccion/seguimiento', guard(() => renderSeguimientoProduccionView()), 'produccion.ver');
  addRoute('/cronograma', guard(() => renderCronogramaView()), 'compras.ver');
  addRoute('/requerimientos', guard(() => renderRequerimientosView()), 'produccion.ver');
  addRoute('/requerimientos/nuevo', guard(() => renderRequerimientoFormView()), 'produccion.editar');
  addRoute('/requerimientos/:id', guard((_c, params) => renderRequerimientoDetalleView(params)), 'produccion.ver');
  addRoute('/requerimientos/:id/editar', guard((_c, params) => renderRequerimientoFormView(params)), 'produccion.editar');
  addRoute('/ordenes', guard(() => renderOrdenesView()), 'produccion.ver');
  addRoute('/ordenes/nueva', guard(() => renderOrdenNuevaView()), 'produccion.editar');
  addRoute('/ordenes/:id', guard((_c, params) => renderOrdenDetalleView(params)), 'produccion.ver');
  addRoute('/produccion/taller', guard(() => renderTallerPortalView()), 'produccion.taller');
  addRoute('/pendientes', guard(() => renderPendientesView()), 'produccion.ver');
}
