import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { encryptSecret } from '../src/core/cryptoVault.js';
import { MercadoPagoService, validarFirmaWebhookMp } from '../src/modules/mercadopago/services/mpService.js';

test('webhook MP: la firma HMAC x-signature se valida con el manifiesto oficial', () => {
  const secreto = 'secreto-de-prueba-mp';
  const paymentId = '1234567890';
  const requestId = 'req-abc-123';
  const ts = '1700000000000';
  const manifiesto = `id:${paymentId};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', secreto).update(manifiesto).digest('hex');
  assert.equal(validarFirmaWebhookMp(secreto, paymentId, requestId, ts, v1), true);
  assert.equal(validarFirmaWebhookMp(secreto, paymentId, requestId, ts, '0'.repeat(64)), false);
  assert.equal(validarFirmaWebhookMp('otro-secreto', paymentId, requestId, ts, v1), false);
  assert.equal(validarFirmaWebhookMp(secreto, paymentId, requestId, '', v1), false);
});

test('webhook MP: procesar una notificación persiste el pago puntual', async () => {
  await withIsolatedDb(async () => {
    const cfgRepo = new BaseRepository({ model: MODELS.mp_config });
    const cuentaId = cfgRepo.create({
      nombre_cuenta: 'Cuenta Webhook', es_default: 1, activo: 1,
      access_token: encryptSecret('test-token-mp'),
      firma_secreta_enc: encryptSecret('secreto-webhook-mp'),
    });
    const pagoCrudo = {
      id: 555000111,
      date_created: '2026-12-21T12:00:00.000-03:00',
      date_approved: '2026-12-21T12:01:00.000-03:00',
      status: 'approved',
      status_detail: 'accredited',
      payment_method_id: 'visa',
      payment_type_id: 'credit_card',
      installments: 1,
      transaction_amount: 42000,
      total_paid_amount: 42000,
      external_reference: 'FX-00000001',
      fee_details: [{ type: 'mercadopago_fee', amount: 2200 }],
      transaction_details: { net_received_amount: 39800 },
      payer: { email: 'comprador@example.com' },
    };
    const svc = new MercadoPagoService({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => pagoCrudo,
        text: async () => JSON.stringify(pagoCrudo),
      }),
    });

    const resultado = await svc.procesarNotificacionPago('555000111', cuentaId);
    assert.equal(resultado.payment_id, '555000111');
    assert.equal(resultado.estado, 'approved');

    const pagoRow = new BaseRepository({ model: MODELS.mp_pagos }).query().where('payment_id', '555000111').get();
    assert.ok(pagoRow);
    assert.equal(Number(pagoRow.bruto), 42000);
    assert.equal(Number(pagoRow.cuenta_id), Number(cuentaId));

    const cuentas = svc.cuentasConFirma();
    assert.equal(cuentas.length, 1);
    assert.equal(cuentas[0].secreto, 'secreto-webhook-mp');
  }, 'mp-webhook');
});

test('cuenta MP: guardar la configuración crea y vincula la billetera si no hay una', async () => {
  await withIsolatedDb(async () => {
    const svc = new MercadoPagoService({ fetchImpl: async () => { throw new Error('sin red en test'); } });
    const user = { id: 1, nombre: 'Admin' };
    svc.saveMpConfig({ nombre_cuenta: 'Cuenta Auto', access_token: 'tok-auto', activo: 1, crear_cuenta: true }, user);
    const cfg = svc.getMpConfig({ cuenta_id: null });
    // getMpConfig devuelve la default; buscar por nombre en el repo
    const fila = new BaseRepository({ model: MODELS.mp_config }).query().where('nombre_cuenta', 'Cuenta Auto').get();
    assert.ok(fila?.cuenta_tesoreria_id, 'la cuenta MP quedó vinculada sola');
    const ctaTes = new BaseRepository({ model: MODELS.cuentas }).findById(fila.cuenta_tesoreria_id);
    assert.equal(ctaTes.tipo, 'billetera');
    assert.equal(ctaTes.nombre, 'Cuenta Auto');

    // Segundo guardado: no duplica la billetera
    svc.saveMpConfig({ cuenta_id: fila.id, nombre_cuenta: 'Cuenta Auto' }, user);
    const billeteras = new BaseRepository({ model: MODELS.cuentas }).query().where('nombre', 'Cuenta Auto').all();
    assert.equal(billeteras.length, 1);
    assert.ok(cfg);
  }, 'mp-webhook');
});
