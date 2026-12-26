import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import { OrdenCompraService } from '../src/modules/compras/services/ordenCompraService.js';

/**
 * Aprobación de OC por monto (§33): sobre el umbral configurable, enviar
 * exige el permiso fino `compras.aprobar`; sin permiso la orden queda
 * Pendiente Aprobación. Sin umbral (0), el circuito no cambia.
 */

test('Aprobación OC §33: umbral, pendiente sin permiso fino y aprobación con permiso', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor OC', es_proveedor: 1 });
    const sinPermiso = { id: 2, empresa_id: 1, es_admin: false, permisos: ['compras.editar'] };
    const aprobador = { id: 1, empresa_id: 1, es_admin: true, permisos: [] };

    const lineaGrande = [{ descripcion: 'Insumo grande', cantidad: 2, precio_unitario: 3000, alicuota_iva: 0 }];

    // Sin umbral: envía directo aunque el usuario no apruebe.
    const svcSinUmbral = new OrdenCompraService({ empresaConfigFn: () => ({ compras_aprobacion_monto: 0 }) });
    const ocLibre = svcSinUmbral.createOrdenCompra({ proveedor_id: provId, lineas: lineaGrande });
    svcSinUmbral.enviarOrdenCompra(ocLibre, sinPermiso);
    assert.equal(svcSinUmbral.getOrdenCompraById(ocLibre).orden.estado, 'Enviada');

    // Con umbral 5000 y total 6000: queda pendiente sin el permiso fino.
    const svc = new OrdenCompraService({ empresaConfigFn: () => ({ compras_aprobacion_monto: 5000 }) });
    const ocId = svc.createOrdenCompra({ proveedor_id: provId, lineas: lineaGrande });
    svc.enviarOrdenCompra(ocId, sinPermiso);
    assert.equal(svc.getOrdenCompraById(ocId).orden.estado, 'Pendiente Aprobación');

    // Reintentar sin permiso no envía; convertir a compra tampoco.
    assert.throws(() => svc.enviarOrdenCompra(ocId, sinPermiso), /compras\.aprobar/);
    assert.throws(() => svc.convertirOrdenCompraACompra(ocId, {}, sinPermiso), /compras\.aprobar/);
    assert.equal(svc.getOrdenCompraById(ocId).orden.estado, 'Pendiente Aprobación');

    // Con permiso de aprobación: envía.
    svc.enviarOrdenCompra(ocId, aprobador);
    assert.equal(svc.getOrdenCompraById(ocId).orden.estado, 'Enviada');

    // Bajo el umbral envía directo sin permiso fino.
    const ocChica = svc.createOrdenCompra({
      proveedor_id: provId,
      lineas: [{ descripcion: 'Insumo chico', cantidad: 1, precio_unitario: 100, alicuota_iva: 0 }],
    });
    svc.enviarOrdenCompra(ocChica, sinPermiso);
    assert.equal(svc.getOrdenCompraById(ocChica).orden.estado, 'Enviada');
  });
});
