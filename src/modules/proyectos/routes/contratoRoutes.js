import { createRouter, mountCrud, sendPdf, orNotFound } from '../../../routes/http.js';
import {
  defaultCarpetaExpedienteService,
  defaultDocumentAssemblerService,
  defaultContratoService,
} from '../services/contratoService.js';
import { defaultFirmaElectronicaService } from '../services/firmaService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specContrato } from '../print/documentoDeclarativo.js';

const carpetas = defaultCarpetaExpedienteService;
const assembler = defaultDocumentAssemblerService;
const contratos = defaultContratoService;
const router = createRouter();

// Carpetas y Expedientes
router.get('/api/carpetas/:id/contenido', ({ params }) => orNotFound(carpetas.getContenido(Number(params.id)), 'Carpeta/expediente no encontrado'));
mountCrud(router, '/api/carpetas', {
  list: (q) => carpetas.listCarpetas({ tipo: q.get('tipo') || '', estado: q.get('estado') || '', proyecto_id: q.get('proyecto_id') || '', q: q.get('q') || '' }),
  get: (id) => carpetas.carpetaRepo.findById(Number(id)),
  create: (b, u) => carpetas.createCarpeta(b, u),
  update: (id, b, u) => carpetas.updateCarpeta(id, b, u),
  remove: (id) => carpetas.deleteCarpeta(id),
});

// Cláusulas y Plantillas
mountCrud(router, '/api/clausulas', {
  list: (q) => assembler.listClausulas({ categoria: q.get('categoria') || '' }),
  get: (id) => assembler.clausulaRepo.findById(Number(id)),
  create: (b, u) => assembler.createClausula(b, u),
  update: (id, b, u) => assembler.updateClausula(id, b, u),
  remove: (id) => assembler.deleteClausula(id),
  notFoundMsg: 'Cláusula no encontrada',
});

router.post('/api/plantillas-doc/ensamblar', ({ body }) => ({ html: assembler.ensamblarHtml(body) }), { status: 200 });
mountCrud(router, '/api/plantillas-doc', {
  list: () => assembler.listPlantillas(),
  get: (id) => assembler.plantillaRepo.findById(Number(id)),
  create: (b, u) => assembler.createPlantilla(b, u),
  update: (id, b, u) => assembler.updatePlantilla(id, b, u),
  remove: (id) => assembler.deletePlantilla(id),
  notFoundMsg: 'Plantilla no encontrada',
});

// Contratos Comerciales
router.post('/api/contratos/alertas-vencimiento', ({ user }) => ({ alertas: contratos.detectarAlertasVencimiento(user) }), { status: 200 });
router.post('/api/contratos/:id/facturar', ({ params, body, user }) => contratos.facturarContrato(Number(params.id), body, user));
const contratoPdfHandler = ({ params, res }) => {
  const ctr = orNotFound(contratos.getContrato(Number(params.id)), 'Contrato no encontrado');
  const firmas = defaultFirmaElectronicaService.listarFirmas('contrato', ctr.id);
  const empCfg = getEmpresaConfig();
  sendPdf(res, renderDocument(specContrato(ctr, firmas, empCfg), empCfg), `contrato-${ctr.numero}.pdf`);
};

router.get('/api/print/contrato/:id/pdf', contratoPdfHandler);
mountCrud(router, '/api/contratos', {
  list: (q) => contratos.listContratos({ estado: q.get('estado') || '', tipo: q.get('tipo') || '', carpeta_id: q.get('carpeta_id') || '', contacto_id: q.get('contacto_id') || '', q: q.get('q') || '' }),
  get: (id) => contratos.getContrato(id),
  create: (b, u) => contratos.createContrato(b, u),
  update: (id, b, u) => contratos.updateContrato(id, b, u),
  remove: (id) => contratos.deleteContrato(id),
  notFoundMsg: 'Contrato no encontrado',
});

export const handleContratoRoutes = router.handler();
