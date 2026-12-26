import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { ReportesBiService } from '../src/modules/base/services/reportesBiService.js';

const admin = { id: 1, es_admin: true, permisos: [] };

function sembrar() {
  const cliId = contactoSvc.createContacto({ nombre: 'Cliente BI SA', cuit: '30-71111111-1', es_cliente: 1 });
  const mk = (numero, estado, total) => ventaSvc.createVenta({
    contacto_id: cliId,
    caracter: 'interno',
    tipo_comprobante: 'FX',
    numero,
    estado,
    fecha: '2026-12-10',
    lineas: [{ descripcion: 'X', cantidad: 1, precio_unitario: total, alicuota_iva: 0 }],
  });
  mk('FX 0001-00000301', 'Confirmada', 1000);
  mk('FX 0001-00000302', 'Confirmada', 500);
  mk('FX 0001-00000303', 'Borrador', 200);
  return cliId;
}

test('BI: ejecuta columnas con filtro y rechaza campos/fuentes fuera de la allowlist', async () => {
  await withIsolatedDb(async () => {
    sembrar();
    const svc = new ReportesBiService();

    const res = svc.ejecutar({
      fuente: 'ventas',
      columnas: ['numero', 'total', 'estado'],
      filtros: [{ campo: 'estado', op: '=', valor: 'Confirmada' }],
      limite: 100,
    }, admin);
    assert.equal(res.total, 2);
    assert.deepEqual(res.columnas.map((c) => c.campo), ['numero', 'total', 'estado']);

    assert.throws(
      () => svc.ejecutar({ fuente: 'ventas', columnas: ['snapshot_json'] }, admin),
      /no permitido/,
    );
    assert.throws(
      () => svc.ejecutar({ fuente: 'tabla_secreta', columnas: ['total'] }, admin),
      /no soportada/,
    );
    assert.throws(
      () => svc.ejecutar({ fuente: 'ventas', agregados: [{ campo: 'numero', fn: 'sum' }] }, admin),
      /numérico/,
    );
    assert.throws(
      () => svc.ejecutar({ fuente: 'ventas', columnas: ['total'], filtros: [{ campo: 'total', op: '= 1 OR 1=1 --', valor: 1 }] }, admin),
      /Operador no soportado/,
    );
  });
});

test('BI: agrupar por estado con agregado suma cuadra contra las filas', async () => {
  await withIsolatedDb(async () => {
    sembrar();
    const svc = new ReportesBiService();
    const res = svc.ejecutar({
      fuente: 'ventas',
      agrupar: 'estado',
      agregados: [{ campo: 'total', fn: 'sum' }],
      limite: 100,
    }, admin);
    const porEstado = new Map(res.filas.map((f) => [f.estado, f]));
    assert.equal(porEstado.get('Confirmada').agg_sum_total, 1500);
    assert.equal(porEstado.get('Borrador').agg_sum_total, 200);
  });
});

test('BI: permiso por fuente y CRUD de definiciones guardadas', async () => {
  await withIsolatedDb(async () => {
    sembrar();
    const svc = new ReportesBiService();
    const soloVentas = { id: 2, permisos: ['ventas.ver'] };

    const fuentes = svc.listarFuentes(soloVentas);
    assert.deepEqual(fuentes.map((f) => f.clave), ['ventas']);
    assert.throws(
      () => svc.ejecutar({ fuente: 'compras', columnas: ['total'] }, soloVentas),
      /permiso/,
    );

    const guardada = svc.guardarDefinicion({
      nombre: 'Ventas confirmadas',
      fuente: 'ventas',
      definicion: { fuente: 'ventas', columnas: ['numero', 'total'], filtros: [{ campo: 'estado', op: '=', valor: 'Confirmada' }] },
    }, admin);
    assert.ok(guardada.id > 0);
    assert.ok(svc.listarDefiniciones(admin).some((d) => d.id === guardada.id));

    const ejecutada = svc.ejecutarDefinicion(guardada.id, admin);
    assert.equal(ejecutada.total, 2);

    assert.equal(svc.eliminarDefinicion(guardada.id, admin), true);
    assert.ok(!svc.listarDefiniciones(admin).some((d) => d.id === guardada.id), 'la definición borrada no se lista');
  });
});

test('Tableros: compone widgets sobre reportes, KPI de un agregado y borrado suave', async () => {
  await withIsolatedDb(async () => {
    sembrar();
    const svc = new ReportesBiService();
    const lista = svc.guardarDefinicion({
      nombre: 'Confirmadas',
      fuente: 'ventas',
      definicion: { fuente: 'ventas', columnas: ['numero', 'total'], filtros: [{ campo: 'estado', op: '=', valor: 'Confirmada' }] },
    }, admin);
    const kpi = svc.guardarDefinicion({
      nombre: 'Total confirmado',
      fuente: 'ventas',
      definicion: { fuente: 'ventas', agrupar: 'estado', agregados: [{ campo: 'total', fn: 'sum' }], filtros: [{ campo: 'estado', op: '=', valor: 'Confirmada' }] },
    }, admin);

    assert.throws(
      () => svc.guardarTablero({ nombre: 'Roto', widgets: [{ reporte_id: 99999, tipo: 'tabla' }] }, admin),
      /no existe/,
    );

    const tablero = svc.guardarTablero({
      nombre: 'Panel del dueño',
      widgets: [
        { reporte_id: lista.id, tipo: 'tabla', ancho: 12 },
        { reporte_id: kpi.id, tipo: 'kpi', ancho: 4, titulo: 'Ventas confirmadas' },
      ],
    }, admin);
    assert.ok(tablero.id > 0);

    const ejec = svc.ejecutarTablero(tablero.id, admin);
    assert.equal(ejec.tablero.nombre, 'Panel del dueño');
    assert.equal(ejec.widgets.length, 2);
    assert.equal(ejec.widgets[0].filas.length, 2);
    assert.equal(ejec.widgets[1].valor, 1500);

    const actualizado = svc.agregarWidgetTablero(tablero.id, { reporte_id: lista.id, tipo: 'grafico', ancho: 6 }, admin);
    assert.equal(JSON.parse(actualizado.definicion_json).widgets.length, 3);

    assert.equal(svc.eliminarTablero(tablero.id, admin), true);
    assert.ok(!svc.listarTableros(admin).some((t) => t.id === tablero.id), 'el tablero borrado no se lista');
    assert.equal(svc.ejecutarTablero(tablero.id, admin), null);
  });
});

test('Tableros: preset Panel del dueño es idempotente y sus KPIs cuadran', async () => {
  await withIsolatedDb(async () => {
    sembrar();
    const svc = new ReportesBiService();
    const panel = svc.asegurarPanelDueno(admin);
    assert.equal(panel.nombre, 'Panel del dueño');
    const widgets = JSON.parse(panel.definicion_json).widgets;
    assert.equal(widgets.length, 7);

    const ejec = svc.ejecutarTablero(panel.id, admin);
    const kpis = ejec.widgets.filter((w) => w.tipo === 'kpi');
    assert.equal(kpis.length, 3);
    const ventasMes = kpis.find((w) => w.titulo === 'Ventas del mes');
    assert.equal(ventasMes.valor, 1500);
    const cantidad = kpis.find((w) => w.titulo === 'Cantidad de ventas');
    assert.equal(cantidad.valor, 2);
    const ticket = kpis.find((w) => w.titulo === 'Ticket promedio');
    assert.equal(ticket.valor, 750);

    const otraVez = svc.asegurarPanelDueno(admin);
    assert.equal(otraVez.id, panel.id, 'la segunda creación devuelve el mismo tablero');
    assert.equal(JSON.parse(otraVez.definicion_json).widgets.length, 7, 'sin widgets duplicados');
  });
});
