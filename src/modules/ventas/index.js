export { VENTAS_MODELS } from './models.js';
export * as comercialReglasSvc from './services/comercialReglasService.js';
export * as comisionSvc from './services/comisionService.js';
export * as condicionesSvc from '../comercial/services/condicionesComercialesService.js';
export * as ventaSvc from './services/ventaService.js';

import { handleVentasRoutes } from './routes/ventasRoutes.js';

export const routeHandlers = [handleVentasRoutes];
