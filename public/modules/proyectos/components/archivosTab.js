import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTimeAr, renderActionBtn } from '../../../lib/format.js';
import { renderDataTable, showConfirmModal, showPromptModal } from '../../../lib/engine/index.js';
import { openFileViewerModal } from './fileViewerModal.js';

function categoriaArchivo(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'Imágenes';
  if (m === 'application/pdf') return 'PDFs';
  return 'Otros archivos';
}

function fmtTam(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('No se pudo leer el archivo'));
    r.readAsDataURL(file);
  });
}

function modoInicialTab() {
  try {
    const guardado = localStorage.getItem('pry_archivos_view_mode');
    if (guardado === 'mosaico' || guardado === 'detalle') return guardado;
  } catch { /* sin persistencia */ }
  return 'lista';
}

/**
 * Monta el explorador de archivos adjuntos de un proyecto (sobre `adjuntos` + `uploadService`).
 * Modos Lista, Mosaico y Detalle reutilizados desde el repositorio general de Archivos.
 */
export async function mountArchivosTab(panel, proyectoId, onReload) {
  const meta = await api(`/api/meta/proyecto/${proyectoId}`).catch(() => ({ adjuntos: [] }));
  const adjuntos = meta?.adjuntos || [];
  let filtroCat = '';
  let viewMode = modoInicialTab();
  let adjuntoSelId = adjuntos[0]?.id ? String(adjuntos[0].id) : '';

  const drawList = () => {
    const filtrados = filtroCat ? adjuntos.filter(a => categoriaArchivo(a.mime_type) === filtroCat) : adjuntos;
    panel.querySelectorAll('[data-pry-viewmode]').forEach(b => {
      b.classList.toggle('active', b.dataset.pryViewmode === viewMode);
    });
    const host = panel.querySelector('#pry-archivos-table');

    if (viewMode === 'mosaico') {
      const visibles = filtrados.slice(0, 120);
      host.innerHTML = filtrados.length ? `
        ${filtrados.length > visibles.length ? '<p class="muted text-sm mb-md">Mostrando los primeros 120 · usá el filtro de tipos o la vista Lista para el resto.</p>' : ''}
        <div class="arch-mosaic">
          ${visibles.map(a => {
            const esImagen = String(a.mime_type || '').startsWith('image/');
            const ext = String((String(a.nombre_original || '').split('.').pop() || '')).toUpperCase().slice(0, 6);
            const thumb = esImagen
              ? `<img src="/api/adjuntos/${a.id}/download" alt="" loading="lazy">`
              : `<span class="badge badge-info">${esc(ext || '-')}</span>`;
            return `
              <article class="arch-card">
                <div class="arch-card-thumb">${thumb}</div>
                <div class="arch-card-body">
                  <a href="/api/adjuntos/${a.id}/download" target="_blank" rel="noopener" class="link-primary">${esc(a.nombre_original)}</a>
                  <div class="muted text-sm">${esc(categoriaArchivo(a.mime_type))} · ${fmtTam(a.tamano)}</div>
                  <div class="muted text-sm">${a.created_at ? fmtDateTimeAr(a.created_at) : '-'} · ${esc(a.autor_nombre || '-')}</div>
                  <div class="actions">
                    ${renderActionBtn({ icon: 'view', title: 'Abrir visor y herramientas', attrs: { 'data-adj-view': a.id } })}
                    ${renderActionBtn({ icon: 'edit', title: 'Renombrar', attrs: { 'data-adj-rename': a.id } })}
                    ${renderActionBtn({ icon: 'delete', title: 'Eliminar archivo', variant: 'danger', attrs: { 'data-adj-del': a.id } })}
                  </div>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      ` : '<div class="card-body muted">No hay archivos adjuntos en este proyecto.</div>';
    } else if (viewMode === 'detalle') {
      if (!filtrados.some(x => String(x.id) === String(adjuntoSelId))) {
        adjuntoSelId = filtrados[0]?.id ? String(filtrados[0].id) : '';
      }
      const sel = filtrados.find(x => String(x.id) === String(adjuntoSelId)) || null;
      const esImagen = sel && String(sel.mime_type || '').startsWith('image/');
      const esPdf = sel && sel.mime_type === 'application/pdf';
      const visorDetalle = !sel ? '<p class="muted">Seleccioná un archivo de la lista.</p>'
        : esImagen
          ? `<img src="/api/adjuntos/${sel.id}/download" alt="${esc(sel.nombre_original)}" class="arch-detalle-img" loading="lazy" decoding="async">`
          : esPdf
            ? `<iframe src="/api/adjuntos/${sel.id}/download" title="${esc(sel.nombre_original)}" class="arch-detalle-frame"></iframe>`
            : '<p class="muted">Este formato no tiene vista previa. Descargalo para abrirlo.</p>';
      host.innerHTML = `
        <div class="arch-detalle-layout">
          <div class="arch-detalle-list">
            ${filtrados.length ? filtrados.map(a => `
              <button type="button" class="arch-detalle-item ${String(a.id) === String(adjuntoSelId) ? 'active' : ''}" data-adj-sel="${a.id}">
                <span>${esc(a.nombre_original)}</span>
                <span class="muted text-sm">${esc(categoriaArchivo(a.mime_type))} · ${fmtTam(a.tamano)}</span>
              </button>`).join('') : '<p class="muted">No hay archivos adjuntos en este proyecto.</p>'}
          </div>
          <div class="arch-detalle-panel">
            ${sel ? `
              <h3>${esc(sel.nombre_original)}</h3>
              <div class="arch-detalle-meta">
                <div><span class="muted text-sm">Formato</span><div>${esc(categoriaArchivo(sel.mime_type))}</div></div>
                <div><span class="muted text-sm">Tamaño</span><div>${fmtTam(sel.tamano)}</div></div>
                <div><span class="muted text-sm">Subido por</span><div>${esc(sel.autor_nombre || '-')}</div></div>
                <div><span class="muted text-sm">Fecha</span><div>${sel.created_at ? fmtDateTimeAr(sel.created_at) : '-'}</div></div>
              </div>
              <div class="mt-md">${visorDetalle}</div>
              <div class="actions mt-md">
                <a class="btn btn-sm" href="/api/adjuntos/${sel.id}/download" target="_blank" rel="noopener">Descargar</a>
                ${renderActionBtn({ icon: 'view', title: 'Abrir visor y herramientas', attrs: { 'data-adj-view': sel.id } })}
                ${renderActionBtn({ icon: 'edit', title: 'Renombrar', attrs: { 'data-adj-rename': sel.id } })}
                ${renderActionBtn({ icon: 'delete', title: 'Eliminar archivo', variant: 'danger', attrs: { 'data-adj-del': sel.id } })}
              </div>
            ` : '<p class="muted">Seleccioná un archivo de la lista.</p>'}
          </div>
        </div>`;
    } else {
      renderDataTable(host, {
        tableKey: `pry_archivos_${proyectoId}`,
        emptyText: 'No hay archivos adjuntos en este proyecto.',
        rows: filtrados,
        onRowClick: (a) => openFileViewerModal(a, { onSaved: onReload }),
        columns: [
          {
            key: 'nombre_original',
            label: 'Archivo',
            render: (a) => `
              <div>
                <strong>${esc(a.nombre_original)}</strong>
                <div class="muted">${esc(categoriaArchivo(a.mime_type))} · ${Math.max(1, Math.round((a.tamano || 0) / 1024))} KB</div>
              </div>
            `,
          },
          { key: 'autor_nombre', label: 'Subido por', render: (a) => esc(a.autor_nombre || '-') },
          { key: 'created_at', label: 'Fecha', render: (a) => (a.created_at ? fmtDateTimeAr(a.created_at) : '-') },
          {
            key: 'acciones',
            label: '',
            align: 'right',
            render: (a) => `
              <div class="actions">
                ${renderActionBtn({ icon: 'view', title: 'Abrir visor y herramientas', attrs: { 'data-adj-view': a.id } })}
                ${renderActionBtn({ icon: 'edit', title: 'Renombrar', attrs: { 'data-adj-rename': a.id } })}
                ${renderActionBtn({ icon: 'delete', title: 'Eliminar archivo', variant: 'danger', attrs: { 'data-adj-del': a.id } })}
              </div>
            `,
          },
        ],
      });
    }

    panel.querySelectorAll('[data-pry-viewmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        viewMode = btn.dataset.pryViewmode;
        try { localStorage.setItem('pry_archivos_view_mode', viewMode); } catch { /* sin persistencia */ }
        drawList();
      });
    });

    panel.querySelectorAll('[data-adj-sel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        adjuntoSelId = String(btn.dataset.adjSel);
        drawList();
      });
    });

    panel.querySelectorAll('[data-adj-view]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const a = adjuntos.find(x => String(x.id) === btn.dataset.adjView);
        if (a) openFileViewerModal(a, { onSaved: onReload });
      });
    });

    panel.querySelectorAll('[data-adj-rename]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const a = adjuntos.find(x => String(x.id) === btn.dataset.adjRename);
        if (!a) return;
        const nuevo = await showPromptModal('Nuevo nombre del archivo:', a.nombre_original);
        if (!nuevo || !String(nuevo).trim()) return;
        try {
          await api(`/api/adjuntos/${a.id}`, { method: 'PUT', body: JSON.stringify({ nombre: String(nuevo).trim() }) });
          toast('Archivo renombrado');
          await onReload?.();
        } catch (err) { toast(err.message, true); }
      });
    });

    panel.querySelectorAll('[data-adj-del]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!(await showConfirmModal('¿Eliminar este archivo adjunto?'))) return;
        await api(`/api/adjuntos/${btn.dataset.adjDel}`, { method: 'DELETE' });
        toast('Archivo eliminado');
        await onReload?.();
      });
    });
  };

  panel.querySelector('#pry-archivo-cat')?.addEventListener('change', (e) => {
    filtroCat = e.target.value;
    drawList();
  });

  panel.querySelector('#pry-archivo-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data_base64 = await readAsDataUrl(file);
      await api(`/api/adjuntos/proyecto/${proyectoId}`, {
        method: 'POST',
        body: JSON.stringify({
          nombre: file.name,
          mime_type: file.type || 'application/octet-stream',
          data_base64,
        }),
      });
      toast('Archivo subido al proyecto');
      await onReload?.();
    } catch (err) {
      toast(err.message, true);
    }
  });

  drawList();
}
