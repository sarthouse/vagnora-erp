import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { ENV } from '../src/config/env.js';
import { domainBus } from '../src/core/eventBus.js';
import { registrarConsulta, obtenerStatsDb, resetStatsDb } from '../src/db/queryStats.js';
import { DispatchWorkerService } from '../src/modules/base/services/dispatchWorkerService.js';
import { BackupRestoreService, evaluarUmbralesOperativos } from '../src/modules/base/services/backupRestoreService.js';

test('Umbrales SLO: cola atrasada, consultas lentas y worker detenido alertan; dentro de umbral no', () => {
  const base = { ultimoBackupHoras: 1, mailErrores24h: 0, posPendientesCaE: 0, walMb: 1 };
  assert.deepEqual(evaluarUmbralesOperativos(base, {}), []);

  const alertas = evaluarUmbralesOperativos({
    ...base,
    colaAtrasoMaxSeg: 1800,
    consultasLentasUltimaHora: 25,
    workerActivo: false,
  }, {});
  const codigos = alertas.map((a) => a.codigo);
  assert.ok(codigos.includes('cola_atrasada'));
  assert.ok(codigos.includes('consultas_lentas'));
  assert.ok(codigos.includes('worker_detenido'));

  const enUmbral = evaluarUmbralesOperativos({
    ...base,
    colaAtrasoMaxSeg: 600,
    consultasLentasUltimaHora: 10,
  }, {});
  assert.deepEqual(enUmbral, [], 'justo en el umbral no alerta');
});

test('queryStats: la ventana de lentas de la última hora cuenta y respeta el umbral', () => {
  const previo = ENV.DB_SLOW_QUERY_MS;
  const nivelPrevio = ENV.LOG_LEVEL;
  try {
    ENV.LOG_LEVEL = 'error'; // la simulación no debe ensuciar el log con WARN
    ENV.DB_SLOW_QUERY_MS = 1000;
    resetStatsDb();
    registrarConsulta({ sql: 'SELECT 1', tipo: 'all', duracionMs: 5 });
    assert.equal(obtenerStatsDb().lentas_ultima_hora, 0);
    ENV.DB_SLOW_QUERY_MS = 0;
    registrarConsulta({ sql: 'SELECT 2', tipo: 'all', duracionMs: 3 });
    registrarConsulta({ sql: 'SELECT 3', tipo: 'get', duracionMs: 2 });
    const stats = obtenerStatsDb();
    assert.equal(stats.lentas_ultima_hora, 2);
    assert.equal(stats.lentas, 2);
  } finally {
    ENV.DB_SLOW_QUERY_MS = previo;
    ENV.LOG_LEVEL = nivelPrevio;
    resetStatsDb();
  }
});

test('Worker: getStatus calcula atraso por cola y el máximo', () => {
  const svc = new DispatchWorkerService({ handlers: [] });
  svc.registrarCola('cola_prueba', async () => ({ procesados: 1 }));
  svc.registrarCola('cola_nunca', async () => ({ procesados: 0 }));
  svc.status.colas.cola_prueba.ultimaCorridaAt = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const status = svc.getStatus();
  assert.ok(status.colas.cola_prueba.atrasoSeg >= 20 * 60 - 5, `atrasoSeg=${status.colas.cola_prueba.atrasoSeg}`);
  assert.equal(status.colas.cola_nunca.atrasoSeg, null);
  assert.ok(status.atrasoMaxSeg >= 20 * 60 - 5);
});

test('Estado operativo: suma atraso/lentas, emite sistema.alerta una sola vez por código nuevo', async () => {
  await withIsolatedDb(async () => {
    const emitidos = [];
    const handler = (p) => emitidos.push(p);
    domainBus.on('sistema.alerta', handler);
    try {
      const svc = new BackupRestoreService({
        empresaConfigFn: () => ({}),
        workerStatusFn: () => ({ atrasoMaxSeg: 3600, colas: {} }),
        statsDbFn: () => ({ lentas_ultima_hora: 99, total: 10 }),
      });
      const primero = svc.getEstadoOperativo();
      assert.equal(primero.metricas.cola_atraso_max_seg, 3600);
      assert.equal(primero.metricas.consultas_lentas_ultima_hora, 99);
      const codigos = primero.alertas.map((a) => a.codigo);
      assert.ok(codigos.includes('cola_atrasada'));
      assert.ok(codigos.includes('consultas_lentas'));
      assert.equal(emitidos.filter((e) => e.codigo === 'cola_atrasada').length, 1);

      svc.getEstadoOperativo();
      assert.equal(emitidos.filter((e) => e.codigo === 'cola_atrasada').length, 1, 'sin re-emitir la misma alerta activa');
    } finally {
      domainBus.clear('sistema.alerta');
    }
  });
});
