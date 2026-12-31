import { BaseRepository } from '../../../core/BaseRepository.js';
import { ESTADOS_TAREA } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';

const TIPOS_WIDGET = new Set([
  'kpis', 'grafico_carga', 'lista_tareas', 'kanban', 'calendario', 'articulo', 'hoja',
  'mis_tareas', 'vencimientos', 'avance_proyectos',
]);

const CONFIG_WIDGET_KEYS = ['documento_id', 'hoja_id', 'estado', 'solo_mias', 'limite'];

function sanitizarConfigWidget(tipo, config = {}) {
  const salida = {};
  if (!config || typeof config !== 'object') return salida;
  for (const key of CONFIG_WIDGET_KEYS) {
    if (!(key in config)) continue;
    const valor = config[key];
    if (key === 'documento_id' || key === 'hoja_id') {
      const n = Number(valor);
      if (Number.isFinite(n) && n > 0) salida[key] = n;
    } else if (key === 'estado') {
      const txt = String(valor || '').trim();
      if (txt) salida.estado = txt;
    } else if (key === 'solo_mias') {
      if (valor === true || valor === 1 || valor === '1') salida.solo_mias = 1;
    } else if (key === 'limite') {
      const n = Math.floor(Number(valor));
      if (Number.isFinite(n) && n > 0) salida.limite = Math.min(100, n);
    }
  }
  void tipo;
  return salida;
}

const cut10 = (v) => String(v || '').trim().slice(0, 10);
const toId = (v) => (v ? Number(v) : null);
const round2 = (n) => Math.round(n * 100) / 100;

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function parseWidgets(raw) {
  let arr = [];
  try {
    arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : (Array.isArray(raw) ? raw : []);
  } catch {
    arr = [];
  }
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((w) => w && TIPOS_WIDGET.has(w.tipo))
    .map((w, idx) => ({
      id: String(w.id || `w_${idx + 1}`),
      tipo: w.tipo,
      titulo: String(w.titulo || w.tipo),
      config: sanitizarConfigWidget(w.tipo, w.config),
    }));
}

function defaultWidgets() {
  return [
    { id: 'w1', tipo: 'kpis', titulo: 'Resumen Ejecutivo', config: {} },
    { id: 'w2', tipo: 'grafico_carga', titulo: 'Horas Facturables vs Internas', config: {} },
    { id: 'w3', tipo: 'lista_tareas', titulo: 'Tareas Prioritarias', config: { estado: '' } },
  ];
}

/**
 * Tableros personalizados (`proyecto_tableros`) y analíticas de productividad del equipo.
 * Servicio stateless: solo conserva repositorios inyectados.
 */
export class ProyectoTableroService {
  constructor(deps = {}) {
    this.tableroRepo = deps.tableroRepo || new BaseRepository({ model: MODELS.proyecto_tableros });
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.tiempoRepo = deps.tiempoRepo || new BaseRepository({ model: MODELS.tarea_tiempos });
    this.usuarioRepo = deps.usuarioRepo || new BaseRepository({ table: 'usuarios' });
  }

  _hydrate(row) {
    if (!row) return null;
    return { ...row, widgets: parseWidgets(row.widgets_json) };
  }

  listTableros({ proyecto_id, usuario_id } = {}) {
    const qb = this.tableroRepo.query('tb')
      .select('tb.*', "COALESCE(p.nombre, '') as proyecto_nombre")
      .leftJoin('proyectos', 'p', 'p.id', 'tb.proyecto_id')
      .orderBy('tb.es_default', 'DESC')
      .orderBy('tb.id', 'DESC');
    if (proyecto_id === 'general') qb.whereNull('tb.proyecto_id');
    else if (proyecto_id) qb.where('tb.proyecto_id', Number(proyecto_id));
    let rows = qb.all().map((r) => this._hydrate(r));
    if (usuario_id) {
      rows = rows.filter((r) => !r.usuario_id || r.usuario_id === Number(usuario_id));
    }
    return rows;
  }

  getTablero(id) {
    const row = this.tableroRepo.findById(Number(id));
    return this._hydrate(row);
  }

  _limpiarDefaults(exceptoId, usuarioId) {
    const objetivo = usuarioId ? Number(usuarioId) : null;
    for (const row of this.tableroRepo.query().all()) {
      if (Number(row.id) === Number(exceptoId)) continue;
      const dueño = row.usuario_id ? Number(row.usuario_id) : null;
      if (dueño === objetivo && Number(row.es_default || 0) === 1) {
        this.tableroRepo.update(row.id, { es_default: 0 });
      }
    }
  }

  createTablero(b, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre del tablero es obligatorio.');
    const proyectoId = toId(b.proyecto_id);
    if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);

    const widgets = b.widgets !== undefined
      ? parseWidgets(b.widgets)
      : (b.widgets_json !== undefined ? parseWidgets(b.widgets_json) : defaultWidgets());

    const payload = {
      proyecto_id: proyectoId,
      usuario_id: b.compartido ? null : (toId(b.usuario_id) || user?.id || null),
      nombre,
      es_default: b.es_default ? 1 : 0,
      widgets_json: JSON.stringify(widgets),
    };
    this.tableroRepo.validate(payload);
    const id = this.tableroRepo.create(payload, user);
    if (Number(payload.es_default) === 1) this._limpiarDefaults(id, payload.usuario_id);
    return id;
  }

  updateTablero(id, b, user = null) {
    const ex = this.tableroRepo.findById(Number(id));
    if (!ex) return false;
    const widgets = b.widgets !== undefined
      ? JSON.stringify(parseWidgets(b.widgets))
      : (b.widgets_json !== undefined ? JSON.stringify(parseWidgets(b.widgets_json)) : ex.widgets_json);
    const usuarioId = b.compartido !== undefined
      ? (b.compartido ? null : (ex.usuario_id ? Number(ex.usuario_id) : (user?.id ? Number(user.id) : null)))
      : (ex.usuario_id ? Number(ex.usuario_id) : null);
    const payload = {
      nombre: b.nombre !== undefined ? (String(b.nombre).trim() || ex.nombre) : ex.nombre,
      usuario_id: usuarioId,
      es_default: b.es_default !== undefined ? (b.es_default ? 1 : 0) : ex.es_default,
      widgets_json: widgets,
    };
    this.tableroRepo.validate(payload, { partial: true });
    this.tableroRepo.update(ex.id, payload, user);
    if (Number(payload.es_default) === 1) this._limpiarDefaults(ex.id, usuarioId);
    return true;
  }

  deleteTablero(id) {
    return this.tableroRepo.delete(Number(id));
  }

  /**
   * Métricas de productividad de equipo: velocidad, cumplimiento en término, horas facturables vs internas y carga por miembro.
   */
  getMetricasEquipo({ proyecto_id, desde, hasta } = {}) {
    const tQb = this.tareaRepo.query();
    const hQb = this.tiempoRepo.query();
    if (proyecto_id) {
      tQb.where('proyecto_id', Number(proyecto_id));
      hQb.where('proyecto_id', Number(proyecto_id));
    }
    let tareas = tQb.all().filter((t) => t.estado !== ESTADOS_TAREA.CANCELADA);
    let tiempos = hQb.all();
    const d = cut10(desde);
    const h = cut10(hasta);
    if (d) tiempos = tiempos.filter((x) => cut10(x.fecha) >= d);
    if (h) tiempos = tiempos.filter((x) => cut10(x.fecha) <= h);
    if (d || h) {
      tareas = tareas.filter((t) => {
        const ref = cut10(t.completada_en || t.fecha_vencimiento || t.fecha_inicio);
        if (!ref) return true;
        if (d && ref < d) return false;
        if (h && ref > h) return false;
        return true;
      });
    }

    const completadas = tareas.filter((t) => t.estado === ESTADOS_TAREA.COMPLETADA);
    const conFecha = completadas.filter((t) => t.fecha_vencimiento);
    const enTermino = conFecha.filter((t) => (t.completada_en || '') <= t.fecha_vencimiento);

    const minTotal = tiempos.reduce((s, x) => s + Number(x.minutos || 0), 0);
    const minFact = tiempos.filter((x) => x.facturable).reduce((s, x) => s + Number(x.minutos || 0), 0);
    const minInt = minTotal - minFact;

    const usuarios = new Map(this.usuarioRepo.query().select('id, nombre').all().map((u) => [u.id, u.nombre]));
    const porMiembroMap = new Map();
    const ensure = (uid) => {
      const key = uid || 0;
      if (!porMiembroMap.has(key)) {
        porMiembroMap.set(key, {
          usuario_id: uid || null,
          nombre: uid ? (usuarios.get(uid) || `Usuario #${uid}`) : 'Sin asignar',
          tareas_activas: 0,
          tareas_completadas: 0,
          horas_facturables: 0,
          horas_internas: 0,
        });
      }
      return porMiembroMap.get(key);
    };

    for (const t of tareas) {
      const m = ensure(t.responsable_id);
      if (t.estado === ESTADOS_TAREA.COMPLETADA) m.tareas_completadas++;
      else m.tareas_activas++;
    }
    for (const p of tiempos) {
      const m = ensure(p.usuario_id);
      const hrs = Number(p.minutos || 0) / 60;
      if (p.facturable) m.horas_facturables += hrs;
      else m.horas_internas += hrs;
    }

    const porMiembro = Array.from(porMiembroMap.values()).map((m) => ({
      ...m,
      horas_facturables: round2(m.horas_facturables),
      horas_internas: round2(m.horas_internas),
      horas_total: round2(m.horas_facturables + m.horas_internas),
    }));

    return {
      tareas_total: tareas.length,
      tareas_completadas: completadas.length,
      cumplimiento_pct: conFecha.length ? Math.round((enTermino.length / conFecha.length) * 100) : null,
      horas_total: round2(minTotal / 60),
      horas_facturables: round2(minFact / 60),
      horas_internas: round2(minInt / 60),
      por_miembro: porMiembro,
    };
  }
}

export const defaultProyectoTableroService = new ProyectoTableroService();
