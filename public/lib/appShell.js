import { esc, fmtMoney, fmtDateAr, setDecimalesConfig, sonarAvisoNotificacion } from './format.js';
import { tiposPermitidos, mapearGrupoResultados, mapearResultadosBuscador, ordenarItemsPaleta } from './cmdPaletteSearch.js';
import { openShortcutsHelpModal } from './shortcuts.js';
import { toast, api } from './api.js';
import { defaultFrontendRegistry } from './moduleRegistry.js';
import { navigate } from '../router.js';
import { ICONS } from './icons.js';
import { APP_ICONS } from './appIcons.js';
import { watchHidBarcodeScanner } from './barcodeScanner.js';

export const ICONO_POR_GRUPO_NAV = {
  produccion: 'zap', inventario: 'archive', ventas: 'pay', compras: 'receive',
  contactos: 'info', pos: 'screen', crm: 'poll', proyectos: 'columns',
  legal: 'fileText', canales: 'forward', tesoreria: 'collect', contabilidad: 'table',
  rrhh: 'history', correo: 'send', mensajes: 'emoji', sistema: 'search',
};

export const NAV_GROUPS = [
  {
    key: 'produccion',
    moduleId: 'mrp',
    title: 'Producción',
    items: [
      { href: '/requerimientos', label: 'Requerimientos', menu: 'Órdenes', perm: 'produccion.ver' },
      { href: '/ordenes', label: 'Órdenes', menu: 'Órdenes', perm: 'produccion.ver' },
      { href: '/produccion/seguimiento', label: 'Seguimiento', menu: 'Órdenes', perm: 'produccion.ver' },
      { href: '/produccion/etapas', label: 'Etapas', menu: 'Configuración', perm: 'produccion.ver' },
      { href: '/pendientes', label: 'Pendientes', menu: 'Órdenes', perm: 'produccion.ver' },
      { href: '/produccion/taller', label: 'Mi taller', menu: 'Órdenes', perm: 'produccion.taller' },
      { href: '/eop', label: 'Fiduciario e-OP', menu: 'Órdenes', perm: 'eop.ver', moduleId: 'eop' },
      { href: '/recetas', label: 'Recetas', menu: 'Configuración', perm: 'produccion.ver' },
    ],
  },
  {
    key: 'inventario',
    moduleId: 'inventario',
    title: 'Inventario',
    items: [
      { href: '/productos', label: 'Productos', menu: 'Catálogo', perm: 'inventario.ver' },
      { href: '/inventario/edicion-masiva', label: 'Edición masiva', menu: 'Catálogo', perm: 'inventario.editar' },
      { href: '/inventario/categorias', label: 'Configuración de catálogo', menu: 'Catálogo', perm: 'inventario.ver' },
      { href: '/inventario', label: 'Existencias', menu: 'Stock', perm: 'inventario.ver' },
      { href: '/operaciones-stock', label: 'Operaciones', menu: 'Stock', perm: 'inventario.ver' },
      { href: '/flotas', label: 'Flotas', menu: 'Stock', perm: 'flotas.ver' },
      { href: '/inventario/cuadro-stock', label: 'Cuadro de stock', menu: 'Reportes', perm: 'inventario.ver' },
      { href: '/inventario/flujo-stock', label: 'Flujo de Stock', menu: 'Reportes', perm: 'inventario.ver' },
      { href: '/inventario/kardex', label: 'Kardex valorizado', menu: 'Reportes', perm: 'inventario.ver' },
      { href: '/inventario/trazabilidad', label: 'Trazabilidad de lotes', menu: 'Reportes', perm: 'inventario.ver' },
      { href: '/inventario/rutas', label: 'Rutas de stock', menu: 'Reportes', perm: 'inventario.ver', feature: 'inventario.rutas_stock' },
      { href: '/inventario/costos', label: 'Costos consolidados', menu: 'Reportes', perm: 'inventario.ver' },
    ],
  },
  {
    key: 'ventas',
    moduleId: 'ventas',
    title: 'Ventas',
    items: [
      { href: '/ventas', label: 'Facturas', menu: 'Comprobantes', perm: 'ventas.ver' },
      { href: '/pedidos-venta', label: 'Pedidos de venta', menu: 'Comprobantes', perm: 'ventas.ver' },
      { href: '/ventas/notas-credito', label: 'Notas de Crédito', menu: 'Comprobantes', perm: 'ventas.ver' },
      { href: '/ventas/notas-debito', label: 'Notas de Débito', menu: 'Comprobantes', perm: 'ventas.ver' },
      { href: '/crm/comisiones', label: 'Comisiones', menu: 'Comercial', perm: 'ventas.ver' },
      { href: '/condiciones-comerciales', label: 'Condiciones', menu: 'Comercial', perm: 'ventas.ver' },
    ],
  },
  {
    key: 'compras',
    moduleId: 'compras',
    title: 'Compras',
    items: [
      { href: '/ordenes-compra', label: 'Órdenes de Compra', menu: 'Órdenes y Facturas', perm: 'compras.ver' },
      { href: '/compras', label: 'Facturas', menu: 'Órdenes y Facturas', perm: 'compras.ver' },
      { href: '/compras/notas-credito', label: 'Notas de Crédito', menu: 'Órdenes y Facturas', perm: 'compras.ver' },
      { href: '/compras/notas-debito', label: 'Notas de Débito', menu: 'Órdenes y Facturas', perm: 'compras.ver' },
      { href: '/cronograma', label: 'Abastecimiento', menu: 'Abastecimiento', perm: 'compras.ver' },
    ],
  },
  {
    key: 'contactos',
    moduleId: 'contactos',
    title: 'Contactos',
    items: [
      { href: '/contactos', label: 'Contactos', perm: 'contactos.ver' },
      { href: '/contactos/categorias', label: 'Categorías de Contactos', perm: 'contactos.ver' },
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
      { href: '/crm/pipeline', label: 'Pipeline', perm: 'ventas.ver' },
      { href: '/crm/analiticas', label: 'Analíticas', perm: 'ventas.ver' },
      { href: '/crm/bandeja', label: 'Bandeja', perm: 'ventas.ver' },
    ],
  },
  {
    key: 'proyectos',
    moduleId: 'proyectos',
    title: 'Proyectos y Documentos',
    items: [
      { href: '/proyectos', label: 'Proyectos', menu: 'Gestión', perm: 'proyectos.ver' },
      { href: '/casos', label: 'Casos', menu: 'Gestión', perm: 'casos.ver' },
      { href: '/proyectos/calendario', label: 'Calendario', menu: 'Gestión', perm: 'proyectos.ver' },
      { href: '/proyectos/documentos', label: 'Base de Conocimiento', menu: 'Documentos', perm: 'proyectos.ver' },
      { href: '/proyectos/hojas', label: 'Tablas y Hojas', menu: 'Datos', perm: 'proyectos.ver' },
      { href: '/proyectos/tableros', label: 'Tableros y Productividad', menu: 'Datos', perm: 'proyectos.ver' },
      { href: '/proyectos/expedientes', label: 'Expedientes y Carpetas', menu: 'Documentos', perm: 'proyectos.ver' },
      { href: '/proyectos/contratos', label: 'Contratos y Plantillas', menu: 'Documentos', perm: 'proyectos.ver' },
      { href: '/proyectos/archivos', label: 'Archivos y PDF', menu: 'Documentos', perm: 'proyectos.ver' },
      { href: '/tareas', label: 'Todas las Tareas', menu: 'Gestión', perm: 'proyectos.ver' },
    ],
  },
  {
    key: 'legal',
    moduleId: 'legal',
    title: 'Legal',
    items: [
      { href: '/legal', label: 'Legal y Bóveda', perm: 'legal.ver', moduleId: 'legal' },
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
      { href: '/tesoreria', label: 'Cuentas y Pagos', menu: 'Operaciones', perm: 'tesoreria.ver' },
      { href: '/tesoreria/flujo-caja', label: 'Flujo de Caja', menu: 'Operaciones', perm: 'tesoreria.ver' },
      { href: '/tesoreria/cheques', label: 'Cheques', menu: 'Operaciones', perm: 'tesoreria.ver' },
      { href: '/tesoreria/prestamos', label: 'Préstamos', menu: 'Operaciones', perm: 'tesoreria.ver' },
      { href: '/tesoreria/conciliacion', label: 'Conciliación', menu: 'Operaciones', perm: 'tesoreria.ver' },
      { href: '/reportes/margen-consolidado', label: 'Margen consolidado', menu: 'Operaciones', perm: 'tesoreria.ver' },
    ],
  },
  {
    key: 'contabilidad',
    moduleId: 'contabilidad',
    title: 'Contabilidad',
    items: [
      { href: '/contabilidad', label: 'Libro Diario', menu: 'Libros', perm: 'contabilidad.ver' },
      { href: '/contabilidad/mayor', label: 'Libro Mayor', menu: 'Libros', perm: 'contabilidad.ver' },
      { href: '/contabilidad/balance', label: 'Balance', menu: 'Libros', perm: 'contabilidad.ver' },
      { href: '/contabilidad/plan-cuentas', label: 'Plan de Cuentas', menu: 'Configuración', perm: 'contabilidad.ver' },
      { href: '/contabilidad/impuestos', label: 'Impuestos', menu: 'Fiscal', perm: 'contabilidad.ver', moduleId: 'afip' },
      { href: '/contabilidad/libros-fiscales', label: 'Libros IVA', menu: 'Fiscal', perm: 'contabilidad.ver', moduleId: 'afip' },
      { href: '/contabilidad/posicion-iva', label: 'Posición IVA', menu: 'Fiscal', perm: 'contabilidad.ver', moduleId: 'afip' },
      { href: '/contabilidad/activos-fijos', label: 'Activos Fijos', menu: 'Configuración', perm: 'contabilidad.ver' },
      { href: '/contabilidad/cierres', label: 'Cierres', menu: 'Configuración', perm: 'contabilidad.ver' },
      { href: '/contabilidad/planificacion', label: 'Recurrentes y Presupuestos', menu: 'Configuración', perm: 'contabilidad.ver' },
    ],
  },
  {
    key: 'rrhh',
    moduleId: 'rrhh',
    title: 'RRHH / Nómina',
    items: [
      { href: '/rrhh/liquidaciones', label: 'Liquidaciones', menu: 'Liquidación y Sueldos', perm: 'rrhh.ver' },
      { href: '/rrhh/conceptos', label: 'Conceptos y Topes', menu: 'Liquidación y Sueldos', perm: 'rrhh.ver' },
      { href: '/rrhh/licencias', label: 'Licencias y Ausencias', menu: 'Liquidación y Sueldos', perm: 'rrhh.ver' },
      { href: '/rrhh/art', label: 'ART y Siniestros', menu: 'Liquidación y Sueldos', perm: 'rrhh.ver' },
      { href: '/rrhh/empleados', label: 'Empleados', menu: 'Personal', perm: 'rrhh.ver' },
      { href: '/rrhh/convenios', label: 'Convenios CCT', menu: 'Personal', perm: 'rrhh.ver' },
      { href: '/rrhh/reclutamiento', label: 'Reclutamiento', menu: 'Personal', perm: 'rrhh.ver', feature: 'rrhh.reclutamiento' },
    ],
  },
  {
    key: 'correo',
    title: 'Correo',
    items: [
      { href: '/configuracion/correo', label: 'Correos y plantillas', perm: 'sistema.mail' },
      { href: '/configuracion/correo/nuevo', label: 'Nuevo correo', perm: 'sistema.mail' },
    ],
  },
  {
    key: 'mensajes',
    moduleId: 'mensajes-internos',
    title: 'Conversaciones',
    items: [
      { href: '/mensajes', label: 'Bandeja de entrada', moduleId: 'mensajes-internos' },
      { href: '/mensajes/preferencias', label: 'Preferencias', moduleId: 'mensajes-internos' },
    ],
  },
  {
    key: 'sistema',
    title: 'Configuración',
    items: [
      { href: '/configuracion', label: 'Ajustes de Empresa', menu: 'Empresa', perm: 'sistema.config' },
      { href: '/tableros', label: 'Tableros e informes', menu: 'Empresa', perm: 'sistema.config' },
      { href: '/config/afip', label: 'Facturación Electrónica (ARCA)', menu: 'Empresa', perm: 'sistema.config', moduleId: 'afip' },
      { href: '/config/comprobantes', label: 'Comprobantes y Secuencias', menu: 'Empresa', perm: 'sistema.config' },
      { href: '/sistema/usuarios', label: 'Usuarios', menu: 'Administración', perm: 'sistema.usuarios' },
      { href: '/sistema/grupos', label: 'Grupos y Permisos', menu: 'Administración', perm: 'sistema.usuarios' },
      { href: '/sistema/apps', label: 'Aplicaciones y Módulos', menu: 'Administración', perm: 'sistema.config' },
      { href: '/sistema/importacion', label: 'Importación y Exportación', menu: 'Integraciones', perm: 'sistema.config', permAny: ['sistema.importar', 'sistema.config'] },
      { href: '/sistema/integraciones', label: 'Acceso para sistemas externos', menu: 'Integraciones', perm: 'sistema.config' },
      { href: '/sistema/integraciones/docs', label: 'Documentación API', menu: 'Integraciones', perm: 'sistema.config' },
      { href: '/configuracion/slack', label: 'Slack y notificaciones', menu: 'Integraciones', perm: 'sistema.config' },
      { href: '/configuracion/ia', label: 'IA del bot', menu: 'Integraciones', perm: 'sistema.config' },
      { href: '/bases-datos', label: 'Bases de Datos', menu: 'Administración', perm: 'sistema.config' },
    ],
  },
];

const SEARCH_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;
const BELL_ICON_SVG = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;

let empresaSelectorOnSwitched = null;
let totalNotifsPrevio = null;
let timerNotificaciones = null;
let recargarPanelNotif = null;

export async function refrescarContadorNotificaciones() {
  const badge = document.getElementById('topbar-notif-badge');
  const btn = document.getElementById('btn-topbar-notif');
  if (!badge) return;
  if (!window.__currentUser) {
    badge.hidden = true;
    return;
  }
  try {
    const res = await api('/api/mensajes/bandeja');
    const total = Number(res?.no_leidas ?? 0);
    if (totalNotifsPrevio !== null && total > totalNotifsPrevio && window.__notifSonido === true) sonarAvisoNotificacion();
    totalNotifsPrevio = total;
    badge.hidden = !(total > 0);
    badge.textContent = total > 99 ? '99+' : String(total);
    if (btn) btn.setAttribute('aria-label', total ? `Notificaciones de Conversaciones: ${total} sin leer` : 'Notificaciones de Conversaciones');
    const panelAbierto = document.getElementById('topbar-notif-panel');
    if (panelAbierto && !panelAbierto.hidden && recargarPanelNotif) void recargarPanelNotif();
  } catch {
    badge.hidden = true;
  }
}

export function iniciarPollingNotificaciones() {
  void refrescarContadorNotificaciones();
  if (timerNotificaciones) return;
  timerNotificaciones = setInterval(() => { void refrescarContadorNotificaciones(); }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refrescarContadorNotificaciones();
  });
}

export async function refreshTopbarEmpresaSelector() {
  const res = await api('/api/auth/me');
  if (res?.formatos) setDecimalesConfig(res.formatos);
  const user = res?.user;
  if (!user) return;
  window.__currentUser = user;
  totalNotifsPrevio = null;
  void api('/api/mensajes/preferencias').then((prefs) => { window.__notifSonido = Boolean(prefs?.notif_escritorio); }).catch(() => null);
  renderTopbarEmpresaSelector(user, empresaSelectorOnSwitched);
  iniciarPollingNotificaciones();
  void refrescarContadorNotificaciones();
}

export function renderTopbarEmpresaSelector(user, onSwitched = null) {
  empresaSelectorOnSwitched = onSwitched;
  const wrap = document.getElementById('topbar-empresa-wrap');
  if (!wrap) return;
  if (!user) {
    wrap.innerHTML = '';
    return;
  }
  const empresas = Array.isArray(user.empresas) && user.empresas.length
    ? user.empresas
    : [{ id: user.empresa_id || 1, razon_social: user.empresa_razon_social || user.empresa_nombre || 'Empresa Principal', nombre_fantasia: user.empresa_nombre_fantasia || user.empresa_nombre || '', cuit: user.empresa_cuit || '' }];
  const activa = empresas.find(e => Number(e.id) === Number(user.empresa_id)) || empresas[0];
  // Etiqueta: primero la razón social, después el nombre de fantasía (si difiere) y el CUIT.
  const razonDe = (e) => e.razon_social || e.nombre_fantasia || `Empresa #${e.id}`;
  const fantasiaDe = (e) => (e.nombre_fantasia && e.nombre_fantasia !== razonDe(e)) ? e.nombre_fantasia : '';
  const detalleDe = (e) => [fantasiaDe(e), e.cuit ? `CUIT ${e.cuit}` : ''].filter(Boolean).join(' · ');
  const activaLabel = [razonDe(activa), fantasiaDe(activa), activa.cuit].filter(Boolean).join(' · ');
  wrap.innerHTML = `
    <div class="topbar-empresa-wrap-inner">
      <button type="button" id="topbar-empresa-btn" class="topbar-empresa-select" title="Empresa / CUIT activo" aria-label="Empresa activa" aria-haspopup="menu" aria-expanded="false">
        <span class="topbar-empresa-label">${esc(activaLabel)}</span><span class="row-field-chev" aria-hidden="true">▾</span>
      </button>
      <div id="topbar-empresa-menu" class="navbar-dropdown topbar-empresa-menu" role="menu" hidden>
        ${empresas.map(e => {
          const esActiva = Number(e.id) === Number(user.empresa_id);
          return `<button type="button" class="navbar-dropdown-item topbar-empresa-item${esActiva ? ' active' : ''}" role="menuitemradio" aria-checked="${esActiva}" data-empresa-id="${e.id}"><span><span class="topbar-empresa-item-nombre">${esc(razonDe(e))}</span>${detalleDe(e) ? `<span class="muted text-sm topbar-empresa-item-cuit">${esc(detalleDe(e))}</span>` : ''}</span><span class="check" aria-hidden="true">✓</span></button>`;
        }).join('')}
      </div>
    </div>
  `;
  const empBtn = wrap.querySelector('#topbar-empresa-btn');
  const empMenu = wrap.querySelector('#topbar-empresa-menu');
  const setEmpresaOpen = (open) => {
    if (!empMenu) return;
    empMenu.hidden = !open;
    empBtn?.setAttribute('aria-expanded', String(open));
  };
  empBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (empMenu?.hidden) window.__closeNavbarMenus?.();
    setEmpresaOpen(empMenu?.hidden ?? false);
  });
  empMenu?.querySelectorAll('[data-empresa-id]').forEach(item => {
    item.addEventListener('click', async () => {
      const empresaId = Number(item.dataset.empresaId);
      setEmpresaOpen(false);
      if (!empresaId || empresaId === Number(user.empresa_id)) return;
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
  });
  if (!window.__empresaMenuDocBound) {
    window.__empresaMenuDocBound = true;
    document.addEventListener('click', (e) => {
      const m = document.getElementById('topbar-empresa-menu');
      if (m && !m.hidden && !e.target.closest('#topbar-empresa-wrap')) m.hidden = true;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const m = document.getElementById('topbar-empresa-menu');
      if (m) m.hidden = true;
    });
  }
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
    return `<a class="tab" href="${it.href}" data-link${it.perm ? ` data-perm="${it.perm}"` : ''}${Array.isArray(it.permAny) ? ` data-perm-any="${it.permAny.join(',')}"` : ''}${it.moduleId ? ` data-module-id="${it.moduleId}"` : ''}>${it.label}</a>`;
  };
  const navHtml = [...NAV_GROUPS].sort((a, b) => a.title.localeCompare(b.title, 'es')).map(g => `
    <details class="nav-group" data-group="${g.key}"${g.moduleId ? ` data-module-id="${g.moduleId}"` : ''}>
      <summary class="nav-group-title"><span class="sidebar-group-lead"><span class="sidebar-group-icon">${APP_ICONS[g.key] || ICONS[ICONO_POR_GRUPO_NAV[g.key] || 'columns'] || ''}</span><span>${g.title}</span></span></summary>
      <div class="nav-group-items">
        ${g.items.map(renderNavItem).join('')}
      </div>
    </details>
  `).join('');

  targetEl.innerHTML = `
    <a class="skip-link" href="#app-view">Saltar al contenido</a>
    <header class="topbar">
      <div class="topbar-inner navbar-inner">
        <div class="navbar-left">
        <button type="button" id="btn-toggle-sidebar" class="drawer-toggle" aria-label="Alternar menú">☰</button>
        <div class="navbar-module-wrap">
          <button type="button" id="navbar-module-btn" class="navbar-module-btn" aria-haspopup="true" aria-expanded="false" title="Cambiar de módulo">
            <span id="navbar-module-label">Módulo</span>
          </button>
          <div id="navbar-module-menu" class="navbar-dropdown" role="menu" hidden>
            ${[...NAV_GROUPS].sort((a, b) => a.title.localeCompare(b.title, 'es')).map(g => {
              const hrefModulo = g.items.flatMap(it => (Array.isArray(it.children) && it.children.length ? it.children : [it]))[0]?.href || '/';
              return `<a href="${esc(hrefModulo)}" data-link class="navbar-dropdown-item" role="menuitem" data-navbar-module="${esc(g.key)}"${g.moduleId ? ` data-module-id="${esc(g.moduleId)}"` : ''}><span class="navbar-module-icon">${APP_ICONS[g.key] || ICONS[ICONO_POR_GRUPO_NAV[g.key] || 'columns'] || ''}</span>${esc(g.title)}</a>`;
            }).join('')}
          </div>
        </div>
        <nav class="navbar-screens" id="navbar-screens" aria-label="Pantallas del módulo"></nav>
        </div>
        <a href="/" data-link class="brand brand-center" title="Ir al Dashboard" aria-label="Ir al Dashboard">
          <div class="brand-icon">
            <img src="/favicon.svg" alt="VG" width="34" height="34" />
          </div>
          <div class="brand-text">
            <h1>Vagnora<span class="brand-erp">ERP</span></h1>
            <p class="subtitle">ERP · MRP · MES · Contabilidad</p>
          </div>
        </a>
        <div class="topbar-actions navbar-actions">
          <a class="topbar-db-badge sx-cb4589" id="topbar-db-badge" href="/bases-datos" data-link title="Cambiar base de datos">Base: -</a>
          <div id="topbar-empresa-wrap" data-tour="topbar-empresa"></div>
          <div class="navbar-scan-wrap">
            <button type="button" id="btn-scan-mode" class="navbar-icon-btn" aria-haspopup="true" aria-expanded="false" title="Modo escaneo (código de barras)" aria-label="Modo escaneo (código de barras)">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="2" y="4" width="2" height="16"/><rect x="5.5" y="4" width="1.2" height="16"/><rect x="8.2" y="4" width="2.6" height="16"/><rect x="12.2" y="4" width="1.2" height="16"/><rect x="15" y="4" width="3" height="16"/><rect x="19.5" y="4" width="1.4" height="16"/></svg>
            </button>
            <div id="navbar-scan-panel" class="navbar-dropdown navbar-dropdown-right navbar-scan-panel" role="dialog" aria-label="Modo escaneo" hidden>
              <label class="navbar-scan-label" for="scan-mode-input">Escanee un código</label>
              <input type="search" id="scan-mode-input" class="navbar-scan-input" placeholder="Código de barras, SKU, ubicación o ticket…" autocomplete="off" />
              <p class="muted text-xs navbar-scan-hint">Producto → su ficha · Ubicación → Existencias · Ticket → la venta</p>
              <p id="scan-mode-result" class="navbar-scan-result" aria-live="polite"></p>
            </div>
          </div>
          <button type="button" id="btn-navbar-fichar" class="navbar-icon-btn" title="Fichar entrada o salida" aria-label="Fichar entrada o salida" hidden>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          </button>
          <div class="topbar-notif-wrap">
            <button type="button" class="navbar-icon-btn topbar-notif-btn" id="btn-topbar-notif" aria-haspopup="true" aria-expanded="false" title="Notificaciones" aria-label="Notificaciones de Conversaciones">
              ${BELL_ICON_SVG}
              <span class="topbar-notif-badge" id="topbar-notif-badge" hidden>0</span>
            </button>
            <div id="topbar-notif-panel" class="navbar-dropdown navbar-dropdown-right topbar-notif-panel" role="dialog" aria-label="Notificaciones" hidden>
              <div class="topbar-notif-head">
                <strong>Notificaciones</strong>
                <button type="button" class="btn btn-sm" id="topbar-notif-marcar">Marcar todas como leídas</button>
              </div>
              <div class="topbar-notif-filtros" role="group" aria-label="Filtrar notificaciones">
                <button type="button" class="topbar-notif-filtro activa" data-notif-filtro="todas">Todas</button>
                <button type="button" class="topbar-notif-filtro" data-notif-filtro="no-leidas">No leídas</button>
                <button type="button" class="topbar-notif-filtro" data-notif-filtro="leidas">Leídas</button>
              </div>
              <div id="topbar-notif-lista" class="topbar-notif-lista"><p class="muted text-xs">Cargando…</p></div>
              <a href="/mensajes/bandeja" data-link class="topbar-notif-ver">Ver bandeja completa</a>
            </div>
          </div>
          <button type="button" id="btn-cmd-palette" class="navbar-icon-btn" data-tour="topbar-search" title="Buscar pantalla (Ctrl+K)" aria-label="Buscar pantalla (Ctrl+K)">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>
          </button>
          <button type="button" id="btn-topbar-tutorials" class="navbar-icon-btn" data-tour="topbar-help" title="Tutoriales y guías" aria-label="Tutoriales y guías">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.3a2.6 2.6 0 1 1 3.4 2.5c-.7.3-.9.7-.9 1.4"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/></svg>
          </button>
          <button type="button" id="btn-theme-toggle-nav" class="navbar-icon-btn" title="Cambiar a modo oscuro" aria-label="Cambiar entre modo claro y modo oscuro" aria-pressed="false">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
          </button>
          <div class="navbar-user-wrap" id="topbar-user-box">
            <button type="button" id="btn-user-menu" class="navbar-icon-btn" aria-haspopup="true" aria-expanded="false" title="Usuario" aria-label="Usuario">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            </button>
            <div id="navbar-user-menu" class="navbar-dropdown navbar-dropdown-right" role="menu" hidden>
              <div class="navbar-user-info">
                <span id="topbar-user-avatar" aria-hidden="true"></span>
                <span class="navbar-user-texts">
                  <strong id="topbar-user-name"></strong>
                  <span id="topbar-user-group" class="muted text-xs"></span>
                  <span id="topbar-user-email" class="muted text-xs"></span>
                  <span id="topbar-user-empresa" class="muted text-xs"></span>
                  <span id="topbar-user-base" class="muted text-xs"></span>
                </span>
              </div>
              <a href="#" id="navbar-mi-usuario-item" data-link class="navbar-dropdown-item" role="menuitem" hidden>Mi usuario</a>
              <a href="/mi-portal" id="navbar-mi-portal-item" data-link class="navbar-dropdown-item" role="menuitem" hidden>Mi portal</a>
              <a href="/mi-cuenta/seguridad" data-link class="navbar-dropdown-item" role="menuitem">Seguridad</a>
              <button type="button" id="btn-theme-toggle" class="navbar-dropdown-item" role="menuitem" aria-pressed="false">Tema oscuro</button>
              <a href="/configuracion" data-link class="navbar-dropdown-item" role="menuitem">Configuración de empresa</a>
              <button type="button" id="btn-logout" class="navbar-dropdown-item" role="menuitem">Salir</button>
            </div>
          </div>
        </div>
      </div>
    </header>

    <div class="app-shell" id="app-shell">
      <aside class="sidebar" id="sidebar" data-tour="sidebar">
        <div class="sidebar-top">
          <a href="/" data-link class="sidebar-brand" title="Ir al Dashboard" aria-label="Ir al Dashboard">
            <img src="/favicon.svg" alt="VG" width="26" height="26" />
            <span>Vagnora<span class="brand-erp">ERP</span></span>
          </a>
          <button type="button" class="sidebar-close-btn" id="btn-close-sidebar" aria-label="Cerrar menú" title="Cerrar menú">×</button>
        </div>
        <nav class="sidebar-nav" id="main-nav">
          ${navHtml}
        </nav>
        <div class="sidebar-footer-actions">
          <button type="button" class="sidebar-footer-btn" id="sidebar-btn-theme">Tema</button>
          <button type="button" class="sidebar-footer-btn" id="sidebar-btn-help">Tutoriales</button>
        </div>
      </aside>
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
      <main class="container main-content" id="app-view" tabindex="-1"></main>
    </div>

    <div class="toast-container" id="toast-container" role="status" aria-live="polite"></div>

    <div class="cmd-palette-backdrop" id="cmd-palette-backdrop" hidden>
      <div class="cmd-palette" role="dialog" aria-modal="true" aria-label="Ir a pantalla">
        <div class="cmd-palette-head">
          ${SEARCH_ICON_SVG}
          <input type="text" class="cmd-palette-input" id="cmd-palette-input" placeholder="Buscar pantalla, módulo o producto por código/nombre..." autocomplete="off" />
          <button type="button" class="btn btn-sm secondary" id="cmd-palette-close">Esc</button>
        </div>
        <div class="cmd-palette-list" id="cmd-palette-list"></div>
      </div>
    </div>
  `;

  initCommandPalette();
  initNavbar();
  initScanMode();
  initNotifPanel();

  const sidebarEl = document.getElementById('sidebar');
  const sincronizarDrawerActivo = () => {
    const path = String(window.location.pathname || '/').replace(/\/+$/, '') || '/';
    let mejorLink = null;
    let mejorLen = -1;
    sidebarEl?.querySelectorAll('#main-nav a.tab[href]').forEach((a) => {
      const href = String(a.getAttribute('href') || '').split('?')[0].replace(/\/+$/, '') || '/';
      const coincide = href === path || (href !== '/' && path.startsWith(`${href}/`));
      a.classList.remove('active');
      if (coincide && href.length > mejorLen) { mejorLen = href.length; mejorLink = a; }
    });
    sidebarEl?.querySelectorAll('#main-nav details.nav-group').forEach((g) => g.classList.remove('has-active'));
    if (mejorLink) {
      mejorLink.classList.add('active');
      const sg = mejorLink.closest('details.nav-subgroup');
      if (sg) sg.open = true;
      const grp = mejorLink.closest('details.nav-group');
      if (grp) { grp.classList.add('has-active'); grp.open = true; }
    }
  };
  document.getElementById('btn-toggle-sidebar')?.addEventListener('click', sincronizarDrawerActivo);
  sidebarEl?.querySelector('#btn-close-sidebar')?.addEventListener('click', () => {
    document.getElementById('app-shell')?.classList.remove('sidebar-open');
  });
  sidebarEl?.querySelector('#sidebar-btn-theme')?.addEventListener('click', () => {
    document.getElementById('btn-theme-toggle-nav')?.click();
  });
  sidebarEl?.querySelector('#sidebar-btn-help')?.addEventListener('click', () => {
    document.getElementById('app-shell')?.classList.remove('sidebar-open');
    document.getElementById('btn-topbar-tutorials')?.click();
  });
}

function initNotifPanel() {
  const btn = document.getElementById('btn-topbar-notif');
  const panel = document.getElementById('topbar-notif-panel');
  const lista = document.getElementById('topbar-notif-lista');
  if (!btn || !panel || !lista) return;
  let items = [];
  let filtro = 'todas';

  const hrefDe = (n) => {
    if (n.tipo === 'tarea' && n.entidad_id) return `/tareas/${Number(n.entidad_id)}`;
    const msg = n.mensaje;
    if (n.canal_id) return `/mensajes/canal/${Number(n.canal_id)}`;
    if (msg?.entidad_tipo) {
      const rutas = { venta: '/ventas/', compra: '/compras/', caso: '/casos/', proyecto: '/proyectos/', contacto: '/contactos/' };
      const base = rutas[msg.entidad_tipo];
      if (base) return `${base}${msg.entidad_id}`;
    }
    if (msg) {
      const yoId = Number(window.__currentUser?.id || 0);
      const otroId = Number(msg.remitente_usuario_id) === yoId ? Number(msg.destinatario_usuario_id) : Number(msg.remitente_usuario_id);
      if (otroId) return `/mensajes/${otroId}`;
    }
    return '/mensajes/bandeja';
  };

  const pintar = () => {
    const filtradas = items.filter((n) => {
      if (filtro === 'no-leidas') return !n.leida_en;
      if (filtro === 'leidas') return Boolean(n.leida_en);
      return true;
    });
    lista.innerHTML = filtradas.length ? filtradas.map((n) => {
      const msg = n.mensaje;
      const titulo = n.tipo === 'tarea' ? (n.titulo || 'Tarea') : (n.canal_nombre ? `#${n.canal_nombre}` : (msg?.remitente_nombre || 'Mensaje'));
      const texto = String((n.tipo === 'tarea' ? n.cuerpo : null) || msg?.cuerpo || msg?.asunto || 'Adjunto').replace(/\*\*/g, '');
      return `<div class="topbar-notif-item${n.leida_en ? ' leida' : ''}">
        <button type="button" class="topbar-notif-main" data-notif-ir="${n.id}">
          <span class="topbar-notif-titulo">${esc(titulo)}${n.leida_en ? '' : ' <span class="topbar-notif-nuevo">Nuevo</span>'}</span>
          <span class="topbar-notif-texto">${esc(texto)}</span>
          <span class="topbar-notif-fecha">${esc(fmtDateAr(n.creado_en))}</span>
        </button>
        <button type="button" class="topbar-notif-descartar" data-notif-descartar="${n.id}" title="Descartar notificación" aria-label="Descartar notificación">×</button>
      </div>`;
    }).join('') : `<p class="muted text-xs">${items.length ? 'Ninguna notificación en este filtro.' : 'No tenés notificaciones.'}</p>`;
    lista.querySelectorAll('[data-notif-ir]').forEach((b) => {
      b.addEventListener('click', async () => {
        const n = items.find((x) => Number(x.id) === Number(b.dataset.notifIr));
        if (!n) return;
        await api(`/api/mensajes/bandeja/${n.id}/leida`, { method: 'POST', body: {} }).catch(() => null);
        if (!n.leida_en) n.leida_en = new Date().toISOString();
        setOpen(false);
        void refrescarContadorNotificaciones();
        navigate(hrefDe(n));
      });
    });
    lista.querySelectorAll('[data-notif-descartar]').forEach((b) => {
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = Number(b.dataset.notifDescartar);
        try {
          await api(`/api/mensajes/bandeja/${id}`, { method: 'DELETE' });
          items = items.filter((x) => Number(x.id) !== id);
          pintar();
          void refrescarContadorNotificaciones();
        } catch (err) {
          toast(err.message || 'No se pudo descartar la notificación', true);
        }
      });
    });
  };

  const cargar = async () => {
    const datos = await api('/api/mensajes/bandeja').catch(() => null);
    if (!datos) return;
    items = datos.notificaciones || [];
    pintar();
  };
  recargarPanelNotif = cargar;

  const setOpen = (open) => {
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.classList.toggle('active', open);
    if (open) void cargar();
  };
  window.__closeNotifPanel = () => setOpen(false);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const abrir = panel.hidden;
    window.__closeNavbarMenus?.();
    window.__closeScanPanel?.();
    setOpen(abrir);
  });
  panel.querySelectorAll('[data-notif-filtro]').forEach((b) => {
    b.addEventListener('click', () => {
      filtro = b.dataset.notifFiltro;
      panel.querySelectorAll('[data-notif-filtro]').forEach((x) => x.classList.toggle('activa', x === b));
      pintar();
    });
  });
  document.getElementById('topbar-notif-marcar')?.addEventListener('click', async () => {
    await api('/api/mensajes/bandeja/leidas', { method: 'POST', body: {} }).catch(() => null);
    const ahora = new Date().toISOString();
    items = items.map((n) => (n.leida_en ? n : { ...n, leida_en: ahora }));
    pintar();
    void refrescarContadorNotificaciones();
  });
  panel.querySelector('.topbar-notif-ver')?.addEventListener('click', () => setOpen(false));
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !e.target.closest('.topbar-notif-wrap')) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) setOpen(false);
  });
}

function initScanMode() {
  const btn = document.getElementById('btn-scan-mode');
  const panel = document.getElementById('navbar-scan-panel');
  const input = document.getElementById('scan-mode-input');
  const result = document.getElementById('scan-mode-result');
  if (!btn || !panel || !input) return;

  let ubicacionesCache = null;
  const setOpen = (open) => {
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.classList.toggle('active', open);
    window.__closeScanPanel = () => setOpen(false);
    if (open) {
      window.__closeNotifPanel?.();
      input.value = '';
      if (result) result.textContent = '';
      setTimeout(() => input.focus(), 10);
    }
  };
  const showResult = (txt, ok) => {
    if (!result) return;
    result.textContent = txt;
    result.classList.toggle('is-error', !ok);
  };
  const eanCheckDigit = (body12) => {
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const d = Number(body12[i]);
      sum += i % 2 === 0 ? d : d * 3;
    }
    return String((10 - (sum % 10)) % 10);
  };

  const resolveScan = async (rawCode) => {
    const code = String(rawCode || '').trim();
    if (!code) return;
    const q = code.toLowerCase();
    // Remitos impresos: payload unificado S<CUIT>-<NÚMERO>-<FECHA> (y legado S-<número>)
    const remitoBc = /^S(?:(\d{11})-)?([A-Za-z]+\d+)(?:-(\d{8}))?$/.exec(code);
    const remitoBcLegacy = remitoBc ? null : /^S-(.+)$/.exec(code);
    if (remitoBc || remitoBcLegacy) {
      const numBc = remitoBc ? remitoBc[2] : remitoBcLegacy[1];
      const fechaBc = remitoBc ? (remitoBc[3] || '') : '';
      const normNum = (v) => String(v || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const resOp = await api(`/api/operaciones-stock?search=${encodeURIComponent(numBc)}&pageSize=6`).catch(() => null);
      const itemsOp = Array.isArray(resOp) ? resOp : (resOp?.items || []);
      const hitOp = itemsOp.find(o =>
        normNum(o.numero) === normNum(numBc)
        && (!fechaBc || String(o.fecha || '').replace(/\D/g, '') === fechaBc));
      if (hitOp) {
        showResult(`Operación ${hitOp.numero}`, true);
        setOpen(false);
        navigate(`/operaciones-stock/${hitOp.id}`);
      } else {
        showResult(`Operación no encontrada: ${code}`, false);
        if (!panel.hidden) { input.value = ''; input.focus(); }
      }
      return;
    }
    // Comprobantes impresos: payload único V/C + CUIT + PV + número + fecha
    const docBc = /^([VCPK])(?:(\d{11})-)?(\d{4})-(\d{8})(?:-(\d{8}))?$/.exec(code);
    if (docBc) {
      const [, tipoBc, , pvBc, numBc, fechaBc] = docBc;
      const esCompraBc = tipoBc === 'C';
      const esTesoreriaBc = tipoBc === 'K' || tipoBc === 'P';
      const endpointBc = tipoBc === 'K' ? 'tesoreria/cobros' : tipoBc === 'P' ? 'tesoreria/pagos' : esCompraBc ? 'compras' : 'ventas';
      const resBc = await api(`/${endpointBc}?search=${encodeURIComponent(`${pvBc}-${numBc}`)}&pageSize=6`).catch(() => null);
      const itemsBc = Array.isArray(resBc) ? resBc : (resBc?.items || []);
      const hitBc = itemsBc.find(d =>
        String(d.numero || '').replace(/\D/g, '') === `${pvBc}${numBc}`
        && (!fechaBc || String(d.fecha || '').replace(/\D/g, '') === fechaBc));
      if (hitBc) {
        const labelBc = tipoBc === 'K' ? 'Cobro' : tipoBc === 'P' ? 'Pago' : esCompraBc ? 'Compra' : 'Venta';
        showResult(`${labelBc} ${hitBc.numero || `${pvBc}-${numBc}`}`, true);
        setOpen(false);
        navigate(esTesoreriaBc ? '/tesoreria' : esCompraBc ? `/compras/${hitBc.id}` : `/ventas/${hitBc.id}`);
      } else {
        showResult(`Comprobante no encontrado: ${code}`, false);
        if (!panel.hidden) { input.value = ''; input.focus(); }
      }
      return;
    }
    // Comprobantes legados: EAN 779 = venta, 780 = compra (id interno de 9 dígitos)
    if (/^78[09]\d{10}$/.test(code) && eanCheckDigit(code.slice(0, 12)) === code[12]) {
      const docId = Number(code.slice(3, 12));
      const esCompra = code.startsWith('780');
      showResult(`${esCompra ? 'Compra' : 'Venta'} #${docId}`, true);
      setOpen(false);
      navigate(esCompra ? `/compras/${docId}` : `/ventas/${docId}`);
      return;
    }
    // Ubicación por su código
    try {
      if (!ubicacionesCache) ubicacionesCache = await api('/api/ubicaciones').catch(() => []);
      const ubic = (ubicacionesCache || []).find(u => String(u.codigo || '').trim().toLowerCase() === q);
      if (ubic) {
        showResult(`Ubicación: ${ubic.nombre}`, true);
        setOpen(false);
        navigate(`/inventario?ubicacion_id=${ubic.id}`);
        return;
      }
    } catch { /* sigue con producto */ }
    // Producto por código de barras / SKU exacto
    const res = await api(`/api/productos?search=${encodeURIComponent(code)}&pageSize=6`).catch(() => null);
    const items = Array.isArray(res) ? res : (res?.items || []);
    const exact = items.find(p => String(p.codigo_barras || '').trim().toLowerCase() === q || String(p.sku || '').trim().toLowerCase() === q);
    const pick = exact || items[0];
    if (pick?.plantilla_id) {
      showResult(`Producto: ${pick.nombre || ''}`, true);
      setOpen(false);
      navigate(`/plantillas/${pick.plantilla_id}`);
      return;
    }
    showResult(`Código no reconocido: ${code}`, false);
    if (!panel.hidden) {
      input.value = '';
      input.focus();
    } else {
      toast(`Código no reconocido: ${code}`, true);
    }
  };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    window.__closeNavbarMenus?.();
    setOpen(panel.hidden);
  });
  panel.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !e.target.closest('.navbar-scan-wrap')) setOpen(false);
  });
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { setOpen(false); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      await resolveScan(input.value);
    }
  });

  // Escaneo ambiente global: ráfaga HID sin foco en un campo, en cualquier
  // pantalla (excepto POS, que ya resuelve sus escaneos in situ).
  watchHidBarcodeScanner({
    onScan: async (code) => {
      if (!window.__currentUser) return;
      if (window.location.pathname === '/pos') return;
      // Formularios con escaneo propio (documentos/operaciones): no navegar
      if (document.querySelector('[data-scan-input]')) return;
      await resolveScan(code);
    },
  });
}

function initNavbar() {
  const btn = document.getElementById('navbar-module-btn');
  const menu = document.getElementById('navbar-module-menu');
  const labelEl = document.getElementById('navbar-module-label');
  const screensEl = document.getElementById('navbar-screens');
  const userBtn = document.getElementById('btn-user-menu');
  const userMenu = document.getElementById('navbar-user-menu');
  if (!btn || !menu || !screensEl) return;

  const groupByKey = new Map(NAV_GROUPS.map(g => [g.key, g]));
  let stored = null;
  try { stored = localStorage.getItem('ve_navbar_module'); } catch { /* storage no disponible */ }
  let activeKey = groupByKey.has(stored) ? stored : NAV_GROUPS[0].key;

  const screenLink = (it, cls = 'navbar-screen') => `<a class="tab ${cls}" href="${esc(it.href)}" data-link${it.perm ? ` data-perm="${esc(it.perm)}"` : ''}${it.permAny ? ` data-perm-any="${esc(it.permAny.join(','))}"` : ''}${it.feature ? ` data-feature="${esc(it.feature)}"` : ''}${it.moduleId ? ` data-module-id="${esc(it.moduleId)}"` : ''}>${esc(it.label)}</a>`;

  const closeScreenMenus = () => {
    screensEl.querySelectorAll('.navbar-screen-menu').forEach(m => { m.hidden = true; });
    screensEl.querySelectorAll('.navbar-screen-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
  };

  const renderScreens = () => {
    if (activeKey === '__panel') {
      if (labelEl) labelEl.textContent = 'Panel general';
      screensEl.innerHTML = '<a class="tab navbar-screen active" href="/" data-link>Panel general</a>';
      menu.querySelectorAll('[data-navbar-module]').forEach((b) => b.classList.toggle('active', false));
      return;
    }
    const group = groupByKey.get(activeKey) || NAV_GROUPS[0];
    if (labelEl) labelEl.textContent = group.title;
    const pathname = window.location.pathname || '/';
    const isActiveHref = (href) => href === '/' ? pathname === '/' : (pathname === href || pathname.startsWith(href + '/'));
    const flat = [];
    for (const it of group.items) {
      if (Array.isArray(it.children) && it.children.length) {
        for (const ch of it.children) flat.push({ ...ch, menu: ch.menu || it.menu || it.label });
      } else {
        flat.push(it);
      }
    }
    // Único match activo: el href más largo que matchea la ruta (evita que
    // un prefijo corto como /contabilidad marque dos dropdowns a la vez)
    let bestHref = null;
    let bestLen = -1;
    for (const f of flat) {
      if (isActiveHref(f.href) && f.href.length > bestLen) { bestHref = f.href; bestLen = f.href.length; }
    }
    const inline = flat.filter(f => !f.menu);
    const menus = new Map();
    for (const f of flat.filter(f => f.menu)) {
      if (!menus.has(f.menu)) menus.set(f.menu, []);
      menus.get(f.menu).push(f);
    }
    const menusHtml = [...menus.entries()].map(([label, items]) => {
      const active = items.some(f => f.href === bestHref);
      const links = items.map(f => screenLink(f, 'navbar-dropdown-item')).join('');
      return `<div class="navbar-screen-menu-wrap" data-menu-wrap="${esc(label)}">
        <button type="button" class="navbar-screen-btn${active ? ' active' : ''}" aria-haspopup="true" aria-expanded="false">${esc(label)}<span class="row-field-chev" aria-hidden="true">▾</span></button>
        <div class="navbar-dropdown navbar-screen-menu" hidden>${links}</div>
      </div>`;
    }).join('');
    screensEl.innerHTML = menusHtml
      + inline.map(f => screenLink(f)).join('');
    if (bestHref) {
      screensEl.querySelectorAll('a.tab').forEach(a => {
        if (a.getAttribute('href') === bestHref) a.classList.add('active');
      });
    }
    screensEl.querySelectorAll('[data-perm]').forEach(a => {
      if (window.__hasPerm && !window.__hasPerm(a.dataset.perm)) a.style.display = 'none';
    });
    screensEl.querySelectorAll('[data-module-id]').forEach(a => {
      const modId = a.dataset.moduleId;
      if (defaultFrontendRegistry.modules.has(modId) && !defaultFrontendRegistry.isEnabled(modId)) a.style.display = 'none';
    });
    screensEl.querySelectorAll('[data-menu-wrap]').forEach(wrap => {
      const anyVisible = [...wrap.querySelectorAll('a.tab')].some(a => a.style.display !== 'none');
      wrap.style.display = anyVisible ? '' : 'none';
    });
    screensEl.querySelectorAll('.navbar-screen-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        setModuleOpen(false);
        setUserOpen(false);
        window.__closeNotifPanel?.();
        window.__closeScanPanel?.();
        const panel = btn.parentElement.querySelector('.navbar-screen-menu');
        const willOpen = panel.hidden;
        closeScreenMenus();
        if (willOpen) {
          // Fixed (no absolute): el contenedor de pantallas tiene overflow-x
          // y recortaría cualquier panel absoluto hijo.
          const r = btn.getBoundingClientRect();
          panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 238))}px`;
          panel.style.top = `${Math.round(r.bottom + 8)}px`;
        }
        panel.hidden = !willOpen;
        btn.setAttribute('aria-expanded', String(willOpen));
      });
    });
    menu.querySelectorAll('[data-navbar-module]').forEach(b => {
      b.classList.toggle('active', b.dataset.navbarModule === activeKey);
    });
  };

  const syncForRoute = (pathname) => {
    if (pathname === '/' || pathname === '/dashboard') {
      activeKey = '__panel';
      renderScreens();
      return;
    }
    let best = null;
    let bestLen = -1;
    for (const group of NAV_GROUPS) {
      for (const it of group.items) {
        const links = Array.isArray(it.children) && it.children.length ? it.children : [it];
        for (const link of links) {
          const href = link.href;
          const match = href === '/' ? pathname === '/' : (pathname === href || pathname.startsWith(href + '/'));
          if (match && href.length > bestLen) { best = group; bestLen = href.length; }
        }
      }
    }
    if (best) activeKey = best.key;
    renderScreens();
  };

  const setModuleOpen = (open) => {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  };
  const setUserOpen = (open) => {
    if (!userMenu) return;
    userMenu.hidden = !open;
    userBtn?.setAttribute('aria-expanded', String(open));
  };

  // Exclusión mutua entre dropdowns de la navbar (módulos, pantallas, usuario, escaneo).
  window.__closeNavbarMenus = () => { setModuleOpen(false); setUserOpen(false); closeScreenMenus(); window.__closeNotifPanel?.(); };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setUserOpen(false);
    closeScreenMenus();
    window.__closeNotifPanel?.();
    window.__closeScanPanel?.();
    setModuleOpen(menu.hidden);
  });
  menu.querySelectorAll('[data-navbar-module]').forEach(b => {
    b.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      activeKey = b.dataset.navbarModule;
      try { localStorage.setItem('ve_navbar_module', activeKey); } catch { /* storage no disponible */ }
      setModuleOpen(false);
      renderScreens();
    });
  });
  const themeBtn = document.getElementById('btn-theme-toggle');
  const themeNavBtn = document.getElementById('btn-theme-toggle-nav');
  const pintarToggleTema = () => {
    const esDark = document.documentElement.dataset.theme === 'dark';
    if (themeBtn) {
      themeBtn.textContent = esDark ? 'Tema claro' : 'Tema oscuro';
      themeBtn.setAttribute('aria-pressed', String(esDark));
    }
    if (themeNavBtn) {
      themeNavBtn.setAttribute('aria-pressed', String(esDark));
      themeNavBtn.title = esDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
    }
  };
  pintarToggleTema();
  iniciarPollingNotificaciones();
  const alternarTema = () => {
    const siguiente = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = siguiente;
    try { localStorage.setItem('theme', siguiente); } catch { /* storage no disponible */ }
    pintarToggleTema();
  };
  themeBtn?.addEventListener('click', alternarTema);
  themeNavBtn?.addEventListener('click', alternarTema);

  userBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setModuleOpen(false);
    closeScreenMenus();
    window.__closeNotifPanel?.();
    window.__closeScanPanel?.();
    setUserOpen(userMenu.hidden);
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !e.target.closest('.navbar-module-wrap')) setModuleOpen(false);
    if (userMenu && !userMenu.hidden && !e.target.closest('.navbar-user-wrap')) setUserOpen(false);
    if (!e.target.closest('.navbar-screen-menu-wrap')) closeScreenMenus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { setModuleOpen(false); setUserOpen(false); closeScreenMenus(); }
  });
  window.addEventListener('resize', () => closeScreenMenus());

  window.__syncNavbarModule = syncForRoute;
  syncForRoute(window.location.pathname || '/');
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
  let objectItems = [];
  let objectTimer = null;
  let buscandoObjetos = false;
  let errorBusqueda = false;
  let paletteSeq = 0;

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
    if (typeof window.__hasPerm === 'function' && window.__hasPerm('portal.acceder')) {
      routeItems.push({ label: 'Mi portal', href: '/mi-portal', group: 'Usuario', el: null });
    }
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
    const routeMatches = q
      ? routes.filter(r => r.label.toLowerCase().includes(q) || r.group.toLowerCase().includes(q) || r.href.toLowerCase().includes(q))
      : routes;
    // Match exacto por código/SKU (escaneo): primero y seleccionado con Enter
    const exactObjects = objectItems.filter(p => p.exact);
    currentItems = exactObjects.length
      ? [...exactObjects, ...routeMatches, ...objectItems.filter(p => !p.exact)]
      : [...routeMatches, ...objectItems];
    if (activeIdx >= currentItems.length) activeIdx = 0;

    if (!currentItems.length) {
      list.innerHTML = errorBusqueda && q.length >= 2
        ? '<div class="muted sx-d80e5a">No se pudo buscar. Reintentá en unos segundos.</div>'
        : '<div class="muted sx-d80e5a">Sin resultados.</div>';
      return;
    }

    list.innerHTML = currentItems.map((r, i) => `
      <button type="button" class="cmd-palette-item ${i === activeIdx ? 'is-active' : ''}" data-cmd-idx="${i}">
        <span>${esc(r.label)}${r.subtitle ? ` <span class="muted text-sm">${esc(r.subtitle)}</span>` : ''}</span>
        <span class="cmd-palette-group">${esc(r.group)}</span>
      </button>
    `).join('') + (buscandoObjetos && q.length >= 2 ? '<div class="muted text-sm">Buscando…</div>' : '');

    list.querySelectorAll('[data-cmd-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = currentItems[Number(btn.dataset.cmdIdx)];
        if (item) {
          closePalette();
          if (typeof item.onSelect === 'function') item.onSelect();
          else if (item.el) item.el.click();
          else if (item.href) navigate(item.href);
        }
      });
    });
  };

  const openPalette = () => {
    if (!window.__currentUser) return;
    backdrop.hidden = false;
    input.value = '';
    objectItems = [];
    buscandoObjetos = false;
    errorBusqueda = false;
    paletteSeq += 1;
    activeIdx = 0;
    renderList();
    setTimeout(() => input.focus(), 10);
  };

  const closePalette = () => {
    buscandoObjetos = false;
    paletteSeq += 1;
    backdrop.hidden = true;
  };

  openBtn?.addEventListener('click', openPalette);
  document.querySelectorAll('.js-cmd-palette').forEach(b => b.addEventListener('click', openPalette));
  closeBtn?.addEventListener('click', closePalette);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closePalette();
  });

  const fetchObjectsForPalette = async (rawQuery) => {
    const seq = paletteSeq;
    buscandoObjetos = true;
    renderList();
    try {
      const res = await api(`/api/buscar?q=${encodeURIComponent(rawQuery)}&limit=5`);
      if (seq !== paletteSeq) return;
      buscandoObjetos = false;
      objectItems = mapearResultadosBuscador(res);
    } catch {
      if (seq !== paletteSeq) return;
      buscandoObjetos = false;
      objectItems = [];
      errorBusqueda = true;
    }
    if (input.value.trim() === rawQuery) renderList();
  };

  input.addEventListener('input', () => {
    errorBusqueda = false;
    activeIdx = 0;
    paletteSeq += 1;
    renderList();
    const rawQuery = input.value.trim();
    clearTimeout(objectTimer);
    if (rawQuery.length < 2) { objectItems = []; buscandoObjetos = false; renderList(); return; }
    buscandoObjetos = true;
    renderList();
    objectTimer = setTimeout(() => { fetchObjectsForPalette(rawQuery); }, 250);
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
        else if (item.el) item.el.click();
        else if (item.href) navigate(item.href);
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
