import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '../src/modules/base/services/configService.js';
import { specVenta } from '../src/modules/ventas/print/ventaDeclarativo.js';
import { specRemito } from '../src/modules/inventario/print/remitoDeclarativo.js';
import { renderDocument } from '../src/core/print/declarative.js';

function createMemoryRepo(initialRows = []) {
  let seq = initialRows.reduce((m, r) => Math.max(m, Number(r.id || 0)), 0);
  const rows = initialRows.map(r => ({ ...r }));
  return {
    findAll: () => rows.map(r => ({ ...r })),
    findById: (id) => {
      const found = rows.find(r => Number(r.id) === Number(id));
      return found ? { ...found } : null;
    },
    where: (field, val) => ({
      first: () => {
        const found = rows.find(r => r[field] === val);
        return found ? { ...found } : null;
      },
    }),
    create: (data) => {
      seq += 1;
      rows.push({ id: seq, ...data });
      return seq;
    },
    update: (id, data) => {
      const idx = rows.findIndex(r => Number(r.id) === Number(id));
      if (idx === -1) return false;
      rows[idx] = { ...rows[idx], ...data };
      return true;
    },
    delete: (id) => {
      const idx = rows.findIndex(r => Number(r.id) === Number(id));
      if (idx !== -1) rows.splice(idx, 1);
    },
  };
}

describe('ConfigService — Múltiples CAIs por Punto de Venta y Comprobante', () => {
  it('permite alta de múltiples CAIs en un mismo Punto de Venta para distintos tipos (REM-R y FA-A)', () => {
    const pvRepo = createMemoryRepo([{ id: 1, numero: 1, nombre: 'Casa Central', es_default: 1, activo: 1 }]);
    const caiRepo = createMemoryRepo([]);
    const svc = new ConfigService({ puntoVentaRepo: pvRepo, puntoVentaCaiRepo: caiRepo });

    const idRem = svc.savePuntoVentaCai({
      punto_venta_id: 1,
      tipo_comprobante_code: 'REM-R',
      cai: '71234567890123',
      fecha_vencimiento: '2027-06-30',
      numero_desde: 1,
      numero_hasta: 5000,
    });
    const idFa = svc.savePuntoVentaCai({
      punto_venta_id: 1,
      tipo_comprobante_code: 'FA-A',
      cai: '79876543210987',
      fecha_vencimiento: '2027-12-31',
      numero_desde: 100,
      numero_hasta: 999,
    });

    assert.ok(idRem > 0);
    assert.ok(idFa > 0);
    const list = svc.listPuntoVentaCais(1);
    assert.equal(list.length, 2);
    assert.equal(svc.resolverCaiVigente({ puntoVentaId: 1, tipoComprobanteCode: 'REM-R', fecha: '2026-12-03', numeroComprobante: 150 })?.cai, '71234567890123');
    assert.equal(svc.resolverCaiVigente({ puntoVentaId: 1, tipoComprobanteCode: 'FA-A', fecha: '2026-12-03', numeroComprobante: 150 })?.cai, '79876543210987');
  });

  it('valida formato de 14 dígitos, fecha válida y rango desde <= hasta', () => {
    const pvRepo = createMemoryRepo([{ id: 1, numero: 1, nombre: 'Casa Central', es_default: 1, activo: 1 }]);
    const caiRepo = createMemoryRepo([]);
    const svc = new ConfigService({ puntoVentaRepo: pvRepo, puntoVentaCaiRepo: caiRepo });

    assert.throws(() => svc.savePuntoVentaCai({
      punto_venta_id: 1,
      tipo_comprobante_code: 'REM-R',
      cai: '1234',
      fecha_vencimiento: '2027-06-30',
    }), /14 dígitos/);

    assert.throws(() => svc.savePuntoVentaCai({
      punto_venta_id: 1,
      tipo_comprobante_code: 'REM-R',
      cai: '71234567890123',
      fecha_vencimiento: 'fecha-invalida',
    }), /inválida/);

    assert.throws(() => svc.savePuntoVentaCai({
      punto_venta_id: 1,
      tipo_comprobante_code: 'REM-R',
      cai: '71234567890123',
      fecha_vencimiento: '2027-06-30',
      numero_desde: 500,
      numero_hasta: 100,
    }), /Desde/);
  });

  it('resuelve correctamente según fecha, rango numérico y renovación con solapamiento', () => {
    const pvRepo = createMemoryRepo([{ id: 1, numero: 2, nombre: 'Sucursal Norte', es_default: 0, activo: 1 }]);
    const caiRepo = createMemoryRepo([
      {
        id: 1,
        punto_venta_id: 1,
        tipo_comprobante_code: 'REM-R',
        cai: '11111111111111',
        fecha_vencimiento: '2026-06-30',
        numero_desde: 1,
        numero_hasta: 1000,
        activo: 1,
      },
      {
        id: 2,
        punto_venta_id: 1,
        tipo_comprobante_code: 'REM-R',
        cai: '22222222222222',
        fecha_vencimiento: '2027-06-30',
        numero_desde: 500,
        numero_hasta: 2000,
        activo: 1,
      },
    ]);
    const svc = new ConfigService({ puntoVentaRepo: pvRepo, puntoVentaCaiRepo: caiRepo });

    // Solapamiento en rango [500..1000] y fecha vigente: prioriza el renovado (vencimiento más lejano)
    const solapado = svc.resolverCaiVigente({
      puntoVentaNumero: 2,
      tipoComprobanteCode: 'REM-R',
      fecha: '2026-05-15',
      numeroComprobante: 750,
    });
    assert.equal(solapado?.cai, '22222222222222');

    // En fecha donde el primero venció y el segundo no cubre el número 100 -> null
    const fueraDeRango = svc.resolverCaiVigente({
      puntoVentaNumero: 2,
      tipoComprobanteCode: 'REM-R',
      fecha: '2026-12-03',
      numeroComprobante: 100,
    });
    assert.equal(fueraDeRango, null);

    // Con número 1500 en fecha posterior al vencimiento del primero -> resuelve el segundo
    const segundoVigente = svc.resolverCaiVigente({
      puntoVentaNumero: 2,
      tipoComprobanteCode: 'REM-R',
      fecha: '2026-12-03',
      numeroComprobante: '0002-00001500',
    });
    assert.equal(segundoVigente?.cai, '22222222222222');
  });

  it('migra de forma idempotente puntos_venta.cai legacy a REM-R', () => {
    const pvRepo = createMemoryRepo([{ id: 1, numero: 1, nombre: 'Principal', es_default: 1, cai: '99998888777766', cai_vto: '2027-03-01', activo: 1 }]);
    const caiRepo = createMemoryRepo([]);
    const svc = new ConfigService({ puntoVentaRepo: pvRepo, puntoVentaCaiRepo: caiRepo });

    const cais1 = svc.listPuntoVentaCais();
    const cais2 = svc.listPuntoVentaCais();
    assert.equal(cais1.length, 1);
    assert.equal(cais2.length, 1);
    assert.equal(cais1[0].tipo_comprobante_code, 'REM-R');
    assert.equal(cais1[0].cai, '99998888777766');
  });

  it('genera PDFs de venta manual y remito estampando el CAI resuelto', () => {
    const pdfVenta = renderDocument(specVenta({
      venta: {
        numero: '0001-00000042',
        fecha: '2026-12-03',
        tipo_comprobante: 'FA-B',
        clase_documento: 'factura',
        caracter: 'fiscal',
        estado: 'Confirmada',
        cai: '71234567890123',
        cai_vencimiento: '2027-06-30',
        cliente_nombre: 'Cliente Test',
        total: 1210,
      },
      lineas: [{ descripcion: 'Producto A', cantidad: 1, precio_unitario: 1000, subtotal: 1000 }],
    }, { razon_social: 'Vagnora SA', cuit: '30-12345678-1' }), { razon_social: 'Vagnora SA', cuit: '30-12345678-1' });
    assert.ok(Buffer.isBuffer(pdfVenta));
    assert.ok(pdfVenta.toString('latin1').includes('71234567890123'));

    const pdfRemito = renderDocument(specRemito({
      operacion: { numero: '0001-00000010', fecha: '2026-12-03', tipo: 'entrega', cai: '79876543210987', cai_vto: '2027-12-31', estado: 'Confirmado' },
      lineas: [{ descripcion: 'Insumo X', cantidad: 5, udm: 'u.' }],
    }, { razon_social: 'Vagnora SA', cuit: '30-12345678-1' }), { razon_social: 'Vagnora SA', cuit: '30-12345678-1' });
    assert.ok(Buffer.isBuffer(pdfRemito));
    assert.ok(pdfRemito.toString('latin1').includes('79876543210987'));
  });
});
