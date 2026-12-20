export { PROYECTOS_MODELS } from './models.js';
export * as tareaSvc from './services/tareaService.js';
export * as proyectoSvc from './services/proyectoService.js';
export * as tiempoSvc from './services/tiempoService.js';
export * as eventoSvc from './services/eventoService.js';
export * as documentoSvc from './services/documentoService.js';
export * as hojaSvc from './services/hojaService.js';
export * as tableroSvc from './services/tableroService.js';
export * as firmaSvc from './services/firmaService.js';
export * as integracionSvc from './services/integracionService.js';
export * as contratoSvc from './services/contratoService.js';
export * as archivoSvc from './services/archivoService.js';
export { handlePublicFirmaRoutes } from './routes/firmaRoutes.js';
export { handlePublicCalendarFeedRoutes } from './services/calendarFeedService.js';

import { handleTareaRoutes, handleProyectoRoutes } from './routes/proyectoRoutes.js';
import { handleFirmaRoutes } from './routes/firmaRoutes.js';
import { handleContratoRoutes } from './routes/contratoRoutes.js';
import { handleArchivoRoutes } from './routes/archivoRoutes.js';

export const routeHandlers = [handleTareaRoutes, handleProyectoRoutes, handleFirmaRoutes, handleContratoRoutes, handleArchivoRoutes];
