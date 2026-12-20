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

test('Legal ampliado: plan genera cuotas mensuales, pagar la última cierra el plan y vencimientos van al calendario', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_legal3', nombre: 'Admin Legal 3', password: 'Password123!' });
    const svc = new LegalService({ secret: 'secreto-legal-test' });

    // DFE: última revisión 2026-08-03 cada 7 días -> próxima 2026-08-10.
    const dfe = svc.createDfeRegistro({ cuit: '30-30123456-9', organismo: 'ARCA', correo_vinculado: 'dfe@example.com', ultima_revision_en: '2026-08-03', frecuencia_revision_dias: 7 }, admin.user);
    const intimacion = svc.createIntimacion({
      dfe_id: dfe.id, organismo: 'ARCA', numero_actuacion: 'ACT-1', tipo: 'intimacion',
      fecha_notificacion: '2026-08-01', plazo_dias_habiles: 10, fecha_vencimiento: '2026-08-17',
      resumen: 'Requerimiento de pago de autónomos',
    }, admin.user);
    assert.ok(intimacion.id);

    const plan = svc.createPlanPago({
      numero_plan: 'PLAN-2026-001', tributo: 'Autónomos', monto_total: 100000, cantidad_cuotas: 3,
      fecha_primera_cuota: '2026-08-15', cbu_alias: 'alias.pago.mp',
    }, admin.user);
    assert.equal(plan.cuotas.length, 3);
    assert.equal(plan.cuotas[0].fecha_vencimiento, '2026-08-15');
    assert.equal(plan.cuotas[1].fecha_vencimiento, '2026-09-15');
    assert.equal(plan.cuotas[2].fecha_vencimiento, '2026-10-15');
    const suma = plan.cuotas.reduce((s, c) => s + Number(c.monto_total), 0);
    assert.equal(Math.round(suma * 100) / 100, 100000);

    const cal = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-08-01', hasta: '2026-10-31' });
    assert.ok(cal.some(e => e.origen === 'legal' && e.estado === 'revision_dfe' && e.fecha === '2026-08-10'), `estados: ${cal.filter(e => e.origen === 'legal').map(e => e.estado + '@' + e.fecha).join(',')}`);
    assert.ok(cal.some(e => e.origen === 'legal' && e.estado === 'Abierta' && e.fecha === '2026-08-17'));
    assert.ok(cal.some(e => e.origen === 'legal' && e.estado === 'Pendiente' && e.fecha === '2026-08-15'));

    // Marcar revisado hoy corre la próxima revisión.
    svc.marcarDfeRevisado(dfe.id, admin.user);
    assert.ok(svc.getPlanPago(plan.id));

    // Pagar las 3 cuotas cierra el plan como Cancelado.
    let actual = null;
    for (const cuota of plan.cuotas) {
      actual = svc.pagarCuota(plan.id, cuota.id, { fecha_pago: '2026-08-10' }, admin.user);
    }
    assert.equal(actual.estado, 'Cancelado');
    assert.ok(actual.cuotas.every(c => c.estado === 'Pagada'));

    // DFE: marcar revisado actualiza ultima_revision_en a hoy (fecha del sistema de test).
    const dfe2 = svc.listDfeRegistros().find(d => d.id === dfe.id);
    assert.ok(dfe2.ultima_revision_en);
  });
});
