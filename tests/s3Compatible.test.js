import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { construirUrlS3, signSigV4 } from '../src/core/s3SigV4.js';
import { cifrarBufferBackup, descifrarBufferBackup, esBackupCifrado } from '../src/core/backupCrypto.js';
import { S3CompatibleService } from '../src/modules/base/services/s3CompatibleService.js';
import { DriveBackupService } from '../src/modules/base/services/driveBackupService.js';

const SECRET = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
const AHORA = new Date('2015-08-30T12:36:00Z');

test('SigV4: firma determinística con Authorization, x-amz-date y content-sha256 en estilos path y virtual', () => {
  const urlPath = construirUrlS3({ endpoint: 'https://s3.example.com', bucket: 'mi-bucket', key: 'backups/a b.zip', urlStyle: 'path' });
  assert.equal(urlPath, 'https://s3.example.com/mi-bucket/backups/a%20b.zip');
  const urlVirtual = construirUrlS3({ endpoint: 'https://s3.example.com', bucket: 'mi-bucket', key: 'backups/a b.zip', urlStyle: 'virtual' });
  assert.equal(urlVirtual, 'https://mi-bucket.s3.example.com/backups/a%20b.zip');

  const firmar = (url) => signSigV4({
    method: 'PUT', url, body: Buffer.from('hola'), region: 'us-east-1',
    accessKeyId: 'AKIDEXAMPLE', secretAccessKey: SECRET, ahora: AHORA,
  });
  const h1 = firmar(urlPath);
  const h2 = firmar(urlPath);
  assert.equal(h1.authorization, h2.authorization, 'misma entrada, misma firma');
  assert.match(h1.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20150830\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  assert.equal(h1['x-amz-date'], '20150830T123600Z');
  assert.equal(h1['x-amz-content-sha256'], crypto.createHash('sha256').update('hola').digest('hex'));
  assert.equal(h1.host, 's3.example.com');

  const hv = firmar(urlVirtual);
  assert.equal(hv.host, 'mi-bucket.s3.example.com');
  assert.notEqual(hv.authorization, h1.authorization, 'la URL virtual firma distinto host');
});

test('AES-256-GCM: round-trip, header mágico y error ante clave incorrecta o buffer alterado', () => {
  const plano = Buffer.from('contenido del zip de respaldo');
  const cifrado = cifrarBufferBackup(plano, 'secreto-de-prueba');
  assert.ok(esBackupCifrado(cifrado));
  assert.ok(!cifrado.equals(plano));
  assert.deepEqual(descifrarBufferBackup(cifrado, 'secreto-de-prueba'), plano);
  assert.throws(() => descifrarBufferBackup(cifrado, 'clave-equivocada'), /No se pudo descifrar/);
  const alterado = Buffer.from(cifrado);
  alterado[alterado.length - 1] ^= 0xff;
  assert.throws(() => descifrarBufferBackup(alterado, 'secreto-de-prueba'), /No se pudo descifrar/);
  assert.throws(() => descifrarBufferBackup(plano, 'secreto-de-prueba'), /no es un backup cifrado/);
});

test('s3CompatibleService: config cifrada, put/list/delete con mock y retención remota', async () => {
  await withIsolatedDb(async () => {
    const llamadas = [];
    let objetos = [
      { key: 'backups/viejo-1.zip.enc', lastModified: '2026-12-01T00:00:00.000Z', size: 10 },
      { key: 'backups/viejo-2.zip.enc', lastModified: '2026-12-10T00:00:00.000Z', size: 10 },
      { key: 'backups/viejo-3.zip.enc', lastModified: '2026-12-15T00:00:00.000Z', size: 10 },
      { key: 'backups/viejo-4.zip.enc', lastModified: '2026-12-20T00:00:00.000Z', size: 10 },
    ];
    const fetchMock = async (url, opts = {}) => {
      llamadas.push({ url: String(url), method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body });
      const u = String(url);
      if ((opts.method || 'GET') === 'PUT') {
        objetos.push({ key: decodeURIComponent(new URL(u).pathname.split('/').slice(2).join('/')), lastModified: new Date().toISOString(), size: opts.body?.length || 0 });
        return { ok: true, status: 200, text: async () => '' };
      }
      if ((opts.method || 'GET') === 'DELETE') {
        const key = decodeURIComponent(new URL(u).pathname.split('/').slice(2).join('/'));
        objetos = objetos.filter((o) => o.key !== key);
        return { ok: true, status: 204, text: async () => '' };
      }
      const xml = `<?xml version="1.0"?><ListBucketResult>${objetos.map((o) => `<Contents><Key>${o.key}</Key><LastModified>${o.lastModified}</LastModified><Size>${o.size}</Size></Contents>`).join('')}</ListBucketResult>`;
      return { ok: true, status: 200, text: async () => xml };
    };

    const svc = new S3CompatibleService({ fetchFn: fetchMock });
    svc.saveConfig({
      activo: 1, endpoint: 'https://s3.example.com', region: 'auto', bucket: 'mi-bucket',
      prefix: 'backups', url_style: 'path',
      access_key_id: 'AKIA-TEST', secret_access_key: 'SECRET-TEST',
      cifrar_backup: 1, retencion_cantidad: 2,
    });

    const fila = new BaseRepository({ model: MODELS.s3_config }).query().get();
    assert.ok(fila.access_key_id_enc.startsWith('enc:v1:'));
    assert.ok(fila.secret_access_key_enc.startsWith('enc:v1:'));
    const publica = svc.getConfig();
    assert.equal(publica.access_key_id, '••••••••');
    assert.equal(publica.secret_access_key_enc, undefined);
    assert.equal(publica.configurado, true);

    const cfg = svc._filaConfig();
    await svc.putObject(cfg, 'backups/nuevo.zip.enc', Buffer.from('datos'), 'application/octet-stream');
    const put = llamadas.find((l) => l.method === 'PUT');
    assert.ok(put.headers.authorization.startsWith('AWS4-HMAC-SHA256'));
    assert.equal(put.headers['x-amz-content-sha256'], crypto.createHash('sha256').update('datos').digest('hex'));

    const listado = await svc.listObjectsV2(cfg, 'backups');
    assert.equal(listado.length, 5);
    assert.equal(listado[0].key, 'backups/nuevo.zip.enc', 'ordenado por fecha desc: el recién subido va primero');

    await svc._retencionRemota(cfg);
    assert.equal(objetos.length, 2, 'la retención deja solo los 2 más nuevos');
    assert.ok(!objetos.some((o) => o.key === 'backups/viejo-1.zip.enc'));

    assert.deepEqual(await svc.probarConexion(), { ok: true });
  });
});

test('Integración generarBackup: sube el ZIP cifrado a S3 y registra destino s3 sin perder el local', async () => {
  await withIsolatedDb(async () => {
    const subidas = [];
    const fetchMock = async (url, opts = {}) => {
      if ((opts.method || 'GET') === 'PUT') {
        subidas.push({ url: String(url), body: opts.body });
        return { ok: true, status: 200, text: async () => '' };
      }
      return { ok: true, status: 200, text: async () => '<ListBucketResult></ListBucketResult>' };
    };
    const s3 = new S3CompatibleService({ fetchFn: fetchMock });
    s3.saveConfig({
      activo: 1, endpoint: 'https://s3.example.com', bucket: 'mi-bucket', prefix: 'respaldos',
      access_key_id: 'AKIA-TEST', secret_access_key: 'SECRET-TEST', cifrar_backup: 1, retencion_cantidad: 7,
    });

    const drive = new DriveBackupService({ s3Service: s3 });
    const registro = await drive.generarBackup({ subirADrive: false });
    assert.equal(registro.estado, 'ok');
    assert.equal(registro.destino, 's3');
    assert.ok(String(registro.drive_file_id).startsWith('respaldos/'));
    assert.ok(String(registro.archivo_nombre).endsWith('.zip.enc'));
    assert.equal(subidas.length, 1);
    assert.ok(esBackupCifrado(Buffer.from(subidas[0].body)), 'el objeto subido va cifrado');
  });
});
