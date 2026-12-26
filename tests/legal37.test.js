import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { PAGE_SIZES_MM } from '../src/core/print/pdfBuilder.js';
import { PdfTheme } from '../src/core/print/pdfTheme.js';
import { defaultContratoService as contratos } from '../src/modules/proyectos/services/contratoService.js';
import { defaultProyectoDocumentoService as docs } from '../src/modules/proyectos/services/documentoService.js';

test('§37 Formato OFICIO: tamaño legal 216×343 disponible en el motor de impresión', () => {
  assert.deepEqual(
    { w: PAGE_SIZES_MM.oficio.w, h: PAGE_SIZES_MM.oficio.h },
    { w: 216, h: 343 },
  );
  assert.equal(PdfTheme.getPageSpec('oficio').h, 343);
  assert.equal(PdfTheme.getPageSpec('oficio').w, 216);
});

test('§37 Vencimientos de contratos: Vigente→Por Vencer→Vencido con fecha inyectada', async () => {
  await withIsolatedDb(async () => {
    const idA = contratos.createContrato({
      titulo: 'Vence después del preaviso', fecha_fin: '2026-01-20', dias_preaviso: 30,
    });
    contratos.updateContrato(idA, { estado: 'Vigente' });
    const idB = contratos.createContrato({
      titulo: 'Ya vencido al correr', fecha_fin: '2026-01-10', dias_preaviso: 30,
    });
    contratos.updateContrato(idB, { estado: 'Vigente' });

    const corrida1 = contratos.detectarAlertasVencimiento(null, { hoy: '2026-01-12' });
    assert.equal(contratos.getContrato(idA).estado, 'Por Vencer');
    assert.equal(contratos.getContrato(idB).estado, 'Vencido');
    assert.equal(corrida1.length, 2);

    // Segunda corrida el mismo día: sin transiciones nuevas (idempotente).
    assert.equal(contratos.detectarAlertasVencimiento(null, { hoy: '2026-01-12' }).length, 0);

    // Al pasar fecha_fin, el Por Vencer transiciona a Vencido (rol del job diario).
    const corrida2 = contratos.detectarAlertasVencimiento(null, { hoy: '2026-01-21' });
    assert.equal(contratos.getContrato(idA).estado, 'Vencido');
    assert.deepEqual(corrida2.map((a) => a.id), [idA]);
  });
});

test('§37 Versionado de documentos: snapshot por guardado, sin duplicar si no cambia, restauración append-only', async () => {
  await withIsolatedDb(async () => {
    const docId = docs.createDocumento({ titulo: 'Minuta', contenido_html: '<p>v1</p>' });
    let versiones = docs.listVersiones(docId);
    assert.equal(versiones.length, 1);
    assert.equal(versiones[0].version, 1);
    assert.equal(versiones[0].contenido_html, '<p>v1</p>');

    docs.updateDocumento(docId, { contenido_html: '<p>v2</p>' });
    versiones = docs.listVersiones(docId);
    assert.equal(versiones.length, 2);
    assert.equal(versiones[0].version, 2);
    assert.equal(versiones[0].contenido_html, '<p>v2</p>');
    assert.equal(versiones[1].contenido_html, '<p>v1</p>');

    docs.updateDocumento(docId, { contenido_html: '<p>v2</p>' });
    assert.equal(docs.listVersiones(docId).length, 2, 'guardar lo mismo no crea versión nueva');

    const v1 = docs.listVersiones(docId).find((v) => v.version === 1);
    const restaurado = docs.restaurarVersion(docId, v1.id);
    assert.equal(restaurado.contenido_html, '<p>v1</p>');
    versiones = docs.listVersiones(docId);
    assert.equal(versiones.length, 3, 'restaurar agrega una versión nueva; la historia no se reescribe');
    assert.equal(versiones[0].version, 3);

    assert.throws(
      () => docs.restaurarVersion(docId, 999999),
      /no pertenece al documento|no encontrada/i,
    );
  });
});
