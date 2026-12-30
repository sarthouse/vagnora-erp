import { addRoute, initRouter, navigate } from './router.js';
import { api, clearApiCache, refreshKPIs, setOnUnauthorized, toast } from './lib/api.js';
import { mountAppShell, renderTopbarEmpresaSelector, NAV_GROUPS, iniciarPollingNotificaciones } from './lib/appShell.js';
import { observeMoneyInputs, mountPasswordToggles, setDecimalesConfig, avatarHtml } from './lib/format.js';
import { initFieldTooltips } from './lib/tooltip.js';
import { initShortcuts } from './lib/shortcuts.js';
import { observeTableBulkSelection, openTourCenter, maybePromptWelcomeTour, createModal } from './lib/engine/index.js';
import { loadComprobantesCatalog } from './lib/comprobantesAr.js';
import { defaultFrontendRegistry } from './lib/moduleRegistry.js';
import { registerFrontendModules } from './modules/index.js';
import { renderAuthView, mountTotpEnrollment } from './modules/base/index.js';

registerFrontendModules(defaultFrontendRegistry, addRoute, { navigate });

let routerInitialized = false;
let totpForzadoAbierto = false;
window.__currentUser = null;
const LEGACY_PERM_ALIASES = {
  'contactos.ver': ['comercial.ver'],
  'contactos.editar': ['comercial.editar'],
  'compras.ver': ['comercial.ver'],
  'compras.editar': ['comercial.editar'],
  'ventas.ver': ['comercial.ver'],
  'ventas.editar': ['comercial.editar'],
  'comercial.ver': ['compras.ver', 'ventas.ver', 'contactos.ver'],
  'comercial.editar': ['compras.editar', 'ventas.editar', 'contactos.editar'],
  'rrhh.ver': ['contabilidad.ver'],
  'rrhh.editar': ['contabilidad.editar'],
};
window.__hasPerm = (perm) => {
  const u = window.__currentUser;
  if (!u) return false;
  if (!perm) return true;
  const perms = u.permisos || [];
  if (u.es_admin || perms.includes('*')) return true;
  if (perms.includes(perm)) return true;
  const aliases = LEGACY_PERM_ALIASES[perm];
  return Array.isArray(aliases) && aliases.some(a => perms.includes(a));
};

window.__featureEnabled = (clave) => {
  const feats = window.__currentUser?.features;
  if (!feats || typeof feats !== 'object') return true;
  return feats[clave] !== false;
};

function applyNavPermissions(sidebar) {
  if (!sidebar) return;
  sidebar.querySelectorAll('a[data-perm]').forEach(a => {
    a.style.display = window.__hasPerm(a.dataset.perm) ? '' : 'none';
  });
  sidebar.querySelectorAll('a[data-perm-any]').forEach(a => {
    const oks = String(a.dataset.permAny || '').split(',').map(s => s.trim()).filter(Boolean);
    a.style.display = oks.some(pp => window.__hasPerm(pp)) ? '' : 'none';
  });
  sidebar.querySelectorAll('.nav-group').forEach(group => {
    const anyVisible = Array.from(group.querySelectorAll('a')).some(a => a.style.display !== 'none');
    group.style.display = anyVisible ? '' : 'none';
  });
  // Navbar horizontal: mismas reglas de permisos para pantallas y módulos del selector
  document.querySelectorAll('#navbar-screens .tab[data-perm]').forEach(a => {
    a.style.display = window.__hasPerm(a.dataset.perm) ? '' : 'none';
  });
  document.querySelectorAll('#navbar-screens a[data-perm-any]').forEach(a => {
    const oks = String(a.dataset.permAny || '').split(',').map(s2 => s2.trim()).filter(Boolean);
    a.style.display = oks.some(pp => window.__hasPerm(pp)) ? '' : 'none';
  });
  document.querySelectorAll('#navbar-screens [data-feature]').forEach(a => {
    a.style.display = window.__featureEnabled(a.dataset.feature) ? '' : 'none';
  });
  document.querySelectorAll('#navbar-screens [data-menu-wrap]').forEach(wrap => {
    const anyVisible = [...wrap.querySelectorAll('a.tab')].some(a => a.style.display !== 'none');
    wrap.style.display = anyVisible ? '' : 'none';
  });
  document.querySelectorAll('[data-navbar-module]').forEach(btn => {
    const group = NAV_GROUPS.find(g => g.key === btn.dataset.navbarModule);
    if (!group) return;
    const anyVisible = group.items.some(it => {
      const links = Array.isArray(it.children) && it.children.length ? it.children : [it];
      return links.some(l => (!l.perm && !Array.isArray(l.permAny)) || window.__hasPerm(l.perm) || (Array.isArray(l.permAny) && l.permAny.some(pp => window.__hasPerm(pp))));
    });
    btn.style.display = anyVisible ? '' : 'none';
    if (anyVisible) delete btn.dataset.permOculto; else btn.dataset.permOculto = '1';
  });
}

document.body.classList.add('sin-navegacion');
mountAppShell(document.getElementById('app-shell-root') || document.body);
initFieldTooltips(document.body);

function abrirModalTotpForzado() {
  if (totpForzadoAbierto) return;
  totpForzadoAbierto = true;
  createModal({
    title: 'Verificación en dos pasos requerida',
    bodyHtml: '<div id="totp-forzado-host"></div>',
    closable: false,
    onMount: (panel, cleanup) => {
      mountTotpEnrollment(panel.querySelector('#totp-forzado-host'), {
        forzado: true,
        onDone: () => {
          totpForzadoAbierto = false;
          if (window.__currentUser) window.__currentUser.totp_requerido = false;
          cleanup();
        },
      });
    },
  });
}

// Recordatorio suave de 2FA para roles sensibles: cerrable y posponible
// 7 días por usuario/base; nunca bloquea el trabajo.
let totpSuaveAbierto = false;
function abrirModalTotpSuave() {
  if (totpSuaveAbierto || !window.__currentUser?.totp_requerido_suave) return;
  const dbName = window.__currentDbName || 'db';
  const claveSnooze = `vng_totp_suave_postergado:${dbName}:${window.__currentUser.id || 'x'}`;
  try {
    if (Number(localStorage.getItem(claveSnooze) || 0) > Date.now()) return;
  } catch { /* sin almacenamiento: se muestra igual */ }
  totpSuaveAbierto = true;
  const snoozear = () => {
    try { localStorage.setItem(claveSnooze, String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch { /* ignore */ }
    totpSuaveAbierto = false;
  };
  createModal({
    title: 'Verificación en dos pasos recomendada',
    bodyHtml: `
      <p class="muted text-sm mb-sm">Tu rol maneja facturación y/o dinero: activá el segundo factor (app authenticator) para proteger tu cuenta. Podés hacerlo ahora o posponerlo.</p>
      <div id="totp-suave-host"></div>`,
    footerHtml: '<button type="button" class="btn" data-totp-suave-posponer>Recordar más tarde</button>',
    onCancel: () => snoozear(),
    onMount: (panel, cleanup) => {
      mountTotpEnrollment(panel.querySelector('#totp-suave-host'), {
        onDone: () => {
          totpSuaveAbierto = false;
          if (window.__currentUser) window.__currentUser.totp_requerido_suave = false;
          cleanup();
        },
      });
      panel.querySelector('[data-totp-suave-posponer]')?.addEventListener('click', () => { snoozear(); cleanup(); });
    },
  });
}

// Respaldo: si alguna ruta llega al gate de 2FA sin pasar por el login
// (sesión restaurada, versiones mezcladas por caché), el alta se abre igual.
window.addEventListener('vagnora:totp-requerido', () => abrirModalTotpForzado());

function setAuthenticatedUI(user) {
  window.__currentUser = user || null;
  if (user) iniciarPollingNotificaciones();
  // Rutas públicas (portal de terceros y firma): sin barra ni menú interno,
  // estés logueado o no. El visitante solo ve el documento compartido.
  document.body.classList.toggle('portal-publico', /^\/(portal|firmar|catalogo|fichaje)(\/|$)/.test(window.location.pathname || ''));
  // Sin sesión no hay navegación: login, registro, recupero y configuración
  // inicial se muestran sin barra, sin buscador, sin escaneo ni tutoriales.
  document.body.classList.toggle('sin-navegacion', !user);
  const shell = document.getElementById('app-shell');
  const sidebarEl = document.getElementById('sidebar');
  const toggleBtnEl = document.getElementById('btn-toggle-sidebar');
  const kpiCards = document.querySelectorAll('.topbar .kpi-card:not(#topbar-user-box)');
  const userBox = document.getElementById('topbar-user-box');
  const userName = document.getElementById('topbar-user-name');
  const userGroup = document.getElementById('topbar-user-group');
  const sidebar = document.getElementById('main-nav');
  if (user) {
    // 2FA obligatorio para administradores: modal no cerrable hasta activar.
    if (user.totp_requerido) abrirModalTotpForzado();
    else if (user.totp_requerido_suave) abrirModalTotpSuave();
    // Atajo de fichaje en navbar: solo para usuarios con legajo de empleado.
    const btnFichar = document.getElementById('btn-navbar-fichar');
    if (btnFichar) {
      if (!btnFichar.dataset.bound) {
        btnFichar.dataset.bound = '1';
        btnFichar.addEventListener('click', () => {
          createModal({
            title: 'Fichar entrada / salida',
            bodyHtml: `
              <div class="actions">
                <button type="button" class="btn btn-primary" data-navbar-fichar-tipo="entrada">Entrada</button>
                <button type="button" class="btn" data-navbar-fichar-tipo="salida">Salida</button>
                <button type="button" class="btn" data-navbar-fichar-tipo="pausa_inicio">Iniciar pausa</button>
                <button type="button" class="btn" data-navbar-fichar-tipo="pausa_fin">Fin de pausa</button>
              </div>`,
            onMount: (panel, cleanup) => {
              panel.querySelectorAll('[data-navbar-fichar-tipo]').forEach((b) => {
                b.addEventListener('click', async () => {
                  try {
                    await api('/api/portal-auth/fichajes', { method: 'POST', body: { tipo: b.dataset.navbarFicharTipo } });
                    toast('Fichaje registrado');
                    cleanup();
                  } catch (err) { toast(err.message, true); }
                });
              });
            },
          });
        });
      }
      btnFichar.hidden = !(user.empleado_id && user.fichajes_habilitados !== false);
    }
    loadComprobantesCatalog(api);
    const savedCollapsed = sessionStorage.getItem('vng_sidebar_collapsed') === '1';
    if (shell) shell.classList.toggle('sidebar-collapsed', savedCollapsed);
    if (sidebarEl) sidebarEl.style.display = '';
    if (toggleBtnEl) toggleBtnEl.style.display = '';
    kpiCards.forEach(el => { el.style.display = ''; });
    if (userBox) userBox.style.display = 'flex';
    if (userName) userName.textContent = user.nombre || user.username;
    const userAvatar = document.getElementById('topbar-user-avatar');
    if (userAvatar) userAvatar.innerHTML = avatarHtml(user);
    const miUsuarioItem = document.getElementById('navbar-mi-usuario-item');
    if (miUsuarioItem) {
      const puedeVerFicha = user.es_admin || (user.permisos || []).includes('*') || (user.permisos || []).includes('sistema.config');
      miUsuarioItem.hidden = !puedeVerFicha;
      if (puedeVerFicha && user.id) miUsuarioItem.href = `/sistema/usuarios/${user.id}`;
    }
    const miPortalItem = document.getElementById('navbar-mi-portal-item');
    if (miPortalItem) {
      const permsUser = user.permisos || [];
      miPortalItem.hidden = !(user.es_admin || permsUser.includes('*') || permsUser.includes('portal.acceder'));
    }
    if (userGroup) userGroup.textContent = user.grupo_nombre || (user.es_admin ? 'Admin' : 'Usuario');
    const userEmail = document.getElementById('topbar-user-email');
    if (userEmail) userEmail.textContent = user.email || user.username || '';
    const userEmpresa = document.getElementById('topbar-user-empresa');
    if (userEmpresa) {
      const empTxt = user.empresa_nombre || '';
      userEmpresa.textContent = empTxt ? `${empTxt}${user.empresa_cuit ? ` · CUIT ${user.empresa_cuit}` : ''}` : '';
    }
    if (sidebar) {
      sidebar.style.display = '';
      // Sin flash de menú: la navegación queda invisible hasta resolver los
      // módulos habilitados (se restaura en el finally de /api/modules).
      sidebar.style.visibility = 'hidden';
      document.querySelectorAll('#navbar-screens').forEach((el) => { el.style.visibility = 'hidden'; });
      applyNavPermissions(sidebar);
      api('/api/modules').then(res => {
        if (Array.isArray(res?.modules)) {
          const enabledApps = res.modules.filter(m => m.kind === 'app' && m.enabled).map(m => m.id);
          defaultFrontendRegistry.setEnabledApps(enabledApps);
          document.querySelectorAll('#app-shell-root [data-module-id]').forEach(el => {
            const modId = el.dataset.moduleId;
            if (!defaultFrontendRegistry.modules.has(modId)) return;
            const sinPermiso = el.dataset.permOculto === '1' || (el.dataset.perm && !window.__hasPerm(el.dataset.perm))
              || (el.dataset.permAny && !String(el.dataset.permAny).split(',').map(s2 => s2.trim()).filter(Boolean).some(pp => window.__hasPerm(pp)));
            el.style.display = defaultFrontendRegistry.isEnabled(modId) && !sinPermiso ? '' : 'none';
          });
          window.dispatchEvent(new CustomEvent('vagnora:modules-ready'));
          sidebar.querySelectorAll('details.nav-group').forEach(grp => {
            if (grp.style.display === 'none') return;
            const visibleTabs = Array.from(grp.querySelectorAll('a.tab')).some(a => a.style.display !== 'none');
            if (!visibleTabs) grp.style.display = 'none';
          });
        }
      }).catch(() => {}).finally(() => {
        sidebar.style.visibility = '';
        document.querySelectorAll('#navbar-screens').forEach((el) => { el.style.visibility = ''; });
        maybePromptWelcomeTour();
      });
    }
    refreshKPIs();
    loadComprobantesCatalog(api, { force: true });
    renderTopbarEmpresaSelector(user, async (nextUser) => {
      // El caché de GETs se clavea por URL: sin limpiarlo, la vista remontada
      // recibiría las respuestas de la empresa anterior por hasta 60 s.
      clearApiCache();
      // Los formatos (decimales, fecha/hora, zona horaria, adjuntos) son de
      // la empresa activa: se recargan antes de remontar para que la primera
      // pintura ya use los de la empresa nueva.
      try {
        const me = await api('/api/auth/me');
        if (me?.formatos) setDecimalesConfig(me.formatos);
      } catch { /* sin formatos frescos sigue el cambio de empresa */ }
      setAuthenticatedUI(nextUser);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    api('/api/databases/current').then(res => {
      const badge = document.getElementById('topbar-db-badge');
      if (badge && res?.current) {
        window.__currentDbName = res.current;
        badge.textContent = `Base: ${res.current}`;
        badge.style.display = '';
      }
      const userBase = document.getElementById('topbar-user-base');
      if (userBase && res?.current) userBase.textContent = `Base de datos: ${res.current}`;
    }).catch(() => {});
    if (window.location.pathname === '/login' || window.location.pathname === '/database') {
      window.history.replaceState({}, '', '/');
    }
    // Usuario solo-portal (cliente, proveedor, taller o empleado sin módulos
    // internos): entra directo a Mi portal, nunca al panel general.
    if (window.location.pathname === '/' && window.__hasPerm('portal.acceder')) {
      const tieneModuloInterno = ['ventas.ver', 'compras.ver', 'inventario.ver', 'produccion.ver', 'tesoreria.ver', 'contabilidad.ver', 'rrhh.ver', 'proyectos.ver', 'contactos.ver', 'sistema.config', 'sistema.usuarios', 'sistema.mail'].some(pp => window.__hasPerm(pp));
      if (!tieneModuloInterno) window.history.replaceState({}, '', '/mi-portal');
    }
    if (!routerInitialized) {
      routerInitialized = true;
      initRouter();
    } else {
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  } else {
    if (shell) shell.classList.add('sidebar-collapsed');
    if (sidebarEl) sidebarEl.style.display = 'none';
    if (toggleBtnEl) toggleBtnEl.style.display = 'none';
    kpiCards.forEach(el => { el.style.display = 'none'; });
    if (userBox) userBox.style.display = 'none';
    if (sidebar) sidebar.style.display = 'none';
    const appView = document.getElementById('app-view');
    const pubFirma = window.location.pathname.match(/^\/firmar\/([a-f0-9]{16,128})$/i);
    const pubPortal = window.location.pathname.match(/^\/portal\/([a-f0-9]{16,128})$/i);
    const pubCatalogo = window.location.pathname.match(/^\/catalogo\/([a-z0-9-]+)$/i);
    const pubFichaje = window.location.pathname === '/fichaje';
    if ((pubFirma || pubPortal || pubCatalogo || pubFichaje) && !routerInitialized) {
      routerInitialized = true;
      initRouter();
      return;
    }
    if (appView) renderAuthView(appView, (loggedUser) => setAuthenticatedUI(loggedUser));
  }
}

setOnUnauthorized(() => {
  if (!window.__currentUser) return;
  toast('Tu sesión expiró. Iniciá sesión nuevamente.', true);
  setAuthenticatedUI(null);
});

document.getElementById('btn-topbar-tutorials')?.addEventListener('click', () => {
  openTourCenter();
});

document.getElementById('btn-logout')?.addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch { /* ignore */ }
  setAuthenticatedUI(null);
});

(async function bootstrap() {
  observeTableBulkSelection(document.getElementById('app-view'));
  observeMoneyInputs(document.body);
  mountPasswordToggles(document.body);
  new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes || []) {
        if (node?.nodeType !== 1) continue;
        if (node.matches?.('input[type="password"]') || node.querySelector?.('input[type="password"]')) mountPasswordToggles(node);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  initShortcuts();

  const ALLOW_ENTER_SUBMIT_FORMS = new Set([
    'auth-form',
    'auth-setup-form',
    'auth-forgot-form',
    'auth-reset-form',
    'form-db-unlock',
    'form-db-create',
    'form-auth',
    'form-login',
  ]);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const target = e.target;
    if (!target || target.tagName !== 'INPUT') return;
    const t = (target.type || '').toLowerCase();
    if (t === 'submit' || t === 'button' || t === 'checkbox' || t === 'radio') return;
    const form = target.closest('form');
    if (!form || ALLOW_ENTER_SUBMIT_FORMS.has(form.id) || form.dataset.allowEnter === 'true') return;
    e.preventDefault();
  });
  try {
    const res = await api('/api/auth/me');
    if (res?.formatos) setDecimalesConfig(res.formatos);
    setAuthenticatedUI(res.user);
  } catch {
    setAuthenticatedUI(null);
  }
})();

// Drawer lateral toggle (desktop collapse / mobile slide-over)
const shell = document.getElementById('app-shell');
const toggleBtn = document.getElementById('btn-toggle-sidebar');
const backdrop = document.getElementById('sidebar-backdrop');
const nav = document.getElementById('main-nav');

toggleBtn?.addEventListener('click', () => {
  if (window.innerWidth <= 960) {
    shell?.classList.toggle('sidebar-open');
  } else {
    shell?.classList.toggle('sidebar-collapsed');
    sessionStorage.setItem('vng_sidebar_collapsed', shell?.classList.contains('sidebar-collapsed') ? '1' : '0');
  }
});

backdrop?.addEventListener('click', () => {
  shell?.classList.remove('sidebar-open');
});

function syncActiveNavGroup(sidebar) {
  if (!sidebar) return;
  const active = sidebar.querySelector('a.tab.active');
  const activeGroup = active?.closest('details.nav-group');
  sidebar.querySelectorAll('details.nav-group').forEach(g => {
    if (activeGroup) g.open = (g === activeGroup);
  });
}

if (nav) {
  const obs = new MutationObserver(() => syncActiveNavGroup(nav));
  obs.observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
  syncActiveNavGroup(nav);
}

nav?.addEventListener('click', (e) => {
  if (e.target.closest('a[data-link]') && window.innerWidth <= 960) {
    shell?.classList.remove('sidebar-open');
  }
});

// Global post-mount error & unhandledrejection capture
let _lastGlobalErrMsg = '';
let _lastGlobalErrAt = 0;

function notifyGlobalError(errOrMsg) {
  const msg = (errOrMsg?.message || String(errOrMsg || '')).trim();
  if (!msg || msg === 'ResizeObserver loop limit exceeded' || msg === 'ResizeObserver loop completed with undelivered notifications.') return;
  const now = Date.now();
  if (msg === _lastGlobalErrMsg && now - _lastGlobalErrAt < 2500) return;
  _lastGlobalErrMsg = msg;
  _lastGlobalErrAt = now;
  toast(msg, true);
}

window.addEventListener('error', (event) => {
  if (!event) return;
  notifyGlobalError(event.error || event.message || 'Error inesperado en la aplicación');
});

window.addEventListener('unhandledrejection', (event) => {
  if (!event) return;
  notifyGlobalError(event.reason || 'Error inesperado en una operación');
});
