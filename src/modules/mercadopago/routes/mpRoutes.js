import { createRouter, json, parseBinaryBody } from '../../../routes/http.js';
import { runWithEmpresa } from '../../../core/empresaContext.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import {
  getMpConfig,
  saveMpConfig,
  listMpCuentas,
  deleteMpCuenta,
  testMpConnection,
  importarExtractoMp,
  sincronizarTodoMp,
  importarExtractoMpCsv,
  importarPagosMp,
  importarPagosMpCsv,
  importarExtractoMensualMpCsv,
  importarDetalleTransaccionesCsv,
  importarDetalleTransaccionesXlsx,
  cargarFacturaMensualServicioMp,
  cargarConstanciasSirtacMp,
  listMpResumenesMensuales,
  conciliarLiquidacionesAgrupadasMp,
  getMpResumenPyl,
  getMpFlujoLiberaciones,
  getMpAnalytics,
  listMpMovimientos,
  listMpPagos,
  sugerirVentaParaPago,
  vincularPagoAVenta,
  crearCobroDesdePagoMp,
  crearGastoDesdeOperacionMp,
  crearPreferenciaPagoMp,
  eliminarLinkPagoMp,
  getMpResumen,
  listMpSyncLogs,
  defaultMercadoPagoService,
  validarFirmaWebhookMp,
} from '../services/mpService.js';

const router = createRouter();

router.get('/api/mercadopago/cuentas', () => listMpCuentas());
router.post('/api/mercadopago/cuentas', ({ req, res, body, user }) => {
  if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'crear una cuenta de Mercado Pago' })) return;
  return saveMpConfig({ ...body, crear_cuenta: true }, user);
});
router.del('/api/mercadopago/cuentas/:id', ({ req, res, params, body, user }) => {
  if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'eliminar la cuenta de Mercado Pago' })) return;
  return deleteMpCuenta(Number(params.id), user);
});

router.get('/api/mercadopago/config', ({ query }) => getMpConfig({ unmask: false, cuenta_id: Number(query.get('cuenta_id')) || null }));
router.put('/api/mercadopago/config', ({ req, res, body, user }) => {
  if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'guardar credenciales de Mercado Pago' })) return;
  return saveMpConfig(body, user);
});
router.post('/api/mercadopago/config/test', ({ body }) => testMpConnection(body || {}), { status: 200 });

router.get('/api/mercadopago/movimientos', ({ query }) => listMpMovimientos({
  categoria: query.get('categoria') || null,
  sentido: query.get('sentido') || null,
  search: query.get('search') || '',
  desde: query.get('desde') || '',
  hasta: query.get('hasta') || '',
  limit: Number(query.get('limit') || 500),
  cuenta_id: Number(query.get('cuenta_id')) || null,
}));

router.get('/api/mercadopago/pagos', ({ query }) => listMpPagos({
  estado: query.get('estado') || null,
  search: query.get('search') || '',
  limit: Number(query.get('limit') || 500),
  cuenta_id: Number(query.get('cuenta_id')) || null,
}));

router.get('/api/mercadopago/pagos/:id/sugerencias', ({ params }) => sugerirVentaParaPago(Number(params.id)));
router.put('/api/mercadopago/pagos/:id/vincular-venta', ({ params, body, user }) => vincularPagoAVenta(Number(params.id), body?.venta_id, user));
router.post('/api/mercadopago/pagos/:id/crear-cobro', ({ params, body, user }) => crearCobroDesdePagoMp(Number(params.id), body || {}, user), { status: 200 });
router.post('/api/mercadopago/pagos/:id/crear-gasto', ({ params, body, user }) => crearGastoDesdeOperacionMp(Number(params.id), body || {}, user), { status: 200 });
router.post('/api/mercadopago/ventas/:id/crear-preferencia', ({ params, body, user }) => crearPreferenciaPagoMp(Number(params.id), body || {}, user), { status: 200 });
router.post('/api/mercadopago/ventas/:id/eliminar-link', ({ params, user }) => eliminarLinkPagoMp(Number(params.id), user), { status: 200 });

router.get('/api/mercadopago/resumen', ({ query }) => getMpResumen({
  desde: query.get('desde') || '',
  hasta: query.get('hasta') || '',
  cuenta_id: Number(query.get('cuenta_id')) || null,
}));

router.get('/api/mercadopago/logs', ({ query }) => listMpSyncLogs({ cuenta_id: Number(query.get('cuenta_id')) || null }));

router.post('/api/mercadopago/sync/extracto', ({ body, user }) => importarExtractoMp(body || {}, user), { status: 200 });
router.post('/api/mercadopago/sync/todo', ({ body, user }) => sincronizarTodoMp(body || {}, user), { status: 200 });
router.post('/api/mercadopago/sync/pagos', ({ body, user }) => importarPagosMp(body || {}, user), { status: 200 });
router.post('/api/mercadopago/extracto/importar-csv', ({ body, user }) => importarExtractoMpCsv(body || {}, user), { status: 200, maxBytes: 10 * 1024 * 1024 });
router.post('/api/mercadopago/pagos/importar-csv', ({ body, user }) => importarPagosMpCsv(body || {}, user), { status: 200, maxBytes: 10 * 1024 * 1024 });
router.post('/api/mercadopago/extracto-mensual/importar-csv', ({ body, user }) => importarExtractoMensualMpCsv(body || {}, user), { status: 200, maxBytes: 10 * 1024 * 1024 });
router.post('/api/mercadopago/transacciones/importar-csv', ({ body, user }) => importarDetalleTransaccionesCsv(body || {}, user), { status: 200, maxBytes: 25 * 1024 * 1024 });
router.post('/api/mercadopago/transacciones/importar-xlsx', ({ body, user }) => importarDetalleTransaccionesXlsx(body || {}, user), { status: 200, maxBytes: 25 * 1024 * 1024 });
router.post('/api/mercadopago/facturas/cargar', ({ body, user }) => cargarFacturaMensualServicioMp(body || {}, user), { status: 200 });
router.post('/api/mercadopago/constancias/sirtac', ({ body, user }) => cargarConstanciasSirtacMp(body || {}, user), { status: 200 });
router.get('/api/mercadopago/resumenes', ({ query }) => listMpResumenesMensuales({ cuenta_id: Number(query.get('cuenta_id')) || null }));
router.get('/api/mercadopago/resumen/pyl', ({ query }) => getMpResumenPyl({
  desde: query.get('desde') || '',
  hasta: query.get('hasta') || '',
  cuenta_id: Number(query.get('cuenta_id')) || null,
}));
router.get('/api/mercadopago/analytics', ({ query }) => getMpAnalytics({
  desde: query.get('desde') || '',
  hasta: query.get('hasta') || '',
  cuenta_id: Number(query.get('cuenta_id')) || null,
  agrupacion: query.get('agrupacion') || 'dia',
  dias: Number(query.get('dias')) || null,
}));
router.get('/api/mercadopago/flujo-liberaciones', ({ query }) => getMpFlujoLiberaciones({
  dias: Number(query.get('dias') || 30),
  cuenta_id: Number(query.get('cuenta_id')) || null,
  desde: query.get('desde') || '',
}));
router.post('/api/mercadopago/conciliacion/agrupada', ({ body, user }) => conciliarLiquidacionesAgrupadasMp(body || {}, user), { status: 200 });

export const handleMpRoutes = router.handler();

/**
 * Webhook público de notificaciones de Mercado Pago: sin sesión, montado
 * antes del gate (ver api.js). Valida la firma HMAC x-signature contra el
 * secreto de firma de alguna cuenta activa y procesa el pago puntual.
 */
export async function handlePublicMpNotificacionesRoutes(req, res, pathname) {
  if (!/^\/api\/mercadopago\/notificaciones$/.test(String(pathname || '')) || req.method !== 'POST') return false;
  const url = new URL(req.url || '/', 'http://localhost');
  let body = {};
  try {
    const raw = await parseBinaryBody(req).catch(() => Buffer.alloc(0));
    body = JSON.parse(raw.toString('utf8') || '{}');
  } catch { body = {}; }
  const tipo = String(body?.type || url.searchParams.get('type') || 'payment');
  const paymentId = String(body?.data?.id || body?.id || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
  if (!paymentId || !['payment', 'payments'].includes(tipo)) {
    json(res, 200, { ok: true, ignored: true });
    return true;
  }
  const sigHeader = String(req.headers['x-signature'] || '');
  const ts = (sigHeader.match(/ts=([^,]+)/) || [])[1] || '';
  const v1 = (sigHeader.match(/v1=([^,]+)/) || [])[1] || '';
  const requestId = String(req.headers['x-request-id'] || '');
  const cuentas = defaultMercadoPagoService.cuentasConFirma();
  if (!cuentas.length) {
    json(res, 401, { error: 'Webhook no configurado' });
    return true;
  }
  const cuenta = cuentas.find((c) => validarFirmaWebhookMp(c.secreto, paymentId, requestId, ts, v1));
  if (!cuenta) {
    json(res, 401, { error: 'Firma inválida' });
    return true;
  }
  try {
    const resultado = await runWithEmpresa(Number(cuenta.empresa_id || 1), async () => defaultMercadoPagoService.procesarNotificacionPago(paymentId, cuenta.id));
    json(res, 200, { ok: true, ...resultado });
  } catch (err) {
    json(res, err.status || 502, { error: err.message });
  }
  return true;
}
