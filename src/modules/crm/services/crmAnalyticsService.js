import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  ESTADOS_VENTA,
  ETAPAS_OPORTUNIDAD,
  CANALES_COMUNICACION,
  ESTADOS_OUTBOX_CRM,
} from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { diaIso } from '../../../core/formatUtils.js';
import { defaultCrmComunicacionesService } from './crmComunicacionesService.js';

function diffDaysIso(fromIso, toIso) {
  const d0 = new Date(`${String(fromIso).slice(0, 10)}T00:00:00Z`);
  const d1 = new Date(`${String(toIso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d0.getTime()) || Number.isNaN(d1.getTime())) return 999;
  return Math.max(0, Math.round((d1 - d0) / 86_400_000));
}

function classifyRfmSegment({ recenciaDias, frecuencia, monto }) {
  if (recenciaDias <= 45 && frecuencia >= 3 && monto >= 100000) return 'VIP';
  if (recenciaDias <= 60 && frecuencia >= 2) return 'Frecuente';
  if (recenciaDias <= 45 && frecuencia === 1) return 'Nuevo';
  if (recenciaDias <= 120) return 'En Riesgo';
  return 'Inactivo';
}

export class CrmAnalyticsService {
  constructor({
    oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    waitlistRepo = new BaseRepository({ model: MODELS.crm_lista_espera_stock }),
    outboxRepo = new BaseRepository({ model: MODELS.crm_outbox }),
    cajaMovRepo = new BaseRepository({ model: MODELS.caja_movimientos }),
    wooPedidoRepo = new BaseRepository({ model: MODELS.woo_pedidos }),
    meliOrdenRepo = new BaseRepository({ model: MODELS.meli_ordenes }),
    comunicacionesService = defaultCrmComunicacionesService,
  } = {}) {
    this.oportunidadRepo = oportunidadRepo;
    this.ventaRepo = ventaRepo;
    this.contactoRepo = contactoRepo;
    this.waitlistRepo = waitlistRepo;
    this.outboxRepo = outboxRepo;
    this.cajaMovRepo = cajaMovRepo;
    this.wooPedidoRepo = wooPedidoRepo;
    this.meliOrdenRepo = meliOrdenRepo;
    this.comunicacionesService = comunicacionesService;
  }

  getAnalyticsSummary({ desde = null, hasta = null, fechaReferencia = null } = {}) {
    const hoy = String(fechaReferencia || new Date().toISOString().slice(0, 10)).slice(0, 10);

    // 1. Embudo de oportunidades y motivos de pérdida
    const ops = this.oportunidadRepo.query().all().filter((o) => {
      const f = diaIso(o.created_at);
      if (desde && f && f < desde) return false;
      if (hasta && f && f > hasta) return false;
      return true;
    });

    const porEtapaMap = new Map(Object.values(ETAPAS_OPORTUNIDAD).map((e) => [e, { etapa: e, cantidad: 0, valor: 0 }]));
    const motivosMap = new Map();
    for (const o of ops) {
      const row = porEtapaMap.get(o.etapa) || { etapa: o.etapa, cantidad: 0, valor: 0 };
      row.cantidad += 1;
      row.valor = Number((row.valor + Number(o.valor_estimado || 0)).toFixed(2));
      porEtapaMap.set(o.etapa, row);

      if (o.etapa === ETAPAS_OPORTUNIDAD.PERDIDO) {
        const mot = o.motivo_perdida || 'Sin especificar';
        const mRow = motivosMap.get(mot) || { motivo: mot, cantidad: 0, valor_perdido: 0 };
        mRow.cantidad += 1;
        mRow.valor_perdido = Number((mRow.valor_perdido + Number(o.valor_estimado || 0)).toFixed(2));
        motivosMap.set(mot, mRow);
      }
    }

    const ganadas = porEtapaMap.get(ETAPAS_OPORTUNIDAD.GANADO)?.cantidad || 0;
    const perdidas = porEtapaMap.get(ETAPAS_OPORTUNIDAD.PERDIDO)?.cantidad || 0;
    const cerradas = ganadas + perdidas;
    const tasaConversion = cerradas > 0 ? Number(((ganadas / cerradas) * 100).toFixed(1)) : 0;

    // 2. Ventas confirmadas por canal y RFM
    const ventasConfirmadas = this.ventaRepo.query('v')
      .select('v.id', 'v.contacto_id', 'v.fecha', 'v.total', 'c.nombre as contacto_nombre', 'c.email as contacto_email', 'c.acepta_marketing')
      .leftJoin('contactos', 'c', 'c.id', 'v.contacto_id')
      .where('v.estado', ESTADOS_VENTA.CONFIRMADA)
      .all();

    const posIds = new Set(this.cajaMovRepo.query().select('venta_id').all().map((r) => Number(r.venta_id)).filter(Boolean));
    const wooIds = new Set(this.wooPedidoRepo.query().select('venta_id').all().map((r) => Number(r.venta_id)).filter(Boolean));
    const meliIds = new Set(this.meliOrdenRepo.query().select('venta_id').all().map((r) => Number(r.venta_id)).filter(Boolean));

    const ventasRango = ventasConfirmadas.filter((v) => {
      const f = String(v.fecha || '').slice(0, 10);
      if (desde && f < desde) return false;
      if (hasta && f > hasta) return false;
      return true;
    });

    const canalesMap = new Map();
    for (const v of ventasRango) {
      const vid = Number(v.id);
      const canal = posIds.has(vid)
        ? 'pos'
        : (wooIds.has(vid) ? 'woocommerce' : (meliIds.has(vid) ? 'mercadolibre' : 'manual'));
      const cRow = canalesMap.get(canal) || { canal, cantidad: 0, total: 0, ticket_promedio: 0 };
      cRow.cantidad += 1;
      cRow.total = Number((cRow.total + Number(v.total || 0)).toFixed(2));
      cRow.ticket_promedio = Number((cRow.total / cRow.cantidad).toFixed(2));
      canalesMap.set(canal, cRow);
    }

    // RFM sobre todo el histórico de ventas confirmadas por contacto
    const rfmByContacto = new Map();
    for (const v of ventasConfirmadas) {
      if (!v.contacto_id) continue;
      const cid = Number(v.contacto_id);
      const prev = rfmByContacto.get(cid) || {
        contacto_id: cid,
        nombre: v.contacto_nombre || `Contacto #${cid}`,
        email: v.contacto_email || '',
        acepta_marketing: Number(v.acepta_marketing ?? 1),
        ultima_fecha: '',
        frecuencia: 0,
        monto: 0,
      };
      const f = String(v.fecha || '').slice(0, 10);
      if (!prev.ultima_fecha || f > prev.ultima_fecha) prev.ultima_fecha = f;
      prev.frecuencia += 1;
      prev.monto = Number((prev.monto + Number(v.total || 0)).toFixed(2));
      rfmByContacto.set(cid, prev);
    }

    const rfm = Array.from(rfmByContacto.values()).map((r) => {
      const recenciaDias = diffDaysIso(r.ultima_fecha, hoy);
      const segmento = classifyRfmSegment({
        recenciaDias,
        frecuencia: r.frecuencia,
        monto: r.monto,
      });
      return {
        ...r,
        recencia_dias: recenciaDias,
        segmento,
      };
    }).sort((a, b) => b.monto - a.monto);

    const resumenRfm = {
      VIP: rfm.filter((r) => r.segmento === 'VIP').length,
      Frecuente: rfm.filter((r) => r.segmento === 'Frecuente').length,
      Nuevo: rfm.filter((r) => r.segmento === 'Nuevo').length,
      'En Riesgo': rfm.filter((r) => r.segmento === 'En Riesgo').length,
      Inactivo: rfm.filter((r) => r.segmento === 'Inactivo').length,
    };

    const waitlistAll = this.waitlistRepo.query().all();
    const outboxAll = this.outboxRepo.query().all();

    return {
      periodo: { desde: desde || '', hasta: hasta || '', fecha_referencia: hoy },
      pipeline: {
        total_oportunidades: ops.length,
        ganadas,
        perdidas,
        tasa_conversion_pct: tasaConversion,
        por_etapa: Array.from(porEtapaMap.values()),
        motivos_perdida: Array.from(motivosMap.values()).sort((a, b) => b.cantidad - a.cantidad),
      },
      por_canal: Array.from(canalesMap.values()).sort((a, b) => b.total - a.total),
      rfm,
      resumen_rfm: resumenRfm,
      comunicaciones: {
        waitlist_pendientes: waitlistAll.filter((w) => Number(w.notificado) === 0).length,
        waitlist_notificados: waitlistAll.filter((w) => Number(w.notificado) === 1).length,
        outbox_total: outboxAll.length,
      },
    };
  }

  /** Conversión por campaña/origen: leads, ganados, monto ganado y tasa %. */
  getConversionPorCampana({ desde = null, hasta = null } = {}) {
    const ops = this.oportunidadRepo.query().all().filter((o) => {
      const f = diaIso(o.created_at);
      if (desde && f && f < desde) return false;
      if (hasta && f && f > hasta) return false;
      return true;
    });
    const grupos = new Map();
    const etapaGanada = (o) => String(o.etapa || '') === ETAPAS_OPORTUNIDAD.GANADO || Number(o.venta_id || 0) > 0;
    for (const o of ops) {
      const clave = String(o.campana || '').trim() || String(o.origen_canal || 'directo').trim() || 'directo';
      if (!grupos.has(clave)) grupos.set(clave, { campana: clave, leads: 0, ganados: 0, monto_ganado: 0 });
      const g = grupos.get(clave);
      g.leads += 1;
      if (etapaGanada(o)) {
        g.ganados += 1;
        g.monto_ganado += Number(o.valor_estimado || 0);
      }
    }
    const por_campana = [...grupos.values()].map((g) => ({
      ...g,
      monto_ganado: Number(g.monto_ganado.toFixed(2)),
      tasa_conversion_pct: g.leads > 0 ? Number(((g.ganados / g.leads) * 100).toFixed(2)) : 0,
    })).sort((a, b) => b.leads - a.leads);
    return { por_campana };
  }

  encolarCampanaReactivacion({
    segmento = 'En Riesgo',
    canal = CANALES_COMUNICACION.EMAIL_FLUENTCRM,
    asunto = 'Te extrañamos — Beneficio especial',
    mensaje = 'Hace tiempo que no nos visitás. Tenemos novedades para vos.',
    campana_key = null,
    fechaReferencia = null,
  } = {}, user = null) {
    const summary = this.getAnalyticsSummary({ fechaReferencia });
    const targets = summary.rfm.filter((r) => r.segmento === segmento);
    const keyBase = campana_key || `${segmento}:${new Date().toISOString().slice(0, 7)}`;

    let encolados = 0;
    let suprimidos = 0;
    let deduplicados = 0;
    for (const t of targets) {
      const res = this.comunicacionesService.encolarMensaje({
        contacto_id: t.contacto_id,
        evento: `reactivacion_${segmento.toLowerCase().replace(/\s+/g, '_')}`,
        canal,
        asunto,
        mensaje,
        payload: { segmento, recencia_dias: t.recencia_dias, monto_historico: t.monto },
        idempotency_key: `campana:${keyBase}:${t.contacto_id}`,
        transaccional: false,
      }, user);
      if (res.deduplicated) deduplicados += 1;
      else if (res.outbox.estado === ESTADOS_OUTBOX_CRM.SUPPRESSED) suprimidos += 1;
      else encolados += 1;
    }
    return {
      segmento,
      total_objetivo: targets.length,
      encolados,
      suprimidos,
      deduplicados,
    };
  }
}

export const defaultCrmAnalyticsService = new CrmAnalyticsService();
