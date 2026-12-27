import * as tesSvc from '../services/tesoreriaService.js';
import * as asientoSvc from '../../contabilidad/services/asientoService.js';
import * as chequeSvc from '../services/chequeService.js';
import * as contAvSvc from '../../contabilidad/services/contabilidadAvanzadaService.js';
import { MONEDAS_AR } from '../../afip/services/fiscalRules.js';
import { db } from '../../../db.js';
import { listPlanCuentasTemplates, applyPlanCuentasTemplate } from '../../contabilidad/services/planCuentasTemplates.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { handlePdfPrint, createRouter, orNotFound, parsePaginationParams, sendPdf, sendCsv } from '../../../routes/http.js';
import { specMargenConsolidado, specConciliacionBancaria, margenConsolidadoCsv, conciliacionCsv } from '../print/reportesAnaliticosDeclarativo.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specCobro, specPago, detalleDesdeSnapshot } from '../print/cobroPagoDeclarativo.js';
import { specBalance, specLibroMayor, specEstadoResultados } from '../../contabilidad/print/reportesDeclarativo.js';
import { specCuentaCorriente } from '../print/cuentaCorrienteDeclarativo.js';
import { getMargenConsolidado } from '../services/margenConsolidadoService.js';
import { defaultConciliacionBancariaService } from '../services/conciliacionBancariaService.js';
import { defaultPrestamoService } from '../services/prestamoService.js';
import * as indSvc from '../services/indicadoresService.js';
import * as cobranzaSvc from '../services/cobranzaService.js';
import { defaultIndicesService } from '../services/indicesService.js';
import { specCarpetaCredito } from '../print/carpetaCreditoDeclarativo.js';

function rangoDesdeQuery(query) {
  const periodo = query.get('periodo') || '';
  if (/^\d{4}-\d{2}$/.test(periodo)) {
    const desde = `${periodo}-01`;
    const hasta = new Date(Date.UTC(Number(periodo.slice(0, 4)), Number(periodo.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return { desde, hasta };
  }
  return { desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined };
}

const router = createRouter()
  .get('/api/print/balance/pdf', ({ query, res }) => {
    const { desde, hasta } = rangoDesdeQuery(query);
    const empCfg = getEmpresaConfig();
    const items = asientoSvc.getBalanceSumasYSaldos({ desde, hasta });
    return sendPdf(res, renderDocument(specBalance({ items, filtros: { desde, hasta } }, empCfg), empCfg), 'BalanceSumasYSaldos.pdf');
  })
  .get('/api/print/estado-resultados/pdf', ({ query, res }) => {
    const { desde, hasta } = rangoDesdeQuery(query);
    const empCfg = getEmpresaConfig();
    const er = asientoSvc.getEstadoResultados({ desde, hasta });
    return sendPdf(res, renderDocument(specEstadoResultados({ ...er, filtros: { desde, hasta } }, empCfg), empCfg), 'EstadoDeResultados.pdf');
  })
  .get('/api/print/libro-mayor/:cuentaId/pdf', ({ params, query, res }) => {
    const { desde, hasta } = rangoDesdeQuery(query);
    const detalle = orNotFound(asientoSvc.getLibroMayor({ plan_cuenta_id: Number(params.cuentaId), desde, hasta }), 'Cuenta no encontrada');
    const empCfg = getEmpresaConfig();
    return sendPdf(res, renderDocument(specLibroMayor({ ...detalle, filtros: { desde, hasta } }, empCfg), empCfg), `LibroMayor_${detalle.cuenta?.codigo || params.cuentaId}.pdf`);
  })
  .get('/api/tesoreria/cuentas/:id/conciliacion', ({ params }) => {
    const cuentaId = Number(params.id);
    const { resumen, lineas } = defaultConciliacionBancariaService.listConciliacion(cuentaId);
    return { cuenta_id: cuentaId, resumen, lineas, sugerencias: defaultConciliacionBancariaService.sugerirMatches(cuentaId) };
  })
  .post('/api/tesoreria/cuentas/:id/conciliacion/importar', ({ params, body }) => defaultConciliacionBancariaService.importarDesdeCsv(
    Number(params.id), body?.csv ?? body?.contenido ?? '', body?.mapping || {},
  ), { status: 200 })
  .post('/api/tesoreria/conciliacion/:lineaId/conciliar', ({ params, body }) => {
    defaultConciliacionBancariaService.conciliarLinea(Number(params.lineaId), body || {});
    return { ok: true };
  }, { status: 200 })
  .post('/api/tesoreria/conciliacion/:lineaId/ignorar', ({ params }) => {
    defaultConciliacionBancariaService.ignorarLinea(Number(params.lineaId));
    return { ok: true };
  }, { status: 200 })
  .post('/api/tesoreria/conciliacion/:lineaId/desconciliar', ({ params }) => {
    defaultConciliacionBancariaService.desconciliarLinea(Number(params.lineaId));
    return { ok: true };
  }, { status: 200 })
  .get('/api/reportes/margen-consolidado', ({ query }) => getMargenConsolidado({
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    agrupar: query.get('agrupar') || 'producto',
  }))
  .get('/api/print/margen-consolidado/pdf', ({ query, res }) => {
    const datos = getMargenConsolidado({
      desde: query.get('desde') || undefined,
      hasta: query.get('hasta') || undefined,
      agrupar: query.get('agrupar') || 'producto',
    });
    const empCfg = getEmpresaConfig();
    return sendPdf(res, renderDocument(specMargenConsolidado(datos, empCfg), empCfg), 'MargenConsolidado.pdf');
  })
  .get('/api/reportes/margen-consolidado/csv', ({ query, res }) => {
    const datos = getMargenConsolidado({
      desde: query.get('desde') || undefined,
      hasta: query.get('hasta') || undefined,
      agrupar: query.get('agrupar') || 'producto',
    });
    return sendCsv(res, margenConsolidadoCsv(datos), 'margen-consolidado.csv');
  })
  .get('/api/print/conciliacion/:cuentaId/pdf', ({ params, res }) => {
    const datos = defaultConciliacionBancariaService.listConciliacion(Number(params.cuentaId));
    const empCfg = getEmpresaConfig();
    return sendPdf(res, renderDocument(specConciliacionBancaria(datos, empCfg), empCfg), `Conciliacion_${params.cuentaId}.pdf`);
  })
  .get('/api/reportes/conciliacion/:cuentaId/csv', ({ params, res }) => {
    const datos = defaultConciliacionBancariaService.listConciliacion(Number(params.cuentaId));
    return sendCsv(res, conciliacionCsv(datos), `conciliacion-${params.cuentaId}.csv`);
  })
  .get('/api/print/cuenta-corriente/:contactoId/pdf', async ({ params, res }) => {
    const cuentaCorriente = orNotFound(await tesSvc.getCuentaCorriente(Number(params.contactoId)), 'Contacto no encontrado');
    const empCfg = getEmpresaConfig();
    const spec = specCuentaCorriente(cuentaCorriente, empCfg);
    return sendPdf(res, renderDocument(spec, empCfg), `CuentaCorriente_${String(cuentaCorriente.contacto.nombre || params.contactoId).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`);
  })
  .get('/api/print/cobro/:id/pdf', ({ params, res }) => {
    const id = Number(params.id);
    let fresco = tesSvc.getCobroById(id);
    if (!fresco?.cobro) return orNotFound(null, 'Cobro no encontrado');
    if (fresco.cobro.estado === 'Confirmado' && !fresco.cobro.snapshot_json) {
      tesSvc.congelarSnapshotCobro(id);
      fresco = tesSvc.getCobroById(id);
    }
    const snap = detalleDesdeSnapshot(fresco.cobro.snapshot_json, fresco.cobro.estado);
    const empCfg = getEmpresaConfig();
    const spec = specCobro(snap ? { ...snap, estadoActual: fresco.cobro.estado } : { ...fresco, estadoActual: fresco.cobro.estado }, empCfg);
    return sendPdf(res, renderDocument(spec, empCfg), `Cobro_${fresco.cobro.numero || id}.pdf`);
  })
  .get('/api/print/pago/:id/pdf', ({ params, res }) => {
    const id = Number(params.id);
    let fresco = tesSvc.getPagoById(id);
    if (!fresco?.pago) return orNotFound(null, 'Pago no encontrado');
    if (fresco.pago.estado === 'Confirmado' && !fresco.pago.snapshot_json) {
      tesSvc.congelarSnapshotPago(id);
      fresco = tesSvc.getPagoById(id);
    }
    const snap = detalleDesdeSnapshot(fresco.pago.snapshot_json, fresco.pago.estado);
    const empCfg = getEmpresaConfig();
    const spec = specPago(snap ? { ...snap, estadoActual: fresco.pago.estado } : { ...fresco, estadoActual: fresco.pago.estado }, empCfg);
    return sendPdf(res, renderDocument(spec, empCfg), `Pago_${fresco.pago.numero || id}.pdf`);
  })

  // --- CUENTAS ---
  .get('/api/tesoreria/cuentas', () => tesSvc.listCuentas())
  .get('/api/tesoreria/cuentas/:id/mayor', ({ params, query }) => orNotFound(
    tesSvc.listMayorCuentaTesoreria(Number(params.id), {
      desde: query.get('desde') || undefined,
      hasta: query.get('hasta') || undefined,
    }),
    'Cuenta no encontrada',
  ))
  .post('/api/tesoreria/cuentas', ({ body }) => ({ id: tesSvc.createCuenta(body) }))
  .post('/api/tesoreria/cuentas/:id/ajuste', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'ajustar saldo de cuenta' })) return;
    return tesSvc.ajustarSaldoCuenta(Number(params.id), body);
  })
  .put('/api/tesoreria/cuentas/:id', ({ params, body }) => { orNotFound(tesSvc.updateCuenta(Number(params.id), body), 'Cuenta no encontrada'); return { ok: true }; })
  .del('/api/tesoreria/cuentas/:id', ({ params }) => { tesSvc.deleteCuenta(Number(params.id)); return { ok: true }; })

  // --- PAGOS ---
  .post('/api/tesoreria/pagos/:id/confirmar', ({ params, body, user }) => {
    orNotFound(tesSvc.confirmarPago(Number(params.id), body || {}, user), 'Pago no encontrado');
    return { ok: true };
  }, { status: 200 })
  .post('/api/tesoreria/pagos/:id/archivar', ({ params, body, user }) => {
    orNotFound(tesSvc.archivarPago(Number(params.id), body?.archivado !== false, user), 'Pago no encontrado');
    return { ok: true };
  }, { status: 200 })
  .post('/api/tesoreria/pagos/:id/anular', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'anular el pago' })) return;
    orNotFound(tesSvc.anularPago(Number(params.id), user), 'Pago no encontrado');
    return { ok: true };
  }, { status: 200 })
  .get('/api/tesoreria/pagos/:id', ({ params }) => orNotFound(tesSvc.getPagoById(Number(params.id)), 'Pago no encontrado'))
  .del('/api/tesoreria/pagos/:id', ({ params }) => { tesSvc.deletePago(Number(params.id)); return { ok: true }; })
  .get('/api/tesoreria/pagos', ({ query }) => tesSvc.listPagos({ cuenta_id: query.get('cuenta_id') || undefined, contacto_id: query.get('contacto_id') || undefined, proveedor_id: query.get('proveedor_id') || query.get('contacto_id') || undefined }))
  .post('/api/tesoreria/pagos', ({ body, user }) => ({ id: tesSvc.createPago(body, user) }))

  // --- COBROS ---
  .post('/api/tesoreria/cobros/:id/confirmar', ({ params, body, user }) => {
    orNotFound(tesSvc.confirmarCobro(Number(params.id), body || {}, user), 'Cobro no encontrado');
    return { ok: true };
  }, { status: 200 })
  .post('/api/tesoreria/cobros/:id/archivar', ({ params, body, user }) => {
    orNotFound(tesSvc.archivarCobro(Number(params.id), body?.archivado !== false, user), 'Cobro no encontrado');
    return { ok: true };
  }, { status: 200 })
  .post('/api/tesoreria/cobros/:id/anular', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'anular el cobro' })) return;
    orNotFound(tesSvc.anularCobro(Number(params.id), user), 'Cobro no encontrado');
    return { ok: true };
  }, { status: 200 })
  .get('/api/tesoreria/cobros/:id', ({ params }) => orNotFound(tesSvc.getCobroById(Number(params.id)), 'Cobro no encontrado'))
  .del('/api/tesoreria/cobros/:id', ({ params }) => { tesSvc.deleteCobro(Number(params.id)); return { ok: true }; })
  .get('/api/tesoreria/cobros', ({ query }) => tesSvc.listCobros({ cuenta_id: query.get('cuenta_id') || undefined, contacto_id: query.get('contacto_id') || undefined, cliente_id: query.get('cliente_id') || query.get('contacto_id') || undefined }))
  .post('/api/tesoreria/cobros', ({ body, user }) => ({ id: tesSvc.createCobro(body, user) }))

  // --- FLUJOS Y PROYECCIONES ---
  .get('/api/tesoreria/flujo-caja', ({ query }) => tesSvc.getFlujoCaja({
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    cuenta_id: query.get('cuenta_id') || undefined,
    granularidad: query.get('granularidad') || 'semana',
  }))
  .get('/api/tesoreria/flujo-matriz', ({ query }) => tesSvc.getFlujoMatriz({
    granularidad: query.get('granularidad') || 'semana',
    hist_periodos: query.get('hist') ? Number(query.get('hist')) : 4,
    proy_periodos: query.get('proy') ? Number(query.get('proy')) : 6,
    cuenta_id: query.get('cuenta_id') || undefined,
  }))
  .get('/api/tesoreria/flujo-operativo', () => tesSvc.getFlujoOperativo())
  .get('/api/tesoreria/indicadores', ({ query }) => indSvc.getIndicadores({
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))
  .get('/api/tesoreria/flujo-proyectado', ({ query }) => tesSvc.getFlujoProyectado({
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    dias: query.get('dias') ? Number(query.get('dias')) : undefined,
    meses: query.get('meses') ? Number(query.get('meses')) : undefined,
    cuenta_id: query.get('cuenta_id') || undefined,
    granularidad: query.get('granularidad') || 'semana',
  }))
  .get('/api/tesoreria/proyecciones', () => tesSvc.listProyecciones())
  .post('/api/tesoreria/proyecciones', ({ body }) => ({ id: tesSvc.createProyeccion(body) }))
  .get('/api/tesoreria/proyecciones/plantillas', () => tesSvc.listPlantillasProyeccion())
  .post('/api/tesoreria/proyecciones/plantilla', ({ body }) => ({ id: tesSvc.crearProyeccionDesdePlantilla(body?.plantilla_id, body || {}) }))
  .put('/api/tesoreria/proyecciones/:id', ({ params, body }) => { orNotFound(tesSvc.updateProyeccion(Number(params.id), body), 'Proyección no encontrada'); return { ok: true }; })
  .del('/api/tesoreria/proyecciones/:id', ({ params }) => { tesSvc.deleteProyeccion(Number(params.id)); return { ok: true }; })

  // --- CONTABILIDAD / ASIENTOS / PLAN CUENTAS / DIARIOS ---
  .post('/api/tesoreria/asientos/:id/revertir', ({ params, body }) => ({ id: asientoSvc.revertirAsiento(Number(params.id), body || {}) }))
  .post('/api/tesoreria/asientos/:id/confirmar', async ({ params, user }) => orNotFound(
    await asientoSvc.confirmarAsiento(Number(params.id), user),
    'Asiento no encontrado',
  ), { status: 200 })
  .get('/api/tesoreria/asientos/:id', ({ params }) => orNotFound(asientoSvc.getAsientoById(Number(params.id)), 'Asiento no encontrado'))
  .get('/api/tesoreria/asientos', ({ query }) => asientoSvc.listAsientos({
    diario_id: query.get('diario_id') || undefined,
    estado: query.get('estado') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    pagination: parsePaginationParams(query),
  }))
  .post('/api/tesoreria/asientos', ({ body }) => ({ id: asientoSvc.createAsiento(body) }))
  .get('/api/tesoreria/cadena-hash', () => asientoSvc.verificarCadenaHash({ usarCache: false }))
  .get('/api/tesoreria/revaluo-me/preview', ({ query }) => contAvSvc.previewRevaluoMe({
    fecha: query.get('fecha') || undefined,
    moneda: query.get('moneda') || undefined,
  }))
  .post('/api/tesoreria/revaluo-me', ({ body }) => contAvSvc.ejecutarRevaluoMe(body || {}), { status: 201 })
  .get('/api/tesoreria/invariantes-contables', ({ query }) => asientoSvc.verificarInvariantesContables({
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))
  .get('/api/tesoreria/diario-legible', ({ query, res }) => {
    const texto = asientoSvc.generarDiarioLegible({
      desde: query.get('desde') || undefined,
      hasta: query.get('hasta') || undefined,
    });
    const nombre = `diario-${query.get('desde') || 'inicio'}-a-${query.get('hasta') || 'hoy'}.txt`;
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nombre}"`,
    });
    res.end(texto);
  })
  .get('/api/tesoreria/asientos-recurrentes', () => asientoSvc.listarRecurrentes())
  .post('/api/tesoreria/asientos-recurrentes', ({ body, user }) => asientoSvc.crearRecurrente(body || {}, user), { status: 201 })
  .post('/api/tesoreria/asientos-recurrentes/generar', () => asientoSvc.generarAsientosRecurrentes())
  .put('/api/tesoreria/asientos-recurrentes/:id', ({ params, body, user }) => orNotFound(asientoSvc.actualizarRecurrente(Number(params.id), body || {}, user), 'Plantilla recurrente no encontrada'))
  .del('/api/tesoreria/asientos-recurrentes/:id', ({ params, user }) => ({ ok: orNotFound(asientoSvc.eliminarRecurrente(Number(params.id), user) ? true : null, 'Plantilla recurrente no encontrada') }))
  .get('/api/tesoreria/balance', ({ query }) => asientoSvc.getBalanceSumasYSaldos({ desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined }))
  .get('/api/tesoreria/libro-mayor', ({ query }) => asientoSvc.getLibroMayor({
    plan_cuenta_id: query.get('plan_cuenta_id') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))
  .get('/api/tesoreria/estado-resultados', ({ query }) => asientoSvc.getEstadoResultados({ desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined }))
  .get('/api/tesoreria/mayor-dimension', ({ query }) => asientoSvc.getMayorPorDimension({
    dimension: query.get('dimension') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))
  .get('/api/tesoreria/presupuestos-cc', ({ query }) => contAvSvc.listarPresupuestos({ periodo: query.get('periodo') || undefined }))
  .post('/api/tesoreria/presupuestos-cc', ({ body, user }) => contAvSvc.crearPresupuesto(body || {}, user), { status: 201 })
  .get('/api/tesoreria/presupuestos-cc/comparar', ({ query }) => contAvSvc.compararPresupuesto({
    periodo: query.get('periodo') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))
  .get('/api/tesoreria/presupuestos-cc/alertas', ({ query }) => contAvSvc.detectarDesviosPresupuesto({
    periodo: query.get('periodo') || undefined,
  }))
  .del('/api/tesoreria/presupuestos-cc/:id', ({ params, user }) => ({ ok: orNotFound(contAvSvc.eliminarPresupuesto(Number(params.id), user) ? true : null, 'Presupuesto no encontrado') }))
  .get('/api/tesoreria/cobranza/cartera', () => cobranzaSvc.detectarCarteraVencida({}))
  .get('/api/tesoreria/cobranza/gestiones', ({ query }) => cobranzaSvc.listarGestionesCobranza({
    contacto_id: query.get('contacto_id') || undefined,
    limite: query.get('limit') ? Number(query.get('limit')) : undefined,
  }))
  .post('/api/tesoreria/cobranza/procesar', async () => cobranzaSvc.procesarRecordatoriosCobranza({}), { status: 200 })

  .get('/api/tesoreria/plan-cuentas/plantillas', () => listPlanCuentasTemplates())
  .post('/api/tesoreria/plan-cuentas/aplicar-plantilla', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'aplicar la plantilla de plan de cuentas' })) return;
    return applyPlanCuentasTemplate(db, body.plantilla_id);
  }, { status: 200 })
  .get('/api/tesoreria/plan-cuentas', () => asientoSvc.planCuentaRepo.findAll())
  .post('/api/tesoreria/plan-cuentas', ({ body }) => { asientoSvc.planCuentaRepo.validate(body); return { id: asientoSvc.planCuentaRepo.create(body) }; })
  .put('/api/tesoreria/plan-cuentas/:id', ({ params, body }) => {
    asientoSvc.planCuentaRepo.validate(body, { partial: true });
    orNotFound(asientoSvc.planCuentaRepo.update(Number(params.id), body), 'Cuenta contable no encontrada');
    return { ok: true };
  })
  .get('/api/tesoreria/diarios', () => asientoSvc.diarioRepo.findAll())
  .post('/api/tesoreria/diarios', ({ body }) => { asientoSvc.diarioRepo.validate(body); return { id: asientoSvc.diarioRepo.create(body) }; })
  .put('/api/tesoreria/diarios/:id', ({ params, body }) => {
    asientoSvc.diarioRepo.validate(body, { partial: true });
    orNotFound(asientoSvc.diarioRepo.update(Number(params.id), body), 'Diario contable no encontrado');
    return { ok: true };
  })

  .get('/api/dashboard', ({ query, user }) => tesSvc.getDashboardSummary({
    periodo: query.get('periodo') || 'mes',
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
    usuario_id: user?.id || null,
  }))
  .post('/api/tesoreria/transferencias', ({ body }) => ({ id: tesSvc.createTransferencia(body) }))

  // --- CHEQUES ---
  .get('/api/tesoreria/chequeras', ({ query }) => chequeSvc.listChequeras({
    cuenta_bancaria_id: query.get('cuenta_id') || undefined,
  }))
  .post('/api/tesoreria/chequeras', ({ body }) => ({ id: chequeSvc.createChequera(body || {}) }))
  .put('/api/tesoreria/chequeras/:id', ({ params, body }) => {
    orNotFound(chequeSvc.updateChequera(Number(params.id), body || {}), 'Chequera no encontrada');
    return { ok: true };
  })
  .post('/api/tesoreria/chequeras/:id/anular-numero', ({ params, body }) => chequeSvc.anularNumeroChequera(Number(params.id), body || {}), { status: 200 })
  .post('/api/tesoreria/cheques/:id/depositar', ({ params, body }) => chequeSvc.depositarCheque(Number(params.id), body || {}), { status: 200 })
  .post('/api/tesoreria/cheques/:id/acreditar', ({ params, body }) => chequeSvc.acreditarChequeDepositado(Number(params.id), body || {}), { status: 200 })
  .post('/api/tesoreria/cheques/:id/debitar', ({ params, body }) => chequeSvc.debitarCheque(Number(params.id), body || {}), { status: 200 })
  .post('/api/tesoreria/cheques/:id/rechazar', ({ params, body }) => chequeSvc.rechazarCheque(Number(params.id), body || {}), { status: 200 })
  .get('/api/tesoreria/cheques/:id', ({ params }) => orNotFound(chequeSvc.getChequeById(Number(params.id)), 'Cheque no encontrado'))
  .get('/api/tesoreria/cheques', ({ query }) => chequeSvc.listCheques({
    origen: query.get('origen') || undefined,
    modalidad: query.get('modalidad') || undefined,
    estado: query.get('estado') || undefined,
    vencimiento_desde: query.get('vencimiento_desde') || undefined,
    vencimiento_hasta: query.get('vencimiento_hasta') || undefined,
    search: query.get('search') || undefined,
  }))
  .post('/api/tesoreria/cheques', ({ body, user }) => ({
    id: chequeSvc.registrarChequeTercero({ ...body, generar_asiento: body.generar_asiento === true }, user),
  }))

  // --- PRESTAMOS Y CARPETA DE CREDITO ---
  .get('/api/tesoreria/bancos', () => defaultPrestamoService.listBancos())
  .get('/api/tesoreria/indices', ({ query }) => defaultIndicesService.listIndices({
    serie: query.get('serie') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))
  .post('/api/tesoreria/indices', ({ body, user }) => defaultIndicesService.cargarIndice(body || {}, user), { status: 201 })
  .get('/api/tesoreria/prestamos', ({ query }) => defaultPrestamoService.listPrestamos({
    estado: query.get('estado') || undefined,
  }))
  .post('/api/tesoreria/prestamos', ({ body, user }) => ({ id: defaultPrestamoService.createPrestamo(body || {}, user) }), { status: 201 })
  .get('/api/tesoreria/prestamos/:id', ({ params }) => orNotFound(defaultPrestamoService.getPrestamoById(Number(params.id)), 'Prestamo no encontrado'))
  .post('/api/tesoreria/prestamos/cuotas/:cuotaId/pagar', ({ params, body, user }) => orNotFound(defaultPrestamoService.pagarCuota(Number(params.cuotaId), body || {}, user), 'Cuota no encontrada'), { status: 200 })
  .get('/api/tesoreria/carpetas-credito', () => defaultPrestamoService.listCarpetasCredito())
  .get('/api/tesoreria/carpetas-credito/:id', ({ params }) => orNotFound(defaultPrestamoService.getCarpetaCreditoDetalle(Number(params.id)), 'Carpeta no encontrada'))
  .post('/api/tesoreria/carpetas-credito/:id/checklist', ({ params, user }) => defaultPrestamoService.asegurarChecklistCarpeta(Number(params.id), user), { status: 201 })
  .post('/api/tesoreria/carpetas-credito/:id/items', ({ params, body, user }) => defaultPrestamoService.crearItemCarpeta(Number(params.id), body || {}, user), { status: 201 })
  .put('/api/tesoreria/carpetas-credito/items/:itemId', ({ params, body, user }) => orNotFound(defaultPrestamoService.actualizarItemCarpeta(Number(params.itemId), body || {}, user), 'Item de carpeta no encontrado'))
  .get('/api/print/carpeta-credito/:id/pdf', ({ params, res }) => {
    const detalle = orNotFound(defaultPrestamoService.getCarpetaCreditoDetalle(Number(params.id)), 'Carpeta no encontrada');
    const empCfg = getEmpresaConfig();
    return sendPdf(res, renderDocument(specCarpetaCredito(detalle, empCfg), empCfg), `CarpetaCredito_${detalle.carpeta.codigo || params.id}.pdf`);
  })

  .get('/api/monedas', () => MONEDAS_AR)
  .get('/api/contabilidad/cotizaciones/vigente', ({ query }) => {
    const moneda = query.get('moneda') || 'ARS';
    const fecha = query.get('fecha') || '';
    return { moneda, fecha, cotizacion: contAvSvc.getCotizacionVigente(moneda, fecha) };
  })
  .get('/api/contabilidad/cotizaciones', ({ query }) => contAvSvc.listCotizaciones({ moneda: query.get('moneda') || undefined }))
  .post('/api/contabilidad/cotizaciones', ({ body }) => ({ id: contAvSvc.upsertCotizacion(body) }));

export const handleTesoreriaRoutes = router.handler();
