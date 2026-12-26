import test from 'node:test';
import assert from 'node:assert/strict';
import { initDb, runWithDatabase, closeConnection, getDbPath, db } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { columnasDeTabla } from '../src/db/dialect.js';
import * as configSvc from '../src/modules/base/services/configService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { getFacturaImputado } from '../src/modules/tesoreria/services/imputacionService.js';
import { ESTADOS_VENTA, CLASES_DOCUMENTO, MOTIVOS_AJUSTE } from '../src/core/stateMachine.js';

const productoRepo = new BaseRepository({ model: MODELS.productos });
const opStockRepo = new BaseRepository({ model: MODELS.operaciones_stock });

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('tipos_comprobante CRUD y secuencias independientes por code (FA-A vs FA-B vs FCE-A vs NC-A vs ND-A)', () => {
  withIsolatedDb(() => {
    const all = configSvc.listTiposComprobante();
    assert.ok(all.some(t => t.code === 'FA-A'));
    assert.ok(all.some(t => t.code === 'FA-B'));
    assert.ok(all.some(t => t.code === 'FCE-A'));

    // Alta de comprobante interno personalizado + edición/desactivación
    const customId = configSvc.createTipoComprobante({
      code: 'PRE-X',
      nombre: 'Presupuesto Interno X',
      clase: 'factura',
      caracter: 'interno',
      letra: 'X',
      prefijo: 'PREX',
      siguiente_numero: 5,
    });
    assert.ok(customId > 0);
    const seqCustom = configSvc.getNextNumeroDocumento('venta', 1, { code: 'PRE-X' });
    assert.equal(seqCustom.numero, 'PREX00000005', 'el tipo interno numera sin PV');

    configSvc.updateTipoComprobante(customId, { activo: 0, prefijo: 'PRX' });
    const activos = configSvc.listTiposComprobante({ activo: 1 });
    assert.ok(!activos.some(t => t.code === 'PRE-X'));

    // Secuencias independientes por code: emitir FA-A #1 no incrementa FA-B ni FCE-A ni NC-A ni ND-A
    configSvc.updateEmpresaConfig({ condicion_iva: 'Responsable Inscripto' });
    const cliRi = contactoSvc.createContacto({ nombre: 'Cliente RI SA', cuit: '30-71111111-1', condicion_iva: 'Responsable Inscripto', es_cliente: 1 });
    const cliCf = contactoSvc.createContacto({ nombre: 'Consumidor Final', condicion_iva: 'Consumidor Final', es_cliente: 1 });

    const pltRes = prodSvc.createPlantilla({
      nombre: 'Calzado Test Seq',
      codigo: 'CAL-SEQ',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 1000,
      precio: 2000,
      udm: 'pares',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const fa1Id = ventaSvc.createVenta({
      contacto_id: cliRi,
      tipo_comprobante: 'FA-A',
      caracter: 'fiscal',
      punto_venta: 1,
      estado: ESTADOS_VENTA.CONFIRMADA,
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 2000, alicuota_iva: 21 }],
    });
    const fa1 = ventaSvc.getVentaById(fa1Id).venta;
    assert.equal(fa1.numero, 'FA 0001-00000001');

    // Siguiente FA-B debe arrancar en 00000001, no 00000002
    const nextFb = configSvc.getNextNumeroDocumento('venta', 1, { code: 'FA-B' });
    assert.equal(nextFb.numero, 'FB 0001-00000001');
    const fb1Id = ventaSvc.createVenta({
      contacto_id: cliCf,
      tipo_comprobante: 'FA-B',
      caracter: 'fiscal',
      punto_venta: 1,
      estado: ESTADOS_VENTA.CONFIRMADA,
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 2000, alicuota_iva: 21 }],
    });
    assert.equal(ventaSvc.getVentaById(fb1Id).venta.numero, 'FB 0001-00000001');

    // FCE-A, NC-A y ND-A también arrancan en 1 independientemente
    assert.equal(configSvc.getNextNumeroDocumento('venta', 1, { code: 'FCE-A' }).numero, 'FCEA 0001-00000001');
    assert.equal(configSvc.getNextNumeroDocumento('nc_venta', 1, { code: 'NC-A' }).numero, 'NCA 0001-00000001');
    assert.equal(configSvc.getNextNumeroDocumento('nd_venta', 1, { code: 'ND-A' }).numero, 'NDA 0001-00000001');
  });
});

test('NC por devolución mueve stock e imputa saldo; NC por bonificación no mueve stock; ND por intereses incrementa saldo sin stock', () => {
  withIsolatedDb(() => {
    configSvc.updateEmpresaConfig({ condicion_iva: 'Responsable Inscripto' });
    const cliRi = contactoSvc.createContacto({ nombre: 'Cliente Notas SRL', cuit: '30-72222222-5', condicion_iva: 'Responsable Inscripto', es_cliente: 1 });
    const pltRes = prodSvc.createPlantilla({
      nombre: 'Bota Cuero',
      codigo: 'BOT-NC',
      se_fabrica: false,
      se_compra: true,
      se_vende: true,
      costo: 1500,
      precio: 3000,
      udm: 'pares',
    });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const facId = ventaSvc.createVenta({
      contacto_id: cliRi,
      tipo_comprobante: 'FA-A',
      caracter: 'fiscal',
      punto_venta: 1,
      estado: ESTADOS_VENTA.CONFIRMADA,
      lineas: [{ producto_id: prod.id, cantidad: 4, precio_unitario: 3000, alicuota_iva: 21 }],
    });

    // Exige comprobante_origen_id en NC/ND fiscal
    assert.throws(() => {
      ventaSvc.createVenta({
        contacto_id: cliRi,
        clase_documento: 'nota_credito',
        tipo_comprobante: 'NC-A',
        caracter: 'fiscal',
        estado: ESTADOS_VENTA.CONFIRMADA,
        lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 3000, alicuota_iva: 21 }],
      });
    }, /requieren vincular/i);

    const opsBeforeNc = opStockRepo.query().count();

    // 1) NC con revierte_stock: true -> mueve stock e imputa saldo
    const ncDevId = ventaSvc.createVenta({
      contacto_id: cliRi,
      clase_documento: CLASES_DOCUMENTO.NOTA_CREDITO,
      comprobante_origen_id: facId,
      motivo_ajuste: MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA,
      revierte_stock: true,
      caracter: 'fiscal',
      punto_venta: 1,
      estado: ESTADOS_VENTA.CONFIRMADA,
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 3000, alicuota_iva: 21 }],
    });
    const ncDev = ventaSvc.getVentaById(ncDevId).venta;
    assert.equal(ncDev.tipo_comprobante, 'NC-A');
    assert.equal(ncDev.cbte_asoc, 'FA 0001-00000001');
    assert.equal(Number(ncDev.revierte_stock), 1);
    const opsAfterDev = opStockRepo.query().count();
    assert.ok(opsAfterDev > opsBeforeNc, 'NC con revierte_stock: true debe generar operación de stock');
    assert.ok(getFacturaImputado('ventas', facId) > 0, 'NC con revierte_stock: true debe imputar saldo de la factura');

    const imputadoAfterDev = getFacturaImputado('ventas', facId);

    // 2) NC con revierte_stock: false -> NO mueve stock, SÍ imputa saldo y genera asiento
    const ncBonifId = ventaSvc.createVenta({
      contacto_id: cliRi,
      clase_documento: CLASES_DOCUMENTO.NOTA_CREDITO,
      comprobante_origen_id: facId,
      motivo_ajuste: MOTIVOS_AJUSTE.BONIFICACION_DESCUENTO,
      revierte_stock: false,
      caracter: 'fiscal',
      punto_venta: 1,
      estado: ESTADOS_VENTA.CONFIRMADA,
      lineas: [{ tipo_linea: 'descuento', descripcion: 'Bonificación comercial', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
    });
    const ncBonif = ventaSvc.getVentaById(ncBonifId).venta;
    assert.equal(ncBonif.tipo_comprobante, 'NC-A');
    assert.equal(Number(ncBonif.revierte_stock), 0);
    assert.ok(Number(ncBonif.asiento_id) > 0, 'NC con revierte_stock: false debe generar asiento');
    assert.equal(opStockRepo.query().count(), opsAfterDev, 'NC con revierte_stock: false no debe mover stock');
    assert.ok(getFacturaImputado('ventas', facId) > imputadoAfterDev, 'NC con revierte_stock: false debe imputar saldo');

    // 3) ND por intereses con impuestos reales desde impuestos_config -> NO mueve stock y hereda letra A
    const impIva21 = configSvc.getConfig().impuestos.find(i => i.codigo === 'IVA-21');
    const ndIntId = ventaSvc.createVenta({
      contacto_id: cliRi,
      clase_documento: CLASES_DOCUMENTO.NOTA_DEBITO,
      comprobante_origen_id: facId,
      motivo_ajuste: MOTIVOS_AJUSTE.INTERESES_MORA,
      caracter: 'fiscal',
      punto_venta: 1,
      estado: ESTADOS_VENTA.CONFIRMADA,
      lineas: [{
        tipo_linea: 'recargo',
        descripcion: 'Intereses por mora',
        cantidad: 1,
        precio_unitario: 500,
        alicuota_iva: impIva21 ? impIva21.alicuota_defecto : 21,
        impuestos_ids: impIva21 ? [String(impIva21.id)] : [],
      }],
    });
    const ndInt = ventaSvc.getVentaById(ndIntId).venta;
    assert.equal(ndInt.tipo_comprobante, 'ND-A');
    assert.equal(ndInt.cbte_asoc, 'FA 0001-00000001');
    assert.equal(Number(ndInt.iva_monto), 105);
    assert.equal(opStockRepo.query().count(), opsAfterDev, 'ND por intereses no debe mover stock');
  });
});

test('applySchema sincroniza nuevas columnas, índices, cobro_retenciones, v_plantillas y constantes SSOT', () => {
  withIsolatedDb(() => {
    const colNames = (tbl) => [...columnasDeTabla(db, tbl)];
    assert.ok(colNames('contactos').includes('parent_id'));
    assert.ok(colNames('contactos').includes('tipo_contacto'));
    assert.ok(colNames('puntos_venta').includes('ubicacion_id'));
    assert.ok(colNames('ventas').includes('motivo_anulacion'));
    assert.ok(colNames('ventas').includes('fecha_confirmacion'));
    assert.ok(colNames('compras').includes('motivo_anulacion'));
    assert.ok(colNames('compras').includes('fecha_confirmacion'));
    assert.ok(colNames('venta_lineas').includes('lote_id'));
    assert.ok(colNames('compra_lineas').includes('lote_id'));
    assert.ok(colNames('cobro_retenciones').includes('numero_certificado'));
    assert.ok(colNames('v_plantillas').includes('imagen_url'));
    assert.equal(CLASES_DOCUMENTO.NOTA_CREDITO, 'nota_credito');
    assert.equal(MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA, 'devolucion_mercaderia');
  });
});
