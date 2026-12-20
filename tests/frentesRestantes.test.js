import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { defaultStockRutasService } from '../src/modules/inventario/services/stockRutasService.js';
import { defaultCrmCampanasService } from '../src/modules/crm/services/crmCampanasService.js';
import { defaultCrmAnalyticsService } from '../src/modules/crm/services/crmAnalyticsService.js';
import { defaultProveedoresTransaccionalesService, ProveedoresTransaccionalesService, BrevoEmailAdapter, SendgridEmailAdapter, TwilioSmsAdapter } from '../src/modules/base/services/proveedoresTransaccionalesService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const operacionRepo = new BaseRepository({ model: MODELS.operaciones_stock });

function crearProducto(codigo) {
  const res = prodSvc.createPlantilla({
    nombre: `Prod ${codigo}`, codigo, tipo: 'almacenable', se_vende: true, se_compra: true, costo: 100, precio: 1000, udm: 'unidades',
  });
  const pltId = typeof res === 'object' ? (res.id ?? res.plantilla_id) : res;
  return productoRepo.query().where('plantilla_id', pltId).get();
}

test('§11 Fase 4: alertas de ausentismo reiterado y alta médica próxima', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_alertas', nombre: 'Admin Alertas', password: 'Password123!' });
    const empId = nominaSvc.createEmpleado({ nombre: 'Ausente', apellido: 'Reiterado', cuil: '20-30123456-3', sueldo_basico: 300000, fecha_ingreso: '2020-01-01' });
    nominaSvc.createLicencia({
      empleado_id: empId, tipo: 'Ausencia Injustificada', fecha_desde: '2026-12-01', fecha_hasta: '2026-12-03', dias: 3, estado: 'Aprobada', con_goce: 0,
    }, admin.user);
    nominaSvc.createLicencia({
      empleado_id: empId, tipo: 'Enfermedad Inculpable', fecha_desde: '2026-12-10', fecha_hasta: '2026-12-20', dias: 5,
      estado: 'Aprobada', fecha_alta_medica: '2026-12-22', numero_siniestro_art: 'SIN-9',
    }, admin.user);

    const res = nominaSvc.getAlertasAusentismo({ hoy: '2026-12-20', umbralFaltas: 3, diasVentana: 30, diasProximos: 7 });
    const aus = res.alertas.find((a) => a.tipo === 'ausentismo_reiterado' && a.empleado_id === empId);
    assert.ok(aus, JSON.stringify(res.alertas));
    const alta = res.alertas.find((a) => a.tipo === 'alta_medica' && a.empleado_id === empId);
    assert.ok(alta);
    assert.equal(alta.fecha, '2026-12-22');
  });
});

test('§8: webhook de leads crea contacto+oportunidad acotados y conversión por campaña agrupa', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_leads', nombre: 'Admin Leads', password: 'Password123!' });
    updateEmpresaConfig({ catalogo_publico_habilitado: 1, catalogo_slug: 'leads-test' });

    const r1 = await defaultCrmCampanasService.crearLeadDesdeWebhook({
      nombre: 'Lead Uno', email: 'uno@leads.test', telefono: '1100000000', mensaje: 'Quiero cotizar', campana: 'campaña-verano',
    }, null);
    assert.ok(r1.contacto_id && r1.oportunidad_id);
    const r2 = await defaultCrmCampanasService.crearLeadDesdeWebhook({
      nombre: 'Lead Uno', email: 'uno@leads.test', campana: 'campaña-verano', mensaje: 'Segunda consulta',
    }, null);
    assert.equal(r2.contacto_id, r1.contacto_id, 'dedupe por email');

    const { defaultCrmPipelineService } = await import('../src/modules/crm/services/crmPipelineService.js');
    defaultCrmPipelineService.moverEtapa(r1.oportunidad_id, { etapa: 'Perdido', motivo_perdida: 'Precio' }, admin.user);

    const conv = defaultCrmAnalyticsService.getConversionPorCampana({});
    const fila = conv.por_campana.find((f) => f.campana === 'campaña-verano');
    assert.ok(fila, JSON.stringify(conv));
    assert.equal(fila.leads, 2);

    const seg = defaultCrmCampanasService.createSegmento({ nombre: 'VIPs', filtros: { etapa: 'Lead' } }, admin.user);
    assert.ok(seg.id);
    const tpl = defaultCrmCampanasService.createPlantillaEnvio({
      nombre: 'Bienvenida', canal: 'email', asunto: 'Hola', cuerpo: 'Gracias por escribir', programado_en: '2026-12-25T10:00:00',
    }, admin.user);
    assert.equal(tpl.estado, 'Programada');
    void admin;
  });
});

test('§9: adaptadores Brevo/SendGrid/Twilio degradan sin credenciales y la config viaja cifrada', async () => {
  const brevo = await new BrevoEmailAdapter({}).enviar({ para: 'a@b.com', asunto: 'x', cuerpo: 'y' });
  assert.equal(brevo.estado, 'no_configurado');
  const sendgrid = await new SendgridEmailAdapter({}).enviar({ para: 'a@b.com', asunto: 'x', cuerpo: 'y' });
  assert.equal(sendgrid.estado, 'no_configurado');
  const twilio = await new TwilioSmsAdapter({}).enviar({ para: '+5491100000000', cuerpo: 'hola' });
  assert.equal(twilio.estado, 'no_configurado');

  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_prov', nombre: 'Admin Prov', password: 'Password123!' });
    const svc = new ProveedoresTransaccionalesService();
    const guardado = svc.saveConfig({ email_provider: 'brevo', email_api_key: 'clave-secreta-brevo', email_sender: 'hola@tienda.test', sms_provider: 'twilio', twilio_sid: 'AC123', twilio_token: 'tok123', sms_from: '+5491100000000' }, admin.user);
    assert.equal(guardado.email_api_key, '••••••••');
    assert.equal(guardado.has_email_api_key, true);
    const fila = new BaseRepository({ model: MODELS.empresa_config }).query().get();
    assert.ok(String(fila.proveedor_email_api_key_enc).startsWith('enc:v1:'), 'cifrada en reposo');
    const estado = svc.verificarEstado();
    assert.equal(estado.email.configurado, true);
    assert.equal(estado.sms.configurado, true);
    void defaultProveedoresTransaccionalesService;
  });
});

test('§12 avanzado: push con QC no auto-confirma, pull por stock mínimo repone y tablero cuenta', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_rutas2', nombre: 'Admin Rutas 2', password: 'Password123!' });
    const { registerDomainSubscribers } = await import('../src/modules/domainEvents.js');
    registerDomainSubscribers();
    const prod = crearProducto('RUT-02');
    const ubiA = ubicacionRepo.create({ codigo: 'DEP-QA', nombre: 'Depósito QA', tipo: 'interna' });
    const ubiB = ubicacionRepo.create({ codigo: 'DEP-QB', nombre: 'Depósito QB', tipo: 'interna' });

    const ruta = defaultStockRutasService.createRuta({ nombre: 'Con QC' }, admin.user);
    defaultStockRutasService.createRegla({
      ruta_id: ruta.id, secuencia: 1, tipo: 'push', requiere_qc: 1,
      ubicacion_origen_id: ubiA, ubicacion_destino_id: ubiB, tipo_operacion: 'interno', auto_confirmar: 1,
    }, admin.user);
    defaultStockRutasService.createRegla({
      ruta_id: ruta.id, secuencia: 2, tipo: 'pull', producto_id: prod.id,
      ubicacion_origen_id: ubiA, ubicacion_destino_id: ubiB, tipo_operacion: 'interno',
      stock_minimo: 10, cantidad_reposicion: 4,
    }, admin.user);

    const opId = opStockSvc.createOperacionStock({
      tipo: 'recepcion', ubicacion_destino_id: ubiA, estado: 'Borrador', fecha: '2026-12-20',
      lineas: [{ producto_id: prod.id, cantidad: 3, udm: 'unidades', costo_unitario: 100 }],
    }, admin.user);
    opStockSvc.confirmarOperacionStock(opId, {}, admin.user);
    const encadenadas = operacionRepo.query().all().filter((o) => o.origen_operacion_id);
    assert.ok(encadenadas.length >= 1, 'push generó la encadenada');
    assert.ok(encadenadas.every((o) => o.estado === 'Borrador'), 'con QC queda en borrador pendiente de aprobación');

    const pull = defaultStockRutasService.evaluarPullPorStockMinimo({}, admin.user);
    assert.ok(pull.generadas.length >= 1, JSON.stringify(pull));
    const opPull = operacionRepo.findById(pull.generadas[0]);
    assert.equal(Number(opPull.ubicacion_origen_id), Number(ubiA));
    assert.equal(Number(opPull.ubicacion_destino_id), Number(ubiB));

    const tablero = defaultStockRutasService.getTableroFlujo();
    assert.ok(tablero.rutas.some((r) => r.id === ruta.id && r.reglas_qc === 1));
    assert.ok(tablero.operaciones_encadenadas >= 2);
    assert.ok(tablero.por_estado);
    void contactoSvc;
  });
});
