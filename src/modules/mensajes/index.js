export { MENSAJES_MODELS } from './models.js';
export * as mensajesSvc from './services/conversacionesService.js';
import { handleMensajesRoutes } from './routes/mensajesRoutes.js';

export const routeHandlers = [handleMensajesRoutes];
