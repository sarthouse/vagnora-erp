import test from 'node:test';
import assert from 'node:assert/strict';
import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { assertValidPdf } from './helpers/assertPdf.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as tareaSvc from '../src/modules/proyectos/services/tareaService.js';
import { encodeQrMatrix } from '../src/core/print/qrEncoder.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';

test('qrEncoder genera matrices QR válidas para payloads fiscales AFIP/ARCA y strings largos/vacíos', () => {
  const payloadAfip = {
    ver: 1,
    fecha: '2026-11-20',
    cuit: 30712345679,
    ptoVta: 1,
    tipoCmp: 1,
    nroCmp: 42,
    importe: 12100.5,
    moneda: 'PES',
    ctz: 1,
    codAut: 74451234567890,
  };
  const qrUrl = `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(payloadAfip)).toString('base64')}`;
  const matrix = encodeQrMatrix(qrUrl);

  assert.ok(Array.isArray(matrix) && matrix.length >= 21);
  assert.equal(matrix.length, matrix[0].length, 'La matriz QR debe ser cuadrada');
  assert.ok(matrix.every(row => Array.from(row).every(v => v === 0 || v === 1)));

  const emptyMatrix = encodeQrMatrix('');
  assert.ok(Array.isArray(emptyMatrix) && emptyMatrix.length >= 21);

  const longMatrix = encodeQrMatrix('A'.repeat(220));
  assert.ok(Array.isArray(longMatrix) && longMatrix.length > emptyMatrix.length);

  // Superando la capacidad de versión 14 retorna null de forma controlada
  assert.equal(encodeQrMatrix('A'.repeat(500)), null);
});

test('tareaService ejecuta CRUD completo, transiciones de estado y listado filtrado', () => {
  withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_tar', nombre: 'Admin Tareas', password: 'Password123!' });

    const t1Id = tareaSvc.createTarea({
      titulo: 'Controlar stock de cueros',
      descripcion: 'Revisar depósito central',
      prioridad: 'Alta',
      estado: 'Pendiente',
      fecha_vencimiento: '2026-11-25',
      responsable_id: admin.user.id,
    }, admin.user);
    const t2Id = tareaSvc.createTarea({
      titulo: 'Emitir libro IVA',
      prioridad: 'Media',
      estado: 'En Progreso',
      responsable_id: admin.user.id,
    }, admin.user);

    const t1 = tareaSvc.getTareaById(t1Id);
    assert.equal(t1.titulo, 'Controlar stock de cueros');
    assert.equal(t1.prioridad, 'Alta');

    const soloAltas = tareaSvc.listTareas({ estado: 'Pendiente', q: 'cueros' });
    assert.equal(soloAltas.length, 1);
    assert.equal(soloAltas[0].id, t1Id);

    tareaSvc.updateTarea(t1Id, { estado: 'Completada', prioridad: 'Urgente' }, admin.user);
    const t1Updated = tareaSvc.getTareaById(t1Id);
    assert.equal(t1Updated.estado, 'Completada');
    assert.equal(t1Updated.prioridad, 'Urgente');
    assert.ok(t1Updated.completada_en);

    assert.equal(tareaSvc.deleteTarea(t2Id), true);
    assert.equal(tareaSvc.getTareaById(t2Id), null);
  });
});


