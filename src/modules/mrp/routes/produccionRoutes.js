import * as curvaSvc from '../services/curvaService.js';
import * as recSvc from '../services/recetaService.js';
import * as presSvc from '../services/presupuestoService.js';
import * as pedSvc from '../services/requerimientoService.js';
import * as prodSvc from '../services/produccionService.js';
import { defaultCostoConsolidadoService } from '../services/costoConsolidadoService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specPresupuesto, specOrdenProduccion, specReceta, specRequerimiento, detalleDesdeSnapshotOrden } from '../print/produccionDeclarativo.js';
import { json, handlePdfPrint, sendPdf, createRouter, orNotFound, parsePaginationParams, parseCustomFieldFilters } from '../../../routes/http.js';

const recetaPdfHandler = ({ res, params, query }) => {
  const detalle = orNotFound(recSvc.getRecetaById(Number(params.id)), 'Receta no encontrada');
  const empCfg = getEmpresaConfig();
  const spec = specReceta(detalle, empCfg, { conCostos: query.get('con_costos') !== '0' });
  sendPdf(res, renderDocument(spec, empCfg), `ficha-receta-${params.id}.pdf`);
};

const presupuestoPdfHandler = ({ res, params }) => {
  const detalle = orNotFound(presSvc.getPresupuestoById(Number(params.id)), 'Presupuesto no encontrado');
  const empCfg = getEmpresaConfig();
  const spec = specPresupuesto(detalle, empCfg);
  sendPdf(res, renderDocument(spec, empCfg), `Presupuesto_${params.id}.pdf`);
};

const ordenPdfHandler = ({ res, params }) => {
  const id = Number(params.id);
  let detalle = orNotFound(prodSvc.getOrdenDetalle(id), 'Orden no encontrada');
  if (!['Borrador', 'Planificada'].includes(detalle.orden.estado) && !detalle.orden.snapshot_json) {
    prodSvc.congelarSnapshotOrden(id);
    detalle = prodSvc.getOrdenDetalle(id);
  }
  const snap = detalleDesdeSnapshotOrden(detalle.orden.snapshot_json, detalle.orden.estado);
  const empCfg = getEmpresaConfig();
  const spec = specOrdenProduccion(snap || { ...detalle, estadoActual: detalle.orden.estado }, empCfg);
  sendPdf(res, renderDocument(spec, empCfg), `Orden_${detalle.orden.codigo || id}.pdf`);
};

// Tras editar una receta, los requerimientos en borrador que la usan
// re-explotan su snapshot de insumos (el servicio loguea por requerimiento).
const trasCambioReceta = (recetaId) => {
  try { pedSvc.recalcularBorradoresDeReceta(recetaId); } catch { /* no debe tumbar el guardado de la receta */ }
};

const pedidoPdfHandler = ({ res, params }) => {
  const detalle = orNotFound(pedSvc.getRequerimientoDetalle(Number(params.id)), 'Requerimiento no encontrado');
  const empCfg = getEmpresaConfig();
  const spec = specRequerimiento({ ...detalle, estadoActual: detalle.requerimiento.estado }, empCfg);
  sendPdf(res, renderDocument(spec, empCfg), `Requerimiento_${detalle.requerimiento.requerimiento || params.id}.pdf`);
};



const router = createRouter()
  .get('/api/print/presupuesto/:id/pdf', presupuestoPdfHandler)
  .get('/api/print/orden-produccion/:id/pdf', ordenPdfHandler)
  .get('/api/print/requerimiento/:id/pdf', pedidoPdfHandler)
  .get('/api/print/receta/:id/pdf', recetaPdfHandler)

  // --- ORDENES DE PRODUCCION Y CRONOGRAMA ---
  .get('/api/ordenes', ({ query }) => prodSvc.listOrdenes({
    estado: query.get('estado') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    pagination: parsePaginationParams(query),
    customFields: parseCustomFieldFilters(query),
  }))
  .post('/api/ordenes', ({ body, user }) => ({ id: prodSvc.createOrden(body, user) }))
  .post('/api/ordenes/:id/ingresar', ({ params, body, user }) => prodSvc.registrarIngresoParcialOrden(Number(params.id), body, user), { status: 200 })
  .post('/api/ordenes/:id/archivar', ({ params, body, user }) => {
    orNotFound(prodSvc.archivarOrden(Number(params.id), body?.archivado !== false, user), 'Orden no encontrada');
    return { ok: true };
  }, { status: 200 })
  .post('/api/ordenes/:id/cancelar', ({ params, user }) => {
    orNotFound(prodSvc.cancelarOrden(Number(params.id), user), 'Orden no encontrada');
    return { ok: true };
  }, { status: 200 })
  .get('/api/ordenes/:id', ({ params }) => orNotFound(prodSvc.getOrdenDetalle(Number(params.id)), 'Orden no encontrada'))
  .get('/api/mrp/clave-publica', () => prodSvc.selloService.clavePublica())
  .get('/api/mrp/sellos', ({ query }) => prodSvc.selloService.listSellos({
    entidad_tipo: query.get('entidad_tipo') || undefined,
    entidad_id: query.get('entidad_id') ? Number(query.get('entidad_id')) : undefined,
  }))
  .get('/api/mrp/sellos/:id/verificar', ({ params }) => orNotFound(prodSvc.selloService.verificarSello(Number(params.id)), 'Sello no encontrado'))
  .post('/api/mrp/ordenes/:id/sellar', ({ params, user }) => orNotFound(prodSvc.selloService.sellarOrden(Number(params.id), user), 'Orden no encontrada'), { status: 201 })
  .post('/api/mrp/sellos/firmar/options', ({ body, user, req }) => prodSvc.selloService.opcionesFirmaPasskey({ entidadTipo: body?.entidad_tipo, entidadId: Number(body?.entidad_id), user, req }), { status: 200 })
  .post('/api/mrp/sellos/firmar/verify', ({ body, user }) => prodSvc.selloService.firmarConPasskey({ entidadTipo: body?.entidad_tipo, entidadId: Number(body?.entidad_id), user, challengeId: body?.challengeId, assertion: body?.assertion }), { status: 201 })
  .post('/api/mrp/operaciones/:id/sellar', ({ params, user }) => prodSvc.selloService.sellarOperacion(Number(params.id), user), { status: 201 })
  .get('/api/mrp/ordenes/:id/sello', ({ params }) => prodSvc.selloService.verificarEntidad('orden_produccion', Number(params.id)))
  .get('/api/mrp/talleres/scoring', () => prodSvc.listScoringTalleres())
  .get('/api/mrp/talleres/:contactoId/scoring', ({ params }) => prodSvc.getScoringTaller(Number(params.contactoId)))
  .del('/api/ordenes/:id', ({ params }) => { prodSvc.deleteOrden(Number(params.id)); return { ok: true }; })
  .put('/api/orden-etapas/:id', ({ params, body, user }) => {
    orNotFound(prodSvc.updateOrdenEtapa(Number(params.id), body, user), 'Etapa de orden no encontrada');
    return { ok: true };
  })
  .post('/api/orden-etapas/:id/preparar-envio', ({ params, body, user }) => orNotFound(prodSvc.prepararEnvioEtapa(Number(params.id), body || {}, user), 'Etapa de orden no encontrada'), { status: 200 })
  .post('/api/orden-etapas/:id/enviar-insumos', ({ params, body, user }) => orNotFound(prodSvc.confirmarEnvioEtapa(Number(params.id), body || {}, user), 'Etapa de orden no encontrada'), { status: 200 })
  .post('/api/orden-etapas/:id/recepcionar', ({ params, body, user }) => {
    orNotFound(prodSvc.recepcionarEtapa(Number(params.id), body || {}, user), 'Etapa de orden no encontrada');
    return { ok: true };
  }, { status: 200 })
  .post('/api/orden-etapas/:id/devolver-remanente', ({ params, body, user }) => orNotFound(prodSvc.devolverRemanenteEtapa(Number(params.id), body || {}, user), 'Etapa de orden no encontrada'), { status: 200 })

  // --- PORTAL DE TALLERES (solo etapas propias; el contacto sale de la sesión) ---
  .get('/api/produccion/taller/etapas', ({ user }) => prodSvc.listEtapasPorTaller(user?.contacto_id || null))
  .post('/api/produccion/taller/etapas/:id/avisar', ({ params, body, user }) => {
    orNotFound(
      prodSvc.avisarEtapaTaller({ contactoId: user?.contacto_id || null, etapaId: Number(params.id), b: body || {}, user }),
      'Etapa no encontrada',
    );
    return { ok: true };
  }, { status: 200 })

  // --- TARIFAS POR TALLER ---
  .get('/api/taller-tarifas', ({ query }) => prodSvc.listTarifasTaller(query.get('taller_id') ? Number(query.get('taller_id')) : null))
  .post('/api/taller-tarifas', ({ body, user }) => ({ id: prodSvc.createTarifaTaller(body || {}, user)?.id }))
  .put('/api/taller-tarifas/:id', ({ params, body, user }) => { orNotFound(prodSvc.updateTarifaTaller(Number(params.id), body || {}, user), 'Tarifa no encontrada'); return { ok: true }; })
  .del('/api/taller-tarifas/:id', ({ params }) => { orNotFound(prodSvc.deleteTarifaTaller(Number(params.id)), 'Tarifa no encontrada'); return { ok: true }; })
  .get('/api/cronograma-compras', () => prodSvc.computeCronogramaCompras())

  // --- CENTROS DE TRABAJO, CAPACIDAD Y RENDIMIENTO ---
  .get('/api/centros-trabajo', () => prodSvc.listCentrosTrabajo())
  .post('/api/centros-trabajo', ({ body, user }) => ({ id: prodSvc.createCentroTrabajo(body || {}, user)?.id }))
  .put('/api/centros-trabajo/:id', ({ params, body, user }) => { orNotFound(prodSvc.updateCentroTrabajo(Number(params.id), body || {}, user), 'Centro de trabajo no encontrado'); return { ok: true }; })
  .del('/api/centros-trabajo/:id', ({ params }) => { orNotFound(prodSvc.deleteCentroTrabajo(Number(params.id)), 'Centro de trabajo no encontrado'); return { ok: true }; })
  .get('/api/produccion/capacidad', ({ query }) => prodSvc.getCapacidadTrabajo({
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
  }))
  .get('/api/produccion/rendimiento', ({ query }) => prodSvc.getRendimientoTrabajo({
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
    empleado_id: query.get('empleado_id') ? Number(query.get('empleado_id')) : null,
  }))
  .get('/api/produccion/lead-times-reales', ({ query }) => prodSvc.getLeadTimesRealesTaller({
    dias: query.get('dias') ? Number(query.get('dias')) : 180,
  }))
  .get('/api/produccion/scorecard-talleres', ({ query }) => prodSvc.getScorecardTalleres({
    dias: query.get('dias') ? Number(query.get('dias')) : 180,
  }))
  .get('/api/produccion/flujo-analitico', ({ query }) => prodSvc.getFlujoProduccionAnalitico({
    dias: query.get('dias') ? Number(query.get('dias')) : 180,
  }))
  .get('/api/produccion/mensual-talleres', ({ query }) => prodSvc.getProduccionMensualTalleres({
    meses: query.get('meses') ? Number(query.get('meses')) : 6,
  }))

  // --- COSTOS CONSOLIDADOS POR CANAL ---
  .get('/api/canal-costos', () => defaultCostoConsolidadoService.listConfig())
  .get('/api/canal-costos/producto/:productoId', ({ params, query }) => defaultCostoConsolidadoService.getConfigProducto(Number(params.productoId), query.get('canal') || 'web'))
  .put('/api/canal-costos/producto/:productoId', ({ params, body, user }) => defaultCostoConsolidadoService.saveConfigProducto(Number(params.productoId), body || {}, user))
  .put('/api/canal-costos/:canal', ({ params, body, user }) => defaultCostoConsolidadoService.saveConfig(params.canal, body || {}, user))
  .get('/api/costos-consolidados', ({ query }) => defaultCostoConsolidadoService.calcularConsolidado({
    canal: query.get('canal') || 'web',
    cuotas: query.get('cuotas') ? Number(query.get('cuotas')) : 6,
    lista_precio_id: query.get('lista_precio_id') ? Number(query.get('lista_precio_id')) : null,
    plantilla_id: query.get('plantilla_id') ? Number(query.get('plantilla_id')) : null,
    descuento_pct: query.get('descuento_pct') ? Number(query.get('descuento_pct')) : 0,
  }))

  // --- CURVA ---
  .get('/api/curva', ({ query }) => {
    const presId = query.get('presupuesto_id');
    return curvaSvc.computeCurvaSummary(presId ? Number(presId) : null);
  })
  .put('/api/curva', ({ body, user }) => {
    const presId = curvaSvc.updateCurva(body.items || [], {
      presupuesto_id: body.presupuesto_id ? Number(body.presupuesto_id) : null,
      usuario_id: user?.id || null,
    });
    return curvaSvc.computeCurvaSummary(presId);
  })
  .post('/api/curva/clear', ({ body }) => {
    const presId = body?.presupuesto_id ? Number(body.presupuesto_id) : null;
    curvaSvc.clearCurva(presId);
    return curvaSvc.computeCurvaSummary(presId);
  }, { status: 200 })
  .post('/api/curva/to-requerimientos', ({ body }) => ({ created: pedSvc.createRequerimientosFromCurva(body || {}) }))

  // --- RECETAS ---
  .get('/api/recetas', () => recSvc.listRecetas())
  .post('/api/recetas', ({ body, user }) => {
    if (!body.plantilla_id || !body.nombre?.trim()) throw new Error('Producto y nombre de receta son obligatorios');
    return { id: recSvc.createReceta(body, user) };
  })
  .post('/api/recetas/:id/calcular-costo', ({ params, body, user }) => {
    const res = orNotFound(recSvc.calcularCostoDesdeReceta(Number(params.id), { aplicar: body?.aplicar !== false, user }), 'Receta no encontrada');
    trasCambioReceta(Number(params.id));
    return res;
  }, { status: 200 })
  .post('/api/recetas/:id/duplicar', ({ params, body, user }) => ({
    id: orNotFound(recSvc.duplicateReceta(Number(params.id), body || {}, user), 'Receta no encontrada'),
  }))
  .post('/api/recetas/:id/lineas', ({ params, body, user }) => { const id = recSvc.addRecetaLinea(Number(params.id), body, user); trasCambioReceta(Number(params.id)); return { id }; })
  .put('/api/recetas/:id/lineas-orden', ({ params, body, user }) => { const ok = recSvc.reordenarLineasReceta(Number(params.id), body?.ids || [], user); trasCambioReceta(Number(params.id)); return { ok }; })
  .post('/api/recetas/:id/etapas', ({ params, body, user }) => {
    if (!body.nombre?.trim()) throw new Error('El nombre de la etapa es obligatorio');
    return { id: recSvc.addRecetaEtapa(Number(params.id), body, user) };
  })
  .get('/api/recetas/:id', ({ params }) => orNotFound(recSvc.getRecetaById(Number(params.id)), 'Receta no encontrada'))
  .put('/api/recetas/:id', ({ params, body, user }) => { orNotFound(recSvc.updateReceta(Number(params.id), body, user), 'Receta no encontrada'); trasCambioReceta(Number(params.id)); return { ok: true }; })
  .del('/api/recetas/:id', ({ params }) => { recSvc.deleteReceta(Number(params.id)); return { ok: true }; })
  .put('/api/receta-etapas/:id', ({ params, body, user }) => { const rid = recSvc.getRecetaIdDeEtapa(Number(params.id)); orNotFound(recSvc.updateRecetaEtapa(Number(params.id), body, user), 'Etapa de receta no encontrada'); trasCambioReceta(rid); return { ok: true }; })
  .del('/api/receta-etapas/:id', ({ params, user }) => { const rid = recSvc.getRecetaIdDeEtapa(Number(params.id)); recSvc.deleteRecetaEtapa(Number(params.id), user); trasCambioReceta(rid); return { ok: true }; })
  .put('/api/receta-lineas/:id', ({ params, body, user }) => { const rid = recSvc.getRecetaIdDeLinea(Number(params.id)); orNotFound(recSvc.updateRecetaLinea(Number(params.id), body, user), 'Línea de receta no encontrada'); trasCambioReceta(rid); return { ok: true }; })
  .del('/api/receta-lineas/:id', ({ params, user }) => { const rid = recSvc.getRecetaIdDeLinea(Number(params.id)); recSvc.deleteRecetaLinea(Number(params.id), user); trasCambioReceta(rid); return { ok: true }; })

  // --- PRESUPUESTOS ---
  .get('/api/presupuesto', ({ query }) => {
    const presId = query.get('presupuesto_id');
    return presSvc.computePresupuestoLive(presId ? Number(presId) : null);
  })
  .get('/api/presupuestos', ({ query }) => presSvc.listPresupuestos({ estado: query.get('estado') || undefined }))
  .post('/api/presupuestos', ({ body }) => ({ id: presSvc.savePresupuestoSnapshot(body) }))
  .post('/api/presupuestos/:id/to-requerimientos', ({ params, body }) => ({
    created: pedSvc.createRequerimientosFromCurva({ ...(body || {}), presupuesto_id: Number(params.id) }),
  }))
  .get('/api/presupuestos/:id', ({ params }) => orNotFound(presSvc.getPresupuestoById(Number(params.id)), 'Presupuesto no encontrado'))
  .del('/api/presupuestos/:id', ({ params }) => { presSvc.deletePresupuesto(Number(params.id)); return { ok: true }; })

  // --- REQUERIMIENTOS, ENTREGAS Y PENDIENTES ---
  .get('/api/requerimientos', () => pedSvc.listRequerimientos())
  .post('/api/requerimientos', ({ body }) => {
    if (!body.plantilla_id && (!Array.isArray(body.lineas) || !body.lineas.length)) throw new Error('El producto es obligatorio');
    try { return pedSvc.createRequerimiento(body); }
    catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        const err = new Error('Ese número de requerimiento ya existe.');
        err.status = 409;
        throw err;
      }
      throw e;
    }
  })
  .post('/api/requerimientos/:id/archivar', ({ params, body }) => {
    orNotFound(pedSvc.archivarRequerimiento(Number(params.id), body?.archivado !== false), 'Requerimiento no encontrado');
    return { ok: true };
  }, { status: 200 })
  .post('/api/requerimientos/:id/cancelar', ({ params }) => {
    orNotFound(pedSvc.cancelarRequerimiento(Number(params.id)), 'Requerimiento no encontrado');
    return { ok: true };
  }, { status: 200 })
  .get('/api/requerimientos/:id', ({ params }) => orNotFound(pedSvc.getRequerimientoDetalle(Number(params.id)), 'Requerimiento no encontrado'))
  .put('/api/requerimientos/:id', ({ params, body }) => { orNotFound(pedSvc.updateRequerimiento(Number(params.id), body), 'Requerimiento no encontrado'); return { ok: true }; })
  .del('/api/requerimientos/:id', ({ params }) => { pedSvc.deleteRequerimiento(Number(params.id)); return { ok: true }; })
  .post('/api/requerimientos/:id/ordenes', ({ params, body, user }) => ({
    created: prodSvc.crearOrdenesDesdeRequerimiento(Number(params.id), body?.tareas, user),
  }), { status: 201 })
  .put('/api/requerimiento-insumos/:id', ({ params, body }) => { pedSvc.toggleSnapshotComprado(Number(params.id), body.comprado); return { ok: true }; })

  .get('/api/pendientes', () => prodSvc.getPendientesOperativos());

export const handleProduccionRoutes = router.handler();
