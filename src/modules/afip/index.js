export { AFIP_MODELS } from './models.js';
export * as afipCrypto from './services/afipCrypto.js';
export * as afipSvc from './services/afipService.js';
export * as fiscalRules from './services/fiscalRules.js';
export * as libroIvaSvc from './services/libroIvaService.js';

import { handleFiscalRoutes } from './routes/fiscalRoutes.js';

export const routeHandlers = [handleFiscalRoutes];
