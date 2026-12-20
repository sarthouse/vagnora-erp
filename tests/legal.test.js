import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { LegalService } from '../src/modules/legal/services/legalService.js';
import { ProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';

const documentoRepo = new BaseRepository({ model: MODELS.legal_documentos });

test('Legal: CRUD sociedad/expediente y vencimientos proyectados al calendario (origen legal)', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_legal', nombre: 'Admin Legal', password: 'Password123!' });
    const svc = new LegalService({ secret: 'secreto-legal-test' });

    const soc = svc.createSociedad({ denominacion: 'Textil del Sur SA', cuit: '30-30123456-9', tipo: 'SA', fecha_vencimiento_mandatos: '2026-09-30' }, admin.user);
    assert.equal(soc.tipo, 'SA');
    const exp = svc.createExpediente({
      caratula: 'Pérez c/ Textil del Sur s/ despido', juzgado: 'Juzgado Nac. del Trabajo 12',
      numero_causa: '45678/2026', tipo: 'juicio', estado: 'En trámite',
      abogado_responsable: 'Dra. Gómez', fecha_inicio: '2026-02-01', proximo_vencimiento: '2026-08-15',
    }, admin.user);
    assert.match(exp.codigo, /^LEG-\d{5}$/);

    const mov = svc.createMovimiento(exp.id, { fecha: '2026-08-01', descripcion: 'Vence prueba pericial', vencimiento: '2026-08-20' }, admin.user);
    assert.ok(mov.id);

    const cal = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-08-01', hasta: '2026-10-15' });
    const porMandatos = cal.find(e => e.origen === 'legal' && e.estado === 'mandatos');
    const porExp = cal.find(e => e.origen === 'legal' && e.estado === 'En trámite');
    const porMov = cal.find(e => e.origen === 'legal' && e.estado === 'movimiento');
    assert.ok(porMandatos, `origenes: ${[...new Set(cal.map(e => e.origen))].join(',')}`);
    assert.equal(porMandatos.fecha, '2026-09-30');
    assert.ok(porExp);
    assert.equal(porExp.fecha, '2026-08-15');
    assert.ok(porMov);
    assert.equal(porMov.fecha, '2026-08-20');
  });
});

test('Legal: documento privado cifrado en disco, sha256 al descargar y 403 sin legal.privado', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_legal2', nombre: 'Admin Legal 2', password: 'Password123!' });
    const svc = new LegalService({ secret: 'secreto-legal-test' });
    const contenido = Buffer.from('ESTATUTO SOCIAL — texto sensible que no debe verse en disco', 'utf8');
    const creado = svc.guardarDocumento({
      contenido, archivo_nombre: 'estatuto.txt', titulo: 'Estatuto vigente', tipo: 'estatuto', es_privado: true,
    }, admin.user);
    assert.ok(creado.id);
    assert.equal(creado.sha256, crypto.createHash('sha256').update(contenido).digest('hex'));
    assert.equal(creado.archivo_cifrado_path, undefined, 'la ruta cifrada no se expone en la vista');

    // En disco NO es texto plano: empieza con el header VGNBKP1 y no contiene el contenido.
    const fila = documentoRepo.findById(creado.id);
    const ruta = path.join(svc.dirPrivadoFn(), fila.archivo_cifrado_path);
    const crudo = fs.readFileSync(ruta);
    assert.equal(crudo.subarray(0, 8).toString('utf8'), 'VGNBKP1\0');
    assert.ok(!crudo.includes(Buffer.from('ESTATUTO SOCIAL', 'utf8')));

    // Con permiso privado descarga y el sha256 del contenido coincide.
    const adminPrivado = { ...admin.user, permisos: ['*'], es_admin: true };
    const descarga = svc.descargarDocumento(creado.id, adminPrivado);
    assert.equal(crypto.createHash('sha256').update(descarga.contenido).digest('hex'), creado.sha256);
    assert.equal(descarga.contenido.toString('utf8'), contenido.toString('utf8'));

    // Sin permiso ni acceso explícito: 403.
    const sinPermiso = { id: admin.user.id, username: 'externo', permisos: ['legal.ver'] };
    assert.throws(() => svc.descargarDocumento(creado.id, sinPermiso), (err) => err.status === 403);

    // Con acceso explícito en legal_accesos sí puede.
    svc.createAcceso({ documento_id: creado.id, usuario_id: admin.user.id, nivel: 'descargar' }, admin.user);
    const descarga2 = svc.descargarDocumento(creado.id, sinPermiso);
    assert.equal(descarga2.contenido.length, contenido.length);
  });
});
