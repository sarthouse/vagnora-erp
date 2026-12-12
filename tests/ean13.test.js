import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeEan13Modules, ean13CheckDigit, drawEan13 } from '../src/core/print/ean13.js';

test('EAN-13: estructura 95 módulos con guardas y centros correctos', () => {
  const mods = encodeEan13Modules('5901234123457');
  assert.equal(mods.length, 95);
  assert.equal(mods.slice(0, 3).join(''), '101');
  assert.equal(mods.slice(45, 50).join(''), '01010');
  assert.equal(mods.slice(92).join(''), '101');
  // 5 -> LGGLLG sobre 9,0,1,2,3,4
  assert.equal(mods.slice(3, 45).join(''), '000101101001110110011001001101111010011101');
});

test('EAN-13: verificador Módulo-10 y rechazo de códigos inválidos', () => {
  assert.equal(ean13CheckDigit('590123412345'), '7');
  assert.equal(ean13CheckDigit('779000000001'), '0');
  assert.equal(encodeEan13Modules('5901234123458'), null);
  assert.equal(encodeEan13Modules('ABC123'), null);
  assert.equal(encodeEan13Modules(''), null);
  assert.equal(encodeEan13Modules('590123412345')?.length, 95);
});

test('EAN-13: drawEan13 emite rectángulos solo para módulos en 1', () => {
  const rects = [];
  const doc = { rect: (x, y, w, h, o) => rects.push({ x, y, w, h, o }) };
  assert.equal(drawEan13(doc, '5901234123457', 0, 0, 95, 10), true);
  assert.ok(rects.length > 20);
  assert.ok(rects.every(r => r.h === 10 && r.o.fill));
  assert.equal(drawEan13(doc, 'no-numerico', 0, 0, 95, 10), false);
});
