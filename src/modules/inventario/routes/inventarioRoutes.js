import * as invSvc from '../services/inventarioService.js';
import * as prodCatSvc from '../services/productoService.js';
import * as opStockSvc from '../services/operacionStockService.js';
import * as cfgSvc from '../../base/services/configService.js';
import { generateRemitoPdf } from '../print/remitoPdfService.js';
import { generateExistenciasPdf } from '../print/existenciasPdfService.js';
import { generateCodigosInternosPdf } from '../print/codigosInternosPdfService.js';
import { json, handlePdfPrint, createRouter, orNotFound, parsePaginationParams, parseCustomFieldFilters, parseBoolParam } from '../../../routes/http.js';

const mapOpToRemito = (op) => ({
  ...op,
  taller_id: op.contacto_id,
  taller_nombre: op.contacto_nombre || '',
  orden_id: op.referencia_tipo === 'orden' ? op.referencia_id : null,
});

function withConflict(fn, uniqueMsg, fkMsg) {
  try { return fn(); }
  catch (e) {
    const msg = String(e.message || '');
    if (uniqueMsg && msg.includes('UNIQUE')) { const err = new Error(uniqueMsg); err.status = 409; throw err; }
    if (fkMsg && (msg.includes('FOREIGN KEY') || msg.includes('constraint'))) { const err = new Error(fkMsg); err.status = 409; throw err; }
    throw e;
  }
}

const router = createRouter()
  .post('/api/print/remito-pdf', async ({ req, res }) => {
    await handlePdfPrint(req, res, (b, emp) => generateRemitoPdf(cfgSvc.resolveRemitoCaiPayload(b), emp), b => `Remito_${b.numero || 'remito'}.pdf`, cfgSvc.getEmpresaConfig);
  })
  .post('/api/print/existencias-pdf', async ({ req, res }) => {
    await handlePdfPrint(req, res, generateExistenciasPdf, () => `Existencias_${new Date().toISOString().slice(0, 10)}.pdf`, cfgSvc.getEmpresaConfig);
  })
  .post('/api/print/codigos-interno', async ({ req, res }) => {
    await handlePdfPrint(req, res, generateCodigosInternosPdf, () => `CodigosInternos_${new Date().toISOString().slice(0, 10)}.pdf`, cfgSvc.getEmpresaConfig);
  })
  .get('/api/inventario/flujo-matriz', ({ query }) => invSvc.getFlujoStockMatriz({
    granularidad: query.get('granularidad') || 'semana',
    hist_periodos: query.get('hist') || 4,
    proy_periodos: query.get('proy') || 6,
    producto_id: query.get('producto_id') || null,
    categoria: query.get('categoria') || null,
    rol: query.get('rol') || null,
  }))
  .get('/api/inventario', () => invSvc.getInventarioResumen())

  .get('/api/ubicaciones', () => invSvc.listUbicaciones())
  .post('/api/ubicaciones', ({ body }) => withConflict(() => ({ id: invSvc.createUbicacion(body) }), 'Ya existe una ubicación con ese código.'))
  .put('/api/ubicaciones/:id', ({ params, body }) => { orNotFound(invSvc.updateUbicacion(Number(params.id), body), 'Ubicación no encontrada'); return { ok: true }; })
  .del('/api/ubicaciones/:id', ({ params }) => { orNotFound(invSvc.deleteUbicacion(Number(params.id)), 'Ubicación no encontrada'); return { ok: true }; })

  .get('/api/lotes', ({ query }) => invSvc.listLotes({ producto_id: query.get('producto_id') || undefined, ubicacion_id: query.get('ubicacion_id') || undefined }))
  .post('/api/lotes', ({ body }) => ({ id: invSvc.createLote(body) }))
  .get('/api/stock-quants', ({ query }) => invSvc.listStockQuants({ ubicacion_id: query.get('ubicacion_id') || undefined, solo_internas: query.get('solo_internas') === '1', pagination: parsePaginationParams(query) }))
  .get('/api/inventario/lotes-por-vencer', ({ query }) => invSvc.listLotesPorVencer({ dias: Number(query.get('dias') || 30) }))
  .get('/api/movimientos-stock', ({ query }) => invSvc.listMovimientosStock({
    producto_id: query.get('producto_id') || undefined,
    tipo: query.get('tipo') || undefined,
    pagination: parsePaginationParams(query),
  }))
  .post('/api/movimientos-stock', ({ res, body, user }) => {
    const id = invSvc.registrarMovimientoStock({
      producto_id: body.producto_id,
      tipo: body.tipo || 'ajuste',
      cantidad: body.cantidad,
      fecha: body.fecha,
      ubicacion_origen_id: body.ubicacion_origen_id ? Number(body.ubicacion_origen_id) : null,
      ubicacion_destino_id: body.ubicacion_destino_id ? Number(body.ubicacion_destino_id) : null,
      lote: body.lote || '',
      referencia_tipo: 'manual',
      nota: body.nota || 'Movimiento manual',
      user,
    });
    if (!id) { json(res, 400, { error: 'Producto inválido o cantidad cero' }); return; }
    return { id };
  })

  .get('/api/plantillas/:id/historial-precios', ({ params }) => prodCatSvc.listHistorialPrecios({ plantilla_id: Number(params.id) }))
  .get('/api/plantillas/:id', ({ params }) => orNotFound(prodCatSvc.getPlantillaById(Number(params.id)), 'Plantilla no encontrada'))
  .put('/api/plantillas/:id', ({ params, body }) => { orNotFound(prodCatSvc.updatePlantilla(Number(params.id), body), 'Plantilla no encontrada'); return { ok: true }; })
  .del('/api/plantillas/:id', ({ params }) => withConflict(() => {
    orNotFound(prodCatSvc.deletePlantilla(Number(params.id)), 'Plantilla no encontrada');
    return { ok: true };
  }, null, 'No se puede eliminar la plantilla porque tiene recetas, movimientos de stock o comprobantes asociados.'))
  .get('/api/plantillas', ({ query }) => prodCatSvc.listPlantillas({
    se_fabrica: query.get('se_fabrica') ?? undefined,
    se_compra: query.get('se_compra') ?? undefined,
    se_vende: query.get('se_vende') ?? undefined,
    tipo: query.get('tipo') || undefined,
    categoria: query.get('categoria') || undefined,
    search: query.get('search') || undefined,
  }))
  .post('/api/plantillas', ({ body }) => withConflict(() => ({ id: prodCatSvc.createPlantilla(body) }), 'Ya existe una plantilla con ese nombre.'))

  .get('/api/productos/:id/historial-precios', ({ params }) => prodCatSvc.listHistorialPrecios({ producto_id: Number(params.id) }))
  .put('/api/productos/:id', ({ params, body, user }) => {
    orNotFound(prodCatSvc.updateProducto(Number(params.id), body, { origen: 'manual', user }), 'Producto no encontrado');
    return { ok: true };
  })
  .get('/api/productos', ({ query }) => prodCatSvc.listProductos({
    plantilla_id: query.get('plantilla_id') || undefined,
    se_compra: parseBoolParam(query.get('se_compra')),
    se_fabrica: parseBoolParam(query.get('se_fabrica')),
    se_vende: parseBoolParam(query.get('se_vende')),
    tipo: query.get('tipo') || undefined,
    pagination: parsePaginationParams(query),
    customFields: parseCustomFieldFilters(query),
  }))

  .get('/api/remitos/:id', ({ params }) => {
    const d = opStockSvc.getOperacionStockById(Number(params.id));
    if (!d || d.operacion.tipo !== 'remito_taller') orNotFound(null, 'Remito no encontrado');
    return { remito: mapOpToRemito(d.operacion), lineas: d.lineas };
  })
  .del('/api/remitos/:id', ({ params, user }) => {
    const id = Number(params.id);
    const d = opStockSvc.getOperacionStockById(id);
    if (d && d.operacion.tipo === 'remito_taller') {
      if (d.operacion.estado === 'Confirmado') opStockSvc.anularOperacionStock(id, user);
      else opStockSvc.deleteOperacionStock(id);
    }
    return { ok: true };
  })
  .get('/api/remitos', ({ query }) => opStockSvc.listOperacionesStock({ tipo: 'remito_taller', contacto_id: query.get('taller_id') || undefined }).map(mapOpToRemito))
  .post('/api/remitos', ({ body, user }) => {
    const tallerId = Number(body.taller_id || body.contacto_id);
    if (!tallerId) throw new Error('Debe seleccionar un taller o destinatario');
    const rawNum = (body.numero || '').trim();
    const numero = (!rawNum || rawNum.endsWith('-')) ? cfgSvc.getNextNumeroDocumento('remito', body.punto_venta).numero : rawNum;
    return {
      id: opStockSvc.createOperacionStock({
        numero,
        fecha: body.fecha,
        tipo: 'remito_taller',
        ubicacion_origen_id: body.ubicacion_origen_id,
        ubicacion_destino_id: body.ubicacion_destino_id,
        contacto_id: tallerId,
        referencia_tipo: body.orden_id ? 'orden' : '',
        referencia_id: body.orden_id ? Number(body.orden_id) : null,
        orden_etapa_id: body.orden_etapa_id ? Number(body.orden_etapa_id) : null,
        estado: body.estado || 'Confirmado',
        motivo: 'Remito a taller',
        observaciones: body.observaciones || '',
        lineas: body.lineas,
      }, user),
    };
  })

  .post('/api/operaciones-stock/:id/confirmar', ({ params, body, user }) => {
    const resConf = orNotFound(opStockSvc.confirmarOperacionStock(Number(params.id), body || {}, user), 'Operación no encontrada');
    return typeof resConf === 'object' ? resConf : { ok: true };
  }, { status: 200 })
  .post('/api/operaciones-stock/:id/archivar', ({ params, body, user }) => {
    orNotFound(opStockSvc.archivarOperacionStock(Number(params.id), body?.archivado !== false, user), 'Operación no encontrada');
    return { ok: true };
  }, { status: 200 })
  .post('/api/operaciones-stock/:id/anular', ({ params, user }) => {
    orNotFound(opStockSvc.anularOperacionStock(Number(params.id), user), 'Operación no encontrada');
    return { ok: true };
  }, { status: 200 })
  .get('/api/operaciones-stock/:id', ({ params }) => orNotFound(opStockSvc.getOperacionStockById(Number(params.id)), 'Operación no encontrada'))
  .put('/api/operaciones-stock/:id', ({ params, body, user }) => { orNotFound(opStockSvc.updateOperacionStockMeta(Number(params.id), body, user), 'Operación no encontrada'); return { ok: true }; })
  .del('/api/operaciones-stock/:id', ({ params }) => { orNotFound(opStockSvc.deleteOperacionStock(Number(params.id)), 'Operación no encontrada'); return { ok: true }; })
  .get('/api/operaciones-stock', ({ query }) => opStockSvc.listOperacionesStock({
    tipo: query.get('tipo') || undefined,
    estado: query.get('estado') || undefined,
    pagination: parsePaginationParams(query),
  }))
  .post('/api/operaciones-stock', ({ body, user }) => ({ id: opStockSvc.createOperacionStock(body, user) }));

export const handleInventarioRoutes = router.handler();
