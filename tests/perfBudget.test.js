import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { createRouter } from '../src/routes/http.js';
import { conContextoConsulta, consultasDeRuta, obtenerStatsDb, resetStatsDb } from '../src/db/queryStats.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';

test('Presupuesto: el router etiqueta las consultas por ruta declarada', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT)');
  db.exec("INSERT INTO items (nombre) VALUES ('a'), ('b')");
  const router = createRouter();
  router.get('/api/prueba-items/:id', () => new QueryBuilder(db, 'items').where('id', 1).all());
  resetStatsDb();
  const req = { method: 'GET', url: 'http://localhost/api/prueba-items/1', headers: {} };
  const res = {
    writableEnded: false,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    writeHead() { this.writableEnded = true; },
    end() { this.writableEnded = true; },
  };
  const handler = router.handler();
  const handled = await handler(req, res, '/api/prueba-items/1', null);
  assert.equal(handled, true);
  const stats = consultasDeRuta('GET /api/prueba-items/:id');
  assert.ok(stats.total >= 1, `se registraron consultas de la ruta (total=${stats.total})`);
  assert.ok(obtenerStatsDb().por_ruta.some((r) => r.ruta === 'GET /api/prueba-items/:id'));
  db.close();
});

test('Presupuesto: conContextoConsulta agrupa sin contexto global', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT)');
  db.exec("INSERT INTO items (nombre) VALUES ('a')");
  resetStatsDb();
  await conContextoConsulta('GET /api/manual', async () => {
    new QueryBuilder(db, 'items').all();
    new QueryBuilder(db, 'items').count();
  });
  assert.equal(consultasDeRuta('GET /api/manual').total, 2);
  assert.equal(consultasDeRuta('GET /api/manual').lentas, 0);
  db.close();
});

test('Presupuesto CI: listVentas paginado no supera el presupuesto de consultas', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Presupuesto SA', cuit: '30-71111111-1', es_cliente: 1 });
    for (let i = 1; i <= 3; i += 1) {
      ventaSvc.createVenta({
        contacto_id: cliId,
        caracter: 'interno',
        tipo_comprobante: 'FX',
        numero: `FX 0001-000002${String(i).padStart(2, '0')}`,
        estado: 'Confirmada',
        lineas: [{ descripcion: 'X', cantidad: 1, precio_unitario: 100, alicuota_iva: 0 }],
      });
    }
    resetStatsDb();
    const antes = obtenerStatsDb().total;
    const pag = ventaSvc.listVentas({ pagination: { page: 1, pageSize: 2, search: '', sortBy: null, sortDir: 'DESC' } });
    const despues = obtenerStatsDb().total;
    assert.equal(pag.items.length, 2);
    const usadas = despues - antes;
    assert.ok(usadas > 0, 'la medición registró consultas');
    assert.ok(usadas <= 30, `listVentas paginado usó ${usadas} consultas (presupuesto: 30)`);
  });
});
