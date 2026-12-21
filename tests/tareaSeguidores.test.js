import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { runWithDatabase } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { TareaService } from '../src/modules/proyectos/services/tareaService.js';
import { defaultConversacionesService } from '../src/modules/mensajes/services/conversacionesService.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';

test('tareas: el responsable sigue la tarea y seguir/dejar de seguir funciona', async () => {
  await withIsolatedDb(async (dbName) => {
    await runWithDatabase(dbName, async () => {
      const actorId = authSvc.createUsuario({ username: 'actor_tareas', nombre: 'Actor Tareas', password: 'ActorSeguro123' });
      const respId = authSvc.createUsuario({ username: 'resp_tareas', nombre: 'Responsable Tareas', password: 'RespSeguro123' });
      const svc = new TareaService();
      const actor = { id: actorId, nombre: 'Actor Tareas', username: 'actor_tareas' };

      const tareaId = svc.createTarea({ titulo: 'Preparar informe', responsable_id: respId }, actor);
      assert.ok(tareaId > 0);
      let detalle = svc.getTareaById(tareaId);
      assert.equal(detalle.seguidores.length, 1);
      assert.equal(detalle.seguidores[0].usuario_id, respId);

      const seguido = svc.seguirTarea(tareaId, actorId);
      assert.equal(seguido.sigo, true);
      assert.equal(seguido.seguidores.length, 2);
      const dejado = svc.dejarDeSeguirTarea(tareaId, actorId);
      assert.equal(dejado.sigo, false);
      assert.equal(dejado.seguidores.length, 1);
    });
  }, 'tarea-seg');
});

test('tareas: asignar y completar generan notificacion de campana para el responsable', async () => {
  await withIsolatedDb(async (dbName) => {
    await runWithDatabase(dbName, async () => {
      registerDomainSubscribers();
      const actorId = authSvc.createUsuario({ username: 'actor_notif', nombre: 'Actor Notif', password: 'ActorSeguro123' });
      const respId = authSvc.createUsuario({ username: 'resp_notif', nombre: 'Resp Notif', password: 'RespSeguro123' });
      const svc = new TareaService();
      const actor = { id: actorId, nombre: 'Actor Notif', username: 'actor_notif' };
      const notifRepo = new BaseRepository({ model: MODELS.mensajes_notificaciones });

      const tareaId = svc.createTarea({ titulo: 'Enviar remito', responsable_id: respId }, actor);
      let notifs = notifRepo.query().where('usuario_id', respId).where('tipo', 'tarea').all();
      assert.equal(notifs.length, 1);
      assert.equal(Number(notifs[0].entidad_id), tareaId);
      assert.equal(notifs[0].entidad_tipo, 'tareas');

      svc.updateTarea(tareaId, { estado: 'Completada' }, actor);
      notifs = notifRepo.query().where('usuario_id', respId).where('tipo', 'tarea').all();
      assert.equal(notifs.length, 2);
      assert.ok(notifs.some((n) => /completó/.test(n.cuerpo || '')));

      // Comentario en la ficha: avisa a responsable y seguidores
      defaultConversacionesService.enviarMensajeEntidad(
        { id: actorId, nombre: 'Actor Notif', username: 'actor_notif' },
        'tareas', tareaId, { cuerpo: 'Ya salió el camión' },
      );
      notifs = notifRepo.query().where('usuario_id', respId).where('tipo', 'tarea').all();
      assert.equal(notifs.length, 3);
      assert.ok(notifs.some((n) => /comentó/.test(n.cuerpo || '')));
    });
  }, 'tarea-notif');
});
