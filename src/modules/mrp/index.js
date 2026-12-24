export { MRP_MODELS } from './models.js';
export * as curvaSvc from './services/curvaService.js';
export * as requerimientoSvc from './services/requerimientoService.js';
export * as pedidoSvc from './services/requerimientoService.js';
export * as presupuestoSvc from './services/presupuestoService.js';
export * as produccionSvc from './services/produccionService.js';
export * as recetaSvc from './services/recetaService.js';

import { handleProduccionRoutes } from './routes/produccionRoutes.js';

export const routeHandlers = [handleProduccionRoutes];
