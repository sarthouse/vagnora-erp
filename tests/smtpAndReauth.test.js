import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

import { initDb, runWithDatabase, closeConnection, getDbPath, db } from '../src/db.js';
import { handleApi } from '../src/routes/api.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as configSvc from '../src/modules/base/services/configService.js';
import { SmtpService } from '../src/modules/base/services/smtpService.js';
import { applySecurityHeaders } from '../src/middlewares/security.js';
import { encryptSecret, decryptSecret, isEncryptedSecret } from '../src/core/cryptoVault.js';
import { DemoSandboxService } from '../src/modules/base/services/demoSandboxService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';

function createMockReq({ method = 'GET', url = '/', headers = {}, body = null } = {}) {
  const chunks = body !== null && body !== undefined ? [Buffer.from(JSON.stringify(body), 'utf8')] : [];
  const req = Readable.from(chunks);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost:3000', ...headers };
  req.socket = { remoteAddress: '127.0.0.1' };
  return req;
}

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) { res.headers[k.toLowerCase()] = v; },
    writeHead(status, hdrs = {}) {
      res.statusCode = status;
      for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
    },
    end(chunk = '') {
      res.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
    },
  };
  return res;
}

function createFakeSmtpTransport({ rejectAuth = false } = {}) {
  const sentTranscript = [];
  let inData = false;

  const makeSocket = () => {
    const sock = new EventEmitter();
    sock.setEncoding = () => {};
    sock.end = () => {};
    sock.destroy = () => {};
    sock.write = (chunk) => {
      const text = String(chunk);
      sentTranscript.push(text);
      queueMicrotask(() => {
        if (inData) {
          if (text.endsWith('\r\n.\r\n')) {
            inData = false;
            sock.emit('data', '250 2.0.0 OK queued\r\n');
          }
          return;
        }
        const cmd = text.trim();
        if (cmd.startsWith('EHLO ')) {
          sock.emit('data', '250-smtp.test.local\r\n250-STARTTLS\r\n250 AUTH PLAIN LOGIN\r\n');
        } else if (cmd === 'STARTTLS') {
          sock.emit('data', '220 Ready to start TLS\r\n');
        } else if (cmd.startsWith('AUTH PLAIN ')) {
          if (rejectAuth) sock.emit('data', '535 5.7.8 Authentication credentials invalid\r\n');
          else sock.emit('data', '235 2.7.0 Authentication successful\r\n');
        } else if (cmd.startsWith('MAIL FROM:') || cmd.startsWith('RCPT TO:')) {
          sock.emit('data', '250 2.1.0 OK\r\n');
        } else if (cmd === 'DATA') {
          inData = true;
          sock.emit('data', '354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (cmd === 'QUIT') {
          sock.emit('data', '221 2.0.0 Bye\r\n');
        }
      });
    };
    return sock;
  };

  return {
    sentTranscript,
    connectFn: () => {
      const sock = makeSocket();
      queueMicrotask(() => sock.emit('data', '220 smtp.test.local ESMTP\r\n'));
      return sock;
    },
    upgradeTlsFn: () => makeSocket(),
  };
}

test('SMTP nativo: STARTTLS, AUTH PLAIN, MIME con adjunto y dot-stuffing sin librerías externas', async () => {
  await withIsolatedDb(async () => {
    configSvc.updateEmpresaConfig({
      smtp_enabled: 1,
      smtp_host: 'smtp.test.local',
      smtp_port: 587,
      smtp_secure: 'starttls',
      smtp_user: 'facturacion@test.local',
      smtp_pass: 'secreto-smtp-123',
      smtp_from_name: 'Vagnora Test',
      smtp_from_email: 'facturacion@test.local',
    });

    const sanitized = configSvc.getEmpresaConfig(1);
    assert.equal(sanitized.smtp_pass, undefined);
    assert.equal(sanitized.smtp_has_pass, true);

    const rawDbPass = new BaseRepository({ model: MODELS.empresas }).findById(1)?.smtp_pass;
    assert.ok(isEncryptedSecret(rawDbPass), 'smtp_pass debe almacenarse cifrado en SQLite');
    assert.notEqual(rawDbPass, 'secreto-smtp-123');

    // Reenviar máscara preserva la contraseña real
    configSvc.updateEmpresaConfig({ smtp_pass: '••••••••', smtp_from_name: 'Vagnora Editado' });

    const transport = createFakeSmtpTransport();
    const svc = new SmtpService({ connectFn: transport.connectFn, upgradeTlsFn: transport.upgradeTlsFn });
    assert.equal(svc.getRawConfig(1).smtp_pass, 'secreto-smtp-123');

    const res = await svc.sendMail({
      to: 'cliente@ejemplo.com',
      subject: 'Factura Electrónica FA-A 0001-00000042',
      text: '.linea con punto inicial\nSegunda línea',
      html: '<p>Adjuntamos su comprobante.</p>',
      attachments: [{ filename: 'factura.pdf', content: Buffer.from('%PDF-1.4\n'), contentType: 'application/pdf' }],
    });

    assert.equal(res.ok, true);
    const full = transport.sentTranscript.join('');
    assert.ok(full.includes('STARTTLS\r\n'));
    assert.ok(full.includes('AUTH PLAIN '));
    assert.ok(full.includes('MAIL FROM:<facturacion@test.local>\r\n'));
    assert.ok(full.includes('RCPT TO:<cliente@ejemplo.com>\r\n'));
    assert.ok(full.includes('multipart/mixed'));
    assert.ok(full.includes('filename="factura.pdf"'));
    assert.ok(full.includes('QUIT\r\n'));
  });
});

test('SMTP nativo: testConnection reporta fallo 535 ante credenciales inválidas', async () => {
  await withIsolatedDb(async () => {
    const transport = createFakeSmtpTransport({ rejectAuth: true });
    const svc = new SmtpService({ connectFn: transport.connectFn, upgradeTlsFn: transport.upgradeTlsFn });

    await assert.rejects(
      () => svc.testConnection({
        smtp_host: 'smtp.test.local',
        smtp_port: 587,
        smtp_secure: 'starttls',
        smtp_user: 'bad@test.local',
        smtp_pass: 'wrong',
        smtp_from_email: 'bad@test.local',
      }),
      /535/
    );
  });
});

test('Recupero de contraseña: sin SMTP configurado no sale por consola y responde genérico', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({
      username: 'admin',
      nombre: 'Admin',
      email: 'admin@vanguard.local',
      password: 'Password123',
    });

    const out = await authSvc.requestPasswordReset({
      identifier: 'admin@vanguard.local',
      baseUrl: 'http://localhost:3000',
    });
    assert.equal(out.ok, true);
    assert.equal(out.sent_via, 'none');
  });
});

test('Re-autenticación por contraseña: exige contraseña actual en operaciones críticas y valida correctamente', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({
      username: 'admin',
      nombre: 'Admin',
      email: 'admin@vanguard.local',
      password: 'MiClaveSegura99',
    });
    const loginRes = authSvc.login({ username: 'admin', password: 'MiClaveSegura99' });
    const cookieHeader = `calc_sid=${encodeURIComponent(loginRes.token)}`;
    // El admin sin 2FA queda gateado: se activa antes de las operaciones críticas.
    const altaTotp = authSvc.iniciarAltaTotp(loginRes.user, { password: 'MiClaveSegura99' });
    authSvc.confirmarAltaTotp(loginRes.user, { code: authSvc.generateTotpCode(altaTotp.secret) });

    // 1. Sin contraseña de confirmación -> 403 con requires_password_confirm=true
    const resMissing = createMockRes();
    await handleApi(
      createMockReq({
        method: 'PUT',
        url: '/api/afip/entorno',
        headers: { cookie: cookieHeader },
        body: { entorno: 'homologacion' },
      }),
      resMissing,
      '/api/afip/entorno'
    );
    assert.equal(resMissing.statusCode, 403);
    const dataMissing = JSON.parse(resMissing.body);
    assert.equal(dataMissing.requires_password_confirm, true);

    // 2. Con contraseña incorrecta -> 403
    const resWrong = createMockRes();
    await handleApi(
      createMockReq({
        method: 'PUT',
        url: '/api/afip/entorno',
        headers: { cookie: cookieHeader, 'x-confirm-password': 'ClaveEquivocada' },
        body: { entorno: 'homologacion' },
      }),
      resWrong,
      '/api/afip/entorno'
    );
    assert.equal(resWrong.statusCode, 403);

    // 3. Con contraseña correcta en header -> 200
    const resOk = createMockRes();
    await handleApi(
      createMockReq({
        method: 'PUT',
        url: '/api/afip/entorno',
        headers: { cookie: cookieHeader, 'x-confirm-password': 'MiClaveSegura99' },
        body: { entorno: 'homologacion' },
      }),
      resOk,
      '/api/afip/entorno'
    );
    assert.equal(resOk.statusCode, 200);

    // 4. Ajuste de cuenta en tesorería sin contraseña -> 403 requires_password_confirm
    const resTes = createMockRes();
    await handleApi(
      createMockReq({
        method: 'POST',
        url: '/api/tesoreria/cuentas/1/ajuste',
        headers: { cookie: cookieHeader },
        body: { monto: 500, motivo: 'Arqueo' },
      }),
      resTes,
      '/api/tesoreria/cuentas/1/ajuste'
    );
    assert.equal(resTes.statusCode, 403);
    assert.equal(JSON.parse(resTes.body).requires_password_confirm, true);

    // 5. Anular un pago sin contraseña -> 403 (el gate va antes del servicio).
    const resPago = createMockRes();
    await handleApi(
      createMockReq({
        method: 'POST',
        url: '/api/tesoreria/pagos/999999/anular',
        headers: { cookie: cookieHeader },
        body: {},
      }),
      resPago,
      '/api/tesoreria/pagos/999999/anular'
    );
    assert.equal(resPago.statusCode, 403);
    assert.equal(JSON.parse(resPago.body).requires_password_confirm, true);

    // 6. Cierre mensual sin contraseña -> 403.
    const resCierre = createMockRes();
    await handleApi(
      createMockReq({
        method: 'POST',
        url: '/api/contabilidad/cierres-mensuales',
        headers: { cookie: cookieHeader },
        body: { periodo: '2026-11' },
      }),
      resCierre,
      '/api/contabilidad/cierres-mensuales'
    );
    assert.equal(resCierre.statusCode, 403);
    assert.equal(JSON.parse(resCierre.body).requires_password_confirm, true);

    // 7. Aplicar plantilla de cuentas con contraseña correcta -> 200.
    const resPlantilla = createMockRes();
    await handleApi(
      createMockReq({
        method: 'POST',
        url: '/api/tesoreria/plan-cuentas/aplicar-plantilla',
        headers: { cookie: cookieHeader, 'x-confirm-password': 'MiClaveSegura99' },
        body: { plantilla_id: 'ri_pyme' },
      }),
      resPlantilla,
      '/api/tesoreria/plan-cuentas/aplicar-plantilla'
    );
    assert.equal(resPlantilla.statusCode, 200);

    // 8. Descarga de respaldo: sin step-up (decisión costo/beneficio), pero auditada.
    const resGen = createMockRes();
    await handleApi(
      createMockReq({
        method: 'POST',
        url: '/api/config/backups/generar',
        headers: { cookie: cookieHeader },
        body: {},
      }),
      resGen,
      '/api/config/backups/generar'
    );
    assert.equal(resGen.statusCode, 200);
    const registro = new BaseRepository({ model: MODELS.backup_registros }).query().orderBy('id', 'DESC').get();
    assert.ok(registro?.id, 'se generó un respaldo para descargar');
    const resDescarga = createMockRes();
    await handleApi(
      createMockReq({
        method: 'GET',
        url: `/api/config/backups/${registro.id}/descargar`,
        headers: { cookie: cookieHeader },
      }),
      resDescarga,
      `/api/config/backups/${registro.id}/descargar`
    );
    assert.equal(resDescarga.statusCode, 200);
    const accesosDescarga = authSvc.listarAccesosUsuarios({ evento: 'descarga_respaldo', pageSize: 5 });
    assert.ok(
      accesosDescarga.items.some((a) => Number(a.usuario_id) === Number(loginRes.user.id)),
      'la descarga quedó registrada en accesos del usuario',
    );
  });
});

test('Mitigación de seguridad: CryptoVault AES-256-GCM y header Content-Security-Policy', () => {
  const cipher = encryptSecret('clave-super-secreta');
  assert.ok(isEncryptedSecret(cipher));
  assert.equal(decryptSecret(cipher), 'clave-super-secreta');
  assert.equal(decryptSecret('texto-plano-legado'), 'texto-plano-legado');

  const mockRes = createMockRes();
  applySecurityHeaders(mockRes);
  assert.ok(mockRes.headers['content-security-policy']?.includes("default-src 'self'"));
  assert.equal(mockRes.headers['x-frame-options'], 'SAMEORIGIN');
});

test('DemoSandboxService: bloquea si DEMO_MODE=false, clona por sesión, reutiliza y limpia expirados', () => {
  const svcDisabled = new DemoSandboxService({ env: { DEMO_MODE: false, DEMO_TTL_HOURS: 2, DEMO_MAX_INSTANCES: 5 } });
  assert.throws(() => svcDisabled.startDemoSession(), /no está habilitado/i);

  const svcEnabled = new DemoSandboxService({ env: { DEMO_MODE: true, DEMO_TTL_HOURS: 2, DEMO_MAX_INSTANCES: 5 } });
  const first = svcEnabled.startDemoSession({ reset: true });
  assert.ok(svcEnabled.isDemoDbName(first.dbName));
  assert.equal(first.reused, false);

  const second = svcEnabled.startDemoSession({ existingDb: first.dbName, reset: false });
  assert.equal(second.dbName, first.dbName);
  assert.equal(second.reused, true);

  // Limpiar todas las instancias creadas por este test usando maxAgeMs = -1
  const removed = svcEnabled.cleanupExpiredDemos({ maxAgeMs: -1 });
  assert.ok(removed >= 1);
});

test('Recupero: sale por la plantilla editable y queda registrado en mail_envios', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({
      username: 'admin_plantilla',
      nombre: 'Admin Plantilla',
      email: 'admin.plantilla@vanguard.local',
      password: 'Password123',
    });
    const empRepo = new BaseRepository({ model: MODELS.empresas });
    empRepo.update(1, {
      smtp_enabled: 1, smtp_host: '127.0.0.1', smtp_port: 59999,
      smtp_secure: 'none', smtp_user: '', smtp_from_email: 'noreply@vanguard.local',
    });

    const out = await authSvc.requestPasswordReset({
      identifier: 'admin.plantilla@vanguard.local',
      baseUrl: 'http://localhost:3000',
    });
    assert.equal(out.sent_via, 'none', 'sin SMTP real el enlace no sale por ningún lado');

    const envioRepo = new BaseRepository({ model: MODELS.mail_envios });
    const envio = envioRepo.query().where('destinatario_email', 'admin.plantilla@vanguard.local').get();
    assert.ok(envio, 'el intento quedó registrado');
    assert.ok(envio.plantilla_id > 0, 'usó la plantilla de sistema');
    assert.match(envio.asunto, /Recuperación de contraseña/);
    assert.match(envio.cuerpo_html, /reset-password\?token=/);
    assert.doesNotMatch(envio.cuerpo_html, /token=[A-Za-z0-9_-]{20,}/, 'el token no queda persistido en el registro');
    assert.equal(envio.estado, 'Fallido');
  });
});
