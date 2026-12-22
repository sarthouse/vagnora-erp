import { createRouter, orNotFound, sendPdf } from '../../../routes/http.js';
import { renderHojaRutaPdf } from '../print/flotasDeclarativo.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { defaultFlotasService } from '../services/flotasService.js';
import { defaultLogisticaProviderService } from '../services/logisticaProviderService.js';
import { hasPermission } from '../../base/services/authService.js';

const svc = defaultFlotasService;

const router = createRouter()
  .get('/api/print/hoja-ruta/:id/pdf', ({ params, res }) => {
    const hoja = orNotFound(svc.getHoja(Number(params.id)), 'Hoja de ruta no encontrada');
    const empCfg = (() => { try { return getEmpresaConfig() || {}; } catch { return {}; } })();
    return sendPdf(res, renderHojaRutaPdf(hoja, empCfg), `HojaRuta_${hoja.numero || params.id}.pdf`);
  })
  // Vehículos
  .get('/api/flotas/vehiculos', ({ query }) => svc.listVehiculos({ soloActivos: query.get('activos') === '1' }))
  .post('/api/flotas/vehiculos', ({ body, user }) => ({ id: svc.createVehiculo(body || {}, user).id }), { status: 201 })
  .get('/api/flotas/vehiculos/:id', ({ params }) => orNotFound(svc.getVehiculo(Number(params.id)), 'Vehículo no encontrado'))
  .put('/api/flotas/vehiculos/:id', ({ params, body, user }) => orNotFound(svc.updateVehiculo(Number(params.id), body || {}, user), 'Vehículo no encontrado'))
  .del('/api/flotas/vehiculos/:id', ({ params }) => { orNotFound(svc.deleteVehiculo(Number(params.id)) ? true : null, 'Vehículo no encontrado'); return { ok: true }; })

  // Hojas de ruta
  .get('/api/flotas/hojas-ruta', ({ query }) => svc.listHojas({ estado: query.get('estado') || undefined, fecha: query.get('fecha') || undefined }))
  .post('/api/flotas/hojas-ruta', ({ body, user }) => ({ id: svc.createHoja(body || {}, user).id }), { status: 201 })
  .get('/api/flotas/hojas-ruta/:id', ({ params }) => orNotFound(svc.getHoja(Number(params.id)), 'Hoja de ruta no encontrada'))
  .put('/api/flotas/hojas-ruta/:id', ({ params, body, user }) => orNotFound(svc.updateHoja(Number(params.id), body || {}, user), 'Hoja de ruta no encontrada'))
  .post('/api/flotas/hojas-ruta/:id/estado', ({ params, body, user }) => orNotFound(svc.cambiarEstadoHoja(Number(params.id), body?.estado || '', user), 'Hoja de ruta no encontrada'), { status: 200 })
  .post('/api/flotas/hojas-ruta/:id/paradas/remito', ({ params, body, user }) => svc.agregarParadaDesdeRemito(Number(params.id), body || {}, user), { status: 201 })
  .post('/api/flotas/paradas/:paradaId/estado', ({ params, body, user }) => orNotFound(svc.cambiarEstadoParada(Number(params.paradaId), body?.estado_parada || body?.estado || '', user), 'Parada no encontrada'), { status: 200 })
  .del('/api/flotas/paradas/:paradaId', ({ params }) => { orNotFound(svc.deleteParada(Number(params.paradaId)) ? true : null, 'Parada no encontrada'); return { ok: true }; })

  // Tracking de envíos (§19): consulta la API del proveedor con config activa.
router.post('/api/operaciones/:id/tracking/consultar', async ({ params, user }) => {
  if (user && !hasPermission(user, 'flotas.editar') && !hasPermission(user, 'sistema.config')) {
    const err = new Error('Permiso denegado (flotas.editar)');
    err.status = 403;
    throw err;
  }
  return orNotFound(await defaultLogisticaProviderService.consultarTrackingOperacion(Number(params.id)), 'Operación no encontrada');
}, { status: 200 });

router.post('/api/operaciones/:id/etiqueta', async ({ params, body, user }) => {
  if (user && !hasPermission(user, 'flotas.editar') && !hasPermission(user, 'sistema.config')) {
    const err = new Error('Permiso denegado (flotas.editar)');
    err.status = 403;
    throw err;
  }
  return orNotFound(await defaultLogisticaProviderService.crearEnvioOperacion(Number(params.id), body || {}), 'Operación no encontrada');
}, { status: 200 });

export const handleFlotasRoutes = router.handler();
