import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { parseCsvRows, parseCsvExtracto } from '../src/core/csvParser.js';
import { extraerTextoDocumento } from '../src/core/extraerDocumento.js';
import { writeZipBuffer } from '../src/core/xlsxEngine.js';
import { ProyectoService } from '../src/modules/proyectos/services/proyectoService.js';
import { defaultProyectoHojaService } from '../src/modules/proyectos/services/hojaService.js';
import { defaultProyectoDocumentoService } from '../src/modules/proyectos/services/documentoService.js';
import { GoogleSheetsService } from '../src/modules/proyectos/services/googleSheetsService.js';
import { GoogleDocsService } from '../src/modules/proyectos/services/googleDocsService.js';

const jsonRes = (data, status = 200) => ({
  ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data),
});

test('csvParser único: comillas con salto interno, ; y ,, formato AR y debe/haber', () => {
  const filas = parseCsvRows('fecha;concepto;monto\n05/12/2026;"Cobro, con coma";1.234,56\n06/12/2026;"Multi\nlinea";100,00');
  assert.equal(filas.length, 3);
  assert.equal(filas[1][1], 'Cobro, con coma');
  assert.equal(filas[2][1], 'Multi\nlinea');

  const movs = parseCsvExtracto('fecha;concepto;referencia;debe;haber\n05/12/2026;Cobro;R1;;1.234,56\n06/12/2026;Pago;R2;300,00;');
  assert.equal(movs.length, 2);
  assert.equal(movs[0].monto, 1234.56);
  assert.equal(movs[1].monto, -300);
  assert.equal(movs[0].referencia, 'R1');

  const movsComa = parseCsvExtracto('2026-12-05,Transferencia,REF-9,500.00');
  assert.equal(movsComa[0].monto, 500);
  assert.equal(movsComa[0].referencia, 'REF-9');
});

test('docImporter: txt, md, html sanitizado, docx y pptx sintéticos, y ZIP inválido legible', () => {
  const txt = extraerTextoDocumento({ buffer: Buffer.from('Título del texto\n\nSegundo párrafo.'), nombreArchivo: 'nota.txt' });
  assert.ok(txt.contenido_html.includes('Título del texto'));
  assert.equal(txt.formato, 'txt');

  const md = extraerTextoDocumento({ buffer: Buffer.from('# Encabezado\n\nPárrafo md.'), nombreArchivo: 'doc.md' });
  assert.ok(md.contenido_html.includes('Párrafo md'));

  const html = extraerTextoDocumento({
    buffer: Buffer.from('<html><head><title>Mi HTML</title><script>alert(1)</script></head><body><p>Hola <strong>mundo</strong></p><script>malo()</script></body></html>'),
    nombreArchivo: 'pagina.html',
  });
  assert.ok(html.contenido_html.includes('Hola'));
  assert.ok(!html.contenido_html.includes('<script'), 'el script se sanitiza fuera');
  assert.equal(html.titulo, 'Mi HTML');

  const docxXml = '<?xml version="1.0"?><w:document xmlns:w="x"><w:body>'
    + '<w:p><w:r><w:t>Primer párrafo</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>Segundo &amp; final</w:t></w:r></w:p>'
    + '</w:body></w:document>';
  const docxBuf = writeZipBuffer([['word/document.xml', Buffer.from(docxXml)]]);
  const docx = extraerTextoDocumento({ buffer: docxBuf, nombreArchivo: 'informe.docx' });
  assert.ok(docx.contenido_html.includes('Primer párrafo'));
  assert.ok(docx.contenido_html.includes('Segundo &amp; final'));
  assert.equal(docx.formato, 'docx');

  const slide = (txt) => `<?xml version="1.0"?><p:sld xmlns:p="x" xmlns:a="y"><p:sp><p:txBody><a:p><a:r><a:t>${txt}</a:t></a:r></a:p></p:txBody></p:sp></p:sld>`;
  const pptxBuf = writeZipBuffer([
    ['ppt/slides/slide1.xml', Buffer.from(slide('Portada'))],
    ['ppt/slides/slide2.xml', Buffer.from(slide('Contenido'))],
  ]);
  const pptx = extraerTextoDocumento({ buffer: pptxBuf, nombreArchivo: 'deck.pptx' });
  assert.ok(pptx.contenido_html.includes('Diapositiva 1'));
  assert.ok(pptx.contenido_html.includes('Contenido'));
  assert.match(pptx.texto_plano, /Diapositiva 2/);

  assert.throws(
    () => extraerTextoDocumento({ buffer: Buffer.from('esto no es un zip'), nombreArchivo: 'roto.docx' }),
    /no es un ZIP válido|XLSX inválido|inválido/i,
  );
});

test('Google Sheets/Docs con fetch mockeado: exportar e importar hoja y documento de proyecto', async () => {
  await withIsolatedDb(async () => {
    const proyectos = new ProyectoService();
    const pry = proyectos.createProyecto({ nombre: 'Proyecto Google' });
    const pid = pry.id ?? pry;

    // ── Sheets: exportar hoja existente ──
    const hoja = defaultProyectoHojaService.createHoja({
      proyecto_id: pid, nombre: 'Costos',
      solapas: [{ nombre: 'Datos', columnas: [{ key: 'c1', nombre: 'Concepto' }, { key: 'c2', nombre: 'Importe' }], filas: [{ c1: 'Papel', c2: '1234' }] }],
    });
    const hojaId = hoja.id ?? hoja;

    const llamadasSheets = [];
    const sheetsSvc = new GoogleSheetsService({
      getTokenFn: async () => 'TOKEN-TEST',
      fetchFn: async (url, opts = {}) => {
        llamadasSheets.push({ url: String(url), method: opts.method || 'GET', body: opts.body });
        if (String(url).endsWith('/spreadsheets') && opts.method === 'POST') return jsonRes({ spreadsheetId: 'SID-1' });
        if (String(url).includes(':batchUpdate')) return jsonRes({});
        if (String(url).includes('/values/')) {
          if (opts.method === 'PUT') return jsonRes({});
          return jsonRes({ values: [['Concepto', 'Importe'], ['Tinta', '500'], ['Papel', '1234']] });
        }
        if (String(url).includes('/spreadsheets/SID-9')) {
          return jsonRes({ spreadsheetId: 'SID-9', properties: { title: 'Planilla importada' }, sheets: [{ properties: { title: 'Datos' } }] });
        }
        return jsonRes({}, 404);
      },
    });

    const exportado = await sheetsSvc.exportarHojaProyecto(hojaId);
    assert.equal(exportado.spreadsheet_id, 'SID-1');
    const putValores = llamadasSheets.find((l) => l.method === 'PUT');
    assert.ok(putValores, 'se vuelcan los valores');
    assert.ok(String(putValores.body).includes('Papel'));

    const importado = await sheetsSvc.importarHojaProyecto('SID-9', { proyecto_id: pid, nombre: 'Costos importados' });
    assert.equal(importado.creada, true);
    assert.equal(importado.hoja.nombre, 'Costos importados');
    assert.equal(importado.hoja.filas.length, 2);
    assert.equal(importado.hoja.filas[0].c1, 'Tinta');

    // ── Docs: exportar e importar documento ──
    const docCreado = defaultProyectoDocumentoService.createDocumento({
      proyecto_id: pid, titulo: 'Informe Google', tipo: 'articulo',
      contenido_html: '<p>Hola <strong>mundo</strong></p><p>Segundo párrafo.</p>',
    });
    const docId = docCreado.id ?? docCreado;

    const llamadasDocs = [];
    const docsSvc = new GoogleDocsService({
      getTokenFn: async () => 'TOKEN-TEST',
      fetchFn: async (url, opts = {}) => {
        llamadasDocs.push({ url: String(url), method: opts.method || 'GET', body: opts.body });
        const u = String(url);
        if (u.endsWith('/documents') && opts.method === 'POST') return jsonRes({ documentId: 'GDOC-1' });
        if (u.includes(':batchUpdate')) return jsonRes({});
        if (u.includes('/documents/GDOC-9')) {
          return jsonRes({
            title: 'Doc importado',
            body: {
              content: [
                { paragraph: { elements: [{ textRun: { content: 'Párrafo importado\n' } }] } },
                {
                  table: {
                    tableRows: [{
                      tableCells: [
                        { content: [{ paragraph: { elements: [{ textRun: { content: 'A1\n' } }] } }] },
                        { content: [{ paragraph: { elements: [{ textRun: { content: 'B1\n' } }] } }] },
                      ],
                    }],
                  },
                },
              ],
            },
          });
        }
        return jsonRes({}, 404);
      },
    });

    const exportadoDoc = await docsSvc.exportarDocumentoProyecto(docId);
    assert.equal(exportadoDoc.google_doc_id, 'GDOC-1');
    assert.ok(llamadasDocs.some((l) => String(l.body).includes('Hola mundo')), 'el texto llega a batchUpdate');

    const importadoDoc = await docsSvc.importarDocumentoProyecto('GDOC-9', { proyecto_id: pid });
    assert.ok(importadoDoc.documento.contenido_html.includes('Párrafo importado'));
    assert.ok(importadoDoc.documento.contenido_html.includes('<table>'));
    assert.ok(importadoDoc.documento.contenido_html.includes('A1'));
  });
});
