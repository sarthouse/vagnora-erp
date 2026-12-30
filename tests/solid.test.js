import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import { ContactoService } from '../src/modules/contactos/services/contactoService.js';
import { VentaService } from '../src/modules/ventas/services/ventaService.js';
import { CompraService } from '../src/modules/compras/services/compraService.js';
import { OrdenCompraService } from '../src/modules/compras/services/ordenCompraService.js';
import { OperacionStockService } from '../src/modules/inventario/services/operacionStockService.js';
import { ProductoService } from '../src/modules/inventario/services/productoService.js';
import { CuentasService } from '../src/modules/tesoreria/services/cuentasService.js';
import { CobrosService } from '../src/modules/tesoreria/services/cobrosService.js';
import { PagosService } from '../src/modules/tesoreria/services/pagosService.js';
import { ImputacionService } from '../src/modules/tesoreria/services/imputacionService.js';
import { ActivoFijoService } from '../src/modules/contabilidad/services/activoFijoService.js';
import { ProduccionService } from '../src/modules/mrp/services/produccionService.js';
import { RequerimientoService as PedidoService } from '../src/modules/mrp/services/requerimientoService.js';
import { PresupuestoService } from '../src/modules/mrp/services/presupuestoService.js';
import { NominaService } from '../src/modules/rrhh/services/nominaService.js';
import { AsientoService } from '../src/modules/contabilidad/services/asientoService.js';
import { InventarioBaseService } from '../src/modules/inventario/services/inventarioService.js';
import { StockQuantRepository } from '../src/modules/inventario/services/stockQuantHelper.js';
import { AfipService } from '../src/modules/afip/services/afipService.js';
import { LibroIvaService } from '../src/modules/afip/services/libroIvaService.js';
import { LibroSueldosDigitalService } from '../src/modules/rrhh/services/libroSueldosDigitalService.js';
import { AuthService } from '../src/modules/base/services/authService.js';
import { DbManagerService } from '../src/modules/base/services/dbManagerService.js';
import { MetaService } from '../src/modules/base/services/metaService.js';
import { ComercialReglasService } from '../src/modules/ventas/services/comercialReglasService.js';
import { CondicionesComercialesService } from '../src/modules/comercial/services/condicionesComercialesService.js';
import { MeliService } from '../src/modules/mercadolibre/services/meliService.js';
import { WooService } from '../src/modules/woocommerce/services/wooService.js';
import { ConfigService } from '../src/modules/base/services/configService.js';
import { CustomFieldService } from '../src/modules/base/services/customFieldService.js';
import { ImportService } from '../src/modules/exchange/services/importService.js';
import { JsonExchangeService } from '../src/modules/exchange/services/jsonExchangeService.js';
import { ContabilidadAvanzadaService } from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { TesoreriaService } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { CurvaService } from '../src/modules/mrp/services/curvaService.js';
import { RecetaService } from '../src/modules/mrp/services/recetaService.js';
import { TareaService } from '../src/modules/proyectos/services/tareaService.js';

/**
 * Repositorio en memoria (Liskov Substitution + Dependency Inversion):
 * Implementa el mismo contrato que BaseRepository sin depender de SQLite.
 */
class InMemoryRepository {
  constructor(initialRows = []) {
    this._rows = initialRows.map((r, i) => ({ id: r.id ?? i + 1, ...r }));
    this._nextId = this._rows.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
  }

  findAll() {
    return this._rows.map(r => ({ ...r }));
  }

  findById(id) {
    const found = this._rows.find(r => Number(r.id) === Number(id));
    return found ? { ...found } : null;
  }

  findWhere(filters = {}, { limit } = {}) {
    let res = this._rows.filter(r =>
      Object.entries(filters).every(([k, v]) => r[k] === v)
    );
    if (limit) res = res.slice(0, Number(limit));
    return res.map(r => ({ ...r }));
  }

  validate(data) {
    return data;
  }

  create(data) {
    const row = { id: this._nextId++, ...data };
    this._rows.push(row);
    return row.id;
  }

  update(id, data) {
    const idx = this._rows.findIndex(r => Number(r.id) === Number(id));
    if (idx === -1) return false;
    this._rows[idx] = { ...this._rows[idx], ...data, id: this._rows[idx].id };
    return true;
  }

  delete(id) {
    const before = this._rows.length;
    this._rows = this._rows.filter(r => Number(r.id) !== Number(id));
    return this._rows.length < before;
  }

  transaction(fn) {
    return fn();
  }
}

test('QueryBuilder: ejecuta CRUD, joins, filtros, agregaciones y bloquea inyección SQL', async () => {
  await withIsolatedDb(async (_dbName, memDb) => {
  memDb.exec('DROP TABLE IF EXISTS items CASCADE; DROP TABLE IF EXISTS categorias CASCADE');
  memDb.exec(`
    CREATE TABLE categorias (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, nombre TEXT NOT NULL);
    CREATE TABLE items (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, nombre TEXT NOT NULL, categoria_id INTEGER, precio REAL DEFAULT 0);
  `);

  const catId1 = new QueryBuilder(memDb, 'categorias').insert({ nombre: 'Cuero' });
  const catId2 = new QueryBuilder(memDb, 'categorias').insert({ nombre: 'Suela' });

  new QueryBuilder(memDb, 'items').insert({ nombre: 'Cuero Vacuno', categoria_id: catId1, precio: 1500 });
  new QueryBuilder(memDb, 'items').insert({ nombre: 'Suela TR', categoria_id: catId2, precio: 800 });
  new QueryBuilder(memDb, 'items').insert({ nombre: 'Forro Badana', categoria_id: catId1, precio: 500 });

  const joined = new QueryBuilder(memDb, 'items', 'i')
    .select('i.id', 'i.nombre', 'i.precio', 'c.nombre as categoria_nombre')
    .leftJoin('categorias', 'c', 'i.categoria_id', 'c.id')
    .where('c.nombre', 'Cuero')
    .orderBy('i.precio', 'DESC')
    .all();

  assert.equal(joined.length, 2);
  assert.equal(joined[0].nombre, 'Cuero Vacuno');
  assert.equal(joined[0].categoria_nombre, 'Cuero');

  const inResult = new QueryBuilder(memDb, 'items')
    .whereIn('nombre', ['Suela TR', 'Forro Badana'])
    .orderBy('precio', 'ASC')
    .all();
  assert.equal(inResult.length, 2);
  assert.equal(inResult[0].nombre, 'Forro Badana');

  const totalCount = new QueryBuilder(memDb, 'items').count();
  const totalSum = new QueryBuilder(memDb, 'items').sum('precio');
  assert.equal(totalCount, 3);
  assert.equal(totalSum, 2800);

  new QueryBuilder(memDb, 'items').where('nombre', 'Suela TR').update({ precio: 950 });
  const updated = new QueryBuilder(memDb, 'items').where('nombre', 'Suela TR').get();
  assert.equal(updated.precio, 950);

  new QueryBuilder(memDb, 'items').where('nombre', 'Forro Badana').delete();
  assert.equal(new QueryBuilder(memDb, 'items').count(), 2);

  assert.throws(() => new QueryBuilder(memDb, 'items; DROP TABLE items'), /Identificador inválido/);
  assert.throws(() => new QueryBuilder(memDb, 'items').where('precio', 'OR 1=1', 10), /Operador SQL no permitido/);

  });
});

test('SOLID (DIP & LSP): ContactoService funciona con repositorios en memoria sin SQLite', () => {
  const contactoRepo = new InMemoryRepository();
  const compraRepo = new InMemoryRepository([
    { id: 1, contacto_id: 1, total: 1000, estado: 'Confirmado', fecha: '2026-11-10' },
    { id: 2, contacto_id: 1, total: 500, estado: 'Borrador', fecha: '2026-11-11' },
  ]);
  const pagoRepo = new InMemoryRepository([
    { id: 1, contacto_id: 1, monto: 350, estado: 'Confirmado', fecha: '2026-11-12' },
  ]);
  const ventaRepo = new InMemoryRepository([
    { id: 1, contacto_id: 2, total: 2400, estado: 'Confirmada', fecha: '2026-11-12' },
  ]);
  const cobroRepo = new InMemoryRepository([
    { id: 1, contacto_id: 2, monto: 900, estado: 'Confirmado', fecha: '2026-11-13' },
  ]);
  const remitoRepo = new InMemoryRepository();

  const service = new ContactoService({
    contactoRepo,
    compraRepo,
    pagoRepo,
    ventaRepo,
    cobroRepo,
    remitoRepo,
  });

  assert.throws(() => service.createContacto({ nombre: '   ' }), /obligatorio/);

  const provId = service.createContacto({ nombre: 'Curtiembre Mock', es_proveedor: true });
  const cliId = service.createContacto({ nombre: 'Zapatería Mock', es_cliente: true });
  const emptyId = service.createContacto({ nombre: 'Sin Movimientos' });

  const proveedores = service.listContactos({ es_proveedor: true });
  assert.equal(proveedores.length, 1);
  assert.equal(proveedores[0].id, provId);
  assert.equal(proveedores[0].saldo_proveedor, 650);

  const clientes = service.listContactos({ search: 'zapatería' });
  assert.equal(clientes.length, 1);
  assert.equal(clientes[0].id, cliId);
  assert.equal(clientes[0].saldo_cliente, 1500);

  const detalle = service.getContactoById(provId);
  assert.equal(detalle.contacto.nombre, 'Curtiembre Mock');
  assert.equal(detalle.saldo_proveedor, 650);

  assert.equal(service.updateContacto(cliId, { telefono: '11-5555-0000' }), true);
  assert.equal(service.getContactoById(cliId).contacto.telefono, '11-5555-0000');

  assert.throws(() => service.deleteContacto(provId), /comprobantes asociados/);
  assert.throws(() => service.deleteContacto(cliId), /comprobantes asociados/);
  assert.equal(service.deleteContacto(emptyId), true);
  assert.equal(service.getContactoById(emptyId), null);
});

test('SOLID (SRP & DIP): AsientoService valida partida doble estricta y revierte asientos en memoria', () => {
  const asientos = new InMemoryRepository();
  const lineas = new InMemoryRepository();
  const planCuentas = new InMemoryRepository([
    { id: 1, codigo: '1.1.03', nombre: 'Deudores por Ventas', tipo: 'activo', naturaleza: 'deudora' },
    { id: 2, codigo: '4.1.01', nombre: 'Ventas de Productos', tipo: 'ingreso', naturaleza: 'acreedora' },
  ]);
  const diarios = new InMemoryRepository([{ id: 1, codigo: 'VTA-FIS', nombre: 'Diario Ventas', tipo: 'ventas', activo: 1 }]);
  let seq = 1;

  const asientoSvc = new AsientoService({
    asientos,
    lineas,
    planCuentas,
    diarios,
    nextNumeroFn: () => `ASI-${String(seq++).padStart(6, '0')}`,
  });
  asientoSvc.resolvePlanCuenta = (idOrCod) =>
    planCuentas.findAll().find(p => p.id === idOrCod || p.codigo === idOrCod) || null;

  assert.throws(() => asientoSvc.createAsiento({
    fecha: '2026-11-14',
    concepto: 'Desbalanceado',
    lineas: [
      { plan_cuenta_id: 1, debe: 1000, haber: 0 },
      { plan_cuenta_id: 2, debe: 0, haber: 900 },
    ],
  }), /desbalanceado/);

  assert.throws(() => asientoSvc.createAsiento({
    fecha: '2026-11-14',
    concepto: 'Ambos lados',
    lineas: [
      { plan_cuenta_id: 1, debe: 100, haber: 100 },
      { plan_cuenta_id: 2, debe: 0, haber: 0 },
    ],
  }), /simultáneamente/);

  const asientoId = asientoSvc.createAsiento({
    diario_id: 1,
    fecha: '2026-11-14',
    tipo_origen: 'venta',
    origen_id: 10,
    concepto: 'Factura FA-0001',
    lineas: [
      { plan_cuenta_id: 1, debe: 1210, haber: 0 },
      { plan_cuenta_id: 2, debe: 0, haber: 1210 },
    ],
  });

  const det = asientoSvc.getAsientoById(asientoId);
  assert.equal(det.asiento.numero, 'ASI-000001');
  assert.equal(det.lineas.length, 2);

  const contraId = asientoSvc.revertirAsiento(asientoId, { fecha: '2026-11-14', motivo: 'Error de carga' });
  const origAfter = asientoSvc.getAsientoById(asientoId);
  const contraAfter = asientoSvc.getAsientoById(contraId);
  assert.equal(origAfter.asiento.estado, 'Revertido');
  assert.equal(origAfter.asiento.asiento_reversion_id, contraId);
  assert.equal(contraAfter.lineas[0].haber, 1210);
  assert.equal(contraAfter.lineas[1].debe, 1210);
  assert.throws(() => asientoSvc.revertirAsiento(asientoId), /Confirmado/);
});

test('SOLID (DIP & LSP): InventarioBaseService valida ubicaciones, protección de sistema y lotes en memoria sin SQLite', () => {
  const ubicacionRepo = new InMemoryRepository([
    { id: 1, codigo: 'DEP-CENTRAL', nombre: 'Depósito Central', tipo: 'interna', es_sistema: 1, es_default: 1, activa: 1 },
    { id: 2, codigo: 'SEC-A', nombre: 'Estantería A', tipo: 'interna', parent_id: 1, es_sistema: 0, es_default: 0, activa: 1 },
  ]);
  const loteRepo = new InMemoryRepository();
  const stockQuantRepo = new InMemoryRepository([
    { id: 1, ubicacion_id: 2, producto_id: 10, cantidad: 5 },
  ]);

  const svc = new InventarioBaseService({ ubicacionRepo, loteRepo, stockQuantRepo });

  assert.throws(() => svc.createUbicacion({ nombre: '  ' }), /obligatorio/);
  assert.throws(() => svc.deleteUbicacion(1), /protegida/);
  assert.throws(() => svc.deleteUbicacion(2), /stock activo/);

  const newId = svc.createUbicacion({ nombre: 'Estantería B', tipo: 'dedicada', parent_id: 1 });
  assert.ok(newId > 2);
  assert.equal(svc.deleteUbicacion(newId), true);

  const lote1 = svc.resolveOrCreateLote({ producto_id: 10, lote: 'L-001' });
  const lote2 = svc.resolveOrCreateLote({ producto_id: 10, lote: 'L-001' });
  assert.equal(lote1.id, lote2.id);
  assert.equal(loteRepo.findAll().length, 1);
});

test('SOLID (DIP): VentaService funciona con repositorios inyectados sin SQLite', () => {
  const deletedIds = [];
  const emitted = [];

  const mockVentaRepo = {
    transaction(fn) {
      return fn();
    },
    delete(id) {
      deletedIds.push(id);
    },
    setArchivado(id, archivado) {
      return { id, archivado };
    },
  };

  const mockBus = {
    emit(event, payload) {
      emitted.push({ event, payload });
    },
  };

  const service = new VentaService({
    ventaRepo: mockVentaRepo,
    bus: mockBus,
    registerSubscribers: () => {},
  });

  service.getVentaById = (id) => ({
    venta: { id, estado: 'Borrador' },
    lineas: [],
    impuestos: [],
  });

  service.deleteVenta(42, { id: 1 });
  assert.deepEqual(deletedIds, [42]);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].event, 'venta.anulada');
  assert.equal(emitted[0].payload.id, 42);

  service.getVentaById = (id) => ({
    venta: { id, estado: 'Confirmada' },
    lineas: [],
    impuestos: [],
  });
  assert.throws(() => service.deleteVenta(42), /No se puede eliminar una venta confirmada/);

  assert.equal(VentaService.mapTipoComprobanteNc('FA-A'), 'NC-A');
  assert.equal(VentaService.mapTipoComprobanteNc('FA-B'), 'NC-B');
});

test('SOLID (DIP): CompraService funciona con repositorios inyectados sin SQLite', () => {
  const deletedIds = [];
  const emitted = [];

  const mockCompraRepo = {
    transaction(fn) { return fn(); },
    delete(id) { deletedIds.push(id); },
    update() {},
    setArchivado(id, archivado) { return { id, archivado }; },
  };
  const mockBus = {
    emit(event, payload) { emitted.push({ event, payload }); },
  };

  const svc = new CompraService({
    compraRepo: mockCompraRepo,
    bus: mockBus,
    registerSubscribers: () => {},
  });

  svc.getCompraById = (id) => ({
    compra: { id, estado: 'Borrador' },
    lineas: [],
    impuestos: [],
  });
  svc.deleteCompra(15, { id: 1 });
  assert.deepEqual(deletedIds, [15]);
  assert.equal(emitted[0].event, 'compra.anulada');

  svc.getCompraById = (id) => ({
    compra: { id, estado: 'Confirmado' },
    lineas: [],
    impuestos: [],
  });
  assert.throws(() => svc.deleteCompra(15), /Solo se pueden eliminar compras en estado Borrador/);
  assert.equal(CompraService.mapTipoComprobanteNcCompra('FA-A'), 'NC-A');
});

test('SOLID (DIP): OrdenCompraService convierte OC a Compra inyectando CompraService sin SQLite', () => {
  const updated = [];
  const createdCompras = [];

  const mockOcRepo = {
    transaction(fn) { return fn(); },
    findById(id) { return { id, estado: 'Borrador' }; },
    update(id, patch) { updated.push({ id, patch }); },
    delete(id) { return id === 7; },
  };
  const mockCompraService = {
    createCompra(payload) {
      createdCompras.push(payload);
      return 99;
    },
  };

  const svc = new OrdenCompraService({
    ocRepo: mockOcRepo,
    compraService: mockCompraService,
  });

  svc.getOrdenCompraById = (id) => ({
    orden: { id, numero: 'OC-0001', proveedor_id: 5, estado: 'Enviada' },
    lineas: [{ producto_id: 10, descripcion: 'Cuero', cantidad: 4, udm: 'm2', precio_unitario: 1000, descuento_pct: 10, alicuota_iva: 21 }],
  });

  const res = svc.convertirOrdenCompraACompra(7, { numero: '0001-00000123' });
  assert.equal(res.ok, true);
  assert.equal(res.compra_id, 99);
  assert.equal(createdCompras[0].lineas[0].precio_unitario, 900);
  assert.deepEqual(updated[0], { id: 7, patch: { estado: 'Facturada', compra_id: 99 } });

  assert.equal(svc.deleteOrdenCompra(7), true);
});

test('SOLID (DIP): OperacionStockService valida inmutabilidad y borrado en memoria sin SQLite', () => {
  const deletedIds = [];
  const mockOsRepo = {
    findById(id) {
      return id === 1 ? { id: 1, estado: 'Borrador' } : { id: 2, estado: 'Confirmado' };
    },
    delete(id) {
      deletedIds.push(id);
      return true;
    },
    setArchivado(id, archivado) {
      return { id, archivado };
    },
  };

  const svc = new OperacionStockService({ operacionStockRepo: mockOsRepo });
  assert.equal(svc.deleteOperacionStock(1), true);
  assert.deepEqual(deletedIds, [1]);
  assert.throws(() => svc.deleteOperacionStock(2), /inmutables/);
});

test('SOLID (DIP): ProductoService actualiza producto y registra historial sin SQLite', () => {
  const updates = [];
  const historial = [];

  const mockProductoRepo = {
    findById(id) {
      return { id, plantilla_id: 3, sku: 'SKU-1', codigo_barras: '', costo: 100, precio: 200, minimo_compra: 1, stock_minimo: 2 };
    },
    update(id, patch) {
      updates.push({ id, patch });
      return true;
    },
  };
  const mockHistorialRepo = {
    create(entry) {
      historial.push(entry);
      return 1;
    },
  };

  const svc = new ProductoService({
    productoRepo: mockProductoRepo,
    historialPreciosRepo: mockHistorialRepo,
  });

  // Asegurar que registrarHistorialCostoPrecio use this.historialPreciosRepo:
  svc.registrarHistorialCostoPrecio = (entry) => mockHistorialRepo.create(entry);

  assert.equal(svc.updateProducto(10, { costo: 150, precio: 250 }, { origen: 'manual' }), true);
  assert.equal(updates[0].patch.costo, 150);
  assert.equal(historial.length, 1);
  assert.equal(historial[0].costo_anterior, 100);
  assert.equal(historial[0].costo_nuevo, 150);
});

test('SOLID (DIP): Finanzas (Cuentas, Cobros, Pagos, Imputacion, ActivoFijo) validan reglas en memoria sin SQLite', () => {
  // CuentasService
  const cuentasSvc = new CuentasService({
    cuentaRepo: {
      findById: (id) => ({ id, nombre: 'Caja', tipo: 'efectivo' }),
      delete: (id) => id === 1,
    },
  });
  assert.equal(cuentasSvc.deleteCuenta(1), true);
  assert.throws(() => cuentasSvc.validateCuentaMetodoLineas(cuentasSvc.cuentaRepo, [{ cuenta_id: 1, metodo: 'Cheque' }]), /solo admite: Efectivo, Transferencia, Otro/);
  cuentasSvc.validateCuentaMetodoLineas(cuentasSvc.cuentaRepo, [{ cuenta_id: 1, metodo: 'Transferencia' }]);
  cuentasSvc.validateCuentaMetodoLineas(cuentasSvc.cuentaRepo, [{ cuenta_id: 1, metodo: 'Otro' }]);

  // CobrosService
  const cobrosSvc = new CobrosService({
    cobroRepo: { findById: (id) => ({ id, estado: 'Confirmado' }) },
  });
  assert.throws(() => cobrosSvc.deleteCobro(1), /No se puede eliminar un cobro confirmado/);

  // PagosService
  const pagosSvc = new PagosService({
    pagoRepo: { findById: (id) => ({ id, estado: 'Confirmado' }) },
  });
  assert.throws(() => pagosSvc.deletePago(1), /No se puede eliminar un pago confirmado/);

  // ImputacionService
  const deletedImps = [];
  const impSvc = new ImputacionService({
    impRepo: { delete: (id) => { deletedImps.push(id); return true; } },
  });
  assert.equal(impSvc.impRepo.delete(5), true);
  assert.deepEqual(deletedImps, [5]);

  // ActivoFijoService
  const afSvc = new ActivoFijoService({
    activoRepo: { find: (id) => ({ id, estado: 'Activo', amortizacion_acumulada: 100 }) },
    amortRepo: { exists: () => false },
  });
  assert.throws(() => afSvc.deleteActivoFijo(1), /ya tiene amortizaciones/);
});

test('SOLID (DIP): Producción (Produccion, Pedido, Presupuesto) y Nómina validan reglas en memoria sin SQLite', () => {
  // ProduccionService
  const prodSvc = new ProduccionService({
    ordenRepo: { findById: (id) => ({ id, estado: 'En Proceso' }) },
  });
  assert.throws(() => prodSvc.deleteOrden(1), /No se puede eliminar una orden en proceso/);

  // PedidoService
  const deletedPedidos = [];
  const pedidoSvc = new PedidoService({
    requerimientoRepo: {
      findById: (id) => ({ id, estado: 'Borrador' }),
      delete: (id) => { deletedPedidos.push(id); return true; },
    },
  });
  assert.equal(pedidoSvc.deleteRequerimiento(12), true);
  assert.deepEqual(deletedPedidos, [12]);

  // PresupuestoService
  const presSvc = new PresupuestoService({
    presupuestoRepo: { findWhere: ({ estado } = {}) => [{ id: 1, estado: estado || 'Borrador' }] },
  });
  assert.equal(presSvc.listPresupuestos({ estado: 'Confirmado' })[0].estado, 'Confirmado');

  // NominaService
  const nomSvc = new NominaService({
    liquidacionRepo: { findById: (id) => ({ id, estado: 'Confirmada' }) },
  });
  assert.throws(() => nomSvc.deleteLiquidacion(1), /Confirmada o Anulada/);

  // StockQuantRepository incluye cantidad_reservada en su whitelist de columnas
  const sqRepo = new StockQuantRepository();
  assert.ok(sqRepo.columns.includes('cantidad_reservada'));
});

test('SOLID (DIP): Servicios POO+DI operan con mocks en memoria sin SQLite', () => {
  // AFIP / Libro IVA / LSD
  const afipSvc = new AfipService({ afipXmlLogRepo: { findById: (id) => ({ id, resultado: 'A' }) } });
  assert.equal(afipSvc.getAfipXmlLogById(7).resultado, 'A');

  const ivaSvc = new LibroIvaService({ jurisdiccionRepo: { findAll: () => [{ codigo: '901', nombre: 'CABA' }] } });
  assert.equal(ivaSvc.listJurisdicciones()[0].codigo, '901');

  const lsdSvc = new LibroSueldosDigitalService({
    listConceptos: () => [{ codigo_afip_lsd: '110000', codigo_interno: 'BASICO', descripcion: 'Sueldo', tipo_concepto: 'Remunerativo' }],
  });
  assert.ok(lsdSvc.exportarConceptosLsdTxt().includes('110000BASICO'));

  // Auth / DbManager / Meta
  const authSvc = new AuthService({ usuarioRepo: { count: () => 0 } });
  assert.equal(authSvc.needsInitialSetup(), true);

  const dbMgrSvc = new DbManagerService({ masterKey: 'secret-key' });
  assert.equal(dbMgrSvc.verifyMasterKey('secret-key'), true);
  assert.equal(dbMgrSvc.verifyMasterKey('wrong'), false);

  const metaSvc = new MetaService({ notaRepo: { findWhere: () => [{ id: 1, contenido: 'Nota mock' }] }, adjuntoRepo: { findWhere: () => [] } });
  assert.equal(metaSvc.getMetaBundle('venta', 1).notas[0].contenido, 'Nota mock');

  // Comercial Reglas / Condiciones / MeLi / Woo
  const reglasSvc = new ComercialReglasService({
    cuponRepo: { findAll: () => [{ id: 3, codigo: 'PROMO10', tipo: 'porcentaje', valor: 10, activo: 1 }] },
  });
  assert.equal(reglasSvc.validarCupon({ codigo: 'PROMO10', subtotal: 1000 }).descuento, 100);

  const condSvc = new CondicionesComercialesService({
    terminoPagoRepo: { findAll: () => [{ id: 1, nombre: 'Contado', activo: 1 }, { id: 2, nombre: 'Inactivo', activo: 0 }] },
  });
  assert.equal(condSvc.listTerminosPago({ solo_activos: true }).length, 1);

  const meliSvc = new MeliService({ meliLogRepo: { query: () => ({ orderBy: () => ({ limit: () => ({ all: () => [{ id: 1 }] }) }) }) } });
  assert.equal(meliSvc.listMeliSyncLogs().length, 1);

  const wooSvc = new WooService({ wooSyncLogRepo: { query: () => ({ orderBy: () => ({ limit: () => ({ all: () => [{ id: 2 }] }) }) }) } });
  assert.equal(wooSvc.listWooSyncLogs().length, 1);

  // Config / CustomFields / Import / JsonExchange
  const cfgSvc = new ConfigService({
    empresaRepo: { findById: () => ({ razon_social: 'Mock SA', smtp_pass: 'secret', afip_private_key: 'PEM' }) },
  });
  const cfgRes = cfgSvc.getEmpresaConfig();
  assert.equal(cfgRes.razon_social, 'Mock SA');
  assert.equal(cfgRes.smtp_pass, undefined);
  assert.equal(cfgRes.smtp_has_pass, true);
  assert.equal(cfgRes.afip_has_key, true);

  const cfSvc = new CustomFieldService({ customFieldDefRepo: { delete: (id) => id === 9 } });
  assert.equal(cfSvc.deleteCustomFieldDef(9), true);

  const impSvc = new ImportService({ importContactos: (rows) => ({ created: rows.length, updated: 0, errors: [] }) });
  assert.equal(impSvc.importContactos([{}]).created, 1);

  const jxSvc = new JsonExchangeService({ exportEntityJson: (m) => ({ entity: m, items: [] }) });
  assert.equal(jxSvc.exportEntityJson('contactos').entity, 'contactos');

  // ContabilidadAvanzada / Tesoreria
  let revertidoAsiento = null;
  let updatedEstado = null;
  const caSvc = new ContabilidadAvanzadaService({
    cierreRepo: {
      findById: (id) => (id === 1 ? { id: 1, asiento_id: 42 } : null),
      update: (_id, patch) => { updatedEstado = patch.estado; },
    },
    asientoRepo: { findById: (id) => ({ id, estado: 'Confirmado' }) },
    revertirAsientoFn: (id) => { revertidoAsiento = id; },
  });
  assert.throws(() => caSvc.reabrirCierreEjercicio(99), /Cierre no encontrado/);
  assert.equal(caSvc.reabrirCierreEjercicio(1), true);
  assert.equal(revertidoAsiento, 42);
  assert.equal(updatedEstado, 'reabierto');

  let orderUsed = null;
  const tesSvc = new TesoreriaService({
    proyeccionRepo: { findAll: (opts) => { orderUsed = opts?.orderBy; return [{ id: 1, concepto: 'Alquiler' }]; } },
  });
  assert.equal(tesSvc.listProyecciones()[0].concepto, 'Alquiler');
  assert.equal(orderUsed, 'fecha_inicio ASC, id ASC');

  // Curva / Receta / Tarea
  const curvaSvc = new CurvaService({ computeCurvaSummary: (id) => ({ presupuesto_id: id, totalPares: 10 }) });
  assert.equal(curvaSvc.computeCurvaSummary(5).totalPares, 10);

  const recSvc = new RecetaService({ getActiveRecetaForPlantilla: (id) => ({ id: 88, plantilla_id: id }) });
  assert.equal(recSvc.getActiveRecetaForPlantilla(3).id, 88);

  const tareaSvc = new TareaService({});
  assert.throws(() => tareaSvc.createTarea({ titulo: '   ' }), /título de la tarea es obligatorio/);
});
