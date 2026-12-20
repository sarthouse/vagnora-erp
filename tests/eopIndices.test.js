import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import { defaultProduccionService } from '../src/modules/mrp/services/produccionService.js';
import { defaultEopService } from '../src/modules/eop/services/eopService.js';
import { defaultIndicesService } from '../src/modules/tesoreria/services/indicesService.js';
import { toggleModuleForCurrentDb } from '../src/modules/moduleConfigService.js';
import { registerCoreManifests } from '../src/modules/manifests.js';

registerCoreManifests();

const ordenEtapaRepo = new BaseRepository({ model: MODELS.orden_etapas });
const pagoRepo = new BaseRepository({ model: MODELS.pagos });

function sembrarOrden(admin) {
  const tallerId = contactoSvc.createContacto({ nombre: 'Taller Indices SA', es_proveedor: true, es_taller: true });
  const provId = contactoSvc.createContacto({ nombre: 'Proveedor Indices SA', es_proveedor: true });
  const insumoPltId = prodSvc.createPlantilla({
    nombre: 'Cuero Indices', codigo: 'CUERO-IND', proveedor_id: provId, tipo: 'almacenable',
    udm: 'unidades', se_compra: true, se_fabrica: false, se_vende: true, costo: 100, precio: 200,
  });
  const insumoProd = prodSvc.listProductos({ plantilla_id: insumoPltId })[0];
  const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
  opStockSvc.createOperacionStock({
    fecha: '2026-01-01', tipo: 'recepcion', ubicacion_destino_id: depCentral.id,
    estado: 'Confirmado', motivo: 'Stock inicial test indices',
    lineas: [{ producto_id: insumoProd.id, cantidad: 100 }],
  });
  const modPltId = prodSvc.createPlantilla({
    nombre: 'Zapato Indices', codigo: 'ZAP-IND', tipo: 'almacenable', udm: 'pares',
    se_fabrica: true, se_compra: false, se_vende: true, costo: 500, precio: 1500,
  });
  const modProd = prodSvc.listProductos({ plantilla_id: modPltId })[0];
  const recId = recetaSvc.createReceta({ plantilla_id: modPltId, nombre: 'Receta Indices', activa: true });
  recetaSvc.addRecetaLinea(recId, { producto_id: insumoProd.id, coeficiente: 1, udm_receta: 'unidades' });
  const ordenId = defaultProduccionService.createOrden({
    plantilla_id: modPltId, fecha_inicio: '2026-01-01',
    lineas: [{ producto_id: modProd.id, cantidad: 10 }],
  }, admin.user);
  return { tallerId, ordenId };
}

test('Indices: carga con upsert, lookup as-of y conversion entre fechas', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_idx1', nombre: 'Admin Indices', password: 'Password123!' });
    defaultIndicesService.cargarIndice({ serie: 'ipim', fecha: '2026-01-01', valor: 100 }, admin.user);
    defaultIndicesService.cargarIndice({ serie: 'ipim', fecha: '2026-02-01', valor: 115 }, admin.user);
    // Upsert: misma serie+fecha actualiza el valor.
    const actualizado = defaultIndicesService.cargarIndice({ serie: 'ipim', fecha: '2026-02-01', valor: 116 }, admin.user);
    assert.equal(Number(actualizado.valor), 116);
    defaultIndicesService.cargarIndice({ serie: 'ipim', fecha: '2026-02-01', valor: 115 }, admin.user);

    assert.equal(defaultIndicesService.cotizacionA('ipim', '2026-01-15').valor, 100);
    assert.equal(defaultIndicesService.cotizacionA('ipim', '2026-02-15').valor, 115);
    assert.throws(() => defaultIndicesService.cotizacionA('ipc', '2026-02-15'), /No hay cotización/);
    assert.throws(() => defaultIndicesService.cargarIndice({ serie: 'xyz', fecha: '2026-01-01', valor: 1 }, admin.user), /inválida/);

    const conv = defaultIndicesService.convertir(1000, 'ipim', '2026-01-01', '2026-02-15');
    assert.equal(conv.monto_hasta, 1150);
  });
});

test('Hito indexado: snapshot UCI al generar y monto vigente al liberar (pago borrador)', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_idx2', nombre: 'Admin Indices 2', password: 'Password123!' });
    const { tallerId, ordenId } = sembrarOrden(admin);
    toggleModuleForCurrentDb('eop', true, {}, admin.user);

    // Sin cotizacion cargada, indexar falla claro (sin fallback silencioso).
    const etapa0 = ordenEtapaRepo.query().where('orden_id', ordenId).orderBy('orden_num', 'ASC').get();
    ordenEtapaRepo.update(etapa0.id, { taller_id: tallerId, tarifa_unidad: 100 });
    assert.throws(
      () => defaultEopService.generarHitosDesdeOrden(ordenId, { depositar: true, serie: 'ipim', indexar: true }, admin.user),
      /No hay cotización/,
    );

    defaultIndicesService.cargarIndice({ serie: 'ipim', fecha: '2026-01-01', valor: 100 }, admin.user);
    const creados = defaultEopService.generarHitosDesdeOrden(ordenId, { depositar: true, serie: 'ipim', indexar: true }, admin.user);
    assert.equal(creados.length, 1);
    assert.equal(Number(creados[0].monto), 1000);
    assert.equal(Number(creados[0].monto_uci), 10);
    assert.equal(creados[0].indice_serie, 'ipim');
    assert.equal(Number(creadoValor(creados[0])), 100);

    function creadoValor(h) { return h.indice_valor_snapshot; }

    // El indice sube 15%: al liberar, el monto vigente es 1150.
    defaultIndicesService.cargarIndice({ serie: 'ipim', fecha: '2026-02-01', valor: 115 }, admin.user);
    const liberado = await defaultEopService.liberarHito(creados[0].id, { generar_pago: true }, admin.user);
    assert.equal(Number(liberado.monto_liberado), 1150);
    assert.ok(liberado.pago_id, 'se genero el pago en borrador');
    const pago = pagoRepo.findById(liberado.pago_id);
    assert.equal(Number(pago.monto), 1150);
    assert.equal(pago.estado, 'Borrador');
  });
});
