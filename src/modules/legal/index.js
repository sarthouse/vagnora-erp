export { LEGAL_MODELS } from './models.js';
export * as legalSvc from './services/legalService.js';
import { handleLegalRoutes } from './routes/legalRoutes.js';

export const routeHandlers = [handleLegalRoutes];
