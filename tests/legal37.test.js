import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { PAGE_SIZES_MM } from '../src/core/print/pdfBuilder.js';
import { PdfTheme } from '../src/core/print/pdfTheme.js';
import { defaultContratoService as contratos, defaultDocumentAssemblerService as assembler } from '../src/modules/proyectos/services/contratoService.js';
import { defaultProyectoDocumentoService as docs } from '../src/modules/proyectos/services/documentoService.js';
import { defaultLegalService as legal } from '../src/modules/legal/services/legalService.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { defaultCarpetaExpedienteService as carpetas } from '../src/modules/proyectos/services/contratoService.js';

test('§37 Formato OFICIO: tamaño legal 216×343 disponible en el motor de impresión', () => {
  assert.deepEqual(
    { w: PAGE_SIZES_MM.oficio.w, h: PAGE_SIZES_MM.oficio.h },
    { w: 216, h: 343 },
  );
  assert.equal(PdfTheme.getPageSpec('oficio').h, 343);
  assert.equal(PdfTheme.getPageSpec('oficio').w, 216);
});

test('§37 Vencimientos de contratos: Vigente→Por Vencer→Vencido con fecha inyectada', async () => {
  await withIsolatedDb(async () => {
    const idA = contratos.createContrato({
      titulo: 'Vence después del preaviso', fecha_fin: '2026-01-20', dias_preaviso: 30,
    });
    contratos.updateContrato(idA, { estado: 'Vigente' });
    const idB = contratos.createContrato({
      titulo: 'Ya vencido al correr', fecha_fin: '2026-01-10', dias_preaviso: 30,
    });
    contratos.updateContrato(idB, { estado: 'Vigente' });

    const corrida1 = contratos.detectarAlertasVencimiento(null, { hoy: '2026-01-12' });
    assert.equal(contratos.getContrato(idA).estado, 'Por Vencer');
    assert.equal(contratos.getContrato(idB).estado, 'Vencido');
    assert.equal(corrida1.length, 2);

    // Segunda corrida el mismo día: sin transiciones nuevas (idempotente).
    assert.equal(contratos.detectarAlertasVencimiento(null, { hoy: '2026-01-12' }).length, 0);

    // Al pasar fecha_fin, el Por Vencer transiciona a Vencido (rol del job diario).
    const corrida2 = contratos.detectarAlertasVencimiento(null, { hoy: '2026-01-21' });
    assert.equal(contratos.getContrato(idA).estado, 'Vencido');
    assert.deepEqual(corrida2.map((a) => a.id), [idA]);
  });
});

test('§37 Versionado de documentos: snapshot por guardado, sin duplicar si no cambia, restauración append-only', async () => {
  await withIsolatedDb(async () => {
    const docId = docs.createDocumento({ titulo: 'Minuta', contenido_html: '<p>v1</p>' });
    let versiones = docs.listVersiones(docId);
    assert.equal(versiones.length, 1);
    assert.equal(versiones[0].version, 1);
    assert.equal(versiones[0].contenido_html, '<p>v1</p>');

    docs.updateDocumento(docId, { contenido_html: '<p>v2</p>' });
    versiones = docs.listVersiones(docId);
    assert.equal(versiones.length, 2);
    assert.equal(versiones[0].version, 2);
    assert.equal(versiones[0].contenido_html, '<p>v2</p>');
    assert.equal(versiones[1].contenido_html, '<p>v1</p>');

    docs.updateDocumento(docId, { contenido_html: '<p>v2</p>' });
    assert.equal(docs.listVersiones(docId).length, 2, 'guardar lo mismo no crea versión nueva');

    const v1 = docs.listVersiones(docId).find((v) => v.version === 1);
    const restaurado = docs.restaurarVersion(docId, v1.id);
    assert.equal(restaurado.contenido_html, '<p>v1</p>');
    versiones = docs.listVersiones(docId);
    assert.equal(versiones.length, 3, 'restaurar agrega una versión nueva; la historia no se reescribe');
    assert.equal(versiones[0].version, 3);

    assert.throws(
      () => docs.restaurarVersion(docId, 999999),
      /no pertenece al documento|no encontrada/i,
    );
  });
});

test('§37 Legal: participaciones con % derivado y transferencia entre titulares', async () => {
  await withIsolatedDb(async () => {
    const soc = legal.createSociedad({ denominacion: 'Dos Socios SA', tipo: 'SA' });
    const ana = legal.createParticipacion({ sociedad_id: soc.id, titular_nombre: 'Ana Sociedad', instrumento: 'acciones', cantidad: 600, valor_nominal: 100 });
    const beto = legal.createParticipacion({ sociedad_id: soc.id, titular_nombre: 'Beto Sociedad', instrumento: 'acciones', cantidad: 400, valor_nominal: 100 });

    let lista = legal.listParticipaciones(soc.id);
    assert.equal(lista.find((p) => p.id === ana.id).porcentaje, 60);
    assert.equal(lista.find((p) => p.id === beto.id).porcentaje, 40);

    legal.registrarMovimientoParticipacion(ana.id, { tipo: 'transferencia', cantidad: 100, otro_titular_nombre: 'Beto Sociedad' });
    lista = legal.listParticipaciones(soc.id);
    assert.equal(lista.find((p) => p.id === ana.id).cantidad, 500);
    assert.equal(lista.find((p) => p.id === ana.id).porcentaje, 50);
    assert.equal(lista.find((p) => p.id === beto.id).cantidad, 500);
    assert.ok(legal.getParticipacion(beto.id).movimientos.some((m) => m.tipo === 'recepcion_transferencia'));

    assert.throws(
      () => legal.registrarMovimientoParticipacion(ana.id, { tipo: 'reduccion', cantidad: 9999 }),
      /supera la tenencia/,
    );

    // Prenda: anota sin mover la tenencia.
    legal.registrarMovimientoParticipacion(ana.id, { tipo: 'prenda', cantidad: 200 });
    assert.equal(legal.getParticipacion(ana.id).cantidad, 500);
  });
});

test('§37 Legal: comunicaciones con vencimiento derivado, concurso con créditos y actuaciones con plazo', async () => {
  await withIsolatedDb(async () => {
    const soc = legal.createSociedad({ denominacion: 'Concursada SRL', tipo: 'SRL' });
    const com = legal.createComunicacion({
      sociedad_id: soc.id, tipo: 'publica', titulo: 'Edicto de convocatoria', fecha_limite: '2026-01-10', canal: 'Boletin Oficial',
    });
    assert.equal(com.estado, 'Programada');
    const vencidas = legal.listComunicaciones({ hoy: '2026-01-15', estado: 'Vencida' });
    assert.ok(vencidas.some((c) => c.id === com.id && c.estado_derivado === 'Vencida'));

    const exp = legal.createExpediente({ caratula: 'Concurso preventivo Concursada SRL', tipo: 'concurso', juzgado: 'Juzgado Nº 3' });
    const concurso = legal.createConcurso({
      expediente_id: exp.id, tipo_concurso: 'concurso', sindico_nombre: 'Dr. Síndico',
      fecha_apertura: '2026-01-05', fecha_verificacion_hasta: '2026-02-02', fecha_exclusividad_hasta: '2026-05-05',
    });
    const credito = legal.createCreditoConcurso(concurso.id, { acreedor_nombre: 'Proveedor Uno', monto_presentado: 1000 });
    legal.updateCreditoConcurso(credito.id, { estado: 'Admitido', monto_admitido: 800 });
    const detalle = legal.getConcurso(concurso.id);
    assert.equal(detalle.resumen_creditos.presentado, 1000);
    assert.equal(detalle.resumen_creditos.admitido_monto, 800);
    assert.equal(detalle.creditos[0].estado, 'Admitido');

    const actuacion = legal.createActuacion({
      expediente_id: exp.id, tipo: 'perito', profesional_organismo: 'Contador Perito', fecha_inicio: '2026-01-06', plazo_dias: 30,
    });
    assert.equal(actuacion.fecha_vencimiento, '2026-02-05');
    legal.updateActuacion(actuacion.id, { estado: 'Presentado', resultado: 'Informe contable presentado' });
    assert.equal(legal.listActuaciones({ expediente_id: exp.id })[0].estado, 'Presentado');
  });
});

test('§37 Legal: borrador desde plantilla legal y asiento en libro con folio correlativo inalterable', async () => {
  await withIsolatedDb(async () => {
    const soc = legal.createSociedad({ denominacion: 'Actas SA', tipo: 'SA' });
    legal.createParticipacion({ sociedad_id: soc.id, titular_nombre: 'Ana Sociedad', instrumento: 'acciones', cantidad: 100 });
    const pltId = assembler.createPlantilla({
      nombre: 'Acta de asamblea',
      tipo_documento: 'acta',
      cuerpo_html: '<p>En {{sociedad.denominacion}} (CUIT {{sociedad.cuit}}), socios: {{sociedad.socios}}.</p>',
    });

    const borrador = legal.generarBorradorLegal({
      plantilla_id: pltId, sociedad_id: soc.id, titulo: 'Asamblea ordinaria 2026', tipo_documento: 'acta_asamblea',
    });
    assert.match(borrador.contenido_html, /Actas SA/);
    assert.match(borrador.contenido_html, /Ana Sociedad \(100%\)/);

    const libro = legal.createLibro({ sociedad_id: soc.id, tipo: 'actas_asamblea', rubrica_tomo: 'A', rubrica_folio: '12' });
    assert.throws(
      () => legal.asentarEnLibro(libro.id, { borrador_id: borrador.id, fecha: '2026-03-01' }),
      /Aprobado/,
    );
    legal.aprobarBorradorLegal(borrador.id);
    const asiento1 = legal.asentarEnLibro(libro.id, { borrador_id: borrador.id, fecha: '2026-03-01', firmantes: ['Ana Sociedad'] });
    assert.equal(asiento1.folio, 1);
    assert.throws(
      () => legal.asentarEnLibro(libro.id, { borrador_id: borrador.id, fecha: '2026-03-02' }),
      /ya está asentado/,
    );

    const asiento2 = legal.asentarEnLibro(libro.id, { titulo: 'Segunda acta', fecha: '2026-03-05' });
    assert.equal(asiento2.folio, 2);

    const anulado = legal.anularAsientoLibro(asiento1.id, { motivo_anulacion: 'Error de folio: se reasienta en folio 3' });
    assert.equal(anulado.estado, 'Anulado');
    assert.equal(anulado.folio, 1, 'el folio anulado se conserva: nunca se reusa ni se borra');
    assert.equal(legal.getLibro(libro.id).proximo_folio, 3);
    assert.throws(() => legal.anularAsientoLibro(asiento2.id, {}), /motivo fundado/);
  });
});

test('§37 ACL por carpeta (con herencia) y aprobación multinivel de contratos', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin37', nombre: 'Admin 37', password: 'Password123!' });
    const uResp = authSvc.createUsuario({ username: 'resp37', nombre: 'Responsable', password: 'ClaveSegura123' });
    const uAprueba = authSvc.createUsuario({ username: 'aprob37', nombre: 'Aprobador', password: 'ClaveSegura123' });
    const uOtro = authSvc.createUsuario({ username: 'otro37', nombre: 'Otro', password: 'ClaveSegura123' });
    const asUser = (id) => ({ id: Number(id), es_admin: false, permisos: [] });

    const padreId = carpetas.createCarpeta({ nombre: 'Expediente reservado', tipo: 'expediente' });
    const hijaId = carpetas.createCarpeta({ nombre: 'Subcarpeta', tipo: 'carpeta', parent_id: padreId });
    assert.ok(carpetas.listCarpetas({}, asUser(uOtro)).some((c) => c.id === hijaId), 'sin ACL cargada, la visibilidad es del módulo');

    carpetas.createAccesoCarpeta({ carpeta_id: padreId, usuario_id: uResp, nivel: 'ver' });
    const visiblesOtro = carpetas.listCarpetas({}, asUser(uOtro)).map((c) => c.id);
    assert.ok(!visiblesOtro.includes(padreId) && !visiblesOtro.includes(hijaId), 'la restricción del padre hereda a la hija');
    assert.ok(carpetas.listCarpetas({}, asUser(uResp)).some((c) => c.id === hijaId), 'el habilitado ve la cadena completa');
    assert.equal(carpetas.getContenido(hijaId, asUser(uOtro)), null, 'link directo al contenido también bloquea');
    assert.equal(carpetas.getCarpetaVisible(padreId, asUser(uOtro)), null);

    // Aprobación multinivel: Pendiente Firma solo el responsable; Vigente, otra persona.
    const ctrId = contratos.createContrato(
      { titulo: 'Contrato con circuito', carpeta_id: hijaId, responsable_id: uResp },
      asUser(uResp),
    );
    assert.throws(
      () => contratos.updateContrato(ctrId, { estado: 'Pendiente Firma' }, asUser(uAprueba)),
      /responsable del contrato/,
    );
    contratos.updateContrato(ctrId, { estado: 'Pendiente Firma' }, asUser(uResp));
    assert.throws(
      () => contratos.updateContrato(ctrId, { estado: 'Vigente' }, asUser(uResp)),
      /propio responsable/,
    );
    contratos.updateContrato(ctrId, { estado: 'Vigente' }, asUser(uAprueba));
    assert.equal(contratos.getContrato(ctrId).estado, 'Vigente');

    // El contrato en carpeta restringida no se lista para quien no tiene acceso.
    assert.ok(!contratos.listContratos({}, asUser(uOtro)).some((c) => c.id === ctrId));
    assert.ok(contratos.listContratos({}, asUser(uResp)).some((c) => c.id === ctrId));
  });
});
