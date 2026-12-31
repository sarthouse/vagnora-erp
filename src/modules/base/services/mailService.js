import fs from 'node:fs';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { ESTADOS_MAIL } from '../../../core/stateMachine.js';
import { defaultSmtpService } from './smtpService.js';
import { getAdjuntoMaxBytes } from './configService.js';
import { getAdjunto as getAdjuntoDefault, saveAdjunto as saveAdjuntoDefault } from './metaService.js';
import { defaultPortalService } from './portalService.js';

export const mailPlantillaRepo = new BaseRepository({ model: MODELS.mail_plantillas });
export const mailFirmaRepo = new BaseRepository({ model: MODELS.mail_firmas });
export const mailEnvioRepo = new BaseRepository({ model: MODELS.mail_envios });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const usuarioRepoMail = new BaseRepository({ model: MODELS.usuarios });
const empresaRepo = new BaseRepository({ model: MODELS.empresas });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function lookupVar(vars, key) {
  return String(key || '').split('.').reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), vars);
}

export function extractMailVariables(...texts) {
  const found = new Set();
  for (const text of texts) {
    for (const m of String(text || '').matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) found.add(m[1]);
  }
  return [...found];
}

export function renderMailTemplate(text, vars = {}, { escape = false } = {}) {
  return String(text || '').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, key) => {
    const value = lookupVar(vars || {}, key);
    const rendered = value === undefined || value === null ? '' : String(value);
    return escape ? escapeHtml(rendered) : rendered;
  });
}

export const MAX_INTENTOS_MAIL = 5;

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export class MailService {
  constructor(deps = {}) {
    this.plantillas = deps.plantillas || mailPlantillaRepo;
    this.firmas = deps.firmas || mailFirmaRepo;
    this.envios = deps.envios || mailEnvioRepo;
    this.contactos = deps.contactos || contactoRepo;
    this.usuarios = deps.usuarios || usuarioRepoMail;
    this.empresas = deps.empresas || empresaRepo;
    this.smtp = deps.smtp || defaultSmtpService;
    this.sendViaSmtp = deps.sendViaSmtp || ((args) => this.smtp.sendMail(args));
    this.isConfigured = deps.isConfigured || (() => this.smtp.isConfigured());
    this.getAdjuntoFn = deps.getAdjuntoFn || getAdjuntoDefault;
    this.saveAdjuntoFn = deps.saveAdjuntoFn || saveAdjuntoDefault;
  }

  // ---------- variables ----------
  buildVariables({ contacto = null, user = null, custom = {} } = {}) {
    const empresaId = getActiveEmpresaId() || 1;
    const empresa = this.empresas.findById(Number(empresaId)) || {};
    const hoy = new Date();
    const base = {
      contacto: {
        nombre: contacto?.nombre || '',
        razon_social: contacto?.razon_social || '',
        email: contacto?.email || '',
        telefono: contacto?.telefono || '',
        cuit: contacto?.cuit || '',
        direccion: contacto?.direccion || '',
        localidad: contacto?.localidad || '',
        provincia: contacto?.provincia || '',
        contacto_nombre: contacto?.contacto_nombre || '',
      },
      empresa: {
        nombre: empresa.nombre_fantasia || empresa.razon_social || '',
        razon_social: empresa.razon_social || '',
        email: empresa.email || '',
        telefono: empresa.telefono || '',
        cuit: empresa.cuit || '',
      },
      usuario: {
        nombre: user?.nombre || user?.username || '',
        username: user?.username || '',
        email: user?.email || '',
      },
      fecha: hoy.toLocaleDateString('es-AR'),
      anio: String(hoy.getFullYear()),
      nombre: contacto?.nombre || '',
      email: contacto?.email || '',
    };
    return { ...base, ...(custom && typeof custom === 'object' ? custom : {}) };
  }

  // ---------- plantillas ----------
  listPlantillas({ soloActivas = false } = {}) {
    let rows = this.plantillas.query('p')
      .select('p.*', "COALESCE(f.nombre, '') as firma_nombre")
      .leftJoin('mail_firmas', 'f', 'f.id', 'p.firma_id')
      .orderBy('p.nombre', 'ASC')
      .all();
    if (soloActivas) rows = rows.filter(p => Number(p.activo ?? 1) === 1);
    return rows.map(p => ({ ...p, variables: this._parseJsonArray(p.variables_json) }));
  }

  getPlantilla(id) {
    const row = this.plantillas.query('p')
      .select('p.*', "COALESCE(f.nombre, '') as firma_nombre")
      .leftJoin('mail_firmas', 'f', 'f.id', 'p.firma_id')
      .where('p.id', Number(id))
      .get();
    return row ? { ...row, variables: this._parseJsonArray(row.variables_json) } : null;
  }

  _payloadPlantilla(b = {}, ex = null) {
    const nombre = String(b.nombre !== undefined ? b.nombre : ex?.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre de la plantilla es obligatorio.');
    const asunto = String(b.asunto !== undefined ? b.asunto : ex?.asunto || '').trim();
    if (!asunto) throw badRequest('El asunto de la plantilla es obligatorio.');
    const cuerpoHtml = sanitizeRichHtml(String(b.cuerpo_html !== undefined ? b.cuerpo_html : ex?.cuerpo_html || ''));
    const cuerpoTexto = String(b.cuerpo_texto !== undefined ? b.cuerpo_texto : ex?.cuerpo_texto || '').trim();
    const firmaId = b.firma_id !== undefined
      ? (b.firma_id ? Number(b.firma_id) : null)
      : (ex?.firma_id || null);
    if (firmaId && !this.firmas.findById(firmaId)) throw badRequest('La firma indicada no existe.');
    return {
      nombre,
      categoria: String(b.categoria !== undefined ? b.categoria : ex?.categoria || 'general').trim() || 'general',
      asunto,
      cuerpo_html: cuerpoHtml,
      cuerpo_texto: cuerpoTexto,
      firma_id: firmaId,
      variables_json: JSON.stringify(extractMailVariables(asunto, cuerpoHtml, cuerpoTexto)),
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : Number(ex?.activo ?? 1),
    };
  }

  createPlantilla(b = {}, user = null) {
    const payload = this._payloadPlantilla(b);
    this.plantillas.validate(payload);
    const id = this.plantillas.create(payload, user);
    return this.getPlantilla(id);
  }

  updatePlantilla(id, b = {}, user = null) {
    const ex = this.plantillas.findById(Number(id));
    if (!ex) return false;
    const payload = this._payloadPlantilla(b, ex);
    this.plantillas.validate(payload, { partial: true });
    return this.plantillas.update(Number(id), payload, user);
  }

  deletePlantilla(id) {
    return this.plantillas.delete(Number(id));
  }

  // ---------- firmas ----------
  listFirmas({ soloActivas = false } = {}) {
    let rows = this.firmas.query().orderBy('es_default', 'DESC').orderBy('nombre', 'ASC').all();
    if (soloActivas) rows = rows.filter(f => Number(f.activo ?? 1) === 1);
    return rows;
  }

  getFirma(id) {
    return this.firmas.findById(Number(id));
  }

  getFirmaDefault() {
    const rows = this.listFirmas({ soloActivas: true });
    return rows.find(f => Number(f.es_default) === 1) || null;
  }

  _payloadFirma(b = {}, ex = null) {
    const nombre = String(b.nombre !== undefined ? b.nombre : ex?.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre de la firma es obligatorio.');
    return {
      nombre,
      contenido_html: sanitizeRichHtml(String(b.contenido_html !== undefined ? b.contenido_html : ex?.contenido_html || '')),
      contenido_texto: String(b.contenido_texto !== undefined ? b.contenido_texto : ex?.contenido_texto || '').trim(),
      es_default: b.es_default !== undefined ? (Number(b.es_default) ? 1 : 0) : Number(ex?.es_default ?? 0),
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : Number(ex?.activo ?? 1),
    };
  }

  _quitarDefaultFirma(excludeId = null) {
    for (const f of this.firmas.query().all()) {
      if (Number(f.id) !== Number(excludeId || 0) && Number(f.es_default) === 1) {
        this.firmas.update(Number(f.id), { es_default: 0 });
      }
    }
  }

  createFirma(b = {}, user = null) {
    const payload = this._payloadFirma(b);
    this.firmas.validate(payload);
    return this.firmas.transaction(() => {
      if (Number(payload.es_default) === 1) this._quitarDefaultFirma();
      const id = this.firmas.create(payload, user);
      return this.firmas.findById(id);
    });
  }

  updateFirma(id, b = {}, user = null) {
    const ex = this.firmas.findById(Number(id));
    if (!ex) return false;
    const payload = this._payloadFirma(b, ex);
    this.firmas.validate(payload, { partial: true });
    return this.firmas.transaction(() => {
      if (Number(payload.es_default) === 1) this._quitarDefaultFirma(ex.id);
      return this.firmas.update(Number(id), payload, user);
    });
  }

  deleteFirma(id) {
    return this.firmas.delete(Number(id));
  }

  // ---------- render ----------
  _resolverFirma({ firmaId = null, plantilla = null, user = null, incluirFirmaUsuario = true } = {}) {
    if (firmaId) return this.firmas.findById(Number(firmaId));
    if (plantilla?.firma_id) return this.firmas.findById(Number(plantilla.firma_id));
    if (incluirFirmaUsuario && user?.id) {
      const usr = this.usuarios.findById(Number(user.id));
      const firmaUsuario = String(usr?.firma_correo || '').trim();
      if (firmaUsuario) {
        return {
          contenido_html: firmaUsuario,
          contenido_texto: htmlToText(firmaUsuario),
          es_firma_usuario: true,
        };
      }
      if (user?.firma_correo) {
        return {
          contenido_html: String(user.firma_correo),
          contenido_texto: htmlToText(String(user.firma_correo)),
          es_firma_usuario: true,
        };
      }
    }
    return this.getFirmaDefault();
  }

  renderMail({ asunto = '', cuerpoHtml = '', cuerpoTexto = '', firma = null, vars = {} } = {}) {
    const asuntoRender = renderMailTemplate(asunto, vars).trim();
    const htmlRender = renderMailTemplate(cuerpoHtml, vars, { escape: true });
    let textoRender = cuerpoTexto
      ? renderMailTemplate(cuerpoTexto, vars)
      : htmlToText(htmlRender);
    let htmlFinal = htmlRender;
    if (firma) {
      const firmaHtml = renderMailTemplate(firma.contenido_html || '', vars, { escape: true });
      const firmaTexto = String(firma.contenido_texto || '').trim()
        ? renderMailTemplate(firma.contenido_texto, vars)
        : htmlToText(firmaHtml);
      if (firmaHtml) htmlFinal = `${htmlRender}<br><hr>${firmaHtml}`;
      if (firmaTexto) textoRender = `${textoRender}\n\n-- \n${firmaTexto}`;
    }
    return { asunto: asuntoRender, html: htmlFinal, texto: textoRender };
  }

  previewPlantilla(id, { contacto_id = null, variables = {}, user = null } = {}) {
    const plantilla = this.getPlantilla(Number(id));
    if (!plantilla) return null;
    const contacto = contacto_id ? this.contactos.findById(Number(contacto_id)) : null;
    const vars = this.buildVariables({ contacto, user, custom: variables });
    const firma = this._resolverFirma({ plantilla, user });
    const rendered = this.renderMail({
      asunto: plantilla.asunto,
      cuerpoHtml: plantilla.cuerpo_html,
      cuerpoTexto: plantilla.cuerpo_texto,
      firma,
      vars,
    });
    return {
      plantilla_id: plantilla.id,
      asunto: rendered.asunto,
      cuerpo_html: rendered.html,
      cuerpo_texto: rendered.texto,
      firma_id: firma?.id || null,
      variables: plantilla.variables || extractMailVariables(plantilla.asunto, plantilla.cuerpo_html, plantilla.cuerpo_texto),
    };
  }

  // ---------- envío + registro ----------
  _proximoReintento(intentos) {
    const horas = Number(intentos) <= 1 ? 1 : Number(intentos) === 2 ? 6 : 24;
    return new Date(Date.now() + horas * 3600 * 1000).toISOString();
  }

  async _normalizarAdjuntosEntrada(adjuntos = []) {
    const maxBytesAdjunto = getAdjuntoMaxBytes();
    const specs = [];
    let total = 0;
    for (const item of Array.isArray(adjuntos) ? adjuntos : []) {
      if (!item || typeof item !== 'object') continue;
      if (item.adjunto_id) {
        const adjuntoId = Number(item.adjunto_id);
        const adj = this.getAdjuntoFn(adjuntoId);
        if (!adj || !adj.fullPath || !fs.existsSync(adj.fullPath)) {
          throw badRequest(`El adjunto del servidor #${adjuntoId} no se encuentra.`);
        }
        const tamano = Number(adj.tamano || fs.statSync(adj.fullPath).size || 0);
        specs.push({
          adjunto_id: adjuntoId,
          nombre: String(item.nombre || adj.nombre_original || 'adjunto'),
          mime_type: String(adj.mime_type || item.mime_type || 'application/octet-stream'),
          tamano,
          origen: 'archivo',
        });
        total += tamano;
      } else if (item.generado?.tipo && item.generado?.id) {
        const generado = await defaultPortalService.generarPdfDocumento(item.generado.tipo, item.generado.id);
        const buf = generado.buffer;
        if (!buf?.length) throw badRequest('El documento generado está vacío.');
        if (buf.length > maxBytesAdjunto) throw badRequest(`Cada adjunto puede pesar hasta ${Math.round(maxBytesAdjunto / (1024 * 1024))} MB.`);
        specs.push({
          adjunto_id: null,
          nombre: String(item.nombre || generado.filename || 'documento.pdf').replace(/[\/:*?"<>|]/g, '_'),
          mime_type: 'application/pdf',
          tamano: buf.length,
          origen: 'nuevo',
          data_base64: buf.toString('base64'),
        });
        total += buf.length;
      } else if (item.buffer || item.content) {
        const buf = Buffer.isBuffer(item.buffer || item.content)
          ? Buffer.from(item.buffer || item.content)
          : Buffer.from(String(item.buffer || item.content), 'base64');
        if (!buf.length) throw badRequest('Un archivo adjunto en memoria está vacío.');
        if (buf.length > maxBytesAdjunto) throw badRequest(`Cada adjunto puede pesar hasta ${Math.round(maxBytesAdjunto / (1024 * 1024))} MB.`);
        specs.push({
          adjunto_id: null,
          nombre: String(item.nombre || item.filename || 'adjunto.pdf').replace(/[\\/:*?"<>|]/g, '_'),
          mime_type: String(item.mime_type || item.contentType || 'application/pdf'),
          tamano: buf.length,
          origen: 'buffer',
          buffer: buf,
          data_base64: buf.toString('base64'),
        });
        total += buf.length;
      } else if (item.data_base64) {
        const b64 = String(item.data_base64).replace(/^data:[^;]+;base64,/, '');
        const buf = Buffer.from(b64, 'base64');
        if (!buf.length) throw badRequest('Un archivo adjunto está vacío.');
        if (buf.length > maxBytesAdjunto) throw badRequest(`Cada adjunto puede pesar hasta ${Math.round(maxBytesAdjunto / (1024 * 1024))} MB.`);
        specs.push({
          adjunto_id: null,
          nombre: String(item.nombre || item.filename || 'adjunto').replace(/[\\/:*?"<>|]/g, '_'),
          mime_type: String(item.mime_type || item.contentType || 'application/octet-stream'),
          tamano: buf.length,
          origen: 'nuevo',
          data_base64: b64,
        });
        total += buf.length;
      }
    }
    if (total > 15 * 1024 * 1024) throw badRequest('Los adjuntos suman más de 15 MB.');
    return specs;
  }

  _specsParaRegistro(specs = []) {
    return specs.map(({ data_base64, buffer, ...rest }) => rest);
  }

  _cargarBuffersAdjuntos(specs = []) {
    return specs.map(spec => {
      if (spec.buffer && Buffer.isBuffer(spec.buffer)) {
        return {
          filename: String(spec.nombre || 'adjunto'),
          contentType: String(spec.mime_type || 'application/octet-stream'),
          content: spec.buffer,
        };
      }
      if (!spec.adjunto_id) {
        throw badRequest(`Falta el archivo adjunto "${spec.nombre || 'adjunto'}".`);
      }
      const adj = this.getAdjuntoFn(Number(spec.adjunto_id));
      if (!adj || !adj.fullPath || !fs.existsSync(adj.fullPath)) {
        throw badRequest(`El adjunto "${spec.nombre || adj?.nombre_original || spec.adjunto_id}" ya no está en el servidor.`);
      }
      return {
        filename: String(adj.nombre_original || spec.nombre || 'adjunto'),
        contentType: String(adj.mime_type || spec.mime_type || 'application/octet-stream'),
        content: fs.readFileSync(adj.fullPath),
      };
    });
  }

  _actualizarEnvio(id, patch, user = null) {
    this.envios.update(Number(id), patch, user);
    return this.envios.findById(Number(id));
  }

  /** Los enlaces con token (recupero, portal) no quedan persistidos en el registro. */
  _redactarTokensEnRegistro(id, user = null) {
    const row = this.envios.findById(Number(id));
    if (!row) return;
    const patch = {};
    for (const campo of ['asunto', 'cuerpo_html', 'cuerpo_texto']) {
      const valor = String(row[campo] || '');
      const redactado = valor.replace(/(token=)[^&\s"'<]+/gi, '$1…');
      if (redactado !== valor) patch[campo] = redactado;
    }
    if (Object.keys(patch).length) this._actualizarEnvio(Number(id), patch, user);
  }

  async _intentarEnvio(registro, attachments = [], user = null) {
    const intentos = Number(registro.intentos || 0) + 1;
    const ahora = new Date().toISOString();
    if (!this.isConfigured()) {
      const mensaje = 'El envío SMTP no está configurado para esta empresa. Cargalo en Configuración → Correo saliente (SMTP).';
      this._actualizarEnvio(registro.id, {
        estado: 'Fallido',
        pendiente_reintento: 1,
        intentos,
        ultimo_intento_at: ahora,
        proximo_reintento_at: this._proximoReintento(intentos),
        error: mensaje,
      }, user);
      throw badRequest(mensaje);
    }
    try {
      const resp = await this.sendViaSmtp({
        to: [registro.destinatario_email],
        subject: registro.asunto,
        text: registro.cuerpo_texto,
        html: registro.cuerpo_html,
        attachments,
      });
      return this._actualizarEnvio(registro.id, {
        estado: 'Enviado',
        pendiente_reintento: 0,
        intentos,
        ultimo_intento_at: ahora,
        proximo_reintento_at: '',
        respuesta_smtp: String(resp?.response || resp?.message || 'Aceptado por el servidor SMTP'),
        error: '',
      }, user);
    } catch (err) {
      this._actualizarEnvio(registro.id, {
        estado: 'Fallido',
        pendiente_reintento: 1,
        intentos,
        ultimo_intento_at: ahora,
        proximo_reintento_at: this._proximoReintento(intentos),
        error: String(err?.message || err).slice(0, 500),
      }, user);
      throw err;
    }
  }

  /** Reintenta un correo fallido usando el contenido y los adjuntos guardados en el registro. */
  async reintentarEnvio(id, user = null) {
    const registro = this.envios.findById(Number(id));
    if (!registro) return false;
    if (registro.estado === 'Enviado') throw badRequest('Este correo ya fue enviado.');
    const specs = this._parseJsonArray(registro.adjuntos_json);
    let attachments;
    try {
      attachments = this._cargarBuffersAdjuntos(specs);
    } catch (err) {
      const intentos = Number(registro.intentos || 0) + 1;
      this._actualizarEnvio(registro.id, {
        estado: 'Fallido',
        pendiente_reintento: 1,
        intentos,
        ultimo_intento_at: new Date().toISOString(),
        proximo_reintento_at: this._proximoReintento(intentos),
        error: String(err?.message || err).slice(0, 500),
      }, user);
      throw err;
    }
    return this._intentarEnvio(registro, attachments, user);
  }

  async procesarReintentosMail({ limit = 20, ahora = new Date() } = {}) {
    const vencidos = this.envios.query()
      .where('pendiente_reintento', 1)
      .where('estado', ESTADOS_MAIL.FALLIDO)
      .orderBy('id', 'ASC')
      .all()
      .filter((r) => !r.proximo_reintento_at || String(r.proximo_reintento_at) <= ahora.toISOString());
    let procesados = 0;
    let fallidosDefinitivos = 0;
    const tope = Math.max(1, Math.min(100, Number(limit) || 20));
    for (const registro of vencidos.slice(0, tope)) {
      if (Number(registro.intentos || 0) >= MAX_INTENTOS_MAIL) {
        this._actualizarEnvio(registro.id, {
          pendiente_reintento: 0,
          error: `Reintentos agotados (${MAX_INTENTOS_MAIL} intentos). Último error: ${registro.error || ''}`.slice(0, 500),
        }, null);
        fallidosDefinitivos += 1;
        continue;
      }
      procesados += 1;
      try {
        await this.reintentarEnvio(registro.id, null);
      } catch { /* _intentarEnvio ya dejo el registro actualizado con el proximo reintento */ }
    }
    return { procesados, fallidosDefinitivos, vencidos: vencidos.length };
  }

  async _persistirSpecsNuevos(registroId, specs = [], user = null) {
    for (const spec of specs) {
      if ((spec.origen === 'nuevo' || spec.origen === 'buffer') && !spec.adjunto_id && spec.data_base64) {
        spec.adjunto_id = this.saveAdjuntoFn({
          tipo: 'mail_envio',
          id: registroId,
          nombre: spec.nombre,
          mime_type: spec.mime_type,
          data_base64: spec.data_base64,
          user,
        });
      }
    }
    return specs;
  }

  /** Guarda un borrador de correo sin enviar: destinatario, asunto y cuerpo pueden estar incompletos. */
  async guardarBorrador(b = {}, user = null) {
    const contactoId = b.contacto_id ? Number(b.contacto_id) : null;
    const contacto = contactoId ? this.contactos.findById(contactoId) : null;
    if (contactoId && !contacto) throw badRequest('Contacto no encontrado.', 404);
    const plantillaId = b.plantilla_id ? Number(b.plantilla_id) : null;
    const plantilla = plantillaId ? this.getPlantilla(plantillaId) : null;
    if (plantillaId && !plantilla) throw badRequest('Plantilla no encontrada.', 404);

    const destinatarioEmail = String(b.destinatario_email || b.email || contacto?.email || '').trim().toLowerCase();
    if (destinatarioEmail && !EMAIL_RE.test(destinatarioEmail)) {
      throw badRequest('El email de destino no es válido.');
    }
    const specs = await this._normalizarAdjuntosEntrada(Array.isArray(b.adjuntos) ? b.adjuntos : []);
    const id = this.envios.create({
      contacto_id: contacto?.id || null,
      destinatario_email: destinatarioEmail,
      destinatario_nombre: String(b.destinatario_nombre || contacto?.nombre || '').trim(),
      plantilla_id: plantilla?.id || null,
      firma_id: b.firma_id ? Number(b.firma_id) : null,
      asunto: String(b.asunto || '').trim(),
      cuerpo_html: b.cuerpo_html !== undefined ? sanitizeRichHtml(String(b.cuerpo_html || '')) : '',
      cuerpo_texto: String(b.cuerpo_texto || ''),
      estado: ESTADOS_MAIL.BORRADOR,
      intentos: 0,
      pendiente_reintento: 0,
      adjuntos_json: JSON.stringify(this._specsParaRegistro(specs)),
      respuesta_smtp: '',
      error: '',
      usuario_id: user?.id || null,
      usuario_nombre: user?.nombre || user?.username || '',
      fecha_envio: '',
    }, user);
    await this._persistirSpecsNuevos(id, specs, user);
    if (specs.length) {
      this.envios.update(id, { adjuntos_json: JSON.stringify(this._specsParaRegistro(specs)) }, user);
    }
    return this.getEnvio(id);
  }

  async actualizarBorrador(id, b = {}, user = null) {
    const registro = this.envios.findById(Number(id));
    if (!registro) return false;
    if (registro.estado !== ESTADOS_MAIL.BORRADOR) throw badRequest('Solo se puede editar un borrador.');
    const patch = {};
    if (b.contacto_id !== undefined) {
      const contactoId = b.contacto_id ? Number(b.contacto_id) : null;
      const contacto = contactoId ? this.contactos.findById(contactoId) : null;
      if (contactoId && !contacto) throw badRequest('Contacto no encontrado.', 404);
      patch.contacto_id = contacto?.id || null;
      if (contacto) patch.destinatario_nombre = contacto.nombre || patch.destinatario_nombre || '';
    }
    if (b.destinatario_email !== undefined) {
      const email = String(b.destinatario_email || '').trim().toLowerCase();
      if (email && !EMAIL_RE.test(email)) throw badRequest('El email de destino no es válido.');
      patch.destinatario_email = email;
    }
    if (b.destinatario_nombre !== undefined) patch.destinatario_nombre = String(b.destinatario_nombre || '').trim();
    if (b.plantilla_id !== undefined) patch.plantilla_id = b.plantilla_id ? Number(b.plantilla_id) : null;
    if (b.firma_id !== undefined) patch.firma_id = b.firma_id ? Number(b.firma_id) : null;
    if (b.asunto !== undefined) patch.asunto = String(b.asunto || '').trim();
    if (b.cuerpo_html !== undefined) patch.cuerpo_html = sanitizeRichHtml(String(b.cuerpo_html || ''));
    if (b.cuerpo_texto !== undefined) patch.cuerpo_texto = String(b.cuerpo_texto || '');
    if (Array.isArray(b.adjuntos)) {
      const specs = await this._normalizarAdjuntosEntrada(b.adjuntos);
      await this._persistirSpecsNuevos(registro.id, specs, user);
      patch.adjuntos_json = JSON.stringify(this._specsParaRegistro(specs));
    }
    this.envios.update(registro.id, patch, user);
    return this.getEnvio(registro.id);
  }

  /** Envía un borrador guardado: renderiza variables y firma sobre el contenido almacenado. */
  async enviarBorrador(id, user = null) {
    const registro = this.envios.findById(Number(id));
    if (!registro) return false;
    if (registro.estado !== ESTADOS_MAIL.BORRADOR) throw badRequest('Este correo no es un borrador.');
    const destinatarioEmail = String(registro.destinatario_email || '').trim().toLowerCase();
    if (!destinatarioEmail || !EMAIL_RE.test(destinatarioEmail)) {
      throw badRequest('El borrador no tiene un email de destino válido.');
    }
    const contacto = registro.contacto_id ? this.contactos.findById(Number(registro.contacto_id)) : null;
    const plantilla = registro.plantilla_id ? this.getPlantilla(Number(registro.plantilla_id)) : null;
    const firma = this._resolverFirma({ firmaId: registro.firma_id || null, plantilla });
    const vars = this.buildVariables({ contacto, user, custom: {} });
    const rendered = this.renderMail({
      asunto: registro.asunto || '',
      cuerpoHtml: registro.cuerpo_html || '',
      cuerpoTexto: registro.cuerpo_texto || '',
      firma,
      vars,
    });
    if (!rendered.asunto) throw badRequest('El asunto es obligatorio.');
    if (!String(rendered.html || '').trim() && !String(rendered.texto || '').trim()) {
      throw badRequest('El cuerpo del correo es obligatorio.');
    }
    const actualizado = this._actualizarEnvio(registro.id, {
      destinatario_email: destinatarioEmail,
      asunto: rendered.asunto,
      cuerpo_html: rendered.html,
      cuerpo_texto: rendered.texto,
      firma_id: firma?.id || null,
    }, user);
    const specs = this._parseJsonArray(actualizado.adjuntos_json);
    let attachments;
    try {
      attachments = this._cargarBuffersAdjuntos(specs);
    } catch (err) {
      const intentos = Number(actualizado.intentos || 0) + 1;
      this._actualizarEnvio(actualizado.id, {
        estado: 'Fallido',
        pendiente_reintento: 1,
        intentos,
        ultimo_intento_at: new Date().toISOString(),
        proximo_reintento_at: this._proximoReintento(intentos),
        error: String(err?.message || err).slice(0, 500),
      }, user);
      throw err;
    }
    const envio = await this._intentarEnvio(actualizado, attachments, user);
    this._redactarTokensEnRegistro(actualizado.id, user);
    return {
      id: envio?.id || null,
      estado: 'Enviado',
      destinatario_email: destinatarioEmail,
      respuesta_smtp: envio?.respuesta_smtp || '',
      envio,
    };
  }

  eliminarEnvio(id) {
    const registro = this.envios.findById(Number(id));
    if (!registro) return false;
    if (registro.estado !== ESTADOS_MAIL.BORRADOR) throw badRequest('Solo se pueden eliminar borradores.');
    this.envios.delete(Number(id));
    return true;
  }

  async enviarMail(b = {}, user = null) {
    const contactoId = b.contacto_id ? Number(b.contacto_id) : null;
    const contacto = contactoId ? this.contactos.findById(contactoId) : null;
    if (contactoId && !contacto) throw badRequest('Contacto no encontrado.', 404);

    const plantillaId = b.plantilla_id ? Number(b.plantilla_id) : null;
    const plantilla = plantillaId ? this.getPlantilla(plantillaId) : null;
    if (plantillaId && !plantilla) throw badRequest('Plantilla no encontrada.', 404);

    const destinatarioEmail = String(b.destinatario_email || b.email || contacto?.email || '').trim().toLowerCase();
    if (!destinatarioEmail || !EMAIL_RE.test(destinatarioEmail)) {
      throw badRequest(contacto
        ? 'El contacto no tiene un email válido cargado.'
        : 'Indicá un email de destino válido.');
    }
    const destinatarioNombre = String(b.destinatario_nombre || contacto?.nombre || '').trim();

    const asuntoBase = String(b.asunto || '').trim() || plantilla?.asunto || '';
    if (!asuntoBase) throw badRequest('El asunto es obligatorio.');
    const cuerpoHtmlBase = b.cuerpo_html !== undefined && String(b.cuerpo_html || '').trim()
      ? sanitizeRichHtml(String(b.cuerpo_html))
      : (plantilla?.cuerpo_html || '');
    const cuerpoTextoBase = String(b.cuerpo_texto || '').trim() || plantilla?.cuerpo_texto || '';
    if (!String(cuerpoHtmlBase || '').trim() && !cuerpoTextoBase) throw badRequest('El cuerpo del correo es obligatorio.');

    const firma = this._resolverFirma({ firmaId: b.firma_id || null, plantilla, user, incluirFirmaUsuario: b.incluir_firma_usuario !== false });
    const vars = this.buildVariables({ contacto, user, custom: b.variables || {} });
    const rendered = this.renderMail({
      asunto: asuntoBase,
      cuerpoHtml: cuerpoHtmlBase,
      cuerpoTexto: cuerpoTextoBase,
      firma,
      vars,
    });
    if (!rendered.asunto) throw badRequest('El asunto es obligatorio.');

    const specs = await this._normalizarAdjuntosEntrada(Array.isArray(b.adjuntos) ? b.adjuntos : []);

    // Registro previo: si el envío falla, el correo queda guardado (con sus
    // adjuntos ya persistidos) a la espera de un reintento.
    let registro = null;
    try {
      const id = this.envios.create({
        contacto_id: contacto?.id || null,
        destinatario_email: destinatarioEmail,
        destinatario_nombre: destinatarioNombre,
        plantilla_id: plantilla?.id || null,
        firma_id: firma?.id || null,
        asunto: rendered.asunto,
        cuerpo_html: rendered.html,
        cuerpo_texto: rendered.texto,
        estado: 'Fallido',
        intentos: 0,
        pendiente_reintento: 1,
        adjuntos_json: JSON.stringify(this._specsParaRegistro(specs)),
        respuesta_smtp: '',
        error: '',
        usuario_id: user?.id || null,
        usuario_nombre: user?.nombre || user?.username || '',
        fecha_envio: new Date().toISOString(),
      }, user);
      registro = this.envios.findById(id);
    } catch (err) {
      throw badRequest(`No se pudo guardar el registro del correo: ${err?.message || err}`);
    }

    // Los adjuntos nuevos se guardan como archivos del envío para poder reintentar.
    try {
      for (const spec of specs) {
        if ((spec.origen === 'nuevo' || spec.origen === 'buffer') && !spec.adjunto_id && spec.data_base64) {
          spec.adjunto_id = this.saveAdjuntoFn({
            tipo: 'mail_envio',
            id: registro.id,
            nombre: spec.nombre,
            mime_type: spec.mime_type,
            data_base64: spec.data_base64,
            user,
          });
        }
      }
      if (specs.length) {
        this.envios.update(registro.id, { adjuntos_json: JSON.stringify(this._specsParaRegistro(specs)) }, user);
        registro = this.envios.findById(registro.id);
      }
    } catch (err) {
      const mensaje = `No se pudo guardar el adjunto en el servidor: ${err?.message || err}`;
      this._actualizarEnvio(registro.id, {
        estado: 'Fallido',
        pendiente_reintento: 1,
        error: mensaje,
        ultimo_intento_at: new Date().toISOString(),
      }, user);
      throw badRequest(mensaje);
    }

    const attachments = this._cargarBuffersAdjuntos(specs);
    let envio;
    try {
      envio = await this._intentarEnvio(registro, attachments, user);
    } catch (err) {
      this._redactarTokensEnRegistro(registro.id, user);
      throw err;
    }
    this._redactarTokensEnRegistro(registro.id, user);
    const envioFinal = this.envios.findById(registro.id) || envio;
    return {
      id: envioFinal?.id || null,
      estado: 'Enviado',
      destinatario_email: destinatarioEmail,
      respuesta_smtp: envioFinal?.respuesta_smtp || envio?.respuesta_smtp || '',
      envio: envioFinal,
    };
  }

  listEnvios({ contacto_id = null, plantilla_id = null, estado = '', q = '' } = {}) {
    const qb = this.envios.query('me')
      .select(
        'me.*',
        "COALESCE(c.nombre, '') as contacto_nombre",
        "COALESCE(p.nombre, '') as plantilla_nombre",
        "COALESCE(f.nombre, '') as firma_nombre",
      )
      .leftJoin('contactos', 'c', 'c.id', 'me.contacto_id')
      .leftJoin('mail_plantillas', 'p', 'p.id', 'me.plantilla_id')
      .leftJoin('mail_firmas', 'f', 'f.id', 'me.firma_id')
      .orderBy('me.id', 'DESC');
    if (contacto_id) qb.where('me.contacto_id', Number(contacto_id));
    if (plantilla_id) qb.where('me.plantilla_id', Number(plantilla_id));
    if (estado) qb.where('me.estado', estado);
    let rows = qb.all();
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      rows = rows.filter(r => `${r.destinatario_email} ${r.destinatario_nombre} ${r.asunto} ${r.contacto_nombre} ${r.plantilla_nombre}`.toLowerCase().includes(term));
    }
    return rows.slice(0, 300).map(r => ({ ...r, cuerpo_html: undefined, adjuntos: this._parseJsonArray(r.adjuntos_json) }));
  }

  getEnvio(id) {
    const row = this.envios.query('me')
      .select(
        'me.*',
        "COALESCE(c.nombre, '') as contacto_nombre",
        "COALESCE(p.nombre, '') as plantilla_nombre",
        "COALESCE(f.nombre, '') as firma_nombre",
      )
      .leftJoin('contactos', 'c', 'c.id', 'me.contacto_id')
      .leftJoin('mail_plantillas', 'p', 'p.id', 'me.plantilla_id')
      .leftJoin('mail_firmas', 'f', 'f.id', 'me.firma_id')
      .where('me.id', Number(id))
      .get();
    return row ? { ...row, adjuntos: this._parseJsonArray(row.adjuntos_json) } : null;
  }

  _parseJsonArray(raw) {
    try {
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
}

export const defaultMailService = new MailService();

export const listPlantillasMail = (...args) => defaultMailService.listPlantillas(...args);
export const listFirmasMail = (...args) => defaultMailService.listFirmas(...args);
export const listEnviosMail = (...args) => defaultMailService.listEnvios(...args);
