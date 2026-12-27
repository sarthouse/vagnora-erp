import * as compraSvc from '../services/compraService.js';
import * as ocSvc from '../services/ordenCompraService.js';
import * as afipSvc from '../../afip/services/afipService.js';
import { contactoRepo } from '../../contactos/services/contactoService.js';
import { createRouter, mountCrud, orNotFound, parsePaginationParams, handlePdfPrint, sendPdf } from '../../../routes/http.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specCompra, specOrdenCompra, detalleDesdeSnapshotCompra, detalleDesdeSnapshotOc } from '../print/compraDeclarativo.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { assertFinePermission } from '../../base/services/authService.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';

const router = createRouter();



router.get('/api/print/compra/:id/pdf', async ({ res, params }) => {
  try {
    const id = Number(params.id);
    let data = compraSvc.getCompraById(id);
    if (!data?.compra) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Compra no encontrada' })); return; }
    if (data.compra.estado === 'Confirmado' && !data.compra.snapshot_json) {
      compraSvc.congelarSnapshotCompra(id);
      data = compraSvc.getCompraById(id);
    }
    const snap = detalleDesdeSnapshotCompra(data.compra.snapshot_json, data.compra.estado);
    const empCfg = getEmpresaConfig();
    const spec = specCompra(snap || { ...data, estadoActual: data.compra.estado }, empCfg);
    return sendPdf(res, renderDocument(spec, empCfg), `Compra_${String(data.compra.numero || id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});

router.get('/api/print/orden-compra/:id/pdf', async ({ res, params }) => {
  try {
    const id = Number(params.id);
    let data = ocSvc.getOrdenCompraById(id);
    if (!data?.orden) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Orden de compra no encontrada' })); return; }
    if (data.orden.estado !== 'Borrador' && !data.orden.snapshot_json) {
      ocSvc.congelarSnapshotOrdenCompra(id);
      data = ocSvc.getOrdenCompraById(id);
    }
    const snap = detalleDesdeSnapshotOc(data.orden.snapshot_json, data.orden.estado);
    const empCfg = getEmpresaConfig();
    const spec = specOrdenCompra(snap || { ...data, estadoActual: data.orden.estado }, empCfg);
    return sendPdf(res, renderDocument(spec, empCfg), `OrdenCompra_${String(data.orden.numero || id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});

// Compras
router.post('/api/compras/constatar', ({ body }) => {
  let cuitEmisor = body.cuit_emisor || body.cuit || '';
  if (!cuitEmisor && body.contacto_id) cuitEmisor = contactoRepo.findById(Number(body.contacto_id))?.cuit || '';
  return afipSvc.constatarComprobanteAfip({
    cuitEmisor,
    tipoComprobante: body.tipo_comprobante,
    numero: body.numero,
    puntoVenta: body.punto_venta,
    fecha: body.fecha,
    total: body.total,
    cae: body.cae,
    cbteModo: body.cbte_modo || 'CAE',
  });
}, { status: 200 });

router.post('/api/compras/:id/constatar', ({ params }) => afipSvc.constatarCompraAfip(Number(params.id)), { status: 200 });
router.post('/api/compras/:id/confirmar', ({ params, body, user }) => { orNotFound(compraSvc.confirmarCompra(Number(params.id), body, user), 'Compra no encontrada'); return { ok: true }; }, { status: 200 });
router.post('/api/compras/:id/archivar', ({ params, body, user }) => { orNotFound(compraSvc.archivarCompra(Number(params.id), body.archivado !== false, user), 'Compra no encontrada'); return { ok: true }; }, { status: 200 });
router.post('/api/compras/:id/anular', ({ req, res, params, body, user }) => { assertFinePermission(user, 'compras.anular', 'No tenés permiso para anular compras (compras.anular).'); if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'anular la compra' })) return; orNotFound(compraSvc.anularCompra(Number(params.id), user), 'Compra no encontrada'); return { ok: true }; }, { status: 200 });
router.post('/api/compras/:id/nota-credito', ({ params, body, user }) => { assertFinePermission(user, 'compras.anular', 'No tenés permiso para emitir notas de crédito de compras (compras.anular).'); return { id: compraSvc.generarNotaCreditoDesdeCompra(Number(params.id), body, user) }; });

mountCrud(router, '/api/compras', {
  list: (qs) => compraSvc.listCompras({
    contacto_id: qs.get('contacto_id') || qs.get('proveedor_id') || undefined,
    estado: qs.get('estado') || undefined,
    desde: qs.get('desde') || undefined,
    hasta: qs.get('hasta') || undefined,
    clase: qs.get('clase') || undefined,
    pagination: parsePaginationParams(qs),
    incluir_archivadas: qs.get('archivadas') === '1',
  }),
  get: (id) => compraSvc.getCompraById(id),
  create: (b, u) => compraSvc.createCompra(b, u),
  update: (id, b, u) => compraSvc.updateCompra(id, b, u),
  remove: (id) => { compraSvc.deleteCompra(id); return true; },
  notFoundMsg: 'Compra no encontrada',
});

// Órdenes de Compra (OC)
router.put('/api/compras/:id/lineas-orden', ({ params, body, user }) => ({ ok: compraSvc.reordenarLineasCompra(Number(params.id), body?.ids || [], user) }));
router.put('/api/ordenes-compra/:id/lineas-orden', ({ params, body, user }) => ({ ok: ocSvc.reordenarLineasOrdenCompra(Number(params.id), body?.ids || [], user) }));
router.put('/api/ordenes-compra/lineas/:id', ({ params, body, user }) => { orNotFound(ocSvc.updateOrdenCompraLinea(Number(params.id), body, user), 'Línea de OC no encontrada'); return { ok: true }; });
router.del('/api/ordenes-compra/lineas/:id', ({ params, user }) => { orNotFound(ocSvc.deleteOrdenCompraLinea(Number(params.id), user), 'Línea de OC no encontrada'); return { ok: true }; });
router.post('/api/ordenes-compra/:id/lineas', ({ params, body, user }) => ({ id: ocSvc.addOrdenCompraLinea(Number(params.id), body, user) }));
router.post('/api/ordenes-compra/:id/enviar', ({ params, user }) => { orNotFound(ocSvc.enviarOrdenCompra(Number(params.id), user), 'Orden de Compra no encontrada'); return { ok: true, estado: ocSvc.getOrdenCompraById(Number(params.id))?.orden?.estado || null }; }, { status: 200 });
router.post('/api/ordenes-compra/:id/cancelar', ({ params, user }) => { orNotFound(ocSvc.cancelarOrdenCompra(Number(params.id), user), 'Orden de Compra no encontrada'); return { ok: true }; }, { status: 200 });
router.post('/api/ordenes-compra/:id/convertir-compra', ({ params, body, user }) => ocSvc.convertirOrdenCompraACompra(Number(params.id), body, user));
router.post('/api/ordenes-compra/desde-pronostico', async ({ body, user }) => ({ id: await ocSvc.generarOrdenDesdePronostico(body || {}, user) }), { status: 201 });

mountCrud(router, '/api/ordenes-compra', {
  list: (qs) => ocSvc.listOrdenesCompra({ proveedor_id: qs.get('proveedor_id') || undefined, estado: qs.get('estado') || undefined }),
  get: (id) => ocSvc.getOrdenCompraById(id),
  create: (b, u) => ocSvc.createOrdenCompra(b, u),
  update: (id, b, u) => ocSvc.updateOrdenCompra(id, b, u),
  remove: (id) => ocSvc.deleteOrdenCompra(id),
  notFoundMsg: 'Orden de Compra no encontrada',
});

export const handleComprasRoutes = router.handler();
