import { toast } from './api.js';

/**
 * Motor único de impresión: todo PDF se genera en el servidor contra su
 * ruta /pdf y se abre en una pestaña nueva del navegador.
 * Sin blob, sin visor, sin modal y sin formularios POST.
 */

const MSG_BLOQUEO = 'El navegador bloqueó la pestaña del PDF. Permitila para este sitio e intentá de nuevo.';

/**
 * Único camino de impresión: la pestaña navega directo a la ruta del PDF
 * (documento por id o reporte con filtros por query). El nombre de archivo
 * lo pone el servidor en Content-Disposition.
 */
export function openPdfFromGetEndpoint(endpoint, downloadName = 'comprobante.pdf', { download = false } = {}) {
  let urlFinal = endpoint;
  try {
    const dbActual = window.__currentDbName || new URLSearchParams(window.location.search).get('db');
    if (dbActual && String(endpoint).startsWith('/api/') && !/[?&]db=/.test(String(endpoint))) {
      urlFinal = `${endpoint}${String(endpoint).includes('?') ? '&' : '?'}db=${encodeURIComponent(dbActual)}`;
    }
  } catch { /* sin ventana: la cookie de sesión alcanza */ }
  const win = window.open(urlFinal, '_blank');
  if (!win) toast(MSG_BLOQUEO, true);
  return win;
}
