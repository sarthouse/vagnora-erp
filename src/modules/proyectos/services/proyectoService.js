import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_ASIENTO, ESTADOS_DOCUMENTO_PROYECTO, ESTADOS_PROYECTO, ESTADOS_HITO, ESTADOS_TAREA } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { applyListOptions } from '../../../routes/http.js';
import { defaultCctService } from '../../rrhh/services/cctService.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';

export const PROYECTO_SM = createStateMachine({
  [ESTADOS_PROYECTO.PLANIFICADO]: [ESTADOS_PROYECTO.EN_CURSO, ESTADOS_PROYECTO.CANCELADO],
  [ESTADOS_PROYECTO.EN_CURSO]: [ESTADOS_PROYECTO.EN_PAUSA, ESTADOS_PROYECTO.COMPLETADO, ESTADOS_PROYECTO.CANCELADO],
  [ESTADOS_PROYECTO.EN_PAUSA]: [ESTADOS_PROYECTO.EN_CURSO, ESTADOS_PROYECTO.CANCELADO],
  [ESTADOS_PROYECTO.COMPLETADO]: [ESTADOS_PROYECTO.EN_CURSO],
  [ESTADOS_PROYECTO.CANCELADO]: [ESTADOS_PROYECTO.PLANIFICADO],
}, { label: 'Proyecto' });

const TIPOS = new Set(['interno', 'cliente', 'lanzamiento', 'mejora']);
const hoyIso = () => new Date().toISOString().slice(0, 10);
const cut10 = (v) => String(v || '').slice(0, 10);
const toId = (v) => (v ? Number(v) : null);
const num = (v) => Math.max(0, Number(v) || 0);
const round2 = (n) => Math.round(n * 100) / 100;

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Proyectos e hitos. Las métricas se calculan en memoria desde tareas y partes de horas.
 * Servicio stateless: solo conserva repositorios inyectados.
 */
export class ProyectoService {
  constructor(deps = {}) {
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.hitoRepo = deps.hitoRepo || new BaseRepository({ model: MODELS.proyecto_hitos });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.tiempoRepo = deps.tiempoRepo || new BaseRepository({ model: MODELS.tarea_tiempos });
    this.miembroRepo = deps.miembroRepo || new BaseRepository({ model: MODELS.proyecto_miembros });
    this.cctService = deps.cctService || defaultCctService;
    this.presupuestoRepo = deps.presupuestoRepo || new BaseRepository({ model: MODELS.presupuestos_cc });
    this.asientoLineaRepo = deps.asientoLineaRepo || new BaseRepository({ model: MODELS.asiento_lineas });
    this.plantillaRepo = deps.plantillaRepo || new BaseRepository({ model: MODELS.proyecto_plantillas });
    this.docRepo = deps.docRepo || new BaseRepository({ model: MODELS.proyecto_documentos });
  }

  _shiftFecha(iso, dias) {
    const base = cut10(iso) || hoyIso();
    const [y, m, d] = base.split('-').map(Number);
    const f = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + (Number(dias) || 0)));
    return f.toISOString().slice(0, 10);
  }

  // ── Plantillas de proyecto (§36) ───────────────────────────────────────────

  _parseEstructura(raw) {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {});
      return {
        hitos: Array.isArray(parsed.hitos) ? parsed.hitos : [],
        documentos: Array.isArray(parsed.documentos) ? parsed.documentos : [],
      };
    } catch {
      return { hitos: [], documentos: [] };
    }
  }

  listPlantillasProyecto() {
    return this.plantillaRepo.query().orderBy('id', 'DESC').limit(1000).all()
      .map((p) => ({ ...p, estructura: this._parseEstructura(p.estructura_json) }));
  }

  getPlantillaProyecto(id) {
    const fila = this.plantillaRepo.findById(Number(id));
    if (!fila) return null;
    return { ...fila, estructura: this._parseEstructura(fila.estructura_json) };
  }

  createPlantillaProyecto(b = {}, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre de la plantilla de proyecto es obligatorio.');
    const estructura = b.estructura !== undefined ? b.estructura : { hitos: b.hitos || [], documentos: b.documentos || [] };
    const id = this.plantillaRepo.create({
      nombre,
      descripcion: sanitizeRichHtml(String(b.descripcion || '')),
      estructura_json: JSON.stringify(estructura || {}),
    }, user);
    return this.getPlantillaProyecto(id);
  }

  updatePlantillaProyecto(id, b = {}, user = null) {
    const ex = this.plantillaRepo.findById(Number(id));
    if (!ex) return null;
    const patch = {};
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || ex.nombre;
    if (b.descripcion !== undefined) patch.descripcion = sanitizeRichHtml(String(b.descripcion || ''));
    if (b.estructura !== undefined) patch.estructura_json = JSON.stringify(b.estructura || {});
    if (b.estructura_json !== undefined) patch.estructura_json = String(b.estructura_json || '{}');
    if (Object.keys(patch).length) this.plantillaRepo.update(ex.id, patch, user);
    return this.getPlantillaProyecto(ex.id);
  }

  deletePlantillaProyecto(id) {
    return this.plantillaRepo.delete(Number(id));
  }

  /**
   * Instancia un proyecto desde una plantilla (§36): proyecto + hitos con
   * sus tareas (fechas relativas a la fecha de inicio elegida) +
   * documentos base en borrador. Todo editable después de creado.
   */
  crearProyectoDesdePlantilla(plantillaId, b = {}, user = null) {
    const plt = this.plantillaRepo.findById(Number(plantillaId));
    if (!plt) throw badRequest('La plantilla de proyecto no existe.', 404);
    const estructura = this._parseEstructura(plt.estructura_json);
    return this.proyectoRepo.transaction(() => {
      const proyectoId = this.createProyecto({
        ...b,
        nombre: String(b.nombre || '').trim() || plt.nombre,
      }, user);
      const pry = this.proyectoRepo.findById(proyectoId);
      const inicio = cut10(pry?.fecha_inicio) || hoyIso();
      let tareasCreadas = 0;
      estructura.hitos.forEach((h, idx) => {
        const nombreHito = String(h?.nombre || '').trim();
        if (!nombreHito) return;
        const diasInicio = Number(h.dias_desde_inicio || 0) || 0;
        const duracion = Number(h.duracion_dias || 0) || 0;
        const hitoId = this.hitoRepo.create({
          proyecto_id: proyectoId,
          nombre: nombreHito,
          descripcion: sanitizeRichHtml(String(h.descripcion || '')),
          tipo: ['hito', 'sprint'].includes(h.tipo) ? h.tipo : 'hito',
          fecha_inicio: this._shiftFecha(inicio, diasInicio),
          fecha_objetivo: this._shiftFecha(inicio, diasInicio + duracion),
          estado: ESTADOS_HITO.PENDIENTE,
          orden: Number(h.orden ?? (idx + 1) * 10) || (idx + 1) * 10,
        }, user);
        for (const t of (Array.isArray(h.tareas) ? h.tareas : [])) {
          const titulo = String(t?.titulo || '').trim();
          if (!titulo) continue;
          const diasTarea = Number(t.dias_desde_inicio ?? diasInicio) || 0;
          const durTarea = Number(t.duracion_dias ?? duracion) || 0;
          this.tareaRepo.create({
            titulo,
            descripcion: sanitizeRichHtml(String(t.descripcion || '')),
            estado: ESTADOS_TAREA.PENDIENTE,
            prioridad: ['Baja', 'Media', 'Alta', 'Urgente'].includes(t.prioridad) ? t.prioridad : 'Media',
            fecha_inicio: this._shiftFecha(inicio, diasTarea),
            fecha_vencimiento: this._shiftFecha(inicio, diasTarea + durTarea),
            responsable_id: toId(t.responsable_id) || toId(pry?.responsable_id) || user?.id || null,
            contacto_id: toId(b.contacto_id) || toId(pry?.contacto_id),
            referencia_tipo: '',
            referencia_id: null,
            orden: Number(t.orden || 0) || 0,
            completada_en: null,
            proyecto_id: proyectoId,
            hito_id: hitoId,
            parent_tarea_id: null,
            bloqueada_por_id: null,
            horas_estimadas: num(t.horas_estimadas),
            recurrencia: ['diaria', 'semanal', 'mensual'].includes(t.recurrencia) ? t.recurrencia : '',
            tarea_origen_id: null,
            etiquetas_json: JSON.stringify(
              (Array.isArray(t.etiquetas) ? t.etiquetas : []).map((e) => String(e || '').trim()).filter(Boolean).slice(0, 8),
            ),
            checklist_json: JSON.stringify(
              (Array.isArray(t.checklist) ? t.checklist : []).map((it) => ({
                texto: String(it?.texto || '').trim().slice(0, 140),
                hecho: Boolean(it?.hecho),
              })).filter((it) => it.texto).slice(0, 30),
            ),
          }, user);
          tareasCreadas++;
        }
      });
      let documentosCreados = 0;
      for (const d of estructura.documentos) {
        const titulo = String(d?.titulo || '').trim();
        if (!titulo) continue;
        this.docRepo.create({
          proyecto_id: proyectoId,
          parent_id: null,
          tipo: ['informe', 'articulo', 'minuta', 'guia'].includes(d.tipo) ? d.tipo : 'articulo',
          titulo,
          contenido_html: sanitizeRichHtml(String(d.contenido_html || '')),
          metricas_json: '{}',
          custom_fields_json: '{}',
          periodo_desde: '',
          periodo_hasta: '',
          estado: ESTADOS_DOCUMENTO_PROYECTO.BORRADOR,
          autor_id: user?.id || null,
        }, user);
        documentosCreados++;
      }
      return {
        proyecto_id: proyectoId,
        plantilla_id: plt.id,
        hitos: estructura.hitos.filter((h) => String(h?.nombre || '').trim()).length,
        tareas: tareasCreadas,
        documentos: documentosCreados,
      };
    });
  }

  /**
   * Presupuesto vs. real del proyecto (§36): el presupuestado sale de las
   * filas de presupuestos por centro de costo en el rango del proyecto (o
   * del `presupuesto_monto` de la ficha si no hay centro cargado) y el real
   * de las líneas de asiento confirmadas con ese centro (§32).
   */
  resumenPresupuestoProyecto(id) {
    const pry = this.proyectoRepo.findById(Number(id));
    if (!pry) return null;
    const centro = String(pry.centro_costo || '').trim();
    const desde = cut10(pry.fecha_inicio) || null;
    const hasta = cut10(pry.fecha_fin_real || pry.fecha_fin_estimada) || hoyIso();
    let presupuestadoCc = 0;
    let realCc = 0;
    const detalle = [];
    if (centro) {
      const filas = this.presupuestoRepo.query().where('activo', 1).where('centro_costo', centro).limit(10000).all()
        .filter((p) => {
          const per = String(p.periodo || '');
          if (!per) return true;
          if (desde && `${per}-31` < desde) return false;
          if (hasta && `${per}-01` > hasta) return false;
          return true;
        });
      for (const p of filas) {
        const inicioPeriodo = `${p.periodo}-01`;
        const finPeriodo = `${p.periodo}-31`;
        const rangoDesde = desde && desde > inicioPeriodo ? desde : inicioPeriodo;
        const rangoHasta = hasta && hasta < finPeriodo ? hasta : finPeriodo;
        const qb = this.asientoLineaRepo.query('l')
          .select('COALESCE(SUM(l.debe - l.haber), 0) AS real')
          .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
          .where('l.centro_costo', centro)
          .whereIn('a.estado', [ESTADOS_ASIENTO.CONFIRMADO, ESTADOS_ASIENTO.REVERTIDO])
          .where('a.fecha', '>=', rangoDesde)
          .where('a.fecha', '<=', rangoHasta);
        if (p.cuenta_codigo) {
          qb.innerJoin('plan_cuentas', 'pc', 'pc.id', 'l.plan_cuenta_id').where('pc.codigo', String(p.cuenta_codigo));
        }
        const real = round2(Number(qb.get()?.real || 0));
        presupuestadoCc += Number(p.monto_presupuestado || 0);
        realCc += real;
        detalle.push({
          periodo: p.periodo,
          cuenta_codigo: p.cuenta_codigo || '',
          presupuestado: round2(Number(p.monto_presupuestado || 0)),
          real,
        });
      }
      if (!detalle.length) {
        const qb = this.asientoLineaRepo.query('l')
          .select('COALESCE(SUM(l.debe - l.haber), 0) AS real')
          .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
          .where('l.centro_costo', centro)
          .whereIn('a.estado', [ESTADOS_ASIENTO.CONFIRMADO, ESTADOS_ASIENTO.REVERTIDO]);
        if (desde) qb.where('a.fecha', '>=', desde);
        if (hasta) qb.where('a.fecha', '<=', hasta);
        realCc = round2(Number(qb.get()?.real || 0));
      }
    }
    const presupuestado = detalle.length ? round2(presupuestadoCc) : round2(Number(pry.presupuesto_monto || 0));
    const real = centro ? round2(realCc) : 0;
    const desviacion = round2(real - presupuestado);
    return {
      proyecto_id: pry.id,
      codigo: pry.codigo,
      nombre: pry.nombre,
      centro_costo: centro,
      desde,
      hasta,
      presupuestado,
      fuente_presupuestado: detalle.length ? 'centro_costo' : 'ficha_proyecto',
      real,
      desviacion,
      desviacion_pct: presupuestado !== 0 ? round2((desviacion / presupuestado) * 100) : 0,
      detalle,
    };
  }

  /** Valida convenio/categoría CCT del proyecto y deriva el convenio desde la categoría. */
  _resolverCctProyecto(b = {}, ex = null) {
    const convExplicit = b.convenio_cct_id !== undefined;
    const catExplicit = b.categoria_cct_id !== undefined;
    let convenioId = convExplicit ? toId(b.convenio_cct_id) : toId(ex?.convenio_cct_id);
    let categoriaId = catExplicit ? toId(b.categoria_cct_id) : toId(ex?.categoria_cct_id);

    if (categoriaId) {
      const cat = this.cctService.categorias.findById(Number(categoriaId));
      if (!cat) throw badRequest('La categoría CCT indicada no existe.');
      if (catExplicit) {
        if (convenioId && Number(cat.convenio_id) !== Number(convenioId)) {
          throw badRequest('La categoría CCT no pertenece al convenio indicado.');
        }
      } else if (!convenioId || Number(cat.convenio_id) !== Number(convenioId)) {
        // Categoría heredada que ya no acompaña a un convenio cambiado/limpiado: se suelta.
        if (convExplicit) categoriaId = null;
      }
      if (categoriaId) convenioId = Number(cat.convenio_id);
    }
    if (convenioId && !this.cctService.convenios.findById(Number(convenioId))) {
      throw badRequest('El convenio CCT indicado no existe.');
    }
    return { convenio_cct_id: convenioId || null, categoria_cct_id: categoriaId || null };
  }

  /** Costo por hora CCT de una categoría en un período YYYY-MM (básico de escala / 200). */
  costoHoraCct({ categoria_cct_id = null, periodo = '' } = {}) {
    if (!categoria_cct_id) return 0;
    return this.cctService.costoHoraCategoria(Number(categoria_cct_id), String(periodo || '').slice(0, 7));
  }

  /** Costo por hora CCT del proyecto; por defecto, escala vigente a su fecha de inicio. */
  costoHoraProyecto(pry = {}, periodo = '') {
    return this.costoHoraCct({
      categoria_cct_id: pry?.categoria_cct_id || null,
      periodo: periodo || String(pry?.fecha_inicio || '').slice(0, 7),
    });
  }

  /**
   * Presupuesto monetario: si no se tipeó monto (> 0) y hay horas + categoría CCT,
   * se calcula con la escala vigente a la fecha de inicio del proyecto.
   */
  _presupuestoMontoCct({ presupuesto_monto = 0, presupuesto_horas = 0, categoria_cct_id = null, fecha_inicio = '' } = {}) {
    const monto = num(presupuesto_monto);
    if (monto > 0) return monto;
    const horas = num(presupuesto_horas);
    if (!horas || !categoria_cct_id) return 0;
    const costoHora = this.costoHoraCct({
      categoria_cct_id,
      periodo: String(fecha_inicio || '').slice(0, 7),
    });
    return round2(horas * costoHora);
  }

  _tareasDe(proyectoId) {
    return this.tareaRepo.query().where('proyecto_id', Number(proyectoId)).all();
  }

  /** Métricas de un conjunto de tareas (avance, atrasadas, puntualidad y horas). */
  /**
   * Rentabilidad presupuesto vs. real (la implementación canónica vive en
   * ProyectoIntegracionService.getRentabilidadYVinculos, que ya combina
   * ventas, compras, OC y horas CCT; acá se expone con el nombre del
   * dominio Proyectos sin crear un segundo cálculo).
   */
  async getRentabilidadProyecto(proyectoId) {
    const { defaultProyectoIntegracionService } = await import('./integracionService.js');
    return defaultProyectoIntegracionService.getRentabilidadYVinculos(Number(proyectoId));
  }

  calcularMetricas(tareas, tiempos = [], presupuestoHoras = 0) {
    const hoy = hoyIso();
    const validas = tareas.filter((t) => t.estado !== ESTADOS_TAREA.CANCELADA);
    const completadas = validas.filter((t) => t.estado === ESTADOS_TAREA.COMPLETADA);
    const atrasadas = validas.filter((t) => t.estado !== ESTADOS_TAREA.COMPLETADA && t.fecha_vencimiento && t.fecha_vencimiento < hoy);
    const conFecha = completadas.filter((t) => t.fecha_vencimiento);
    const enTermino = conFecha.filter((t) => (t.completada_en || '') <= t.fecha_vencimiento);
    const minutos = tiempos.reduce((a, t) => a + Number(t.minutos || 0), 0);
    const minutosFact = tiempos.filter((t) => t.facturable).reduce((a, t) => a + Number(t.minutos || 0), 0);
    const horasEst = validas.reduce((a, t) => a + Number(t.horas_estimadas || 0), 0);
    return {
      tareas_total: validas.length,
      tareas_completadas: completadas.length,
      tareas_atrasadas: atrasadas.length,
      avance_pct: validas.length ? Math.round((completadas.length / validas.length) * 100) : 0,
      puntualidad_pct: conFecha.length ? Math.round((enTermino.length / conFecha.length) * 100) : null,
      horas_estimadas: round2(horasEst),
      horas_reales: round2(minutos / 60),
      horas_facturables: round2(minutosFact / 60),
      consumo_presupuesto_pct: presupuestoHoras > 0 ? Math.round((minutos / 60 / presupuestoHoras) * 100) : null,
    };
  }

  listProyectos({ estado, tipo, responsable_id, q, pagination = null, customFields = null, mis_proyectos_usuario_id = null } = {}) {
    const qb = this.proyectoRepo.query('p')
      .select(
        'p.*',
        "COALESCE(u.nombre, 'Sin asignar') as responsable_nombre",
        "COALESCE(c.nombre, '') as contacto_nombre",
        "COALESCE(cv.nombre, '') as convenio_cct_nombre",
        "COALESCE(cat.nombre, '') as categoria_cct_nombre",
        "COALESCE(cat.codigo, '') as categoria_cct_codigo",
      )
      .leftJoin('usuarios', 'u', 'u.id', 'p.responsable_id')
      .leftJoin('contactos', 'c', 'c.id', 'p.contacto_id')
      .leftJoin('convenios_cct', 'cv', 'cv.id', 'p.convenio_cct_id')
      .leftJoin('cct_categorias', 'cat', 'cat.id', 'p.categoria_cct_id')
      .orderBy('p.id', 'DESC');
    if (estado) qb.where('p.estado', estado);
    if (tipo) qb.where('p.tipo', tipo);
    if (responsable_id) qb.where('p.responsable_id', Number(responsable_id));
    let rows = qb.all();
    if (mis_proyectos_usuario_id) {
      const uid = Number(mis_proyectos_usuario_id);
      const propios = new Set(this.miembroRepo.query().where('usuario_id', uid).all().map((m) => Number(m.proyecto_id)));
      rows = rows.filter((r) => Number(r.responsable_id) === uid || propios.has(Number(r.id)));
    }
    if (q && String(q).trim()) {
      const term = String(q).trim().toLowerCase();
      rows = rows.filter((r) => `${r.codigo} ${r.nombre} ${r.contacto_nombre} ${r.convenio_cct_nombre} ${r.categoria_cct_nombre}`.toLowerCase().includes(term));
    }
    if (!rows.length) return applyListOptions(rows, { pagination, customFields });
    const ids = rows.map((r) => r.id);
    const tareas = this.tareaRepo.query().whereIn('proyecto_id', ids).all();
    const tiempos = this.tiempoRepo.query().whereIn('proyecto_id', ids).all();
    const mapped = rows.map((r) => ({
      ...r,
      costo_hora_cct: this.costoHoraProyecto(r),
      ...this.calcularMetricas(tareas.filter((t) => t.proyecto_id === r.id), tiempos.filter((t) => t.proyecto_id === r.id), r.presupuesto_horas),
    }));
    return applyListOptions(mapped, { pagination, customFields, searchFields: ['codigo', 'nombre', 'contacto_nombre', 'convenio_cct_nombre', 'categoria_cct_nombre'] });
  }

  getProyecto(id) {
    const base = this.listProyectos().find((p) => p.id === Number(id));
    if (!base) return null;
    return { ...base, hitos: this.listHitos(id) };
  }

  _siguienteCodigo() {
    const year = new Date().getFullYear();
    const prefix = `PRY-${year}-`;
    const usados = this.proyectoRepo.query().all()
      .map((p) => String(p.codigo || ''))
      .filter((c) => c.startsWith(prefix))
      .map((c) => Number(c.slice(prefix.length)) || 0);
    return `${prefix}${String(Math.max(0, ...usados) + 1).padStart(3, '0')}`;
  }

  createProyecto(b, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre del proyecto es obligatorio.');
    return this.proyectoRepo.transaction(() => {
      const codigo = String(b.codigo || '').trim() || this._siguienteCodigo();
      if (this.proyectoRepo.query().where('codigo', codigo).first()) throw badRequest(`Ya existe un proyecto con el código ${codigo}.`);
      const cct = this._resolverCctProyecto(b);
      const fechaInicio = cut10(b.fecha_inicio) || hoyIso();
      const presupuestoHoras = num(b.presupuesto_horas);
      const payload = {
        codigo,
        nombre,
        descripcion: sanitizeRichHtml(String(b.descripcion || '')),
        tipo: TIPOS.has(b.tipo) ? b.tipo : 'interno',
        estado: ESTADOS_PROYECTO.PLANIFICADO,
        responsable_id: toId(b.responsable_id) || user?.id || null,
        contacto_id: toId(b.contacto_id),
        fecha_inicio: fechaInicio,
        fecha_fin_estimada: cut10(b.fecha_fin_estimada),
        fecha_fin_real: '',
        presupuesto_horas: presupuestoHoras,
        presupuesto_monto: this._presupuestoMontoCct({
          presupuesto_monto: b.presupuesto_monto,
          presupuesto_horas: presupuestoHoras,
          categoria_cct_id: cct.categoria_cct_id,
          fecha_inicio: fechaInicio,
        }),
        convenio_cct_id: cct.convenio_cct_id,
        categoria_cct_id: cct.categoria_cct_id,
        centro_costo: String(b.centro_costo || '').trim(),
        color: String(b.color || ''),
      };
      this.proyectoRepo.validate(payload);
      return this.proyectoRepo.create(payload, user);
    });
  }

  updateProyecto(id, b, user = null) {
    return this.proyectoRepo.transaction(() => {
      const ex = this.proyectoRepo.findById(Number(id));
      if (!ex) return false;
      const nextEstado = b.estado !== undefined ? b.estado : ex.estado;
      PROYECTO_SM.assertTransition(ex.estado, nextEstado, { allowSame: true });
      const pick = (key, value) => (b[key] !== undefined ? value : ex[key]);
      const nuevoCodigo = b.codigo !== undefined ? (String(b.codigo).trim() || ex.codigo) : ex.codigo;
      if (nuevoCodigo !== ex.codigo && this.proyectoRepo.query().where('codigo', nuevoCodigo).first()) {
        throw badRequest(`Ya existe un proyecto con el código ${nuevoCodigo}.`);
      }
      const cct = this._resolverCctProyecto(b, ex);
      const fechaInicio = pick('fecha_inicio', cut10(b.fecha_inicio));
      const presupuestoHoras = pick('presupuesto_horas', num(b.presupuesto_horas));
      const payload = {
        codigo: nuevoCodigo,
        nombre: b.nombre !== undefined ? (String(b.nombre).trim() || ex.nombre) : ex.nombre,
        descripcion: pick('descripcion', sanitizeRichHtml(String(b.descripcion || ''))),
        tipo: b.tipo !== undefined && TIPOS.has(b.tipo) ? b.tipo : ex.tipo,
        estado: nextEstado,
        responsable_id: pick('responsable_id', toId(b.responsable_id)),
        contacto_id: pick('contacto_id', toId(b.contacto_id)),
        fecha_inicio: fechaInicio,
        fecha_fin_estimada: pick('fecha_fin_estimada', cut10(b.fecha_fin_estimada)),
        fecha_fin_real: nextEstado === ESTADOS_PROYECTO.COMPLETADO ? (ex.fecha_fin_real || hoyIso()) : '',
        presupuesto_horas: presupuestoHoras,
        presupuesto_monto: this._presupuestoMontoCct({
          presupuesto_monto: b.presupuesto_monto !== undefined ? b.presupuesto_monto : ex.presupuesto_monto,
          presupuesto_horas: presupuestoHoras,
          categoria_cct_id: cct.categoria_cct_id,
          fecha_inicio: fechaInicio,
        }),
        convenio_cct_id: cct.convenio_cct_id,
        categoria_cct_id: cct.categoria_cct_id,
        centro_costo: pick('centro_costo', String(b.centro_costo || '').trim()),
        color: pick('color', String(b.color || '')),
      };
      this.proyectoRepo.validate(payload, { partial: true });
      this.proyectoRepo.update(ex.id, payload, user);
      return true;
    });
  }

  /** Un proyecto con tareas u horas no se borra: se cancela (conserva la trazabilidad). */
  deleteProyecto(id) {
    return this.proyectoRepo.transaction(() => {
      const ex = this.proyectoRepo.findById(Number(id));
      if (!ex) return false;
      if (this._tareasDe(ex.id).length || this.tiempoRepo.query().where('proyecto_id', ex.id).first()) {
        throw badRequest('El proyecto tiene tareas u horas registradas. Cancelalo en lugar de eliminarlo.');
      }
      this.hitoRepo.query().where('proyecto_id', ex.id).delete();
      this.proyectoRepo.delete(ex.id);
      return true;
    });
  }

  // ---- Hitos ----
  listHitos(proyectoId) {
    const hitos = this.hitoRepo.query().where('proyecto_id', Number(proyectoId)).orderBy('orden', 'ASC').orderBy('fecha_objetivo', 'ASC').all();
    const tareas = this._tareasDe(proyectoId);
    return hitos.map((h) => {
      const delHito = tareas.filter((t) => t.hito_id === h.id && t.estado !== ESTADOS_TAREA.CANCELADA);
      const hechas = delHito.filter((t) => t.estado === ESTADOS_TAREA.COMPLETADA).length;
      return { ...h, tareas_total: delHito.length, tareas_completadas: hechas, avance_pct: delHito.length ? Math.round((hechas / delHito.length) * 100) : 0 };
    });
  }

  createHito(proyectoId, b, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw badRequest('El nombre del hito es obligatorio.');
    return this.hitoRepo.transaction(() => {
      if (!this.proyectoRepo.findById(Number(proyectoId))) throw badRequest('El proyecto indicado no existe.', 404);
      const payload = {
        proyecto_id: Number(proyectoId),
        nombre,
        descripcion: String(b.descripcion || ''),
        tipo: ['hito', 'sprint'].includes(b.tipo) ? b.tipo : 'hito',
        fecha_inicio: cut10(b.fecha_inicio),
        fecha_objetivo: cut10(b.fecha_objetivo),
        estado: ESTADOS_HITO.PENDIENTE,
        orden: Number(b.orden) || this.hitoRepo.query().where('proyecto_id', Number(proyectoId)).count() + 1,
      };
      this.hitoRepo.validate(payload);
      return this.hitoRepo.create(payload, user);
    });
  }

  updateHito(id, b, user = null) {
    const ex = this.hitoRepo.findById(Number(id));
    if (!ex) return false;
    const estado = b.estado === ESTADOS_HITO.COMPLETADO || b.estado === ESTADOS_HITO.PENDIENTE ? b.estado : ex.estado;
    this.hitoRepo.update(ex.id, {
      nombre: b.nombre !== undefined ? (String(b.nombre).trim() || ex.nombre) : ex.nombre,
      descripcion: b.descripcion !== undefined ? String(b.descripcion || '') : ex.descripcion,
      tipo: b.tipo !== undefined && ['hito', 'sprint'].includes(b.tipo) ? b.tipo : ex.tipo,
      fecha_inicio: b.fecha_inicio !== undefined ? cut10(b.fecha_inicio) : ex.fecha_inicio,
      fecha_objetivo: b.fecha_objetivo !== undefined ? cut10(b.fecha_objetivo) : ex.fecha_objetivo,
      estado,
      orden: b.orden !== undefined ? (Number(b.orden) || 0) : ex.orden,
    }, user);
    return true;
  }

  // ── Miembros del proyecto (equipo con roles) ──────────────────────────────

  listMiembros(proyectoId) {
    return this.miembroRepo.query('m')
      .select('m.*', "COALESCE(u.nombre, u.username, '') as usuario_nombre")
      .leftJoin('usuarios', 'u', 'u.id', 'm.usuario_id')
      .where('m.proyecto_id', Number(proyectoId))
      .orderBy('m.id', 'ASC')
      .all();
  }

  agregarMiembro(proyectoId, b = {}, user = null) {
    if (!this.proyectoRepo.findById(Number(proyectoId))) throw badRequest('El proyecto indicado no existe.', 404);
    const usuarioId = Number(b.usuario_id || 0);
    if (!usuarioId) throw badRequest('Debe seleccionar un usuario.');
    const rol = ['responsable', 'colaborador', 'observador'].includes(b.rol) ? b.rol : 'colaborador';
    const existente = this.miembroRepo.query().where('proyecto_id', Number(proyectoId)).where('usuario_id', usuarioId).get();
    if (existente) {
      this.miembroRepo.update(existente.id, { rol }, user);
      return this.miembroRepo.findById(existente.id);
    }
    const id = this.miembroRepo.create({
      proyecto_id: Number(proyectoId), usuario_id: usuarioId, rol, creado_en: new Date().toISOString(),
    }, user);
    return this.miembroRepo.findById(id);
  }

  removeMiembro(id) {
    return this.miembroRepo.delete(Number(id));
  }

  deleteHito(id) {
    return this.hitoRepo.transaction(() => {
      const ex = this.hitoRepo.findById(Number(id));
      if (!ex) return false;
      this.tareaRepo.query().where('hito_id', ex.id).update({ hito_id: null });
      this.hitoRepo.delete(ex.id);
      return true;
    });
  }
}

export const defaultProyectoService = new ProyectoService();
