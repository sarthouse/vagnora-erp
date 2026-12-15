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
import { consolidarSecuenciasCanonicas } from '../src/db/migrations.js';
import { listSecuencias } from '../src/modules/base/services/configService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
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
  }, 'secuencias_preview'));

  await t.test('FA-A y FA-B numeran en paralelo en el mismo PV', () => withIsolatedDb(() => {
    const faA1 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-A' });
    const faB1 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-B' });
    const faA2 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-A' });
    assert.match(faA1.numero, /^FA 0001-/);
    assert.match(faB1.numero, /^FB 0001-/);
    assert.equal(faB1.siguiente, faA1.siguiente, 'cada letra tiene su propio contador');
    assert.equal(faA2.siguiente, faA1.siguiente + 1);
  }, 'secuencias_afip'));

  await t.test('el alias legado venta_b resuelve a la misma fila que FA-B', () => withIsolatedDb(() => {
    const porAlias = getNextNumeroDocumento('venta_b', 1, { advance: true });
    const porCodigo = getNextNumeroDocumento('venta', 1, { advance: false, code: 'FA-B' });
    assert.match(porAlias.numero, /^FB 0001-/);
    assert.equal(porCodigo.siguiente, porAlias.siguiente + 1, 'alias y código canónico comparten la secuencia');
  }, 'secuencias_alias'));

  await t.test('cada PV numera independiente para el mismo tipo AFIP', () => withIsolatedDb(() => {
    const nroPv2 = crearPvLibre('Sucursal Dos');
    const pv1 = getNextNumeroDocumento('venta', 1, { advance: true, code: 'FA-B' });
    const pv2 = getNextNumeroDocumento('venta', nroPv2, { advance: true, code: 'FA-B' });
    const pv2b = getNextNumeroDocumento('venta', nroPv2, { advance: true, code: 'FA-B' });
    assert.match(pv1.numero, /^FB 0001-/);
    assert.match(pv2.numero, new RegExp(`^FB ${String(nroPv2).padStart(4, '0')}-`));
    assert.equal(pv2.siguiente, 1, 'el PV nuevo arranca su propia serie');
    assert.equal(pv2b.siguiente, 2);
  }, 'secuencias_pv'));

  await t.test('el remito comparte la serie única de operaciones de stock', () => withIsolatedDb(() => {
    const porRemito = getNextNumeroDocumento('remito', 1, { advance: true });
    const porOperacion = getNextNumeroDocumento('operacion_stock', null, { advance: true });
    assert.match(porRemito.numero, /^STK-/);
    assert.equal(porOperacion.siguiente, porRemito.siguiente + 1, 'una sola serie para todos los tipos');
  }, 'secuencias_remito'));

  await t.test('el número manual empuja solo la secuencia del PV cargado', () => withIsolatedDb(() => {
    const nroPv2 = crearPvLibre('Sucursal Dos');
    const pv2Pad = String(nroPv2).padStart(4, '0');
    const antesPv1 = getNextNumeroDocumento('cobro', 1, { advance: false }).siguiente;

    const manual = `RC ${pv2Pad}-00000100`;
    const devuelto = resolveNumeroDocumento('cobro', manual, nroPv2);
    assert.equal(devuelto, manual);

    const despuesPv2 = getNextNumeroDocumento('cobro', nroPv2, { advance: false }).siguiente;
    const despuesPv1 = getNextNumeroDocumento('cobro', 1, { advance: false }).siguiente;
    assert.equal(despuesPv2, 101, 'el PV nuevo quedó empujado por encima del número manual');
    assert.equal(despuesPv1, antesPv1, 'el PV 1 no se tocó');
  }, 'secuencias_manual'));

  await t.test('Fase 2: el código INT de la vista previa resuelve a FX', () => withIsolatedDb(() => {
    const porInt = getNextNumeroDocumento('venta_x', 1, { advance: false, code: 'INT' });
    const porFx = getNextNumeroDocumento('venta_x', 1, { advance: false, code: 'FX' });
    assert.match(porInt.numero, /^FX 0001-/);
    assert.equal(porInt.siguiente, porFx.siguiente);
  }, 'secuencias_int'));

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
    assert.match(v1.numero, /^FX 0001-\d{8}$/);
    const n1 = parseInt(v1.numero.slice(-8), 10);
    const n2 = parseInt(v2.numero.slice(-8), 10);
    assert.equal(n2, n1 + 1, 'las internas avanzan correlativas por la serie FX');
  }, 'secuencias_venta_int'));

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
    assert.equal(seqs.find(s => s.codigo === 'remito').activo !== undefined ? Number(seqs.find(s => s.codigo === 'remito').activo) : 1, 0, 'el remito quedó inactivo');
    assert.equal(Number(seqs.find(s => s.codigo === 'operacion_stock').activo), 1);

    const db = getConnection(dbName);
    assert.equal(consolidarSecuenciasCanonicas(db), 0, 'una segunda corrida no toca nada');
  }, 'secuencias_fase3'));
});
