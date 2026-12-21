import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { PushService } from '../src/modules/mensajes/services/pushService.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const deB64u = (str) => Buffer.from(String(str), 'base64url');
const PREFIJO_SPKI = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');

function puntoCrudo(clavePublica) {
  const der = clavePublica.export({ type: 'spki', format: 'der' });
  return der.subarray(der.length - 65);
}

test('Web Push: el payload aes128gcm se descifra con la clave del navegador', () => {
  const receptor = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const uaPublica = puntoCrudo(receptor.publicKey);
  const authSecreto = crypto.randomBytes(16);
  const sub = { p256dh: b64u(uaPublica), auth: b64u(authSecreto) };

  const svc = new PushService({ subRepo: null, cfgRepo: null });
  const cuerpo = svc._cifrar(JSON.stringify({ title: 'Hola', body: 'mensaje' }), sub);

  const salt = cuerpo.subarray(0, 16);
  const tamRegistro = cuerpo.readUInt32BE(16);
  const largoId = cuerpo[20];
  const efimeraPub = cuerpo.subarray(21, 21 + largoId);
  const cifrado = cuerpo.subarray(21 + largoId);
  assert.equal(tamRegistro, 4096);
  assert.equal(largoId, 65);

  const claveEfimera = crypto.createPublicKey({
    key: Buffer.concat([PREFIJO_SPKI, efimeraPub]),
    format: 'der',
    type: 'spki',
  });
  const secreto = crypto.diffieHellman({ privateKey: receptor.privateKey, publicKey: claveEfimera });
  const infoContexto = Buffer.concat([Buffer.from('WebPush: info\x00'), uaPublica, efimeraPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secreto, salt, infoContexto, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm', 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce', 12));

  const tag = cifrado.subarray(cifrado.length - 16);
  const descifrador = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  descifrador.setAuthTag(tag);
  const plano = Buffer.concat([
    descifrador.update(cifrado.subarray(0, cifrado.length - 16)),
    descifrador.final(),
  ]);
  assert.equal(plano[plano.length - 1], 2);
  const payload = JSON.parse(plano.subarray(0, plano.length - 1).toString('utf8'));
  assert.equal(payload.title, 'Hola');
  assert.equal(payload.body, 'mensaje');
});
