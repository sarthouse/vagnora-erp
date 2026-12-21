import crypto from 'node:crypto';
import { createRouter, orNotFound, parseBody, json } from '../../../routes/http.js';
import { ENV } from '../../../config/env.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { defaultMailCampanasService } from '../services/mailCampanasService.js';
import { defaultMailService } from '../services/mailService.js';
import { getMailBindingsService } from '../services/mailBindingsService.js';

const svc = defaultMailService;
const bindingsSvc = getMailBindingsService();

const router = createRouter()
  // Plantillas
  .get('/api/mail/plantillas', ({ query }) => svc.listPlantillas({ soloActivas: query.get('activas') === '1' }))
  .post('/api/mail/plantillas', ({ body, user }) => svc.createPlantilla(body || {}, user), { status: 201 })
  .get('/api/mail/plantillas/:id', ({ params }) => orNotFound(svc.getPlantilla(Number(params.id)), 'Plantilla no encontrada'))
  .put('/api/mail/plantillas/:id', ({ params, body, user }) => { orNotFound(svc.updatePlantilla(Number(params.id), body || {}, user), 'Plantilla no encontrada'); return { ok: true }; })
  .del('/api/mail/plantillas/:id', ({ params }) => { orNotFound(svc.deletePlantilla(Number(params.id)), 'Plantilla no encontrada'); return { ok: true }; })
  .post('/api/mail/plantillas/:id/preview', ({ params, body, user }) => orNotFound(
    svc.previewPlantilla(Number(params.id), { contacto_id: body?.contacto_id || null, variables: body?.variables || {}, user }),
    'Plantilla no encontrada',
  ), { status: 200 })

  // Envíos automáticos por evento (bindings plantilla↔evento)
  .get('/api/mail/bindings', ({ query }) => bindingsSvc.listBindings({ evento: query.get('evento') || null, soloActivos: query.get('activos') === '1' }))
  .post('/api/mail/bindings', ({ body, user }) => bindingsSvc.createBinding(body || {}, user), { status: 201 })
  .put('/api/mail/bindings/:id', ({ params, body, user }) => { orNotFound(bindingsSvc.updateBinding(Number(params.id), body || {}, user), 'Envío automático no encontrado'); return { ok: true }; })
  .del('/api/mail/bindings/:id', ({ params, user }) => { orNotFound(bindingsSvc.bindingRepo.findById(Number(params.id)), 'Envío automático no encontrado'); return { deleted: bindingsSvc.deleteBinding(Number(params.id), user) }; })

  // Firmas
  .get('/api/mail/firmas', ({ query }) => svc.listFirmas({ soloActivas: query.get('activas') === '1' }))
  .post('/api/mail/firmas', ({ body, user }) => svc.createFirma(body || {}, user), { status: 201 })
  .get('/api/mail/firmas/:id', ({ params }) => orNotFound(svc.getFirma(Number(params.id)), 'Firma no encontrada'))
  .put('/api/mail/firmas/:id', ({ params, body, user }) => { orNotFound(svc.updateFirma(Number(params.id), body || {}, user), 'Firma no encontrada'); return { ok: true }; })
  .del('/api/mail/firmas/:id', ({ params }) => { orNotFound(svc.deleteFirma(Number(params.id)), 'Firma no encontrada'); return { ok: true }; })

  // Envío y registro
  .post('/api/mail/borradores', ({ body, user }) => svc.guardarBorrador(body || {}, user), { status: 201 })
  .put('/api/mail/borradores/:id', ({ params, body, user }) => orNotFound(svc.actualizarBorrador(Number(params.id), body || {}, user), 'Borrador no encontrado'))
  .post('/api/mail/borradores/:id/enviar', ({ params, user }) => svc.enviarBorrador(Number(params.id), user), { status: 200 })
  .del('/api/mail/envios/:id', ({ params }) => { orNotFound(svc.eliminarEnvio(Number(params.id)), 'Envío no encontrado'); return { ok: true }; })
  .post('/api/mail/enviar', ({ body, user }) => svc.enviarMail(body || {}, user), { status: 200, maxBytes: 150e6 })
  .post('/api/mail/envios/:id/reintentar', ({ params, user }) => orNotFound(svc.reintentarEnvio(Number(params.id), user), 'Envío no encontrado'), { status: 200 })
  .get('/api/mail/envios', ({ query }) => svc.listEnvios({
    contacto_id: query.get('contacto_id') ? Number(query.get('contacto_id')) : null,
    plantilla_id: query.get('plantilla_id') ? Number(query.get('plantilla_id')) : null,
    estado: query.get('estado') || '',
    q: query.get('q') || '',
  }))
  .get('/api/mail/envios/:id', ({ params }) => orNotFound(svc.getEnvio(Number(params.id)), 'Envío no encontrado'));

export const handleMailRoutes = router.handler();

// ── Campañas de correo ───────────────────────────────────────────────────────
const campanasSvc = defaultMailCampanasService;

// Las rutas de campañas se registran sobre el mismo router vía handler compuesto:
export const handleMailCampanasRoutes = createRouter()
  .get('/api/mail/campanas', () => campanasSvc.listCampanas())
  .post('/api/mail/campanas', ({ body, user }) => campanasSvc.createCampana(body || {}, user), { status: 201 })
  .get('/api/mail/campanas/preview', ({ query }) => {
    let segmento = {};
    try { segmento = JSON.parse(query.get('segmento') || '{}'); } catch { segmento = {}; }
    return campanasSvc.previewDestinatarios(segmento);
  })
  .put('/api/mail/campanas/:id', ({ params, body, user }) => orNotFound(campanasSvc.updateCampana(Number(params.id), body || {}, user), 'Campaña no encontrada'))
  .post('/api/mail/campanas/:id/enviar', ({ params, user }) => orNotFound(campanasSvc.enviarCampana(Number(params.id), user), 'Campaña no encontrada'), { status: 200 })
  .post('/api/mail/campanas/:id/cancelar', ({ params, user }) => orNotFound(campanasSvc.cancelarCampana(Number(params.id), user), 'Campaña no encontrada'), { status: 200 })
  .handler();

// ── Bandeja entrante por webhook (público, token/HMAC compartido) ───────────
const entranteRepo = new BaseRepository({ model: MODELS.mail_entrantes });
const contactoRepoEntrantes = new BaseRepository({ model: MODELS.contactos });
const casoRepoEntrantes = new BaseRepository({ model: MODELS.casos });

function extraerCampo(payload, ...rutas) {
  for (const ruta of rutas) {
    let actual = payload;
    for (const parte of ruta.split('.')) {
      actual = actual?.[parte];
      if (actual === undefined || actual === null) break;
    }
    if (actual !== undefined && actual !== null && String(actual).trim() !== '') return actual;
  }
  return '';
}

export async function handlePublicMailEntrantesRoutes(req, res, pathname) {
  if (pathname !== '/api/mail/entrantes/webhook' || req.method !== 'POST') return false;
  const secreto = String(ENV.MAIL_WEBHOOK_SECRET || '').trim();
  if (!secreto) {
    json(res, 404, { error: 'Ingesta de correo entrante no habilitada' });
    return true;
  }
  const recibido = String(req.headers?.['x-mail-webhook-secret'] || '');
  const a = Buffer.from(recibido);
  const b = Buffer.from(secreto);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    json(res, 401, { error: 'Secreto de webhook inválido' });
    return true;
  }
  let payload = {};
  try { payload = await parseBody(req); } catch { payload = {}; }
  const fromRaw = extraerCampo(payload, 'from.address', 'from', 'From', 'sender', 'remitente', 'remitente_email');
  const emailMatch = String(fromRaw).match(/[\w.+-]+@[\w-]+\.[\w.-]+/i);
  const remitenteEmail = emailMatch ? emailMatch[0].toLowerCase() : '';
  const nombreMatch = String(fromRaw).replace(/<[^>]*>/g, '').trim();
  const asunto = String(extraerCampo(payload, 'subject', 'asunto', 'Subject') || '');
  const cuerpoTexto = String(extraerCampo(payload, 'text', 'body.text', 'text-plain', 'cuerpo_texto', 'body') || '');
  const cuerpoHtml = String(extraerCampo(payload, 'html', 'body.html', 'cuerpo_html') || '');
  const contacto = remitenteEmail
    ? contactoRepoEntrantes.query().where('email', 'like', remitenteEmail).get() || null
    : null;
  const numeroCaso = asunto.match(/CAS-\d+/i)?.[0] || '';
  const caso = numeroCaso ? casoRepoEntrantes.query().where('numero', numeroCaso.toUpperCase()).get() || null : null;
  const id = entranteRepo.create({
    empresa_id: Number(payload.empresa_id || 1),
    remitente_email: remitenteEmail,
    remitente_nombre: nombreMatch,
    asunto,
    cuerpo_texto: cuerpoTexto.slice(0, 20000),
    cuerpo_html: cuerpoHtml.slice(0, 50000),
    contacto_id: contacto?.id || null,
    caso_id: caso?.id || null,
    proveedor: String(extraerCampo(payload, 'proveedor', 'provider') || 'webhook').slice(0, 40),
    payload_json: JSON.stringify(payload).slice(0, 20000),
    creado_en: new Date().toISOString(),
  });
  json(res, 201, { ok: true, id, contacto_id: contacto?.id || null, caso_id: caso?.id || null });
  return true;
}
