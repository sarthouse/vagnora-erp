export { FLOTAS_MODELS } from './models.js';
export * as flotasSvc from './services/flotasService.js';
import { handleFlotasRoutes } from './routes/flotasRoutes.js';

export const routeHandlers = [handleFlotasRoutes];
