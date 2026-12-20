import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { PosService } from '../src/modules/pos/services/posService.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { aplicarPresetRubro, getPresetRubro } from '../src/db/presetsRubro.js';
import { createEventBus } from '../src/core/eventBus.js';

const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const unidadRepo = new BaseRepository({ model: MODELS.unidades_medida });
const categoriaRepo = new BaseRepository({ model: MODELS.categorias });
const varianteRepo = new BaseRepository({ model: MODELS.variantes });
const etapaRepo = new BaseRepository({ model: MODELS.etapas_config });

test('POS: getSesionAbierta estricta no hereda la sesión de otro usuario y lista pendientes solo POS', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_pos2', nombre: 'Admin POS', password: 'Password123!' });
    const cajaId = cuentaRepo.create({ nombre: 'Caja Estricta', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const svc = new PosService({
      pendientesFacturaFn: () => ([
        { id: 1, numero: 'FX-1', pendiente_factura: 1, facturado_por_id: null, estado: 'Confirmada', caja_sesion_id: 7, total: 100 },
        { id: 2, numero: 'FX-2', pendiente_factura: 1, facturado_por_id: null, estado: 'Confirmada', caja_sesion_id: null, canal: 'Mostrador', total: 50 },
        { id: 3, numero: 'FX-3', pendiente_factura: 0, facturado_por_id: null, estado: 'Confirmada', caja_sesion_id: 7, total: 10 },
        { id: 4, numero: 'FX-4', pendiente_factura: 1, facturado_por_id: 9, estado: 'Confirmada', caja_sesion_id: 7, total: 10 },
      ]),
    });
    const pendientes = svc.listPendientesFactura();
    assert.deepEqual(pendientes.map((p) => p.id), [1], 'solo pendientes POS sin facturar');

    const ses = svc.abrirSesion({ cuenta_id: cajaId, saldo_inicial: 0 }, admin.user);
    assert.equal(svc.getSesionAbierta(admin.user.id)?.id, ses.id);
    assert.equal(svc.getSesionAbierta(999999), null, 'otro usuario no hereda la caja');
    assert.equal(svc.getSesionAbierta(admin.user.id + 5000), null);
    assert.equal(svc.getSesionAbierta(999999, { incluirDeOtros: true })?.id, ses.id, 'supervisor puede verla');
    assert.ok(svc.listSesionesAbiertas().some((s) => s.id === ses.id));
  });
});

test('Presets por rubro: aplicar grafica dos veces es idempotente (sin duplicar)', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_preset', nombre: 'Admin Preset', password: 'Password123!' });
    assert.equal(getPresetRubro('grafica')?.nombre, 'Gráfica');
    assert.ok(getPresetRubro('calzado'));
    assert.ok(getPresetRubro('servicio_tecnico')?.apps_recomendadas.includes('casos'));

    const r1 = aplicarPresetRubro('grafica');
    assert.ok(r1.agregados.unidades > 0);
    assert.ok(r1.agregados.categorias > 0);
    assert.ok(r1.agregados.etapas > 0);
    const conteo = {
      u: unidadRepo.query().count(), c: categoriaRepo.query().count(),
      v: varianteRepo.query().count(), e: etapaRepo.query().count(),
    };
    const r2 = aplicarPresetRubro('grafica');
    assert.deepEqual(r2.agregados, { unidades: 0, categorias: 0, atributos: 0, etapas: 0 });
    assert.equal(unidadRepo.query().count(), conteo.u);
    assert.equal(categoriaRepo.query().count(), conteo.c);
    assert.equal(varianteRepo.query().count(), conteo.v);
    assert.equal(etapaRepo.query().count(), conteo.e);
    assert.ok(etapaRepo.query().where('nombre', 'Preprensa').get());
    assert.ok(r2.apps_habilitadas.includes('mrp'));
  });
});

test('Habilitador: un listener de módulo APP apagado no ejecuta su efecto', () => {
  const bus = createEventBus();
  bus.setModuleChecker((moduleId) => moduleId !== 'mrp');
  let mrpEjecutado = false;
  let ventasEjecutado = false;
  bus.on('venta.confirmada', () => { mrpEjecutado = true; }, { moduleId: 'mrp' });
  bus.on('venta.confirmada', () => { ventasEjecutado = true; }, { moduleId: 'ventas' });
  bus.emit('venta.confirmada', {});
  assert.equal(mrpEjecutado, false);
  assert.equal(ventasEjecutado, true);
});
