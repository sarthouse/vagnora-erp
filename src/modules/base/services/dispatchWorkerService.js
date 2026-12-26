import { runWithDatabase } from '../../../db.js';
import { listDatabases } from './dbManagerService.js';
import { createLogger } from '../../../core/logger.js';
import { defaultMailService } from './mailService.js';
import { defaultCrmComunicacionesService } from '../../crm/services/crmComunicacionesService.js';
import { fetchTelegramUpdates } from '../../crm/services/crmChannelAdapters.js';
import { defaultCrmConversacionesService } from '../../crm/services/crmConversacionesService.js';
import { decryptSecret } from '../../../core/cryptoVault.js';
import { defaultSlackNotificacionesService } from './slackNotificacionesService.js';
import { defaultWebhookService } from './webhookService.js';
import { runWithEmpresa } from '../../../core/empresaContext.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { lazyLoader } from '../../../core/lazyLoader.js';

const cargarMeli = lazyLoader(() => import('../../mercadolibre/services/meliService.js'));
const cargarWoo = lazyLoader(() => import('../../woocommerce/services/wooService.js'));
const cargarSuscripciones = lazyLoader(() => import('../../ventas/services/suscripcionService.js'));
const cargarBackupsDrive = lazyLoader(() => import('./driveBackupService.js'));
const cargarStockProyeccion = lazyLoader(() => import('../../inventario/services/stockProyeccionHelper.js'));
import { MODELS } from '../../../db/models.js';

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
    conversacionesService = defaultCrmConversacionesService,
    canalRepo = new BaseRepository({ model: MODELS.crm_canales_config }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    telegramFetchUpdates = fetchTelegramUpdates,
    slackNotificacionesService = defaultSlackNotificacionesService,
    meliConfigRepo = new BaseRepository({ model: MODELS.meli_config }),
    meliOrdenRepo = new BaseRepository({ model: MODELS.meli_ordenes }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    fetchMeliQuestionsFn = null,
    webhookService = defaultWebhookService,
    wooPollingCycleFn = null,
    meliPollingCycleFn = null,
    suscripcionesProcesarFn = null,
    empresaRepo = new BaseRepository({ model: MODELS.empresas }),
    handlers = null,
    listDatabasesFn = listDatabases,
  } = {}) {
    this.mailService = mailService;
    this.comunicacionesService = comunicacionesService;
    this.conversacionesService = conversacionesService;
    this.canalRepo = canalRepo;
    this.contactoRepo = contactoRepo;
    this.telegramFetchUpdates = telegramFetchUpdates;
    this.slackNotificacionesService = slackNotificacionesService;
    this.meliConfigRepo = meliConfigRepo;
    this.meliOrdenRepo = meliOrdenRepo;
    this.ventaRepo = ventaRepo;
    this.fetchMeliQuestionsFn = fetchMeliQuestionsFn;
    this.webhookService = webhookService;
    this.wooPollingCycleFn = wooPollingCycleFn;
    this.meliPollingCycleFn = meliPollingCycleFn;
    this.suscripcionesProcesarFn = suscripcionesProcesarFn;
    this.empresaRepo = empresaRepo;
    this._ultimaCorridaCadencia = new Map();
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
      this.registrarCola('telegram_polling', () => this._procesarTelegramPolling());
      this.registrarCola('meli_preguntas', () => this._procesarMeliPreguntas());
      this.registrarCola('webhooks_reintentos', async () => {
        const n = await this.webhookService.procesarPendientes(20);
        return { procesados: Number(n) || 0, fallidos: 0 };
      });
      this.registrarCola('woo_polling', () => this._procesarPollingPorEmpresas('woo_polling', async () => {
        const fn = await this._wooPollingCycleFn();
        return fn({ force: false });
      }));
      this.registrarCola('meli_polling', () => this._procesarPollingPorEmpresas('meli_polling', async () => {
        const fn = await this._meliPollingCycleFn();
        return fn({ force: false });
      }));
      this.registrarCola('suscripciones_billing', () => this._procesarPollingPorEmpresas('suscripciones_billing', async () => {
        const fn = await this._suscripcionesProcesarFn();
        const r = await fn();
        return { count: r.procesadas || 0, errors: r.fallidas || 0 };
      }));
      this.registrarCola('stock_snapshot', async () => {
        // Foto diaria de disponibilidad para la velocidad des-censurada:
        // idempotente por día (sin foto hoy captura; con foto sale al toque).
        const mod = await cargarStockProyeccion();
        const n = mod.capturarFotoDisponibilidadHoy();
        return { procesados: Number(n) || 0, fallidos: 0 };
      });
      this.registrarCola('backups', () => this._procesarPollingPorEmpresas('backups', async () => {
        const mod = await cargarBackupsDrive();
        const r = await mod.defaultDriveBackupService.procesarBackupsProgramados();
        // Mantenimiento (§15): purga de logs y de accesos viejos, best-effort.
        try {
          const { purgarLogsAntiguos } = await import('../../../core/logger.js');
          purgarLogsAntiguos();
        } catch { /* noop */ }
        try {
          const authMod = await import('./authService.js');
          authMod.purgarAccesosAntiguos();
        } catch { /* noop */ }
        return { count: r.procesados || 0, errors: 0 };
      }));
      this.registrarCola('eop_timelocks', () => this._procesarPollingPorEmpresas('eop_timelocks', async () => {
        const eopMod = await import('../../eop/services/eopService.js');
        if (!eopMod.defaultEopService.moduloHabilitado()) return { procesados: 0 };
        const r = eopMod.defaultEopService.procesarTimelocks();
        return { procesados: r.procesados || 0, fallidos: 0 };
      }));
      this.registrarCola('asientos_recurrentes', () => this._procesarPollingPorEmpresas('asientos_recurrentes', async () => {
        const mod = await import('../../contabilidad/services/asientoService.js');
        const r = mod.defaultAsientoService.generarAsientosRecurrentes();
        return { procesados: (r.generados || []).length, fallidos: (r.errores || []).length };
      }));
      this.registrarCola('turn_salud', () => this._procesarPollingPorEmpresas('turn_salud', async () => {
        const mod = await import('../../mensajes/services/conversacionesService.js');
        const r = await mod.defaultConversacionesService.procesarSaludTurn();
        return { procesados: r.procesados || 0, fallidos: r.configurado && r.ok === false ? 1 : 0 };
      }));
      this.registrarCola('cobranza_recordatorios', () => this._procesarPollingPorEmpresas('cobranza_recordatorios', async () => {
        const mod = await import('../../tesoreria/services/cobranzaService.js');
        const r = await mod.defaultCobranzaService.procesarRecordatoriosCobranza();
        return { procesados: r.procesados || 0, fallidos: r.fallidos || 0 };
      }));
      this.registrarCola('adjuntos_texto', async () => {
        const mod = await import('../../proyectos/services/archivoService.js');
        const r = mod.defaultArchivoGestionService.procesarTextosAdjuntos({ limite: 25 });
        return { procesados: r.procesados || 0, fallidos: r.errores || 0 };
      });
      this.registrarCola('contratos_vencimientos', () => this._procesarPollingPorEmpresas('contratos_vencimientos', async () => {
        const mod = await import('../../proyectos/services/contratoService.js');
        const alertas = mod.defaultContratoService.detectarAlertasVencimiento(null);
        return { procesados: alertas.length, fallidos: 0 };
      }));
      this.registrarCola('restore_drills', () => this._procesarPollingPorEmpresas('restore_drills', async () => {
        const mod = await import('./backupRestoreService.js');
        const r = await mod.defaultBackupRestoreService.procesarRestoreDrills();
        return { procesados: r.procesados || 0, fallidos: r.fallidos || 0 };
      }));
      this.registrarCola('envios_programados', () => this._procesarPollingPorEmpresas('envios_programados', async () => {
        const mod = await import('./enviosProgramadosService.js');
        const r = await mod.defaultEnviosProgramadosService.procesarEnviosProgramados();
        return { procesados: r.procesados || 0, fallidos: r.fallidos || 0 };
      }));
      this.registrarCola('amortizacion_mensual', () => this._procesarPollingPorEmpresas('amortizacion_mensual', async () => {
        const mod = await import('../../contabilidad/services/activoFijoService.js');
        const r = mod.defaultActivoFijoService.procesarAmortizacionAutomatica();
        return { procesados: r.amortizados || 0, fallidos: 0 };
      }));
      this.registrarCola('sms_salientes', () => this._procesarPollingPorEmpresas('sms_salientes', async () => {
        const mod = await import('./proveedoresTransaccionalesService.js');
        const r = await mod.defaultProveedoresTransaccionalesService.procesarSmsPendientes({ limite: 20 });
        return { procesados: r.procesados || 0, fallidos: r.fallidos || 0 };
      }));
      this.registrarCola('mensajes_recordatorios', () => this._procesarPollingPorEmpresas('mensajes_recordatorios', async () => {
        const mod = await import('../../mensajes/services/conversacionesService.js');
        const r = mod.defaultConversacionesService.procesarRecordatoriosVencidos();
        return { procesados: r.procesados || 0, fallidos: 0 };
      }));
      this.registrarCola('mensajes_programados', () => this._procesarPollingPorEmpresas('mensajes_programados', async () => {
        const mod = await import('../../mensajes/services/conversacionesService.js');
        const r = mod.defaultConversacionesService.procesarProgramados();
        return { procesados: r.procesados || 0, fallidos: r.fallidos || 0 };
      }));
      this.registrarCola('notificaciones_salientes', async () => {
        const r = await this.slackNotificacionesService.procesarPendientes({ limit: 20 });
        return { procesados: r.procesados || 0, fallidos: r.fallidos || 0 };
      });
    }
  }

  _resolverContactoTelegram(chatId) {
    const conv = this.conversacionesService.conversacionRepo.query()
      .where('canal', 'telegram')
      .where('identificador_externo', String(chatId))
      .get();
    if (conv?.contacto_id) return conv.contacto_id;
    const candidatos = this.contactoRepo.query()
      .where('custom_fields_json', 'like', `%${String(chatId)}%`)
      .all();
    for (const c of candidatos) {
      let cf = {};
      try { cf = typeof c.custom_fields_json === 'string' ? JSON.parse(c.custom_fields_json || '{}') : (c.custom_fields_json || {}); } catch { cf = {}; }
      const vinculado = cf?.telegram_chat_id ?? cf?.telegramChatId ?? cf?.chat_id ?? cf?.telegram_id;
      if (vinculado !== undefined && vinculado !== null && String(vinculado) === String(chatId)) return c.id;
    }
    return null;
  }

  async _procesarTelegramPolling() {
    const config = this.canalRepo.query().where('canal', 'telegram').get();
    if (!config || Number(config.activo) !== 1) return { procesados: 0, fallidos: 0 };
    let token = '';
    try { token = config.api_key_enc ? decryptSecret(config.api_key_enc) : ''; } catch { token = ''; }
    if (!token) return { procesados: 0, fallidos: 0 };

    let cfgJson = {};
    try { cfgJson = JSON.parse(config.config_json || '{}') || {}; } catch { cfgJson = {}; }
    const lastUpdateId = Math.max(0, Number(cfgJson.telegram_last_update_id) || 0);

    const updates = await this.telegramFetchUpdates(
      { ...config, api_key_enc: token },
      { offset: lastUpdateId > 0 ? lastUpdateId + 1 : undefined, timeout: 0, limit: 50 },
    );

    let procesados = 0;
    let maxUpdateId = lastUpdateId;
    const ordenados = [...updates].sort((a, b) => Number(a.update_id || 0) - Number(b.update_id || 0));
    for (const upd of ordenados) {
      const updId = Number(upd?.update_id || 0);
      if (updId > maxUpdateId) maxUpdateId = updId;
      const msg = upd?.message;
      if (!msg) continue;
      const chatId = String(msg.chat?.id ?? '').trim();
      const cuerpo = String(msg.text || msg.caption || '').trim();
      if (!chatId || !cuerpo) continue;

      const contactoId = this._resolverContactoTelegram(chatId);
      if (!contactoId) {
        log.warn('Mensaje de Telegram sin contacto vinculado; se omite sin crear contacto', { chatId });
        procesados += 1;
        continue;
      }
      const convPrevia = this.conversacionesService.conversacionRepo.query()
        .where('canal', 'telegram')
        .where('identificador_externo', chatId)
        .get();
      this.conversacionesService.registrarMensaje({
        contacto_id: contactoId,
        oportunidad_id: convPrevia?.oportunidad_id || null,
        canal: 'telegram',
        direccion: 'entrante',
        asunto: '',
        cuerpo,
        payload: {
          from: {
            username: msg.from?.username || '',
            first_name: msg.from?.first_name || '',
            last_name: msg.from?.last_name || '',
          },
          chat: { id: msg.chat?.id ?? null, type: msg.chat?.type || '' },
        },
        estado_envio: 'recibido',
        external_message_id: msg.message_id !== undefined && msg.message_id !== null ? String(msg.message_id) : '',
        identificador_externo: chatId,
        sent_at: msg.date ? new Date(Number(msg.date) * 1000).toISOString() : undefined,
      }, null);
      procesados += 1;
    }

    if (maxUpdateId > lastUpdateId) {
      this.canalRepo.update(config.id, {
        config_json: JSON.stringify({ ...cfgJson, telegram_last_update_id: maxUpdateId }),
      });
    }
    return { procesados, fallidos: 0 };
  }

  _resolverContactoMeli(buyerId) {
    const identificador = String(buyerId || '').trim();
    if (!identificador) return null;
    const conv = this.conversacionesService.conversacionRepo.query()
      .where('canal', 'mercadolibre')
      .where('identificador_externo', identificador)
      .get();
    if (conv?.contacto_id) return { contactoId: conv.contacto_id, conversacion: conv };
    const buyerNum = Number(identificador);
    if (Number.isFinite(buyerNum) && buyerNum > 0) {
      const porBuyerId = this.contactoRepo.query().where('meli_buyer_id', buyerNum).get();
      if (porBuyerId) return { contactoId: porBuyerId.id, conversacion: null };
      const orden = this.meliOrdenRepo.query().where('buyer_id', buyerNum).where('venta_id', 'IS NOT', null).orderBy('id', 'DESC').get();
      if (orden?.venta_id) {
        const venta = this.ventaRepo.findById(Number(orden.venta_id));
        if (venta?.contacto_id) return { contactoId: venta.contacto_id, conversacion: null };
      }
    }
    return null;
  }

  async _fetchMeliQuestionsFn() {
    if (this.fetchMeliQuestionsFn) return this.fetchMeliQuestionsFn;
    const mod = await cargarMeli();
    this.fetchMeliQuestionsFn = mod.fetchMeliQuestions;
    return this.fetchMeliQuestionsFn;
  }

  async _procesarMeliPreguntas() {
    const configs = this.meliConfigRepo.query().where('activo', 1).all()
      .filter((c) => c.access_token && c.seller_id);
    if (!configs.length) return { procesados: 0, fallidos: 0 };

    let procesados = 0;
    for (const cfg of configs) {
      const fetchQuestions = await this._fetchMeliQuestionsFn();
      const preguntas = await fetchQuestions(cfg, { status: 'UNANSWERED', limit: 50 });
      for (const q of preguntas || []) {
        const identificador = String(q?.from?.id || '').trim();
        const externalId = String(q?.id || '').trim();
        const cuerpo = String(q?.text || '').trim();
        if (!identificador || !externalId || !cuerpo) continue;
        procesados += 1;

        const resuelto = this._resolverContactoMeli(identificador);
        if (!resuelto) {
          log.warn('Pregunta de Mercado Libre sin contacto vinculado; se omite sin crear contacto', {
            preguntaUltimos4: externalId.slice(-4),
          });
          continue;
        }
        this.conversacionesService.registrarMensaje({
          contacto_id: resuelto.contactoId,
          oportunidad_id: resuelto.conversacion?.oportunidad_id || null,
          canal: 'mercadolibre',
          direccion: 'entrante',
          asunto: '',
          cuerpo,
          payload: {
            item_id: q.item_id ?? null,
            status: q.status || 'UNANSWERED',
            buyer_id: q.from?.id ?? null,
            tienda_id: cfg.id ?? null,
          },
          estado_envio: 'recibido',
          external_message_id: externalId,
          identificador_externo: identificador,
          sent_at: q.date_created || undefined,
        }, null);
      }
    }
    return { procesados, fallidos: 0 };
  }

  async _meliPollingCycleFn() {
    if (this.meliPollingCycleFn) return this.meliPollingCycleFn;
    const mod = await cargarMeli();
    this.meliPollingCycleFn = mod.runMeliPollingCycleForCurrentDb;
    return this.meliPollingCycleFn;
  }

  async _wooPollingCycleFn() {
    if (this.wooPollingCycleFn) return this.wooPollingCycleFn;
    const mod = await cargarWoo();
    this.wooPollingCycleFn = mod.runWooPollingCycleForCurrentDb;
    return this.wooPollingCycleFn;
  }

  async _suscripcionesProcesarFn() {
    if (this.suscripcionesProcesarFn) return this.suscripcionesProcesarFn;
    const mod = await cargarSuscripciones();
    this.suscripcionesProcesarFn = () => mod.defaultSuscripcionService.procesarSuscripcionesPendientes();
    return this.suscripcionesProcesarFn;
  }

  async _procesarPollingPorEmpresas(queueId, ejecutarCiclo) {
    const ahora = Date.now();
    const previa = this._ultimaCorridaCadencia.get(queueId) || 0;
    if (previa && ahora - previa < 60000) {
      return { procesados: 0, fallidos: 0 };
    }
    this._ultimaCorridaCadencia.set(queueId, ahora);

    let empresas = [];
    try { empresas = this.empresaRepo.query().where('activa', 1).all(); } catch { empresas = []; }
    const targets = empresas.length > 0 ? empresas : [{ id: 1 }];
    let procesados = 0;
    let fallidos = 0;
    let primerError = null;
    for (const emp of targets) {
      try {
        const res = await runWithEmpresa(emp.id, ejecutarCiclo);
        procesados += Number(res?.count || 0);
        fallidos += Number(res?.errors || 0);
      } catch (err) {
        fallidos += 1;
        if (!primerError) primerError = err;
        log.warn(`Fallo el polling "${queueId}" en empresa`, { empresa_id: emp.id, error: String(err?.message || err).slice(0, 200) });
      }
    }
    if (primerError && procesados === 0) throw primerError;
    return { procesados, fallidos };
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
    const ahora = Date.now();
    const colas = Object.fromEntries(Object.entries(this.status.colas).map(([id, c]) => {
      const ultimaMs = c.ultimaCorridaAt ? new Date(c.ultimaCorridaAt).getTime() : 0;
      const atrasoSeg = ultimaMs > 0 ? Math.max(0, Math.round((ahora - ultimaMs) / 1000)) : null;
      return [id, { ...c, atrasoSeg }];
    }));
    const atrasos = Object.values(colas).map((c) => c.atrasoSeg).filter((n) => n !== null);
    return {
      corriendo: this.enCurso,
      ultimaCorridaAt: this.status.ultimaCorridaAt,
      duracionMs: this.status.duracionMs,
      intervaloMs: this.intervaloMs,
      atrasoMaxSeg: atrasos.length ? Math.max(...atrasos) : null,
      colas,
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
