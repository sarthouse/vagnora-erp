import test from 'node:test';
import assert from 'node:assert/strict';

import { crc32, readXlsxRowsFromBuffer, writeXlsxBuffer, filasToObjects } from '../src/core/xlsxEngine.js';
import { resolverFilasImportacion } from '../src/modules/exchange/services/importService.js';

test('xlsxEngine: escritura y lectura roundtrip con textos, números y celdas vacías', () => {
  const rows = [
    ['nombre', 'monto', 'nota'],
    ['Zapatería Centro', 1250.5, 'con ñ y <tag> & comillas'],
    ['Vacío', 0, ''],
  ];
  const buf = writeXlsxBuffer(rows, { sheetName: 'Contactos' });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 200);

  const leidas = readXlsxRowsFromBuffer(buf);
  assert.deepEqual(leidas[0], ['nombre', 'monto', 'nota']);
  assert.equal(leidas[1][0], 'Zapatería Centro');
  assert.equal(leidas[1][1], '1250.5');
  assert.equal(leidas[1][2], 'con ñ y <tag> & comillas');
  assert.equal(leidas[2][0], 'Vacío');
  assert.equal(leidas[2][1], '0');
});

test('xlsxEngine: CRC32 de las entradas del ZIP generado es correcto', () => {
  const buf = writeXlsxBuffer([['a', 'b'], ['1', '2']], { sheetName: 'Datos' });
  // Recorrer el directorio central y verificar cada CRC contra el contenido
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0);
  const total = buf.readUInt16LE(eocd + 10);
  let cd = buf.readUInt32LE(eocd + 16);
  let verificadas = 0;
  for (let n = 0; n < total; n++) {
    assert.equal(buf.readUInt32LE(cd), 0x02014b50);
    const crcEsperado = buf.readUInt32LE(cd + 16);
    const compSize = buf.readUInt32LE(cd + 20);
    const nameLen = buf.readUInt16LE(cd + 28);
    const extraLen = buf.readUInt16LE(cd + 30);
    const commentLen = buf.readUInt16LE(cd + 32);
    const localOffset = buf.readUInt32LE(cd + 42);
    const lfhNameLen = buf.readUInt16LE(localOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lfhNameLen + lfhExtraLen;
    const contenido = buf.subarray(dataStart, dataStart + compSize);
    assert.equal(crc32(contenido), crcEsperado);
    verificadas++;
    cd += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(verificadas, 5);
});

test('importación: resolverFilasImportacion acepta XLSX en base64 igual que filas CSV', () => {
  const buf = writeXlsxBuffer([
    ['nombre', 'cuit', 'es_proveedor'],
    ['Curtiembre Sur', '30-98765432-1', 1],
    ['Zapatería Centro', '30-12345678-1', 0],
  ], { sheetName: 'contactos' });

  const desdeXlsx = resolverFilasImportacion({ archivo_base64: buf.toString('base64') });
  assert.equal(desdeXlsx.length, 2);
  assert.equal(desdeXlsx[0].nombre, 'Curtiembre Sur');
  assert.equal(desdeXlsx[0].cuit, '30-98765432-1');
  assert.equal(desdeXlsx[1].nombre, 'Zapatería Centro');

  const desdeFilas = resolverFilasImportacion({ rows: [{ nombre: 'X' }] });
  assert.deepEqual(desdeFilas, [{ nombre: 'X' }]);

  const objetos = filasToObjects([['a', 'b'], ['1', '2'], ['', '']]);
  assert.deepEqual(objetos, [{ a: '1', b: '2' }]);
});

test('xlsxEngine: translateFormulaToEn traduce funciones y separadores fuera de comillas', async () => {
  const { translateFormulaToEn } = await import('../src/core/xlsxEngine.js');
  assert.equal(translateFormulaToEn('=SUMA(A1;A2)'), 'SUM(A1,A2)');
  assert.equal(translateFormulaToEn('=AVG(A1:A3)'), 'AVERAGE(A1:A3)');
  assert.equal(translateFormulaToEn('=PROMEDIO(A1:A3)'), 'AVERAGE(A1:A3)');
  assert.equal(translateFormulaToEn('=SI(A1>0;SUMAR.SI(B1:B9;">0";C1:C9);0)'), 'IF(A1>0,SUMIF(B1:B9,">0",C1:C9),0)');
  assert.equal(translateFormulaToEn('=CONCATENAR("a;SUMA(",A1)'), 'CONCATENATE("a;SUMA(",A1)');
  assert.equal(translateFormulaToEn('=CONTAR.SI(A:A;YA(A1))'), 'COUNTIF(A:A,YA(A1))');
  assert.equal(translateFormulaToEn('SUMA(A1)'), 'SUM(A1)');
});

test('xlsxEngine: escritura rica con formulas, cacheados, estilos, freeze y nombres saneados', async () => {
  const { writeXlsxBuffer, readXlsxSheetsFromBuffer } = await import('../src/core/xlsxEngine.js');
  const buf = writeXlsxBuffer([], {
    sheets: [
      {
        nombre: 'A/B:C*',
        columnas: [{ nombre: 'Concepto' }, { nombre: 'Importe' }],
        filas: [['Cuero', '=SUMA(A2:A2)'], ['Suelas', 250.5], ['Error', '=1/0'], ['Texto', '=MAYUSC(B2)'], ['Saludo', '=MAYUSC(A2)']],
        estilos: { A2: { bold: true, bgHex: '#FEF9C3' } },
        freezeRows: 1,
        freezeCols: 1,
        cachedValues: { B1: 5, B3: '#DIV/0!', B4: '#CICLO!', B5: 'HOLA' },
      },
      { nombre: 'A B C', filas: [['x']], columnas: [{ nombre: 'Col' }] },
    ],
  });
  const xmlTxt = buf.toString('utf8');
  assert.ok(xmlTxt.includes('<calcPr fullCalcOnLoad="1"/>'));
  assert.ok(xmlTxt.includes('<f>SUM(A3:A3)</f><v>5</v>'), 'la referencia se corre una fila por el encabezado');
  assert.ok(xmlTxt.includes('t="e"'));
  assert.ok(xmlTxt.includes('#DIV/0!'));
  assert.ok(xmlTxt.includes('#REF!'));
  assert.ok(xmlTxt.includes('t="str"'));
  assert.ok(xmlTxt.includes('<v>HOLA</v>'));
  assert.ok(xmlTxt.includes('ySplit="2"'));
  assert.ok(xmlTxt.includes('topLeftCell="B3"'));
  assert.ok(xmlTxt.includes('name="A B C (2)"'), 'el segundo nombre saneado se deduplica con sufijo');

  const sheets = readXlsxSheetsFromBuffer(buf);
  const filas = sheets['A B C'];
  assert.deepEqual(filas[0], ['Concepto', 'Importe']);
  assert.equal(filas[1][0], 'Cuero');
  assert.equal(filas[1][1], '5', 'el valor cacheado de la formula se lee de vuelta');
  assert.equal(filas[2][1], '250.5');
});
