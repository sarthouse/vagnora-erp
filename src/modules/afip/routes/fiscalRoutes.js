import * as libroIvaSvc from '../services/libroIvaService.js';
import * as impSvc from '../../tesoreria/services/imputacionService.js';
import * as contAvSvc from '../../contabilidad/services/contabilidadAvanzadaService.js';
import * as activoSvc from '../../contabilidad/services/activoFijoService.js';
import * as calFiscalSvc from '../services/calendarioFiscalService.js';
import { hasPermission } from '../../base/services/authService.js';
import { COMPROBANTES_AR } from '../services/fiscalRules.js';
import { getPagoById } from '../../tesoreria/services/tesoreriaService.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specCertificado } from '../print/certificadoDeclarativo.js';
import * as afipSvc from '../services/afipService.js';

function assertFiscalConfig(user) {
  if (user && !hasPermission(user, 'fiscal.config')) {
    const err = new Error('Permiso denegado (fiscal.config)');
    err.status = 403;
    throw err;
  }
}

const pagoRetencionRepo = new BaseRepository({ model: MODELS.pago_retenciones });
import { getConfig } from '../../base/services/configService.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import { json, sendPdf, createRouter, orNotFound, mountCrud } from '../../../routes/http.js';

function sendTxtDownload(res, filename, content) {
  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end(content);
}

const router = createRouter()
  .get('/api/fiscal/catalogo', () => ({ comprobantes: COMPROBANTES_AR }))
  .get('/api/fiscal/caea/periodos', () => ({ periodos: afipSvc.listarCaeaPeriodos() }))
  .post('/api/fiscal/caea/solicitar', async ({ body, user }) => { assertFiscalConfig(user); return afipSvc.solicitarCaea(body || {}); }, { status: 200 })
  .post('/api/fiscal/caea/:id/informar', async ({ params, user }) => { assertFiscalConfig(user); return afipSvc.informarCaeaPeriodo(Number(params.id)); }, { status: 200 })
  .get('/api/fiscal/jurisdicciones', () => libroIvaSvc.listJurisdicciones())
  .get('/api/fiscal/vencimientos', ({ query }) => calFiscalSvc.listarVencimientosFiscales({
    anio: query.get('anio') || undefined,
  }))
  .get('/api/fiscal/vencimientos/proximos', ({ query }) => calFiscalSvc.proximosVencimientosFiscales({
    dias: query.get('dias') ? Number(query.get('dias')) : 7,
  }))
  .post('/api/fiscal/vencimientos', ({ body, user }) => {
    if (user && !hasPermission(user, 'fiscal.config')) {
      const err = new Error('Permiso denegado (fiscal.config)');
      err.status = 403;
      throw err;
    }
    return calFiscalSvc.guardarVencimientoFiscal(body || {}, user);
  }, { status: 201 })
  .del('/api/fiscal/vencimientos/:id', ({ params, user }) => {
    if (user && !hasPermission(user, 'fiscal.config')) {
      const err = new Error('Permiso denegado (fiscal.config)');
      err.status = 403;
      throw err;
    }
    return { ok: orNotFound(calFiscalSvc.eliminarVencimientoFiscal(Number(params.id), user) ? true : null, 'Vencimiento fiscal no encontrado') };
  })
  .get('/api/fiscal/retenciones-sufridas', ({ query }) => libroIvaSvc.getRetencionesSufridasAnalitico({
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))

  .get('/api/fiscal/padron', ({ query }) => libroIvaSvc.listPadronAlicuotas({
    cuit: query.get('cuit') || undefined,
    jurisdiccion_codigo: query.get('jurisdiccion_codigo') || undefined,
    tipo: query.get('tipo') || undefined,
  }))
  .post('/api/fiscal/padron/import', ({ body }) => libroIvaSvc.importPadronCsv(body.contenido || body.text || '', {
    jurisdiccion_codigo: body.jurisdiccion_codigo || '902',
    tipo: body.tipo || 'percepcion',
    origen: body.origen || 'import_padron',
  }), { status: 200 })
  .post('/api/fiscal/padron', ({ body }) => ({ id: libroIvaSvc.upsertPadronAlicuota(body) }))
  .del('/api/fiscal/padron/:id', ({ params }) => { libroIvaSvc.deletePadronAlicuota(Number(params.id)); return { ok: true }; })

  .post('/api/fiscal/sugerir-percepciones', ({ body }) => libroIvaSvc.sugerirPercepciones(body), { status: 200 })
  .get('/api/fiscal/libro-iva/export', ({ res, query }) => {
    const out = libroIvaSvc.exportLibroIvaTxt({
      tipo: query.get('tipo') || 'ventas',
      desde: query.get('desde') || '',
      hasta: query.get('hasta') || '',
    });
    const isAlic = (query.get('archivo') || 'cbte') === 'alicuotas';
    sendTxtDownload(res, isAlic ? out.alicuotasFilename : out.cbteFilename, isAlic ? out.alicuotasTxt : out.cbteTxt);
  })
  .get('/api/fiscal/libro-iva', ({ query }) => libroIvaSvc.getLibroIva({
    tipo: query.get('tipo') || 'ventas',
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
    incluir_no_fiscales: query.get('incluir_no_fiscales') === '1',
  }))
  .get('/api/fiscal/libros-auxiliares/sicore', ({ res, query }) => {
    const out = libroIvaSvc.exportSicoreTxt({ desde: query.get('desde') || '', hasta: query.get('hasta') || '' });
    sendTxtDownload(res, out.filename, out.content);
  })
  .get('/api/fiscal/libros-auxiliares/sifere', ({ res, query }) => {
    const out = libroIvaSvc.exportSifereTxt({
      categoria: query.get('categoria') || 'percepciones',
      desde: query.get('desde') || '',
      hasta: query.get('hasta') || '',
    });
    sendTxtDownload(res, out.filename, out.content);
  })
  .get('/api/fiscal/libros-auxiliares', ({ query }) => libroIvaSvc.getLibroAuxiliar({
    categoria: query.get('categoria') || 'percepciones',
    jurisdiccion_codigo: query.get('jurisdiccion_codigo') || '',
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
  }))
  .get('/api/fiscal/reporte-jurisdicciones', ({ query }) => libroIvaSvc.getReporteJurisdicciones({
    tipo: query.get('tipo') || 'ventas',
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
  }))

  .get('/api/print/certificado-retencion/:retId/pdf', ({ res, params }) => {
    const ret = orNotFound(pagoRetencionRepo.findById(Number(params.retId)), 'Retención no encontrada');
    const pagoData = orNotFound(getPagoById(Number(ret.pago_id)), 'Pago no encontrado');
    const emp = getConfig()?.empresa || {};
    const safeCert = String(ret.numero_certificado || ret.id).replace(/[^a-zA-Z0-9_-]+/g, '_');
    sendPdf(res, renderDocument(specCertificado({ pago: pagoData.pago, retencion: ret }, emp), emp), `Certificado_Retencion_${safeCert}.pdf`);
  })

  // --- IMPUTACIONES ---
  .get('/api/tesoreria/imputaciones/cuadre', ({ query }) => impSvc.getCuadreCuentasCorrientes({ fecha_corte: query.get('fecha_corte') || undefined }))
  .get('/api/tesoreria/imputaciones/estado-cuenta', ({ res, query }) => {
    const cId = Number(query.get('contacto_id'));
    if (!cId) { json(res, 400, { error: 'contacto_id requerido' }); return; }
    return impSvc.getEstadoCuentaContacto(cId, query.get('dominio') || 'ventas');
  })
  .post('/api/tesoreria/imputaciones', ({ body }) => ({ id: impSvc.crearImputacion(body) }))
  .get('/api/tesoreria/cartera', ({ query }) => impSvc.getCartera({
    dominio: query.get('dominio') || 'ventas',
    fecha_corte: query.get('fecha_corte') || undefined,
  }))
  .post('/api/tesoreria/cartera/promesa', ({ body, user }) => ({ id: impSvc.registrarPromesaPago(body || {}, user) }))
  .del('/api/tesoreria/imputaciones/:id', ({ params }) => { impSvc.eliminarImputacion(Number(params.id)); return { ok: true }; })

  // --- POSICIÓN MENSUAL DE IVA ---
  .get('/api/fiscal/posicion-iva', ({ query }) => contAvSvc.getPosicionMensualIva({
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
    saldo_tecnico_anterior: Number(query.get('saldo_tecnico_anterior')) || 0,
    saldo_libre_anterior: Number(query.get('saldo_libre_anterior')) || 0,
  }))
  .post('/api/fiscal/posicion-iva/contabilizar', ({ body }) => contAvSvc.contabilizarPosicionIva(body))

  // --- CONCILIACIÓN BANCARIA ---
  .get('/api/tesoreria/conciliacion/sistema', ({ res, query }) => {
    const ctaId = Number(query.get('cuenta_id'));
    if (!ctaId) { json(res, 400, { error: 'cuenta_id requerido' }); return; }
    return contAvSvc.listMovimientosSistemaCuenta(ctaId);
  })
  .post('/api/tesoreria/conciliacion/importar', ({ body }) => contAvSvc.importarExtractoCsv(body), { status: 200 })
  .post('/api/tesoreria/conciliacion/auto', ({ body }) => contAvSvc.autoConciliarExtracto(body.cuenta_id), { status: 200 })
  .post('/api/tesoreria/conciliacion/:id/conciliar', ({ params, body }) => { contAvSvc.conciliarExtractoItem(Number(params.id), body); return { ok: true }; }, { status: 200 })
  .get('/api/tesoreria/conciliacion/sugerencias/:id', ({ params }) => orNotFound(contAvSvc.sugerirConciliacionesExtracto(Number(params.id)), 'Movimiento de extracto no encontrado'))
  .post('/api/tesoreria/conciliacion/:id/ignorar', ({ params }) => { contAvSvc.ignorarExtractoItem(Number(params.id)); return { ok: true }; }, { status: 200 })
  .post('/api/tesoreria/conciliacion/:id/desconciliar', ({ params }) => { contAvSvc.desconciliarExtractoItem(Number(params.id)); return { ok: true }; }, { status: 200 })
  .get('/api/tesoreria/conciliacion', ({ query }) => contAvSvc.listExtractoMovimientos({
    cuenta_id: query.get('cuenta_id') || undefined,
    estado: query.get('estado') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
  }))

  // --- MULTIMONEDA Y COTIZACIONES ---
  .get('/api/fiscal/cotizaciones/vigente', ({ query }) => ({
    moneda: (query.get('moneda') || 'ARS').toUpperCase(),
    cotizacion: contAvSvc.getCotizacionVigente(query.get('moneda') || 'ARS', query.get('fecha') || ''),
  }))
  .get('/api/fiscal/cotizaciones', ({ query }) => contAvSvc.listCotizaciones({ moneda: query.get('moneda') || undefined }))
  .post('/api/fiscal/cotizaciones', ({ body }) => ({ id: contAvSvc.upsertCotizacion(body) }))

  // --- CIERRE DE EJERCICIO ---
  .get('/api/contabilidad/cierres/preview', ({ query }) => contAvSvc.previewCierreEjercicio({
    fecha_desde: query.get('fecha_desde') || '',
    fecha_hasta: query.get('fecha_hasta') || '',
  }))
  .get('/api/contabilidad/cierres', () => contAvSvc.listCierresEjercicio())
  .get('/api/contabilidad/cierres-mensuales', () => contAvSvc.listCierresMensuales())
  .post('/api/contabilidad/cierres-mensuales', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'cerrar el mes contable' })) return;
    const periodo = String(body?.periodo || '').trim();
    // §23: cerrar el mes deprecia los bienes de uso una sola vez (idempotente:
    // reabrir y recerrar no duplica). Si el mes ya estaba cerrado, no se toca.
    let amortizacion = null;
    const yaCerrado = contAvSvc.listCierresMensuales()
      .some((c) => String(c.periodo) === periodo && String(c.estado) === 'cerrado');
    if (!yaCerrado && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) {
      const [anio, mes] = periodo.split('-').map(Number);
      const fin = new Date(anio, mes, 0);
      const fechaFin = `${fin.getFullYear()}-${String(fin.getMonth() + 1).padStart(2, '0')}-${String(fin.getDate()).padStart(2, '0')}`;
      amortizacion = activoSvc.amortizarPeriodo(periodo, { fecha: fechaFin }, user);
    }
    const id = contAvSvc.cerrarMes(body || {});
    return { id, amortizacion };
  })
  .post('/api/contabilidad/cierres-mensuales/:id/reabrir', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'reabrir el mes contable' })) return;
    contAvSvc.reabrirMes(Number(params.id)); return { ok: true };
  }, { status: 200 })
  .get('/api/contabilidad/centros-costo', ({ query }) => contAvSvc.getResumenCentrosCosto({
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
  }))
  .get('/api/contabilidad/eecc/flujo-efectivo', ({ query }) => contAvSvc.getEstadoFlujoEfectivo({
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
  }))
  .get('/api/contabilidad/eecc/cambios-patrimonio', ({ query }) => contAvSvc.getEstadoCambiosPatrimonio({
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
  }))
  .post('/api/contabilidad/cierres', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'ejecutar cierre de ejercicio' })) return;
    return contAvSvc.ejecutarCierreEjercicio(body);
  })
  .post('/api/contabilidad/cierres/:id/reabrir', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'reabrir cierre de ejercicio' })) return;
    contAvSvc.reabrirCierreEjercicio(Number(params.id));
    return { ok: true };
  }, { status: 200 })

  // --- ACTIVOS FIJOS ---
  .get('/api/activos/amortizaciones', ({ query }) => activoSvc.listAmortizacionesPeriodo(query.get('periodo') || null))
  .post('/api/activos/amortizar', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'ejecutar la amortización del período' })) return;
    return activoSvc.amortizarPeriodo(body.periodo, { fecha: body.fecha }, user);
  }, { status: 200 })
  .post('/api/activos/:id/baja', async ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'dar de baja el activo fijo' })) return;
    return activoSvc.darDeBajaActivo(Number(params.id), body || {}, user);
  }, { status: 200 })
  .post('/api/activos/:id/revaluo', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'revaluar el activo fijo' })) return;
    return activoSvc.revaluarActivo(Number(params.id), body || {}, user);
  }, { status: 200 });

mountCrud(router, '/api/activos', {
  list: (query) => activoSvc.listActivosFijos({ estado: query.get('estado') || undefined }),
  get: (id) => activoSvc.getActivoFijoById(id),
  create: (body, user) => activoSvc.createActivoFijo(body, user),
  update: (id, body, user) => activoSvc.updateActivoFijo(id, body, user),
  remove: (id) => activoSvc.deleteActivoFijo(id),
  notFoundMsg: 'Activo fijo no encontrado',
});

export const handleFiscalRoutes = router.handler();
