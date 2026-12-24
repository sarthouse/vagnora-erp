import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  ESTADOS_TAREA, ESTADOS_VENTA, ESTADOS_PEDIDO, ESTADOS_LIQUIDACION, ESTADOS_CUOTA_PLAN, ESTADOS_AUSENCIA, ESTADOS_CASO,
  ESTADOS_CHEQUE, ORIGENES_CHEQUE, ESTADOS_CUOTA_PRESTAMO, ESTADOS_PRESTAMO
} from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { getVencimientosAfip } from '../../afip/services/afipService.js';
import { getFacturasImputadasMap } from '../../tesoreria/services/imputacionService.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';

const TIPOS_EVENTO = new Set(['reunion', 'entrega', 'recordatorio']);
const cut16 = (v) => String(v || '').trim().slice(0, 16);
const cut10 = (v) => String(v || '').trim().slice(0, 10);
const toId = (v) => (v ? Number(v) : null);

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Eventos de calendario y vista unificada (eventos + hitos + vencimientos de tareas).
 * Servicio stateless: solo almacena repositorios inyectados.
 */
export class ProyectoEventoService {
  constructor(deps = {}) {
    this.eventoRepo = deps.eventoRepo || new BaseRepository({ model: MODELS.proyecto_eventos });
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.hitoRepo = deps.hitoRepo || new BaseRepository({ model: MODELS.proyecto_hitos });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.suscripcionRepo = deps.suscripcionRepo || new BaseRepository({ model: MODELS.suscripciones });
    this.pedidoRepo = deps.pedidoRepo || new BaseRepository({ model: MODELS.requerimientos });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.serialRepo = deps.serialRepo || new BaseRepository({ model: MODELS.stock_seriales });
    this.casoRepo = deps.casoRepo || new BaseRepository({ model: MODELS.casos });
    this.empleadoRepo = deps.empleadoRepo || new BaseRepository({ model: MODELS.empleados });
    this.vehiculoRepo = deps.vehiculoRepo || new BaseRepository({ model: MODELS.flotas_vehiculos });
    this.legalSociedadRepo = deps.legalSociedadRepo || new BaseRepository({ model: MODELS.legal_sociedades });
    this.legalExpedienteRepo = deps.legalExpedienteRepo || new BaseRepository({ model: MODELS.legal_expedientes });
    this.legalMovimientoRepo = deps.legalMovimientoRepo || new BaseRepository({ model: MODELS.legal_movimientos });
    this.legalDfeRepo = deps.legalDfeRepo || new BaseRepository({ model: MODELS.legal_dfe_registros });
    this.legalIntimacionRepo = deps.legalIntimacionRepo || new BaseRepository({ model: MODELS.legal_intimaciones });
    this.legalPlanRepo = deps.legalPlanRepo || new BaseRepository({ model: MODELS.legal_planes_pago });
    this.legalCuotaRepo = deps.legalCuotaRepo || new BaseRepository({ model: MODELS.legal_plan_cuotas });
    this.licenciaRepo = deps.licenciaRepo || new BaseRepository({ model: MODELS.empleado_licencias });
    this.oportunidadRepo = deps.oportunidadRepo || new BaseRepository({ model: MODELS.crm_oportunidades });
    this.chequeRepo = deps.chequeRepo || new BaseRepository({ model: MODELS.cheques });
    this.prestamoRepo = deps.prestamoRepo || new BaseRepository({ model: MODELS.prestamos });
    this.prestamoCuotaRepo = deps.prestamoCuotaRepo || new BaseRepository({ model: MODELS.prestamo_cuotas });
    this.diligenciaRepo = deps.diligenciaRepo || new BaseRepository({ model: MODELS.taller_diligencias });
    this.diligenciaItemRepo = deps.diligenciaItemRepo || new BaseRepository({ model: MODELS.taller_diligencia_items });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
  }

  listEventos({ proyecto_id, responsable_id, tipo, desde, hasta } = {}) {
    const qb = this.eventoRepo.query('e')
      .select('e.*', "COALESCE(u.nombre, '') as responsable_nombre", "COALESCE(p.nombre, '') as proyecto_nombre")
      .leftJoin('usuarios', 'u', 'u.id', 'e.responsable_id')
      .leftJoin('proyectos', 'p', 'p.id', 'e.proyecto_id')
      .orderBy('e.fecha_inicio', 'ASC')
      .orderBy('e.id', 'ASC');
    if (proyecto_id) qb.where('e.proyecto_id', Number(proyecto_id));
    if (responsable_id) qb.where('e.responsable_id', Number(responsable_id));
    if (tipo && TIPOS_EVENTO.has(tipo)) qb.where('e.tipo', tipo);
    let rows = qb.all();
    if (desde) {
      const d = cut10(desde);
      rows = rows.filter((r) => cut10(r.fecha_inicio) >= d || (r.fecha_fin && cut10(r.fecha_fin) >= d));
    }
    if (hasta) {
      const h = cut10(hasta);
      rows = rows.filter((r) => cut10(r.fecha_inicio) <= h);
    }
    return rows;
  }

  createEvento(b, user = null) {
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw badRequest('El título del evento es obligatorio.');
    const fechaInicio = cut16(b.fecha_inicio);
    if (!fechaInicio) throw badRequest('La fecha de inicio es obligatoria.');
    const fechaFin = cut16(b.fecha_fin) || fechaInicio;
    if (cut10(fechaFin) < cut10(fechaInicio)) throw badRequest('La fecha de fin no puede ser anterior al inicio.');

    const proyectoId = toId(b.proyecto_id);
    if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);

    const payload = {
      proyecto_id: proyectoId,
      titulo,
      descripcion: String(b.descripcion || ''),
      tipo: TIPOS_EVENTO.has(b.tipo) ? b.tipo : 'reunion',
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      todo_el_dia: b.todo_el_dia === 0 || b.todo_el_dia === false ? 0 : 1,
      responsable_id: toId(b.responsable_id) || user?.id || null,
    };
    this.eventoRepo.validate(payload);
    return this.eventoRepo.create(payload, user);
  }

  updateEvento(id, b, user = null) {
    const ex = this.eventoRepo.findById(Number(id));
    if (!ex) return false;
    const pick = (k, val) => (b[k] !== undefined ? val : ex[k]);
    const proyectoId = pick('proyecto_id', toId(b.proyecto_id));
    if (proyectoId && !this.proyectoRepo.findById(proyectoId)) throw badRequest('El proyecto indicado no existe.', 404);

    const fechaInicio = pick('fecha_inicio', cut16(b.fecha_inicio)) || ex.fecha_inicio;
    const fechaFin = pick('fecha_fin', cut16(b.fecha_fin)) || fechaInicio;
    if (cut10(fechaFin) < cut10(fechaInicio)) throw badRequest('La fecha de fin no puede ser anterior al inicio.');

    const payload = {
      proyecto_id: proyectoId,
      titulo: b.titulo !== undefined ? (String(b.titulo).trim() || ex.titulo) : ex.titulo,
      descripcion: pick('descripcion', String(b.descripcion || '')),
      tipo: b.tipo !== undefined && TIPOS_EVENTO.has(b.tipo) ? b.tipo : ex.tipo,
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      todo_el_dia: b.todo_el_dia !== undefined ? (b.todo_el_dia === 0 || b.todo_el_dia === false ? 0 : 1) : ex.todo_el_dia,
      responsable_id: pick('responsable_id', toId(b.responsable_id)),
    };
    this.eventoRepo.validate(payload, { partial: true });
    this.eventoRepo.update(ex.id, payload, user);
    return true;
  }

  deleteEvento(id) {
    return this.eventoRepo.delete(Number(id));
  }

  /**
   * Unifica eventos, hitos con fecha objetivo y tareas con fecha de vencimiento/inicio en un formato común para el calendario.
   */
  getCalendarioUnificado({ proyecto_id, responsable_id, desde, hasta } = {}) {
    const inRange = (iso) => {
      const d = cut10(iso);
      if (!d) return false;
      if (desde && d < cut10(desde)) return false;
      if (hasta && d > cut10(hasta)) return false;
      return true;
    };

    const eventos = this.listEventos({ proyecto_id, responsable_id, desde, hasta }).map((e) => ({
      uid: `evento-${e.id}`,
      origen: 'evento',
      id: e.id,
      proyecto_id: e.proyecto_id,
      proyecto_nombre: e.proyecto_nombre || '',
      titulo: e.titulo,
      descripcion: e.descripcion || '',
      tipo: e.tipo,
      fecha: cut10(e.fecha_inicio),
      fecha_inicio: e.fecha_inicio,
      fecha_fin: e.fecha_fin || e.fecha_inicio,
      todo_el_dia: Boolean(e.todo_el_dia),
      responsable_nombre: e.responsable_nombre || '',
    }));

    const hitoQb = this.hitoRepo.query('h')
      .select('h.*', "COALESCE(p.nombre, '') as proyecto_nombre")
      .leftJoin('proyectos', 'p', 'p.id', 'h.proyecto_id');
    if (proyecto_id) hitoQb.where('h.proyecto_id', Number(proyecto_id));
    const hitos = hitoQb.all()
      .filter((h) => inRange(h.fecha_objetivo))
      .map((h) => ({
        uid: `hito-${h.id}`,
        origen: 'hito',
        id: h.id,
        proyecto_id: h.proyecto_id,
        proyecto_nombre: h.proyecto_nombre || '',
        titulo: `Hito: ${h.nombre}`,
        descripcion: h.descripcion || '',
        tipo: 'hito',
        estado: h.estado,
        fecha: cut10(h.fecha_objetivo),
        fecha_inicio: cut10(h.fecha_objetivo),
        fecha_fin: cut10(h.fecha_objetivo),
        todo_el_dia: true,
        responsable_nombre: '',
      }));

    const tareaQb = this.tareaRepo.query('t')
      .select('t.*', "COALESCE(u.nombre, '') as responsable_nombre", "COALESCE(p.nombre, '') as proyecto_nombre")
      .leftJoin('usuarios', 'u', 'u.id', 't.responsable_id')
      .leftJoin('proyectos', 'p', 'p.id', 't.proyecto_id');
    if (proyecto_id) tareaQb.where('t.proyecto_id', Number(proyecto_id));
    if (responsable_id) tareaQb.where('t.responsable_id', Number(responsable_id));
    const tareas = tareaQb.all()
      .filter((t) => t.estado !== ESTADOS_TAREA.CANCELADA && inRange(t.fecha_vencimiento || t.fecha_inicio))
      .map((t) => {
        const f = cut10(t.fecha_vencimiento || t.fecha_inicio);
        return {
          uid: `tarea-${t.id}`,
          origen: 'tarea',
          id: t.id,
          proyecto_id: t.proyecto_id,
          proyecto_nombre: t.proyecto_nombre || '',
          titulo: t.titulo,
          descripcion: '',
          tipo: 'tarea',
          estado: t.estado,
          prioridad: t.prioridad,
          fecha: f,
          fecha_inicio: f,
          fecha_fin: f,
          todo_el_dia: true,
          responsable_nombre: t.responsable_nombre || '',
        };
      });

    const suscripciones = this.suscripcionRepo.query()
      .where('estado', 'activa')
      .where('proximo_cobro_fecha', '!=', '')
      .all()
      .filter((s) => inRange(s.proximo_cobro_fecha))
      .map((s) => ({
        uid: `suscripcion-${s.id}`,
        origen: 'suscripcion',
        id: s.id,
        proyecto_id: null,
        proyecto_nombre: '',
        titulo: `Suscripción: ${s.descripcion || `#${s.id}`}`,
        descripcion: s.descripcion || '',
        tipo: 'suscripcion',
        estado: s.estado,
        fecha: cut10(s.proximo_cobro_fecha),
        fecha_inicio: cut10(s.proximo_cobro_fecha),
        fecha_fin: cut10(s.proximo_cobro_fecha),
        todo_el_dia: true,
        responsable_nombre: '',
      }));

    const requerimientos = this.pedidoRepo.query()
      .whereNotIn('estado', [ESTADOS_PEDIDO.CANCELADO, ESTADOS_PEDIDO.ENTREGADO])
      .where('fecha_est', '!=', '')
      .whereNotNull('fecha_est')
      .all()
      .filter((pd) => inRange(pd.fecha_est))
      .map((pd) => ({
        uid: `requerimiento-${pd.id}`,
        origen: 'requerimiento',
        id: pd.id,
        proyecto_id: null,
        proyecto_nombre: '',
        titulo: `Requerimiento #${pd.pedido}`,
        descripcion: pd.observaciones || '',
        tipo: 'requerimiento',
        estado: pd.estado,
        fecha: cut10(pd.fecha_est),
        fecha_inicio: cut10(pd.fecha_est),
        fecha_fin: cut10(pd.fecha_est),
        todo_el_dia: true,
        responsable_nombre: '',
      }));

    const facturasVencidas = this._facturasPorVencer(inRange);
    const fceTacitas = this._fceAceptacionTacita(inRange);
    const garantiasVenc = this._garantiasPorVencer(inRange);

    let afipItems = [];
    try {
      const diasVentana = desde && hasta
        ? Math.max(0, Math.ceil((Date.parse(`${cut10(hasta)}T00:00:00Z`) - Date.parse(`${cut10(desde)}T00:00:00Z`)) / 86400000))
        : 365;
      afipItems = (getVencimientosAfip({ dias: diasVentana }) || [])
        .filter((v) => v.fecha_vencimiento && inRange(v.fecha_vencimiento))
        .map((v, idx) => ({
          uid: `afip-${v.tipo}-${idx}`,
          origen: 'afip',
          id: null,
          proyecto_id: null,
          proyecto_nombre: '',
          titulo: `AFIP: ${v.descripcion || v.tipo}`,
          descripcion: v.estado || '',
          tipo: 'afip',
          estado: v.estado,
          fecha: cut10(v.fecha_vencimiento),
          fecha_inicio: cut10(v.fecha_vencimiento),
          fecha_fin: cut10(v.fecha_vencimiento),
          todo_el_dia: true,
          responsable_nombre: '',
        }));
    } catch { /* sin AFIP configurado el calendario sigue sin esa fuente */ }

    const legales = (() => {
      try {
        const emps = this.empleadoRepo.query().where('activo', 1).all();
        const items = [];
        for (const emp of emps) {
          const nombreEmp = `${emp.apellido || ''} ${emp.nombre || ''}`.trim();
          for (const [campo, etiqueta] of [['examen_medico_vto', 'Examen médico'], ['vencimiento_contrato', 'Contrato']]) {
            const fecha = cut10(emp[campo] || '');
            if (!fecha || !inRange(fecha)) continue;
            items.push({
              uid: `rrhh_vencimiento-${emp.id}-${campo}`,
              origen: 'rrhh_vencimiento',
              id: emp.id,
              proyecto_id: null,
              proyecto_nombre: '',
              titulo: `${etiqueta} vence: ${nombreEmp}`,
              descripcion: `${etiqueta} · Legajo ${emp.legajo || ''}`.trim(),
              tipo: 'rrhh_vencimiento',
              estado: emp.situacion_revista_afip || '',
              fecha,
              fecha_inicio: fecha,
              fecha_fin: fecha,
              todo_el_dia: true,
              responsable_nombre: '',
            });
          }
        }
        return items;
      } catch { return []; }
    })();

    const egresos = (() => {
      try {
        const sumarDias = (iso, dias) => {
          const d = new Date(`${iso}T00:00:00Z`);
          d.setUTCDate(d.getUTCDate() + dias);
          return d.toISOString().slice(0, 10);
        };
        const sumarHabiles = (iso, habiles) => {
          const d = new Date(`${iso}T00:00:00Z`);
          let restantes = habiles;
          while (restantes > 0) {
            d.setUTCDate(d.getUTCDate() + 1);
            const dow = d.getUTCDay();
            if (dow >= 1 && dow <= 5) restantes -= 1;
          }
          return d.toISOString().slice(0, 10);
        };
        const liquidacionRepoLocal = this.liquidacionRepo || new BaseRepository({ model: MODELS.liquidaciones_sueldos });
        const conLiquidacionFinal = new Set(
          liquidacionRepoLocal.query().where('tipo_liquidacion', 'Liquidación Final').where('estado', ESTADOS_LIQUIDACION.CONFIRMADA).all()
            .flatMap(l => [l.empleado_id].filter(Boolean).map(Number)),
        );
        // Confirmada con recibo del empleado: se resuelve por recibos si la liquidación no guarda empleado directo.
        try {
          const reciboRepoLocal = new BaseRepository({ model: MODELS.liquidacion_recibos });
          for (const r of reciboRepoLocal.query().all()) {
            const liq = liquidacionRepoLocal.findById(Number(r.liquidacion_id));
            if (liq && liq.tipo_liquidacion === 'Liquidación Final' && liq.estado === ESTADOS_LIQUIDACION.CONFIRMADA) conLiquidacionFinal.add(Number(r.empleado_id));
          }
        } catch { /* sin recibos legibles: se usa el conjunto por liquidación */ }
        const items = [];
        for (const emp of this.empleadoRepo.query().all()) {
          const baja = cut10(emp.fecha_baja || '');
          if (!baja) continue;
          const nombreEmp = `${emp.apellido || ''} ${emp.nombre || ''}`.trim();
          if (!conLiquidacionFinal.has(Number(emp.id))) {
            const vencePago = sumarHabiles(baja, 4);
            if (inRange(vencePago)) items.push({
              uid: `egreso-${emp.id}-pago-liquidacion`,
              origen: 'rrhh_vencimiento',
              id: emp.id,
              proyecto_id: null,
              proyecto_nombre: '',
              titulo: `Pagar liquidación final: ${nombreEmp}`,
              descripcion: `Vence a los 4 días hábiles de la baja (${baja}) · Legajo ${emp.legajo || ''}`.trim(),
              tipo: 'rrhh_vencimiento',
              estado: 'liquidacion_final_pago',
              fecha: vencePago, fecha_inicio: vencePago, fecha_fin: vencePago,
              todo_el_dia: true,
              responsable_nombre: '',
            });
          }
          if (!cut10(emp.art80_entregado_en || '')) {
            const venceArt80 = sumarDias(baja, 30);
            if (inRange(venceArt80)) items.push({
              uid: `egreso-${emp.id}-art80`,
              origen: 'rrhh_vencimiento',
              id: emp.id,
              proyecto_id: null,
              proyecto_nombre: '',
              titulo: `Entregar certificado Art. 80: ${nombreEmp}`,
              descripcion: `Dentro de los 30 días corridos de la baja (${baja}) · Legajo ${emp.legajo || ''}`.trim(),
              tipo: 'rrhh_vencimiento',
              estado: 'art80',
              fecha: venceArt80, fecha_inicio: venceArt80, fecha_fin: venceArt80,
              todo_el_dia: true,
              responsable_nombre: '',
            });
          }
        }
        return items;
      } catch { return []; }
    })();

    const legal = (() => {
      try {
        const items = [];
        for (const soc of this.legalSociedadRepo.query().where('activa', 1).all()) {
          const fecha = cut10(soc.fecha_vencimiento_mandatos || '');
          if (!fecha || !inRange(fecha)) continue;
          items.push({
            uid: `legal-sociedad-${soc.id}-mandatos`,
            origen: 'legal',
            id: soc.id,
            proyecto_id: null,
            proyecto_nombre: '',
            titulo: `Vencen mandatos: ${soc.denominacion || ''}`.trim(),
            descripcion: soc.tipo || '',
            tipo: 'legal',
            estado: 'mandatos',
            fecha, fecha_inicio: fecha, fecha_fin: fecha,
            todo_el_dia: true,
            responsable_nombre: '',
          });
        }
        for (const exp of this.legalExpedienteRepo.query().whereNotIn('estado', ['Cerrado']).all()) {
          const fecha = cut10(exp.proximo_vencimiento || '');
          if (fecha && inRange(fecha)) items.push({
            uid: `legal-expediente-${exp.id}-vto`,
            origen: 'legal',
            id: exp.id,
            proyecto_id: null,
            proyecto_nombre: '',
            titulo: `Vencimiento ${exp.codigo}: ${exp.caratula || ''}`.trim(),
            descripcion: exp.juzgado || '',
            tipo: 'legal',
            estado: exp.estado || '',
            fecha, fecha_inicio: fecha, fecha_fin: fecha,
            todo_el_dia: true,
            responsable_nombre: exp.abogado_responsable || '',
          });
        }
        for (const mov of this.legalMovimientoRepo.query().where('cumplido', 0).all()) {
          const fecha = cut10(mov.vencimiento || '');
          if (!fecha || !inRange(fecha)) continue;
          const exp = this.legalExpedienteRepo.findById(Number(mov.expediente_id));
          items.push({
            uid: `legal-movimiento-${mov.id}-vto`,
            origen: 'legal',
            id: mov.id,
            proyecto_id: null,
            proyecto_nombre: '',
            titulo: `Movimiento ${exp?.codigo || ''}: ${mov.descripcion || ''}`.trim(),
            descripcion: exp?.caratula || '',
            tipo: 'legal',
            estado: 'movimiento',
            fecha, fecha_inicio: fecha, fecha_fin: fecha,
            todo_el_dia: true,
            responsable_nombre: exp?.abogado_responsable || '',
          });
        }
        // Intimaciones no respondidas/cerradas, cuotas pendientes/vencidas y próxima revisión DFE.
        for (const intim of this.legalIntimacionRepo.query().whereNotIn('estado', ['Respondida', 'Cerrada']).all()) {
          const fecha = cut10(intim.fecha_vencimiento || '');
          if (!fecha || !inRange(fecha)) continue;
          items.push({
            uid: `legal-intimacion-${intim.id}-vto`,
            origen: 'legal', id: intim.id, proyecto_id: null, proyecto_nombre: '',
            titulo: `Intimación ${intim.organismo || ''}: ${intim.resumen || intim.numero_actuacion || ''}`.trim(),
            descripcion: intim.tipo || '', tipo: 'legal', estado: intim.estado || '',
            fecha, fecha_inicio: fecha, fecha_fin: fecha, todo_el_dia: true, responsable_nombre: '',
          });
        }
        for (const cuota of this.legalCuotaRepo.query().whereIn('estado', [ESTADOS_CUOTA_PLAN.PENDIENTE, ESTADOS_CUOTA_PLAN.VENCIDA]).all()) {
          const fecha = cut10(cuota.fecha_vencimiento || '');
          if (!fecha || !inRange(fecha)) continue;
          const plan = this.legalPlanRepo.findById(Number(cuota.plan_id));
          items.push({
            uid: `legal-cuota-${cuota.id}-vto`,
            origen: 'legal', id: cuota.id, proyecto_id: null, proyecto_nombre: '',
            titulo: `Cuota ${cuota.numero_cuota} plan ${plan?.numero_plan || ''} (${plan?.organismo || ''})`.trim(),
            descripcion: plan?.tributo || '', tipo: 'legal', estado: cuota.estado || '',
            fecha, fecha_inicio: fecha, fecha_fin: fecha, todo_el_dia: true, responsable_nombre: '',
          });
        }
        for (const dfe of this.legalDfeRepo.query().where('estado', 'Activo').all()) {
          const ultima = cut10(dfe.ultima_revision_en || '');
          if (!ultima) continue;
          const d = new Date(`${ultima}T00:00:00Z`);
          d.setUTCDate(d.getUTCDate() + (Math.max(1, Number(dfe.frecuencia_revision_dias) || 7)));
          const fecha = d.toISOString().slice(0, 10);
          if (!inRange(fecha)) continue;
          items.push({
            uid: `legal-dfe-${dfe.id}-revision`,
            origen: 'legal', id: dfe.id, proyecto_id: null, proyecto_nombre: '',
            titulo: `Revisar DFE ${dfe.organismo || ''} (${dfe.cuit || ''})`.trim(),
            descripcion: dfe.correo_vinculado || '', tipo: 'legal', estado: 'revision_dfe',
            fecha, fecha_inicio: fecha, fecha_fin: fecha, todo_el_dia: true, responsable_nombre: '',
          });
        }
        return items;
      } catch { return []; }
    })();

    const crmAcciones = (() => {
      try {
        return this.oportunidadRepo.query()
          .where('fecha_proxima_accion', '!=', '')
          .all()
          .filter((o) => cut10(o.fecha_proxima_accion) && inRange(cut10(o.fecha_proxima_accion)))
          .filter((o) => !['Ganado', 'Perdido'].includes(String(o.etapa || '')))
          .map((o) => ({
            uid: `crm-accion-${o.id}`,
            origen: 'crm',
            id: o.id,
            proyecto_id: null,
            proyecto_nombre: '',
            titulo: `Acción CRM: ${o.proxima_accion || o.titulo || ''}`.trim(),
            descripcion: o.titulo || '',
            tipo: 'crm_accion',
            estado: o.etapa || '',
            fecha: cut10(o.fecha_proxima_accion),
            fecha_inicio: cut10(o.fecha_proxima_accion),
            fecha_fin: cut10(o.fecha_proxima_accion),
            todo_el_dia: true,
            responsable_nombre: '',
          }));
      } catch { return []; }
    })();

    const altasMedicas = (() => {
      try {
        return this.licenciaRepo.query()
          .where('fecha_alta_medica', '!=', '')
          .whereIn('estado', [ESTADOS_AUSENCIA.PENDIENTE, ESTADOS_AUSENCIA.APROBADA])
          .all()
          .filter((l) => cut10(l.fecha_alta_medica) && inRange(cut10(l.fecha_alta_medica)))
          .map((l) => {
            const emp = this.empleadoRepo.findById(Number(l.empleado_id));
            const nombreEmp = emp ? `${emp.apellido || ''} ${emp.nombre || ''}`.trim() : '';
            return {
              uid: `rrhh-alta-medica-${l.id}`,
              origen: 'rrhh_vencimiento',
              id: l.empleado_id,
              proyecto_id: null,
              proyecto_nombre: '',
              titulo: `Alta médica: ${nombreEmp}`.trim(),
              descripcion: `${l.tipo || ''}${l.numero_siniestro_art ? ` · Siniestro ART ${l.numero_siniestro_art}` : ''}`.trim(),
              tipo: 'rrhh_vencimiento',
              estado: 'alta_medica',
              fecha: cut10(l.fecha_alta_medica),
              fecha_inicio: cut10(l.fecha_alta_medica),
              fecha_fin: cut10(l.fecha_alta_medica),
              todo_el_dia: true,
              responsable_nombre: '',
            };
          });
      } catch { return []; }
    })();

    const flota = (() => {
      try {
        const vehiculos = this.vehiculoRepo.query().where('activo', 1).all();
        const items = [];
        for (const v of vehiculos) {
          for (const [campo, etiqueta] of [['vencimiento_vtv', 'VTV'], ['vencimiento_seguro', 'Seguro'], ['vencimiento_ruta', 'Ruta']]) {
            const fecha = cut10(v[campo] || '');
            if (!fecha || !inRange(fecha)) continue;
            items.push({
              uid: `flota-${v.id}-${campo}`,
              origen: 'flota',
              id: v.id,
              proyecto_id: null,
              proyecto_nombre: '',
              titulo: `${etiqueta} vence: ${v.patente || ''}`.trim(),
              descripcion: v.descripcion || '',
              tipo: 'flota',
              estado: campo,
              fecha,
              fecha_inicio: fecha,
              fecha_fin: fecha,
              todo_el_dia: true,
              responsable_nombre: v.transportista_nombre || '',
            });
          }
        }
        return items;
      } catch { return []; }
    })();

    const casos = (() => {
      try {
        return this.casoRepo.query()
          .whereNotIn('estado', [ESTADOS_CASO.RESUELTO, ESTADOS_CASO.CERRADO, ESTADOS_CASO.CANCELADO])
          .where('fecha_compromiso', '!=', '')
          .whereNotNull('fecha_compromiso')
          .all()
          .filter((c) => inRange(c.fecha_compromiso))
          .map((c) => ({
            uid: `caso-${c.id}`,
            origen: 'caso',
            id: c.id,
            proyecto_id: null,
            proyecto_nombre: '',
            titulo: `Caso ${c.numero || ''}: ${c.titulo || ''}`.trim(),
            descripcion: c.descripcion || '',
            tipo: 'caso',
            estado: c.estado,
            fecha: cut10(c.fecha_compromiso),
            fecha_inicio: cut10(c.fecha_compromiso),
            fecha_fin: cut10(c.fecha_compromiso),
            todo_el_dia: true,
            responsable_nombre: '',
          }));
      } catch { return []; }
    })();

    const tesoreria = (() => {
      try {
        const items = [];
        const cheques = this.chequeRepo.query()
          .whereIn('estado', [ESTADOS_CHEQUE.EN_CARTERA, ESTADOS_CHEQUE.EMITIDO])
          .all()
          .filter((ch) => inRange(ch.fecha_pago));
        for (const ch of cheques) {
          const esIngreso = ch.origen === ORIGENES_CHEQUE.TERCEROS;
          const fecha = cut10(ch.fecha_pago);
          items.push({
            uid: `tesoreria-cheque-${ch.id}`,
            origen: 'tesoreria',
            id: ch.id,
            proyecto_id: null,
            proyecto_nombre: '',
            titulo: `${esIngreso ? 'Cheque en cartera' : 'Cheque emitido'} N° ${ch.numero || ''}${ch.echeq ? ' (E-Cheq)' : ''}`.trim(),
            descripcion: `${ch.banco || ''} · $${Number(ch.monto || 0).toLocaleString('es-AR')}`.trim(),
            tipo: 'tesoreria',
            estado: ch.estado || '',
            fecha, fecha_inicio: fecha, fecha_fin: fecha,
            todo_el_dia: true,
            responsable_nombre: '',
          });
        }
        const prestamoById = new Map(this.prestamoRepo.query().all().map((p) => [Number(p.id), p]));
        const cuotas = this.prestamoCuotaRepo.query()
          .whereIn('estado', [ESTADOS_CUOTA_PRESTAMO.PENDIENTE, ESTADOS_CUOTA_PRESTAMO.VENCIDA])
          .all()
          .filter((c) => inRange(c.fecha_vencimiento))
          .filter((c) => prestamoById.get(Number(c.prestamo_id))?.estado === ESTADOS_PRESTAMO.ACTIVO);
        for (const c of cuotas) {
          const pry = prestamoById.get(Number(c.prestamo_id));
          const fecha = cut10(c.fecha_vencimiento);
          items.push({
            uid: `tesoreria-cuota-prestamo-${c.id}`,
            origen: 'tesoreria',
            id: c.id,
            proyecto_id: null,
            proyecto_nombre: '',
            titulo: `Cuota ${c.numero_cuota}/${pry?.cantidad_cuotas || ''} préstamo ${pry?.acreedor || ''}`.trim(),
            descripcion: `$${Number(c.monto || 0).toLocaleString('es-AR')}`.trim(),
            tipo: 'tesoreria',
            estado: c.estado || '',
            fecha, fecha_inicio: fecha, fecha_fin: fecha,
            todo_el_dia: true,
            responsable_nombre: '',
          });
        }
        try {
          const dilById = new Map(this.diligenciaRepo.query().all().map((d) => [Number(d.id), d]));
          for (const it of this.diligenciaItemRepo.query().where('vencimiento', '!=', '').all()) {
            const fecha = cut10(it.vencimiento || '');
            if (!fecha || !inRange(fecha)) continue;
            const dil = dilById.get(Number(it.diligencia_id));
            const contacto = dil ? this.contactoRepo.findById(Number(dil.contacto_id)) : null;
            items.push({
              uid: `eop-diligencia-${it.id}-vto`,
              origen: 'eop_diligencia',
              id: it.id,
              proyecto_id: null,
              proyecto_nombre: '',
              titulo: `Diligencia vence: ${it.tipo} · ${contacto?.nombre || ''}`.trim(),
              descripcion: it.descripcion || '',
              tipo: 'eop_diligencia',
              estado: it.estado || '',
              fecha, fecha_inicio: fecha, fecha_fin: fecha,
              todo_el_dia: true,
              responsable_nombre: '',
            });
          }
        } catch { /* sin diligencias cargadas el calendario sigue sin esa fuente */ }
        return items;
      } catch { return []; }
    })();

    return [...eventos, ...hitos, ...tareas, ...suscripciones, ...requerimientos, ...facturasVencidas, ...fceTacitas, ...garantiasVenc, ...afipItems, ...casos, ...legales, ...flota, ...egresos, ...legal, ...crmAcciones, ...altasMedicas, ...tesoreria]
      .sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  _fceAceptacionTacita(inRange) {
    try {
      if (!featureEnabled('afip', 'fce_seguimiento')) return [];
      const ventas = this.ventaRepo.query()
        .whereIn('estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA])
        .whereIn('tipo_comprobante', ['FCE-A', 'FCE-B', 'FCE-C'])
        .all()
        .filter((v) => {
          const estado = String(v.fce_estado || '').trim();
          return (!estado || estado === 'Pendiente') && cut10(v.fce_vence_aceptacion_tacita);
        })
        .filter((v) => inRange(v.fce_vence_aceptacion_tacita));
      return ventas.map((v) => ({
        uid: `fce_aceptacion_tacita-${v.id}`,
        origen: 'fce_aceptacion_tacita',
        id: v.id,
        proyecto_id: v.proyecto_id || null,
        proyecto_nombre: '',
        titulo: `Vence aceptación tácita FCE ${v.numero || `#${v.id}`}`,
        descripcion: 'Si el receptor no rechaza antes de esta fecha, la factura se entiende aceptada tácitamente.',
        tipo: 'fce_aceptacion_tacita',
        estado: v.fce_estado || 'Pendiente',
        fecha: cut10(v.fce_vence_aceptacion_tacita),
        fecha_inicio: cut10(v.fce_vence_aceptacion_tacita),
        fecha_fin: cut10(v.fce_vence_aceptacion_tacita),
        todo_el_dia: true,
        responsable_nombre: '',
      }));
    } catch {
      return [];
    }
  }

  _garantiasPorVencer(inRange) {
    try {
      const filas = this.serialRepo.query('ss')
        .select('ss.id, ss.codigo, ss.garantia_hasta, ss.producto_id, p.nombre as producto_nombre')
        .innerJoin('productos', 'p', 'p.id', 'ss.producto_id')
        .where('ss.estado', 'vendido')
        .where('ss.garantia_hasta', '!=', '')
        .whereNotNull('ss.garantia_hasta')
        .all()
        .filter((s) => inRange(s.garantia_hasta));
      return filas.map((s) => ({
        uid: `garantia_vencimiento-${s.id}`,
        origen: 'garantia_vencimiento',
        id: s.id,
        proyecto_id: null,
        proyecto_nombre: '',
        titulo: `Vence garantía ${s.codigo || `#${s.id}`} · ${s.producto_nombre || ''}`.trim(),
        descripcion: '',
        tipo: 'garantia_vencimiento',
        estado: '',
        fecha: cut10(s.garantia_hasta),
        fecha_inicio: cut10(s.garantia_hasta),
        fecha_fin: cut10(s.garantia_hasta),
        todo_el_dia: true,
        responsable_nombre: '',
      }));
    } catch {
      return [];
    }
  }

  _facturasPorVencer(inRange) {
    try {
      const ventas = this.ventaRepo.query()
        .whereIn('estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA])
        .where('fecha_vencimiento', '!=', '')
        .whereNotNull('fecha_vencimiento')
        .all()
        .filter((v) => inRange(v.fecha_vencimiento));
      if (!ventas.length) return [];
      const imputados = getFacturasImputadasMap('ventas', ventas.map((v) => v.id));
      return ventas
        .filter((v) => Number(v.total || 0) - (imputados.get(Number(v.id)) || 0) > 0.005)
        .map((v) => ({
          uid: `factura_vencimiento-${v.id}`,
          origen: 'factura_vencimiento',
          id: v.id,
          proyecto_id: v.proyecto_id || null,
          proyecto_nombre: '',
          titulo: `Vence factura ${v.numero || `#${v.id}`}`,
          descripcion: '',
          tipo: 'factura_vencimiento',
          estado: v.estado,
          fecha: cut10(v.fecha_vencimiento),
          fecha_inicio: cut10(v.fecha_vencimiento),
          fecha_fin: cut10(v.fecha_vencimiento),
          todo_el_dia: true,
          responsable_nombre: '',
        }));
    } catch {
      return [];
    }
  }
}

export const defaultProyectoEventoService = new ProyectoEventoService();
