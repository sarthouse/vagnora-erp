export { RRHH_MODELS } from './models.js';
export * as libroSueldosDigitalSvc from './services/libroSueldosDigitalService.js';
export * as nominaSvc from './services/nominaService.js';

import { handleNominaRoutes } from './routes/nominaRoutes.js';
import { handlePublicKioscoRoutes } from './routes/kioscoRoutes.js';

export { handlePublicKioscoRoutes };

export const routeHandlers = [handleNominaRoutes];
