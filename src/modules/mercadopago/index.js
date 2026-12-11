export { MP_MODELS } from './models.js';
export * from './services/mpService.js';

import { handleMpRoutes } from './routes/mpRoutes.js';

export const routeHandlers = [handleMpRoutes];
