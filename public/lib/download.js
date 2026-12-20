import { apiBlob } from './api.js';

/**
 * Único helper de descarga de archivos generados en el frontend:
 * centraliza createObjectURL/revokeObjectURL (los PDF de impresión no
 * pasan por acá: van por `openPdfFromGetEndpoint` en pestaña nueva).
 */
export function descargarBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'archivo';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return url;
}

export async function descargarDesdeApi(url, filename, options = {}) {
  const blob = await apiBlob(url, options);
  return descargarBlob(blob, filename);
}
