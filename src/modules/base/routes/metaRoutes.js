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
