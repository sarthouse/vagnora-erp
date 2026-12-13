import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';

const usuarioRepo = new BaseRepository({ model: MODELS.usuarios });
const sesionRepo = new BaseRepository({ model: MODELS.sesiones });

test('Usuarios: el username no se cambia, la contrasena corta se rechaza y al cambiarla se cierran las sesiones', async () => {
  await withIsolatedDb(() => {
    authSvc.setupInitialAdmin({ username: 'admin_usr', nombre: 'Admin Usr', password: 'Password123!' });
    assert.throws(
      () => authSvc.createUsuario({ username: 'corto', nombre: 'Corto', password: 'abc123' }),
      /al menos 8 caracteres/,
    );

    const uid = authSvc.createUsuario({
      username: 'jperez',
      nombre: 'Juan Pérez',
      email: 'jperez@ejemplo.com',
      password: 'Inicial123',
    });
    assert.ok(Number(uid) > 0);

    const login1 = authSvc.login({ username: 'jperez', password: 'Inicial123' });
    assert.ok(login1.token);
    assert.equal(sesionRepo.query().where('usuario_id', uid).count(), 1);

    // El username es inmutable aunque venga en el payload.
    authSvc.updateUsuario(uid, { username: 'otro_nombre', nombre: 'Juan Pérez' });
    assert.equal(usuarioRepo.findById(uid).username, 'jperez');

    // Contraseña corta tipeada por el admin: error visible, no se ignora en silencio.
    assert.throws(() => authSvc.updateUsuario(uid, { password: 'abc' }), /al menos 8 caracteres/);

    // Cambio válido: cierra sesiones y la clave vieja deja de servir.
    authSvc.updateUsuario(uid, { password: 'NuevaClave123' });
    assert.equal(sesionRepo.query().where('usuario_id', uid).count(), 0);
    assert.throws(() => authSvc.login({ username: 'jperez', password: 'Inicial123' }));
    const login2 = authSvc.login({ username: 'jperez', password: 'NuevaClave123' });
    assert.ok(login2.token);
  });
});

test('Recupero: el flujo de token sigue vigente tras subir el criterio de contrasena', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_rec', nombre: 'Admin Rec', password: 'Password123!' });
    const uid = authSvc.createUsuario({
      username: 'mlopez',
      nombre: 'María López',
      email: 'mlopez@ejemplo.com',
      password: 'Inicial123',
    });
    authSvc.login({ username: 'mlopez', password: 'Inicial123' });
    assert.equal(sesionRepo.query().where('usuario_id', uid).count(), 1);

    const resetRepo = new BaseRepository({ model: MODELS.password_resets });
    const res = await authSvc.requestPasswordReset({ identifier: 'mlopez', baseUrl: 'http://localhost:3000' });
    assert.equal(res.ok, true);
    const tk = resetRepo.query().where('usuario_id', uid).get();
    assert.ok(tk?.token, 'se genera el token de recupero');

    assert.throws(() => authSvc.resetPasswordWithToken({ token: tk.token, password: 'abc' }), /al menos 8/);
    authSvc.resetPasswordWithToken({ token: tk.token, password: 'Recuperada123' });
    assert.equal(sesionRepo.query().where('usuario_id', uid).count(), 0, 'el recupero tambien cierra sesiones');
    assert.throws(() => authSvc.resetPasswordWithToken({ token: tk.token, password: 'OtraClave123' }), /utilizado/);
    assert.ok(authSvc.login({ username: 'mlopez', password: 'Recuperada123' }).token);
  });
});

test('Registro: crea el contacto-persona y lo reutiliza por email en altas posteriores', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_cto', nombre: 'Admin Cto', email: 'admin@ejemplo.com', password: 'Password123!' });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const usuarioRepo2 = new BaseRepository({ model: MODELS.usuarios });

    const adminRow = usuarioRepo2.query().where('username', 'admin_cto').get();
    assert.ok(adminRow.contacto_id > 0, 'el setup inicial tambien crea su contacto');

    const reg = authSvc.register({ username: 'nuevo_reg', nombre: 'Nuevo Registro', email: 'nuevo@ejemplo.com', password: 'ClaveSegura123' });
    assert.equal(reg.pendingApproval, true);
    assert.ok(reg.user.contacto_id > 0, 'el registro publico crea y vincula el contacto');
    const contacto = contactoRepo.findById(reg.user.contacto_id);
    assert.equal(contacto.nombre, 'Nuevo Registro');
    assert.equal(contacto.email, 'nuevo@ejemplo.com');

    const uid2 = authSvc.createUsuario({
      username: 'nuevo_admin',
      nombre: 'Nuevo Registro',
      email: 'NUEVO@ejemplo.com',
      password: 'OtraClave123',
      crear_contacto: true,
    });
    const user2 = usuarioRepo2.findById(uid2);
    assert.equal(Number(user2.contacto_id), Number(reg.user.contacto_id), 'mismo email reutiliza el mismo contacto');
    const porEmail = contactoRepo.query().all().filter(c => String(c.email || '').toLowerCase() === 'nuevo@ejemplo.com');
    assert.equal(porEmail.length, 1);
  });
});
