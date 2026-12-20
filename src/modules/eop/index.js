export { EOP_MODELS } from './models.js';
export * as eopSvc from './services/eopService.js';

import { handleEopRoutes } from './routes/eopRoutes.js';

export const routeHandlers = [handleEopRoutes];
