import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { verificarFirmaSlack, defaultSlackNotificacionesService } from '../src/modules/base/services/slackNotificacionesService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const empleadoRepo = new BaseRepository({ model: MODELS.empleados });

test('§3: CRUD vacante/postulante y conversión a empleado sin duplicar', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_reclu', nombre: 'Admin Reclu', password: 'Password123!' });
    const { defaultReclutamientoService } = await import('../src/modules/rrhh/services/reclutamientoService.js');
    const vacante = defaultReclutamientoService.createVacante({ titulo: 'Operario de planta', area: 'Producción', estado: 'Abierta', puestos_cantidad: 2 }, admin.user);
    assert.equal(vacante.estado, 'Abierta');
    const postulante = defaultReclutamientoService.createPostulante({
      vacante_id: vacante.id, nombre: 'Ana Pérez', email: 'ana@example.com', telefono: '1100000000', puntaje: 4,
    }, admin.user);
    assert.equal(postulante.etapa, 'Postulado');
    assert.throws(
      () => defaultReclutamientoService.createPostulante({ vacante_id: vacante.id, nombre: 'Sin Datos', puntaje: 9 }, admin.user),
      /puntaje debe estar entre 1 y 5/,
    );

    defaultReclutamientoService.cambiarEtapa(postulante.id, 'Entrevista', admin.user);
    assert.equal(defaultReclutamientoService.getPostulante(postulante.id).etapa, 'Entrevista');

    const empleadosAntes = empleadoRepo.query().count();
    const r1 = defaultReclutamientoService.convertirAEmpleado(postulante.id, { cuil: '27-30123456-8', sueldo_basico: 500000 }, admin.user);
    assert.equal(r1.yaConvertido, false);
    assert.ok(r1.empleado?.id);
    assert.equal(r1.empleado.nombre, 'Ana');
    assert.equal(r1.empleado.apellido, 'Pérez');
    assert.equal(r1.postulante.etapa, 'Contratado');
    assert.equal(empleadoRepo.query().count(), empleadosAntes + 1);

    const r2 = defaultReclutamientoService.convertirAEmpleado(postulante.id, {}, admin.user);
    assert.equal(r2.yaConvertido, true);
    assert.equal(r2.empleado.id, r1.empleado.id);
    assert.equal(empleadoRepo.query().count(), empleadosAntes + 1, 'sin doble conversión');
  });
});

test('§16: firma HMAC de Slack válida, inválida y con timestamp vencido; comando stock', async () => {
  const secret = 'signing-secreto-test';
  const rawBody = 'token=x&text=stock+zapato&command=%2Fvagnora';
  const ts = String(Math.floor(Date.now() / 1000));
  const firma = `v0=${crypto.createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`).digest('hex')}`;
  assert.equal(verificarFirmaSlack({ secret, timestamp: ts, rawBody, signature: firma }), true);
  assert.equal(verificarFirmaSlack({ secret, timestamp: ts, rawBody, signature: 'v0=00' }), false);
  assert.equal(verificarFirmaSlack({ secret, timestamp: ts, rawBody, signature: firma, ahoraSeg: Number(ts) + 301 }), false);
  assert.equal(verificarFirmaSlack({ secret: 'otro-secreto', timestamp: ts, rawBody, signature: firma }), false);

  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_slackcmd', nombre: 'Admin Slack', password: 'Password123!' });
    const res = prodSvc.createPlantilla({
      nombre: 'Zapato Urbano', codigo: 'ZAP-CMD', tipo: 'almacenable', se_vende: true, costo: 100, precio: 500, udm: 'unidades',
    });
    const pltId = typeof res === 'object' ? (res.id ?? res.plantilla_id) : res;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-SLK', nombre: 'Local Slack', tipo: 'interna' });
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado', fecha: '2026-12-05',
      lineas: [{ producto_id: prod.id, cantidad: 7, udm: 'unidades', costo_unitario: 100 }],
    });

    const resp = defaultSlackNotificacionesService.ejecutarComando('stock zapato');
    assert.equal(resp.response_type, 'ephemeral');
    assert.ok(resp.blocks[0].text.text.includes('Zapato Urbano'));
    assert.ok(resp.blocks[0].text.text.includes('stock 7'));
    const caja = defaultSlackNotificacionesService.ejecutarComando('caja');
    assert.ok(caja.blocks[0].text.text.includes('Caja de hoy'));
    const pend = defaultSlackNotificacionesService.ejecutarComando('pendientes');
    assert.ok(pend.blocks[0].text.text.includes('Pendientes'));
  });
});

test('§5: portal aislado por contacto (casos y licencias ajenas no se ven) y solicitud de licencia', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_portal3', nombre: 'Admin Portal', password: 'Password123!' });
    const cliA = contactoSvc.createContacto({ nombre: 'Cliente Alpha SA', es_cliente: 1 });
    const cliB = contactoSvc.createContacto({ nombre: 'Cliente Bravo SA', es_cliente: 1 });
    const userA = { id: admin.user.id, username: 'cli_a', nombre: 'Cliente A', contacto_id: cliA, permisos: ['portal.acceder'] };
    const userB = { id: admin.user.id, username: 'cli_b', nombre: 'Cliente B', contacto_id: cliB, permisos: ['portal.acceder'] };

    const casoA = await defaultPortalService.crearMiCaso(userA, { titulo: 'Falla en Alpha', descripcion: 'Llegó roto', prioridad: 'alta' });
    assert.equal(Number(casoA.contacto_id ?? cliA), cliA);
    const casosB = await defaultPortalService.listMisCasos(userB);
    assert.equal((casosB || []).length, 0, 'B no ve el caso de A');
    await assert.rejects(
      () => defaultPortalService.comentarMiCaso(userB, casoA.id, { contenido: 'intento ajeno' }),
      /no encontrado/i,
    );
    const comentado = await defaultPortalService.comentarMiCaso(userA, casoA.id, { contenido: 'Gracias por la revisión' });
    assert.equal(comentado.comentarios.length, 1);
    assert.ok(comentado.comentarios[0].contenido.includes('Gracias'));

    // Licencias: A es empleado (vía legajo), B no puede solicitar como A.
    const { defaultNominaService } = await import('../src/modules/rrhh/services/nominaService.js');
    const { createEmpleado } = await import('../src/modules/rrhh/services/nominaService.js');
    const empId = createEmpleado({ nombre: 'Luis', apellido: 'Empleado', cuil: '20-30123456-3', contacto_id: cliA });
    void defaultNominaService;
    const sol = await defaultPortalService.solicitarLicencia(userA, {
      tipo: 'Vacaciones', fecha_desde: '2027-01-10', fecha_hasta: '2027-01-20', motivo: 'Descanso',
    });
    assert.equal(sol.estado, 'Pendiente');
    const licenciasA = await defaultPortalService.listMisLicencias(userA);
    assert.ok((licenciasA || []).some((l) => Number(l.empleado_id) === Number(empId)));
    await assert.rejects(() => defaultPortalService.listMisLicencias(userB), /legajo|vinculado/i);
    await assert.rejects(() => defaultPortalService.listMisAnticipos(userB), /legajo|vinculado/i);
  });
});
