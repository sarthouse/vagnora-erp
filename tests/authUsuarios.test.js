import test from 'node:test';
import assert from 'node:assert/strict';

import crypto from 'node:crypto';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';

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
    const tkEmitido = resetRepo.query().where('usuario_id', uid).get();
    assert.ok(tkEmitido?.token, 'se genera el token de recupero');
    assert.match(tkEmitido.token, /^[0-9a-f]{64}$/, 'el token se guarda hasheado, nunca en claro');

    // El token crudo solo viaja por correo: acá se siembra su hash conocido.
    const rawToken = 'token-prueba-recupero';
    resetRepo.query().where('usuario_id', uid).delete();
    resetRepo.create({
      usuario_id: uid,
      token: crypto.createHash('sha256').update(rawToken).digest('hex'),
      expira_en: new Date(Date.now() + 30 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' '),
    });

    assert.throws(() => authSvc.resetPasswordWithToken({ token: rawToken, password: 'abc' }), /al menos 8/);
    authSvc.resetPasswordWithToken({ token: rawToken, password: 'Recuperada123' });
    assert.equal(sesionRepo.query().where('usuario_id', uid).count(), 0, 'el recupero tambien cierra sesiones');
    assert.throws(() => authSvc.resetPasswordWithToken({ token: rawToken, password: 'OtraClave123' }), /utilizado/);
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
    const grupoRepo = new BaseRepository({ model: MODELS.grupos });
    const grpReg = grupoRepo.findById(usuarioRepo2.query().where('username', 'nuevo_reg').get().grupo_id);
    assert.equal(grpReg.nombre, 'Cliente (Portal)', 'el registro público cae en el rol de portal');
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

    // Sin email ni documento y sin flag: la ficha persona se crea igual.
    const uid3 = authSvc.createUsuario({
      username: 'sin_email',
      nombre: 'Solo Nombre',
      password: 'OtraClave123',
    });
    const user3 = usuarioRepo2.findById(uid3);
    assert.ok(user3.contacto_id > 0, 'el alta sin datos de contacto tambien crea la persona');

    // Editar sin mandar contacto_id conserva el vínculo existente.
    authSvc.updateUsuario(uid3, { nombre: 'Solo Nombre Editado' });
    const user3TrasEditar = usuarioRepo2.findById(uid3);
    assert.equal(Number(user3TrasEditar.contacto_id), Number(user3.contacto_id));
  });
});

test('Contactos: el rol Empleado se deriva del legajo vinculado', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_emp', nombre: 'Admin Emp', email: 'admin@ejemplo.com', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({
      nombre: 'Ana', apellido: 'Prueba', cuil: '27-30123456-8',
      fecha_ingreso: '2026-01-15', sector: 'Administración', puesto: 'Administrativa',
    });
    const empleadoRepo = new BaseRepository({ model: MODELS.empleados });
    const emp = empleadoRepo.findById(empId);
    assert.ok(emp.contacto_id > 0, 'el legajo creó su contacto persona');

    const detalle = contactoSvc.getContactoById(Number(emp.contacto_id));
    assert.equal(Number(detalle.contacto.es_empleado), 1);
    assert.equal(Number(detalle.contacto.empleado_id), Number(empId));

    const soloEmpleados = contactoSvc.listContactos({ es_empleado: 1 });
    assert.ok(soloEmpleados.some(c => Number(c.id) === Number(emp.contacto_id) && Number(c.es_empleado) === 1));
    const todos = contactoSvc.listContactos({});
    const adminContacto = todos.find(c => String(c.email || '') === 'admin@ejemplo.com');
    assert.ok(adminContacto);
    assert.equal(Number(adminContacto.es_empleado), 0, 'sin legajo no hay rol empleado');
  });
});

test('Usuarios: deshabilitar cierra sesiones y bloquea el login; habilitar lo restaura', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_tog', nombre: 'Admin Tog', password: 'Password123!' });
    const uid = authSvc.createUsuario({
      username: 'tog_user', nombre: 'Usuario Toggle', email: 'tog@ejemplo.com', password: 'ClaveToggle123',
    });
    const usuarioRepoT = new BaseRepository({ model: MODELS.usuarios });
    const sesionRepoT = new BaseRepository({ model: MODELS.sesiones });

    authSvc.login({ username: 'tog_user', password: 'ClaveToggle123' });
    assert.equal(sesionRepoT.query().where('usuario_id', uid).count(), 1);

    // No puede deshabilitarse a sí mismo.
    assert.throws(
      () => authSvc.setUsuarioActivo(uid, false, { id: uid }),
      /propio usuario/,
    );

    assert.equal(authSvc.setUsuarioActivo(uid, false, { id: admin.user.id }), true);
    assert.equal(Number(usuarioRepoT.findById(uid).activo), 0);
    assert.equal(sesionRepoT.query().where('usuario_id', uid).count(), 0, 'deshabilitar cierra las sesiones');
    assert.throws(
      () => authSvc.login({ username: 'tog_user', password: 'ClaveToggle123' }),
      /pendiente de habilitación/,
    );

    assert.equal(authSvc.setUsuarioActivo(uid, true, { id: admin.user.id }), true);
    assert.equal(Number(usuarioRepoT.findById(uid).activo), 1);
    assert.ok(authSvc.login({ username: 'tog_user', password: 'ClaveToggle123' }).token);
  });
});

test('Grupos: existen los roles de portal Cliente, Proveedor y Empleado solo con portal.acceder', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_roles', nombre: 'Admin Roles', password: 'Password123!' });
    const grupos = authSvc.listGrupos();
    for (const nombre of ['Cliente (Portal)', 'Proveedor (Portal)', 'Empleado (Portal)']) {
      const g = grupos.find(x => x.nombre === nombre);
      assert.ok(g, `existe el grupo ${nombre}`);
      assert.equal(Number(g.es_admin), 0);
      assert.deepEqual([...(g.permisos || [])].sort(), ['portal.acceder']);
    }
  });
});

test('Generar contraseña: cumple la política, sin ambiguos y distinta cada vez', async () => {
  await withIsolatedDb(async () => {
    const p1 = authSvc.generarPasswordSegura();
    const p2 = authSvc.generarPasswordSegura();
    assert.ok(p1.length >= authSvc.PASSWORD_MIN_LENGTH);
    assert.notEqual(p1, p2);
    assert.doesNotMatch(p1, /[0O1lI]/);
    assert.match(p1, /[a-z]/);
    assert.match(p1, /[A-Z]/);
    assert.match(p1, /\d/);
    assert.match(p1, /[!@#$%&*?]/);
    assert.doesNotThrow(() => authSvc.assertPasswordPolicy(p1));
  });
});

test('CUIT/CUIL: el dígito verificador se valida y el formato se normaliza', async () => {
  await withIsolatedDb(async () => {
    const { esCuitCuilValido, formatearCuitCuil } = await import('../public/lib/ssotConstants.js');
    assert.equal(esCuitCuilValido('20-99999999-9'), true);
    assert.equal(esCuitCuilValido('20999999999'), true);
    assert.equal(esCuitCuilValido('20-99999999-8'), false);
    assert.equal(esCuitCuilValido('30-71111111-1'), true);
    assert.equal(esCuitCuilValido('30-71111111-9'), false);
    assert.equal(esCuitCuilValido('123'), false);
    assert.equal(formatearCuitCuil('30711111111'), '30-71111111-1');

    assert.throws(
      () => contactoSvc.createContacto({ nombre: 'Doc Invalido', tipo_documento: 'CUIT', cuit: '30-71111111-9' }),
      /no es válido/,
    );
    const okId = contactoSvc.createContacto({ nombre: 'Doc Valido', tipo_documento: 'CUIT', cuit: '30711111111' });
    const okRow = new BaseRepository({ model: MODELS.contactos }).findById(okId);
    assert.equal(okRow.cuit, '30-71111111-1', 'el CUIT se guarda formateado');
  });
});
