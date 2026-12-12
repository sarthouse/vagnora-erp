import * as compraSvc from '../services/compraService.js';
import * as ocSvc from '../services/ordenCompraService.js';
import * as afipSvc from '../../afip/services/afipService.js';
import { contactoRepo } from '../../contactos/services/contactoService.js';
import { createRouter, mountCrud, orNotFound, parsePaginationParams, handlePdfPrint } from '../../../routes/http.js';
import { generateOrdenCompraPdf } from '../print/ordenCompraPdfService.js';
import { generateCompraPdf } from '../print/compraPdfService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { assertFinePermission } from '../../base/services/authService.js';

const router = createRouter();

router.post('/api/print/orden-compra-pdf', async ({ req, res }) => {
  await handlePdfPrint(req, res, generateOrdenCompraPdf, b => `OrdenCompra_${b.orden?.numero || 'oc'}.pdf`, getEmpresaConfig);
});

router.post('/api/print/compra-pdf', async ({ req, res }) => {
  await handlePdfPrint(req, res, generateCompraPdf, b => `Compra_${b.compra?.numero || 'compra'}.pdf`, getEmpresaConfig);
});

router.get('/api/print/compra/:id/pdf', async ({ res, params }) => {
  try {
    const data = compraSvc.getCompraById(Number(params.id));
    if (!data?.compra) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Compra no encontrada' })); return; }
    const buf = generateCompraPdf({ compra: data.compra, lineas: data.lineas || [], impuestos: data.impuestos || [] }, getEmpresaConfig());
    const safeName = `Compra_${String(data.compra.numero || data.compra.id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`;
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${safeName}"`, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
    res.end(buf);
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
router.post('/api/compras/:id/anular', ({ params, user }) => { assertFinePermission(user, 'compras.anular', 'No tenés permiso para anular compras (compras.anular).'); orNotFound(compraSvc.anularCompra(Number(params.id), user), 'Compra no encontrada'); return { ok: true }; }, { status: 200 });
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
router.put('/api/ordenes-compra/lineas/:id', ({ params, body, user }) => { orNotFound(ocSvc.updateOrdenCompraLinea(Number(params.id), body, user), 'Línea de OC no encontrada'); return { ok: true }; });
router.del('/api/ordenes-compra/lineas/:id', ({ params, user }) => { orNotFound(ocSvc.deleteOrdenCompraLinea(Number(params.id), user), 'Línea de OC no encontrada'); return { ok: true }; });
router.post('/api/ordenes-compra/:id/lineas', ({ params, body, user }) => ({ id: ocSvc.addOrdenCompraLinea(Number(params.id), body, user) }));
router.post('/api/ordenes-compra/:id/enviar', ({ params, user }) => { orNotFound(ocSvc.enviarOrdenCompra(Number(params.id), user), 'Orden de Compra no encontrada'); return { ok: true }; }, { status: 200 });
router.post('/api/ordenes-compra/:id/cancelar', ({ params, user }) => { orNotFound(ocSvc.cancelarOrdenCompra(Number(params.id), user), 'Orden de Compra no encontrada'); return { ok: true }; }, { status: 200 });
router.post('/api/ordenes-compra/:id/convertir-compra', ({ params, body, user }) => ocSvc.convertirOrdenCompraACompra(Number(params.id), body, user));

mountCrud(router, '/api/ordenes-compra', {
  list: (qs) => ocSvc.listOrdenesCompra({ proveedor_id: qs.get('proveedor_id') || undefined, estado: qs.get('estado') || undefined }),
  get: (id) => ocSvc.getOrdenCompraById(id),
  create: (b, u) => ocSvc.createOrdenCompra(b, u),
  update: (id, b, u) => ocSvc.updateOrdenCompra(id, b, u),
  remove: (id) => ocSvc.deleteOrdenCompra(id),
  notFoundMsg: 'Orden de Compra no encontrada',
});

export const handleComprasRoutes = router.handler();
