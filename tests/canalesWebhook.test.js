import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { validarFirmaWebhookMeli } from '../src/modules/mercadolibre/services/meliService.js';
import { validarFirmaWebhookWoo } from '../src/modules/woocommerce/services/wooService.js';

test('webhook MeLi: la firma x-signature se valida con el manifiesto oficial', () => {
  const secreto = 'secreto-meli-test';
  const resourceId = '2000001234567';
  const requestId = 'req-meli-1';
  const ts = '1700000000000';
  const manifiesto = `id:${resourceId};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', secreto).update(manifiesto).digest('hex');
  assert.equal(validarFirmaWebhookMeli(secreto, resourceId, requestId, ts, v1), true);
  assert.equal(validarFirmaWebhookMeli(secreto, resourceId, requestId, ts, 'f'.repeat(64)), false);
  assert.equal(validarFirmaWebhookMeli('otro-secreto', resourceId, requestId, ts, v1), false);
  assert.equal(validarFirmaWebhookMeli(secreto, '', requestId, ts, v1), false);
});

test('webhook Woo: la firma es HMAC-SHA256 del cuerpo crudo en base64', () => {
  const secreto = 'whsec_test_woo';
  const cuerpo = JSON.stringify({ id: 987, status: 'processing', total: '15000.00' });
  const firma = crypto.createHmac('sha256', secreto).update(cuerpo).digest('base64');
  assert.equal(validarFirmaWebhookWoo(secreto, cuerpo, firma), true);
  assert.equal(validarFirmaWebhookWoo(secreto, `${cuerpo} `, firma), false);
  assert.equal(validarFirmaWebhookWoo('otro-secreto', cuerpo, firma), false);
  assert.equal(validarFirmaWebhookWoo(secreto, cuerpo, ''), false);
});
