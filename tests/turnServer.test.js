import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { TurnServerService } from '../src/modules/mensajes/services/turnServerService.js';

function procesoFalso() {
  const p = new EventEmitter();
  p.stdout = new EventEmitter();
  p.stderr = new EventEmitter();
  p.killed = false;
  p.kill = () => { p.killed = true; };
  return p;
}

test('TURN propio: spawn emite evento de arranque y stop lo termina', () => {
  const previo = process.env.TURN_ENABLED;
  delete process.env.TURN_ENABLED;
  try {
    let proceso;
    const svc = new TurnServerService({ spawnFn: () => { proceso = procesoFalso(); return proceso; } });
    const devuelto = svc.start();
    assert.equal(devuelto, proceso);
    proceso.emit('spawn');
    svc.stop();
    assert.equal(proceso.killed, true);
    assert.equal(svc.proceso, null);
  } finally {
    if (previo === undefined) delete process.env.TURN_ENABLED; else process.env.TURN_ENABLED = previo;
  }
});

test('TURN propio: binario ausente (ENOENT) no deja proceso colgado', () => {
  const previo = process.env.TURN_ENABLED;
  delete process.env.TURN_ENABLED;
  try {
    let proceso;
    const svc = new TurnServerService({ spawnFn: () => { proceso = procesoFalso(); return proceso; } });
    svc.start();
    const err = new Error('spawn turnserver ENOENT');
    err.code = 'ENOENT';
    proceso.emit('error', err);
    proceso.emit('exit', -2);
    assert.equal(svc.proceso, null);
  } finally {
    if (previo === undefined) delete process.env.TURN_ENABLED; else process.env.TURN_ENABLED = previo;
  }
});
