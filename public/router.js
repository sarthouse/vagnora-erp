import { enhanceAllSelects, observeSelects, cleanupOrphanComboMenus } from './lib/autocomplete.js';
import { clearViewShortcuts } from './lib/shortcuts.js';
import { esc } from './lib/format.js';

const routes = [];
const lazyPrefixes = [];
let activeUnmount = null;
let navSeq = 0;
let huboPrimeraNavegacion = false;

export function registerRouteUnmount(fn) {
  activeUnmount = typeof fn === 'function' ? fn : null;
}

function runActiveUnmount() {
  if (typeof activeUnmount === 'function') {
    try { activeUnmount(); } catch { /* ignore cleanup errors */ }
  }
  activeUnmount = null;
  clearViewShortcuts();
  cleanupOrphanComboMenus();
}

function syncDocumentTitle(container) {
  const h1 = container?.querySelector?.('h1');
  const text = (h1?.textContent || '').replace(/\s+/g, ' ').trim();
  if (text) {
    document.title = `${text} · Vagnora ERP`;
    return;
  }
  const segments = (window.location.pathname || '/').split('/').filter(Boolean).filter(s => !/^\d+$/.test(s));
  const last = segments.length ? decodeURIComponent(segments[segments.length - 1]).replace(/-/g, ' ') : '';
  document.title = last ? `${last.charAt(0).toUpperCase()}${last.slice(1)} · Vagnora ERP` : 'Vagnora ERP';
}

function renderStatusPage(container, { code, title, message, pathname, retryable = false }) {
  if (!container) return;
  document.title = `${title} · Vagnora ERP`;
  container.innerHTML = `
    <div class="ve-error-screen">
      <div class="ve-error-code">${esc(code)}</div>
      <h1 class="ve-error-title">${esc(title)}</h1>
      <p class="ve-error-message">${esc(message)}</p>
      <p class="ve-error-route">Ruta solicitada: <code>${esc(pathname)}</code></p>
      <div class="actions ve-error-actions">
        ${retryable ? '<button type="button" id="btn-status-retry" class="btn">Reintentar</button>' : ''}
        <a href="/" data-link class="btn btn-primary">Volver al inicio</a>
      </div>
    </div>
  `;
  if (retryable) {
    container.querySelector('#btn-status-retry')?.addEventListener('click', () => resolveRoute());
  }
}

export function addRoute(pattern, handler, permission = null) {
  const keys = [];
  let regex;
  if (pattern instanceof RegExp) {
    regex = pattern;
  } else {
    const regexStr = String(pattern).replace(/:([^/]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
    regex = new RegExp(`^${regexStr}/?$`);
  }
  routes.push({
    pattern,
    regex,
    keys,
    handler,
    permission,
  });
}

export function addLazyPrefix(prefix, loader) {
  const normalized = prefix === '/' ? '/' : String(prefix).replace(/\/+$/, '');
  lazyPrefixes.push({ prefix: normalized, loader, loaded: false, pending: null });
}

function findLazyLoader(pathname) {
  return lazyPrefixes
    .filter((entry) => !entry.loaded)
    .filter(({ prefix }) => (
      prefix === '/'
        ? pathname === '/'
        : pathname === prefix || pathname.startsWith(`${prefix}/`)
    ))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0] || null;
}

let navigationGuard = null;
let rutaConfirmada = '';

/** Registra (o limpia con null) un guardián de navegación: fn(destino) => Promise<boolean>. */
export function setNavigationGuard(fn) {
  navigationGuard = typeof fn === 'function' ? fn : null;
}

async function confirmarNavegacion(destino) {
  if (!navigationGuard) return true;
  try { return Boolean(await navigationGuard(destino)); } catch { return true; }
}

export function navigate(path) {
  if (window.location.pathname + window.location.search === path) {
    return resolveRoute();
  }
  if (navigationGuard) {
    confirmarNavegacion(path).then((ok) => {
      if (!ok) return;
      navigationGuard = null;
      window.history.pushState({}, '', path);
      resolveRoute();
    });
    return undefined;
  }
  window.history.pushState({}, '', path);
  return resolveRoute();
}

export async function resolveRoute() {
  const seq = ++navSeq;
  const pathname = window.location.pathname || '/';
  const searchParams = new URLSearchParams(window.location.search);

  // Navbar horizontal: sincronizar el módulo visible con la ruta antes de resaltar
  window.__syncNavbarModule?.(pathname);

  // Highlight active nav tab (prefer the most specific / longest matching href)
  const navTabs = Array.from(document.querySelectorAll('#main-nav .tab, #navbar-screens .tab'));
  const bestMatch = navTabs
    .filter(a => {
      const href = a.getAttribute('href');
      return href === '/'
        ? pathname === '/'
        : (pathname === href || pathname.startsWith(href + '/'));
    })
    .sort((a, b) => b.getAttribute('href').length - a.getAttribute('href').length)[0] || null;
  navTabs.forEach(a => {
    a.classList.toggle('active', a === bestMatch);
  });
  document.querySelectorAll('#sidebar .nav-group').forEach(group => {
    const hasAct = Boolean(group.querySelector('a.tab.active'));
    group.classList.toggle('has-active', hasAct);
  });
  document.querySelectorAll('#sidebar .nav-subgroup').forEach(sub => {
    const hasAct = Boolean(sub.querySelector('a.tab.active'));
    sub.classList.toggle('has-active', hasAct);
    if (hasAct) sub.open = true;
  });

  rutaConfirmada = window.location.pathname + window.location.search;

  const container = document.getElementById('app-view');
  if (container) container.scrollTop = 0;
  runActiveUnmount();

  const lazy = findLazyLoader(pathname);
  if (lazy) {
    try {
      if (!lazy.pending) {
        lazy.pending = Promise.resolve(lazy.loader())
          .then(() => {
            lazy.loaded = true;
          })
          .catch((err) => {
            lazy.pending = null;
            throw err;
          });
      }
      await lazy.pending;
    } catch (err) {
      if (seq !== navSeq) return;
      renderStatusPage(container, {
        code: String(err?.status || 'Error'),
        title: 'No se pudo cargar el módulo',
        message: err?.message || 'Error al descargar el módulo de la vista.',
        pathname,
        retryable: true,
      });
      return;
    }
    if (seq !== navSeq) return;
    return resolveRoute();
  }

  for (const r of routes) {
    const match = pathname.match(r.regex);
    if (match) {
      if (r.permission && typeof window.__hasPerm === 'function' && !window.__hasPerm(r.permission)) {
        // Los permisos definen qué módulos se ven y a cuáles se entra: si no
        // tenés el permiso de esta pantalla, no hay pantalla 403, se redirige
        // al inicio del usuario (su portal si lo tiene, o el dashboard).
        const destino = window.__hasPerm('portal.acceder') ? '/mi-portal' : '/';
        if (pathname !== destino) {
          window.history.replaceState({}, '', destino);
          return resolveRoute();
        }
        renderStatusPage(container, {
          code: '403',
          title: 'Acceso denegado',
          message: `No tenés permiso (${r.permission}) para acceder a esta sección.`,
          pathname,
        });
        return;
      }
      const params = {};
      r.keys.forEach((k, idx) => { params[k] = decodeURIComponent(match[idx + 1]); });
      try {
        const result = await r.handler(container, params, searchParams);
        if (seq !== navSeq) {
          if (typeof result === 'function') {
            try { result(); } catch { /* ignore cleanup errors */ }
          } else if (result && typeof result.unmount === 'function') {
            try { result.unmount(); } catch { /* ignore cleanup errors */ }
          } else if (result && typeof result.destroy === 'function') {
            try { result.destroy(); } catch { /* ignore cleanup errors */ }
          }
          return;
        }
        if (typeof result === 'function') {
          activeUnmount = result;
        } else if (result && typeof result.unmount === 'function') {
          activeUnmount = () => result.unmount();
        } else if (result && typeof result.destroy === 'function') {
          activeUnmount = () => result.destroy();
        }
        syncDocumentTitle(container);
        if (document.activeElement === document.body && huboPrimeraNavegacion) {
          const destinoFoco = container.querySelector('h1') || container;
          if (destinoFoco instanceof HTMLElement) {
            if (!destinoFoco.hasAttribute('tabindex')) destinoFoco.setAttribute('tabindex', '-1');
            destinoFoco.focus({ preventScroll: true });
          }
        }
        huboPrimeraNavegacion = true;
        enhanceAllSelects(container);
      } catch (err) {
        if (seq !== navSeq) return;
        if (err?.isNetworkError || err?.status === 0 || /failed to fetch|networkerror/i.test(err?.message || '')) {
          renderStatusPage(container, {
            code: 'Sin conexión',
            title: 'No se pudo conectar con el servidor',
            message: err?.message || 'Sin conexión con el servidor.',
            pathname,
            retryable: true,
          });
        } else if (err?.status === 404 || /no encontrad[oa]/i.test(err?.message || '')) {
          renderStatusPage(container, {
            code: '404',
            title: 'Recurso no encontrado',
            message: err?.message || 'El recurso solicitado no existe o fue eliminado.',
            pathname,
          });
        } else if (err?.status === 403) {
          renderStatusPage(container, {
            code: '403',
            title: 'Acceso denegado',
            message: err?.message || 'No tenés permisos para acceder a este recurso.',
            pathname,
          });
        } else {
          renderStatusPage(container, {
            code: String(err?.status || 'Error'),
            title: 'No se pudo cargar la vista',
            message: err?.message || 'Ocurrió un error inesperado al cargar el recurso.',
            pathname,
            retryable: !err?.status || Number(err.status) >= 500,
          });
        }
      }
      return;
    }
  }

  renderStatusPage(container, {
    code: '404',
    title: 'Página no encontrada',
    message: 'La ruta solicitada no existe en la aplicación.',
    pathname,
  });
}

export function initRouter() {
  observeSelects(document.body);
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-link]');
    if (!link) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate(link.getAttribute('href'));
  });
  window.addEventListener('popstate', async () => {
    const destino = window.location.pathname + window.location.search;
    if (navigationGuard && destino !== rutaConfirmada) {
      // El navegador ya cambió la URL: restauramos la actual hasta confirmar.
      window.history.pushState({}, '', rutaConfirmada);
      const ok = await confirmarNavegacion(destino);
      if (!ok) return;
      navigationGuard = null;
      window.history.pushState({}, '', destino);
    }
    resolveRoute();
  });
  resolveRoute();
}