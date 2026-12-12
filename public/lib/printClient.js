import { apiBlob } from './api.js';

export async function openPdfFromEndpoint(endpoint, payload = {}, downloadName = 'comprobante.pdf', { download = false } = {}) {
  let bodyPayload = payload;
  let finalName = downloadName;
  if (typeof payload === 'string') {
    finalName = payload;
    bodyPayload = {};
  }
  // Abrir la ventana sincrónicamente dentro del gesto del usuario: si se abre
  // recién después del await, los bloqueadores de popups la descartan.
  const win = download ? null : window.open('', '_blank');
  let blob;
  try {
    blob = await apiBlob(endpoint, {
      method: 'POST',
      body: bodyPayload,
    });
  } catch (err) {
    if (win) win.close();
    throw err;
  }
  const url = URL.createObjectURL(blob);
  const triggerDownload = () => {
    const a = document.createElement('a');
    a.href = url;
    a.download = finalName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  if (download) {
    triggerDownload();
  } else if (win) {
    win.location.href = url;
  } else {
    triggerDownload();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function downloadPdfFromEndpoint(endpoint, payload = {}, downloadName = 'comprobante.pdf') {
  return openPdfFromEndpoint(endpoint, payload, downloadName, { download: true });
}
