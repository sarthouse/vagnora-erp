import { BaseRepository } from '../../../core/BaseRepository.js';
import { ESTADOS_TAREA } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { domainBus } from '../../../core/eventBus.js';

const ESTADOS_VALIDOS = new Set(Object.values({
  PENDIENTE: ESTADOS_TAREA.PENDIENTE,
  EN_PROCESO: ESTADOS_TAREA.EN_PROCESO,
  EN_REVISION: ESTADOS_TAREA.EN_REVISION,
  COMPLETADA: ESTADOS_TAREA.COMPLETADA,
  CANCELADA: ESTADOS_TAREA.CANCELADA,
}));
const ESTADOS_CERRADOS = new Set([ESTADOS_TAREA.COMPLETADA, ESTADOS_TAREA.CANCELADA]);
const PRIORIDADES_VALIDAS = new Set(['Baja', 'Media', 'Alta', 'Urgente']);
const RECURRENCIAS_VALIDAS = new Set(['diaria', 'semanal', 'mensual']);

function sumarRecurrenciaIso(iso, recurrencia) {
  const base = cut10(iso) || hoyIso();
  if (recurrencia === 'diaria') return addDaysIso(base, 1);
  if (recurrencia === 'semanal') return addDaysIso(base, 7);
  if (recurrencia === 'mensual') {
    const [y, m, d] = base.split('-').map(Number);
    const destino = new Date(Date.UTC(y || 2026, (m || 1), 1));
    const diasMes = new Date(Date.UTC(destino.getUTCFullYear(), destino.getUTCMonth() + 1, 0)).getUTCDate();
    destino.setUTCDate(Math.min(d || 1, diasMes));
    return destino.toISOString().slice(0, 10);
  }
  return base;
}

const hoyIso = () => new Date().toISOString().slice(0, 10);
const cut10 = (v) => String(v || '').slice(0, 10);
const toId = (v) => (v ? Number(v) : null);
const toHours = (v) => Math.max(0, Number(v) || 0);

function addDaysIso(iso, days) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days)).toISOString().slice(0, 10);
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

const TAREA_SELECT = [
  't.*',
  "COALESCE(u.nombre, 'Sin asignar') as responsable_nombre",
  "COALESCE(c.nombre, '') as contacto_nombre",
  "COALESCE(p.nombre, '') as proyecto_nombre",
  "COALESCE(h.nombre, '') as hito_nombre",
];

/**
 * Tareas (contextuales y de proyecto): subtareas, dependencias, horas y filtros de productividad.
 * Servicio stateless: solo guarda repositorios inyectados.
 */
export function normalizarEtiquetas(valor) {
  let lista = [];
  if (Array.isArray(valor)) lista = valor;
  else if (typeof valor === 'string') {
    try { const parsed = JSON.parse(valor); if (Array.isArray(parsed)) lista = parsed; } catch { lista = valor.split(','); }
  }
  const limpias = lista.map((e) => String(e || '').trim().slice(0, 24)).filter(Boolean);
  return [...new Set(limpias)].slice(0, 8);
}

export function parseEtiquetas(json) {
  return normalizarEtiquetas(json);
}

export function normalizarChecklist(valor) {
  let lista = [];
  if (Array.isArray(valor)) lista = valor;
  else if (typeof valor === 'string') {
    try { const parsed = JSON.parse(valor); if (Array.isArray(parsed)) lista = parsed; } catch { lista = []; }
  }
  return lista.slice(0, 30).map((it) => ({
    texto: String(it?.texto || '').trim().slice(0, 140),
    hecho: Boolean(it?.hecho),
  })).filter((it) => it.texto);
}

export function parseChecklist(json) {
  return normalizarChecklist(json);
}

export class TareaService {
  constructor(deps = {}) {
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.seguidorRepo = deps.seguidorRepo || new BaseRepository({ model: MODELS.tarea_seguidores });
    this.usuarioRepo = deps.usuarioRepo || new BaseRepository({ table: 'usuarios' });
  }

  listResponsables() {
    return this.usuarioRepo.where('activo', 1).select('id, nombre, username').orderBy('nombre', 'ASC').all();
  }

  _baseQuery() {
    return this.tareaRepo.query('t')
      .select(...TAREA_SELECT)
      .leftJoin('usuarios', 'u', 'u.id', 't.responsable_id')
      .leftJoin('contactos', 'c', 'c.id', 't.contacto_id')
      .leftJoin('proyectos', 'p', 'p.id', 't.proyecto_id')
      .leftJoin('proyecto_hitos', 'h', 'h.id', 't.hito_id');
  }

  /**
   * @param {{ estado?: string, responsable_id?: string|number, vencimiento?: string, q?: string, referencia_tipo?: string,
   *   referencia_id?: string|number, proyecto_id?: string|number, hito_id?: string|number, parent_tarea_id?: string|number,
   *   mi_dia?: boolean, usuario_id?: number }} [opts]
   */
  listTareas({
    estado, responsable_id, vencimiento, q, referencia_tipo, referencia_id,
    proyecto_id, hito_id, parent_tarea_id, mi_dia, usuario_id, etiqueta,
  } = {}) {
    const qb = this._baseQuery().orderBy('t.orden', 'ASC').orderBy('t.id', 'DESC');

    if (estado && ESTADOS_VALIDOS.has(estado)) qb.where('t.estado', estado);
    if (responsable_id === 'sin_asignar') qb.whereNull('t.responsable_id');
    else if (responsable_id) qb.where('t.responsable_id', Number(responsable_id));
    if (referencia_tipo) qb.where('t.referencia_tipo', String(referencia_tipo).trim());
    if (referencia_id) qb.where('t.referencia_id', Number(referencia_id));
    if (proyecto_id === 'sin_proyecto') qb.whereNull('t.proyecto_id');
    else if (proyecto_id) qb.where('t.proyecto_id', Number(proyecto_id));
    if (hito_id) qb.where('t.hito_id', Number(hito_id));
    if (parent_tarea_id === 'raiz') qb.whereNull('t.parent_tarea_id');
    else if (parent_tarea_id) qb.where('t.parent_tarea_id', Number(parent_tarea_id));

    let rows = qb.all();
    const hoy = hoyIso();
    const finSemana = addDaysIso(hoy, 7);
    const abierta = (r) => !ESTADOS_CERRADOS.has(r.estado);

    if (mi_dia && usuario_id) {
      rows = rows.filter((r) => r.responsable_id === Number(usuario_id) && abierta(r)
        && (r.estado === ESTADOS_TAREA.EN_PROCESO || (r.fecha_vencimiento && r.fecha_vencimiento <= hoy)));
    }
    if (vencimiento === 'vencidas') rows = rows.filter((r) => r.fecha_vencimiento && r.fecha_vencimiento < hoy && abierta(r));
    else if (vencimiento === 'hoy') rows = rows.filter((r) => r.fecha_vencimiento === hoy);
    else if (vencimiento === 'semana') rows = rows.filter((r) => r.fecha_vencimiento && r.fecha_vencimiento >= hoy && r.fecha_vencimiento <= finSemana);
    else if (vencimiento === 'sin_fecha') rows = rows.filter((r) => !r.fecha_vencimiento);

    if (etiqueta && String(etiqueta).trim()) {
      const buscada = String(etiqueta).trim().toLowerCase();
      rows = rows.filter((r) => parseEtiquetas(r.etiquetas_json).some((e) => e.toLowerCase() === buscada));
    }
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      rows = rows.filter((r) => String(r.titulo || '').toLowerCase().includes(term)
        || String(r.responsable_nombre || '').toLowerCase().includes(term)
        || String(r.contacto_nombre || '').toLowerCase().includes(term)
        || String(r.proyecto_nombre || '').toLowerCase().includes(term));
    }
    return rows;
  }

  getTareaById(id) {
    const row = this._baseQuery().where('t.id', Number(id)).get();
    if (row) row.seguidores = this.listarSeguidores(row.id);
    return row;
  }

  listarSeguidores(tareaId) {
    return this.seguidorRepo.query().where('tarea_id', Number(tareaId)).all()
      .map((seg) => {
        const u = this.usuarioRepo.findById(Number(seg.usuario_id));
        return { usuario_id: Number(seg.usuario_id), nombre: u?.nombre || u?.username || 'Usuario' };
      });
  }

  _asegurarSeguidor(tareaId, usuarioId) {
    const uidSeg = Number(usuarioId || 0);
    if (!uidSeg) return;
    const ya = this.seguidorRepo.query().where('tarea_id', Number(tareaId)).where('usuario_id', uidSeg).get();
    if (!ya) {
      try { this.seguidorRepo.create({ tarea_id: Number(tareaId), usuario_id: uidSeg, creado_en: new Date().toISOString() }); }
      catch { /* duplicado concurrente: ya sigue la tarea */ }
    }
  }

  seguirTarea(tareaId, usuarioId) {
    if (!this.tareaRepo.findById(Number(tareaId))) throw badRequest('La tarea no existe.');
    this._asegurarSeguidor(tareaId, usuarioId);
    return { sigo: true, seguidores: this.listarSeguidores(tareaId) };
  }

  dejarDeSeguirTarea(tareaId, usuarioId) {
    if (!this.tareaRepo.findById(Number(tareaId))) throw badRequest('La tarea no existe.');
    const fila = this.seguidorRepo.query().where('tarea_id', Number(tareaId)).where('usuario_id', Number(usuarioId)).get();
    if (fila) this.seguidorRepo.delete(fila.id);
    return { sigo: false, seguidores: this.listarSeguidores(tareaId) };
  }

  _destinatariosTarea(tarea) {
    const ids = new Set();
    if (tarea?.responsable_id) ids.add(Number(tarea.responsable_id));
    for (const seg of this.listarSeguidores(tarea.id)) ids.add(Number(seg.usuario_id));
    return [...ids];
  }

  _emitirTarea(tipoEvento, tarea, user, destinatarios) {
    try {
      domainBus.emit(tipoEvento, {
        tareaId: Number(tarea.id), titulo: tarea.titulo || '', proyectoId: tarea.proyecto_id || null,
        responsableId: tarea.responsable_id || null, actorId: user?.id || null, actorNombre: user?.nombre || user?.username || '',
        destinatarios: destinatarios || this._destinatariosTarea(tarea),
      });
    } catch { /* la notificacion nunca debe romper la operacion */ }
  }

  /** Subtareas directas de una tarea. */
  listSubtareas(parentId) {
    return this.listTareas({ parent_tarea_id: Number(parentId) });
  }

  _assertNoCycle(field, startId, selfId, label) {
    const seen = new Set([selfId]);
    let cursor = startId;
    while (cursor) {
      if (seen.has(cursor)) throw badRequest(`${label} genera un ciclo entre tareas.`);
      seen.add(cursor);
      cursor = this.tareaRepo.findById(cursor)?.[field] || null;
    }
  }

  _validateLinks(payload, selfId = null) {
    if (payload.parent_tarea_id) {
      if (payload.parent_tarea_id === selfId) throw badRequest('Una tarea no puede ser subtarea de sí misma.');
      if (!this.tareaRepo.findById(payload.parent_tarea_id)) throw badRequest('La tarea padre no existe.');
      this._assertNoCycle('parent_tarea_id', payload.parent_tarea_id, selfId, 'La jerarquía de subtareas');
    }
    if (payload.bloqueada_por_id) {
      if (payload.bloqueada_por_id === selfId) throw badRequest('Una tarea no puede depender de sí misma.');
      if (!this.tareaRepo.findById(payload.bloqueada_por_id)) throw badRequest('La tarea de la que depende no existe.');
      this._assertNoCycle('bloqueada_por_id', payload.bloqueada_por_id, selfId, 'La dependencia');
    }
  }

  _assertEstadoPermitido(tarea, nextEstado) {
    if (nextEstado === tarea.estado) return;
    const avanza = nextEstado === ESTADOS_TAREA.EN_PROCESO || nextEstado === ESTADOS_TAREA.EN_REVISION || nextEstado === ESTADOS_TAREA.COMPLETADA;
    if (avanza && tarea.bloqueada_por_id) {
      const bloqueo = this.tareaRepo.findById(tarea.bloqueada_por_id);
      if (bloqueo && bloqueo.estado !== ESTADOS_TAREA.COMPLETADA) {
        throw badRequest(`La tarea está bloqueada: primero hay que completar "${bloqueo.titulo}".`);
      }
    }
    if (nextEstado === ESTADOS_TAREA.COMPLETADA && tarea.id) {
      const abiertas = this.tareaRepo.query().where('parent_tarea_id', tarea.id).all().filter((s) => !ESTADOS_CERRADOS.has(s.estado));
      if (abiertas.length) throw badRequest(`No se puede completar: quedan ${abiertas.length} subtarea(s) sin cerrar.`);
    }
  }

  _checkProyecto(proyectoId) {
    if (!proyectoId) return;
    const repo = new BaseRepository({ model: MODELS.proyectos });
    if (!repo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.');
  }

  createTarea(b, user = null) {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw new Error('El título de la tarea es obligatorio');
    const estado = ESTADOS_VALIDOS.has(b.estado) ? b.estado : ESTADOS_TAREA.PENDIENTE;
    const hoy = hoyIso();
    const payload = {
      titulo,
      descripcion: String(b.descripcion || ''),
      estado,
      prioridad: PRIORIDADES_VALIDAS.has(b.prioridad) ? b.prioridad : 'Media',
      fecha_inicio: b.fecha_inicio ? cut10(b.fecha_inicio) : hoy,
      fecha_vencimiento: cut10(b.fecha_vencimiento),
      responsable_id: toId(b.responsable_id) || user?.id || null,
      contacto_id: toId(b.contacto_id),
      referencia_tipo: String(b.referencia_tipo || '').trim(),
      referencia_id: toId(b.referencia_id),
      orden: Number(b.orden) || 0,
      completada_en: estado === ESTADOS_TAREA.COMPLETADA ? hoy : null,
      proyecto_id: toId(b.proyecto_id),
      hito_id: toId(b.hito_id),
      parent_tarea_id: toId(b.parent_tarea_id),
      bloqueada_por_id: toId(b.bloqueada_por_id),
      horas_estimadas: toHours(b.horas_estimadas),
      recurrencia: RECURRENCIAS_VALIDAS.has(b.recurrencia) ? b.recurrencia : '',
      tarea_origen_id: toId(b.tarea_origen_id),
      etiquetas_json: JSON.stringify(normalizarEtiquetas(b.etiquetas)),
      checklist_json: JSON.stringify(normalizarChecklist(b.checklist)),
    };
    this.tareaRepo.validate(payload);
    this._checkProyecto(payload.proyecto_id);
    const creadoId = this.tareaRepo.transaction(() => {
      if (payload.parent_tarea_id) {
        const parent = this.tareaRepo.findById(payload.parent_tarea_id);
        if (parent && !payload.proyecto_id) payload.proyecto_id = parent.proyecto_id;
      }
      this._validateLinks(payload, null);
      if (estado !== ESTADOS_TAREA.PENDIENTE) this._assertEstadoPermitido({ estado: ESTADOS_TAREA.PENDIENTE, bloqueada_por_id: payload.bloqueada_por_id }, estado);
      return this.tareaRepo.create(payload, user);
    });
    if (creadoId) {
      this._asegurarSeguidor(creadoId, payload.responsable_id);
      if (payload.responsable_id && Number(payload.responsable_id) !== Number(user?.id || 0)) {
        this._emitirTarea('tarea.asignada', { id: creadoId, titulo: payload.titulo, responsable_id: payload.responsable_id, proyecto_id: payload.proyecto_id }, user, [payload.responsable_id]);
      }
    }
    return creadoId;
  }

  updateTarea(id, b, user = null) {
    const ex = this.tareaRepo.findById(Number(id));
    if (!ex) return false;
    const nextEstado = b.estado !== undefined && ESTADOS_VALIDOS.has(b.estado) ? b.estado : ex.estado;
    const hoy = hoyIso();
    const pick = (key, fallback) => (b[key] !== undefined ? fallback : ex[key]);
    const payload = {
      titulo: b.titulo !== undefined ? (String(b.titulo || '').trim() || ex.titulo) : ex.titulo,
      descripcion: pick('descripcion', String(b.descripcion || '')),
      estado: nextEstado,
      prioridad: b.prioridad !== undefined && PRIORIDADES_VALIDAS.has(b.prioridad) ? b.prioridad : ex.prioridad,
      fecha_inicio: pick('fecha_inicio', cut10(b.fecha_inicio)),
      fecha_vencimiento: pick('fecha_vencimiento', cut10(b.fecha_vencimiento)),
      responsable_id: pick('responsable_id', toId(b.responsable_id)),
      contacto_id: pick('contacto_id', toId(b.contacto_id)),
      referencia_tipo: pick('referencia_tipo', String(b.referencia_tipo || '').trim()),
      referencia_id: pick('referencia_id', toId(b.referencia_id)),
      orden: pick('orden', Number(b.orden) || 0),
      completada_en: nextEstado === ESTADOS_TAREA.COMPLETADA ? (ex.completada_en || hoy) : null,
      proyecto_id: pick('proyecto_id', toId(b.proyecto_id)),
      hito_id: pick('hito_id', toId(b.hito_id)),
      parent_tarea_id: pick('parent_tarea_id', toId(b.parent_tarea_id)),
      bloqueada_por_id: pick('bloqueada_por_id', toId(b.bloqueada_por_id)),
      horas_estimadas: pick('horas_estimadas', toHours(b.horas_estimadas)),
      recurrencia: b.recurrencia !== undefined
        ? (RECURRENCIAS_VALIDAS.has(b.recurrencia) ? b.recurrencia : '')
        : ex.recurrencia,
      tarea_origen_id: pick('tarea_origen_id', toId(b.tarea_origen_id)),
      etiquetas_json: b.etiquetas !== undefined ? JSON.stringify(normalizarEtiquetas(b.etiquetas)) : (ex.etiquetas_json || '[]'),
      checklist_json: b.checklist !== undefined ? JSON.stringify(normalizarChecklist(b.checklist)) : (ex.checklist_json || '[]'),
    };
    this.tareaRepo.validate(payload, { partial: true });
    this._checkProyecto(payload.proyecto_id);
    const actualizado = this.tareaRepo.transaction(() => {
      this._validateLinks(payload, ex.id);
      this._assertEstadoPermitido({ ...ex, bloqueada_por_id: payload.bloqueada_por_id }, nextEstado);
      this.tareaRepo.update(ex.id, payload, user);
      return true;
    });
    if (actualizado) {
      const tareaAhora = { ...ex, ...payload };
      if (payload.responsable_id && Number(payload.responsable_id) !== Number(ex.responsable_id || 0)) {
        this._asegurarSeguidor(ex.id, payload.responsable_id);
        if (Number(payload.responsable_id) !== Number(user?.id || 0)) this._emitirTarea('tarea.asignada', tareaAhora, user, [payload.responsable_id]);
      }
      if (nextEstado === ESTADOS_TAREA.COMPLETADA && ex.estado !== ESTADOS_TAREA.COMPLETADA) {
        this._emitirTarea('tarea.completada', tareaAhora, user);
        this._generarSiguienteRecurrente(tareaAhora, user);
      }
    }
    return actualizado;
  }

  /**
   * Serie recurrente (§31 acotado): al completarse una tarea con
   * recurrencia se crea la siguiente (nunca se reabre la anterior).
   * Limpiar `recurrencia` pausa la serie. Idempotente por tarea_origen_id.
   */
  _generarSiguienteRecurrente(tarea, user = null) {
    const recurrencia = RECURRENCIAS_VALIDAS.has(tarea.recurrencia) ? tarea.recurrencia : '';
    if (!recurrencia) return null;
    const yaExiste = this.tareaRepo.query().where('tarea_origen_id', Number(tarea.id)).first();
    if (yaExiste) return yaExiste.id;
    const baseVenc = tarea.fecha_vencimiento || tarea.fecha_inicio || hoyIso();
    const id = this.tareaRepo.create({
      titulo: tarea.titulo,
      descripcion: tarea.descripcion || '',
      estado: ESTADOS_TAREA.PENDIENTE,
      prioridad: PRIORIDADES_VALIDAS.has(tarea.prioridad) ? tarea.prioridad : 'Media',
      fecha_inicio: baseVenc,
      fecha_vencimiento: sumarRecurrenciaIso(baseVenc, recurrencia),
      responsable_id: tarea.responsable_id || null,
      contacto_id: tarea.contacto_id || null,
      referencia_tipo: tarea.referencia_tipo || '',
      referencia_id: tarea.referencia_id || null,
      orden: tarea.orden || 0,
      completada_en: null,
      proyecto_id: tarea.proyecto_id || null,
      hito_id: tarea.hito_id || null,
      parent_tarea_id: null,
      bloqueada_por_id: null,
      horas_estimadas: toHours(tarea.horas_estimadas),
      recurrencia,
      tarea_origen_id: Number(tarea.id),
      etiquetas_json: tarea.etiquetas_json || '[]',
      checklist_json: JSON.stringify(normalizarChecklist(tarea.checklist_json).map((it) => ({ ...it, hecho: false }))),
    }, user);
    this._asegurarSeguidor(id, tarea.responsable_id);
    return id;
  }

  deleteTarea(id) {
    const tareaId = Number(id);
    return this.tareaRepo.transaction(() => {
      // Las subtareas y dependientes quedan sueltos (ON DELETE SET NULL); los tiempos se eliminan en cascada.
      return this.tareaRepo.delete(tareaId);
    });
  }

  /** Recalcula horas_reales de una tarea sumando sus partes de horas. */
  recalcHorasReales(tareaId) {
    const tiempoRepo = new BaseRepository({ model: MODELS.tarea_tiempos });
    const minutos = tiempoRepo.query().where('tarea_id', Number(tareaId)).all().reduce((acc, t) => acc + Number(t.minutos || 0), 0);
    const horas = Math.round((minutos / 60) * 100) / 100;
    this.tareaRepo.update(Number(tareaId), { horas_reales: horas });
    return horas;
  }
}

export const defaultTareaService = new TareaService();

export const tareaRepo = defaultTareaService.tareaRepo;
export const listResponsables = (...a) => defaultTareaService.listResponsables(...a);
export const listTareas = (...a) => defaultTareaService.listTareas(...a);
export const getTareaById = (...a) => defaultTareaService.getTareaById(...a);
export const createTarea = (...a) => defaultTareaService.createTarea(...a);
export const updateTarea = (...a) => defaultTareaService.updateTarea(...a);
export const deleteTarea = (...a) => defaultTareaService.deleteTarea(...a);
export const seguirTarea = (...a) => defaultTareaService.seguirTarea(...a);
export const dejarDeSeguirTarea = (...a) => defaultTareaService.dejarDeSeguirTarea(...a);
export const listarSeguidoresTarea = (...a) => defaultTareaService.listarSeguidores(...a);
