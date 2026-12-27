import fs from 'node:fs';
import * as metaSvc from '../services/metaService.js';
import { createRouter, orNotFound } from '../../../routes/http.js';

const router = createRouter();
const assertTipo = (tipo) => {
  if (!metaSvc.VALID_ENTIDADES.has(tipo)) {
    const err = new Error('Tipo de entidad inválido');
    err.status = 404;
    throw err;
  }
};

router.get('/api/meta/:tipo/:id', ({ params }) => {
  assertTipo(params.tipo);
  return metaSvc.getMetaBundle(params.tipo, Number(params.id));
});
router.post('/api/notas/:tipo/:id', ({ params, body, user }) => {
  assertTipo(params.tipo);
  return { id: metaSvc.addNota({ tipo: params.tipo, id: Number(params.id), contenido: body.contenido, user }) };
});
router.del('/api/notas/:id', ({ params }) => {
  metaSvc.deleteNota(Number(params.id));
  return { ok: true };
});
// Versionado + links + metadatos (§37/§38)
router.post('/api/adjuntos/:id/reemplazar', ({ params, body, user }) => {
  const res = metaSvc.reemplazarAdjunto(Number(params.id), {
    nombre: body?.nombre, mime_type: body?.mime_type, data_base64: body?.data_base64, user,
  });
  return { id: res.adjunto.id, version_previa: res.version_previa };
}, { maxBytes: 150e6 });
router.get('/api/adjuntos/:id/versiones', ({ params }) => metaSvc.listVersionesAdjunto(Number(params.id)));
router.get('/api/adjuntos/versiones/:versionId/download', ({ params, res }) => {
  const version = metaSvc.getVersionAdjunto(Number(params.versionId));
  if (!version || !fs.existsSync(version.fullPath)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Versión no encontrada' }));
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(version.nombre_original || 'archivo')}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(version.fullPath).pipe(res);
});
router.post('/api/adjuntos/:id/versiones/:versionId/restaurar', ({ params, user }) => metaSvc.restaurarVersionAdjunto(Number(params.id), Number(params.versionId), user), { status: 200 });
router.put('/api/adjuntos/:id/metadatos', ({ params, body }) => {
  const actualizado = metaSvc.actualizarMetadatosAdjunto(Number(params.id), body || {});
  if (!actualizado) throw Object.assign(new Error('Archivo no encontrado'), { status: 404 });
  return { ok: true };
});
router.post('/api/adjuntos/:id/link', async ({ params, body }) => {
  const { defaultPortalService } = await import('../services/portalService.js');
  return defaultPortalService.crearEnlaceAdjunto(Number(params.id), { dias_validez: body?.dias_validez }, null);
}, { status: 201 });


router.post('/api/adjuntos/:tipo/:id', ({ params, body, user }) => {
  assertTipo(params.tipo);
  return {
    id: metaSvc.saveAdjunto({
      tipo: params.tipo,
      id: Number(params.id),
      nombre: body.nombre,
      mime_type: body.mime_type,
      data_base64: body.data_base64,
      user,
    }),
  };
}, { maxBytes: 150e6 });
router.get('/api/adjuntos/:id/download', ({ params, res }) => {
  const adj = metaSvc.getAdjunto(Number(params.id));
  if (!adj || !fs.existsSync(adj.fullPath)) orNotFound(null, 'Archivo no encontrado');
  const safeInline = /^(image\/(png|jpeg|jpg|webp|gif)|application\/pdf|text\/plain)$/i.test(adj.mime_type || '');
  res.writeHead(200, {
    'Content-Type': safeInline ? adj.mime_type : 'application/octet-stream',
    'Content-Disposition': `${safeInline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(adj.nombre_original)}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(adj.fullPath).pipe(res);
});
router.del('/api/adjuntos/:id', ({ params }) => {
  metaSvc.deleteAdjunto(Number(params.id));
  return { ok: true };
});
router.put('/api/adjuntos/:id', ({ params, body }) => {
  const renamed = metaSvc.renameAdjunto(Number(params.id), body?.nombre);
  if (!renamed) throw Object.assign(new Error('Archivo no encontrado'), { status: 404 });
  return { ok: true, nombre: renamed.nombre_original };
});

export const handleMetaRoutes = router.handler();
