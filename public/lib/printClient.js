import { apiBlob } from './api.js';
import { createModal } from './engine/modalEngine.js';

function openPdfViewer(url, finalName) {
  const modal = createModal({
    title: finalName,
    size: 'lg',
    bodyHtml: `<iframe class="pdf-viewer-frame" src="${url}" title="Vista previa del PDF"></iframe>`,
    footerHtml: `
      <a class="btn" href="${url}" download="${finalName.replace(/"/g, '')}">Descargar</a>
      <button type="button" class="btn" data-pdf-print>Imprimir</button>
      <button type="button" class="btn btn-primary" data-pdf-close>Cerrar</button>
    `,
    onMount: (el) => {
      el.querySelector('[data-pdf-close]')?.addEventListener('click', () => modal.close());
      el.querySelector('[data-pdf-print]')?.addEventListener('click', () => {
        const frame = el.querySelector('.pdf-viewer-frame');
        try {
          frame?.contentWindow?.focus();
          frame?.contentWindow?.print();
        } catch { /* el visor propio del navegador también imprime con Ctrl+P */ }
      });
    },
  });
  return modal;
}

export async function openPdfFromEndpoint(endpoint, payload = {}, downloadName = 'comprobante.pdf', { download = false } = {}) {
  let bodyPayload = payload;
  let finalName = downloadName;
  if (typeof payload === 'string') {
    finalName = payload;
    bodyPayload = {};
  }
  const blob = await apiBlob(endpoint, {
    method: 'POST',
    body: bodyPayload,
  });
  const url = URL.createObjectURL(blob);
  if (download) {
    const a = document.createElement('a');
    a.href = url;
    a.download = finalName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } else {
    openPdfViewer(url, finalName);
    setTimeout(() => URL.revokeObjectURL(url), 300000);
  }
}

export function downloadPdfFromEndpoint(endpoint, payload = {}, downloadName = 'comprobante.pdf') {
  return openPdfFromEndpoint(endpoint, payload, downloadName, { download: true });
}
