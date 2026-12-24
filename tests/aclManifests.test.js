import test from 'node:test';
import assert from 'node:assert/strict';

import { registerCoreManifests } from '../src/modules/manifests.js';
import { ModuleRegistry } from '../src/core/moduleRegistry.js';
import { assertFinePermission, hasPermission } from '../src/modules/base/services/authService.js';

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
  assertPerm('/api/activos/1/baja', true, 'contabilidad.editar');

  assertPerm('/api/tareas', false, 'proyectos.ver');
  assertPerm('/api/tareas', true, 'proyectos.editar');
  assertPerm('/api/tareas/responsables', false, 'proyectos.ver');
});

test('ACL: subrutas de producción exigen produccion.*', () => {
  for (const p of ['/api/receta-etapas/1', '/api/receta-lineas/1', '/api/requerimiento-insumos/1']) {
    assertPerm(p, false, 'produccion.ver');
    assertPerm(p, true, 'produccion.editar');
  }
});

test('ACL: los PDF de impresión exigen el permiso de lectura de su módulo', () => {
  assertPerm('/api/print/venta/1/pdf', false, 'ventas.ver');
  assertPerm('/api/print/compra/1/pdf', false, 'compras.ver');
  assertPerm('/api/print/orden-compra/1/pdf', false, 'compras.ver');
  assertPerm('/api/print/remito/1/pdf', false, 'inventario.ver');
  assertPerm('/api/print/existencias/pdf', false, 'inventario.ver');
  assertPerm('/api/print/codigos-interno/pdf', false, 'inventario.ver');
  assertPerm('/api/print/presupuesto/1/pdf', false, 'produccion.ver');
  assertPerm('/api/print/orden-produccion/1/pdf', false, 'produccion.ver');
  assertPerm('/api/print/requerimiento/1/pdf', false, 'produccion.ver');
  assertPerm('/api/print/receta/1/pdf', false, 'produccion.ver');
  assertPerm('/api/print/cuenta-corriente/1/pdf', false, 'tesoreria.ver');
  assertPerm('/api/print/cobro/1/pdf', false, 'tesoreria.ver');
  assertPerm('/api/print/pago/1/pdf', false, 'tesoreria.ver');
  assertPerm('/api/print/certificado-retencion/1/pdf', false, 'tesoreria.ver');
  assertPerm('/api/print/balance/pdf', false, 'contabilidad.ver');
  assertPerm('/api/print/libro-mayor/1/pdf', false, 'contabilidad.ver');
  assertPerm('/api/print/estado-resultados/pdf', false, 'contabilidad.ver');
  assertPerm('/api/print/contrato/1/pdf', false, 'proyectos.ver');
  assertPerm('/api/print/documento/1/pdf', false, 'proyectos.ver');
  assertPerm('/api/print/liquidacion/1/pdf', false, 'rrhh.ver');
  assertPerm('/api/print/recibo/1/pdf', false, 'rrhh.ver');
});

test('ACL: sugerir percepciones y lecturas de etiquetas/spool no quedan abiertas', () => {
  const sugerir = requiredPerms('/api/fiscal/sugerir-percepciones', true);
  assert.ok(sugerir && sugerir.includes('ventas.ver'), 'sugerir-percepciones debe requerir un permiso de escritura/lectura válida');

  assertPerm('/api/etiquetas/plantillas', false, 'inventario.ver');
  assertPerm('/api/spool/impresoras', false, 'inventario.ver');
  assertPerm('/api/usuarios', false, 'sistema.usuarios');
  assertPerm('/api/usuarios', true, 'sistema.usuarios');
});

test('ACL: scopes finos separan cobrar/pagar, liquidar, cerrar, ajustar e importar', () => {
  assertPerm('/api/tesoreria/cobros', true, 'tesoreria.cobrar');
  assertPerm('/api/tesoreria/pagos', true, 'tesoreria.pagar');
  assertPerm('/api/tesoreria/cheques', true, 'tesoreria.pagar');
  assertPerm('/api/tesoreria/transferencias', true, 'tesoreria.pagar');
  assertPerm('/api/tesoreria/cuentas', true, 'tesoreria.editar');

  assert.deepEqual(requiredPerms('/api/crm/comisiones/liquidar', true), ['comisiones.liquidar']);
  assert.deepEqual(requiredPerms('/api/nomina/liquidaciones', true), ['rrhh.liquidar']);
  assert.deepEqual(requiredPerms('/api/contabilidad/cierres', true), ['contabilidad.cerrar']);
  assert.deepEqual(requiredPerms('/api/activos/amortizar', true), ['contabilidad.cerrar']);
  assert.deepEqual(requiredPerms('/api/movimientos-stock', true), ['inventario.ajustar']);

  assertPerm('/api/importar/productos', true, 'sistema.importar');
  assertPerm('/api/json/importar/productos', true, 'sistema.importar');
  assertPerm('/api/woo/config', true, 'canales.config');
  assertPerm('/api/meli/config', true, 'canales.config');
  assertPerm('/api/mercadopago/config', true, 'canales.config');
  assertPerm('/api/afip/config', true, 'fiscal.config');
});

test('Permisos finos: el editar general no alcanza para anular; el fino directo sí', () => {
  const vendedor = { permisos: ['ventas.editar'] };
  assert.equal(hasPermission(vendedor, 'ventas.editar'), true);
  assert.throws(
    () => assertFinePermission(vendedor, 'ventas.anular'),
    (e) => e.status === 403 && /ventas\.anular/.test(e.message),
  );
  assert.doesNotThrow(() => assertFinePermission({ permisos: ['ventas.editar', 'ventas.anular'] }, 'ventas.anular'));
  assert.doesNotThrow(() => assertFinePermission({ permisos: [], es_admin: true }, 'ventas.anular'));
  assert.doesNotThrow(() => assertFinePermission({ permisos: ['*'] }, 'compras.anular'));
});
