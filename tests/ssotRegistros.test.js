import test from 'node:test';
import assert from 'node:assert/strict';

import {
  codigoTipoComprobanteAfip,
  codigoDocumentoAfip,
  normalizarCondicionIva,
  canonicalizeCondicionIva,
  tipoComprobanteDefaultAfip,
} from '../src/modules/afip/services/fiscalRules.js';

/**
 * Registros fiscales unificados: un solo mapa de códigos AFIP de
 * comprobante/documento (emisión y Libro IVA leen del mismo catálogo) y
 * un solo normalizador de condición IVA para contactos y canales.
 */

test('Codigos AFIP de comprobante: derivan del catalogo fiscal unico (con alias)', () => {
  assert.equal(codigoTipoComprobanteAfip('FA-A'), 1);
  assert.equal(codigoTipoComprobanteAfip('FA-B'), 6);
  assert.equal(codigoTipoComprobanteAfip('NC-C'), 13);
  assert.equal(codigoTipoComprobanteAfip('FCE-B'), 206);
  assert.equal(codigoTipoComprobanteAfip('NDA'), 2, 'alias sin guion');
  assert.equal(codigoTipoComprobanteAfip('FC-B'), 6, 'alias FC de compras');
  assert.equal(codigoTipoComprobanteAfip('XX-Z'), null);
});

test('Tipo default: ventas letra B y compras letra A salen del catalogo unico', () => {
  assert.equal(tipoComprobanteDefaultAfip({ claseDocumento: 'factura', letra: 'B' }), 'FA-B');
  assert.equal(tipoComprobanteDefaultAfip({ claseDocumento: 'nota_credito', letra: 'B' }), 'NC-B');
  assert.equal(tipoComprobanteDefaultAfip({ claseDocumento: 'nota_debito', letra: 'A' }), 'ND-A');
  assert.equal(tipoComprobanteDefaultAfip({ claseDocumento: 'factura', letra: 'A' }), 'FA-A');
});

test('Codigos AFIP de documento: LE/LC/CI ya no caen en el fallback generico', () => {
  assert.equal(codigoDocumentoAfip('CUIT'), 80);
  assert.equal(codigoDocumentoAfip('CUIL'), 86);
  assert.equal(codigoDocumentoAfip('DNI'), 96);
  assert.equal(codigoDocumentoAfip('LE'), 89);
  assert.equal(codigoDocumentoAfip('LC'), 90);
  assert.equal(codigoDocumentoAfip('CI'), 91);
  assert.equal(codigoDocumentoAfip('Pasaporte'), 94);
  assert.equal(codigoDocumentoAfip('Otro'), 99);
  assert.equal(codigoDocumentoAfip('TipoQueNoExiste'), null);
});

test('Condicion IVA: un solo normalizador para contactos y canales', () => {
  assert.equal(normalizarCondicionIva('Responsable Inscripto'), 'Responsable Inscripto');
  assert.equal(normalizarCondicionIva('RI'), 'Responsable Inscripto');
  assert.equal(normalizarCondicionIva('Monotributista'), 'Monotributo');
  assert.equal(normalizarCondicionIva('MONO'), 'Monotributo');
  assert.equal(normalizarCondicionIva('exento'), 'Exento');
  assert.equal(normalizarCondicionIva('CF'), 'Consumidor Final');
  assert.equal(normalizarCondicionIva('nc'), 'No Categorizado');
  assert.equal(normalizarCondicionIva('cualquier otra cosa'), '');
  assert.equal(normalizarCondicionIva(''), '');

  // canonicalize conserva su contrato: fallback solo si no hay texto.
  assert.equal(canonicalizeCondicionIva(''), 'Consumidor Final');
  assert.equal(canonicalizeCondicionIva('Monotributista'), 'Monotributo');
  assert.equal(canonicalizeCondicionIva('texto libre'), 'texto libre');
});
