import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import { defaultProduccionService } from '../src/modules/mrp/services/produccionService.js';
import { defaultSelloService, canonicalJson, merkleRoot } from '../src/modules/mrp/services/selloService.js';
import { defaultEopService } from '../src/modules/eop/services/eopService.js';
import { toggleModuleForCurrentDb, isModuleEnabledForCurrentDb } from '../src/modules/moduleConfigService.js';
import { WEBHOOK_EVENTS } from '../src/modules/base/services/apiDocsService.js';
import { registerCoreManifests } from '../src/modules/manifests.js';

registerCoreManifests();
import { ESTADOS_HITO_ESCROW, ESTADOS_DECLARACION_TALLER } from '../src/core/stateMachine.js';

const ordenRepo = new BaseRepository({ model: MODELS.ordenes_produccion });
const ordenLineaRepo = new BaseRepository({ model: MODELS.orden_lineas });
const ordenEtapaRepo = new BaseRepository({ model: MODELS.orden_etapas });
const claveRepo = new BaseRepository({ model: MODELS.firmante_claves });

function sembrarOrden(admin) {
  const tallerId = contactoSvc.createContacto({ nombre: 'Taller EOP SA', es_proveedor: true, es_taller: true });
  const provId = contactoSvc.createContacto({ nombre: 'Proveedor EOP SA', es_proveedor: true });
  const insumoPltId = prodSvc.createPlantilla({
    nombre: 'Cuero EOP', codigo: 'CUERO-EOP', proveedor_id: provId, tipo: 'almacenable',
    udm: 'unidades', se_compra: true, se_fabrica: false, se_vende: true, costo: 100, precio: 200,
  });
  const insumoProd = prodSvc.listProductos({ plantilla_id: insumoPltId })[0];
  const depCentral = new BaseRepository({ model: MODELS.ubicaciones }).query().where('codigo', 'DEP-CENTRAL').get();
  opStockSvc.createOperacionStock({
    fecha: '2026-01-01', tipo: 'recepcion', ubicacion_destino_id: depCentral.id,
    estado: 'Confirmado', motivo: 'Stock inicial test eOP',
    lineas: [{ producto_id: insumoProd.id, cantidad: 100 }],
  });
  const modPltId = prodSvc.createPlantilla({
    nombre: 'Zapato EOP', codigo: 'ZAP-EOP', tipo: 'almacenable', udm: 'pares',
    se_fabrica: true, se_compra: false, se_vende: true, costo: 500, precio: 1500,
  });
  const modProd = prodSvc.listProductos({ plantilla_id: modPltId })[0];
  const recId = recetaSvc.createReceta({ plantilla_id: modPltId, nombre: 'Receta EOP', activa: true });
  recetaSvc.addRecetaLinea(recId, { producto_id: insumoProd.id, coeficiente: 1, udm_receta: 'unidades' });
  const ordenId = defaultProduccionService.createOrden({
    plantilla_id: modPltId, fecha_inicio: '2026-01-01',
    lineas: [{ producto_id: modProd.id, cantidad: 10 }],
  }, admin.user);
  return { tallerId, ordenId };
}

test('Sello Ed25519: determinismo, verificacion, clave cifrada y deteccion de manipulacion', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop1', nombre: 'Admin EOP', password: 'Password123!' });
    assert.equal(canonicalJson({ b: 1, a: { d: 4, c: 3 } }), canonicalJson({ a: { c: 3, d: 4 }, b: 1 }));
    assert.equal(merkleRoot(['b', 'a']), merkleRoot(['a', 'b']));

    const { ordenId } = sembrarOrden(admin);
    const verificacion = defaultSelloService.verificarEntidad('orden_produccion', ordenId);
    assert.ok(verificacion, 'la OP nace sellada al crearse');
    assert.equal(verificacion.vigente, true);
    assert.equal(verificacion.firma_valida, true);
    assert.equal(verificacion.algoritmo, 'ed25519-sha256-v1');

    const claveCruda = claveRepo.query().where('activa', 1).get();
    assert.ok(claveCruda.clave_privada_enc.startsWith('enc:v1:'), 'privada cifrada en reposo');
    const pub = defaultSelloService.clavePublica();
    assert.equal(pub.clave_privada_enc, undefined, 'la API nunca expone la privada');

    // Manipulación posterior: cambia una línea y el sello deja de coincidir.
    const linea = ordenLineaRepo.query().where('orden_id', ordenId).get();
    ordenLineaRepo.update(linea.id, { cantidad: 999 });
    const trasManipular = defaultSelloService.verificarSello(verificacion.id, admin.user);
    assert.equal(trasManipular.payload_coincide, false);
    assert.equal(trasManipular.vigente, false);
    assert.equal(trasManipular.estado, 'Modificado');
    assert.ok(ordenRepo.findById(ordenId), 'la orden sigue existiendo');
  });
});

test('Recepcion de etapa sellada, declaracion del taller y scoring', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop2', nombre: 'Admin EOP 2', password: 'Password123!' });
    const { tallerId, ordenId } = sembrarOrden(admin);
    toggleModuleForCurrentDb('eop', true, {}, admin.user);
    assert.equal(isModuleEnabledForCurrentDb('eop'), true);

    const etapa = ordenEtapaRepo.query().where('orden_id', ordenId).orderBy('orden_num', 'ASC').get();
    ordenEtapaRepo.update(etapa.id, { taller_id: tallerId, tarifa_unidad: 100 });

    // El taller avisa (portal) -> declaración pendiente + etapa Terminada.
    defaultProduccionService.avisarEtapaTaller({
      contactoId: tallerId, etapaId: etapa.id, b: { cantidad_producida: 10 }, user: admin.user,
    });
    const decls = defaultEopService.listDeclaraciones({ contacto_id: tallerId });
    assert.equal(decls.length, 1);
    assert.equal(decls[0].estado, ESTADOS_DECLARACION_TALLER.PENDIENTE);

    ordenEtapaRepo.update(etapa.id, { fecha_fin_est: '2026-01-10' });
    const ok = defaultProduccionService.recepcionarEtapa(etapa.id, {
      fecha_recepcion: '2026-01-09', cantidad_producida: 10,
    }, admin.user);
    assert.equal(ok, true);

    const trasRecepcion = defaultEopService.listDeclaraciones({ contacto_id: tallerId });
    assert.equal(trasRecepcion[0].estado, ESTADOS_DECLARACION_TALLER.CONFIRMADA);

    const selloRecepcion = defaultSelloService.verificarEntidad('orden_etapa_recepcion', etapa.id);
    assert.ok(selloRecepcion?.vigente, 'la recepción quedó sellada y vigente');

    const scoring = defaultProduccionService.getScoringTaller(tallerId);
    assert.ok(scoring.etapas_completadas >= 1);
    assert.equal(scoring.entregas_a_tiempo_pct, 100);
    assert.ok(scoring.score >= 90);
  });
});

test('Modulo eop apagado por defecto: timelocks no procesan y escrow con silencio positivo al activar', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop3', nombre: 'Admin EOP 3', password: 'Password123!' });
    const { tallerId, ordenId } = sembrarOrden(admin);
    assert.equal(isModuleEnabledForCurrentDb('eop'), false, 'eop nace apagado');
    assert.equal(defaultEopService.procesarTimelocks().procesados, 0);

    const etapa = ordenEtapaRepo.query().where('orden_id', ordenId).orderBy('orden_num', 'ASC').get();
    ordenEtapaRepo.update(etapa.id, { taller_id: tallerId, tarifa_unidad: 100, estado: 'Completada', fecha_recepcion: '2026-01-09' });

    toggleModuleForCurrentDb('eop', true, {}, admin.user);
    const creados = defaultEopService.generarHitosDesdeOrden(ordenId, { depositar: true }, admin.user);
    assert.equal(creados.length, 1);
    assert.equal(creados[0].estado, ESTADOS_HITO_ESCROW.DEPOSITADO);
    assert.equal(Number(creados[0].monto), 1000);

    const primera = defaultEopService.procesarTimelocks();
    assert.equal(primera.listos, 1, 'etapa completada -> hito listo');

    // Silencio positivo: listo hace 49 h (> 48 por defecto) -> liberado tácito.
    const hitoRepo = new BaseRepository({ model: MODELS.op_hitos_escrow });
    hitoRepo.update(creados[0].id, { listo_en: new Date(Date.now() - 49 * 3600000).toISOString() });
    const segunda = defaultEopService.procesarTimelocks();
    assert.equal(segunda.liberados, 1);
    const final = hitoRepo.findById(creados[0].id);
    assert.equal(final.estado, ESTADOS_HITO_ESCROW.LIBERADO);
    assert.equal(Number(final.silencio_positivo), 1);

    // Fase 3: los eventos están en el catálogo de webhooks salientes.
    const ids = WEBHOOK_EVENTS.map((e) => e.id);
    for (const esperado of ['orden.sello_creado', 'eop.hito_liberado', 'eop.timelock_vencido']) {
      assert.ok(ids.includes(esperado), `falta evento ${esperado}`);
    }
  });
});

test('Diligencia del taller: checklist, certificado calculado y vencimiento en calendario', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop4', nombre: 'Admin EOP 4', password: 'Password123!' });
    const { tallerId } = sembrarOrden(admin);
    toggleModuleForCurrentDb('eop', true, {}, admin.user);

    const dil = defaultEopService.asegurarDiligencia(tallerId, admin.user);
    assert.equal(dil.items.length, 4);
    assert.equal(dil.estado_certificado, 'Incompleto');

    // Todos listos con vencimiento futuro -> Vigente.
    for (const it of dil.items) {
      defaultEopService.actualizarItemDiligencia(it.id, { estado: 'Listo', vencimiento: '2027-06-01', documento_ref: 'doc-demo' }, admin.user);
    }
    assert.equal(defaultEopService.getDiligencia(tallerId).estado_certificado, 'Vigente');

    // Un ítem vencido -> Vencido.
    const art = dil.items.find((i) => i.tipo === 'art');
    defaultEopService.actualizarItemDiligencia(art.id, { vencimiento: '2026-01-01' }, admin.user);
    assert.equal(defaultEopService.getDiligencia(tallerId).estado_certificado, 'Vencido');

    // El vencimiento aparece en el calendario unificado.
    const { defaultProyectoEventoService } = await import('../src/modules/proyectos/services/eventoService.js');
    const cal = defaultProyectoEventoService.getCalendarioUnificado({ desde: '2026-01-01', hasta: '2026-01-31' });
    assert.ok(cal.some((e) => e.origen === 'eop_diligencia'), 'diligencia en calendario');

    // Idempotencia: asegurar de nuevo no duplica ítems.
    const otraVez = defaultEopService.asegurarDiligencia(tallerId, admin.user);
    assert.equal(otraVez.items.length, 4);
  });
});

test('Comunicacion fehaciente: sellada, acuse del destinatario y vencimiento por timelock', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop5', nombre: 'Admin EOP 5', password: 'Password123!' });
    const { tallerId } = sembrarOrden(admin);
    const otroContactoId = contactoSvc.createContacto({ nombre: 'Otro EOP SA', es_proveedor: true });
    toggleModuleForCurrentDb('eop', true, {}, admin.user);

    const com = await defaultEopService.crearComunicacion({
      contacto_id: tallerId, asunto: 'Reclamo de calidad lote 12', cuerpo: 'Se rechazaron 3 pares por despegue de suela.', plazo_horas: 24,
    }, admin.user);
    assert.ok(com.sello_id, 'nace sellada');
    const verif = defaultSelloService.verificarSello(com.sello_id);
    assert.equal(verif.vigente, true);

    // Un contacto ajeno no puede acusar.
    assert.throws(
      () => defaultEopService.acusarComunicacion(com.id, { contactoId: otroContactoId, user: { id: admin.user.id, contacto_id: otroContactoId, permisos: [] } }),
      /no pertenece/,
    );

    const acusada = defaultEopService.acusarComunicacion(com.id, {
      contactoId: tallerId, user: { id: admin.user.id, contacto_id: tallerId, permisos: [] },
    });
    assert.equal(acusada.estado, 'Acusada');

    // Sin acuse y con plazo vencido -> Vencida por timelock.
    const com2 = await defaultEopService.crearComunicacion({
      contacto_id: tallerId, asunto: 'Pedido de documentación', cuerpo: 'Enviar constancia AFIP vigente.', plazo_horas: 1,
    }, admin.user);
    const comRepo = new BaseRepository({ model: MODELS.comunicaciones_oficiales });
    comRepo.update(com2.id, { plazo_vencimiento_en: new Date(Date.now() - 3600000).toISOString() });
    const r = defaultEopService.procesarTimelocks();
    assert.ok(r.comunicaciones_vencidas >= 1);
    assert.equal(comRepo.findById(com2.id).estado, 'Vencida');
  });
});

test('Diligencia: item vinculado a documento cifrado (legal_documento_id)', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop6', nombre: 'Admin EOP 6', password: 'Password123!' });
    const { tallerId } = sembrarOrden(admin);
    toggleModuleForCurrentDb('eop', true, {}, admin.user);
    const dil = defaultEopService.asegurarDiligencia(tallerId, admin.user);
    const item = dil.items[0];

    const legalDocRepo = new BaseRepository({ model: MODELS.legal_documentos });
    const docId = legalDocRepo.create({
      tipo: 'otro', titulo: 'Constancia AFIP taller', es_privado: 0,
      archivo_nombre: 'constancia.pdf', archivo_cifrado_path: 'fake/path.enc', sha256: 'abc123', creado_en: '',
    }, admin.user);

    const actualizado = defaultEopService.actualizarItemDiligencia(item.id, {
      legal_documento_id: docId, estado: 'Listo', vencimiento: '2027-01-01',
    }, admin.user);
    assert.equal(Number(actualizado.legal_documento_id), Number(docId));

    const detalle = defaultEopService.getDiligencia(tallerId);
    const itemVisto = detalle.items.find((i) => i.id === item.id);
    assert.equal(itemVisto.legal_documento_titulo, 'Constancia AFIP taller');

    assert.throws(
      () => defaultEopService.actualizarItemDiligencia(item.id, { legal_documento_id: 999999 }, admin.user),
      /no existe/,
    );
  });
});

test('Fase 2: cupo progresivo por scoring y alerta de distancia en declaraciones', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop7', nombre: 'Admin EOP 7', password: 'Password123!' });
    const { tallerId, ordenId } = sembrarOrden(admin);
    toggleModuleForCurrentDb('eop', true, {}, admin.user);

    const etapas = new BaseRepository({ model: MODELS.orden_etapas }).query().where('orden_id', ordenId).orderBy('orden_num', 'ASC').all();
    for (const e of etapas) new BaseRepository({ model: MODELS.orden_etapas }).update(e.id, { taller_id: tallerId });

    // Sin completadas: cupo de arranque 2; con 5 etapas en curso queda sobre cupo.
    const scoring = defaultProduccionService.getScoringTaller(tallerId);
    assert.equal(scoring.cupo_max_etapas, 2);
    assert.equal(scoring.etapas_en_curso, etapas.length);
    assert.equal(scoring.sobre_cupo, etapas.length > 2);

    // Declaraciones con ubicacion: la segunda a ~345 km en el mismo minuto alerta.
    const etapa = etapas[0];
    const portalUser = { id: admin.user.id, contacto_id: tallerId, permisos: [] };
    const d1 = defaultEopService.registrarDeclaracion({
      contactoId: tallerId, etapaId: etapa.id, b: { cantidad: 1, lat: -34.9, lng: -57.5 }, user: portalUser,
    });
    assert.equal(d1.alerta_distancia, '');
    const d2 = defaultEopService.registrarDeclaracion({
      contactoId: tallerId, etapaId: etapa.id, b: { cantidad: 1, lat: -38.0, lng: -57.5 }, user: portalUser,
    });
    assert.match(d2.alerta_distancia, /Posible inconsistencia/);
  });
});

test('Puente de eventos: vencida crea tarea y acusada avisa al autor por mensaje interno', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_eop8', nombre: 'Admin EOP 8', password: 'Password123!' });
    const { tallerId } = sembrarOrden(admin);
    toggleModuleForCurrentDb('eop', true, {}, admin.user);
    const { registerDomainSubscribers } = await import('../src/modules/domainEvents.js');
    registerDomainSubscribers();

    const com = await defaultEopService.crearComunicacion({
      contacto_id: tallerId, asunto: 'Reclamo puente eventos', cuerpo: 'Texto de prueba.', plazo_horas: 1,
    }, admin.user);
    const comRepo = new BaseRepository({ model: MODELS.comunicaciones_oficiales });
    comRepo.update(com.id, { plazo_vencimiento_en: new Date(Date.now() - 3600000).toISOString() });
    defaultEopService.procesarTimelocks();

    const tareaRepo = new BaseRepository({ model: MODELS.tareas });
    const tarea = tareaRepo.query().where('titulo', 'like', '%Comunicación sin acuse%').get();
    assert.ok(tarea, 'la vencida creo la tarea de seguimiento');

    const com2 = await defaultEopService.crearComunicacion({
      contacto_id: tallerId, asunto: 'Aviso puente eventos', cuerpo: 'Texto de prueba 2.', plazo_horas: 48,
    }, admin.user);
    const portalUserId = authSvc.createUsuario({ username: 'portal_eop8', nombre: 'Portal EOP8', password: 'Password123!' });
    const portalUser = { id: portalUserId, contacto_id: tallerId, permisos: [] };
    defaultEopService.acusarComunicacion(com2.id, { contactoId: tallerId, user: portalUser });

    const msgRepo = new BaseRepository({ table: 'mensajes_internos' });
    const msg = msgRepo.query().where('entidad_tipo', 'comunicacion_oficial').where('entidad_id', com2.id).get();
    assert.ok(msg, 'el acuse aviso al autor por mensaje interno');
    assert.equal(Number(msg.destinatario_usuario_id), Number(admin.user.id));
  });
});
