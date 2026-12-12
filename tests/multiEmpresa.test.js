import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath, db } from '../src/db.js';
import { applySchema } from '../src/db/schema.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as wooSvc from '../src/modules/woocommerce/services/wooService.js';
import * as meliSvc from '../src/modules/mercadolibre/services/meliService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const stockQuantRepo = new BaseRepository({ model: MODELS.stock_quants });
const recetaRepo = new BaseRepository({ model: MODELS.recetas });
const tareaRepo = new BaseRepository({ model: MODELS.tareas });
const pedidoRepo = new BaseRepository({ model: MODELS.pedidos });
const ordenRepo = new BaseRepository({ model: MODELS.ordenes_produccion });
const empleadoRepo = new BaseRepository({ model: MODELS.empleados });

import { withIsolatedDb } from './helpers/isolatedDb.js';

function makeMockResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function createEmpresaExtra(nombre = 'Empresa Secundaria', cuit = '30711111119') {
  const id = empresaRepo.create({
    nombre,
    razon_social: nombre,
    cuit,
    condicion_iva: 'responsable_inscripto',
    activa: 1,
  });
  return empresaRepo.findById(id);
}

test('Aislamiento multiempresa en recetas, tareas, woo_config, woo_pedidos y meli_config', async () => {
  await withIsolatedDb(async () => {
    const emp2 = createEmpresaExtra();

    const recetaEmp1Id = runWithEmpresa(1, () => {
      const pltId = prodSvc.createPlantilla({ nombre: 'Kit Emp1', codigo: 'KIT-E1', tipo: 'almacenable' });
      const plt = prodSvc.getPlantillaById(pltId);
      const prodId = plt.variantes[0].id;
      return recetaRepo.create({ plantilla_id: pltId, producto_id: prodId, nombre: 'Receta E1', cantidad_base: 1 });
    });

    const tareaEmp1Id = runWithEmpresa(1, () => tareaRepo.create({
      titulo: 'Tarea Emp 1',
      tipo: 'otro',
      estado: 'pendiente',
    }));

    runWithEmpresa(emp2.id, () => {
      const recetasEmp2 = recetaRepo.query().all();
      assert.equal(recetasEmp2.length, 0);
      assert.equal(recetaRepo.findById(recetaEmp1Id), null);

      const tareasEmp2 = tareaRepo.query().all();
      assert.equal(tareasEmp2.length, 0);
      assert.equal(tareaRepo.findById(tareaEmp1Id), null);
    });

    // Multi-tienda WooCommerce en Empresa 1 + tienda independiente en Empresa 2
    const tiendasE1 = runWithEmpresa(1, () => {
      const t1 = wooSvc.saveWooConfig({
        nombre_tienda: 'Woo Mayorista',
        store_url: 'https://mayorista.emp1.com',
        consumer_key: 'ck_emp1_a',
        consumer_secret: 'cs_emp1_a',
        es_default: 1,
        activo: 1,
      });
      const t2 = wooSvc.saveWooConfig({
        crear_tienda: true,
        nombre_tienda: 'Woo Minorista',
        store_url: 'https://minorista.emp1.com',
        consumer_key: 'ck_emp1_b',
        consumer_secret: 'cs_emp1_b',
        es_default: 0,
        activo: 1,
      });
      wooSvc.wooPedidoRepo.create({
        tienda_id: t1.id,
        woo_id: 9001,
        numero: '9001',
        estado_woo: 'completed',
        total: 1500,
      });
      return { t1, t2, list: wooSvc.listWooTiendas() };
    });

    assert.equal(tiendasE1.list.length, 2);
    assert.equal(tiendasE1.t1.es_default, 1);
    assert.equal(tiendasE1.t2.es_default, 0);

    runWithEmpresa(emp2.id, () => {
      assert.equal(wooSvc.listWooTiendas().length, 0);
      assert.equal(wooSvc.wooPedidoRepo.query().all().length, 0);

      const tEmp2 = wooSvc.saveWooConfig({
        nombre_tienda: 'Woo Emp2',
        store_url: 'https://tienda.emp2.com',
        consumer_key: 'ck_emp2',
        consumer_secret: 'cs_emp2',
        activo: 1,
      });
      assert.equal(tEmp2.nombre_tienda, 'Woo Emp2');
      assert.equal(wooSvc.listWooTiendas().length, 1);
    });

    // Multi-tienda Mercado Libre en Empresa 1 + tienda independiente en Empresa 2
    const meliE1 = runWithEmpresa(1, () => {
      const m1 = meliSvc.saveMeliConfig({
        nombre_tienda: 'MeLi Oficial',
        seller_id: 111111,
        es_default: 1,
        activo: 1,
      });
      const m2 = meliSvc.saveMeliConfig({
        crear_tienda: true,
        nombre_tienda: 'MeLi Outlet',
        seller_id: 222222,
        es_default: 0,
        activo: 1,
      });
      return { m1, m2, list: meliSvc.listMeliTiendas() };
    });

    assert.equal(meliE1.list.length, 2);
    assert.equal(meliE1.m1.seller_id, 111111);
    assert.equal(meliE1.m2.seller_id, 222222);

    runWithEmpresa(emp2.id, () => {
      const mEmp2 = meliSvc.saveMeliConfig({
        nombre_tienda: 'MeLi Emp2',
        seller_id: 333333,
        activo: 1,
      });
      assert.equal(mEmp2.seller_id, 333333);
      assert.equal(meliSvc.listMeliTiendas().length, 1);
    });
  });
});

test('Stock por empresa via v_producto_stock_empresa en listProductos y getPlantillaById', async () => {
  await withIsolatedDb(() => {
    const emp2 = createEmpresaExtra('Empresa Dos', '30722222229');

    const pltId = runWithEmpresa(1, () => prodSvc.createPlantilla({
      nombre: 'Filtro Aceite',
      codigo: 'FIL-001',
      tipo: 'almacenable',
    }));
    const plt = runWithEmpresa(1, () => prodSvc.getPlantillaById(pltId));
    const prodId = plt.variantes[0].id;

    const ubi1 = runWithEmpresa(1, () => {
      const id = ubicacionRepo.create({ codigo: 'DEP-E1', nombre: 'Depósito Emp1', tipo: 'interna' });
      stockQuantRepo.create({ producto_id: prodId, ubicacion_id: id, cantidad: 10, cantidad_reservada: 2 });
      return id;
    });
    assert.ok(ubi1 > 0);

    const ubi2 = runWithEmpresa(emp2.id, () => {
      const id = ubicacionRepo.create({ codigo: 'DEP-E2', nombre: 'Depósito Emp2', tipo: 'interna' });
      stockQuantRepo.create({ producto_id: prodId, ubicacion_id: id, cantidad: 4, cantidad_reservada: 1 });
      return id;
    });
    assert.ok(ubi2 > 0);

    runWithEmpresa(1, () => {
      const list1 = prodSvc.listProductos({ search: 'FIL-001' });
      assert.equal(list1.length, 1);
      assert.equal(Number(list1[0].stock_fisico), 10);
      assert.equal(Number(list1[0].stock_disponible), 8);

      const det1 = prodSvc.getPlantillaById(pltId);
      assert.equal(Number(det1.variantes[0].stock_fisico), 10);
      assert.equal(Number(det1.variantes[0].stock_disponible), 8);
    });

    runWithEmpresa(emp2.id, () => {
      const list2 = prodSvc.listProductos({ search: 'FIL-001' });
      assert.equal(list2.length, 1);
      assert.equal(Number(list2[0].stock_fisico), 4);
      assert.equal(Number(list2[0].stock_disponible), 3);

      const det2 = prodSvc.getPlantillaById(pltId);
      assert.equal(Number(det2.variantes[0].stock_fisico), 4);
      assert.equal(Number(det2.variantes[0].stock_disponible), 3);
    });
  });
});

test('Polling WooCommerce y MeLi ejecuta todas las tiendas activas de la empresa', async () => {
  await withIsolatedDb(async () => {
    const origFetch = globalThis.fetch;
    const calledUrls = [];
    globalThis.fetch = async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes('mercadolibre.com')) {
        return makeMockResponse({ results: [] });
      }
      return makeMockResponse([]);
    };

    try {
      await runWithEmpresa(1, async () => {
        wooSvc.saveWooConfig({
          nombre_tienda: 'Woo Store A',
          store_url: 'https://store-a.test',
          consumer_key: 'ck_a',
          consumer_secret: 'cs_a',
          activo: 1,
          polling_activo: 1,
        });
        wooSvc.saveWooConfig({
          crear_tienda: true,
          nombre_tienda: 'Woo Store B',
          store_url: 'https://store-b.test',
          consumer_key: 'ck_b',
          consumer_secret: 'cs_b',
          activo: 1,
          polling_activo: 1,
        });

        const wooRes = await wooSvc.runWooPollingCycleForCurrentDb({ force: true });
        assert.equal(wooRes.tiendas.length, 2);
        assert.ok(calledUrls.some(u => u.startsWith('https://store-a.test/wp-json/wc/v3/orders')));
        assert.ok(calledUrls.some(u => u.startsWith('https://store-b.test/wp-json/wc/v3/orders')));

        const futureExp = new Date(Date.now() + 3600 * 1000).toISOString();
        const mA = meliSvc.saveMeliConfig({
          nombre_tienda: 'MeLi A',
          seller_id: 1001,
          access_token: 'tok_a',
          refresh_token: 'ref_a',
          activo: 1,
          polling_activo: 1,
        });
        meliSvc.meliConfigRepo.update(mA.id, { token_expires_at: futureExp });

        const mB = meliSvc.saveMeliConfig({
          crear_tienda: true,
          nombre_tienda: 'MeLi B',
          seller_id: 2002,
          access_token: 'tok_b',
          refresh_token: 'ref_b',
          activo: 1,
          polling_activo: 1,
        });
        meliSvc.meliConfigRepo.update(mB.id, { token_expires_at: futureExp });

        const meliRes = await meliSvc.runMeliPollingCycleForCurrentDb({ force: true });
        assert.equal(meliRes.tiendas.length, 2);
        assert.ok(calledUrls.some(u => u.includes('seller=1001')));
        assert.ok(calledUrls.some(u => u.includes('seller=2002')));
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

test('Aislamiento multiempresa en stock_quants y constraints UNIQUE compuestas (pedidos, ordenes_produccion, empleados)', async () => {
  await withIsolatedDb(async () => {
    const emp2 = createEmpresaExtra('Empresa Dos', '30722222229');

    let prodId;
    let ubicId;
    let plt1Id;
    let plt2Id;

    runWithEmpresa(1, () => {
      plt1Id = prodSvc.createPlantilla({ nombre: 'Prod Shared', codigo: 'PSH-1', tipo: 'almacenable' });
      const plt = prodSvc.getPlantillaById(plt1Id);
      prodId = plt.variantes[0].id;
      ubicId = ubicacionRepo.findAll()[0]?.id
        || ubicacionRepo.create({ nombre: 'Depósito E1', codigo: 'DEP-E1', tipo: 'interna' });

      stockQuantRepo.create({ producto_id: prodId, ubicacion_id: ubicId, lote_id: null, lote: '', cantidad: 10, reservado: 0 });
      pedidoRepo.create({ pedido: 'PED-0001', nombre: 'Cliente Uno', fecha: '2026-01-10', estado: 'Borrador' });
      ordenRepo.create({ codigo: 'OP-0001', plantilla_id: plt1Id, cantidad: 5, fecha_inicio: '2026-01-10', estado: 'borrador' });
      empleadoRepo.create({ legajo: 'LEG-001', nombre: 'Ana', apellido: 'Uno', activo: 1 });
    });

    runWithEmpresa(emp2.id, () => {
      plt2Id = prodSvc.createPlantilla({ nombre: 'Prod Emp2', codigo: 'PE2-1', tipo: 'almacenable' });

      // Misma tupla (producto_id, ubicacion_id, lote_id, lote) en otra empresa no debe colisionar
      stockQuantRepo.create({ producto_id: prodId, ubicacion_id: ubicId, lote_id: null, lote: '', cantidad: 25, reservado: 0 });
      pedidoRepo.create({ pedido: 'PED-0001', nombre: 'Cliente Dos', fecha: '2026-01-10', estado: 'Borrador' });
      ordenRepo.create({ codigo: 'OP-0001', plantilla_id: plt2Id, cantidad: 8, fecha_inicio: '2026-01-10', estado: 'borrador' });
      empleadoRepo.create({ legajo: 'LEG-001', nombre: 'Luis', apellido: 'Dos', activo: 1 });
    });

    // Re-ejecutar applySchema() no debe fusionar ni borrar stock_quants de la Empresa 2
    applySchema(db);

    runWithEmpresa(1, () => {
      const q1 = stockQuantRepo.query().where('producto_id', prodId).where('ubicacion_id', ubicId).get();
      assert.equal(q1?.cantidad, 10);
      assert.equal(pedidoRepo.query().where('pedido', 'PED-0001').all().length, 1);
      assert.equal(ordenRepo.query().where('codigo', 'OP-0001').all().length, 1);
      assert.equal(empleadoRepo.query().where('legajo', 'LEG-001').all().length, 1);
    });

    runWithEmpresa(emp2.id, () => {
      const q2 = stockQuantRepo.query().where('producto_id', prodId).where('ubicacion_id', ubicId).get();
      assert.equal(q2?.cantidad, 25);
      assert.equal(pedidoRepo.query().where('pedido', 'PED-0001').all().length, 1);
      assert.equal(ordenRepo.query().where('codigo', 'OP-0001').all().length, 1);
      assert.equal(empleadoRepo.query().where('legajo', 'LEG-001').all().length, 1);
    });
  });
});

test('Aislamiento multiempresa: empresa_id inyectado en create/update no cruza de empresa', async () => {
  await withIsolatedDb(async () => {
    const emp2 = createEmpresaExtra('Empresa Secundaria B', '30722222229');

    const tareaId = runWithEmpresa(1, () => {
      const id = tareaRepo.create({
        titulo: 'Tarea blindada',
        tipo: 'otro',
        estado: 'pendiente',
        empresa_id: emp2.id,
      });
      const creada = tareaRepo.findById(id);
      assert.equal(Number(creada.empresa_id), 1);

      tareaRepo.update(id, { titulo: 'Tarea blindada 2', empresa_id: emp2.id });
      const actualizada = tareaRepo.findById(id);
      assert.equal(actualizada.titulo, 'Tarea blindada 2');
      assert.equal(Number(actualizada.empresa_id), 1);
      return id;
    });

    runWithEmpresa(emp2.id, () => {
      assert.equal(tareaRepo.findById(tareaId), null);
    });
  });
});
