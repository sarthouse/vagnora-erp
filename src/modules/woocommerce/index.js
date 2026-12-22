export { WOO_MODELS } from './models.js';
export * from './services/wooService.js';

import { handleWooRoutes, handlePublicWooNotificacionesRoutes } from './routes/wooRoutes.js';

export { handlePublicWooNotificacionesRoutes };

export const routeHandlers = [handleWooRoutes];
