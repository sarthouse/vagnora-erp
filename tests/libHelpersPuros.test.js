import test from 'node:test';
import assert from 'node:assert/strict';

import { getJurisdiccionByProvincia } from '../public/lib/jurisdicciones.js';
import {
  extractLetraComprobante,
  resolveNotaTipoFromOrigen,
  normalizeCondicionIvaClient,
  resolveLetraFiscalClient,
  resolveComprobanteMeta,
} from '../public/lib/comprobantesAr.js';
import {
  parseCustomFieldOpciones,
  isCustomFieldKey,
  extractCustomFieldPatch,
} from '../public/lib/customFieldsHelper.js';

test('lib/jurisdicciones: resuelve por nombre, acentos, codigo, letra y alias', () => {
  assert.equal(getJurisdiccionByProvincia('Córdoba')?.codigo, '904');
  assert.equal(getJurisdiccionByProvincia('cordoba')?.codigo, '904', 'sin acentos ni mayusculas');
  assert.equal(getJurisdiccionByProvincia('901')?.nombre, 'Ciudad Autónoma de Buenos Aires');
  assert.equal(getJurisdiccionByProvincia('CABA')?.codigo, '901', 'alias');
  assert.equal(getJurisdiccionByProvincia('AR-X')?.codigo, '904', 'codigo ISO de 1 letra');
  assert.equal(getJurisdiccionByProvincia('x')?.codigo, '904');
  assert.equal(getJurisdiccionByProvincia('') ?? null, null);
  assert.equal(getJurisdiccionByProvincia('Narnia'), null);
  assert.equal(getJurisdiccionByProvincia(null), null);
});

test('lib/comprobantesAr: letra, tipo de nota y condicion IVA del cliente', () => {
  assert.equal(extractLetraComprobante('FA-A'), 'A');
  assert.equal(extractLetraComprobante('NC-B'), 'B');
  assert.equal(extractLetraComprobante('FX'), 'X');
  assert.equal(extractLetraComprobante('INT'), 'X');
  assert.equal(extractLetraComprobante(''), null);
  assert.equal(extractLetraComprobante(null), null);

  assert.equal(resolveNotaTipoFromOrigen('FA-A'), 'NC-A');
  assert.equal(resolveNotaTipoFromOrigen('FA-A', 'nota_debito'), 'ND-A');
  assert.equal(resolveNotaTipoFromOrigen('FX'), 'NCX');
  assert.equal(resolveNotaTipoFromOrigen('FCE-B'), 'NCE-B');
  assert.equal(resolveNotaTipoFromOrigen(''), 'NC-B', 'sin origen cae a letra B');

  assert.equal(normalizeCondicionIvaClient('Responsable Inscripto'), 'RI');
  assert.equal(normalizeCondicionIvaClient('Monotributista'), 'MONO');
  assert.equal(normalizeCondicionIvaClient('Consumidor Final'), 'CF');
  assert.equal(normalizeCondicionIvaClient('Exento'), 'EXENTO');
  assert.equal(normalizeCondicionIvaClient('No Inscripto'), 'OTRO');
  assert.equal(normalizeCondicionIvaClient(''), 'OTRO');

  assert.equal(resolveLetraFiscalClient('Responsable Inscripto', 'Responsable Inscripto'), 'A');
  assert.equal(resolveLetraFiscalClient('Responsable Inscripto', 'Monotributista'), 'A');
  assert.equal(resolveLetraFiscalClient('Responsable Inscripto', 'Consumidor Final'), 'B');
  assert.equal(resolveLetraFiscalClient('Monotributista', 'Responsable Inscripto'), 'C');
  assert.equal(resolveLetraFiscalClient('Exento', 'Exento'), 'C');
  assert.equal(resolveLetraFiscalClient('', 'Responsable Inscripto'), null);
});

test('lib/comprobantesAr: resolveComprobanteMeta mapea internos y codigos de secuencia', () => {
  const int = resolveComprobanteMeta('INT');
  assert.equal(int.letra, 'X');
  assert.match(int.seqCode, /_x$/);
  assert.equal(int.cbteCode, 'cbte:FX');

  const ncInt = resolveComprobanteMeta('INT', 'nota_credito');
  assert.equal(ncInt.cbteCode, 'cbte:NCX');

  const faB = resolveComprobanteMeta('FA-B');
  assert.equal(faB.letra, 'B');
  assert.match(faB.seqCode, /_b$/);
});

test('lib/customFieldsHelper: parseo de opciones y claves __cf_ (puro)', () => {
  assert.deepEqual(parseCustomFieldOpciones('["Rojo", "Azul"]'), ['Rojo', 'Azul']);
  assert.deepEqual(parseCustomFieldOpciones('Rojo, Azul ,,'), ['Rojo', 'Azul']);
  assert.deepEqual(parseCustomFieldOpciones([' a ', '', 'b']), ['a', 'b']);
  assert.deepEqual(parseCustomFieldOpciones('{"no":"array"}'), []);
  assert.deepEqual(parseCustomFieldOpciones(''), []);
  assert.deepEqual(parseCustomFieldOpciones(null), []);
  assert.deepEqual(parseCustomFieldOpciones(undefined), []);

  assert.equal(isCustomFieldKey('__cf_color'), true);
  assert.equal(isCustomFieldKey('color'), false);
  assert.equal(isCustomFieldKey(null), false);
  assert.equal(isCustomFieldKey(''), false);

  assert.deepEqual(extractCustomFieldPatch('__cf_color', 'Rojo'), { color: 'Rojo' });
  assert.deepEqual(extractCustomFieldPatch('__cf_numero_x', 42), { numero_x: 42 });
});
