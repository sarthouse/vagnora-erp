import test from 'node:test';
import assert from 'node:assert/strict';

import { IaService } from '../src/modules/mensajes/services/iaService.js';

function createMemCfgRepo() {
  let seq = 1;
  const rows = [];
  return {
    _rows: rows,
    query() {
      const filters = [];
      return {
        where(col, val) {
          filters.push([col, val]);
          return this;
        },
        get() {
          return rows.find((r) => filters.every(([c, v]) => Number(r[c]) === Number(v))) || null;
        },
      };
    },
    create(data) {
      const row = { id: seq++, ...data };
      rows.push(row);
      return row.id;
    },
    update(id, patch) {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx >= 0) Object.assign(rows[idx], patch);
      return idx >= 0;
    },
  };
}

test('IaService: obtenerConfig y guardarConfig exigen sistema.config, cifran api_key y nunca la devuelven en claro', () => {
  const cfgRepo = createMemCfgRepo();
  const svc = new IaService({ cfgRepo, featureFn: () => true });

  const userSinPerm = { id: 10, empresa_id: 1, es_admin: false, permisos: ['mensajes.ver'] };
  assert.throws(() => svc.obtenerConfig(userSinPerm), /Permiso denegado/);
  assert.throws(() => svc.guardarConfig(userSinPerm, { proveedor: 'openai', api_key: 'sk-test' }), /Permiso denegado/);

  const admin = { id: 1, empresa_id: 2, es_admin: true, permisos: [] };
  const saved = svc.guardarConfig(admin, {
    proveedor: 'openai',
    modelo: 'gpt-4o-mini',
    api_key: 'sk-secreto-123',
    activo: true,
  });

  assert.equal(saved.proveedor, 'openai');
  assert.equal(saved.modelo, 'gpt-4o-mini');
  assert.equal(saved.activo, true);
  assert.equal(saved.tiene_api_key, true);
  assert.equal(saved.feature_habilitada, true);
  assert.equal('api_key' in saved, false);
  assert.equal('api_key_enc' in saved, false);
  assert.ok(cfgRepo._rows[0].api_key_enc && cfgRepo._rows[0].api_key_enc !== 'sk-secreto-123');
});

test('IaService: preguntar soporta Gemini, OpenAI y Anthropic y respeta feature flag y rate-limit', async () => {
  const cfgRepo = createMemCfgRepo();
  const calls = [];
  let featureOn = false;
  const svc = new IaService({
    cfgRepo,
    featureFn: () => featureOn,
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      if (url.includes('googleapis')) {
        return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Hola desde Gemini' }] } }] }) };
      }
      if (url.includes('openai')) {
        return { ok: true, json: async () => ({ choices: [{ message: { content: 'Hola desde OpenAI' } }] }) };
      }
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Hola desde Claude' }] }) };
    },
  });

  const admin = { id: 1, empresa_id: 1, es_admin: true };
  await assert.rejects(() => svc.preguntar(admin, '¿Qué hora es?'), /no está activada/);

  featureOn = true;
  await assert.rejects(() => svc.preguntar(admin, '¿Qué hora es?'), /no está configurada/);

  svc.guardarConfig(admin, { proveedor: 'gemini', api_key: 'gm-key', activo: true });
  assert.equal(await svc.preguntar(admin, 'Hola'), 'Hola desde Gemini');
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'gm-key');

  svc.guardarConfig(admin, { proveedor: 'openai', api_key: 'oa-key', activo: true });
  assert.equal(await svc.preguntar(admin, 'Hola'), 'Hola desde OpenAI');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer oa-key');

  svc.guardarConfig(admin, { proveedor: 'anthropic', api_key: 'cl-key', activo: true });
  assert.equal(await svc.preguntar(admin, 'Hola'), 'Hola desde Claude');
  assert.equal(calls[2].init.headers['x-api-key'], 'cl-key');

  // Ya van 3 consultas del usuario 1 en el minuto; 3 más alcanzan el límite de 6 y la 7ma falla.
  await svc.preguntar(admin, '4');
  await svc.preguntar(admin, '5');
  await svc.preguntar(admin, '6');
  await assert.rejects(() => svc.preguntar(admin, '7'), /Demasiadas consultas/);
});
