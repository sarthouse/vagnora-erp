import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  createStateMachine,
  ESTADOS_ORDEN,
  ESTADOS_ETAPA,
  ESTADOS_OP_STOCK,
  ESTADOS_REQUERIMIENTO,
  REFERENCIAS_TIPO,
  TIPOS_OPERACION_STOCK,
  CARACTERES_DOCUMENTO,
} from '../../../core/stateMachine.js';
import { REQUERIMIENTO_SM, sincronizarEstadoRequerimiento } from './requerimientoService.js';
import { MODELS } from '../../../db/models.js';
import { applyListOptions } from '../../../routes/http.js';

export const ORDEN_SM = createStateMachine({
  [ESTADOS_ORDEN.BORRADOR]: [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO, ESTADOS_ORDEN.COMPLETADA, ESTADOS_ORDEN.CANCELADA],
  [ESTADOS_ORDEN.PLANIFICADA]: [ESTADOS_ORDEN.EN_PROCESO, ESTADOS_ORDEN.COMPLETADA, ESTADOS_ORDEN.CANCELADA],
  [ESTADOS_ORDEN.EN_PROCESO]: [ESTADOS_ORDEN.COMPLETADA, ESTADOS_ORDEN.CANCELADA],
  [ESTADOS_ORDEN.COMPLETADA]: [],
  [ESTADOS_ORDEN.CANCELADA]: [],
}, { label: 'Orden de Producción' });

export const ETAPA_SM = createStateMachine({
  [ESTADOS_ETAPA.PENDIENTE]: [ESTADOS_ETAPA.EN_PROCESO, ESTADOS_ETAPA.TERMINADA, ESTADOS_ETAPA.COMPLETADA],
  [ESTADOS_ETAPA.EN_PROCESO]: [ESTADOS_ETAPA.COMPLETADA, ESTADOS_ETAPA.PENDIENTE, ESTADOS_ETAPA.TERMINADA],
  [ESTADOS_ETAPA.TERMINADA]: [ESTADOS_ETAPA.COMPLETADA, ESTADOS_ETAPA.EN_PROCESO],
  [ESTADOS_ETAPA.COMPLETADA]: [],
}, { label: 'Etapa de Producción' });
import { getEmpresaConfig, resolveNumeroDocumento, getNextNumeroDocumento } from '../../base/services/configService.js';
import { resolverPrecioCompra } from '../../comercial/services/condicionesComercialesService.js';
import { getActiveRecetaForPlantilla } from './recetaService.js';
import { getInventarioResumen, reconciliarReservasStock } from '../../inventario/services/inventarioService.js';
import { anularOperacionStock, deleteOperacionStock, createOperacionStock, confirmarOperacionStock } from '../../inventario/services/operacionStockService.js';
import { domainBus } from '../../../core/eventBus.js';
import { defaultSelloService } from './selloService.js';
import { defaultEopService } from '../../eop/services/eopService.js';
import { createCompra, deleteCompra } from '../../compras/services/compraService.js';
import { defaultPortalService } from '../../base/services/portalService.js';
import {
  explodeRecetaLineForOrden,
  planificarDocumentosOrden,
  consumirInsumosEtapa,
  registrarMermaEtapa,
  ensureUbicacionTaller,
  devolverRemanenteEtapa as devolverRemanenteEtapaHelper,
  resumenStockTallerEtapa,
} from './produccionStockHelper.js';
import { snapshotOrdenDesdeDetalle } from '../print/produccionDeclarativo.js';
import {
  getIngresadoPorOrdenMap,
  getRemanenteIngresoOrden,
  ingresarRemanenteAlCompletarOrden,
  ingresarParcialOrden,
} from './produccionCierreHelper.js';

class OrdenRepository extends BaseRepository {
  constructor() {
    super({
      table: 'ordenes_produccion',
      defaultOrder: 'id DESC',
      audit: true,
      columns: ['codigo', 'requerimiento_id', 'plantilla_id', 'receta_id', 'estado', 'fecha_inicio', 'fecha_objetivo', 'notas', 'lote_personalizado', 'archivado'],
    });
  }
}

export const ordenRepo = new OrdenRepository();
export const ordenEtapaRepo = new BaseRepository({ model: MODELS.orden_etapas });
export const centroTrabajoRepo = new BaseRepository({ model: MODELS.centros_trabajo });
export const ordenLineaRepo = new BaseRepository({ model: MODELS.orden_lineas });
export const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });

const recetaLineaRepo = new BaseRepository({ table: 'receta_lineas' });
const recetaEtapaRepo = new BaseRepository({ table: 'receta_etapas' });
const etapaConfigRepo = new BaseRepository({ table: 'etapas_config' });
const movimientoStockRepo = new BaseRepository({ table: 'movimientos_stock' });
const vProductoRepo = new BaseRepository({ table: 'v_productos' });
const pedidoRepo = new BaseRepository({ table: 'requerimientos' });
const contactoRepo = new BaseRepository({ table: 'contactos' });
const pedidoLineaRepo = new BaseRepository({ table: 'requerimiento_lineas' });
const requerimientoInsumoRepo = new BaseRepository({ table: 'requerimiento_insumos' });
const ubicacionRepo = new BaseRepository({ table: 'ubicaciones' });
const compraRepo = new BaseRepository({ table: 'compras' });
const empresaConfigRepo = new BaseRepository({ table: 'empresa_config' });
const operacionStockRepo = new BaseRepository({ table: 'operaciones_stock' });
const operacionStockLineaRepo = new BaseRepository({ table: 'operacion_stock_lineas' });
const etapaDesvioRepo = new BaseRepository({ model: MODELS.etapa_desvios });
export const MOTIVOS_DESVIO = ['costura', 'material', 'talle', 'terminacion', 'otros'];

/** Aviso al taller asignado a una etapa: genera/reutiliza su enlace de portal y emite el evento (tópicos/Slack/webhooks/correo por bindings lo recogen). Nunca rompe la operación de negocio. */
function emitirAvisoTallerAsignada(orden, etapa, user = null) {
  if (!orden?.id || !etapa?.id || !etapa.taller_id) return;
  try {
    const enlace = defaultPortalService.crearEnlaceTallerEtapaSincrono(etapa.id, etapa.taller_id, user);
    domainBus.emit('orden.etapa_taller_asignada', {
      orden,
      etapa,
      taller_id: Number(etapa.taller_id),
      taller_nombre: contactoRepo.findById(Number(etapa.taller_id))?.nombre || '',
      enlace_taller: enlace?.url || '',
      user,
    });
  } catch (err) {
    console.warn('[produccion] No se pudo avisar la asignación de taller:', err?.message || err);
  }
}
const casoRepoScorecard = new BaseRepository({ model: MODELS.casos });

function addDaysISO(isoDate, days) {
  if (!isoDate) return null;
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function diffDaysISO(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const a = new Date(`${startIso}T00:00:00Z`);
  const b = new Date(`${endIso}T00:00:00Z`);
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export class ProduccionService {
  /**
   * @param {object} [deps]
   */
  constructor({
    ordenRepo: oRepo = ordenRepo,
    ordenEtapaRepo: oeRepo = ordenEtapaRepo,
    ordenLineaRepo: olRepo = ordenLineaRepo,
    planCuentaRepo: pcRepo = planCuentaRepo,
    recetaLineaRepo: rlRepo = recetaLineaRepo,
    recetaEtapaRepo: reRepo = recetaEtapaRepo,
    etapaConfigRepo: ecRepo = etapaConfigRepo,
    movimientoStockRepo: msRepo = movimientoStockRepo,
    vProductoRepo: vpRepo = vProductoRepo,
    pedidoRepo: pRepo = pedidoRepo,
    pedidoLineaRepo: plRepo = pedidoLineaRepo,
    ubicacionRepo: uRepo = ubicacionRepo,
    compraRepo: cRepo = compraRepo,
    empresaConfigRepo: empRepo = empresaConfigRepo,
    operacionStockRepo: osRepo = operacionStockRepo,
    operacionStockLineaRepo: oslRepo = operacionStockLineaRepo,
    compraService = null,
    operacionStockService = null,
    tallerTarifaRepo = null,
    selloService = defaultSelloService,
  } = {}) {
    this.ordenRepo = oRepo;
    this.ordenEtapaRepo = oeRepo;
    this.ordenLineaRepo = olRepo;
    this.planCuentaRepo = pcRepo;
    this.recetaLineaRepo = rlRepo;
    this.recetaEtapaRepo = reRepo;
    this.etapaConfigRepo = ecRepo;
    this.movimientoStockRepo = msRepo;
    this.vProductoRepo = vpRepo;
    this.pedidoRepo = pRepo;
    this.pedidoLineaRepo = plRepo;
    this.ubicacionRepo = uRepo;
    this.compraRepo = cRepo;
    this.empresaConfigRepo = empRepo;
    this.operacionStockRepo = osRepo;
    this.operacionStockLineaRepo = oslRepo;
    this.compraService = compraService;
    this.operacionStockService = operacionStockService;
    this.tallerTarifaRepo = tallerTarifaRepo || new BaseRepository({ model: MODELS.taller_tarifas });
    this.selloService = selloService;
  }

  /** Tarifa por unidad acordada con un taller para una etapa (con vigencia). 0 si no hay acuerdo. */
  resolverTarifaTaller({ taller_id = null, etapa_id = null, receta_etapa_id = null, fecha = '' } = {}) {
    if (!taller_id) return 0;
    const periodo = String(fecha || '').slice(0, 7);
    const candidatas = this.tallerTarifaRepo.query()
      .where('taller_id', Number(taller_id))
      .all()
      .filter(t => Number(t.activo ?? 1) === 1)
      .filter(t => {
        const desde = String(t.vigencia_desde || '').slice(0, 7) || '0000-00';
        const hasta = String(t.vigencia_hasta || '').slice(0, 7) || '9999-99';
        return !periodo || (desde <= periodo && periodo <= hasta);
      });
    const prioridad = (t) => {
      if (receta_etapa_id && Number(t.receta_etapa_id || 0) === Number(receta_etapa_id)) return 3;
      if (etapa_id && Number(t.etapa_id || 0) === Number(etapa_id)) return 2;
      if (!t.receta_etapa_id && !t.etapa_id) return 1;
      return 0;
    };
    const elegida = candidatas
      .filter(t => prioridad(t) > 0)
      .sort((a, b) => prioridad(b) - prioridad(a)
        || String(b.vigencia_desde || '').localeCompare(String(a.vigencia_desde || '')))[0];
    return Math.max(0, Number(elegida?.precio_unidad || 0));
  }

  listTarifasTaller(tallerId = null) {
    const q = this.tallerTarifaRepo.query('tt')
      .select('tt.*', "COALESCE(c.nombre, '') as taller_nombre", "COALESCE(ec.nombre, '') as etapa_nombre", "COALESCE(re.nombre, '') as receta_etapa_nombre")
      .leftJoin('contactos', 'c', 'c.id', 'tt.taller_id')
      .leftJoin('etapas_config', 'ec', 'ec.id', 'tt.etapa_id')
      .leftJoin('receta_etapas', 're', 're.id', 'tt.receta_etapa_id')
      .orderBy('tt.id', 'DESC');
    if (tallerId) q.where('tt.taller_id', Number(tallerId));
    return q.all();
  }

  _payloadTarifaTaller(b = {}, ex = null) {
    const payload = {
      taller_id: b.taller_id !== undefined ? Number(b.taller_id || 0) : Number(ex?.taller_id || 0),
      etapa_id: b.etapa_id !== undefined ? (b.etapa_id ? Number(b.etapa_id) : null) : (ex?.etapa_id || null),
      receta_etapa_id: b.receta_etapa_id !== undefined ? (b.receta_etapa_id ? Number(b.receta_etapa_id) : null) : (ex?.receta_etapa_id || null),
      precio_unidad: Math.max(0, Number(b.precio_unidad !== undefined ? b.precio_unidad : ex?.precio_unidad || 0)),
      vigencia_desde: String(b.vigencia_desde !== undefined ? b.vigencia_desde : ex?.vigencia_desde || '').slice(0, 7),
      vigencia_hasta: String(b.vigencia_hasta !== undefined ? b.vigencia_hasta : ex?.vigencia_hasta || '').slice(0, 7),
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : Number(ex?.activo ?? 1),
    };
    if (!payload.taller_id) throw new Error('El taller es obligatorio.');
    if (payload.vigencia_hasta && payload.vigencia_desde && payload.vigencia_hasta < payload.vigencia_desde) {
      throw new Error('La vigencia hasta no puede ser anterior a la vigencia desde.');
    }
    return payload;
  }

  createTarifaTaller(b = {}, user = null) {
    const payload = this._payloadTarifaTaller(b);
    this.tallerTarifaRepo.validate(payload);
    const id = this.tallerTarifaRepo.create(payload, user);
    return this.tallerTarifaRepo.findById(id);
  }

  updateTarifaTaller(id, b = {}, user = null) {
    const ex = this.tallerTarifaRepo.findById(Number(id));
    if (!ex) return false;
    const payload = this._payloadTarifaTaller(b, ex);
    this.tallerTarifaRepo.validate(payload, { partial: true });
    return this.tallerTarifaRepo.update(Number(id), payload, user);
  }

  deleteTarifaTaller(id) {
    return this.tallerTarifaRepo.delete(Number(id));
  }

  // ── Centros de trabajo, capacidad y rendimiento ─────────────────────────────

  listCentrosTrabajo() {
    return centroTrabajoRepo.query('ct')
      .select('ct.*', "COALESCE(c.nombre, '') as contacto_nombre")
      .leftJoin('contactos', 'c', 'c.id', 'ct.contacto_id')
      .orderBy('ct.nombre', 'ASC')
      .orderBy('ct.id', 'ASC')
      .all();
  }

  _payloadCentroTrabajo(b = {}, ex = null) {
    const nombre = String(b.nombre !== undefined ? b.nombre : ex?.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del centro de trabajo es obligatorio.');
    const tipoRaw = b.tipo !== undefined ? b.tipo : ex?.tipo;
    const tipo = ['interno', 'taller'].includes(tipoRaw) ? tipoRaw : 'interno';
    const contactoId = b.contacto_id !== undefined ? (b.contacto_id ? Number(b.contacto_id) : null) : (ex?.contacto_id || null);
    if (tipo === 'taller' && !contactoId) throw new Error('Un centro de tipo taller requiere el contacto del taller.');
    return {
      nombre,
      tipo,
      contacto_id: tipo === 'taller' ? contactoId : null,
      capacidad_unidades_dia: Math.max(0, Number(b.capacidad_unidades_dia !== undefined ? b.capacidad_unidades_dia : ex?.capacidad_unidades_dia || 0) || 0),
      activo: b.activo !== undefined ? (Number(b.activo) ? 1 : 0) : Number(ex?.activo ?? 1),
    };
  }

  createCentroTrabajo(b = {}, user = null) {
    const payload = this._payloadCentroTrabajo(b);
    centroTrabajoRepo.validate(payload);
    const id = centroTrabajoRepo.create(payload, user);
    return centroTrabajoRepo.findById(id);
  }

  updateCentroTrabajo(id, b = {}, user = null) {
    const ex = centroTrabajoRepo.findById(Number(id));
    if (!ex) return false;
    const payload = this._payloadCentroTrabajo(b, ex);
    centroTrabajoRepo.validate(payload, { partial: true });
    return centroTrabajoRepo.update(Number(id), payload, user);
  }

  deleteCentroTrabajo(id) {
    return centroTrabajoRepo.delete(Number(id));
  }

  _resolverCentroEtapa(etapa, centros) {
    // Prioridad: centro explícito de la etapa → centro del taller asignado.
    // Sin centro explícito ni taller, la etapa queda sin asignar (visible en
    // capacidad como carga sin imputar) en vez de caer en el primer interno.
    if (etapa.centro_trabajo_id) {
      const explicito = centros.find(c => Number(c.id) === Number(etapa.centro_trabajo_id));
      if (explicito) return explicito;
    }
    if (etapa.taller_id) {
      return centros.find(c => c.tipo === 'taller' && Number(c.contacto_id || 0) === Number(etapa.taller_id)) || null;
    }
    return null;
  }

  /**
   * Carga diaria por centro contra su capacidad en unidades por día. La
   * carga de una etapa se prorratea entre los días de su ventana estimada.
   * Capacidad 0 = sin límite (se informa la carga, sin porcentaje).
   */
  getCapacidadTrabajo({ desde = '', hasta = '' } = {}) {
    const hoy = new Date().toISOString().slice(0, 10);
    let desdeF = String(desde || hoy).slice(0, 10);
    let hastaF = String(hasta || addDaysISO(desdeF, 30)).slice(0, 10);
    if (hastaF < desdeF) [desdeF, hastaF] = [hastaF, desdeF];
    if ((diffDaysISO(desdeF, hastaF) ?? 0) > 366) hastaF = addDaysISO(desdeF, 366);

    const centros = this.listCentrosTrabajo()
      .filter(c => Number(c.activo ?? 1) === 1)
      .sort((a, b) => Number(a.id) - Number(b.id));
    const etapas = ordenEtapaRepo.query('oe')
      .select('oe.id, oe.orden_id, oe.nombre, oe.taller_id, oe.centro_trabajo_id, oe.estado, oe.cantidad_objetivo, oe.fecha_inicio_est, oe.fecha_fin_est, op.fecha_inicio as orden_fecha_inicio')
      .innerJoin('ordenes_produccion', 'op', 'op.id', 'oe.orden_id')
      .whereIn('oe.estado', [ESTADOS_ETAPA.PENDIENTE, ESTADOS_ETAPA.EN_PROCESO, ESTADOS_ETAPA.TERMINADA])
      .all()
      .map(e => ({ ...e, _centro_id: this._resolverCentroEtapa(e, centros)?.id || null }));

    const dias = [];
    for (let fecha = desdeF, i = 0; fecha <= hastaF && i <= 400; fecha = addDaysISO(fecha, 1), i += 1) {
      for (const centro of centros) {
        let carga = 0;
        const detalle = [];
        for (const e of etapas) {
          if (e._centro_id !== centro.id) continue;
          const ini = String(e.fecha_inicio_est || e.orden_fecha_inicio || desdeF).slice(0, 10);
          let fin = String(e.fecha_fin_est || ini).slice(0, 10);
          if (fin < ini) fin = ini;
          if (fecha < ini || fecha > fin) continue;
          const cantDias = Math.max(1, diffDaysISO(ini, fin) ?? 0);
          const aporte = Number(e.cantidad_objetivo || 0) / cantDias;
          carga += aporte;
          detalle.push({
            etapa_id: e.id,
            orden_id: e.orden_id,
            nombre: e.nombre,
            aporte_unidades: Number(aporte.toFixed(4)),
          });
        }
        const capacidad = Math.max(0, Number(centro.capacidad_unidades_dia || 0));
        dias.push({
          fecha,
          centro_id: centro.id,
          centro_nombre: centro.nombre,
          tipo: centro.tipo,
          contacto_id: centro.contacto_id || null,
          capacidad_diaria: capacidad,
          carga_unidades: Number(carga.toFixed(4)),
          porcentaje: capacidad > 0 ? Number(((carga / capacidad) * 100).toFixed(1)) : 0,
          excedido: capacidad > 0 && carga > capacidad + 0.0001,
          sin_limite: capacidad <= 0,
          etapas: detalle,
        });
      }
    }
    return { desde: desdeF, hasta: hastaF, centros, dias };
  }

  /**
   * Rendimiento por responsable: horas estándar (de los minutos por unidad
   * de la etapa) contra horas trabajadas cargadas. Porcentaje mayor a 100 =
   * más rápido que el estándar.
   */
  getRendimientoTrabajo({ desde = '', hasta = '', empleado_id = null } = {}) {
    const qb = ordenEtapaRepo.query('oe')
      .select(
        'oe.empleado_id', 'oe.taller_id', 'oe.horas_trabajadas', 'oe.horas_estandar',
        'oe.cantidad_producida', 'oe.estado', 'oe.fecha_inicio_real', 'oe.fecha_fin_real',
        "COALESCE(TRIM(COALESCE(e.apellido, '') || ' ' || COALESCE(e.nombre, '')), '') as empleado_nombre",
        "COALESCE(c.nombre, '') as taller_nombre",
      )
      .leftJoin('empleados', 'e', 'e.id', 'oe.empleado_id')
      .leftJoin('contactos', 'c', 'c.id', 'oe.taller_id')
      .where('oe.horas_trabajadas', '>', 0);
    if (empleado_id) qb.where('oe.empleado_id', Number(empleado_id));
    const rows = qb.all().filter(r => {
      const f = String(r.fecha_fin_real || r.fecha_inicio_real || '').slice(0, 10);
      if (desde && f && f < String(desde).slice(0, 10)) return false;
      if (hasta && f && f > String(hasta).slice(0, 10)) return false;
      return true;
    });
    const grupos = new Map();
    for (const r of rows) {
      const clave = r.empleado_id ? `empleado:${r.empleado_id}` : (r.taller_id ? `taller:${r.taller_id}` : 'sin_asignar');
      if (!grupos.has(clave)) {
        grupos.set(clave, {
          clave,
          empleado_id: r.empleado_id || null,
          empleado_nombre: r.empleado_nombre || '',
          taller_id: r.taller_id || null,
          taller_nombre: r.taller_nombre || '',
          horas_trabajadas: 0,
          horas_estandar: 0,
          cantidad_producida: 0,
          etapas: 0,
        });
      }
      const g = grupos.get(clave);
      g.horas_trabajadas = Number((g.horas_trabajadas + Number(r.horas_trabajadas || 0)).toFixed(4));
      g.horas_estandar = Number((g.horas_estandar + Number(r.horas_estandar || 0)).toFixed(4));
      g.cantidad_producida = Number((g.cantidad_producida + Number(r.cantidad_producida || 0)).toFixed(4));
      g.etapas += 1;
    }
    const items = [...grupos.values()]
      .map(g => ({
        ...g,
        rendimiento_pct: g.horas_trabajadas > 0 && g.horas_estandar > 0
          ? Number(((g.horas_estandar / g.horas_trabajadas) * 100).toFixed(1))
          : null,
      }))
      .sort((a, b) => Number(b.horas_trabajadas) - Number(a.horas_trabajadas));
    const totalTrabajadas = Number(items.reduce((s, g) => s + g.horas_trabajadas, 0).toFixed(4));
    const totalEstandar = Number(items.reduce((s, g) => s + g.horas_estandar, 0).toFixed(4));
    return {
      items,
      total_horas_trabajadas: totalTrabajadas,
      total_horas_estandar: totalEstandar,
      rendimiento_pct: totalTrabajadas > 0 && totalEstandar > 0
        ? Number(((totalEstandar / totalTrabajadas) * 100).toFixed(1))
        : null,
    };
  }

  getLeadTimesRealesTaller({ dias = 180 } = {}) {
    const ventanaDias = Math.max(1, Number(dias) || 180);
    const desdeIso = new Date(Date.now() - ventanaDias * 86400000).toISOString().slice(0, 10);
    const filas = ordenEtapaRepo.query().where('fecha_fin_real', '>=', desdeIso).all()
      .filter((e) => e.taller_id && e.fecha_inicio_real && e.fecha_fin_real);
    const porTaller = new Map();
    for (const e of filas) {
      const dur = (new Date(e.fecha_fin_real).getTime() - new Date(e.fecha_inicio_real).getTime()) / 86400000;
      if (!(dur >= 0)) continue;
      const clave = Number(e.taller_id);
      if (!porTaller.has(clave)) porTaller.set(clave, { taller_id: clave, suma: 0, muestras: 0, porEtapa: new Map() });
      const acc = porTaller.get(clave);
      acc.suma += dur;
      acc.muestras += 1;
      const nombreEtapa = String(e.nombre || 'Sin nombre').trim() || 'Sin nombre';
      if (!acc.porEtapa.has(nombreEtapa)) acc.porEtapa.set(nombreEtapa, { suma: 0, muestras: 0 });
      const accEtapa = acc.porEtapa.get(nombreEtapa);
      accEtapa.suma += dur;
      accEtapa.muestras += 1;
    }
    const contactos = new Map(new BaseRepository({ model: MODELS.contactos }).query().select('id', 'nombre').all().map((c) => [Number(c.id), c.nombre || '']));
    return [...porTaller.values()]
      .filter((x) => x.muestras >= 3)
      .map((x) => ({
        taller_id: x.taller_id,
        nombre: contactos.get(x.taller_id) || 'Taller',
        promedio_dias: Number((x.suma / x.muestras).toFixed(1)),
        muestras: x.muestras,
        etapas: [...x.porEtapa.entries()]
          .filter(([, v]) => v.muestras >= 3)
          .map(([etapa, v]) => ({ etapa, promedio_dias: Number((v.suma / v.muestras).toFixed(1)), muestras: v.muestras }))
          .sort((a, b) => b.promedio_dias - a.promedio_dias),
      }))
      .sort((a, b) => b.promedio_dias - a.promedio_dias);
  }

  /**
   * Scorecard de fábricas: OTIF desglosado (On-Time contra fecha_fin_est e
   * In-Full contra cantidad_objetivo), First-Pass Yield (aceptada sobre
   * presentada) y Pareto de desvíos y motivos de garantía. Sin muestras se
   * devuelve la fila con nulls, nunca ceros que parezcan desempeño.
   */
  getScorecardTalleres({ dias = 180 } = {}) {
    const ventanaDias = Math.max(1, Number(dias) || 180);
    const desdeIso = new Date(Date.now() - ventanaDias * 86400000).toISOString().slice(0, 10);
    const etapas = ordenEtapaRepo.query().where('fecha_fin_real', '>=', desdeIso).all()
      .filter((e) => e.taller_id && e.estado === ESTADOS_ETAPA.COMPLETADA);
    const contactos = new Map(new BaseRepository({ model: MODELS.contactos }).query().select('id', 'nombre').all().map((c) => [Number(c.id), c.nombre || '']));
    const pct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : null);
    const porTaller = new Map();
    for (const e of etapas) {
      const clave = Number(e.taller_id);
      if (!porTaller.has(clave)) {
        porTaller.set(clave, {
          taller_id: clave, nombre: contactos.get(clave) || 'Taller', completadas: 0,
          conFechaEst: 0, aTiempo: 0, conObjetivo: 0, inFull: 0,
          sumaAceptada: 0, sumaPresentada: 0, sumaProducida: 0, sumaDuracion: 0, muestrasDuracion: 0,
        });
      }
      const acc = porTaller.get(clave);
      acc.completadas += 1;
      const finEst = String(e.fecha_fin_est || '').slice(0, 10);
      const finReal = String(e.fecha_fin_real || '').slice(0, 10);
      if (finEst && finReal) {
        acc.conFechaEst += 1;
        if (finReal <= finEst) acc.aTiempo += 1;
      }
      const objetivo = Number(e.cantidad_objetivo || 0);
      const aceptada = Number(e.cantidad_aceptada || e.cantidad_producida || 0);
      if (objetivo > 0) {
        acc.conObjetivo += 1;
        if (aceptada >= objetivo - 0.0001) acc.inFull += 1;
      }
      acc.sumaAceptada += aceptada;
      acc.sumaPresentada += Number(e.cantidad_presentada || 0);
      acc.sumaProducida += Number(e.cantidad_producida || 0);
      if (e.fecha_inicio_real && e.fecha_fin_real) {
        const dur = (new Date(e.fecha_fin_real).getTime() - new Date(e.fecha_inicio_real).getTime()) / 86400000;
        if (dur >= 0) { acc.sumaDuracion += dur; acc.muestrasDuracion += 1; }
      }
    }
    // Pareto de desvíos por taller y motivo.
    const desviosPorTaller = new Map();
    try {
      const filasDesvio = etapaDesvioRepo.query('ed')
        .select('ed.motivo, ed.cantidad, oe.taller_id')
        .innerJoin('orden_etapas', 'oe', 'oe.id', 'ed.orden_etapa_id')
        .all();
      for (const f of filasDesvio) {
        const clave = Number(f.taller_id || 0);
        if (!clave) continue;
        if (!desviosPorTaller.has(clave)) desviosPorTaller.set(clave, new Map());
        const mapa = desviosPorTaller.get(clave);
        mapa.set(f.motivo, (mapa.get(f.motivo) || 0) + Number(f.cantidad || 0));
      }
    } catch { /* sin desvíos cargados: el pareto queda vacío */ }
    const talleres = [...porTaller.values()].map((a) => ({
      taller_id: a.taller_id,
      nombre: a.nombre,
      completadas: a.completadas,
      on_time_pct: a.conFechaEst ? pct(a.aTiempo, a.conFechaEst) : null,
      in_full_pct: a.conObjetivo ? pct(a.inFull, a.conObjetivo) : null,
      fpy_pct: pct(a.sumaAceptada, a.sumaPresentada),
      promedio_dias: a.muestrasDuracion ? Number((a.sumaDuracion / a.muestrasDuracion).toFixed(1)) : null,
      pareto_desvios: [...(desviosPorTaller.get(a.taller_id) || new Map()).entries()]
        .map(([motivo, cantidad]) => ({ motivo, cantidad: Number(Number(cantidad).toFixed(2)) }))
        .sort((x, y) => y.cantidad - x.cantidad),
    })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    // Pareto global de motivos de garantía.
    const paretoGarantias = new Map();
    try {
      for (const c of casoRepoScorecard.query().select('motivo_garantia').where('tipo', 'garantia').all()) {
        const motivo = String(c.motivo_garantia || '').trim() || 'sin_motivo';
        paretoGarantias.set(motivo, (paretoGarantias.get(motivo) || 0) + 1);
      }
    } catch { /* sin casos de garantía */ }
    return {
      dias: ventanaDias,
      talleres,
      pareto_garantias: [...paretoGarantias.entries()]
        .map(([motivo, cantidad]) => ({ motivo, cantidad }))
        .sort((a, b) => b.cantidad - a.cantidad),
    };
  }

  /**
   * Flujo de producción analítico: WIP por etapa con antigüedad, etapas
   * bloqueadas (dependencia sin completar o vencidas contra fecha_fin_est)
   * y lead time por proveedor en mediana/P80 contra el promedio global.
   */
  getFlujoProduccionAnalitico({ dias = 180 } = {}) {
    const hoy = new Date();
    const hoyIso = hoy.toISOString().slice(0, 10);
    const diasDesde = (iso) => {
      if (!iso) return null;
      const d = diffDaysISO(String(iso).slice(0, 10), hoyIso);
      return d === null ? null : Math.max(0, d);
    };
    const activas = ordenEtapaRepo.query('oe')
      .select('oe.*, op.codigo as orden_codigo, pred.nombre as pred_nombre, pred.estado as pred_estado, COALESCE(c.nombre, \'\') as taller_nombre')
      .innerJoin('ordenes_produccion', 'op', 'op.id', 'oe.orden_id')
      .leftJoin('orden_etapas', 'pred', 'pred.id', 'oe.depende_de_orden_etapa_id')
      .leftJoin('contactos', 'c', 'c.id', 'oe.taller_id')
      .whereIn('oe.estado', [ESTADOS_ETAPA.PENDIENTE, ESTADOS_ETAPA.EN_PROCESO, ESTADOS_ETAPA.TERMINADA])
      .all();
    const wipPorEtapa = new Map();
    const bloqueadas = [];
    for (const e of activas) {
      const nombre = String(e.nombre || 'Sin nombre');
      if (!wipPorEtapa.has(nombre)) wipPorEtapa.set(nombre, { etapa: nombre, cantidad: 0, objetivo_total: 0, antiguedades: [] });
      const acc = wipPorEtapa.get(nombre);
      acc.cantidad += 1;
      acc.objetivo_total += Number(e.cantidad_objetivo || 0);
      const antiguedad = diasDesde(e.fecha_inicio_real || e.fecha_inicio_est || e.fecha_fin_est);
      if (antiguedad !== null) acc.antiguedades.push(antiguedad);
      const depBloquea = e.depende_de_orden_etapa_id && e.pred_estado && e.pred_estado !== ESTADOS_ETAPA.COMPLETADA;
      const vencida = e.estado === ESTADOS_ETAPA.EN_PROCESO && String(e.fecha_fin_est || '').slice(0, 10) && String(e.fecha_fin_est).slice(0, 10) < hoyIso;
      if (depBloquea || vencida) {
        bloqueadas.push({
          etapa_id: e.id, orden_codigo: e.orden_codigo || '', etapa: nombre,
          taller_nombre: e.taller_nombre || '', estado: e.estado,
          motivo: depBloquea ? `Espera a ${e.pred_nombre || 'la etapa previa'}` : 'Vencida contra su fecha estimada',
          antiguedad_dias: antiguedad,
        });
      }
    }
    const wip = [...wipPorEtapa.values()].map((a) => ({
      etapa: a.etapa,
      cantidad: a.cantidad,
      objetivo_total: Number(a.objetivo_total.toFixed(2)),
      antiguedad_promedio_dias: a.antiguedades.length ? Number((a.antiguedades.reduce((s, x) => s + x, 0) / a.antiguedades.length).toFixed(1)) : null,
      antiguedad_max_dias: a.antiguedades.length ? Math.max(...a.antiguedades) : null,
    })).sort((a, b) => b.cantidad - a.cantidad);
    // Lead times por proveedor: mediana y P80 sobre el promedio global.
    const ventanaDias = Math.max(1, Number(dias) || 180);
    const desdeIso = new Date(Date.now() - ventanaDias * 86400000).toISOString().slice(0, 10);
    const cerradas = ordenEtapaRepo.query().where('fecha_fin_real', '>=', desdeIso).all()
      .filter((e) => e.taller_id && e.fecha_inicio_real && e.fecha_fin_real && e.estado === ESTADOS_ETAPA.COMPLETADA);
    const duraciones = (filas) => filas.map((e) => (new Date(e.fecha_fin_real).getTime() - new Date(e.fecha_inicio_real).getTime()) / 86400000).filter((d) => d >= 0).sort((x, y) => x - y);
    const estadistica = (arr) => {
      if (!arr.length) return { mediana_dias: null, p80_dias: null, promedio_dias: null, muestras: 0 };
      const mediana = arr.length % 2 ? arr[Math.floor(arr.length / 2)] : (arr[arr.length / 2 - 1] + arr[arr.length / 2]) / 2;
      const p80 = arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.8))];
      return {
        mediana_dias: Number(Number(mediana).toFixed(1)),
        p80_dias: Number(Number(p80).toFixed(1)),
        promedio_dias: Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(1)),
        muestras: arr.length,
      };
    };
    const global = estadistica(duraciones(cerradas));
    const contactos = new Map(new BaseRepository({ model: MODELS.contactos }).query().select('id', 'nombre').all().map((c) => [Number(c.id), c.nombre || '']));
    const porProveedor = new Map();
    for (const e of cerradas) {
      if (!porProveedor.has(Number(e.taller_id))) porProveedor.set(Number(e.taller_id), []);
      porProveedor.get(Number(e.taller_id)).push(e);
    }
    const proveedores = [...porProveedor.entries()].map(([tallerId, filas]) => {
      const stats = estadistica(duraciones(filas));
      return {
        taller_id: tallerId,
        nombre: contactos.get(tallerId) || 'Taller',
        ...stats,
        delta_mediana_vs_global: stats.mediana_dias !== null && global.mediana_dias !== null
          ? Number((stats.mediana_dias - global.mediana_dias).toFixed(1)) : null,
      };
    }).filter((x) => x.muestras >= 3).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    return { wip, bloqueadas, lead_por_proveedor: proveedores, lead_global: global };
  }

  /** Producción mensual cerrada por fábrica: aceptada, desvíos y mano de obra imputada. */
  getProduccionMensualTalleres({ meses = 6 } = {}) {
    const cantMeses = Math.max(1, Math.min(24, Number(meses) || 6));
    const hoy = new Date();
    const desde = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - (cantMeses - 1), 1));
    const desdeIso = desde.toISOString().slice(0, 10);
    const etapas = ordenEtapaRepo.query().where('fecha_fin_real', '>=', desdeIso).all()
      .filter((e) => e.taller_id && e.estado === ESTADOS_ETAPA.COMPLETADA);
    const contactos = new Map(new BaseRepository({ model: MODELS.contactos }).query().select('id', 'nombre').all().map((c) => [Number(c.id), c.nombre || '']));
    const compraCache = new Map();
    const montoCompra = (id) => {
      if (!id) return 0;
      if (!compraCache.has(Number(id))) {
        const c = compraRepo.query().select('total').where('id', Number(id)).get();
        compraCache.set(Number(id), Number(c?.total || 0));
      }
      return compraCache.get(Number(id));
    };
    const porMes = new Map();
    for (const e of etapas) {
      const mes = String(e.fecha_fin_real).slice(0, 7);
      const clave = `${Number(e.taller_id)}|${mes}`;
      if (!porMes.has(clave)) {
        porMes.set(clave, {
          taller_id: Number(e.taller_id), nombre: contactos.get(Number(e.taller_id)) || 'Taller', mes,
          etapas: 0, aceptada: 0, rechazada: 0, merma: 0, mano_obra: 0,
        });
      }
      const acc = porMes.get(clave);
      acc.etapas += 1;
      acc.aceptada += Number(e.cantidad_aceptada || e.cantidad_producida || 0);
      acc.rechazada += Number(e.cantidad_rechazada || 0);
      acc.merma += Number(e.cantidad_merma || 0);
      acc.mano_obra += montoCompra(e.compra_id);
    }
    const round2 = (n) => Number(Number(n || 0).toFixed(2));
    return [...porMes.values()]
      .map((a) => ({ ...a, aceptada: round2(a.aceptada), rechazada: round2(a.rechazada), merma: round2(a.merma), mano_obra: round2(a.mano_obra) }))
      .sort((a, b) => a.mes.localeCompare(b.mes) || a.nombre.localeCompare(b.nombre, 'es'));
  }

  listOrdenes({ estado = null, desde = null, hasta = null, pagination = null, customFields = null } = {}) {
  const qb = ordenRepo.query('op')
    .select('op.*, pt.nombre as plantilla_nombre, r.nombre as receta_nombre, ped.requerimiento as requerimiento_numero, ped.requerimiento as pedido_numero, ped.codigo as pedido_codigo')
    .innerJoin('producto_plantillas', 'pt', 'pt.id', 'op.plantilla_id')
    .leftJoin('recetas', 'r', 'r.id', 'op.receta_id')
    .leftJoin('requerimientos', 'ped', 'ped.id', 'op.requerimiento_id')
    .orderBy('op.id', 'DESC');
  if (estado) qb.where('op.estado', estado);
  if (desde) qb.where('op.fecha', '>=', String(desde).slice(0, 10));
  if (hasta) qb.where('op.fecha', '<=', String(hasta).slice(0, 10));
  const rows = qb.all();

  const allLineas = ordenLineaRepo.query().select('orden_id, cantidad').all();
  const cantByOrden = new Map();
  for (const l of allLineas) {
    cantByOrden.set(l.orden_id, (cantByOrden.get(l.orden_id) || 0) + Number(l.cantidad || 0));
  }

  const allEtapas = ordenEtapaRepo.query('oe')
    .select("oe.*, COALESCE(c.nombre, '') as taller_nombre")
    .leftJoin('contactos', 'c', 'c.id', 'oe.taller_id')
    .orderBy('oe.orden_num', 'ASC')
    .orderBy('oe.id', 'ASC')
    .all();
  const etapasByOrden = new Map();
  for (const e of allEtapas) {
    if (!etapasByOrden.has(e.orden_id)) etapasByOrden.set(e.orden_id, []);
    etapasByOrden.get(e.orden_id).push(e);
  }

  const mapped = rows.map(({ snapshot_json, ...op }) => {
    const etapas = etapasByOrden.get(op.id) || [];
    const completadas = etapas.filter(e => e.estado === ESTADOS_ETAPA.COMPLETADA).length;
    return {
      ...op,
      cantidad: cantByOrden.get(op.id) || 0,
      etapas_total: etapas.length,
      etapas_completadas: completadas,
      etapas,
    };
  });
  return applyListOptions(mapped, { pagination, customFields, searchFields: ['codigo', 'plantilla_nombre', 'receta_nombre', 'pedido_numero'] });
}

  getOrdenDetalle(id) {
  const orden = ordenRepo.query('op')
    .select('op.*, pt.nombre as plantilla_nombre, r.nombre as receta_nombre, ped.requerimiento as requerimiento_numero, ped.requerimiento as pedido_numero, ped.codigo as pedido_codigo')
    .innerJoin('producto_plantillas', 'pt', 'pt.id', 'op.plantilla_id')
    .leftJoin('recetas', 'r', 'r.id', 'op.receta_id')
    .leftJoin('requerimientos', 'ped', 'ped.id', 'op.requerimiento_id')
    .where('op.id', id)
    .get();
  if (!orden) return null;

  const rawLineas = ordenLineaRepo.query('ol')
    .select('ol.*, p.nombre as producto_nombre, p.sku, p.combinacion_json')
    .innerJoin('productos', 'p', 'p.id', 'ol.producto_id')
    .where('ol.orden_id', id)
    .orderBy('ol.id', 'ASC')
    .all();
  const ingresadaMap = getIngresadoPorOrdenMap(id);
  const lineas = rawLineas.map(l => {
    const pedida = Number(l.cantidad || 0);
    const ingresada = Number(ingresadaMap.get(Number(l.producto_id)) || 0);
    return {
      ...l,
      cantidad_ingresada: Number(ingresada.toFixed(4)),
      cantidad_pendiente: Number(Math.max(0, pedida - ingresada).toFixed(4)),
    };
  });
  orden.cantidad = lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0);
  orden.cantidad_ingresada = lineas.reduce((s, l) => s + Number(l.cantidad_ingresada || 0), 0);
  orden.cantidad_pendiente = lineas.reduce((s, l) => s + Number(l.cantidad_pendiente || 0), 0);

  const etapas = ordenEtapaRepo.query('oe')
    .select(
      'oe.*',
      "COALESCE(c.nombre, '') as taller_nombre",
      "COALESCE(ct.nombre, '') as centro_nombre",
      "COALESCE(TRIM(COALESCE(e.apellido, '') || ' ' || COALESCE(e.nombre, '')), '') as empleado_nombre",
      "COALESCE(pc.codigo || ' ' || pc.nombre, '') as plan_cuenta_nombre",
      "COALESCE(cmp.numero, '') as compra_numero",
      "COALESCE(pred.nombre, '') as depende_de_nombre",
      "COALESCE(pred.estado, '') as depende_de_estado"
    )
    .leftJoin('contactos', 'c', 'c.id', 'oe.taller_id')
    .leftJoin('centros_trabajo', 'ct', 'ct.id', 'oe.centro_trabajo_id')
    .leftJoin('empleados', 'e', 'e.id', 'oe.empleado_id')
    .leftJoin('plan_cuentas', 'pc', 'pc.id', 'oe.plan_cuenta_id')
    .leftJoin('compras', 'cmp', 'cmp.id', 'oe.compra_id')
    .leftJoin('orden_etapas', 'pred', 'pred.id', 'oe.depende_de_orden_etapa_id')
    .where('oe.orden_id', id)
    .orderBy('oe.orden_num', 'ASC')
    .orderBy('oe.id', 'ASC')
    .all();
  for (const e of etapas) {
    const est = Number(e.horas_estandar || 0);
    const trab = Number(e.horas_trabajadas || 0);
    e.rendimiento_pct = est > 0 && trab > 0 ? Number(((est / trab) * 100).toFixed(1)) : null;
  }
  orden.costo_procesos_est = Number(etapas.reduce((s, e) => s + (Number(e.costo_estimado) || 0), 0).toFixed(2));
  orden.costo_procesos_real = Number(etapas.reduce((s, e) => s + (Number(e.costo_real) || 0), 0).toFixed(2));

  const recetaId = orden.receta_id || getActiveRecetaForPlantilla(orden.plantilla_id, lineas.length === 1 ? lineas[0].producto_id : null)?.id;
  const insumosPorEtapa = [];
  const usedPlantillasOrProds = new Set();

  if (recetaId) {
    const rLineas = recetaLineaRepo.query('rl')
      .select("rl.*, p.plantilla_id as prod_plantilla_id, p.nombre as producto_nombre, pt.tipo as producto_tipo, pt.udm, p.stock, COALESCE(re.nombre, ec.nombre, 'General') as etapa_nombre, COALESCE(c.nombre, '') as proveedor_nombre, COALESCE(re.orden, ec.orden, 999) as etapa_orden, COALESCE(re.taller_id, ec.taller_id) as taller_id_origen")
      .innerJoin('v_productos', 'p', 'p.id', 'rl.producto_id')
      .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .leftJoin('receta_etapas', 're', 're.id', 'rl.receta_etapa_id')
      .leftJoin('etapas_config', 'ec', 'ec.id', 'rl.etapa_id')
      .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
      .where('rl.receta_id', recetaId)
      .all()
      .sort((a, b) => {
        if (Number(a.etapa_orden) !== Number(b.etapa_orden)) return Number(a.etapa_orden) - Number(b.etapa_orden);
        return String(a.producto_nombre || '').localeCompare(String(b.producto_nombre || ''));
      });

    const etapaInstPorReceta = new Map(etapas.filter(e => e.receta_etapa_id).map(e => [Number(e.receta_etapa_id), e]));
    const etapaInstPorConfig = new Map(etapas.filter(e => e.etapa_id).map(e => [Number(e.etapa_id), e]));

    for (const l of rLineas) {
      usedPlantillasOrProds.add(`plt:${l.prod_plantilla_id}`);
      const exploded = explodeRecetaLineForOrden(l, lineas, l.udm);
      const etapaInst = (l.receta_etapa_id && etapaInstPorReceta.get(Number(l.receta_etapa_id)))
        || (l.etapa_id && etapaInstPorConfig.get(Number(l.etapa_id)))
        || null;
      for (const item of exploded) {
        usedPlantillasOrProds.add(item.producto_id);
        insumosPorEtapa.push({
          producto_id: item.producto_id,
          producto_nombre: item.producto_nombre,
          producto_tipo: l.producto_tipo,
          etapa_id: l.etapa_id,
          receta_etapa_id: l.receta_etapa_id || null,
          orden_etapa_id: etapaInst?.id || null,
          taller_id: etapaInst?.taller_id || l.taller_id_origen || null,
          etapa_nombre: l.etapa_nombre,
          proveedor_nombre: l.proveedor_nombre,
          cantidad_requerida: item.qty,
          udm: l.udm,
          stock_actual: item.stock,
        });
      }
    }
  }

  const opsDeOrden = operacionStockRepo.query()
    .where('referencia_tipo', REFERENCIAS_TIPO.ORDEN)
    .where('referencia_id', id)
    .orderBy('id', 'DESC')
    .all();
  for (const e of etapas) {
    e.remitos = opsDeOrden
      .filter(op => op.orden_etapa_id && Number(op.orden_etapa_id) === Number(e.id))
      .map(op => ({
        id: op.id,
        numero: op.numero,
        tipo: op.tipo,
        estado: op.estado,
        fecha: op.fecha,
        contacto_id: op.contacto_id,
        ubicacion_origen_id: op.ubicacion_origen_id,
        ubicacion_destino_id: op.ubicacion_destino_id,
      }));
    e.saldo_en_taller = resumenStockTallerEtapa(e.id).map(r => ({
      ...r,
      producto_nombre: insumosPorEtapa.find(i => Number(i.producto_id) === Number(r.producto_id))?.producto_nombre || '',
    }));
  }
  const opIds = opsDeOrden.map(o => o.id);
  const movLegacy = movimientoStockRepo.query('ms')
    .select('ms.*, p.nombre as producto_nombre, pt.udm')
    .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('ms.referencia_tipo', REFERENCIAS_TIPO.ORDEN_PRODUCCION)
    .where('ms.referencia_id', id)
    .orderBy('ms.id', 'DESC')
    .all();
  const movOps = opIds.length > 0
    ? movimientoStockRepo.query('ms')
      .select('ms.*, p.nombre as producto_nombre, pt.udm')
      .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
      .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .where('ms.referencia_tipo', REFERENCIAS_TIPO.OPERACION_STOCK)
      .whereIn('ms.referencia_id', opIds)
      .orderBy('ms.id', 'DESC')
      .all()
    : [];
  const movimientos = [...movOps, ...movLegacy].sort((a, b) => Number(b.id) - Number(a.id));

  return { orden, lineas, etapas, insumos: insumosPorEtapa, movimientos };
}

  congelarSnapshotOrden(id) {
    try {
      const detalle = this.getOrdenDetalle(id);
      if (!detalle?.orden) return;
      const snap = snapshotOrdenDesdeDetalle(detalle);
      ordenRepo.update(id, { snapshot_json: JSON.stringify(snap) });
    } catch { /* el PDF cae al detalle vivo si el snapshot no se pudo congelar */ }
  }

  createOrden(b, user = null) {
  const plantillaId = Number(b.plantilla_id);
  if (!plantillaId) throw new Error('Debe seleccionar un producto fabricable');

  const fechaInicio = b.fecha_inicio || new Date().toISOString().slice(0, 10);
  let lineas = (Array.isArray(b.lineas) ? b.lineas : [])
    .map(l => ({ producto_id: Number(l.producto_id), cantidad: Math.max(0, Number(l.cantidad) || 0) }))
    .filter(l => l.producto_id > 0 && l.cantidad > 0);

  const requerimientoId = b.requerimiento_id ?? b.pedido_id;
  const requerimientoRow = requerimientoId ? pedidoRepo.findById(Number(requerimientoId)) : null;
  if (requerimientoId && lineas.length === 0) {
    lineas = pedidoLineaRepo.query().select('producto_id, cantidad').where('requerimiento_id', Number(requerimientoId)).all()
      .map((l) => ({ producto_id: Number(l.producto_id), cantidad: Number(l.cantidad) || 0 }))
      .filter((l) => l.producto_id > 0 && l.cantidad > 0);
  }
  if (requerimientoRow) {
    // Órdenes parciales contra el pendiente: lo ya lanzado en órdenes vivas
    // (no canceladas) se descuenta del requerimiento por variante.
    const reqPorProd = new Map(
      pedidoLineaRepo.query().select('producto_id, cantidad').where('requerimiento_id', Number(requerimientoId)).all()
        .map((l) => [Number(l.producto_id), Number(l.cantidad || 0)]),
    );
    const ordenesPrevias = ordenRepo.query()
      .select('id', 'estado')
      .where('requerimiento_id', Number(requerimientoId))
      .all()
      .filter((o) => String(o.estado || '') !== ESTADOS_ORDEN.CANCELADA);
    const yaLanzado = new Map();
    if (ordenesPrevias.length) {
      for (const l of ordenLineaRepo.query().select('producto_id, cantidad').whereIn('orden_id', ordenesPrevias.map((o) => Number(o.id))).all()) {
        yaLanzado.set(Number(l.producto_id), (yaLanzado.get(Number(l.producto_id)) || 0) + Number(l.cantidad || 0));
      }
    }
    const nomReq = requerimientoRow.codigo || `#${requerimientoRow.requerimiento}`;
    for (const l of lineas) {
      if (!reqPorProd.has(l.producto_id)) {
        throw new Error(`El producto #${l.producto_id} no forma parte del requerimiento ${nomReq}.`);
      }
      const pendiente = Number((reqPorProd.get(l.producto_id) - (yaLanzado.get(l.producto_id) || 0)).toFixed(4));
      if (l.cantidad > pendiente + 0.0001) {
        const prodNom = vProductoRepo.query('p').select('p.nombre').where('p.id', l.producto_id).get()?.nombre || `#${l.producto_id}`;
        throw new Error(`La cantidad de ${prodNom} supera el pendiente del requerimiento ${nomReq} (${pendiente} u.).`);
      }
    }
  }

  const codigo = resolveNumeroDocumento('orden', b.codigo);

  const recetaId = b.receta_id ? Number(b.receta_id) : (getActiveRecetaForPlantilla(plantillaId, lineas.length === 1 ? lineas[0].producto_id : null)?.id || null);

  const recetaEtapas = recetaId
    ? recetaEtapaRepo.query().where('receta_id', recetaId).orderBy('orden', 'ASC').orderBy('id', 'ASC').all()
    : [];
  const usingRecetaEtapas = recetaEtapas.length > 0;
  const etapasSource = usingRecetaEtapas
    ? recetaEtapas
    : etapaConfigRepo.query().orderBy('orden', 'ASC').orderBy('id', 'ASC').all();

  const totalCantidadOrden = lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0);
  const byId = new Map(etapasSource.map(e => [e.id, e]));
  const hasExplicitDeps = etapasSource.some(e => e.depende_de_id && byId.has(e.depende_de_id));
  const windows = new Map();

  if (hasExplicitDeps) {
    const computeWin = (ec, visiting = new Set()) => {
      if (windows.has(ec.id)) return windows.get(ec.id);
      let start = fechaInicio;
      if (ec.depende_de_id && byId.has(ec.depende_de_id) && !visiting.has(ec.id)) {
        visiting.add(ec.id);
        start = computeWin(byId.get(ec.depende_de_id), visiting).fin;
      }
      const fin = addDaysISO(start, Number(ec.dias_estimados) || 1);
      const win = { inicio: start, fin };
      windows.set(ec.id, win);
      return win;
    };
    for (const ec of etapasSource) computeWin(ec);
  } else {
    let cursorDate = fechaInicio;
    for (const ec of etapasSource) {
      const finEst = addDaysISO(cursorDate, Number(ec.dias_estimados) || 1);
      windows.set(ec.id, { inicio: cursorDate, fin: finEst });
      cursorDate = finEst;
    }
  }

  const maxFin = Array.from(windows.values()).reduce((m, w) => (w.fin > m ? w.fin : m), '');
  const fechaObjetivo = b.fecha_objetivo || maxFin || addDaysISO(fechaInicio, 14);

  const ordenIdCreada = ordenRepo.transaction(() => {
    const ordenId = ordenRepo.create({
      codigo,
      requerimiento_id: requerimientoId ? Number(requerimientoId) : null,
      plantilla_id: plantillaId,
      receta_id: recetaId,
      estado: b.estado || ESTADOS_ORDEN.PLANIFICADA,
      fecha_inicio: fechaInicio,
      fecha_objetivo: fechaObjetivo,
      notas: (b.notas || '').trim(),
      // Lote de la orden: solo el explícito. Vacío = el código de la orden
      // (con sufijo si viene de un reparto), que es lo que usa el ingreso de
      // terminado para agrupar el stock. El requerimiento nunca lleva sufijo.
      lote_personalizado: String(b.lote_personalizado || '').trim(),
      ...(b.custom_fields !== undefined ? { custom_fields: b.custom_fields } : {}),
    }, user);

    for (const l of lineas) ordenLineaRepo.create({ orden_id: ordenId, producto_id: l.producto_id, cantidad: l.cantidad });

    const etapaIdMap = new Map();
    const centrosParaSnapshot = this.listCentrosTrabajo();
    for (const ec of etapasSource) {
      const win = windows.get(ec.id) || { inicio: fechaInicio, fin: addDaysISO(fechaInicio, 1) };
      // Precedencia: taller propio de la etapa de receta → taller explícito de
      // la orden (reparto en tareas, como fallback) → taller por defecto del
      // requerimiento → taller de la configuración de etapa.
      const tallerDelOrigen = (usingRecetaEtapas && ec.taller_id ? Number(ec.taller_id) : null)
        || (b.taller_id ? Number(b.taller_id) : null)
        || (requerimientoRow?.taller_id ? Number(requerimientoRow.taller_id) : null)
        || (ec.taller_id ? Number(ec.taller_id) : null);
      // Tarifa del taller vigente a la fecha de inicio, con snapshot en la etapa;
      // sin acuerdo, se usa el costo por unidad de la etapa de origen.
      const tarifaAcordada = tallerDelOrigen ? this.resolverTarifaTaller({
        taller_id: tallerDelOrigen,
        etapa_id: usingRecetaEtapas ? (ec.etapa_config_id || null) : ec.id,
        receta_etapa_id: usingRecetaEtapas ? ec.id : null,
        fecha: fechaInicio,
      }) : 0;
      const tarifaUnidad = tarifaAcordada > 0 ? tarifaAcordada : (Number(ec.costo_unidad) || 0);
      const costoEst = Number((tarifaUnidad * totalCantidadOrden).toFixed(2));
      const horasEstandar = Number((((Number(ec.minutos_por_unidad) || 0) / 60) * totalCantidadOrden).toFixed(2));
      if (tallerDelOrigen) ensureUbicacionTaller(tallerDelOrigen);
      // Centro snapshot: explícito de la receta → override de la orden
      // (reparto) → centro del taller resuelto. Interno sin explícito = null.
      const centroDelOrigen = (ec.centro_trabajo_id ? Number(ec.centro_trabajo_id) : null)
        || (b.centro_trabajo_id ? Number(b.centro_trabajo_id) : null)
        || (tallerDelOrigen
          ? (centrosParaSnapshot.find(c => c.tipo === 'taller' && Number(c.contacto_id || 0) === Number(tallerDelOrigen))?.id || null)
          : null);
      const newEtapaId = ordenEtapaRepo.create({
        orden_id: ordenId,
        etapa_id: usingRecetaEtapas ? null : ec.id,
        receta_etapa_id: usingRecetaEtapas ? ec.id : null,
        nombre: ec.nombre,
        descripcion: ec.descripcion || '',
        orden_num: ec.orden,
        taller_id: tallerDelOrigen,
        centro_trabajo_id: centroDelOrigen,
        plan_cuenta_id: ec.plan_cuenta_id || null,
        estado: ESTADOS_ETAPA.PENDIENTE,
        fecha_inicio_est: win.inicio,
        fecha_fin_est: win.fin,
        costo_estimado: costoEst,
        costo_real: costoEst,
        horas_estandar: horasEstandar,
        tarifa_unidad: tarifaUnidad,
        cantidad_objetivo: totalCantidadOrden,
      });
      etapaIdMap.set(ec.id, newEtapaId);
    }
    for (const ec of etapasSource) {
      if (ec.depende_de_id && etapaIdMap.has(ec.depende_de_id) && etapaIdMap.has(ec.id)) {
        ordenEtapaRepo.update(etapaIdMap.get(ec.id), { depende_de_orden_etapa_id: etapaIdMap.get(ec.depende_de_id) });
      }
    }

    if (b.generar_documentos !== false && lineas.length > 0) {
      const det = getOrdenDetalle(ordenId);
      // Si el requerimiento ya marcó insumos como «Comprado» (encargados por fuera
      // del sistema), la planificación no les genera OC duplicada por el faltante.
      // La clave es producto+etapa (las filas viejas sin etapa usan clave genérica
      // `${producto}|`, que matchea cualquier etapa de ese producto).
      const insumosComprados = requerimientoId
        ? new Set(requerimientoInsumoRepo.query().select('producto_id, etapa_id, receta_etapa_id').where('requerimiento_id', Number(requerimientoId)).where('comprado', 1).all().map((r) => `${Number(r.producto_id)}|${Number(r.receta_etapa_id || r.etapa_id || 0)}`))
        : null;
      // Compra consolidada entre lotes hermanos (§29): si este requerimiento
      // es un lote k/N de una misma generación desde curva, la primera OC
      // suma el faltante de los hermanos aún no lanzados y los marca
      // comprados (su lanzamiento posterior no duplica).
      let consolidadoHermanos = null;
      if (requerimientoId && requerimientoRow) {
        const mLote = String(requerimientoRow.observaciones || '').match(/^(.*) · Lote \d+\/\d+$/);
        if (mLote) {
          const prefijo = mLote[1];
          const hermanos = pedidoRepo.query()
            .select('id, observaciones, estado')
            .where('plantilla_id', requerimientoRow.plantilla_id)
            .where('id', '!=', Number(requerimientoId))
            .all()
            .filter((r) => String(r.observaciones || '').startsWith(`${prefijo} · Lote `)
              && !['Cancelado', 'Entregado'].includes(String(r.estado || '')));
          const idsHermanos = hermanos.map((r) => Number(r.id)).filter(Boolean);
          const conOrdenActiva = new Set(
            idsHermanos.length
              ? ordenRepo.query().select('requerimiento_id, estado').whereIn('requerimiento_id', idsHermanos).all()
                .filter((o) => String(o.estado || '') !== ESTADOS_ORDEN.CANCELADA)
                .map((o) => Number(o.requerimiento_id))
              : [],
          );
          const idsPendientes = idsHermanos.filter((id) => !conOrdenActiva.has(id));
          if (idsPendientes.length) {
            const porProducto = new Map();
            const filasSnap = requerimientoInsumoRepo.query()
              .select('producto_id, cantidad_a_comprar, tipo')
              .whereIn('requerimiento_id', idsPendientes)
              .where('comprado', 0)
              .all();
            for (const f of filasSnap) {
              if (String(f.tipo || '') === 'servicio') continue;
              const pid = Number(f.producto_id);
              porProducto.set(pid, Number(((porProducto.get(pid) || 0) + Number(f.cantidad_a_comprar || 0)).toFixed(4)));
            }
            if (porProducto.size) consolidadoHermanos = { porProducto, requerimientoIds: idsPendientes };
          }
        }
      }
      planificarDocumentosOrden({ ordenId, codigo, fechaInicio, insumos: det?.insumos, insumosComprados, consolidadoHermanos, user });
    }
    if (requerimientoId) {
      const ped = pedidoRepo.findById(Number(requerimientoId));
      if (ped && REQUERIMIENTO_SM.canTransition(ped.estado, ESTADOS_REQUERIMIENTO.EN_PRODUCCION)) {
        pedidoRepo.update(ped.id, { estado: ESTADOS_REQUERIMIENTO.EN_PRODUCCION }, user);
      }
    }
    reconciliarReservasStock();

    return ordenId;
  });
  // Sello de integridad (Fase 0): nunca rompe la creación de la orden.
  try { this.selloService.sellarOrden(ordenIdCreada, user); } catch (err) { console.warn('[sello] OP no sellada:', err.message); }
  // Cupo progresivo del taller (§23 Fase 2): avisa, no bloquea.
  try {
    const talleresDeLaOrden = [...new Set(
      this.ordenEtapaRepo.query().where('orden_id', ordenIdCreada).all().map((e) => e.taller_id).filter(Boolean).map(Number),
    )];
    for (const tallerId of talleresDeLaOrden) {
      const scoring = this.getScoringTaller(tallerId);
      if (scoring.sobre_cupo) {
        domainBus.emit('taller.sobre_cupo', {
          orden_id: ordenIdCreada, contacto_id: tallerId,
          cupo_max_etapas: scoring.cupo_max_etapas, etapas_en_curso: scoring.etapas_en_curso, user,
        });
      }
    }
  } catch { /* el aviso de cupo nunca rompe la creación */ }
  // Aviso a cada taller con trabajo nuevo en la orden (uno por taller, post-commit).
  try {
    const ordenCreada = ordenRepo.findById(ordenIdCreada);
    const vistosTaller = new Set();
    for (const e of this.ordenEtapaRepo.query().where('orden_id', ordenIdCreada).orderBy('orden_num', 'ASC').all()) {
      if (!e.taller_id || vistosTaller.has(Number(e.taller_id))) continue;
      vistosTaller.add(Number(e.taller_id));
      emitirAvisoTallerAsignada(ordenCreada || { id: ordenIdCreada, codigo }, e, user);
    }
  } catch { /* el aviso al taller nunca rompe la creación */ }
  return ordenIdCreada;
}

  /**
   * Reparto del pendiente de un requerimiento en varias órdenes chicas (tareas),
   * cada una con su lote. Valida todo el reparto contra el pendiente por variante
   * antes de crear la primera orden; la creación es atómica (transacción externa
   * con savepoints anidados por orden). El máximo por tarea es una sugerencia de
   * la pantalla: acá solo se valida que no se supere el pendiente.
   */
  crearOrdenesDesdeRequerimiento(requerimientoId, tareas = [], user = null) {
  const reqRow = pedidoRepo.findById(Number(requerimientoId));
  if (!reqRow) throw new Error('Requerimiento no encontrado');
  const nomReq = reqRow.codigo || `#${reqRow.requerimiento}`;
  if ([ESTADOS_REQUERIMIENTO.CANCELADO, ESTADOS_REQUERIMIENTO.ENTREGADO].includes(reqRow.estado)) {
    throw new Error(`El requerimiento ${nomReq} está ${reqRow.estado} y no admite nuevas órdenes.`);
  }
  if (!Array.isArray(tareas) || !tareas.length) throw new Error('Indicá al menos una tarea para repartir.');

  const normalizadas = tareas.map((t, idx) => {
    const lineas = (Array.isArray(t?.lineas) ? t.lineas : [])
      .map((l) => ({ producto_id: Number(l.producto_id), cantidad: Math.max(0, Number(l.cantidad) || 0) }))
      .filter((l) => l.producto_id > 0 && l.cantidad > 0);
    if (!lineas.length) throw new Error(`La tarea ${idx + 1} no tiene cantidades.`);
    // Sin lote explícito queda vacío: el ingreso de terminado usa el código de
    // la orden (que en el reparto ya lleva su sufijo de tarea).
    return {
      ...t,
      lineas,
      lote_personalizado: String(t.lote_personalizado || '').trim(),
    };
  });

  const vistosLote = new Set();
  for (const t of normalizadas) {
    const k = t.lote_personalizado.toLowerCase();
    if (!k) continue;
    if (vistosLote.has(k)) throw new Error(`El lote «${t.lote_personalizado}» está repetido en el reparto.`);
    vistosLote.add(k);
  }
  const lotesExistentes = new Set(
    ordenRepo.query().select('estado, lote_personalizado').where('requerimiento_id', Number(requerimientoId)).all()
      .filter((o) => String(o.estado || '') !== ESTADOS_ORDEN.CANCELADA)
      .map((o) => String(o.lote_personalizado || '').trim().toLowerCase())
      .filter(Boolean),
  );
  for (const t of normalizadas) {
    if (t.lote_personalizado && lotesExistentes.has(t.lote_personalizado.toLowerCase())) {
      throw new Error(`El lote «${t.lote_personalizado}» ya existe en una orden de este requerimiento.`);
    }
  }

  const reqPorProd = new Map(
    pedidoLineaRepo.query().select('producto_id, cantidad').where('requerimiento_id', Number(requerimientoId)).all()
      .map((l) => [Number(l.producto_id), Number(l.cantidad || 0)]),
  );
  const ordenesPrevias = ordenRepo.query().select('id', 'estado').where('requerimiento_id', Number(requerimientoId)).all()
    .filter((o) => String(o.estado || '') !== ESTADOS_ORDEN.CANCELADA);
  const yaLanzado = new Map();
  if (ordenesPrevias.length) {
    for (const l of ordenLineaRepo.query().select('producto_id, cantidad').whereIn('orden_id', ordenesPrevias.map((o) => Number(o.id))).all()) {
      yaLanzado.set(Number(l.producto_id), (yaLanzado.get(Number(l.producto_id)) || 0) + Number(l.cantidad || 0));
    }
  }
  const totales = new Map();
  for (const t of normalizadas) {
    for (const l of t.lineas) totales.set(l.producto_id, (totales.get(l.producto_id) || 0) + l.cantidad);
  }
  for (const [pid, total] of totales) {
    if (!reqPorProd.has(pid)) throw new Error(`El producto #${pid} no forma parte del requerimiento ${nomReq}.`);
    const pendiente = Number((reqPorProd.get(pid) - (yaLanzado.get(pid) || 0)).toFixed(4));
    if (total > pendiente + 0.0001) {
      const prodNom = vProductoRepo.query('p').select('p.nombre').where('p.id', pid).get()?.nombre || `#${pid}`;
      throw new Error(`El reparto de ${prodNom} (${total}) supera el pendiente del requerimiento ${nomReq} (${pendiente} u.).`);
    }
  }

  return pedidoRepo.transaction(() => {
    // Reparto real (más de una tarea): un solo número base de orden con sufijo
    // por tarea (OP-AÑO-NNNNN-A/B…); con una sola tarea no se consume base y
    // cada orden toma su código correlativo normal, sin sufijo.
    const baseCodigoOrden = normalizadas.length > 1
      ? getNextNumeroDocumento('orden', null, { advance: true }).numero
      : null;
    return normalizadas.map((t, idx) => {
      const sufijo = idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
      const oid = this.createOrden({
        plantilla_id: reqRow.plantilla_id,
        requerimiento_id: reqRow.id,
        receta_id: reqRow.receta_id || null,
        ...(baseCodigoOrden ? { codigo: `${baseCodigoOrden}-${sufijo}` } : {}),
        lineas: t.lineas,
      ...(t.taller_id ? { taller_id: Number(t.taller_id) } : {}),
      ...(t.centro_trabajo_id ? { centro_trabajo_id: Number(t.centro_trabajo_id) } : {}),
      ...(t.fecha_inicio ? { fecha_inicio: t.fecha_inicio } : {}),
      ...(t.fecha_objetivo ? { fecha_objetivo: t.fecha_objetivo } : {}),
      lote_personalizado: t.lote_personalizado,
      notas: t.notas || `Generada desde requerimiento ${nomReq}`,
    }, user);
    const o = ordenRepo.findById(oid);
    return {
      id: oid,
      codigo: o?.codigo || '',
      lote_personalizado: o?.lote_personalizado || t.lote_personalizado,
      cantidad: Number(t.lineas.reduce((s, l) => s + l.cantidad, 0).toFixed(4)),
    };
    });
  });
}

  _imputarCompraTallerEtapa({ orden, etapa, tallerId, planCuentaId, costoReal, fecha, user = null }) {
  const cfgCtaManoObra = getEmpresaConfig()?.cta_mano_obra_id || null;
  const defaultManoObra = cfgCtaManoObra
    || planCuentaRepo.query().select('id').where('codigo', '5.1.02').where('activo', 1).get()?.id
    || null;
  return createCompra({
    contacto_id: tallerId,
    orden_id: orden.id,
    fecha,
    caracter: CARACTERES_DOCUMENTO.INTERNO,
    tipo_comprobante: 'INT',
    estado: ESTADOS_OP_STOCK.CONFIRMADO,
    observaciones: `Imputación automática etapa "${etapa.nombre}" (${orden.codigo})`,
    lineas: [{
      descripcion: `${orden.codigo} · Etapa ${etapa.nombre}`,
      cantidad: 1,
      udm: 'servicio',
      precio_unitario: costoReal,
      alicuota_iva: 0,
      plan_cuenta_id: planCuentaId || defaultManoObra,
    }],
  }, user);
}

  updateOrdenEtapa(etapaRowId, b, user = null) {
    const etapa = this.ordenEtapaRepo.findById(etapaRowId);
    if (!etapa) return false;
    const orden = this.ordenRepo.findById(etapa.orden_id);
  if (!orden) return false;

  const newEstado = b.estado ?? etapa.estado;
  const today = new Date().toISOString().slice(0, 10);

  if (etapa.estado === ESTADOS_ETAPA.COMPLETADA && newEstado !== ESTADOS_ETAPA.COMPLETADA && Number(etapa.stock_consumido) === 1) {
    throw new Error(`La etapa "${etapa.nombre}" ya consumió stock; no se puede reabrir sin revertir sus movimientos.`);
  }
  ETAPA_SM.assertTransition(etapa.estado, newEstado, { allowSame: true });

  if ((newEstado === ESTADOS_ETAPA.EN_PROCESO || newEstado === ESTADOS_ETAPA.TERMINADA || newEstado === ESTADOS_ETAPA.COMPLETADA) && etapa.depende_de_orden_etapa_id) {
    const pred = ordenEtapaRepo.query().select('id, nombre, estado').where('id', etapa.depende_de_orden_etapa_id).get();
    if (pred && pred.estado !== ESTADOS_ETAPA.COMPLETADA) {
      throw new Error(`La etapa "${etapa.nombre}" está bloqueada hasta completar "${pred.nombre}"`);
    }
  }

  const nextTallerIdPre = b.taller_id !== undefined ? (b.taller_id ? Number(b.taller_id) : null) : etapa.taller_id;
  if (nextTallerIdPre) {
    const contactoTaller = contactoRepo.findById(Number(nextTallerIdPre));
    if (!contactoTaller || Number(contactoTaller.es_taller) !== 1) {
      throw new Error('El contacto indicado no es un taller.');
    }
  }
  const cambioTaller = Number(nextTallerIdPre || 0) !== Number(etapa.taller_id || 0);
  if (cambioTaller && etapa.taller_id) {
    if (etapa.compra_id) {
      throw new Error(`La etapa "${etapa.nombre}" ya tiene la compra de mano de obra imputada; no se puede cambiar el taller.`);
    }
    const saldoViejo = resumenStockTallerEtapa(etapa.id).reduce((s, r) => s + Math.max(0, Number(r.saldo || 0)), 0);
    if (saldoViejo > 0) {
      throw new Error(`La etapa "${etapa.nombre}" tiene insumos en el taller anterior (saldo ${saldoViejo}): devolvelos antes de cambiar el taller.`);
    }
  }
  if (newEstado === ESTADOS_ETAPA.TERMINADA && !nextTallerIdPre) {
    throw new Error(`La etapa "${etapa.nombre}" debe tener un taller asignado para avisar su terminación.`);
  }
  let emitEtapaTerminada = false;
  let emitEtapaCompletada = false;
  let emitOrdenCompletada = false;

  const result = ordenRepo.transaction(() => {
    let fechaInicioReal = b.fecha_inicio_real !== undefined ? b.fecha_inicio_real : etapa.fecha_inicio_real;
    let fechaFinReal = b.fecha_fin_real !== undefined ? b.fecha_fin_real : etapa.fecha_fin_real;
    if (newEstado === ESTADOS_ETAPA.EN_PROCESO && !fechaInicioReal) fechaInicioReal = today;
    if (newEstado === ESTADOS_ETAPA.COMPLETADA && !fechaFinReal) fechaFinReal = today;

    const nextMerma = b.cantidad_merma !== undefined ? Math.max(0, Number(b.cantidad_merma) || 0) : (Number(etapa.cantidad_merma) || 0);
    let nextPresentada = b.cantidad_presentada !== undefined ? Math.max(0, Number(b.cantidad_presentada) || 0) : (Number(etapa.cantidad_presentada) || 0);
    let nextRechazada = b.cantidad_rechazada !== undefined ? Math.max(0, Number(b.cantidad_rechazada) || 0) : (Number(etapa.cantidad_rechazada) || 0);
    if (nextRechazada > nextPresentada && nextPresentada > 0) nextPresentada = nextRechazada;
    let nextProducida = b.cantidad_producida !== undefined ? Math.max(0, Number(b.cantidad_producida) || 0) : (Number(etapa.cantidad_producida) || 0);
    const objetivoEtapa = Number(etapa.cantidad_objetivo) || Number(ordenLineaRepo.query().where('orden_id', orden.id).sum('cantidad') || 0);
    if (newEstado === ESTADOS_ETAPA.TERMINADA) {
      if (nextPresentada <= 0) nextPresentada = objetivoEtapa;
      if (b.cantidad_producida === undefined) {
        nextProducida = Math.max(0, nextPresentada - nextMerma - nextRechazada);
      }
    }
    if (newEstado === ESTADOS_ETAPA.COMPLETADA && b.cantidad_producida === undefined) {
      if (etapa.estado === ESTADOS_ETAPA.TERMINADA && nextPresentada > 0) {
        nextProducida = Math.max(0, nextPresentada - nextMerma - nextRechazada);
      } else if (nextProducida === 0) {
        nextProducida = Math.max(0, objetivoEtapa - nextMerma);
      }
    }
    const nextAceptada = b.cantidad_aceptada !== undefined
      ? Math.max(0, Number(b.cantidad_aceptada) || 0)
      : (newEstado === ESTADOS_ETAPA.COMPLETADA ? nextProducida : (Number(etapa.cantidad_aceptada) || 0));
    // Al reasignar el taller antes de completar, la tarifa se recalcula con
    // el acuerdo del taller nuevo (si no tiene acuerdo, queda la de origen).
    let tarifaEtapa = Number(etapa.tarifa_unidad || 0);
    if (cambioTaller && nextTallerIdPre && !etapa.compra_id) {
      const tarifaNueva = this.resolverTarifaTaller({
        taller_id: nextTallerIdPre,
        etapa_id: etapa.etapa_id || null,
        receta_etapa_id: etapa.receta_etapa_id || null,
        fecha: orden.fecha_inicio || today,
      });
      if (tarifaNueva > 0) tarifaEtapa = tarifaNueva;
    }
    const nextCostoReal = b.costo_real !== undefined
      ? Math.max(0, Number(b.costo_real) || 0)
      : (newEstado === ESTADOS_ETAPA.COMPLETADA && tarifaEtapa > 0
        ? Number((tarifaEtapa * nextProducida).toFixed(2))
        : (Number(etapa.costo_real) || 0));
    const fechaAvisoTaller = newEstado === ESTADOS_ETAPA.TERMINADA
      ? (String(b.fecha_aviso_taller || etapa.fecha_aviso_taller || today).slice(0, 10))
      : (etapa.fecha_aviso_taller || '');
    const fechaRecepcion = newEstado === ESTADOS_ETAPA.COMPLETADA && nextTallerIdPre
      ? (String(b.fecha_recepcion || today).slice(0, 10))
      : (etapa.fecha_recepcion || '');
    const nextNotas = b.notas !== undefined ? String(b.notas || '').trim() : (etapa.notas || '');

    let stockConsumido = etapa.stock_consumido;
    if (newEstado === ESTADOS_ETAPA.COMPLETADA && !stockConsumido) {
      const ordenLineas = ordenLineaRepo.query('ol')
        .select('ol.*, p.combinacion_json')
        .innerJoin('productos', 'p', 'p.id', 'ol.producto_id')
        .where('ol.orden_id', orden.id)
        .all();
      consumirInsumosEtapa({ orden, etapa, ordenLineas, fecha: today, user });
      registrarMermaEtapa({ orden, etapa, ordenLineas, cantidadMerma: nextMerma, fecha: today, user });
      stockConsumido = 1;
    }

    const nextTallerId = nextTallerIdPre;
    if (nextTallerId) ensureUbicacionTaller(nextTallerId);
    // Centro explícito de la etapa: validado si viene; si cambia el taller
    // sin centro nuevo, se resuelve al centro del taller nuevo (o null).
    let nextCentroTrabajoId;
    if (b.centro_trabajo_id !== undefined) {
      nextCentroTrabajoId = b.centro_trabajo_id ? Number(b.centro_trabajo_id) : null;
      if (nextCentroTrabajoId && !centroTrabajoRepo.findById(nextCentroTrabajoId)) {
        throw new Error(`Centro de trabajo #${nextCentroTrabajoId} inexistente.`);
      }
    } else if (cambioTaller) {
      nextCentroTrabajoId = nextTallerId
        ? (this.listCentrosTrabajo().find(c => c.tipo === 'taller' && Number(c.contacto_id || 0) === Number(nextTallerId))?.id || null)
        : null;
    } else {
      nextCentroTrabajoId = etapa.centro_trabajo_id || null;
    }
    const nextPlanCuentaId = b.plan_cuenta_id !== undefined ? (b.plan_cuenta_id ? Number(b.plan_cuenta_id) : null) : (etapa.plan_cuenta_id || null);
    let nextCompraId = etapa.compra_id || null;

    if (newEstado === ESTADOS_ETAPA.COMPLETADA && nextTallerId && nextCostoReal > 0 && !nextCompraId) {
      nextCompraId = this._imputarCompraTallerEtapa({
        orden,
        etapa,
        tallerId: nextTallerId,
        planCuentaId: nextPlanCuentaId,
        costoReal: nextCostoReal,
        fecha: fechaFinReal || today,
        user,
      });
    }

    ordenEtapaRepo.update(etapaRowId, {
      empleado_id: b.empleado_id !== undefined ? (b.empleado_id ? Number(b.empleado_id) : null) : (etapa.empleado_id || null),
      horas_trabajadas: b.horas_trabajadas !== undefined ? Math.max(0, Number(b.horas_trabajadas) || 0) : (Number(etapa.horas_trabajadas) || 0),
      taller_id: nextTallerId,
      centro_trabajo_id: nextCentroTrabajoId,
      tarifa_unidad: tarifaEtapa,
      plan_cuenta_id: nextPlanCuentaId,
      compra_id: nextCompraId,
      estado: newEstado,
      fecha_inicio_est: b.fecha_inicio_est !== undefined ? b.fecha_inicio_est : etapa.fecha_inicio_est,
      fecha_fin_est: b.fecha_fin_est !== undefined ? b.fecha_fin_est : etapa.fecha_fin_est,
      fecha_inicio_real: fechaInicioReal,
      fecha_fin_real: fechaFinReal,
      costo_real: nextCostoReal,
      cantidad_producida: nextProducida,
      cantidad_aceptada: nextAceptada,
      cantidad_presentada: nextPresentada,
      cantidad_rechazada: nextRechazada,
      cantidad_merma: nextMerma,
      fecha_aviso_taller: fechaAvisoTaller,
      fecha_recepcion: fechaRecepcion,
      notas: nextNotas,
      stock_consumido: stockConsumido,
    });
    if (newEstado === ESTADOS_ETAPA.TERMINADA && etapa.estado !== ESTADOS_ETAPA.TERMINADA) emitEtapaTerminada = true;
    if (newEstado === ESTADOS_ETAPA.COMPLETADA && etapa.estado !== ESTADOS_ETAPA.COMPLETADA) emitEtapaCompletada = true;

    const allEtapas = ordenEtapaRepo.query().select('estado, cantidad_merma').where('orden_id', orden.id).all();
    if (allEtapas.length > 0 && allEtapas.every(e => e.estado === ESTADOS_ETAPA.COMPLETADA)) {
      ordenRepo.update(orden.id, { estado: ESTADOS_ORDEN.COMPLETADA }, user);
      ingresarRemanenteAlCompletarOrden({ orden, etapas: allEtapas, fecha: today, user });
      if (orden.requerimiento_id) sincronizarEstadoRequerimiento(orden.requerimiento_id, today);
      if (emitEtapaCompletada) emitOrdenCompletada = true;
    } else if (allEtapas.some(e => e.estado === ESTADOS_ETAPA.EN_PROCESO || e.estado === ESTADOS_ETAPA.TERMINADA || e.estado === ESTADOS_ETAPA.COMPLETADA)) {
      if (orden.estado === ESTADOS_ORDEN.PLANIFICADA) { ordenRepo.update(orden.id, { estado: ESTADOS_ORDEN.EN_PROCESO }, user); this.congelarSnapshotOrden(orden.id); }
    }
    reconciliarReservasStock();
    return true;
  });

  if (result) {
    const etapaActualizada = this.ordenEtapaRepo.findById(etapaRowId);
    if (etapaActualizada?.taller_id && Number(etapaActualizada.taller_id) !== Number(etapa.taller_id || 0)) {
      emitirAvisoTallerAsignada(orden, etapaActualizada, user);
    }
    if (emitEtapaTerminada) {
      domainBus.emit('orden.etapa_terminada', { orden, etapa: etapaActualizada, user });
    }
    if (emitEtapaCompletada) {
      const siguientes = this.ordenEtapaRepo.query()
        .where('orden_id', orden.id)
        .orderBy('orden_num', 'ASC')
        .orderBy('id', 'ASC')
        .all()
        .filter(e => Number(e.orden_num) > Number(etapaActualizada?.orden_num || 0) && e.estado !== ESTADOS_ETAPA.COMPLETADA);
      domainBus.emit('orden.etapa_completada', {
        orden,
        etapa: etapaActualizada,
        siguiente_etapa: siguientes[0] || null,
        user,
      });
    }
    if (emitOrdenCompletada) {
      domainBus.emit('orden.completada', {
        orden: this.ordenRepo.findById(orden.id) || orden,
        etapas: this.ordenEtapaRepo.query().where('orden_id', orden.id).all(),
        user,
      });
    }
  }
  return result;
}

  /** Crea (si falta) el remito en Borrador de insumos de la etapa hacia su taller. */
  prepararEnvioEtapa(etapaId, b = {}, user = null) {
    const etapa = this.ordenEtapaRepo.findById(Number(etapaId));
    if (!etapa) return false;
    if (!etapa.taller_id) throw new Error('La etapa no tiene un taller asignado.');
    const tallerLocId = ensureUbicacionTaller(etapa.taller_id);
    const existentes = this.operacionStockRepo.query()
      .where('orden_etapa_id', Number(etapaId))
      .where('tipo', TIPOS_OPERACION_STOCK.REMITO_TALLER)
      .where('estado', ESTADOS_OP_STOCK.BORRADOR)
      .all();
    if (existentes.length) return { id: existentes[0].id, operacion_id: existentes[0].id, created: false };

    const det = getOrdenDetalle(Number(etapa.orden_id));
    const insumosEtapa = (det?.insumos || []).filter(i => Number(i.orden_etapa_id || 0) === Number(etapaId) && i.producto_tipo !== 'servicio');
    if (!insumosEtapa.length) throw new Error('La etapa no tiene insumos de stock para enviar.');

    const enviadoPorProducto = new Map();
    for (const r of resumenStockTallerEtapa(etapaId)) enviadoPorProducto.set(Number(r.producto_id), Number(r.enviado || 0));
    const requeridoPorProducto = new Map();
    for (const i of insumosEtapa) {
      const pid = Number(i.producto_id);
      requeridoPorProducto.set(pid, (requeridoPorProducto.get(pid) || 0) + Number(i.cantidad_requerida || 0));
    }

    const depCentralId = this.ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id || null;
    const quantRepo = new BaseRepository({ table: 'stock_quants' });
    const lineas = [];
    for (const [productoId, requerido] of requeridoPorProducto.entries()) {
      const pendienteEnviar = Math.max(0, requerido - (enviadoPorProducto.get(productoId) || 0));
      if (pendienteEnviar <= 0) continue;
      let disponible = 0;
      if (depCentralId) {
        disponible = quantRepo.query()
          .select('cantidad, cantidad_reservada')
          .where('producto_id', productoId)
          .where('ubicacion_id', depCentralId)
          .all()
          .reduce((s, q) => s + Math.max(0, Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)), 0);
      }
      const aEntregar = Number(Math.min(pendienteEnviar, disponible).toFixed(4));
      if (aEntregar > 0) {
        const insumo = insumosEtapa.find(i => Number(i.producto_id) === productoId);
        lineas.push({ producto_id: productoId, descripcion: insumo?.producto_nombre || '', cantidad: aEntregar, udm: insumo?.udm || 'unidades' });
      }
    }
    if (!lineas.length) throw new Error('No queda stock disponible en Depósito Central para enviar a esta etapa.');

    const orden = this.ordenRepo.findById(etapa.orden_id);
    const id = createOperacionStock({
      fecha: b.fecha || new Date().toISOString().slice(0, 10),
      tipo: TIPOS_OPERACION_STOCK.REMITO_TALLER,
      ubicacion_origen_id: depCentralId || undefined,
      ubicacion_destino_id: tallerLocId || undefined,
      contacto_id: Number(etapa.taller_id),
      referencia_tipo: REFERENCIAS_TIPO.ORDEN,
      referencia_id: etapa.orden_id,
      orden_etapa_id: Number(etapaId),
      estado: ESTADOS_OP_STOCK.BORRADOR,
      motivo: `Entrega materiales ${orden?.codigo || ''} · Etapa ${etapa.nombre}`,
      observaciones: String(b.observaciones || '').trim(),
      lineas,
    }, user);
    return { id, operacion_id: id, created: true };
  }

  /** Confirma el envío de insumos de la etapa (crea el borrador si faltaba). */
  confirmarEnvioEtapa(etapaId, b = {}, user = null) {
    const etapa = this.ordenEtapaRepo.findById(Number(etapaId));
    if (!etapa) return false;
    let operacionId = this.operacionStockRepo.query()
      .where('orden_etapa_id', Number(etapaId))
      .where('tipo', TIPOS_OPERACION_STOCK.REMITO_TALLER)
      .where('estado', ESTADOS_OP_STOCK.BORRADOR)
      .orderBy('id', 'DESC')
      .get()?.id || null;
    if (!operacionId) {
      const yaEnviado = this.operacionStockRepo.query()
        .where('orden_etapa_id', Number(etapaId))
        .where('tipo', TIPOS_OPERACION_STOCK.REMITO_TALLER)
        .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
        .orderBy('id', 'DESC')
        .get();
      if (yaEnviado) return { id: yaEnviado.id, operacion_id: yaEnviado.id, confirmada: true, ya_confirmada: true };
      operacionId = this.prepararEnvioEtapa(etapaId, b, user)?.id;
    }
    confirmarOperacionStock(operacionId, b, user);
    reconciliarReservasStock();
    return { id: operacionId, operacion_id: operacionId, confirmada: true };
  }

  /** Devuelve el remanente sin usar del taller a Depósito Central. */
  devolverRemanenteEtapa(etapaId, b = {}, user = null) {
    const etapa = this.ordenEtapaRepo.findById(Number(etapaId));
    if (!etapa) return false;
    const orden = this.ordenRepo.findById(etapa.orden_id);
    if (!orden) return false;
    const id = devolverRemanenteEtapaHelper({
      orden,
      etapa,
      lineas: Array.isArray(b.lineas) ? b.lineas : [],
      fecha: b.fecha || new Date().toISOString().slice(0, 10),
      user,
    });
    reconciliarReservasStock();
    return { id, operacion_id: id };
  }

  /** Recepción interna conforme de una etapa avisada por el taller (`Terminada` → `Completada`). */
  /**
   * Scoring de tallerista desde las etapas reales: cumplimiento en fecha,
   * rechazo QC y merma. Solo lectura, sin persistir.
   */
  getScoringTaller(contactoId) {
    const etapas = this.ordenEtapaRepo.query().where('taller_id', Number(contactoId)).all();
    const completadas = etapas.filter((e) => e.estado === ESTADOS_ETAPA.COMPLETADA);
    const conFecha = completadas.filter((e) => e.fecha_recepcion && e.fecha_fin_est);
    const aTiempo = conFecha.filter((e) => String(e.fecha_recepcion).slice(0, 10) <= String(e.fecha_fin_est).slice(0, 10));
    const presentada = completadas.reduce((sum, e) => sum + Number(e.cantidad_presentada || e.cantidad_producida || 0), 0);
    const rechazada = completadas.reduce((sum, e) => sum + Number(e.cantidad_rechazada || 0), 0);
    const merma = completadas.reduce((sum, e) => sum + Number(e.cantidad_merma || 0), 0);
    const pctEnFecha = conFecha.length ? Math.round((aTiempo.length / conFecha.length) * 1000) / 10 : null;
    const pctRechazo = presentada > 0 ? Math.round((rechazada / presentada) * 1000) / 10 : 0;
    const pctMerma = presentada > 0 ? Math.round((merma / presentada) * 1000) / 10 : 0;
    let score = null;
    if (completadas.length) {
      const baseFecha = pctEnFecha ?? 100;
      score = Math.max(0, Math.min(100, Math.round((baseFecha * 0.6) + ((100 - pctRechazo) * 0.25) + ((100 - pctMerma) * 0.15))));
    }
    const etapasEnCurso = etapas.filter((e) => e.estado !== ESTADOS_ETAPA.COMPLETADA).length;
    const cupoMaxEtapas = !completadas.length ? 2 : score >= 80 ? 10 : score >= 60 ? 6 : score >= 40 ? 3 : 1;
    return {
      contacto_id: Number(contactoId),
      etapas_total: etapas.length,
      etapas_completadas: completadas.length,
      entregas_a_tiempo_pct: pctEnFecha,
      rechazo_qc_pct: pctRechazo,
      merma_pct: pctMerma,
      score,
      etapas_en_curso: etapasEnCurso,
      cupo_max_etapas: cupoMaxEtapas,
      sobre_cupo: etapasEnCurso > cupoMaxEtapas,
    };
  }

  listScoringTalleres() {
    const talleres = this.ordenEtapaRepo.query()
      .select('taller_id')
      .whereNotNull('taller_id')
      .all()
      .map((e) => Number(e.taller_id));
    return [...new Set(talleres)].filter(Boolean).map((id) => this.getScoringTaller(id));
  }

  _registrarDesviosEtapa(etapaId, b = {}, deltaRechazada = 0, user = null) {
    const filas = Array.isArray(b.desvios) && b.desvios.length
      ? b.desvios
      : (b.motivo_desvio && Number(deltaRechazada) > 0 ? [{ motivo: b.motivo_desvio, cantidad: deltaRechazada }] : []);
    for (const fila of filas) {
      const motivo = String(fila.motivo || 'otros').trim();
      const cantidad = Math.max(0, Number(fila.cantidad || 0));
      if (!MOTIVOS_DESVIO.includes(motivo)) throw new Error(`Motivo de desvío inválido: ${motivo}.`);
      if (!(cantidad > 0)) continue;
      etapaDesvioRepo.create({ orden_etapa_id: Number(etapaId), motivo, cantidad }, user);
    }
  }

  recepcionarEtapa(etapaId, b = {}, user = null) {
    const etapa = this.ordenEtapaRepo.findById(Number(etapaId));
    if (!etapa) return false;
    if (!etapa.taller_id) throw new Error('La etapa no tiene un taller asignado.');
    if (etapa.estado !== ESTADOS_ETAPA.TERMINADA) throw new Error('Solo se puede recepcionar una etapa avisada como Terminada por el taller.');
    if (b.parcial === true) {
      // Recepción parcial: las cantidades son el delta de esta entrega y se
      // suman a lo ya recepcionado. La etapa sigue Terminada (el taller
      // puede seguir presentando) y todavia no consume insumos ni genera
      // la compra de mano de obra: eso ocurre en la recepcion final.
      const dAceptada = Math.max(0, Number(b.cantidad_producida || 0));
      const dRechazada = Math.max(0, Number(b.cantidad_rechazada || 0));
      const dMerma = Math.max(0, Number(b.cantidad_merma || 0));
      const nuevaAceptada = Number(etapa.cantidad_aceptada || 0) + dAceptada;
      const nuevaRechazada = Number(etapa.cantidad_rechazada || 0) + dRechazada;
      const nuevaMerma = Number(etapa.cantidad_merma || 0) + dMerma;
      const objetivoEtapa = Number(etapa.cantidad_objetivo) || Number(ordenLineaRepo.query().where('orden_id', etapa.orden_id).sum('cantidad') || 0);
      if (objetivoEtapa > 0 && nuevaAceptada > objetivoEtapa + 0.0001) {
        throw new Error(`La cantidad aceptada acumulada (${nuevaAceptada}) supera el objetivo de la etapa (${objetivoEtapa}).`);
      }
      const sumaAcumulada = nuevaAceptada + nuevaRechazada + nuevaMerma;
      const presentadaPrevia = Number(etapa.cantidad_presentada || 0);
      if (presentadaPrevia > 0 && sumaAcumulada > presentadaPrevia + 0.0001) {
        throw new Error(`La cantidad recepcionada acumulada (${sumaAcumulada}) supera lo presentado por el taller (${presentadaPrevia}).`);
      }
      this._registrarDesviosEtapa(etapaId, b, dRechazada, user);
      return this.updateOrdenEtapa(etapaId, {
        estado: ESTADOS_ETAPA.TERMINADA,
        cantidad_presentada: Math.max(presentadaPrevia, sumaAcumulada),
        cantidad_producida: nuevaAceptada,
        cantidad_aceptada: nuevaAceptada,
        cantidad_rechazada: nuevaRechazada,
        cantidad_merma: nuevaMerma,
        ...(b.notas !== undefined ? { notas: b.notas } : {}),
      }, user);
    }
    const recepcionada = this.updateOrdenEtapa(etapaId, {
      estado: ESTADOS_ETAPA.COMPLETADA,
      cantidad_rechazada: b.cantidad_rechazada !== undefined ? Math.max(0, Number(b.cantidad_rechazada) || 0) : undefined,
      cantidad_producida: b.cantidad_producida !== undefined ? Math.max(0, Number(b.cantidad_producida) || 0) : undefined,
      cantidad_merma: b.cantidad_merma !== undefined ? Math.max(0, Number(b.cantidad_merma) || 0) : undefined,
      ...(b.costo_real !== undefined ? { costo_real: b.costo_real } : {}),
      ...(b.fecha_recepcion !== undefined ? { fecha_recepcion: b.fecha_recepcion } : {}),
      ...(b.notas !== undefined ? { notas: b.notas } : {}),
    }, user);
    if (recepcionada) {
      const deltaRechazoFinal = Math.max(0, (b.cantidad_rechazada !== undefined ? Math.max(0, Number(b.cantidad_rechazada) || 0) : Number(etapa.cantidad_rechazada || 0)) - Number(etapa.cantidad_rechazada || 0));
      this._registrarDesviosEtapa(etapaId, b, deltaRechazoFinal, user);
      try { this.selloService.sellarRecepcionEtapa(Number(etapaId), user); } catch (err) { console.warn('[sello] recepción no sellada:', err.message); }
      try { defaultEopService.confirmarDeclaracionesEtapa(Number(etapaId), user); } catch { /* e-OP apagado */ }
    }
    return recepcionada;
  }

  /** Aviso del portal de talleres: marca su etapa como Terminada, pendiente de recepción. */
  avisarEtapaTaller({ contactoId, etapaId, b = {}, user = null } = {}) {
    const etapa = this.ordenEtapaRepo.findById(Number(etapaId));
    if (!etapa) return false;
    if (!contactoId || Number(etapa.taller_id || 0) !== Number(contactoId)) {
      const err = new Error('Esta etapa no pertenece a tu taller.');
      err.status = 403;
      throw err;
    }
    const avisada = this.updateOrdenEtapa(etapaId, {
      estado: ESTADOS_ETAPA.TERMINADA,
      cantidad_presentada: b.cantidad_presentada !== undefined ? b.cantidad_presentada : (b.cantidad_producida !== undefined ? b.cantidad_producida : undefined),
      cantidad_merma: b.cantidad_merma !== undefined ? b.cantidad_merma : undefined,
      cantidad_rechazada: b.cantidad_rechazada !== undefined ? b.cantidad_rechazada : undefined,
      ...(b.notas !== undefined ? { notas: b.notas } : {}),
    }, user);
    if (avisada) {
      try {
        defaultEopService.registrarDeclaracion({ contactoId, etapaId: Number(etapaId), b, user });
      } catch { /* módulo e-OP apagado o declaración inválida: el aviso manda */ }
    }
    return avisada;
  }

  /** Etapas propias de un taller para el portal (DTO mínimo, sin datos de terceros). */
  listEtapasPorTaller(contactoId) {
    if (!contactoId) return [];
    const rows = this.ordenEtapaRepo.query('oe')
      .select(
        'oe.id', 'oe.orden_id', 'op.codigo as orden_codigo', 'oe.nombre', 'oe.estado', 'oe.orden_num',
        'oe.cantidad_objetivo', 'oe.cantidad_producida', 'oe.cantidad_presentada', 'oe.cantidad_merma', 'oe.cantidad_rechazada',
        'oe.fecha_inicio_est', 'oe.fecha_fin_est', 'oe.depende_de_orden_etapa_id',
        "COALESCE(pred.nombre, '') as depende_de_nombre",
      )
      .innerJoin('ordenes_produccion', 'op', 'op.id', 'oe.orden_id')
      .leftJoin('orden_etapas', 'pred', 'pred.id', 'oe.depende_de_orden_etapa_id')
      .where('oe.taller_id', Number(contactoId))
      .orderBy('oe.fecha_fin_est', 'ASC')
      .orderBy('oe.id', 'DESC')
      .all();
    const ops = this.operacionStockRepo.query()
      .where('contacto_id', Number(contactoId))
      .whereIn('tipo', [TIPOS_OPERACION_STOCK.REMITO_TALLER])
      .whereIn('estado', [ESTADOS_OP_STOCK.BORRADOR, ESTADOS_OP_STOCK.CONFIRMADO])
      .all();
    const lineasPorOp = new Map();
    if (ops.length) {
      for (const l of operacionStockLineaRepo.query().whereIn('operacion_id', ops.map(o => o.id)).all()) {
        if (!lineasPorOp.has(Number(l.operacion_id))) lineasPorOp.set(Number(l.operacion_id), []);
        lineasPorOp.get(Number(l.operacion_id)).push(l);
      }
    }
    const nombrePorProducto = new Map();
    const prodIds = [...new Set(
      [...lineasPorOp.values()].flatMap((arr) => arr.map((l) => Number(l.producto_id))).filter(Boolean),
    )];
    if (prodIds.length) {
      for (const p of vProductoRepo.query('p').select('p.id, p.nombre').whereIn('p.id', prodIds).all()) {
        nombrePorProducto.set(Number(p.id), p.nombre || '');
      }
    }
    return rows.map(e => ({
      ...e,
      insumos_a_retirar: ops
        .filter(op => op.orden_etapa_id && Number(op.orden_etapa_id) === Number(e.id))
        .flatMap(op => (lineasPorOp.get(Number(op.id)) || []).map(l => ({
          operacion_id: op.id,
          numero: op.numero,
          estado: op.estado,
          producto_id: l.producto_id,
          producto_nombre: nombrePorProducto.get(Number(l.producto_id)) || '',
          cantidad: l.cantidad,
          udm: l.udm,
          lote: l.lote || '',
        }))),
      saldo_en_taller: resumenStockTallerEtapa(e.id).map(r => ({
        ...r,
        producto_nombre: nombrePorProducto.get(Number(r.producto_id)) || '',
      })),
    }));
  }

  registrarIngresoParcialOrden(ordenId, b = {}, user = null) {
  const det = getOrdenDetalle(Number(ordenId));
  if (!det) throw new Error('Orden de producción no encontrada');
  const { orden, lineas } = det;
  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const destUbi = b.ubicacion_destino_id
    ? Number(b.ubicacion_destino_id)
    : (ubicacionRepo.query().select('id').where('codigo', 'PROD-TERM').get()?.id
      || ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id
      || null);
  const lote = (b.lote || orden.lote_personalizado || orden.codigo || '').trim();
  const reqMap = new Map((Array.isArray(b.lineas) ? b.lineas : []).map(l => [Number(l.producto_id), Number(l.cantidad) || 0]));
  // Tope: nadie puede ingresar mas que el remanente neto (planificado -
  // mermas - ya ingresado), aunque la UI ya limita el campo.
  const remanenteMap = new Map(getRemanenteIngresoOrden(orden.id, { ordenLineas: lineas }).map(it => [Number(it.producto_id), Number(it.cantidad || 0)]));
  for (const [productoId, cant] of reqMap) {
    if (cant <= 0) continue;
    const remanente = remanenteMap.get(productoId) || 0;
    if (cant > remanente + 0.0001) {
      throw new Error(`La cantidad a ingresar supera el pendiente de ${remanente} para ese producto en esta orden.`);
    }
  }

  return ordenRepo.transaction(() => {
    const res = ingresarParcialOrden({ orden, lineas, reqMap, fecha, destUbi, lote, nota: b.nota, user });
    if (orden.requerimiento_id) sincronizarEstadoRequerimiento(orden.requerimiento_id, fecha);
    if (orden.estado === ESTADOS_ORDEN.PLANIFICADA) {
      ordenRepo.update(orden.id, { estado: ESTADOS_ORDEN.EN_PROCESO }, user);
      this.congelarSnapshotOrden(orden.id);
    }
    return { ok: true, ...res };
  });
}

  deleteOrden(id, user = null) {
    const existing = this.ordenRepo.findById(id);
    if (!existing) return false;
    if (![ESTADOS_ORDEN.BORRADOR, ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.CANCELADA].includes(existing.estado)) {
      throw new Error('No se puede eliminar una orden en proceso o completada; cancelala primero.');
    }
    const opsConfirmadas = this.operacionStockRepo.query()
      .where('referencia_tipo', REFERENCIAS_TIPO.ORDEN)
      .where('referencia_id', Number(id))
      .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
      .count();
    if (opsConfirmadas > 0) {
      throw new Error('No se puede eliminar una orden con operaciones de stock confirmadas; cancelala para revertirlas.');
    }
    const comprasConfirmadas = this.compraRepo.query()
      .where('orden_id', Number(id))
      .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
      .count();
    if (comprasConfirmadas > 0) {
      throw new Error('No se puede eliminar una orden con compras confirmadas asociadas.');
    }
    return this.ordenRepo.transaction(() => {
      const opsBorrador = this.operacionStockRepo.query()
        .where('referencia_tipo', REFERENCIAS_TIPO.ORDEN)
        .where('referencia_id', Number(id))
        .where('estado', ESTADOS_OP_STOCK.BORRADOR)
        .all();
      for (const op of opsBorrador) deleteOperacionStock(op.id);

      const comprasBorrador = this.compraRepo.query()
        .where('orden_id', Number(id))
        .where('estado', ESTADOS_OP_STOCK.BORRADOR)
        .all();
      for (const cmp of comprasBorrador) deleteCompra(cmp.id, user);

      const deleted = this.ordenRepo.delete(id);
      reconciliarReservasStock();
      return deleted;
    });
  }

  cancelarOrden(id, user = null) {
    const existing = this.ordenRepo.findById(id);
    if (!existing) return false;
    ORDEN_SM.assertTransition(existing.estado, ESTADOS_ORDEN.CANCELADA);
    const comprasConf = this.compraRepo.query()
      .where('orden_id', Number(id))
      .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
      .count();
    if (comprasConf > 0) {
      throw new Error('La orden tiene compras confirmadas asociadas; anulalas antes de cancelar la orden');
    }
    return this.ordenRepo.transaction(() => {
    const ops = operacionStockRepo.query()
      .where('referencia_tipo', REFERENCIAS_TIPO.ORDEN)
      .where('referencia_id', Number(id))
      .all();
    for (const op of ops) {
      if (op.estado === ESTADOS_OP_STOCK.CONFIRMADO) anularOperacionStock(op.id, user);
      else if (op.estado === ESTADOS_OP_STOCK.BORRADOR) deleteOperacionStock(op.id);
    }
    ordenRepo.update(id, { estado: ESTADOS_ORDEN.CANCELADA }, user);
    if (existing.requerimiento_id) sincronizarEstadoRequerimiento(existing.requerimiento_id, new Date().toISOString().slice(0, 10));
    reconciliarReservasStock();
    return true;
  });
}

  archivarOrden(id, archivado = true, user = null) {
    return this.ordenRepo.setArchivado(id, archivado, user);
  }

  computeCronogramaCompras() {
  // Lead time histórico: de la fecha del requerimiento (o del inicio de la
  // orden si no tiene) a la última fecha_fin_real de sus etapas completadas.
  const pedidosAll = pedidoRepo.query().select('id, requerimiento, plantilla_id, fecha').whereNotNull('fecha').all();
  const pedById = new Map(pedidosAll.map(p => [p.id, p]));
  const finPorOrden = new Map();
  for (const e of ordenEtapaRepo.query().select('orden_id, fecha_fin_real').where('estado', ESTADOS_ETAPA.COMPLETADA).whereNotNull('fecha_fin_real').all()) {
    const prev = finPorOrden.get(Number(e.orden_id));
    if (!prev || String(e.fecha_fin_real) > prev) finPorOrden.set(Number(e.orden_id), e.fecha_fin_real);
  }
  const histRows = [];
  for (const op of ordenRepo.query().select('id, requerimiento_id, plantilla_id, fecha_inicio').where('estado', ESTADOS_ORDEN.COMPLETADA).all()) {
    const fin = finPorOrden.get(Number(op.id));
    if (!fin) continue;
    const ped = op.requerimiento_id ? pedById.get(Number(op.requerimiento_id)) : null;
    histRows.push({ plantilla_id: op.plantilla_id || ped?.plantilla_id, fecha_pedido: ped?.fecha || op.fecha_inicio, fecha_entrega: fin });
  }

  const diasPorPlantilla = new Map();
  const todosDias = [];
  for (const h of histRows) {
    const d = diffDaysISO(h.fecha_pedido, h.fecha_entrega);
    if (d !== null && d >= 0 && d <= 365) {
      todosDias.push(d);
      if (h.plantilla_id) {
        if (!diasPorPlantilla.has(h.plantilla_id)) diasPorPlantilla.set(h.plantilla_id, []);
        diasPorPlantilla.get(h.plantilla_id).push(d);
      }
    }
  }
  const avg = arr => arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
  const empresaCfg = getEmpresaConfig();
  const leadTimeDefault = Number(empresaCfg?.dias_entrega_defecto) || 7;
  const leadTimeGlobal = avg(todosDias) ?? leadTimeDefault;

  const invList = getInventarioResumen();
  const invMap = new Map(invList.map(i => [i.id, i]));

  // Cantidad a comprar contra la tarifa del proveedor: mínimo, múltiplo y
  // presentación automática, en vez de solo el mínimo del producto.
  const normalizarConTarifa = (productoId, proveedorId, qtyBase) => {
    const qty = Math.max(0, Number(qtyBase) || 0);
    if (!proveedorId || qty <= 0) return { cantidad: qty, presentacion_denominacion: '' };
    const pr = resolverPrecioCompra({ contacto_id: proveedorId, producto_id: productoId, cantidad: qty, auto_presentacion: true });
    if (!pr.tarifa_id && !pr.presentacion) return { cantidad: qty, presentacion_denominacion: '' };
    return { cantidad: pr.cantidad_normalizada, presentacion_denominacion: pr.presentacion_denominacion || '' };
  };

  const ordenes = ordenRepo.query('op')
    .select('op.*, pt.nombre as plantilla_nombre')
    .innerJoin('producto_plantillas', 'pt', 'pt.id', 'op.plantilla_id')
    .whereIn('op.estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO])
    .orderBy('op.fecha_inicio', 'ASC')
    .all();

  const today = new Date().toISOString().slice(0, 10);
  const requerimientos = [];

  for (const op of ordenes) {
    const etapas = ordenEtapaRepo.query().where('orden_id', op.id).orderBy('orden_num', 'ASC').all();
    const etapaById = new Map(etapas.filter(e => e.etapa_id).map(e => [e.etapa_id, e]));
    const etapaByRecetaId = new Map(etapas.filter(e => e.receta_etapa_id).map(e => [e.receta_etapa_id, e]));
    const ordenLineas = ordenLineaRepo.query('ol')
      .select('ol.*, p.combinacion_json')
      .innerJoin('productos', 'p', 'p.id', 'ol.producto_id')
      .where('ol.orden_id', op.id)
      .all();
    const recetaId = op.receta_id || getActiveRecetaForPlantilla(op.plantilla_id, ordenLineas.length === 1 ? ordenLineas[0].producto_id : null)?.id;
    const pltLead = avg(diasPorPlantilla.get(op.plantilla_id) || []) ?? leadTimeGlobal;
    const usedPlantillasOrProds = new Set();

    if (recetaId) {
      const lineas = recetaLineaRepo.query('rl')
        .select("rl.*, p.plantilla_id as prod_plantilla_id, p.nombre as producto_nombre, pt.tipo as producto_tipo, pt.udm, p.precio, p.minimo_compra, p.stock, COALESCE(c.nombre, '') as proveedor_nombre")
        .innerJoin('v_productos', 'p', 'p.id', 'rl.producto_id')
        .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
        .leftJoin('contactos', 'c', 'c.id', 'pt.proveedor_id')
        .where('rl.receta_id', recetaId)
        .where('pt.tipo', '!=', 'servicio')
        .all();

      for (const l of lineas) {
        usedPlantillasOrProds.add(`plt:${l.prod_plantilla_id}`);
        const etapaOrden = (l.receta_etapa_id && etapaByRecetaId.get(l.receta_etapa_id))
          || (l.etapa_id && etapaById.get(l.etapa_id))
          || etapas[0];
        if (etapaOrden && etapaOrden.stock_consumido) continue;

        const exploded = explodeRecetaLineForOrden(l, ordenLineas, l.udm);
        for (const item of exploded) {
          usedPlantillasOrProds.add(item.producto_id);
          const cantReq = item.qty;
          const inv = invMap.get(item.producto_id);
          const itemLead = (inv && Number(inv.lead_time_dias) > 0) ? Number(inv.lead_time_dias) : pltLead;
          const fechaNecesaria = etapaOrden?.fecha_inicio_est || op.fecha_inicio;
          const fechaOptimaCompra = addDaysISO(fechaNecesaria, -itemLead);
          const disponible = inv ? inv.disponible : 0;
          const aComprarCrudo = disponible < 0 ? Math.min(cantReq, Math.abs(disponible)) : 0;
          const aComprarBase = aComprarCrudo > 0 && l.minimo_compra > 0 ? Math.max(aComprarCrudo, l.minimo_compra) : aComprarCrudo;
          const aComprarNorm = normalizarConTarifa(item.producto_id, inv?.proveedor_id || null, aComprarBase);

          requerimientos.push({
            origen: op.codigo,
            orden_id: op.id,
            modelo: op.plantilla_nombre,
            etapa: etapaOrden?.nombre || 'General',
            producto_id: item.producto_id,
            producto_nombre: item.producto_nombre,
            proveedor_nombre: l.proveedor_nombre,
            presentacion_denominacion: aComprarNorm.presentacion_denominacion,
            udm: l.udm,
            cantidad_necesaria: cantReq,
            stock_disponible: disponible,
            a_comprar: Number(aComprarNorm.cantidad.toFixed(4)),
            fecha_necesaria: fechaNecesaria,
            lead_time_dias: itemLead,
            fecha_compra_optima: fechaOptimaCompra,
            urgencia: fechaOptimaCompra <= today ? 'Comprar Hoy' : (diffDaysISO(today, fechaOptimaCompra) <= 5 ? 'Próximo' : 'En Fecha'),
          });
        }
      }
    }
  }

  for (const inv of invList) {
    if (!inv.se_compra || inv.stock_minimo <= 0 || inv.disponible >= inv.stock_minimo) continue;
    const faltanteMin = Math.max(0, inv.stock_minimo - inv.disponible);
    const aComprarMinBase = faltanteMin > 0 && inv.minimo_compra > 0 ? Math.max(faltanteMin, inv.minimo_compra) : faltanteMin;
    const aComprarMin = normalizarConTarifa(inv.id, inv.proveedor_id || null, aComprarMinBase);
    const itemLead = Number(inv.lead_time_dias) > 0 ? Number(inv.lead_time_dias) : leadTimeGlobal;
    requerimientos.push({
      origen: 'Stock Mínimo',
      orden_id: null,
      modelo: 'Reposición automática',
      etapa: 'Punto de Reorden',
      producto_id: inv.id,
      producto_nombre: inv.nombre,
      proveedor_nombre: inv.proveedor_nombre,
      presentacion_denominacion: aComprarMin.presentacion_denominacion,
      udm: inv.udm,
      cantidad_necesaria: Number(faltanteMin.toFixed(4)),
      stock_disponible: inv.disponible,
      a_comprar: Number(aComprarMin.cantidad.toFixed(4)),
      fecha_necesaria: today,
      lead_time_dias: itemLead,
      fecha_compra_optima: today,
      urgencia: inv.disponible <= 0 ? 'Comprar Hoy' : 'Próximo',
    });
  }

  const urgRank = { 'Comprar Hoy': 0, 'Próximo': 1, 'En Fecha': 2 };
  const consolidadoMap = new Map();
  for (const r of requerimientos) {
    const inv = invMap.get(r.producto_id);
    const prev = consolidadoMap.get(r.producto_id);
    if (!prev) {
      const disponible = inv ? inv.disponible : r.stock_disponible;
      const stockMin = inv ? Number(inv.stock_minimo || 0) : 0;
      const minCompra = inv ? Number(inv.minimo_compra || 0) : 0;
      const deficit = stockMin > 0
        ? Math.max(0, stockMin - disponible)
        : (disponible < 0 ? Math.abs(disponible) : 0);
      const aComprarBase = deficit > 0 && minCompra > 0 ? Math.max(deficit, minCompra) : deficit;
      const aComprarNorm = normalizarConTarifa(r.producto_id, inv?.proveedor_id || null, aComprarBase);
      consolidadoMap.set(r.producto_id, {
        producto_id: r.producto_id,
        producto_nombre: r.producto_nombre,
        proveedor_id: inv?.proveedor_id || null,
        proveedor_nombre: r.proveedor_nombre,
        presentacion_denominacion: aComprarNorm.presentacion_denominacion,
        udm: r.udm,
        demanda_ordenes: r.orden_id ? r.cantidad_necesaria : 0,
        stock_disponible: disponible,
        stock_minimo: stockMin,
        minimo_compra: minCompra,
        a_comprar: Number(aComprarNorm.cantidad.toFixed(4)),
        lead_time_dias: r.lead_time_dias,
        fecha_necesaria: r.fecha_necesaria,
        fecha_compra_optima: r.fecha_compra_optima,
        urgencia: r.urgencia,
        origenes: [r.origen],
      });
    } else {
      if (r.orden_id) prev.demanda_ordenes = Number((prev.demanda_ordenes + r.cantidad_necesaria).toFixed(4));
      if (r.fecha_necesaria && (!prev.fecha_necesaria || r.fecha_necesaria < prev.fecha_necesaria)) prev.fecha_necesaria = r.fecha_necesaria;
      if (r.fecha_compra_optima && (!prev.fecha_compra_optima || r.fecha_compra_optima < prev.fecha_compra_optima)) prev.fecha_compra_optima = r.fecha_compra_optima;
      if ((urgRank[r.urgencia] ?? 9) < (urgRank[prev.urgencia] ?? 9)) prev.urgencia = r.urgencia;
      if (!prev.origenes.includes(r.origen)) prev.origenes.push(r.origen);
    }
  }
  const consolidado = Array.from(consolidadoMap.values())
    .sort((a, b) => (a.fecha_compra_optima || '').localeCompare(b.fecha_compra_optima || ''));

  const alertasStockMinimo = invList.filter(i => i.alerta_minimo);

  return {
    lead_time_global_dias: leadTimeGlobal,
    entregas_analizadas: todosDias.length,
    consolidado,
    requerimientos: requerimientos.sort((a, b) => (a.fecha_compra_optima || '').localeCompare(b.fecha_compra_optima || '')),
    alertas_stock_minimo: alertasStockMinimo,
  };
}

  getPendientesOperativos() {
  const entregas = operacionStockRepo.query('os')
    .select("os.id, os.numero, os.fecha, os.estado, os.contacto_id, os.referencia_tipo, os.referencia_id, os.motivo, COALESCE(c.nombre, 'Sin cliente') as contacto_nombre")
    .leftJoin('contactos', 'c', 'c.id', 'os.contacto_id')
    .where('os.tipo', TIPOS_OPERACION_STOCK.ENTREGA)
    .where('os.estado', ESTADOS_OP_STOCK.BORRADOR)
    .orderBy('os.fecha', 'ASC')
    .orderBy('os.id', 'ASC')
    .all();

  const entLineas = entregas.length > 0
    ? operacionStockLineaRepo.query('osl')
        .select("osl.operacion_id, osl.producto_id, osl.cantidad, osl.udm, COALESCE(p.nombre, osl.descripcion, 'Ítem') as producto_nombre, COALESCE(p.sku, '') as sku")
        .leftJoin('productos', 'p', 'p.id', 'osl.producto_id')
        .whereIn('osl.operacion_id', entregas.map(e => e.id))
        .all()
    : [];

  const entLineasMap = new Map();
  for (const l of entLineas) {
    if (!entLineasMap.has(l.operacion_id)) entLineasMap.set(l.operacion_id, []);
    entLineasMap.get(l.operacion_id).push(l);
  }
  const entregas_pendientes = entregas.map(e => {
    const lineas = entLineasMap.get(e.id) || [];
    const total = Number(lineas.reduce((s, l) => s + (Number(l.cantidad) || 0), 0).toFixed(4));
    return { ...e, lineas, total };
  });

  const ordenes = ordenRepo.query('op')
    .select("op.id, op.codigo, op.fecha_inicio, op.fecha_objetivo, op.estado, COALESCE(pt.nombre, '') as plantilla_nombre")
    .innerJoin('producto_plantillas', 'pt', 'pt.id', 'op.plantilla_id')
    .whereIn('op.estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO])
    .orderBy('op.fecha_objetivo', 'ASC')
    .orderBy('op.id', 'DESC')
    .all();

  const ordLineas = ordenes.length > 0
    ? ordenLineaRepo.query('ol')
        .select("ol.orden_id, ol.producto_id, ol.cantidad, p.nombre as producto_nombre, COALESCE(p.sku, '') as sku")
        .innerJoin('productos', 'p', 'p.id', 'ol.producto_id')
        .whereIn('ol.orden_id', ordenes.map(o => o.id))
        .all()
    : [];

  const ordLineasMap = new Map();
  for (const l of ordLineas) {
    if (!ordLineasMap.has(l.orden_id)) ordLineasMap.set(l.orden_id, []);
    ordLineasMap.get(l.orden_id).push(l);
  }
  const ordenes_pendientes = ordenes.map(o => {
    const lineas = ordLineasMap.get(o.id) || [];
    const total = Number(lineas.reduce((s, l) => s + (Number(l.cantidad) || 0), 0).toFixed(4));
    return { ...o, lineas, total };
  });

    return {
      entregas_pendientes,
      ordenes_pendientes,
      total_entregas_unidades: Number(entregas_pendientes.reduce((s, e) => s + e.total, 0).toFixed(4)),
      total_ordenes_unidades: Number(ordenes_pendientes.reduce((s, o) => s + o.total, 0).toFixed(4)),
    };
  }
}

export const defaultProduccionService = new ProduccionService();

export const listOrdenes = (...args) => defaultProduccionService.listOrdenes(...args);
export const getOrdenDetalle = (...args) => defaultProduccionService.getOrdenDetalle(...args);
export const createOrden = (...args) => defaultProduccionService.createOrden(...args);
export const crearOrdenesDesdeRequerimiento = (...args) => defaultProduccionService.crearOrdenesDesdeRequerimiento(...args);
export const updateOrdenEtapa = (...args) => defaultProduccionService.updateOrdenEtapa(...args);
export const registrarIngresoParcialOrden = (...args) => defaultProduccionService.registrarIngresoParcialOrden(...args);
export const deleteOrden = (...args) => defaultProduccionService.deleteOrden(...args);
export const cancelarOrden = (...args) => defaultProduccionService.cancelarOrden(...args);
export const archivarOrden = (...args) => defaultProduccionService.archivarOrden(...args);
export const computeCronogramaCompras = (...args) => defaultProduccionService.computeCronogramaCompras(...args);
export const getPendientesOperativos = (...args) => defaultProduccionService.getPendientesOperativos(...args);
export const listCentrosTrabajo = (...args) => defaultProduccionService.listCentrosTrabajo(...args);
export const createCentroTrabajo = (...args) => defaultProduccionService.createCentroTrabajo(...args);
export const updateCentroTrabajo = (...args) => defaultProduccionService.updateCentroTrabajo(...args);
export const deleteCentroTrabajo = (...args) => defaultProduccionService.deleteCentroTrabajo(...args);
export const getCapacidadTrabajo = (...args) => defaultProduccionService.getCapacidadTrabajo(...args);
export const getRendimientoTrabajo = (...args) => defaultProduccionService.getRendimientoTrabajo(...args);
export const getLeadTimesRealesTaller = (...args) => defaultProduccionService.getLeadTimesRealesTaller(...args);
export const getScorecardTalleres = (...args) => defaultProduccionService.getScorecardTalleres(...args);
export const getFlujoProduccionAnalitico = (...args) => defaultProduccionService.getFlujoProduccionAnalitico(...args);
export const getProduccionMensualTalleres = (...args) => defaultProduccionService.getProduccionMensualTalleres(...args);

export const congelarSnapshotOrden = (...args) => defaultProduccionService.congelarSnapshotOrden(...args);
export const listScoringTalleres = (...args) => defaultProduccionService.listScoringTalleres(...args);
export const getScoringTaller = (...args) => defaultProduccionService.getScoringTaller(...args);
export const prepararEnvioEtapa = (...args) => defaultProduccionService.prepararEnvioEtapa(...args);
export const confirmarEnvioEtapa = (...args) => defaultProduccionService.confirmarEnvioEtapa(...args);
export const recepcionarEtapa = (...args) => defaultProduccionService.recepcionarEtapa(...args);
export const devolverRemanenteEtapa = (...args) => defaultProduccionService.devolverRemanenteEtapa(...args);
export const listEtapasPorTaller = (...args) => defaultProduccionService.listEtapasPorTaller(...args);
export const avisarEtapaTaller = (...args) => defaultProduccionService.avisarEtapaTaller(...args);
export const listTarifasTaller = (...args) => defaultProduccionService.listTarifasTaller(...args);
export const createTarifaTaller = (...args) => defaultProduccionService.createTarifaTaller(...args);
export const updateTarifaTaller = (...args) => defaultProduccionService.updateTarifaTaller(...args);
export const deleteTarifaTaller = (...args) => defaultProduccionService.deleteTarifaTaller(...args);
export const selloService = defaultProduccionService.selloService;
