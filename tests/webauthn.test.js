import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import * as authSvc from '../src/modules/base/services/authService.js';
import * as waSvc from '../src/modules/base/services/webauthnService.js';
import { encryptSecret } from '../src/core/cryptoVault.js';
import { generateTotpSecret } from '../src/modules/base/services/totpService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as prodInventarioSvc from '../src/modules/inventario/services/productoService.js';
import { defaultProduccionService } from '../src/modules/mrp/services/produccionService.js';
import { defaultSelloService } from '../src/modules/mrp/services/selloService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const usuarioRepo = new BaseRepository({ table: 'usuarios' });
const reqFake = { headers: { host: 'localhost:3000' } };
const RP_ID = 'localhost';
const ORIGIN = 'http://localhost:3000';

// ── CBOR mínimo para construir respuestas de un autenticador virtual ──
function cborHead(major, val) {
  if (val < 24) return Buffer.from([(major << 5) | val]);
  if (val < 256) return Buffer.from([(major << 5) | 24, val]);
  if (val < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(val, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(val, 1); return b;
}
function cborEnc(v) {
  if (typeof v === 'number') return v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([cborHead(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([cborHead(3, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([cborHead(4, v.length), ...v.map(cborEnc)]);
  if (v instanceof Map) return Buffer.concat([cborHead(5, v.size), ...[...v.entries()].flatMap(([k, val]) => [cborEnc(k), cborEnc(val)])]);
  throw new Error('tipo no soportado en encoder de test');
}
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; };
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
const b64 = (buf) => Buffer.from(buf).toString('base64url');

function crearAuthVirtual() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(32);
  const cose = new Map([
    [1, 2], [3, -7], [-1, 1],
    [-2, Buffer.from(jwk.x, 'base64url')],
    [-3, Buffer.from(jwk.y, 'base64url')],
  ]);
  return { credId, cose, privateKey };
}

function clientDataBuf(type, challengeBuf) {
  return Buffer.from(JSON.stringify({ type, challenge: b64(challengeBuf), origin: ORIGIN, crossOrigin: false }), 'utf8');
}

function registroDe(auth, challengeBuf) {
  const credIdLen = Buffer.alloc(2); credIdLen.writeUInt16BE(auth.credId.length, 0);
  const authData = Buffer.concat([
    sha256(RP_ID), Buffer.from([0x45]), u32(0), Buffer.alloc(16), credIdLen, auth.credId, cborEnc(auth.cose),
  ]);
  const attObj = cborEnc(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  return {
    id: b64(auth.credId),
    rawId: b64(auth.credId),
    type: 'public-key',
    response: {
      attestationObject: b64(attObj),
      clientDataJSON: b64(clientDataBuf('webauthn.create', challengeBuf)),
    },
  };
}

function asercionDe(auth, challengeBuf, { signCount = 1, flags = 0x05 } = {}) {
  const authData = Buffer.concat([sha256(RP_ID), Buffer.from([flags]), u32(signCount)]);
  const cd = clientDataBuf('webauthn.get', challengeBuf);
  const sig = crypto.sign('sha256', Buffer.concat([authData, sha256(cd)]), auth.privateKey);
  return {
    id: b64(auth.credId),
    rawId: b64(auth.credId),
    type: 'public-key',
    response: {
      authenticatorData: b64(authData),
      clientDataJSON: b64(cd),
      signature: b64(sig),
    },
  };
}

test('WebAuthn: registro de passkey, login 2FA, anti-clonación y passwordless', async () => {
  await withIsolatedDb(() => {
    authSvc.setupInitialAdmin({ username: 'admin_wa', nombre: 'Admin WA', password: 'Password123!' });
    const grupoId = authSvc.createGrupo({ nombre: 'Operadores WA', permisos: ['ventas.ver'] });
    const userId = authSvc.createUsuario({
      username: 'operador_wa',
      nombre: 'Operador WA',
      password: 'UserPass123!',
      grupo_id: grupoId,
      activo: 1,
    });

    const auth = crearAuthVirtual();

    // Registro: opciones -> credencial -> alta.
    const opciones = waSvc.opcionesRegistroWebauthn({ id: userId, username: 'operador_wa', nombre: 'Operador WA' }, reqFake);
    const credReg = registroDe(auth, waSvc.b64urlToBuffer(opciones.options.challenge));
    const alta = waSvc.verificarRegistroWebauthn({ id: userId }, { challengeId: opciones.challengeId, credential: credReg, nombre: 'YubiKey escritorio' }, reqFake);
    assert.equal(alta.credential_id, b64(auth.credId));
    assert.equal(waSvc.contarCredencialesUsuario(userId), 1);
    assert.equal(waSvc.listarCredenciales(userId)[0].nombre, 'YubiKey escritorio');

    // Segundo registro de la misma llave: rechazado.
    const opciones2 = waSvc.opcionesRegistroWebauthn({ id: userId, username: 'operador_wa', nombre: 'Operador WA' }, reqFake);
    assert.throws(
      () => waSvc.verificarRegistroWebauthn({ id: userId }, { challengeId: opciones2.challengeId, credential: registroDe(auth, waSvc.b64urlToBuffer(opciones2.options.challenge)) }, reqFake),
      /ya está registrada/
    );

    // Login 2FA: desafío de login -> opciones -> assertion verifica.
    const desafio = waSvc.crearDesafioLoginWebauthn(userId, reqFake);
    assert.equal(desafio.disponible, true);
    const opLogin = waSvc.opcionesLoginWebauthn({ challengeId: desafio.challengeId, req: reqFake });
    const asercion = asercionDe(auth, waSvc.b64urlToBuffer(opLogin.options.challenge), { signCount: 1 });
    const verif = waSvc.verificarAssertionWebauthn({ challengeId: opLogin.challengeId, assertion: asercion, purpose: 'login-2fa' });
    assert.equal(verif.usuarioId, userId);

    // Anti-clonación: mismo signCount con un desafío nuevo -> rechazado.
    const opLogin2 = waSvc.opcionesLoginWebauthn({ req: reqFake });
    const clon = asercionDe(auth, waSvc.b64urlToBuffer(opLogin2.options.challenge), { signCount: 1 });
    assert.throws(
      () => waSvc.verificarAssertionWebauthn({ challengeId: opLogin2.challengeId, assertion: clon, purpose: 'login-passkey', requireUV: true }),
      /contador/
    );

    // Passwordless válido (con UV) e inválido sin UV.
    const opPasskey = waSvc.opcionesLoginWebauthn({ req: reqFake });
    const sinUv = asercionDe(auth, waSvc.b64urlToBuffer(opPasskey.options.challenge), { signCount: 5, flags: 0x01 });
    assert.throws(
      () => waSvc.verificarAssertionWebauthn({ challengeId: opPasskey.challengeId, assertion: sinUv, purpose: 'login-passkey', requireUV: true }),
      /verificó identidad/
    );
    const opPasskey2 = waSvc.opcionesLoginWebauthn({ req: reqFake });
    const conUv = asercionDe(auth, waSvc.b64urlToBuffer(opPasskey2.options.challenge), { signCount: 6, flags: 0x05 });
    assert.equal(
      waSvc.verificarAssertionWebauthn({ challengeId: opPasskey2.challengeId, assertion: conUv, purpose: 'login-passkey', requireUV: true }).usuarioId,
      userId
    );

    // Integración login: con TOTP activo, el login anuncia passkey disponible.
    usuarioRepo.update(Number(userId), {
      totp_secret_enc: encryptSecret(generateTotpSecret()),
      totp_activo: 1,
      totp_recovery_hashes: '[]',
    });
    const loginOut = authSvc.login({ username: 'operador_wa', password: 'UserPass123!' }, reqFake);
    assert.equal(loginOut.needsTotp, true);
    assert.equal(loginOut.webauthnDisponible, true);
    assert.ok(loginOut.webauthnChallengeId);

    // Sesión tras verificar la assertion (camino de la ruta HTTP).
    const opLogin3 = waSvc.opcionesLoginWebauthn({ challengeId: loginOut.webauthnChallengeId, req: reqFake });
    const asercion3 = asercionDe(auth, waSvc.b64urlToBuffer(opLogin3.options.challenge), { signCount: 7 });
    const verif3 = waSvc.verificarAssertionWebauthn({ challengeId: opLogin3.challengeId, assertion: asercion3, purpose: 'login-2fa' });
    const sesion = authSvc.completarSesionPorId(verif3.usuarioId, reqFake);
    assert.equal(sesion.user.username, 'operador_wa');
    assert.ok(sesion.token);

    // Revocar la credencial la deja inutilizable.
    assert.equal(waSvc.revocarCredencial(userId, alta.id), true);
    assert.equal(waSvc.contarCredencialesUsuario(userId), 0);
  });
});

test('Firma por firmante: sello de orden firmado con passkey del usuario', async () => {
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_firma', nombre: 'Admin Firma', password: 'Password123!' });
    const pltId = prodInventarioSvc.createPlantilla({
      nombre: 'Zapato Firma', codigo: 'ZF', udm: 'pares', se_fabrica: true, se_compra: false, se_vende: true, costo: 500, precio: 1500,
    });
    const prod = prodInventarioSvc.listProductos({ plantilla_id: pltId })[0];
    const ordenId = defaultProduccionService.createOrden({
      plantilla_id: pltId, fecha_inicio: '2026-01-01',
      lineas: [{ producto_id: prod.id, cantidad: 10 }],
    }, admin.user);

    const auth = crearAuthVirtual();
    const opcionesReg = waSvc.opcionesRegistroWebauthn({ id: admin.user.id, username: 'admin_firma', nombre: 'Admin Firma' }, reqFake);
    const alta = waSvc.verificarRegistroWebauthn(
      { id: admin.user.id },
      { challengeId: opcionesReg.challengeId, credential: registroDe(auth, waSvc.b64urlToBuffer(opcionesReg.options.challenge)), nombre: 'Llave admin' },
      reqFake
    );

    const opcionesFirma = defaultSelloService.opcionesFirmaPasskey({
      entidadTipo: 'orden_produccion', entidadId: ordenId, user: admin.user, req: reqFake,
    });
    const asercion = asercionDe(auth, waSvc.b64urlToBuffer(opcionesFirma.options.challenge), { signCount: 1 });
    const sello = defaultSelloService.firmarConPasskey({
      entidadTipo: 'orden_produccion',
      entidadId: ordenId,
      user: admin.user,
      challengeId: opcionesFirma.challengeId,
      assertion: asercion,
    });
    assert.equal(sello.firmante_tipo, 'usuario');
    assert.equal(Number(sello.firmante_id), Number(admin.user.id));
    assert.equal(Number(sello.credencial_webauthn_id), Number(alta.id));
    assert.ok(sello.webauthn_signature);

    const verif = defaultSelloService.verificarSello(sello.id, admin.user);
    assert.equal(verif.vigente, true);
    assert.equal(verif.firma_valida, true);
    assert.equal(verif.firma_webauthn_valida, true);

    // Manipulación posterior: el sello dual deja de coincidir.
    const ordenLineaRepo = new BaseRepository({ model: MODELS.orden_lineas });
    const linea = ordenLineaRepo.query().where('orden_id', ordenId).get();
    ordenLineaRepo.update(linea.id, { cantidad: 999 });
    const trasManipular = defaultSelloService.verificarSello(sello.id, admin.user);
    assert.equal(trasManipular.payload_coincide, false);
    assert.equal(trasManipular.vigente, false);
  });
});
