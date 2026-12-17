import test from 'node:test';
import assert from 'node:assert/strict';

import * as meliSvc from '../src/modules/mercadolibre/services/meliService.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';

const pdfFn = async () => ({ buffer: Buffer.from('%PDF-fake'), filename: 'Venta_FA.pdf' });

function sembrar({ auto = 0 } = {}) {
  meliSvc.saveMeliConfig({
    access_token: 'APP_USR-test-fiscal',
    seller_id: 123456,
    activo: 1,
    auto_subir_factura_fiscal: auto,
  });
  const cfg = meliSvc.getMeliConfig({ unmask: true });
  const contactoId = new BaseRepository({ model: MODELS.contactos }).create({ nombre: 'Comprador ML Fiscal' });
  const ventaRepo = new BaseRepository({ model: MODELS.ventas });
  const internaId = ventaRepo.create({
    fecha: '2026-12-01', numero: 'FX 0001-00000001', contacto_id: contactoId,
    caracter: 'interno', clase_documento: 'factura', estado: 'Confirmada',
    external_source: 'mercadolibre', meli_order_id: 200001, total: 12100,
  });
  const fiscalId = ventaRepo.create({
    fecha: '2026-12-01', numero: 'FA 0001-00000020', contacto_id: contactoId,
    caracter: 'fiscal', tipo_comprobante: 'FA-B', clase_documento: 'factura',
    estado: 'Confirmada', cae: '71234567890123', solo_documental: 1,
    ticket_origen_id: internaId, total: 12100,
  });
  const ordenId = meliSvc.meliOrdenRepo.create({
    tienda_id: cfg.id, meli_order_id: 200001, pack_id: 200002, status: 'paid',
    date_created: '2026-12-01 10:00:00', total_amount: 12100,
    venta_id: internaId, sync_estado: 'sincronizado',
  });
  return { cfg, contactoId, internaId, fiscalId, ordenId, ventaRepo };
}

function fetchFalso(calls, prefijo = 'doc') {
  let n = 0;
  return async (endpoint, { method = 'GET', body = null } = {}) => {
    const file = body && typeof FormData !== 'undefined' && body instanceof FormData ? body.get('fiscal_document') : null;
    calls.push({ endpoint, method, esFormData: Boolean(file), filename: file?.name || '' });
    if (method === 'DELETE') return { message: 'deleted' };
    n += 1;
    return { ids: [`415460047_${prefijo}-${n}`] };
  };
}

test('Factura fiscal MeLi: solo suben fiscales con CAE confirmadas', async () => {
  await withIsolatedDb(async () => {
    const { internaId, fiscalId, ventaRepo } = sembrar();

    const estadoInterna = meliSvc.estadoFacturaFiscalMeli(internaId);
    assert.equal(estadoInterna.elegible, false);
    assert.match(estadoInterna.motivo, /fiscales/);
    await assert.rejects(
      () => meliSvc.subirComprobanteFiscalMeli(internaId, null, { pdfFn, fetchFn: fetchFalso([]) }),
      /fiscales/,
    );

    ventaRepo.update(fiscalId, { cae: '' });
    const estadoSinCae = meliSvc.estadoFacturaFiscalMeli(fiscalId);
    assert.equal(estadoSinCae.elegible, false);
    assert.match(estadoSinCae.motivo, /CAE/);
    ventaRepo.update(fiscalId, { cae: '71234567890123' });

    ventaRepo.update(fiscalId, { estado: 'Borrador' });
    assert.equal(meliSvc.estadoFacturaFiscalMeli(fiscalId).elegible, false);
    ventaRepo.update(fiscalId, { estado: 'Confirmada' });

    const estado = meliSvc.estadoFacturaFiscalMeli(fiscalId);
    assert.equal(estado.elegible, true);
    assert.equal(estado.pack_id, 200002);
    assert.equal(estado.ya_subido, false);
  });
});

test('Factura fiscal MeLi: subida resuelve la orden por la cadena solo documental y queda registrada', async () => {
  await withIsolatedDb(async () => {
    const { fiscalId, ordenId } = sembrar();
    const calls = [];
    const res = await meliSvc.subirComprobanteFiscalMeli(fiscalId, null, { pdfFn, fetchFn: fetchFalso(calls) });

    assert.equal(res.subido, true);
    assert.equal(res.documento_id, '415460047_doc-1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].endpoint, '/packs/200002/fiscal_documents');
    assert.equal(calls[0].esFormData, true);
    assert.equal(calls[0].filename, 'Venta_FA.pdf');

    const orden = meliSvc.meliOrdenRepo.findById(ordenId);
    assert.equal(orden.factura_meli_documento_id, '415460047_doc-1');
    assert.equal(Number(orden.factura_meli_venta_id), fiscalId);
    assert.ok(orden.factura_meli_subida_at);

    const otra = await meliSvc.subirComprobanteFiscalMeli(fiscalId, null, { pdfFn, fetchFn: fetchFalso(calls) });
    assert.equal(otra.ya_subido, true);
    assert.equal(calls.length, 1);
  });
});

test('Factura fiscal MeLi: la nota de crédito reemplaza a la factura subida en el pack', async () => {
  await withIsolatedDb(async () => {
    const { contactoId, fiscalId, ordenId, ventaRepo } = sembrar();
    const calls = [];
    const fetchFn = fetchFalso(calls);
    await meliSvc.subirComprobanteFiscalMeli(fiscalId, null, { pdfFn, fetchFn });

    const ncId = ventaRepo.create({
      fecha: '2026-12-05', numero: 'NC-B 0001-00000003', contacto_id: contactoId,
      caracter: 'fiscal', tipo_comprobante: 'NC-B', clase_documento: 'nota_credito',
      estado: 'Confirmada', cae: '71234567890124', comprobante_origen_id: fiscalId, total: -12100,
    });

    const res = await meliSvc.subirComprobanteFiscalMeli(ncId, null, { pdfFn, fetchFn });
    assert.equal(res.subido, true);
    assert.equal(res.reemplazada, true);
    assert.deepEqual(calls.slice(1).map(c => c.method), ['DELETE', 'POST']);

    const orden = meliSvc.meliOrdenRepo.findById(ordenId);
    assert.equal(Number(orden.factura_meli_venta_id), ncId);

    await assert.rejects(
      () => meliSvc.subirComprobanteFiscalMeli(fiscalId, null, { pdfFn, fetchFn }),
      /ya tiene un comprobante fiscal subido/,
    );
  });
});

test('Factura fiscal MeLi: bajada limpia el registro y la subida automática respeta la configuración', async () => {
  await withIsolatedDb(async () => {
    const { fiscalId, ordenId } = sembrar({ auto: 0 });
    const calls = [];
    const fetchFn = fetchFalso(calls);

    const omitido = await meliSvc.subirComprobanteFiscalMeliSiAuto(fiscalId, null, { pdfFn, fetchFn });
    assert.equal(omitido.omitido, true);
    assert.equal(calls.length, 0);

    meliSvc.saveMeliConfig({ auto_subir_factura_fiscal: 1 });
    const auto = await meliSvc.subirComprobanteFiscalMeliSiAuto(fiscalId, null, { pdfFn, fetchFn });
    assert.equal(auto.subido, true);
    assert.equal(calls.length, 1);

    const bajada = await meliSvc.borrarComprobanteFiscalMeli(fiscalId, null, { fetchFn });
    assert.equal(bajada.bajado, true);
    assert.equal(calls[1].method, 'DELETE');

    const orden = meliSvc.meliOrdenRepo.findById(ordenId);
    assert.equal(orden.factura_meli_documento_id, '');
    assert.equal(orden.factura_meli_venta_id, null);
  });
});

test('Factura fiscal MeLi: desde la orden sube la fiscal vinculada y baja el documento', async () => {
  await withIsolatedDb(async () => {
    const { ordenId } = sembrar();
    const calls = [];
    const fetchFn = fetchFalso(calls);

    const res = await meliSvc.subirComprobanteFiscalDesdeOrden(ordenId, null, { pdfFn, fetchFn });
    assert.equal(res.subido, true);
    assert.equal(calls[0].endpoint, '/packs/200002/fiscal_documents');

    const bajada = await meliSvc.borrarComprobanteFiscalDesdeOrden(ordenId, null, { fetchFn });
    assert.equal(bajada.bajado, true);
    const orden = meliSvc.meliOrdenRepo.findById(ordenId);
    assert.equal(orden.factura_meli_documento_id, '');
  });
});
