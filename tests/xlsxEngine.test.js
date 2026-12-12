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
    ['Zapatería Centro', '30-12345678-9', 0],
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
