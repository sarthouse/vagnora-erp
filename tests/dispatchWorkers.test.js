import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { getCurrentDbName } from '../src/db.js';
import { DispatchWorkerService } from '../src/modules/base/services/dispatchWorkerService.js';

const empresaRepoStub = {
  query: () => ({ where: () => ({ all: () => [{ id: 1 }] }) }),
};

function workerParaTest(deps = {}) {
  return new DispatchWorkerService({
    listDatabasesFn: () => [getCurrentDbName()],
    mailService: { procesarReintentosMail: async () => ({ procesados: 2, fallidosDefinitivos: 0 }) },
    comunicacionesService: { despacharPendientes: async () => ({ procesados: 0, resultados: [] }) },
    telegramFetchUpdates: async () => [],
    slackNotificacionesService: { procesarPendientes: async () => ({ procesados: 0, fallidos: 0 }) },
    empresaRepo: empresaRepoStub,
    ...deps,
  });
}

test('Dispatch P1: getStatus incluye las 3 colas migradas junto a las existentes', async () => {
  await withIsolatedDb(async () => {
    const worker = workerParaTest({
      webhookService: { procesarPendientes: async () => 0 },
      wooPollingCycleFn: async () => ({ count: 0, errors: 0 }),
      meliPollingCycleFn: async () => ({ count: 0, errors: 0 }),
    });
    const status = worker.getStatus();
    for (const cola of [
      'mail', 'crm_outbox', 'telegram_polling', 'meli_preguntas', 'notificaciones_salientes',
      'webhooks_reintentos', 'woo_polling', 'meli_polling',
    ]) {
      assert.ok(status.colas[cola], `cola presente: ${cola}`);
    }
  });
});

test('Dispatch P1: una cola que falla no bloquea a las demas', async () => {
  await withIsolatedDb(async () => {
    const worker = workerParaTest({
      webhookService: { procesarPendientes: async () => 7 },
      wooPollingCycleFn: async () => { throw new Error('Woo caido (simulado)'); },
      meliPollingCycleFn: async () => ({ count: 3, errors: 0 }),
    });
    const status = await worker.runOnce();

    assert.equal(status.colas.mail.procesados, 2, 'mail corrio');
    assert.equal(status.colas.webhooks_reintentos.procesados, 7, 'webhooks corrio');
    assert.equal(status.colas.meli_polling.procesados, 3, 'meli corrio pese a la falla de woo');
    assert.ok(status.colas.woo_polling.fallidos >= 1, 'woo quedo marcado con fallido');
    assert.ok(status.colas.woo_polling.ultimoError.includes('Woo caido'), status.colas.woo_polling.ultimoError);
  });
});

test('Dispatch P1: cadencia minima de 60 s en woo_polling y meli_polling', async () => {
  await withIsolatedDb(async () => {
    let wooCalls = 0;
    let meliCalls = 0;
    const worker = workerParaTest({
      webhookService: { procesarPendientes: async () => 0 },
      wooPollingCycleFn: async () => { wooCalls += 1; return { count: 1, errors: 0 }; },
      meliPollingCycleFn: async () => { meliCalls += 1; return { count: 1, errors: 0 }; },
    });

    const s1 = await worker.runOnce();
    assert.equal(s1.colas.woo_polling.procesados, 1);
    assert.equal(s1.colas.meli_polling.procesados, 1);

    const s2 = await worker.runOnce();
    assert.equal(wooCalls, 1, 'woo no se re-ejecuto dentro de la ventana de cadencia');
    assert.equal(meliCalls, 1, 'meli no se re-ejecuto dentro de la ventana de cadencia');
    assert.equal(s2.colas.woo_polling.procesados, 0);
    assert.equal(s2.colas.meli_polling.procesados, 0);
  });
});
