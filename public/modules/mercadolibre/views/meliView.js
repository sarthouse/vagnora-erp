import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtNum, fmtDateAr, renderActionBtn } from '../../../lib/format.js';
import { mountCombobox, cleanupOrphanComboMenus } from '../../../lib/autocomplete.js';
import { mountPageView, renderKpiStrip, renderDataTable, renderSpreadsheetTable, renderComboFlowChart, createModal, showConfirmModal, showPromptModal } from '../../../lib/engine/index.js';

const ESTADO_MELI_LABELS = {
  paid: 'Pagada',
  confirmed: 'Confirmada',
  cancelled: 'Cancelada',
  pending: 'Pendiente',
  ready_to_ship: 'Lista para despachar',
  shipped: 'En camino',
  delivered: 'Entregada',
  handling: 'En preparación',
};

function etiquetaEstadoMeli(estado) {
  const s = String(estado || '').toLowerCase();
  return ESTADO_MELI_LABELS[s] || estado || '-';
}

function estadoBadge(estado) {
  const s = String(estado || '').toLowerCase();
  const label = etiquetaEstadoMeli(estado);
  if (s === 'paid' || s === 'sincronizado' || s === 'ok' || s === 'active' || s === 'delivered' || s === 'confirmed') return `<span class="badge badge-ok">${esc(label)}</span>`;
  if (s === 'error' || s === 'cancelled') return `<span class="badge badge-danger">${esc(label)}</span>`;
  if (s === 'warning' || s === 'pendiente' || s === 'paused' || s === 'pending' || s === 'ready_to_ship' || s === 'shipped' || s === 'handling') return `<span class="badge badge-parcial">${esc(label)}</span>`;
  return `<span class="badge badge-muted">${esc(label)}</span>`;
}

function parseJsonSafe(raw, fallback = {}) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function getOrderBuyerLabel(r) {
  const raw = parseJsonSafe(r.raw_json, {});
  const biWrap = parseJsonSafe(r.billing_info_json, {});
  const info = biWrap?.buyer?.billing_info || biWrap?.billing_info || biWrap || {};
  const add = Array.isArray(info.additional_info) ? info.additional_info : [];
  const getAdd = (t) => add.find(x => x.type === t)?.value || '';
  const buyer = raw.buyer || {};
  return getAdd('BUSINESS_NAME')
    || info.business_name
    || [info.name, info.last_name].filter(Boolean).join(' ')
    || [getAdd('FIRST_NAME'), getAdd('LAST_NAME')].filter(Boolean).join(' ')
    || [buyer.first_name, buyer.last_name].filter(Boolean).join(' ')
    || buyer.nickname
    || (r.buyer_id ? `Buyer #${r.buyer_id}` : '-');
}

function logisticBadge(logisticType) {
  const lt = String(logisticType || '').toLowerCase();
  if (!lt) return '';
  if (lt === 'fulfillment') return '<span class="badge badge-ok">Full</span>';
  if (lt === 'self_service') return '<span class="badge badge-info">Flex</span>';
  if (lt === 'xd_drop_off' || lt === 'drop_off') return '<span class="badge badge-muted">Sucursal de correo</span>';
  if (lt === 'cross_docking') return '<span class="badge badge-muted">Derivación</span>';
  if (lt === 'custom' || lt === 'not_specified') return '<span class="badge badge-muted">Acordar</span>';
  return `<span class="badge badge-muted">${esc(lt)}</span>`;
}

function getOrderSummary(r) {
  const raw = parseJsonSafe(r.raw_json, {});
  const ship = parseJsonSafe(r.shipping_json, {});
  const items = Array.isArray(raw.order_items) ? raw.order_items : [];
  const firstTitle = items[0]?.item?.title || '-';
  const totalSaleFee = items.reduce((acc, oi) => acc + (Number(oi.sale_fee || 0) * Number(oi.quantity || 1)), 0);
  const totalAmount = Number(r.total_amount || 0);
  const netAmount = Math.max(0, totalAmount - totalSaleFee);
  const logisticType = ship.logistic_type || raw.shipping?.logistic_type || '';
  const recv = ship.receiver_address || raw.shipping?.receiver_address || {};
  const locality = [recv.city?.name, recv.state?.name].filter(Boolean).join(', ');
  const needsLinking = String(r.venta_observaciones || '').includes('Requiere vincular producto')
    || (r.venta_id && String(r.venta_estado || '').toLowerCase() === 'presupuesto');
  const isPaid = String(r.status || '').toLowerCase() === 'paid';
  return {
    items,
    firstTitle,
    totalSaleFee,
    netAmount,
    logisticType,
    locality,
    needsLinking,
    isPaid,
    // Acción concreta solo si ya pagó: si está impaga, el vínculo se resuelve al cobrar.
    needsLinkAction: needsLinking && isPaid,
  };
}

function getPubMeta(r) {
  const raw = parseJsonSafe(r.raw_json, {});
  const lt = String(raw.listing_type_id || '');
  let listingBadge = '';
  if (lt === 'gold_pro') listingBadge = '<span class="badge badge-info">Premium</span>';
  else if (lt === 'gold_special') listingBadge = '<span class="badge badge-muted">Clásica</span>';
  const logisticType = raw.shipping?.logistic_type || '';
  const soldQty = Number(raw.sold_quantity || 0);
  return { listingBadge, logisticType, soldQty };
}

export async function renderMeliView() {
  const root = document.getElementById('app-view');
  let activeTab = 'ordenes';
  let ordenSearch = '';
      let ordenDesde = '';
      let ordenHasta = '';
  let ordenStatusFilter = '';
  let ordenSyncFilter = '';
  let ordenQuickFilter = 'all';
  let pubSearch = '';
  let pubStatusFilter = '';
  let pubLinkFilter = '';
  let pubQuickFilter = 'all';
  let anaDesde = '';
  let anaHasta = '';
  let anaAgrupacion = ['dia', 'semana', 'mes'].includes(localStorage.getItem('meli_ana_agrupacion')) ? localStorage.getItem('meli_ana_agrupacion') : 'dia';
  let anaDiasPreset = (() => { const v = localStorage.getItem('meli_ana_dias'); return v === null ? '30' : (['7', '14', '30', '60', '90', ''].includes(v) ? v : '30'); })();
  let selectedTiendaId = Number(new URLSearchParams(window.location.search).get('tienda_id') || localStorage.getItem('meli_tienda_id') || 0) || null;
  const loadFailed = (fallback) => (err) => {
    toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
    return fallback;
  };

  const loadAll = async () => {
    const qs = selectedTiendaId ? `?tienda_id=${selectedTiendaId}` : '';
    const qsAmp = selectedTiendaId ? `&tienda_id=${selectedTiendaId}` : '';
    const [tiendas, config, ordenes, publicaciones, logs, diarios, cuentas, metodosPago, listasPrecios, ubicaciones, productos, analytics] = await Promise.all([
      api('/api/meli/tiendas').catch(loadFailed([])),
      api(`/api/meli/config${qs}`).catch(loadFailed({})),
      api(`/api/meli/ordenes${qs}`).catch(loadFailed([])),
      api(`/api/meli/publicaciones${qs}`).catch(loadFailed([])),
      api(`/api/meli/logs${qs}`).catch(loadFailed([])),
      api('/api/tesoreria/diarios').catch(loadFailed([])),
      api('/api/tesoreria/cuentas').catch(loadFailed([])),
      api('/api/metodos-pago').catch(loadFailed([])),
      api('/api/listas-precios').catch(loadFailed([])),
      api('/api/ubicaciones').catch(loadFailed([])),
      api('/api/productos').catch(loadFailed([])),
      api(`/api/meli/analytics?agrupacion=${anaAgrupacion}${anaDiasPreset ? `&dias=${anaDiasPreset}` : ''}${qsAmp}`).catch(loadFailed({})),
    ]);
    return { tiendas, config, ordenes, publicaciones, logs, diarios, cuentas, metodosPago, listasPrecios, ubicaciones, productos, analytics };
  };

  let state = await loadAll();

  const draw = () => {
    const { tiendas, config, ordenes, publicaciones, logs, diarios, cuentas, metodosPago, listasPrecios, ubicaciones, productos, analytics } = state;
    const tiendaNombre = (id) => (tiendas || []).find(t => Number(t.id) === Number(id))?.nombre_tienda || (Number(id) ? `Cuenta #${id}` : '—');

    const kpiHtml = renderKpiStrip([
      { label: 'Estado', value: Number(config.activo) ? 'Activo' : 'Inactivo', tone: Number(config.activo) ? 'ok' : 'muted' },
      { label: 'Cuenta conectada', value: config.seller_id ? `#${config.seller_id}` : 'Sin vincular', tone: config.has_oauth_tokens ? 'ok' : 'warn' },
    ]);

    const ordCounts = {
      all: ordenes.length,
      unlinked: ordenes.filter(r => getOrderSummary(r).needsLinkAction).length,
      ready: ordenes.filter(r => String(r.shipping_status || '').toLowerCase() === 'ready_to_ship').length,
      shipped: ordenes.filter(r => String(r.shipping_status || '').toLowerCase() === 'shipped').length,
      delivered: ordenes.filter(r => String(r.shipping_status || '').toLowerCase() === 'delivered').length,
      cancelled: ordenes.filter(r => String(r.status || '').toLowerCase() === 'cancelled').length,
      stock: ordenes.filter(r => Number(r.has_backorder) === 1).length,
      unbilled: ordenes.filter(r => r.estado_facturacion === 'Pendiente').length,
    };

    const pubCounts = {
      all: publicaciones.length,
      unlinked: publicaciones.filter(r => !r.producto_id).length,
      linked: publicaciones.filter(r => Boolean(r.producto_id)).length,
      active: publicaciones.filter(r => String(r.status || '').toLowerCase() === 'active').length,
      paused: publicaciones.filter(r => String(r.status || '').toLowerCase() === 'paused').length,
    };

    const analiticaTabHtml = `
      <div id="meli-analytics-kpis" class="mb-3"></div>
      <div class="ana-toolbar ve-toolbar-actions mb-3">
        <label class="text-sm">Período
          <select id="meli-ana-dias" aria-label="Período rápido">
            <option value="7" ${anaDiasPreset === '7' ? 'selected' : ''}>Últimos 7 días</option>
            <option value="14" ${anaDiasPreset === '14' ? 'selected' : ''}>Últimos 14 días</option>
            <option value="30" ${anaDiasPreset === '30' ? 'selected' : ''}>Últimos 30 días</option>
            <option value="60" ${anaDiasPreset === '60' ? 'selected' : ''}>Últimos 60 días</option>
            <option value="90" ${anaDiasPreset === '90' ? 'selected' : ''}>Últimos 90 días</option>
            <option value="" ${anaDiasPreset === '' ? 'selected' : ''}>Personalizado</option>
          </select>
        </label>
        <label class="text-sm">Segmentar por
          <select id="meli-ana-agrupacion" aria-label="Segmentar evolución por">
            <option value="dia" ${anaAgrupacion === 'dia' ? 'selected' : ''}>Día</option>
            <option value="semana" ${anaAgrupacion === 'semana' ? 'selected' : ''}>Semana</option>
            <option value="mes" ${anaAgrupacion === 'mes' ? 'selected' : ''}>Mes</option>
          </select>
        </label>
        <label class="text-sm">Desde <input type="date" id="meli-ana-desde" value="${esc(anaDesde)}" aria-label="Fecha desde" /></label>
        <label class="text-sm">Hasta <input type="date" id="meli-ana-hasta" value="${esc(anaHasta)}" aria-label="Fecha hasta" /></label>
        <button type="button" class="btn btn-secondary" id="meli-ana-refresh">Actualizar analítica</button>
      </div>
      <div id="meli-ana-chart" class="mb-3"></div>
      <div class="card mb-3">
        <div class="card-header">
          <div>
            <h2>Alertas Operativas</h2>
            <span class="muted text-sm">Órdenes pagas sin cobro, sin venta creada, productos sin vincular y errores de sincronización. Sin fechas se muestran los últimos 30 días con datos.</span>
          </div>
        </div>
        <div class="actions" id="meli-analytics-alerts">
          <span class="badge badge-warn">Sin cobro asociado: ${analytics?.alertas?.sin_cobro_count || 0}</span>
          <span class="badge badge-warn">Sin venta creada: ${analytics?.alertas?.sin_venta_count || 0}</span>
          <span class="badge badge-warn">Requieren vincular producto: ${analytics?.alertas?.sin_vincular_count || 0}</span>
          <span class="badge badge-danger">Errores de sincronización: ${analytics?.alertas?.error_count || 0}</span>
          <span class="badge badge-warn">Sin stock para despachar: ${analytics?.alertas?.sin_stock_count || 0}</span>
        </div>
      </div>
      <div class="card mb-3">
        <div class="card-header"><h3 id="meli-ana-serie-title">Detalle diario</h3></div>
        <div id="meli-ana-serie-sheet"></div>
      </div>
      <div class="form-grid">
        <div class="card">
          <div class="card-header"><h3>Top Productos</h3></div>
          <div id="meli-ana-productos-sheet"></div>
        </div>
        <div class="card">
          <div class="card-header"><h3>Provincias y Envíos</h3></div>
          <div id="meli-ana-provincias-sheet" class="mb-3"></div>
          <div id="meli-ana-envios-sheet"></div>
        </div>
      </div>
    `;

    const ordenesTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Órdenes de Mercado Libre</h2>
            <span class="muted text-sm">Ventas sincronizadas desde Mercado Libre, vinculadas a Ventas y Cobros.</span>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary" id="meli-btn-retry-errors">Reprocesar errores</button>
            <button type="button" class="btn btn-secondary" id="meli-btn-ventas-historicas">Crear ventas históricas</button>
            <button type="button" class="btn btn-secondary" id="meli-btn-polling">Sincronizar Ventas Ahora</button>
          </div>
        </div>
        <div class="ve-toolbar-actions mb-md" id="meli-ord-pills">
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'all' ? 'active' : ''}" data-ord-pill="all">Todas (${ordCounts.all})</button>
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'unlinked' ? 'active' : ''}" data-ord-pill="unlinked">Requieren vincular (${ordCounts.unlinked})</button>
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'ready' ? 'active' : ''}" data-ord-pill="ready">Para despachar (${ordCounts.ready})</button>
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'shipped' ? 'active' : ''}" data-ord-pill="shipped">En camino (${ordCounts.shipped})</button>
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'delivered' ? 'active' : ''}" data-ord-pill="delivered">Entregadas (${ordCounts.delivered})</button>
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'cancelled' ? 'active' : ''}" data-ord-pill="cancelled">Canceladas (${ordCounts.cancelled})</button>
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'stock' ? 'active' : ''}" data-ord-pill="stock">Sin stock (${ordCounts.stock})</button>
          <button type="button" class="chip-toggle ${ordenQuickFilter === 'unbilled' ? 'active' : ''}" data-ord-pill="unbilled">Sin facturar (${ordCounts.unbilled})</button>
        </div>
        ${ordenes.length >= 200 ? '<p class="muted text-sm mb-md">Se muestran las últimas 200 órdenes sincronizadas. Sincronizá para traer las más recientes.</p>' : ''}
        <div class="form-grid mb-md">
          <label>Buscar orden / comprador / ítem
            <input type="text" id="meli-ord-search" value="${esc(ordenSearch)}" placeholder="Ej: 2000…, CAN800, FX 0001..." />
          </label>
          <label>Estado MeLi
            <select id="meli-ord-status">
              <option value="">Todos</option>
              <option value="paid" ${ordenStatusFilter === 'paid' ? 'selected' : ''}>Pagada</option>
              <option value="confirmed" ${ordenStatusFilter === 'confirmed' ? 'selected' : ''}>Confirmada</option>
              <option value="cancelled" ${ordenStatusFilter === 'cancelled' ? 'selected' : ''}>Cancelada</option>
            </select>
          </label>
          <label>Desde
            <input type="date" id="meli-ord-desde" value="${esc(ordenDesde)}" aria-label="Fecha desde" />
          </label>
          <label>Hasta
            <input type="date" id="meli-ord-hasta" value="${esc(ordenHasta)}" aria-label="Fecha hasta" />
          </label>
          <label>Estado Sync
            <select id="meli-ord-sync">
              <option value="">Todos</option>
              <option value="ok" ${ordenSyncFilter === 'ok' ? 'selected' : ''}>ok</option>
              <option value="pendiente" ${ordenSyncFilter === 'pendiente' ? 'selected' : ''}>pendiente</option>
              <option value="error" ${ordenSyncFilter === 'error' ? 'selected' : ''}>error</option>
            </select>
          </label>
        </div>
        <div id="meli-ordenes-table"></div>
      </div>
    `;

    const pubsTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Publicaciones y Variaciones</h2>
            <span class="muted text-sm">Publicaciones de Mercado Libre vinculadas por SKU o variación con tu stock y listas de precios.</span>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary" id="meli-btn-imp-pubs">Importar Publicaciones</button>
            <button type="button" class="btn btn-primary" id="meli-btn-sync-stock">Sincronizar Stock</button>
            <button type="button" class="btn" id="meli-btn-sync-precios">Sincronizar Precios</button>
          </div>
        </div>
        <div class="ve-toolbar-actions mb-md" id="meli-pub-pills">
          <button type="button" class="chip-toggle ${pubQuickFilter === 'all' ? 'active' : ''}" data-pub-pill="all">Todas (${pubCounts.all})</button>
          <button type="button" class="chip-toggle ${pubQuickFilter === 'unlinked' ? 'active' : ''}" data-pub-pill="unlinked">Sin vincular (${pubCounts.unlinked})</button>
          <button type="button" class="chip-toggle ${pubQuickFilter === 'linked' ? 'active' : ''}" data-pub-pill="linked">Vinculadas (${pubCounts.linked})</button>
          <button type="button" class="chip-toggle ${pubQuickFilter === 'active' ? 'active' : ''}" data-pub-pill="active">Activas (${pubCounts.active})</button>
          <button type="button" class="chip-toggle ${pubQuickFilter === 'paused' ? 'active' : ''}" data-pub-pill="paused">Pausadas (${pubCounts.paused})</button>
        </div>
        <div class="form-grid mb-md">
          <label>Buscar publicación / SKU / producto
            <input type="text" id="meli-pub-search" value="${esc(pubSearch)}" placeholder="Ej: MLA424..., 32143, Bruk..." />
          </label>
          <label>Estado MeLi
            <select id="meli-pub-status">
              <option value="">Todos</option>
              <option value="active" ${pubStatusFilter === 'active' ? 'selected' : ''}>active</option>
              <option value="paused" ${pubStatusFilter === 'paused' ? 'selected' : ''}>paused</option>
              <option value="closed" ${pubStatusFilter === 'closed' ? 'selected' : ''}>closed</option>
            </select>
          </label>
          <label>Vínculo ERP
            <select id="meli-pub-link">
              <option value="">Todos</option>
              <option value="unlinked" ${pubLinkFilter === 'unlinked' ? 'selected' : ''}>Sin vincular</option>
              <option value="linked" ${pubLinkFilter === 'linked' ? 'selected' : ''}>Vinculados</option>
            </select>
          </label>
        </div>
        <div id="meli-pubs-table"></div>
      </div>
    `;

    const logsTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Historial de sincronización</h2>
            <span class="muted text-sm">Últimos 200 eventos de sincronización y conexión con Mercado Libre.</span>
          </div>
        </div>
        <div id="meli-logs-table"></div>
      </div>
    `;

    const configTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Conexión y Sincronización</h2>
            <span class="muted text-sm">Conectá tu cuenta de Mercado Libre y configurá cómo se sincronizan ventas, stock y precios.</span>
          </div>
          <div class="actions">
            <button type="button" class="btn" id="meli-btn-devcenter">Crear App en MeLi</button>
            <button type="button" class="btn btn-secondary" id="meli-btn-oauth-connect">Conectar con Mercado Libre</button>
            <button type="button" class="btn" id="meli-btn-test">Probar Conexión</button>
          </div>
        </div>
        <div class="actions mb-md">
          <label class="text-sm">Cuenta
            <select id="meli-tienda-select" class="input">
              ${(tiendas || []).map(t => `<option value="${t.id}" ${String(selectedTiendaId || config.id || '') === String(t.id) ? 'selected' : ''}>${esc(t.nombre_tienda || ('Cuenta #' + t.id))}${Number(t.es_default) ? ' (principal)' : ''}</option>`).join('')}
            </select>
          </label>
          <button type="button" class="btn btn-secondary" id="meli-btn-nueva-cuenta">Agregar cuenta</button>
        </div>
        <form id="meli-config-form" class="form-grid config-form">
          <input type="hidden" name="tienda_id" value="${esc(String(config.id || selectedTiendaId || ''))}" />
          <div class="full"><h3 class="config-section-title">Conexión</h3></div>
          <label>Nombre de la cuenta
            <input type="text" name="nombre_tienda" value="${esc(config.nombre_tienda || 'Cuenta Principal')}" placeholder="Ej: Tienda principal" />
          </label>
          <label>ID de aplicación
            <input type="text" name="app_id" value="${esc(config.app_id || '')}" placeholder="123456789012345" />
          </label>
          <label>Clave secreta
            <div class="ve-toolbar-actions">
              <input type="password" name="client_secret" id="meli-client-secret" value="${esc(config.client_secret || '')}" placeholder="Secret Key" autocomplete="off" />
              <button type="button" class="btn btn-sm" id="meli-toggle-secret">Ver</button>
            </div>
          </label>
          <label>URL de retorno
            <input type="text" name="redirect_uri" value="${esc(config.redirect_uri || `${window.location.origin}/api/meli/oauth/callback`)}" />
          </label>
          <label>ID de vendedor
            <input type="number" name="seller_id" value="${esc(config.seller_id ? String(config.seller_id) : '')}" placeholder="Se completa al conectar" />
          </label>
          <div class="full"><h3 class="config-section-title">Importación automática</h3></div>
          <label>Frecuencia de consulta en minutos
            <input type="number" min="1" name="polling_intervalo_min" value="${esc(String(config.polling_intervalo_min || 5))}" />
          </label>
          <label>Traer pedidos desde
            <input type="date" name="fecha_corte_historico" value="${esc(String(config.fecha_corte_historico || '').slice(0, 10))}" />
            <span class="muted text-sm">Los pedidos anteriores a esta fecha se guardan como histórico: no generan venta, cobro ni movimiento de stock.</span>
          </label>
          <div class="full"><h3 class="config-section-title">Precios y stock</h3></div>
          <label>Depósito Stock
            <select name="ubicacion_stock_id">
              <option value="">-- Todos los depósitos --</option>
              ${(ubicaciones || []).filter(u => ['interna', 'dedicada', '', null, undefined].includes(u.tipo)).map(u => `<option value="${u.id}" ${Number(config.ubicacion_stock_id) === Number(u.id) ? 'selected' : ''}>${esc(u.parent_nombre ? `${u.parent_nombre} / ${u.nombre}` : u.nombre)}</option>`).join('')}
            </select>
          </label>
          <label>Lista de Precios
            <select name="lista_precio_id">
              <option value="">-- Precio Base --</option>
              ${(listasPrecios || []).map(l => `<option value="${l.id}" ${Number(config.lista_precio_id) === Number(l.id) ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}
            </select>
          </label>
          <label>Diario de Venta
            <select name="diario_venta_id">
              <option value="">-- Interno por defecto --</option>
              ${(diarios || []).filter(d => d.tipo === 'ventas').map(d => `<option value="${d.id}" ${Number(config.diario_venta_id) === Number(d.id) ? 'selected' : ''}>${esc(d.nombre)}</option>`).join('')}
            </select>
          </label>
          <label>Cuenta de Cobro (MercadoPago / Banco)
            <select name="cuenta_cobro_id">
              <option value="">-- Automático --</option>
              ${(cuentas || []).map(c => `<option value="${c.id}" ${Number(config.cuenta_cobro_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
            </select>
          </label>
          <label>Método de Pago
            <select name="metodo_pago_id">
              <option value="">-- Por defecto --</option>
              ${(metodosPago || []).map(m => `<option value="${m.id}" ${Number(config.metodo_pago_id) === Number(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
            </select>
          </label>
          <label class="switch-field"><input type="checkbox" name="es_default" ${Number(config.es_default ?? 1) ? 'checked' : ''} /> Cuenta principal</label>
          <div class="full"><h3 class="config-section-title">Automatizaciones</h3></div>
          <label class="switch-field"><input type="checkbox" name="activo" ${Number(config.activo) ? 'checked' : ''} /> Integración Activa</label>
          <label class="switch-field"><input type="checkbox" name="polling_activo" ${Number(config.polling_activo) ? 'checked' : ''} /> Sincronización Automática</label>
          <label class="switch-field"><input type="checkbox" name="auto_confirmar_ventas" ${Number(config.auto_confirmar_ventas) ? 'checked' : ''} /> Confirmar Ventas Pagas</label>
          <label class="switch-field"><input type="checkbox" name="auto_crear_cobros" ${Number(config.auto_crear_cobros) ? 'checked' : ''} /> Registrar Cobro Automático</label>
          <label class="switch-field"><input type="checkbox" name="auto_subir_factura_fiscal" ${Number(config.auto_subir_factura_fiscal) ? 'checked' : ''} /> Subir factura fiscal a Mercado Libre al emitir el CAE</label>
          <label class="switch-field"><input type="checkbox" name="reservar_al_ingresar" ${Number(config.reservar_al_ingresar) ? 'checked' : ''} /> Reservar stock al ingresar órdenes aún no pagadas (la venta nace al acreditarse el pago)</label>
          ${config.advertencia_doble_cobro_mp ? '<div class="full"><span class="badge badge-warn">Mercado Pago también crea cobros automáticos: pueden duplicarse</span></div>' : ''}
          <label class="switch-field"><input type="checkbox" name="sync_stock_auto" ${Number(config.sync_stock_auto) ? 'checked' : ''} /> Actualizar stock al vender</label>
          <label class="switch-field"><input type="checkbox" name="modo_mock" ${Number(config.modo_mock) ? 'checked' : ''} /> Modo de prueba</label>
          <div class="full modal-footer">
            <button type="submit" class="btn btn-primary">Guardar Configuración</button>
          </div>
        </form>
        <div class="form-grid mt-md">
          <label class="full">Vincular con código manual
            <div class="actions">
              <input type="text" id="meli-manual-code" placeholder="Pegá el parámetro code=TG-..." />
              <button type="button" class="btn btn-secondary" id="meli-btn-exchange-code">Vincular Código</button>
            </div>
          </label>
        </div>
      </div>
    `;

    mountPageView(root, {
      actions: [{
        label: 'Sincronizar todo', primary: true,
        onClick: async () => {
          try {
            toast('Sincronizando todo con Mercado Libre…');
            const res = await api('/api/meli/sync/todo', { method: 'POST', body: JSON.stringify({ tienda_id: selectedTiendaId || undefined }) });
            const errores = Object.entries(res || {}).filter(([, v]) => v && v.error).map(([k]) => k);
            toast(errores.length ? `Sincronización con errores en: ${errores.join(', ')}` : 'Sincronización completa', !errores.length ? false : true, errores.length ? true : false);
            await renderMeliView();
          } catch (err) { toast(err.message, true); }
        },
      }],
      title: 'Mercado Libre (MLA)',
      subtitle: 'Sincronización automática de ventas, envíos, publicaciones y stock con Mercado Libre.',
      kpiHtml,
      activeTab,
      onTabChange: (tabId) => { activeTab = tabId; },
      tabs: [
        { id: 'analitica', label: 'Analítica', html: analiticaTabHtml },
        { id: 'ordenes', label: 'Órdenes', badge: ordenes.length, html: ordenesTabHtml },
        { id: 'publicaciones', label: 'Publicaciones', badge: publicaciones.length, html: pubsTabHtml },
        { id: 'logs', label: 'Historial', badge: logs.length, html: logsTabHtml },
        { id: 'config', label: 'Configuración', html: configTabHtml },
      ],
      onAfterMount: () => {
        const deltaSub = (ana) => {
          const pct = ana?.comparativo?.variacion_pct;
          if (pct === null || pct === undefined) return 'Sin datos del período anterior';
          const n = Number(pct);
          const ant = ana?.comparativo?.total_anterior;
        return `${n > 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')}% vs período anterior${ant !== undefined ? ` · Ant: ${fmtMoney(ant)}` : ''}`;
        };

        const renderAnalyticsSection = (ana) => {
          const k = ana?.kpis || {};
          renderKpiStrip(root.querySelector('#meli-analytics-kpis'), [
            { label: 'Facturación MeLi', value: fmtMoney(k.facturacion_total || 0), tone: 'primary', sub: deltaSub(ana) },
            { label: 'Órdenes pagas', value: fmtNum(k.ordenes_pagas || 0), sub: `${fmtNum(k.total_ordenes || 0)} totales` },
            { label: 'Ticket promedio', value: fmtMoney(k.ticket_promedio || 0) },
            { label: 'Cobradas', value: fmtNum(k.cobrados_count || 0), sub: `Comisiones: ${fmtMoney(k.comisiones_total || 0)}` },
          ]);
          const alertsHost = root.querySelector('#meli-analytics-alerts');
          if (alertsHost) {
            const a = ana?.alertas || {};
            alertsHost.innerHTML = `
              <span class="badge badge-warn">Sin cobro asociado: ${a.sin_cobro_count || 0}</span>
              <span class="badge badge-warn">Sin venta creada: ${a.sin_venta_count || 0}</span>
              <span class="badge badge-warn">Requieren vincular producto: ${a.sin_vincular_count || 0}</span>
              <span class="badge badge-danger">Errores de sincronización: ${a.error_count || 0}</span>
              <span class="badge badge-warn">Sin stock para despachar: ${a.sin_stock_count || 0}</span>`;
          }
          {
            const dEl = root.querySelector('#meli-ana-desde');
            const hEl = root.querySelector('#meli-ana-hasta');
            if (dEl && ana?.rango?.desde && document.activeElement !== dEl) dEl.value = ana.rango.desde;
            if (hEl && ana?.rango?.hasta && document.activeElement !== hEl) hEl.value = ana.rango.hasta;
          }
          const agrActiva = ana?.agrupacion || anaAgrupacion;
          const tituloPeriodo = agrActiva === 'mes' ? 'mensual' : agrActiva === 'semana' ? 'semanal' : 'diaria';
          const labelPeriodo = (r) => {
            const f = String(r.fecha || '');
            if (agrActiva === 'mes') return `${f.slice(5, 7)}/${f.slice(0, 4)}`;
            return fmtDateAr(r.fecha) || r.fecha;
          };
          const serieRows = ana?.serie || ana?.serie_diaria || [];
          const serieTitleEl = root.querySelector('#meli-ana-serie-title');
          if (serieTitleEl) serieTitleEl.textContent = `Detalle ${tituloPeriodo}`;
          const chartSeries = serieRows.map(r => ({
            label: labelPeriodo(r),
            entradas: Number(r.facturacion || 0),
            salidas: Number(r.comisiones || 0) + Number(r.envios || 0),
          }));
          renderComboFlowChart(root.querySelector('#meli-ana-chart'), {
            series: chartSeries,
            formatValue: (v) => fmtMoney(v),
            title: `Evolución ${tituloPeriodo} de facturación`,
            subtitle: 'Barras por período: facturación (+) y comisiones + envíos (−).',
            legendEntradas: 'Facturación (+)',
            legendSalidas: 'Comisiones y envíos (−)',
            showSaldoLine: false,
            showProjectionLegend: false,
            showMinLine: false,
            emptyText: 'Sin datos en el período seleccionado.',
          });
          renderDataTable(root.querySelector('#meli-ana-serie-sheet'), {
            rows: serieRows.slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))),
            selectable: false,
            paginate: true,
            pageSize: 15,
            emptyText: 'Sin datos en el período seleccionado.',
            exportFilename: `detalle-${agrActiva}-meli.csv`,
            columns: [
              { key: 'fecha', label: agrActiva === 'dia' ? 'Fecha' : 'Período', width: 115, render: r => esc(labelPeriodo(r)) },
              { key: 'count', label: 'Órdenes', width: 90, align: 'right' },
              { key: 'facturacion', label: 'Facturación', width: 130, align: 'right', render: r => fmtMoney(r.facturacion) },
              { key: 'comisiones', label: 'Comisiones', width: 115, align: 'right', render: r => fmtMoney(r.comisiones) },
              { key: 'envios', label: 'Envíos', width: 110, align: 'right', render: r => fmtMoney(r.envios) },
            ],
          });
          renderSpreadsheetTable(root.querySelector('#meli-ana-productos-sheet'), {
            rows: ana?.top_productos || [],
            compact: true,
            readOnly: true,
            columns: [
              { key: 'sku', label: 'SKU', width: 110 },
              { key: 'nombre', label: 'Producto', width: 220 },
              { key: 'cantidad', label: 'Unid.', width: 70, align: 'right' },
              { key: 'importe', label: 'Importe', width: 110, align: 'right', render: r => fmtMoney(r.importe) },
            ],
          });
          renderSpreadsheetTable(root.querySelector('#meli-ana-provincias-sheet'), {
            rows: ana?.por_provincia || [],
            compact: true,
            readOnly: true,
            columns: [
              { key: 'provincia', label: 'Provincia', width: 200 },
              { key: 'count', label: 'Órdenes', width: 80, align: 'right' },
              { label: 'Total', width: 110, align: 'right', render: r => fmtMoney(r.total) },
            ],
          });
          renderSpreadsheetTable(root.querySelector('#meli-ana-envios-sheet'), {
            rows: ana?.por_envio || [],
            compact: true,
            readOnly: true,
            columns: [
              { key: 'metodo', label: 'Logística', width: 200 },
              { key: 'count', label: 'Órdenes', width: 80, align: 'right' },
              { label: 'Costo envío', width: 110, align: 'right', render: r => fmtMoney(r.total) },
            ],
          });
        };
        renderAnalyticsSection(analytics);
        const cargarAnaliticaMeli = async () => {
          const params = new URLSearchParams();
          if (selectedTiendaId) params.set('tienda_id', selectedTiendaId);
          params.set('agrupacion', anaAgrupacion);
          if (anaDiasPreset) params.set('dias', anaDiasPreset);
          if (anaDesde) params.set('desde', anaDesde);
          if (anaHasta) params.set('hasta', anaHasta);
          const qsStr = params.toString();
          const fresh = await api(`/api/meli/analytics${qsStr ? `?${qsStr}` : ''}`).catch(() => null);
          if (fresh) renderAnalyticsSection(fresh);
        };
        root.querySelector('#meli-ana-refresh')?.addEventListener('click', cargarAnaliticaMeli);
        root.querySelector('#meli-ana-agrupacion')?.addEventListener('change', (e) => { anaAgrupacion = e.target.value; localStorage.setItem('meli_ana_agrupacion', anaAgrupacion); cargarAnaliticaMeli(); });
        root.querySelector('#meli-ana-dias')?.addEventListener('change', (e) => {
          anaDiasPreset = e.target.value;
          localStorage.setItem('meli_ana_dias', anaDiasPreset);
          if (anaDiasPreset) {
            anaDesde = ''; anaHasta = '';
            const dEl = root.querySelector('#meli-ana-desde');
            const hEl = root.querySelector('#meli-ana-hasta');
            if (dEl) dEl.value = '';
            if (hEl) hEl.value = '';
          }
          cargarAnaliticaMeli();
        });
        const limpiarPresetMeli = () => {
          if (!anaDiasPreset) return;
          anaDiasPreset = '';
          localStorage.setItem('meli_ana_dias', '');
          const sEl = root.querySelector('#meli-ana-dias');
          if (sEl) sEl.value = '';
        };
        root.querySelector('#meli-ana-desde')?.addEventListener('change', (e) => { anaDesde = e.target.value; limpiarPresetMeli(); cargarAnaliticaMeli(); });
        root.querySelector('#meli-ana-hasta')?.addEventListener('change', (e) => { anaHasta = e.target.value; limpiarPresetMeli(); cargarAnaliticaMeli(); });

        const ordHost = root.querySelector('#meli-ordenes-table');
        const renderOrdenesTable = () => {
          if (!ordHost) return;
          const q = ordenSearch.trim().toLowerCase();
          const filtered = ordenes.filter((r) => {
            const sum = getOrderSummary(r);
            if (ordenQuickFilter === 'unlinked' && !sum.needsLinkAction) return false;
            if (ordenQuickFilter === 'stock' && Number(r.has_backorder) !== 1) return false;
            if (ordenQuickFilter === 'unbilled' && r.estado_facturacion !== 'Pendiente') return false;
            if (ordenQuickFilter === 'ready' && String(r.shipping_status || '').toLowerCase() !== 'ready_to_ship') return false;
            if (ordenQuickFilter === 'shipped' && String(r.shipping_status || '').toLowerCase() !== 'shipped') return false;
            if (ordenQuickFilter === 'delivered' && String(r.shipping_status || '').toLowerCase() !== 'delivered') return false;
            if (ordenQuickFilter === 'cancelled' && String(r.status || '').toLowerCase() !== 'cancelled') return false;
            if (ordenStatusFilter && String(r.status || '').toLowerCase() !== ordenStatusFilter) return false;
            if (ordenSyncFilter && String(r.sync_estado || '').toLowerCase() !== ordenSyncFilter) return false;
            const fechaOrd = String(r.date_created || '').slice(0, 10);
            if (ordenDesde && fechaOrd < ordenDesde) return false;
            if (ordenHasta && fechaOrd > ordenHasta) return false;
            if (!q) return true;
            const itemsTxt = sum.items.map(oi => `${oi.item?.title || ''} ${oi.item?.seller_sku || ''}`).join(' ');
            const haystack = `${r.meli_order_id || ''} ${r.pack_id || ''} ${getOrderBuyerLabel(r)} ${sum.locality} ${r.venta_numero || ''} ${r.cobro_numero || ''} ${itemsTxt}`.toLowerCase();
            return haystack.includes(q);
          });

          renderDataTable(ordHost, {
            rows: filtered,
            emptyText: ordenes.length ? 'No hay órdenes que coincidan con el filtro.' : 'No hay órdenes sincronizadas de Mercado Libre.',
            columns: [
              {
                label: 'Orden / Fecha',
                render: r => `<code>#${esc(r.meli_order_id)}</code><div class="muted text-sm">${esc(String(r.date_created || '').slice(0, 10) || '-')}${r.pack_id ? ` · Pack #${esc(r.pack_id)}` : ''}</div>`,
              },
              {
                label: 'Cuenta',
                render: r => esc(tiendaNombre(r.tienda_id)),
              },
              {
                label: 'Comprador',
                render: r => {
                  const sum = getOrderSummary(r);
                  return `<div>${esc(getOrderBuyerLabel(r))}</div>${sum.locality ? `<div class="muted text-sm">${esc(sum.locality)}</div>` : ''}`;
                },
              },
              {
                label: 'Ítems',
                render: r => {
                  const sum = getOrderSummary(r);
                  const extra = sum.items.length > 1 ? ` <span class="badge badge-muted">+${sum.items.length - 1}</span>` : '';
                  const warn = sum.needsLinking
                    ? (sum.isPaid
                      ? ' <div><span class="badge badge-parcial">Vincular producto</span></div>'
                      : ' <div><span class="badge badge-muted">Impaga: se vincula al cobrar</span></div>')
                    : '';
                  return `<div>${esc(sum.firstTitle)}${extra}</div>${warn}`;
                },
              },
              {
                label: 'Logística',
                render: r => {
                  const sum = getOrderSummary(r);
                  return `${logisticBadge(sum.logisticType)} ${estadoBadge(r.shipping_status || '-')}`;
                },
              },
              {
                label: 'Total / Neto',
                align: 'right',
                render: r => {
                  const sum = getOrderSummary(r);
                  return `<div>${fmtMoney(r.total_amount || 0)}</div><div class="muted text-sm">Neto: ${fmtMoney(sum.netAmount)}</div>`;
                },
              },
              {
                label: 'Venta / Cobro',
                render: r => {
                  const ventaHtml = r.venta_id
                    ? `<a href="/ventas/${r.venta_id}" data-link class="link-primary">${esc(r.venta_numero || `#${r.venta_id}`)}</a> ${estadoBadge(r.venta_estado || r.sync_estado)}`
                    : estadoBadge(r.sync_estado);
                  const cobroHtml = r.cobro_numero ? `<div class="muted text-sm">${esc(r.cobro_numero)}</div>` : '';
                  const factHtml = `<div class="muted text-sm">${r.estado_facturacion === 'Facturada' ? 'Facturada' : 'Sin facturar'} · ${esc(r.estado_entrega || '')}${Number(r.reserva_activa) === 1 ? ' · <span class="badge badge-info">Reservado</span>' : ''}</div>`;
                  return `${ventaHtml}${cobroHtml}${factHtml}`;
                },
              },
              {
                label: 'Acciones',
                align: 'center',
                render: r => `<div class="actions">${renderActionBtn({ icon: 'view', title: 'Ver detalle de la orden', attrs: { 'data-ver-orden': r.id } })}</div>`,
              },
            ],
          });

          ordHost.querySelectorAll('[data-ver-orden]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const ord = ordenes.find(o => Number(o.id) === Number(btn.dataset.verOrden));
              if (!ord) return;
              const sum = getOrderSummary(ord);
              const raw = parseJsonSafe(ord.raw_json, {});
              const biWrap = parseJsonSafe(ord.billing_info_json, {});
              const bi = biWrap?.buyer?.billing_info || biWrap?.billing_info || biWrap || {};
              const add = Array.isArray(bi.additional_info) ? bi.additional_info : [];
              const getAdd = (t) => add.find(x => x.type === t)?.value || '';
              const ship = parseJsonSafe(ord.shipping_json, {});
              const recv = ship.receiver_address || raw.shipping?.receiver_address || {};
              const docNum = bi.identification?.number || getAdd('DOC_NUMBER') || raw.buyer?.billing_info?.doc_number || ord.contacto_cuit || '';
              const docType = bi.identification?.type || getAdd('DOC_TYPE') || raw.buyer?.billing_info?.doc_type || ord.contacto_tipo_documento || 'DNI';
              const items = sum.items;

              const modal = createModal({
                title: `Orden Mercado Libre #${esc(ord.meli_order_id)}`,
                size: 'lg',
                bodyHtml: `
                  <div class="form-grid mb-md">
                    <div><strong>Fecha:</strong> ${esc(String(ord.date_created || '').slice(0, 19).replace('T', ' ') || '-')}</div>
                    <div><strong>Estado / Envío:</strong> ${estadoBadge(ord.status)} ${logisticBadge(sum.logisticType)} ${estadoBadge(ord.shipping_status || '-')}</div>
                    <div><strong>Comprador:</strong> ${esc(getOrderBuyerLabel(ord))} ${raw.buyer?.nickname ? `(${esc(raw.buyer.nickname)})` : ''}</div>
                    <div><strong>Documento (billing_info):</strong> ${docNum ? `${esc(docType)} ${esc(docNum)}` : '<span class="muted">No devuelto por MeLi</span>'}</div>
                    <div><strong>Dirección envío:</strong> ${esc(recv.address_line || [recv.street_name, recv.street_number].filter(Boolean).join(' ') || '-')}</div>
                    <div><strong>Localidad / Provincia:</strong> ${esc([recv.city?.name, recv.state?.name, recv.zip_code].filter(Boolean).join(', ') || '-')}</div>
                    <div><strong>Venta ERP:</strong> ${ord.venta_id ? `<a href="/ventas/${ord.venta_id}" data-link class="link-primary">${esc(ord.venta_numero || `#${ord.venta_id}`)}</a>` : '-'}</div>
                    <div><strong>Cobro ERP:</strong> ${ord.cobro_id ? `<a href="/tesoreria/cobros" data-link class="link-primary">${esc(ord.cobro_numero || `#${ord.cobro_id}`)}</a>` : (ord.venta_id ? 'Venta sin cobro registrado' : '-')}</div>
                    <div><strong>Conciliación con Mercado Pago:</strong> ${ord.cobro_id ? 'Cobro registrado (vinculable desde Mercado Pago)' : (ord.venta_id ? 'Pendiente de cobro' : 'Sin venta')}</div>
                    ${ord.sync_error ? `<div><strong>Aviso de sincronización:</strong> ${esc(ord.sync_error)}</div>` : ''}
                    <div><strong>Factura fiscal:</strong> ${ord.factura_meli_documento_id ? `Subida el ${esc(String(ord.factura_meli_subida_at || '').slice(0, 10))} · comprobante ${ord.factura_meli_venta_id ? `<a href="/ventas/${ord.factura_meli_venta_id}" data-link class="link-primary">${esc(ord.factura_subida_numero || ord.fiscal_numero || `#${ord.factura_meli_venta_id}`)}</a>` : '-'}` : (ord.fiscal_numero && ord.fiscal_cae ? `${esc(ord.fiscal_numero)} generada, sin subir` : (ord.venta_caracter === 'fiscal' && ord.venta_cae ? `${esc(ord.venta_numero || '')} generada, sin subir` : 'Sin factura fiscal generada'))}</div>
                    <div><strong>Nota de crédito:</strong> ${ord.nota_credito_id ? `<a href="/ventas/${ord.nota_credito_id}" data-link class="link-primary">${esc(ord.nota_credito_numero || `#${ord.nota_credito_id}`)}</a> · ${esc(ord.nota_credito_estado || '-')}${ord.nota_credito_cae ? ' · Con CAE' : ''}` : '-'}</div>
                    <div><strong>Total / Comisión / Neto:</strong> ${fmtMoney(ord.total_amount || 0)} · Com. ${fmtMoney(sum.totalSaleFee)} · <strong>Neto ${fmtMoney(sum.netAmount)}</strong></div>
                  </div>
                  <div class="card">
                    <div class="card-header"><strong>Ítems de la orden (${items.length})</strong></div>
                    <div id="meli-ord-det-items"></div>
                  </div>
                `,
                footerHtml: `${ord.venta_id ? '<button type="button" class="btn btn-secondary" id="meli-det-desvincular">Marcar no facturado</button>' : '<button type="button" class="btn btn-primary" id="meli-det-crear-venta">Crear venta</button>'}${Number(ord.reserva_operacion_id) && !ord.venta_id ? '<button type="button" class="btn btn-secondary" id="meli-det-liberar-reserva">Liberar reserva</button>' : ''}${ord.factura_meli_documento_id ? '<button type="button" class="btn btn-danger" id="meli-det-bajar-factura">Bajar factura de MeLi</button>' : ((ord.fiscal_numero && ord.fiscal_cae) || (ord.venta_caracter === 'fiscal' && ord.venta_cae) ? '<button type="button" class="btn btn-primary" id="meli-det-subir-factura">Subir factura fiscal</button>' : '')}<button type="button" class="btn btn-secondary" data-modal-close>Cerrar</button>`,
                onMount: (el) => {
                  el.querySelector('#meli-det-subir-factura')?.addEventListener('click', async (ev) => {
                    const btn = ev.currentTarget;
                    btn.disabled = true;
                    try {
                      const res = await api(`/api/meli/ordenes/${ord.id}/factura-fiscal/subir`, { method: 'POST', body: {} });
                      toast(res?.ya_subido ? 'La factura fiscal ya estaba subida a Mercado Libre' : 'Factura fiscal subida a Mercado Libre');
                      modal.close();
                      state = await loadAll();
                      draw();
                    } catch (err) {
                      toast(err.message || 'No se pudo subir la factura fiscal', 'error');
                    } finally {
                      btn.disabled = false;
                    }
                  });
                  el.querySelector('#meli-det-bajar-factura')?.addEventListener('click', async (ev) => {
                    if (!(await showConfirmModal('¿Bajar el comprobante fiscal de esta orden en Mercado Libre? El comprador dejará de verlo en el detalle de la compra.'))) return;
                    const btn = ev.currentTarget;
                    btn.disabled = true;
                    try {
                      await api(`/api/meli/ordenes/${ord.id}/factura-fiscal/bajar`, { method: 'POST', body: {} });
                      toast('Comprobante fiscal bajado de Mercado Libre');
                      modal.close();
                      state = await loadAll();
                      draw();
                    } catch (err) {
                      toast(err.message || 'No se pudo bajar la factura fiscal', 'error');
                    } finally {
                      btn.disabled = false;
                    }
                  });
                  el.querySelector('#meli-det-crear-venta')?.addEventListener('click', async (ev) => {
                    const btn = ev.currentTarget;
                    btn.disabled = true;
                    try {
                      const res = await api(`/api/meli/ordenes/${ord.id}/crear-venta`, { method: 'POST', body: {} });
                      if (res?.venta_id) {
                        toast(res.created ? 'Venta creada desde la orden' : 'Orden reconciliada con su venta', 'success');
                        modal.close();
                        state = await loadAll();
                        draw();
                      } else {
                        toast('La orden quedó sin venta: revisá la vinculación de productos.', 'error');
                      }
                    } catch (err) {
                      toast(err.message || 'No se pudo crear la venta', 'error');
                    } finally {
                      btn.disabled = false;
                    }
                  });
                  el.querySelector('#meli-det-desvincular')?.addEventListener('click', async () => {
                    if (!(await showConfirmModal('Se desvincula la venta anulada de esta orden para poder re-facturarla. ¿Continuar?'))) return;
                    try {
                      await api(`/api/meli/ordenes/${ord.id}/desvincular-venta`, { method: 'POST', body: {} });
                      toast('Orden marcada no facturada: ya podés crear la venta otra vez.', 'success');
                      modal.close();
                      state = await loadAll();
                      draw();
                    } catch (err) { toast(err.message || 'No se pudo desvincular', 'error'); }
                  });
                  el.querySelector('#meli-det-liberar-reserva')?.addEventListener('click', async () => {
                    try {
                      await api(`/api/meli/ordenes/${ord.id}/liberar-reserva`, { method: 'POST', body: {} });
                      toast('Reserva liberada.', 'success');
                      modal.close();
                      state = await loadAll();
                      draw();
                    } catch (err) { toast(err.message || 'No se pudo liberar la reserva', 'error'); }
                  });
                  renderDataTable(el.querySelector('#meli-ord-det-items'), {
                    rows: items,
                    emptyText: 'Sin ítems registrados.',
                    columns: [
                      { label: 'Producto', render: oi => esc(oi.item?.title || '-') },
                      { label: 'SKU', render: oi => `<code>${esc(oi.item?.seller_sku || oi.item?.seller_custom_field || '-')}</code>` },
                      { label: 'Cant.', align: 'right', render: oi => fmtNum(oi.quantity || 1) },
                      { label: 'Precio Unit.', align: 'right', render: oi => fmtMoney(oi.unit_price || 0) },
                      { label: 'Comisión MeLi', align: 'right', render: oi => fmtMoney(Number(oi.sale_fee || 0) * Number(oi.quantity || 1)) },
                      { label: 'Subtotal', align: 'right', render: oi => fmtMoney(Number(oi.quantity || 1) * Number(oi.unit_price || 0)) },
                    ],
                  });
                  el.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', () => modal.close()));
                  el.querySelectorAll('[data-link]').forEach(a => a.addEventListener('click', () => modal.close()));
                },
              });
            });
          });
        };

        if (ordHost) {
          renderOrdenesTable();
          root.querySelectorAll('[data-ord-pill]').forEach((btn) => {
            btn.addEventListener('click', () => {
              ordenQuickFilter = btn.dataset.ordPill;
              root.querySelectorAll('[data-ord-pill]').forEach(b => {
                b.classList.toggle('active', b.dataset.ordPill === ordenQuickFilter);
              });
              renderOrdenesTable();
            });
          });
          root.querySelector('#meli-ord-desde')?.addEventListener('change', (e) => { ordenDesde = e.target.value; renderOrdenesTable(); });
          root.querySelector('#meli-ord-hasta')?.addEventListener('change', (e) => { ordenHasta = e.target.value; renderOrdenesTable(); });
          root.querySelector('#meli-ord-search')?.addEventListener('input', (e) => {
            ordenSearch = e.target.value;
            renderOrdenesTable();
          });
          root.querySelector('#meli-ord-status')?.addEventListener('change', (e) => {
            ordenStatusFilter = e.target.value;
            renderOrdenesTable();
          });
          root.querySelector('#meli-ord-sync')?.addEventListener('change', (e) => {
            ordenSyncFilter = e.target.value;
            renderOrdenesTable();
          });
        }

        const pubHost = root.querySelector('#meli-pubs-table');
        const renderPubsTable = () => {
          if (!pubHost) return;
          const q = pubSearch.trim().toLowerCase();
          const filteredPubs = publicaciones.filter((r) => {
            if (pubQuickFilter === 'unlinked' && r.producto_id) return false;
            if (pubQuickFilter === 'linked' && !r.producto_id) return false;
            if (pubQuickFilter === 'active' && String(r.status || '').toLowerCase() !== 'active') return false;
            if (pubQuickFilter === 'paused' && String(r.status || '').toLowerCase() !== 'paused') return false;
            if (pubStatusFilter && String(r.status || '').toLowerCase() !== pubStatusFilter) return false;
            if (pubLinkFilter === 'linked' && !r.producto_id) return false;
            if (pubLinkFilter === 'unlinked' && r.producto_id) return false;
            if (!q) return true;
            const haystack = `${r.meli_item_id || ''} ${r.titulo || ''} ${r.sku || ''} ${r.local_sku || ''} ${r.local_nombre || ''} ${r.plantilla_nombre || ''}`.toLowerCase();
            return haystack.includes(q);
          });

          renderDataTable(pubHost, {
            rows: filteredPubs,
            emptyText: publicaciones.length ? 'No hay publicaciones que coincidan con el filtro.' : 'No hay publicaciones importadas.',
            columns: [
              {
                label: 'Publicación',
                render: r => {
                  const meta = getPubMeta(r);
                  const codeHtml = r.permalink
                    ? `<a href="${esc(r.permalink)}" target="_blank" rel="noopener noreferrer" class="link-primary"><code>${esc(r.meli_item_id)}</code></a>`
                    : `<code>${esc(r.meli_item_id)}</code>`;
                  return `<div><strong>${esc(r.titulo || '-')}</strong></div><div class="actions">${codeHtml} ${estadoBadge(r.status)} ${meta.listingBadge} ${logisticBadge(meta.logisticType)}</div>`;
                },
              },
              {
                label: 'SKU',
                render: r => `<code>${esc(r.sku || '-')}</code>${r.local_sku && r.local_sku !== r.sku ? `<div class="muted text-sm">ERP: ${esc(r.local_sku)}</div>` : ''}`,
              },
              {
                label: 'Precio',
                align: 'right',
                render: r => fmtMoney(r.precio || 0),
              },
              {
                label: 'Stock MeLi',
                align: 'right',
                render: r => {
                  const meta = getPubMeta(r);
                  return `<div>${fmtNum(r.available_quantity || 0)} u.</div><div class="muted text-sm">${fmtNum(meta.soldQty)} vend.</div>`;
                },
              },
              {
                label: 'Producto ERP',
                width: 250,
                exportValue: r => r.local_nombre || r.plantilla_nombre || '',
                render: r => `<div class="meli-vinc-cell${r.producto_id ? '' : ' vinc-pendiente'}" data-meli-vinc-row="${r.id}"><div class="meli-vinc-combo"></div></div>`,
              },
              {
                label: 'Acciones',
                align: 'center',
                render: r => {
                  const unlinkBtn = r.producto_id
                    ? renderActionBtn({ icon: 'cancel', title: 'Desvincular producto', variant: 'danger', attrs: { 'data-desvincular-pub': r.id } })
                    : '';
                  return `<div class="actions">${renderActionBtn({ icon: 'pay', title: 'Simular cargo', attrs: { 'data-cargo-pub': r.id } })}${unlinkBtn}</div>`;
                },
              },
            ],
          });

          pubHost.querySelectorAll('[data-cargo-pub]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const pub = publicaciones.find(p => Number(p.id) === Number(btn.dataset.cargoPub));
              if (!pub) return;
              const modal = createModal({
                title: `Cargo por vender · ${esc(pub.meli_item_id)}`,
                bodyHtml: `
                  <p class="muted text-sm mb-2">${esc(pub.titulo || '')}</p>
                  <div class="form-grid mb-md">
                    <label class="full">Precio para simular (ARS)
                      <div class="actions">
                        <input type="number" min="1" step="any" id="meli-cargo-price" value="${esc(String(pub.precio || 0))}" />
                        <button type="button" class="btn btn-primary" id="meli-cargo-calc">Calcular</button>
                      </div>
                    </label>
                  </div>
                  <div id="meli-cargo-result" class="card">Consultando Mercado Libre...</div>
                `,
                footerHtml: '<button type="button" class="btn btn-secondary" data-modal-close>Cerrar</button>',
                onMount: (el) => {
                  el.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', () => modal.close()));
                  const priceEl = el.querySelector('#meli-cargo-price');
                  const resEl = el.querySelector('#meli-cargo-result');
                  const runCalc = async () => {
                    const p = Number(priceEl?.value || 0);
                    if (!(p > 0)) {
                      resEl.innerHTML = '<span class="muted">Ingresá un precio mayor a 0.</span>';
                      return;
                    }
                    resEl.innerHTML = '<span class="muted">Consultando Mercado Libre...</span>';
                    try {
                      const data = await api(`/api/meli/publicaciones/${pub.id}/cargo?price=${encodeURIComponent(p)}`);
                      resEl.innerHTML = `
                        <div class="form-grid">
                          <div><strong>Tipo publicación:</strong> ${esc(data.listing_type_name || data.listing_type_id)}</div>
                          <div><strong>Comisión (%):</strong> ${fmtNum(data.percentage_fee || 0)}%</div>
                          <div><strong>Costo fijo / envío:</strong> ${fmtMoney(data.fixed_fee || 0)}</div>
                          <div><strong>Financiación:</strong> ${fmtMoney(data.financing_fee || 0)}</div>
                          <div><strong>Cargo total MeLi:</strong> <strong>${fmtMoney(data.sale_fee_amount || 0)}</strong></div>
                          <div><strong>Neto estimado:</strong> <strong>${fmtMoney(data.net_amount || 0)}</strong></div>
                        </div>
                      `;
                    } catch (err) {
                      resEl.innerHTML = `<span class="badge badge-danger">${esc(err.message)}</span>`;
                    }
                  };
                  el.querySelector('#meli-cargo-calc')?.addEventListener('click', runCalc);
                  runCalc();
                },
              });
            });
          });

          pubHost.querySelectorAll('[data-desvincular-pub]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const pubId = Number(btn.dataset.desvincularPub);
              try {
                await api(`/api/meli/publicaciones/${pubId}/vincular`, { method: 'DELETE' });
                toast('Publicación desvinculada');
                state = await loadAll();
                draw();
              } catch (err) {
                toast(err.message, true);
              }
            });
          });

          // Vínculo inline: combo buscable en la celda; al elegir guarda al instante.
          cleanupOrphanComboMenus();
          const productoItemsInline = (productos || []).map(p => ({
            value: String(p.id),
            label: `${p.sku ? `${p.sku} · ` : ''}${p.nombre || `Producto #${p.id}`}`,
            sublabel: p.nombre || '',
          }));
          pubHost.querySelectorAll('[data-meli-vinc-row]').forEach((cell) => {
            cell.addEventListener('mousedown', (e) => e.stopPropagation());
            const pub = publicaciones.find(r => String(r.id) === cell.dataset.meliVincRow);
            if (!pub) return;
            mountCombobox(cell.querySelector('.meli-vinc-combo'), {
              items: productoItemsInline,
              value: pub.producto_id ? String(pub.producto_id) : '',
              placeholder: 'Buscar y vincular…',
              onSelect: async (item) => {
                if (!item) return;
                const productoId = Number(item.value);
                if (!productoId || productoId === Number(pub.producto_id || 0)) return;
                try {
                  await api(`/api/meli/publicaciones/${pub.id}/vincular`, {
                    method: 'PUT',
                    body: JSON.stringify({ producto_id: productoId }),
                  });
                  toast('Publicación vinculada correctamente');
                  state = await loadAll();
                  draw();
                } catch (err) {
                  toast(err.message, true);
                  renderPubsTable();
                }
              },
            });
          });
        };

        if (pubHost) {
          renderPubsTable();
          root.querySelectorAll('[data-pub-pill]').forEach((btn) => {
            btn.addEventListener('click', () => {
              pubQuickFilter = btn.dataset.pubPill;
              root.querySelectorAll('[data-pub-pill]').forEach(b => {
                b.classList.toggle('active', b.dataset.pubPill === pubQuickFilter);
              });
              renderPubsTable();
            });
          });
          root.querySelector('#meli-pub-search')?.addEventListener('input', (e) => {
            pubSearch = e.target.value;
            renderPubsTable();
          });
          root.querySelector('#meli-pub-status')?.addEventListener('change', (e) => {
            pubStatusFilter = e.target.value;
            renderPubsTable();
          });
          root.querySelector('#meli-pub-link')?.addEventListener('change', (e) => {
            pubLinkFilter = e.target.value;
            renderPubsTable();
          });
        }

        const logHost = root.querySelector('#meli-logs-table');
        if (logHost) {
          renderDataTable(logHost, {
            rows: logs,
            emptyText: 'Sin logs registrados.',
            columns: [
              { label: 'Fecha', render: r => esc(r.created_at || '-') },
              { label: 'Dirección', render: r => `<span class="badge badge-muted">${esc(r.direccion)}</span>` },
              { label: 'Entidad', render: r => esc(r.entidad || '-') },
              { label: 'Estado', render: r => estadoBadge(r.estado) },
              { label: 'Mensaje', render: r => esc(r.mensaje || '-') },
            ],
          });
        }

        const runAction = (sel, url, body, okMsg) => {
          root.querySelector(sel)?.addEventListener('click', async () => {
            try {
              const res = await api(url, { method: 'POST', body: JSON.stringify(body || {}) });
              if (res?.skipped && res.reason === 'inactive') {
                toast('Activá "Integración Activa" y "Sincronización Automática" en Configuración para sincronizar.', true);
                return;
              }
              const msg = typeof okMsg === 'function' ? okMsg(res) : okMsg;
              toast(msg);
              state = await loadAll();
              draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        };

        runAction('#meli-btn-polling', '/api/meli/sync/ordenes', { polling: true }, (res) => (
          typeof res?.created === 'number'
            ? `Sincronización completa: ${res.count || 0} órdenes revisadas, ${res.created} ventas nuevas`
            : 'Ventas sincronizadas desde Mercado Libre'
        ));
        runAction('#meli-btn-retry-errors', '/api/meli/ordenes/reprocesar-errores', {}, (res) => (
          typeof res?.fixed === 'number' ? `Reproceso ejecutado: ${res.fixed} de ${res.retried} órdenes recuperadas` : 'Reproceso de errores ejecutado'
        ));
        root.querySelector('#meli-btn-ventas-historicas')?.addEventListener('click', async () => {
          try {
            const prev = await api('/api/meli/ordenes/crear-ventas-historicas', { method: 'POST', body: { preview: true } });
            if (!prev?.elegibles) { toast(`Sin órdenes históricas elegibles (${prev?.omitidas?.length || 0} omitidas)`); return; }
            const ok = await showConfirmModal(`Hay ${prev.elegibles} orden(es) histórica(s) sin venta. Se van a buscar en Mercado Libre y crear sus ventas (puede tardar). ¿Continuar?`, { title: 'Crear ventas históricas', confirmLabel: 'Crear ventas' });
            if (!ok) return;
            const res = await api('/api/meli/ordenes/crear-ventas-historicas', { method: 'POST', body: {} });
            toast(`Ventas históricas: ${res.creadas} creadas · ${res.omitidas?.length || 0} omitidas · ${res.errores?.length || 0} errores`);
            state = await loadAll();
            draw();
          } catch (err) { toast(err.message, true); }
        });
        runAction('#meli-btn-imp-pubs', '/api/meli/sync/publicaciones', {}, 'Publicaciones importadas');
        runAction('#meli-btn-sync-stock', '/api/meli/sync/stock', {}, 'Stock sincronizado con Mercado Libre');
        runAction('#meli-btn-sync-precios', '/api/meli/sync/precios', {}, 'Precios sincronizados con Mercado Libre');

        root.querySelector('#meli-btn-test')?.addEventListener('click', async () => {
          try {
            const res = await api('/api/meli/config/test', { method: 'POST', body: '{}' });
            toast(`Conectado como ${res.nickname || res.seller_id} (${res.site_id})`);
          } catch (err) { toast(err.message, true); }
        });

        root.querySelector('#meli-toggle-secret')?.addEventListener('click', (e) => {
          const inp = root.querySelector('#meli-client-secret');
          if (!inp) return;
          const isPwd = inp.type === 'password';
          inp.type = isPwd ? 'text' : 'password';
          e.currentTarget.textContent = isPwd ? 'Ocultar' : 'Ver';
        });

        root.querySelector('#meli-btn-devcenter')?.addEventListener('click', () => {
          window.open('https://developers.mercadolibre.com.ar/devcenter', '_blank', 'noopener,noreferrer');
        });

        root.querySelector('#meli-btn-oauth-connect')?.addEventListener('click', async () => {
          try {
            const res = await api('/api/meli/oauth/url');
            if (res?.url) window.open(res.url, '_blank');
          } catch (err) { toast(err.message, true); }
        });

        root.querySelector('#meli-btn-exchange-code')?.addEventListener('click', async () => {
          const code = root.querySelector('#meli-manual-code')?.value?.trim();
          if (!code) { toast('Ingresá el código de autorización', true); return; }
          try {
            await api('/api/meli/oauth/exchange', { method: 'POST', body: JSON.stringify({ code }) });
            toast('Cuenta de Mercado Libre vinculada');
            state = await loadAll();
            draw();
          } catch (err) { toast(err.message, true); }
        });

        root.querySelector('#meli-tienda-select')?.addEventListener('change', async (e) => {
          const v = e.target.value;
          selectedTiendaId = Number(v) || null;
          if (v) localStorage.setItem('meli_tienda_id', v); else localStorage.removeItem('meli_tienda_id');
          const url = new URL(window.location.href);
          if (v) url.searchParams.set('tienda_id', v); else url.searchParams.delete('tienda_id');
          window.history.replaceState({}, '', url);
          state = await loadAll();
          draw();
        });
        root.querySelector('#meli-btn-nueva-cuenta')?.addEventListener('click', async () => {
          const nombre = await showPromptModal('Nombre de la nueva cuenta de Mercado Libre:', { title: 'Nueva cuenta', defaultValue: 'Nueva cuenta', required: true });
          if (!nombre) return;
          try {
            const created = await api('/api/meli/tiendas', { method: 'POST', body: { nombre_tienda: nombre, activo: 0, es_default: 0 } });
            toast('Cuenta creada. Completá las credenciales y guardá.');
            selectedTiendaId = Number(created?.id) || null;
            localStorage.setItem('meli_tienda_id', String(created?.id || ''));
            state = await loadAll();
            draw();
          } catch (err) { toast(err.message, true); }
        });
        root.querySelector('#meli-config-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const form = e.target;
          try {
            await api('/api/meli/config', {
              method: 'PUT',
              body: JSON.stringify({
                tienda_id: fd.get('tienda_id') ? Number(fd.get('tienda_id')) : undefined,
                nombre_tienda: fd.get('nombre_tienda') || 'Cuenta Principal',
                es_default: form.querySelector('[name="es_default"]').checked ? 1 : 0,
                app_id: fd.get('app_id'),
                client_secret: fd.get('client_secret'),
                redirect_uri: fd.get('redirect_uri'),
                seller_id: fd.get('seller_id') ? Number(fd.get('seller_id')) : null,
                polling_intervalo_min: Number(fd.get('polling_intervalo_min') || 5),
                fecha_corte_historico: fd.get('fecha_corte_historico') || '',
                modo_mock: form.querySelector('[name="modo_mock"]').checked ? 1 : 0,
                ubicacion_stock_id: fd.get('ubicacion_stock_id') ? Number(fd.get('ubicacion_stock_id')) : null,
                lista_precio_id: fd.get('lista_precio_id') ? Number(fd.get('lista_precio_id')) : null,
                diario_venta_id: fd.get('diario_venta_id') ? Number(fd.get('diario_venta_id')) : null,
                cuenta_cobro_id: fd.get('cuenta_cobro_id') ? Number(fd.get('cuenta_cobro_id')) : null,
                metodo_pago_id: fd.get('metodo_pago_id') ? Number(fd.get('metodo_pago_id')) : null,
                activo: form.querySelector('[name="activo"]').checked ? 1 : 0,
                polling_activo: form.querySelector('[name="polling_activo"]').checked ? 1 : 0,
                auto_confirmar_ventas: form.querySelector('[name="auto_confirmar_ventas"]').checked ? 1 : 0,
                auto_crear_cobros: form.querySelector('[name="auto_crear_cobros"]').checked ? 1 : 0,
                auto_subir_factura_fiscal: form.querySelector('[name="auto_subir_factura_fiscal"]').checked ? 1 : 0,
                reservar_al_ingresar: form.querySelector('[name="reservar_al_ingresar"]').checked ? 1 : 0,
                sync_stock_auto: form.querySelector('[name="sync_stock_auto"]').checked ? 1 : 0,
              }),
            });
            toast('Configuración de Mercado Libre guardada');
            state = await loadAll();
            draw();
          } catch (err) { toast(err.message, true); }
        });
      },
    });
  };

  draw();
}
