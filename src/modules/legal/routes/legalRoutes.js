import { createRouter, orNotFound } from '../../../routes/http.js';
import { defaultLegalService } from '../services/legalService.js';

const svc = defaultLegalService;
const router = createRouter()
  .get('/api/legal/sociedades', () => svc.listSociedades())
  .post('/api/legal/sociedades', ({ body, user }) => ({ id: svc.createSociedad(body || {}, user).id }), { status: 201 })
  .get('/api/legal/sociedades/:id', ({ params }) => orNotFound(svc.getSociedad(Number(params.id)), 'Sociedad no encontrada'))
  .put('/api/legal/sociedades/:id', ({ params, body, user }) => orNotFound(svc.updateSociedad(Number(params.id), body || {}, user), 'Sociedad no encontrada'))
  .del('/api/legal/sociedades/:id', ({ params }) => { orNotFound(svc.deleteSociedad(Number(params.id)) ? true : null, 'Sociedad no encontrada'); return { ok: true }; })

  .get('/api/legal/expedientes', ({ query }) => svc.listExpedientes({ tipo: query.get('tipo') || undefined, estado: query.get('estado') || undefined }))
  .post('/api/legal/expedientes', ({ body, user }) => ({ id: svc.createExpediente(body || {}, user).id }), { status: 201 })
  .get('/api/legal/expedientes/:id', ({ params }) => orNotFound(svc.getExpediente(Number(params.id)), 'Expediente no encontrado'))
  .put('/api/legal/expedientes/:id', ({ params, body, user }) => orNotFound(svc.updateExpediente(Number(params.id), body || {}, user), 'Expediente no encontrado'))
  .del('/api/legal/expedientes/:id', ({ params }) => { orNotFound(svc.deleteExpediente(Number(params.id)) ? true : null, 'Expediente no encontrado'); return { ok: true }; })

  .get('/api/legal/expedientes/:id/movimientos', ({ params }) => svc.listMovimientos(Number(params.id)))
  .post('/api/legal/expedientes/:id/movimientos', ({ params, body, user }) => orNotFound(svc.createMovimiento(Number(params.id), body || {}, user), 'Expediente no encontrado'), { status: 201 })
  .put('/api/legal/movimientos/:id', ({ params, body, user }) => orNotFound(svc.updateMovimiento(Number(params.id), body || {}, user), 'Movimiento no encontrado'))
  .del('/api/legal/movimientos/:id', ({ params }) => { orNotFound(svc.deleteMovimiento(Number(params.id)) ? true : null, 'Movimiento no encontrado'); return { ok: true }; })

  .get('/api/legal/documentos', ({ query }) => svc.listDocumentos({
    sociedad_id: query.get('sociedad_id') || undefined,
    expediente_id: query.get('expediente_id') || undefined,
    es_privado: query.get('es_privado') ?? undefined,
  }))
  .post('/api/legal/documentos', async ({ req, body, user }) => {
    const crudo = body?.contenido_base64 ? Buffer.from(String(body.contenido_base64), 'base64') : null;
    const contenido = crudo && crudo.length ? crudo : Buffer.alloc(0);
    const creado = svc.guardarDocumento({
      contenido,
      archivo_nombre: body?.archivo_nombre || body?.titulo || 'documento',
      titulo: body?.titulo || '',
      tipo: body?.tipo || 'otro',
      sociedad_id: body?.sociedad_id || null,
      expediente_id: body?.expediente_id || null,
      es_privado: Boolean(body?.es_privado),
      firma_id: body?.firma_id || null,
    }, user);
    return { id: creado.id, sha256: creado.sha256 };
  }, { status: 201 })
  .get('/api/legal/documentos/:id', ({ params }) => orNotFound(svc.getDocumento(Number(params.id)), 'Documento no encontrado'))
  .get('/api/legal/documentos/:id/descargar', ({ params, user, res }) => {
    const descarga = orNotFound(svc.descargarDocumento(Number(params.id), user), 'Documento no encontrado');
    const nombreSeguro = String(descarga.documento.archivo_nombre || 'documento').replace(/["\r\n]/g, '_');
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${nombreSeguro}"`,
      'Content-Length': descarga.contenido.length,
    });
    res.end(descarga.contenido);
    return undefined;
  })
  .del('/api/legal/documentos/:id', ({ params }) => { orNotFound(svc.deleteDocumento(Number(params.id)) ? true : null, 'Documento no encontrado'); return { ok: true }; })

  .get('/api/legal/dfe', ({ query }) => svc.listDfeRegistros({ estado: query.get('estado') || undefined }))
  .post('/api/legal/dfe', ({ body, user }) => ({ id: svc.createDfeRegistro(body || {}, user).id }), { status: 201 })
  .put('/api/legal/dfe/:id', ({ params, body, user }) => orNotFound(svc.updateDfeRegistro(Number(params.id), body || {}, user), 'Registro DFE no encontrado'))
  .post('/api/legal/dfe/:id/revisado-hoy', ({ params, user }) => orNotFound(svc.marcarDfeRevisado(Number(params.id), user), 'Registro DFE no encontrado'), { status: 200 })
  .del('/api/legal/dfe/:id', ({ params }) => { orNotFound(svc.deleteDfeRegistro(Number(params.id)) ? true : null, 'Registro DFE no encontrado'); return { ok: true }; })
  .get('/api/legal/intimaciones', ({ query }) => svc.listIntimaciones({ estado: query.get('estado') || undefined }))
  .post('/api/legal/intimaciones', ({ body, user }) => ({ id: svc.createIntimacion(body || {}, user).id }), { status: 201 })
  .put('/api/legal/intimaciones/:id', ({ params, body, user }) => orNotFound(svc.updateIntimacion(Number(params.id), body || {}, user), 'Intimación no encontrada'))
  .del('/api/legal/intimaciones/:id', ({ params }) => { orNotFound(svc.deleteIntimacion(Number(params.id)) ? true : null, 'Intimación no encontrada'); return { ok: true }; })
  .get('/api/legal/planes-pago', () => svc.listPlanesPago())
  .post('/api/legal/planes-pago', ({ body, user }) => ({ id: svc.createPlanPago(body || {}, user).id }), { status: 201 })
  .get('/api/legal/planes-pago/:id', ({ params }) => orNotFound(svc.getPlanPago(Number(params.id)), 'Plan de pago no encontrado'))
  .put('/api/legal/planes-pago/:id', ({ params, body, user }) => orNotFound(svc.updatePlanPago(Number(params.id), body || {}, user), 'Plan de pago no encontrado'))
  .post('/api/legal/planes-pago/:id/cuotas/:cuotaId/pagar', ({ params, body, user }) => orNotFound(svc.pagarCuota(Number(params.id), Number(params.cuotaId), body || {}, user), 'Cuota no encontrada'), { status: 200 })
  .del('/api/legal/planes-pago/:id', ({ params }) => { orNotFound(svc.deletePlanPago(Number(params.id)) ? true : null, 'Plan de pago no encontrado'); return { ok: true }; })
  // §37 Comunicaciones / Participaciones / Concurso / Actuaciones / Borradores / Libros
  .get('/api/legal/comunicaciones', ({ query }) => svc.listComunicaciones({
    sociedad_id: query.get('sociedad_id') || undefined,
    estado: query.get('estado') || undefined,
    tipo: query.get('tipo') || undefined,
  }))
  .post('/api/legal/comunicaciones', ({ body, user }) => svc.createComunicacion(body || {}, user), { status: 201 })
  .put('/api/legal/comunicaciones/:id', ({ params, body, user }) => orNotFound(svc.updateComunicacion(Number(params.id), body || {}, user), 'Comunicación no encontrada'))
  .del('/api/legal/comunicaciones/:id', ({ params }) => { orNotFound(svc.deleteComunicacion(Number(params.id)) ? true : null, 'Comunicación no encontrada'); return { ok: true }; })

  .get('/api/legal/sociedades/:id/participaciones', ({ params }) => svc.listParticipaciones(Number(params.id)))
  .post('/api/legal/participaciones', ({ body, user }) => svc.createParticipacion(body || {}, user), { status: 201 })
  .get('/api/legal/participaciones/:id', ({ params }) => orNotFound(svc.getParticipacion(Number(params.id)), 'Participación no encontrada'))
  .post('/api/legal/participaciones/:id/movimientos', ({ params, body, user }) => orNotFound(svc.registrarMovimientoParticipacion(Number(params.id), body || {}, user), 'Participación no encontrada'), { status: 201 })

  .get('/api/legal/concursos', () => svc.listConcursos())
  .post('/api/legal/concursos', ({ body, user }) => svc.createConcurso(body || {}, user), { status: 201 })
  .get('/api/legal/concursos/:id', ({ params }) => orNotFound(svc.getConcurso(Number(params.id)), 'Concurso no encontrado'))
  .put('/api/legal/concursos/:id', ({ params, body, user }) => orNotFound(svc.updateConcurso(Number(params.id), body || {}, user), 'Concurso no encontrado'))
  .post('/api/legal/concursos/:id/creditos', ({ params, body, user }) => orNotFound(svc.createCreditoConcurso(Number(params.id), body || {}, user), 'Concurso no encontrado'), { status: 201 })
  .put('/api/legal/creditos-concurso/:id', ({ params, body, user }) => orNotFound(svc.updateCreditoConcurso(Number(params.id), body || {}, user), 'Crédito concursal no encontrado'))
  .del('/api/legal/creditos-concurso/:id', ({ params }) => { orNotFound(svc.deleteCreditoConcurso(Number(params.id)) ? true : null, 'Crédito concursal no encontrado'); return { ok: true }; })

  .get('/api/legal/actuaciones', ({ query }) => svc.listActuaciones({
    expediente_id: query.get('expediente_id') || undefined,
    sociedad_id: query.get('sociedad_id') || undefined,
    estado: query.get('estado') || undefined,
  }))
  .post('/api/legal/actuaciones', ({ body, user }) => svc.createActuacion(body || {}, user), { status: 201 })
  .put('/api/legal/actuaciones/:id', ({ params, body, user }) => orNotFound(svc.updateActuacion(Number(params.id), body || {}, user), 'Actuación no encontrada'))
  .del('/api/legal/actuaciones/:id', ({ params }) => { orNotFound(svc.deleteActuacion(Number(params.id)) ? true : null, 'Actuación no encontrada'); return { ok: true }; })

  .get('/api/legal/borradores', ({ query }) => svc.listBorradores({
    sociedad_id: query.get('sociedad_id') || undefined,
    estado: query.get('estado') || undefined,
  }))
  .post('/api/legal/borradores/desde-plantilla', ({ body, user }) => svc.generarBorradorLegal(body || {}, user), { status: 201 })
  .put('/api/legal/borradores/:id', ({ params, body, user }) => orNotFound(svc.updateBorradorLegal(Number(params.id), body || {}, user), 'Borrador no encontrado'))
  .post('/api/legal/borradores/:id/aprobar', ({ params, user }) => orNotFound(svc.aprobarBorradorLegal(Number(params.id), user), 'Borrador no encontrado'), { status: 200 })
  .post('/api/legal/borradores/:id/descartar', ({ params, user }) => orNotFound(svc.descartarBorradorLegal(Number(params.id), user), 'Borrador no encontrado'), { status: 200 })

  .get('/api/legal/libros', ({ query }) => svc.listLibros({ sociedad_id: query.get('sociedad_id') || undefined }))
  .post('/api/legal/libros', ({ body, user }) => svc.createLibro(body || {}, user), { status: 201 })
  .get('/api/legal/libros/:id', ({ params }) => orNotFound(svc.getLibro(Number(params.id)), 'Libro no encontrado'))
  .get('/api/legal/libros/:id/asientos', ({ params }) => svc.listAsientosLibro(Number(params.id)))
  .post('/api/legal/libros/:id/asientos', ({ params, body, user }) => orNotFound(svc.asentarEnLibro(Number(params.id), body || {}, user), 'Libro no encontrado'), { status: 201 })
  .post('/api/legal/libro-asientos/:id/anular', ({ params, body, user }) => orNotFound(svc.anularAsientoLibro(Number(params.id), body || {}, user), 'Asiento no encontrado'), { status: 200 })

  .get('/api/legal/accesos', () => svc.listAccesos())
  .post('/api/legal/accesos', ({ body, user }) => ({ id: svc.createAcceso(body || {}, user).id }), { status: 201 })
  .del('/api/legal/accesos/:id', ({ params }) => { orNotFound(svc.deleteAcceso(Number(params.id)) ? true : null, 'Acceso no encontrado'); return { ok: true }; });

export const handleLegalRoutes = router.handler();
