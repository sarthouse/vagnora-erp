import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import { resolveOrUpsertContactoFromWoo } from '../src/modules/woocommerce/services/wooService.js';
import { buscarVentaPorClaveExterna } from '../src/modules/base/services/clavesExternasService.js';
import { publicarProductoEnCanales, programarPublicacionCanales } from '../src/modules/base/services/canalPublishService.js';

/**
 * Integración entre canales online: identidad única de cliente, dedup
 * declarativa de importaciones y publicación unificada de catálogo.
 * Las lecturas/escrituras van por servicios y repos (sin SQL crudo).
 */

test('Cliente único entre canales: el matcher encuentra por id externo, CUIT normalizado y email', async () => {
  await withIsolatedDb(async () => {
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const id = contactoRepo.create({
      nombre: 'María Ejemplo', email: 'Maria@Ejemplo.com', cuit: '20-12345678-6',
      es_cliente: 1, activo: 1,
    });
    const existente = contactoRepo.findById(id);

    // Por CUIT con dígitos crudos contra el formato guardado con guiones.
    const porCuit = contactoSvc.buscarContactoPorIdentidad({
      campoExterno: 'meli_buyer_id', idExterno: 555001, cuit: '20123456786', email: 'nadie@ejemplo.com',
    });
    assert.equal(porCuit?.id, existente.id);

    // Por email sin distinguir mayúsculas.
    const porEmail = contactoSvc.buscarContactoPorIdentidad({
      campoExterno: 'meli_buyer_id', idExterno: 555002, cuit: '', email: 'maria@ejemplo.com',
    });
    assert.equal(porEmail?.id, existente.id);

    // Sin coincidencias: null, el canal crea el cliente nuevo.
    const nuevo = contactoSvc.buscarContactoPorIdentidad({
      campoExterno: 'meli_buyer_id', idExterno: 555003, cuit: '', email: 'otro@ejemplo.com',
    });
    assert.equal(nuevo, null);

    // Woo resuelve contra el mismo contacto y le graba su id externo:
    // la misma persona no se duplica entre canales.
    const desdeWoo = resolveOrUpsertContactoFromWoo({
      customer_id: 777001,
      billing: { email: 'MARIA@ejemplo.com', first_name: 'María', last_name: 'Ejemplo' },
    }, {}, null);
    assert.equal(desdeWoo?.id, existente.id);
    assert.equal(Number(contactoRepo.findById(id).woo_id), 777001);

    // Y ahora el matcher lo encuentra también por el id de Woo.
    const porWooId = contactoSvc.buscarContactoPorIdentidad({
      campoExterno: 'woo_id', idExterno: 777001, cuit: '', email: '',
    });
    assert.equal(porWooId?.id, existente.id);
  });
});

test('Dedup declarativa (§29): la venta importada se encuentra por (fuente, clave externa)', async () => {
  await withIsolatedDb(async () => {
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const ventaRepo = new BaseRepository({ model: MODELS.ventas });
    const cliId = contactoRepo.create({ nombre: 'Cliente Dedup', email: 'dedup@ejemplo.com', es_cliente: 1, activo: 1 });
    const ventaId = ventaRepo.create({
      fecha: '2026-11-14', contacto_id: cliId, total: 1210,
      external_source: 'woocommerce', external_id: '88123',
    });

    assert.equal(buscarVentaPorClaveExterna('woocommerce', '88123')?.id, ventaId);
    assert.equal(buscarVentaPorClaveExterna('WooCommerce', 88123)?.id, ventaId);
    assert.equal(buscarVentaPorClaveExterna('woocommerce', '99999'), null);
    assert.equal(buscarVentaPorClaveExterna('mercadolibre', '88123'), null, 'la clave es por fuente: no cruza canales');
    assert.equal(buscarVentaPorClaveExterna('fuente_inventada', '88123'), null);
    assert.equal(buscarVentaPorClaveExterna('woocommerce', ''), null);
  });
});

test('Publicación unificada (§29): sin canales configurados no rompe ni inventa envíos', async () => {
  await withIsolatedDb(async () => {
    const vacio = await publicarProductoEnCanales([]);
    assert.deepEqual(vacio, { canales: [] });

    // Producto inexistente y sin mapeos en ningún canal: cada canal
    // habilitado responde (ok o con su error como dato), nunca lanza.
    const resultado = await publicarProductoEnCanales([999999999]);
    assert.ok(Array.isArray(resultado.canales));
    for (const entrada of resultado.canales) {
      assert.ok(['woocommerce', 'mercadolibre'].includes(entrada.canal));
      assert.equal(typeof entrada.ok, 'boolean');
    }

    // El debounce de cambio de precio no debe lanzar.
    programarPublicacionCanales([999999999]);
  });
});
