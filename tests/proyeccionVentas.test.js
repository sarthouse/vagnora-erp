import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { createPlantilla } from '../src/modules/inventario/services/productoService.js';
import { createVenta } from '../src/modules/ventas/services/ventaService.js';
import { getProyeccionVentas } from '../src/modules/inventario/services/stockProyeccionHelper.js';

test('pronostico de ventas: promedio semanal solo desde ventas confirmadas', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_pronostico', nombre: 'Admin Pronostico', password: 'Password123!' });
    const contactoId = new BaseRepository({ model: MODELS.contactos }).create({ nombre: 'Cliente Pronostico', es_cliente: 1 });
    const pltId = createPlantilla({ nombre: 'Zapato Pronostico', codigo: 'ZAP-PRON', tipo: 'almacenable', se_vende: true, se_compra: true, costo: 100, precio: 1000, udm: 'pares' });
    const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
    assert.ok(prod?.id);
    const hoy = new Date().toISOString().slice(0, 10);

    createVenta({
      contacto_id: contactoId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada', fecha: hoy,
      lineas: [{ producto_id: prod.id, cantidad: 10, precio_unitario: 1000, alicuota_iva: 0 }],
    }, admin.user);
    createVenta({
      contacto_id: contactoId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada', fecha: hoy,
      lineas: [{ producto_id: prod.id, cantidad: 14, precio_unitario: 1000, alicuota_iva: 0 }],
    }, admin.user);
    createVenta({
      contacto_id: contactoId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Borrador', fecha: hoy,
      lineas: [{ producto_id: prod.id, cantidad: 100, precio_unitario: 1000, alicuota_iva: 0 }],
    }, admin.user);

    const pron = getProyeccionVentas({ semanas: 12, proyectar: 4 });
    assert.equal(pron.filas.length, 1);
    assert.equal(pron.filas[0].nombre, 'Zapato Pronostico');
    assert.equal(pron.filas[0].cantidad_total, 24);
    assert.equal(pron.filas[0].promedio_semanal, 2);
    assert.equal(pron.filas[0].proyectar_cantidad, 8);
    assert.equal(pron.filas[0].ultima_semana, 24);
  }, 'pronostico-ventas');
});
