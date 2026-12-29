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
import { backfillCodigoRequerimientos } from '../src/db/migrations.js';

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
    productoRepo.update(modProd.id, { sku: 'MOD-40', combinacion_json: JSON.stringify({ Talle: '40' }) });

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
    assert.equal(det.pendiente.lineas[0].combinacion, '40', 'el pendiente expone el valor de atributo de la variante');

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

test('Snapshot por etapa: mismo insumo en dos etapas genera dos filas ordenadas por etapa de la receta', async () => {
  await withIsolatedDb(async () => {
    const insumoPltRes = prodSvc.createPlantilla({ nombre: 'Cuero por etapa', codigo: 'CUERO-ET', tipo: 'almacenable', se_compra: true, udm: 'unidades', costo: 100 });
    const insumoPltId = typeof insumoPltRes === 'object' ? (insumoPltRes.id ?? insumoPltRes.plantilla_id) : insumoPltRes;
    const insumoProd = prodSvc.listProductos({ plantilla_id: insumoPltId })[0];

    const modPltRes = prodSvc.createPlantilla({ nombre: 'Modelo por etapa', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] } });
    const modPltId = typeof modPltRes === 'object' ? (modPltRes.id ?? modPltRes.plantilla_id) : modPltRes;
    const modProd = prodSvc.listProductos({ plantilla_id: modPltId })[0];

    const recId = recetaSvc.createReceta({ plantilla_id: modPltId, nombre: 'Receta por etapa', activa: true });
    const corteId = recetaSvc.addRecetaEtapa(recId, { nombre: 'Corte', orden: 1, dias_estimados: 1, costo_unidad: 10 });
    const armadoId = recetaSvc.addRecetaEtapa(recId, { nombre: 'Armado', orden: 2, dias_estimados: 1, costo_unidad: 10 });
    recetaSvc.addRecetaLinea(recId, { producto_id: insumoProd.id, coeficiente: 2, udm_receta: 'unidades', receta_etapa_id: corteId });
    recetaSvc.addRecetaLinea(recId, { producto_id: insumoProd.id, coeficiente: 1, udm_receta: 'unidades', receta_etapa_id: armadoId });

    const creado = reqSvc.createRequerimiento({
      plantilla_id: modPltId,
      receta_id: recId,
      fecha: '2026-12-20',
      lineas: [{ producto_id: modProd.id, cantidad: 3 }],
    });
    const reqId = typeof creado === 'object' ? (creado.id ?? creado.requerimiento_id) : creado;
    const det = reqSvc.getRequerimientoDetalle(reqId);
    assert.equal(det.snapshot.length, 2, 'una fila por etapa para el mismo insumo');
    assert.equal(det.snapshot[0].etapa_nombre, 'Corte');
    assert.equal(Number(det.snapshot[0].cantidad_requerida), 6, '3 pares x coeficiente 2 en Corte');
    assert.equal(Number(det.snapshot[0].receta_etapa_id), Number(corteId));
    assert.equal(det.snapshot[1].etapa_nombre, 'Armado');
    assert.equal(Number(det.snapshot[1].cantidad_requerida), 3, '3 pares x coeficiente 1 en Armado');
    assert.equal(Number(det.snapshot[1].receta_etapa_id), Number(armadoId));
  });
});

test('Curva: taller por defecto y fecha estimada se propagan al generar requerimientos', async () => {
  await withIsolatedDb(async () => {
    const contactoRepoLocal = new BaseRepository({ model: MODELS.contactos });
    const tallerId = contactoRepoLocal.create({ nombre: 'Taller Curva SA', es_taller: 1 });
    const clienteId = contactoRepoLocal.create({ nombre: 'Cliente Curva', es_cliente: 1 });

    const modPltRes = prodSvc.createPlantilla({ nombre: 'Modelo Curva', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] } });
    const modPltId = typeof modPltRes === 'object' ? (modPltRes.id ?? modPltRes.plantilla_id) : modPltRes;
    const modProd = prodSvc.listProductos({ plantilla_id: modPltId })[0];

    const presupuestoId = new BaseRepository({ model: MODELS.presupuestos }).create({
      titulo: 'Presupuesto curva', fecha: '2026-12-01', estado: 'Confirmado',
    });
    new BaseRepository({ model: MODELS.presupuesto_lineas }).create({
      presupuesto_id: presupuestoId, producto_id: modProd.id, cantidad: 12,
    });

    const antes = reqSvc.listRequerimientos().length;
    assert.throws(
      () => reqSvc.createRequerimientosFromCurva({ presupuesto_id: presupuestoId, taller_id: clienteId }),
      /taller/i,
      'un contacto que no es taller se rechaza antes de crear nada',
    );
    assert.equal(reqSvc.listRequerimientos().length, antes);

    const created = reqSvc.createRequerimientosFromCurva({
      presupuesto_id: presupuestoId, taller_id: tallerId, fecha_est: '2027-02-01',
    });
    assert.equal(created.length, 1);
    assert.match(created[0].codigo, /^REQ-\d{4}-\d{6}$/);
    const det = reqSvc.getRequerimientoDetalle(created[0].id);
    assert.equal(Number(det.requerimiento.taller_id), Number(tallerId), 'el taller por defecto llega al requerimiento');
    assert.equal(det.requerimiento.fecha_est, '2027-02-01');
  });
});

test('Secuencia REQ: correlativo por empresa sin reuso tras borrar y backfill de filas viejas', async () => {
  await withIsolatedDb(async (_dbName, conn) => {
    const modPltRes = prodSvc.createPlantilla({ nombre: 'Modelo Secuencia', se_fabrica: true, udm: 'pares', atributos: { Talle: ['40'] } });
    const modPltId = typeof modPltRes === 'object' ? (modPltRes.id ?? modPltRes.plantilla_id) : modPltRes;
    const modProd = prodSvc.listProductos({ plantilla_id: modPltId })[0];
    const alta = () => reqSvc.createRequerimiento({
      plantilla_id: modPltId,
      lineas: [{ producto_id: modProd.id, cantidad: 1 }],
    });

    const anio = new Date().getFullYear();
    const a = alta();
    const detA = reqSvc.getRequerimientoDetalle(a.id);
    assert.equal(detA.requerimiento.codigo, `REQ-${anio}-000001`);
    assert.equal(Number(detA.requerimiento.requerimiento), 1, 'el entero interno acompaña a la secuencia');

    const b = alta();
    assert.equal(reqSvc.getRequerimientoDetalle(b.id).requerimiento.codigo, `REQ-${anio}-000002`);
    reqSvc.deleteRequerimiento(b.id);

    const c = alta();
    assert.equal(reqSvc.getRequerimientoDetalle(c.id).requerimiento.codigo, `REQ-${anio}-000003`, 'sin reuso del número borrado');

    // Fila vieja sin código: el backfill la codifica con su número y empuja la secuencia.
    const reqRepo = new BaseRepository({ model: MODELS.requerimientos });
    const viejoId = reqRepo.create({ requerimiento: 41, codigo: '', fecha: '2026-01-01', estado: 'Borrador', plantilla_id: modPltId });
    assert.equal(backfillCodigoRequerimientos(conn), true);
    assert.equal(reqSvc.getRequerimientoDetalle(viejoId).requerimiento.codigo, 'REQ-2026-000041', 'backfill con año de la fecha');

    const d = alta();
    const detD = reqSvc.getRequerimientoDetalle(d.id);
    assert.equal(detD.requerimiento.codigo, `REQ-${anio}-000042`, 'la secuencia sigue desde el máximo backfilleado');
    assert.equal(Number(detD.requerimiento.requerimiento), 42);
  });
});
