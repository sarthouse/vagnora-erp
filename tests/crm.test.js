import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import {
  ESTADOS_VENTA,
  ETAPAS_OPORTUNIDAD,
  MOTIVOS_PERDIDA_CRM,
  CANALES_COMUNICACION,
  ESTADOS_OUTBOX_CRM,
  TIPOS_PRODUCTO,
  TIPOS_OPERACION_STOCK,
  ESTADOS_OP_STOCK,
} from '../src/core/stateMachine.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';
import { defaultCrmPipelineService } from '../src/modules/crm/services/crmPipelineService.js';
import { defaultCrmAnalyticsService } from '../src/modules/crm/services/crmAnalyticsService.js';
import { createCrmChannelAdapter } from '../src/modules/crm/services/crmChannelAdapters.js';
import { CrmComunicacionesService } from '../src/modules/crm/services/crmComunicacionesService.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const cajaSesionRepo = new BaseRepository({ model: MODELS.caja_sesiones });
const cajaMovRepo = new BaseRepository({ model: MODELS.caja_movimientos });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });

test('CRM Fase 4: analíticas de embudo, canales, RFM y campaña de reactivación con opt-out', async () => {
  await withIsolatedDb(() => {
    const ctoVip = contactoRepo.create({
      nombre: 'Cliente VIP',
      es_cliente: 1,
      email: 'vip@example.com',
      acepta_marketing: 1,
    });
    const ctoRiesgo = contactoRepo.create({
      nombre: 'Cliente Riesgo',
      es_cliente: 1,
      email: 'riesgo@example.com',
      acepta_marketing: 1,
    });
    const ctoOptOut = contactoRepo.create({
      nombre: 'Cliente Riesgo Baja',
      es_cliente: 1,
      email: 'optout@example.com',
      acepta_marketing: 0,
    });

    // Oportunidades: 1 ganada, 1 perdida por Precio => 50% conversión
    const op1 = defaultCrmPipelineService.createOportunidad({ contacto_id: ctoVip, titulo: 'Op 1', valor_estimado: 50000 });
    defaultCrmPipelineService.moverEtapa(op1.id, { etapa: ETAPAS_OPORTUNIDAD.GANADO });

    const op2 = defaultCrmPipelineService.createOportunidad({ contacto_id: ctoRiesgo, titulo: 'Op 2', valor_estimado: 30000 });
    defaultCrmPipelineService.moverEtapa(op2.id, { etapa: ETAPAS_OPORTUNIDAD.PERDIDO, motivo_perdida: MOTIVOS_PERDIDA_CRM.PRECIO });

    const cuenta = new BaseRepository({ model: MODELS.cuentas }).query().get()
      || { id: new BaseRepository({ model: MODELS.cuentas }).create({ nombre: 'Caja Test', tipo: 'efectivo', saldo: 0 }) };
    const sesionId = cajaSesionRepo.create({
      cuenta_id: cuenta.id,
      fecha_apertura: '2026-12-01',
      saldo_inicial: 0,
    });
    // Ventas confirmadas para RFM y canales (fechaRef = 2026-12-05)
    for (let i = 1; i <= 3; i++) {
      const vid = ventaRepo.create({
        numero: `FA-0001-0000000${i}`,
        fecha: '2026-12-01',
        contacto_id: ctoVip,
        estado: ESTADOS_VENTA.CONFIRMADA,
        total: 50000,
      });
      cajaMovRepo.create({
        caja_sesion_id: sesionId,
        tipo: 'venta',
        monto: 50000,
        venta_id: vid,
        fecha: '2026-12-01',
      });
    }
    ventaRepo.create({
      numero: 'FA-0001-00000004',
      fecha: '2026-09-10', // ~86 días antes de 2026-12-05 => En Riesgo
      contacto_id: ctoRiesgo,
      estado: ESTADOS_VENTA.CONFIRMADA,
      total: 40000,
    });
    ventaRepo.create({
      numero: 'FA-0001-00000005',
      fecha: '2026-09-10',
      contacto_id: ctoOptOut,
      estado: ESTADOS_VENTA.CONFIRMADA,
      total: 25000,
    });

    const summary = defaultCrmAnalyticsService.getAnalyticsSummary({ fechaReferencia: '2026-12-05' });
    assert.equal(summary.pipeline.ganadas, 1);
    assert.equal(summary.pipeline.perdidas, 1);
    assert.equal(summary.pipeline.tasa_conversion_pct, 50);
    assert.equal(summary.pipeline.motivos_perdida[0].motivo, MOTIVOS_PERDIDA_CRM.PRECIO);

    const canalPos = summary.por_canal.find((c) => c.canal === 'pos');
    assert.equal(canalPos.cantidad, 3);
    assert.equal(canalPos.total, 150000);

    const rfmVip = summary.rfm.find((r) => r.contacto_id === ctoVip);
    const rfmRiesgo = summary.rfm.find((r) => r.contacto_id === ctoRiesgo);
    assert.equal(rfmVip.segmento, 'VIP');
    assert.equal(rfmRiesgo.segmento, 'En Riesgo');

    // Campaña a segmento "En Riesgo": 1 encolado, 1 suprimido por opt-out
    const camp = defaultCrmAnalyticsService.encolarCampanaReactivacion({
      segmento: 'En Riesgo',
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      campana_key: '2026-12',
      fechaReferencia: '2026-12-05',
    });
    assert.equal(camp.total_objetivo, 2);
    assert.equal(camp.encolados, 1);
    assert.equal(camp.suprimidos, 1);

    // Re-ejecutar misma campaña deduplica
    const camp2 = defaultCrmAnalyticsService.encolarCampanaReactivacion({
      segmento: 'En Riesgo',
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      campana_key: '2026-12',
      fechaReferencia: '2026-12-05',
    });
    assert.equal(camp2.deduplicados, 2);
  });
});

test('CRM Fase 2: enmascara credenciales, deduplica outbox y suprime opt-out / sin email', async () => {
  await withIsolatedDb(() => {
    const svc = new CrmComunicacionesService();

    const saved = svc.saveCanalConfig({
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      activo: 1,
      endpoint_url: 'https://tienda.example.com/wp-json/fluent/hook',
      api_key_enc: 'secreto-super-123',
    });
    assert.equal(saved.api_key_enc, '********');
    assert.equal(saved.has_api_key, true);

    // Reenviar enmascarado preserva el secreto real
    const resaved = svc.saveCanalConfig({
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      activo: 1,
      endpoint_url: 'https://tienda.example.com/wp-json/fluent/hook-v2',
      api_key_enc: '********',
    });
    assert.equal(resaved.has_api_key, true);

    const rawRow = svc.canalRepo.query().where('canal', CANALES_COMUNICACION.EMAIL_FLUENTCRM).get();
    assert.notEqual(rawRow.api_key_enc, 'secreto-super-123', 'la credencial queda cifrada en la base');
    assert.ok(String(rawRow.api_key_enc).startsWith('enc:v1:'));

    const ctoOptOut = contactoRepo.create({
      nombre: 'Cliente Baja',
      es_cliente: 1,
      email: 'baja@example.com',
      acepta_marketing: 0,
    });
    const sup = svc.encolarMensaje({
      contacto_id: ctoOptOut,
      evento: 'promo_invierno',
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      mensaje: '20% OFF',
      transaccional: false,
    });
    assert.equal(sup.outbox.estado, ESTADOS_OUTBOX_CRM.SUPPRESSED);

    // Idempotencia
    const ctoOk = contactoRepo.create({
      nombre: 'Cliente OK',
      es_cliente: 1,
      email: 'ok@example.com',
      telefono: '+5491155551234',
      acepta_marketing: 1,
    });
    const m1 = svc.encolarMensaje({
      contacto_id: ctoOk,
      evento: 'alta_lealtad',
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      mensaje: 'Bienvenido',
      idempotency_key: 'alta:100',
    });
    const m2 = svc.encolarMensaje({
      contacto_id: ctoOk,
      evento: 'alta_lealtad',
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      mensaje: 'Bienvenido',
      idempotency_key: 'alta:100',
    });
    assert.equal(m1.outbox.id, m2.outbox.id);
    assert.equal(m2.deduplicated, true);
  });
});

test('CRM Fase 2: despacho con adaptadores FluentCRM/WhatsApp, fallo y reintento exitoso', async () => {
  await withIsolatedDb(async () => {
    let shouldFail = true;
    const mockFetch = async () => {
      if (shouldFail) {
        return { ok: false, status: 500, statusText: 'Server Error', text: async () => 'Down' };
      }
      return { ok: true, status: 200, json: async () => ({ id: 'fc-msg-999' }) };
    };

    const svc = new CrmComunicacionesService({
      adapterFactory: (canal) => createCrmChannelAdapter(canal, { fetchFn: mockFetch }),
    });

    svc.saveCanalConfig({
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      activo: 1,
      endpoint_url: 'https://tienda.example.com/hook',
      api_key_enc: 'tok-1',
    });
    svc.saveCanalConfig({
      canal: CANALES_COMUNICACION.WHATSAPP,
      activo: 1,
    });

    const ctoId = contactoRepo.create({
      nombre: 'Juan Perez',
      es_cliente: 1,
      email: 'juan@example.com',
      telefono: '+54 9 11 4444-5555',
    });

    const { outbox: q1 } = svc.encolarMensaje({
      contacto_id: ctoId,
      evento: 'stock_repuesto',
      canal: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
      asunto: 'Volvió tu talle',
      mensaje: 'Ya disponible en tienda.',
      transaccional: true,
    });

    const d1 = await svc.despacharPendientes();
    assert.equal(d1.procesados, 1);
    assert.equal(d1.resultados[0].estado, ESTADOS_OUTBOX_CRM.FAILED);

    shouldFail = false;
    const retried = await svc.reintentarOutbox(q1.id);
    assert.equal(retried.estado, ESTADOS_OUTBOX_CRM.ACCEPTED);
    assert.equal(retried.external_message_id, 'fc-msg-999');

    // WhatsApp sin Cloud API token: enlace wa.me como accion manual, nunca aceptado
    const { outbox: waMsg } = svc.encolarMensaje({
      contacto_id: ctoId,
      evento: 'pedido_listo',
      canal: CANALES_COMUNICACION.WHATSAPP,
      mensaje: 'Tu pedido está listo',
      transaccional: true,
    });
    const d2 = await svc.despacharPendientes();
    assert.equal(d2.resultados[0].id, waMsg.id);
    assert.equal(d2.resultados[0].estado, ESTADOS_OUTBOX_CRM.UNCERTAIN);
    assert.ok(String(d2.resultados[0].wa_link || '').startsWith('https://wa.me/5491144445555'));
  });
});

test('CRM Fase 1: pipeline, motivo obligatorio al perder, lista de espera y aviso automático por ingreso de stock', async () => {
  await withIsolatedDb(async () => {
    registerDomainSubscribers();
    const ctoId = contactoRepo.create({
      nombre: 'Tienda Norte',
      es_cliente: 1,
      email: 'compras@tiendanorte.com',
    });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Bota Touring',
      codigo: 'BOT-T1',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'pares',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const op = defaultCrmPipelineService.createOportunidad({
      contacto_id: ctoId,
      titulo: 'Pedido 10 pares Talle 42',
      valor_estimado: 450000,
      origen_canal: 'whatsapp',
      producto_esperado_id: prod.id,
    });
    assert.equal(op.etapa, ETAPAS_OPORTUNIDAD.LEAD);

    // Exige motivo al marcar Perdido
    assert.throws(
      () => defaultCrmPipelineService.moverEtapa(op.id, { etapa: ETAPAS_OPORTUNIDAD.PERDIDO }),
      /motivo de pérdida/i,
    );

    // Perdida por Stock / Talle => registra en crm_lista_espera_stock
    const perdida = defaultCrmPipelineService.moverEtapa(op.id, {
      etapa: ETAPAS_OPORTUNIDAD.PERDIDO,
      motivo_perdida: MOTIVOS_PERDIDA_CRM.STOCK_TALLE,
      producto_esperado_id: prod.id,
    });
    assert.equal(perdida.etapa, ETAPAS_OPORTUNIDAD.PERDIDO);

    const pendientes = defaultCrmPipelineService.listListaEspera({ producto_id: prod.id, soloPendientes: true });
    assert.equal(pendientes.length, 1);
    assert.equal(pendientes[0].contacto_id, ctoId);

    // Ingreso de stock dispara notificación automática vía domainEvents
    const ubiId = ubicacionRepo.create({ codigo: 'DEP-CRM', nombre: 'Depósito CRM', tipo: 'interna' });
    opStockSvc.createOperacionStock({
      tipo: TIPOS_OPERACION_STOCK.RECEPCION,
      ubicacion_destino_id: ubiId,
      estado: ESTADOS_OP_STOCK.CONFIRMADO,
      lineas: [{ producto_id: prod.id, cantidad: 5 }],
    });

    // Recien encolado: todavia no se marca notificado (recien al aceptar el aviso)
    let postPendientes = defaultCrmPipelineService.listListaEspera({ producto_id: prod.id, soloPendientes: true });
    assert.equal(postPendientes.length, 1);

    // Con canal configurado y despacho aceptado, la lista de espera se marca notificada
    const mockSvc = new CrmComunicacionesService({
      adapterFactory: (canal) => createCrmChannelAdapter(canal, {
        mailService: { enviarMail: async () => ({ id: 99, estado: 'Enviado' }) },
      }),
    });
    mockSvc.saveCanalConfig({ canal: CANALES_COMUNICACION.EMAIL, activo: 1 });
    await mockSvc.despacharPendientes();
    postPendientes = defaultCrmPipelineService.listListaEspera({ producto_id: prod.id, soloPendientes: true });
    assert.equal(postPendientes.length, 0);

    const timeline = defaultCrmPipelineService.getContactoTimeline(ctoId);
    assert.ok(timeline.some((t) => t.tipo === 'interaccion' && String(t.titulo).includes('Stock disponible')));
  });
});

test('CRM Fase 1: conversión 1-clic a Presupuesto y bloqueo de transición desde Ganado', async () => {
  await withIsolatedDb(() => {
    const ctoId = contactoRepo.create({ nombre: 'Moto Centro', es_cliente: 1 });
    const op = defaultCrmPipelineService.createOportunidad({
      contacto_id: ctoId,
      titulo: 'Equipamiento Flota',
      valor_estimado: 1200000,
    });

    const conv = defaultCrmPipelineService.convertirAPresupuesto(op.id, { total_pares: 20 });
    assert.ok(conv.presupuesto_id > 0);
    assert.equal(conv.oportunidad.etapa, ETAPAS_OPORTUNIDAD.PRESUPUESTO);
    assert.equal(conv.oportunidad.presupuesto_titulo, 'Equipamiento Flota');
    const listada = defaultCrmPipelineService.listOportunidades().find(o => Number(o.id) === Number(op.id));
    assert.equal(listada.presupuesto_titulo, 'Equipamiento Flota');

    defaultCrmPipelineService.createInteraccion({
      contacto_id: ctoId,
      oportunidad_id: op.id,
      canal: CANALES_COMUNICACION.WHATSAPP,
      mensaje: 'Enviado presupuesto por WhatsApp',
    });

    const ganada = defaultCrmPipelineService.moverEtapa(op.id, { etapa: ETAPAS_OPORTUNIDAD.GANADO });
    assert.equal(ganada.probabilidad, 100);

    assert.throws(
      () => defaultCrmPipelineService.moverEtapa(op.id, { etapa: ETAPAS_OPORTUNIDAD.LEAD }),
      /Transición inválida/i,
    );

    const tl = defaultCrmPipelineService.getContactoTimeline(ctoId);
    assert.ok(tl.some((t) => t.tipo === 'presupuesto' && t.id === conv.presupuesto_id));
    assert.ok(tl.some((t) => t.tipo === 'interaccion' && t.canal === CANALES_COMUNICACION.WHATSAPP));
  });
});

test('CRM: borrar oportunidad elimina bitácora y lista de espera, conserva el presupuesto y bloquea las ganadas', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({ nombre: 'Cliente Borrable', es_cliente: 1 });
    const op = defaultCrmPipelineService.createOportunidad({
      contacto_id: ctoId,
      titulo: 'Oportunidad Borrable',
      valor_estimado: 50000,
    });
    const conv = defaultCrmPipelineService.convertirAPresupuesto(op.id, { total_pares: 5 });
    assert.ok(conv.presupuesto_id > 0);
    defaultCrmPipelineService.createInteraccion({
      contacto_id: ctoId,
      oportunidad_id: op.id,
      canal: CANALES_COMUNICACION.WHATSAPP,
      mensaje: 'Simple contacto',
    });
    const interRepo = new BaseRepository({ model: MODELS.crm_interacciones });
    assert.ok(interRepo.query().where('oportunidad_id', op.id).all().length >= 1);

    assert.equal(defaultCrmPipelineService.deleteOportunidad(op.id), true);
    assert.equal(defaultCrmPipelineService.getOportunidadById(op.id), null);
    assert.equal(interRepo.query().where('oportunidad_id', op.id).all().length, 0);
    const presRepo = new BaseRepository({ model: MODELS.presupuestos });
    assert.ok(presRepo.findById(conv.presupuesto_id), 'el presupuesto vinculado queda intacto');

    const ganada = defaultCrmPipelineService.createOportunidad({ contacto_id: ctoId, titulo: 'Ya Ganada', etapa: ETAPAS_OPORTUNIDAD.GANADO });
    assert.throws(() => defaultCrmPipelineService.deleteOportunidad(ganada.id), /ganada|convertida/i);
    assert.equal(defaultCrmPipelineService.deleteOportunidad(999999), false);
  });
});
