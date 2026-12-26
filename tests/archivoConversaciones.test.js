import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { defaultConversacionesService as svc } from '../src/modules/mensajes/services/conversacionesService.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('archivar: un DM archivado sale de la lista y vuelve con un mensaje nuevo', async () => {
  await withIsolatedDb(async () => {
    const id1 = authSvc.createUsuario({ username: 'archi_uno', nombre: 'Archi Uno', password: 'ArchiSeguro123' });
    const id2 = authSvc.createUsuario({ username: 'archi_dos', nombre: 'Archi Dos', password: 'ArchiSeguro123' });
    const u1 = { id: id1, nombre: 'Archi Uno', username: 'archi_uno' };
    const u2 = { id: id2, nombre: 'Archi Dos', username: 'archi_dos' };

    svc.enviarMensaje(u1, { destinatario_usuario_id: id2, cuerpo: 'Hola, ¿cómo andás?' });
    let conv = svc.listarConversaciones(u2);
    assert.ok(conv.directos.some((d) => Number(d.usuario_id) === id1), 'el DM aparece antes de archivar');

    svc.archivarConversacion(u2, { tipo: 'dm', id: id1 });
    conv = svc.listarConversaciones(u2);
    assert.ok(!conv.directos.some((d) => Number(d.usuario_id) === id1), 'el DM archivado sale de la lista');
    assert.ok((conv.archivadas || []).some((a) => a.tipo === 'dm' && Number(a.id) === id1), 'el DM queda en archivadas');

    await sleep(15);
    svc.enviarMensaje(u1, { destinatario_usuario_id: id2, cuerpo: '¿Seguís ahí?' });
    conv = svc.listarConversaciones(u2);
    assert.ok(conv.directos.some((d) => Number(d.usuario_id) === id1), 'con mensaje nuevo el DM vuelve solo');
  });
});

test('archivar: un canal archivado sale de la lista del usuario sin afectarlo a otros', async () => {
  await withIsolatedDb(async () => {
    const id1 = authSvc.createUsuario({ username: 'canal_uno', nombre: 'Canal Uno', password: 'CanalSeguro123' });
    const id2 = authSvc.createUsuario({ username: 'canal_dos', nombre: 'Canal Dos', password: 'CanalSeguro123' });
    const u1 = { id: id1, nombre: 'Canal Uno', username: 'canal_uno' };
    const u2 = { id: id2, nombre: 'Canal Dos', username: 'canal_dos' };

    const canalCreado = svc.crearCanal(u1, { nombre: 'Equipo Archivo', miembro_ids: [id2] });
    const canalId = canalCreado.id ?? canalCreado;
    svc.enviarCanal(u1, canalId, { cuerpo: 'mensaje del canal' });
    let conv2 = svc.listarConversaciones(u2);
    assert.ok(conv2.canales.some((c) => Number(c.id) === canalId));

    svc.archivarConversacion(u2, { tipo: 'canal', id: canalId });
    conv2 = svc.listarConversaciones(u2);
    assert.ok(!conv2.canales.some((c) => Number(c.id) === canalId), 'el canal archivado sale de la lista');
    assert.ok((conv2.archivadas || []).some((a) => a.tipo === 'canal' && Number(a.id) === canalId));

    const conv1 = svc.listarConversaciones(u1);
    assert.ok(conv1.canales.some((c) => Number(c.id) === canalId), 'para el creador el canal sigue visible');

    svc.desarchivarConversacion(u2, { tipo: 'canal', id: canalId });
    conv2 = svc.listarConversaciones(u2);
    assert.ok(conv2.canales.some((c) => Number(c.id) === canalId), 'al desarchivar vuelve a la lista');
  });
});

test('buscarMensajes: encuentra por cuerpo entre conversaciones propias y no filtra las ajenas', async () => {
  await withIsolatedDb(async () => {
    const id1 = authSvc.createUsuario({ username: 'buscar_uno', nombre: 'Buscar Uno', password: 'ArchiSeguro123' });
    const id2 = authSvc.createUsuario({ username: 'buscar_dos', nombre: 'Buscar Dos', password: 'ArchiSeguro123' });
    const id3 = authSvc.createUsuario({ username: 'buscar_tres', nombre: 'Buscar Tres', password: 'ArchiSeguro123' });
    const u1 = { id: id1, nombre: 'Buscar Uno', username: 'buscar_uno' };
    const u2 = { id: id2, nombre: 'Buscar Dos', username: 'buscar_dos' };
    const u3 = { id: id3, nombre: 'Buscar Tres', username: 'buscar_tres' };

    svc.enviarMensaje(u1, { destinatario_usuario_id: id2, cuerpo: 'El elefante blanco llegó el martes' });
    svc.enviarMensaje(u1, { destinatario_usuario_id: id2, cuerpo: 'otra cosa sin la palabra clave' });

    const propios = svc.buscarMensajes(u2, { q: 'elefante' });
    assert.equal(propios.total, 1);
    assert.ok(propios.resultados[0].cuerpo.includes('elefante'));
    assert.ok(propios.resultados[0].contexto, 'cada resultado trae su contexto para abrir la conversación');

    const ajeno = svc.buscarMensajes(u3, { q: 'elefante' });
    assert.equal(ajeno.total, 0, 'un tercero no ve mensajes de conversaciones ajenas');

    assert.throws(() => svc.buscarMensajes(u2, { q: 'e' }), /al menos 2 caracteres/);
  });
});

test('/estado: el texto de presencia persiste por preferencias y por el endpoint de presencia', async () => {
  await withIsolatedDb(async () => {
    const id1 = authSvc.createUsuario({ username: 'estado_uno', nombre: 'Estado Uno', password: 'ArchiSeguro123' });
    const u1 = { id: id1, nombre: 'Estado Uno', username: 'estado_uno' };

    // PUT /preferencias con estado_texto (lo que manda el comando /estado).
    svc.guardarPreferencias(u1, { estado_texto: 'hola como va' });
    assert.equal(svc.listarConversaciones(u1).yo.estado_texto, 'hola como va');
    assert.equal(svc.obtenerPreferencias(u1).estado_texto, 'hola como va');

    // POST /presencia acepta texto y también el alias estado_texto.
    const porPresencia = svc.registrarPresencia(u1, { texto: 'en el taller' });
    assert.equal(porPresencia.estado_texto, 'en el taller');
    const porAlias = svc.registrarPresencia(u1, { estado_texto: 'volví' });
    assert.equal(porAlias.estado_texto, 'volví');
    assert.equal(svc.listarConversaciones(u1).yo.estado_texto, 'volví');

    // Limpiar con texto vacío.
    svc.guardarPreferencias(u1, { estado_texto: '' });
    assert.equal(svc.listarConversaciones(u1).yo.estado_texto, '');
  });
});
