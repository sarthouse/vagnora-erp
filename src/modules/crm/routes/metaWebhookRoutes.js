import { parseBinaryBody } from '../../../routes/http.js';
import { runWithEmpresa } from '../../../core/empresaContext.js';
import { createLogger } from '../../../core/logger.js';
import { defaultMetaWhatsAppWebhookService } from '../services/metaWhatsAppWebhookService.js';
import { checkRateLimit } from '../../../middlewares/security.js';

const log = createLogger('whatsapp-webhook');
const svc = defaultMetaWhatsAppWebhookService;

function responderJson(res, status, data) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.writeHead(status);
  res.end(JSON.stringify(data));
}

/**
 * Webhook público de Meta/WhatsApp (fuera de sesión, §8 Fase 3). La base se
 * selecciona antes de `handleApi` (cookie calc_db o `?db=` en server.js);
 * la empresa se resuelve por la config que verifica la firma.
 */
export async function handlePublicMetaWhatsAppWebhookRoutes(req, res, pathname) {
  if (pathname !== '/api/webhooks/meta/whatsapp') return false;

  // Límite por IP antes de procesar (la firma HMAC sigue verificándose adentro).
  const rl = checkRateLimit(req, 'meta-webhook', { max: 120, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    responderJson(res, 429, { error: `Demasiadas solicitudes. Probá en ${rl.retryAfterSec}s.` });
    return true;
  }

  if (req.method === 'GET') {
    const query = new URL(req.url || '', 'http://localhost').searchParams;
    const mode = query.get('hub.mode');
    const token = query.get('hub.verify_token') || '';
    const challenge = query.get('hub.challenge') || '';
    if (mode === 'subscribe' && challenge && svc.verifyTokenValido(token)) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.writeHead(200);
      res.end(challenge);
    } else {
      responderJson(res, 403, { error: 'Verificación rechazada' });
    }
    return true;
  }

  if (req.method === 'POST') {
    try {
      const rawBody = await parseBinaryBody(req);
      const signature = req.headers?.['x-hub-signature-256'] || req.headers?.['X-Hub-Signature-256'] || '';
      const config = svc.configQueVerifica(rawBody, signature);
      if (!config) {
        responderJson(res, 401, { error: 'Firma inválida o webhook no habilitado' });
        return true;
      }
      let body = {};
      try { body = JSON.parse(rawBody.toString('utf8') || '{}'); } catch { body = {}; }
      const resultado = await runWithEmpresa(Number(config.empresa_id) || 1, () => svc.procesarPayload(body));
      responderJson(res, 200, { ok: true, ...resultado });
    } catch (err) {
      log.error('Error procesando webhook de WhatsApp', { error: String(err?.message || err).slice(0, 200) });
      responderJson(res, 500, { error: 'Error procesando el webhook' });
    }
    return true;
  }

  responderJson(res, 405, { error: 'Método no permitido' });
  return true;
}
