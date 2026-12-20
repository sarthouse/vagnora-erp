import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import { ContactoService } from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { parsearRespuestaNominatim, geocodificarDireccion } from '../src/core/geocodingService.js';
import { linkMapa } from '../public/lib/format.js';
import { defaultFlotasService } from '../src/modules/flotas/services/flotasService.js';
import { ProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });

test('Geocodificación: parseo Nominatim, rango lat/lng y linkMapa con coordenadas y fallback', async () => {
  assert.deepEqual(
    parsearRespuestaNominatim([{ lat: '-34.603722', lon: '-58.381592', display_name: 'Buenos Aires' }]),
    { lat: -34.603722, lng: -58.381592, display_name: 'Buenos Aires' },
  );
  assert.equal(parsearRespuestaNominatim([{ lat: '999', lon: '0' }]), null);
  assert.equal(parsearRespuestaNominatim([]), null);

  let urlVista = '';
  let uaVista = '';
  const res = await geocodificarDireccion('Av. Siempre Viva 742, Springfield', {
    fetchFn: async (url, opts) => {
      urlVista = String(url);
      uaVista = opts.headers['User-Agent'];
      return { ok: true, json: async () => [{ lat: '-34.5', lon: '-58.5', display_name: 'X' }] };
    },
  });
  assert.ok(urlVista.includes('nominatim.openstreetmap.org/search?'));
  assert.ok(urlVista.includes('Av.%20Siempre%20Viva'));
  assert.equal(uaVista, 'VagnoraERP/1.0 (geocodificacion manual)');
  assert.equal(res.lat, -34.5);

  const conCoords = linkMapa({ lat: -34.6, lng: -58.4, direccion: 'Calle 1' });
  assert.equal(conCoords.googleMapsUrl, 'https://www.google.com/maps/search/?api=1&query=-34.6%2C-58.4');
  assert.equal(conCoords.wazeUrl, 'https://waze.com/ul?ll=-34.6%2C-58.4&navigate=yes');
  const fallback = linkMapa({ direccion: 'Calle 1 123', localidad: 'Springfield' });
  assert.ok(fallback.googleMapsUrl.includes('Calle%201%20123'));
  assert.deepEqual(linkMapa({}), { googleMapsUrl: null, wazeUrl: null });

  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_geo', nombre: 'Admin Geo', password: 'Password123!' });
    assert.throws(
      () => contactoSvc.createContacto({ nombre: 'Geo Mal', lat: 999 }),
      /fuera de rango/,
    );
    const cid = contactoSvc.createContacto({
      nombre: 'Cliente Geo SA', es_cliente: 1,
      direccion: 'Av. Siempre Viva 742', localidad: 'Springfield', provincia: 'Buenos Aires',
    });
    const svcGeo = new ContactoService({
      geocodeFn: async (texto) => {
        assert.ok(texto.includes('Av. Siempre Viva 742'));
        return { lat: -34.603722, lng: -58.381592, display_name: 'Springfield' };
      },
    });
    const geo = await svcGeo.geocodificarContacto(cid);
    assert.equal(geo.lat, -34.603722);
    const guardado = new BaseRepository({ model: MODELS.contactos }).findById(cid);
    assert.equal(Number(guardado.lat), -34.603722);
    assert.equal(Number(guardado.lng), -58.381592);
    void admin;
  });
});

test('Flotas: patente única, vencimientos en calendario, parada desde remito con snapshot y estados', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_flotas', nombre: 'Admin Flotas', password: 'Password123!' });
    const choferId = contactoSvc.createContacto({ nombre: 'Chofer Uno', es_taller: true });
    const clienteId = contactoSvc.createContacto({
      nombre: 'Cliente Destino SA', es_cliente: 1,
      direccion: 'Ruta 8 km 5', localidad: 'Pilar', provincia: 'Buenos Aires',
      lat: -34.45, lng: -58.95,
    });

    const vehiculo = defaultFlotasService.createVehiculo({
      patente: 'AA 123 BB', descripcion: 'Utilitario', transportista_contacto_id: choferId,
      vencimiento_vtv: '2026-12-20', vencimiento_seguro: '2027-01-15',
    }, admin.user);
    assert.throws(
      () => defaultFlotasService.createVehiculo({ patente: 'AA 123 BB' }, admin.user),
      /Ya existe un vehículo/,
    );

    const cal = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-12-01', hasta: '2026-12-31' });
    const itemFlota = cal.find((e) => e.origen === 'flota' && e.id === vehiculo.id);
    assert.ok(itemFlota, `origenes: ${[...new Set(cal.map((e) => e.origen))].join(',')}`);
    assert.equal(itemFlota.fecha, '2026-12-20');

    // Remito borrador al cliente geocodificado.
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Producto Flota', codigo: 'FLT-01', tipo: 'almacenable', se_vende: true, se_compra: true,
      costo: 100, precio: 500, udm: 'unidades',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const opId = opStockSvc.createOperacionStock({
      tipo: 'recepcion', estado: 'Borrador', fecha: '2026-12-05', contacto_id: clienteId,
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', costo_unitario: 100 }],
    });

    const hoja = defaultFlotasService.createHoja({
      fecha: '2026-12-21', vehiculo_id: vehiculo.id, chofer_contacto_id: choferId,
    }, admin.user);
    assert.equal(hoja.estado, 'Borrador');
    assert.ok(hoja.numero.startsWith('HR-'));

    const parada = defaultFlotasService.agregarParadaDesdeRemito(hoja.id, { operacion_stock_id: opId }, admin.user);
    assert.equal(parada.estado_parada, 'Pendiente');
    assert.ok(String(parada.direccion).includes('Ruta 8 km 5'), 'snapshot de dirección del contacto');
    assert.equal(Number(parada.lat), -34.45);
    assert.equal(Number(parada.lng), -58.95);

    const opRepo = new BaseRepository({ model: MODELS.operaciones_stock });
    const opPost = opRepo.findById(opId);
    assert.equal(Number(opPost.hoja_ruta_id), Number(hoja.id));
    assert.equal(Number(opPost.vehiculo_id), Number(vehiculo.id));
    assert.equal(opPost.patente, 'AA 123 BB', 'patente autocompletada desde el vehículo');

    const paradaEntregada = defaultFlotasService.cambiarEstadoParada(parada.id, 'Entregada', admin.user);
    assert.equal(paradaEntregada.estado_parada, 'Entregada');

    defaultFlotasService.cambiarEstadoHoja(hoja.id, 'Confirmada', admin.user);
    const completada = defaultFlotasService.cambiarEstadoHoja(hoja.id, 'Completada', admin.user);
    assert.equal(completada.estado, 'Completada');
    assert.throws(() => defaultFlotasService.cambiarEstadoHoja(hoja.id, 'Confirmada', admin.user), /Transición inválida/);
  });
});
