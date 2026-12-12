import test from 'node:test';
import assert from 'node:assert/strict';

import { TicketFacturacionService } from '../src/modules/ventas/services/ticketFacturacionService.js';

function makeSvc({ emitir, configured = true, ventaExtra = {} } = {}) {
  const ventas = {
    20: {
      id: 20, caracter: 'interno', clase_documento: 'factura', estado: 'Confirmada',
      contacto_id: 1, numero: 'FX 0001-00000020', pendiente_factura: 0, facturado_por_id: null,
      ...ventaExtra,
    },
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
    getVentaById: (id) => (ventas[id] ? {
      venta: ventas[id],
      lineas: [{ producto_id: 1, descripcion: 'Zapato', cantidad: 2, precio_unitario: 605, alicuota_iva: 0 }],
    } : null),
    createVenta: (b) => { const id = nextId++; ventas[id] = { id, ...b }; created.push(b); return id; },
    deleteVenta: (id) => { deleted.push(id); delete ventas[id]; },
  };
  const afipSvc = {
    assertAfipEntornoConfigurado: () => { if (!configured) throw new Error('El entorno AFIP no está configurado'); },
    emitirFacturaAfip: emitir || (async () => ({ cae: '888' })),
  };
  const svc = new TicketFacturacionService({
    ventaSvc, afipSvc,
    resolveLetra: () => 'B',
    empresaConfig: () => ({ condicion_iva: 'Responsable Inscripto' }),
  });
  return { svc, ventas, created, deleted };
}

test('Venta interna facturada: fiscal solo documental con IVA desglosado (conserva el total)', async () => {
  const { svc, ventas, created } = makeSvc();
  const r = await svc.facturarVentaInterna(20);
  assert.equal(r.cae, '888');
  assert.equal(created.length, 1);
  assert.equal(created[0].caracter, 'fiscal');
  assert.equal(created[0].tipo_comprobante, 'FA-B');
  assert.equal(created[0].solo_documental, 1);
  assert.equal(created[0].ticket_origen_id, 20);
  // 605 con IVA incluido → neto 500 por unidad (605/1.21), total fiscal = 1210
  assert.equal(created[0].lineas[0].alicuota_iva, 21);
  assert.equal(Number(created[0].lineas[0].precio_unitario), 500);
  assert.equal(ventas[r.venta_fiscal_id].estado, 'Confirmada');
  assert.equal(ventas[20].facturado_por_id, r.venta_fiscal_id);
  assert.equal(ventas[20].pendiente_factura, 0);
});

test('Venta interna ya facturada: rechaza sin crear nada', async () => {
  const { svc, created } = makeSvc({ ventaExtra: { facturado_por_id: 55 } });
  await assert.rejects(() => svc.facturarVentaInterna(20), /ya fue facturada/);
  assert.equal(created.length, 0);
});

test('Nota de crédito interna: rechaza la conversión genérica', async () => {
  const { svc, created } = makeSvc({ ventaExtra: { clase_documento: 'nota_credito' } });
  await assert.rejects(() => svc.facturarVentaInterna(20), /solo_documental|de factura|no notas/i);
  assert.equal(created.length, 0);
});

test('Venta interna con AFIP caído: descarta la fiscal y el origen queda intacto', async () => {
  const { svc, ventas, deleted } = makeSvc({ emitir: async () => { throw new Error('AFIP caído'); } });
  await assert.rejects(() => svc.facturarVentaInterna(20), /AFIP caído/);
  assert.equal(deleted.length, 1);
  assert.equal(ventas[20].facturado_por_id, null);
  assert.equal(ventas[20].pendiente_factura, 0);
});
