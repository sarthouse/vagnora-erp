import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as chequeSvc from '../src/modules/tesoreria/services/chequeService.js';
import { defaultPrestamoService } from '../src/modules/tesoreria/services/prestamoService.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import { defaultProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';
import { specCarpetaCredito } from '../src/modules/tesoreria/print/carpetaCreditoDeclarativo.js';
import { renderDocument } from '../src/core/print/declarative.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { specControlHorario, controlHorarioCsv } from '../src/modules/rrhh/print/rrhhDeclarativo.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { ESTADOS_PRESTAMO, ESTADOS_CUOTA_PRESTAMO, ORIGENES_FICHAJE } from '../src/core/stateMachine.js';

test('Seed de bancos principales de Argentina en el catalogo', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_bancos', nombre: 'Admin Bancos', password: 'Password123!' });
    const bancos = defaultPrestamoService.listBancos();
    assert.ok(bancos.length >= 15, `se esperaban al menos 15 bancos sembrados, hay ${bancos.length}`);
    const nombres = bancos.map((b) => b.nombre);
    for (const esperado of ['Banco de la Nación Argentina', 'Banco Galicia', 'BBVA Argentina', 'Banco Macro', 'Banco Credicoop']) {
      assert.ok(nombres.includes(esperado), `falta ${esperado}`);
    }
    assert.ok(bancos.every((b) => b.codigo && b.nombre), 'todos con codigo y nombre');
    assert.equal(new Set(bancos.map((b) => b.codigo)).size, bancos.length, 'codigos unicos');
  });
});

test('Cheques en cartera y emitidos aparecen en el calendario unificado', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_cred1', nombre: 'Admin Credito', password: 'Password123!' });
    const terceroId = chequeSvc.registrarChequeTercero({
      numero: '10001234', banco: 'Banco Galicia', fecha_emision: '2026-01-05',
      fecha_pago: '2026-02-10', monto: 50000, echeq: true,
    });
    const banco = tesSvc.listCuentas().find((c) => c.tipo === 'banco');
    const propioId = chequeSvc.registrarChequePropio({
      numero: '99001122', modalidad: 'diferido', fecha_emision: '2026-01-05',
      fecha_pago: '2026-02-20', monto: 20000, cuenta_bancaria_id: banco.id,
    });

    const calendario = defaultProyectoEventoService.getCalendarioUnificado({ desde: '2026-02-01', hasta: '2026-02-28' });
    const deTercero = calendario.find((e) => e.uid === `tesoreria-cheque-${terceroId}`);
    const dePropio = calendario.find((e) => e.uid === `tesoreria-cheque-${propioId}`);
    assert.ok(deTercero, 'cheque en cartera en calendario');
    assert.equal(deTercero.origen, 'tesoreria');
    assert.match(deTercero.titulo, /E-Cheq/);
    assert.ok(dePropio, 'cheque emitido en calendario');
    assert.match(dePropio.titulo, /emitido/i);
  });
});

test('Prestamo de 3 cuotas: vencimientos mensuales, calendario, flujo y cierre al pagar', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_cred2', nombre: 'Admin Prestamos', password: 'Password123!' });
    const prestamoId = defaultPrestamoService.createPrestamo({
      acreedor: 'Banco Nacion', capital: 300000, tasa_pct: 0, cantidad_cuotas: 3,
      fecha_primera_cuota: '2026-02-15', fecha_otorgamiento: '2026-01-15',
    }, admin.user);
    const detalle = defaultPrestamoService.getPrestamoById(prestamoId);
    assert.deepEqual(detalle.cuotas.map((c) => c.fecha_vencimiento), ['2026-02-15', '2026-03-15', '2026-04-15']);
    assert.deepEqual(detalle.cuotas.map((c) => Number(c.monto)), [100000, 100000, 100000]);
    assert.equal(detalle.estado, ESTADOS_PRESTAMO.ACTIVO);

    const calendario = defaultProyectoEventoService.getCalendarioUnificado({ desde: '2026-02-01', hasta: '2026-04-30' });
    const cuotasCal = calendario.filter((e) => e.origen === 'tesoreria' && e.tipo === 'tesoreria' && /préstamo/i.test(e.titulo));
    assert.equal(cuotasCal.length, 3);

    const flujo = tesSvc.getFlujoProyectado({ desde: '2026-01-01', hasta: '2026-12-31' });
    assert.ok(flujo.eventos.some((e) => e.origen === 'prestamo_cuota' && e.monto === -100000), 'cuotas como egresos en flujo proyectado');

    for (const cuota of detalle.cuotas) {
      defaultPrestamoService.pagarCuota(cuota.id, { fecha_pago: cuota.fecha_vencimiento }, admin.user);
    }
    const cerrado = defaultPrestamoService.getPrestamoById(prestamoId);
    assert.equal(cerrado.estado, ESTADOS_PRESTAMO.CANCELADO);
    assert.ok(cerrado.cuotas.every((c) => c.estado === ESTADOS_CUOTA_PRESTAMO.PAGADA));
  });
});

test('Carpeta de credito: checklist bancario y PDF con caratula', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_cred3', nombre: 'Admin Carpeta', password: 'Password123!' });
    const carpetaRepo = new BaseRepository({ model: MODELS.carpetas });
    const carpetaId = carpetaRepo.create({
      nombre: 'Solicitud credito Banco', tipo: 'expediente', codigo: 'EXP-00001', estado: 'En Trámite',
    }, admin.user);
    const trasChecklist = defaultPrestamoService.asegurarChecklistCarpeta(carpetaId, admin.user);
    assert.equal(trasChecklist.items.length, 6);
    assert.ok(trasChecklist.items.some((i) => i.tipo === 'balance'));
    assert.ok(trasChecklist.items.some((i) => i.tipo === 'libro_iva'));

    const detalle = defaultPrestamoService.getCarpetaCreditoDetalle(carpetaId);
    const pdf = renderDocument(specCarpetaCredito(detalle, {}), {});
    const texto = Buffer.isBuffer(pdf) ? pdf.toString('latin1') : String(pdf);
    assert.ok(texto.startsWith('%PDF'), 'PDF valido de carpeta de credito');
  });
});

test('Kiosco: PIN incorrecto rechazado, PIN correcto ficha con origen kiosco y baja bloqueada', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_kiosco', nombre: 'Admin Kiosco', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({
      nombre: 'Luis', apellido: 'Operario', cuil: '20-30123456-3', legajo: 'LEG-7',
      fecha_ingreso: '2026-01-05', pin: '4321', hora_entrada_esperada: '09:00', tolerancia_minutos: 10,
    }, admin.user);
    const empleadoRepo = new BaseRepository({ model: MODELS.empleados });
    const crudo = empleadoRepo.findById(empId);
    assert.ok(crudo.pin_hash && crudo.pin_hash !== '4321', 'PIN guardado hasheado');

    const listado = nominaSvc.listEmpleados({});
    const expuesto = listado.find((e) => Number(e.id) === Number(empId));
    assert.equal(expuesto.pin_hash, undefined, 'pin_hash nunca expuesto por API');

    assert.throws(
      () => nominaSvc.ficharConPinKiosco({ identificador: 'LEG-7', pin: '9999', tipo: 'entrada' }),
      /PIN incorrecto/,
    );

    const entrada = nominaSvc.ficharConPinKiosco({
      identificador: 'LEG-7', pin: '4321', tipo: 'entrada', fecha_hora: '2026-02-02T09:25:00',
    });
    assert.equal(entrada.origen, ORIGENES_FICHAJE.KIOSCO);
    const salida = nominaSvc.ficharConPinKiosco({
      identificador: '20-30123456-3', pin: '4321', tipo: 'salida', fecha_hora: '2026-02-02T18:00:00',
    });
    assert.equal(salida.origen, ORIGENES_FICHAJE.KIOSCO);

    nominaSvc.darDeBajaEmpleado(empId, { fecha_baja: '2026-02-03' }, admin.user);
    assert.throws(
      () => nominaSvc.ficharConPinKiosco({ identificador: 'LEG-7', pin: '4321', tipo: 'entrada' }),
      /dado de baja/,
    );
  });
});

test('Control horario: detecta llegada tarde y exporta PDF y CSV validos', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_horario', nombre: 'Admin Horario', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({
      nombre: 'Sara', apellido: 'Puntual', cuil: '27-30123456-8', legajo: 'LEG-9',
      fecha_ingreso: '2026-01-05', pin: '1234', hora_entrada_esperada: '09:00', tolerancia_minutos: 10,
    }, admin.user);
    // Entrada 09:25 con limite 09:10 => 15 minutos tarde. Pausa de 30 min.
    nominaSvc.ficharConPinKiosco({ identificador: 'LEG-9', pin: '1234', tipo: 'entrada', fecha_hora: '2026-02-02T09:25:00' });
    nominaSvc.ficharConPinKiosco({ identificador: 'LEG-9', pin: '1234', tipo: 'pausa_inicio', fecha_hora: '2026-02-02T13:00:00' });
    nominaSvc.ficharConPinKiosco({ identificador: 'LEG-9', pin: '1234', tipo: 'pausa_fin', fecha_hora: '2026-02-02T13:30:00' });
    nominaSvc.ficharConPinKiosco({ identificador: 'LEG-9', pin: '1234', tipo: 'salida', fecha_hora: '2026-02-02T18:00:00' });

    const datos = nominaSvc.getControlHorarioPeriodo({ desde: '2026-02-01', hasta: '2026-02-28' });
    assert.equal(datos.filas.length, 1);
    const fila = datos.filas[0];
    assert.equal(fila.minutos_tarde, 15);
    assert.equal(fila.llegada_tarde, true);
    assert.equal(fila.minutos_pausa, 30);
    assert.equal(fila.primera_entrada, '09:25');
    assert.equal(fila.ultima_salida, '18:00');

    const csv = controlHorarioCsv(datos);
    assert.match(csv, /llegada_tarde/);
    assert.match(csv, /LEG-9/);
    assert.match(csv, /15/);

    const pdf = renderDocument(specControlHorario(datos, {}), {});
    const texto = Buffer.isBuffer(pdf) ? pdf.toString('latin1') : String(pdf);
    assert.ok(texto.startsWith('%PDF'), 'PDF de control horario valido');
  });
});

test('Flag fichajes_habilitados: apaga kiosco, portal y carga manual; estado publico lo refleja', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_flagfich', nombre: 'Admin Flag Fichajes', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({
      nombre: 'Nora', apellido: 'Turno', cuil: '27-30123456-8', legajo: 'LEG-F1',
      fecha_ingreso: '2026-01-05', pin: '1234',
    }, admin.user);
    assert.equal(nominaSvc.estadoFichajes().habilitado, true);
    const ok = nominaSvc.ficharConPinKiosco({ identificador: 'LEG-F1', pin: '1234', tipo: 'entrada', fecha_hora: '2026-02-02T09:00:00' });
    assert.equal(ok.origen, 'kiosco');

    const { updateEmpresaConfig } = await import('../src/modules/base/services/configService.js');
    updateEmpresaConfig({ fichajes_habilitados: false });
    assert.equal(nominaSvc.estadoFichajes().habilitado, false);
    assert.throws(
      () => nominaSvc.ficharConPinKiosco({ identificador: 'LEG-F1', pin: '1234', tipo: 'salida' }),
      /desactivado/,
    );
    assert.throws(
      () => nominaSvc.ficharEmpleado(empId, { tipo: 'salida' }, admin.user),
      /desactivado/,
    );

    updateEmpresaConfig({ fichajes_habilitados: true });
    assert.equal(nominaSvc.estadoFichajes().habilitado, true);
    const ok2 = nominaSvc.ficharConPinKiosco({ identificador: 'LEG-F1', pin: '1234', tipo: 'salida', fecha_hora: '2026-02-02T18:00:00' });
    assert.equal(ok2.tipo, 'salida');
  });
});

test('Features por modulo: rrhh.fichajes namespaced manda sobre la columna legada', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_featmod', nombre: 'Admin Features', password: 'Password123!' });
    const { featureEnabled, setFeatureEnabled, listFeatureStates } = await import('../src/modules/base/services/featureFlagsService.js');
    const { registerCoreManifests } = await import('../src/modules/manifests.js');
    registerCoreManifests();

    // Default del manifiesto (true) sin clave namespaced ni columna tocada.
    assert.equal(featureEnabled('rrhh', 'fichajes'), true);
    assert.ok(listFeatureStates().some((f) => f.module_id === 'rrhh' && f.key === 'fichajes' && f.enabled === true));

    setFeatureEnabled('rrhh', 'fichajes', false, admin.user);
    assert.equal(featureEnabled('rrhh', 'fichajes'), false);
    assert.equal(nominaSvc.estadoFichajes().habilitado, false);

    setFeatureEnabled('rrhh', 'fichajes', true, admin.user);
    assert.equal(featureEnabled('rrhh', 'fichajes'), true);
    assert.equal(nominaSvc.estadoFichajes().habilitado, true);

    assert.throws(() => setFeatureEnabled('rrhh', 'inexistente', true, admin.user), /no existe/);
    assert.throws(() => setFeatureEnabled('modulo-fantasma', 'x', true, admin.user), /no encontrado/);
  });
});
