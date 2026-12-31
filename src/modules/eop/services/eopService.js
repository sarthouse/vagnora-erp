import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { domainBus } from '../../../core/eventBus.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { isModuleEnabledForCurrentDb } from '../../moduleConfigService.js';
import {
  ESTADOS_ETAPA,
  ESTADOS_HITO_ESCROW,
  ESTADOS_DECLARACION_TALLER,
  ESTADOS_PAGO,
  ESTADOS_DILIGENCIA,
  ESTADOS_DILIGENCIA_ITEM,
  TIPOS_DILIGENCIA_ITEM,
  ESTADOS_COMUNICACION_OFICIAL,
} from '../../../core/stateMachine.js';
import { lazyLoader } from '../../../core/lazyLoader.js';
import { defaultIndicesService } from '../../tesoreria/services/indicesService.js';

// Import perezoso: el servicio de sellos vive en MRP y MRP importa este
// servicio para las declaraciones del taller (ciclo eop <-> mrp).
const cargarSello = lazyLoader(() => import('../../mrp/services/selloService.js'));

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cut10 = (v) => String(v || '').slice(0, 10);
const cut19 = (v) => String(v || '').slice(0, 19);

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export function distanciaKm(lat1, lng1, lat2, lng2) {
  const radianes = (g) => (Number(g) * Math.PI) / 180;
  const dLat = radianes(lat2 - lat1);
  const dLng = radianes(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radianes(lat1)) * Math.cos(radianes(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

/** PG devuelve el TEXT con CURRENT_TIMESTAMP como "2026-12-31 00:52:17.123456+00":
 * sin ":" en la zona horaria Date.parse da NaN. Normalizar antes de parsear. */
export function parseFechaDb(v) {
  if (v instanceof Date) return v.getTime();
  const s = String(v || '').trim().replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  const ms = s ? new Date(s).getTime() : NaN;
  return ms;
}

function diasEntre(desdeIso, hastaIso) {
  const a = Date.parse(`${cut10(desdeIso)}T00:00:00Z`);
  const b = Date.parse(`${cut10(hastaIso)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

/**
 * Protocolo fiduciario de órdenes (módulo eop, apagado por defecto):
 * hitos de escrow por etapa de taller, timelocks de vencimiento/mora y
 * silencio positivo, más declaraciones de avance del taller. Sin módulo
 * activo no se crea ni se procesa nada de esto.
 */
export class EopService {
  constructor(deps = {}) {
    this.hitoRepo = deps.hitoRepo || new BaseRepository({ model: MODELS.op_hitos_escrow });
    this.declaracionRepo = deps.declaracionRepo || new BaseRepository({ model: MODELS.taller_declaraciones });
    this.ordenRepo = deps.ordenRepo || new BaseRepository({ model: MODELS.ordenes_produccion });
    this.etapaRepo = deps.etapaRepo || new BaseRepository({ model: MODELS.orden_etapas });
    this.bus = deps.bus || domainBus;
    this.diligenciaRepo = deps.diligenciaRepo || new BaseRepository({ model: MODELS.taller_diligencias });
    this.diligenciaItemRepo = deps.diligenciaItemRepo || new BaseRepository({ model: MODELS.taller_diligencia_items });
    this.comunicacionRepo = deps.comunicacionRepo || new BaseRepository({ model: MODELS.comunicaciones_oficiales });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.legalDocRepo = deps.legalDocRepo || new BaseRepository({ model: MODELS.legal_documentos });
    this.selloService = deps.selloService || null;
    this.indicesService = deps.indicesService || defaultIndicesService;
  }

  moduloHabilitado() {
    try { return isModuleEnabledForCurrentDb('eop'); } catch { return false; }
  }

  _cfgEop() {
    let cfg = {};
    try { cfg = getEmpresaConfig() || {}; } catch { cfg = {}; }
    return {
      silencioHoras: Math.max(0, Number(cfg.eop_silencio_horas ?? 48) || 0),
      moraDiariaPct: Math.max(0, Number(cfg.eop_mora_diaria_pct ?? 0) || 0),
    };
  }

  listHitos({ orden_id, taller_id, estado } = {}) {
    const qb = this.hitoRepo.query('h')
      .select('h.*', "COALESCE(o.codigo, '') as orden_codigo", "COALESCE(c.nombre, '') as taller_nombre", "COALESCE(oe.nombre, '') as etapa_nombre")
      .leftJoin('ordenes_produccion', 'o', 'o.id', 'h.orden_id')
      .leftJoin('contactos', 'c', 'c.id', 'h.taller_id')
      .leftJoin('orden_etapas', 'oe', 'oe.id', 'h.orden_etapa_id')
      .orderBy('h.id', 'DESC');
    if (orden_id) qb.where('h.orden_id', Number(orden_id));
    if (taller_id) qb.where('h.taller_id', Number(taller_id));
    if (estado) qb.where('h.estado', estado);
    return qb.all();
  }

  /** Genera (si faltan) los hitos desde las etapas con taller y tarifa de la orden. */
  generarHitosDesdeOrden(ordenId, b = {}, user = null) {
    const orden = this.ordenRepo.findById(Number(ordenId));
    if (!orden) throw badRequest('La orden indicada no existe.', 404);
    const etapas = this.etapaRepo.query().where('orden_id', orden.id).orderBy('orden_num', 'ASC').all()
      .filter((e) => e.taller_id && round2(e.tarifa_unidad) > 0);
    const serieIndexacion = (b.indexar === true || b.serie)
      ? this.indicesService._assertSerie(b.serie || 'ipim')
      : '';
    const snapshotIndice = serieIndexacion
      ? this.indicesService.cotizacionA(serieIndexacion, new Date().toISOString().slice(0, 10))
      : null;
    const creados = [];
    for (const etapa of etapas) {
      const existente = this.hitoRepo.query().where('orden_etapa_id', etapa.id).get();
      if (existente) continue;
      const deposito = b.depositar !== false;
      const montoNominal = round2(Number(etapa.tarifa_unidad) * Number(etapa.cantidad_objetivo || 0));
      const id = this.hitoRepo.create({
        orden_id: orden.id,
        orden_etapa_id: etapa.id,
        taller_id: Number(etapa.taller_id),
        monto: montoNominal,
        monto_uci: snapshotIndice ? round2(montoNominal / snapshotIndice.valor) : null,
        monto_liberado: null,
        indice_serie: snapshotIndice ? snapshotIndice.serie : '',
        indice_fecha_snapshot: snapshotIndice ? snapshotIndice.fecha : '',
        indice_valor_snapshot: snapshotIndice ? snapshotIndice.valor : null,
        mora_devengada: 0,
        estado: deposito ? ESTADOS_HITO_ESCROW.DEPOSITADO : ESTADOS_HITO_ESCROW.PENDIENTE,
        silencio_positivo: 0,
        fecha_vencimiento: cut10(etapa.fecha_fin_est) || cut10(orden.fecha_objetivo),
        depositado_en: deposito ? new Date().toISOString() : '',
        listo_en: '',
        liberado_en: '',
        pago_id: null,
        observaciones: String(b.observaciones || '').trim(),
      }, user);
      creados.push(this.hitoRepo.findById(id));
    }
    return creados;
  }

  depositarHito(hitoId, user = null) {
    const hito = this.hitoRepo.findById(Number(hitoId));
    if (!hito) return null;
    if (hito.estado !== ESTADOS_HITO_ESCROW.PENDIENTE) throw badRequest('Solo un hito pendiente puede depositarse.');
    this.hitoRepo.update(hito.id, {
      estado: ESTADOS_HITO_ESCROW.DEPOSITADO,
      depositado_en: new Date().toISOString(),
    }, user);
    return this.hitoRepo.findById(hito.id);
  }

  _montoLiberado(hito) {
    if (hito.monto_uci !== null && hito.monto_uci !== undefined && hito.indice_serie) {
      const vigente = this.indicesService.cotizacionA(hito.indice_serie, new Date().toISOString().slice(0, 10));
      return round2(Number(hito.monto_uci) * vigente.valor);
    }
    return round2(hito.monto);
  }

  async _generarPagoBorrador(hito, user = null, montoOverride = null) {
    const { defaultPagosService } = await import('../../tesoreria/services/pagosService.js');
    const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
    const cuenta = cuentaRepo.query().where('activa', 1).orderBy('id', 'ASC').get();
    if (!cuenta) throw badRequest('No hay una cuenta de tesorería activa para generar el pago.');
    return defaultPagosService.createPago({
      fecha: new Date().toISOString().slice(0, 10),
      contacto_id: hito.taller_id,
      estado: ESTADOS_PAGO.BORRADOR,
      categoria_gasto: 'Producción',
      concepto: `Hito escrow OP ${hito.orden_id} etapa ${hito.orden_etapa_id}`,
      observaciones: 'Generado desde el módulo e-OP al liberar el hito',
      lineas: [{ cuenta_id: cuenta.id, metodo: 'Transferencia', monto: round2(montoOverride ?? hito.monto) }],
    }, user);
  }

  async liberarHito(hitoId, b = {}, user = null) {
    const hito = this.hitoRepo.findById(Number(hitoId));
    if (!hito) return null;
    if (hito.estado === ESTADOS_HITO_ESCROW.LIBERADO) throw badRequest('El hito ya está liberado.');
    if (hito.estado === ESTADOS_HITO_ESCROW.CANCELADO) throw badRequest('El hito está cancelado.');
    let pagoId = b.pago_id ? Number(b.pago_id) : (hito.pago_id ? Number(hito.pago_id) : null);
    let pagoGenerado = null;
    const montoLiberado = this._montoLiberado(hito);
    if (!pagoId && b.generar_pago !== false && montoLiberado > 0) {
      try {
        pagoGenerado = await this._generarPagoBorrador(hito, user, montoLiberado);
        pagoId = pagoGenerado?.id || pagoGenerado || null;
      } catch { pagoGenerado = null; }
    }
    this.hitoRepo.update(hito.id, {
      estado: ESTADOS_HITO_ESCROW.LIBERADO,
      liberado_en: new Date().toISOString(),
      monto_liberado: montoLiberado,
      pago_id: pagoId,
    }, user);
    const actualizado = this.hitoRepo.findById(hito.id);
    try {
      this.bus.emit('eop.hito_liberado', {
        hitoId: actualizado.id,
        orden_id: actualizado.orden_id,
        orden_etapa_id: actualizado.orden_etapa_id,
        taller_id: actualizado.taller_id,
        monto: actualizado.monto,
        pago_id: pagoId,
        silencio_positivo: Number(actualizado.silencio_positivo) === 1,
        user,
      });
    } catch { /* el bus nunca rompe la liberación */ }
    return { ...actualizado, pago_generado: pagoGenerado };
  }

  /**
   * Timelocks (cola eop_timelocks del worker): etapa completada → hito
   * Listo; listo sin liberar vencido el silencio → Liberado (tácito);
   * vencimiento pasado → Vencido con mora devengada. Idempotente.
   */
  procesarTimelocks() {
    if (!this.moduloHabilitado()) return { procesados: 0, liberados: 0, vencidos: 0, listos: 0, comunicaciones_vencidas: 0 };
    const { silencioHoras, moraDiariaPct } = this._cfgEop();
    const ahora = new Date();
    const hoy = ahora.toISOString().slice(0, 10);
    const abiertos = this.hitoRepo.query()
      .whereIn('estado', [ESTADOS_HITO_ESCROW.DEPOSITADO, ESTADOS_HITO_ESCROW.LISTO])
      .all();
    let listos = 0;
    let liberados = 0;
    let vencidos = 0;
    for (const hito of abiertos) {
      let estado = hito.estado;
      let listoEn = hito.listo_en || '';
      const etapa = hito.orden_etapa_id ? this.etapaRepo.findById(Number(hito.orden_etapa_id)) : null;
      let recienListo = false;
      if (estado === ESTADOS_HITO_ESCROW.DEPOSITADO && etapa?.estado === ESTADOS_ETAPA.COMPLETADA) {
        listoEn = ahora.toISOString();
        this.hitoRepo.update(hito.id, { estado: ESTADOS_HITO_ESCROW.LISTO, listo_en: listoEn });
        estado = ESTADOS_HITO_ESCROW.LISTO;
        recienListo = true;
        listos += 1;
      }
      if (estado === ESTADOS_HITO_ESCROW.LISTO && listoEn) {
        const horasListo = (ahora.getTime() - new Date(listoEn).getTime()) / 3600000;
        if (silencioHoras > 0 && horasListo >= silencioHoras) {
          this.hitoRepo.update(hito.id, {
            estado: ESTADOS_HITO_ESCROW.LIBERADO,
            liberado_en: ahora.toISOString(),
            monto_liberado: this._montoLiberado(hito),
            silencio_positivo: 1,
          });
          liberados += 1;
          try {
            this.bus.emit('eop.hito_liberado', {
              hitoId: hito.id, orden_id: hito.orden_id, orden_etapa_id: hito.orden_etapa_id,
              taller_id: hito.taller_id, monto: hito.monto, pago_id: hito.pago_id || null,
              silencio_positivo: true, user: null,
            });
          } catch { /* noop */ }
          continue;
        }
      }
      const venc = cut10(hito.fecha_vencimiento);
      if (!recienListo && venc && venc < hoy && estado !== ESTADOS_HITO_ESCROW.LIBERADO) {
        const dias = diasEntre(venc, hoy);
        const mora = round2(Number(hito.monto || 0) * (moraDiariaPct / 100) * dias);
        this.hitoRepo.update(hito.id, { estado: ESTADOS_HITO_ESCROW.VENCIDO, mora_devengada: mora });
        vencidos += 1;
        try {
          this.bus.emit('eop.timelock_vencido', {
            hitoId: hito.id, orden_id: hito.orden_id, taller_id: hito.taller_id,
            monto: hito.monto, mora_devengada: mora, fecha_vencimiento: venc, user: null,
          });
        } catch { /* noop */ }
      }
    }
    let comunicacionesVencidas = 0;
    try {
      const sinAcuse = this.comunicacionRepo.query()
        .where('estado', ESTADOS_COMUNICACION_OFICIAL.ENVIADA)
        .all()
        .filter((c) => c.plazo_vencimiento_en && new Date(c.plazo_vencimiento_en).getTime() < ahora.getTime());
      for (const com of sinAcuse) {
        this.comunicacionRepo.update(com.id, { estado: ESTADOS_COMUNICACION_OFICIAL.VENCIDA });
        comunicacionesVencidas += 1;
        try {
          this.bus.emit('eop.comunicacion_vencida', {
            comunicacionId: com.id, contacto_id: com.contacto_id, asunto: com.asunto, user: null,
          });
        } catch { /* noop */ }
      }
    } catch { /* sin comunicaciones cargadas el timelock sigue */ }
    return { procesados: listos + liberados + vencidos + comunicacionesVencidas, listos, liberados, vencidos, comunicaciones_vencidas: comunicacionesVencidas };
  }

  // ── Declaraciones de avance del taller (portal) ──────────────────────────

  registrarDeclaracion({ contactoId, etapaId, b = {}, user = null } = {}) {
    if (!this.moduloHabilitado()) throw badRequest('El módulo e-OP no está activo.', 403);
    const etapa = this.etapaRepo.findById(Number(etapaId));
    if (!etapa) throw badRequest('La etapa indicada no existe.', 404);
    if (!contactoId || Number(etapa.taller_id || 0) !== Number(contactoId)) {
      throw badRequest('Esta etapa no pertenece a tu taller.', 403);
    }
    const cantidad = Number(b.cantidad ?? b.cantidad_producida ?? b.cantidad_presentada ?? 0);
    const lat = b.lat !== undefined && b.lat !== '' && Number.isFinite(Number(b.lat)) ? Number(b.lat) : null;
    const lng = b.lng !== undefined && b.lng !== '' && Number.isFinite(Number(b.lng)) ? Number(b.lng) : null;
    let alertaDistancia = '';
    if (lat !== null && lng !== null) {
      const previa = this.declaracionRepo.query()
        .where('contacto_id', Number(contactoId))
        .whereNotNull('lat')
        .whereNotNull('lng')
        .orderBy('id', 'DESC')
        .get();
      if (previa) {
        const km = distanciaKm(previa.lat, previa.lng, lat, lng);
        const previaMs = parseFechaDb(previa.created_at);
        const minutos = Number.isNaN(previaMs) ? null : Math.max(0, Math.round((Date.now() - previaMs) / 60000));
        if (km > 50 && minutos !== null && minutos <= 60) {
          alertaDistancia = `Posible inconsistencia: ${km} km en ${Math.max(1, minutos)} min desde la declaración anterior`;
        }
      }
    }
    const id = this.declaracionRepo.create({
      orden_id: Number(etapa.orden_id),
      orden_etapa_id: Number(etapa.id),
      contacto_id: Number(contactoId),
      cantidad: round2(cantidad),
      lat,
      lng,
      usuario_id: user?.id ? Number(user.id) : null,
      estado: ESTADOS_DECLARACION_TALLER.PENDIENTE,
      notas: String(b.notas || '').trim().slice(0, 500),
      alerta_distancia: alertaDistancia,
    }, user);
    return this.declaracionRepo.findById(id);
  }

  confirmarDeclaracionesEtapa(etapaId, user = null) {
    if (!this.moduloHabilitado()) return 0;
    const pendientes = this.declaracionRepo.query()
      .where('orden_etapa_id', Number(etapaId))
      .where('estado', ESTADOS_DECLARACION_TALLER.PENDIENTE)
      .orderBy('id', 'DESC')
      .all();
    if (!pendientes.length) return 0;
    this.declaracionRepo.update(pendientes[0].id, { estado: ESTADOS_DECLARACION_TALLER.CONFIRMADA }, user);
    return 1;
  }

  // ── Diligencia debida del taller (CDD) ───────────────────────────────────

  _itemsDefaultDiligencia() {
    return [
      { tipo: TIPOS_DILIGENCIA_ITEM.F931, descripcion: 'F.931 / LSD al día' },
      { tipo: TIPOS_DILIGENCIA_ITEM.ART, descripcion: 'ART y seguro de riesgos vigente' },
      { tipo: TIPOS_DILIGENCIA_ITEM.BANCARIZACION, descripcion: 'Bancarización: CBU/CVU del taller' },
      { tipo: TIPOS_DILIGENCIA_ITEM.CONSTANCIA_AFIP, descripcion: 'Constancia de inscripción AFIP' },
    ];
  }

  _calcularEstadoDiligencia(items) {
    const hoy = new Date().toISOString().slice(0, 10);
    if (items.some((it) => cut10(it.vencimiento) && cut10(it.vencimiento) < hoy)) return ESTADOS_DILIGENCIA.VENCIDO;
    if (items.length && items.every((it) => it.estado === ESTADOS_DILIGENCIA_ITEM.LISTO)) return ESTADOS_DILIGENCIA.VIGENTE;
    return ESTADOS_DILIGENCIA.INCOMPLETO;
  }

  asegurarDiligencia(contactoId, user = null) {
    const contacto = this.contactoRepo.findById(Number(contactoId));
    if (!contacto) throw badRequest('El contacto indicado no existe.', 404);
    let dil = this.diligenciaRepo.query().where('contacto_id', Number(contactoId)).get();
    if (!dil) {
      const id = this.diligenciaRepo.create({
        contacto_id: Number(contactoId),
        estado: ESTADOS_DILIGENCIA.INCOMPLETO,
        observaciones: '',
      }, user);
      dil = this.diligenciaRepo.findById(id);
    }
    const existentes = new Set(this.listDiligenciaItems(dil.id).map((it) => it.tipo));
    for (const def of this._itemsDefaultDiligencia()) {
      if (!existentes.has(def.tipo)) {
        this.diligenciaItemRepo.create({
          diligencia_id: dil.id,
          tipo: def.tipo,
          descripcion: def.descripcion,
          vencimiento: '',
          estado: ESTADOS_DILIGENCIA_ITEM.PENDIENTE,
          documento_ref: '',
        }, user);
      }
    }
    return this.getDiligencia(contactoId, user);
  }

  listDiligenciaItems(diligenciaId) {
    const titulos = new Map(this.legalDocRepo.query().select('id, titulo').all().map((d) => [Number(d.id), d.titulo]));
    return this.diligenciaItemRepo.query().where('diligencia_id', Number(diligenciaId)).orderBy('id', 'ASC').all()
      .map((it) => ({ ...it, legal_documento_titulo: it.legal_documento_id ? (titulos.get(Number(it.legal_documento_id)) || '') : '' }));
  }

  getDiligencia(contactoId, user = null) {
    const dil = this.diligenciaRepo.query().where('contacto_id', Number(contactoId)).get();
    if (!dil) return null;
    const items = this.listDiligenciaItems(dil.id);
    const estado = this._calcularEstadoDiligencia(items);
    if (estado !== dil.estado) this.diligenciaRepo.update(dil.id, { estado }, user);
    return { ...this.diligenciaRepo.findById(dil.id), items, estado_certificado: estado };
  }

  listDiligencias() {
    return this.diligenciaRepo.query('d')
      .select('d.*', "COALESCE(c.nombre, '') as contacto_nombre")
      .leftJoin('contactos', 'c', 'c.id', 'd.contacto_id')
      .orderBy('d.id', 'DESC')
      .all()
      .map((d) => {
        const items = this.listDiligenciaItems(d.id);
        return { ...d, items, estado_certificado: this._calcularEstadoDiligencia(items) };
      });
  }

  actualizarItemDiligencia(itemId, b = {}, user = null) {
    const item = this.diligenciaItemRepo.findById(Number(itemId));
    if (!item) return null;
    const patch = {};
    if (b.estado !== undefined) {
      patch.estado = b.estado === ESTADOS_DILIGENCIA_ITEM.LISTO
        ? ESTADOS_DILIGENCIA_ITEM.LISTO
        : ESTADOS_DILIGENCIA_ITEM.PENDIENTE;
    }
    if (b.vencimiento !== undefined) patch.vencimiento = cut10(b.vencimiento);
    if (b.documento_ref !== undefined) patch.documento_ref = String(b.documento_ref || '').trim();
    if (b.legal_documento_id !== undefined) {
      if (b.legal_documento_id === null || b.legal_documento_id === '') {
        patch.legal_documento_id = null;
      } else {
        if (!this.legalDocRepo.findById(Number(b.legal_documento_id))) {
          throw badRequest('El documento cifrado indicado no existe.', 404);
        }
        patch.legal_documento_id = Number(b.legal_documento_id);
      }
    }
    if (b.descripcion !== undefined) patch.descripcion = String(b.descripcion || '').trim();
    this.diligenciaItemRepo.update(item.id, patch, user);
    const dil = this.diligenciaRepo.findById(Number(item.diligencia_id));
    if (dil) this.getDiligencia(dil.contacto_id, user);
    return this.diligenciaItemRepo.findById(item.id);
  }

  // ── Comunicaciones oficiales con acuse ───────────────────────────────────

  async crearComunicacion({ contacto_id, asunto, cuerpo, plazo_horas = 48 } = {}, user = null) {
    const contactoId = Number(contacto_id || 0);
    if (!contactoId || !this.contactoRepo.findById(contactoId)) throw badRequest('El destinatario indicado no existe.', 404);
    const titulo = String(asunto || '').trim();
    if (!titulo) throw badRequest('El asunto de la comunicación es obligatorio.');
    const texto = String(cuerpo || '').trim();
    if (!texto) throw badRequest('El cuerpo de la comunicación es obligatorio.');
    const ahora = new Date();
    const plazoMs = Math.max(1, Number(plazo_horas) || 48) * 3600000;
    const id = this.comunicacionRepo.create({
      contacto_id: contactoId,
      asunto: titulo.slice(0, 200),
      cuerpo: texto.slice(0, 10000),
      estado: ESTADOS_COMUNICACION_OFICIAL.ENVIADA,
      enviada_en: ahora.toISOString(),
      plazo_vencimiento_en: new Date(ahora.getTime() + plazoMs).toISOString(),
      acuse_en: '',
      acuse_usuario_id: null,
      sello_id: null,
    }, user);
    let selloId = null;
    try {
      const svcSello = this.selloService || (await cargarSello()).defaultSelloService;
      const sello = svcSello.sellarComunicacion(id, user);
      selloId = sello?.id || null;
      if (selloId) this.comunicacionRepo.update(id, { sello_id: selloId }, user);
    } catch { selloId = null; }
    return { ...this.comunicacionRepo.findById(id), sello_id: selloId };
  }

  acusarComunicacion(comunicacionId, { contactoId = null, user = null } = {}) {
    const com = this.comunicacionRepo.findById(Number(comunicacionId));
    if (!com) return null;
    const permisos = Array.isArray(user?.permisos) ? user.permisos : [];
    const privilegiado = user?.es_admin === true || permisos.includes('*') || permisos.includes('eop.editar');
    if (!privilegiado && (!contactoId || Number(com.contacto_id) !== Number(contactoId))) {
      throw badRequest('Esta comunicación no pertenece a tu contacto.', 403);
    }
    if (com.estado === ESTADOS_COMUNICACION_OFICIAL.ACUSADA) return com;
    this.comunicacionRepo.update(com.id, {
      estado: ESTADOS_COMUNICACION_OFICIAL.ACUSADA,
      acuse_en: new Date().toISOString(),
      acuse_usuario_id: user?.id ? Number(user.id) : null,
    }, user);
    const acusada = this.comunicacionRepo.findById(com.id);
    try {
      this.bus.emit('eop.comunicacion_acusada', {
        comunicacionId: acusada.id, contacto_id: acusada.contacto_id, asunto: acusada.asunto,
        autor_id: acusada.autor_id || null, acuse_usuario_id: acusada.acuse_usuario_id || null, user,
      });
    } catch { /* noop */ }
    return acusada;
  }

  listComunicaciones({ contacto_id, estado } = {}) {
    const qb = this.comunicacionRepo.query('c')
      .select('c.*', "COALESCE(ct.nombre, '') as contacto_nombre")
      .leftJoin('contactos', 'ct', 'ct.id', 'c.contacto_id')
      .orderBy('c.id', 'DESC');
    if (contacto_id) qb.where('c.contacto_id', Number(contacto_id));
    if (estado) qb.where('c.estado', estado);
    return qb.all();
  }

  listDeclaraciones({ contacto_id, orden_id } = {}) {
    const qb = this.declaracionRepo.query('d').orderBy('d.id', 'DESC');
    if (contacto_id) qb.where('d.contacto_id', Number(contacto_id));
    if (orden_id) qb.where('d.orden_id', Number(orden_id));
    return qb.all();
  }
}

export const defaultEopService = new EopService();
