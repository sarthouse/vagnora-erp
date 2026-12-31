import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import { CrmPipelineService } from '../src/modules/crm/services/crmPipelineService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const etapaRepo = new BaseRepository({ model: MODELS.crm_etapas });

function crearContacto() {
  return contactoRepo.create({ nombre: 'Cliente Etapas', es_cliente: 1 });
}

test('CRM etapas: seed idempotente por empresa con las 6 etapas historicas', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmPipelineService();
    const primera = svc.listEtapas();
    assert.equal(primera.length, 6);
    assert.deepEqual(primera.map((e) => e.clave), ['Lead', 'Calificado', 'Presupuesto', 'Seguimiento', 'Ganado', 'Perdido']);
    assert.equal(primera.find((e) => e.clave === 'Lead').probabilidad_default, 20);
    assert.equal(primera.find((e) => e.clave === 'Ganado').tipo, 'ganada');
    assert.equal(primera.find((e) => e.clave === 'Perdido').tipo, 'perdida');

    const segunda = svc.listEtapas();
    assert.deepEqual(segunda.map((e) => e.id), primera.map((e) => e.id), 'la segunda pasada no duplica');
    assert.equal(etapaRepo.query().all().length, 6);

    // Aislamiento: otra empresa tiene su propio seed.
    const otraId = empresaRepo.create({ razon_social: 'Otra SA' });
    const deOtra = await runWithEmpresa(otraId, async () => svc.listEtapas());
    assert.equal(deOtra.length, 6);
    assert.ok(deOtra.every((e) => Number(e.empresa_id) === Number(otraId)));
    assert.equal(etapaRepo.query().all().length, 12);
    assert.ok(deOtra[0].id !== primera[0].id, 'filas distintas por empresa');
  });
});

test('CRM etapas: CRUD, clave unica, color sin hex y reorden transaccional', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmPipelineService();
    svc.listEtapas();

    const creada = svc.createEtapa({ nombre: 'Reunión comercial', tipo: 'abierta', probabilidad_default: 55, orden: 25 });
    assert.equal(creada.clave, 'reunion_comercial');
    assert.throws(() => svc.createEtapa({ nombre: 'Reunión comercial' }), /Ya existe una etapa con la clave/);
    assert.throws(() => svc.createEtapa({ nombre: 'Mala', color_token: '#ff0000' }), /Color de etapa inválido/);
    assert.throws(() => svc.createEtapa({ nombre: 'Mala 2', tipo: 'raro' }), /Tipo de etapa inválido/);

    const editada = svc.updateEtapa(creada.id, { nombre: 'Reunión avanzada', probabilidad_default: 60, color_token: 'chart-2' });
    assert.equal(editada.nombre, 'Reunión avanzada');
    assert.equal(editada.probabilidad_default, 60);
    assert.equal(editada.color_token, 'chart-2');

    const ordenesAntes = svc.listEtapas({ incluir_inactivas: true }).map((e) => [e.id, e.orden]);
    assert.throws(() => svc.reordenarEtapas([{ id: creada.id, orden: 1 }, { id: 999999, orden: 2 }]), /no existe/);
    const ordenesDespues = svc.listEtapas({ incluir_inactivas: true }).map((e) => [e.id, e.orden]);
    assert.deepEqual(ordenesDespues, ordenesAntes, 'el reorden con un id invalido no aplica ningun cambio');

    svc.reordenarEtapas([{ id: creada.id, orden: 5 }]);
    assert.equal(svc.listEtapas().find((e) => e.id === creada.id).orden, 5);
  });
});

test('CRM etapas: no se puede dejar el pipeline sin etapas abiertas activas', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmPipelineService();
    const abiertas = svc.listEtapas().filter((e) => e.tipo === 'abierta');
    for (const etapa of abiertas.slice(0, -1)) {
      svc.updateEtapa(etapa.id, { activa: 0 });
    }
    const ultima = svc.listEtapas().find((e) => e.tipo === 'abierta');
    assert.ok(ultima, 'queda exactamente una abierta');
    assert.throws(() => svc.updateEtapa(ultima.id, { activa: 0 }), /al menos una etapa abierta activa/);
    assert.throws(() => svc.updateEtapa(ultima.id, { tipo: 'ganada' }), /al menos una etapa abierta activa/);
    assert.equal(svc.updateEtapa(ultima.id, { activa: 1 }).activa, true);
  });
});

test('CRM etapas: mover oportunidad a etapa valida (custom y ganada); invalida o de otra empresa falla', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmPipelineService();
    const emp1 = empresaRepo.query().orderBy('id', 'ASC').get().id;
    await runWithEmpresa(emp1, async () => {
      svc.listEtapas();
      const ctoId = crearContacto();
      const custom = svc.createEtapa({ nombre: 'Propuesta enviada', tipo: 'abierta', probabilidad_default: 70, orden: 35 });
      const ganadaCustom = svc.createEtapa({ nombre: 'Cerrada ganada', tipo: 'ganada', probabilidad_default: 100, orden: 80 });

      const op = svc.createOportunidad({ contacto_id: ctoId, titulo: 'Oportunidad etapas' });
      // Default = primera abierta del orden (Lead, seed).
      assert.equal(op.etapa, 'Lead');
      assert.equal(op.probabilidad, 20);

      const movida = svc.moverEtapa(op.id, { etapa: custom.clave });
      assert.equal(movida.etapa, custom.clave);
      assert.equal(movida.probabilidad, 70);

      assert.throws(() => svc.moverEtapa(op.id, { etapa: 'no_existe' }), /no existe en la configuración/);

      // Etapa de otra empresa: no visible ni usable.
      const otraId = empresaRepo.create({ razon_social: 'Otra SA 2' });
      const etapaAjena = await runWithEmpresa(otraId, async () => svc.createEtapa({ nombre: 'Ajena', tipo: 'abierta', probabilidad_default: 10 }));
      assert.throws(() => svc.moverEtapa(op.id, { etapa: etapaAjena.clave }), /no existe en la configuración/);

      // Mover a una etapa custom tipo ganada funciona y aplica su probabilidad.
      const ganada = svc.moverEtapa(op.id, { etapa: ganadaCustom.clave });
      assert.equal(ganada.etapa, ganadaCustom.clave);
      assert.equal(ganada.probabilidad, 100);
    });
  });
});
