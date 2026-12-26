import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import {
  createPuntoVenta,
  getNextNumeroDocumento,
  listPuntosVenta,
  resolveNumeroDocumento,
  reservarNumero,
} from '../src/modules/base/services/configService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { getConnection } from '../src/db/connection.js';
import { consolidarSecuenciasCanonicas, verificarConsolidacionSecuencias, ajustarSecuenciasInternasSinPv } from '../src/db/migrations.js';
import { listSecuencias } from '../src/modules/base/services/configService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { MODELS } from '../src/db/models.js';

function crearPvLibre(nombre) {
  const siguiente = Math.max(0, ...listPuntosVenta().map(p => Number(p.numero) || 0)) + 1;
  createPuntoVenta({ numero: siguiente, nombre });
  return siguiente;
}

test('Secuencias (§13 Fase 1): resolución canónica y avance atómico', async (t) => {
  await t.test('la vista previa no consume y dos reservas no repiten', () => withIsolatedDb(() => {
    const previa1 = getNextNumeroDocumento('cobro', 1, { advance: false });
    const previa2 = getNextNumeroDocumento('cobro', 1, { advance: false });
    assert.equal(previa2.siguiente, previa1.siguiente, 'la vista previa repetida no consume');

    const primera = reservarNumero({ tipo: 'cobro', puntoVentaNumero: 1 });
    const segunda = reservarNumero({ tipo: 'cobro', puntoVentaNumero: 1 });
    assert.equal(primera.siguiente, previa1.siguiente);
    assert.equal(segunda.siguiente, previa1.siguiente + 1);

    const previa3 = getNextNumeroDocumento('cobro', 1, { advance: false });
    assert.equal(previa3.siguiente, previa1.siguiente + 2);
  }, 'seq_prev'));

  await t.test('FA-A y FA-B numeran en paralelo en el mismo PV', () => withIsolatedDb(() => {
    const faA1 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-A' });
    const faB1 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-B' });
    const faA2 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-A' });
    assert.match(faA1.numero, /^FA 0001-/);
    assert.match(faB1.numero, /^FB 0001-/);
    assert.equal(faB1.siguiente, faA1.siguiente, 'cada letra tiene su propio contador');
    assert.equal(faA2.siguiente, faA1.siguiente + 1);
  }, 'seq_afip'));

  await t.test('Fase 4: el tipo legado sin código canónico ya no resuelve', () => withIsolatedDb(() => {
    assert.throws(
      () => getNextNumeroDocumento('venta_b', 1, { advance: false }),
      /Secuencia no configurada/,
    );
    const porCodigo = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-B' });
    assert.match(porCodigo.numero, /^FB 0001-/);
  }, 'seq_alias'));

  await t.test('cada PV numera independiente para el mismo tipo AFIP', () => withIsolatedDb(() => {
    const nroPv2 = crearPvLibre('Sucursal Dos');
    const pv1 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-B' });
    const pv2 = getNextNumeroDocumento('venta', nroPv2, { advance: true, code: 'FA-B' });
    const pv2b = getNextNumeroDocumento('venta', nroPv2, { advance: true, code: 'FA-B' });
    assert.match(pv1.numero, /^FB 0001-/);
    assert.match(pv2.numero, new RegExp(`^FB ${String(nroPv2).padStart(4, '0')}-`));
    assert.equal(pv2.siguiente, 1, 'el PV nuevo arranca su propia serie');
    assert.equal(pv2b.siguiente, 2);
  }, 'seq_pv'));

  await t.test('la serie única de operaciones de stock avanza correlativa', () => withIsolatedDb(() => {
    const primera = getNextNumeroDocumento('operacion_stock', null, { advance: true });
    const segunda = getNextNumeroDocumento('operacion_stock', null, { advance: true });
    assert.match(primera.numero, /^STK-/);
    assert.equal(segunda.siguiente, primera.siguiente + 1, 'una sola serie para todos los tipos');
    assert.throws(() => getNextNumeroDocumento('remito', 1, { advance: false }), /Secuencia no configurada/);
  }, 'seq_rem'));

  await t.test('el número manual empuja la serie única de cobro (sin PV)', () => withIsolatedDb(() => {
    const nroPv2 = crearPvLibre('Sucursal Dos');
    const pv2Pad = String(nroPv2).padStart(4, '0');

    const manual = `RC ${pv2Pad}-00000100`;
    const devuelto = resolveNumeroDocumento('cobro', manual, nroPv2);
    assert.equal(devuelto, manual);

    const despuesPv2 = getNextNumeroDocumento('cobro', nroPv2, { advance: false });
    const despuesPv1 = getNextNumeroDocumento('cobro', 1, { advance: false });
    assert.equal(despuesPv2.siguiente, 101, 'la serie única quedó empujada sobre el manual');
    assert.equal(despuesPv1.siguiente, 101, 'sin PV la serie es la misma para cualquier PV');
    assert.match(despuesPv1.numero, /^RC\d{8}$/);
  }, 'seq_man'));

  await t.test('Fase 2: el código INT de la vista previa resuelve a FX', () => withIsolatedDb(() => {
    const porInt = getNextNumeroDocumento('venta_x', 1, { advance: false, code: 'INT' });
    const porFx = getNextNumeroDocumento('venta_x', 1, { advance: false, code: 'FX' });
    assert.match(porInt.numero, /^FX-\d{8}$/, 'la interna numera sin PV');
    assert.equal(porInt.siguiente, porFx.siguiente);
  }, 'seq_int'));

  await t.test('Fase 2: la venta interna sin número usa la serie canónica FX', () => withIsolatedDb(() => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Secuencias', es_cliente: true });
    const sufijoUnico = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
    const pltRes = prodSvc.createPlantilla({ nombre: `Insumo Secuencias ${sufijoUnico}`, codigo: `INS-SEC-${sufijoUnico}`, se_fabrica: false, se_compra: true, se_vende: true, costo: 100, precio: 200, udm: 'unidades' });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();

    const crearInterna = () => ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'interno',
      tipo_comprobante: 'INT',
      estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 200, alicuota_iva: 0 }],
    });
    const v1 = ventaSvc.getVentaById(crearInterna()).venta;
    const v2 = ventaSvc.getVentaById(crearInterna()).venta;
    assert.match(v1.numero, /^FX-\d{8}$/);
    const n1 = parseInt(v1.numero.slice(-8), 10);
    const n2 = parseInt(v2.numero.slice(-8), 10);
    assert.equal(n2, n1 + 1, 'las internas avanzan correlativas por la serie FX');
  }, 'seq_vint'));

  await t.test('Fase 3: la base arranca consolidada y la consolidación es idempotente', () => withIsolatedDb((dbName) => {
    const seqs = listSecuencias();
    const legacyVenta = seqs.find(s => s.codigo === 'venta_b');
    assert.ok(legacyVenta, 'la fila legada queda como respaldo');
    assert.notEqual(Number(legacyVenta.activo), 1, 'la legada quedó inactiva');
    const globalFaB = seqs.find(s => s.codigo === 'cbte:FA-B' && !s.punto_venta_id);
    assert.ok(globalFaB);
    assert.notEqual(Number(globalFaB.activo), 1, 'la global canónica quedó inactiva');
    const porPv = seqs.find(s => s.codigo === 'cbte:FA-B' && s.punto_venta_id);
    assert.ok(porPv, 'existe la fila canónica por PV');
    assert.equal(Number(porPv.activo), 1);
    assert.ok(porPv.siguiente_numero >= 1);
    assert.equal(Number(seqs.find(s => s.codigo === 'remito_fiscal')?.activo), 1, 'la serie de remito fiscal existe y está activa');
    assert.equal(Number(seqs.find(s => s.codigo === 'operacion_stock').activo), 1);

    const db = getConnection(dbName);
    assert.equal(consolidarSecuenciasCanonicas(db), 0, 'una segunda corrida no toca nada');
    assert.deepEqual(verificarConsolidacionSecuencias(db), [], 'la base consolidada no tiene desvíos');

    new QueryBuilder(db, 'operaciones_stock').insert({ numero: 'STK-00099', fecha: '2026-12-15', tipo: 'traslado', empresa_id: 1 });
    const desvios = verificarConsolidacionSecuencias(db);
    assert.ok(
      desvios.some(d => d.codigo === 'operacion_stock' && d.siguiente_numero <= d.max_emitido),
      'la auditoría detecta el desvío cuando el siguiente quedó por debajo de lo emitido',
    );
  }, 'seq_f3'));

  await t.test('ajuste PV: las series internas quedan únicas sin PV y el remito fiscal numera por PV', () => withIsolatedDb((dbName) => {
    const db = getConnection(dbName);
    const seqs = listSecuencias();

    const fx = seqs.find(s => s.codigo === 'cbte:FX');
    assert.ok(fx, 'existe la serie FX');
    assert.equal(Number(fx.usa_punto_venta), 0, 'FX no usa PV');
    assert.equal(fx.punto_venta_id, null, 'FX es serie única sin PV');

    const cobro = seqs.find(s => s.codigo === 'cobro');
    assert.ok(cobro);
    assert.equal(Number(cobro.usa_punto_venta), 0, 'cobro no usa PV');
    assert.equal(cobro.punto_venta_id, null);

    // Re-clonar a mano una fila de cobro con PV y verificar que el ajuste la consolida.
    const repo = new BaseRepository({ model: MODELS.secuencias });
    const pvId = listPuntosVenta()[0].id;
    repo.create({ codigo: 'cobro', nombre: 'Recibos de Cobro (PV 1)', dominio: 'tesoreria', prefijo: 'RC', padding: 8, siguiente_numero: 50, usa_punto_venta: 1, punto_venta_id: pvId });
    const ajustadas = ajustarSecuenciasInternasSinPv(db);
    assert.ok(ajustadas >= 1, 'el ajuste consolidó filas');
    const cobroFinal = repo.query().where('codigo', 'cobro').where('activo', 1).all();
    assert.equal(cobroFinal.length, 1, 'queda una sola fila activa de cobro');
    assert.equal(cobroFinal[0].punto_venta_id, null);
    assert.ok(Number(cobroFinal[0].siguiente_numero) >= 50, 'el siguiente conserva el máximo clonado');
    assert.equal(ajustarSecuenciasInternasSinPv(db), 0, 'el ajuste es idempotente');

    const rem1 = getNextNumeroDocumento('remito_fiscal', 1, { advance: true });
    const rem2 = getNextNumeroDocumento('remito_fiscal', 1, { advance: true });
    assert.match(rem1.numero, /^REM 0001-/);
    assert.equal(rem2.siguiente, rem1.siguiente + 1, 'el remito fiscal numera por PV');
  }, 'seq_pv2'));
});
