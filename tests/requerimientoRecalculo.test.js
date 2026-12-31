import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { ESTADOS_REQUERIMIENTO } from '../src/core/stateMachine.js';
import { createReceta, addRecetaLinea, updateRecetaLinea, recetaLineaRepo } from '../src/modules/mrp/services/recetaService.js';
import { createRequerimiento, recalcularBorradoresDeReceta, updateRequerimiento, deleteRequerimiento, requerimientoRepo } from '../src/modules/mrp/services/requerimientoService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const insumoRepo = new BaseRepository({ table: 'requerimiento_insumos' });

test('Snapshot de requerimiento: precio a costo y recálculo automático solo en borrador', async () => {
  await withIsolatedDb(() => {
    const pltFinalId = plantillaRepo.create({ nombre: 'Zapato Test', codigo: 'ZT' });
    const prodFinalId = productoRepo.create({ plantilla_id: pltFinalId, sku: 'ZT-40', nombre: 'Zapato Test (40)' });
    const pltInsumoId = plantillaRepo.create({ nombre: 'Base Test', codigo: 'BT' });
    // Insumo de compra con costo cargado pero precio de venta en 0.
    const insumoId = productoRepo.create({ plantilla_id: pltInsumoId, sku: 'BT-40', nombre: 'Base Test (40)', costo: 100, precio: 0 });

    const recetaId = createReceta({ plantilla_id: pltFinalId, nombre: 'Receta ZT', activa: 1 });
    const lineaId = addRecetaLinea(recetaId, { producto_id: insumoId, coeficiente: 2 });

    const crear = (estado) => createRequerimiento({
      plantilla_id: pltFinalId,
      receta_id: recetaId,
      fecha: '2026-12-28',
      estado,
      lineas: [{ producto_id: prodFinalId, cantidad: 3 }],
    });

    const borrador = crear(ESTADOS_REQUERIMIENTO.BORRADOR);
    const snapInicial = insumoRepo.query().where('requerimiento_id', borrador.id).all();
    assert.equal(snapInicial.length, 1);
    // Precio de snapshot = costo del insumo (la receta costea costo > precio).
    assert.equal(snapInicial[0].precio_unitario, 100);
    assert.equal(snapInicial[0].cantidad_requerida, 6);
    assert.equal(snapInicial[0].subtotal, 600);

    const confirmado = crear(ESTADOS_REQUERIMIENTO.CONFIRMADO);

    // Marcar comprado y editar el coeficiente en la receta.
    insumoRepo.update(snapInicial[0].id, { comprado: 1 });
    updateRecetaLinea(lineaId, { coeficiente: 5 });

    const res = recalcularBorradoresDeReceta(recetaId);
    assert.equal(res.recargados, 1);

    const snapBorrador = insumoRepo.query().where('requerimiento_id', borrador.id).all();
    assert.equal(snapBorrador.length, 1);
    assert.equal(snapBorrador[0].cantidad_requerida, 15);
    assert.equal(snapBorrador[0].subtotal, 1500);
    assert.equal(snapBorrador[0].comprado, true, 'el tilde Comprado se preserva al recalcular');

    // El confirmado queda congelado con la snapshot original.
    const snapConfirmado = insumoRepo.query().where('requerimiento_id', confirmado.id).all();
    assert.equal(snapConfirmado.length, 1);
    assert.equal(snapConfirmado[0].cantidad_requerida, 6);

    // Receta inexistente: sin efecto.
    assert.deepEqual(recalcularBorradoresDeReceta(999999), { recargados: 0, total: 0 });
    assert.ok(recetaLineaRepo.findById(lineaId));
  });
});

test('Requerimiento confirmado: congelado salvo observaciones; borrar solo en borrador', async () => {
  await withIsolatedDb(() => {
    const pltId = plantillaRepo.create({ nombre: 'Zapato Test 2', codigo: 'ZT2' });
    const prodId = productoRepo.create({ plantilla_id: pltId, sku: 'ZT2-40', nombre: 'Zapato Test 2 (40)' });
    const crear = (estado) => createRequerimiento({
      plantilla_id: pltId,
      fecha: '2026-12-28',
      estado,
      lineas: [{ producto_id: prodId, cantidad: 2 }],
    });

    const confirmado = crear(ESTADOS_REQUERIMIENTO.CONFIRMADO);
    assert.throws(
      () => updateRequerimiento(confirmado.id, { lineas: [{ producto_id: prodId, cantidad: 9 }] }),
      /no se puede editar/
    );
    assert.throws(
      () => updateRequerimiento(confirmado.id, { fecha: '2027-01-01' }),
      /no se puede editar/
    );
    assert.equal(updateRequerimiento(confirmado.id, { observaciones: 'revisado' }), true);
    assert.equal(requerimientoRepo.findById(confirmado.id).observaciones, 'revisado');
    assert.throws(() => deleteRequerimiento(confirmado.id), /Solo se puede borrar/);

    const borrador = crear(ESTADOS_REQUERIMIENTO.BORRADOR);
    assert.equal(updateRequerimiento(borrador.id, { lineas: [{ producto_id: prodId, cantidad: 7 }] }), true);
    assert.ok(deleteRequerimiento(borrador.id));
  });
});
