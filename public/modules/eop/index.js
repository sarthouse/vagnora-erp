import { createModuleGuard } from '../../lib/moduleRegistry.js';
import { renderEopView } from './views/eopView.js';
import { registerEopTours } from './tour.js';

export function registerEopFrontend(registry, addRoute) {
  registry.register({
    id: 'eop',
    label: 'Órdenes Firmadas (e-OP)',
    kind: 'app',
    navGroup: 'produccion',
    routes: [
      { path: '/eop' },
    ],
  });

  registerEopTours();

  const guard = createModuleGuard(registry, 'eop', 'Órdenes Firmadas (e-OP)');

  addRoute('/eop', guard(() => renderEopView()), 'eop.ver');
}
