import test from 'node:test';
import assert from 'node:assert/strict';

import { registerCoreManifests } from '../src/modules/manifests.js';
import { ModuleRegistry } from '../src/core/moduleRegistry.js';

function requiredPerms(pathname, isWrite) {
  const rules = registerCoreManifests(new ModuleRegistry()).getAclRules();
  const exact = rules.find((r) => r.exact && r.exact.includes(pathname));
  let matched = exact || null;
  if (!matched) {
    let bestLen = -1;
    for (const rule of rules) {
      for (const prefix of rule.prefixes || []) {
        if (pathname.startsWith(prefix) && prefix.length > bestLen) {
          bestLen = prefix.length;
          matched = rule;
        }
      }
    }
  }
  if (!matched) return null;
  const req = isWrite ? matched.write : matched.read;
  if (!req) return null;
  return Array.isArray(req) ? req : [req];
}

function assertPerm(pathname, isWrite, expected) {
  const perms = requiredPerms(pathname, isWrite);
  assert.ok(perms, `Sin permiso requerido para ${pathname} (write=${isWrite})`);
  assert.ok(perms.includes(expected), `${pathname} debería requerir ${expected}, requiere: ${perms.join(', ')}`);
}

test('ACL: órdenes de compra, activos y tareas quedan cubiertos por su módulo', () => {
  assertPerm('/api/ordenes-compra', false, 'compras.ver');
  assertPerm('/api/ordenes-compra', true, 'compras.editar');
  assertPerm('/api/ordenes-compra/1', true, 'compras.editar');

  assertPerm('/api/activos', false, 'contabilidad.ver');
  assertPerm('/api/activos', true, 'contabilidad.editar');
  assertPerm('/api/activos/amortizar', true, 'contabilidad.editar');
  assertPerm('/api/activos/1/baja', true, 'contabilidad.editar');

  assertPerm('/api/tareas', false, 'proyectos.ver');
  assertPerm('/api/tareas', true, 'proyectos.editar');
  assertPerm('/api/tareas/responsables', false, 'proyectos.ver');
});

test('ACL: subrutas de producción exigen produccion.*', () => {
  for (const p of ['/api/receta-etapas/1', '/api/receta-lineas/1', '/api/pedido-insumos/1']) {
    assertPerm(p, false, 'produccion.ver');
    assertPerm(p, true, 'produccion.editar');
  }
});

test('ACL: los PDF de impresión exigen el permiso de lectura de su módulo', () => {
  assertPerm('/api/print/venta-pdf', true, 'ventas.ver');
  assertPerm('/api/print/orden-compra-pdf', true, 'compras.ver');
  assertPerm('/api/print/remito-pdf', true, 'inventario.ver');
  assertPerm('/api/print/existencias-pdf', true, 'inventario.ver');
  assertPerm('/api/print/presupuesto-pdf', true, 'produccion.ver');
  assertPerm('/api/print/orden-pdf', true, 'produccion.ver');
  assertPerm('/api/print/cuenta-corriente-pdf', true, 'tesoreria.ver');
  assertPerm('/api/print/tesoreria-pdf', true, 'tesoreria.ver');
  assertPerm('/api/print/balance-pdf', true, 'contabilidad.ver');
  assertPerm('/api/print/libro-mayor-pdf', true, 'contabilidad.ver');
  assertPerm('/api/print/estado-resultados-pdf', true, 'contabilidad.ver');
});

test('ACL: sugerir percepciones y lecturas de etiquetas/spool no quedan abiertas', () => {
  const sugerir = requiredPerms('/api/fiscal/sugerir-percepciones', true);
  assert.ok(sugerir && sugerir.includes('ventas.ver'), 'sugerir-percepciones debe requerir un permiso de escritura/lectura válida');

  assertPerm('/api/etiquetas/plantillas', false, 'inventario.ver');
  assertPerm('/api/spool/impresoras', false, 'inventario.ver');
  assertPerm('/api/usuarios', false, 'sistema.usuarios');
  assertPerm('/api/usuarios', true, 'sistema.usuarios');
});
