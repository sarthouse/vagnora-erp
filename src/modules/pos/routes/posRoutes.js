import { createRouter } from '../../../routes/http.js';
import { assertFinePermission } from '../../base/services/authService.js';
import {
  getContextoPos,
  listSesionesPos,
  getResumenSesionPos,
  abrirSesionPos,
  registrarMovimientoCajaPos,
  cerrarSesionPos,
  buscarProductosPos,
  buscarSerialPos,
  procesarVentaPos,
  listVentasSesionPos,
  anularVentaPos,
  notaCreditoPos,
  imprimirTicketPos,
  abrirCajonPos,
  listPendientesFacturaPos,
} from '../services/posService.js';

const router = createRouter();

router.get('/api/pos/contexto', ({ user }) => getContextoPos(user));
router.get('/api/pos/pendientes-factura', () => listPendientesFacturaPos());
router.get('/api/pos/serial', ({ query }) => buscarSerialPos(query.get('codigo') || ''));
router.get('/api/pos/productos', ({ query }) => buscarProductosPos({
  q: query.get('q') || '',
  lista_precio_id: Number(query.get('lista_precio_id')) || null,
  ubicacion_id: Number(query.get('ubicacion_id')) || null,
  limit: Number(query.get('limit')) || 30,
}));
router.get('/api/pos/sesiones', ({ query }) => listSesionesPos({ limit: Number(query.get('limit')) || 30 }));
router.post('/api/pos/sesiones/abrir', ({ body, user }) => abrirSesionPos(body, user));
router.get('/api/pos/sesiones/:id', ({ params }) => getResumenSesionPos(Number(params.id)));
router.get('/api/pos/sesiones/:id/ventas', ({ params }) => listVentasSesionPos(Number(params.id)));
router.post('/api/pos/sesiones/:id/movimientos', ({ params, body, user }) => registrarMovimientoCajaPos(Number(params.id), body, user));
router.post('/api/pos/sesiones/:id/cerrar', ({ params, body, user }) => cerrarSesionPos(Number(params.id), body, user), { status: 200 });
router.post('/api/pos/ventas', ({ body, user }) => procesarVentaPos(body, user));
router.post('/api/pos/ventas/:id/anular', ({ params, body, user }) => {
  assertFinePermission(user, 'ventas.anular', 'No tenés permiso para anular ventas (ventas.anular).');
  return anularVentaPos(Number(params.id), body || {}, user);
});
router.post('/api/pos/ventas/:id/nota-credito', ({ params, body, user }) => {
  assertFinePermission(user, 'ventas.anular', 'No tenés permiso para emitir notas de crédito (ventas.anular).');
  return notaCreditoPos(Number(params.id), body || {}, user);
});
router.post('/api/pos/ventas/:id/imprimir', ({ params, body, user }) => imprimirTicketPos(Number(params.id), body || {}, user));
router.post('/api/pos/caja/abrir-cajon', ({ body, user }) => abrirCajonPos(body || {}, user));

export const handlePosRoutes = router.handler();
