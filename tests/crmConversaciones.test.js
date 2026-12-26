import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { CANALES_COMUNICACION, ESTADOS_OUTBOX_CRM } from '../src/core/stateMachine.js';
import { CrmConversacionesService } from '../src/modules/crm/services/crmConversacionesService.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { createCrmChannelAdapter, WhatsAppAdapter, TelegramAdapter, FluentCrmAdapter, FETCH_TIMEOUT_MS } from '../src/modules/crm/services/crmChannelAdapters.js';
import { defaultCrmPipelineService } from '../src/modules/crm/services/crmPipelineService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades });
const interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones });
const mensajeRepo = new BaseRepository({ model: MODELS.crm_mensajes });

test('Conversaciones: crea conversacion, deduplica por external_message_id y espeja en interacciones', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmConversacionesService();
    const ctoId = contactoRepo.create({
      nombre: 'Cliente Conv', es_cliente: 1, email: 'conv@example.com', telefono: '+54 9 11 4444-5555',
    });

    const primero = svc.registrarMensaje({
      contacto_id: ctoId,
      canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'entrante',
      cuerpo: 'Hola, ¿tienen stock?',
      external_message_id: 'wamid-001',
    });
    assert.equal(primero.duplicado, false);
    assert.ok(primero.conversacion.id > 0);
    assert.equal(primero.conversacion.identificador_externo, '5491144445555');
    assert.ok(primero.conversacion.ultima_entrante_at);

    const duplicado = svc.registrarMensaje({
      contacto_id: ctoId,
      canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'entrante',
      cuerpo: 'Hola, ¿tienen stock?',
      external_message_id: 'wamid-001',
    });
    assert.equal(duplicado.duplicado, true);
    assert.equal(duplicado.mensaje.id, primero.mensaje.id);
    assert.equal(mensajeRepo.query().all().length, 1, 'sin duplicar el mensaje');
    assert.equal(interaccionRepo.query().all().length, 1, 'sin duplicar el espejo');
    assert.equal(interaccionRepo.query().get().mensaje, 'Hola, ¿tienen stock?');
  });
});

test('Conversaciones: primera_respuesta_at se estampa una sola vez y se espeja en la oportunidad', async () => {
  await withIsolatedDb(async () => {
    const svc = new CrmConversacionesService();
    const ctoId = contactoRepo.create({
      nombre: 'Cliente FRT', es_cliente: 1, email: 'frt@example.com', telefono: '+54 9 11 7777-8888',
    });
    const opId = oportunidadRepo.create({ contacto_id: ctoId, titulo: 'Consulta FRT' });

    const r1 = svc.registrarMensaje({
      contacto_id: ctoId, oportunidad_id: opId, canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'entrante', cuerpo: '¿Precio?', external_message_id: 'wamid-frt-1',
      sent_at: '2026-12-20T10:00:00.000Z',
    });
    assert.equal(r1.conversacion.primera_respuesta_at, '');

    const r2 = svc.registrarMensaje({
      contacto_id: ctoId, oportunidad_id: opId, canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'saliente', cuerpo: 'Te confirmo el precio.', external_message_id: 'wamid-frt-2',
      sent_at: '2026-12-20T10:05:00.000Z',
    });
    assert.equal(r2.conversacion.primera_respuesta_at, '2026-12-20T10:05:00.000Z');
    assert.equal(oportunidadRepo.findById(opId).primera_respuesta_at, '2026-12-20T10:05:00.000Z');

    const r3 = svc.registrarMensaje({
      contacto_id: ctoId, oportunidad_id: opId, canal: CANALES_COMUNICACION.WHATSAPP,
      direccion: 'saliente', cuerpo: 'Sumo un detalle.', external_message_id: 'wamid-frt-3',
      sent_at: '2026-12-20T10:09:00.000Z',
    });
    assert.equal(r3.conversacion.primera_respuesta_at, '2026-12-20T10:05:00.000Z', 'no se sobrescribe');
    assert.equal(mensajeRepo.query().all().length, 3);
  });
});

test('Conversaciones: el despacho Accepted del outbox espeja en mensajes con timeout', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({
      nombre: 'Cliente Despacho', es_cliente: 1, email: 'despacho@example.com', telefono: '+54 9 11 2222-3333',
    });
    const signals = [];
    const mockFetch = async (url, opts) => {
      signals.push(opts?.signal);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid-despacho' }] }) };
    };
    const svc = new CrmComunicacionesService({
      adapterFactory: (canal) => createCrmChannelAdapter(canal, { fetchFn: mockFetch }),
    });
    svc.saveCanalConfig({ canal: CANALES_COMUNICACION.WHATSAPP, activo: 1, api_key_enc: 'tok-real', sender_id: '12345' });
    svc.encolarMensaje({
      contacto_id: ctoId, evento: 'pedido_listo', canal: CANALES_COMUNICACION.WHATSAPP,
      mensaje: 'Tu pedido está listo', transaccional: true,
    });
    const res = await svc.despacharPendientes();
    assert.equal(res.resultados[0].estado, ESTADOS_OUTBOX_CRM.ACCEPTED);
    assert.ok(signals[0] instanceof AbortSignal, 'el fetch saliente lleva timeout');

    const mensajes = mensajeRepo.query().all();
    assert.equal(mensajes.length, 1);
    assert.equal(mensajes[0].direccion, 'saliente');
    assert.equal(mensajes[0].external_message_id, 'wamid-despacho');
    const inters = interaccionRepo.query().all();
    assert.equal(inters.length, 1, 'una sola fila en la bitacora (sin doble espejo)');
  });
});

test('Adapters: timeouts en WhatsApp, Telegram y FluentCRM', async () => {
  const signals = [];
  const fetchOk = async (url, opts) => {
    signals.push(opts?.signal);
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: '1' }], result: { message_id: 5 }, id: 'fc-1' }), text: async () => '' };
  };
  const contacto = { email: 'a@b.com', nombre: 'A', telefono: '+54 9 11 5555-6666' };
  await new WhatsAppAdapter({ fetchFn: fetchOk }).send({ config: { api_key_enc: 'tok', sender_id: '999' }, contacto, mensaje: 'hola' });
  await new TelegramAdapter({ fetchFn: fetchOk }).send({ config: { api_key_enc: 'tok', sender_id: '42' }, contacto, asunto: 'Aviso', mensaje: 'hola' });
  await new FluentCrmAdapter({ fetchFn: fetchOk }).send({ config: { endpoint_url: 'https://hook.example.com/x', api_key_enc: 'k' }, contacto, evento: 'manual', asunto: 'Aviso', mensaje: 'hola' });
  assert.equal(signals.length, 3);
  assert.ok(signals.every((sg) => sg instanceof AbortSignal));
  assert.ok(FETCH_TIMEOUT_MS > 0);
});

test('Interacciones: llamada y reunion son canales validos de la bitacora', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({ nombre: 'Cliente Llamada', es_cliente: 1 });
    const llamada = defaultCrmPipelineService.createInteraccion({
      contacto_id: ctoId, canal: 'llamada', direccion: 'saliente', mensaje: 'Llamada de seguimiento',
    });
    assert.equal(llamada.canal, 'llamada');
    const reunion = defaultCrmPipelineService.createInteraccion({
      contacto_id: ctoId, canal: 'reunion', direccion: 'interno', mensaje: 'Reunion de relevamiento',
    });
    assert.equal(reunion.canal, 'reunion');
  });
});

import * as authSvc from '../src/modules/base/services/authService.js';
import { ConversacionesService } from '../src/modules/mensajes/services/conversacionesService.js';
import { IaService } from '../src/modules/mensajes/services/iaService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';

test('Bot interno: grafico flujo adjunta SVG, agenda responde texto y orden sin término instruye', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'botadmin', nombre: 'Bot Admin', password: 'Password123!' });
    const svc = new ConversacionesService();
    const user = { ...admin.user, empresa_id: admin.user.empresa_id || 1 };
    const grafico = await svc.procesarComandoBot(user, 'grafico flujo');
    assert.ok(grafico && typeof grafico === 'object');
    assert.match(grafico.adjunto.dataUrl, /^data:image\/svg\+xml;base64,/);
    assert.equal(grafico.adjunto.nombre, 'grafico-flujo.svg');
    const agenda = await svc.procesarComandoBot(user, 'agenda');
    assert.equal(typeof agenda, 'string');
    assert.ok(agenda.length > 0);
    const orden = await svc.procesarComandoBot(user, 'orden');
    assert.match(orden, /Escribí \*\*orden\*\*/);
    const sinTermino = await svc.procesarComandoBot(user, 'venta OP-INEXISTENTE-XYZ');
    assert.match(sinTermino, /No encontré ventas/);
    assert.match(await svc.procesarComandoBot(user, 'contacto'), /Escribí \*\*contacto\*\*/);
    assert.match(await svc.procesarComandoBot(user, 'adjunto'), /Escribí \*\*adjunto\*\*/);
    assert.match(await svc.procesarComandoBot(user, 'adjunto zzz-inexistente-xyz'), /No encontré adjuntos/);
  }, 'botcmd');
});

test('Bot interno: los comandos de datos exigen el permiso de su pantalla', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'botgate', nombre: 'Bot Gate', password: 'Password123!' });
    const svc = new ConversacionesService();
    const restringido = { id: admin.user.id, empresa_id: admin.user.empresa_id || 1, es_admin: false, permisos: [] };
    assert.match(await svc.procesarComandoBot(restringido, 'caja'), /No tenés permiso.*tesoreria\.ver/);
    assert.match(await svc.procesarComandoBot(restringido, 'ventas'), /No tenés permiso.*ventas\.ver/);
    assert.match(await svc.procesarComandoBot(restringido, 'stock bajo'), /No tenés permiso.*inventario\.ver/);
    assert.match(await svc.procesarComandoBot(restringido, 'contacto maria'), /No tenés permiso.*contactos\.ver/);
    const resumen = await svc.procesarComandoBot(restringido, 'resumen');
    assert.doesNotMatch(resumen, /Ventas:/);
    assert.match(resumen, /Tus tareas pendientes/);
    // Con el permiso alcanza: 'caja' deja de ser denegado.
    const conPermiso = { ...restringido, permisos: ['tesoreria.ver'] };
    assert.doesNotMatch(await svc.procesarComandoBot(conPermiso, 'caja'), /No tenés permiso/);
  });
});

test('Bot v2 (§15): ia ejecuta la herramienta de solo lectura con permiso y redacta con los datos reales', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'botv2', nombre: 'Bot V2', password: 'Password123!' });
    const user = { ...admin.user, empresa_id: admin.user.empresa_id || 1 };
    const cliId = contactoRepo.create({ nombre: 'Cliente Bot V2', es_cliente: 1 });
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 4000 }],
    });

    let iaCalls = 0;
    const cuerpos = [];
    let respuestas = [
      JSON.stringify({ herramienta: 'ventas_periodo', argumentos: { desde: '2026-11-01', hasta: '2026-11-30' } }),
      'En noviembre vendiste $ 4.000.',
    ];
    const iaSvc = new IaService({
      featureFn: () => true,
      fetchFn: async (url, init) => {
        cuerpos.push(String(init?.body || ''));
        const text = respuestas[Math.min(iaCalls, respuestas.length - 1)];
        iaCalls += 1;
        return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
      },
    });
    iaSvc.guardarConfig(user, { proveedor: 'gemini', api_key: 'gm-key', activo: true });
    const svc = new ConversacionesService({ iaService: iaSvc });

    const r = await svc.procesarComandoBot(user, 'ia ¿cuánto vendí en noviembre?');
    assert.equal(r, 'En noviembre vendiste $ 4.000.');
    assert.equal(iaCalls, 2);
    assert.match(cuerpos[1], /4000/, 'la segunda llamada redacta con el total real de la herramienta');

    // Sin ventas.ver la herramienta no ejecuta: permiso legible y sin redactar.
    iaCalls = 0;
    respuestas = [JSON.stringify({ herramienta: 'ventas_periodo', argumentos: {} })];
    const restringido = { id: user.id, empresa_id: user.empresa_id, es_admin: false, permisos: [] };
    const r2 = await svc.procesarComandoBot(restringido, 'ia ¿cuánto vendí este mes?');
    assert.match(r2, /No pude consultar eso:.*ventas\.ver/);
    assert.equal(iaCalls, 1);
  });
});

test('Canales principales: principal y avisos siempre existen y el alta de usuario avisa en Avisos', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'avisoadmin', nombre: 'Aviso Admin', password: 'Password123!' });
    const user = { ...admin.user, empresa_id: admin.user.empresa_id || 1 };
    const svc = new ConversacionesService();
    const canales1 = svc.asegurarCanalesPrincipales(1);
    assert.ok(canales1.principal?.id && canales1.avisos?.id);
    assert.equal(canales1.principal.nombre, 'principal');
    assert.equal(canales1.avisos.nombre, 'avisos');
    const canales2 = svc.asegurarCanalesPrincipales(1);
    assert.equal(canales2.principal.id, canales1.principal.id);
    assert.equal(canales2.avisos.id, canales1.avisos.id);
    const usuarioRepo2 = new BaseRepository({ model: MODELS.usuarios });
    const nuevoId = usuarioRepo2.create({ username: 'recienllegado', nombre: 'Recién Llegado', password_hash: 'x', activo: 1, empresa_id: 1 });
    svc.asegurarCanalesPrincipales(1);
    const mensajeRepo2 = new BaseRepository({ model: MODELS.mensajes_internos });
    const avisos = mensajeRepo2.query().where('canal_id', canales1.avisos.id).all();
    assert.ok(avisos.some((m) => String(m.cuerpo || '').includes('Recién Llegado')), 'el alta se avisa en Avisos');
    const miembro = new BaseRepository({ model: MODELS.mensajes_canal_miembros }).query().where('canal_id', canales1.principal.id).where('usuario_id', nuevoId).get();
    assert.ok(miembro, 'el usuario nuevo quedó en el canal principal');
  }, 'avisos1');
});

test('Bot en canal: mencionarlo al principio ejecuta el comando y responde en el canal', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'canaladmin', nombre: 'Canal Admin', password: 'Password123!' });
    const user = { ...admin.user, empresa_id: admin.user.empresa_id || 1 };
    const svc = new ConversacionesService();
    svc._asegurarUsuarioBot();
    const canal = svc.crearCanal(user, { nombre: 'Canal Bot' });
    svc.enviarCanal(user, canal.id, { cuerpo: '@vagnora.bot tareas' });
    await new Promise((r) => setTimeout(r, 150));
    const repo = new BaseRepository({ model: MODELS.mensajes_internos });
    const bot = svc._asegurarUsuarioBot();
    const respuestas = repo.query().where('canal_id', canal.id).where('remitente_usuario_id', bot.id).all();
    assert.ok(respuestas.length >= 1, 'el bot respondio en el canal');
    assert.match(respuestas[0].cuerpo, /tareas/i);
  }, 'botcanal');
});

test('IA en hilo (§39): resumir y sugerir usan el canal real y no envían nada', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'iahilo', nombre: 'IA Hilo', password: 'Password123!' });
    const user = { ...admin.user, empresa_id: admin.user.empresa_id || 1 };
    const svcReal = new ConversacionesService();
    const canal = svcReal.crearCanal(user, { nombre: 'Canal IA' });
    svcReal.enviarCanal(user, canal.id, { cuerpo: '¿Llega el papel el jueves?' });
    svcReal.enviarCanal(user, canal.id, { cuerpo: 'Sí, confirmado para el jueves a la mañana.' });

    const capturado = {};
    const iaFake = {
      resumirHilo: async (_user, mensajes) => { capturado.resumir = mensajes; return 'Resumen: papel el jueves.'; },
      sugerirRespuesta: async (_user, mensajes, opts) => { capturado.sugerir = { mensajes, opts }; return 'Perfecto, lo espero el jueves.'; },
    };
    const svc = new ConversacionesService({ iaService: iaFake });

    const resumen = await svc.resumirHiloIa(user, { tipo: 'canal', id: canal.id });
    assert.equal(resumen.resumen, 'Resumen: papel el jueves.');
    assert.equal(resumen.mensajes_usados, 2);
    assert.match(capturado.resumir[0].cuerpo, /papel el jueves/);

    const sugerencia = await svc.sugerirRespuestaIa(user, { tipo: 'canal', id: canal.id });
    assert.equal(sugerencia.borrador, 'Perfecto, lo espero el jueves.');
    assert.ok(capturado.sugerir.opts.miNombre);

    // Nada se envió: el canal sigue con los 2 mensajes originales.
    const repo = new BaseRepository({ model: MODELS.mensajes_internos });
    assert.equal(repo.query().where('canal_id', canal.id).all().length, 2);
  });
});
