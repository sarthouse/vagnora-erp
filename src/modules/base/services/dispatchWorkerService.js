import { runWithDatabase } from '../../../db.js';
import { listDatabases } from './dbManagerService.js';
import { createLogger } from '../../../core/logger.js';
import { defaultMailService } from './mailService.js';
import { defaultCrmComunicacionesService } from '../../crm/services/crmComunicacionesService.js';

const log = createLogger('despacho');

/**
 * Worker de despacho compartido (§4.1): un solo loop en segundo plano que
 * procesa las colas salientes pendientes en cada base, siguiendo el mismo
 * patron de ciclo de vida que el worker de `export_jobs` (start/stop,
 * corrida inicial diferida, guard contra solapamientos, intervalo por env).
 * Cada cola corre en su propio try/catch: un fallo en una no bloquea las
 * demas. Nuevas colas (p. ej. `notificaciones_salientes` de Slack, §16) se
 * suman con `registrarCola(id, procesar)` sin tocar el loop.
 */
export class DispatchWorkerService {
  constructor({
    mailService = defaultMailService,
    comunicacionesService = defaultCrmComunicacionesService,
    handlers = null,
    listDatabasesFn = listDatabases,
  } = {}) {
    this.mailService = mailService;
    this.comunicacionesService = comunicacionesService;
    this.listDatabasesFn = listDatabasesFn;
    this.timer = null;
    this.enCurso = false;
    this.intervaloMs = null;
    this.status = {
      corriendo: false,
      ultimaCorridaAt: null,
      duracionMs: null,
      colas: {},
    };
    this.handlers = [];
    if (Array.isArray(handlers) && handlers.length) {
      for (const h of handlers) this.registrarCola(h.id, h.procesar);
    } else {
      this.registrarCola('mail', async () => {
        const r = await this.mailService.procesarReintentosMail({ limit: 20 });
        return { procesados: r.procesados || 0, fallidos: r.fallidosDefinitivos || 0 };
      });
      this.registrarCola('crm_outbox', async () => {
        const r = await this.comunicacionesService.despacharPendientes({ limit: 20 });
        return {
          procesados: r.procesados || 0,
          fallidos: (r.resultados || []).filter((x) => x.estado === 'Failed').length,
        };
      });
    }
  }

  registrarCola(id, procesar) {
    if (!id || typeof procesar !== 'function') throw new Error('registrarCola requiere id y una funcion procesar.');
    this.handlers = this.handlers.filter((h) => h.id !== id);
    this.handlers.push({ id, procesar });
    if (!this.status.colas[id]) {
      this.status.colas[id] = { ultimaCorridaAt: null, procesados: 0, fallidos: 0, acumuladoProcesados: 0, ultimoError: '' };
    }
    return this;
  }

  getStatus() {
    return {
      corriendo: this.enCurso,
      ultimaCorridaAt: this.status.ultimaCorridaAt,
      duracionMs: this.status.duracionMs,
      intervaloMs: this.intervaloMs,
      colas: Object.fromEntries(Object.entries(this.status.colas).map(([id, c]) => [id, { ...c }])),
    };
  }

  async runOnce() {
    if (this.enCurso) return this.getStatus();
    this.enCurso = true;
    this.status.corriendo = true;
    const inicio = Date.now();
    try {
      for (const dbName of this.listDatabasesFn()) {
        await runWithDatabase(dbName, async () => {
          for (const cola of this.handlers) {
            const snap = this.status.colas[cola.id];
            try {
              const r = await cola.procesar();
              snap.procesados = Number(r?.procesados || 0);
              snap.fallidos = Number(r?.fallidos || 0);
              snap.acumuladoProcesados = Number(snap.acumuladoProcesados || 0) + snap.procesados;
              snap.ultimoError = '';
            } catch (err) {
              snap.procesados = 0;
              snap.fallidos = (snap.fallidos || 0) + 1;
              snap.ultimoError = String(err?.message || err).slice(0, 500);
              log.warn(`Fallo la cola "${cola.id}" del worker de despacho`, { error: snap.ultimoError });
            }
            snap.ultimaCorridaAt = new Date().toISOString();
          }
        });
      }
    } catch (err) {
      log.warn('Error en el worker de despacho', { error: err?.message || err });
    } finally {
      this.status.ultimaCorridaAt = new Date().toISOString();
      this.status.duracionMs = Date.now() - inicio;
      this.enCurso = false;
      this.status.corriendo = false;
    }
    return this.getStatus();
  }

  start(intervaloMs = null) {
    if (this.timer) return this.timer;
    if (process.env.DISPATCH_WORKER === 'off') return null;
    const intervalo = Number(intervaloMs || process.env.DISPATCH_INTERVAL_MS) || 60000;
    this.intervaloMs = intervalo;
    this.timer = setInterval(() => { this.runOnce().catch(() => {}); }, intervalo);
    this.timer.unref?.();
    setImmediate(() => { this.runOnce().catch(() => {}); });
    return this.timer;
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const defaultDispatchWorkerService = new DispatchWorkerService();

export const startDispatchWorker = (...args) => defaultDispatchWorkerService.start(...args);
export const stopDispatchWorker = (...args) => defaultDispatchWorkerService.stop(...args);
export const runDispatchOnce = (...args) => defaultDispatchWorkerService.runOnce(...args);
export const getDispatchStatus = (...args) => defaultDispatchWorkerService.getStatus(...args);
