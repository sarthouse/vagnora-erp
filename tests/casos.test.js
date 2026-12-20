import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { createVenta } from '../src/modules/ventas/services/ventaService.js';
import { defaultCasoService } from '../src/modules/casos/services/casoService.js';
import { ProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';
import { getMargenConsolidado } from '../src/modules/tesoreria/services/margenConsolidadoService.js';
import { domainBus } from '../src/core/eventBus.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicRepo = new BaseRepository({ model: MODELS.ubicaciones });
const serialRepo = new BaseRepository({ model: MODELS.stock_seriales });
const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const cambioRepo = new BaseRepository({ model: MODELS.entidad_cambios });

function crearProducto(nombre, { costo = 100, precio = 200, requiere_serial = 0 } = {}) {
  const pltRes = prodSvc.createPlantilla({
    nombre, codigo: nombre.slice(0, 8).toUpperCase().replace(/\s+/g, '-'),
    tipo: 'almacenable', se_vende: true, se_compra: true, costo, precio, udm: 'unidades', requiere_serial,
  });
  const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
  return productoRepo.query().where('plantilla_id', pltId).get();
}

test('Casos: correlativo, transiciones con evento caso.cerrado, historial, aislamiento y calendario', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_casos', nombre: 'Admin Casos', password: 'Password123!' });
    const clienteId = contactoSvc.createContacto({ nombre: 'Cliente Casos SA', es_cliente: 1 });

    const eventos = [];
    const escucha = (p) => eventos.push(p);
    domainBus.on('caso.cerrado', escucha);
    try {
      const caso = defaultCasoService.createCaso({
        tipo: 'rma', titulo: 'Equipo no enciende', contacto_id: clienteId, prioridad: 'alta', fecha_compromiso: '2026-12-20',
      }, admin.user);
      assert.equal(caso.numero, 'CAS-000001');
      assert.equal(caso.estado, 'Abierto');
      const segundo = defaultCasoService.createCaso({ tipo: 'soporte', titulo: 'Consulta general' }, admin.user);
      assert.equal(segundo.numero, 'CAS-000002');

      assert.throws(() => defaultCasoService.cambiarEstado(caso.id, 'Inexistente', {}, admin.user), /inválido/);
      defaultCasoService.cambiarEstado(caso.id, 'En reparación', {}, admin.user);
      const cerrado = defaultCasoService.cambiarEstado(caso.id, 'Resuelto', { resolucion: 'Se reemplazó la plaqueta' }, admin.user);
      assert.equal(cerrado.estado, 'Resuelto');
      assert.ok(cerrado.cerrado_en, 'al resolver se setea cerrado_en');
      assert.equal(eventos.length, 1, 'evento caso.cerrado emitido una vez');
      assert.equal(eventos[0].caso_id, caso.id);
      assert.equal(eventos[0].numero, 'CAS-000001');

      // Historial automático en entidad_cambios (whitelist incluye casos).
      const cambios = cambioRepo.query().where('tipo_entidad', 'casos').where('entidad_id', caso.id).orderBy('id', 'ASC').all();
      assert.ok(cambios.some((c) => c.accion === 'creacion'));
      assert.ok(cambios.some((c) => c.accion === 'estado' && c.valor_nuevo === 'En reparación'));

      // Aislamiento multi-empresa.
      const otraId = empresaRepo.create({ razon_social: 'Otra Casos SA' });
      const enOtra = await runWithEmpresa(otraId, async () => defaultCasoService.listCasos());
      assert.equal(enOtra.length, 0);
      assert.equal(defaultCasoService.getCaso(caso.id)?.estado, 'Resuelto');

      // Calendario: un caso abierto con fecha_compromiso en rango aparece.
      const abierto = defaultCasoService.createCaso({
        tipo: 'mantenimiento', titulo: 'Service anual', fecha_compromiso: '2026-12-22',
      }, admin.user);
      const cal = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-12-01', hasta: '2026-12-31' });
      const itemCaso = cal.find((e) => e.origen === 'caso' && e.id === abierto.id);
      assert.ok(itemCaso, 'el caso aparece en el calendario unificado');
      assert.equal(itemCaso.fecha, '2026-12-22');
    } finally {
      domainBus.off?.('caso.cerrado', escucha);
    }
  });
});

test('Series: garantia_hasta persiste al recepcionar y se lee en BD', async () => {
  await withIsolatedDb(async () => {
    const prod = crearProducto('Producto Serie Garantia', { requiere_serial: 1 });
    const depCentral = ubicRepo.query().where('codigo', 'DEP-CENTRAL').get();
    opStockSvc.createOperacionStock({
      tipo: 'recepcion', estado: 'Confirmado', fecha: '2026-12-01',
      ubicacion_destino_id: depCentral.id,
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', costo_unitario: 100, seriales: ['SN-GAR-1'], garantia_hasta: '2027-12-31' }],
    });
    const fila = serialRepo.query().where('producto_id', prod.id).where('codigo', 'SN-GAR-1').get();
    assert.ok(fila);
    assert.equal(String(fila.garantia_hasta).slice(0, 10), '2027-12-31');
  });
});

test('Margen consolidado: ingresos menos CMV menos cargos de canal, exacto por producto y canal', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_margen', nombre: 'Admin Margen', password: 'Password123!' });
    const clienteId = contactoSvc.createContacto({ nombre: 'Cliente Margen SA', es_cliente: 1 });
    const prod = crearProducto('Producto Margen', { costo: 400, precio: 1000 });
    productoRepo.update(prod.id, { costo: 400 });

    new BaseRepository({ model: MODELS.canal_costos_config }).create({
      canal: 'mercadolibre', nombre: 'MeLi', comision_pct: 10, financiacion_pct: 0,
      adquisicion_pct: 0, adquisicion_fijo: 0, envio_fijo: 0, gestion_pct: 0, activo: 1,
    });

    createVenta({
      contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Confirmada',
      external_source: 'mercadolibre',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    }, admin.user);
    // Una venta en borrador no suma.
    createVenta({
      contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Borrador',
      external_source: 'mercadolibre',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 5000, alicuota_iva: 0 }],
    }, admin.user);

    const porProducto = getMargenConsolidado({ agrupar: 'producto' });
    assert.equal(porProducto.filas.length, 1);
    assert.equal(porProducto.filas[0].ingresos, 1000);
    assert.equal(porProducto.filas[0].cmv, 400);
    assert.equal(porProducto.filas[0].cargos_canal, 100);
    assert.equal(porProducto.filas[0].margen_neto, 500);
    assert.equal(porProducto.filas[0].margen_pct, 50);
    assert.equal(porProducto.totales.margen_neto, 500);

    const porCanal = getMargenConsolidado({ agrupar: 'canal' });
    assert.equal(porCanal.filas[0].canal, 'mercadolibre');
    assert.equal(porCanal.filas[0].cargos_canal, 100);
  });
});
