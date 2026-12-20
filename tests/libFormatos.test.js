import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseMontoAr,
  soloDigitosDocumento,
  esCuitCuilValido,
  formatearCuitCuil,
  sincronizarFechasLicencia,
} from '../public/lib/ssotConstants.js';
import { fmtMoney, fmtNum, fmtPct, fmtDate, fmtDateTime, esc, setDecimalesConfig } from '../public/lib/format.js';

test('lib/formatos: parseMontoAr acepta formato argentino, plano, negativos y basura', () => {
  assert.equal(parseMontoAr('1.234,56'), 1234.56);
  assert.equal(parseMontoAr('1234,56'), 1234.56);
  assert.equal(parseMontoAr('1234.56'), 1234.56);
  assert.equal(parseMontoAr('1.234.567'), 1234567);
  assert.equal(parseMontoAr('$ 2.500,00'), 2500);
  assert.equal(parseMontoAr('-1.234,5'), -1234.5);
  assert.equal(parseMontoAr(42.5), 42.5);
  assert.equal(parseMontoAr(''), 0);
  assert.equal(parseMontoAr(null), 0);
  assert.equal(parseMontoAr(undefined), 0);
  assert.equal(parseMontoAr('no-es-un-monto'), 0);
  assert.equal(parseMontoAr(NaN), 0);
});

test('lib/formatos: CUIT/CUIL digitos, checksum AFIP y formateo', () => {
  assert.equal(soloDigitosDocumento('20-12345678-6'), '20123456786');
  assert.equal(soloDigitosDocumento(null), '');
  assert.equal(soloDigitosDocumento('abc'), '');

  assert.equal(esCuitCuilValido('20123456786'), true);
  assert.equal(esCuitCuilValido('20-12345678-6'), true);
  assert.equal(esCuitCuilValido('20000000019'), true, 'caso resto 1 tipo 20 exige digito 9');
  assert.equal(esCuitCuilValido('20123456787'), false, 'digito verificador incorrecto');
  assert.equal(esCuitCuilValido('12345678'), false, 'DNI de 8 digitos no es CUIT');
  assert.equal(esCuitCuilValido(''), false);
  assert.equal(esCuitCuilValido(null), false);

  assert.equal(formatearCuitCuil('20123456786'), '20-12345678-6');
  assert.equal(formatearCuitCuil('12345678'), '12345678', 'sin 11 digitos devuelve el texto recortado');
  assert.equal(formatearCuitCuil(null), '');
});

test('lib/formatos: sincronizarFechasLicencia deriva dias y fechas en ambos sentidos', () => {
  const porDias = sincronizarFechasLicencia({ fecha_desde: '2026-12-18', fecha_hasta: '', dias: 5 }, 'dias');
  assert.equal(porDias.fecha_hasta, '2026-12-22', '5 dias corridos desde el 18 inclusive');

  const porFechas = sincronizarFechasLicencia({ fecha_desde: '2026-12-18', fecha_hasta: '2026-12-20' }, 'fecha_hasta');
  assert.equal(porFechas.dias, 3);

  // Habiles: viernes 18/12/2026 + 3 dias habiles = martes 22 (saltea sab/dom).
  const habiles = sincronizarFechasLicencia({ fecha_desde: '2026-12-18', fecha_hasta: '', dias: 3 }, 'dias', { corridos: false });
  assert.equal(habiles.fecha_hasta, '2026-12-22');

  const sinDesde = sincronizarFechasLicencia({ fecha_hasta: '2026-12-20' }, 'dias');
  assert.equal(sinDesde.fecha_hasta, '2026-12-20', 'sin desde devuelve la fila tal cual');
});

test('lib/formatos: fmtMoney/fmtNum/fmtPct y decimales configurables', () => {
  assert.equal(fmtMoney(0), '$0');
  assert.equal(fmtMoney(1234.5), '$1.234,5');
  assert.equal(fmtMoney(-99.9), '$-99,9');
  assert.equal(fmtMoney(null), '$0');
  assert.equal(fmtNum(1234567.891), '1.234.567,891');
  assert.equal(fmtNum(0), '0');
  assert.equal(fmtPct(12.345), '12,3%');

  setDecimalesConfig({ decimales_monto: 0 });
  try {
    assert.equal(fmtMoney(1234.5), '$1.235', 'respeta la configuracion de decimales');
  } finally {
    setDecimalesConfig({ decimales_monto: 2 });
  }
  assert.equal(fmtMoney(1234.5), '$1.234,5');
});

test('lib/formatos: fechas y escape de HTML toleran vacios e invalidos', () => {
  assert.equal(fmtDate('2026-12-20'), '20/12/2026');
  assert.equal(fmtDate('2026-12-20T10:30:00'), '20/12/2026');
  assert.equal(fmtDate(null), '');
  assert.equal(fmtDate(''), '');
  assert.equal(fmtDate('no-es-fecha'), 'no-es-fecha', 'un valor invalido se devuelve sin romper');
  assert.match(fmtDateTime('2026-12-20T10:30:00'), /^20\/12\/2026, 10:30/);
  assert.equal(fmtDateTime(null), '');

  assert.equal(esc('<b>&"'), '&lt;b&gt;&amp;&quot;');
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
});

test('UI helpers: estadoBadge unificado y cargarConFallback distingue fallo de vacío', async () => {
  const { estadoBadge, cargarConFallback, bannerErrorCargaHTML } = await import('../public/lib/format.js');
  assert.ok(estadoBadge('Confirmada').includes('badge-ok'));
  assert.ok(estadoBadge('En Producción').includes('En producción'));
  assert.ok(estadoBadge('pendiente').includes('badge-warn'));
  assert.ok(estadoBadge('').includes('badge-muted'));

  const { valores, fallos } = await cargarConFallback([
    async () => [1, 2],
    async () => { throw new Error('red caída'); },
    async () => [],
  ], [[], [], []]);
  assert.deepEqual(valores, [[1, 2], [], []]);
  assert.equal(fallos, 1, 'un fallo de red se cuenta, la lista vacía legítima no');
  assert.ok(bannerErrorCargaHTML().includes('Reintentá'));
});
