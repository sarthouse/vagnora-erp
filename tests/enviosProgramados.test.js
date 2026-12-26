import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { ReportesBiService, defaultReportesBiService } from '../src/modules/base/services/reportesBiService.js';
import { EnviosProgramadosService } from '../src/modules/base/services/enviosProgramadosService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { ConversacionesService } from '../src/modules/mensajes/services/conversacionesService.js';

/**
 * Envíos programados (§21): el reporte sale por correo con CSV+PDF, el
 * resumen del dueño compone sus secciones, sin SMTP degrada asentando el
 * resultado, y la programación corre una vez por slot. Todo con el correo
 * simulado por inyección (sin red).
 */

test('BI §21: fuente de stock y pivote de dos dimensiones', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente BI', es_cliente: 1 });
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 1000 }],
    });

    const svc = new ReportesBiService();
    const fuentes = svc.listarFuentes(null);
    assert.ok(fuentes.some((f) => f.clave === 'stock'), 'la fuente stock existe');

    // Pivote: ventas agrupadas por estado y carácter.
    const pivote = svc.ejecutar({
      fuente: 'ventas', agrupar: 'estado', agrupar2: 'caracter',
      agregados: [{ campo: 'total', fn: 'sum' }],
    }, null);
    assert.ok(pivote.columnas.some((c) => c.campo === 'agrupar2') || pivote.columnas[1]?.campo === 'caracter');
    assert.ok(pivote.filas.every((f) => 'caracter' in f && 'estado' in f));
    assert.equal(pivote.filas.reduce((a, f) => a + Number(f.agg_sum_total || 0), 0), 1000);

    // La segunda agrupación sin la primera se rechaza.
    assert.throws(
      () => svc.ejecutar({ fuente: 'ventas', agrupar2: 'caracter', agregados: [{ campo: 'total', fn: 'sum' }] }, null),
      /segunda agrupación/i,
    );

    // PDF declarativo: buffer con firma %PDF y nombre saneado.
    const pdf = await svc.generarPdfReporte({ titulo: 'Ventas por estado', resultado: pivote });
    assert.ok(pdf.buffer.subarray(0, 4).toString('latin1') === '%PDF');
    assert.equal(pdf.filename, 'ventas-por-estado.pdf');
  });
});

test('Envíos §21: reporte por correo con CSV+PDF, una vez por slot, y degradación sin SMTP', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Envíos', es_cliente: 1 });
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 2500 }],
    });
    const def = defaultReportesBiService.guardarDefinicion({
      nombre: 'Ventas noviembre',
      fuente: 'ventas',
      definicion: {
        fuente: 'ventas', agrupar: 'estado',
        agregados: [{ campo: 'total', fn: 'sum' }],
      },
    });

    const enviadosMail = [];
    let smtpOk = true;
    const mailStub = {
      enviarMail: async (b) => {
        if (!smtpOk) throw new Error('El servidor SMTP no está configurado.');
        enviadosMail.push(b);
        return { estado: 'Enviado' };
      },
    };
    const svc = new EnviosProgramadosService({ mailService: mailStub });
    const envio = svc.crearEnvio({
      nombre: 'Reporte diario', tipo: 'reporte', referencia_id: def.id,
      frecuencia: 'diaria', hora: '08:00', destinatarios: ['dueno@empresa.com'],
    });

    // Validaciones legibles.
    assert.throws(
      () => svc.crearEnvio({ nombre: 'X', tipo: 'resumen_dueno', hora: '25:00', destinatarios: ['a@b.com'] }),
      /HH:MM/,
    );
    assert.throws(
      () => svc.crearEnvio({ nombre: 'X', tipo: 'resumen_dueno', hora: '08:00', destinatarios: [] }),
      /destinatario/,
    );

    // Antes de la hora no corresponde; a las 09:00 sí, una sola vez en el día.
    const antes = await svc.procesarEnviosProgramados({ ahora: new Date(2026, 10, 10, 7, 0) });
    assert.equal(antes.procesados, 0);
    const corrida = await svc.procesarEnviosProgramados({ ahora: new Date(2026, 10, 10, 9, 0) });
    assert.deepEqual(
      { procesados: corrida.procesados, enviados: corrida.enviados, fallidos: corrida.fallidos },
      { procesados: 1, enviados: 1, fallidos: 0 },
    );
    assert.equal(enviadosMail.length, 1);
    assert.equal(enviadosMail[0].destinatario_email, 'dueno@empresa.com');
    assert.match(enviadosMail[0].asunto, /Ventas noviembre/);
    assert.equal(enviadosMail[0].adjuntos.length, 2, 'CSV + PDF adjuntos');
    assert.ok(enviadosMail[0].adjuntos.some((a) => a.mime_type === 'application/pdf'));
    assert.ok(enviadosMail[0].adjuntos.some((a) => a.mime_type === 'text/csv'));

    const row = svc.envioRepo.findById(envio.id);
    assert.equal(row.ultimo_estado, 'enviado');

    const repetido = await svc.procesarEnviosProgramados({ ahora: new Date(2026, 10, 10, 18, 0) });
    assert.equal(repetido.procesados, 0);
    assert.equal(enviadosMail.length, 1);

    // Día siguiente vuelve a salir; sin SMTP degrada sin romper la cola.
    smtpOk = false;
    const degradado = await svc.procesarEnviosProgramados({ ahora: new Date(2026, 10, 11, 9, 0) });
    assert.equal(degradado.fallidos, 1);
    const row2 = svc.envioRepo.findById(envio.id);
    assert.equal(row2.ultimo_estado, 'fallido');
    assert.match(row2.ultimo_detalle, /SMTP/);
  });
});

test('Envíos §21: resumen del dueño compone ventas, cheques y stock crítico', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Resumen', telefono: '11 5555-1234', es_cliente: 1 });
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 4000 }],
    });
    new BaseRepository({ model: MODELS.cheques }).create({
      origen: 'terceros', numero: '00000999', fecha_emision: '2026-11-01', fecha_pago: '2026-11-12',
      monto: 700, estado: 'En Cartera', contacto_origen_id: cliId,
    });

    const enviadosMail = [];
    const svc = new EnviosProgramadosService({
      mailService: { enviarMail: async (b) => { enviadosMail.push(b); return { estado: 'Enviado' }; } },
    });
    const envio = svc.crearEnvio({
      nombre: 'Resumen', tipo: 'resumen_dueno', frecuencia: 'semanal', dia_semana: 1,
      hora: '08:00', destinatarios: ['dueno@empresa.com'],
    });
    const r = await svc.enviarEnvio(envio.id, { ahora: new Date(2026, 10, 10, 9, 0) });
    assert.equal(r.estado, 'enviado');
    assert.equal(enviadosMail.length, 1);
    assert.match(enviadosMail[0].cuerpo_texto, /Resumen del dueño/);
    assert.match(enviadosMail[0].cuerpo_texto, /Cheques de terceros por vencer/);
    assert.match(enviadosMail[0].cuerpo_texto, /00000999/);
    assert.match(enviadosMail[0].cuerpo_html, /700/);
  });
});

test('Bot §21: reporte/tablero <nombre> ejecutan lo guardado y adjuntan SVG', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'botbi', nombre: 'Bot BI', password: 'Password123!' });
    const user = { ...admin.user, empresa_id: admin.user.empresa_id || 1 };
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Bot', es_cliente: 1 });
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 3000 }],
    });
    const def = defaultReportesBiService.guardarDefinicion({
      nombre: 'Ventas bot',
      fuente: 'ventas',
      definicion: {
        fuente: 'ventas', agrupar: 'estado',
        agregados: [{ campo: 'total', fn: 'sum' }],
      },
    }, user);
    defaultReportesBiService.guardarTablero({
      nombre: 'Panel bot',
      widgets: [{ reporte_id: def.id, tipo: 'kpi', titulo: 'Total' }],
    }, user);

    const svc = new ConversacionesService();
    const rep = await svc.procesarComandoBot(user, 'reporte Ventas bot');
    assert.equal(typeof rep, 'object');
    assert.match(rep.cuerpo, /\*\*Ventas bot\*\*/);
    assert.match(rep.adjunto.dataUrl, /^data:image\/svg\+xml;base64,/);

    const tab = await svc.procesarComandoBot(user, 'tablero Panel bot');
    assert.equal(typeof tab, 'object');
    assert.match(tab.cuerpo, /Panel bot/);
    assert.match(tab.cuerpo, /Total/);

    assert.match(await svc.procesarComandoBot(user, 'reporte'), /Escribí \*\*reporte\*\*/);
    assert.match(await svc.procesarComandoBot(user, 'reporte no-existe-xyz'), /No encontré un reporte/);
    assert.match(await svc.procesarComandoBot(user, 'tablero no-existe-xyz'), /No encontré un tablero/);
  });
});
