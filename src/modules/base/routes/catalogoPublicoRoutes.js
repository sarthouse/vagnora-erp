import { createRouter, json } from '../../../routes/http.js';
import { getCatalogoPublico, solicitarPresupuestoCatalogo } from '../services/catalogoPublicoService.js';
import { checkRateLimit, getClientIp } from '../../../middlewares/security.js';

function limitar(req, res, scope, max, windowMs) {
  const rl = checkRateLimit(req, scope, { max, windowMs });
  if (rl.allowed) return false;
  res.setHeader('Retry-After', String(rl.retryAfterSec));
  json(res, 429, { error: `Demasiadas solicitudes. Probá en ${rl.retryAfterSec}s.` });
  return true;
}

export const catalogoPublicoRouter = createRouter()
  .get('/api/public/catalogo/:slug', ({ params, req, res }) => {
    if (limitar(req, res, 'catalogo-lectura', 60, 60 * 1000)) return undefined;
    return getCatalogoPublico(params.slug);
  })
  .post('/api/public/catalogo/:slug/presupuesto', ({ params, body, req, res }) => {
    if (limitar(req, res, 'catalogo-presupuesto', 10, 10 * 60 * 1000)) return undefined;
    void getClientIp(req);
    return solicitarPresupuestoCatalogo(params.slug, body || {});
  }, { status: 201 });

export const handlePublicCatalogoRoutes = catalogoPublicoRouter.handler();
