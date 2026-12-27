import test from 'node:test';
import assert from 'node:assert/strict';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { getEnabledModuleIdsForCurrentDb } from '../src/modules/moduleConfigService.js';

const cfgRepo = new BaseRepository({ model: MODELS.empresa_config });
const unidadRepo = new BaseRepository({ model: MODELS.unidades_medida });
const etapaRepo = new BaseRepository({ model: MODELS.etapas_config });

const BASE_ADMIN = { username: 'dueno', nombre: 'Dueño/a', email: 'dueno@empresa.com', password: 'Password123!' };

test('Wizard inicial: el catálogo trae presets de rubro y módulos APP con defaults', async () => {
  await withIsolatedDb(async () => {
    assert.equal(authSvc.needsInitialSetup(), true);
    const cat = authSvc.getSetupCatalogo();
    assert.ok(cat.presets.some((p) => p.id === 'calzado'), 'preset calzado presente');
    assert.ok(cat.presets.some((p) => p.id === 'generico'), 'preset genérico presente');
    const mrp = cat.modulos_app.find((m) => m.id === 'mrp');
    assert.ok(mrp, 'mrp listed entre las apps elegibles');
    assert.equal(mrp.recomendado, true, 'mrp viene recomendado por defecto');
    assert.ok(mrp.requiere.includes('inventario'));
    const eop = cat.modulos_app.find((m) => m.id === 'eop');
    assert.equal(eop?.recomendado, false, 'eop nace apagado');
  });
});

test('Wizard inicial: alta completa con empresa, preset y apps', async () => {
  await withIsolatedDb(async () => {
    const res = authSvc.setupInitialAdmin({
      ...BASE_ADMIN,
      empresa: { razon_social: 'Calzado Sur SA', nombre_fantasia: 'Calzado Sur', cuit: '20301112220', condicion_iva: 'responsable_inscripto' },
      preset_id: 'calzado',
      apps: ['mrp', 'ventas'],
    });
    assert.equal(res.user.username, 'dueno');
    assert.equal(res.setup.preset, 'calzado');
    assert.ok(res.setup.agregados && typeof res.setup.agregados === 'object', 'el preset reportó agregados');

    const cfg = cfgRepo.query().orderBy('id', 'ASC').get();
    assert.equal(cfg.razon_social, 'Calzado Sur SA');
    assert.equal(String(cfg.cuit).replace(/\D/g, ''), '20301112220');
    assert.equal(cfg.condicion_iva, 'Responsable Inscripto');

    assert.ok(unidadRepo.query().where('nombre', 'pares').get(), 'unidad "pares" del preset calzado');
    assert.ok(etapaRepo.query().where('nombre', 'Cortado').get(), 'etapa Cortado del preset calzado');

    const apps = JSON.parse(cfg.apps_activas_json);
    assert.ok(apps.includes('mrp'), 'mrp quedó activado por la elección del wizard');
    assert.ok(!apps.includes('eop'), 'eop no quedó activado');
    assert.ok(getEnabledModuleIdsForCurrentDb().has('mrp'), 'el registro resuelve mrp habilitado');
  });
});

test('Wizard inicial: preset o CUIT inválido no crea el administrador', async () => {
  await withIsolatedDb(async () => {
    assert.throws(
      () => authSvc.setupInitialAdmin({ ...BASE_ADMIN, preset_id: 'rubro_inexistente' }),
      /Preset de rubro no encontrado/,
    );
    assert.equal(authSvc.needsInitialSetup(), true, 'sin admin creado tras preset inválido');
    assert.throws(
      () => authSvc.setupInitialAdmin({ ...BASE_ADMIN, empresa: { razon_social: 'X SA', cuit: '20000000000' } }),
      /CUIT/,
    );
    assert.equal(authSvc.needsInitialSetup(), true, 'sin admin creado tras CUIT inválido');
  });
});

test('Wizard inicial: apps vacío explícito apaga las apps opcionales', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ ...BASE_ADMIN, apps: [] });
    const cfg = cfgRepo.query().orderBy('id', 'ASC').get();
    assert.equal(cfg.apps_activas_json, '[]');
    const enabled = getEnabledModuleIdsForCurrentDb();
    assert.ok(enabled.has('ventas'), 'los CORE siguen habilitados');
    assert.ok(!enabled.has('mrp'), 'mrp quedó apagado por elección explícita');
  });
});
