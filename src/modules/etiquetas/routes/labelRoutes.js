import { createRouter, sendPdf, orNotFound } from '../../../routes/http.js';
import { LENGUAJES_IMPRESION } from '../../../core/stateMachine.js';
import {
  listEtiquetaPlantillas,
  getEtiquetaPlantillaById,
  saveEtiquetaPlantilla,
  deleteEtiquetaPlantilla,
  generarEtiquetas,
  getDefaultBtwTemplate,
  getPresetLabelTemplates,
} from '../services/labelService.js';

const router = createRouter();

router.get('/api/etiquetas/plantillas', ({ query }) => {
  const entidad = query.get('entidad') || null;
  const incluir_inactivas = query.get('incluir_inactivas') === '1';
  return {
    plantillas: listEtiquetaPlantillas({ entidad, incluir_inactivas }),
    default_btw: getDefaultBtwTemplate(entidad || 'producto'),
    presets: getPresetLabelTemplates(),
  };
});
router.post('/api/etiquetas/plantillas', ({ body, user }) => saveEtiquetaPlantilla(body, user));
router.get('/api/etiquetas/plantillas/:id', ({ params }) => orNotFound(getEtiquetaPlantillaById(Number(params.id)), 'Plantilla no encontrada'));
router.put('/api/etiquetas/plantillas/:id', ({ params, body, user }) => saveEtiquetaPlantilla({ ...body, id: Number(params.id) }, user));
router.del('/api/etiquetas/plantillas/:id', ({ params, user }) => deleteEtiquetaPlantilla(Number(params.id), user));

router.get('/api/print/etiquetas/plantilla/:id/preview', ({ params, res }) => {
  const plantilla = orNotFound(getEtiquetaPlantillaById(Number(params.id)), 'Plantilla no encontrada');
  const resultado = generarEtiquetas({
    plantilla, lenguaje: 'PDF', entidad: plantilla.entidad || 'producto',
    items: [{ modelo: 'PRODUCTO EJEMPLO', nombre: 'Producto Ejemplo', sku: 'SKU-DEMO-01', codigo_barras: '7790000000018', precio: 12500, lote: 'L-2026-01', entrega: 'OC-101', copias: 2 }],
  });
  return sendPdf(res, resultado.output, 'etiquetas-preview.pdf');
});
router.get('/api/print/etiquetas/pdf', ({ query, res }) => {
  const ids = String(query.get('ids') || '').split(',').map((v) => Number(v.trim())).filter((v) => Number.isInteger(v) && v > 0);
  const resultado = generarEtiquetas({
    entidad: query.get('entidad') || 'producto',
    ids,
    copias: Number(query.get('copias') || 1) || 1,
    copias_segun_stock: query.get('copias_segun_stock') === '1',
    plantilla_id: query.get('plantilla_id') ? Number(query.get('plantilla_id')) : null,
    lenguaje: 'PDF',
  });
  return sendPdf(res, resultado.output, 'etiquetas.pdf');
});
router.post('/api/etiquetas/generar', ({ body, res }) => {
  const result = generarEtiquetas(body);
  if (result.lenguaje === LENGUAJES_IMPRESION.PDF) {
    sendPdf(res, result.output, 'etiquetas.pdf');
    return;
  }
  return result;
}, { status: 200 });

export const handleLabelRoutes = router.handler();
