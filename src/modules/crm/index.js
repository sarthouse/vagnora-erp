export { CRM_MODELS } from './models.js';
export * as crmAnalyticsSvc from './services/crmAnalyticsService.js';
export * as crmChannelAdapters from './services/crmChannelAdapters.js';
export * as crmComunicacionesSvc from './services/crmComunicacionesService.js';
export * as crmPipelineSvc from './services/crmPipelineService.js';
export { handlePublicMetaWhatsAppWebhookRoutes } from './routes/metaWebhookRoutes.js';
export { handlePublicCrmLeadsRoutes } from './routes/crmRoutes.js';

import { handleCrmRoutes } from './routes/crmRoutes.js';

export const routeHandlers = [handleCrmRoutes];
