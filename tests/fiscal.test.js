import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { db, initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import { VentaService } from '../src/modules/ventas/services/ventaService.js';
import * as libroIvaSvc from '../src/modules/afip/services/libroIvaService.js';
import { specCertificado } from '../src/modules/afip/print/certificadoDeclarativo.js';
import { specVenta } from '../src/modules/ventas/print/ventaDeclarativo.js';
import { renderDocument } from '../src/core/print/declarative.js';
import {
  resolveLetraFiscal,
  validateComprobanteFiscal,
  isFacturaAMonotributo,
} from '../src/modules/afip/services/fiscalRules.js';

const TEST_DB_FL = 'test_suite_fiscal_localization';
const productosRepo = new BaseRepository({ model: MODELS.productos });
const cuentasRepo = new BaseRepository({ model: MODELS.cuentas });
const impuestosRepo = new BaseRepository({ model: MODELS.impuestos_config });
const asientosRepo = new BaseRepository({ model: MODELS.asientos });
const asientoLineasRepo = new BaseRepository({ model: MODELS.asiento_lineas });
const ventasRepo = new BaseRepository({ model: MODELS.ventas });
const diariosRepo = new BaseRepository({ model: MODELS.diarios });
const planCuentasRepo = new BaseRepository({ model: MODELS.plan_cuentas });

function cleanupDb_FL() {
  closeConnection(TEST_DB_FL);
  for (const ext of ['', '-shm', '-wal']) {
    try { fs.rmSync(`${getDbPath(TEST_DB_FL)}${ext}`, { force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore transient Windows lock */ }
  }
}

test('Localización Fiscal Argentina: Jurisdicciones, Padrón IIBB, Libro IVA Digital, Retenciones en Pago, SICORE/SIFERE y QR PDF', (t) => {
  cleanupDb_FL();
  initDb(TEST_DB_FL);
  t.after(() => cleanupDb_FL());

  runWithDatabase(TEST_DB_FL, () => {
    // 1. Jurisdicciones (24 provincias seeded)
    const jurs = libroIvaSvc.listJurisdicciones();
    assert.equal(jurs.length, 24);
    assert.equal(libroIvaSvc.resolveJurisdiccionCodigo('Buenos Aires', ''), '902');
    assert.equal(libroIvaSvc.resolveJurisdiccionCodigo('CABA', ''), '901');

    // 2. Padrón de alícuotas IIBB + sugerencia automática de percepciones
    const cliPbaId = contactoSvc.createContacto({
      nombre: 'Cliente PBA SA',
      razon_social: 'Cliente PBA SA',
      cuit: '30-71111111-1',
      condicion_iva: 'Responsable Inscripto',
      provincia: 'Buenos Aires',
      es_cliente: true,
    });
    const impOut = libroIvaSvc.importPadronCsv('30-71111111-1;4.25\n20-12345678-9;1.50', {
      jurisdiccion_codigo: '902',
      tipo: 'percepcion',
    });
    assert.equal(impOut.imported, 2);

    const sug = libroIvaSvc.sugerirPercepciones({
      contacto_id: cliPbaId,
      neto: 10000,
      total: 12100,
      aplica_a: 'ventas',
    });
    assert.equal(sug.jurisdiccion_codigo, '902');
    assert.ok(sug.sugerencias.length >= 1);
    const arbaSug = sug.sugerencias.find(s => s.jurisdiccion_codigo === '902');
    assert.ok(arbaSug);
    assert.equal(arbaSug.alicuota, 4.25);
    assert.equal(arbaSug.monto, 425);

    // 3. Libro IVA Digital (Ventas) + TXT ARCA + Reporte por Jurisdicción
    const pltId = prodSvc.createPlantilla({ nombre: 'Bota Cuero', tipo: 'almacenable', se_vende: 1, se_compra: 1 });
    const prod = productosRepo.query().where('plantilla_id', pltId).get();

    const vFaId = ventaSvc.createVenta({
      contacto_id: cliPbaId,
      fecha: '2026-11-10',
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      numero: 'FA 0001-00000001',
      cae: '74123456789012',
      cae_vto: '2026-11-20',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, descripcion: 'Bota Cuero', cantidad: 1, precio_unitario: 10000, alicuota_iva: 21 }],
      impuestos: [{ impuesto_id: arbaSug.impuesto_id, nombre: arbaSug.nombre, tipo: 'percepcion', alicuota: 4.25, monto: 425 }],
    });
    assert.ok(vFaId > 0);

    // Nota de Crédito parcial
    ventaSvc.createVenta({
      contacto_id: cliPbaId,
      fecha: '2026-11-12',
      caracter: 'fiscal',
      clase_documento: 'nota_credito',
      comprobante_origen_id: vFaId,
      tipo_comprobante: 'NC-A',
      numero: 'NCA 0001-00000001',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, descripcion: 'Devolución', cantidad: 1, precio_unitario: 2000, alicuota_iva: 21 }],
    });

    // Comprobante no fiscal X (excluido por defecto del Libro IVA Digital)
    ventaSvc.createVenta({
      contacto_id: cliPbaId,
      fecha: '2026-11-13',
      caracter: 'interno',
      tipo_comprobante: 'FX',
      numero: 'FX 0001-00000001',
      estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, descripcion: 'Interno', cantidad: 1, precio_unitario: 5000, alicuota_iva: 0 }],
    });

    const libroVtas = libroIvaSvc.getLibroIva({ tipo: 'ventas', desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(libroVtas.rows.length, 2);
    assert.equal(libroVtas.totales.neto_21, 8000);
    assert.equal(libroVtas.totales.iva_21, 1680);
    assert.equal(libroVtas.totales.percepciones_iibb, 425);

    const txtOut = libroIvaSvc.exportLibroIvaTxt({ tipo: 'ventas', desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(txtOut.cbteFilename, 'LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt');
    assert.equal(txtOut.alicuotasFilename, 'LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt');
    assert.equal(txtOut.cbteTxt.split('\r\n').length, 2);
    assert.equal(txtOut.alicuotasTxt.split('\r\n').length, 2);

    const repJur = libroIvaSvc.getReporteJurisdicciones({ tipo: 'ventas', desde: '2026-11-01', hasta: '2026-11-30' });
    assert.ok(repJur.rows.some(r => r.codigo === '902'));

    // 4. Retenciones en Orden de Pago + Asiento balanceado + Certificado PDF + SICORE/SIFERE
    const provId = contactoSvc.createContacto({
      nombre: 'Curtiduría Norte SA',
      cuit: '30-72222222-5',
      condicion_iva: 'Responsable Inscripto',
      provincia: 'Buenos Aires',
      es_proveedor: true,
    });
    const banco = cuentasRepo.query().where('tipo', 'banco').get();
    const retGan = impuestosRepo.query().where('codigo', 'RET-GAN').get();
    const retIibb = impuestosRepo.query().where('codigo', 'RET-IIBB-ARBA').get();

    const pagoId = tesSvc.createPago({
      fecha: '2026-11-14',
      contacto_id: provId,
      lineas: [{ cuenta_id: banco.id, metodo: 'Transferencia', monto: 9650 }],
      retenciones: [
        { impuesto_id: retGan.id, base_imponible: 10000, alicuota: 2, monto: 200 },
        { impuesto_id: retIibb.id, base_imponible: 10000, alicuota: 1.5, monto: 150 },
      ],
    });
    const pagoData = tesSvc.getPagoById(pagoId);
    assert.equal(pagoData.pago.monto, 9650);
    assert.equal(pagoData.pago.total_retenciones, 350);
    assert.equal(pagoData.pago.total_bruto, 10000);
    assert.equal(pagoData.retenciones.length, 2);
    assert.ok(pagoData.retenciones[0].numero_certificado.startsWith('RET-'));

    // Verificar asiento balanceado (Debe 10000 = Haber 9650 + 200 + 150)
    const asiento = asientosRepo.query().where('tipo_origen', 'pago').where('origen_id', pagoId).get();
    assert.ok(asiento);
    const aLineas = asientoLineasRepo.query().where('asiento_id', asiento.id).all();
    const totDebe = aLineas.reduce((s, l) => s + l.debe, 0);
    const totHaber = aLineas.reduce((s, l) => s + l.haber, 0);
    assert.equal(totDebe, 10000);
    assert.equal(totHaber, 10000);

    // Certificado de Retención PDF
    const certPdf = renderDocument(specCertificado({ pago: pagoData.pago, retencion: pagoData.retenciones[0] }, { razon_social: 'Vagnora SA', cuit: '30-70000000-8' }), { razon_social: 'Vagnora SA', cuit: '30-70000000-8' });
    assert.ok(certPdf.toString('ascii', 0, 5) === '%PDF-');

    // Libros Auxiliares + SICORE + SIFERE
    const auxPerc = libroIvaSvc.getLibroAuxiliar({ categoria: 'percepciones', desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(auxPerc.rows.length, 1);
    const auxRet = libroIvaSvc.getLibroAuxiliar({ categoria: 'retenciones', desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(auxRet.rows.length, 2);

    const sicore = libroIvaSvc.exportSicoreTxt({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(sicore.cantidad, 1);
    const sifere = libroIvaSvc.exportSifereTxt({ categoria: 'percepciones', desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(sifere.cantidad, 1);

    // 5. QR AFIP en PDF de factura
    const ventaRow = ventasRepo.findById(vFaId);
    const ventaPdf = renderDocument(specVenta({ venta: { ...ventaRow, cae_vencimiento: '2026-11-20', cliente_cuit: '30-71111111-1' }, lineas: [] }, { razon_social: 'Vagnora SA', cuit: '30-70000000-8' }), { razon_social: 'Vagnora SA', cuit: '30-70000000-8' });
    assert.ok(ventaPdf.toString('ascii', 0, 5) === '%PDF-');
  });
});


test('fiscalRules: matriz Emisor x Receptor ARCA (RG 1415 / RG 5003)', () => {
  assert.equal(resolveLetraFiscal('Responsable Inscripto', 'Responsable Inscripto'), 'A');
  assert.equal(resolveLetraFiscal('Responsable Inscripto', 'Monotributo'), 'A');
  assert.equal(resolveLetraFiscal('Responsable Inscripto', 'Consumidor Final'), 'B');
  assert.equal(resolveLetraFiscal('Responsable Inscripto', 'Exento'), 'B');
  assert.equal(resolveLetraFiscal('Monotributo', 'Responsable Inscripto'), 'C');
  assert.equal(resolveLetraFiscal('Monotributo', 'Consumidor Final'), 'C');
  assert.equal(resolveLetraFiscal('IVA Sujeto Exento', 'Responsable Inscripto'), 'C');

  assert.doesNotThrow(() => validateComprobanteFiscal({
    caracter: 'fiscal',
    tipoComprobante: 'FA-A',
    emisorCondIva: 'Responsable Inscripto',
    receptorCondIva: 'Monotributista',
  }));

  assert.throws(() => validateComprobanteFiscal({
    caracter: 'fiscal',
    tipoComprobante: 'FA-B',
    emisorCondIva: 'Responsable Inscripto',
    receptorCondIva: 'Monotributista',
  }), /tipo A/i);

  assert.throws(() => validateComprobanteFiscal({
    caracter: 'fiscal',
    tipoComprobante: 'FA-A',
    emisorCondIva: 'Monotributo',
    receptorCondIva: 'Responsable Inscripto',
  }), /tipo C/i);

  // Comprobantes internos X y presupuestos no se bloquean
  assert.doesNotThrow(() => validateComprobanteFiscal({
    caracter: 'interno',
    tipoComprobante: 'FX',
    emisorCondIva: 'Monotributo',
    receptorCondIva: 'Responsable Inscripto',
  }));
});

test('fiscalRules + ventaDeclarativo: leyenda RG 5003/21 en Factura A a Monotributista', () => {
  assert.equal(isFacturaAMonotributo('Responsable Inscripto', 'Monotributo', 'A'), true);
  assert.equal(isFacturaAMonotributo('Responsable Inscripto', 'Responsable Inscripto', 'A'), false);

  const buf = renderDocument(specVenta({
    venta: {
      id: 10,
      numero: 'FA 0001-00000010',
      caracter: 'fiscal',
      clase_documento: 'factura',
      tipo_comprobante: 'FA-A',
      fecha: '2026-11-14',
      cae: '74123456789012',
      cae_vencimiento: '2026-11-24',
      cliente_nombre: 'Juan Monotributo',
      cliente_condicion_iva: 'Monotributo',
      total: 1210,
    },
    lineas: [{ descripcion: 'Servicio', cantidad: 1, udm: 'un.', precio_unitario: 1000, alicuota_iva: 21, subtotal: 1000 }],
  }, {
    razon_social: 'Mi Empresa SA',
    condicion_iva: 'Responsable Inscripto',
    cuit: '30-71234567-1',
  }), {
    razon_social: 'Mi Empresa SA',
    condicion_iva: 'Responsable Inscripto',
    cuit: '30-71234567-1',
  });
  const text = buf.toString('latin1');
  assert.match(text, /RG 5003\/21/);
});

test('diarios.es_fiscal + planCuentasTemplates: bloquea factura fiscal en diario no fiscal y aplica plantilla Monotributo', async () => {
  const fs = await import('node:fs');
  const { db, initDb, runWithDatabase, closeConnection } = await import('../src/db.js');
  const ventaSvc = await import('../src/modules/ventas/services/ventaService.js');
  const contactoSvc = await import('../src/modules/contactos/services/contactoService.js');
  const { applyPlanCuentasTemplate } = await import('../src/modules/contabilidad/services/planCuentasTemplates.js');

  const TEST_DB_FR = 'test_suite_diario_tpl';
  const cleanup_FR = () => {
    closeConnection(TEST_DB_FR);
    for (const ext of ['', '-shm', '-wal']) {
      try { fs.rmSync(`${getDbPath(TEST_DB_FR)}${ext}`, { force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore transient Windows lock */ }
    }
  };
  cleanup_FR();
  initDb(TEST_DB_FR);

  try {
    runWithDatabase(TEST_DB_FR, () => {
      const cliId = contactoSvc.createContacto({ nombre: 'Cli Fiscal Test', es_cliente: true, condicion_iva: 'Responsable Inscripto' });
      const diarioInt = diariosRepo.query().where('codigo', 'VTA-INT').get();
      assert.ok(diarioInt);

      assert.throws(() => ventaSvc.createVenta({
        contacto_id: cliId,
        diario_id: diarioInt.id,
        caracter: 'fiscal',
        tipo_comprobante: 'FA-A',
        fecha: '2026-11-14',
        lineas: [{ descripcion: 'Item', cantidad: 1, precio_unitario: 100, alicuota_iva: 21 }],
      }), /no es fiscal/i);

      const xId = ventaSvc.createVenta({
        contacto_id: cliId,
        diario_id: diarioInt.id,
        caracter: 'interno',
        tipo_comprobante: 'FX',
        fecha: '2026-11-14',
        lineas: [{ descripcion: 'Item X', cantidad: 1, precio_unitario: 100 }],
      });
      assert.ok(xId > 0);

      const res = applyPlanCuentasTemplate(db, 'monotributo');
      assert.equal(res.plantilla, 'monotributo');
      const ivaDeb = planCuentasRepo.query().where('codigo', '2.1.02').get();
      assert.equal(ivaDeb.activo, 0);
    });
  } finally {
    cleanup_FR();
  }
});

// --- Venta fiscal (antes ventaFiscalAfip.test.js) ---
function makeSvc() {
  const diarios = {
    1: { id: 1, es_fiscal: 1, caracter: 'fiscal' },
    2: { id: 2, es_fiscal: 0, caracter: 'interno' },
  };
  return new VentaService({
    diarioRepo: { findById: (id) => diarios[id] || null },
    asientoService: { resolveDiario: () => diarios[1] },
  });
}

const cfgOk = () => {};
const cfgFail = () => { throw new Error('El entorno AFIP no está configurado'); };

test('Venta fiscal: no se confirma sin CAE (permanece en Borrador)', () => {
  const svc = makeSvc();
  assert.throws(
    () => svc.assertFiscalVentaConfirmable({ diario_id: 1, caracter: 'fiscal', estado: 'Confirmada' }, { assertAfipConfig: cfgOk }),
    /validarse por AFIP/,
  );
  assert.doesNotThrow(() => svc.assertFiscalVentaConfirmable({ diario_id: 1, caracter: 'fiscal', estado: 'Borrador' }, { assertAfipConfig: cfgOk }));
});

test('Venta fiscal: con CAE confirma; sin entorno AFIP configurado se exige configurarlo primero', () => {
  const svc = makeSvc();
  assert.doesNotThrow(() => svc.assertFiscalVentaConfirmable({ diario_id: 1, caracter: 'fiscal', estado: 'Confirmada', cae: '123' }, { assertAfipConfig: cfgOk }));
  assert.throws(
    () => svc.assertFiscalVentaConfirmable({ diario_id: 1, caracter: 'fiscal', estado: 'Confirmada', cae: '123' }, { assertAfipConfig: cfgFail }),
    /no está configurado/,
  );
});

test('Venta en diario interno: no exige AFIP ni CAE', () => {
  const svc = makeSvc();
  assert.doesNotThrow(() => svc.assertFiscalVentaConfirmable({ diario_id: 2, caracter: 'interno', estado: 'Confirmada' }, { assertAfipConfig: cfgFail }));
});

import { TicketFacturacionService } from '../src/modules/ventas/services/ticketFacturacionService.js';

function makeTicketSvc({ emitir, configured = true } = {}) {
  const ventas = {
    10: { id: 10, caracter: 'interno', estado: 'Confirmada', contacto_id: 1, numero: 'FX 0001-00000010', pendiente_factura: 1, facturado_por_id: null },
  };
  let nextId = 100;
  const created = [];
  const deleted = [];
  const ventaSvc = {
    contactoRepo: { findById: () => ({ condicion_iva: 'Consumidor Final' }) },
    ventaRepo: {
      update: (id, f) => { ventas[id] = { ...(ventas[id] || {}), ...f }; return true; },
      query: () => ({ where: () => ({ all: () => Object.values(ventas) }) }),
    },
    getVentaById: (id) => (ventas[id] ? { venta: ventas[id], lineas: [{ producto_id: 1, descripcion: 'X', cantidad: 1, precio_unitario: 100 }] } : null),
    createVenta: (b) => { const id = nextId++; ventas[id] = { id, ...b }; created.push(b); return id; },
    deleteVenta: (id) => { deleted.push(id); delete ventas[id]; },
  };
  const afipSvc = {
    assertAfipEntornoConfigurado: () => { if (!configured) throw new Error('El entorno AFIP no est� configurado'); },
    emitirFacturaAfip: emitir || (async () => ({ cae: '999' })),
  };
  const svc = new TicketFacturacionService({
    ventaSvc, afipSvc,
    resolveLetra: () => 'B',
    empresaConfig: () => ({ condicion_iva: 'Responsable Inscripto' }),
  });
  return { svc, ventas, created, deleted };
}

test('Ticket X: factura fiscal documental vinculada y ticket marcado como facturado', async () => {
  const { svc, ventas, created } = makeTicketSvc();
  const r = await svc.facturarTicket(10);
  assert.equal(r.cae, '999');
  assert.equal(created[0].solo_documental, 1);
  assert.equal(created[0].estado, 'Borrador');
  assert.equal(created[0].ticket_origen_id, 10);
  assert.equal(ventas[r.venta_fiscal_id].estado, 'Confirmada');
  assert.equal(ventas[10].facturado_por_id, r.venta_fiscal_id);
  assert.equal(ventas[10].pendiente_factura, 0);
});

test('Ticket X: si AFIP falla, el borrador fiscal se descarta y el ticket sigue pendiente', async () => {
  const { svc, ventas, deleted } = makeTicketSvc({ emitir: async () => { throw new Error('AFIP ca�do'); } });
  await assert.rejects(() => svc.facturarTicket(10), /AFIP ca�do/);
  assert.equal(deleted.length, 1);
  assert.equal(ventas[10].pendiente_factura, 1);
  assert.equal(ventas[10].facturado_por_id, null);
});

test('Ticket X: sin entorno AFIP configurado no genera nada', async () => {
  const { svc, created } = makeTicketSvc({ configured: false });
  await assert.rejects(() => svc.facturarTicket(10), /no est� configurado/);
  assert.equal(created.length, 0);
});
