import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as metaSvc from '../src/modules/base/services/metaService.js';
import { defaultArchivoGestionService as archivos } from '../src/modules/proyectos/services/archivoService.js';
import { defaultPortalService as portal } from '../src/modules/base/services/portalService.js';
import { PdfDocument } from '../src/core/print/pdfBuilder.js';

function b64(texto) {
  return Buffer.from(String(texto), 'utf8').toString('base64');
}

test('§38 Versionado de adjuntos: reemplazar conserva la versión anterior y restaurar la recupera', async () => {
  await withIsolatedDb(async () => {
    const adjId = metaSvc.saveAdjunto({
      tipo: 'proyecto', id: 1, nombre: 'oferta.txt', mime_type: 'text/plain',
      data_base64: b64('contenido v1'), user: { id: 1, nombre: 'Tester' },
    });

    const res = metaSvc.reemplazarAdjunto(adjId, {
      nombre: 'oferta.txt', mime_type: 'text/plain', data_base64: b64('contenido v2'), user: { id: 1, nombre: 'Tester' },
    });
    assert.equal(res.version_previa, 1);
    assert.equal(fs.readFileSync(metaSvc.getAdjunto(adjId).fullPath, 'utf8'), 'contenido v2');

    const versiones = metaSvc.listVersionesAdjunto(adjId);
    assert.equal(versiones.length, 1);
    assert.equal(versiones[0].version, 1);
    const infoV1 = metaSvc.getVersionAdjunto(versiones[0].id);
    assert.equal(fs.readFileSync(infoV1.fullPath, 'utf8'), 'contenido v1');

    metaSvc.restaurarVersionAdjunto(adjId, versiones[0].id, { id: 1, nombre: 'Tester' });
    assert.equal(fs.readFileSync(metaSvc.getAdjunto(adjId).fullPath, 'utf8'), 'contenido v1');
    assert.equal(metaSvc.listVersionesAdjunto(adjId).length, 2, 'restaurar snapshot el contenido vigente como versión nueva');

    assert.throws(
      () => metaSvc.restaurarVersionAdjunto(adjId, 999999),
      /no pertenece al adjunto/,
    );

    metaSvc.deleteAdjunto(adjId);
    assert.equal(metaSvc.listVersionesAdjunto(adjId).length, 0, 'al borrar el adjunto se limpian sus versiones');
  });
});

test('§38 Búsqueda de texto en adjuntos: extracción de txt y PDF, búsqueda por contenido', async () => {
  await withIsolatedDb(async () => {
    metaSvc.saveAdjunto({
      tipo: 'proyecto', id: 2, nombre: 'contrato.txt', mime_type: 'text/plain',
      data_base64: b64('Clausula especial de rescision anticipada con multa del diez por ciento.'),
      user: { id: 1, nombre: 'Tester' },
    });
    const docPdf = new PdfDocument();
    docPdf.addPage(210, 297);
    docPdf.text('Constancia de pago numero 7781', 20, 30);
    metaSvc.saveAdjunto({
      tipo: 'proyecto', id: 2, nombre: 'constancia.pdf', mime_type: 'application/pdf',
      data_base64: docPdf.toBuffer().toString('base64'),
      user: { id: 1, nombre: 'Tester' },
    });

    const r = archivos.procesarTextosAdjuntos({ limite: 50 });
    assert.ok(r.procesados >= 2, `extrajo ${r.procesados} (errores ${r.errores})`);

    const porContenido = archivos.listAllAdjuntos({ q: 'rescision anticipada' });
    assert.ok(porContenido.some((a) => a.nombre_original === 'contrato.txt'), 'encuentra por el texto, no por el nombre');
    const porPdf = archivos.listAllAdjuntos({ q: 'Constancia de pago' });
    assert.ok(porPdf.some((a) => a.nombre_original === 'constancia.pdf'), 'el texto del PDF también es buscable');
    assert.ok(porContenido.every((a) => a.texto_extraido === undefined), 'el texto completo no viaja en el listado');

    // Segunda corrida: nada nuevo que procesar (ya marcados).
    assert.equal(archivos.procesarTextosAdjuntos({ limite: 50 }).procesados, 0);
  });
});

test('§38 Links compartidos con vencimiento y metadatos de Mis archivos (carpeta/etiquetas/favorito)', async () => {
  await withIsolatedDb(async () => {
    const adjId = metaSvc.saveAdjunto({
      tipo: 'contacto', id: 7, nombre: 'dni-frente.txt', mime_type: 'text/plain',
      data_base64: b64('documento respaldado'), user: { id: 1, nombre: 'Tester' },
    });

    metaSvc.actualizarMetadatosAdjunto(adjId, { etiquetas: ['DNI', 'respaldo'], favorito: 1 });
    const favs = archivos.listAllAdjuntos({ favorito: 1 });
    assert.ok(favs.some((a) => a.id === adjId && a.etiquetas.includes('DNI')));
    assert.ok(archivos.listAllAdjuntos({ etiqueta: 'respaldo' }).some((a) => a.id === adjId));

    const link = portal.crearEnlaceAdjunto(adjId, { dias_validez: 7 });
    assert.ok(link.token && link.url.includes(link.token));
    const resuelto = await portal.resolverDescargaAdjunto(link.token);
    assert.equal(resuelto.adjunto.id, adjId);
    assert.equal(resuelto.enlace.accesos_count, 1, 'la descarga pública cuenta el acceso');

    const expirado = portal.crearEnlaceAdjunto(adjId, { dias_validez: 1 });
    const { BaseRepository } = await import('../src/core/BaseRepository.js');
    const { MODELS } = await import('../src/db/models.js');
    new BaseRepository({ model: MODELS.portal_enlaces }).update(expirado.id, { expira_at: '2000-01-01T00:00:00.000Z' });
    assert.throws(() => portal._validarToken(expirado.token), /expiró/i);
  });
});
