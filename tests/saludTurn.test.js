import test from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';

import { ConversacionesService } from '../src/modules/mensajes/services/conversacionesService.js';
import { evaluarUmbralesOperativos } from '../src/modules/base/services/backupRestoreService.js';

/**
 * Salud del TURN (§39): sonda STUN contra los servidores configurados,
 * cache para el estado operativo y alerta al caer. Sin TURN configurado
 * no alerta (solo STUN público).
 */

test('Salud TURN §39: responde, cae con alerta y sin configurar no alerta', async () => {
  const envPrevio = process.env.TURN_URLS;
  const server = createSocket('udp4');
  await new Promise((resolve) => server.bind(0, '127.0.0.1', resolve));
  const puerto = server.address().port;
  server.on('message', (msg, rinfo) => {
    const resp = Buffer.alloc(20);
    resp.writeUInt16BE(0x0101, 0);
    resp.writeUInt16BE(0, 2);
    resp.writeUInt32BE(0x2112a442, 4);
    msg.copy(resp, 8, 8, 20);
    server.send(resp, rinfo.port, rinfo.address);
  });

  try {
    process.env.TURN_URLS = `turn:127.0.0.1:${puerto}?transport=udp`;
    const svc = new ConversacionesService();
    const ok = await svc.procesarSaludTurn({ timeoutMs: 800, minIntervaloMs: 0 });
    assert.equal(ok.configurado, true);
    assert.equal(ok.ok, true);
    assert.equal(svc.saludTurnCache().ok, true);

    // Con el servidor apagado, el sondeo falla y la alerta salta en el estado operativo.
    await new Promise((resolve) => server.close(resolve));
    const svcCaido = new ConversacionesService();
    const caido = await svcCaido.procesarSaludTurn({ timeoutMs: 300, minIntervaloMs: 0 });
    assert.equal(caido.ok, false);
    const alertas = evaluarUmbralesOperativos({
      turnConfigurado: svcCaido.saludTurnCache().configurado,
      turnOk: svcCaido.saludTurnCache().ok,
      turnDetalle: svcCaido.saludTurnCache().detalle,
    }, {});
    assert.ok(alertas.some((a) => a.codigo === 'turn_caido'));

    // Sin TURN configurado: sin alerta.
    delete process.env.TURN_URLS;
    const svcSinTurn = new ConversacionesService();
    const sinTurn = await svcSinTurn.procesarSaludTurn({ timeoutMs: 300, minIntervaloMs: 0 });
    assert.equal(sinTurn.configurado, false);
    const alertasSinTurn = evaluarUmbralesOperativos({
      turnConfigurado: svcSinTurn.saludTurnCache().configurado,
      turnOk: svcSinTurn.saludTurnCache().ok,
    }, {});
    assert.ok(!alertasSinTurn.some((a) => a.codigo === 'turn_caido'));
  } finally {
    try { server.close(); } catch { /* ya cerrado */ }
    if (envPrevio === undefined) delete process.env.TURN_URLS;
    else process.env.TURN_URLS = envPrevio;
  }
});
