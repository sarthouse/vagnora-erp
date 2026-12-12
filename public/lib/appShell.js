import { esc } from './format.js';
import { openShortcutsHelpModal } from './shortcuts.js';
import { toast } from './api.js';

export const NAV_GROUPS = [
  {
    key: 'produccion',
    moduleId: 'mrp',
    title: 'Producción',
    items: [
      { href: '/pedidos', label: 'Pedidos', perm: 'produccion.ver' },
      { href: '/ordenes', label: 'Órdenes', perm: 'produccion.ver' },
      { href: '/produccion/etapas', label: 'Etapas', perm: 'produccion.ver' },
      { href: '/pendientes', label: 'Pendientes', perm: 'produccion.ver' },
      { href: '/recetas', label: 'Recetas', perm: 'produccion.ver' },
    ],
  },
  {
    key: 'inventario',
    moduleId: 'inventario',
    title: 'Inventario',
    items: [
      { href: '/productos', label: 'Productos', perm: 'inventario.ver' },
      { href: '/inventario', label: 'Existencias', perm: 'inventario.ver' },
      { href: '/inventario/flujo-stock', label: 'Flujo de Stock', perm: 'inventario.ver' },
      { href: '/operaciones-stock', label: 'Operaciones', perm: 'inventario.ver' },
      { href: '/inventario/categorias', label: 'Categorías', perm: 'inventario.ver' },
      { href: '/inventario/variantes', label: 'Variantes', perm: 'inventario.ver' },
      { href: '/inventario/unidades', label: 'Unidades', perm: 'inventario.ver' },
      { href: '/inventario/ubicaciones', label: 'Ubicaciones', perm: 'inventario.ver' },
    ],
  },
  {
    key: 'ventas',
    moduleId: 'ventas',
    title: 'Ventas',
    items: [
      { href: '/ventas', label: 'Facturas', perm: 'ventas.ver' },
      { href: '/ventas/notas-credito', label: 'Notas de Crédito', perm: 'ventas.ver' },
      { href: '/ventas/notas-debito', label: 'Notas de Débito', perm: 'ventas.ver' },
      { href: '/crm/comisiones', label: 'Comisiones', perm: 'ventas.ver' },
      { href: '/condiciones-comerciales', label: 'Condiciones', perm: 'ventas.ver' },
    ],
  },
  {
    key: 'compras',
    moduleId: 'compras',
    title: 'Compras',
    items: [
      { href: '/ordenes-compra', label: 'Órdenes de Compra', perm: 'compras.ver' },
      { href: '/compras', label: 'Facturas', perm: 'compras.ver' },
      { href: '/compras/notas-credito', label: 'Notas de Crédito', perm: 'compras.ver' },
      { href: '/compras/notas-debito', label: 'Notas de Débito', perm: 'compras.ver' },
      { href: '/cronograma', label: 'Abastecimiento', perm: 'compras.ver' },
    ],
  },
  {
    key: 'contactos',
    moduleId: 'contactos',
    title: 'Contactos',
    items: [
      { href: '/contactos', label: 'Contactos', perm: 'contactos.ver' },
    ],
  },
  {
    key: 'pos',
    moduleId: 'pos',
    title: 'Punto de Venta',
    items: [
      { href: '/pos', label: 'Punto de Venta (POS)', perm: 'ventas.ver' },
    ],
  },
  {
    key: 'crm',
    moduleId: 'crm',
    title: 'CRM',
    items: [
      { href: '/crm/pipeline', label: 'Pipeline CRM', perm: 'ventas.ver' },
      { href: '/crm/analiticas', label: 'Analíticas CRM', perm: 'ventas.ver' },
    ],
  },
  {
    key: 'proyectos',
    moduleId: 'proyectos',
    title: 'Proyectos y Documentos',
    items: [
      { href: '/proyectos', label: 'Proyectos', perm: 'proyectos.ver' },
      { href: '/proyectos/calendario', label: 'Calendario', perm: 'proyectos.ver' },
      { href: '/proyectos/documentos', label: 'Base de Conocimiento', perm: 'proyectos.ver' },
      { href: '/proyectos/hojas', label: 'Tablas y Hojas', perm: 'proyectos.ver' },
      { href: '/proyectos/tableros', label: 'Tableros y Productividad', perm: 'proyectos.ver' },
      { href: '/proyectos/expedientes', label: 'Expedientes y Carpetas', perm: 'proyectos.ver' },
      { href: '/proyectos/contratos', label: 'Contratos y Plantillas', perm: 'proyectos.ver' },
      { href: '/proyectos/archivos', label: 'Archivos y PDF', perm: 'proyectos.ver' },
      { href: '/mi-dia', label: 'Mi Día', perm: 'proyectos.ver' },
      { href: '/tareas', label: 'Todas las Tareas', perm: 'proyectos.ver' },
    ],
  },
  {
    key: 'canales',
    title: 'Canales Online',
    items: [
      { href: '/woo', label: 'WooCommerce', perm: 'ventas.ver', moduleId: 'woocommerce' },
      { href: '/mercadolibre', label: 'Mercado Libre', perm: 'ventas.ver', moduleId: 'mercadolibre' },
      { href: '/mercadopago', label: 'Mercado Pago', perm: 'tesoreria.ver', moduleId: 'mercadopago' },
    ],
  },
  {
    key: 'tesoreria',
    moduleId: 'tesoreria',
    title: 'Tesorería',
    items: [
      { href: '/tesoreria', label: 'Cuentas y Pagos', perm: 'tesoreria.ver' },
      { href: '/tesoreria/flujo-caja', label: 'Flujo de Caja', perm: 'tesoreria.ver' },
      { href: '/tesoreria/cheques', label: 'Cheques', perm: 'tesoreria.ver' },
      { href: '/tesoreria/conciliacion', label: 'Conciliación', perm: 'tesoreria.ver' },
    ],
  },
  {
    key: 'contabilidad',
    moduleId: 'contabilidad',
    title: 'Contabilidad',
    items: [
      { href: '/contabilidad', label: 'Libro Diario', perm: 'contabilidad.ver' },
      { href: '/contabilidad/mayor', label: 'Libro Mayor', perm: 'contabilidad.ver' },
      { href: '/contabilidad/balance', label: 'Balance', perm: 'contabilidad.ver' },
      { href: '/contabilidad/plan-cuentas', label: 'Plan de Cuentas', perm: 'contabilidad.ver' },
      { href: '/contabilidad/impuestos', label: 'Impuestos', perm: 'contabilidad.ver', moduleId: 'afip' },
      { href: '/contabilidad/libros-fiscales', label: 'Libros IVA', perm: 'contabilidad.ver', moduleId: 'afip' },
      { href: '/contabilidad/posicion-iva', label: 'Posición IVA', perm: 'contabilidad.ver', moduleId: 'afip' },
      { href: '/contabilidad/activos-fijos', label: 'Activos Fijos', perm: 'contabilidad.ver' },
      { href: '/contabilidad/cierres', label: 'Cierres', perm: 'contabilidad.ver' },
    ],
  },
  {
    key: 'rrhh',
    moduleId: 'rrhh',
    title: 'RRHH / Nómina',
    items: [
      { href: '/rrhh/liquidaciones', label: 'Liquidaciones', perm: 'rrhh.ver' },
      { href: '/rrhh/empleados', label: 'Empleados', perm: 'rrhh.ver' },
      { href: '/rrhh/licencias', label: 'Vacaciones y Ausencias', perm: 'rrhh.ver' },
      { href: '/rrhh/conceptos', label: 'Conceptos y Topes', perm: 'rrhh.ver' },
    ],
  },
  {
    key: 'sistema',
    title: 'Sistema',
    items: [
      { href: '/configuracion', label: 'Ajustes de Empresa' },
      { href: '/config/afip', label: 'Facturación Electrónica (ARCA)', perm: 'sistema.config', moduleId: 'afip' },
      { href: '/config/comprobantes', label: 'Comprobantes y Secuencias', perm: 'sistema.config' },
      { href: '/sistema/usuarios', label: 'Usuarios y Permisos', perm: 'sistema.usuarios' },
      { href: '/sistema/apps', label: 'Aplicaciones y Módulos', perm: 'sistema.config' },
      { href: '/sistema/importacion', label: 'Importación y Exportación', perm: 'sistema.config' },
      { href: '/sistema/integraciones', label: 'REST API y Webhooks', perm: 'sistema.config' },
      { href: '/bases-datos', label: 'Bases de Datos' },
    ],
  },
];

const SEARCH_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;

export function renderTopbarEmpresaSelector(user, onSwitched = null) {
  const wrap = document.getElementById('topbar-empresa-wrap');
  if (!wrap) return;
  if (!user) {
    wrap.innerHTML = '';
    return;
  }
  const empresas = Array.isArray(user.empresas) && user.empresas.length
    ? user.empresas
    : [{ id: user.empresa_id || 1, nombre_fantasia: user.empresa_nombre || 'Empresa Principal', cuit: user.empresa_cuit || '' }];
  const opts = empresas.map(e => {
    const nombre = e.nombre_fantasia || e.razon_social || `Empresa #${e.id}`;
    const label = e.cuit ? `${nombre} (${e.cuit})` : nombre;
    const sel = Number(e.id) === Number(user.empresa_id) ? 'selected' : '';
    return `<option value="${e.id}" ${sel}>${esc(label)}</option>`;
  }).join('');
  wrap.innerHTML = `
    <select id="topbar-empresa-select" class="topbar-empresa-select" title="Empresa / CUIT activo" aria-label="Empresa activa">
      ${opts}
    </select>
  `;
  wrap.querySelector('#topbar-empresa-select')?.addEventListener('change', async (ev) => {
    const empresaId = Number(ev.target.value);
    if (!empresaId) return;
    try {
      const res = await fetch('/api/auth/switch-empresa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ empresa_id: empresaId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo cambiar de empresa');
      if (typeof onSwitched === 'function') onSwitched(data.user);
      else window.location.reload();
    } catch (err) {
      toast(err.message || 'Error al cambiar de empresa', true);
    }
  });
}

export function mountAppShell(targetEl = document.body) {
  const renderNavItem = (it) => {
    if (Array.isArray(it.children) && it.children.length > 0) {
      return `
        <details class="nav-subgroup" data-subgroup="${it.key || ''}"${it.perm ? ` data-perm="${it.perm}"` : ''}>
          <summary class="nav-subgroup-title">${it.label}</summary>
          <div class="nav-subgroup-items">
            ${it.children.map(ch => `<a class="tab" href="${ch.href}" data-link${ch.perm ? ` data-perm="${ch.perm}"` : ''}>${ch.label}</a>`).join('')}
          </div>
        </details>
      `;
    }
    return `<a class="tab" href="${it.href}" data-link${it.perm ? ` data-perm="${it.perm}"` : ''}${it.moduleId ? ` data-module-id="${it.moduleId}"` : ''}>${it.label}</a>`;
  };
  const navHtml = NAV_GROUPS.map(g => `
    <details class="nav-group" data-group="${g.key}"${g.moduleId ? ` data-module-id="${g.moduleId}"` : ''}>
      <summary class="nav-group-title">${g.title}</summary>
      <div class="nav-group-items">
        ${g.items.map(renderNavItem).join('')}
      </div>
    </details>
  `).join('');

  targetEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <button type="button" id="btn-toggle-sidebar" class="drawer-toggle" aria-label="Alternar menú">☰</button>
          <div class="brand-icon sx-98d03f">
            <img src="/favicon.svg" alt="VNG" width="40" height="40" class="sx-888096" />
          </div>
          <div>
            <h1>Vanguard ERP</h1>
            <p class="subtitle">ERP · MRP · MES · Contabilidad</p>
          </div>
        </div>
        <div class="topbar-actions">
          <a class="topbar-db-badge sx-cb4589" id="topbar-db-badge" href="/bases-datos" data-link title="Cambiar base de datos">Base: -</a>
        </div>
      </div>
    </header>

    <div class="app-shell" id="app-shell">
      <aside class="sidebar" id="sidebar" data-tour="sidebar">
        <nav class="sidebar-nav" id="main-nav">
          <a class="tab sx-a58b07" href="/" data-link>Dashboard</a>
          <button type="button" class="sidebar-search-btn" id="btn-cmd-palette" data-tour="topbar-search" title="Ir a pantalla (Ctrl+K)">
            ${SEARCH_ICON_SVG}
            <span>Ir a...</span>
            <kbd>Ctrl+K</kbd>
          </button>
          ${navHtml}
        </nav>
        <div class="sidebar-footer" id="sidebar-footer">
          <div id="topbar-empresa-wrap" data-tour="topbar-empresa"></div>
          <button type="button" class="sidebar-search-btn" id="btn-topbar-tutorials" data-tour="topbar-help" title="Abrir Centro de Tutoriales y Guías">
            <span>? Tutoriales y Guías</span>
          </button>
          <button type="button" class="btn secondary btn-sm" id="btn-density" aria-pressed="false" title="Alternar densidad: cómoda / compacta">Densidad: Cómoda</button>
          <div class="sidebar-user-box sx-cb4589" id="topbar-user-box">
            <div class="sidebar-user-info">
              <span class="sidebar-user-group" id="topbar-user-group"></span>
              <strong class="sidebar-user-name" id="topbar-user-name"></strong>
            </div>
            <button type="button" class="btn secondary btn-sm" id="btn-logout">Salir</button>
          </div>
        </div>
      </aside>
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
      <main class="container main-content" id="app-view"></main>
    </div>

    <div class="toast-container" id="toast-container"></div>

    <div class="cmd-palette-backdrop" id="cmd-palette-backdrop" hidden>
      <div class="cmd-palette" role="dialog" aria-modal="true" aria-label="Ir a pantalla">
        <div class="cmd-palette-head">
          ${SEARCH_ICON_SVG}
          <input type="text" class="cmd-palette-input" id="cmd-palette-input" placeholder="Buscar pantalla o módulo (ej: stock, ventas, mayor)..." autocomplete="off" />
          <button type="button" class="btn btn-sm secondary" id="cmd-palette-close">Esc</button>
        </div>
        <div class="cmd-palette-list" id="cmd-palette-list"></div>
      </div>
    </div>
  `;

  initCommandPalette();
  initDensityToggle();
}

function initDensityToggle() {
  const btn = document.getElementById('btn-density');
  if (!btn) return;
  const root = document.documentElement;
  const paint = () => {
    const compact = root.dataset.density === 'compact';
    btn.setAttribute('aria-pressed', String(compact));
    btn.textContent = compact ? 'Densidad: Compacta' : 'Densidad: Cómoda';
  };
  btn.addEventListener('click', () => {
    const next = root.dataset.density === 'compact' ? 'comfortable' : 'compact';
    root.dataset.density = next;
    try { localStorage.setItem('vng-density', next); } catch { /* storage no disponible */ }
    paint();
  });
  paint();
}

function initCommandPalette() {
  const backdrop = document.getElementById('cmd-palette-backdrop');
  const input = document.getElementById('cmd-palette-input');
  const list = document.getElementById('cmd-palette-list');
  const openBtn = document.getElementById('btn-cmd-palette');
  const closeBtn = document.getElementById('cmd-palette-close');
  if (!backdrop || !input || !list) return;

  let activeIdx = 0;
  let currentItems = [];

  const getRoutes = () => {
    const links = Array.from(document.querySelectorAll('#main-nav a.tab[data-link]'));
    const routeItems = links
      .filter(a => {
        if (a.style.display === 'none') return false;
        const grp = a.closest('details.nav-group');
        return !grp || grp.style.display !== 'none';
      })
      .map(a => {
        const groupEl = a.closest('details.nav-group')?.querySelector('.nav-group-title');
        return {
          label: a.textContent.trim(),
          href: a.getAttribute('href'),
          group: groupEl ? groupEl.textContent.trim() : 'General',
          el: a,
        };
      });
    routeItems.push({
      label: 'Ver atajos de teclado (?)',
      href: 'shortcut:help',
      group: 'Ayuda',
      onSelect: () => openShortcutsHelpModal(),
    });
    return routeItems;
  };

  const renderList = () => {
    const q = input.value.trim().toLowerCase();
    const routes = getRoutes();
    currentItems = q
      ? routes.filter(r => r.label.toLowerCase().includes(q) || r.group.toLowerCase().includes(q) || r.href.toLowerCase().includes(q))
      : routes;
    if (activeIdx >= currentItems.length) activeIdx = 0;

    if (!currentItems.length) {
      list.innerHTML = '<div class="muted sx-d80e5a">Sin resultados.</div>';
      return;
    }

    list.innerHTML = currentItems.map((r, i) => `
      <button type="button" class="cmd-palette-item ${i === activeIdx ? 'is-active' : ''}" data-cmd-idx="${i}">
        <span>${esc(r.label)}</span>
        <span class="cmd-palette-group">${esc(r.group)}</span>
      </button>
    `).join('');

    list.querySelectorAll('[data-cmd-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = currentItems[Number(btn.dataset.cmdIdx)];
        if (item) {
          closePalette();
          if (typeof item.onSelect === 'function') item.onSelect();
          else item.el.click();
        }
      });
    });
  };

  const openPalette = () => {
    if (!window.__currentUser) return;
    backdrop.hidden = false;
    input.value = '';
    activeIdx = 0;
    renderList();
    setTimeout(() => input.focus(), 10);
  };

  const closePalette = () => {
    backdrop.hidden = true;
  };

  openBtn?.addEventListener('click', openPalette);
  closeBtn?.addEventListener('click', closePalette);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closePalette();
  });

  input.addEventListener('input', () => {
    activeIdx = 0;
    renderList();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentItems.length) { activeIdx = (activeIdx + 1) % currentItems.length; renderList(); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentItems.length) { activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length; renderList(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = currentItems[activeIdx];
      if (item) {
        closePalette();
        if (typeof item.onSelect === 'function') item.onSelect();
        else item.el.click();
      }
    } else if (e.key === 'Escape') {
      closePalette();
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (backdrop.hidden) openPalette();
      else closePalette();
    } else if (e.key === 'Escape' && !backdrop.hidden) {
      closePalette();
    }
  });
}
