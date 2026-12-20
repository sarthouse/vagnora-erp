/**
 * Cola offline mínima del POS (§14): ventas encoladas en localStorage cuando
 * no hay conexión, con reintento FIFO e idempotencia por client_tx_id.
 * Pura respecto del transporte: `enviar(payload)` lo inyecta la vista
 * (api()) y los tests lo mockean.
 */

export function claveColaOffline(dbName = 'default') {
  return `vagnora-pos-offline-v1:${String(dbName || 'default')}`;
}

function storageDefault() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* storage no disponible */ }
  return null;
}

export function leerColaOffline(storage = storageDefault(), dbName = 'default') {
  try {
    const raw = storage?.getItem(claveColaOffline(dbName));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function guardarColaOffline(cola, storage = storageDefault(), dbName = 'default') {
  try {
    storage?.setItem(claveColaOffline(dbName), JSON.stringify(Array.isArray(cola) ? cola : []));
  } catch { /* sin storage: la cola vive solo en memoria de la sesión */ }
}

export function encolarVentaOffline(payload, { storage = storageDefault(), dbName = 'default', ahora = null } = {}) {
  const cola = leerColaOffline(storage, dbName);
  const clientTxId = String(payload?.client_tx_id || '').trim();
  if (clientTxId && cola.some((item) => item.client_tx_id === clientTxId)) {
    return cola;
  }
  cola.push({
    client_tx_id: clientTxId || null,
    encolado_en: ahora || new Date().toISOString(),
    payload,
    error: null,
  });
  guardarColaOffline(cola, storage, dbName);
  return cola;
}

/** ¿El error amerita encolar offline? Red/timeout/5xx sí; validación 4xx no. */
export function esErrorEncolableOffline(err) {
  const status = Number(err?.status);
  if (err?.isNetworkError) return true;
  if (status === 0) return true;
  return Number.isFinite(status) && status >= 500;
}

/**
 * Reintenta la cola en orden FIFO. `enviar(payload)` resuelve al confirmar
 * (2xx o respuesta idempotente del servidor). Un 4xx marca el ítem con el
 * error legible y sigue; un error de red/5xx corta el barrido.
 * Devuelve { cola, enviadas, marcadas } y persiste el resultado.
 */
export async function sincronizarColaOffline({ enviar, storage = storageDefault(), dbName = 'default' } = {}) {
  let cola = leerColaOffline(storage, dbName);
  let enviadas = 0;
  let marcadas = 0;
  const restantes = [];
  let cortar = false;
  for (const item of cola) {
    if (cortar) { restantes.push(item); continue; }
    if (item.error) { restantes.push(item); continue; }
    try {
      await enviar(item.payload);
      enviadas += 1;
    } catch (err) {
      if (esErrorEncolableOffline(err)) {
        restantes.push(item);
        cortar = true;
      } else {
        restantes.push({ ...item, error: String(err?.message || 'Error de validación') });
        marcadas += 1;
      }
    }
  }
  cola = restantes;
  guardarColaOffline(cola, storage, dbName);
  return { cola, enviadas, marcadas };
}
