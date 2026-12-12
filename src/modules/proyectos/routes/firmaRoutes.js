import { createRouter, json } from '../../../routes/http.js';
import { checkRateLimit } from '../../../middlewares/security.js';
import { defaultFirmaElectronicaService } from '../services/firmaService.js';

function getClientMeta(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  const ip = (Array.isArray(fwd) ? fwd[0] : String(fwd || '')).split(',')[0].trim()
    || req.socket?.remoteAddress
    || '';
  return { ip, user_agent: String(req.headers?.['user-agent'] || '') };
}

const svc = defaultFirmaElectronicaService;

// Portal público de firma electrónica (sin sesión)
const publicRouter = createRouter();
publicRouter.get('/api/firmas/public/:token', ({ params }) => svc.getResumenPorToken(params.token));
publicRouter.post('/api/firmas/public/:token', ({ params, body, req, res }) => {
  const rl = checkRateLimit(req, 'firma-publica', { max: 10, windowMs: 10 * 60 * 1000 });
  if (!rl.allowed) { json(res, 429, { error: `Demasiados intentos. Probá en ${rl.retryAfterSec}s.` }); return; }
  return svc.firmarConToken(params.token, body, getClientMeta(req));
});
export const handlePublicFirmaRoutes = publicRouter.handler();

// Rutas autenticadas de firma electrónica
const authRouter = createRouter();
authRouter.post('/api/firmas/interna', ({ body, user, req }) => svc.firmarInterno(body, user, getClientMeta(req)));
authRouter.post('/api/firmas/enlace', ({ body, user }) => svc.crearEnlaceExterno(body, user));
authRouter.get('/api/firmas/:tipo/:id', ({ params }) => svc.listarFirmas(params.tipo, Number(params.id)));
export const handleFirmaRoutes = authRouter.handler();
