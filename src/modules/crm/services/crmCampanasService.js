import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_CAMPANA_MAIL } from '../../../core/stateMachine.js';

/**
 * CRM avanzado (§8 Fases 3-4): segmentos guardados, plantillas de envío
 * programables y webhook público de leads por slug de catálogo.
 */
export class CrmCampanasService {
  constructor(deps = {}) {
    this.segmentoRepo = deps.segmentoRepo || new BaseRepository({ model: MODELS.crm_segmentos });
    this.plantillaRepo = deps.plantillaRepo || new BaseRepository({ model: MODELS.crm_plantillas_envio });
    this.oportunidadRepo = deps.oportunidadRepo || new BaseRepository({ model: MODELS.crm_oportunidades });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
  }

  // ── Segmentos ──────────────────────────────────────────────────────────────

  listSegmentos() {
    return this.segmentoRepo.query().orderBy('nombre', 'ASC').all();
  }

  createSegmento(b = {}, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del segmento es obligatorio.');
    const ahora = new Date().toISOString();
    const filtros = typeof b.filtros_json === 'string' ? b.filtros_json : JSON.stringify(b.filtros || {});
    const id = this.segmentoRepo.create({ nombre, filtros_json: filtros || '{}', creado_en: ahora, actualizado_en: ahora }, user);
    return this.segmentoRepo.findById(id);
  }

  updateSegmento(id, b = {}, user = null) {
    const ex = this.segmentoRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: new Date().toISOString() };
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || ex.nombre;
    if (b.filtros_json !== undefined) patch.filtros_json = typeof b.filtros_json === 'string' ? b.filtros_json : JSON.stringify(b.filtros_json || {});
    if (b.filtros !== undefined) patch.filtros_json = JSON.stringify(b.filtros || {});
    this.segmentoRepo.update(ex.id, patch, user);
    return this.segmentoRepo.findById(ex.id);
  }

  deleteSegmento(id) {
    return this.segmentoRepo.delete(Number(id));
  }

  // ── Plantillas de envío ────────────────────────────────────────────────────

  listPlantillasEnvio() {
    return this.plantillaRepo.query().orderBy('id', 'DESC').all();
  }

  createPlantillaEnvio(b = {}, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre de la plantilla es obligatorio.');
    const canal = String(b.canal || 'email');
    if (!['email', 'whatsapp'].includes(canal)) throw new Error(`Canal inválido: ${canal}.`);
    const programado = String(b.programado_en || '').trim();
    const ahora = new Date().toISOString();
    const id = this.plantillaRepo.create({
      nombre,
      asunto: String(b.asunto || '').trim(),
      cuerpo: String(b.cuerpo || '').trim(),
      canal,
      segmento_id: b.segmento_id ? Number(b.segmento_id) : null,
      programado_en: programado,
      estado: programado ? 'Programada' : 'Borrador',
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.plantillaRepo.findById(id);
  }

  updatePlantillaEnvio(id, b = {}, user = null) {
    const ex = this.plantillaRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: new Date().toISOString() };
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || ex.nombre;
    if (b.asunto !== undefined) patch.asunto = String(b.asunto || '').trim();
    if (b.cuerpo !== undefined) patch.cuerpo = String(b.cuerpo || '').trim();
    if (b.canal !== undefined) patch.canal = b.canal;
    if (b.segmento_id !== undefined) patch.segmento_id = b.segmento_id ? Number(b.segmento_id) : null;
    if (b.programado_en !== undefined) {
      patch.programado_en = String(b.programado_en || '').trim();
      if (patch.programado_en && ex.estado === ESTADOS_CAMPANA_MAIL.BORRADOR) patch.estado = ESTADOS_CAMPANA_MAIL.PROGRAMADA;
    }
    if (b.estado !== undefined) patch.estado = b.estado;
    this.plantillaRepo.update(ex.id, patch, user);
    return this.plantillaRepo.findById(ex.id);
  }

  deletePlantillaEnvio(id) {
    return this.plantillaRepo.delete(Number(id));
  }

  /**
   * Lead entrante desde el webhook público por slug: deduplica el contacto
   * por email dentro de la empresa y crea la oportunidad en la primera
   * etapa abierta con origen webhook. Sin datos internos.
   */
  async crearLeadDesdeWebhook({ nombre = '', email = '', telefono = '', mensaje = '', campana = '', titulo = '' } = {}, user = null) {
    const emailNorm = String(email || '').trim().toLowerCase();
    const nombreLimpio = String(nombre || '').trim();
    if (!nombreLimpio && !emailNorm) throw new Error('Indicá al menos un nombre o un email.');
    let contacto = emailNorm ? this.contactoRepo.query().where('email', emailNorm).get() : null;
    if (!contacto) {
      const { createContacto } = await import('../../contactos/services/contactoService.js');
      const id = createContacto({
        nombre: nombreLimpio || emailNorm,
        email: emailNorm,
        telefono: String(telefono || '').trim(),
        es_cliente: 1,
      });
      contacto = this.contactoRepo.findById(typeof id === 'object' ? id.id : id);
    }
    const { defaultCrmPipelineService } = await import('./crmPipelineService.js');
    const oportunidad = defaultCrmPipelineService.createOportunidad({
      contacto_id: contacto.id,
      titulo: String(titulo || mensaje || 'Lead web').trim().slice(0, 80) || 'Lead web',
      origen_canal: 'webhook',
      campana: String(campana || '').trim(),
      notas: String(mensaje || '').trim(),
    }, user);
    return { contacto_id: contacto.id, oportunidad_id: oportunidad?.id || oportunidad?.oportunidad?.id || null };
  }
}

export const defaultCrmCampanasService = new CrmCampanasService();
