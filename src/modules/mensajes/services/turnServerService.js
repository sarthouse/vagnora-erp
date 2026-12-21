import { spawn } from 'node:child_process';
import { createLogger } from '../../../core/logger.js';

const log = createLogger('TURN');

export class TurnServerService {
  constructor({ spawnFn = spawn } = {}) {
    this.spawnFn = spawnFn;
    this.proceso = null;
  }

  stop() {
    if (this.proceso && !this.proceso.killed) {
      try { this.proceso.kill('SIGTERM'); } catch { /* ya terminado */ }
    }
    this.proceso = null;
  }

  start() {
    if (String(process.env.TURN_ENABLED || '').trim().toLowerCase() === 'off') {
      log.info('Servidor TURN desactivado por entorno (TURN_ENABLED=off).');
      return null;
    }
    const binario = String(process.env.TURN_BINARY || 'turnserver').trim() || 'turnserver';
    const puerto = Number(process.env.TURN_PORT || 3478) || 3478;
    const minPuerto = Number(process.env.TURN_MIN_PORT || 49152) || 49152;
    const maxPuerto = Number(process.env.TURN_MAX_PORT || 65535) || 65535;
    const args = [
      '-n', '--no-cli',
      `--listening-port=${puerto}`,
      `--min-port=${minPuerto}`, `--max-port=${maxPuerto}`,
      '--no-multicast-peers', '--no-loopback-peers',
    ];
    const ipExterna = String(process.env.TURN_EXTERNAL_IP || '').trim();
    if (ipExterna) args.push(`--external-ip=${ipExterna}`);
    const usuario = String(process.env.TURN_USERNAME || '').trim();
    const credencial = String(process.env.TURN_CREDENTIAL || '').trim();
    if (usuario && credencial) args.push(`--user=${usuario}:${credencial}`);
    else log.warn('TURN sin credencial configurada (TURN_USERNAME/TURN_CREDENTIAL vacias): las asignaciones relay no van a autenticar.');

    try {
      this.proceso = this.spawnFn(binario, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      log.warn(`No se pudo lanzar el servidor TURN (${binario}): ${err.message}. Se sigue solo con STUN.`);
      this.proceso = null;
      return null;
    }
    this.proceso.stdout?.on('data', (chunk) => log.debug(String(chunk).trim().slice(0, 300)));
    this.proceso.stderr?.on('data', (chunk) => log.debug(String(chunk).trim().slice(0, 300)));
    this.proceso.on('error', (err) => {
      log.warn(`No se pudo lanzar el servidor TURN (${binario}): ${err.message}. Se sigue solo con STUN.`);
      this.proceso = null;
    });
    this.proceso.on('exit', (code) => {
      if (code && code !== 0) log.warn(`El servidor TURN termino con codigo ${code}. Se sigue solo con STUN.`);
      this.proceso = null;
    });
    log.info(`Servidor TURN iniciado (${binario}, puerto ${puerto}).`);
    return this.proceso;
  }
}

export const defaultTurnServerService = new TurnServerService();
export const startTurnServer = () => defaultTurnServerService.start();
export const stopTurnServer = () => defaultTurnServerService.stop();
