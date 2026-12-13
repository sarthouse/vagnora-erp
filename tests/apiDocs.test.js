import test from 'node:test';
import assert from 'node:assert/strict';

import '../src/routes/api.js';
import { defaultApiDocsService } from '../src/modules/base/services/apiDocsService.js';

test('OpenAPI: se genera desde el registro de rutas con permisos de los manifiestos', () => {
  const spec = defaultApiDocsService.buildOpenApiSpec({ baseUrl: 'http://localhost:3000' });
  const ops = Object.entries(spec.paths).flatMap(([p, byMethod]) =>
    Object.entries(byMethod).map(([m]) => ({ method: m.toUpperCase(), path: p, op: byMethod[m] })));

  assert.ok(ops.length > 300, `se esperaban cientos de operaciones, hay ${ops.length}`);

  const mailEnviar = ops.find(o => o.path === '/api/mail/enviar' && o.method === 'POST');
  assert.ok(mailEnviar, 'el endpoint de envio de correo esta documentado');
  assert.match(mailEnviar.op['x-required-permission'], /sistema\.mail/);
  assert.equal(mailEnviar.op.tags[0], 'Correo saliente');

  const empleadoGet = spec.paths['/api/nomina/empleados']?.get;
  assert.ok(empleadoGet, 'las rutas de nomina estan documentadas');
  assert.match(empleadoGet['x-required-permission'], /rrhh\.ver/);

  // El catalogo curado v1 sigue presente y gana sobre lo generado.
  assert.equal(spec.paths['/api/v1/ventas']?.get?.summary.includes('Listar ventas'), true);
});
