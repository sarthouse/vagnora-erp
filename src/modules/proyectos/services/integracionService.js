import { BaseRepository } from '../../../core/BaseRepository.js';
import { domainBus } from '../../../core/eventBus.js';
import {
  ESTADOS_VENTA, ESTADOS_OC, REFERENCIAS_TIPO, ESTADOS_COMPRA
} from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { ProyectoService } from './proyectoService.js';

const round2 = (n) => Math.round(n * 100) / 100;

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Integración cross-app del módulo Proyectos (CRM, Ventas, Compras, MRP, RRHH, Tesorería).
 * No importa servicios de otros módulos operativos: coordina por domainBus y consultas de solo lectura.
 * Servicio stateless: solo almacena repositorios/servicios inyectados.
 */
export class ProyectoIntegracionService {
  constructor(deps = {}) {
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.tiempoRepo = deps.tiempoRepo || new BaseRepository({ model: MODELS.tarea_tiempos });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ table: 'ventas' });
    this.compraRepo = deps.compraRepo || new BaseRepository({ table: 'compras' });
    this.ocRepo = deps.ocRepo || new BaseRepository({ table: 'ordenes_compra' });
    this.opProdRepo = deps.opProdRepo || new BaseRepository({ table: 'ordenes_produccion' });
    this.licenciaRepo = deps.licenciaRepo || new BaseRepository({ table: 'empleado_asignaciones_licencia' });
    this.proyectoService = deps.proyectoService || new ProyectoService({
      proyectoRepo: this.proyectoRepo,
      tareaRepo: this.tareaRepo,
      tiempoRepo: this.tiempoRepo,
    });
    this.domainBus = deps.domainBus || domainBus;
  }

  /** Crea un proyecto automáticamente al ganar una oportunidad CRM (idempotente por crm_oportunidad_id). */
  crearProyectoDesdeOportunidad(oportunidad, user = null) {
    if (!oportunidad?.id) return null;
    const existente = this.proyectoRepo.query().where('crm_oportunidad_id', Number(oportunidad.id)).first();
    if (existente) return existente.id;
    const id = this.proyectoService.createProyecto({
      nombre: oportunidad.titulo || `Proyecto Oportunidad #${oportunidad.id}`,
      tipo: 'cliente',
      contacto_id: oportunidad.contacto_id || null,
      presupuesto_monto: Number(oportunidad.valor_estimado ?? oportunidad.monto_estimado ?? 0),
      responsable_id: oportunidad.usuario_id || user?.id || null,
      descripcion: `Creado automáticamente desde oportunidad CRM #${oportunidad.id}.`,
    }, user);
    this.proyectoRepo.update(id, { crm_oportunidad_id: Number(oportunidad.id) }, user);
    return id;
  }

  /**
   * Tarifa para facturar horas: la manual si vino; si no, el costo hora CCT
   * de la categoría del proyecto vigente en el período indicado.
   */
  _resolverTarifaHoras(pry, tarifaManual = 0, periodo = '') {
    const manual = Math.max(0, Number(tarifaManual) || 0);
    if (manual > 0) return { tarifa: manual, fuente: 'manual' };
    const costo = typeof this.proyectoService?.costoHoraProyecto === 'function'
      ? this.proyectoService.costoHoraProyecto(pry, periodo)
      : 0;
    const tarifa = Math.max(0, Number(costo) || 0);
    return { tarifa, fuente: tarifa > 0 ? 'cct' : '' };
  }

  /**
   * Factura las horas facturables pendientes del proyecto generando una Venta en Borrador vía domainBus.
   * Sin `tarifa_hora` manual, usa la tarifa CCT de la categoría del proyecto
   * vigente en el período de la hora pendiente más antigua.
   */
  facturarHorasPendientes(proyectoId, { tarifa_hora = 0 } = {}, user = null) {
    const pid = Number(proyectoId);
    const pry = this.proyectoRepo.findById(pid);
    if (!pry) throw badRequest('Proyecto no encontrado.', 404);
    if (!pry.contacto_id) throw badRequest('El proyecto debe tener un cliente/contacto asignado para facturar horas.');

    return this.tiempoRepo.transaction(() => {
      const pendientes = this.tiempoRepo.query()
        .where('proyecto_id', pid)
        .where('facturable', 1)
        .whereNull('venta_id')
        .all();
      if (!pendientes.length) throw badRequest('No hay horas facturables pendientes de facturar en este proyecto.');

      const minutosTotal = pendientes.reduce((s, p) => s + Number(p.minutos || 0), 0);
      const horasTotal = round2(minutosTotal / 60);
      const fechaMasAntigua = [...pendientes]
        .map((p) => String(p.fecha || '').slice(0, 7))
        .filter(Boolean)
        .sort()[0] || '';
      const { tarifa, fuente } = this._resolverTarifaHoras(pry, tarifa_hora, fechaMasAntigua);
      if (tarifa <= 0) {
        throw badRequest('Indicá una tarifa por hora mayor a cero o asignale al proyecto una categoría CCT con escala vigente para el período de las horas.');
      }

      const result = { venta_id: null };
      this.domainBus.emit('proyecto.facturar_horas', {
        proyecto: pry,
        partes: pendientes,
        horas_total: horasTotal,
        tarifa_hora: tarifa,
        fuente_tarifa: fuente,
        user,
        result,
      });

      if (!result.venta_id) throw badRequest('No se pudo generar el borrador de venta para las horas.');
      for (const p of pendientes) {
        this.tiempoRepo.update(p.id, { venta_id: result.venta_id }, user);
      }
      return {
        venta_id: result.venta_id,
        horas_facturadas: horasTotal,
        partes_count: pendientes.length,
        tarifa_hora: tarifa,
        fuente_tarifa: fuente,
      };
    });
  }

  /** Panel de rentabilidad y vínculos cross-app del proyecto. */
  getRentabilidadYVinculos(proyectoId) {
    const pid = Number(proyectoId);
    const pry = this.proyectoRepo.findById(pid);
    if (!pry) throw badRequest('Proyecto no encontrado.', 404);

    const tiempos = this.tiempoRepo.query().where('proyecto_id', pid).all();
    // Ingresos: ventas vinculadas por proyecto_id O por tiempos.venta_id
    // (las de contrato/horas ya nacen con proyecto_id); Set sin duplicar.
    const ventaIds = [...new Set([
      ...tiempos.map((t) => t.venta_id).filter(Boolean),
      ...this.ventaRepo.query().select('id').where('proyecto_id', pid).all().map((v) => v.id),
    ])];
    const ventas = ventaIds.length
      ? this.ventaRepo.query().whereIn('id', ventaIds).all()
      : [];
    const comprasProyecto = this.compraRepo.query().where('proyecto_id', pid).all();

    const partesPendientes = tiempos.filter((t) => t.facturable && !t.venta_id);
    const horasFacturablesPendientes = round2(
      partesPendientes.reduce((s, t) => s + Number(t.minutos || 0), 0) / 60,
    );
    const periodoTarifaCct = partesPendientes
      .map((t) => String(t.fecha || '').slice(0, 7))
      .filter(Boolean)
      .sort()[0] || String(pry.fecha_inicio || '').slice(0, 7);
    const costoHoraCct = typeof this.proyectoService?.costoHoraProyecto === 'function'
      ? this.proyectoService.costoHoraProyecto(pry, periodoTarifaCct)
      : 0;
    const horasFacturadas = round2(
      tiempos.filter((t) => t.facturable && t.venta_id).reduce((s, t) => s + Number(t.minutos || 0), 0) / 60,
    );

    const tareasPry = this.tareaRepo.query().where('proyecto_id', pid).all();
    const ocIds = [...new Set(tareasPry.filter((t) => t.referencia_tipo === REFERENCIAS_TIPO.ORDEN_COMPRA && t.referencia_id).map((t) => Number(t.referencia_id)))];
    const opIds = [...new Set(tareasPry.filter((t) => t.referencia_tipo === REFERENCIAS_TIPO.ORDEN_PRODUCCION && t.referencia_id).map((t) => Number(t.referencia_id)))];
    const ordenesCompra = ocIds.length ? this.ocRepo.query().whereIn('id', ocIds).all() : [];
    const ordenesProduccion = opIds.length ? this.opProdRepo.query().whereIn('id', opIds).all() : [];

    const totalFacturado = round2(
      ventas.filter((v) => v.estado !== ESTADOS_VENTA.ANULADA).reduce((s, v) => s + Number(v.total || 0), 0),
    );
    const ingresosConfirmados = round2(
      ventas
        .filter((v) => [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(v.estado))
        .reduce((s, v) => s + Number(v.total || 0), 0),
    );
    const costosCompras = round2(
      comprasProyecto
        .filter((c) => ![ESTADOS_COMPRA.BORRADOR, ESTADOS_COMPRA.ANULADA].includes(c.estado))
        .reduce((s, c) => s + Number(c.total || 0), 0),
    );
    const minutosTotales = tiempos.reduce((s, t) => s + Number(t.minutos || 0), 0);
    const periodoCostoHoras = tiempos
      .map((t) => String(t.fecha || '').slice(0, 7))
      .filter(Boolean)
      .sort()[0] || periodoTarifaCct;
    const costoHoraParaTotal = typeof this.proyectoService?.costoHoraProyecto === 'function'
      ? this.proyectoService.costoHoraProyecto(pry, periodoCostoHoras)
      : costoHoraCct;
    const costoHoras = round2((minutosTotales / 60) * Number(costoHoraParaTotal || 0));
    const totalComprasOc = round2(
      ordenesCompra.filter((o) => o.estado !== ESTADOS_OC.CANCELADA).reduce((s, o) => s + Number(o.total_estimado || 0), 0),
    );

    const presupuestoMonto = round2(Number(pry.presupuesto_monto || 0));
    return {
      presupuesto_monto: presupuestoMonto,
      ingresos_facturados: ingresosConfirmados,
      total_facturado: totalFacturado,
      costos_compras: costosCompras,
      costo_horas: costoHoras,
      compras: comprasProyecto,
      margen_estimado: round2(ingresosConfirmados - costosCompras - costoHoras),
      desvio_presupuesto: round2((costosCompras + costoHoras) - presupuestoMonto),
      total_compras_estimado: totalComprasOc,
      horas_facturables_pendientes: horasFacturablesPendientes,
      horas_facturadas: horasFacturadas,
      costo_hora_cct: round2(Number(costoHoraCct || 0)),
      periodo_tarifa_cct: periodoTarifaCct,
      categoria_cct_id: pry.categoria_cct_id || null,
      convenio_cct_id: pry.convenio_cct_id || null,
      ventas,
      ordenes_compra: ordenesCompra,
      ordenes_produccion: ordenesProduccion,
    };
  }

  /** Ausencias/licencias aprobadas en RRHH (para planificar tareas sin superposiciones). */
  listAusenciasRrhh({ desde = '', hasta = '' } = {}) {
    const rows = this.licenciaRepo.query('al')
      .select('al.*', "COALESCE(e.nombre, '') as empleado_nombre")
      .leftJoin('empleados', 'e', 'e.id', 'al.empleado_id')
      .where('al.estado', 'Aprobada')
      .all();
    return rows.filter((r) => {
      if (desde && r.fecha_fin && r.fecha_fin < desde) return false;
      if (hasta && r.fecha_inicio && r.fecha_inicio > hasta) return false;
      return true;
    });
  }
}

export const defaultProyectoIntegracionService = new ProyectoIntegracionService();
