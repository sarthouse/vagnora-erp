export { MELI_MODELS } from './models.js';
export * from './services/meliService.js';

import { handleMeliRoutes, handlePublicMeliNotificacionesRoutes } from './routes/meliRoutes.js';

export { handlePublicMeliNotificacionesRoutes };

export const routeHandlers = [handleMeliRoutes];
