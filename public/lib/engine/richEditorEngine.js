import { api, toast } from '../api.js';
import { esc, sanitizeRichHtml, compressImageToDataUrl } from '../format.js';

/**
 * Motor transversal de editor de texto enriquecido (sin librerías externas).
 * El HTML producido se sanitiza con sanitizeRichHtml() (frontend) y de nuevo en el backend.
 * Alineación, avisos y resaltado se resuelven con clases `.rich-*` (nunca estilos inline).
 */

const DEFAULT_PLACEHOLDER = 'Escribí acá...';
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALIGN_CLASSES = ['rich-align-left', 'rich-align-center', 'rich-align-right', 'rich-align-justify'];

function isSafeUrl(url, { allowDataImage = false, allowDataVideo = false } = {}) {
  const s = String(url || '').trim();
  if (!s) return false;
  if (/^(https?:\/\/|mailto:|\/)/i.test(s)) return true;
  if (allowDataImage && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(s)) return true;
  if (allowDataVideo && /^data:video\/(mp4|webm|ogg);base64,/i.test(s)) return true;
  return false;
}

function toVideoEmbedUrl(url) {
  const s = String(url || '').trim();
  const yt = s.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
  if (yt) return `https://www.youtube.com/embed/${yt[1]}`;
  const vm = s.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vm) return `https://player.vimeo.com/video/${vm[1]}`;
  return null;
}

/** Convierte el text-align inline (generado por execCommand) en clases `.rich-align-x`. */
export function normalizeAlignment(root) {
  root.querySelectorAll('[style]').forEach((el) => {
    const align = el.style.textAlign;
    if (!align) return;
    el.removeAttribute('style');
    ALIGN_CLASSES.forEach((c) => el.classList.remove(c));
    if (['left', 'center', 'right', 'justify'].includes(align)) el.classList.add(`rich-align-${align}`);
  });
}

/** Sube una imagen a /api/uploads/imagen y devuelve la URL; si falla, cae a data URL comprimida. */
async function uploadImageFile(file) {
  const dataUrl = await compressImageToDataUrl(file, { maxDim: 1280, quality: 0.85 });
  if (!dataUrl) return '';
  try {
    const res = await api('/api/uploads/imagen', { method: 'POST', body: JSON.stringify({ dataUrl }) });
    if (res?.url) return String(res.url);
  } catch (err) {
    toast(err.message || 'No se pudo subir la imagen; se incrusta en el documento.', true);
  }
  return dataUrl;
}

function readFileAsDataUrl(file, maxBytes, label) {
  return new Promise((resolve) => {
    if (file.size > maxBytes) {
      toast(`El ${label} supera el tamaño máximo permitido (${Math.round(maxBytes / (1024 * 1024))} MB).`, true);
      resolve('');
      return;
    }
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => resolve('');
    r.readAsDataURL(file);
  });
}

function buildTableHtml(rows, cols) {
  const r = Math.min(Math.max(rows, 1), 20);
  const c = Math.min(Math.max(cols, 1), 10);
  const head = `<tr>${'<th>Título</th>'.repeat(c)}</tr>`;
  const body = `<tr>${'<td><br></td>'.repeat(c)}</tr>`.repeat(Math.max(r - 1, 0));
  return `<table class="rich-table"><thead>${head}</thead><tbody>${body}</tbody></table><p><br></p>`;
}

const CMD_BUTTONS = [
  { cmd: 'undo', label: '↶', title: 'Deshacer (Ctrl+Z)' },
  { cmd: 'redo', label: '↷', title: 'Rehacer (Ctrl+Y)' },
  { sep: true },
  { cmd: 'bold', html: '<strong>B</strong>', title: 'Negrita' },
  { cmd: 'italic', html: '<em>I</em>', title: 'Cursiva' },
  { cmd: 'underline', html: '<u>U</u>', title: 'Subrayado' },
  { cmd: 'strikeThrough', html: '<s>S</s>', title: 'Tachado' },
  { action: 'mark', label: 'Resaltar', title: 'Resaltar texto' },
  { action: 'code', label: '</>', title: 'Código en línea' },
  { sep: true },
  { cmd: 'formatBlock', val: 'H1', label: 'T1', title: 'Título grande' },
  { cmd: 'formatBlock', val: 'H2', label: 'T2', title: 'Título mediano' },
  { cmd: 'formatBlock', val: 'H3', label: 'T3', title: 'Título chico' },
  { cmd: 'formatBlock', val: 'P', label: 'Texto', title: 'Párrafo normal' },
  { cmd: 'formatBlock', val: 'BLOCKQUOTE', label: 'Cita', title: 'Cita' },
  { sep: true },
  { cmd: 'insertUnorderedList', label: '• Lista', title: 'Lista con viñetas' },
  { cmd: 'insertOrderedList', label: '1. Lista', title: 'Lista numerada' },
  { action: 'checklist', label: '☑ Tareas', title: 'Lista de tareas (checklist)' },
  { cmd: 'justifyLeft', label: '⇤', title: 'Alinear a la izquierda' },
  { cmd: 'justifyCenter', label: '↔', title: 'Centrar' },
  { cmd: 'justifyRight', label: '⇥', title: 'Alinear a la derecha' },
  { cmd: 'justifyFull', label: '☰', title: 'Justificar' },
  { sep: true },
  { action: 'table', label: 'Tabla', title: 'Insertar tabla' },
  { action: 'hr', label: '―', title: 'Línea separadora' },
  { action: 'callout', label: 'Aviso', title: 'Bloque de aviso' },
  { sep: true },
  { action: 'link', label: 'Enlace', title: 'Insertar enlace' },
  { action: 'image', label: 'Imagen', title: 'Insertar imagen' },
  { action: 'video', label: 'Video', title: 'Insertar video' },
  { action: 'file', label: 'Archivo', title: 'Adjuntar archivo' },
  { sep: true },
  { cmd: 'removeFormat', label: 'Limpiar', title: 'Limpiar formato' },
];

function renderToolbar(variables) {
  const btns = CMD_BUTTONS.map((b) => {
    if (b.sep) return '<span class="rich-sep"></span>';
    const attrs = b.cmd
      ? `data-cmd="${b.cmd}"${b.val ? ` data-val="${b.val}"` : ''}`
      : `data-rich-action="${b.action}"`;
    return `<button type="button" class="rich-tb-btn" ${attrs} title="${esc(b.title)}" aria-label="${esc(b.title)}">${b.html || esc(b.label)}</button>`;
  }).join('');
  const varSelect = variables.length
    ? `<span class="rich-sep"></span><select class="rich-var-select" aria-label="Insertar variable"><option value="">Variable…</option>${variables.map((v) => `<option value="${esc(v.key)}">${esc(v.label || v.key)}</option>`).join('')}</select>`
    : '';
  return `<div class="rich-toolbar" role="toolbar" aria-label="Formato de texto">${btns}${varSelect}</div>`;
}

/**
 * Monta el editor enriquecido en `container`.
 * @param {HTMLElement} container
 * @param {{ value?: string, placeholder?: string, variables?: Array<{key: string, label?: string}>, onChange?: (html: string) => void }} [opts]
 * @returns {{ getHtml: () => string, setHtml: (html: string) => void, focus: () => void, insertHtml: (html: string) => void } | null}
 */
export function mountRichEditor(container, { value = '', placeholder = DEFAULT_PLACEHOLDER, variables = [], onChange = null } = {}) {
  if (!container) return null;
  container.innerHTML = `
    <div class="rich-editor">
      ${renderToolbar(variables)}
      <div class="rich-popover hidden"></div>
      <input type="file" class="hidden" data-rich-file="image" accept="image/jpeg,image/png,image/webp,image/gif" />
      <input type="file" class="hidden" data-rich-file="video" accept="video/mp4,video/webm,video/ogg" />
      <input type="file" class="hidden" data-rich-file="file" />
      <div class="rich-body" contenteditable="true" role="textbox" aria-multiline="true" data-placeholder="${esc(placeholder)}">${sanitizeRichHtml(value)}</div>
    </div>
  `;
  const bodyEl = container.querySelector('.rich-body');
  const popoverEl = container.querySelector('.rich-popover');
  const imgInput = container.querySelector('[data-rich-file="image"]');
  const vidInput = container.querySelector('[data-rich-file="video"]');
  const fileInput = container.querySelector('[data-rich-file="file"]');
  let savedRange = null;

  const emitChange = () => { if (onChange) onChange(sanitizeRichHtml(bodyEl.innerHTML)); };
  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && bodyEl.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
  };
  const restoreSelection = () => {
    bodyEl.focus();
    if (savedRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedRange);
    }
  };
  const insertHtmlAtCursor = (html) => {
    restoreSelection();
    document.execCommand('insertHTML', false, html);
    savedRange = null;
    normalizeAlignment(bodyEl);
    emitChange();
  };
  const closePopover = () => {
    popoverEl.classList.add('hidden');
    popoverEl.innerHTML = '';
  };
  const openPopover = (html) => {
    popoverEl.innerHTML = html;
    popoverEl.classList.remove('hidden');
    popoverEl.querySelector('.rich-pop-cancel')?.addEventListener('click', closePopover);
  };

  bodyEl.addEventListener('mouseup', saveSelection);
  bodyEl.addEventListener('keyup', saveSelection);
  bodyEl.addEventListener('input', () => { normalizeAlignment(bodyEl); emitChange(); });

  container.querySelectorAll('[data-cmd]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      bodyEl.focus();
      document.execCommand(btn.dataset.cmd, false, btn.dataset.val || null);
      normalizeAlignment(bodyEl);
      emitChange();
    });
  });

  container.querySelector('.rich-var-select')?.addEventListener('change', (e) => {
    const key = e.target.value;
    e.target.value = '';
    if (key) insertHtmlAtCursor(`{{${esc(key)}}}&nbsp;`);
  });

  const actions = {
    mark() {
      const text = savedRange ? savedRange.toString() : '';
      if (text) insertHtmlAtCursor(`<mark class="rich-mark">${esc(text)}</mark>&nbsp;`);
    },
    code() {
      const text = savedRange ? savedRange.toString() : '';
      if (text) insertHtmlAtCursor(`<code>${esc(text)}</code>&nbsp;`);
    },
    checklist() {
      insertHtmlAtCursor('<ul><li>☐ Tarea…</li><li>☐ Tarea…</li></ul><p><br></p>');
    },
    hr() { insertHtmlAtCursor('<hr><p><br></p>'); },
    callout() {
      const text = savedRange ? savedRange.toString() : '';
      insertHtmlAtCursor(`<div class="rich-callout">${esc(text) || 'Escribí el aviso…'}</div><p><br></p>`);
    },
    table() {
      openPopover(`
        <label class="rich-pop-label">Filas <input type="number" class="rich-pop-rows" min="1" max="20" value="3" /></label>
        <label class="rich-pop-label">Columnas <input type="number" class="rich-pop-cols" min="1" max="10" value="3" /></label>
        <button type="button" class="btn btn-sm btn-primary rich-pop-ok">Insertar</button>
        <button type="button" class="btn btn-sm rich-pop-cancel">Cancelar</button>`);
      popoverEl.querySelector('.rich-pop-ok').addEventListener('click', () => {
        const rows = parseInt(popoverEl.querySelector('.rich-pop-rows').value, 10) || 3;
        const cols = parseInt(popoverEl.querySelector('.rich-pop-cols').value, 10) || 3;
        insertHtmlAtCursor(buildTableHtml(rows, cols));
        closePopover();
      });
    },
    link() {
      const selectedText = savedRange ? savedRange.toString() : '';
      openPopover(`
        <input type="url" class="rich-pop-url rich-pop-input" placeholder="https://ejemplo.com" />
        <input type="text" class="rich-pop-text rich-pop-input" placeholder="Texto del enlace (opcional)" value="${esc(selectedText)}" />
        <button type="button" class="btn btn-sm btn-primary rich-pop-ok">Insertar</button>
        <button type="button" class="btn btn-sm rich-pop-cancel">Cancelar</button>`);
      const urlIn = popoverEl.querySelector('.rich-pop-url');
      const txtIn = popoverEl.querySelector('.rich-pop-text');
      urlIn.focus();
      popoverEl.querySelector('.rich-pop-ok').addEventListener('click', () => {
        const url = urlIn.value.trim();
        if (!isSafeUrl(url)) return;
        insertHtmlAtCursor(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(txtIn.value.trim() || url)}</a>&nbsp;`);
        closePopover();
      });
    },
    image() {
      openPopover(`
        <input type="url" class="rich-pop-url rich-pop-input" placeholder="Pegar URL de imagen (https://...)" />
        <button type="button" class="btn btn-sm btn-primary rich-pop-ok">Insertar URL</button>
        <button type="button" class="btn btn-sm rich-pop-upload">Subir archivo</button>
        <button type="button" class="btn btn-sm rich-pop-cancel">Cancelar</button>`);
      popoverEl.querySelector('.rich-pop-upload').addEventListener('click', () => { closePopover(); imgInput.click(); });
      popoverEl.querySelector('.rich-pop-ok').addEventListener('click', () => {
        const url = popoverEl.querySelector('.rich-pop-url').value.trim();
        if (!isSafeUrl(url, { allowDataImage: true })) return;
        insertHtmlAtCursor(`<img src="${esc(url)}" alt="Imagen" class="rich-media-img" />`);
        closePopover();
      });
    },
    video() {
      openPopover(`
        <input type="url" class="rich-pop-url rich-pop-input" placeholder="URL de YouTube, Vimeo o MP4" />
        <button type="button" class="btn btn-sm btn-primary rich-pop-ok">Insertar URL</button>
        <button type="button" class="btn btn-sm rich-pop-upload">Subir video (máx. 8 MB)</button>
        <button type="button" class="btn btn-sm rich-pop-cancel">Cancelar</button>`);
      popoverEl.querySelector('.rich-pop-upload').addEventListener('click', () => { closePopover(); vidInput.click(); });
      popoverEl.querySelector('.rich-pop-ok').addEventListener('click', () => {
        const url = popoverEl.querySelector('.rich-pop-url').value.trim();
        if (!url) return;
        const embed = toVideoEmbedUrl(url);
        if (embed) insertHtmlAtCursor(`<iframe src="${esc(embed)}" class="rich-media-video" allowfullscreen></iframe><p><br></p>`);
        else if (isSafeUrl(url, { allowDataVideo: true })) insertHtmlAtCursor(`<video src="${esc(url)}" class="rich-media-video" controls></video><p><br></p>`);
        closePopover();
      });
    },
    file() { fileInput.click(); },
  };

  container.querySelectorAll('[data-rich-action]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      saveSelection();
      actions[btn.dataset.richAction]?.();
    });
  });

  const insertUploadedImage = async (file) => {
    const url = await uploadImageFile(file);
    if (url) insertHtmlAtCursor(`<img src="${esc(url)}" alt="${esc(file.name || 'Imagen')}" class="rich-media-img" />`);
  };

  imgInput.addEventListener('change', async () => {
    const f = imgInput.files?.[0];
    imgInput.value = '';
    if (f) await insertUploadedImage(f);
  });

  vidInput.addEventListener('change', async () => {
    const f = vidInput.files?.[0];
    vidInput.value = '';
    if (!f) return;
    const dataUrl = await readFileAsDataUrl(f, MAX_VIDEO_BYTES, 'video');
    if (dataUrl) insertHtmlAtCursor(`<video src="${esc(dataUrl)}" class="rich-media-video" controls></video><p><br></p>`);
  });

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    const dataUrl = await readFileAsDataUrl(f, MAX_FILE_BYTES, 'archivo');
    if (dataUrl) {
      const sizeKb = Math.max(1, Math.round(f.size / 1024));
      insertHtmlAtCursor(`<a href="${esc(dataUrl)}" download="${esc(f.name)}" class="rich-file-chip">${esc(f.name)} (${sizeKb} KB)</a>&nbsp;`);
    }
  });

  // Pegar (Ctrl+V) o arrastrar imágenes: se suben vía /api/uploads/imagen
  bodyEl.addEventListener('paste', (e) => {
    const imgs = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    e.preventDefault();
    saveSelection();
    imgs.forEach(insertUploadedImage);
  });
  bodyEl.addEventListener('dragover', (e) => {
    if (Array.from(e.dataTransfer?.types || []).includes('Files')) e.preventDefault();
  });
  bodyEl.addEventListener('drop', (e) => {
    const imgs = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    e.preventDefault();
    saveSelection();
    imgs.forEach(insertUploadedImage);
  });

  // ----- Menú "/" de bloques (paridad con el editor de bloques del workspace) -----
  const SLASH_COMMANDS = [
    { type: 'texto', label: 'Texto', hint: 'Párrafo normal' },
    { type: 'titulo1', label: 'Título 1', hint: 'Encabezado principal' },
    { type: 'titulo2', label: 'Título 2', hint: 'Subtítulo de sección' },
    { type: 'lista', label: 'Lista', hint: 'Elemento con viñeta' },
    { type: 'checklist', label: 'Checklist', hint: 'Tarea verificable' },
    { type: 'cita', label: 'Cita', hint: 'Bloque destacado' },
    { type: 'aviso', label: 'Aviso', hint: 'Nota o advertencia' },
    { type: 'tabla', label: 'Tabla', hint: 'Tabla de filas y columnas' },
    { type: 'divisor', label: 'Separador', hint: 'Línea divisoria' },
    { type: 'imagen', label: 'Imagen', hint: 'Imagen desde URL o subida' },
  ];
  const slashMenu = document.createElement('div');
  slashMenu.className = 'rich-slash-menu hidden';
  document.body.appendChild(slashMenu);
  slashMenu.__richBody = bodyEl;
  let slashState = null;
  const closeSlash = () => {
    slashState = null;
    slashMenu.classList.add('hidden');
    slashMenu.innerHTML = '';
  };
  const renderSlash = () => {
    if (!slashState?.matches?.length) { closeSlash(); return; }
    slashMenu.innerHTML = slashState.matches.map((c, idx) => `
      <button type="button" class="rich-slash-item ${idx === slashState.selectedIdx ? 'active' : ''}" data-slash-type="${esc(c.type)}">
        <span>${esc(c.label)}</span><span class="muted text-sm">${esc(c.hint)}</span>
      </button>
    `).join('');
    const rect = slashState.block.getBoundingClientRect();
    slashMenu.style.top = `${rect.bottom + 4}px`;
    slashMenu.style.left = `${rect.left}px`;
    slashMenu.classList.remove('hidden');
    slashMenu.querySelectorAll('[data-slash-type]').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        applySlash(btn.dataset.slashType);
      });
    });
  };
  const applySlash = (type) => {
    if (!slashState) return;
    const { block } = slashState;
    closeSlash();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(block);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('delete', false, null);
    if (type === 'texto') document.execCommand('formatBlock', false, 'P');
    else if (type === 'titulo1') document.execCommand('formatBlock', false, 'H1');
    else if (type === 'titulo2') document.execCommand('formatBlock', false, 'H2');
    else if (type === 'cita') document.execCommand('formatBlock', false, 'BLOCKQUOTE');
    else if (type === 'lista') document.execCommand('insertUnorderedList', false, null);
    else if (type === 'checklist') document.execCommand('insertHTML', false, '<ul><li>☐ </li></ul>');
    else if (type === 'aviso') document.execCommand('insertHTML', false, '<div class="rich-callout">Escribí el aviso…</div><p><br></p>');
    else if (type === 'divisor') document.execCommand('insertHTML', false, '<hr><p><br></p>');
    else if (type === 'tabla') { saveSelection(); actions.table(); }
    else if (type === 'imagen') { saveSelection(); actions.image(); }
    bodyEl.focus();
    emitChange();
  };
  const checkSlash = () => {
    const sel = window.getSelection();
    if (!sel.rangeCount || !bodyEl.contains(sel.anchorNode)) { closeSlash(); return; }
    const node = sel.anchorNode;
    const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    const block = el?.closest?.('p,h1,h2,h3,h4,li,blockquote,div');
    if (!block || !bodyEl.contains(block)) { closeSlash(); return; }
    const text = (block.textContent || '').trim();
    if (!/^\/[^\s]*$/.test(text)) { closeSlash(); return; }
    const filter = text.slice(1).toLowerCase();
    const matches = SLASH_COMMANDS.filter(c => !filter || c.type.includes(filter) || c.label.toLowerCase().includes(filter));
    if (!matches.length) { closeSlash(); return; }
    slashState = { block, matches, selectedIdx: 0 };
    renderSlash();
  };
  bodyEl.addEventListener('input', checkSlash);
  bodyEl.addEventListener('keydown', (e) => {
    if (!slashState) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = slashState.matches.length;
      slashState.selectedIdx = (slashState.selectedIdx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderSlash();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      applySlash(slashState.matches[slashState.selectedIdx]?.type);
    } else if (e.key === 'Escape') {
      closeSlash();
    }
  });

  return {
    getHtml: () => sanitizeRichHtml(bodyEl.innerHTML),
    setHtml: (html) => { bodyEl.innerHTML = sanitizeRichHtml(html); },
    focus: () => bodyEl.focus(),
    insertHtml: insertHtmlAtCursor,
  };
}
