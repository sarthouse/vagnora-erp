import test from 'node:test';
import assert from 'node:assert/strict';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as metaSvc from '../src/modules/base/services/metaService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import * as reqSvc from '../src/modules/mrp/services/requerimientoService.js';
import { specRequerimiento } from '../src/modules/mrp/print/produccionDeclarativo.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const insumoRepo = new BaseRepository({ model: MODELS.requerimiento_insumos });

test('Meta: requerimiento y el resto de tipos usados en vistas no disparan Tipo de entidad inválido', async () => {
  await withIsolatedDb(async () => {
    for (const tipo of ['requerimiento', 'crm_oportunidad', 'asiento', 'liquidacion', 'empleado']) {
      assert.ok(metaSvc.VALID_ENTIDADES.has(tipo), `${tipo} registrado en VALID_ENTIDADES`);
      assert.doesNotThrow(() => metaSvc.listNotas(tipo, 999), `${tipo} lista sin lanzar`);
    }
    const user = { id: 1, nombre: 'Tester' };
    const notaId = metaSvc.addNota({ tipo: 'requerimiento', id: 42, contenido: 'Nota de prueba', user });
    assert.ok(notaId);
    const bundle = metaSvc.getMetaBundle('requerimiento', 42);
    assert.equal(bundle.notas.length, 1);
    assert.equal(bundle.notas[0].contenido, 'Nota de prueba');
  });
});

test('PDF requerimiento: bloque Detalle con códigos y pendiente, e insumos con SKU del snapshot', () => {
  const spec = specRequerimiento({
    requerimiento: { requerimiento: 7, fecha: '2026-12-20', estado: 'Confirmado', plantilla_nombre: 'Modelo Darryl', contacto_nombre: 'Cliente X' },
    lineas: [
      { producto_id: 1, sku: '305-36', producto_nombre: 'Modelo Darryl', combinacion: '36', cantidad: 3 },
      { producto_id: 2, sku: '305-37', producto_nombre: 'Modelo Darryl', combinacion: '37', cantidad: 5 },
    ],
    pendiente: { lineas: [{ producto_id: 1, pendiente: 2 }] },
    snapshot: [
      { producto_id: 99, sku: 'CU-01', nombre: 'Cuero abulonado', categoria: 'Cueros', udm: 'unidades', cantidad_requerida: 16, cantidad_a_comprar: 16, subtotal: 800 },
    ],
  }, {});
  assert.equal(spec.bloques[0].titulo, 'DETALLE DEL REQUERIMIENTO');
  assert.equal(spec.bloques[0].filas[0].codigo, '305-36');
  assert.equal(spec.bloques[0].filas[0].cantidad, 3);
  assert.equal(spec.bloques[0].filas[0].pendiente, 2, 'pendiente desde el mapa de pendientes');
  assert.equal(spec.bloques[0].filas[1].pendiente, 5, 'sin dato de pendiente cae a la cantidad');
  const insumos = spec.bloques.find((b) => b.titulo === 'INSUMOS DEL REQUERIMIENTO');
  assert.equal(insumos.filas[0].codigo, 'CU-01', 'el código sale del sku guardado en el snapshot');
  assert.equal(
    insumos.columnas.find((c) => c.clave === 'cantidad_a_comprar')?.label,
    'Lote de compra',
    'el snapshot no descuenta stock: la columna es el lote bruto, no lo que falta comprar',
  );
});

test('Snapshot de insumos: captura el SKU al crear y lo completa en detalle para snapshots viejos', async () => {
  await withIsolatedDb(async () => {
    const insumoPltRes = prodSvc.createPlantilla({ nombre: 'Cuero abulonado', codigo: 'CUERO-01', tipo: 'almacenable', se_compra: true, udm: 'unidades', costo: 100 });
    const insumoPltId = typeof insumoPltRes === 'object' ? (insumoPltRes.id ?? insumoPltRes.plantilla_id) : insumoPltRes;
    const insumoProd = prodSvc.listProductos({ plantilla_id: insumoPltId })[0];
    productoRepo.update(insumoProd.id, { sku: 'CUERO-01' });

    const modPltRes = prodSvc.createPlantilla({ nombre: 'Modelo test', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] } });
    const modPltId = typeof modPltRes === 'object' ? (modPltRes.id ?? modPltRes.plantilla_id) : modPltRes;
    const modProd = prodSvc.listProductos({ plantilla_id: modPltId })[0];
    productoRepo.update(modProd.id, { sku: 'MOD-40' });

    const recId = recetaSvc.createReceta({ plantilla_id: modPltId, nombre: 'Receta test', activa: true });
    recetaSvc.addRecetaLinea(recId, { producto_id: insumoProd.id, coeficiente: 2, udm_receta: 'unidades' });

    const creado = reqSvc.createRequerimiento({
      plantilla_id: modPltId,
      receta_id: recId,
      fecha: '2026-12-20',
      lineas: [{ producto_id: modProd.id, cantidad: 3 }],
    });
    const reqId = typeof creado === 'object' ? (creado.id ?? creado.requerimiento_id) : creado;
    assert.ok(reqId, 'requerimiento creado');

    let det = reqSvc.getRequerimientoDetalle(reqId);
    assert.equal(det.snapshot.length, 1);
    assert.equal(det.snapshot[0].sku, 'CUERO-01', 'el snapshot guardó el SKU del insumo');
    assert.equal(Number(det.snapshot[0].cantidad_requerida), 6, '3 pares x coeficiente 2');

    // Snapshot viejo sin sku: el detalle lo completa desde el producto actual.
    insumoRepo.update(det.snapshot[0].id, { sku: '' });
    det = reqSvc.getRequerimientoDetalle(reqId);
    assert.equal(det.snapshot[0].sku, 'CUERO-01', 'fallback de SKU desde productos');

    // Stock disponible y faltante en vivo (DEP-CENTRAL físico − reservado, mismo criterio
    // que al lanzar la orden): 4 − 1 = 3 disponibles; requerido 6 → falta 3. No se persiste.
    const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
    assert.ok(depCentral, 'DEP-CENTRAL sembrado');
    new BaseRepository({ model: MODELS.stock_quants }).create({
      producto_id: insumoProd.id, ubicacion_id: depCentral.id, lote: 'L-TEST', cantidad: 4, cantidad_reservada: 1,
    });
    det = reqSvc.getRequerimientoDetalle(reqId);
    assert.equal(Number(det.snapshot[0].stock_disponible), 3, 'disponible = físico − reservado en DEP-CENTRAL');
    assert.equal(Number(det.snapshot[0].faltante), 3, 'faltante = requerido − disponible');

    // Editar las líneas regenera el snapshot pero conserva el tilde «Comprado».
    reqSvc.toggleSnapshotComprado(det.snapshot[0].id, true);
    reqSvc.updateRequerimiento(reqId, { lineas: [{ producto_id: modProd.id, cantidad: 4 }] });
    det = reqSvc.getRequerimientoDetalle(reqId);
    assert.equal(Number(det.snapshot[0].cantidad_requerida), 8, 'snapshot regenerado: 4 pares x coeficiente 2');
    assert.equal(Number(det.snapshot[0].comprado), 1, 'el tilde Comprado se conserva al regenerar el snapshot');

    const spec = specRequerimiento(det, {});
    assert.equal(spec.bloques[0].titulo, 'DETALLE DEL REQUERIMIENTO');
    assert.equal(spec.bloques[0].filas[0].codigo, 'MOD-40');
    const insumos = spec.bloques.find((b) => b.titulo === 'INSUMOS DEL REQUERIMIENTO');
    assert.equal(insumos.filas[0].codigo, 'CUERO-01');
  });
});
