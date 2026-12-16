import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { presupuestoRepo } from '../src/modules/mrp/services/presupuestoService.js';

const portalRepo = new BaseRepository({ model: MODELS.portal_enlaces });

function crearProducto() {
  const pltRes = prodSvc.createPlantilla({
    nombre: 'Insumo Portal', codigo: 'INS-PORTAL', se_fabrica: false, se_compra: true, se_vende: true,
    costo: 100, precio: 200, udm: 'unidades',
  });
  const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
  return new BaseRepository({ model: MODELS.productos }).query().where('plantilla_id', pltId).get();
}

test('Portal de terceros: enlace valido, accesos registrados, revocacion y vencimiento', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Portal', es_cliente: true });
    const prod = crearProducto();
    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmada',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 0 }],
    });

    const enlace = await defaultPortalService.crearEnlace({ entidad_tipo: 'venta', entidad_id: ventaId });
    assert.ok(enlace.token.length >= 32);
    assert.equal(enlace.url, `/portal/${enlace.token}`);

    const pub1 = await defaultPortalService.getPublico(enlace.token);
    assert.equal(pub1.entidad_tipo, 'venta');
    assert.equal(pub1.total, 2000);
    assert.equal(pub1.contacto_nombre, 'Cliente Portal');
    assert.equal(pub1.lineas.length, 1);
    assert.match(pub1.pdf_url, /\/api\/portal\/public\/.+\/pdf$/);

    const pub2 = await defaultPortalService.getPublico(enlace.token);
    assert.equal(pub2.entidad_tipo, 'venta');
    assert.equal(Number(portalRepo.findById(enlace.id).accesos_count), 2);

    const pdf = await defaultPortalService.generarPdfPorToken(enlace.token);
    assert.ok(pdf.buffer.length > 500);
    assert.match(pdf.filename, /^Comprobante_/);

    defaultPortalService.revocarEnlace(enlace.id);
    await assert.rejects(() => defaultPortalService.getPublico(enlace.token), /revocado/);

    const vence = await defaultPortalService.crearEnlace({ entidad_tipo: 'venta', entidad_id: ventaId, dias_validez: 1 });
    portalRepo.update(vence.id, { expira_at: '2000-01-01T00:00:00.000Z' });
    await assert.rejects(() => defaultPortalService.getPublico(vence.token), /expiró/);
  }, 'portal_venta');
});

test('Portal: compra valida contacto, tipo no habilitado rechazado y presupuesto decide con hash', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Portal', es_proveedor: true });
    const otroId = contactoSvc.createContacto({ nombre: 'Otro Portal', es_proveedor: true });
    const prod = crearProducto();
    const compraId = compraSvc.createCompra({
      contacto_id: provId, caracter: 'interno', tipo_comprobante: 'INT', estado: 'Confirmado',
      lineas: [{ producto_id: prod.id, cantidad: 3, precio_unitario: 700, alicuota_iva: 0 }],
    });

    await assert.rejects(
      () => defaultPortalService.crearEnlace({ entidad_tipo: 'compra', entidad_id: compraId, contacto_id: otroId }),
      /no coincide/,
    );
    await assert.rejects(
      () => defaultPortalService.crearEnlace({ entidad_tipo: 'cobro', entidad_id: compraId }),
      /no habilitado/,
    );

    const enlaceCompra = await defaultPortalService.crearEnlace({ entidad_tipo: 'compra', entidad_id: compraId });
    assert.equal((await defaultPortalService.getPublico(enlaceCompra.token)).total, 2100);

    const presId = presupuestoRepo.create({
      titulo: 'Presupuesto portal',
      fecha: '2026-12-15',
      contacto_id: provId,
      total_monto: 9000,
      estado: 'Borrador',
    });
    const enlacePres = await defaultPortalService.crearEnlace({ entidad_tipo: 'presupuesto', entidad_id: presId });
    const decision = await defaultPortalService.decidir(enlacePres.token, {
      decision: 'aprobado', nombre: 'Proveedor Portal', dni: '20-38449379-5', email: 'prov@ejemplo.com',
    }, { ip: '127.0.0.1' });
    assert.equal(decision.decision, 'aprobado');
    assert.ok(decision.decision_hash.length === 64);
    assert.equal(presupuestoRepo.findById(presId).estado, 'Aprobado');
    await assert.rejects(
      () => defaultPortalService.decidir(enlacePres.token, { decision: 'rechazado', nombre: 'X', dni: '1' }),
      /ya registró/,
    );
  }, 'portal_compra');
});
