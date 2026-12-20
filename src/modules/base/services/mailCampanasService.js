import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_CAMPANA_MAIL, ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { defaultMailService } from './mailService.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { createLogger } from '../../../core/logger.js';

const log = createLogger('mail-campanas');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export class MailCampanasService {
  constructor(deps = {}) {
    this.campanaRepo = deps.campanaRepo || new BaseRepository({ model: MODELS.mail_campanas });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ table: 'ventas' });
    this.mailService = deps.mailService || defaultMailService;
  }

  _parseSegmento(raw) {
    try { return JSON.parse(raw || '{}') || {}; } catch { return {}; }
  }

  _destinatarios(segmento = {}) {
    const qb = this.contactoRepo.query().where('email', '!=', '');
    if (segmento.es_cliente) qb.where('es_cliente', 1);
    if (segmento.es_proveedor) qb.where('es_proveedor', 1);
    if (segmento.es_taller) qb.where('es_taller', 1);
    if (segmento.categoria_id) qb.where('categoria_id', Number(segmento.categoria_id));
    let contactos = qb.all().filter((c) => EMAIL_RE.test(String(c.email || '').trim().toLowerCase()));
    const conComprasDias = Number(segmento.con_compras_dias || 0);
    if (conComprasDias > 0) {
      const corte = new Date(Date.now() - conComprasDias * 86400000).toISOString().slice(0, 10);
      const idsConCompra = new Set(
        this.ventaRepo.query().select('contacto_id').where('fecha', '>=', corte).whereIn('estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA]).all()
          .map((v) => Number(v.contacto_id)),
      );
      contactos = contactos.filter((c) => idsConCompra.has(Number(c.id)));
    }
    return contactos;
  }

  previewDestinatarios(segmento = {}) {
    const destinatarios = this._destinatarios(segmento);
    return {
      total: destinatarios.length,
      destinatarios: destinatarios.slice(0, 20).map((c) => ({ id: c.id, nombre: c.nombre || '', email: c.email || '' })),
    };
  }

  listCampanas() {
    return this.campanaRepo.query().orderBy('id', 'DESC').all().map((c) => ({
      ...c,
      segmento: this._parseSegmento(c.segmento_json),
      segmento_json: undefined,
    }));
  }

  getCampana(id) {
    const row = this.campanaRepo.findById(Number(id));
    if (!row) return null;
    return { ...row, segmento: this._parseSegmento(row.segmento_json) };
  }

  createCampana(b = {}, user = null) {
    const nombre = String(b.nombre || '').trim();
    const asunto = String(b.asunto || '').trim();
    if (!nombre) throw badRequest('El nombre de la campaña es obligatorio.');
    if (!asunto) throw badRequest('El asunto de la campaña es obligatorio.');
    if (!String(b.cuerpo_html || '').trim()) throw badRequest('El cuerpo de la campaña es obligatorio.');
    const id = this.campanaRepo.create({
      nombre,
      asunto,
      cuerpo_html: sanitizeRichHtml(String(b.cuerpo_html || '')),
      segmento_json: JSON.stringify(b.segmento || {}),
      estado: ESTADOS_CAMPANA_MAIL.BORRADOR,
      total_destinatarios: 0,
      enviados: 0,
      errores: 0,
      creado_en: new Date().toISOString(),
      enviada_en: '',
    }, user);
    return this.getCampana(id);
  }

  updateCampana(id, b = {}, user = null) {
    const ex = this.campanaRepo.findById(Number(id));
    if (!ex) return null;
    if (ex.estado !== ESTADOS_CAMPANA_MAIL.BORRADOR) throw badRequest('Solo se pueden editar campañas en Borrador.');
    const patch = {};
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim();
    if (b.asunto !== undefined) patch.asunto = String(b.asunto || '').trim();
    if (b.cuerpo_html !== undefined) patch.cuerpo_html = sanitizeRichHtml(String(b.cuerpo_html || ''));
    if (b.segmento !== undefined) patch.segmento_json = JSON.stringify(b.segmento || {});
    this.campanaRepo.update(ex.id, patch, user);
    return this.getCampana(ex.id);
  }

  cancelarCampana(id, user = null) {
    const ex = this.campanaRepo.findById(Number(id));
    if (!ex) return null;
    if (ex.estado === ESTADOS_CAMPANA_MAIL.ENVIADA) throw badRequest('La campaña ya fue enviada.');
    this.campanaRepo.update(ex.id, { estado: ESTADOS_CAMPANA_MAIL.CANCELADA }, user);
    return this.getCampana(ex.id);
  }

  /**
   * Encola un envío por destinatario en mail_envios (Fallido + reintento
   * pendiente, igual que los bindings): el worker `mail` despacha sin
   * bloquear el request HTTP. La campaña queda Encolada con su total.
   */
  enviarCampana(id, user = null) {
    const camp = this.campanaRepo.findById(Number(id));
    if (!camp) return null;
    if (camp.estado !== ESTADOS_CAMPANA_MAIL.BORRADOR) throw badRequest(`La campaña ya está ${camp.estado}: solo se envían campañas en Borrador.`);
    const destinatarios = this._destinatarios(this._parseSegmento(camp.segmento_json));
    const firma = this.mailService._resolverFirma({ user });
    let errores = 0;
    for (const contacto of destinatarios) {
      try {
        const vars = this.mailService.buildVariables({
          contacto, user, custom: { campana: camp.nombre },
        });
        const rendered = this.mailService.renderMail({
          asunto: camp.asunto,
          cuerpoHtml: camp.cuerpo_html,
          cuerpoTexto: '',
          firma,
          vars,
        });
        if (!rendered.asunto) { errores++; continue; }
        this.mailService.envios.create({
          contacto_id: contacto.id,
          destinatario_email: String(contacto.email || '').trim().toLowerCase(),
          destinatario_nombre: contacto.nombre || '',
          plantilla_id: null,
          firma_id: firma?.id || null,
          asunto: rendered.asunto,
          cuerpo_html: rendered.html,
          cuerpo_texto: rendered.texto,
          estado: 'Fallido',
          intentos: 0,
          pendiente_reintento: 1,
          proximo_reintento_at: new Date().toISOString(),
          ultimo_intento_at: '',
          adjuntos_json: '[]',
          respuesta_smtp: '',
          error: '',
          usuario_id: user?.id || null,
          usuario_nombre: user?.nombre || user?.username || '',
          fecha_envio: '',
        }, user);
      } catch (err) {
        errores++;
        log.warn('No se pudo encolar destinatario de campaña', { campana_id: camp.id, contacto_id: contacto.id, error: String(err?.message || err).slice(0, 160) });
      }
    }
    this.campanaRepo.update(camp.id, {
      estado: 'Encolada',
      total_destinatarios: destinatarios.length,
      errores,
      enviada_en: new Date().toISOString(),
    }, user);
    return this.getCampana(camp.id);
  }
}

export const defaultMailCampanasService = new MailCampanasService();
