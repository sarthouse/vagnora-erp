export { BASE_MODELS } from './models.js';
export * as authSvc from './services/authService.js';
export * as configSvc from './services/configService.js';
export * as customFieldSvc from './services/customFieldService.js';
export * as dbManagerSvc from './services/dbManagerService.js';
export * as demoSandboxSvc from './services/demoSandboxService.js';
export * as importSvc from '../exchange/services/importService.js';
export * as jsonExchangeSvc from '../exchange/services/jsonExchangeService.js';
export * as metaSvc from './services/metaService.js';
export * as smtpSvc from './services/smtpService.js';
export * as mailSvc from './services/mailService.js';
export * as uploadSvc from './services/uploadService.js';
export * as apiKeySvc from './services/apiKeyService.js';
export * as webhookSvc from './services/webhookService.js';
export * as slackNotificacionesSvc from './services/slackNotificacionesService.js';
export * as apiDocsSvc from './services/apiDocsService.js';
export { authenticateApiKeyRequest } from './services/apiKeyService.js';
export { handleDbRoutes } from './routes/dbRoutes.js';
export { handlePublicAuthRoutes, handleAdminAuthRoutes } from './routes/authRoutes.js';
export { handlePublicPortalRoutes } from './routes/portalRoutes.js';
export * as portalSvc from './services/portalService.js';

import { handleAdminAuthRoutes } from './routes/authRoutes.js';
import { handleMetaRoutes } from './routes/metaRoutes.js';
import { handleConfigRoutes } from './routes/configRoutes.js';
import { handleMailRoutes, handleMailCampanasRoutes, handlePublicMailEntrantesRoutes } from './routes/mailRoutes.js';
export { handlePublicMailEntrantesRoutes };
import { handleSlackRoutes, handlePublicSlackCommandRoutes } from './routes/slackRoutes.js';
export { handlePublicSlackCommandRoutes };
import { handlePortalRoutes, handlePortalAuthRoutes } from './routes/portalRoutes.js';
import { handleMensajesRoutes } from './routes/mensajesRoutes.js';
import { handlePublicCatalogoRoutes } from './routes/catalogoPublicoRoutes.js';
export { handlePublicCatalogoRoutes };

export const routeHandlers = [
  handleAdminAuthRoutes,
  handleMetaRoutes,
  handleConfigRoutes,
  handleMailRoutes,
  handleMailCampanasRoutes,
  handleSlackRoutes,
  handlePortalRoutes,
  handlePortalAuthRoutes,
  handleMensajesRoutes,
];
