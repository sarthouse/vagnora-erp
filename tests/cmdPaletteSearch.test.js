import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import {
  TIPOS_BUSQUEDA_PALETA,
  tiposPermitidos,
  mapearGrupoResultados,
  extraerItems,
  ordenarItemsPaleta,
} from '../public/lib/cmdPaletteSearch.js';
import { listEmpleados } from '../src/modules/rrhh/services/nominaService.js';

const defDe = (tipo) => TIPOS_BUSQUEDA_PALETA.find((t) => t.tipo === tipo);

test('Paleta §13: tiposPermitidos filtra por permiso de lectura', () => {
  const permitidos = tiposPermitidos((p) => ['contactos.ver', 'ventas.ver'].includes(p)).map((t) => t.tipo);
  assert.deepEqual(permitidos, ['contactos', 'ventas']);
  assert.equal(tiposPermitidos(undefined).length, 6, 'sin helper de permisos se consultan todos y se degrada');
  assert.equal(tiposPermitidos(() => { throw new Error('sin sesión'); }).length, 0);
});

test('Paleta §13: mapeo de resultados por tipo (rotulo, subtitulo y destino)', () => {
  const fmt = (n) => `$ ${n}`;
  const contacto = mapearGrupoResultados(defDe('contactos'), { items: [{ id: 3, nombre: 'Ana Paz', cuit: '20-1', email: 'a@b.c' }] }, { fmtTotal: fmt })[0];
  assert.equal(contacto.label, 'Ana Paz');
  assert.equal(contacto.subtitle, '20-1 · a@b.c');
  assert.equal(contacto.href, '/contactos/3');
  assert.equal(contacto.group, 'Contactos');

  const venta = mapearGrupoResultados(defDe('ventas'), { items: [{ id: 9, numero: 'FA 0001-00000009', estado: 'Confirmada', total: 1500 }] }, { fmtTotal: fmt })[0];
  assert.equal(venta.label, 'FA 0001-00000009');
  assert.equal(venta.subtitle, 'Confirmada · $ 1500');
  assert.equal(venta.href, '/ventas/9');

  const empleado = mapearGrupoResultados(defDe('empleados'), [{ id: 5, apellido: 'Paz', nombre: 'Ana', legajo: 'LEG-001', cuil: '27-1' }], { fmtTotal: fmt })[0];
  assert.equal(empleado.label, 'Paz, Ana');
  assert.equal(empleado.subtitle, 'Legajo LEG-001 · 27-1');
  assert.equal(empleado.href, '/rrhh/empleados/5');

  assert.deepEqual(extraerItems(null), []);
  assert.deepEqual(extraerItems({ data: [1] }), [1]);
});

test('Paleta §13: producto exacto por SKU/codigo de barras va primero', () => {
  const items = mapearGrupoResultados(defDe('productos'), [
    { id: 1, nombre: 'Bota', sku: 'OTRO', plantilla_id: 10 },
    { id: 2, nombre: 'Bota Cuero', sku: 'BOTA-40', plantilla_id: 11 },
  ], { q: 'BOTA-40' });
  assert.equal(items.length, 2);
  assert.equal(items[1].exact, true);
  assert.equal(items[1].href, '/plantillas/11');

  const ordenados = ordenarItemsPaleta(items);
  assert.equal(ordenados[0].label.includes('Bota Cuero'), true, 'el exacto queda primero para Enter');
});

test('Empleados: listEmpleados filtra por texto (apellido, nombre, legajo, CUIL)', async () => {
  await withIsolatedDb(async () => {
    const repo = new BaseRepository({ model: MODELS.empleados });
    repo.create({ nombre: 'Ana', apellido: 'Paz', legajo: 'LEG-001', cuil: '27123456789', activo: 1 });
    repo.create({ nombre: 'Luis', apellido: 'Suarez', legajo: 'LEG-002', cuil: '20222222229', activo: 1 });

    const porApellido = listEmpleados({ search: 'paz' });
    assert.equal(porApellido.length, 1);
    assert.equal(porApellido[0].apellido, 'Paz');

    const porLegajo = listEmpleados({ search: 'LEG-002' });
    assert.equal(porLegajo.length, 1);
    assert.equal(porLegajo[0].nombre, 'Luis');

    assert.equal(listEmpleados({ search: 'inexistente' }).length, 0);
    assert.equal(listEmpleados({}).length, 2, 'sin texto devuelve la lista completa');
  });
});
