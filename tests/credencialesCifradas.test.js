import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { saveWooConfig, getWooConfig, wooFetch } from '../src/modules/woocommerce/services/wooService.js';
import { saveMeliConfig, getMeliConfig, getValidAccessToken } from '../src/modules/mercadolibre/services/meliService.js';
import { MercadoPagoService, getMpConfig, saveMpConfig } from '../src/modules/mercadopago/services/mpService.js';

const wooConfigRepo = new BaseRepository({ model: MODELS.woo_config });
const meliConfigRepo = new BaseRepository({ model: MODELS.meli_config });
const mpConfigRepo = new BaseRepository({ model: MODELS.mp_config });

async function conFetchStub(stub, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test('Woo: credenciales cifradas en DB, mascara al leer y guardado con mascara conserva el secreto', async () => {
  await withIsolatedDb(async () => {
    saveWooConfig({
      crear_tienda: true, nombre_tienda: 'Tienda Cifrada', store_url: 'https://tienda.test',
      consumer_key: 'ck_clave_123', consumer_secret: 'cs_secreto_456', activo: 1,
    });
    const fila = wooConfigRepo.query().get();
    assert.ok(fila.consumer_key.startsWith('enc:v1:'), 'consumer_key cifrada');
    assert.ok(fila.consumer_secret.startsWith('enc:v1:'), 'consumer_secret cifrado');
    assert.ok(!fila.consumer_secret.includes('cs_secreto_456'));
    const cifradoPrevio = fila.consumer_secret;

    const masked = getWooConfig();
    assert.ok(masked.consumer_secret.includes('****') && !masked.consumer_secret.includes('cs_secreto'));
    const unmasked = getWooConfig({ unmask: true });
    assert.equal(unmasked.consumer_key, 'ck_clave_123');
    assert.equal(unmasked.consumer_secret, 'cs_secreto_456');

    saveWooConfig({ consumer_key: masked.consumer_key, consumer_secret: masked.consumer_secret });
    const trasMascara = wooConfigRepo.query().get();
    assert.equal(trasMascara.consumer_secret, cifradoPrevio, 'el ciphertext no cambia al guardar la mascara');
    assert.equal(getWooConfig({ unmask: true }).consumer_secret, 'cs_secreto_456');
  });
});

test('Woo: legado en claro sigue funcionando y se re-cifra al guardar; el header Basic usa el valor descifrado', async () => {
  await withIsolatedDb(async () => {
    const id = wooConfigRepo.create({
      nombre_tienda: 'Legada', store_url: 'https://vieja.test',
      consumer_key: 'ck_legado', consumer_secret: 'cs_legado', activo: 1, es_default: 1,
    });
    assert.equal(getWooConfig({ unmask: true }).consumer_secret, 'cs_legado', 'el descifrado es retrocompatible');

    saveWooConfig({ tienda_id: id, store_url: 'https://vieja.test' });
    const fila = wooConfigRepo.findById(id);
    assert.ok(fila.consumer_secret.startsWith('enc:v1:'), 'se re-cifro al guardar');
    assert.equal(getWooConfig({ unmask: true }).consumer_secret, 'cs_legado');

    const calls = [];
    await conFetchStub(async (url, opts) => {
      calls.push({ url, opts });
      return { ok: true, status: 200, text: async () => '{}' };
    }, async () => {
      await wooFetch('/products', {});
    });
    const auth = calls[0].opts.headers.Authorization;
    assert.equal(
      Buffer.from(auth.replace('Basic ', ''), 'base64').toString('utf8'),
      'ck_legado:cs_legado',
    );
  });
});

test('MeLi: client_secret y tokens cifrados en DB, mascara al leer y mascara al guardar conserva', async () => {
  await withIsolatedDb(async () => {
    saveMeliConfig({
      crear_tienda: true, nombre_tienda: 'Tienda MeLi Cifrada', activo: 1,
      client_secret: 'meli-secret-1', access_token: 'meli-tok-1', refresh_token: 'meli-refresh-1',
    });
    const fila = meliConfigRepo.query().get();
    assert.ok(fila.client_secret.startsWith('enc:v1:'));
    assert.ok(fila.access_token.startsWith('enc:v1:'));
    assert.ok(fila.refresh_token.startsWith('enc:v1:'));
    assert.ok(!fila.access_token.includes('meli-tok-1'));
    const cifradoSecret = fila.client_secret;

    const masked = getMeliConfig();
    assert.ok(!masked.client_secret.includes('meli-secret'));
    assert.ok(!masked.access_token.includes('meli-tok'));
    const unmasked = getMeliConfig({ unmask: true });
    assert.equal(unmasked.client_secret, 'meli-secret-1');
    assert.equal(unmasked.access_token, 'meli-tok-1');
    assert.equal(unmasked.refresh_token, 'meli-refresh-1');

    saveMeliConfig({ client_secret: masked.client_secret, access_token: masked.access_token, refresh_token: masked.refresh_token });
    assert.equal(meliConfigRepo.query().get().client_secret, cifradoSecret, 'guardar la mascara no toca el secreto');
  });
});

test('MeLi: legado en claro funciona y el refresh OAuth guarda los tokens nuevos cifrados', async () => {
  await withIsolatedDb(async () => {
    const id = meliConfigRepo.create({
      nombre_tienda: 'Legada MeLi', activo: 1, es_default: 1,
      app_id: 'app-1', client_secret: 'secreto-legado', access_token: 'tok-legado',
      refresh_token: 'refresh-legado', seller_id: 123456,
      token_expires_at: new Date(Date.now() + 6 * 3600 * 1000).toISOString(), site_id: 'MLA',
    });

    // Legado en claro: el token valido sale tal cual.
    assert.equal(await getValidAccessToken({ cfg: meliConfigRepo.findById(id) }), 'tok-legado');

    // Refresh forzado: la API devuelve tokens nuevos y deben quedar cifrados.
    const tokenNuevo = await conFetchStub(async (url, opts) => {
      assert.ok(url.includes('/oauth/token'));
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'tok-nuevo', refresh_token: 'refresh-nuevo', expires_in: 21600 }),
      };
    }, async () => getValidAccessToken({ forceRefresh: true, cfg: meliConfigRepo.findById(id) }));
    assert.equal(tokenNuevo, 'tok-nuevo');

    const fila = meliConfigRepo.findById(id);
    assert.ok(fila.access_token.startsWith('enc:v1:'), 'access_token nuevo cifrado');
    assert.ok(fila.refresh_token.startsWith('enc:v1:'), 'refresh_token nuevo cifrado');
    assert.ok(!fila.access_token.includes('tok-nuevo'));
    const unmasked = getMeliConfig({ unmask: true });
    assert.equal(unmasked.access_token, 'tok-nuevo');
    assert.equal(unmasked.refresh_token, 'refresh-nuevo');
    assert.equal(unmasked.client_secret, 'secreto-legado', 'el secreto legado se lee via descifrado retrocompatible');
  });
});

test('MP: access_token cifrado en DB, mascara al leer, legado compatible y timeout en fetchImpl', async () => {
  await withIsolatedDb(async () => {
    saveMpConfig({ crear_cuenta: true, nombre_cuenta: 'Cuenta Cifrada', access_token: 'APP_USR-token-mp-999', activo: 1 });
    const fila = mpConfigRepo.query().get();
    assert.ok(fila.access_token.startsWith('enc:v1:'), 'access_token cifrado');
    assert.ok(!fila.access_token.includes('APP_USR-token-mp'));
    const cifradoPrevio = fila.access_token;

    const masked = getMpConfig();
    assert.equal(masked.has_access_token, true);
    assert.ok(!masked.access_token.includes('APP_USR'));
    assert.equal(getMpConfig({ unmask: true }).access_token, 'APP_USR-token-mp-999');

    saveMpConfig({ access_token: masked.access_token, nombre_cuenta: 'Cuenta Cifrada 2' });
    assert.equal(mpConfigRepo.query().get().access_token, cifradoPrevio, 'guardar la mascara conserva el ciphertext');

    const svc = new MercadoPagoService();
    assert.equal(svc._resolverToken(null, fila.id), 'APP_USR-token-mp-999');

    // Legado en claro: se resuelve y al guardar se re-cifra.
    const legadoId = mpConfigRepo.create({ nombre_cuenta: 'Legada MP', access_token: 'token-legado-mp', activo: 1 });
    assert.equal(svc._resolverToken(null, legadoId), 'token-legado-mp');
    saveMpConfig({ cuenta_id: legadoId, nombre_cuenta: 'Legada MP 2' });
    assert.ok(mpConfigRepo.findById(legadoId).access_token.startsWith('enc:v1:'));

    // Timeout por defecto del wrapper, respetando un signal del caller.
    const calls = [];
    await conFetchStub(async (url, opts) => {
      calls.push(opts);
      return { ok: true, status: 200, text: async () => '{}' };
    }, async () => {
      await svc.fetchImpl('https://api.mercadopago.com/x', { method: 'GET' });
      const ctrl = new AbortController();
      await svc.fetchImpl('https://api.mercadopago.com/y', { method: 'GET', signal: ctrl.signal });
      assert.equal(calls[1].signal, ctrl.signal, 'respeta el signal del caller');
    });
    assert.ok(calls[0].signal instanceof AbortSignal, 'el wrapper adjunta timeout de 30 s por defecto');
  });
});
