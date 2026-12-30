import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { createLogger } from '../../../core/logger.js';
import { defaultMailService } from './mailService.js';
import { domainBus } from '../../../core/eventBus.js';

const log = createLogger('mail-bindings');

export const MAIL_BINDING_EVENTS = Object.freeze([
  'venta.confirmada',
  'crm.oportunidad_ganada',
  'orden.etapa_taller_asignada',
  'orden.etapa_terminada',
  'suscripcion.ciclo_generado',
  'caso.cerrado',
  'afip.error_emision',
  'mp.pago_en_revision',
]);

const DESTINATARIO_TIPOS = new Set(['contacto_entidad', 'email_fijo', 'responsable']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function ahoraIso() {
  return new Date().toISOString();
}

/**
 * Bindings plantilla↔evento de correo (§4 Fase A): mismo patrón desacoplado
 * que Slack §16 — el listener solo encola un registro en `mail_envios`
 * (estado Fallido + reintento pendiente, sin intentar SMTP adentro de la
 * transacción del evento) y el worker compartido (`mail`) lo despacha.
 * Ningún binding nace activo: el envío automático requiere activación
 * explícita del usuario.
 */
export class MailBindingsService {
  constructor({
    bindingRepo = new BaseRepository({ model: MODELS.mail_event_bindings }),
    plantillaRepo = new BaseRepository({ model: MODELS.mail_plantillas }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    usuarioRepo = new BaseRepository({ model: MODELS.usuarios }),
    mailService = defaultMailService,
  } = {}) {
    this.bindingRepo = bindingRepo;
    this.plantillaRepo = plantillaRepo;
    this.contactoRepo = contactoRepo;
    this.usuarioRepo = usuarioRepo;
    this.mailService = mailService;
  }

  listBindings({ evento = null, soloActivos = false } = {}) {
    const qb = this.bindingRepo.query();
    if (evento) qb.where('evento', String(evento));
    if (soloActivos) qb.where('activo', 1);
    return qb.orderBy('id', 'DESC').all();
  }

  _validarPayload(b = {}, ex = null) {
    const evento = String(b.evento ?? ex?.evento ?? '').trim();
    if (!MAIL_BINDING_EVENTS.includes(evento)) {
      throw badRequest(`Evento no soportado para envíos automáticos: "${evento || ''}". Valores válidos: ${MAIL_BINDING_EVENTS.join(', ')}.`);
    }
    const plantillaId = Number(b.plantilla_id ?? ex?.plantilla_id ?? 0);
    if (!plantillaId) throw badRequest('Debe indicar una plantilla de correo.');
    const plantilla = this.plantillaRepo.findById(plantillaId);
    if (!plantilla) throw badRequest('Plantilla no encontrada.', 404);
    if (Number(plantilla.activo) !== 1) throw badRequest('La plantilla elegida está inactiva.');

    const destinatarioTipo = String(b.destinatario_tipo ?? ex?.destinatario_tipo ?? 'contacto_entidad');
    if (!DESTINATARIO_TIPOS.has(destinatarioTipo)) {
      throw badRequest(`Tipo de destinatario inválido: "${destinatarioTipo}".`);
    }
    const emailFijo = String(b.email_fijo ?? ex?.email_fijo ?? '').trim().toLowerCase();
    if (destinatarioTipo === 'email_fijo' && !EMAIL_RE.test(emailFijo)) {
      throw badRequest('El email fijo de destino no es válido.');
    }
    return { evento, plantillaId, destinatarioTipo, emailFijo, adjuntarPdf: b.adjuntar_pdf !== undefined ? (b.adjuntar_pdf ? 1 : 0) : (ex?.adjuntar_pdf ?? 0) };
  }

  createBinding(b = {}, user = null) {
    const { evento, plantillaId, destinatarioTipo, emailFijo, adjuntarPdf } = this._validarPayload(b);
    const duplicado = this.bindingRepo.query()
      .where('evento', evento)
      .where('plantilla_id', plantillaId)
      .get();
    if (duplicado) throw badRequest(`Ya existe un envío automático para el evento "${evento}" con esa plantilla.`);
    const ahora = ahoraIso();
    const payload = {
      evento,
      plantilla_id: plantillaId,
      activo: b.activo ? 1 : 0,
      destinatario_tipo: destinatarioTipo,
      adjuntar_pdf: adjuntarPdf ? 1 : 0,
      email_fijo: destinatarioTipo === 'email_fijo' ? emailFijo : '',
      creado_en: ahora,
      actualizado_en: ahora,
    };
    this.bindingRepo.validate(payload);
    const id = this.bindingRepo.create(payload, user);
    return this.bindingRepo.findById(id);
  }

  updateBinding(id, b = {}, user = null) {
    const ex = this.bindingRepo.findById(Number(id));
    if (!ex) return null;
    const { evento, plantillaId, destinatarioTipo, emailFijo, adjuntarPdf } = this._validarPayload(b, ex);
    if (evento !== ex.evento || plantillaId !== Number(ex.plantilla_id)) {
      const duplicado = this.bindingRepo.query()
        .where('evento', evento)
        .where('plantilla_id', plantillaId)
        .get();
      if (duplicado && Number(duplicado.id) !== Number(ex.id)) {
        throw badRequest(`Ya existe un envío automático para el evento "${evento}" con esa plantilla.`);
      }
    }
    const patch = {
      evento,
      plantilla_id: plantillaId,
      destinatario_tipo: destinatarioTipo,
      adjuntar_pdf: adjuntarPdf ? 1 : 0,
      email_fijo: destinatarioTipo === 'email_fijo' ? emailFijo : '',
      actualizado_en: ahoraIso(),
    };
    if (b.activo !== undefined) patch.activo = b.activo ? 1 : 0;
    this.bindingRepo.validate(patch, { partial: true });
    this.bindingRepo.update(Number(id), patch, user);
    return this.bindingRepo.findById(Number(id));
  }

  deleteBinding(id, user = null) {
    const ex = this.bindingRepo.findById(Number(id));
    if (!ex) return false;
    this.bindingRepo.delete(Number(id), user);
    return true;
  }

  _resolverContactoEntidad(evento, payload) {
    if (evento === 'venta.confirmada') return payload?.venta?.contacto_id || null;
    if (evento === 'crm.oportunidad_ganada') return payload?.oportunidad?.contacto_id || null;
    if (evento === 'orden.etapa_terminada' || evento === 'orden.etapa_taller_asignada') return payload?.etapa?.taller_id || payload?.taller_id || null;
    if (evento === 'suscripcion.ciclo_generado') return payload?.contacto_id || null;
    if (evento === 'caso.cerrado') return payload?.caso?.contacto_id || payload?.contacto_id || null;
    return null;
  }

  _variablesEvento(evento, payload, contacto) {
    if (evento === 'venta.confirmada') {
      const venta = payload?.venta || {};
      return {
        numero: venta.numero || '',
        comprobante: venta.tipo_comprobante || '',
        cliente: contacto?.nombre || '',
        total: venta.total ?? '',
        fecha: venta.fecha || '',
      };
    }
    if (evento === 'crm.oportunidad_ganada') {
      const op = payload?.oportunidad || {};
      return {
        titulo: op.titulo || '',
        contacto: contacto?.nombre || '',
        cliente: contacto?.nombre || '',
        monto: op.valor_estimado ?? '',
        valor: op.valor_estimado ?? '',
      };
    }
    if (evento === 'caso.cerrado') {
      const caso = payload?.caso || {};
      return {
        numero: caso.numero || payload?.numero || '',
        titulo: caso.titulo || '',
        tipo: caso.tipo || payload?.tipo || '',
        estado: caso.estado || '',
        cliente: contacto?.nombre || '',
      };
    }
    if (evento === 'afip.error_emision') {
      return {
        tipo_comprobante: payload?.tipo_comprobante || '',
        numero: payload?.numero || '',
        codigo: payload?.codigo || '',
        mensaje: payload?.mensaje || '',
        cliente: contacto?.nombre || '',
      };
    }
    if (evento === 'mp.pago_en_revision') {
      return {
        payment_id: payload?.payment_id ?? '',
        estado: payload?.estado || '',
        monto_reembolsado: payload?.monto_reembolsado ?? '',
        venta_id: payload?.venta_id ?? '',
        cliente: contacto?.nombre || '',
      };
    }
    if (evento === 'suscripcion.ciclo_generado') {
      return {
        cliente: contacto?.nombre || '',
        descripcion: payload?.descripcion || '',
        periodo: payload?.periodo || '',
        total: payload?.total ?? '',
        venta_id: payload?.venta_id ?? '',
        link_pago: payload?.link_pago || '',
      };
    }
    if (evento === 'orden.etapa_terminada' || evento === 'orden.etapa_taller_asignada') {
      const orden = payload?.orden || {};
      const etapa = payload?.etapa || {};
      return {
        orden: orden.codigo || orden.numero || '',
        numero: orden.codigo || orden.numero || '',
        etapa: etapa.nombre || '',
        taller: contacto?.nombre || '',
        link_portal: payload?.enlace_taller || '',
      };
    }
    return {};
  }

  /**
   * Procesa un evento de dominio contra los bindings activos. Nunca lanza:
   * cualquier fallo se registra en el log y el evento original no se afecta.
   * Devuelve los registros encolados.
   */
  procesarEvento(evento, payload = {}) {
    const encolados = [];
    try {
      const bindings = this.bindingRepo.query()
        .where('evento', String(evento))
        .where('activo', 1)
        .all();
      for (const binding of bindings) {
        try {
          const registro = this._encolarParaBinding(binding, evento, payload);
          if (registro) encolados.push(registro);
        } catch (err) {
          log.warn('No se pudo encolar el correo automático del evento', {
            evento,
            binding_id: binding.id,
            error: String(err?.message || err).slice(0, 200),
          });
        }
      }
    } catch (err) {
      log.warn('Falló el procesamiento de bindings de correo', {
        evento,
        error: String(err?.message || err).slice(0, 200),
      });
    }
    return encolados;
  }

  _encolarParaBinding(binding, evento, payload = {}) {
    const plantilla = this.mailService.getPlantilla?.(Number(binding.plantilla_id))
      || this.plantillaRepo.findById(Number(binding.plantilla_id));
    if (!plantilla || Number(plantilla.activo) !== 1) return null;

    const userEvento = payload?.user || null;
    let contacto = null;
    let destinatarioEmail = '';
    let destinatarioNombre = '';

    if (binding.destinatario_tipo === 'email_fijo') {
      destinatarioEmail = String(binding.email_fijo || '').trim().toLowerCase();
    } else if (binding.destinatario_tipo === 'responsable') {
      destinatarioEmail = String(userEvento?.email || '').trim().toLowerCase();
      if (!destinatarioEmail && userEvento?.id) {
        const usuario = this.usuarioRepo.findById(Number(userEvento.id));
        destinatarioEmail = String(usuario?.email || '').trim().toLowerCase();
        destinatarioNombre = usuario?.nombre || '';
      }
    } else {
      const contactoId = this._resolverContactoEntidad(evento, payload);
      contacto = contactoId ? this.contactoRepo.findById(Number(contactoId)) : null;
      destinatarioEmail = String(contacto?.email || '').trim().toLowerCase();
      destinatarioNombre = contacto?.nombre || '';
    }

    if (!destinatarioEmail || !EMAIL_RE.test(destinatarioEmail)) {
      log.warn('Envío automático de correo omitido: destinatario sin email válido', {
        evento,
        binding_id: binding.id,
        destinatario_tipo: binding.destinatario_tipo,
      });
      return null;
    }

    const vars = this.mailService.buildVariables({
      contacto,
      user: userEvento,
      custom: this._variablesEvento(evento, payload, contacto),
    });
    const firma = this.mailService._resolverFirma({ plantilla, user: userEvento });
    const rendered = this.mailService.renderMail({
      asunto: plantilla.asunto || '',
      cuerpoHtml: plantilla.cuerpo_html || '',
      cuerpoTexto: plantilla.cuerpo_texto || '',
      firma,
      vars,
    });
    if (!rendered.asunto) return null;

    const id = this.mailService.envios.create({
      contacto_id: contacto?.id || null,
      destinatario_email: destinatarioEmail,
      destinatario_nombre: destinatarioNombre,
      plantilla_id: plantilla.id,
      firma_id: firma?.id || null,
      asunto: rendered.asunto,
      cuerpo_html: rendered.html,
      cuerpo_texto: rendered.texto,
      estado: 'Fallido',
      intentos: 0,
      pendiente_reintento: 1,
      proximo_reintento_at: ahoraIso(),
      ultimo_intento_at: '',
      adjuntos_json: '[]',
      respuesta_smtp: '',
      error: '',
      usuario_id: userEvento?.id || null,
      usuario_nombre: userEvento?.nombre || userEvento?.username || '',
      fecha_envio: '',
    }, userEvento);
    // Adjunto al vuelo (async no bloqueante): el registro ya quedó encolado
    // y devuelve enseguida; el PDF se genera y persiste como adjunto del
    // envío antes de que el worker lo despache.
    if (Number(binding.adjuntar_pdf) === 1 && evento === 'venta.confirmada' && payload?.venta?.id) {
      this._adjuntarPdfVenta(id, binding, payload, userEvento).catch(() => {});
    }
    return this.mailService.getEnvio ? this.mailService.getEnvio(id) : this.mailService.envios.findById(id);
  }

  async _adjuntarPdfVenta(envioId, binding, payload, userEvento) {
    try {
      const { defaultPortalService } = await import('./portalService.js');
      const generado = await defaultPortalService.generarPdfDocumento('venta', Number(payload.venta.id));
      if (!generado?.buffer?.length) return;
      const specs = await this.mailService._normalizarAdjuntosEntrada([{
        buffer: generado.buffer,
        nombre: generado.filename || `venta-${payload.venta.id}.pdf`,
        mime_type: 'application/pdf',
      }]);
      await this.mailService._persistirSpecsNuevos(envioId, specs, userEvento);
      this.mailService.envios.update(envioId, { adjuntos_json: JSON.stringify(this.mailService._specsParaRegistro(specs)) }, userEvento);
    } catch (err) {
      log.warn('No se pudo adjuntar el PDF al correo automático', { evento: 'venta.confirmada', binding_id: binding.id, error: String(err?.message || err).slice(0, 200) });
    }
  }
}

let _defaultMailBindingsService = null;
export function getMailBindingsService() {
  if (!_defaultMailBindingsService) _defaultMailBindingsService = new MailBindingsService();
  return _defaultMailBindingsService;
}

export const procesarEventoMailBindings = (evento, payload) => getMailBindingsService().procesarEvento(evento, payload);

let _bindingsRegistrados = false;
/**
 * Registra los listeners de bindings de correo en el bus (antes vivían en
 * domainEvents.js, cerrando el ciclo mailService -> portalService ->
 * domainEvents -> bindings). Se llama una sola vez desde el arranque de
 * la app (server.js). Idempotente.
 */
export function registerMailBindings() {
  if (_bindingsRegistrados) return;
  _bindingsRegistrados = true;
  for (const evId of MAIL_BINDING_EVENTS) {
    domainBus.on(evId, (payload) => {
      try {
        getMailBindingsService().procesarEvento(evId, payload && typeof payload === 'object' ? payload : {});
      } catch {
        // El correo automático jamás revierte el hecho de negocio.
      }
    }, { id: `mail-binding:${evId}`, priority: 948 });
  }
}
