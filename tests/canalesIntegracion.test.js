import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import { resolveOrUpsertContactoFromWoo, derivarTipoYCondicionDocumento, aplicarPadronAContacto, mapearCondicionIvaMeta, parseWooEstadosVenta, wooEstadoVentaLabel } from '../src/modules/woocommerce/services/wooService.js';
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

test('Documento Woo: DNI siempre Consumidor Final y tipo mapeado; CUIT conserva la condición de la meta', async () => {
  // Derivación pura.
  assert.deepEqual(
    derivarTipoYCondicionDocumento({ dni: '30123456', condicionMeta: 'Responsable Inscripto' }),
    { docFinal: '30123456', tipoDocumento: 'DNI', condicionIva: 'Consumidor Final' },
  );
  assert.deepEqual(
    derivarTipoYCondicionDocumento({ cuit: '20-12345678-6', condicionMeta: 'Monotributista' }),
    { docFinal: '20123456786', tipoDocumento: 'CUIT', condicionIva: 'Monotributista' },
  );
  // Tipo declarado por la tienda (meta): LE cuenta como DNI; CUIL se respeta; un tipo inconsistente con los dígitos no manda.
  assert.equal(derivarTipoYCondicionDocumento({ dni: '30123456', tipoMeta: 'LE' }).tipoDocumento, 'DNI');
  assert.equal(derivarTipoYCondicionDocumento({ dni: '30123456', tipoMeta: 'LE' }).condicionIva, 'Consumidor Final');
  assert.equal(derivarTipoYCondicionDocumento({ cuit: '20123456786', tipoMeta: 'CUIL' }).tipoDocumento, 'CUIL');
  assert.equal(derivarTipoYCondicionDocumento({ dni: '30123456', tipoMeta: 'CUIT' }).tipoDocumento, 'DNI');
  // Los dígitos del campo documento mandan sobre el tipo declarado:
  // DNI de 8 dígitos gana aunque la tienda declare CUIT/Pasaporte/CDI,
  // y 11 dígitos ganan aunque declare DNI.
  assert.equal(derivarTipoYCondicionDocumento({ dni: '30123456', tipoMeta: 'Pasaporte' }).tipoDocumento, 'DNI');
  assert.equal(derivarTipoYCondicionDocumento({ dni: '30123456', tipoMeta: 'CDI' }).tipoDocumento, 'DNI');
  assert.equal(derivarTipoYCondicionDocumento({ cuit: '20123456786', tipoMeta: 'DNI' }).tipoDocumento, 'CUIT');
  assert.equal(derivarTipoYCondicionDocumento({ cuit: '20123456786', tipoMeta: 'DNI' }).condicionIva, 'Consumidor Final');
  // Sin dígitos nacionales en conflicto, el tipo declarado Pasaporte se respeta.
  assert.equal(derivarTipoYCondicionDocumento({ dni: '', tipoMeta: 'Pasaporte' }).tipoDocumento, 'Pasaporte');

  // La condición de la meta Woo pasa por el normalizador fiscal único.
  assert.equal(mapearCondicionIvaMeta('Monotributista'), 'Monotributo');
  assert.equal(mapearCondicionIvaMeta('nc'), 'No Categorizado');
  assert.equal(mapearCondicionIvaMeta('responsable'), 'Responsable Inscripto');
  assert.equal(mapearCondicionIvaMeta(''), '');

  // Estados de pedido Woo: registro único; solo los facturables son elegibles
  // (cancelado/reembolsado/fallido/papelera/borradores nunca crean venta).
  assert.deepEqual(parseWooEstadosVenta('pending,on-hold'), ['pending', 'on-hold']);
  assert.deepEqual(parseWooEstadosVenta('cancelled,failed,trash,draft,auto-draft,refunded'), ['processing', 'completed']);
  assert.deepEqual(parseWooEstadosVenta('cancelled,processing'), ['processing']);
  assert.deepEqual(parseWooEstadosVenta('basura'), ['processing', 'completed']);
  assert.deepEqual(parseWooEstadosVenta(''), ['processing', 'completed']);
  assert.equal(wooEstadoVentaLabel('on-hold'), 'En espera');

  await withIsolatedDb(async () => {
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const cfg = { meta_key_cuit: 'mi_cuit', meta_key_condicion_iva: 'mi_condicion' };

    const porDni = resolveOrUpsertContactoFromWoo({
      customer_id: 8801,
      billing: { email: 'dni@ejemplo.com', first_name: 'Dni', last_name: 'Test' },
      meta_data: [
        { key: 'billing_dni', value: '30.123.456' },
        { key: 'mi_condicion', value: 'Responsable Inscripto' },
      ],
    }, cfg, null);
    assert.equal(porDni.tipo_documento, 'DNI');
    assert.equal(porDni.condicion_iva, 'Consumidor Final', 'con DNI la condición es Consumidor Final aunque la meta diga lo contrario');

    const porCuit = resolveOrUpsertContactoFromWoo({
      customer_id: 8802,
      billing: { email: 'cuit@ejemplo.com', first_name: 'Cuit', last_name: 'Test' },
      meta_data: [{ key: 'mi_cuit', value: '20-12345678-6' }],
    }, cfg, null);
    assert.equal(porCuit.tipo_documento, 'CUIT');

    // Contacto existente sin tipo mapeado: Woo lo completa al resolverlo.
    const previoId = contactoRepo.create({
      nombre: 'Previo', email: 'match@ejemplo.com', cuit: '20-87654321-5',
      tipo_documento: 'Otro', condicion_iva: 'Consumidor Final', es_cliente: 1, activo: 1,
    });
    const resuelto = resolveOrUpsertContactoFromWoo({
      customer_id: 8803,
      billing: { email: 'match@ejemplo.com', first_name: 'Previo', last_name: 'Test' },
      meta_data: [{ key: 'mi_cuit', value: '20-87654321-5' }],
    }, cfg, null);
    assert.equal(resuelto.id, previoId);
    assert.equal(contactoRepo.findById(previoId).tipo_documento, 'CUIT');

    // El SSOT manda también en la carga común: 'LE' se guarda como DNI.
    const leId = contactoSvc.createContacto({
      nombre: 'Libreta Ejemplo', tipo_documento: 'LE', cuit: '30123456', es_cliente: 1,
    });
    assert.equal(contactoRepo.findById(leId).tipo_documento, 'DNI');
  });
});

test('Padrón ARCA opt-in: aplicar el resultado actualiza la condición y la importación no se rompe con el flag prendido', async () => {
  await withIsolatedDb(async () => {
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const id = contactoRepo.create({
      nombre: 'Padron Test', email: 'padron@ejemplo.com', cuit: '20123456786',
      tipo_documento: 'CUIT', condicion_iva: 'Consumidor Final', es_cliente: 1, activo: 1,
    });
    const actualizado = aplicarPadronAContacto(id, { condicion_iva: 'Monotributo', razon_social: '', tipo_documento: 'CUIT' });
    assert.ok(['Monotributo', 'Monotributista'].includes(actualizado.condicion_iva));

    // Con la opción de la tienda habilitada, importar un CUIT nuevo no
    // debe fallar aunque el WS no esté disponible (enriquecimiento best-effort).
    const nuevo = resolveOrUpsertContactoFromWoo({
      customer_id: 8804,
      billing: { email: 'padron2@ejemplo.com', first_name: 'Nuevo', last_name: 'Test' },
      meta_data: [{ key: 'mi_cuit', value: '20-12345678-6' }],
    }, { meta_key_cuit: 'mi_cuit', validar_padron_afip: 1 }, null);
    assert.equal(nuevo.tipo_documento, 'CUIT');

    // Y el tipo declarado por la tienda (meta_key_tipo_documento) se mapea.
    const porTipoMeta = resolveOrUpsertContactoFromWoo({
      customer_id: 8805,
      billing: { email: 'tipometa@ejemplo.com', first_name: 'Tipo', last_name: 'Meta' },
      meta_data: [
        { key: 'billing_dni', value: '27.654.321' },
        { key: 'mi_tipo_doc', value: 'LE' },
      ],
    }, { meta_key_tipo_documento: 'mi_tipo_doc' }, null);
    assert.equal(porTipoMeta.tipo_documento, 'DNI');
    assert.equal(porTipoMeta.condicion_iva, 'Consumidor Final');
  });
});
