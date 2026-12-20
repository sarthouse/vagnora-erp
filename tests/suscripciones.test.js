import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { TIPOS_PRODUCTO } from '../src/core/stateMachine.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import { domainBus } from '../src/core/eventBus.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';
import { defaultSuscripcionService, SuscripcionService } from '../src/modules/ventas/services/suscripcionService.js';
import { createCobro } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { handleVentasRoutes } from '../src/modules/ventas/routes/ventasRoutes.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const ventaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas });

function crearProducto(nombre, precio) {
  const pltId = prodSvc.createPlantilla({
    nombre,
    codigo: nombre.slice(0, 3).toUpperCase(),
    tipo: TIPOS_PRODUCTO.ALMACENABLE,
    udm: 'unidades',
  });
  const producto = productoRepo.query().where('plantilla_id', pltId).get();
  if (precio !== undefined) productoRepo.update(producto.id, { precio });
  return productoRepo.findById(producto.id);
}

function cuentaBanco() {
  return new BaseRepository({ model: MODELS.cuentas }).query().where('tipo', 'banco').get()
    || new BaseRepository({ model: MODELS.cuentas }).query().get();
}

test('Suscripciones: CRUD, ítems y aislamiento multi-empresa', async () => {
  await withIsolatedDb(async () => {
    const clienteId = contactoRepo.create({ nombre: 'Cliente Suscripción', es_cliente: 1 });
    const producto = crearProducto('Producto Susc', 1000);

    const creada = defaultSuscripcionService.createSuscripcion({
      contacto_id: clienteId,
      descripcion: 'Cuota mensual',
      frecuencia: 'mensual',
      dia_emision: 5,
      proximo_cobro_fecha: '2026-12-05',
      politica_precio: 'catalogo',
      items: [{ producto_id: producto.id, cantidad: 2, precio_unitario: 999 }],
    });
    assert.equal(creada.estado, 'activa');
    assert.equal(creada.items.length, 1);
    assert.equal(creada.items[0].cantidad, 2);

    const listada = defaultSuscripcionService.listSuscripciones({ contacto_id: clienteId });
    assert.equal(listada.length, 1);
    assert.equal(listada[0].contacto_nombre, 'Cliente Suscripción');
    assert.equal(listada[0].ciclos_count, 0);

    // Aislamiento: otra empresa no ve la suscripción.
    const otraId = empresaRepo.create({ razon_social: 'Otra Susc SA' });
    const enOtra = await runWithEmpresa(otraId, async () => defaultSuscripcionService.listSuscripciones());
    assert.equal(enOtra.length, 0);
    const emp1Id = empresaRepo.query().orderBy('id', 'ASC').get().id;
    const enEmp1 = await runWithEmpresa(emp1Id, async () => defaultSuscripcionService.listSuscripciones());
    assert.equal(enEmp1.length, 1);

    // Edición: cambia ítems y descripción, nunca el estado.
    const actualizada = defaultSuscripcionService.updateSuscripcion(creada.id, {
      descripcion: 'Cuota mensual premium',
      estado: 'cancelada',
      items: [{ producto_id: producto.id, cantidad: 3, precio_unitario: 900 }],
    });
    assert.equal(actualizada.descripcion, 'Cuota mensual premium');
    assert.equal(actualizada.estado, 'activa', 'PUT no cambia el estado');
    assert.equal(actualizada.items[0].cantidad, 3);

    // Validaciones.
    assert.throws(() => defaultSuscripcionService.createSuscripcion({
      contacto_id: clienteId, descripcion: 'X', dia_emision: 31,
      items: [{ producto_id: producto.id, cantidad: 1 }],
    }), /entre 1 y 28/);
    assert.throws(() => defaultSuscripcionService.createSuscripcion({
      contacto_id: clienteId, descripcion: 'X', items: [],
    }), /al menos un ítem/);
    assert.throws(() => defaultSuscripcionService.createSuscripcion({
      contacto_id: 999999, descripcion: 'X',
      items: [{ producto_id: producto.id, cantidad: 1 }],
    }), /cliente válido/);

    // Pausar / reanudar / cancelar y transiciones inválidas.
    assert.equal(defaultSuscripcionService.cambiarEstado(creada.id, 'pausada').estado, 'pausada');
    assert.equal(defaultSuscripcionService.cambiarEstado(creada.id, 'activa').estado, 'activa');
    assert.equal(defaultSuscripcionService.cambiarEstado(creada.id, 'cancelada').estado, 'cancelada');
    assert.throws(() => defaultSuscripcionService.cambiarEstado(creada.id, 'activa'), /No se puede pasar/);
  });
});

test('Suscripciones: generarCicloSuscripcion crea la venta, avanza la fecha y es idempotente', async () => {
  await withIsolatedDb(async () => {
    const eventos = [];
    const escucha = (payload) => eventos.push(payload);
    domainBus.on('suscripcion.ciclo_generado', escucha);
    try {
      const clienteId = contactoRepo.create({ nombre: 'Cliente Ciclo', es_cliente: 1 });
      const producto = crearProducto('Producto Ciclo', 1000);
      const susc = defaultSuscripcionService.createSuscripcion({
        contacto_id: clienteId,
        descripcion: 'Abono ciclo',
        frecuencia: 'mensual',
        dia_emision: 5,
        proximo_cobro_fecha: '2026-12-05',
        politica_precio: 'fijo',
        auto_confirmar_venta: 0,
        items: [{ producto_id: producto.id, cantidad: 1, precio_unitario: 1000 }],
      });

      const ventasAntes = ventaRepo.query().count();
      const ciclo1 = await defaultSuscripcionService.generarCicloSuscripcion(susc.id, { fechaRef: '2026-12-05' });
      assert.equal(ciclo1.estado, 'generada');
      assert.equal(ciclo1.periodo, '2026-12');
      assert.ok(ciclo1.venta_id > 0);
      assert.equal(ciclo1.idempotente, false);

      const venta = ventaRepo.findById(ciclo1.venta_id);
      assert.equal(venta.estado, 'Borrador', 'sin auto_confirmar nace en borrador');
      assert.equal(Number(venta.neto), 1000);
      assert.equal(defaultSuscripcionService.getSuscripcion(susc.id).proximo_cobro_fecha, '2027-01-05', 'avanza un mes');

      // Segunda llamada para el mismo período: mismo ciclo, ninguna venta nueva.
      const ciclo2 = await defaultSuscripcionService.generarCicloSuscripcion(susc.id, { fechaRef: '2026-12-05' });
      assert.equal(ciclo2.idempotente, true);
      assert.equal(ciclo2.id, ciclo1.id);
      assert.equal(ventaRepo.query().count(), ventasAntes + 1);
      assert.equal(defaultSuscripcionService.getSuscripcion(susc.id).ciclos.length, 1);

      assert.equal(eventos.length, 1, 'evento emitido una sola vez');
      assert.equal(eventos[0].suscripcion_id, susc.id);
      assert.equal(eventos[0].ciclo_id, ciclo1.id);
      assert.equal(eventos[0].venta_id, ciclo1.venta_id);
      assert.equal(eventos[0].contacto_id, clienteId);
      assert.equal(eventos[0].periodo, '2026-12');
      assert.equal(Number(eventos[0].total), Number(venta.total));
    } finally {
      domainBus.off?.('suscripcion.ciclo_generado', escucha);
    }
  });
});

test('Suscripciones: politica_precio catalogo usa el precio vigente y fijo conserva el pactado', async () => {
  await withIsolatedDb(async () => {
    const clienteId = contactoRepo.create({ nombre: 'Cliente Precios', es_cliente: 1 });
    const productoCat = crearProducto('Prod Catálogo', 1000);
    const productoFijo = crearProducto('Prod Fijo', 1000);

    const suscCat = defaultSuscripcionService.createSuscripcion({
      contacto_id: clienteId, descripcion: 'Catálogo', frecuencia: 'mensual', dia_emision: 5,
      proximo_cobro_fecha: '2026-12-05', politica_precio: 'catalogo',
      items: [{ producto_id: productoCat.id, cantidad: 1, precio_unitario: 999 }],
    });
    const suscFijo = defaultSuscripcionService.createSuscripcion({
      contacto_id: clienteId, descripcion: 'Fijo', frecuencia: 'mensual', dia_emision: 5,
      proximo_cobro_fecha: '2026-12-05', politica_precio: 'fijo',
      items: [{ producto_id: productoFijo.id, cantidad: 1, precio_unitario: 777 }],
    });

    // El precio de catálogo sube después del alta.
    productoRepo.update(productoCat.id, { precio: 1200 });
    productoRepo.update(productoFijo.id, { precio: 1200 });

    const cicloCat = await defaultSuscripcionService.generarCicloSuscripcion(suscCat.id, { fechaRef: '2026-12-05' });
    const cicloFijo = await defaultSuscripcionService.generarCicloSuscripcion(suscFijo.id, { fechaRef: '2026-12-05' });

    const lineaCat = ventaLineaRepo.query().where('venta_id', cicloCat.venta_id).get();
    const lineaFijo = ventaLineaRepo.query().where('venta_id', cicloFijo.venta_id).get();
    assert.equal(Number(lineaCat.precio_unitario), 1200, 'catálogo toma el precio vigente');
    assert.equal(Number(lineaFijo.precio_unitario), 777, 'fijo conserva el precio pactado');
  });
});

test('Suscripciones: procesarPendientes ignora pausadas y canceladas; el cobro salda el ciclo', async () => {
  await withIsolatedDb(async () => {
    registerDomainSubscribers();
    const clienteId = contactoRepo.create({ nombre: 'Cliente Worker', es_cliente: 1 });
    const producto = crearProducto('Prod Worker', 1000);

    const mk = (descripcion) => defaultSuscripcionService.createSuscripcion({
      contacto_id: clienteId, descripcion, frecuencia: 'mensual', dia_emision: 5,
      proximo_cobro_fecha: '2026-12-05', politica_precio: 'fijo', auto_confirmar_venta: 1,
      items: [{ producto_id: producto.id, cantidad: 1, precio_unitario: 1000 }],
    });
    const activa = mk('Activa');
    const pausada = mk('Pausada');
    defaultSuscripcionService.cambiarEstado(pausada.id, 'pausada');
    const cancelada = mk('Cancelada');
    defaultSuscripcionService.cambiarEstado(cancelada.id, 'cancelada');

    const res = await defaultSuscripcionService.procesarSuscripcionesPendientes({ fechaRef: '2026-12-20' });
    assert.equal(res.procesadas, 1);
    assert.equal(res.fallidas, 0);
    assert.equal(defaultSuscripcionService.getSuscripcion(activa.id).ciclos.length, 1);
    assert.equal(defaultSuscripcionService.getSuscripcion(pausada.id).ciclos.length, 0, 'pausada ignorada');
    assert.equal(defaultSuscripcionService.getSuscripcion(cancelada.id).ciclos.length, 0, 'cancelada ignorada');

    // Segunda corrida el mismo día: idempotente (la activa ya avanzó a enero).
    const res2 = await defaultSuscripcionService.procesarSuscripcionesPendientes({ fechaRef: '2026-12-20' });
    assert.equal(res2.procesadas, 0);

    // Conciliación: al cobrar la venta confirmada, el ciclo pasa a pagada.
    const ciclo = defaultSuscripcionService.getSuscripcion(activa.id).ciclos[0];
    assert.equal(ciclo.estado, 'generada');
    const venta = ventaRepo.findById(ciclo.venta_id);
    assert.equal(venta.estado, 'Confirmada');
    const cuenta = cuentaBanco();
    assert.ok(cuenta?.id);
    createCobro({
      fecha: '2026-12-21',
      cuenta_id: cuenta.id,
      contacto_id: clienteId,
      venta_id: venta.id,
      monto: Number(venta.total),
      metodo: 'Transferencia',
    });
    const cicloPost = defaultSuscripcionService.getSuscripcion(activa.id).ciclos[0];
    assert.equal(cicloPost.estado, 'pagada');
  });
});

test('Suscripciones API: rutas REST de ventas con ciclo manual idempotente', async () => {
  await withIsolatedDb(async () => {
    const admin = { id: 1, es_admin: true, permisos: [] };
    const invocar = async (method, path, body = null) => {
      const raw = body === null ? '' : JSON.stringify(body);
      const handlers = {};
      const req = {
        method,
        url: path,
        headers: body === null ? {} : { 'content-type': 'application/json' },
        destroy() {},
        on(ev, cb) {
          handlers[ev] = cb;
          if (ev === 'data') queueMicrotask(() => { cb(Buffer.from(raw, 'utf8')); handlers.end?.(); });
          return this;
        },
      };
      let statusCode = 200;
      let rawBody = '';
      const res = {
        writableEnded: false,
        headers: {},
        setHeader(k, v) { this.headers[k] = v; },
        writeHead(code) { statusCode = code; },
        end(chunk = '') { rawBody += String(chunk); this.writableEnded = true; },
      };
      const handled = await handleVentasRoutes(req, res, path.split('?')[0], admin);
      return { handled, statusCode, body: rawBody ? JSON.parse(rawBody) : null, rawBody };
    };

    const clienteId = contactoRepo.create({ nombre: 'Cliente API', es_cliente: 1 });
    const producto = crearProducto('Prod API', 500);

    const creada = await invocar('POST', '/api/ventas/suscripciones', {
      contacto_id: clienteId,
      descripcion: 'Abono API',
      frecuencia: 'mensual',
      dia_emision: 5,
      proximo_cobro_fecha: '2026-12-05',
      politica_precio: 'fijo',
      items: [{ producto_id: producto.id, cantidad: 2, precio_unitario: 500 }],
    });
    assert.equal(creada.statusCode, 201, creada.rawBody);
    const suscId = creada.body.id;

    const lista = await invocar('GET', '/api/ventas/suscripciones?estado=activa');
    assert.equal(lista.statusCode, 200, lista.rawBody);
    assert.equal(lista.body.length, 1);
    assert.equal(lista.body[0].contacto_nombre, 'Cliente API');

    const detalle = await invocar('GET', `/api/ventas/suscripciones/${suscId}`);
    assert.equal(detalle.statusCode, 200, detalle.rawBody);
    assert.equal(detalle.body.items.length, 1);

    const ciclo1 = await invocar('POST', `/api/ventas/suscripciones/${suscId}/generar-ciclo`, { fecha_ref: '2026-12-05' });
    assert.equal(ciclo1.statusCode, 200, ciclo1.rawBody);
    assert.equal(ciclo1.body.estado, 'generada');
    assert.ok(ciclo1.body.venta_id > 0);
    const ciclo2 = await invocar('POST', `/api/ventas/suscripciones/${suscId}/generar-ciclo`, { fecha_ref: '2026-12-05' });
    assert.equal(ciclo2.body.idempotente, true);
    assert.equal(ciclo2.body.ciclo_id, ciclo1.body.ciclo_id);
  });
});

test('Suscripciones link_mp: guarda la preferencia; si MP falla conserva venta y ciclo y permite regenerar', async () => {
  await withIsolatedDb(async () => {
    let fallar = false;
    const llamadas = [];
    const svc = new SuscripcionService({
      crearPreferenciaMpFn: async (ventaId) => {
        llamadas.push(ventaId);
        if (fallar) throw new Error('Mercado Pago no configurado');
        return { preference_id: 'PREF-TEST-1', init_point: 'https://mp.test/link-susc' };
      },
    });
    const clienteId = contactoRepo.create({ nombre: 'Cliente Link MP', es_cliente: 1 });
    const producto = crearProducto('Prod Link', 1000);
    const mk = (descripcion) => svc.createSuscripcion({
      contacto_id: clienteId, descripcion, frecuencia: 'mensual', dia_emision: 5,
      proximo_cobro_fecha: '2026-12-05', politica_precio: 'fijo', modo_cobro: 'link_mp',
      items: [{ producto_id: producto.id, cantidad: 1, precio_unitario: 1000 }],
    });

    // Éxito: preferencia guardada en el ciclo.
    const ok = mk('Con link');
    const cicloOk = await svc.generarCicloSuscripcion(ok.id, { fechaRef: '2026-12-05' });
    assert.equal(cicloOk.estado, 'generada');
    assert.equal(cicloOk.mp_preference_id, 'PREF-TEST-1');
    assert.equal(cicloOk.mp_init_point, 'https://mp.test/link-susc');
    assert.equal(cicloOk.error_detalle, '');
    assert.deepEqual(llamadas, [cicloOk.venta_id]);
    assert.ok(ventaRepo.findById(cicloOk.venta_id));

    // Fallo de MP: venta y ciclo se conservan en generada, error registrado.
    fallar = true;
    const mala = mk('Sin link');
    const ventasAntes = ventaRepo.query().count();
    const cicloMalo = await svc.generarCicloSuscripcion(mala.id, { fechaRef: '2026-12-05' });
    assert.equal(cicloMalo.estado, 'generada', 'el ciclo no se revierte');
    assert.equal(cicloMalo.mp_init_point, '');
    assert.match(cicloMalo.error_detalle, /Mercado Pago no configurado/);
    assert.equal(ventaRepo.query().count(), ventasAntes + 1, 'la venta se creó una sola vez');
    assert.ok(ventaRepo.findById(cicloMalo.venta_id));
    assert.equal(svc.getSuscripcion(mala.id).proximo_cobro_fecha, '2027-01-05');

    // Regeneración manual del link del ciclo fallido.
    fallar = false;
    const regenerado = await svc.generarLinkMpCiclo(mala.id, cicloMalo.id);
    assert.equal(regenerado.mp_preference_id, 'PREF-TEST-1');
    assert.equal(regenerado.mp_init_point, 'https://mp.test/link-susc');
    assert.equal(regenerado.error_detalle, '');
    assert.equal(svc.getSuscripcion(mala.id).ciclos.length, 1, 'sin ciclos duplicados');
    await assert.rejects(() => svc.generarLinkMpCiclo(ok.id, cicloMalo.id), /no encontrado/);
  });
});
