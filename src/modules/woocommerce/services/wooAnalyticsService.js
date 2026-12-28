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
    this.wooProductoRepo = deps.wooProductoRepo || new BaseRepository({ model: MODELS.woo_productos });
    this.plantillaRepo = deps.plantillaRepo || new BaseRepository({ model: MODELS.producto_plantillas });
    this.vistaProductoRepo = deps.vistaProductoRepo || new BaseRepository({ table: 'v_productos' });
    this.wooCategoriaRepo = deps.wooCategoriaRepo || new BaseRepository({ model: MODELS.woo_categorias });
    this.categoriaErpRepo = deps.categoriaErpRepo || new BaseRepository({ model: MODELS.categorias });
    this.resolverProductoFn = deps.resolverProductoFn || resolveLocalProducto;
  }

  // Categorías WooCommerce del producto padre, desde el espejo sincronizado
  // (categorias_json normalizado o raw_json.categories). Las variantes no
  // traen categorías: se resuelve por product_id del ítem del pedido.
  // Cache por invocación en `cache`. Devuelve [{ woo_id, nombre, slug }].
  resolverCategoriasWooDet(parentWooId, tiendaId, cache) {
    const pid = Number(parentWooId) || 0;
    if (!pid) return [];
    const clave = `${Number(tiendaId) || 0}:${pid}`;
    if (cache.has(clave)) return cache.get(clave);
    let det = [];
    try {
      const filas = this.wooProductoRepo.query().where('woo_id', pid).all();
      const elegida = filas.find(f => Number(f.tienda_id) === Number(tiendaId))
        || filas.find(f => Number(f.tienda_id) === 0)
        || filas[0];
      if (elegida) {
        let crudas = [];
        try { crudas = JSON.parse(elegida.categorias_json || '[]'); } catch { crudas = []; }
        if (!Array.isArray(crudas) || !crudas.length) {
          const raw = JSON.parse(elegida.raw_json || '{}');
          crudas = Array.isArray(raw.categories) ? raw.categories : [];
        }
        det = crudas
          .map(c => ({ woo_id: Number(c?.woo_id ?? c?.id) || 0, nombre: String(c?.nombre ?? c?.name ?? '').trim(), slug: String(c?.slug || '') }))
          .filter(c => c.woo_id > 0 || c.nombre);
      }
    } catch { det = []; }
    cache.set(clave, det);
    return det;
  }

  resolverCategoriasWoo(parentWooId, tiendaId, cache) {
    return this.resolverCategoriasWooDet(parentWooId, tiendaId, cache).map(c => c.nombre).filter(Boolean);
  }

  // Mapa woo_id de categoría → { erp_categoria_id, erp_nombre } según el mapeo
  // cargado en woo_categorias (preferencia por la tienda pedida, luego tienda 0).
  mapaCategoriasErp(tiendaId) {
    const mapa = new Map();
    try {
      const filas = this.wooCategoriaRepo.query().all().filter(f => f.erp_categoria_id);
      const elegidas = new Map();
      for (const f of filas) {
        const wid = Number(f.woo_id);
        const previa = elegidas.get(wid);
        const mejorEsta = Number(f.tienda_id) === Number(tiendaId);
        const mejorPrevia = previa && Number(previa.tienda_id) === Number(tiendaId);
        if (!previa || (mejorEsta && !mejorPrevia)) elegidas.set(wid, f);
      }
      const nombresErp = new Map();
      const idsErp = [...new Set([...elegidas.values()].map(f => Number(f.erp_categoria_id)))];
      if (idsErp.length) {
        try {
          for (const c of this.categoriaErpRepo.query().select('id', 'nombre').whereIn('id', idsErp).all()) {
            nombresErp.set(Number(c.id), c.nombre);
          }
        } catch { /* sin nombres ERP: queda el id */ }
      }
      for (const [wid, f] of elegidas) {
        mapa.set(wid, {
          erp_categoria_id: Number(f.erp_categoria_id),
          erp_nombre: nombresErp.get(Number(f.erp_categoria_id)) || '',
        });
      }
    } catch { /* sin tabla de categorías Woo: sin mapeo */ }
    return mapa;
  }

    getWooAnalytics({ desde = '', hasta = '', incluir_mock = false, tienda_id = null, agrupacion = 'dia', dias = null, q = '', categoria = '', categoria_erp_id = null } = {}) {
    const agr = normalizarAgrupacion(agrupacion);
    const consulta = this.pedidoRepo.query();
    if (tienda_id) consulta.where('tienda_id', Number(tienda_id));
    const todas = consulta.all().filter(r => incluir_mock || Number(r.es_mock) !== 1);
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
    const cacheCategorias = new Map();
    const categoriasWooSet = new Set();
    const mapaErp = this.mapaCategoriasErp(tienda_id);
    const categoriasErpSet = new Map();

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
        const parentWooId = Number(item.product_id || 0) || Number(item.variation_id || 0);
        const catDet = this.resolverCategoriasWooDet(parentWooId, tienda_id, cacheCategorias);
        const categorias = catDet.map(c => c.nombre).filter(Boolean);
        categorias.forEach(c => categoriasWooSet.add(c));
        const erpCats = catDet.map(c => mapaErp.get(Number(c.woo_id))).filter(Boolean);
        erpCats.forEach(e => categoriasErpSet.set(e.erp_categoria_id, e.erp_nombre));
        const key = `${item.sku || ''}|${item.name || 'Producto'}`;
        const p = topProductos.get(key) || {
          sku: String(item.sku || ''),
          nombre: String(item.name || 'Producto'),
          producto_id: prod?.id ? Number(prod.id) : null,
          woo_producto_id: parentWooId || null,
          woo_variacion_id: Number(item.variation_id || 0) || null,
          categorias,
          categoria: categorias.join(' / '),
          categorias_erp_ids: [...new Set(erpCats.map(e => e.erp_categoria_id))],
          categoria_erp: [...new Set(erpCats.map(e => e.erp_nombre).filter(Boolean))].join(' / '),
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

    // Filtros del Top (producto/categoría Woo o categoría ERP mapeada): acotan el ranking, no los KPIs.
    const qFiltro = String(q || '').trim().toLowerCase();
    const catFiltro = String(categoria || '').trim().toLowerCase();
    const catErpFiltro = Number(categoria_erp_id) || 0;
    let tops = [...topProductos.values()];
    if (catFiltro) tops = tops.filter(p => (p.categorias || []).some(c => String(c).toLowerCase() === catFiltro));
    if (catErpFiltro) tops = tops.filter(p => (p.categorias_erp_ids || []).includes(catErpFiltro));
    if (qFiltro) tops = tops.filter(p => `${p.sku} ${p.nombre} ${p.categoria}`.toLowerCase().includes(qFiltro));
    tops.sort((a, b) => b.cantidad - a.cantidad);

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
      top_productos: tops.slice(0, 15),
      categorias_woo: [...categoriasWooSet].sort((a, b) => a.localeCompare(b, 'es')),
      categorias_erp_disponibles: [...categoriasErpSet.entries()].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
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

  // Asistente de curva de producción (solo informe): unidades vendidas por
  // variante mapeada en ventanas acumuladas 30/60/90/180 hasta la última
  // venta, y sugerido = velocidad(ventana elegida) × (cobertura + lead)
  // − disponible − en camino. No escribe en Producción.
  getWooCurvaAsistente({ tienda_id = null, incluir_mock = false, q = '', categoria = '', categoria_erp_id = null, ventana_dias = 90, objetivo_dias = 45 } = {}) {
    const ventana = [30, 60, 90, 180].includes(Number(ventana_dias)) ? Number(ventana_dias) : 90;
    const objetivo = Math.max(1, Math.min(365, Number(objetivo_dias) || 45));
    const query = this.pedidoRepo.query();
    if (tienda_id) query.where('tienda_id', Number(tienda_id));
    const todas = query.all().filter(r => incluir_mock || Number(r.es_mock) !== 1);
    const fechas = todas.map(r => String(r.date_created || '').slice(0, 10)).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
    const hasta = fechas[fechas.length - 1] || '';
    if (!hasta) return { ventana_dias: ventana, objetivo_dias: objetivo, hasta: '', desde_180: '', filas: [], sin_mapear_count: 0, total_sugerido: 0 };

    const hastaMs = new Date(`${hasta}T00:00:00Z`).getTime();
    const desde180 = new Date(hastaMs - 179 * 86400000).toISOString().slice(0, 10);
    const skipFactStatuses = new Set([ESTADOS_PEDIDO_WOO.CANCELLED, ESTADOS_PEDIDO_WOO.FAILED, ESTADOS_PEDIDO_WOO.TRASH]);
    const parse = (s, fb) => { try { return JSON.parse(s || ''); } catch { return fb; } };
    const cacheCategorias = new Map();
    const mapaErp = this.mapaCategoriasErp(tienda_id);
    const porProducto = new Map();
    let sinMapear = 0;

    for (const r of todas) {
      if (skipFactStatuses.has(String(r.status || ''))) continue;
      const fecha = String(r.date_created || '').slice(0, 10);
      if (!fecha || fecha < desde180 || fecha > hasta) continue;
      const edadDias = Math.round((hastaMs - new Date(`${fecha}T00:00:00Z`).getTime()) / 86400000);
      const raw = parse(r.raw_json, {});
      for (const item of (Array.isArray(raw.line_items) ? raw.line_items : [])) {
        const prod = this.resolverProductoFn({
          wooId: Number(item.variation_id || 0) || Number(item.product_id || 0),
          sku: item.sku || '',
        });
        if (!prod?.id) { sinMapear++; continue; }
        const pid = Number(prod.id);
        const parentWooId = Number(item.product_id || 0) || Number(item.variation_id || 0);
        const catDet = this.resolverCategoriasWooDet(parentWooId, tienda_id, cacheCategorias);
        const categorias = catDet.map(c => c.nombre).filter(Boolean);
        const erpCats = catDet.map(c => mapaErp.get(Number(c.woo_id))).filter(Boolean);
        const e = porProducto.get(pid) || {
          producto_id: pid,
          plantilla_id: prod.plantilla_id ? Number(prod.plantilla_id) : null,
          sku: String(prod.sku || item.sku || ''),
          nombre: String(item.name || prod.nombre || 'Producto'),
          categorias,
          categoria: categorias.join(' / '),
          categorias_erp_ids: [...new Set(erpCats.map(x => x.erp_categoria_id))],
          categoria_erp: [...new Set(erpCats.map(x => x.erp_nombre).filter(Boolean))].join(' / '),
          cantidad_30: 0, cantidad_60: 0, cantidad_90: 0, cantidad_180: 0,
        };
        const qty = Number(item.quantity || 0) || 1;
        e.cantidad_180 += qty;
        if (edadDias < 90) e.cantidad_90 += qty;
        if (edadDias < 60) e.cantidad_60 += qty;
        if (edadDias < 30) e.cantidad_30 += qty;
        porProducto.set(pid, e);
      }
    }

    const qFiltro = String(q || '').trim().toLowerCase();
    const catFiltro = String(categoria || '').trim().toLowerCase();
    const catErpFiltro = Number(categoria_erp_id) || 0;
    let filas = [...porProducto.values()];
    if (catFiltro) filas = filas.filter(f => (f.categorias || []).some(c => String(c).toLowerCase() === catFiltro));
    if (catErpFiltro) filas = filas.filter(f => (f.categorias_erp_ids || []).includes(catErpFiltro));
    if (qFiltro) filas = filas.filter(f => `${f.sku} ${f.nombre} ${f.categoria}`.toLowerCase().includes(qFiltro));

    const ids = filas.map(f => f.producto_id);
    const stockPorId = new Map();
    const plantillaPorId = new Map();
    if (ids.length) {
      try {
        for (const s of this.vistaProductoRepo.query().select('id', 'stock_disponible', 'stock_entrante').whereIn('id', ids).all()) {
          stockPorId.set(Number(s.id), { disponible: Number(s.stock_disponible || 0), en_camino: Number(s.stock_entrante || 0) });
        }
      } catch { /* sin vista de stock: disponible/en camino en cero */ }
      try {
        const pltIds = [...new Set(filas.map(f => f.plantilla_id).filter(Boolean))];
        if (pltIds.length) {
          for (const p of this.plantillaRepo.query().select('id', 'nombre', 'lead_time_dias', 'se_fabrica').whereIn('id', pltIds).all()) {
            plantillaPorId.set(Number(p.id), p);
          }
        }
      } catch { /* sin plantilla: lead en cero */ }
    }

    filas = filas.map(f => {
      const unidadesVentana = f[`cantidad_${ventana}`] || 0;
      const velocidad = unidadesVentana / ventana;
      const lead = Math.max(0, Number(plantillaPorId.get(f.plantilla_id)?.lead_time_dias || 0));
      const stock = stockPorId.get(f.producto_id) || { disponible: 0, en_camino: 0 };
      const sugerido = Math.max(0, Math.ceil(velocidad * (objetivo + lead)) - Math.ceil(stock.disponible + stock.en_camino));
      return {
        ...f,
        plantilla_nombre: plantillaPorId.get(f.plantilla_id)?.nombre || '',
        se_fabrica: Number(plantillaPorId.get(f.plantilla_id)?.se_fabrica || 0),
        velocidad_diaria: Number(velocidad.toFixed(4)),
        disponible: Number(stock.disponible.toFixed(2)),
        en_camino: Number(stock.en_camino.toFixed(2)),
        lead_time_dias: lead,
        sugerido,
      };
    }).sort((a, b) => (b.sugerido - a.sugerido) || (b.cantidad_180 - a.cantidad_180));

    return {
      ventana_dias: ventana,
      objetivo_dias: objetivo,
      hasta,
      desde_180: desde180,
      filas: filas.slice(0, 200),
      sin_mapear_count: sinMapear,
      total_sugerido: filas.reduce((acc, f) => acc + f.sugerido, 0),
    };
  }
}

export const defaultWooAnalyticsService = new WooAnalyticsService();

export function getWooAnalytics(opts = {}) {
  return defaultWooAnalyticsService.getWooAnalytics(opts);
}

export function getWooCurvaAsistente(opts = {}) {
  return defaultWooAnalyticsService.getWooCurvaAsistente(opts);
}
