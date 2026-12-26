import { createModuleGuard } from '../../lib/moduleRegistry.js';
import {
  renderLibroDiarioView,
  renderAsientoNuevoView,
  renderAsientoDetalleView,
  renderLibroMayorView,
  renderBalanceResultadosView,
  renderPlanCuentasView,
} from './views/contabilidadView.js';
import { renderCierresYMonedasView } from './views/contabilidadAvanzadaView.js';
import { renderPlanificacionView } from './views/planificacionView.js';
import { renderActivosFijosView } from './views/activosFijosView.js';
import { registerContabilidadTours } from './tour.js';

export function registerContabilidadFrontend(registry, addRoute) {
  registry.register({ id: 'contabilidad', label: 'Contabilidad', kind: 'app' });
  registerContabilidadTours();
  const guard = createModuleGuard(registry, 'contabilidad', 'Contabilidad');

  addRoute('/contabilidad', guard(() => renderLibroDiarioView()), 'contabilidad.ver');
  addRoute('/contabilidad/asientos/nuevo', guard(() => renderAsientoNuevoView()), 'contabilidad.editar');
  addRoute('/contabilidad/asientos/:id', guard((_c, params) => renderAsientoDetalleView(params)), 'contabilidad.ver');
  addRoute('/contabilidad/mayor', guard(() => renderLibroMayorView()), 'contabilidad.ver');
  addRoute('/contabilidad/balance', guard(() => renderBalanceResultadosView()), 'contabilidad.ver');
  addRoute('/contabilidad/plan-cuentas', guard(() => renderPlanCuentasView()), 'contabilidad.ver');
  addRoute('/contabilidad/activos-fijos', guard(() => renderActivosFijosView()), 'contabilidad.ver');
  addRoute('/contabilidad/cierres', guard(() => renderCierresYMonedasView()), 'contabilidad.ver');
  addRoute('/contabilidad/planificacion', guard(() => renderPlanificacionView()), 'contabilidad.ver');
}
