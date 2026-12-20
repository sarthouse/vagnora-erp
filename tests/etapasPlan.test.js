import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';
import { getCatalogoPublico, solicitarPresupuestoCatalogo } from '../src/modules/base/services/catalogoPublicoService.js';
import { defaultStockRutasService } from '../src/modules/inventario/services/stockRutasService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const operacionRepo = new BaseRepository({ model: MODELS.operaciones_stock });
const listaPrecioRepo = new BaseRepository({ model: MODELS.listas_precios });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });

function crearProducto(codigo, publicar) {
  const res = prodSvc.createPlantilla({
    nombre: `Prod ${codigo}`, codigo, tipo: 'almacenable', se_vende: true, se_compra: true,
    costo: 12345, precio: 5000, udm: 'unidades', publicar_en_catalogo: publicar ? 1 : 0,
  });
  const pltId = typeof res === 'object' ? (res.id ?? res.plantilla_id) : res;
  return productoRepo.query().where('plantilla_id', pltId).get();
}

test('Catálogo público: 404 deshabilitado, solo publicados, sin costos, presupuesto crea venta', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_cat', nombre: 'Admin Catálogo', password: 'Password123!' });
    const visible = crearProducto('CAT-01', true);
    crearProducto('CAT-02', false);

    // Deshabilitado por defecto: 404 legible.
    await assert.rejects(() => getCatalogoPublico('mi-tienda'), (err) => err.status === 404);
    await assert.rejects(() => solicitarPresupuestoCatalogo('mi-tienda', { nombre: 'X', email: 'x@e.com', items: [{ producto_id: visible.id, cantidad: 1 }] }), (err) => err.status === 404);

    updateEmpresaConfig({ catalogo_publico_habilitado: 1, catalogo_slug: 'Mi Tienda!', catalogo_lista_precio_id: null });
    const catalogo = await getCatalogoPublico('mi-tienda');
    assert.equal(catalogo.productos.length, 1, 'solo el publicado');
    assert.equal(catalogo.productos[0].id, visible.id);
    assert.equal(catalogo.productos[0].precio, null, 'sin lista configurada muestra Consultar');
    assert.ok(!('costo' in catalogo.productos[0]), 'sin costos internos');
    assert.ok(!('stock' in catalogo.productos[0]), 'sin stock exacto');

    // Con lista de precios configurada, el precio se resuelve (sin costo expuesto).
    const listaId = listaPrecioRepo.create({ nombre: 'Catálogo' });
    updateEmpresaConfig({ catalogo_lista_precio_id: listaId });
    const conPrecio = await getCatalogoPublico('mi-tienda');
    assert.equal(typeof conPrecio.productos[0].precio, 'number');

    const sol = await solicitarPresupuestoCatalogo('mi-tienda', {
      nombre: 'Cliente Catálogo', email: 'cliente@catalogo.test', telefono: '1100000000',
      items: [{ producto_id: visible.id, cantidad: 2 }], notas: 'Necesito entrega rápida',
    });
    const venta = ventaRepo.findById(sol.id);
    assert.equal(venta.estado, 'Presupuesto');
    const contacto = contactoRepo.findById(venta.contacto_id);
    assert.equal(contacto.email, 'cliente@catalogo.test');
    void admin;
    void plantillaRepo;
  });
});

test('Rutas push/pull: push encadena al confirmar con anti-bucle y pull genera hacia atrás', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_rutas', nombre: 'Admin Rutas', password: 'Password123!' });
    const { registerDomainSubscribers } = await import('../src/modules/domainEvents.js');
    registerDomainSubscribers();
    const prod = crearProducto('RUT-01', false);
    const ubiA = ubicacionRepo.create({ codigo: 'DEP-A', nombre: 'Depósito A', tipo: 'interna' });
    const ubiB = ubicacionRepo.create({ codigo: 'DEP-B', nombre: 'Depósito B', tipo: 'interna' });
    const ubiC = ubicacionRepo.create({ codigo: 'DEP-C', nombre: 'Depósito C', tipo: 'interna' });

    const ruta = defaultStockRutasService.createRuta({ nombre: 'A hacia B hacia C' }, admin.user);
    defaultStockRutasService.createRegla({
      ruta_id: ruta.id, secuencia: 1, tipo: 'push',
      ubicacion_origen_id: ubiA, ubicacion_destino_id: ubiB, tipo_operacion: 'interno', auto_confirmar: 0,
    }, admin.user);
    // Anti-bucle: regla inversa con auto-confirmación (la profundidad debe cortar).
    defaultStockRutasService.createRegla({
      ruta_id: ruta.id, secuencia: 2, tipo: 'push',
      ubicacion_origen_id: ubiB, ubicacion_destino_id: ubiA, tipo_operacion: 'interno', auto_confirmar: 1,
    }, admin.user);

    const opId = opStockSvc.createOperacionStock({
      tipo: 'recepcion', ubicacion_destino_id: ubiA, estado: 'Borrador', fecha: '2026-12-20',
      lineas: [{ producto_id: prod.id, cantidad: 4, udm: 'unidades', costo_unitario: 100 }],
    }, admin.user);
    const antes = operacionRepo.query().count();
    opStockSvc.confirmarOperacionStock(opId, {}, admin.user);
    const generadas = operacionRepo.query().all().filter((o) => Number(o.origen_operacion_id) > 0);
    assert.ok(generadas.length >= 1, 'la regla push generó la operación encadenada');
    assert.ok(generadas.length <= 5, `anti-bucle: se generaron ${generadas.length} (máx 5)`);
    assert.ok(operacionRepo.query().count() - antes <= 6);

    // Pull: abastecer C desde B y B desde A encadena hacia atrás.
    const rutaPull = defaultStockRutasService.createRuta({ nombre: 'Pull a C' }, admin.user);
    defaultStockRutasService.createRegla({
      ruta_id: rutaPull.id, secuencia: 1, tipo: 'pull',
      ubicacion_origen_id: ubiB, ubicacion_destino_id: ubiC, tipo_operacion: 'interno', auto_confirmar: 0,
    }, admin.user);
    defaultStockRutasService.createRegla({
      ruta_id: rutaPull.id, secuencia: 2, tipo: 'pull',
      ubicacion_origen_id: ubiA, ubicacion_destino_id: ubiB, tipo_operacion: 'interno', auto_confirmar: 0,
    }, admin.user);
    const res = defaultStockRutasService.evaluarReglasPull({ productoId: prod.id, ubicacionDestinoId: ubiC, cantidad: 2 }, admin.user);
    assert.ok(res.generadas.length >= 2, `pull generó ${res.generadas.length} operaciones`);
  });
});
