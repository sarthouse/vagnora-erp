import { api, toast } from './api.js';
import { esc } from './format.js';

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_BYTES = 2 * 1024 * 1024;

function computeInitials(text) {
  const clean = String(text || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado'));
    reader.readAsDataURL(file);
  });
}

/**
 * Monta un selector/visor de avatar o logo de 88x88px con subida a `/api/uploads/imagen`.
 * @param {HTMLElement} container
 * @param {Object} opts
 * @param {string} [opts.currentUrl]
 * @param {string} [opts.fallbackText]
 * @param {boolean} [opts.readonly]
 * @param {boolean} [opts.large] - caja grande tipo foto de producto (220px)
 * @param {(url: string) => void} [opts.onUploaded]
 */
export function mountAvatarUploader(container, opts = {}) {
  if (!container) return null;

  let currentUrl = String(opts.currentUrl || '').trim();
  let fallbackText = String(opts.fallbackText || '').trim();
  const readonly = Boolean(opts.readonly);
  let busy = false;

  const render = () => {
    const initials = computeInitials(fallbackText);
    const hasImg = Boolean(currentUrl);
    container.innerHTML = `
      <div class="ve-avatar-box ${opts.large ? 've-avatar-box-lg' : ''} ${readonly ? 'is-readonly' : ''} ${busy ? 'is-busy' : ''}">
        ${hasImg
          ? `<img src="${esc(currentUrl)}" alt="${esc(fallbackText || 'Avatar')}" class="ve-avatar-img" />`
          : `<span class="ve-avatar-initials">${esc(initials)}</span>`}
        ${!readonly ? `
          <button type="button" class="ve-avatar-overlay" title="Subir imagen (PNG, JPG o WebP, máx. 2 MB)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
              <circle cx="12" cy="13" r="4"/>
            </svg>
            <span>${busy ? 'Subiendo...' : (hasImg ? 'Cambiar' : 'Subir')}</span>
          </button>
          ${hasImg ? `<button type="button" class="ve-avatar-clear" title="Quitar imagen" aria-label="Quitar imagen">×</button>` : ''}
          <input type="file" class="ve-avatar-file hidden" accept="image/png,image/jpeg,image/webp" />
        ` : ''}
      </div>
    `;

    if (readonly) return;

    const fileInput = container.querySelector('.ve-avatar-file');
    const overlayBtn = container.querySelector('.ve-avatar-overlay');
    const clearBtn = container.querySelector('.ve-avatar-clear');

    overlayBtn?.addEventListener('click', () => {
      if (!busy) fileInput?.click();
    });

    clearBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (busy) return;
      currentUrl = '';
      render();
      opts.onUploaded?.('');
    });

    fileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!ALLOWED_TYPES.has(file.type)) {
        toast('Formato inválido. Solo se permiten imágenes PNG, JPEG o WebP.', true);
        fileInput.value = '';
        return;
      }
      if (file.size > MAX_BYTES) {
        toast('La imagen supera el máximo permitido de 2 MB.', true);
        fileInput.value = '';
        return;
      }

      busy = true;
      render();
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const res = await api('/api/uploads/imagen', {
          method: 'POST',
          body: JSON.stringify({ dataUrl }),
        });
        currentUrl = String(res?.url || '');
        opts.onUploaded?.(currentUrl);
        toast('Imagen actualizada');
      } catch (err) {
        toast(err.message || 'Error al subir la imagen', true);
      } finally {
        busy = false;
        render();
      }
    });
  };

  render();

  return {
    getUrl: () => currentUrl,
    setUrl: (url) => {
      currentUrl = String(url || '').trim();
      render();
    },
    setFallbackText: (text) => {
      fallbackText = String(text || '').trim();
      if (!currentUrl) render();
    },
  };
}

/**
 * Monta un dropzone unificado para subir archivos (.crt, .csv, .json, imágenes, etc.).
 * @param {HTMLElement} container
 * @param {Object} opts
 * @param {string} [opts.label]
 * @param {string} [opts.hint]
 * @param {string} [opts.accept]
 * @param {string} [opts.currentFileName]
 * @param {boolean} [opts.readAsText]
 * @param {boolean} [opts.readAsDataUrl]
 * @param {(payload: { file: File, text?: string, dataUrl?: string }) => void|Promise<void>} [opts.onFileSelected]
 * @param {() => void} [opts.onClear]
 */
export function mountFileDropzone(container, opts = {}) {
  if (!container) return null;

  let fileName = String(opts.currentFileName || '').trim();
  let dragging = false;
  let busy = false;

  const processFile = async (file) => {
    if (!file || busy) return;
    busy = true;
    fileName = file.name;
    render();
    try {
      const payload = { file };
      if (opts.readAsText) payload.text = await file.text();
      if (opts.readAsDataUrl) payload.dataUrl = await readFileAsDataUrl(file);
      await opts.onFileSelected?.(payload);
    } catch (err) {
      toast(err.message || 'Error al procesar el archivo', true);
    } finally {
      busy = false;
      render();
    }
  };

  const render = () => {
    container.innerHTML = `
      <div class="ve-dropzone ${dragging ? 'is-dragging' : ''} ${busy ? 'is-busy' : ''}">
        <input type="file" class="ve-dropzone-input hidden" ${opts.accept ? `accept="${esc(opts.accept)}"` : ''} />
        <div class="ve-dropzone-body">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/>
            <line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <div class="ve-dropzone-text">
            <strong>${busy ? 'Procesando...' : esc(fileName || opts.label || 'Arrastrá un archivo o hacé click para seleccionar')}</strong>
            ${opts.hint ? `<span class="muted text-xs">${esc(opts.hint)}</span>` : ''}
          </div>
          <div class="ve-dropzone-actions">
            <button type="button" class="btn btn-sm ve-dropzone-pick">${fileName ? 'Cambiar' : 'Elegir archivo'}</button>
            ${fileName && opts.onClear ? '<button type="button" class="btn btn-sm secondary ve-dropzone-clear">Quitar</button>' : ''}
          </div>
        </div>
      </div>
    `;

    const box = container.querySelector('.ve-dropzone');
    const input = container.querySelector('.ve-dropzone-input');
    const pickBtn = container.querySelector('.ve-dropzone-pick');
    const clearBtn = container.querySelector('.ve-dropzone-clear');

    pickBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!busy) input?.click();
    });
    box?.addEventListener('click', (e) => {
      if (e.target === clearBtn) return;
      if (!busy) input?.click();
    });
    clearBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (busy) return;
      fileName = '';
      if (input) input.value = '';
      opts.onClear?.();
      render();
    });
    input?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) processFile(f);
    });
    box?.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (!dragging) { dragging = true; box.classList.add('is-dragging'); }
    });
    box?.addEventListener('dragleave', () => {
      dragging = false;
      box.classList.remove('is-dragging');
    });
    box?.addEventListener('drop', (e) => {
      e.preventDefault();
      dragging = false;
      box.classList.remove('is-dragging');
      const f = e.dataTransfer?.files?.[0];
      if (f) processFile(f);
    });
  };

  render();

  return {
    getFileName: () => fileName,
    setFileName: (name) => { fileName = String(name || ''); render(); },
    clear: () => { fileName = ''; render(); },
  };
}
