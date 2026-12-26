import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { agregarSeriePorPeriodo, normalizarAgrupacion, rangoUltimosDias } from '../../../core/analyticsSeries.js';
import { getJurisdiccionByProvincia } from '../../../../public/lib/jurisdicciones.js';
import { ESTADOS_PEDIDO_WOO } from '../../../../public/lib/ssotConstants.js';
import { resolveLocalProducto } from './wooProductoResolver.js';

/**
 * Analítica de WooCommerce (extraída de wooService): KPIs, series por
 * agrupación, rankings y alertas sobre el espejo de pedidos, sin red.
 */
export class WooAnalyticsService {
  constructor(deps = {}) {
    this.pedidoRepo = deps.pedidoRepo || new BaseRepository({ model: MODELS.woo_pedidos });
    this.resolverProductoFn = deps.resolverProductoFn || resolveLocalProducto;
  }

    getWooAnalytics({ desde = '', hasta = '', incluir_mock = false, tienda_id = null, agrupacion = 'dia', dias = null } = {}) {
    const agr = normalizarAgrupacion(agrupacion);
    const q = this.pedidoRepo.query();
    if (tienda_id) q.where('tienda_id', Number(tienda_id));
    const todas = q.all().filter(r => incluir_mock || Number(r.es_mock) !== 1);
    const desdeBase = String(desde || '').slice(0, 10);
    const hastaBase = String(hasta || '').slice(0, 10);
    const preset = (!desdeBase && !hastaBase) ? rangoUltimosDias(todas.map(r => r.date_created), dias) : null;
    const desdeAplicado = desdeBase || preset?.desde || '';
    const hastaAplicado = hastaBase || preset?.hasta || '';
    const rows = todas.filter(r => {
      const f = String(r.date_created || '').slice(0, 10);
      if (desdeAplicado && f && f < desdeAplicado) return false;
      if (hastaAplicado && f && f > hastaAplicado) return false;
      return true;
    });

    const skipFactStatuses = new Set([ESTADOS_PEDIDO_WOO.CANCELLED, ESTADOS_PEDIDO_WOO.FAILED, ESTADOS_PEDIDO_WOO.TRASH]);
    let facturacionTotal = 0;
    let enviosTotal = 0;
    let descuentosTotal = 0;
    let pedidosVigentes = 0;
    let pedidosHistoricos = 0;
    let pedidosMock = 0;
    let pedidosBackorder = 0;
    let pedidosError = 0;
    let cobradosCount = 0;
    let sinCobroCount = 0;

    const porEstado = new Map();
    const topProductos = new Map();
    const porEnvio = new Map();
    const porProvincia = new Map();
    const topCupones = new Map();
    const skusSinMapear = new Set();
    const serieDiaria = new Map();

    for (const r of rows) {
      const st = String(r.status || 'unknown');
      const total = Number(r.total || 0);
      const estEntry = porEstado.get(st) || { status: st, count: 0, total: 0 };
      estEntry.count++;
      estEntry.total = Number((estEntry.total + total).toFixed(2));
      porEstado.set(st, estEntry);

      if (Number(r.es_mock) === 1) pedidosMock++;
      else if (Number(r.es_historico) === 1) pedidosHistoricos++;
      else pedidosVigentes++;

      if (Number(r.has_backorder) === 1) pedidosBackorder++;
      if (r.sync_estado === 'error') pedidosError++;
      if (r.cobro_id) cobradosCount++;
      else if (r.venta_id && !skipFactStatuses.has(st)) sinCobroCount++;

      if (!skipFactStatuses.has(st)) {
        facturacionTotal += total;
        enviosTotal += Number(r.shipping_total || 0);
        descuentosTotal += Number(r.discount_total || 0);
        const fechaDia = String(r.date_created || '').slice(0, 10);
        if (fechaDia) {
          const sd = serieDiaria.get(fechaDia) || { fecha: fechaDia, count: 0, facturacion: 0, envios: 0, descuentos: 0 };
          sd.count++;
          sd.facturacion = Number((sd.facturacion + total).toFixed(2));
          sd.envios = Number((sd.envios + Number(r.shipping_total || 0)).toFixed(2));
          sd.descuentos = Number((sd.descuentos + Number(r.discount_total || 0)).toFixed(2));
          serieDiaria.set(fechaDia, sd);
        }
      }

      const parse = (s, fb) => { try { return JSON.parse(s || ''); } catch { return fb; } };
      const billing = parse(r.billing_json, {});
      const jur = getJurisdiccionByProvincia(billing.state || '');
      const provKey = jur?.nombre || String(billing.state || 'Sin provincia');
      const provEntry = porProvincia.get(provKey) || { provincia: provKey, count: 0, total: 0 };
      provEntry.count++;
      provEntry.total = Number((provEntry.total + total).toFixed(2));
      porProvincia.set(provKey, provEntry);

      for (const sl of parse(r.shipping_lines_json, [])) {
        const key = String(sl.method_title || sl.method_id || 'Envío');
        const e = porEnvio.get(key) || { metodo: key, count: 0, total: 0 };
        e.count++;
        e.total = Number((e.total + Number(sl.total || 0)).toFixed(2));
        porEnvio.set(key, e);
      }

      for (const cl of parse(r.coupon_lines_json, [])) {
        const code = String(cl.code || '').trim();
        if (!code) continue;
        const c = topCupones.get(code) || { codigo: code, usos: 0, monto: 0 };
        c.usos++;
        c.monto = Number((c.monto + Number(cl.discount || 0)).toFixed(2));
        topCupones.set(code, c);
      }

      const raw = parse(r.raw_json, {});
      for (const item of (Array.isArray(raw.line_items) ? raw.line_items : [])) {
        const prod = this.resolverProductoFn({
          wooId: Number(item.variation_id || 0) || Number(item.product_id || 0),
          sku: item.sku || '',
        });
        if (!prod && item.sku) skusSinMapear.add(String(item.sku));
        const key = `${item.sku || ''}|${item.name || 'Producto'}`;
        const p = topProductos.get(key) || {
          sku: String(item.sku || ''),
          nombre: String(item.name || 'Producto'),
          matched: Boolean(prod),
          cantidad: 0,
          importe: 0,
        };
        p.cantidad += Number(item.quantity || 0) || 1;
        p.importe = Number((p.importe + Number(item.total || item.subtotal || 0)).toFixed(2));
        topProductos.set(key, p);
      }
    }

    const validCount = rows.filter(r => !skipFactStatuses.has(String(r.status || ''))).length;

    const fechasRows = todas.map(r => String(r.date_created || '').slice(0, 10)).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
    const hastaEff = hastaAplicado || fechasRows[fechasRows.length - 1] || '';
    const desdeEff = desdeAplicado || (hastaEff ? new Date(new Date(`${hastaEff}T00:00:00Z`).getTime() - (preset?.dias ? preset.dias - 1 : 29) * 86400000).toISOString().slice(0, 10) : '');
    let totalAnterior = 0;
    if (desdeEff && hastaEff) {
      const diasVentana = Math.max(1, Math.round((new Date(`${hastaEff}T00:00:00Z`) - new Date(`${desdeEff}T00:00:00Z`)) / 86400000) + 1);
      const prevHasta = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
      const prevDesde = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - diasVentana * 86400000).toISOString().slice(0, 10);
      for (const r of todas) {
        if (skipFactStatuses.has(String(r.status || ''))) continue;
        const f = String(r.date_created || '').slice(0, 10);
        if (f >= prevDesde && f <= prevHasta) totalAnterior += Number(r.total || 0);
      }
    }
    totalAnterior = Number(totalAnterior.toFixed(2));

    return {
      kpis: {
        total_pedidos: rows.length,
        pedidos_vigentes: pedidosVigentes,
        pedidos_historicos: pedidosHistoricos,
        pedidos_mock: pedidosMock,
        facturacion_total: Number(facturacionTotal.toFixed(2)),
        ticket_promedio: validCount > 0 ? Number((facturacionTotal / validCount).toFixed(2)) : 0,
        envios_total: Number(enviosTotal.toFixed(2)),
        descuentos_total: Number(descuentosTotal.toFixed(2)),
        cobrados_count: cobradosCount,
        pedidos_backorder: pedidosBackorder,
        pedidos_error: pedidosError,
      },
      agrupacion: agr,
      rango: { desde: desdeAplicado, hasta: hastaAplicado, dias: preset?.dias || null },
      serie: agregarSeriePorPeriodo([...serieDiaria.values()], agr),
      serie_diaria: [...serieDiaria.values()].sort((a, b) => a.fecha.localeCompare(b.fecha)),
      comparativo: {
        total_anterior: totalAnterior,
        variacion_pct: totalAnterior > 0 ? Number((((facturacionTotal - totalAnterior) / totalAnterior) * 100).toFixed(1)) : null,
      },
      por_estado: [...porEstado.values()].sort((a, b) => b.count - a.count),
      top_productos: [...topProductos.values()].sort((a, b) => b.cantidad - a.cantidad).slice(0, 15),
      por_envio: [...porEnvio.values()].sort((a, b) => b.count - a.count),
      por_provincia: [...porProvincia.values()].sort((a, b) => b.total - a.total),
      top_cupones: [...topCupones.values()].sort((a, b) => b.usos - a.usos),
      alertas: {
        backorder_count: pedidosBackorder,
        error_count: pedidosError,
        sin_cobro_count: sinCobroCount,
        skus_sin_mapear_count: skusSinMapear.size,
        skus_sin_mapear: [...skusSinMapear].slice(0, 20),
      },
    };
  }
}

export const defaultWooAnalyticsService = new WooAnalyticsService();

export function getWooAnalytics(opts = {}) {
  return defaultWooAnalyticsService.getWooAnalytics(opts);
}
