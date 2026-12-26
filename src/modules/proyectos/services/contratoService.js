import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_CONTRATO_COMERCIAL, ESTADOS_CARPETA, REFERENCIAS_TIPO } from '../../../core/stateMachine.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { domainBus } from '../../../core/eventBus.js';
import { MODELS } from '../../../db/models.js';
import { TareaService } from './tareaService.js';

export const CONTRATO_SM = createStateMachine({
  [ESTADOS_CONTRATO_COMERCIAL.BORRADOR]: [ESTADOS_CONTRATO_COMERCIAL.EN_REVISION, ESTADOS_CONTRATO_COMERCIAL.PENDIENTE_FIRMA, ESTADOS_CONTRATO_COMERCIAL.VIGENTE, ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO],
  [ESTADOS_CONTRATO_COMERCIAL.EN_REVISION]: [ESTADOS_CONTRATO_COMERCIAL.BORRADOR, ESTADOS_CONTRATO_COMERCIAL.PENDIENTE_FIRMA, ESTADOS_CONTRATO_COMERCIAL.VIGENTE, ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO],
  [ESTADOS_CONTRATO_COMERCIAL.PENDIENTE_FIRMA]: [ESTADOS_CONTRATO_COMERCIAL.EN_REVISION, ESTADOS_CONTRATO_COMERCIAL.VIGENTE, ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO],
  [ESTADOS_CONTRATO_COMERCIAL.VIGENTE]: [ESTADOS_CONTRATO_COMERCIAL.POR_VENCER, ESTADOS_CONTRATO_COMERCIAL.VENCIDO, ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO],
  [ESTADOS_CONTRATO_COMERCIAL.POR_VENCER]: [ESTADOS_CONTRATO_COMERCIAL.VIGENTE, ESTADOS_CONTRATO_COMERCIAL.VENCIDO, ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO],
  [ESTADOS_CONTRATO_COMERCIAL.VENCIDO]: [ESTADOS_CONTRATO_COMERCIAL.VIGENTE, ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO],
  [ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO]: [],
}, { label: 'Contrato' });

const TIPOS_CARPETA = new Set(['carpeta', 'expediente']);
const ESTADOS_CARP_SET = new Set(Object.values(ESTADOS_CARPETA));
const CATEGORIAS_CLAUSULA = new Set(['comercial', 'confidencialidad', 'servicios', 'garantia', 'penalidades', 'laboral']);
const TIPOS_PLANTILLA = new Set(['contrato', 'anexo', 'informe', 'acta']);
const TIPOS_CONTRATO = new Set(['venta_servicios', 'suministro_compra', 'fazon_taller', 'confidencialidad', 'acuerdo_marco']);
const FRECUENCIAS = new Set(['unico', 'mensual', 'trimestral', 'por_hito']);

const cut10 = (v) => String(v || '').trim().slice(0, 10);
const toId = (v) => (v ? Number(v) : null);

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function safeParseIds(raw) {
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : (Array.isArray(raw) ? raw : []);
    return Array.isArray(arr) ? arr.map(Number).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function addDaysIso(iso, days) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days)).toISOString().slice(0, 10);
}

/**
 * Expedientes y carpetas jerárquicas (`carpetas`).
 * Servicio stateless: solo almacena repositorios inyectados.
 */
export class CarpetaExpedienteService {
  constructor(deps = {}) {
    this.carpetaRepo = deps.carpetaRepo || new BaseRepository({ model: MODELS.carpetas });
    this.contratoRepo = deps.contratoRepo || new BaseRepository({ model: MODELS.contratos });
    this.docRepo = deps.docRepo || new BaseRepository({ model: MODELS.proyecto_documentos });
    this.hojaRepo = deps.hojaRepo || new BaseRepository({ model: MODELS.proyecto_hojas });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.adjuntoRepo = deps.adjuntoRepo || new BaseRepository({ table: 'adjuntos' });
  }

  listCarpetas({ tipo, estado, proyecto_id, q } = {}) {
    const qb = this.carpetaRepo.query('c')
      .select('c.*', "COALESCE(ct.nombre, '') as contacto_nombre", "COALESCE(p.nombre, '') as proyecto_nombre", "COALESCE(u.nombre, '') as responsable_nombre")
      .leftJoin('contactos', 'ct', 'ct.id', 'c.contacto_id')
      .leftJoin('proyectos', 'p', 'p.id', 'c.proyecto_id')
      .leftJoin('usuarios', 'u', 'u.id', 'c.responsable_id')
      .orderBy('c.id', 'DESC');
    if (tipo && TIPOS_CARPETA.has(tipo)) qb.where('c.tipo', tipo);
    if (estado && ESTADOS_CARP_SET.has(estado)) qb.where('c.estado', estado);
    if (proyecto_id) qb.where('c.proyecto_id', Number(proyecto_id));
    let rows = qb.all();
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      rows = rows.filter((r) => `${r.codigo} ${r.nombre} ${r.contacto_nombre}`.toLowerCase().includes(term));
    }
    return rows;
  }

  _nextExpCodigo() {
    const year = new Date().getFullYear();
    const prefix = `EXP-${year}-`;
    const max = this.carpetaRepo.query().all()
      .map((c) => String(c.codigo || ''))
      .filter((c) => c.startsWith(prefix))
      .reduce((m, c) => Math.max(m, Number(c.slice(prefix.length)) || 0), 0);
    return `${prefix}${String(max + 1).padStart(3, '0')}`;
  }

  _assertNoCycle(parentId, selfId) {
    const seen = new Set([selfId]);
    let cur = parentId;
    while (cur) {
      if (seen.has(cur)) throw badRequest('El árbol de carpetas no puede contener ciclos.');
      seen.add(cur);
      cur = this.carpetaRepo.findById(cur)?.parent_id || null;
    }
  }

  createCarpeta(b, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre de la carpeta/expediente es obligatorio.');
    const tipo = TIPOS_CARPETA.has(b.tipo) ? b.tipo : 'carpeta';
    const parentId = toId(b.parent_id);
    if (parentId && !this.carpetaRepo.findById(parentId)) throw badRequest('La carpeta padre no existe.');

    const payload = {
      parent_id: parentId,
      nombre,
      tipo,
      codigo: String(b.codigo || '').trim() || (tipo === 'expediente' ? this._nextExpCodigo() : ''),
      proyecto_id: toId(b.proyecto_id),
      contacto_id: toId(b.contacto_id),
      estado: ESTADOS_CARP_SET.has(b.estado) ? b.estado : ESTADOS_CARPETA.ABIERTO,
      responsable_id: toId(b.responsable_id) || user?.id || null,
    };
    this.carpetaRepo.validate(payload);
    return this.carpetaRepo.create(payload, user);
  }

  updateCarpeta(id, b, user = null) {
    const ex = this.carpetaRepo.findById(Number(id));
    if (!ex) return false;
    const parentId = b.parent_id !== undefined ? toId(b.parent_id) : ex.parent_id;
    if (parentId) {
      if (parentId === ex.id) throw badRequest('Una carpeta no puede ser hija de sí misma.');
      if (!this.carpetaRepo.findById(parentId)) throw badRequest('La carpeta padre no existe.');
      this._assertNoCycle(parentId, ex.id);
    }
    const payload = {
      parent_id: parentId,
      nombre: b.nombre !== undefined ? (String(b.nombre).trim() || ex.nombre) : ex.nombre,
      tipo: b.tipo !== undefined && TIPOS_CARPETA.has(b.tipo) ? b.tipo : ex.tipo,
      codigo: b.codigo !== undefined ? String(b.codigo || '').trim() : ex.codigo,
      proyecto_id: b.proyecto_id !== undefined ? toId(b.proyecto_id) : ex.proyecto_id,
      contacto_id: b.contacto_id !== undefined ? toId(b.contacto_id) : ex.contacto_id,
      estado: b.estado !== undefined && ESTADOS_CARP_SET.has(b.estado) ? b.estado : ex.estado,
      responsable_id: b.responsable_id !== undefined ? toId(b.responsable_id) : ex.responsable_id,
    };
    this.carpetaRepo.validate(payload, { partial: true });
    this.carpetaRepo.update(ex.id, payload, user);
    return true;
  }

  deleteCarpeta(id) {
    return this.carpetaRepo.delete(Number(id));
  }

  /** Contenido unificado dentro de un expediente o carpeta. */
  getContenido(id) {
    const carpeta = this.carpetaRepo.findById(Number(id));
    if (!carpeta) return null;
    const contratos = this.contratoRepo.query().where('carpeta_id', carpeta.id).all();
    const adjuntos = this.adjuntoRepo.query().where('entidad_tipo', 'carpeta').where('entidad_id', carpeta.id).all();
    const tareas = this.tareaRepo.query().where('referencia_tipo', REFERENCIAS_TIPO.EXPEDIENTE).where('referencia_id', carpeta.id).all();
    const subcarpetas = this.carpetaRepo.query().where('parent_id', carpeta.id).all();
    const documentos = carpeta.proyecto_id ? this.docRepo.query().where('proyecto_id', carpeta.proyecto_id).all() : [];
    const hojas = carpeta.proyecto_id ? this.hojaRepo.query().where('proyecto_id', carpeta.proyecto_id).all() : [];
    return { carpeta, subcarpetas, contratos, adjuntos, tareas, documentos, hojas };
  }
}

/**
 * Biblioteca de cláusulas, plantillas y motor de ensamblado con variables `{{...}}`.
 */
export class DocumentAssemblerService {
  constructor(deps = {}) {
    this.clausulaRepo = deps.clausulaRepo || new BaseRepository({ model: MODELS.documento_clausulas });
    this.plantillaRepo = deps.plantillaRepo || new BaseRepository({ model: MODELS.documento_plantillas });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ table: 'contactos' });
    this.empresaRepo = deps.empresaRepo || new BaseRepository({ table: 'empresas' });
  }

  listClausulas({ categoria } = {}) {
    const qb = this.clausulaRepo.query().orderBy('orden', 'ASC').orderBy('id', 'ASC');
    if (categoria && CATEGORIAS_CLAUSULA.has(categoria)) qb.where('categoria', categoria);
    return qb.all();
  }

  createClausula(b, user = null) {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw badRequest('El título de la cláusula es obligatorio.');
    const payload = {
      codigo: String(b.codigo || '').trim(),
      titulo,
      categoria: CATEGORIAS_CLAUSULA.has(b.categoria) ? b.categoria : 'comercial',
      contenido_html: sanitizeRichHtml(b.contenido_html || ''),
      obligatoria: b.obligatoria ? 1 : 0,
      orden: Number(b.orden) || 0,
    };
    this.clausulaRepo.validate(payload);
    return this.clausulaRepo.create(payload, user);
  }

  updateClausula(id, b, user = null) {
    const ex = this.clausulaRepo.findById(Number(id));
    if (!ex) return false;
    const payload = {
      codigo: b.codigo !== undefined ? String(b.codigo || '').trim() : ex.codigo,
      titulo: b.titulo !== undefined ? (String(b.titulo).trim() || ex.titulo) : ex.titulo,
      categoria: b.categoria !== undefined && CATEGORIAS_CLAUSULA.has(b.categoria) ? b.categoria : ex.categoria,
      contenido_html: b.contenido_html !== undefined ? sanitizeRichHtml(b.contenido_html) : ex.contenido_html,
      obligatoria: b.obligatoria !== undefined ? (b.obligatoria ? 1 : 0) : ex.obligatoria,
      orden: b.orden !== undefined ? (Number(b.orden) || 0) : ex.orden,
    };
    this.clausulaRepo.update(ex.id, payload, user);
    return true;
  }

  deleteClausula(id) { return this.clausulaRepo.delete(Number(id)); }

  listPlantillas() {
    return this.plantillaRepo.query().orderBy('id', 'DESC').all().map((p) => ({
      ...p,
      clausulas_ids: safeParseIds(p.clausulas_ids_json),
    }));
  }

  createPlantilla(b, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre de la plantilla es obligatorio.');
    const ids = safeParseIds(b.clausulas_ids ?? b.clausulas_ids_json);
    const payload = {
      nombre,
      tipo_documento: TIPOS_PLANTILLA.has(b.tipo_documento) ? b.tipo_documento : 'contrato',
      cuerpo_html: sanitizeRichHtml(b.cuerpo_html || ''),
      clausulas_ids_json: JSON.stringify(ids),
    };
    this.plantillaRepo.validate(payload);
    return this.plantillaRepo.create(payload, user);
  }

  updatePlantilla(id, b, user = null) {
    const ex = this.plantillaRepo.findById(Number(id));
    if (!ex) return false;
    const ids = b.clausulas_ids !== undefined || b.clausulas_ids_json !== undefined
      ? JSON.stringify(safeParseIds(b.clausulas_ids ?? b.clausulas_ids_json))
      : ex.clausulas_ids_json;
    this.plantillaRepo.update(ex.id, {
      nombre: b.nombre !== undefined ? (String(b.nombre).trim() || ex.nombre) : ex.nombre,
      tipo_documento: b.tipo_documento !== undefined && TIPOS_PLANTILLA.has(b.tipo_documento) ? b.tipo_documento : ex.tipo_documento,
      cuerpo_html: b.cuerpo_html !== undefined ? sanitizeRichHtml(b.cuerpo_html) : ex.cuerpo_html,
      clausulas_ids_json: ids,
    }, user);
    return true;
  }

  deletePlantilla(id) { return this.plantillaRepo.delete(Number(id)); }

  /** Resuelve plantilla + cláusulas + variables `{{cliente.*}}`, `{{empresa.*}}`, `{{contrato.*}}`, `{{fecha_hoy}}` y `variables` extra del llamador (p. ej. `{{sociedad.*}}` de Legal, §37). */
  ensamblarHtml({ plantilla_id = null, cuerpo_html = '', clausulas_ids = null, contacto_id = null, contrato = {}, variables = {} } = {}) {
    const plt = plantilla_id ? this.plantillaRepo.findById(Number(plantilla_id)) : null;
    const baseHtml = cuerpo_html || plt?.cuerpo_html || '';
    const ids = clausulas_ids ? safeParseIds(clausulas_ids) : safeParseIds(plt?.clausulas_ids_json);

    const clausulasAll = ids.length ? this.clausulaRepo.query().whereIn('id', ids).all() : [];
    const byId = new Map(clausulasAll.map((c) => [c.id, c]));
    const clausulasHtml = ids.map((cid) => byId.get(cid)).filter(Boolean)
      .map((c) => `<h3>${escHtml(c.titulo)}</h3>${c.contenido_html || ''}`)
      .join('');

    const contacto = contacto_id ? this.contactoRepo.findById(Number(contacto_id)) : null;
    const empresa = this.empresaRepo.query().where('activa', 1).first() || this.empresaRepo.query().first() || {};

    const vars = {
      fecha_hoy: new Date().toISOString().slice(0, 10),
      'cliente.nombre': contacto?.nombre || '',
      'cliente.razon_social': contacto?.razon_social || contacto?.nombre || '',
      'cliente.cuit': contacto?.cuit || '',
      'cliente.direccion': contacto?.direccion || '',
      'contacto.nombre': contacto?.nombre || '',
      'contacto.razon_social': contacto?.razon_social || contacto?.nombre || '',
      'contacto.cuit': contacto?.cuit || '',
      'contacto.direccion': contacto?.direccion || '',
      'empresa.nombre': empresa?.nombre_fantasia || empresa?.razon_social || empresa?.nombre || '',
      'empresa.razon_social': empresa?.razon_social || empresa?.nombre || '',
      'empresa.cuit': empresa?.cuit || '',
      'contrato.numero': contrato?.numero || '',
      'contrato.titulo': contrato?.titulo || '',
      'contrato.monto_total': contrato?.monto_total ?? '',
      'contrato.fecha_inicio': contrato?.fecha_inicio || '',
      'contrato.fecha_fin': contrato?.fecha_fin || '',
      ...variables,
    };

    const raw = `${baseHtml}${clausulasHtml}`;
    const resolved = raw.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, key) => escHtml(vars[key] ?? ''));
    return sanitizeRichHtml(resolved);
  }
}

/**
 * Contratos comerciales (`contratos` + `CONTRATO_SM`), alertas de vencimiento y facturación vía `domainBus`.
 */
export class ContratoService {
  constructor(deps = {}) {
    this.contratoRepo = deps.contratoRepo || new BaseRepository({ model: MODELS.contratos });
    this.assembler = deps.assembler || new DocumentAssemblerService();
    this.tareaService = deps.tareaService || new TareaService();
    this.domainBus = deps.domainBus || domainBus;
  }

  listContratos({ estado, tipo, carpeta_id, contacto_id, q } = {}) {
    const qb = this.contratoRepo.query('c')
      .select('c.*', "COALESCE(ct.nombre, '') as contacto_nombre", "COALESCE(p.nombre, '') as proyecto_nombre", "COALESCE(ca.nombre, '') as carpeta_nombre")
      .leftJoin('contactos', 'ct', 'ct.id', 'c.contacto_id')
      .leftJoin('proyectos', 'p', 'p.id', 'c.proyecto_id')
      .leftJoin('carpetas', 'ca', 'ca.id', 'c.carpeta_id')
      .orderBy('c.id', 'DESC');
    if (estado) qb.where('c.estado', estado);
    if (tipo && TIPOS_CONTRATO.has(tipo)) qb.where('c.tipo', tipo);
    if (carpeta_id) qb.where('c.carpeta_id', Number(carpeta_id));
    if (contacto_id) qb.where('c.contacto_id', Number(contacto_id));
    let rows = qb.all();
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      rows = rows.filter((r) => `${r.numero} ${r.titulo} ${r.contacto_nombre}`.toLowerCase().includes(term));
    }
    return rows;
  }

  getContrato(id) {
    return this.listContratos().find((c) => c.id === Number(id)) || null;
  }

  _nextNumero() {
    const year = new Date().getFullYear();
    const prefix = `CTR-${year}-`;
    const max = this.contratoRepo.query().all()
      .map((c) => String(c.numero || ''))
      .filter((n) => n.startsWith(prefix))
      .reduce((m, n) => Math.max(m, Number(n.slice(prefix.length)) || 0), 0);
    return `${prefix}${String(max + 1).padStart(3, '0')}`;
  }

  createContrato(b, user = null) {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw badRequest('El título del contrato es obligatorio.');

    return this.contratoRepo.transaction(() => {
      const numero = String(b.numero || '').trim() || this._nextNumero();
      if (this.contratoRepo.query().where('numero', numero).first()) {
        throw badRequest(`Ya existe un contrato con el número ${numero}.`);
      }
      const plantillaId = toId(b.plantilla_id);
      const contactoId = toId(b.contacto_id);
      const html = b.documento_html
        ? sanitizeRichHtml(b.documento_html)
        : (plantillaId ? this.assembler.ensamblarHtml({
          plantilla_id: plantillaId,
          contacto_id: contactoId,
          contrato: { numero, titulo, monto_total: b.monto_total || 0, fecha_inicio: cut10(b.fecha_inicio), fecha_fin: cut10(b.fecha_fin) },
        }) : '');

      const payload = {
        numero,
        titulo,
        tipo: TIPOS_CONTRATO.has(b.tipo) ? b.tipo : 'venta_servicios',
        contacto_id: contactoId,
        proyecto_id: toId(b.proyecto_id),
        carpeta_id: toId(b.carpeta_id),
        plantilla_id: plantillaId,
        estado: ESTADOS_CONTRATO_COMERCIAL.BORRADOR,
        fecha_inicio: cut10(b.fecha_inicio),
        fecha_fin: cut10(b.fecha_fin),
        renovacion_automatica: b.renovacion_automatica ? 1 : 0,
        dias_preaviso: Math.max(0, Number(b.dias_preaviso ?? 30) || 0),
        moneda: String(b.moneda || 'ARS').trim() || 'ARS',
        monto_total: Math.max(0, Number(b.monto_total) || 0),
        frecuencia_facturacion: FRECUENCIAS.has(b.frecuencia_facturacion) ? b.frecuencia_facturacion : 'unico',
        documento_html: html,
        responsable_id: toId(b.responsable_id) || user?.id || null,
      };
      this.contratoRepo.validate(payload);
      return this.contratoRepo.create(payload, user);
    });
  }

  updateContrato(id, b, user = null) {
    return this.contratoRepo.transaction(() => {
      const ex = this.contratoRepo.findById(Number(id));
      if (!ex) return false;
      const nextEstado = b.estado !== undefined ? b.estado : ex.estado;
      CONTRATO_SM.assertTransition(ex.estado, nextEstado, { allowSame: true });

      const pick = (k, val) => (b[k] !== undefined ? val : ex[k]);
      const payload = {
        titulo: b.titulo !== undefined ? (String(b.titulo).trim() || ex.titulo) : ex.titulo,
        tipo: b.tipo !== undefined && TIPOS_CONTRATO.has(b.tipo) ? b.tipo : ex.tipo,
        contacto_id: pick('contacto_id', toId(b.contacto_id)),
        proyecto_id: pick('proyecto_id', toId(b.proyecto_id)),
        carpeta_id: pick('carpeta_id', toId(b.carpeta_id)),
        plantilla_id: pick('plantilla_id', toId(b.plantilla_id)),
        estado: nextEstado,
        fecha_inicio: pick('fecha_inicio', cut10(b.fecha_inicio)),
        fecha_fin: pick('fecha_fin', cut10(b.fecha_fin)),
        renovacion_automatica: b.renovacion_automatica !== undefined ? (b.renovacion_automatica ? 1 : 0) : ex.renovacion_automatica,
        dias_preaviso: b.dias_preaviso !== undefined ? Math.max(0, Number(b.dias_preaviso) || 0) : ex.dias_preaviso,
        moneda: b.moneda !== undefined ? (String(b.moneda).trim() || 'ARS') : ex.moneda,
        monto_total: b.monto_total !== undefined ? Math.max(0, Number(b.monto_total) || 0) : ex.monto_total,
        frecuencia_facturacion: b.frecuencia_facturacion !== undefined && FRECUENCIAS.has(b.frecuencia_facturacion) ? b.frecuencia_facturacion : ex.frecuencia_facturacion,
        documento_html: b.documento_html !== undefined ? sanitizeRichHtml(b.documento_html) : ex.documento_html,
        responsable_id: pick('responsable_id', toId(b.responsable_id)),
      };
      this.contratoRepo.validate(payload, { partial: true });
      this.contratoRepo.update(ex.id, payload, user);
      return true;
    });
  }

  deleteContrato(id) {
    const ex = this.contratoRepo.findById(Number(id));
    if (!ex) return false;
    if (ex.estado !== ESTADOS_CONTRATO_COMERCIAL.BORRADOR) {
      throw badRequest('Solo se pueden eliminar contratos en estado Borrador.');
    }
    return this.contratoRepo.delete(ex.id);
  }

  /**
   * Job diario de vencimientos (§37): Vigente→Por Vencer dentro de
   * `dias_preaviso`, y Por Vencer (o Vigente saltado)→Vencido al pasar
   * `fecha_fin`, con tarea automática la primera vez. Devuelve las
   * transiciones de esta corrida.
   */
  detectarAlertasVencimiento(user = null, { hoy = null } = {}) {
    const hoyStr = String(hoy || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const vigentes = this.contratoRepo.query()
      .whereIn('estado', [ESTADOS_CONTRATO_COMERCIAL.VIGENTE, ESTADOS_CONTRATO_COMERCIAL.POR_VENCER])
      .limit(100000).all();
    const alertas = [];
    for (const c of vigentes) {
      if (!c.fecha_fin) continue;
      const limite = addDaysIso(hoyStr, Number(c.dias_preaviso || 30));
      if (c.fecha_fin <= limite) {
        const nextEstado = c.fecha_fin < hoyStr ? ESTADOS_CONTRATO_COMERCIAL.VENCIDO : ESTADOS_CONTRATO_COMERCIAL.POR_VENCER;
        if (nextEstado === c.estado) continue;
        this.contratoRepo.update(c.id, { estado: nextEstado }, user);
        const yaTieneTarea = this.tareaService.listTareas({
          referencia_tipo: REFERENCIAS_TIPO.CONTRATO,
          referencia_id: c.id,
        }).length > 0;
        if (!yaTieneTarea) {
          this.tareaService.createTarea({
            titulo: `Revisar renovación/vencimiento contrato ${c.numero}`,
            prioridad: 'Alta',
            proyecto_id: c.proyecto_id || null,
            contacto_id: c.contacto_id || null,
            responsable_id: c.responsable_id || user?.id || null,
            fecha_vencimiento: c.fecha_fin,
            referencia_tipo: REFERENCIAS_TIPO.CONTRATO,
            referencia_id: c.id,
          }, user);
        }
        alertas.push({ id: c.id, numero: c.numero, estado: nextEstado });
      }
    }
    return alertas;
  }

  /** Genera un borrador de Venta desde el contrato vía `domainBus` (sin ciclos DAG). */
  facturarContrato(id, { monto = null, descripcion = '' } = {}, user = null) {
    const c = this.contratoRepo.findById(Number(id));
    if (!c) throw badRequest('Contrato no encontrado.', 404);
    if (!c.contacto_id) throw badRequest('El contrato debe tener un cliente/contacto asignado.');
    const importe = Number(monto ?? c.monto_total ?? 0);
    if (importe <= 0) throw badRequest('El importe a facturar debe ser mayor a cero.');

    const result = { venta_id: null };
    this.domainBus.emit('contrato.facturar', {
      contrato: c,
      monto: importe,
      descripcion: descripcion || `Cuota / Hito contrato ${c.numero} · ${c.titulo}`,
      user,
      result,
    });
    if (!result.venta_id) throw badRequest('No se pudo generar el borrador de venta del contrato.');
    return { venta_id: result.venta_id };
  }
}

export const defaultCarpetaExpedienteService = new CarpetaExpedienteService();
export const defaultDocumentAssemblerService = new DocumentAssemblerService();
export const defaultContratoService = new ContratoService();
