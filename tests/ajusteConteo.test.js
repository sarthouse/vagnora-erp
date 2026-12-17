import test from 'node:test';
import assert from 'node:assert/strict';

import { convertirLineasAjusteConteo, stockActualDesdeQuants, contarSeriesLinea } from '../public/modules/inventario/lib/ajusteConteo.js';

test('Ajuste por conteo: sobrante ingresa, faltante egresa y sin diferencia se excluye', () => {
  const stocks = { 1: 10, 2: 5, 3: 7 };
  const { lineas, errores } = convertirLineasAjusteConteo([
    { producto_id: 1, contado: 13, lote: '' },
    { producto_id: 2, contado: 2, lote: '' },
    { producto_id: 3, contado: 7, lote: '' },
  ], (l) => stocks[l.producto_id]);

  assert.deepEqual(errores, []);
  assert.equal(lineas.length, 2);
  assert.equal(lineas[0].cantidad, 3);
  assert.equal(lineas[0].direccion, 'ingreso');
  assert.equal(lineas[1].cantidad, 3);
  assert.equal(lineas[1].direccion, 'egreso');
  assert.equal(lineas[0].contado, undefined);
});

test('Ajuste por conteo: sin contado o negativo es error por línea', () => {
  const sinContado = convertirLineasAjusteConteo([{ producto_id: 1, contado: null }], () => 4);
  assert.equal(sinContado.lineas.length, 0);
  assert.match(sinContado.errores[0], /cantidad contada/);

  const negativo = convertirLineasAjusteConteo([{ producto_id: 1, contado: -2 }], () => 4);
  assert.equal(negativo.lineas.length, 0);
  assert.match(negativo.errores[0], /desde cero/);
});

test('Ajuste por conteo: producto serializable exige la cantidad de series de la diferencia', () => {
  const ok = convertirLineasAjusteConteo([
    { producto_id: 9, contado: 12, seriales: 'S1, S2', _requiere_serial: 1 },
  ], () => 10);
  assert.deepEqual(ok.errores, []);
  assert.equal(ok.lineas.length, 1);
  assert.equal(ok.lineas[0]._requiere_serial, undefined);

  const mal = convertirLineasAjusteConteo([
    { producto_id: 9, contado: 15, seriales: 'S1', _requiere_serial: 1 },
  ], () => 10);
  assert.equal(mal.lineas.length, 0);
  assert.match(mal.errores[0], /series/);
});

test('Stock actual desde quants: filtra por producto, ubicación y lote', () => {
  const quants = [
    { producto_id: 1, ubicacion_id: 10, lote_codigo: 'L1', cantidad: 4 },
    { producto_id: 1, ubicacion_id: 10, lote_codigo: 'L2', cantidad: 6 },
    { producto_id: 1, ubicacion_id: 20, lote_codigo: 'L1', cantidad: 100 },
    { producto_id: 2, ubicacion_id: 10, lote_codigo: 'L1', cantidad: 50 },
  ];
  assert.equal(stockActualDesdeQuants(quants, { producto_id: 1, ubicacion_id: 10 }), 10);
  assert.equal(stockActualDesdeQuants(quants, { producto_id: 1, ubicacion_id: 10, lote: 'L1' }), 4);
  assert.equal(stockActualDesdeQuants(quants, { producto_id: 1, ubicacion_id: 10, lote: 'L9' }), 0);
  assert.equal(stockActualDesdeQuants({ items: quants }, { producto_id: 2, ubicacion_id: 10 }), 50);
});

test('Conteo de series: acepta texto separado y JSON', () => {
  assert.equal(contarSeriesLinea({ seriales: 'A, B;C' }), 3);
  assert.equal(contarSeriesLinea({ seriales_json: '["A","B"]' }), 2);
  assert.equal(contarSeriesLinea({}), 0);
});
