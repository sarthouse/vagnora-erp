import { api } from '../../../lib/api.js';
import { esc, fmtMoney, fmtNum, fmtDate, badgeForEstado } from '../../../lib/format.js';
import { renderKpiStrip, renderDataTable, renderGroupedBarsChart, mountPageView } from '../../../lib/engine/index.js';
import { NAV_GROUPS, ICONO_POR_GRUPO_NAV } from '../../../lib/appShell.js';
import { defaultFrontendRegistry } from '../../../lib/moduleRegistry.js';
import { ICONS } from '../../../lib/icons.js';
import { APP_ICONS } from '../../../lib/appIcons.js';

const PERIODO_LABELS = {
  hoy: 'Hoy',
  '7d': 'Últimos 7 días',
  mes: 'Este mes',
  anio: 'Este año',
  todo: 'Histórico',
  custom: 'Período',
};

function buildAppsHtml() {
  const tienePermiso = (perm) => typeof window.__hasPerm !== 'function' || !perm || window.__hasPerm(perm);
  const tieneFeature = (clave) => typeof window.__featureEnabled !== 'function' || !clave || window.__featureEnabled(clave);
  const moduloHabilitado = (modId) => !modId || !defaultFrontendRegistry.modules.has(modId) || defaultFrontendRegistry.isEnabled(modId);
  const itemVisible = (it) => {
    const links = Array.isArray(it.children) && it.children.length ? it.children : [it];
    return links.some((l) => (!l.perm || tienePermiso(l.perm))
      && (!Array.isArray(l.permAny) || l.permAny.some((pp) => tienePermiso(pp)))
      && tieneFeature(l.feature)
      && moduloHabilitado(l.moduleId));
  };
  const tarjetas = [...NAV_GROUPS]
    .sort((a, b) => a.title.localeCompare(b.title, 'es'))
    .map((g) => {
      if (g.moduleId && defaultFrontendRegistry.modules.has(g.moduleId) && !defaultFrontendRegistry.isEnabled(g.moduleId)) return null;
      const visibles = g.items.filter(itemVisible);
      if (!visibles.length) return null;
      const primero = visibles[0];
      const href = Array.isArray(primero.children) && primero.children.length ? primero.children[0].href : primero.href;
      const icono = APP_ICONS[g.key] || ICONS[ICONO_POR_GRUPO_NAV[g.key] || 'columns'] || '';
      return `<a class="dash-app-card" href="${esc(href)}" data-link title="${esc(g.title)}"><span class="dash-app-icon">${icono}</span><span class="dash-app-nombre">${esc(g.title)}</span></a>`;
    })
    .filter(Boolean)
    .join('');
  if (!tarjetas) return '';
  return `<div class="card mb-md"><div class="card-header"><div><h2>Aplicaciones</h2><span class="muted text-sm">Entrá directo a cada módulo.</span></div></div><div class="card-body"><div class="dash-apps-grid">${tarjetas}</div></div></div>`;
}

function renderFlowBars(hostEl, kp, d) {
  if (!hostEl) return;
  const fiscal = Math.max(0, Number(kp.facturacion_periodo || 0));
  const interno = Math.max(0, Number(kp.ventas_internas_periodo || 0));
  const totalVtaMix = Math.max(1, fiscal + interno);

  const cobros = Math.max(0, Number(kp.cobros_periodo || 0));
  const pagos = Math.max(0, Number(kp.pagos_periodo || 0));
  const compras = Math.max(0, Number(kp.compras_periodo || 0));
  const maxFlujo = Math.max(1, cobros, pagos, compras, Number(d.cuentas_por_cobrar || 0), Number(d.cuentas_por_pagar || 0));

  const pct = (val, base) => Math.min(100, Math.max(val > 0 ? 4 : 0, Math.round((val / base) * 100)));
  const rows = [
    { label: 'Facturación Fiscal', value: fmtMoney(fiscal), width: pct(fiscal, totalVtaMix), cls: 'dash-fill-fiscal', hint: `${Math.round((fiscal / totalVtaMix) * 100)}% del período` },
    { label: 'Ventas Internas', value: fmtMoney(interno), width: pct(interno, totalVtaMix), cls: 'dash-fill-interno', hint: `${Math.round((interno / totalVtaMix) * 100)}% del período` },
    { label: 'Cobros Confirmados', value: fmtMoney(cobros), width: pct(cobros, maxFlujo), cls: 'dash-fill-cobros', hint: `${kp.cobros_periodo_cantidad || 0} oper.` },
    { label: 'Pagos Confirmados', value: fmtMoney(pagos), width: pct(pagos, maxFlujo), cls: 'dash-fill-pagos', hint: `${kp.pagos_periodo_cantidad || 0} oper.` },
    { label: 'Compras Confirmadas', value: fmtMoney(compras), width: pct(compras, maxFlujo), cls: 'dash-fill-ventas', hint: `${kp.compras_periodo_cantidad || 0} comp.` },
  ];

  hostEl.innerHTML = `
    <div class="dash-bar-list">
      ${rows.map(r => `
        <div>
          <div class="dash-bar-head">
            <span>${esc(r.label)} <span class="muted">(${esc(r.hint)})</span></span>
            <strong>${esc(r.value)}</strong>
          </div>
          <progress class="dash-bar-progress ${r.cls}" value="${r.width}" max="100"></progress>
        </div>
      `).join('')}
    </div>
  `;
}

export async function renderDashboardView() {
  const root = document.getElementById('app-view');
  const filterState = { periodo: 'mes', desde: '', hasta: '' };

  const loadAndDraw = async () => {
    const qs = new URLSearchParams();
    qs.set('periodo', filterState.periodo);
    if (filterState.periodo === 'custom') {
      if (filterState.desde) qs.set('desde', filterState.desde);
      if (filterState.hasta) qs.set('hasta', filterState.hasta);
    }
    const d = await api(`/api/dashboard?${qs.toString()}`);
    const b = d.borradores || {};
    const kp = d.kpis_periodo || {};
    const pKey = d.periodo?.key || filterState.periodo;
    const pLabel = PERIODO_LABELS[pKey] || 'Período';
    const desdeVal = d.periodo?.desde || filterState.desde || '';
    const hastaVal = d.periodo?.hasta || filterState.hasta || '';

    mountPageView(root, {
      title: 'Dashboard',
      subtitle: 'Resumen financiero, ventas, facturación, cobros, pagos y alertas operativas.',
      actions: [
        { label: '+ Nueva Venta', href: '/ventas' },
        { label: '+ Nueva Compra', href: '/compras' },
        { label: '+ Nueva Orden', href: '/ordenes/nueva', primary: true },
      ],
      bodyHtml: `
      <div id="dash-apps-host">${buildAppsHtml()}</div>
      <div class="card dash-filter-card">
        <div class="dash-filter-bar">
          <div class="dash-presets" id="dash-period-presets">
            ${['hoy', '7d', 'mes', 'anio', 'todo'].map(k => `
              <button type="button" class="btn btn-sm ${pKey === k ? 'btn-primary' : ''}" data-periodo="${k}">${PERIODO_LABELS[k]}</button>
            `).join('')}
          </div>
          <div class="dash-range">
            <label class="muted" for="dash-desde">Desde</label>
            <input type="date" id="dash-desde" value="${esc(desdeVal)}" />
            <label class="muted" for="dash-hasta">Hasta</label>
            <input type="date" id="dash-hasta" value="${esc(hastaVal)}" />
            <button type="button" id="dash-apply-range" class="btn btn-sm">Aplicar</button>
          </div>
        </div>
      </div>

      <div class="dash-kpi-stack">
        <div id="dash-kpis-periodo"></div>
        <div id="dash-kpis"></div>
      </div>

      <div class="dash-charts-grid">
        <div class="card mb-0">
          <div class="card-header">
            <h2>Evolución · ${esc(pLabel)}</h2>
          </div>
          <div class="card-body" id="dash-chart-evolucion"></div>
        </div>

        <div class="card mb-0">
          <div class="card-header">
            <h2>Composición y Flujo · ${esc(pLabel)}</h2>
          </div>
          <div class="card-body" id="dash-chart-barras"></div>
        </div>
      </div>

      <div class="dash-tables-grid">
        <div class="card mb-0">
          <div class="card-header">
            <h2>Borradores Pendientes</h2>
          </div>
          <div id="dash-borradores"></div>
        </div>

        <div class="card mb-0">
          <div class="card-header">
            <h2>Alertas de Stock Bajo Mínimo (${(d.stock_bajo_minimo || []).length})</h2>
            <a href="/inventario" data-link class="btn btn-sm">Ver inventario</a>
          </div>
          <div id="dash-stock-bajo"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Vencimientos AFIP (${(d.vencimientos_afip || []).length})</h2>
          <a href="/config/afip" data-link class="btn btn-sm">Configurar AFIP</a>
        </div>
        <div id="dash-venc-afip"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Lotes por vencer (${(d.lotes_por_vencer || []).length})</h2>
          <a href="/inventario" data-link class="btn btn-sm">Ver inventario</a>
        </div>
        <div id="dash-lotes-vencer"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Órdenes de Producción Activas</h2>
          <a href="/ordenes" data-link class="btn btn-sm">Ver todas</a>
        </div>
        <div id="dash-ordenes"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Mis tareas${d.mis_tareas_counts ? ` (${d.mis_tareas_counts.vencidas} vencidas · ${d.mis_tareas_counts.hoy} hoy · ${d.mis_tareas_counts.proximas} próximas)` : ''}</h2>
          <a href="/tareas?scope=mias" data-link class="btn btn-sm">Ver mis tareas</a>
        </div>
        <div id="dash-mis-tareas"></div>
      </div>
    `,
    });

    window.addEventListener('vagnora:modules-ready', () => {
      const hostApps = root.querySelector('#dash-apps-host');
      if (hostApps) hostApps.innerHTML = buildAppsHtml();
    }, { once: true });

    root.querySelectorAll('#dash-period-presets [data-periodo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterState.periodo = btn.dataset.periodo || 'mes';
        filterState.desde = '';
        filterState.hasta = '';
        loadAndDraw();
      });
    });
    root.querySelector('#dash-apply-range')?.addEventListener('click', () => {
      filterState.periodo = 'custom';
      filterState.desde = root.querySelector('#dash-desde')?.value || '';
      filterState.hasta = root.querySelector('#dash-hasta')?.value || '';
      loadAndDraw();
    });

    renderKpiStrip(root.querySelector('#dash-kpis-periodo'), [
      { label: `Ventas del Día (${kp.ventas_hoy_cantidad || 0})`, value: fmtMoney(kp.ventas_hoy || 0), tone: 'success', href: '/ventas' },
      { label: `Ventas · ${pLabel} (${kp.ventas_periodo_cantidad || 0})`, value: fmtMoney(kp.ventas_periodo || 0), href: '/ventas' },
      { label: `Facturación Fiscal · ${pLabel} (${kp.facturacion_periodo_cantidad || 0})`, value: fmtMoney(kp.facturacion_periodo || 0), href: '/ventas' },
      { label: `Cobros · ${pLabel} (${kp.cobros_periodo_cantidad || 0})`, value: fmtMoney(kp.cobros_periodo || 0), tone: 'success', href: '/tesoreria' },
      { label: `Pagos · ${pLabel} (${kp.pagos_periodo_cantidad || 0})`, value: fmtMoney(kp.pagos_periodo || 0), tone: (kp.pagos_periodo || 0) > 0 ? 'accent' : 'default', href: '/tesoreria' },
    ]);

    renderKpiStrip(root.querySelector('#dash-kpis'), [
      { label: 'Caja Disponible', value: fmtMoney(d.caja_disponible), tone: 'success', href: '/tesoreria' },
      { label: 'Cuentas por Cobrar', value: fmtMoney(d.cuentas_por_cobrar), href: '/ventas' },
      { label: 'Cuentas por Pagar', value: fmtMoney(d.cuentas_por_pagar), tone: d.cuentas_por_pagar > 0 ? 'accent' : 'default', href: '/compras' },
      { label: 'Valor de Stock', value: fmtMoney(d.valor_inventario), href: '/inventario' },
      { label: `Compras · ${pLabel} (${kp.compras_periodo_cantidad || 0})`, value: fmtMoney(kp.compras_periodo || 0), href: '/compras' },
    ]);

    renderGroupedBarsChart(root.querySelector('#dash-chart-evolucion'), {
      bare: true,
      formatValue: (v) => fmtMoney(v),
      series: [
        { key: 'ventas', label: 'Ventas', color: 'var(--chart-1)' },
        { key: 'cobros', label: 'Cobros', color: 'var(--chart-2)' },
        { key: 'pagos', label: 'Pagos', color: 'var(--color-warn-dark)' },
      ],
      groups: (d.serie_temporal || []).map(r => ({ label: r.label, values: [r.ventas || 0, r.cobros || 0, r.pagos || 0] })),
      emptyText: 'Sin movimientos registrados en el período seleccionado.',
    });
    renderFlowBars(root.querySelector('#dash-chart-barras'), kp, d);

    const borradorRows = [
      { tipo: 'Compras en Borrador', cantidad: b.compras || 0, href: '/compras' },
      { tipo: 'Recepciones en Borrador', cantidad: b.recepciones || 0, href: '/operaciones-stock' },
      { tipo: 'Entregas en Borrador', cantidad: b.entregas || 0, href: '/operaciones-stock' },
      { tipo: 'Traslados en Borrador', cantidad: b.remitos_taller || 0, href: '/operaciones-stock' },
      { tipo: 'Presupuestos de Venta', cantidad: b.presupuestos_venta || 0, href: '/ventas' },
    ].filter(r => r.cantidad > 0);

    renderDataTable(root.querySelector('#dash-borradores'), {
      emptyText: 'No hay borradores pendientes de confirmación.',
      columns: [
        { label: 'Documento / Operación', render: r => `<a href="${esc(r.href)}" data-link class="link-primary">${esc(r.tipo)}</a>` },
        { label: 'Pendientes', align: 'right', render: r => `<span class="badge badge-parcial">${r.cantidad}</span>` },
      ],
      rows: borradorRows,
    });

    renderDataTable(root.querySelector('#dash-stock-bajo'), {
      emptyText: 'Todos los productos están por encima del stock mínimo.',
      columns: [
        { label: 'Producto', render: r => `<a href="/plantillas/${r.plantilla_id}" data-link class="link-primary">${esc(r.nombre)}</a>` },
        { label: 'Actual', align: 'right', render: r => `<strong class="text-accent">${fmtNum(r.stock)} ${esc(r.udm)}</strong>` },
        { label: 'Mínimo', align: 'right', render: r => `${fmtNum(r.stock_minimo)}` },
      ],
      rows: d.stock_bajo_minimo || [],
    });

    renderDataTable(root.querySelector('#dash-venc-afip'), {
      emptyText: 'Sin vencimientos AFIP en los próximos 30 días.',
      columns: [
        { label: 'Tipo', render: r => `<span class="badge ${r.dias_restantes !== null && r.dias_restantes !== undefined && r.dias_restantes < 0 ? 'badge-danger' : r.dias_restantes !== null && r.dias_restantes !== undefined && r.dias_restantes <= 30 ? 'badge-warn' : ''}">${esc(r.tipo === 'cai' ? 'CAI' : 'Certificado')}</span>` },
        { label: 'Descripción', render: r => esc(r.descripcion || '-') },
        { label: 'Vence', align: 'right', render: r => esc(r.fecha_vencimiento || 'Sin configurar') },
        { label: 'Días', align: 'right', render: r => r.dias_restantes === null || r.dias_restantes === undefined ? '-' : fmtNum(r.dias_restantes) },
      ],
      rows: d.vencimientos_afip || [],
    });

    renderDataTable(root.querySelector('#dash-lotes-vencer'), {
      emptyText: 'Sin lotes por vencer en los próximos 30 días.',
      columns: [
        { label: 'Producto', render: r => `${esc(r.producto_nombre || '-')}<div class="muted text-sm">Lote ${esc(r.lote || '—')} · ${esc(r.ubicacion_nombre || '')}</div>` },
        { label: 'Vence', align: 'right', render: r => `<span class="badge ${r.vencido ? 'badge-danger' : 'badge-warn'}">${esc(r.fecha_vencimiento || '-')}</span>` },
        { label: 'Días', align: 'right', render: r => fmtNum(r.dias_restantes) },
        { label: 'Disponible', align: 'right', render: r => fmtNum(r.disponible) },
      ],
      rows: d.lotes_por_vencer || [],
    });

    renderDataTable(root.querySelector('#dash-mis-tareas'), {
      emptyText: 'No tenés tareas asignadas pendientes.',
      columns: [
        { label: 'Tarea', render: r => `<a href="/tareas/${r.id}" data-link class="link-primary">${esc(r.titulo)}</a>` },
        { label: 'Proyecto', render: r => esc([r.proyecto_codigo, r.proyecto_nombre].filter(Boolean).join(' · ') || '-') },
        {
          label: 'Vence',
          render: r => {
            if (!r.fecha_vencimiento) return '<span class="muted">Sin fecha</span>';
            const badge = r.vencida ? 'badge-danger' : (String(r.fecha_vencimiento).slice(0, 10) === new Date().toISOString().slice(0, 10) ? 'badge-warn' : 'badge-muted');
            return `<span class="badge ${badge}">${fmtDate(String(r.fecha_vencimiento).slice(0, 10))}</span>`;
          },
        },
        { label: 'Prioridad', render: r => esc(r.prioridad || '-') },
        { label: 'Estado', render: r => badgeForEstado(r.estado) },
      ],
      rows: d.mis_tareas || [],
    });

    renderDataTable(root.querySelector('#dash-ordenes'), {
      emptyText: 'Sin órdenes de producción activas.',
      columns: [
        { label: 'Orden', render: r => `<a href="/ordenes/${r.id}" data-link class="link-primary">${esc(r.codigo)}</a>` },
        { label: 'Modelo', render: r => esc(r.modelo_nombre || '-') },
        { label: 'Estado', render: r => badgeForEstado(r.estado) },
        { label: 'Cantidad', align: 'right', render: r => `<strong>${r.cantidad || 0}</strong>` },
        { label: 'Objetivo', render: r => esc(r.fecha_objetivo || '-') },
      ],
      rows: d.ordenes_activas_list || [],
    });
  };

  await loadAndDraw();
}
