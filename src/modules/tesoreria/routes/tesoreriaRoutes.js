import * as tesSvc from '../services/tesoreriaService.js';
import * as asientoSvc from '../../contabilidad/services/asientoService.js';
import * as chequeSvc from '../services/chequeService.js';
import * as contAvSvc from '../../contabilidad/services/contabilidadAvanzadaService.js';
import { MONEDAS_AR } from '../../afip/services/fiscalRules.js';
import { db } from '../../../db.js';
import { listPlanCuentasTemplates, applyPlanCuentasTemplate } from '../../contabilidad/services/planCuentasTemplates.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import { generateCuentaCorrientePdf } from '../print/cuentaCorrientePdfService.js';
import { generateTesoreriaPdf } from '../print/tesoreriaPdfService.js';
import { generateBalancePdf, generateLibroMayorPdf, generateEstadoResultadosPdf } from '../../contabilidad/print/reportesContablesPdfService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { handlePdfPrint, createRouter, orNotFound, parsePaginationParams, sendPdf } from '../../../routes/http.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specCobro, specPago, detalleDesdeSnapshot } from '../print/cobroPagoDeclarativo.js';

const router = createRouter()
  .post('/api/print/cuenta-corriente-pdf', async ({ req, res }) => {
    await handlePdfPrint(req, res, generateCuentaCorrientePdf, b => `CuentaCorriente_${b.contacto?.nombre || b.contacto?.id || 'contacto'}.pdf`, getEmpresaConfig);
  })
  .post('/api/print/tesoreria-pdf', async ({ req, res }) => {
    await handlePdfPrint(req, res, generateTesoreriaPdf, b => `${b.letra || 'TES'}_${b.doc?.numero || b.doc?.id || 'comprobante'}.pdf`, getEmpresaConfig);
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
  .post('/api/print/balance-pdf', async ({ req, res }) => {
    await handlePdfPrint(req, res, generateBalancePdf, () => 'BalanceSumasYSaldos.pdf', getEmpresaConfig);
  })
  .post('/api/print/libro-mayor-pdf', async ({ req, res }) => {
    await handlePdfPrint(req, res, generateLibroMayorPdf, b => `LibroMayor_${b.cuenta?.codigo || 'cuenta'}.pdf`, getEmpresaConfig);
  })
  .post('/api/print/estado-resultados-pdf', async ({ req, res }) => {
    await handlePdfPrint(req, res, generateEstadoResultadosPdf, () => 'EstadoDeResultados.pdf', getEmpresaConfig);
  })

  // --- CUENTAS ---
  .get('/api/tesoreria/cuentas', () => tesSvc.listCuentas())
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
  .post('/api/tesoreria/pagos/:id/anular', ({ params, user }) => {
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
  .post('/api/tesoreria/cobros/:id/anular', ({ params, user }) => {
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
  .put('/api/tesoreria/proyecciones/:id', ({ params, body }) => { orNotFound(tesSvc.updateProyeccion(Number(params.id), body), 'Proyección no encontrada'); return { ok: true }; })
  .del('/api/tesoreria/proyecciones/:id', ({ params }) => { tesSvc.deleteProyeccion(Number(params.id)); return { ok: true }; })

  // --- CONTABILIDAD / ASIENTOS / PLAN CUENTAS / DIARIOS ---
  .post('/api/tesoreria/asientos/:id/revertir', ({ params, body }) => ({ id: asientoSvc.revertirAsiento(Number(params.id), body || {}) }))
  .get('/api/tesoreria/asientos/:id', ({ params }) => orNotFound(asientoSvc.getAsientoById(Number(params.id)), 'Asiento no encontrado'))
  .get('/api/tesoreria/asientos', ({ query }) => asientoSvc.listAsientos({
    diario_id: query.get('diario_id') || undefined,
    estado: query.get('estado') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    pagination: parsePaginationParams(query),
  }))
  .post('/api/tesoreria/asientos', ({ body }) => ({ id: asientoSvc.createAsiento(body) }))
  .get('/api/tesoreria/balance', ({ query }) => asientoSvc.getBalanceSumasYSaldos({ desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined }))
  .get('/api/tesoreria/libro-mayor', ({ query }) => asientoSvc.getLibroMayor({
    plan_cuenta_id: query.get('plan_cuenta_id') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))
  .get('/api/tesoreria/estado-resultados', ({ query }) => asientoSvc.getEstadoResultados({ desde: query.get('desde') || undefined, hasta: query.get('hasta') || undefined }))

  .get('/api/tesoreria/plan-cuentas/plantillas', () => listPlanCuentasTemplates())
  .post('/api/tesoreria/plan-cuentas/aplicar-plantilla', ({ body }) => applyPlanCuentasTemplate(db, body.plantilla_id), { status: 200 })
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

  .get('/api/monedas', () => MONEDAS_AR)
  .get('/api/contabilidad/cotizaciones/vigente', ({ query }) => {
    const moneda = query.get('moneda') || 'ARS';
    const fecha = query.get('fecha') || '';
    return { moneda, fecha, cotizacion: contAvSvc.getCotizacionVigente(moneda, fecha) };
  })
  .get('/api/contabilidad/cotizaciones', ({ query }) => contAvSvc.listCotizaciones({ moneda: query.get('moneda') || undefined }))
  .post('/api/contabilidad/cotizaciones', ({ body }) => ({ id: contAvSvc.upsertCotizacion(body) }));

export const handleTesoreriaRoutes = router.handler();
