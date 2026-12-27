let onUnauthorizedCb = null;
export function setOnUnauthorized(cb) {
  onUnauthorizedCb = cb;
}

function promptConfirmPassword(actionLabel = 'esta operación', errorMsg = '') {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;z-index:9999;';

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.style.cssText = 'background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:10px;padding:20px;width:min(400px,92vw);box-shadow:0 20px 45px rgba(0,0,0,.25);';

    const title = document.createElement('h3');
    title.textContent = 'Confirmar contraseña';
    title.style.cssText = 'margin:0 0 8px 0;font-size:1rem;';

    const desc = document.createElement('p');
    desc.textContent = `Ingresá tu contraseña actual para confirmar ${actionLabel}.`;
    desc.style.cssText = 'margin:0 0 12px 0;font-size:0.875rem;opacity:0.85;';

    const errBox = document.createElement('p');
    errBox.style.cssText = 'margin:0 0 10px 0;font-size:0.82rem;color:var(--color-danger);display:none;';
    if (errorMsg) {
      errBox.textContent = errorMsg;
      errBox.style.display = 'block';
    }

    const input = document.createElement('input');
    input.type = 'password';
    input.placeholder = 'Contraseña actual';
    input.autocomplete = 'current-password';
    input.style.cssText = 'width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid var(--border);border-radius:6px;margin-bottom:14px;font-size:0.95rem;';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = 'Cancelar';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn btn-primary';
    okBtn.textContent = 'Confirmar';

    const finish = (val) => {
      backdrop.remove();
      resolve(val);
    };

    cancelBtn.addEventListener('click', () => finish(null));
    okBtn.addEventListener('click', () => finish(input.value || null));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); finish(input.value || null); }
      if (ev.key === 'Escape') { ev.preventDefault(); finish(null); }
    });
    backdrop.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Tab') return;
      const focusables = [input, cancelBtn, okBtn].filter(el => el && !el.disabled);
      const primero = focusables[0];
      const ultimo = focusables[focusables.length - 1];
      if (ev.shiftKey && document.activeElement === primero) {
        ev.preventDefault();
        ultimo.focus();
      } else if (!ev.shiftKey && document.activeElement === ultimo) {
        ev.preventDefault();
        primero.focus();
      }
    });
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) finish(null);
    });

    actions.append(cancelBtn, okBtn);
    card.append(title, desc, errBox, input, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    input.focus();
  });
}

/**
 * Endpoints de credenciales que el servidor protege con confirmación de
 * contraseña (requirePasswordConfirmation). Se pide la clave ANTES del
 * primer envío para no disparar un 403 de desafío que el navegador imprime
 * en consola (`Failed to load resource`) aunque la app se recupere reintentando.
 * El manejo reactivo ante un 403 `requires_password_confirm` queda como
 * respaldo para el resto de las operaciones sensibles.
 */
const CONFIRM_BEFORE_SEND = [
  { method: 'PUT', path: '/api/woo/config', label: 'guardar credenciales de WooCommerce' },
  { method: 'POST', path: '/api/woo/tiendas', label: 'crear tienda de WooCommerce' },
  { method: 'PUT', path: '/api/meli/config', label: 'guardar credenciales de Mercado Libre' },
  { method: 'POST', path: '/api/meli/tiendas', label: 'crear cuenta de Mercado Libre' },
  { method: 'PUT', path: '/api/mercadopago/config', label: 'guardar credenciales de Mercado Pago' },
  { method: 'POST', path: '/api/mercadopago/cuentas', label: 'crear una cuenta de Mercado Pago' },
  { method: 'PUT', path: '/api/crm/canales', label: 'guardar credenciales de canales CRM' },
  { method: 'POST', path: '/api/afip/generar-keys', label: 'generar claves criptográficas AFIP' },
  { method: 'POST', path: '/api/afip/subir-crt', label: 'cargar certificado AFIP' },
  { method: 'PUT', path: '/api/afip/entorno', label: 'cambiar entorno AFIP' },
  { method: 'POST', path: '/api/tesoreria/plan-cuentas/aplicar-plantilla', label: 'aplicar la plantilla de plan de cuentas' },
  { method: 'POST', path: '/api/contabilidad/cierres-mensuales', label: 'cerrar el mes contable' },
  { method: 'POST', path: '/api/config/backups/restaurar-archivo', label: 'restaurar una base desde un archivo de respaldo' },
];

function confirmLabelFor(url, method) {
  const pathname = String(url || '').split('?')[0];
  const hit = CONFIRM_BEFORE_SEND.find(c => c.method === method && c.path === pathname);
  return hit?.label || null;
}


const CACHEABLE_GET = new Set([
  '/api/config/tipos-comprobante',
  '/api/unidades',
  '/api/ubicaciones',
  '/api/impuestos',
  '/api/terminos-pago',
  '/api/metodos-pago',
  '/api/listas-precios',
  '/api/puntos-venta',
  '/api/tesoreria/diarios',
  '/api/tesoreria/cuentas',
  '/api/ventas/envios',
  '/api/ventas/recargos',
  '/api/empresa',
  '/api/modules',
  '/api/contactos',
  '/api/productos',
  '/api/config',
  '/api/custom-fields',
  '/api/plantillas',
  '/api/pos/contexto',
  '/api/pos/sesiones',
  '/api/pos/productos',
]);
const TTL_CACHE_GET_MS = 60000;
const cacheGet = new Map();

export function clearApiCache() {
  cacheGet.clear();
}

const NO_INVALIDAN_CATALOGO = [
  '/api/mensajes/',
  '/api/notificaciones',
  '/api/auth/',
  '/api/telemetry',
  '/api/audit',
  '/api/logs',
  '/api/print/',
];

function invalidarCachePorMutacion(url) {
  const pathname = String(url || '').split('?')[0];
  if (NO_INVALIDAN_CATALOGO.some((p) => pathname.startsWith(p))) return;
  const esBase = CACHEABLE_GET.has(pathname) || [...CACHEABLE_GET].some((c) => pathname.startsWith(`${c}/`));
  if (esBase) {
    for (const k of cacheGet.keys()) {
      const kPath = k.split(':').slice(1).join(':').split('?')[0];
      if (kPath === pathname || pathname.startsWith(`${kPath}/`) || kPath.startsWith(`${pathname}/`)) {
        cacheGet.delete(k);
      }
    }
    return;
  }
  clearApiCache();
}

function clonarCache(valor) {
  try { return structuredClone(valor); } catch { return JSON.parse(JSON.stringify(valor)); }
}

function claveCacheGet(url) {
  const pathname = String(url || '').split('?')[0];
  if (!CACHEABLE_GET.has(pathname)) return null;
  // La clave incluye la empresa activa: una respuesta cacheada bajo otra
  // empresa nunca se sirve tras un cambio de contexto.
  const empId = (typeof window !== 'undefined' ? window.__currentUser?.empresa_id : null) ?? '';
  return `${empId}:${url}`;
}

export async function api(url, options = {}) {
  const { responseType = 'json', _retriedConfirm = false, ...opts } = options;
  const rawBody = opts.body;
  let fetchBody = rawBody;
  if (
    rawBody &&
    typeof rawBody === 'object' &&
    !(rawBody instanceof FormData) &&
    !(rawBody instanceof Blob) &&
    !(rawBody instanceof ArrayBuffer)
  ) {
    fetchBody = JSON.stringify(rawBody);
  }
  const method = String(opts.method || 'GET').toUpperCase();
  const hasConfirmHeader = Object.keys(opts.headers || {}).some(k => k.toLowerCase() === 'x-confirm-password');
  const confirmLabel = !_retriedConfirm && !hasConfirmHeader && typeof document !== 'undefined'
    ? confirmLabelFor(url, method)
    : null;
  const extraHeaders = {};
  if (confirmLabel) {
    const pw = await promptConfirmPassword(confirmLabel);
    if (!pw) {
      const err = new Error('Confirmación cancelada.');
      err.status = 403;
      err.requiresPasswordConfirm = true;
      throw err;
    }
    extraHeaders['x-confirm-password'] = pw;
  }
  // Si la página actual trae ?db= (ej. link de recupero), todas las llamadas van a esa base.
  let finalUrl = url;
  try {
    const pageDb = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('db') : null;
    if (pageDb && url.startsWith('/api/') && !/[?&]db=/.test(url)) {
      finalUrl = `${url}${url.includes('?') ? '&' : '?'}db=${encodeURIComponent(pageDb)}`;
    }
  } catch { /* sin ventana: se usa la cookie de base */ }
  const cacheKey = (method === 'GET' && responseType === 'json' && options.cache !== false)
    ? claveCacheGet(finalUrl)
    : null;
  let resolverCache = null;
  let rechazarCache = null;
  if (cacheKey) {
    const hit = cacheGet.get(cacheKey);
    if (hit) {
      if (hit.expires > Date.now()) return clonarCache(await hit.promise);
      cacheGet.delete(cacheKey);
    }
    const promesaEnCurso = new Promise((resolve, reject) => { resolverCache = resolve; rechazarCache = reject; });
    promesaEnCurso.catch(() => {});
    cacheGet.set(cacheKey, { expires: Date.now() + TTL_CACHE_GET_MS, promise: promesaEnCurso });
  }
  let res;
  try {
    res = await fetch(finalUrl, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...extraHeaders, ...(opts.headers || {}) },
      body: fetchBody,
    });
  } catch (fetchErr) {
    if (cacheKey) { cacheGet.delete(cacheKey); rechazarCache?.(new Error('Sin conexión con el servidor.')); }
    const err = new Error('Sin conexión con el servidor. Verificá que el servidor esté activo e intentá nuevamente.');
    err.status = 0;
    err.isNetworkError = true;
    err.cause = fetchErr;
    throw err;
  }
  if (res.status === 401 && !url.startsWith('/api/auth/') && typeof onUnauthorizedCb === 'function') {
    onUnauthorizedCb();
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data?.requires_password_confirm && !_retriedConfirm && typeof document !== 'undefined') {
      const pw = await promptConfirmPassword(data.action || 'esta operación');
      if (pw) {
        return api(url, {
          ...options,
          _retriedConfirm: true,
          headers: { ...(options.headers || {}), 'x-confirm-password': pw },
        });
      }
    }
    const err = new Error(data.error || `Error ${res.status}`);
    if (cacheKey) { cacheGet.delete(cacheKey); rechazarCache?.(err); }
    err.status = res.status;
    err.requiresPasswordConfirm = Boolean(data?.requires_password_confirm);
    err.totpRequerido = Boolean(data?.totp_requerido);
    if (err.totpRequerido && typeof window !== 'undefined') {
      // Gate de 2FA: el shell abre el alta obligatoria aunque esta respuesta
      // haya llegado por un camino que no pasó por setAuthenticatedUI.
      window.dispatchEvent(new CustomEvent('vagnora:totp-requerido'));
    }
    throw err;
  }
  if (responseType === 'blob') return res.blob();
  if (responseType === 'text') return res.text();
  const datos = await res.json().catch(() => ({}));
  if (method !== 'GET') {
    invalidarCachePorMutacion(finalUrl);
  } else if (resolverCache) {
    resolverCache(datos);
  }
  return cacheKey ? clonarCache(datos) : datos;
}

export function apiBlob(url, options = {}) {
  return api(url, { ...options, responseType: 'blob' });
}

/**
 * Traduce los errores crudos más comunes que llegan en inglés (motor de
 * base de datos, red, carga de módulos, portapapeles) a un mensaje claro
 * en español, para que ningún toast muestre texto técnico en otro idioma.
 */
export function normalizarMensajeToast(msg) {
  const texto = String(msg?.message ?? msg ?? '').trim().replace(/^Error:\s*/i, '');
  if (!texto) return 'Ocurrió un problema. Intentá nuevamente.';
  const reglas = [
    [/unique constraint failed/i, 'Ya existe un registro con esos datos. Revisá los valores e intentá nuevamente.'],
    [/foreign key constraint failed/i, 'Falta un dato relacionado para guardar este registro. Verificá las asociaciones e intentá nuevamente.'],
    [/database is locked|database table is locked|sqlite_busy/i, 'La base de datos está ocupada en este momento. Intentá nuevamente en unos segundos.'],
    [/chunkloaderror|loading chunk|failed to (load|fetch) dynamically imported module|importing a module script failed/i, 'No se pudo cargar una parte de la pantalla. Recargá la página con Ctrl+Shift+R e intentá nuevamente.'],
    [/failed to fetch|networkerror|load failed|fetch failed|econnrefused|enotfound/i, 'Sin conexión con el servidor. Verificá que el servidor esté activo e intentá nuevamente.'],
    [/unexpected token|invalid json|not valid json/i, 'La respuesta del servidor no se pudo interpretar. Intentá nuevamente.'],
    [/invalid (api )?token|invalid api key|unauthorized/i, 'Sin autorización. Revisá las credenciales e intentá nuevamente.'],
    [/clipboard|notallowederror/i, 'El navegador no permitió copiar al portapapeles. Copiá el texto manualmente.'],
    [/aborterror|the operation was aborted|signal is aborted/i, 'La operación fue cancelada.'],
    [/enoent|no such file/i, 'No se encontró el archivo indicado.'],
    [/timed?\s?out|etimedout/i, 'La operación tardó demasiado. Intentá nuevamente.'],
    [/^failed to\b/i, 'No se pudo completar la operación. Intentá nuevamente.'],
  ];
  for (const [patron, reemplazo] of reglas) {
    if (patron.test(texto)) return reemplazo;
  }
  return texto;
}

/**
 * Aviso flotante. El segundo argumento acepta el tipo ('ok', 'warn',
 * 'info', 'error') o el booleano histórico: true es error, false es éxito.
 * Sin segundo argumento el aviso es de éxito.
 */
export function toast(msg, tipo = 'ok') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const clase = (tipo === true || tipo === 'error' || tipo === 'danger')
    ? ' error'
    : (tipo === 'warn' || tipo === 'warning')
      ? ' warn'
      : (tipo === 'info')
        ? ' info'
        : '';
  const el = document.createElement('div');
  el.className = `toast${clase}`;
  el.setAttribute('role', clase === ' error' ? 'alert' : 'status');
  el.textContent = normalizarMensajeToast(msg);
  container.appendChild(el);
  setTimeout(() => el.remove(), clase === ' error' ? 4500 : 3200);
}

export async function refreshKPIs() {
  try {
    const tienePermiso = (perm) => typeof window.__hasPerm !== 'function' || window.__hasPerm(perm);
    const promPendientes = (tienePermiso('produccion.ver') || tienePermiso('inventario.ver'))
      ? api('/api/pendientes').catch(() => null)
      : Promise.resolve(null);
    const promCotiz = tienePermiso('contabilidad.ver')
      ? api('/api/fiscal/cotizaciones').catch(() => [])
      : Promise.resolve([]);
    const [dash, pend, cotiz] = await Promise.all([
      api('/api/dashboard'),
      promPendientes,
      promCotiz,
    ]);
    const elOrd = document.getElementById('kpi-ordenes');
    const elSaldo = document.getElementById('kpi-saldo');
    const elPend = document.getElementById('kpi-pendientes');
    const elUsd = document.getElementById('kpi-usd');
    if (elOrd) elOrd.textContent = Number(dash.produccion?.ordenes_activas || 0).toLocaleString('es-AR');
    if (elSaldo) elSaldo.textContent = '$' + Number(dash.tesoreria?.saldo_total || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const totalPend = Array.isArray(pend)
      ? pend.filter(p => p.total > 0).reduce((a, p) => a + p.total, 0)
      : Number(pend?.total_entregas_unidades || 0);
    if (elPend) elPend.textContent = Number(totalPend).toLocaleString('es-AR');
    if (elUsd) {
      const usdRow = Array.isArray(cotiz) ? cotiz.find(c => String(c.moneda || '').toUpperCase() === 'USD') : null;
      elUsd.textContent = usdRow && Number(usdRow.cotizacion) > 0
        ? '$' + Number(usdRow.cotizacion).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
        : '-';
    }
  } catch {
    // Ignore background KPI errors
  }
}
