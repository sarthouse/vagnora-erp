export { CASOS_MODELS } from './models.js';
export * as casoSvc from './services/casoService.js';
import { handleCasoRoutes } from './routes/casoRoutes.js';

export const routeHandlers = [handleCasoRoutes];
