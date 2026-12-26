import * as nominaSvc from '../services/nominaService.js';
import * as cctSvc from '../services/cctService.js';
import * as lsdSvc from '../services/libroSueldosDigitalService.js';
import { getConfig } from '../../base/services/configService.js';
import { sendPdf, sendCsv, sendTxtAttachment, createRouter, orNotFound } from '../../../routes/http.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specLiquidacion, specRecibos, detalleDesdeSnapshotLiquidacion, specPapelTrabajoF931, specCostoLaboral, specAusentismo, costoLaboralCsv, ausentismoCsv, specControlHorario, controlHorarioCsv } from '../print/rrhhDeclarativo.js';
import { defaultFirmaElectronicaService } from '../../proyectos/services/firmaService.js';
import { defaultReclutamientoService } from '../services/reclutamientoService.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';

function detalleLiquidacionParaPdf(id) {
  let det = orNotFound(nominaSvc.getLiquidacionById(id), 'Liquidación no encontrada');
  if (det.liquidacion.estado === 'Confirmada' && !det.liquidacion.snapshot_json) {
    nominaSvc.congelarSnapshotLiquidacion(id);
    det = nominaSvc.getLiquidacionById(id);
  }
  const snap = detalleDesdeSnapshotLiquidacion(det.liquidacion.snapshot_json, det.liquidacion.estado);
  return snap || { ...det, estadoActual: det.liquidacion.estado };
}

const recibosPdfHandler = ({ res, params, query, body }) => {
  const det = detalleLiquidacionParaPdf(Number(params.id));
  const emp = getConfig()?.empresa || {};
  const p = det.params && Object.keys(det.params).length ? det.params : nominaSvc.getParametrosPrevisionales();
  const reciboId = query.get('recibo_id') || body?.recibo_id || null;
  const firmas = defaultFirmaElectronicaService.listarFirmas('liquidacion_recibo', Number(params.id));
  const spec = specRecibos({ ...det, firmas }, emp, { reciboId, params: p });
  sendPdf(res, renderDocument(spec, emp), `Recibos_Sueldo_${det.liquidacion.periodo || params.id}.pdf`);
};

const nominaPdfHandler = ({ res, params }) => {
  const det = detalleLiquidacionParaPdf(Number(params.id));
  const emp = getConfig()?.empresa || {};
  const spec = specLiquidacion(det, emp);
  sendPdf(res, renderDocument(spec, emp), `Liquidacion_Sueldos_${det.liquidacion.periodo || params.id}.pdf`);
};

const router = createRouter()
  .get('/api/nomina/parametros', () => nominaSvc.getParametrosPrevisionales())
  .get('/api/nomina/costo-laboral', ({ query }) => nominaSvc.getCostoLaboralPeriodo(query.get('periodo') || ''))
  .get('/api/nomina/ausentismo', ({ query }) => nominaSvc.getAusentismoPeriodo(query.get('periodo') || ''))
  .get('/api/nomina/alertas-ausentismo', ({ query }) => nominaSvc.getAlertasAusentismo({
    hoy: query.get('hoy') || undefined,
    umbralFaltas: query.get('umbral') ? Number(query.get('umbral')) : undefined,
  }))
  .get('/api/print/costo-laboral/pdf', ({ query, res }) => {
    const datos = nominaSvc.getCostoLaboralPeriodo(query.get('periodo') || '');
    const empCfg = getConfig()?.empresa || {};
    return sendPdf(res, renderDocument(specCostoLaboral(datos, empCfg), empCfg), `CostoLaboral_${datos.periodo || ''}.pdf`);
  })
  .get('/api/nomina/costo-laboral/csv', ({ query, res }) => sendCsv(res, costoLaboralCsv(nominaSvc.getCostoLaboralPeriodo(query.get('periodo') || '')), 'costo-laboral.csv'))
  .get('/api/print/ausentismo/pdf', ({ query, res }) => {
    const datos = nominaSvc.getAusentismoPeriodo(query.get('periodo') || '');
    const empCfg = getConfig()?.empresa || {};
    return sendPdf(res, renderDocument(specAusentismo(datos, empCfg), empCfg), `Ausentismo_${datos.periodo || ''}.pdf`);
  })
  .get('/api/nomina/ausentismo/csv', ({ query, res }) => sendCsv(res, ausentismoCsv(nominaSvc.getAusentismoPeriodo(query.get('periodo') || '')), 'ausentismo.csv'))
  .get('/api/print/control-horario/pdf', ({ query, res }) => {
    const datos = nominaSvc.getControlHorarioPeriodo({
      periodo: query.get('periodo') || '',
      desde: query.get('desde') || undefined,
      hasta: query.get('hasta') || undefined,
      empleado_id: query.get('empleado_id') ? Number(query.get('empleado_id')) : null,
    });
    const empCfg = getConfig()?.empresa || {};
    return sendPdf(res, renderDocument(specControlHorario(datos, empCfg), empCfg), 'ControlHorario.pdf');
  })
  .get('/api/nomina/control-horario/csv', ({ query, res }) => sendCsv(res, controlHorarioCsv(nominaSvc.getControlHorarioPeriodo({
    periodo: query.get('periodo') || '',
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    empleado_id: query.get('empleado_id') ? Number(query.get('empleado_id')) : null,
  })), 'control-horario.csv'))
  .put('/api/nomina/parametros', ({ body }) => nominaSvc.updateParametrosPrevisionales(body))

  .get('/api/nomina/conceptos', ({ query }) => nominaSvc.listConceptos({ soloActivos: query.get('activos') === '1' }))
  .post('/api/nomina/conceptos', ({ body, user }) => ({ id: nominaSvc.createConcepto(body, user) }))
  .put('/api/nomina/conceptos/:id', ({ params, body, user }) => { orNotFound(nominaSvc.updateConcepto(Number(params.id), body, user), 'Concepto no encontrado'); return { ok: true }; })
  .del('/api/nomina/conceptos/:id', ({ params }) => { orNotFound(nominaSvc.deleteConcepto(Number(params.id)), 'Concepto no encontrado'); return { ok: true }; })

  .get('/api/nomina/lsd/conceptos.txt', ({ res }) => { sendTxtAttachment(res, lsdSvc.exportarConceptosLsdTxt(), 'ARCA_LSD_Conceptos.txt'); })

  .get('/api/nomina/convenios', () => cctSvc.listConvenios())
  .post('/api/nomina/convenios', ({ body, user }) => ({ id: cctSvc.createConvenio(body, user)?.id }))
  .get('/api/nomina/convenios/:id', ({ params }) => orNotFound(cctSvc.getConvenio(Number(params.id)), 'Convenio no encontrado'))
  .put('/api/nomina/convenios/:id', ({ params, body, user }) => { orNotFound(cctSvc.updateConvenio(Number(params.id), body, user), 'Convenio no encontrado'); return { ok: true }; })
  .del('/api/nomina/convenios/:id', ({ params }) => { orNotFound(cctSvc.deleteConvenio(Number(params.id)), 'Convenio no encontrado'); return { ok: true }; })
  .post('/api/nomina/convenios/:id/categorias', ({ params, body, user }) => ({ id: cctSvc.createCategoria({ ...(body || {}), convenio_id: Number(params.id) }, user)?.id }))
  .put('/api/nomina/categorias/:id', ({ params, body, user }) => { orNotFound(cctSvc.updateCategoria(Number(params.id), body, user), 'Categoría no encontrada'); return { ok: true }; })
  .del('/api/nomina/categorias/:id', ({ params }) => { orNotFound(cctSvc.deleteCategoria(Number(params.id)), 'Categoría no encontrada'); return { ok: true }; })
  .get('/api/nomina/cct/escala', ({ query }) => cctSvc.resolverEscalaCct({
    categoria_id: query.get('categoria_id') ? Number(query.get('categoria_id')) : null,
    convenio_id: query.get('convenio_id') ? Number(query.get('convenio_id')) : null,
    periodo: query.get('periodo') || '',
  }))

  .get('/api/nomina/empleados', ({ query }) => nominaSvc.listEmpleados({ soloActivos: query.get('activos') === '1', search: query.get('search') || '' }))
  .post('/api/nomina/empleados', ({ body, user }) => ({ id: nominaSvc.createEmpleado(body, user) }))
  .get('/api/nomina/empleados/:id', ({ params }) => orNotFound(nominaSvc.getEmpleadoDetalle(Number(params.id)), 'Empleado no encontrado'))
  .put('/api/nomina/empleados/:id', ({ params, body, user }) => { orNotFound(nominaSvc.updateEmpleado(Number(params.id), body, user), 'Empleado no encontrado'); return { ok: true }; })
  .del('/api/nomina/empleados/:id', ({ params }) => { orNotFound(nominaSvc.deleteEmpleado(Number(params.id)), 'Empleado no encontrado'); return { ok: true }; })
  .post('/api/nomina/empleados/:id/baja', ({ params, body, user }) => orNotFound(nominaSvc.darDeBajaEmpleado(Number(params.id), body || {}, user), 'Empleado no encontrado'), { status: 200 })
  .post('/api/nomina/empleados/:id/reactivar', ({ params, user }) => orNotFound(nominaSvc.reactivarEmpleado(Number(params.id), user), 'Empleado no encontrado'), { status: 200 })
  .get('/api/nomina/empleados/:id/comunicaciones', ({ params }) => orNotFound(nominaSvc.listComunicacionesEmpleado(Number(params.id)), 'Empleado no encontrado'))
  .post('/api/nomina/empleados/:id/comunicaciones', ({ params, body, user }) => orNotFound(nominaSvc.createComunicacionEmpleado(Number(params.id), body || {}, user), 'Empleado no encontrado'), { status: 201 })
  .put('/api/nomina/empleados/:id/comunicaciones/:comId', ({ params, body, user }) => orNotFound(nominaSvc.updateComunicacionEmpleado(Number(params.id), Number(params.comId), body || {}, user), 'Comunicación no encontrada'))
  .del('/api/nomina/empleados/:id/comunicaciones/:comId', ({ params }) => { orNotFound(nominaSvc.deleteComunicacionEmpleado(Number(params.id), Number(params.comId)) ? true : null, 'Comunicación no encontrada'); return { ok: true }; })
  .post('/api/nomina/empleados/:id/checklist-egreso', ({ params, body, user }) => orNotFound(nominaSvc.completarChecklistEgreso(Number(params.id), body || {}, user), 'Empleado no encontrado'), { status: 200 })
  .get('/api/nomina/empleados/:id/fichajes', ({ params, query }) => orNotFound(nominaSvc.listFichajesEmpleado(Number(params.id), { desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined }), 'Empleado no encontrado'))
  .post('/api/nomina/empleados/:id/fichajes', ({ params, body, user }) => orNotFound(nominaSvc.ficharEmpleado(Number(params.id), { ...(body || {}), origen: 'admin' }, user), 'Empleado no encontrado'), { status: 201 })

  .post('/api/nomina/licencias/:id/estado', ({ params, body, user }) => {
    orNotFound(nominaSvc.cambiarEstadoLicencia(Number(params.id), body.estado, user), 'Licencia no encontrada');
    return { ok: true };
  }, { status: 200 })
  .put('/api/nomina/licencias/:id', ({ params, body, user }) => { orNotFound(nominaSvc.updateLicencia(Number(params.id), body, user), 'Licencia no encontrada'); return { ok: true }; })
  .del('/api/nomina/licencias/:id', ({ params }) => { orNotFound(nominaSvc.deleteLicencia(Number(params.id)), 'Licencia no encontrada'); return { ok: true }; })
  .get('/api/nomina/art/polizas', () => nominaSvc.listPolizasArt())
  .post('/api/nomina/art/polizas', ({ body, user }) => ({ id: nominaSvc.createPolizaArt(body || {}, user)?.id }), { status: 200 })
  .put('/api/nomina/art/polizas/:id', ({ params, body, user }) => { orNotFound(nominaSvc.updatePolizaArt(Number(params.id), body || {}, user), 'Póliza ART no encontrada'); return { ok: true }; })
  .del('/api/nomina/art/polizas/:id', ({ params }) => { orNotFound(nominaSvc.deletePolizaArt(Number(params.id)), 'Póliza ART no encontrada'); return { ok: true }; })
  .get('/api/nomina/art/siniestros', () => nominaSvc.listSiniestrosArt())
  .post('/api/nomina/art/siniestros', ({ body, user }) => ({ id: nominaSvc.createSiniestroArt(body || {}, user)?.id }), { status: 200 })
  .put('/api/nomina/art/siniestros/:id', ({ params, body, user }) => { orNotFound(nominaSvc.updateSiniestroArt(Number(params.id), body || {}, user), 'Siniestro no encontrado'); return { ok: true }; })
  .del('/api/nomina/art/siniestros/:id', ({ params }) => { orNotFound(nominaSvc.deleteSiniestroArt(Number(params.id)), 'Siniestro no encontrado'); return { ok: true }; })

  .get('/api/nomina/licencias', ({ query }) => nominaSvc.listLicencias({
    empleado_id: query.get('empleado_id') ? Number(query.get('empleado_id')) : undefined,
    periodo: query.get('periodo') || undefined,
    tipo: query.get('tipo') || undefined,
    estado: query.get('estado') || undefined,
  }))
  .post('/api/nomina/licencias', ({ body, user }) => ({ id: nominaSvc.createLicencia(body, user) }))
  .get('/api/nomina/calendario-ausencias', ({ query }) => nominaSvc.getCalendarioAusencias({ mes: query.get('mes') || undefined }))

  .post('/api/nomina/contratos/:id/estado', ({ params, body, user }) => nominaSvc.cambiarEstadoContrato(Number(params.id), body.estado, user), { status: 200 })
  .get('/api/nomina/contratos', ({ query }) => nominaSvc.listContratos({
    empleado_id: query.get('empleado_id') ? Number(query.get('empleado_id')) : undefined,
    estado: query.get('estado') || undefined,
  }))
  .post('/api/nomina/contratos', ({ body, user }) => nominaSvc.createContrato(body, user))

  .get('/api/nomina/feriados', ({ query }) => nominaSvc.listFeriados({
    anio: query.get('anio') ? Number(query.get('anio')) : undefined,
    soloActivos: query.get('activos') === '1',
  }))
  .post('/api/nomina/feriados', ({ body, user }) => nominaSvc.createFeriado(body, user))
  .del('/api/nomina/feriados/:id', ({ params }) => { orNotFound(nominaSvc.deleteFeriado(Number(params.id)), 'Feriado no encontrado'); return { ok: true }; })

  .post('/api/nomina/asignaciones-licencia/generar-vacaciones', ({ body, user }) =>
    nominaSvc.generarAsignacionesVacacionesAnuales(body?.anio || new Date().getFullYear(), user), { status: 200 })
  .get('/api/nomina/asignaciones-licencia', ({ query }) => nominaSvc.listAsignacionesLicencia({
    empleado_id: query.get('empleado_id') ? Number(query.get('empleado_id')) : undefined,
    anio: query.get('anio') ? Number(query.get('anio')) : undefined,
  }))
  .post('/api/nomina/asignaciones-licencia', ({ body, user }) => nominaSvc.saveAsignacionLicencia(body, user))

  .get('/api/nomina/entradas-trabajo', ({ query }) => nominaSvc.listEntradasTrabajo({
    empleado_id: query.get('empleado_id') ? Number(query.get('empleado_id')) : undefined,
    periodo: query.get('periodo') || undefined,
    estado: query.get('estado') || undefined,
  }))
  .post('/api/nomina/entradas-trabajo', ({ body, user }) => nominaSvc.createEntradaTrabajo(body, user))
  .del('/api/nomina/entradas-trabajo/:id', ({ params }) => { orNotFound(nominaSvc.deleteEntradaTrabajo(Number(params.id)), 'Entrada de trabajo no encontrada'); return { ok: true }; })

  .post('/api/nomina/recibos/:id/novedades', async ({ params, body, user }) => {
    await nominaSvc.addReciboNovedad(Number(params.id), body, user);
    return { ok: true };
  })
  .put('/api/nomina/recibos/:id', ({ params, body, user }) => { orNotFound(nominaSvc.updateRecibo(Number(params.id), body, user), 'Recibo no encontrado'); return { ok: true }; })
  .put('/api/nomina/recibo-lineas/:id', ({ params, body, user }) => { orNotFound(nominaSvc.updateReciboLinea(Number(params.id), body, user), 'Línea no encontrada'); return { ok: true }; })
  .del('/api/nomina/recibo-lineas/:id', ({ params, user }) => { orNotFound(nominaSvc.deleteReciboLinea(Number(params.id), user), 'Línea no encontrada'); return { ok: true }; })

  .get('/api/nomina/lsd/consolidado', ({ res, query }) => {
    try {
      const txt = lsdSvc.exportarPeriodoLsdConsolidadoTxt({ periodo: query.get('periodo') || '' });
      sendTxtAttachment(res, txt, `ARCA_LSD_Consolidado_${(query.get('periodo') || '').replace(/[^0-9]/g, '')}.txt`);
    } catch (e) {
      if (!e.status) e.status = 400;
      throw e;
    }
  })
  .get('/api/nomina/archivo-bancario', ({ res, query }) => {
    const params = {
      liquidacion_id: query.get('liquidacion_id') ? Number(query.get('liquidacion_id')) : null,
      periodo: query.get('periodo') || null,
    };
    try {
      const resultado = lsdSvc.exportarArchivoBancario(params);
      if (query.get('formato') === 'json') {
        return {
          incluidos_count: resultado.incluidos_count,
          excluidos: resultado.excluidos,
          suma_incluida: resultado.suma_incluida,
          suma_excluidos: resultado.suma_excluidos,
          suma_total_recibos: resultado.suma_total_recibos,
          cuadra: resultado.cuadra,
        };
      }
      const sufijo = params.liquidacion_id ? `L${params.liquidacion_id}` : (params.periodo || '').replace(/[^0-9-]/g, '');
      sendCsv(res, resultado.csv, `archivo_bancario_${sufijo}.csv`);
      return undefined;
    } catch (e) {
      if (!e.status) e.status = 400;
      throw e;
    }
  })
  .get('/api/nomina/f931/export', ({ res, query }) => {
    const params = {
      liquidacion_id: query.get('liquidacion_id') ? Number(query.get('liquidacion_id')) : null,
      periodo: query.get('periodo') || null,
    };
    try {
      const consolidado = lsdSvc.consolidarPapelTrabajoF931(params);
      if (query.get('formato') === 'pdf') {
        const emp = getConfig()?.empresa || {};
        const spec = specPapelTrabajoF931(consolidado, emp);
        sendPdf(res, renderDocument(spec, emp), `Papel_Trabajo_F931_${(consolidado.periodo || '').replace(/[^0-9-]/g, '')}.pdf`);
        return undefined;
      }
      sendCsv(res, lsdSvc.exportarF931Csv(consolidado), `Papel_Trabajo_F931_${(consolidado.periodo || '').replace(/[^0-9-]/g, '')}.csv`);
      return undefined;
    } catch (e) {
      if (!e.status) e.status = 400;
      throw e;
    }
  })
  .get('/api/nomina/liquidaciones/:id/lsd.txt', ({ res, params }) => {
    sendTxtAttachment(res, lsdSvc.exportarLiquidacionLsdTxt(Number(params.id)), `ARCA_LSD_Liq_${params.id}.txt`);
  })
  .get('/api/nomina/liquidaciones/:id/f931', ({ params }) => {
    try { return lsdSvc.getPapelTrabajoF931(Number(params.id)); }
    catch (e) { e.status = 404; throw e; }
  })
  .get('/api/print/liquidacion/:id/pdf', nominaPdfHandler)
  .get('/api/print/recibo/:id/pdf', recibosPdfHandler)
  .post('/api/nomina/liquidaciones/:id/confirmar', ({ params, user }) => { orNotFound(nominaSvc.confirmarLiquidacion(Number(params.id), user), 'Liquidación no encontrada'); return { ok: true }; }, { status: 200 })
  .get('/api/nomina/anticipos', ({ query }) => nominaSvc.listAnticipos({ empleado_id: query.get('empleado_id') || undefined, estado: query.get('estado') || undefined }))
  .post('/api/nomina/anticipos', ({ body, user }) => ({ id: nominaSvc.createAnticipo(body || {}, user).id }), { status: 201 })
  .put('/api/nomina/anticipos/:id', ({ params, body, user }) => orNotFound(nominaSvc.updateAnticipo(Number(params.id), body || {}, user), 'Anticipo no encontrado'))
  .del('/api/nomina/anticipos/:id', ({ params }) => { orNotFound(nominaSvc.deleteAnticipo(Number(params.id)) ? true : null, 'Anticipo no encontrado'); return { ok: true }; })
  .post('/api/nomina/recibos/:id/solicitar-firma', ({ params, user }) => nominaSvc.solicitarFirmaRecibo(Number(params.id), user), { status: 200 })
  .post('/api/nomina/liquidaciones/:id/anular', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'anular la liquidación de sueldos' })) return;
    orNotFound(nominaSvc.anularLiquidacion(Number(params.id), user), 'Liquidación no encontrada'); return { ok: true };
  }, { status: 200 })
  .get('/api/nomina/liquidaciones/:id', ({ params }) => orNotFound(nominaSvc.getLiquidacionById(Number(params.id)), 'Liquidación no encontrada'))
  .del('/api/nomina/liquidaciones/:id', ({ params }) => { orNotFound(nominaSvc.deleteLiquidacion(Number(params.id)), 'Liquidación no encontrada'); return { ok: true }; })
  .get('/api/nomina/liquidaciones', () => nominaSvc.listLiquidaciones())
  .post('/api/nomina/liquidaciones', ({ body, user }) => ({ id: nominaSvc.createLiquidacion(body, user) }))
  // Reclutamiento (§3): vacantes y postulantes (ACL /api/rrhh en el manifiesto rrhh).
  .get('/api/rrhh/vacantes', ({ query }) => defaultReclutamientoService.listVacantes({ estado: query.get('estado') || undefined }))
  .post('/api/rrhh/vacantes', ({ body, user }) => ({ id: defaultReclutamientoService.createVacante(body || {}, user).id }), { status: 201 })
  .get('/api/rrhh/vacantes/:id', ({ params }) => orNotFound(defaultReclutamientoService.getVacante(Number(params.id)), 'Vacante no encontrada'))
  .put('/api/rrhh/vacantes/:id', ({ params, body, user }) => orNotFound(defaultReclutamientoService.updateVacante(Number(params.id), body || {}, user), 'Vacante no encontrada'))
  .del('/api/rrhh/vacantes/:id', ({ params }) => { orNotFound(defaultReclutamientoService.deleteVacante(Number(params.id)) ? true : null, 'Vacante no encontrada'); return { ok: true }; })
  .get('/api/rrhh/postulantes', ({ query }) => defaultReclutamientoService.listPostulantes({ vacante_id: query.get('vacante_id') || undefined, etapa: query.get('etapa') || undefined }))
  .post('/api/rrhh/postulantes', ({ body, user }) => ({ id: defaultReclutamientoService.createPostulante(body || {}, user).id }), { status: 201 })
  .get('/api/rrhh/postulantes/:id', ({ params }) => orNotFound(defaultReclutamientoService.getPostulante(Number(params.id)), 'Postulante no encontrado'))
  .put('/api/rrhh/postulantes/:id', ({ params, body, user }) => orNotFound(defaultReclutamientoService.updatePostulante(Number(params.id), body || {}, user), 'Postulante no encontrado'))
  .post('/api/rrhh/postulantes/:id/etapa', ({ params, body, user }) => orNotFound(defaultReclutamientoService.cambiarEtapa(Number(params.id), body?.etapa || '', user), 'Postulante no encontrado'), { status: 200 })
  .post('/api/rrhh/postulantes/:id/convertir-empleado', ({ params, body, user }) => orNotFound(defaultReclutamientoService.convertirAEmpleado(Number(params.id), body || {}, user), 'Postulante no encontrado'), { status: 200 })
  .del('/api/rrhh/postulantes/:id', ({ params }) => { orNotFound(defaultReclutamientoService.deletePostulante(Number(params.id)) ? true : null, 'Postulante no encontrado'); return { ok: true }; });

export const handleNominaRoutes = router.handler();
