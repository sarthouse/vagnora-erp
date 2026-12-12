import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeCode128Modules, code128Checksum, drawCode128 } from '../src/core/print/code128.js';

test('Code128-B: largo = 11×(start+datos+checksum) + 13 (stop)', () => {
  assert.equal(encodeCode128Modules('HOLA-123').length, 123);
  assert.equal(encodeCode128Modules('A').length, 11 * 3 + 13);
});

test('Code128-B: Start B (211214) y Stop (2331112) en los extremos', () => {
  const mods = encodeCode128Modules('A');
  assert.equal(mods.slice(0, 11).join(''), '11010010000');
  assert.equal(mods.slice(-13).join(''), '1100011101011');
});

test('Code128-B: checksum módulo 103 verificado a mano (HOLA -> 90)', () => {
  // StartB=104; H=40×1, O=47×2, L=44×3, A=33×4 → 104+40+94+132+132=502 → 502%103=90
  assert.equal(code128Checksum([40, 47, 44, 33]), 90);
});

test('Code128-B: rechaza vacío y caracteres fuera de ASCII imprimible', () => {
  assert.equal(encodeCode128Modules(''), null);
  assert.equal(encodeCode128Modules('áéí'), null);
  assert.equal(encodeCode128Modules('con\ttab'), null);
});

test('Code128-B: drawCode128 emite rectángulos y devuelve false sin texto válido', () => {
  const rects = [];
  const doc = { rect: (x, y, w, h, o) => rects.push({ x, y, w, h, o }) };
  assert.equal(drawCode128(doc, 'SKU-123', 0, 0, 60, 10), true);
  assert.ok(rects.length > 10);
  assert.equal(drawCode128(doc, 'áé', 0, 0, 60, 10), false);
});
