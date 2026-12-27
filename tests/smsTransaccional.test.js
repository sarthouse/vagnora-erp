import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import {
  ProveedoresTransaccionalesService,
  normalizarTelefonoE164,
} from '../src/modules/base/services/proveedoresTransaccionalesService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';

/**
 * SMS transaccional (§11): normalización E.164, cola con registro e
 * idempotencia, reintentos acotados (401/403 cortan) y degradación sin
 * proveedor configurado. Fetch simulado, sin red.
 */

test('E.164: local AR de 10 dígitos suma +54 9 y los inválidos dan vacío', () => {
  assert.equal(normalizarTelefonoE164('11 5555-1234'), '+5491155551234');
  assert.equal(normalizarTelefonoE164('+54 9 11 5555-1234'), '+5491155551234');
  assert.equal(normalizarTelefonoE164('0054 1155551234'), '+541155551234');
  assert.equal(normalizarTelefonoE164('5491155551234'), '+5491155551234');
  assert.equal(normalizarTelefonoE164('123'), '');
  assert.equal(normalizarTelefonoE164(''), '');
});

test('SMS: opt-in por evento, dedup por referencia, envío y reintentos', async () => {
  await withIsolatedDb(async () => {
    const repo = new BaseRepository({ model: MODELS.sms_envios });
    let llamadas = 0;
    let modo = 'ok';
    const fakeFetch = async () => {
      llamadas += 1;
      if (modo === 'ok') return { ok: true, status: 201, json: async () => ({ sid: 'SM123' }) };
      if (modo === '401') return { ok: false, status: 401, json: async () => ({}) };
      return { ok: false, status: 500, json: async () => ({}) };
    };
    const svc = new ProveedoresTransaccionalesService({ fetchFn: fakeFetch });

    // Sin habilitar el evento, no se encola nada.
    const omitido = svc.encolarSms({ telefono: '1155551234', cuerpo: 'hola', evento: 'venta_confirmada', referencia: 'venta:1' });
    assert.equal(omitido.omitido, true);
    assert.equal(repo.query().count(), 0);

    // Con proveedor y evento habilitados: encola, deduplica y envía.
    svc.saveConfig({
      sms_provider: 'twilio', twilio_sid: 'ACtest123', twilio_token: 'tok123',
      sms_from: '+5491100000000', sms_eventos: { venta_confirmada: true, vencimientos: true },
    });
    const enc1 = svc.encolarSms({ telefono: '11 5555-1234', cuerpo: 'Pedido confirmado', evento: 'venta_confirmada', referencia: 'venta:1' });
    const enc2 = svc.encolarSms({ telefono: '+5491155551234', cuerpo: 'Pedido confirmado', evento: 'venta_confirmada', referencia: 'venta:1' });
    assert.equal(enc2.id, enc1.id, 'misma referencia+teléfono no duplica');
    const r1 = await svc.procesarSmsPendientes({});
    assert.equal(r1.enviados, 1);
    const fila1 = repo.findById(enc1.id);
    assert.equal(fila1.estado, 'enviado');
    assert.equal(fila1.id_externo, 'SM123');
    assert.equal(fila1.telefono, '+5491155551234');

    // 401: corto definitivo (no reintenta).
    modo = '401';
    const enc401 = svc.encolarSms({ telefono: '1155551234', cuerpo: '401', evento: 'venta_confirmada', referencia: 'venta:401' });
    await svc.procesarSmsPendientes({});
    assert.equal(repo.findById(enc401.id).estado, 'fallido');
    const llamadasTras401 = llamadas;
    await svc.procesarSmsPendientes({});
    assert.equal(llamadas, llamadasTras401, 'un 401 no se reintenta');

    // 500 transitorio: queda pendiente y al éxito posterior se envía.
    modo = '500';
    const enc500 = svc.encolarSms({ telefono: '1155551234', cuerpo: '500', evento: 'venta_confirmada', referencia: 'venta:500' });
    await svc.procesarSmsPendientes({});
    const tras500 = repo.findById(enc500.id);
    assert.equal(tras500.estado, 'pendiente');
    assert.equal(Number(tras500.intentos), 1);
    modo = 'ok';
    await svc.procesarSmsPendientes({});
    assert.equal(repo.findById(enc500.id).estado, 'enviado');

    // Teléfono inválido: fila omitida con detalle legible, sin llamar al proveedor.
    const llamadasAntesInv = llamadas;
    const encInv = svc.encolarSms({ telefono: '123', cuerpo: 'sin destino', evento: 'venta_confirmada', referencia: 'venta:inv' });
    assert.equal(encInv.omitido, true);
    assert.match(repo.findById(encInv.id).detalle, /E\.164/);
    assert.equal(llamadas, llamadasAntesInv);

    // Vencimientos: cheque en cartera próximo + factura por cobrar próxima.
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Vencimientos', telefono: '11 5555-1234', es_cliente: 1 });
    new BaseRepository({ model: MODELS.cheques }).create({
      origen: 'terceros', numero: '00000123', fecha_emision: '2026-11-01', fecha_pago: '2026-11-12',
      monto: 700, estado: 'En Cartera', contacto_origen_id: cliId,
    });
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', fecha_vencimiento: '2026-11-12',
      caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 1000 }],
    });
    const avisos = await svc.encolarAvisosVencimientos({ dias: 3, hoy: new Date(2026, 10, 10) });
    assert.equal(avisos.encolados, 2, 'un aviso por el cheque y otro por la factura');
    const repetido = await svc.encolarAvisosVencimientos({ dias: 3, hoy: new Date(2026, 10, 10) });
    assert.equal(repetido.encolados, 0, 'correr de nuevo el mismo día no duplica');
    const rVenc = await svc.procesarSmsPendientes({});
    assert.equal(rVenc.enviados, 2);
    const filasVenc = repo.query().where('evento', 'vencimientos').all();
    assert.equal(filasVenc.length, 2);
    assert.ok(filasVenc.every((f) => f.telefono === '+5491155551234'));
  });
});
