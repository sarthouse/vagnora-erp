import { api, toast } from './api.js';
import { openPdfFromGetEndpoint } from './printClient.js';
import { LENGUAJES_IMPRESION, ESTADOS_PRINT_JOB } from './ssotConstants.js';

/**
 * Calcula un código EAN-13 válido con prefijo Argentina (779) + dígito verificador Mod-10.
 */
export function generateEan13(seed = 1) {
  const num = Math.abs(Math.floor(Number(seed) || 1));
  const body = `779${String(num).padStart(9, '0').slice(-9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(body[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

/**
 * Conecta un <input> dedicado para lector de código de barras (Enter sin propagar submit).
 */
export function mountBarcodeInput(inputEl, { onScan, clearOnScan = true } = {}) {
  if (!inputEl || typeof onScan !== 'function') return () => {};
  const onKeyDown = async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    const code = String(inputEl.value || '').trim();
    if (!code) return;
    await onScan(code);
    if (clearOnScan) {
      inputEl.value = '';
    }
    inputEl.focus();
  };
  inputEl.addEventListener('keydown', onKeyDown);
  return () => inputEl.removeEventListener('keydown', onKeyDown);
}

/**
 * Detector global de ráfagas de lector HID cuando el foco no está en un input de texto.
 */
export function watchHidBarcodeScanner({
  onScan,
  minLength = 4,
  maxIntervalMs = 55,
} = {}) {
  if (typeof onScan !== 'function') return () => {};
  let buffer = '';
  let lastTs = 0;

  const isEditable = (el) => {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
  };

  const onKeyDown = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditable(e.target)) return;
    if (document.querySelector('.ve-modal-backdrop')) return;

    const now = Date.now();
    if (now - lastTs > maxIntervalMs) {
      buffer = '';
    }
    lastTs = now;

    if (e.key === 'Enter') {
      if (buffer.length >= minLength) {
        const scanned = buffer;
        buffer = '';
        e.preventDefault();
        onScan(scanned);
      } else {
        buffer = '';
      }
      return;
    }

    if (e.key.length === 1) {
      buffer += e.key;
    }
  };

  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}

/**
 * Envía etiquetas al spool configurado o abre PDF en una pestaña si el lenguaje es PDF.
 */
export async function printEtiquetasRapido({
  entidad = 'producto',
  ids = [],
  items = [],
  copias = 1,
  copias_segun_stock = false,
  lenguaje = null,
  impresora_id = null,
  plantilla_id = null,
} = {}) {
  const payload = {
    entidad,
    ids,
    items,
    copias,
    ...(copias_segun_stock ? { copias_segun_stock: true } : {}),
    ...(lenguaje ? { lenguaje } : {}),
    ...(impresora_id ? { impresora_id } : {}),
    ...(plantilla_id ? { plantilla_id } : {}),
  };

  if (lenguaje === LENGUAJES_IMPRESION.PDF) {
    if (Array.isArray(items) && items.length && !(ids || []).length) {
      const resPdf = await api('/api/spool/imprimir-etiquetas', { method: 'POST', body: payload });
      if (resPdf?.job?.estado === ESTADOS_PRINT_JOB.ERROR) toast(`Error de impresión: ${resPdf.job.error_msg}`, true);
      return { mode: 'pdf', res: resPdf };
    }
    const qs = new URLSearchParams({
      entidad: String(entidad || 'producto'),
      ids: (ids || []).join(','),
      copias: String(copias || 1),
      ...(copias_segun_stock ? { copias_segun_stock: '1' } : {}),
      ...(plantilla_id ? { plantilla_id: String(plantilla_id) } : {}),
    });
    openPdfFromGetEndpoint(`/api/print/etiquetas/pdf?${qs.toString()}`);
    return { mode: 'pdf' };
  }

  const res = await api('/api/spool/imprimir-etiquetas', { method: 'POST', body: payload });
  if (res?.job?.estado === ESTADOS_PRINT_JOB.ERROR) {
    toast(`Error de impresión: ${res.job.error_msg}`, true);
  } else {
    toast('Etiquetas enviadas a cola de impresión', 'ok');
  }
  return res;
}
