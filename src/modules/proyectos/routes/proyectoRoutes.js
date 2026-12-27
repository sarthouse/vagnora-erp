import { createRouter, mountCrud, sendPdf, sendCsv, sendXlsx, orNotFound, parsePaginationParams, parseCustomFieldFilters } from '../../../routes/http.js';
import { defaultTareaService } from '../services/tareaService.js';
import { defaultProyectoService } from '../services/proyectoService.js';
import { defaultTiempoService } from '../services/tiempoService.js';
import { defaultProyectoEventoService } from '../services/eventoService.js';
import { defaultProyectoDocumentoService } from '../services/documentoService.js';
import { defaultProyectoHojaService } from '../services/hojaService.js';
import { defaultGoogleSheetsService } from '../services/googleSheetsService.js';
import { defaultGoogleDocsService } from '../services/googleDocsService.js';
import { extraerTextoDocumento } from '../../../core/extraerDocumento.js';
import { defaultProyectoTableroService } from '../services/tableroService.js';
import { defaultProyectoIntegracionService } from '../services/integracionService.js';
import { defaultFirmaElectronicaService } from '../services/firmaService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { specDocumento } from '../print/documentoDeclarativo.js';

const asNum = (v) => (v ? Number(v) : null);

// ---- Tareas ----
const tareas = defaultTareaService;
const tareaRouter = createRouter();
tareaRouter.get('/api/tareas/responsables', () => tareas.listResponsables());
tareaRouter.post('/api/tareas/:id/timer/iniciar', async ({ params, body, user }) => {
  const { defaultTiempoService } = await import('../services/tiempoService.js');
  return defaultTiempoService.iniciarTimer(Number(params.id), body || {}, user);
}, { status: 201 });
tareaRouter.post('/api/tareas/:id/seguir', ({ params, user }) => tareas.seguirTarea(Number(params.id), user?.id));
tareaRouter.del('/api/tareas/:id/seguir', ({ params, user }) => tareas.dejarDeSeguirTarea(Number(params.id), user?.id));
tareaRouter.post('/api/tareas/:id/timer/detener', async ({ params, body, user }) => {
  const { defaultTiempoService } = await import('../services/tiempoService.js');
  return defaultTiempoService.detenerTimer(Number(params.id), body || {}, user);
}, { status: 200 });
mountCrud(tareaRouter, '/api/tareas', {
  list: (q, user) => tareas.listTareas({
    estado: q.get('estado') || '',
    responsable_id: q.get('responsable_id') || '',
    vencimiento: q.get('vencimiento') || '',
    q: q.get('q') || '',
    referencia_tipo: q.get('referencia_tipo') || '',
    referencia_id: q.get('referencia_id') || '',
    proyecto_id: q.get('proyecto_id') || '',
    etiqueta: q.get('etiqueta') || '',
    hito_id: q.get('hito_id') || '',
    parent_tarea_id: q.get('parent_tarea_id') || '',
    mi_dia: q.get('mi_dia') === '1',
    usuario_id: user?.id || null,
  }),
  get: (id) => {
    const row = tareas.getTareaById(id);
    return row ? { ...row, subtareas: tareas.listSubtareas(row.id) } : null;
  },
  create: (b, u) => tareas.createTarea(b, u),
  update: (id, b, u) => tareas.updateTarea(id, b, u),
  remove: (id) => { tareas.deleteTarea(id); return true; },
  notFoundMsg: 'Tarea no encontrada',
});
export const handleTareaRoutes = tareaRouter.handler();

// ---- Proyectos, Tiempos, Eventos, Documentos, Hojas, Tableros e Integraciones ----
const proyectos = defaultProyectoService;
const tiempos = defaultTiempoService;
const eventos = defaultProyectoEventoService;
const docs = defaultProyectoDocumentoService;
const hojas = defaultProyectoHojaService;
const tableros = defaultProyectoTableroService;
const integracion = defaultProyectoIntegracionService;

const pryRouter = createRouter();

// Integraciones y Productividad (rutas estáticas antes que /api/proyectos/:id)
pryRouter.get('/api/proyectos/ausencias-rrhh', ({ query }) => integracion.listAusenciasRrhh({ desde: query.get('desde') || '', hasta: query.get('hasta') || '' }));
pryRouter.get('/api/proyectos/productividad', ({ query }) => tableros.getMetricasEquipo({ proyecto_id: asNum(query.get('proyecto_id')), desde: query.get('desde') || '', hasta: query.get('hasta') || '' }));
pryRouter.get('/api/proyectos/calendario', ({ query }) => eventos.getCalendarioUnificado({ proyecto_id: asNum(query.get('proyecto_id')), responsable_id: asNum(query.get('responsable_id')), desde: query.get('desde') || '', hasta: query.get('hasta') || '' }));

// Hitos de proyecto
pryRouter.put('/api/proyectos/hitos/:id', ({ params, body, user }) => { orNotFound(proyectos.updateHito(Number(params.id), body, user), 'Hito no encontrado'); return { ok: true }; });
pryRouter.del('/api/proyectos/hitos/:id', ({ params }) => { orNotFound(proyectos.deleteHito(Number(params.id)), 'Hito no encontrado'); return { ok: true }; });
pryRouter.get('/api/proyectos/:id/hitos', ({ params }) => proyectos.listHitos(Number(params.id)));
pryRouter.post('/api/proyectos/:id/hitos', ({ params, body, user }) => ({ id: proyectos.createHito(Number(params.id), body, user) }));
pryRouter.get('/api/proyectos/:id/miembros', ({ params }) => proyectos.listMiembros(Number(params.id)));
pryRouter.post('/api/proyectos/:id/miembros', ({ params, body, user }) => ({ id: proyectos.agregarMiembro(Number(params.id), body || {}, user).id }), { status: 201 });
pryRouter.del('/api/proyectos/miembros/:id', ({ params }) => { orNotFound(proyectos.removeMiembro(Number(params.id)) ? true : null, 'Miembro no encontrado'); return { ok: true }; });

// Rentabilidad y facturación de horas
pryRouter.get('/api/proyectos/:id/rentabilidad', ({ params }) => integracion.getRentabilidadYVinculos(Number(params.id)));
pryRouter.get('/api/proyectos/:id/presupuesto-resumen', ({ params }) => orNotFound(proyectos.resumenPresupuestoProyecto(Number(params.id)), 'Proyecto no encontrado'));
// Plantillas de proyecto (§36)
pryRouter.get('/api/proyecto-plantillas', () => proyectos.listPlantillasProyecto());
pryRouter.post('/api/proyecto-plantillas', ({ body, user }) => proyectos.createPlantillaProyecto(body || {}, user), { status: 201 });
pryRouter.get('/api/proyecto-plantillas/:id', ({ params }) => orNotFound(proyectos.getPlantillaProyecto(Number(params.id)), 'Plantilla de proyecto no encontrada'));
pryRouter.put('/api/proyecto-plantillas/:id', ({ params, body, user }) => orNotFound(proyectos.updatePlantillaProyecto(Number(params.id), body || {}, user), 'Plantilla de proyecto no encontrada'));
pryRouter.del('/api/proyecto-plantillas/:id', ({ params }) => { orNotFound(proyectos.deletePlantillaProyecto(Number(params.id)) ? true : null, 'Plantilla de proyecto no encontrada'); return { ok: true }; });
pryRouter.post('/api/proyectos/desde-plantilla', ({ body, user }) => proyectos.crearProyectoDesdePlantilla(Number(body?.plantilla_id), body || {}, user), { status: 201 });
pryRouter.post('/api/proyectos/:id/facturar-horas', ({ params, body, user }) => integracion.facturarHorasPendientes(Number(params.id), body, user));

mountCrud(pryRouter, '/api/proyectos', {
  list: (q, user) => proyectos.listProyectos({
    mis_proyectos_usuario_id: q.get('mis') === '1' ? (user?.id || null) : null,
    estado: q.get('estado') || '',
    tipo: q.get('tipo') || '',
    responsable_id: asNum(q.get('responsable_id')),
    q: q.get('q') || '',
    pagination: parsePaginationParams(q),
    customFields: parseCustomFieldFilters(q),
  }),
  get: (id) => proyectos.getProyecto(id),
  create: (b, u) => proyectos.createProyecto(b, u),
  update: (id, b, u) => proyectos.updateProyecto(id, b, u),
  remove: (id) => proyectos.deleteProyecto(id),
  notFoundMsg: 'Proyecto no encontrado',
});

// Partes de horas
pryRouter.get('/api/proyecto-tiempos/resumen', ({ query, user }) => tiempos.resumenPorUsuario({ usuario_id: query.get('usuario_id') ? Number(query.get('usuario_id')) : user?.id, desde: query.get('desde'), hasta: query.get('hasta') }));
mountCrud(pryRouter, '/api/proyecto-tiempos', {
  list: (q, user) => tiempos.listTiempos({ tarea_id: q.get('tarea_id'), proyecto_id: q.get('proyecto_id'), usuario_id: q.get('mias') === '1' ? user?.id : q.get('usuario_id'), desde: q.get('desde'), hasta: q.get('hasta') }),
  create: (b, u) => tiempos.registrarTiempo(b, u),
  remove: (id) => tiempos.deleteTiempo(id),
  notFoundMsg: 'Parte de horas no encontrado',
});

// Eventos
mountCrud(pryRouter, '/api/proyecto-eventos', {
  list: (q) => eventos.listEventos({ proyecto_id: asNum(q.get('proyecto_id')), responsable_id: asNum(q.get('responsable_id')), tipo: q.get('tipo') || '', desde: q.get('desde') || '', hasta: q.get('hasta') || '' }),
  create: (b, u) => eventos.createEvento(b, u),
  update: (id, b, u) => eventos.updateEvento(id, b, u),
  remove: (id) => eventos.deleteEvento(id),
  notFoundMsg: 'Evento no encontrado',
});

// Documentos e Informes PDF
pryRouter.get('/api/proyecto-documentos/metricas', ({ query }) => docs.generarSnapshotMetricas({ proyecto_id: asNum(query.get('proyecto_id')), periodo_desde: query.get('periodo_desde') || '', periodo_hasta: query.get('periodo_hasta') || '' }));
const docPdfHandler = ({ params, res }) => {
  const docData = orNotFound(docs.getDocumento(Number(params.id)), 'Documento no encontrado');
  const firmas = defaultFirmaElectronicaService.listarFirmas('proyecto_documento', docData.id);
  const empCfg = getEmpresaConfig();
  sendPdf(res, renderDocument(specDocumento({ ...docData, firmas }, empCfg), empCfg), `documento-${docData.id}.pdf`);
};
pryRouter.get('/api/print/documento/:id/pdf', docPdfHandler);
pryRouter.post('/api/proyecto-documentos/:id/publicar', ({ params, user }) => { orNotFound(docs.publicarDocumento(Number(params.id), user), 'Documento no encontrado'); return { ok: true }; }, { status: 200 });
// Versionado (§37): historial de snapshots y restauración sin reescribir la historia.
pryRouter.get('/api/proyecto-documentos/:id/versiones', ({ params }) => docs.listVersiones(Number(params.id)));
pryRouter.get('/api/proyecto-documentos/:id/versiones/:versionId', ({ params }) => orNotFound(docs.getVersion(Number(params.versionId)), 'Versión no encontrada'));
pryRouter.post('/api/proyecto-documentos/:id/versiones/:versionId/restaurar', ({ params, user }) => docs.restaurarVersion(Number(params.id), Number(params.versionId), user), { status: 200 });
pryRouter.post('/api/proyecto-documentos/:id/exportar-google-docs', async ({ params, user }) => orNotFound(docs.getDocumento(Number(params.id)), 'Documento no encontrado') && await defaultGoogleDocsService.exportarDocumentoProyecto(Number(params.id), user), { status: 200 });
pryRouter.post('/api/proyecto-documentos/importar-google-docs', async ({ body, user }) => defaultGoogleDocsService.importarDocumentoProyecto(String(body?.google_doc_id || ''), { proyecto_id: body?.proyecto_id || null, titulo: body?.titulo || null }, user), { status: 201 });
pryRouter.post('/api/proyecto-documentos/importar-archivo', ({ body, user }) => {
  const b64 = String(body?.data_base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) throw new Error('No se recibió el archivo a importar.');
  const extraido = extraerTextoDocumento({ buffer: Buffer.from(b64, 'base64'), nombreArchivo: String(body?.nombre_archivo || '') });
  return docs.createDocumento({
    proyecto_id: body?.proyecto_id || null,
    titulo: body?.titulo || extraido.titulo,
    tipo: 'articulo',
    contenido_html: extraido.contenido_html,
  }, user);
}, { status: 201, maxBytes: 25e6 });
mountCrud(pryRouter, '/api/proyecto-documentos', {
  list: (q) => docs.listDocumentos({ proyecto_id: q.get('proyecto_id') || '', tipo: q.get('tipo') || '', estado: q.get('estado') || '', q: q.get('q') || '' }),
  get: (id) => docs.getDocumento(id),
  create: (b, u) => docs.createDocumento(b, u),
  update: (id, b, u) => docs.updateDocumento(id, b, u),
  remove: (id) => docs.deleteDocumento(id),
  notFoundMsg: 'Documento no encontrado',
});

// Hojas de cálculo
pryRouter.post('/api/proyecto-hojas/parse-xlsx', ({ body }) => {
  const b64 = String(body?.data_base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) throw new Error('No se recibió el archivo Excel.');
  return hojas.parseXlsxSolapas({ buffer: Buffer.from(b64, 'base64') });
}, { status: 200, maxBytes: 25e6 });
pryRouter.post('/api/proyecto-hojas/:id/exportar-google-sheets', async ({ params }) => defaultGoogleSheetsService.exportarHojaProyecto(Number(params.id)), { status: 200 });
pryRouter.post('/api/proyecto-hojas/importar-google-sheets', async ({ body, user }) => defaultGoogleSheetsService.importarHojaProyecto(String(body?.spreadsheet_id || ''), { proyecto_id: body?.proyecto_id || null, nombre: body?.nombre || null }, user), { status: 201 });
pryRouter.post('/api/proyecto-hojas/importar-xlsx', ({ body, user }) => {
  const b64 = String(body?.data_base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) throw new Error('No se recibió el archivo Excel.');
  return hojas.importarXlsx({ proyecto_id: body?.proyecto_id || null, buffer: Buffer.from(b64, 'base64') }, user);
}, { status: 201, maxBytes: 25e6 });
pryRouter.get('/api/proyecto-hojas/:id/csv', ({ params, res }) => sendCsv(res, orNotFound(hojas.exportCsv(Number(params.id)), 'Hoja no encontrada'), `hoja-${params.id}.csv`));
pryRouter.get('/api/proyecto-hojas/:id/export-xlsx', ({ params, res }) => {
  const out = orNotFound(hojas.exportXlsx(Number(params.id)), 'Hoja no encontrada');
  sendXlsx(res, out.buffer, out.filename);
});
pryRouter.post('/api/proyecto-hojas/:id/export-xlsx', ({ params, res, body }) => {
  const out = orNotFound(hojas.exportXlsx(Number(params.id), null, body?.cachedValues || null), 'Hoja no encontrada');
  sendXlsx(res, out.buffer, out.filename);
}, { status: 200 });
mountCrud(pryRouter, '/api/proyecto-hojas', {
  list: (q) => hojas.listHojas({ proyecto_id: q.get('proyecto_id') || '' }),
  get: (id) => hojas.getHoja(id),
  create: (b, u) => hojas.createHoja(b, u),
  update: (id, b, u) => hojas.updateHoja(id, b, u),
  remove: (id) => hojas.deleteHoja(id),
  notFoundMsg: 'Hoja no encontrada',
});

// Tableros personalizados
mountCrud(pryRouter, '/api/proyecto-tableros', {
  list: (q, user) => tableros.listTableros({ proyecto_id: q.get('proyecto_id') || '', usuario_id: user?.id || null }),
  get: (id) => tableros.getTablero(id),
  create: (b, u) => tableros.createTablero(b, u),
  update: (id, b, u) => tableros.updateTablero(id, b, u),
  remove: (id) => tableros.deleteTablero(id),
  notFoundMsg: 'Tablero no encontrado',
});

export const handleProyectoRoutes = pryRouter.handler();
