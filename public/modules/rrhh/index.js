import { createModuleGuard } from '../../lib/moduleRegistry.js';
import { renderNominaView } from './views/nominaView.js';
import { renderEmpleadoDetalleView } from './views/empleadoDetalleView.js';
import { renderLiquidacionDetalleView } from './views/liquidacionDetalleView.js';
import { renderArtView } from './views/artView.js';
import { registerRrhhTours } from './tour.js';
import { renderReclutamientoView } from './views/reclutamientoView.js';
import { renderFichajePublicoView } from './views/fichajePublicView.js';

export function registerRrhhFrontend(registry, addRoute) {
  registry.register({
    id: 'rrhh',
    label: 'RRHH / Nómina',
    kind: 'app',
    navGroup: 'rrhh',
    routes: [
      { path: '/contabilidad/nomina' },
      { path: '/rrhh/liquidaciones' },
      { path: '/rrhh/liquidaciones/nueva' },
      { path: '/rrhh/liquidaciones/:id' },
      { path: '/rrhh/empleados' },
      { path: '/rrhh/empleados/nuevo' },
      { path: '/rrhh/empleados/:id' },
      { path: '/rrhh/licencias' },
      { path: '/rrhh/art' },
      { path: '/rrhh/conceptos' },
      { path: '/rrhh/convenios' },
      { path: '/rrhh/reclutamiento' },
    ],
  });
  registerRrhhTours();

  const guard = createModuleGuard(registry, 'rrhh', 'RRHH / Nómina');

  addRoute('/contabilidad/nomina', guard(() => renderNominaView({ section: 'liquidaciones' })), 'rrhh.ver');
  addRoute('/rrhh/liquidaciones', guard(() => renderNominaView({ section: 'liquidaciones' })), 'rrhh.ver');
  addRoute('/rrhh/liquidaciones/nueva', guard(() => renderLiquidacionDetalleView({ isNew: true })), 'rrhh.editar');
  addRoute('/rrhh/liquidaciones/:id', guard((_c, params) => renderLiquidacionDetalleView(params)), 'rrhh.ver');
  addRoute('/rrhh/empleados', guard(() => renderNominaView({ section: 'empleados' })), 'rrhh.ver');
  addRoute('/rrhh/empleados/nuevo', guard(() => renderEmpleadoDetalleView({})), 'rrhh.editar');
  addRoute('/rrhh/empleados/:id', guard((_c, params) => renderEmpleadoDetalleView(params)), 'rrhh.ver');
  addRoute('/rrhh/licencias', guard(() => renderNominaView({ section: 'licencias' })), 'rrhh.ver');
  addRoute('/rrhh/art', guard(() => renderArtView()), 'rrhh.ver');
  addRoute('/rrhh/conceptos', guard(() => renderNominaView({ section: 'conceptos' })), 'rrhh.ver');
  addRoute('/rrhh/convenios', guard(() => renderNominaView({ section: 'convenios' })), 'rrhh.ver');
  addRoute('/rrhh/reclutamiento', guard(() => renderReclutamientoView()), 'rrhh.ver');
  addRoute('/fichaje', (c) => renderFichajePublicoView(c || document.getElementById('app-view')));
}
