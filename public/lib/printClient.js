import { toast } from './api.js';

/**
 * Motor único de impresión: todo PDF se genera en el servidor contra su
 * ruta /pdf y se abre en una pestaña nueva del navegador.
 * Sin blob, sin visor interno y sin modal.
 */

const MSG_BLOQUEO = 'El navegador bloqueó la pestaña del PDF. Permitila para este sitio e intentá de nuevo.';

function abrirPestana(url) {
  const win = window.open(url, '_blank');
  if (!win) toast(MSG_BLOQUEO, true);
  return win;
}

/**
 * Generadores que resuelven por id vía GET (venta y compra confirmadas):
 * la pestaña navega directo a la ruta del PDF.
 */
export function openPdfFromGetEndpoint(endpoint, downloadName = 'comprobante.pdf', { download = false } = {}) {
  abrirPestana(endpoint);
}

/**
 * Generadores que reciben el payload armado en pantalla: se abre una
 * pestaña nueva y un formulario POST envía el payload a la ruta del PDF,
 * que responde el documento en esa misma pestaña.
 */
export function openPdfFromEndpoint(endpoint, payload = {}, downloadName = 'comprobante.pdf', { download = false } = {}) {
  let bodyPayload = payload;
  if (typeof payload === 'string') bodyPayload = {};
  const win = window.open('', '_blank');
  if (!win) {
    toast(MSG_BLOQUEO, true);
    return;
  }
  const target = `print_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  try { win.name = target; } catch { /* la pestaña igual recibe el formulario vía target */ }
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = endpoint;
  form.target = target;
  form.style.display = 'none';
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'payload';
  input.value = JSON.stringify(bodyPayload || {});
  form.appendChild(input);
  document.body.appendChild(form);
  form.submit();
  form.remove();
  try { win.focus(); } catch { /* noop */ }
}

export function downloadPdfFromEndpoint(endpoint, payload = {}, downloadName = 'comprobante.pdf') {
  openPdfFromEndpoint(endpoint, payload, downloadName);
}
