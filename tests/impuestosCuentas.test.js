import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { createImpuesto, listImpuestos, updateImpuesto } from '../src/modules/base/services/configService.js';
import { defaultAsientoService, getAsientoById } from '../src/modules/contabilidad/services/asientoService.js';
import { sanitizeDocumentoLineas, computeDocumentoTotales } from '../src/modules/comercial/services/documentoComercialHelper.js';

const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });

function impuestoPorCodigo(codigo) {
  return listImpuestos().find(i => i.codigo === codigo);
}

test('Impuestos: subcuenta automática al crear, IVA con cuenta propia e incluido en el precio', async (t) => {
  await t.test('al crear sin cuenta se crea y asigna la subcuenta según el tipo', () => withIsolatedDb(() => {
    const casos = [
      { nombre: 'Percepción Prueba AB', tipo: 'percepcion', padre: '1.1.05' },
      { nombre: 'Retención Prueba AB', tipo: 'retencion', padre: '2.1.03' },
      { nombre: 'Otro Tributo Prueba AB', tipo: 'otro', padre: '5.2.05' },
    ];
    for (const caso of casos) {
      const id = createImpuesto({ nombre: caso.nombre, tipo: caso.tipo, alicuota_defecto: 3 });
      const imp = listImpuestos().find(i => i.id === id);
      assert.ok(imp.cuenta_contable_id, `${caso.nombre} quedó con cuenta asignada`);
      const plan = planRepo.findById(imp.cuenta_contable_id);
      const padre = planRepo.findById(plan.padre_id);
      assert.equal(padre.codigo, caso.padre);
      assert.match(plan.codigo, new RegExp(`^${caso.padre.replaceAll('.', '\\.')}\\.\\d{2}$`));
      assert.equal(plan.nombre, caso.nombre);
      assert.equal(Number(plan.imputable), 1);
    }
  }, 'imp_subcuenta'));

  await t.test('el IVA nuevo sin cuenta no crea subcuenta y el impuesto con cuenta cargada la respeta', () => withIsolatedDb(() => {
    const padre105 = planRepo.query().where('codigo', '1.1.05').get();
    const totalAntes = planRepo.findAll().length;
    const idConCuenta = createImpuesto({ nombre: 'Percepción Con Cuenta AB', tipo: 'percepcion', cuenta_contable_id: padre105.id });
    assert.equal(listImpuestos().find(i => i.id === idConCuenta).cuenta_contable_id, padre105.id);
    assert.equal(planRepo.findAll().length, totalAntes, 'no creó subcuenta nueva');

    const idIva = createImpuesto({ nombre: 'IVA Prueba AB', tipo: 'iva', alicuota_defecto: 21 });
    assert.equal(listImpuestos().find(i => i.id === idIva).cuenta_contable_id, null);
  }, 'imp_subcuenta2'));

  await t.test('el IVA respeta su cuenta propia en compra y en venta, discriminado por alícuota', () => withIsolatedDb(() => {
    const iva21 = impuestoPorCodigo('IVA-21');
    const custom = planRepo.query().where('codigo', '1.1.04').get();
    updateImpuesto(iva21.id, { cuenta_contable_id: custom.id });

    const linea21 = { subtotal: 1000, iva_monto: 210, alicuota_iva: 21, impuestos_json: JSON.stringify([iva21.id]) };
    const linea105 = { subtotal: 1000, iva_monto: 105, alicuota_iva: 10.5, impuestos_json: JSON.stringify([impuestoPorCodigo('IVA-10.5').id]) };
    const default105 = planRepo.query().where('codigo', '1.1.04').get();

    const compraId = defaultAsientoService.generarAsientoCompra(
      { id: 9001, clase_documento: 'factura', caracter: 'fiscal', tipo_comprobante: 'FA-B', numero: '0001-00000001', fecha: '2026-12-15', neto: 2000, iva_monto: 315, total: 2315, contacto_id: null, tipo_cambio: 1, moneda: 'ARS' },
      [], [linea21, linea105],
    );
    const compraAsiento = getAsientoById(compraId);
    const ivaCompra = compraAsiento.lineas.filter(l => Number(l.debe) > 0 && (l.cuenta_contable || '').includes('IVA'));
    assert.equal(ivaCompra.length, 2, 'el IVA de compra quedó discriminado por alícuota');
    assert.ok(ivaCompra.some(l => l.plan_cuenta_id === custom.id && Number(l.debe) === 210), 'el 21% fue a su cuenta propia');
    assert.ok(ivaCompra.some(l => l.plan_cuenta_id === default105.id && Number(l.debe) === 105), 'el 10,5% sin cuenta propia fue a la por defecto');

    const ventaId = defaultAsientoService.generarAsientoVenta(
      { id: 9002, clase_documento: 'factura', caracter: 'fiscal', tipo_comprobante: 'FA-B', numero: '0001-00000002', fecha: '2026-12-15', contacto_id: null, neto: 1000, iva_monto: 210, total: 1210, moneda: 'ARS', tipo_cambio: 1 },
      [], [linea21],
    );
    const ventaAsiento = getAsientoById(ventaId);
    const ivaVenta = ventaAsiento.lineas.filter(l => Number(l.haber) > 0 && (l.cuenta_contable || '').includes('IVA'));
    assert.equal(ivaVenta.length, 1);
    assert.equal(ivaVenta[0].plan_cuenta_id, custom.id, 'el IVA de venta también respetó la cuenta propia');
    assert.equal(Number(ivaVenta[0].haber), 210);
  }, 'imp_iva_propia'));

  await t.test('incluido en el precio extrae el impuesto; agregado lo suma al imponible', () => withIsolatedDb(() => {
    const iva21 = impuestoPorCodigo('IVA-21');
    const tot = (precio, ics) => {
      const lineas = sanitizeDocumentoLineas(
        [{ producto_id: 1, descripcion: 'Prueba', cantidad: 1, precio_unitario: precio, alicuota_iva: 21, impuestos_ids: ics }],
        { caracter: 'fiscal', tipoComprobante: 'FA-B' },
      );
      return { lineas, totales: computeDocumentoTotales(lineas, [], {}) };
    };

    updateImpuesto(iva21.id, { incluido_en_precio: 1 });
    const incluido = tot(1210, [iva21.id]);
    assert.equal(incluido.lineas[0].subtotal, 1000);
    assert.equal(incluido.lineas[0].iva_monto, 210);
    assert.equal(incluido.totales.neto, 1000);
    assert.equal(incluido.totales.total, 1210);

    updateImpuesto(iva21.id, { incluido_en_precio: 0 });
    const agregado = tot(1000, [iva21.id]);
    assert.equal(agregado.lineas[0].subtotal, 1000);
    assert.equal(agregado.lineas[0].iva_monto, 210);
    assert.equal(agregado.totales.total, 1210);
  }, 'imp_incluido'));

  await t.test('otro impuesto incluido por línea descuenta del neto y la descripción del impuesto se respeta', () => withIsolatedDb(() => {
    const otroId = createImpuesto({ nombre: 'Tasa Incluida AB', tipo: 'otro', alicuota_defecto: 10, incluido_en_precio: 1 });
    const lineas = sanitizeDocumentoLineas(
      [{ producto_id: 1, descripcion: 'Prueba', cantidad: 1, precio_unitario: 1100, alicuota_iva: 0, impuestos_ids: [otroId] }],
      { caracter: 'fiscal', tipoComprobante: 'FA-B' },
    );
    const totales = computeDocumentoTotales(lineas, [], {});
    const otroDelCalculo = totales.impuestos.find(i => i.impuesto_id === otroId && Number(i.monto) === 100);
    assert.ok(otroDelCalculo, 'el otro incluido se calculó extrayéndolo del precio');
    assert.equal(totales.neto, 1000);
    const conGlobal = computeDocumentoTotales(lineas, [{ impuesto_id: otroId, monto: 5 }], {});
    const global = conGlobal.impuestos.find(i => i.impuesto_id === otroId && Number(i.monto) === 5);
    assert.equal(global.nombre, 'Tasa Incluida AB', 'la descripción guardada es la del impuesto configurado');
  }, 'imp_incluido_otro'));

  await t.test('el tributo AFIP se sugiere al crear, se respeta si viene cargado y el IVA queda sin tributo', () => withIsolatedDb(() => {
    const idPerc = createImpuesto({ nombre: 'Percepción IIBB Prueba AFIP', tipo: 'percepcion', alicuota_defecto: 3 });
    assert.equal(listImpuestos().find(i => i.id === idPerc).tributo_afip_id, 7);

    const idOtro = createImpuesto({ nombre: 'Tributo Genérico AB', tipo: 'otro', alicuota_defecto: 1 });
    assert.equal(listImpuestos().find(i => i.id === idOtro).tributo_afip_id, 99);

    const idCargado = createImpuesto({ nombre: 'Percepción Cargada AB', tipo: 'percepcion', tributo_afip_id: 2 });
    assert.equal(listImpuestos().find(i => i.id === idCargado).tributo_afip_id, 2);

    const idIva = createImpuesto({ nombre: 'IVA Tributo AB', tipo: 'iva', tributo_afip_id: 5 });
    assert.equal(listImpuestos().find(i => i.id === idIva).tributo_afip_id, null);

    updateImpuesto(idOtro, { tributo_afip_id: 4 });
    assert.equal(listImpuestos().find(i => i.id === idOtro).tributo_afip_id, 4);
  }, 'imp_tributo_afip'));
});
