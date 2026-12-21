export { MP_MODELS } from './models.js';
export * from './services/mpService.js';

import { handleMpRoutes, handlePublicMpNotificacionesRoutes } from './routes/mpRoutes.js';

export { handlePublicMpNotificacionesRoutes };

export const routeHandlers = [handleMpRoutes];
