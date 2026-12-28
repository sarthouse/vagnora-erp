import { esc } from '../format.js';
import { setNavigationGuard } from '../../router.js';
import { showConfirmModal } from './modalEngine.js';

const lastActiveTabByRoute = new Map();

/**
 * Motor declarativo de pantallas detalle (estilo ficha ERP).
 * Soporta: breadcrumb, header con acciones, stepper de estados, smart buttons,
 * KPI strip, tabs interactivos (con memoria por ruta al recargar la ficha)
 * y layout 2 columnas (cuerpo principal + sidebar).
 */
export function mountDetailView(container, {
  breadcrumb = null,
  title = '',
  subtitle = '',
  badge = null,
  actions = [],
  steps = [],
  currentStep = '',
  smartButtons = [],
  kpis = [],
  mainHtml = '',
  tabs = [],
  defaultTab = null,
  sidebarHtml = '',
  sidebarPosition = 'right',
  metaLateral = true,
  onMountSidebar = null,
  meta = null,
  onAfterMount = null,
  confirmOnLeave = false,
  isDirtyExtra = null,
} = {}) {
  if (!container) return;

  const resolvedTabs = [...(tabs || [])];
  const tipoMeta = meta?.entidadTipo || meta?.tipo || '';
  const idMeta = meta?.entidadId || meta?.id || 0;
  const usarLateralMeta = Boolean(metaLateral && tipoMeta && idMeta);
  if (!usarLateralMeta && meta && resolvedTabs.length > 0 && (meta.entidadTipo || meta.tipo) && (meta.entidadId || meta.id) && !resolvedTabs.some(t => t.id === 'tareas_ctx' || t.id === 'tareas' || t.label === 'Tareas')) {
    resolvedTabs.push({
      id: 'tareas_ctx',
      label: 'Tareas',
      html: '<div id="ve-ctx-tasks-host"></div>',
      onMount: (panelEl) => {
        const host = panelEl?.querySelector('#ve-ctx-tasks-host') || panelEl;
        if (!host) return;
        import('../../modules/base/components/contextTasksTab.js').then(({ renderContextTasksPanel }) => {
          renderContextTasksPanel(host, {
            entidadTipo: meta.entidadTipo || meta.tipo,
            entidadId: meta.entidadId || meta.id,
            titulo: meta.titulo || title,
          });
        });
      },
    });
  }

  if (!usarLateralMeta && meta && resolvedTabs.length > 0 && !resolvedTabs.some(t => t.id === 'auditoria')) {
    resolvedTabs.push({
      id: 'auditoria',
      label: 'Auditoría y Notas',
      html: '<div id="ve-audit-meta-host"></div>',
      onMount: (panelEl) => {
        const host = panelEl?.querySelector('#ve-audit-meta-host') || panelEl;
        if (!host) return;
        if (typeof meta.render === 'function') {
          meta.render(host);
        } else if ((meta.entidadTipo || meta.tipo) && (meta.entidadId || meta.id)) {
          import('../metaPanel.js').then(({ renderMetaPanel }) => {
            renderMetaPanel(host, {
              entidadTipo: meta.entidadTipo || meta.tipo,
              entidadId: meta.entidadId || meta.id,
              titulo: meta.titulo || title,
              record: meta.record || null,
            });
          });
        }
      },
    });
  }

  const routeKey = typeof window !== 'undefined' ? window.location.pathname : '';
  const rememberedTab = routeKey ? lastActiveTabByRoute.get(routeKey) : null;
  const urlTab = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
  const activeTabId = (urlTab && resolvedTabs.some(t => t.id === urlTab))
    ? urlTab
    : (rememberedTab && resolvedTabs.some(t => t.id === rememberedTab))
      ? rememberedTab
      : (defaultTab && resolvedTabs.some(t => t.id === defaultTab) ? defaultTab : (resolvedTabs[0]?.id || null));

  const renderAction = (a, idx) => {
    const cls = a.className || (a.primary ? 'btn btn-primary' : 'btn');
    if (a.href) {
      return `<a href="${esc(a.href)}" data-link class="${esc(cls)}">${esc(a.label)}</a>`;
    }
    return `<button type="button" class="${esc(cls)}" data-detail-action="${idx}">${esc(a.label)}</button>`;
  };

  const renderSmartBtn = (sb, idx) => {
    const inner = `
      <span class="ve-smart-count">${esc(sb.count ?? 0)}</span>
      <span class="ve-smart-label">${sb.icon ? `${esc(sb.icon)} ` : ''}${esc(sb.label)}</span>
    `;
    if (sb.href) {
      return `<a href="${esc(sb.href)}" data-link class="ve-smart-btn">${inner}</a>`;
    }
    return `<button type="button" class="ve-smart-btn" data-smart-idx="${idx}">${inner}</button>`;
  };

  const currentIdx = steps.findIndex(s => s.key === currentStep);
  const SUCCESS_STEPS = new Set(['Completada', 'Entregada', 'Confirmado', 'Confirmada']);
  const DANGER_STEPS = new Set(['Cancelada', 'Anulada']);
  const stepperHtml = steps.length ? `
    <div class="ve-stepper" aria-label="Estados">
      ${steps.map((s, i) => {
        let stateCls = 'pending';
        if (i < currentIdx) stateCls = 'done';
        else if (i === currentIdx) {
          if (SUCCESS_STEPS.has(s.key)) stateCls = 'active-success';
          else if (DANGER_STEPS.has(s.key)) stateCls = 'active-danger';
          else stateCls = 'active';
        }
        return `<div class="ve-step ${stateCls}"><span>${esc(s.label)}</span></div>`;
      }).join('')}
    </div>
  ` : '';

  const kpiHtml = kpis.length ? `
    <div class="ve-detail-kpis">
      ${kpis.map(k => `
        <div class="ve-kpi-card ${k.tone ? `tone-${esc(k.tone)}` : ''}">
          <div class="ve-kpi-label">${esc(k.label)}</div>
          <div class="ve-kpi-value">${esc(k.value)}</div>
          ${k.hint ? `<div class="ve-kpi-hint">${esc(k.hint)}</div>` : ''}
        </div>
      `).join('')}
    </div>
  ` : '';

  const tabsHtml = resolvedTabs.length ? `
    <div class="ve-detail-tabs-wrap">
      <div class="ve-detail-tabs" role="tablist">
        ${resolvedTabs.map(t => `
          <button type="button" role="tab"
            class="ve-detail-tab ${t.id === activeTabId ? 'active' : ''}"
            data-tab-id="${esc(t.id)}">
            ${esc(t.label)}
            ${t.badge !== undefined && t.badge !== null ? `<span class="ve-tab-badge">${esc(t.badge)}</span>` : ''}
          </button>
        `).join('')}
      </div>
      <div class="ve-detail-tab-panels">
        ${resolvedTabs.map(t => `
          <div class="ve-detail-tab-panel ${t.id === activeTabId ? 'active' : ''}" data-tab-panel="${esc(t.id)}">
            ${t.html || t.content || ''}
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  const lateralMetaHtml = usarLateralMeta ? '<div id="ve-meta-host"></div>' : '';
  const sidebarFinalHtml = [String(sidebarHtml || '').trim(), lateralMetaHtml].filter(Boolean).join('');
  const hasSidebarContent = Boolean(sidebarFinalHtml.trim());
  const mostrarToggleLateral = hasSidebarContent && sidebarPosition !== 'bottom';

  const primaryActionIdx = actions.findIndex((a) => String(a.className || '').includes('btn-primary') || a.primary);
  const usarMenuAcciones = actions.length >= 4 && primaryActionIdx >= 0;
  const actionsHtml = usarMenuAcciones
    ? `${renderAction(actions[primaryActionIdx], primaryActionIdx)}<div class="ve-detail-more-wrap"><button type="button" class="btn btn-sm btn-secondary ve-detail-more-btn" data-ve-detail-more aria-expanded="false" aria-haspopup="true">Acciones ▾</button><div class="ve-detail-actions-more">${actions.map((a, i) => (i === primaryActionIdx ? '' : renderAction(a, i))).join('')}</div></div>`
    : actions.map(renderAction).join('');

  container.innerHTML = `
    <div class="ve-detail-shell">
      <div class="ve-detail-grid ${hasSidebarContent && sidebarPosition !== 'bottom' ? 'has-sidebar' : ''}">
        <div class="ve-detail-main ve-detail-ficha">
      <div class="ve-detail-topbar">
        <div class="ve-detail-titleblock">
          ${breadcrumb ? `<div class="ve-detail-breadcrumb"><a href="${esc(breadcrumb.href)}" data-link>← ${esc(breadcrumb.label)}</a></div>` : ''}
          <div class="ve-detail-heading">
            <h1>${esc(title)} ${badge ? `<span class="badge ${esc(badge.className || '')}">${esc(badge.text)}</span>` : ''}</h1>
            ${subtitle ? `<p class="muted ve-detail-subtitle">${subtitle}</p>` : ''}
          </div>
        </div>
        ${(mostrarToggleLateral || smartButtons.length) ? `<div class="ve-detail-top-actions">${mostrarToggleLateral ? `<button type="button" class="btn btn-sm btn-secondary" id="ve-meta-toggle" aria-expanded="true" aria-controls="ve-detail-sidebar">Actividad y tareas <span class="ve-meta-count" id="ve-meta-count" hidden>0</span></button>` : ''}${smartButtons.length ? `<div class="ve-smart-buttons">${smartButtons.map(renderSmartBtn).join('')}</div>` : ''}</div>` : ''}
      </div>

      ${(actions.length || stepperHtml) ? `
        <div class="ve-detail-statusbar" data-tour="detail-statusbar">
          <div class="ve-detail-actions">${actionsHtml}</div>
          ${stepperHtml}
        </div>
      ` : ''}

      ${kpiHtml}
          ${mainHtml}
          ${tabsHtml}
        </div>
        ${hasSidebarContent ? `<aside class="ve-detail-sidebar ${sidebarPosition === 'bottom' ? 'mt-4' : ''}" id="ve-detail-sidebar" aria-label="Actividad y tareas del registro">${mostrarToggleLateral ? '<button type="button" class="btn btn-sm btn-secondary ve-detail-sidebar-close" data-ve-meta-cerrar>Cerrar panel</button>' : ''}${sidebarFinalHtml}</aside>` : ''}
      </div>
    </div>
  `;

  actions.forEach((a, idx) => {
    if (typeof a.onClick === 'function') {
      container.querySelector(`[data-detail-action="${idx}"]`)?.addEventListener('click', a.onClick);
    }
  });
  const moreBtn = container.querySelector('[data-ve-detail-more]');
  const moreMenu = container.querySelector('.ve-detail-actions-more');
  moreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = !moreMenu?.classList.contains('is-open');
    moreMenu?.classList.toggle('is-open', open);
    moreBtn.setAttribute('aria-expanded', String(open));
  });
  moreMenu?.addEventListener('click', () => {
    moreMenu.classList.remove('is-open');
    moreBtn?.setAttribute('aria-expanded', 'false');
  });

  smartButtons.forEach((sb, idx) => {
    if (typeof sb.onClick === 'function') {
      container.querySelector(`[data-smart-idx="${idx}"]`)?.addEventListener('click', sb.onClick);
    }
  });

  if (resolvedTabs.length) {
    const mountedTabs = new Set();
    const runTabMount = async (tabObj, panelEl, force = false) => {
      const hook = tabObj?.onMount || tabObj?.render;
      if (!hook || !panelEl) return;
      if (!force && mountedTabs.has(tabObj.id)) return;
      mountedTabs.add(tabObj.id);
      try {
        await hook(panelEl);
      } catch (err) {
        mountedTabs.delete(tabObj.id);
        panelEl.innerHTML = `
          <div class="empty-state">
            <p class="fw-600 text-danger mb-2">No se pudo cargar esta pestaña</p>
            <p class="text-muted text-sm mb-3">${esc(err?.message || 'Error inesperado al cargar el contenido.')}</p>
            <button type="button" class="btn btn-secondary ve-tab-retry">Reintentar</button>
          </div>
        `;
        panelEl.querySelector('.ve-tab-retry')?.addEventListener('click', () => {
          runTabMount(tabObj, panelEl, true);
        });
      }
    };

    const tabBtns = container.querySelectorAll('.ve-detail-tab');
    const tabPanels = container.querySelectorAll('.ve-detail-tab-panel');
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.tabId;
        if (routeKey) lastActiveTabByRoute.set(routeKey, id);
        // La solapa elegida queda en la URL (?tab=) para recargar y compartir:
        // replaceState conserva el resto de parametros (ej. ?db=) sin recargar
        // la vista ni sumar entradas al historial.
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('tab', id);
          window.history.replaceState({}, '', url);
        } catch { /* sin ventana: la solapa ya cambio en pantalla */ }
        tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tabId === id));
        tabPanels.forEach(p => p.classList.toggle('active', p.dataset.tabPanel === id));
        const tabObj = resolvedTabs.find(t => t.id === id);
        const panelEl = container.querySelector(`[data-tab-panel="${id}"]`);
        runTabMount(tabObj, panelEl);
      });
    });
    const firstTab = resolvedTabs.find(t => t.id === activeTabId);
    if (firstTab?.onMount || firstTab?.render) {
      runTabMount(firstTab, container.querySelector(`[data-tab-panel="${activeTabId}"]`));
    }
  }

  if (hasSidebarContent && onMountSidebar) {
    onMountSidebar(container.querySelector('.ve-detail-sidebar'));
  }

  if (usarLateralMeta) {
    const sidebarEl = container.querySelector('.ve-detail-sidebar');
    const hostMeta = sidebarEl?.querySelector('#ve-meta-host');
    if (hostMeta) {
      if (typeof meta.render === 'function') {
        meta.render(hostMeta);
      } else {
        import('../metaPanel.js').then(({ renderMetaPanel }) => {
          renderMetaPanel(hostMeta, {
            entidadTipo: tipoMeta,
            entidadId: idMeta,
            titulo: meta.titulo || title,
            record: meta.record || null,
            compacto: true,
            tareasVinculadas: { entidadTipo: tipoMeta, entidadId: idMeta, titulo: meta.titulo || title },
          });
        }).catch(() => {});
      }
    }
  }

  if (mostrarToggleLateral) {
    const shellEl = container.querySelector('.ve-detail-shell');
    const toggleBtn = container.querySelector('#ve-meta-toggle');
    const countBadge = container.querySelector('#ve-meta-count');
    const guardarLateral = (cerrado) => { try { localStorage.setItem('vagnora_meta_lateral', cerrado ? 'cerrado' : 'abierto'); } catch { /* almacenamiento no disponible */ } };
    const aplicarLateral = (cerrado) => {
      shellEl?.classList.toggle('ve-meta-cerrado', cerrado);
      toggleBtn?.setAttribute('aria-expanded', String(!cerrado));
    };
    let cerradoInicial = false;
    try {
      const guardado = localStorage.getItem('vagnora_meta_lateral');
      cerradoInicial = guardado === 'cerrado' || (guardado !== 'abierto' && window.innerWidth < 1024);
    } catch { cerradoInicial = window.innerWidth < 1024; }
    aplicarLateral(cerradoInicial);
    toggleBtn?.addEventListener('click', () => {
      const cerrado = !shellEl?.classList.contains('ve-meta-cerrado');
      aplicarLateral(cerrado);
      guardarLateral(cerrado);
    });
    container.querySelector('[data-ve-meta-cerrar]')?.addEventListener('click', () => {
      aplicarLateral(true);
      guardarLateral(true);
    });
    container.addEventListener('ve-meta-count', (e) => {
      if (!countBadge) return;
      const total = Number(e.detail?.total || 0);
      countBadge.hidden = !(total > 0);
      countBadge.textContent = total > 99 ? '99+' : String(total);
    });
  }

  onAfterMount?.(container);

  if (confirmOnLeave) {
    setNavigationGuard(async () => {
      if (!container.isConnected) return true;
      const sucioExtra = typeof isDirtyExtra === 'function' ? Boolean(isDirtyExtra()) : false;
      const sucioSheet = Boolean(container.querySelector('.is-dirty'));
      if (!sucioExtra && !sucioSheet) return true;
      return showConfirmModal('Tenés cambios sin guardar en esta pantalla. ¿Salir sin guardar?', { title: 'Cambios sin guardar', confirmText: 'Salir sin guardar' });
    });
  }
}
