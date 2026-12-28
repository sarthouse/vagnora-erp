import { json, createRouter, orNotFound, parseBinaryBody } from '../../../routes/http.js';
import { runWithEmpresa } from '../../../core/empresaContext.js';
import { requirePasswordConfirmation, checkRateLimit } from '../../../middlewares/security.js';
import {
  getWooConfig,
  saveWooConfig,
  listWooTiendas,
  deleteWooTienda,
  testWooConnection,
  importarPedidos,
  importarClientes,
  importarProductos,
  importarCupones,
  importarCategoriasWoo,
  listWooCategorias,
  mapearWooCategoria,
  importarMetodosEnvio,
  importarMetodosPago,
  exportarProductoAWoo,
  syncStockWoo,
  reconciliarStockWoo,
  syncPreciosWoo,
  runWooPollingCycleForCurrentDb,
  sincronizarTodoWoo,
  listWooPedidos,
  listWooProductos,
  listWooClientes,
  listWooCupones,
  listWooDescuentos,
  listWooMetodosEnvio,
  updateWooMetodoEnvio,
  listWooMetodosPago,
  updateWooMetodoPago,
  listWooSyncLogs,
  importarPedidosMock,
  limpiarPedidosMock,
  reprocesarPedidosErrorWoo,
  crearVentaDesdePedidoWoo,
  crearVentasHistoricasWoo,
  getWooAnalytics,
  getWooCurvaAsistente,
  getWooPedidoDetalle,
  updateWooPedidoEstado,
  getWooPedidoNotes,
  addWooPedidoNote,
  importarProductoDesdeWoo,
  importarProductosDesdeWooMasivo,
  sincronizarProductosMasivo,
  getWooProductoDetalle,
  vincularProductoWoo,
  desvincularProductoWoo,
  procesarPedidoWoo,
  tiendasWooConSecretoWebhook,
  validarFirmaWebhookWoo,
  listTiendasGlobalesWoo,
  saveTiendaGlobalWoo,
  migrarTiendasWooAGlobal,
  despacharPedidoGlobal,
  crearVentasMasivoWoo,
  desvincularVentaPedidoWoo,
  liberarReservaPedidoWoo,
} from '../services/wooService.js';
import { hasPermission } from '../../base/services/authService.js';

function exigirSistemaConfig(user) {
  if (!hasPermission(user, 'sistema.config')) {
    const err = new Error('La tienda global compartida exige el permiso de configuración del sistema.');
    err.status = 403;
    throw err;
  }
}

const router = createRouter()
  .get('/api/woo/tiendas', () => listWooTiendas())
  .post('/api/woo/tiendas', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'crear tienda de WooCommerce' })) return;
    return saveWooConfig({ ...body, crear_tienda: true }, user);
  })
  .del('/api/woo/tiendas/:id', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'eliminar la tienda de WooCommerce' })) return;
    return deleteWooTienda(Number(params.id), user);
  })
  .get('/api/woo/config', ({ query }) => getWooConfig({ unmask: false, tienda_id: Number(query.get('tienda_id')) || null }))
  .put('/api/woo/config', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'guardar credenciales de WooCommerce' })) return;
    return saveWooConfig(body, user);
  })
  .post('/api/woo/config/test', ({ body }) => testWooConnection(body?.tienda_id || null), { status: 200 })

  // Tienda global compartida (§40): una sola conexión por tienda física;
  // las credenciales se rotan una vez y solo con permiso de sistema.
  .get('/api/woo/tiendas-globales', () => listTiendasGlobalesWoo())
  .post('/api/woo/tiendas-globales', ({ body, user }) => { exigirSistemaConfig(user); return saveTiendaGlobalWoo(body || {}, user); }, { status: 200 })
  .put('/api/woo/tiendas-globales/:id', ({ params, body, user }) => { exigirSistemaConfig(user); return saveTiendaGlobalWoo({ ...(body || {}), id: Number(params.id) }, user); })
  .post('/api/woo/tiendas-globales/migrar', ({ user }) => { exigirSistemaConfig(user); return migrarTiendasWooAGlobal(user); }, { status: 200 })

  .post('/api/woo/sync/todo', ({ body, user }) => sincronizarTodoWoo(body || {}, user), { status: 200 })
  .post('/api/woo/sync/pedidos', ({ body, user }) =>
    body?.polling ? runWooPollingCycleForCurrentDb({ force: true }) : importarPedidos(body || {}, user), { status: 200 })
  .post('/api/woo/sync/clientes', ({ body, user }) => importarClientes(body || {}, user), { status: 200 })
  .post('/api/woo/sync/productos', ({ body, user }) => importarProductos(body || {}, user), { status: 200 })
  .post('/api/woo/sync/stock', ({ body, user }) => syncStockWoo(body?.producto_ids || null, user, body?.tienda_id || null), { status: 200 })
  .post('/api/woo/reconciliar-stock', ({ body, user }) => reconciliarStockWoo({ corregir: Boolean(body?.corregir), tienda_id: body?.tienda_id || null }, user), { status: 200 })
  .post('/api/woo/sync/precios', ({ body, user }) => syncPreciosWoo(body?.producto_ids || null, user, body?.tienda_id || null), { status: 200 })
  .post('/api/woo/sync/cupones', ({ body, user }) => importarCupones(body || {}, user), { status: 200 })
  .post('/api/woo/sync/categorias', ({ body, user }) => importarCategoriasWoo(body || {}, user), { status: 200 })
  .post('/api/woo/sync/metodos-envio', ({ user }) => importarMetodosEnvio(user), { status: 200 })
  .post('/api/woo/sync/metodos-pago', ({ user }) => importarMetodosPago(user), { status: 200 })

  .post('/api/woo/productos/importar-erp-masivo', ({ body, user }) => importarProductosDesdeWooMasivo(body?.ids || null, user), { status: 200 })
  .post('/api/woo/productos/sincronizar-masivo', ({ body, user }) => sincronizarProductosMasivo(body || {}, user), { status: 200 })
  .post('/api/woo/productos/:id/importar-erp', ({ params, user }) => importarProductoDesdeWoo(Number(params.id), user), { status: 200 })
  .post('/api/woo/productos/:id/sincronizar', ({ params, user }) => sincronizarProductosMasivo({ producto_ids: [Number(params.id)] }, user), { status: 200 })
  .post('/api/woo/productos/:id/exportar', ({ params, user }) => exportarProductoAWoo(Number(params.id), user), { status: 200 })
  .put('/api/woo/productos/:id/vincular', ({ params, body, user }) => vincularProductoWoo(Number(params.id), Number(body?.producto_id), user))
  .del('/api/woo/productos/:id/vincular', ({ params, user }) => desvincularProductoWoo(Number(params.id), user))
  .get('/api/woo/productos/:id', ({ params }) => orNotFound(getWooProductoDetalle(Number(params.id)), 'Producto WooCommerce no encontrado'))
  .get('/api/woo/productos', () => listWooProductos())

  .get('/api/woo/analytics', ({ query }) => getWooAnalytics({
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
    incluir_mock: query.get('incluir_mock') === '1',
    tienda_id: Number(query.get('tienda_id')) || null,
    agrupacion: query.get('agrupacion') || 'dia',
    dias: Number(query.get('dias')) || null,
    q: query.get('q') || '',
    categoria: query.get('categoria') || '',
    categoria_erp_id: Number(query.get('categoria_erp_id')) || null,
  }))

  .get('/api/woo/analytics/curva', ({ query }) => getWooCurvaAsistente({
    incluir_mock: query.get('incluir_mock') === '1',
    tienda_id: Number(query.get('tienda_id')) || null,
    q: query.get('q') || '',
    categoria: query.get('categoria') || '',
    categoria_erp_id: Number(query.get('categoria_erp_id')) || null,
    ventana_dias: Number(query.get('ventana_dias')) || 90,
    objetivo_dias: Number(query.get('objetivo_dias')) || 45,
  }))

  .post('/api/woo/pedidos/mock/clear', ({ body }) => limpiarPedidosMock({ tienda_id: body?.tienda_id || null }), { status: 200 })
  .post('/api/woo/pedidos/mock', ({ body, user }) => importarPedidosMock(body?.pedidos || body || [], user, { tienda_id: body?.tienda_id || null }), { status: 200 })
  .post('/api/woo/pedidos/reprocesar-errores', ({ body, user }) => reprocesarPedidosErrorWoo(user, { tienda_id: body?.tienda_id || null }), { status: 200 })
  .post('/api/woo/pedidos/:id/crear-venta', ({ params, body, user }) => crearVentaDesdePedidoWoo(Number(params.id), user, body || {}), { status: 200 })
  .post('/api/woo/pedidos/:id/desvincular-venta', ({ params, user }) => desvincularVentaPedidoWoo(Number(params.id), user), { status: 200 })
  .post('/api/woo/pedidos/:id/liberar-reserva', ({ params, user }) => liberarReservaPedidoWoo(Number(params.id), user), { status: 200 })
  .post('/api/woo/pedidos/crear-ventas-masivo', ({ body, user }) => crearVentasMasivoWoo({ pedido_ids: body?.pedido_ids || [], preview: Boolean(body?.preview), opts: body?.opts || {} }, user), { status: 200 })
  .post('/api/woo/pedidos/crear-ventas-historicas', ({ body, user }) => crearVentasHistoricasWoo({ tienda_id: body?.tienda_id || null, preview: Boolean(body?.preview) }, user), { status: 200 })
  .put('/api/woo/pedidos/:id/estado', ({ params, body, user }) => updateWooPedidoEstado(Number(params.id), body?.status, { sync_woo: Boolean(body?.sync_woo) }, user))
  .get('/api/woo/pedidos/:id/notes', ({ params }) => getWooPedidoNotes(Number(params.id)))
  .post('/api/woo/pedidos/:id/notes', ({ params, body, user }) => addWooPedidoNote(Number(params.id), body || {}, user), { status: 200 })
  .get('/api/woo/pedidos/:id', ({ params }) => orNotFound(getWooPedidoDetalle(Number(params.id)), 'Pedido no encontrado'))
  .get('/api/woo/pedidos', ({ query }) => listWooPedidos({
    tienda_id: Number(query.get('tienda_id')) || null,
    limit: query.get('limit') ? Number(query.get('limit')) : null,
    offset: query.get('offset') ? Number(query.get('offset')) : null,
    facturacion: query.get('facturacion') || undefined,
  }))

  .get('/api/woo/clientes', ({ query }) => listWooClientes({ tienda_id: Number(query.get('tienda_id')) || null }))
  .get('/api/woo/cupones', ({ query }) => listWooCupones({ tienda_id: Number(query.get('tienda_id')) || null }))
  .get('/api/woo/categorias', ({ query }) => listWooCategorias({ tienda_id: Number(query.get('tienda_id')) || null }))
  .put('/api/woo/categorias/:id/mapear', ({ params, body, user }) => mapearWooCategoria(Number(params.id), body?.erp_categoria_id ?? null, user))
  .get('/api/woo/descuentos', ({ query }) => listWooDescuentos({ tienda_id: Number(query.get('tienda_id')) || null }))
  .get('/api/woo/metodos-envio', ({ query }) => listWooMetodosEnvio({ tienda_id: Number(query.get('tienda_id')) || null }))
  .put('/api/woo/metodos-envio/:id', ({ params, body, user }) => updateWooMetodoEnvio(Number(params.id), body, user))
  .get('/api/woo/metodos-pago', ({ query }) => listWooMetodosPago({ tienda_id: Number(query.get('tienda_id')) || null }))
  .put('/api/woo/metodos-pago/:id', ({ params, body, user }) => updateWooMetodoPago(Number(params.id), body, user))
  .get('/api/woo/logs', ({ query }) => listWooSyncLogs({ tienda_id: Number(query.get('tienda_id')) || null }));

const dispatch = router.handler();

export async function handleWooRoutes(req, res, pathname, user) {
  if (!pathname.startsWith('/api/woo')) return false;
  if (await dispatch(req, res, pathname, user)) return true;
  json(res, 404, { error: 'Endpoint WooCommerce no encontrado' });
  return true;
}

/**
 * Webhook público de WooCommerce: sin sesión, montado antes del gate (ver
 * api.js). Valida la firma HMAC-SHA256 (base64) del cuerpo crudo contra el
 * secreto del webhook de alguna tienda activa y procesa el pedido avisado.
 * El polling sigue como respaldo (Woo no garantiza la entrega).
 */
export async function handlePublicWooNotificacionesRoutes(req, res, pathname) {
  if (!/^\/api\/woocommerce\/notificaciones$/.test(String(pathname || '')) || req.method !== 'POST') return false;
  const rl = checkRateLimit(req, 'woo-webhook', { max: 120, windowMs: 60000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    json(res, 429, { error: `Demasiadas solicitudes. Probá en ${rl.retryAfterSec}s.` });
    return true;
  }
  const raw = await parseBinaryBody(req).catch(() => Buffer.alloc(0));
  const topic = String(req.headers['x-wc-webhook-topic'] || '');
  const firma = String(req.headers['x-wp-webhook-signature'] || '');
  const tiendas = tiendasWooConSecretoWebhook();
  if (!tiendas.length) {
    json(res, 401, { error: 'Webhook no configurado' });
    return true;
  }
  const tienda = tiendas.find((t) => validarFirmaWebhookWoo(t.secreto, raw, firma));
  if (!tienda) {
    json(res, 401, { error: 'Firma inválida' });
    return true;
  }
  if (!topic.startsWith('order.') || topic === 'order.deleted') {
    json(res, 200, { ok: true, ignored: true });
    return true;
  }
  let pedido = null;
  try { pedido = JSON.parse(raw.toString('utf8') || 'null'); } catch { pedido = null; }
  if (!pedido?.id) {
    json(res, 400, { error: 'El aviso no trae un pedido válido.' });
    return true;
  }
  try {
    const resultado = tienda.global_id
      ? despacharPedidoGlobal(pedido, tienda.global_id, null, {})
      : await runWithEmpresa(Number(tienda.empresa_id || 1), async () => {
        const cfg = getWooConfig({ unmask: true, tienda_id: tienda.id });
        return procesarPedidoWoo(pedido, cfg, null, {});
      });
    json(res, 200, { ok: true, ...(resultado && typeof resultado === 'object' ? resultado : {}) });
  } catch (err) {
    json(res, err.status || 502, { error: err.message });
  }
  return true;
}
