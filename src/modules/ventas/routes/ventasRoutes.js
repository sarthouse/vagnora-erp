import * as ventaSvc from '../services/ventaService.js';
import * as pedidoVentaSvc from '../services/pedidoVentaService.js';
import { defaultSuscripcionService } from '../services/suscripcionService.js';
import * as condSvc from '../../comercial/services/condicionesComercialesService.js';
import * as afipSvc from '../../afip/services/afipService.js';
import { getMonotributoControl } from '../../afip/services/libroIvaService.js';
import * as ticketSvc from '../services/ticketFacturacionService.js';
import * as fceSvc from '../services/fceService.js';
import * as cfgSvc from '../../base/services/configService.js';
import { envioRepo, cuponRepo, recargoRepo, validarCupon } from '../services/comercialReglasService.js';
import { handlePdfPrint, createRouter, orNotFound, mountCrud, parsePaginationParams, sendPdf } from '../../../routes/http.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specVenta, detalleDesdeSnapshotVenta } from '../print/ventaDeclarativo.js';
import { ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { assertFinePermission } from '../../base/services/authService.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import { crearExportacion, obtenerExportacion, listarExportaciones, leerArchivoExportacion } from '../../comercial/services/exportJobService.js';

const router = createRouter()
  .post('/api/exportaciones', ({ body, user }) => {
    const job = crearExportacion(body?.tipo, body?.parametros || {}, user);
    return { id: job.id, estado: job.estado };
  }, { status: 200 })
  .get('/api/exportaciones', ({ query }) => listarExportaciones({ tipo: query.get('tipo') || '', estado: query.get('estado') || '' }))
  .get('/api/exportaciones/:id', ({ params }) => orNotFound(obtenerExportacion(Number(params.id)), 'Exportación no encontrada'))
  .get('/api/exportaciones/:id/descargar', ({ res, params }) => {
    const job = orNotFound(obtenerExportacion(Number(params.id)), 'Exportación no encontrada');
    if (job.estado !== 'Listo') {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `La exportación todavía no está lista (estado: ${job.estado})${job.error_msg ? `: ${job.error_msg}` : ''}` }));
      return;
    }
    const buffer = leerArchivoExportacion(job);
    if (!buffer) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'El archivo de la exportación no está disponible' }));
      return;
    }
    const esPdf = String(job.nombre_archivo || '').toLowerCase().endsWith('.pdf');
    const esZip = String(job.nombre_archivo || '').toLowerCase().endsWith('.zip');
    res.writeHead(200, {
      'Content-Type': esPdf ? 'application/pdf' : (esZip ? 'application/zip' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      'Content-Disposition': `attachment; filename="${String(job.nombre_archivo || 'exportacion').replace(/"/g, '')}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  })

  .get('/api/print/venta/:id/pdf', async ({ res, params, query }) => {
    try {
      const id = Number(params.id);
      let data = ventaSvc.getVentaById(id);
      if (!data?.venta) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Venta no encontrada' })); return; }
      if (['Confirmada', 'Entregada'].includes(data.venta.estado) && !data.venta.snapshot_json) {
        ventaSvc.congelarSnapshotVenta(id);
        data = ventaSvc.getVentaById(id);
      }
      const empCfg = cfgSvc.getEmpresaConfig();
      const formatoQ = query.get('formato') || '';
      const formato = ['A4', 'A5', 'ticket80', 'ticket58'].includes(formatoQ)
        ? formatoQ
        : (['A4', 'A5', 'ticket80', 'ticket58'].includes(empCfg.print_formato_comprobante) ? empCfg.print_formato_comprobante : 'A4');
      const snap = detalleDesdeSnapshotVenta(data.venta.snapshot_json, data.venta.estado);
      const spec = specVenta(snap || { ...data, estadoActual: data.venta.estado }, empCfg, { formato });
      return sendPdf(res, renderDocument(spec, empCfg), `Venta_${String(data.venta.numero || id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`);
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  })

  // --- REGLAS COMERCIALES (ENVIOS, CUPONES, RECARGOS) ---
  .get('/api/ventas/envios', () => envioRepo.findAll())
  .post('/api/ventas/envios', ({ body }) => { envioRepo.validate(body); return { id: envioRepo.create(body) }; })
  .put('/api/ventas/envios/:id', ({ params, body }) => {
    envioRepo.validate(body, { partial: true });
    orNotFound(envioRepo.update(Number(params.id), body), 'Método de envío no encontrado');
    return { ok: true };
  })
  .del('/api/ventas/envios/:id', ({ params }) => { envioRepo.delete(Number(params.id)); return { ok: true }; })

  // --- PEDIDOS DE VENTA INTERNOS (§41): pedido → reserva/remito → venta ---
  .get('/api/pedidos-venta', ({ query }) => pedidoVentaSvc.listPedidosVenta({
    estado: query.get('estado') || '',
    contacto_id: Number(query.get('contacto_id')) || null,
    q: query.get('q') || '',
  }))
  .post('/api/pedidos-venta', ({ body, user }) => pedidoVentaSvc.crearPedidoVenta(body || {}, user), { status: 200 })
  .get('/api/pedidos-venta/:id', ({ params }) => orNotFound(pedidoVentaSvc.getPedidoVenta(Number(params.id)), 'Pedido de venta no encontrado'))
  .put('/api/pedidos-venta/:id', ({ params, body, user }) => pedidoVentaSvc.updatePedidoVenta(Number(params.id), body || {}, user))
  .post('/api/pedidos-venta/:id/remito', ({ params, body, user }) => pedidoVentaSvc.generarRemitoPedidoVenta(Number(params.id), body || {}, user), { status: 200 })
  .post('/api/pedidos-venta/:id/facturar', ({ params, body, user }) => pedidoVentaSvc.generarVentaPedidoVenta(Number(params.id), body || {}, user), { status: 200 })
  .post('/api/pedidos-venta/:id/duplicar', ({ params, user }) => pedidoVentaSvc.duplicarPedidoVenta(Number(params.id), user), { status: 200 })
  .post('/api/pedidos-venta/:id/cerrar', ({ params, user }) => pedidoVentaSvc.cerrarPedidoVenta(Number(params.id), user), { status: 200 })
  .post('/api/pedidos-venta/:id/reabrir', ({ params, user }) => pedidoVentaSvc.reabrirPedidoVenta(Number(params.id), user), { status: 200 })
  .post('/api/pedidos-venta/:id/anular', ({ params, user }) => pedidoVentaSvc.anularPedidoVenta(Number(params.id), user), { status: 200 })
  .get('/api/pedidos-venta/:id/mail', ({ params }) => pedidoVentaSvc.armarMailPedidoVenta(Number(params.id)))

  .post('/api/ventas/cupones/validar', ({ body }) => validarCupon(body), { status: 200 })
  .get('/api/ventas/cupones', () => cuponRepo.findAll())
  .post('/api/ventas/cupones', ({ body }) => {
    if (body.codigo) body.codigo = String(body.codigo).trim().toUpperCase();
    cuponRepo.validate(body);
    return { id: cuponRepo.create(body) };
  })
  .put('/api/ventas/cupones/:id', ({ params, body }) => {
    if (body.codigo) body.codigo = String(body.codigo).trim().toUpperCase();
    cuponRepo.validate(body, { partial: true });
    orNotFound(cuponRepo.update(Number(params.id), body), 'Cupón no encontrado');
    return { ok: true };
  })
  .del('/api/ventas/cupones/:id', ({ params }) => { cuponRepo.delete(Number(params.id)); return { ok: true }; })

  .get('/api/ventas/recargos', () => recargoRepo.findAll())
  .post('/api/ventas/recargos', ({ body }) => { recargoRepo.validate(body); return { id: recargoRepo.create(body) }; })
  .put('/api/ventas/recargos/:id', ({ params, body }) => {
    recargoRepo.validate(body, { partial: true });
    orNotFound(recargoRepo.update(Number(params.id), body), 'Recargo no encontrado');
    return { ok: true };
  })
  .del('/api/ventas/recargos/:id', ({ params }) => { recargoRepo.delete(Number(params.id)); return { ok: true }; })

  // --- SUSCRIPCIONES DE VENTAS (antes de /api/ventas/:id) ---
  .get('/api/ventas/suscripciones', ({ query }) => defaultSuscripcionService.listSuscripciones({
    estado: query.get('estado') || undefined,
    contacto_id: query.get('contacto_id') || undefined,
  }))
  .get('/api/ventas/suscripciones/:id', ({ params }) => orNotFound(defaultSuscripcionService.getSuscripcion(Number(params.id)), 'Suscripción no encontrada'))
  .post('/api/ventas/suscripciones', ({ body, user }) => ({ id: defaultSuscripcionService.createSuscripcion(body || {}, user).id }), { status: 201 })
  .put('/api/ventas/suscripciones/:id', ({ params, body, user }) => orNotFound(defaultSuscripcionService.updateSuscripcion(Number(params.id), body || {}, user), 'Suscripción no encontrada'))
  .post('/api/ventas/suscripciones/:id/estado', ({ params, body, user }) => orNotFound(defaultSuscripcionService.cambiarEstado(Number(params.id), body?.estado || '', user), 'Suscripción no encontrada'))
  .post('/api/ventas/suscripciones/:id/ciclos/:cicloId/generar-link-mp', async ({ params, user }) => {
    const ciclo = await defaultSuscripcionService.generarLinkMpCiclo(Number(params.id), Number(params.cicloId), user);
    return { ciclo_id: ciclo.id, mp_preference_id: ciclo.mp_preference_id || '', mp_init_point: ciclo.mp_init_point || '' };
  }, { status: 200 })
  .post('/api/ventas/suscripciones/:id/generar-ciclo', async ({ params, body, user }) => {
    const fechaRef = body?.fecha_ref || body?.fecha || new Date().toISOString().slice(0, 10);
    const ciclo = await defaultSuscripcionService.generarCicloSuscripcion(Number(params.id), { fechaRef }, user);
    return { ciclo_id: ciclo.id, venta_id: ciclo.venta_id || null, periodo: ciclo.periodo, estado: ciclo.estado, idempotente: Boolean(ciclo.idempotente) };
  }, { status: 200 })

  // --- VENTAS ---
  .get('/api/ventas/monotributo-control', ({ query }) => getMonotributoControl({ anio: query.get('anio') || '' }))
  .get('/api/ventas/pendientes-factura', () => ticketSvc.listTicketsPendientesFactura())
  .post('/api/ventas/:id/cae', async ({ params, user }) => ventaSvc.emitirCaeVenta(Number(params.id), user), { status: 200 })
  .post('/api/ventas/:id/cae-recuperar', async ({ params }) => afipSvc.recuperarCaeVenta(Number(params.id)), { status: 200 })
  .post('/api/ventas/:id/caea', async ({ params }) => afipSvc.emitirVentaConCaea(Number(params.id)), { status: 200 })
  .post('/api/ventas/:id/fce-estado', ({ params, body, user }) => orNotFound(fceSvc.actualizarEstadoFce(Number(params.id), body || {}, user), 'Venta no encontrada'), { status: 200 })
  .post('/api/ventas/:id/fce-sincronizar', async ({ params, user }) => orNotFound(await fceSvc.sincronizarEstadoFceArca(Number(params.id), user), 'Venta no encontrada'), { status: 200 })
  .post('/api/ventas/:id/fce-cesion', ({ params, body, user }) => orNotFound(fceSvc.registrarCesionFce(Number(params.id), body || {}, user), 'Venta no encontrada'), { status: 200 })
  .post('/api/ventas/:id/facturar-ticket', ({ params, body, user }) => ticketSvc.facturarTicket(Number(params.id), user, body || {}), { status: 200 })
  .post('/api/ventas/:id/facturar', ({ params, body, user }) => ticketSvc.facturarVentaInterna(Number(params.id), user, body || {}), { status: 200 })
  .post('/api/ventas/:id/archivar', ({ params, body, user }) => {
    orNotFound(ventaSvc.archivarVenta(Number(params.id), body?.archivado !== false, user), 'Venta no encontrada');
    return { ok: true };
  }, { status: 200 })
  .post('/api/ventas/:id/nota-credito', ({ params, body, user }) => {
    assertFinePermission(user, 'ventas.anular', 'No tenés permiso para emitir notas de crédito (ventas.anular).');
    return { id: ventaSvc.generarNotaCreditoDesdeVenta(Number(params.id), body || {}, user) };
  })
  .put('/api/ventas/:id/lineas-orden', ({ params, body, user }) => ({ ok: ventaSvc.reordenarLineasVenta(Number(params.id), body?.ids || [], user) }))
  .get('/api/ventas/:id', ({ params }) => orNotFound(ventaSvc.getVentaById(Number(params.id)), 'Venta no encontrada'))
  .put('/api/ventas/:id', ({ req, res, params, body, user }) => {
    if (body.estado === ESTADOS_VENTA.ANULADA) {
      assertFinePermission(user, 'ventas.anular', 'No tenés permiso para anular ventas (ventas.anular).');
      if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'anular la venta' })) return;
    }
    const id = Number(params.id);
    ventaSvc.validarFiscalPreEdicion(id, body, afipSvc.assertAfipEntornoConfigurado);
    orNotFound(ventaSvc.updateVenta(id, body, user), 'Venta no encontrada');
    return { ok: true };
  })
  .del('/api/ventas/:id', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'eliminar la venta' })) return;
    ventaSvc.deleteVenta(Number(params.id)); return { ok: true };
  })
  .get('/api/ventas', ({ query }) => ventaSvc.listVentas({
    contacto_id: query.get('contacto_id') || query.get('cliente_id') || undefined,
    estado: query.get('estado') || undefined,
    clase: query.get('clase') || undefined,
    desde: query.get('desde') || undefined,
    hasta: query.get('hasta') || undefined,
    pagination: parsePaginationParams(query),
    incluir_archivadas: query.get('archivadas') === '1',
  }))
  .post('/api/ventas', ({ body, user }) => {
    ventaSvc.validarFiscalPreCreacion(body, afipSvc.assertAfipEntornoConfigurado);
    return { id: ventaSvc.createVenta(body, user) };
  })

  // --- LISTAS DE PRECIOS (rutas estáticas e items antes de :id) ---
  .get('/api/listas-precios/resolver', ({ query }) => condSvc.resolverPrecioLista({
    lista_precio_id: query.get('lista_precio_id') ? Number(query.get('lista_precio_id')) : null,
    contacto_id: query.get('contacto_id') ? Number(query.get('contacto_id')) : null,
    producto_id: query.get('producto_id') ? Number(query.get('producto_id')) : null,
    cantidad: query.get('cantidad') ? Number(query.get('cantidad')) : 1,
    precio_base: query.get('precio_base') !== null ? Number(query.get('precio_base')) : null,
  }))
  .get('/api/listas-precios/items', ({ query }) => {
    const plantillaId = query.get('plantilla_id');
    return plantillaId ? condSvc.listListaPrecioItemsByPlantilla(Number(plantillaId)) : [];
  })
  .put('/api/listas-precios/items/:id', ({ params, body }) => { orNotFound(condSvc.updateListaPrecioItem(Number(params.id), body), 'Regla no encontrada'); return { ok: true }; })
  .del('/api/listas-precios/items/:id', ({ params }) => { orNotFound(condSvc.deleteListaPrecioItem(Number(params.id)), 'Regla no encontrada'); return { ok: true }; })
  .post('/api/listas-precios/:id/items', ({ params, body }) => ({ id: condSvc.addListaPrecioItem(Number(params.id), body) }))

  // --- TARIFAS DE COMPRA (resolver antes de :id) ---
  .get('/api/producto-proveedores/resolver', ({ query }) => condSvc.resolverPrecioCompra({
    contacto_id: query.get('contacto_id') ? Number(query.get('contacto_id')) : null,
    producto_id: query.get('producto_id') ? Number(query.get('producto_id')) : null,
    cantidad: query.get('cantidad') ? Number(query.get('cantidad')) : 1,
    precio_base: query.get('precio_base') !== null ? Number(query.get('precio_base')) : null,
    presentacion_id: query.get('presentacion_id') ? Number(query.get('presentacion_id')) : null,
    auto_presentacion: query.get('auto_presentacion') === '1',
  }))
  .get('/api/producto-proveedor-presentaciones/resolver', ({ query }) => {
    const res = condSvc.resolverPresentacionParaProducto(
      query.get('producto_id') ? Number(query.get('producto_id')) : null,
      query.get('presentacion_id') ? Number(query.get('presentacion_id')) : null,
      query.get('cantidad') ? Number(query.get('cantidad')) : 0,
    );
    if (!res) return { presentacion: null, presentacion_id: null, presentacion_denominacion: '', cantidad_paquete: 1, cantidad_paquetes: 0, precio_paquete: 0 };
    const paq = Number(res.presentacion.cantidad_paquete) || 1;
    const cantNorm = condSvc.normalizarCantidadCompra(query.get('cantidad') ? Number(query.get('cantidad')) : 0, { cantidad_paquete: paq });
    return {
      presentacion: res.presentacion,
      tarifa_id: res.tarifa.id,
      ...res.snapshot,
      cantidad_normalizada: cantNorm,
      cantidad_paquetes: Number((cantNorm / paq).toFixed(4)),
    };
  })
  .get('/api/producto-proveedores/:id/presentaciones', ({ params }) => condSvc.listPresentacionesPorTarifa(Number(params.id)))
  .post('/api/producto-proveedores/:id/presentaciones', ({ params, body }) => ({ id: condSvc.createPresentacionProveedor({ ...(body || {}), producto_proveedor_id: Number(params.id) }) }))
  .put('/api/producto-proveedor-presentaciones/:id', ({ params, body }) => { orNotFound(condSvc.updatePresentacionProveedor(Number(params.id), body || {}), 'Presentación no encontrada'); return { ok: true }; })
  .del('/api/producto-proveedor-presentaciones/:id', ({ params }) => { orNotFound(condSvc.deletePresentacionProveedor(Number(params.id)), 'Presentación no encontrada'); return { ok: true }; });

mountCrud(router, '/api/terminos-pago', {
  list: (query) => condSvc.listTerminosPago({ solo_activos: query.get('solo_activos') === '1' }),
  create: (body) => condSvc.createTerminoPago(body),
  update: (id, body) => condSvc.updateTerminoPago(id, body),
  remove: (id) => condSvc.deleteTerminoPago(id),
  notFoundMsg: 'Término no encontrado',
});

mountCrud(router, '/api/metodos-pago', {
  list: (query) => condSvc.listMetodosPago({ solo_activos: query.get('solo_activos') === '1' }),
  create: (body) => condSvc.createMetodoPago(body),
  update: (id, body) => condSvc.updateMetodoPago(id, body),
  remove: (id) => condSvc.deleteMetodoPago(id),
  notFoundMsg: 'Método no encontrado',
});

mountCrud(router, '/api/listas-precios', {
  list: (query) => condSvc.listListasPrecios({ solo_activos: query.get('solo_activos') === '1' }),
  get: (id) => condSvc.getListaPrecioById(id),
  create: (body) => condSvc.createListaPrecio(body),
  update: (id, body) => condSvc.updateListaPrecio(id, body),
  remove: (id) => condSvc.deleteListaPrecio(id),
  notFoundMsg: 'Lista no encontrada',
});

mountCrud(router, '/api/producto-proveedores', {
  list: (query) => condSvc.listProductoProveedores({
    plantilla_id: query.get('plantilla_id') ? Number(query.get('plantilla_id')) : null,
    producto_id: query.get('producto_id') ? Number(query.get('producto_id')) : null,
    contacto_id: query.get('contacto_id') ? Number(query.get('contacto_id')) : null,
  }),
  create: (body) => condSvc.createProductoProveedor(body),
  update: (id, body) => condSvc.updateProductoProveedor(id, body),
  remove: (id) => condSvc.deleteProductoProveedor(id),
  notFoundMsg: 'Tarifa no encontrada',
});

export const handleVentasRoutes = router.handler();
