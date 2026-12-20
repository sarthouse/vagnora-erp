import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { PrintSpoolService, buildEscPosTicket } from '../src/modules/etiquetas/services/printSpoolService.js';
import { encodeCp850, parseHostPort, BrowserPdfAdapter } from '../src/modules/etiquetas/print/printerAdapters.js';
import { createLabelExporter, sanitizeZplField } from '../src/modules/etiquetas/print/labelExporters.js';

const jobRepo = new BaseRepository({ model: MODELS.print_jobs });

test('Spool honesto: sin impresora no queda COMPLETADO y browser no miente sent', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_spool', nombre: 'Admin Spool', password: 'Password123!' });
    const svc = new PrintSpoolService();
    const jobId = svc.encolarTrabajo({
      impresora_id: null, tipo_documento: 'etiqueta', lenguaje: 'ZPL', formato: '40x24', payload_raw: '^XA^XZ',
    }, admin.user).id;
    const res = await svc.procesarTrabajo(jobId, admin.user);
    assert.notEqual(res.job.estado, 'Completado');
    assert.equal(res.job.estado, 'Error');
    assert.ok(String(res.job.error_msg).includes('Sin impresora'));

    const browser = await new BrowserPdfAdapter().enviar('hola');
    assert.equal(browser.sent, false);
    assert.equal(browser.mode, 'browser');
    assert.equal(browser.listo_para_descarga, true);
  });
});

test('Spool: recuperarJobsHuerfanos rescata Imprimiendo y vence tras agotar reintentos', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_spool2', nombre: 'Admin Spool 2', password: 'Password123!' });
    const svc = new PrintSpoolService();
    const ok = svc.encolarTrabajo({ tipo_documento: 'etiqueta', lenguaje: 'ZPL', payload_raw: '^XA' }, admin.user).id;
    const vencido = svc.encolarTrabajo({ tipo_documento: 'etiqueta', lenguaje: 'ZPL', payload_raw: '^XA' }, admin.user).id;
    jobRepo.update(ok, { estado: 'Imprimiendo', reintentos: 0 });
    jobRepo.update(vencido, { estado: 'Imprimiendo', reintentos: 3 });

    const res = svc.recuperarJobsHuerfanos(3);
    assert.equal(res.recuperados, 1);
    assert.equal(res.vencidos, 1);
    assert.equal(jobRepo.findById(ok).estado, 'Pendiente');
    assert.equal(jobRepo.findById(vencido).estado, 'Error');

    // Reintentar desde Error está permitido por la máquina de estados.
    const retry = await svc.reintentarTrabajo(vencido, admin.user);
    assert.ok(retry.job);
    assert.notEqual(retry.job.estado, 'Completado');
  });
});

test('ESC_POS: createLabelExporter no cae a ZPL y guardar impresora rol etiqueta ESC_POS se rechaza', async () => {
  assert.throws(() => createLabelExporter('ESC_POS'), /no se imprimen en impresoras ESC\/POS/);
  assert.ok(createLabelExporter('ZPL'));

  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_spool3', nombre: 'Admin Spool 3', password: 'Password123!' });
    const svc = new PrintSpoolService();
    assert.throws(
      () => svc.saveImpresora({ nombre: 'Mal', rol: 'etiqueta', lenguaje: 'ESC_POS', driver: 'tcp_ip', destino: '192.168.0.10' }, admin.user),
      /no puede usar ESC\/POS/,
    );
  });
});

test('CP850: encodeCp850 convierte ñ/Ñ, acentos y ° sin UTF-8 crudo', () => {
  const buf = encodeCp850('Niño ÁÉÍ ÓÚ ° ¿ ¡ ü');
  assert.equal(buf[2], 0xA4, 'ñ -> CP850 0xA4');
  assert.ok(!buf.includes(0xC3), 'sin bytes UTF-8 de multibyte');
  assert.ok(buf.includes(0xF8), '° -> 0xF8');
  assert.ok(buf.includes(0xA8), '¿ -> 0xA8');
  assert.equal(encodeCp850('abc')[0], 0x61);
  assert.equal(encodeCp850('€')[0], 0x3F, 'fallback ?');
});

test('Ticket ESC/POS: ancho dinámico 58 vs 80 mm, ESC t 2 y cajón respetan formato', () => {
  const venta = { numero: 'FX-1', fecha: '2026-12-20', total: 100 };
  const lineas = [{ descripcion: 'Zapato', cantidad: 1, subtotal: 100 }];
  const t58 = buildEscPosTicket(venta, lineas, { nombre_fantasia: 'Tienda Ñandú' }, { anchoMm: 58 });
  const t80 = buildEscPosTicket(venta, lineas, { nombre_fantasia: 'Tienda Ñandú' }, { anchoMm: 80 });
  assert.ok(t58.includes('\x1Bt\x02'), 'ESC t 2 presente');
  const sep58 = t58.split('\n').find(l => l.startsWith('---'));
  const sep80 = t80.split('\n').find(l => l.startsWith('---'));
  assert.equal(sep58.length, 32);
  assert.equal(sep80.length, 42);
  // La ñ viaja como byte CP850 0xA4 (latin1), no como UTF-8.
  assert.ok(t80.includes('\xA5'), 'Ñ mayúscula viaja como byte CP850 0xA5');
});

test('Sanitización ZPL y parseo host:puerto (IPv4 e IPv6)', () => {
  assert.equal(sanitizeZplField('a^b~c\\d\ne\r\nf'), 'a b c d e f');
  assert.deepEqual(parseHostPort('192.168.0.10:9100'), { host: '192.168.0.10', port: 9100 });
  assert.deepEqual(parseHostPort('192.168.0.10', 9100), { host: '192.168.0.10', port: 9100 });
  assert.deepEqual(parseHostPort('[::1]:9100'), { host: '::1', port: 9100 });
  assert.deepEqual(parseHostPort('[2001:db8::1]:9101'), { host: '2001:db8::1', port: 9101 });
  assert.deepEqual(parseHostPort('impresora.local'), { host: 'impresora.local', port: 9100 });
});
