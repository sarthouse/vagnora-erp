import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { TareaService } from '../src/modules/proyectos/services/tareaService.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';

test('Dashboard: mis_tareas trae vencidas, de hoy y proximas del usuario en sesion', async () => {
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_dash', nombre: 'Admin Dash', password: 'Password123!' });
    const otroId = new BaseRepository({ model: MODELS.usuarios }).create({
      username: 'otro_dash',
      nombre: 'Otro Dash',
      password_hash: authSvc.hashPassword('Password123!'),
      activo: 1,
    });
    const otro = { id: otroId };
    const tareas = new TareaService();
    const hoy = new Date().toISOString().slice(0, 10);
    const ayer = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const en3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const en30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

    tareas.createTarea({ titulo: 'Vencida mia', responsable_id: admin.user.id, fecha_vencimiento: ayer });
    tareas.createTarea({ titulo: 'De hoy mia', responsable_id: admin.user.id, fecha_vencimiento: hoy });
    tareas.createTarea({ titulo: 'Proxima mia', responsable_id: admin.user.id, fecha_vencimiento: en3 });
    tareas.createTarea({ titulo: 'Lejana mia', responsable_id: admin.user.id, fecha_vencimiento: en30 });
    tareas.createTarea({ titulo: 'Completada mia', responsable_id: admin.user.id, fecha_vencimiento: ayer, estado: 'Completada' });
    tareas.createTarea({ titulo: 'De otro usuario', responsable_id: otro.id, fecha_vencimiento: ayer });

    const d = tesSvc.getDashboardSummary({ usuario_id: admin.user.id });
    assert.deepEqual(d.mis_tareas_counts, { vencidas: 1, hoy: 1, proximas: 1 });
    assert.equal(d.mis_tareas.length, 4);
    assert.equal(d.mis_tareas[0].titulo, 'Vencida mia');
    assert.equal(d.mis_tareas[0].vencida, true);
    assert.equal(d.mis_tareas[3].titulo, 'Lejana mia');
    assert.ok(!d.mis_tareas.some(t => t.titulo === 'Completada mia'));
    assert.ok(!d.mis_tareas.some(t => t.titulo === 'De otro usuario'));

    const anon = tesSvc.getDashboardSummary({});
    assert.deepEqual(anon.mis_tareas, []);
  });
});

test('Campos personalizados: se puede crear y eliminar una propiedad de tareas', async () => {
  const { createCustomFieldDef, deleteCustomFieldDef, listCustomFieldDefs } = await import('../src/modules/base/services/customFieldService.js');
  await withIsolatedDb(() => {
    const defId = createCustomFieldDef({ entidad: 'tareas', nombre_tecnico: 'area', etiqueta: 'Área', tipo: 'text' });
    assert.ok(Number(defId) > 0);
    assert.ok(listCustomFieldDefs({ entidad: 'tareas' }).some(d => d.nombre_tecnico === 'area'));
    deleteCustomFieldDef(defId);
    assert.ok(!listCustomFieldDefs({ entidad: 'tareas' }).some(d => d.nombre_tecnico === 'area'));
  });
});
