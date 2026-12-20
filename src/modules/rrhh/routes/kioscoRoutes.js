import { createRouter, json } from '../../../routes/http.js';
import { checkRateLimit } from '../../../middlewares/security.js';
import { ficharConPinKiosco, estadoFichajes } from '../services/nominaService.js';

function limitar(req, res, scope, max, windowMs) {
  const rl = checkRateLimit(req, scope, { max, windowMs });
  if (rl.allowed) return false;
  res.setHeader('Retry-After', String(rl.retryAfterSec));
  json(res, 429, { error: `Demasiadas solicitudes. Probá en ${rl.retryAfterSec}s.` });
  return true;
}

export const kioscoPublicoRouter = createRouter()
  .get('/api/public/fichajes/estado', () => estadoFichajes())
  .post('/api/public/fichajes', ({ body, req, res }) => {
    if (limitar(req, res, 'kiosco-fichajes', 30, 60 * 1000)) return undefined;
    return ficharConPinKiosco(body || {});
  }, { status: 201 });

export const handlePublicKioscoRoutes = kioscoPublicoRouter.handler();
