import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { ProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';

const empleadoRepo = new BaseRepository({ model: MODELS.empleados });

test('Comunicaciones de egreso: alta/listado/checklist y baja desde telegrama', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_egreso', nombre: 'Admin Egreso', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({ nombre: 'Carla', apellido: 'Egreso', cuil: '27-30123456-8', sueldo_basico: 300000, fecha_ingreso: '2022-01-03' });

    const com = nominaSvc.createComunicacionEmpleado(empId, {
      tipo: 'telegrama_renuncia', direccion: 'recibido', numero_pieza: 'AR-998877',
      proveedor_postal: 'correo_argentino', fecha_recepcion: '2026-03-02', fecha_efecto: '2026-03-02',
      resumen: 'Renuncia con preaviso trabajado hasta fin de mes.',
      adjunto_nombre: 'telegrama-renuncia.pdf',
    }, admin.user);
    assert.ok(com.id);
    assert.equal(com.tipo, 'telegrama_renuncia');

    const lista = nominaSvc.listComunicacionesEmpleado(empId);
    assert.equal(lista.length, 1);
    assert.equal(lista[0].numero_pieza, 'AR-998877');

    const detalle = nominaSvc.getEmpleadoDetalle(empId);
    assert.equal(detalle.comunicaciones.length, 1);

    assert.throws(
      () => nominaSvc.createComunicacionEmpleado(empId, { tipo: 'invalido' }, admin.user),
      /Tipo de comunicación inválido/,
    );

    const conChecklist = nominaSvc.completarChecklistEgreso(empId, {
      fecha_baja_arca: '2026-03-05', constancia_baja_arca: 'CONST-123', art80_entregado_en: '',
    }, admin.user);
    assert.equal(conChecklist.fecha_baja_arca, '2026-03-05');
    assert.equal(conChecklist.constancia_baja_arca, 'CONST-123');
  });
});

test('Calendario: vencimientos de egreso (pago 4 hábiles y Art. 80 a 30 días) y su cumplimiento', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_egreso2', nombre: 'Admin Egreso 2', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({ nombre: 'Diego', apellido: 'Vencimiento', cuil: '20-30123456-3', sueldo_basico: 300000, fecha_ingreso: '2021-06-01' });
    // Lunes 2026-03-02: +4 hábiles = viernes 2026-03-06; +30 corridos = 2026-04-01.
    nominaSvc.darDeBajaEmpleado(empId, { fecha_baja: '2026-03-02', motivo_baja: 'renuncia' }, admin.user);

    const svc = new ProyectoEventoService();
    const cal = svc.getCalendarioUnificado({ desde: '2026-03-01', hasta: '2026-04-15' });
    const pago = cal.find(e => e.estado === 'liquidacion_final_pago' && e.id === empId);
    const art80 = cal.find(e => e.estado === 'art80' && e.id === empId);
    assert.ok(pago, `origenes: ${[...new Set(cal.map(e => e.origen))].join(',')}`);
    assert.equal(pago.fecha, '2026-03-06');
    assert.ok(art80);
    assert.equal(art80.fecha, '2026-04-01');

    // Cumplido el Art. 80, esa alerta desaparece; la de pago sigue (renuncia sin liquidación final).
    nominaSvc.completarChecklistEgreso(empId, { art80_entregado_en: '2026-03-20' }, admin.user);
    const cal2 = svc.getCalendarioUnificado({ desde: '2026-03-01', hasta: '2026-04-15' });
    assert.ok(!cal2.some(e => e.estado === 'art80' && e.id === empId));
    assert.ok(cal2.some(e => e.estado === 'liquidacion_final_pago' && e.id === empId));
    void empleadoRepo;
  });
});
