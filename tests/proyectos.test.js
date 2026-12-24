import { handleTareaRoutes, handleProyectoRoutes } from '../src/modules/proyectos/routes/proyectoRoutes.js';
import { handleFirmaRoutes, handlePublicFirmaRoutes } from '../src/modules/proyectos/routes/firmaRoutes.js';
import { handleArchivoRoutes } from '../src/modules/proyectos/routes/archivoRoutes.js';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { ProyectoService, PROYECTO_SM } from '../src/modules/proyectos/services/proyectoService.js';
import { TareaService } from '../src/modules/proyectos/services/tareaService.js';
import { TiempoService } from '../src/modules/proyectos/services/tiempoService.js';
import { ProyectoEventoService } from '../src/modules/proyectos/services/eventoService.js';
import { ProyectoDocumentoService } from '../src/modules/proyectos/services/documentoService.js';
import { ProyectoHojaService } from '../src/modules/proyectos/services/hojaService.js';
import { ProyectoTableroService } from '../src/modules/proyectos/services/tableroService.js';
import { FirmaElectronicaService } from '../src/modules/proyectos/services/firmaService.js';
import { ProyectoIntegracionService } from '../src/modules/proyectos/services/integracionService.js';
import {
  CarpetaExpedienteService,
  DocumentAssemblerService,
  ContratoService,
} from '../src/modules/proyectos/services/contratoService.js';
import { renderDocument } from '../src/core/print/declarative.js';
import { specDocumento } from '../src/modules/proyectos/print/documentoDeclarativo.js';
import { ArchivoGestionService } from '../src/modules/proyectos/services/archivoService.js';
import { inspectPdf, mergePdfs, splitPdf, annotatePdf, fillPdfForm, createPdfFromContent, convertCsvToPdf, createAcroFormPdf } from '../src/core/print/pdfToolkit.js';
import { PdfDocument } from '../src/core/print/pdfBuilder.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';
import { domainBus } from '../src/core/eventBus.js';
import { CrmPipelineService } from '../src/modules/crm/services/crmPipelineService.js';
import { createConvenio, createCategoria } from '../src/modules/rrhh/services/cctService.js';
import { evaluateGrid, SUPPORTED_FUNCTIONS, FUNCTION_CATALOG } from '../public/modules/proyectos/lib/formulaEngine.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { createVenta } from '../src/modules/ventas/services/ventaService.js';
import { createCompra } from '../src/modules/compras/services/compraService.js';
import { createPlantilla } from '../src/modules/inventario/services/productoService.js';
import { defaultRequerimientoService as defaultPedidoService } from '../src/modules/mrp/services/requerimientoService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { defaultSuscripcionService } from '../src/modules/ventas/services/suscripcionService.js';
import { createCobro } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { defaultMetaService } from '../src/modules/base/services/metaService.js';

const mk = () => {
  const tareas = new TareaService();
  return {
    proyectos: new ProyectoService(),
    tareas,
    tiempos: new TiempoService({ tareaService: tareas }),
    eventos: new ProyectoEventoService(),
    docs: new ProyectoDocumentoService(),
    hojas: new ProyectoHojaService(),
    tableros: new ProyectoTableroService(),
    firmas: new FirmaElectronicaService(),
    integracion: new ProyectoIntegracionService(),
    carpetas: new CarpetaExpedienteService(),
    assembler: new DocumentAssemblerService(),
    contratos: new ContratoService(),
  };
};

test('Proyectos: CRUD, código automático, unicidad y máquina de estados PROYECTO_SM', async () => {
  await withIsolatedDb(() => {
    const { proyectos } = mk();
    const id = proyectos.createProyecto({ nombre: 'Lanzamiento Otoño', tipo: 'lanzamiento', presupuesto_horas: 100 });
    const p = proyectos.getProyecto(id);
    assert.match(p.codigo, /^PRY-\d{4}-001$/);
    assert.equal(p.estado, 'Planificado');
    assert.equal(proyectos.getProyecto(proyectos.createProyecto({ nombre: 'Segundo' })).codigo.endsWith('-002'), true);
    assert.throws(() => proyectos.createProyecto({ nombre: 'Dup', codigo: p.codigo }), /Ya existe un proyecto/);
    assert.throws(() => proyectos.createProyecto({ nombre: '  ' }), /nombre del proyecto es obligatorio/);

    assert.throws(() => proyectos.updateProyecto(id, { estado: 'Completado' }), /Transición inválida/);
    proyectos.updateProyecto(id, { estado: 'En Curso' });
    proyectos.updateProyecto(id, { estado: 'Completado' });
    assert.ok(proyectos.getProyecto(id).fecha_fin_real);
    proyectos.updateProyecto(id, { estado: 'En Curso' });
    assert.equal(proyectos.getProyecto(id).fecha_fin_real, '');
    assert.equal(PROYECTO_SM.canTransition('Cancelado', 'Completado'), false);
  });
});

test('Proyectos: hitos con avance, tareas con subtareas y bloqueo por dependencia', async () => {
  await withIsolatedDb(() => {
    const { proyectos, tareas } = mk();
    const pid = proyectos.createProyecto({ nombre: 'ERP Cliente' });
    const hid = proyectos.createHito(pid, { nombre: 'Relevamiento', fecha_objetivo: '2026-12-31' });

    const t1 = tareas.createTarea({ titulo: 'Entrevistas', proyecto_id: pid, hito_id: hid, horas_estimadas: 8 });
    const sub = tareas.createTarea({ titulo: 'Entrevista gerencia', parent_tarea_id: t1 });
    assert.equal(tareas.getTareaById(sub).proyecto_id, pid, 'la subtarea hereda el proyecto del padre');
    const t2 = tareas.createTarea({ titulo: 'Informe', proyecto_id: pid, hito_id: hid, bloqueada_por_id: t1 });

    assert.throws(() => tareas.updateTarea(t2, { estado: 'En Proceso' }), /bloqueada/);
    assert.throws(() => tareas.updateTarea(t1, { estado: 'Completada' }), /subtarea/);
    assert.throws(() => tareas.updateTarea(t1, { parent_tarea_id: sub }), /ciclo/);
    assert.throws(() => tareas.updateTarea(t1, { bloqueada_por_id: t1 }), /sí misma/);
    assert.throws(() => tareas.createTarea({ titulo: 'X', proyecto_id: 9999 }), /proyecto indicado no existe/);

    tareas.updateTarea(sub, { estado: 'Completada' });
    tareas.updateTarea(t1, { estado: 'Completada' });
    tareas.updateTarea(t2, { estado: 'En Proceso' });

    const hito = proyectos.listHitos(pid)[0];
    assert.equal(hito.tareas_total, 2);
    assert.equal(hito.tareas_completadas, 1);
    assert.equal(hito.avance_pct, 50);
    const resumen = proyectos.getProyecto(pid);
    assert.equal(resumen.tareas_total, 3);
    assert.equal(resumen.avance_pct, 67);
    assert.equal(tareas.listTareas({ proyecto_id: pid, parent_tarea_id: 'raiz' }).length, 2);
    assert.throws(() => proyectos.deleteProyecto(pid), /Cancelalo/);
  });
});

test('Proyectos: partes de horas acumulan horas_reales, validan límites y alimentan "Mi Día"', async () => {
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_pry', nombre: 'Admin Proyectos', password: 'Password123!' });
    const uid = admin.user.id;
    const { proyectos, tareas, tiempos } = mk();
    const pid = proyectos.createProyecto({ nombre: 'Soporte', presupuesto_horas: 10 });
    const ayer = '2020-01-01';
    const tid = tareas.createTarea({ titulo: 'Ajustar reportes', proyecto_id: pid, responsable_id: uid, fecha_vencimiento: ayer });

    tiempos.registrarTiempo({ tarea_id: tid, minutos: 90, facturable: true });
    const t2 = tiempos.registrarTiempo({ tarea_id: tid, minutos: 30 });
    assert.equal(tareas.getTareaById(tid).horas_reales, 2);
    assert.throws(() => tiempos.registrarTiempo({ tarea_id: tid, minutos: 0 }), /mayores a cero/);
    assert.throws(() => tiempos.registrarTiempo({ tarea_id: tid, minutos: 2000 }), /24 horas/);
    assert.throws(() => tiempos.registrarTiempo({ tarea_id: 9999, minutos: 10 }), /no existe/);

    const p = proyectos.getProyecto(pid);
    assert.equal(p.horas_reales, 2);
    assert.equal(p.horas_facturables, 1.5);
    assert.equal(p.consumo_presupuesto_pct, 20);
    assert.equal(p.tareas_atrasadas, 1);

    tiempos.deleteTiempo(t2);
    assert.equal(tareas.getTareaById(tid).horas_reales, 1.5);

    const miDia = tareas.listTareas({ mi_dia: true, usuario_id: uid });
    assert.equal(miDia.length, 1, 'la tarea vencida del usuario aparece en Mi Día');
    assert.equal(tareas.listTareas({ mi_dia: true, usuario_id: uid + 99 }).length, 0);
  });
});

test('Proyectos: aislamiento multiempresa de proyectos, hitos y partes de horas', async () => {
  await withIsolatedDb(() => {
    const empresaRepo = new BaseRepository({ model: MODELS.empresas });
    const emp2 = empresaRepo.create({ nombre: 'Emp 2', razon_social: 'Emp 2', cuit: '30711111111', condicion_iva: 'responsable_inscripto', activa: 1 });
    const { proyectos } = mk();

    const idEmp1 = runWithEmpresa(1, () => proyectos.createProyecto({ nombre: 'Solo Emp 1', codigo: 'PRY-X' }));
    const idEmp2 = runWithEmpresa(emp2, () => proyectos.createProyecto({ nombre: 'Solo Emp 2', codigo: 'PRY-X' }));
    assert.notEqual(idEmp1, idEmp2, 'el mismo código se admite en empresas distintas');

    runWithEmpresa(emp2, () => {
      assert.equal(proyectos.listProyectos().length, 1);
      assert.equal(proyectos.getProyecto(idEmp1), null);
      assert.throws(() => proyectos.createHito(idEmp1, { nombre: 'Intruso' }), /no existe/);
    });
  });
});

test('Proyectos Fase 2: eventos de calendario, validaciones y calendario unificado (eventos + hitos + tareas)', async () => {
  await withIsolatedDb(() => {
    const empresaRepo = new BaseRepository({ model: MODELS.empresas });
    const emp2 = empresaRepo.create({ nombre: 'Emp 2', razon_social: 'Emp 2', cuit: '30711111111', condicion_iva: 'responsable_inscripto', activa: 1 });
    const { proyectos, tareas, eventos } = mk();

    const pid = proyectos.createProyecto({ nombre: 'Calendario Test' });
    proyectos.createHito(pid, { nombre: 'Hito 1', fecha_objetivo: '2026-05-15' });
    const tActiva = tareas.createTarea({ titulo: 'Entrega parcial', proyecto_id: pid, fecha_vencimiento: '2026-05-10' });
    const tCancel = tareas.createTarea({ titulo: 'Cancelada', proyecto_id: pid, fecha_vencimiento: '2026-05-11', estado: 'Cancelada' });
    assert.ok(tActiva && tCancel);

    assert.throws(() => eventos.createEvento({ titulo: '', fecha_inicio: '2026-05-01' }), /título del evento es obligatorio/);
    assert.throws(() => eventos.createEvento({ titulo: 'Sin fecha' }), /fecha de inicio es obligatoria/);
    assert.throws(() => eventos.createEvento({ titulo: 'Invertida', fecha_inicio: '2026-05-10', fecha_fin: '2026-05-05' }), /no puede ser anterior/);
    assert.throws(() => eventos.createEvento({ titulo: 'Proyecto inexistente', proyecto_id: 9999, fecha_inicio: '2026-05-05' }), /proyecto indicado no existe/);

    const evId = eventos.createEvento({ proyecto_id: pid, titulo: 'Kickoff', tipo: 'reunion', fecha_inicio: '2026-05-02' });
    eventos.updateEvento(evId, { tipo: 'entrega', fecha_fin: '2026-05-03' });
    assert.equal(eventos.listEventos({ proyecto_id: pid })[0].tipo, 'entrega');

    const cal = eventos.getCalendarioUnificado({ proyecto_id: pid, desde: '2026-05-01', hasta: '2026-05-31' });
    assert.equal(cal.length, 3, 'incluye 1 evento, 1 hito y 1 tarea activa (excluye cancelada)');
    assert.deepEqual(cal.map(c => c.origen), ['evento', 'tarea', 'hito']);

    runWithEmpresa(emp2, () => {
      assert.equal(eventos.listEventos().length, 0);
      assert.equal(eventos.getCalendarioUnificado().length, 0);
    });

    assert.equal(eventos.deleteEvento(evId), true);
  });
});

test('Proyectos Fase 3: documentos wiki, snapshot de métricas, sanitización HTML y exportación PDF', async () => {
  await withIsolatedDb(() => {
    const empresaRepo = new BaseRepository({ model: MODELS.empresas });
    const emp2 = empresaRepo.create({ nombre: 'Emp 2', razon_social: 'Emp 2', cuit: '30711111111', condicion_iva: 'responsable_inscripto', activa: 1 });
    const { proyectos, tareas, tiempos, docs } = mk();

    const pid = proyectos.createProyecto({ nombre: 'Wiki Test', presupuesto_horas: 20 });
    const tid = tareas.createTarea({ titulo: 'Redactar manual', proyecto_id: pid, estado: 'Completada', horas_estimadas: 4 });
    tiempos.registrarTiempo({ tarea_id: tid, minutos: 120, facturable: true });

    const artRoot = docs.createDocumento({ proyecto_id: pid, tipo: 'articulo', titulo: 'Manual Raíz', contenido_html: '<p>Hola</p><script>alert(1)</script>' });
    const artChild = docs.createDocumento({ proyecto_id: pid, parent_id: artRoot, tipo: 'guia', titulo: 'Subguía' });
    assert.ok(!docs.getDocumento(artRoot).contenido_html.includes('<script'), 'debe sanitizar HTML');
    assert.throws(() => docs.updateDocumento(artRoot, { parent_id: artChild }), /ciclos/);

    const infId = docs.createDocumento({ proyecto_id: pid, tipo: 'informe', titulo: 'Informe Avance', contenido_html: '<h2>Resumen</h2><ul><li>Hito OK</li></ul>' });
    const inf = docs.getDocumento(infId);
    assert.equal(inf.metricas.tareas_total, 1);
    assert.equal(inf.metricas.horas_reales, 2);

    docs.publicarDocumento(infId);
    assert.equal(docs.getDocumento(infId).estado, 'Publicado');
    assert.throws(() => docs.deleteDocumento(infId), /Publicado/);

    const pdfBuf = renderDocument(specDocumento(docs.getDocumento(infId), { nombre: 'Vagnora Test' }), { nombre: 'Vagnora Test' });
    assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-', 'debe generar un PDF válido');

    runWithEmpresa(emp2, () => {
      assert.equal(docs.listDocumentos().length, 0);
      assert.equal(docs.getDocumento(infId), null);
    });
  });
});

test('Proyectos Fase 4: formulaEngine seguro (sin eval) y ProyectoHojaService con CSV y multiempresa', async () => {
  const out = evaluateGrid([
    [10, 2, '=A1*B1'],
    [20, 3, '=A2*B2'],
    ['Total', '=SUMA(B1:B2)', '=SUMA(C1:C2)'],
    ['Prom', '=PROMEDIO(C1:C2)', '=SI(C3>50; "OK"; "BAJO")'],
    ['MinMax', '=MIN(A1:A2)', '=MAX(A1:A2)'],
    ['DivCero', '=10/0', '=C6'],
  ]);
  assert.equal(out[0][2], 20);
  assert.equal(out[1][2], 60);
  assert.equal(out[2][1], 5);
  assert.equal(out[2][2], 80);
  assert.equal(out[3][1], 40);
  assert.equal(out[3][2], 'OK');
  assert.equal(out[4][1], 10);
  assert.equal(out[4][2], 20);
  assert.equal(out[5][1], '#DIV/0!');
  assert.equal(out[5][2], '#CICLO!');

  // TRANSPONER: la matriz girada se derrama sobre las celdas vecinas vacías.
  const t1 = evaluateGrid([
    [1, 2, 3],
    [4, 5, 6],
    ['=TRANSPONER(A1:C2)', '', ''],
    ['', '', ''],
    ['', '', ''],
  ]);
  assert.equal(t1[2][0], 1);
  assert.equal(t1[2][1], 4);
  assert.equal(t1[3][0], 2);
  assert.equal(t1[3][1], 5);
  assert.equal(t1[4][0], 3);
  assert.equal(t1[4][1], 6);
  // Referencias: a una celda cubierta vale el valor derramado; al ancla, su primera celda.
  const t2 = evaluateGrid([
    [1, 2, '=B3', '=A3+1'],
    [4, 5, '', ''],
    ['=TRANSPONER(A1:B2)', '', '', ''],
    ['', '', '', ''],
  ]);
  assert.equal(t2[0][2], 4);
  assert.equal(t2[0][3], 2);
  // Si una celda ocupada bloquea el derrame, el ancla muestra #DESBORDAMIENTO!.
  const t3 = evaluateGrid([
    [1, 2],
    [3, 4],
    ['=TRANSPONER(A1:B2)', 'ocupado'],
    ['', ''],
  ]);
  assert.equal(t3[2][0], '#DESBORDAMIENTO!');
  // Anidada dentro de una agregación y con el alias en inglés.
  assert.equal(evaluateGrid([[1, 2], [3, 4], ['=SUMA(TRANSPONER(A1:B2))']])[2][0], 10);
  assert.equal(evaluateGrid([[1, 2], [3, 4], ['=SUMA(TRANSPOSE(A1:B2))']])[2][0], 10);
  assert.ok(SUPPORTED_FUNCTIONS.includes('TRANSPONER'));
  assert.ok(FUNCTION_CATALOG.some(f => f.name === 'TRANSPONER' && f.example.includes('TRANSPONER')));

  await withIsolatedDb(() => {
    const empresaRepo = new BaseRepository({ model: MODELS.empresas });
    const emp2 = empresaRepo.create({ nombre: 'Emp 2', razon_social: 'Emp 2', cuit: '30711111111', condicion_iva: 'responsable_inscripto', activa: 1 });
    const { proyectos, hojas } = mk();

    const pid = proyectos.createProyecto({ nombre: 'Hojas Test' });
    const hid = hojas.createHoja({
      proyecto_id: pid,
      nombre: 'Presupuesto',
      columnas: [{ key: 'c1', nombre: 'Item', tipo: 'text' }, { key: 'c2', nombre: 'Monto', tipo: 'currency' }],
      filas: [['Insumos', 1000], ['Mano de obra', '=B1*2']],
    });
    const h = hojas.getHoja(hid);
    assert.equal(h.columnas.length, 2);
    assert.equal(h.filas[1][1], '=B1*2');
    const csv = hojas.exportCsv(hid);
    assert.ok(csv.includes('Item,Monto') && csv.includes('Insumos,1000'));

    runWithEmpresa(emp2, () => {
      assert.equal(hojas.listHojas().length, 0);
      assert.equal(hojas.getHoja(hid), null);
    });
  });
});

test('Proyectos Fase 5: tableros personalizados, métricas de productividad de equipo y aislamiento multiempresa', async () => {
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_tb', nombre: 'Admin Tablero', password: 'Password123!' });
    const empresaRepo = new BaseRepository({ model: MODELS.empresas });
    const emp2 = empresaRepo.create({ nombre: 'Emp 2', razon_social: 'Emp 2', cuit: '30711111111', condicion_iva: 'responsable_inscripto', activa: 1 });
    const { proyectos, tareas, tiempos, tableros } = mk();

    const pid = proyectos.createProyecto({ nombre: 'Tablero Test' });
    const t1 = tareas.createTarea({ titulo: 'En término', proyecto_id: pid, responsable_id: admin.user.id, fecha_vencimiento: '2099-12-31', estado: 'Completada' });
    const t2 = tareas.createTarea({ titulo: 'Activa', proyecto_id: pid, responsable_id: admin.user.id });
    tiempos.registrarTiempo({ tarea_id: t1, minutos: 120, facturable: true }, admin.user);
    tiempos.registrarTiempo({ tarea_id: t2, minutos: 60, facturable: false }, admin.user);

    const tbId = tableros.createTablero({
      proyecto_id: pid,
      nombre: 'Tablero Semanal',
      widgets: [
        { id: 'w1', tipo: 'kpis', titulo: 'KPIs' },
        { id: 'w_invalid', tipo: 'desconocido', titulo: 'Ignorado' },
        { id: 'w2', tipo: 'grafico_carga', titulo: 'Carga' },
      ],
    }, admin.user);
    const tb = tableros.getTablero(tbId);
    assert.equal(tb.widgets.length, 2, 'filtra tipos de widget desconocidos');

    const prod = tableros.getMetricasEquipo({ proyecto_id: pid });
    assert.equal(prod.tareas_total, 2);
    assert.equal(prod.tareas_completadas, 1);
    assert.equal(prod.cumplimiento_pct, 100);
    assert.equal(prod.horas_facturables, 2);
    assert.equal(prod.horas_internas, 1);
    assert.equal(prod.por_miembro.length, 1);

    runWithEmpresa(emp2, () => {
      assert.equal(tableros.listTableros().length, 0);
      assert.equal(tableros.getTablero(tbId), null);
    });
  });
});

test('Proyectos tableros: configuración por bloque respetada, compartir y principal exclusivo', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_tb2', nombre: 'Admin Tablero 2', password: 'Password123!' });
    const { tableros } = mk();
    const user = admin.user;

    const tb1 = tableros.createTablero({
      nombre: 'Principal',
      es_default: 1,
      compartido: true,
      widgets: [
        { id: 'a', tipo: 'articulo', titulo: 'Doc', config: { documento_id: 7, clave_mala: 'x' } },
        { id: 'b', tipo: 'lista_tareas', titulo: 'Lista', config: { estado: 'Pendiente', solo_mias: 1, limite: 500 } },
        { id: 'c', tipo: 'mis_tareas', titulo: 'Mías', config: {} },
        { id: 'd', tipo: 'vencimientos', titulo: 'Vencen', config: {} },
        { id: 'e', tipo: 'avance_proyectos', titulo: 'Avance', config: {} },
      ],
    }, user);
    const leido1 = tableros.getTablero(tb1);
    assert.equal(leido1.usuario_id, null, 'compartido queda sin dueño y visible para el equipo');
    assert.equal(leido1.widgets.length, 5);
    assert.deepEqual(leido1.widgets[0].config, { documento_id: 7 });
    assert.deepEqual(leido1.widgets[1].config, { estado: 'Pendiente', solo_mias: 1, limite: 100 });

    const tb2 = tableros.createTablero({ nombre: 'Otro principal', es_default: 1, compartido: true, widgets: [] }, user);
    assert.equal(Number(tableros.getTablero(tb1).es_default), 0, 'el nuevo principal apaga al anterior');
    assert.equal(Number(tableros.getTablero(tb2).es_default), 1);

    tableros.updateTablero(tb2, { compartido: false }, user);
    assert.equal(Number(tableros.getTablero(tb2).usuario_id), Number(user.id), 'al dejar de compartir vuelve al dueño');
    assert.equal(tableros.listTableros({ usuario_id: user.id }).length, 2);
    assert.equal(tableros.listTableros({ usuario_id: 99999 }).length, 1, 'otro usuario solo ve el compartido');
  });
});

test('Proyectos Fase 6: vínculo Usuario->Contacto, firma electrónica (Ley 25.506), integridad SHA-256, portal externo y PDF', async () => {
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_firma', nombre: 'Admin Firma', password: 'Password123!' });
    const uid = authSvc.createUsuario({
      username: 'firmante1',
      nombre: 'María López',
      email: 'maria@empresa.com',
      password: 'ClaveUser1!',
      grupo_id: admin.user.grupo_id,
      crear_contacto: true,
      tipo_documento: 'CUIL',
      cuit: '27301112225',
      direccion: 'Av. Corrientes 1234',
    });
    const usrRow = authSvc.listUsuarios().find(u => u.id === uid);
    assert.ok(usrRow.contacto_id, 'createUsuario debe vincular contacto automático');
    assert.equal(usrRow.contacto_cuit, '27-30111222-5');

    const { proyectos, docs, firmas } = mk();
    const pid = proyectos.createProyecto({ nombre: 'Contrato Legal' });
    const docId = docs.createDocumento({ proyecto_id: pid, tipo: 'informe', titulo: 'Informe Final', contenido_html: '<p>Versión original</p>' });

    // Contraseña incorrecta rechazada
    assert.throws(() => firmas.firmarInterno({ entidad_tipo: 'proyecto_documento', entidad_id: docId, tipo_firma: 'interna_reauth', password: 'mal' }, usrRow), /incorrecta/);

    // Firma interna válida toma snapshot del contacto
    const f1 = firmas.firmarInterno({ entidad_tipo: 'proyecto_documento', entidad_id: docId, tipo_firma: 'interna_reauth', password: 'ClaveUser1!' }, usrRow, { ip: '127.0.0.1' });
    assert.equal(f1.firmante_nombre, 'María López');
    assert.equal(f1.firmante_tipo_doc, 'CUIL');
    assert.equal(f1.firmante_dni, '27-30111222-5');
    assert.equal(f1.firmante_direccion, 'Av. Corrientes 1234');

    // Enlace externo y firma única
    const link = firmas.crearEnlaceExterno({ entidad_tipo: 'proyecto_documento', entidad_id: docId, firmante_nombre: 'Cliente Externo', firmante_dni: '30711111111', firmante_tipo_doc: 'CUIT' }, usrRow);
    const resumen = firmas.getResumenPorToken(link.token);
    assert.equal(resumen.documento_titulo, 'Informe Final');
    firmas.firmarConToken(link.token, { firmante_nombre: 'Cliente Externo', firmante_dni: '30711111111', trazo_svg_data: 'M 10 10 L 50 40' });
    assert.throws(() => firmas.getResumenPorToken(link.token), /ya fue utilizado/);

    let lista = firmas.listarFirmas('proyecto_documento', docId);
    assert.equal(lista.length, 2);
    assert.ok(lista.every(f => f.integridad_valida === true));

    // PDF estampado con firmas y QR
    const pdfBuf = renderDocument(specDocumento({ ...docs.getDocumento(docId), firmas: lista }, { nombre: 'Vagnora' }), { nombre: 'Vagnora' });
    assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-');

    // Modificar el documento invalida la integridad
    docs.updateDocumento(docId, { contenido_html: '<p>Versión alterada</p>' });
    lista = firmas.listarFirmas('proyecto_documento', docId);
    assert.ok(lista.every(f => f.integridad_valida === false), 'debe detectar modificación posterior a la firma');
  });
});

test('Proyectos Fase 7: CRM Ganado crea proyecto, facturar horas crea venta Borrador y orden.atrasada crea tarea', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_int', nombre: 'Admin Int', password: 'Password123!' });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const cid = contactoRepo.create({ nombre: 'Cliente Integración SA', es_cliente: 1 });

    const crm = new CrmPipelineService();
    const op = crm.createOportunidad({ titulo: 'Implementación Integral', contacto_id: cid, valor_estimado: 500000 }, admin.user);
    const opId = op?.id ?? op;
    crm.moverEtapa(opId, { etapa: 'Ganado' }, admin.user);

    const { proyectos, tareas, tiempos, integracion } = mk();
    const creados = proyectos.listProyectos();
    assert.equal(creados.length, 1);
    assert.equal(creados[0].crm_oportunidad_id, opId);
    assert.equal(creados[0].presupuesto_monto, 500000);

    const pid = creados[0].id;
    const tid = tareas.createTarea({ titulo: 'Consultoría', proyecto_id: pid }, admin.user);
    tiempos.registrarTiempo({ tarea_id: tid, minutos: 180, facturable: true }, admin.user);

    const fact = integracion.facturarHorasPendientes(pid, { tarifa_hora: 10000 }, admin.user);
    assert.equal(fact.horas_facturadas, 3);
    assert.ok(fact.venta_id > 0);
    assert.throws(() => integracion.facturarHorasPendientes(pid, { tarifa_hora: 10000 }, admin.user), /No hay horas facturables pendientes/);

    const rent = integracion.getRentabilidadYVinculos(pid);
    assert.equal(rent.horas_facturadas, 3);
    assert.equal(rent.horas_facturables_pendientes, 0);
    assert.equal(rent.ventas.length, 1);
    assert.equal(rent.ventas[0].estado, 'Borrador');

    domainBus.emit('orden.atrasada', { orden: { id: 77, codigo: 'OP-077' }, proyecto_id: pid, user: admin.user });
    assert.ok(tareas.listTareas({ proyecto_id: pid }).some(t => t.referencia_tipo === 'orden_produccion' && t.referencia_id === 77));
  });
});

test('Proyectos Fase 5 CCT: presupuesto por escala y facturación de horas con tarifa CCT del período', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_cct_pry', nombre: 'Admin CCT Pry', password: 'Password123!' });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const cid = contactoRepo.create({ nombre: 'Cliente CCT SA', es_cliente: 1 });

    const conv = createConvenio({ nombre: 'CCT Servicios (UTICRA)', codigo: 'UTICRA' });
    createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 200000, vigencia_desde: '2026-01', vigencia_hasta: '2026-06',
    });
    const catNueva = createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 300000, vigencia_desde: '2026-07', vigencia_hasta: '',
    });
    const convAjeno = createConvenio({ nombre: 'CCT Otro', codigo: 'OTRO' });

    const { proyectos, tareas, tiempos, integracion } = mk();
    assert.throws(() => proyectos.createProyecto({
      nombre: 'Cruce inválido', convenio_cct_id: convAjeno.id, categoria_cct_id: catNueva.id,
    }), /no pertenece al convenio/);

    const pid = proyectos.createProyecto({
      nombre: 'Proyecto CCT',
      contacto_id: cid,
      fecha_inicio: '2026-03-10',
      presupuesto_horas: 10,
      categoria_cct_id: catNueva.id,
    }, admin.user);
    let p = proyectos.getProyecto(pid);
    assert.equal(Number(p.convenio_cct_id), Number(conv.id), 'el convenio se deriva de la categoría');
    assert.equal(p.categoria_cct_nombre, 'Oficial');
    assert.equal(Number(p.presupuesto_monto), 10000, '10 h × escala Mar-2026 ($200000/200)');
    assert.equal(Number(p.costo_hora_cct), 1000);

    // Al mover el inicio a la vigencia nueva y dejar el monto en 0, el presupuesto se recalcula.
    proyectos.updateProyecto(pid, { fecha_inicio: '2026-09-10', presupuesto_monto: 0 }, admin.user);
    p = proyectos.getProyecto(pid);
    assert.equal(Number(p.presupuesto_monto), 15000, '10 h × escala desde Jul-2026 ($300000/200)');
    assert.equal(Number(p.costo_hora_cct), 1500);

    const tid = tareas.createTarea({ titulo: 'Consultoría CCT', proyecto_id: pid }, admin.user);
    tiempos.registrarTiempo({ tarea_id: tid, minutos: 120, facturable: true, fecha: '2026-03-15' }, admin.user);
    const fact = integracion.facturarHorasPendientes(pid, {}, admin.user);
    assert.equal(fact.horas_facturadas, 2);
    assert.equal(fact.fuente_tarifa, 'cct');
    assert.equal(fact.tarifa_hora, 1000, 'las horas de marzo facturan con la escala de marzo');

    tiempos.registrarTiempo({ tarea_id: tid, minutos: 60, facturable: true, fecha: '2026-09-05' }, admin.user);
    const factManual = integracion.facturarHorasPendientes(pid, { tarifa_hora: 9999 }, admin.user);
    assert.equal(factManual.fuente_tarifa, 'manual');
    assert.equal(factManual.tarifa_hora, 9999);
  });
});

test('Proyectos Fase 9: expedientes jerárquicos, ensamblado de plantillas/cláusulas, CONTRATO_SM, alertas y facturación', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_ctr', nombre: 'Admin Ctr', password: 'Password123!' });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const cid = contactoRepo.create({ nombre: 'Distribuidora Sur', razon_social: 'Distribuidora Sur SA', cuit: '30712345671', es_cliente: 1 });

    const { carpetas, assembler, contratos, tareas } = mk();
    const expId = carpetas.createCarpeta({ nombre: 'Expediente 2026', tipo: 'expediente', contacto_id: cid }, admin.user);
    const subId = carpetas.createCarpeta({ nombre: 'Anexos', tipo: 'carpeta', parent_id: expId }, admin.user);
    assert.throws(() => carpetas.updateCarpeta(expId, { parent_id: subId }), /ciclos/);

    const clId = assembler.createClausula({ titulo: 'Confidencialidad', categoria: 'confidencialidad', contenido_html: '<p>CUIT {{cliente.cuit}}</p>' }, admin.user);
    const plId = assembler.createPlantilla({ nombre: 'Contrato Servicios', tipo_documento: 'contrato', cuerpo_html: '<p>Entre {{empresa.nombre}} y {{cliente.razon_social}}</p>', clausulas_ids: [clId] }, admin.user);

    const ctrId = contratos.createContrato({
      titulo: 'Soporte Anual',
      contacto_id: cid,
      carpeta_id: expId,
      plantilla_id: plId,
      monto_total: 120000,
      fecha_inicio: '2026-01-01',
      fecha_fin: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
      dias_preaviso: 15,
    }, admin.user);
    const ctr = contratos.getContrato(ctrId);
    assert.match(ctr.numero, /^CTR-\d{4}-001$/);
    assert.ok(ctr.documento_html.includes('Distribuidora Sur SA') && ctr.documento_html.includes('30712345671'));

    assert.throws(() => contratos.updateContrato(ctrId, { estado: 'Rescindido' }) && contratos.updateContrato(ctrId, { estado: 'Vigente' }), /Transición inválida/);

    // Probamos transición válida a Vigente y detección de vencimiento
    const ctr2Id = contratos.createContrato({
      titulo: 'Mantenimiento Mensual',
      contacto_id: cid,
      carpeta_id: expId,
      monto_total: 45000,
      fecha_fin: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
      dias_preaviso: 15,
    }, admin.user);
    contratos.updateContrato(ctr2Id, { estado: 'Vigente' }, admin.user);
    const alertas = contratos.detectarAlertasVencimiento(admin.user);
    assert.equal(alertas.length, 1);
    assert.equal(contratos.getContrato(ctr2Id).estado, 'Por Vencer');
    assert.equal(tareas.listTareas({ referencia_tipo: 'contrato', referencia_id: ctr2Id }).length, 1);

    const fact = contratos.facturarContrato(ctr2Id, {}, admin.user);
    assert.ok(fact.venta_id > 0);
    assert.equal(carpetas.getContenido(expId).contratos.length, 2);
  });
});

test('Proyectos PDF Toolkit: dividir, fusionar, anotar y completar formularios AcroForm (0 dependencias)', async () => {
  // Generamos dos PDFs nativos (uno de 2 páginas y otro de 1 página)
  const docA = new PdfDocument();
  docA.addPage(210, 297);
  docA.text('Pagina 1A', 20, 30);
  docA.addPage(210, 297);
  docA.text('Pagina 2A', 20, 30);
  const bufA = docA.toBuffer();

  const docB = new PdfDocument();
  docB.addPage(210, 297);
  docB.text('Pagina 1B', 20, 30);
  const bufB = docB.toBuffer();

  assert.equal(inspectPdf(bufA).pageCount, 2);
  const splitBuf = splitPdf(bufA, [2]);
  assert.equal(inspectPdf(splitBuf).pageCount, 1);

  const mergedBuf = mergePdfs([bufA, bufB]);
  assert.equal(inspectPdf(mergedBuf).pageCount, 3);

  const annBuf = annotatePdf(bufB, [{ page: 1, type: 'stamp', text: 'APROBADO', xMm: 20, yMm: 40 }]);
  assert.equal(inspectPdf(annBuf).pageCount, 1);

  // PDF con AcroForm simple para probar inspección y completado
  const acroPdf = Buffer.from([
    '%PDF-1.4',
    '1 0 obj',
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] >> >>',
    'endobj',
    '2 0 obj',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    'endobj',
    '3 0 obj',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [4 0 R 5 0 R] >>',
    'endobj',
    '4 0 obj',
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (razon_social) /V () /Rect [50 700 250 720] >>',
    'endobj',
    '5 0 obj',
    '<< /Type /Annot /Subtype /Widget /FT /Btn /T (acepta) /V /Off /Rect [50 660 70 680] >>',
    'endobj',
    'trailer',
    '<< /Size 6 /Root 1 0 R >>',
    '%%EOF',
  ].join('\n'), 'latin1');

  const insp = inspectPdf(acroPdf);
  assert.equal(insp.fields.length, 2);
  const filled = fillPdfForm(acroPdf, { razon_social: 'Vagnora SA', acepta: true });
  const inspFilled = inspectPdf(filled);
  assert.equal(inspFilled.fields.find(f => f.name === 'razon_social').value, 'Vagnora SA');
  assert.equal(inspFilled.fields.find(f => f.name === 'acepta').value, 'Yes');

  // ArchivoGestionService integrado con adjuntos en BD aislada
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_pdf', nombre: 'Admin PDF', password: 'Password123!' });
    const archSvc = new ArchivoGestionService();
    const a1 = archSvc.saveAdjuntoFn({ tipo: 'carpeta', id: 1, nombre: 'a.pdf', mime_type: 'application/pdf', data_base64: bufA.toString('base64'), user: admin.user });
    const a2 = archSvc.saveAdjuntoFn({ tipo: 'carpeta', id: 1, nombre: 'b.pdf', mime_type: 'application/pdf', data_base64: bufB.toString('base64'), user: admin.user });

    const merged = archSvc.mergeAdjuntosPdf({ adjunto_ids: [a1, a2], nombre: 'unido.pdf' }, admin.user);
    assert.equal(archSvc.inspectAdjuntoPdf(merged.id).pageCount, 3);
    const splitted = archSvc.splitAdjuntoPdf({ adjunto_id: merged.id, paginas: '1,3' }, admin.user);
    assert.equal(archSvc.inspectAdjuntoPdf(splitted.id).pageCount, 2);
    assert.ok(archSvc.listAllAdjuntos({ categoria: 'pdf' }).length >= 4);
  });
});

test('Proyectos PDF Creator & Converter: crear PDF de texto, CSV->PDF y constructor AcroForm + completado', async () => {
  const txtPdf = createPdfFromContent({ title: 'Nota Técnica', bodyHtml: '<h2>Punto 1</h2><p>Detalle operativo</p>' });
  assert.equal(inspectPdf(txtPdf).pageCount, 1);

  const csvPdf = convertCsvToPdf('Producto,Cantidad,Precio\nBotas,10,5000\nCinto,5,2500', { title: 'Lista' });
  assert.equal(inspectPdf(csvPdf).pageCount, 1);

  const formPdf = createAcroFormPdf({
    title: 'Alta de Proveedor',
    subtitle: 'Completar todos los campos',
    fields: [
      { name: 'razon_social', label: 'Razón Social', type: 'text' },
      { name: 'cuit', label: 'CUIT', type: 'text' },
      { name: 'acepta_terminos', label: 'Acepto términos', type: 'checkbox' },
    ],
  });
  const insp = inspectPdf(formPdf);
  assert.equal(insp.pageCount, 1);
  assert.equal(insp.fields.length, 3);

  const filled = fillPdfForm(formPdf, { razon_social: 'Cuero Norte SRL', cuit: '30711223343', acepta_terminos: true });
  const inspAfter = inspectPdf(filled);
  assert.equal(inspAfter.fields.find(f => f.name === 'razon_social').value, 'Cuero Norte SRL');
  assert.equal(inspAfter.fields.find(f => f.name === 'acepta_terminos').value, 'Yes');

  // Conversión de PNG 1x1 y CSV vía ArchivoGestionService
  const png1x1Base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await withIsolatedDb(() => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_conv', nombre: 'Admin Conv', password: 'Password123!' });
    const archSvc = new ArchivoGestionService();
    const imgId = archSvc.saveAdjuntoFn({ tipo: 'carpeta', id: 1, nombre: 'foto.png', mime_type: 'image/png', data_base64: png1x1Base64, user: admin.user });
    const convImg = archSvc.convertToPdfAdjunto({ mode: 'adjunto_imagen', adjunto_id: imgId }, admin.user);
    assert.equal(archSvc.inspectAdjuntoPdf(convImg.id).pageCount, 1);
    const convCsv = archSvc.convertToPdfAdjunto({ mode: 'csv', csvText: 'A,B\n1,2', nombre: 'tabla.pdf' }, admin.user);
    assert.equal(archSvc.inspectAdjuntoPdf(convCsv.id).pageCount, 1);
    const createdForm = archSvc.createAcroFormPdfAdjunto({ title: 'Encuesta', fields: [{ name: 'ok', label: 'OK', type: 'checkbox' }] }, admin.user);
    assert.equal(archSvc.inspectAdjuntoPdf(createdForm.id).fields.length, 1);
  });
});

function mockReqRes(method, url, body = null) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = {};
  if (body !== null) {
    queueMicrotask(() => {
      req.emit('data', JSON.stringify(body));
      req.emit('end');
    });
  } else {
    queueMicrotask(() => req.emit('end'));
  }
  const chunks = [];
  const res = {
    statusCode: 200,
    headers: {},
    writableEnded: false,
    writeHead(st, hdrs = {}) { this.statusCode = st; Object.assign(this.headers, hdrs); },
    end(buf) { if (buf) chunks.push(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf))); this.writableEnded = true; },
    json() { return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); },
  };
  return { req, res };
}

test('Router declarativo (http.js): CRUD, params, query y 404 en rutas de proyectos/firmas/archivos', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_rt', nombre: 'Admin Router', password: 'Password123!' });
    const c1 = mockReqRes('POST', '/api/proyectos', { nombre: 'Proyecto Router' });
    assert.equal(await handleProyectoRoutes(c1.req, c1.res, '/api/proyectos', admin.user), true);
    assert.equal(c1.res.statusCode, 201);
    const pid = c1.res.json().id;

    const g1 = mockReqRes('GET', `/api/proyectos/${pid}`);
    await handleProyectoRoutes(g1.req, g1.res, `/api/proyectos/${pid}`, admin.user);
    assert.equal(g1.res.statusCode, 200);
    assert.equal(g1.res.json().nombre, 'Proyecto Router');

    const nf = mockReqRes('GET', '/api/proyectos/99999');
    await handleProyectoRoutes(nf.req, nf.res, '/api/proyectos/99999', admin.user);
    assert.equal(nf.res.statusCode, 404);

    const arch = mockReqRes('GET', '/api/archivos?categoria=pdf');
    assert.equal(await handleArchivoRoutes(arch.req, arch.res, '/api/archivos', admin.user), true);
    assert.equal(arch.res.statusCode, 200);
    assert.ok(Array.isArray(arch.res.json()));

    const tNo = mockReqRes('GET', '/api/tareas/99999');
    await handleTareaRoutes(tNo.req, tNo.res, '/api/tareas/99999', admin.user);
    assert.equal(tNo.res.statusCode, 404);

    assert.equal(await handleFirmaRoutes(mockReqRes('GET', '/api/otro').req, mockReqRes('GET', '/api/otro').res, '/api/otro', admin.user), false);
    assert.equal(await handlePublicFirmaRoutes(mockReqRes('GET', '/api/firmas/public/noexiste1234567890').req, mockReqRes('GET', '/api/firmas/public/noexiste1234567890').res, '/api/firmas/public/noexiste1234567890'), true);
  });
});

test('Proyectos: rentabilidad presupuesto vs real (ingresos sin duplicar, compras, costo hora CCT) y vínculo pedido-venta', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_rent', nombre: 'Admin Rent', password: 'Password123!' });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const cid = contactoRepo.create({ nombre: 'Cliente Rent SA', es_cliente: 1 });
    const provId = contactoRepo.create({ nombre: 'Proveedor Rent SA', es_proveedor: 1 });

    const conv = createConvenio({ nombre: 'CCT Rentabilidad', codigo: 'UTICRA-RENT' });
    const cat = createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 200000, vigencia_desde: '2026-01', vigencia_hasta: '',
    });

    const { proyectos, tareas, tiempos } = mk();
    const pry = proyectos.createProyecto({
      nombre: 'Proyecto Rentable', presupuesto_monto: 100000, categoria_cct_id: cat.id,
    }, admin.user);
    const pid = pry.id ?? pry;

    const tid = tareas.createTarea({ titulo: 'Trabajo rentable', proyecto_id: pid }, admin.user);
    const pltId = createPlantilla({ nombre: 'Insumo Rent', codigo: 'INS-RENT', tipo: 'almacenable', se_vende: true, se_compra: true, costo: 100, precio: 50000, udm: 'unidades' });
    const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();

    // Venta confirmada vinculada por proyecto_id, y además por tiempo.venta_id (misma venta: no duplicar).
    const ventaId = createVenta({
      contacto_id: cid, proyecto_id: pid, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 50000, alicuota_iva: 0 }],
    }, admin.user);
    const tiempoId = tiempos.registrarTiempo({ tarea_id: tid, minutos: 120, facturable: true, venta_id: ventaId, fecha: '2026-12-01' }, admin.user);
    assert.ok(tiempoId);
    // Venta en borrador vinculada: no suma a ingresos confirmados.
    createVenta({
      contacto_id: cid, proyecto_id: pid, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 99999, alicuota_iva: 0 }],
    }, admin.user);

    // Compra confirmada vinculada (suma) y en borrador (no suma).
    createCompra({
      contacto_id: provId, proyecto_id: pid, caracter: 'interno', tipo_comprobante: 'FC-X', estado: 'Confirmado',
      recibir_inmediato: false,
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 30000, alicuota_iva: 0 }],
    }, admin.user);
    createCompra({
      contacto_id: provId, proyecto_id: pid, caracter: 'interno', tipo_comprobante: 'FC-X', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 7777, alicuota_iva: 0 }],
    }, admin.user);

    const rent = await proyectos.getRentabilidadProyecto(pid);
    assert.equal(rent.presupuesto_monto, 100000);
    assert.equal(rent.ingresos_facturados, 50000, 'solo confirmadas y sin duplicar por doble vía');
    assert.equal(rent.costos_compras, 30000);
    assert.equal(rent.costo_horas, 2000, '2 h × ($200.000/200)');
    assert.equal(rent.margen_estimado, 18000);
    assert.equal(rent.desvio_presupuesto, -68000);

    // Pedido MRP con venta vinculada + traducción de estado en el portal.
    const creado = defaultPedidoService.createRequerimiento({
      plantilla_id: pltId, venta_id: ventaId,
      lineas: [{ producto_id: prod.id, cantidad: 2 }],
    });
    const detalle = defaultPedidoService.getRequerimientoDetalle(creado.id);
    assert.equal(Number(detalle.pedido.venta_id), Number(ventaId));
    assert.ok(detalle.pedido.venta_numero, 'el detalle trae el número de la venta vinculada');
    assert.throws(() => defaultPedidoService.createRequerimiento({
      plantilla_id: pltId, venta_id: 999999, lineas: [{ producto_id: prod.id, cantidad: 1 }],
    }), /no existe/);

    const light = defaultPortalService._pedidoLight({ id: creado.id, pedido: detalle.pedido.pedido, estado: 'En Producción', plantilla_id: pltId, contacto_id: cid });
    assert.equal(light.estado_cliente, 'En taller');
    const lightSolicitado = defaultPortalService._pedidoLight({ id: creado.id, pedido: detalle.pedido.pedido, estado: 'Solicitado', plantilla_id: pltId, contacto_id: cid });
    assert.equal(lightSolicitado.estado_cliente, 'En revisión');
  });
});

test('Chatter/calendario: entidad_cambios en ventas (sin ruido en contactos) y orígenes nuevos del calendario', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_chatter', nombre: 'Admin Chatter', password: 'Password123!' });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const cid = contactoRepo.create({ nombre: 'Cliente Chatter SA', es_cliente: 1 });
    const pltId = createPlantilla({ nombre: 'Insumo Chatter', codigo: 'INS-CHAT', tipo: 'almacenable', se_vende: true, se_compra: true, costo: 100, precio: 1000, udm: 'unidades' });
    const prod = new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();

    const ventaId = createVenta({
      contacto_id: cid, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Borrador',
      fecha_vencimiento: '2026-12-15',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    }, admin.user);

    const { updateVenta } = await import('../src/modules/ventas/services/ventaService.js');
    updateVenta(ventaId, { estado: 'Presupuesto' }, admin.user);

    const bundle = defaultMetaService.getMetaBundle('venta', ventaId);
    assert.ok(Array.isArray(bundle.notas) && Array.isArray(bundle.adjuntos), 'compat hacia atrás del bundle');
    assert.ok(bundle.cambios.length >= 2, `historial con creación + cambio de estado: ${bundle.cambios.length}`);
    assert.ok(bundle.cambios.some((c) => c.accion === 'creacion'));
    const filaEstado = bundle.cambios.find((c) => c.accion === 'estado' && c.campo === 'estado');
    assert.ok(filaEstado, 'el cambio de estado queda registrado');
    assert.equal(filaEstado.valor_anterior, 'Borrador');
    assert.equal(filaEstado.valor_nuevo, 'Presupuesto');
    assert.equal(filaEstado.usuario_nombre, admin.user.nombre);

    // Sin ruido: contactos no está en la whitelist de historial.
    const cambiosContacto = new BaseRepository({ model: MODELS.entidad_cambios }).query()
      .where('tipo_entidad', 'contactos').where('entidad_id', cid).all();
    assert.equal(cambiosContacto.length, 0);

    // Calendario: suscripciónactiva, requerimiento con fecha_est y factura por vencer confirmada.
    defaultSuscripcionService.createSuscripcion({
      contacto_id: cid, descripcion: 'Abono chatter', frecuencia: 'mensual', dia_emision: 10,
      proximo_cobro_fecha: '2026-12-10',
      items: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 100 }],
    });
    defaultPedidoService.createRequerimiento({
      plantilla_id: pltId, fecha_est: '2026-12-12', estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 1 }],
    });
    const { updateVenta: upd2 } = await import('../src/modules/ventas/services/ventaService.js');
    upd2(ventaId, { estado: 'Confirmada' }, admin.user);

    const eventos = new ProyectoEventoService().getCalendarioUnificado({ desde: '2026-12-01', hasta: '2026-12-31' });
    const origenes = new Set(eventos.map((e) => e.origen));
    assert.ok(origenes.has('suscripcion'), `origen suscripcion: ${[...origenes].join(',')}`);
    assert.ok(origenes.has('requerimiento'), 'origen requerimiento presente');
    assert.ok(origenes.has('factura_vencimiento'), 'origen factura_vencimiento presente');
    const itemSusc = eventos.find((e) => e.origen === 'suscripcion');
    assert.equal(itemSusc.fecha, '2026-12-10');
    assert.equal(itemSusc.todo_el_dia, true);
  });
});
