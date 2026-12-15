export { RRHH_MODELS } from './models.js';
export * as libroSueldosDigitalSvc from './services/libroSueldosDigitalService.js';
export * as nominaSvc from './services/nominaService.js';

import { handleNominaRoutes } from './routes/nominaRoutes.js';

export const routeHandlers = [handleNominaRoutes];
