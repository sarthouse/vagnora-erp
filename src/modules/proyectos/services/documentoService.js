import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_DOCUMENTO_PROYECTO, TIPOS_DOCUMENTO_PROYECTO } from '../../../core/stateMachine.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { MODELS } from '../../../db/models.js';
import { ProyectoService } from './proyectoService.js';

export const DOCUMENTO_PROYECTO_SM = createStateMachine({
  [ESTADOS_DOCUMENTO_PROYECTO.BORRADOR]: [ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO],
  [ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO]: [ESTADOS_DOCUMENTO_PROYECTO.BORRADOR],
}, { label: 'Documento de Proyecto' });

const TIPOS_VALIDOS = new Set(Object.values(TIPOS_DOCUMENTO_PROYECTO));
const cut10 = (v) => String(v || '').trim().slice(0, 10);
const toId = (v) => (v ? Number(v) : null);

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function safeParseMetricas(raw) {
  try {
    return typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {});
  } catch {
    return {};
  }
}

/**
 * Informes escritos, artículos wiki, minutas y guías de proyectos.
 * Servicio stateless: solo conserva repositorios/servicios inyectados.
 */
export class ProyectoDocumentoService {
  constructor(deps = {}) {
    this.docRepo = deps.docRepo || new BaseRepository({ model: MODELS.proyecto_documentos });
    this.versionRepo = deps.versionRepo || new BaseRepository({ model: MODELS.documento_versiones });
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.tiempoRepo = deps.tiempoRepo || new BaseRepository({ model: MODELS.tarea_tiempos });
    this.proyectoService = deps.proyectoService || new ProyectoService({
      proyectoRepo: this.proyectoRepo,
      tareaRepo: this.tareaRepo,
      tiempoRepo: this.tiempoRepo,
    });
  }

  /**
   * Calcula snapshot automático de métricas del proyecto en un período dado.
   */
  generarSnapshotMetricas({ proyecto_id, periodo_desde = '', periodo_hasta = '' } = {}) {
    const pid = toId(proyecto_id);
    if (!pid) return {};
    const pry = this.proyectoRepo.findById(pid);
    if (!pry) throw badRequest('El proyecto indicado no existe.', 404);

    let tareas = this.tareaRepo.query().where('proyecto_id', pid).all();
    let tiempos = this.tiempoRepo.query().where('proyecto_id', pid).all();
    const desde = cut10(periodo_desde);
    const hasta = cut10(periodo_hasta);

    if (desde) {
      tiempos = tiempos.filter((t) => cut10(t.fecha) >= desde);
      tareas = tareas.filter((t) => !t.fecha_vencimiento || cut10(t.fecha_vencimiento) >= desde);
    }
    if (hasta) {
      tiempos = tiempos.filter((t) => cut10(t.fecha) <= hasta);
      tareas = tareas.filter((t) => !t.fecha_inicio || cut10(t.fecha_inicio) <= hasta);
    }

    return {
      ...this.proyectoService.calcularMetricas(tareas, tiempos, pry.presupuesto_horas),
      proyecto_codigo: pry.codigo,
      proyecto_nombre: pry.nombre,
      generado_en: new Date().toISOString().slice(0, 10),
    };
  }

  listDocumentos({ proyecto_id, tipo, estado, q } = {}) {
    const qb = this.docRepo.query('d')
      .select('d.*', "COALESCE(u.nombre, '') as autor_nombre", "COALESCE(p.nombre, '') as proyecto_nombre", "COALESCE(p.codigo, '') as proyecto_codigo")
      .leftJoin('usuarios', 'u', 'u.id', 'd.autor_id')
      .leftJoin('proyectos', 'p', 'p.id', 'd.proyecto_id')
      .orderBy('d.id', 'DESC');
    if (proyecto_id === 'general') qb.whereNull('d.proyecto_id');
    else if (proyecto_id) qb.where('d.proyecto_id', Number(proyecto_id));
    if (tipo && TIPOS_VALIDOS.has(tipo)) qb.where('d.tipo', tipo);
    if (estado) qb.where('d.estado', estado);

    let rows = qb.all().map((r) => ({ ...r, metricas: safeParseMetricas(r.metricas_json) }));
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      rows = rows.filter((r) => `${r.titulo} ${r.proyecto_nombre} ${r.autor_nombre}`.toLowerCase().includes(term));
    }
    return rows;
  }

  getDocumento(id) {
    const row = this.docRepo.query('d')
      .select('d.*', "COALESCE(u.nombre, '') as autor_nombre", "COALESCE(p.nombre, '') as proyecto_nombre", "COALESCE(p.codigo, '') as proyecto_codigo")
      .leftJoin('usuarios', 'u', 'u.id', 'd.autor_id')
      .leftJoin('proyectos', 'p', 'p.id', 'd.proyecto_id')
      .where('d.id', Number(id))
      .get();
    if (!row) return null;
    return { ...row, metricas: safeParseMetricas(row.metricas_json) };
  }

  _assertNoCycle(parentId, selfId) {
    const seen = new Set([selfId]);
    let cursor = parentId;
    while (cursor) {
      if (seen.has(cursor)) throw badRequest('El árbol de documentos no puede contener ciclos.');
      seen.add(cursor);
      cursor = this.docRepo.findById(cursor)?.parent_id || null;
    }
  }

  createDocumento(b, user = null) {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw badRequest('El título del documento es obligatorio.');

    return this.docRepo.transaction(() => {
      const proyectoId = toId(b.proyecto_id);
      if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);
      const parentId = toId(b.parent_id);
      if (parentId && !this.docRepo.findById(parentId)) throw badRequest('El documento padre no existe.');

      const tipo = TIPOS_VALIDOS.has(b.tipo) ? b.tipo : TIPOS_DOCUMENTO_PROYECTO.ARTICULO;
      const periodoDesde = cut10(b.periodo_desde);
      const periodoHasta = cut10(b.periodo_hasta);
      const metricas = b.metricas_json !== undefined
        ? safeParseMetricas(b.metricas_json)
        : (tipo === TIPOS_DOCUMENTO_PROYECTO.INFORME && proyectoId
          ? this.generarSnapshotMetricas({ proyecto_id: proyectoId, periodo_desde: periodoDesde, periodo_hasta: periodoHasta })
          : {});

      const payload = {
        proyecto_id: proyectoId,
        parent_id: parentId,
        tipo,
        titulo,
        contenido_html: sanitizeRichHtml(b.contenido_html || ''),
        metricas_json: JSON.stringify(metricas),
        periodo_desde: periodoDesde,
        periodo_hasta: periodoHasta,
        estado: b.estado === ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO
          ? ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO
          : ESTADOS_DOCUMENTO_PROYECTO.BORRADOR,
        autor_id: user?.id || toId(b.autor_id),
      };
      this.docRepo.validate(payload);
      const docId = this.docRepo.create(payload, user);
      this._registrarVersion(this.docRepo.findById(docId), user);
      return docId;
    });
  }

  /**
   * Versionado (§37): cada guardado con cambio de contenido deja snapshot
   * numerado (autor y fecha vía timestamps del repo). La versión 1 nace
   * con el documento; restaurar una versión vuelve a su contenido creando
   * una versión nueva (la historia nunca se reescribe).
   */
  _registrarVersion(doc, user = null) {
    if (!doc) return null;
    const previas = this.versionRepo.query()
      .where('entidad_tipo', 'proyecto_documento')
      .where('entidad_id', Number(doc.id))
      .orderBy('version', 'DESC').get();
    const esMismoContenido = previas
      && String(previas.contenido_html || '') === String(doc.contenido_html || '');
    if (esMismoContenido) return previas;
    const versionId = this.versionRepo.create({
      entidad_tipo: 'proyecto_documento',
      entidad_id: Number(doc.id),
      version: Number(previas?.version || 0) + 1,
      titulo: String(doc.titulo || ''),
      contenido_html: String(doc.contenido_html || ''),
      autor_id: user?.id || doc.autor_id || null,
      autor_nombre: String(user?.nombre || user?.username || ''),
    }, user);
    return this.versionRepo.findById(versionId);
  }

  listVersiones(documentoId) {
    return this.versionRepo.query()
      .where('entidad_tipo', 'proyecto_documento')
      .where('entidad_id', Number(documentoId))
      .orderBy('version', 'DESC').orderBy('id', 'DESC')
      .limit(500).all();
  }

  getVersion(versionId) {
    return this.versionRepo.findById(Number(versionId)) || null;
  }

  restaurarVersion(documentoId, versionId, user = null) {
    const version = this.versionRepo.findById(Number(versionId));
    if (!version || version.entidad_tipo !== 'proyecto_documento' || Number(version.entidad_id) !== Number(documentoId)) {
      throw badRequest('La versión indicada no pertenece al documento.', 404);
    }
    const ok = this.updateDocumento(documentoId, { contenido_html: version.contenido_html }, user);
    if (!ok) throw badRequest('Documento no encontrado.', 404);
    return this.docRepo.findById(Number(documentoId));
  }

  updateDocumento(id, b, user = null) {
    return this.docRepo.transaction(() => {
      const ex = this.docRepo.findById(Number(id));
      if (!ex) return false;

      const nextEstado = b.estado !== undefined ? b.estado : ex.estado;
      DOCUMENTO_PROYECTO_SM.assertTransition(ex.estado, nextEstado, { allowSame: true });

      const pick = (k, val) => (b[k] !== undefined ? val : ex[k]);
      const proyectoId = pick('proyecto_id', toId(b.proyecto_id));
      if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);

      const parentId = pick('parent_id', toId(b.parent_id));
      if (parentId) {
        if (parentId === ex.id) throw badRequest('Un documento no puede ser hijo de sí mismo.');
        if (!this.docRepo.findById(parentId)) throw badRequest('El documento padre no existe.');
        this._assertNoCycle(parentId, ex.id);
      }

      const tipo = b.tipo !== undefined && TIPOS_VALIDOS.has(b.tipo) ? b.tipo : ex.tipo;
      const periodoDesde = pick('periodo_desde', cut10(b.periodo_desde));
      const periodoHasta = pick('periodo_hasta', cut10(b.periodo_hasta));

      let metricasJson = ex.metricas_json;
      if (b.metricas_json !== undefined) {
        metricasJson = JSON.stringify(safeParseMetricas(b.metricas_json));
      } else if (b.refrescar_metricas && proyectoId) {
        metricasJson = JSON.stringify(this.generarSnapshotMetricas({ proyecto_id: proyectoId, periodo_desde: periodoDesde, periodo_hasta: periodoHasta }));
      }

      const payload = {
        proyecto_id: proyectoId,
        parent_id: parentId,
        tipo,
        titulo: b.titulo !== undefined ? (String(b.titulo).trim() || ex.titulo) : ex.titulo,
        contenido_html: b.contenido_html !== undefined ? sanitizeRichHtml(b.contenido_html) : ex.contenido_html,
        metricas_json: metricasJson,
        periodo_desde: periodoDesde,
        periodo_hasta: periodoHasta,
        estado: nextEstado,
      };
      this.docRepo.validate(payload, { partial: true });
      this.docRepo.update(ex.id, payload, user);
      if (payload.contenido_html !== undefined && String(payload.contenido_html || '') !== String(ex.contenido_html || '')) {
        this._registrarVersion(this.docRepo.findById(ex.id), user);
      }
      return true;
    });
  }

  publicarDocumento(id, user = null) {
    const ex = this.docRepo.findById(Number(id));
    if (!ex) return false;
    return this.updateDocumento(id, {
      estado: ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO,
      refrescar_metricas: ex.tipo === TIPOS_DOCUMENTO_PROYECTO.INFORME,
    }, user);
  }

  deleteDocumento(id) {
    return this.docRepo.transaction(() => {
      const ex = this.docRepo.findById(Number(id));
      if (!ex) return false;
      if (ex.estado === ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO) {
        throw badRequest('No se puede eliminar un documento Publicado. Pasalo a Borrador primero.');
      }
      for (const v of this.listVersiones(ex.id)) this.versionRepo.delete(v.id);
      return this.docRepo.delete(ex.id);
    });
  }
}

export const defaultProyectoDocumentoService = new ProyectoDocumentoService();
