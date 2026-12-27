import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import {
  defaultConteoCiclicoService,
} from '../src/modules/inventario/services/conteoCiclicoService.js';

/**
 * Conteo cíclico (§35): snapshot de quants → carga → aprobación que recién
 * ahí ajusta stock (operación de ajuste), sin tocar stock antes.
 */

test('Conteo §35: snapshot, carga parcial, aprobación ajusta y cancelar no mueve', async () => {
  await withIsolatedDb(async () => {
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Conteo', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 100,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];
    const ubicaciones = new BaseRepository({ model: MODELS.ubicaciones }).query().limit(50).all();
    const ubic = ubicaciones.find((u) => !String(u.codigo || '').startsWith('VIRT')) || ubicaciones[0];
    assert.ok(ubic, 'hay una ubicación física sembrada');

    const quantRepo = new BaseRepository({ model: MODELS.stock_quants });
    quantRepo.create({
      producto_id: prod.id, ubicacion_id: ubic.id, lote: 'L1', cantidad: 10, cantidad_reservada: 0,
    });

    const svc = defaultConteoCiclicoService;
    const creado = svc.crearConteo({ nombre: 'Conteo test', ubicacion_id: ubic.id });
    assert.equal(creado.conteo.estado, 'En conteo');
    assert.equal(creado.lineas.length, 1);
    assert.equal(Number(creado.lineas[0].cantidad_teorica), 10);

    // Aprobar sin contar todo: rechazado.
    assert.throws(() => svc.aprobarConteo(creado.conteo.id), /completo/);

    const linea = creado.lineas[0];
    const cargado = svc.cargarConteo(creado.conteo.id, [{ id: linea.id, cantidad_contada: 8 }]);
    assert.equal(cargado.conteo.estado, 'Contado');
    assert.equal(cargado.lineas[0].diferencia, -2);

    // Todavía no movió stock.
    const antes = quantRepo.query().where('producto_id', prod.id).where('ubicacion_id', ubic.id).get();
    assert.equal(Number(antes.cantidad), 10);

    const res = svc.aprobarConteo(creado.conteo.id);
    assert.equal(res.estado, 'Aprobado');
    assert.equal(res.lineas_ajustadas, 1);
    assert.ok(res.operacion_ids.length >= 1);

    const despues = quantRepo.query().where('producto_id', prod.id).where('ubicacion_id', ubic.id).get();
    assert.equal(Number(despues.cantidad), 8, 'el ajuste bajó el físico a lo contado');

    // Re-aprobar: rechazado por estado.
    assert.throws(() => svc.aprobarConteo(creado.conteo.id), /Contado/);

    // Cancelar un conteo nuevo no mueve stock.
    const otro = svc.crearConteo({ nombre: 'A cancelar', ubicacion_id: ubic.id });
    assert.equal(svc.cancelarConteo(otro.conteo.id), true);
    const trasCancelar = quantRepo.query().where('producto_id', prod.id).where('ubicacion_id', ubic.id).get();
    assert.equal(Number(trasCancelar.cantidad), 8);
  });
});
