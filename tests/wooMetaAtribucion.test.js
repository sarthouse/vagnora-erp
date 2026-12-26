import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import {
  extractWooOrderMeta,
  mapearCondicionIvaMeta,
  resolveOrUpsertContactoFromWoo,
} from '../src/modules/woocommerce/services/wooService.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades });

const CFG = { meta_key_dni: 'billing_dni', meta_key_cuit: '', meta_key_condicion_iva: '' };

const meta = (entradas) => Object.entries(entradas).map(([key, value]) => ({ key, value }));

test('extractWooOrderMeta: extrae atribucion UTM y click IDs ignorando vacios', () => {
  const { atribucion } = extractWooOrderMeta(meta({
    _wc_order_attribution_utm_source: 'facebook',
    _wc_order_attribution_utm_medium: 'paid_social',
    '_WC_ORDER_ATTRIBUTION_UTM_CAMPAIGN': 'verano-2026',
    utm_content: '(none)',
    utm_term: '',
    _wc_order_attribution_source_type: 'campaign',
    fbclid: 'fb-123',
    gclid: 'g-456',
    ctwa_clid: 'ctwa-789',
  }));

  assert.equal(atribucion.utm_source, 'facebook');
  assert.equal(atribucion.utm_medium, 'paid_social');
  assert.equal(atribucion.utm_campaign, 'verano-2026', 'la clave se normaliza a minusculas');
  assert.equal(atribucion.utm_content, '', '"(none)" se descarta');
  assert.equal(atribucion.utm_term, '', 'el vacio se descarta');
  assert.equal(atribucion.source_type, 'campaign');
  assert.equal(atribucion.ctwa_clid, 'ctwa-789');
  assert.equal(atribucion.click_id, 'fb-123', 'primer click ID en orden fbclid primero');
  assert.deepEqual(atribucion.click_ids, { fbclid: 'fb-123', gclid: 'g-456', ctwa_clid: 'ctwa-789' });
});

test('extractWooOrderMeta: fiscal desde claves comunes y configurables, con CUIT a digitos', () => {
  const r1 = extractWooOrderMeta(meta({
    billing_cuit: '20-12345678-6',
    billing_condicion_iva: 'responsable_inscripto',
  }));
  assert.equal(r1.fiscal.cuit, '20123456786');
  assert.equal(r1.fiscal.condicion_iva, 'Responsable Inscripto');
  assert.equal(r1.fiscal.condicion_iva_raw, 'responsable_inscripto');

  const r2 = extractWooOrderMeta(meta({
    billing_cuit: '11111111111',
    mi_cuit_custom: '20-87654321-5',
    condicion_iva: 'Monotributo',
  }), { meta_key_cuit: 'mi_cuit_custom' });
  assert.equal(r2.fiscal.cuit, '20876543215', 'la clave configurada tiene prioridad');
  assert.equal(r2.fiscal.condicion_iva, 'Monotributo');

  assert.equal(mapearCondicionIvaMeta('Consumidor Final'), 'Consumidor Final');
  assert.equal(mapearCondicionIvaMeta('cualquier-cosa'), '');
  assert.deepEqual(extractWooOrderMeta(null), {
    atribucion: {
      utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '',
      source_type: '', click_ids: {}, click_id: '', ctwa_clid: '',
    },
    fiscal: { cuit: '', condicion_iva_raw: '', condicion_iva: '', tipo_documento_raw: '' },
  });
});

function wooObj(extra = {}) {
  return {
    customer_id: 0,
    billing: {
      first_name: 'Ana', last_name: 'Paz', email: 'ana@example.com',
      phone: '+54 9 11 5555-6666', address_1: '', city: '', state: '', postcode: '', country: 'AR',
    },
    shipping: {},
    meta_data: [],
    ...extra,
  };
}

test('Importacion Woo: contacto nuevo con telefono a digitos, CUIT y condicion IVA desde meta_data', async () => {
  await withIsolatedDb(async () => {
    const obj = wooObj({
      meta_data: meta({
        billing_cuit: '20-12345678-6',
        billing_condicion_iva: 'responsable_inscripto',
        _wc_order_attribution_utm_source: 'facebook',
      }),
    });
    const contacto = resolveOrUpsertContactoFromWoo(obj, CFG);
    assert.equal(contacto.telefono, '5491155556666', 'telefono solo digitos');
    assert.equal(String(contacto.cuit).replace(/\D+/g, ''), '20123456786', 'CUIT guardado (formateado por el servicio de contactos)');
    assert.equal(contacto.tipo_documento, 'CUIT');
    assert.equal(contacto.condicion_iva, 'Responsable Inscripto');
    assert.equal(oportunidadRepo.query().all().length, 0, 'no crea oportunidades artificiales');
  });
});

test('Importacion Woo: completa la oportunidad abierta sin pisar lo cargado', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({ nombre: 'Cliente Prev', es_cliente: 1, email: 'ana@example.com' });
    const opId = oportunidadRepo.create({
      contacto_id: ctoId, titulo: 'Consulta previa', etapa: 'Lead',
      utm_source: 'manual', campana: 'Campana Manual',
    });

    const obj = wooObj({
      meta_data: meta({
        _wc_order_attribution_utm_source: 'facebook',
        _wc_order_attribution_utm_medium: 'paid_social',
        _wc_order_attribution_utm_campaign: 'verano-2026',
        ctwa_clid: 'CTWA-777',
      }),
    });
    resolveOrUpsertContactoFromWoo(obj, CFG);

    const op = oportunidadRepo.findById(opId);
    assert.equal(op.utm_source, 'manual', 'no pisa utm_source cargado');
    assert.equal(op.campana, 'Campana Manual', 'no pisa campana cargada');
    assert.equal(op.utm_medium, 'paid_social', 'completa el campo vacio');
    assert.equal(op.utm_campaign, 'verano-2026');
    assert.equal(op.ctwa_clid, 'CTWA-777');

    const cto = contactoRepo.findById(ctoId);
    assert.equal(cto.telefono, '5491155556666', 'completa telefono normalizado');
  });
});

test('Importacion Woo: no pisa CUIT, condicion IVA ni telefono cargados manualmente', async () => {
  await withIsolatedDb(async () => {
    const ctoId = contactoRepo.create({
      nombre: 'Cliente Manual', es_cliente: 1, email: 'ana@example.com',
      cuit: '20876543215', tipo_documento: 'CUIT', condicion_iva: 'Exento', telefono: '111222',
    });

    const obj = wooObj({
      meta_data: meta({
        billing_cuit: '20-12345678-6',
        billing_condicion_iva: 'responsable_inscripto',
      }),
    });
    resolveOrUpsertContactoFromWoo(obj, CFG);

    const cto = contactoRepo.findById(ctoId);
    assert.equal(String(cto.cuit).replace(/\D+/g, ''), '20876543215');
    assert.equal(cto.condicion_iva, 'Exento');
    assert.equal(cto.telefono, '111222');
  });
});
