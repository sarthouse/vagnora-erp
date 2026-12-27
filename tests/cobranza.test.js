import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { registrarPromesaPago } from '../src/modules/tesoreria/services/imputacionService.js';
import { defaultProveedoresTransaccionalesService } from '../src/modules/base/services/proveedoresTransaccionalesService.js';
import {
  CobranzaService,
  escalonParaDiasMora,
} from '../src/modules/tesoreria/services/cobranzaService.js';

/**
 * Cobranza sistemática (§34): recordatorios escalonados por mora sobre la
 * cartera vencida, por los canales habilitados (SMS + email), con registro
 * de gestiones y deduplicación por escalón. Una promesa vigente pausa.
 */

test('Cobranza §34: escalones, envío SMS+email una vez por escalón y pausa por promesa', async () => {
  await withIsolatedDb(async () => {
    assert.equal(escalonParaDiasMora(0), null);
    assert.equal(escalonParaDiasMora(3), 'primer_aviso');
    assert.equal(escalonParaDiasMora(10), 'segundo_aviso');
    assert.equal(escalonParaDiasMora(45), 'aviso_final');

    const iso = (d) => d.toISOString().slice(0, 10);
    const hoy = new Date();
    const cliId = contactoSvc.createContacto({
      nombre: 'Cliente Moroso', es_cliente: 1, email: 'moroso@cliente.com', telefono: '11 5555-1234',
    });
    ventaSvc.createVenta({
      contacto_id: cliId,
      fecha: iso(new Date(hoy.getTime() - 40 * 86400000)),
      fecha_vencimiento: iso(new Date(hoy.getTime() - 35 * 86400000)),
      caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    });

    const cli2Id = contactoSvc.createContacto({
      nombre: 'Cliente Con Promesa', es_cliente: 1, email: 'promesa@cliente.com', telefono: '11 5555-9999',
    });
    ventaSvc.createVenta({
      contacto_id: cli2Id,
      fecha: iso(new Date(hoy.getTime() - 20 * 86400000)),
      fecha_vencimiento: iso(new Date(hoy.getTime() - 10 * 86400000)),
      caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio 2', cantidad: 1, precio_unitario: 500, alicuota_iva: 0 }],
    });
    registrarPromesaPago({
      contacto_id: cli2Id, dominio: 'ventas',
      fecha_promesa: iso(new Date(hoy.getTime() + 2 * 86400000)), monto: 500, nota: 'Paga el viernes',
    });

    defaultProveedoresTransaccionalesService.saveConfig({ sms_eventos: { cobranza: true } });

    const mails = [];
    const svc = new CobranzaService({
      mailService: { enviarMail: async (b) => { mails.push(b); return { estado: 'Enviado' }; } },
      configFn: () => ({ cobranza_email_habilitado: 1 }),
    });

    const r1 = await svc.procesarRecordatoriosCobranza({ hoy });
    assert.equal(r1.procesados, 2);
    assert.equal(r1.enviados, 2, 'SMS + email solo para el cliente sin promesa');
    assert.equal(mails.length, 1);
    assert.equal(mails[0].destinatario_email, 'moroso@cliente.com');
    assert.match(mails[0].asunto, /Recordatorio de deuda vencida/);

    const smsRepo = new BaseRepository({ model: MODELS.sms_envios });
    const smsRows = smsRepo.query().where('evento', 'cobranza').all();
    assert.equal(smsRows.length, 1);
    assert.equal(smsRows[0].telefono, '+5491155551234');

    const gestiones = svc.listarGestiones({});
    assert.equal(gestiones.length, 2);
    assert.ok(gestiones.every((g) => Number(g.contacto_id) === Number(cliId)));

    // Segunda corrida el mismo día: sin duplicar (mismo escalón).
    const r2 = await svc.procesarRecordatoriosCobranza({ hoy });
    assert.equal(r2.enviados, 0);
    assert.equal(mails.length, 1);
    assert.equal(smsRepo.query().where('evento', 'cobranza').all().length, 1);
    assert.equal(svc.listarGestiones({}).length, 2);
  });
});
