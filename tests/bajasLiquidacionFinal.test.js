import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { calcularLiquidacionFinal } from '../src/modules/rrhh/services/nominaService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { updateEmpresaConfig, getEmpresaConfig } from '../src/modules/base/services/configService.js';

const empleadoRepo = new BaseRepository({ model: MODELS.empleados });

test('Cálculo liquidación final: integración + preaviso indemnizado vs trabajado; renuncia sin conceptos', () => {
  const base = {
    sueldoBasico: 300000, mejorRemuneracion: 320000,
    fechaIngreso: '2020-03-16', fechaEgreso: '2026-03-15', motivoEgreso: 'despido_sin_causa',
  };
  const ind = calcularLiquidacionFinal({ ...base, preavisoTrabajado: false });
  assert.equal(ind.dias_integracion, 16);
  assert.equal(ind.integracion_mes_despido, 170666.67);
  assert.ok(ind.sac_sobre_integracion > 0);
  assert.equal(ind.preaviso, 640000, '2 meses desde 5 años');
  assert.ok(ind.indemnizacion_antiguedad > 0);

  const trabajado = calcularLiquidacionFinal({ ...base, preavisoTrabajado: true });
  assert.equal(trabajado.preaviso, 0);
  assert.equal(trabajado.sac_sobre_preaviso, 0);
  assert.equal(trabajado.integracion_mes_despido, 0);
  assert.ok(trabajado.indemnizacion_antiguedad > 0, 'el Art. 245 sigue aplicando');

  const renuncia = calcularLiquidacionFinal({ ...base, motivoEgreso: 'renuncia' });
  assert.equal(renuncia.indemnizacion_antiguedad, 0);
  assert.equal(renuncia.preaviso, 0);
  assert.equal(renuncia.integracion_mes_despido, 0);
  assert.ok(renuncia.sac_proporcional > 0);
});

test('Cálculo liquidación final: tope Art. 245 con y sin regla Vizzoti (67%) y vacaciones anteriores', () => {
  const base = {
    sueldoBasico: 300000, mejorRemuneracion: 300000,
    fechaIngreso: '2020-01-01', fechaEgreso: '2026-01-31', motivoEgreso: 'despido_sin_causa',
  };
  const sinTope = calcularLiquidacionFinal(base);
  assert.equal(sinTope.base_art245, 300000);

  const conTope = calcularLiquidacionFinal({ ...base, topeIndemnizatorio: 200000 });
  assert.equal(conTope.base_art245, 200000);
  assert.equal(conTope.tope_art245_aplicado, true);

  const conVizzoti = calcularLiquidacionFinal({ ...base, topeIndemnizatorio: 200000, aplicarVizzoti: true });
  assert.equal(conVizzoti.base_art245, 201000, 'piso 67% de la mejor remuneración');

  const conAnteriores = calcularLiquidacionFinal({ ...base, diasVacacionesAnteriores: 10, diasVacacionesGozadas: 0 });
  const sinAnteriores = calcularLiquidacionFinal({ ...base, diasVacacionesAnteriores: 0, diasVacacionesGozadas: 0 });
  assert.equal(conAnteriores.dias_vacaciones_anteriores, 10);
  assert.ok(conAnteriores.vacaciones_no_gozadas > sinAnteriores.vacaciones_no_gozadas);
});

test('Baja explícita: excluye del portal y no la pisa anular otra liquidación; anular la propia reactiva', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_bajas', nombre: 'Admin Bajas', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({ nombre: 'Mario', apellido: 'Baja', cuil: '20-30123456-3', sueldo_basico: 300000 });
    const emp = empleadoRepo.findById(empId);
    const userPortal = { id: admin.user.id, username: 'portal_baja', nombre: 'Mario Baja', contacto_id: emp.contacto_id, permisos: ['portal.acceder'] };

    // Antes de la baja: el portal lo reconoce como empleado.
    const licAntes = await defaultPortalService.listMisLicencias(userPortal);
    assert.ok(Array.isArray(licAntes));

    const baja = nominaSvc.darDeBajaEmpleado(empId, { fecha_baja: '2026-03-15', motivo_baja: 'renuncia' }, admin.user);
    assert.equal(Number(baja.activo), 0);
    assert.equal(baja.fecha_baja, '2026-03-15');
    assert.equal(baja.motivo_baja, 'renuncia');
    assert.equal(baja.fecha_egreso, '2026-03-15');

    // Después de la baja: el portal ya no lo reconoce como empleado.
    await assert.rejects(() => defaultPortalService.listMisLicencias(userPortal), /legajo|vinculado/i);

    // Reactivar devuelve el acceso.
    const reactivado = nominaSvc.reactivarEmpleado(empId, admin.user);
    assert.equal(Number(reactivado.activo), 1);
    assert.equal(reactivado.fecha_baja, '');
    const licDespues = await defaultPortalService.listMisLicencias(userPortal);
    assert.ok(Array.isArray(licDespues));
  });
});

test('Liquidación final: confirmar da de baja con vínculo y anular reactiva; baja manual no se pisa', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_lf', nombre: 'Admin LF', password: 'Password123!' });
    const okCfg = updateEmpresaConfig({ rrhh_tope_indemnizatorio: null, rrhh_aplicar_vizzoti: 0 });
    assert.equal(okCfg.rrhh_aplicar_vizzoti, false);

    const empAId = nominaSvc.createEmpleado({ nombre: 'Ana', apellido: 'Final', cuil: '20-12345678-6', sueldo_basico: 300000, fecha_ingreso: '2020-01-01' });
    const empBId = nominaSvc.createEmpleado({ nombre: 'Beto', apellido: 'Manual', cuil: '27-30123456-8', sueldo_basico: 280000, fecha_ingreso: '2021-01-01' });
    // Baja manual de B (sin liquidación): anular la de A no debe reactivarlo.
    nominaSvc.darDeBajaEmpleado(empBId, { fecha_baja: '2026-02-01', motivo_baja: 'mutuo_acuerdo' }, admin.user);

    const res = nominaSvc.createLiquidacion({
      periodo: '2026-03', tipo_liquidacion: 'Liquidación Final',
      fecha_egreso: '2026-03-15', motivo_egreso: 'despido_sin_causa',
      empleado_ids: [empAId],
    }, admin.user);
    const liqId = typeof res === 'object' ? res.id : res;

    // Las líneas de integración aparecen en el borrador.
    const det = nominaSvc.getLiquidacionById(liqId);
    const descripciones = (det.recibos || []).flatMap(r => (r.lineas || []).map(l => l.descripcion || ''));
    assert.ok(descripciones.some(d => d.includes('Integración mes de despido')), descripciones.join(' | '));

    nominaSvc.confirmarLiquidacion(liqId, admin.user);
    const bajaA = empleadoRepo.findById(empAId);
    assert.equal(Number(bajaA.activo), 0);
    assert.equal(Number(bajaA.baja_por_liquidacion_id), Number(liqId));
    assert.equal(bajaA.fecha_baja, '2026-03-15');
    assert.equal(bajaA.motivo_baja, 'despido_sin_causa');

    nominaSvc.anularLiquidacion(liqId, admin.user);
    const reactivada = empleadoRepo.findById(empAId);
    assert.equal(Number(reactivada.activo), 1);
    assert.equal(reactivada.fecha_baja, '');
    assert.equal(reactivada.baja_por_liquidacion_id, null);

    const sigueBajaB = empleadoRepo.findById(empBId);
    assert.equal(Number(sigueBajaB.activo), 0, 'la baja manual no se pisa');
    assert.equal(sigueBajaB.motivo_baja, 'mutuo_acuerdo');
    void getEmpresaConfig;
  });
});
