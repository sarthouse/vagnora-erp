import { createRouter } from '../../../routes/http.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import {
  getMeliConfig,
  saveMeliConfig,
  listMeliTiendas,
  deleteMeliTienda,
  getMeliOAuthUrl,
  exchangeMeliOAuthCode,
  testMeliConnection,
  importarPublicacionesMeli,
  importarOrdenesMeli,
  crearVentaDesdeOrdenMeli,
  reprocesarOrdenesErrorMeli,
  runMeliPollingCycleForCurrentDb,
  sincronizarTodoMeli,
  syncStockPreciosMeli,
  listMeliOrdenes,
  getMeliAnalytics,
  listMeliPublicaciones,
  vincularPublicacionMeli,
  desvincularPublicacionMeli,
  simularCargoVentaMeli,
  listMeliSyncLogs,
  subirComprobanteFiscalMeli,
  borrarComprobanteFiscalMeli,
  subirComprobanteFiscalDesdeOrden,
  borrarComprobanteFiscalDesdeOrden,
  estadoFacturaFiscalMeli,
} from '../services/meliService.js';

const router = createRouter();

router.get('/api/meli/tiendas', () => listMeliTiendas());
router.post('/api/meli/tiendas', ({ req, res, body, user }) => {
  if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'crear cuenta de Mercado Libre' })) return;
  return saveMeliConfig({ ...body, crear_tienda: true }, user);
});
router.del('/api/meli/tiendas/:id', ({ req, res, params, body, user }) => {
  if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'eliminar la cuenta de Mercado Libre' })) return;
  return deleteMeliTienda(Number(params.id), user);
});

router.get('/api/meli/config', ({ query }) => getMeliConfig({ unmask: false, tienda_id: Number(query.get('tienda_id')) || null }) || {});
router.put('/api/meli/config', ({ req, res, body, user }) => {
  if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'guardar credenciales de Mercado Libre' })) return;
  return saveMeliConfig(body, user);
});
router.post('/api/meli/config/test', ({ body }) => testMeliConnection(body?.tienda_id || null), { status: 200 });

router.get('/api/meli/oauth/url', () => ({ url: getMeliOAuthUrl() }));
router.post('/api/meli/oauth/exchange', ({ body, user }) => exchangeMeliOAuthCode(body.code, user), { status: 200 });
router.get('/api/meli/oauth/callback', async ({ query, res, user }) => {
  const code = query.get('code');
  if (!code) { const e = new Error('Falta parámetro code de Mercado Libre'); e.status = 400; throw e; }
  await exchangeMeliOAuthCode(code, user);
  res.writeHead(302, { Location: '/mercadolibre?oauth=ok' });
  res.end();
});

router.get('/api/meli/analytics', ({ query }) => getMeliAnalytics({
  desde: query.get('desde') || '',
  hasta: query.get('hasta') || '',
  tienda_id: Number(query.get('tienda_id')) || null,
  agrupacion: query.get('agrupacion') || 'dia',
  dias: Number(query.get('dias')) || null,
}));
router.get('/api/meli/ordenes', ({ query }) => listMeliOrdenes({ tienda_id: Number(query.get('tienda_id')) || null }));
router.post('/api/meli/ordenes/:id/crear-venta', ({ params, user }) => crearVentaDesdeOrdenMeli(Number(params.id), user), { status: 200 });
router.post('/api/meli/ordenes/:id/factura-fiscal/subir', ({ params, user }) => subirComprobanteFiscalDesdeOrden(Number(params.id), user), { status: 200 });
router.post('/api/meli/ordenes/:id/factura-fiscal/bajar', ({ params, user }) => borrarComprobanteFiscalDesdeOrden(Number(params.id), user), { status: 200 });
router.get('/api/meli/factura-fiscal/estado', ({ query }) => estadoFacturaFiscalMeli(Number(query.get('venta_id')) || 0));
router.post('/api/meli/factura-fiscal/subir', ({ body, user }) => subirComprobanteFiscalMeli(Number(body?.venta_id) || 0, user), { status: 200 });
router.post('/api/meli/factura-fiscal/bajar', ({ body, user }) => borrarComprobanteFiscalMeli(Number(body?.venta_id) || 0, user), { status: 200 });
router.post('/api/meli/ordenes/reprocesar-errores', ({ body, user }) => reprocesarOrdenesErrorMeli(user, { tienda_id: body?.tienda_id || null }), { status: 200 });
router.get('/api/meli/publicaciones', ({ query }) => listMeliPublicaciones({ tienda_id: Number(query.get('tienda_id')) || null }));
router.put('/api/meli/publicaciones/:id/vincular', ({ params, body, user }) => vincularPublicacionMeli(Number(params.id), body.producto_id, user));
router.del('/api/meli/publicaciones/:id/vincular', ({ params, user }) => desvincularPublicacionMeli(Number(params.id), user));
router.get('/api/meli/publicaciones/:id/cargo', ({ params, query }) => {
  const price = query.get('price');
  return simularCargoVentaMeli(Number(params.id), price ? Number(price) : null);
});
router.get('/api/meli/logs', ({ query }) => listMeliSyncLogs({ tienda_id: Number(query.get('tienda_id')) || null }));

router.post('/api/meli/sync/publicaciones', ({ body, user }) => importarPublicacionesMeli(body, user), { status: 200 });
router.post('/api/meli/sync/todo', ({ body, user }) => sincronizarTodoMeli(body || {}, user), { status: 200 });
router.post('/api/meli/sync/ordenes', ({ body, user }) => (
  body.polling ? runMeliPollingCycleForCurrentDb({ force: true }) : importarOrdenesMeli(body, user)
), { status: 200 });
router.post('/api/meli/sync/stock', ({ body, user }) => syncStockPreciosMeli(body.producto_ids || null, { syncStock: true, syncPrice: false }, user), { status: 200 });
router.post('/api/meli/sync/precios', ({ body, user }) => syncStockPreciosMeli(body.producto_ids || null, { syncStock: false, syncPrice: true }, user), { status: 200 });

export const handleMeliRoutes = router.handler();
