import { createRouter } from '../../../routes/http.js';
import { defaultArchivoGestionService } from '../services/archivoService.js';

const svc = defaultArchivoGestionService;
const router = createRouter();

router.get('/api/archivos', ({ query }) => svc.listAllAdjuntos({
  categoria: query.get('categoria') || '',
  entidad_tipo: query.get('entidad_tipo') || '',
  q: query.get('q') || '',
  carpeta_id: query.get('carpeta_id') || null,
  favorito: query.get('favorito') ?? null,
  etiqueta: query.get('etiqueta') || '',
}));
router.get('/api/archivos/:id/inspect', ({ params }) => svc.inspectAdjuntoPdf(Number(params.id)));
router.post('/api/archivos/pdf/merge', ({ body, user }) => svc.mergeAdjuntosPdf(body, user));
router.post('/api/archivos/pdf/split', ({ body, user }) => svc.splitAdjuntoPdf(body, user));
router.post('/api/archivos/pdf/annotate', ({ body, user }) => svc.annotateAdjuntoPdf(body, user));
router.post('/api/archivos/pdf/fill-form', ({ body, user }) => svc.fillAdjuntoPdfForm(body, user));
router.post('/api/archivos/pdf/create', ({ body, user }) => svc.createPdfFromText(body, user));
router.post('/api/archivos/pdf/create-form', ({ body, user }) => svc.createAcroFormPdfAdjunto(body, user));
router.post('/api/archivos/pdf/convert', ({ body, user }) => svc.convertToPdfAdjunto(body, user), { maxBytes: 20e6 });

export const handleArchivoRoutes = router.handler();
