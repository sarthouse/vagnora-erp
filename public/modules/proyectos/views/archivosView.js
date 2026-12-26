import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTimeAr, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderFilterBar, renderDataTable, showConfirmModal, showPromptModal } from '../../../lib/engine/index.js';
import { openFileViewerModal, openMergePdfModal } from '../components/fileViewerModal.js';
import { openCreatePdfModal, openConvertToPdfModal } from '../components/pdfCreatorModal.js';

const ENTIDADES_ARCHIVO = [
  { value: 'venta', label: 'Ventas' },
  { value: 'compra', label: 'Compras' },
  { value: 'pago', label: 'Pagos' },
  { value: 'cobro', label: 'Cobros' },
  { value: 'orden', label: 'Órdenes de producción' },
  { value: 'orden_compra', label: 'Órdenes de compra' },
  { value: 'operacion_stock', label: 'Operaciones de stock' },
  { value: 'receta', label: 'Recetas' },
  { value: 'pedido', label: 'Pedidos' },
  { value: 'presupuesto', label: 'Presupuestos' },
  { value: 'contacto', label: 'Contactos' },
  { value: 'plantilla', label: 'Plantillas de producto' },
  { value: 'tarea', label: 'Tareas' },
  { value: 'proyecto', label: 'Proyectos' },
  { value: 'proyecto_documento', label: 'Documentos' },
  { value: 'contrato', label: 'Contratos' },
  { value: 'carpeta', label: 'Carpetas / General' },
  { value: 'convenio_cct', label: 'Convenios CCT' },
  { value: 'mail_envio', label: 'Correos enviados' },
];

function fmtTam(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function entidadLink(a) {
  const label = a.entidad_label || a.entidad_tipo || 'Archivo';
  const texto = a.entidad_nombre ? `${a.entidad_label}: ${a.entidad_nombre}` : `${label} #${a.entidad_id}`;
  return a.entidad_href
    ? `<a href="${esc(a.entidad_href)}" data-link class="link-primary">${esc(texto)}</a>`
    : esc(texto);
}

function modoInicial() {
  const urlMode = new URLSearchParams(window.location.search).get('view');
  if (urlMode === 'mosaico' || urlMode === 'lista' || urlMode === 'detalle') return urlMode;
  try { return localStorage.getItem('archivos_view_mode') || 'lista'; } catch { return 'lista'; }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('No se pudo leer el archivo'));
    r.readAsDataURL(file);
  });
}

export async function renderArchivosView() {
  const root = document.getElementById('app-view');
  const filters = { categoria: '', entidad_tipo: '', q: '', favorito: '' };
  let viewMode = modoInicial();
  let archivoSelId = new URLSearchParams(window.location.search).get('archivo') || '';
  const setViewMode = (mode) => {
    viewMode = mode;
    try { localStorage.setItem('archivos_view_mode', mode); } catch { /* sin persistencia */ }
    const url = new URL(window.location.href);
    if (mode === 'lista') url.searchParams.delete('view');
    else url.searchParams.set('view', mode);
    if (mode !== 'detalle') url.searchParams.delete('archivo');
    window.history.replaceState({}, '', url);
  };

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filters.categoria) qs.set('categoria', filters.categoria);
    if (filters.entidad_tipo) qs.set('entidad_tipo', filters.entidad_tipo);
    if (filters.q) qs.set('q', filters.q);
    if (filters.favorito) qs.set('favorito', '1');
    const archivos = await api(`/api/archivos${qs.toString() ? `?${qs.toString()}` : ''}`).catch(() => []);
    const pdfs = archivos.filter(a => a.categoria === 'pdf');

    mountPageView(root, {
      title: 'Archivos y Herramientas PDF',
      subtitle: 'Repositorio central de archivos con visor integrado, división, fusión, anotación y formularios PDF.',
      actions: [
        { label: '+ Crear PDF / Formulario', primary: true, onClick: () => openCreatePdfModal({ onSaved: draw }) },
        { label: 'Convertir a PDF', onClick: () => openConvertToPdfModal({ onSaved: draw }) },
        { label: 'Fusionar PDFs', onClick: () => openMergePdfModal(pdfs, { onSaved: draw }) },
        { label: 'Expedientes', href: '/proyectos/expedientes' },
      ],
      tabs: [
        {
          id: 'archivos',
          label: 'Todos los Archivos',
          badge: archivos.length,
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Repositorio General</h2>
                <div class="actions">
                  <div class="pill-group">
                    <button type="button" class="pill ${viewMode === 'lista' ? 'active' : ''}" data-arch-viewmode="lista">Lista</button>
                    <button type="button" class="pill ${viewMode === 'mosaico' ? 'active' : ''}" data-arch-viewmode="mosaico">Mosaico</button>
                    <button type="button" class="pill ${viewMode === 'detalle' ? 'active' : ''}" data-arch-viewmode="detalle">Detalle</button>
                    <button type="button" class="pill ${filters.favorito ? 'active' : ''}" data-arch-solo-fav="1">★ Favoritos</button>
                  </div>
                  <label class="btn btn-primary">
                    + Subir Archivo
                    <input type="file" id="arch-global-upload" class="hidden" />
                  </label>
                </div>
              </div>
              <div id="arch-global-filters"></div>
              <div id="arch-global-table"></div>
            </div>
          `,
        },
      ],
      onAfterMount: () => {
        root.querySelector('#arch-global-upload')?.addEventListener('change', async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            const data_base64 = await readAsDataUrl(f);
            await api('/api/adjuntos/carpeta/1', {
              method: 'POST',
              body: JSON.stringify({ nombre: f.name, mime_type: f.type || 'application/octet-stream', data_base64 }),
            });
            toast('Archivo subido');
            await draw();
          } catch (err) { toast(err.message, true); }
        });

        renderFilterBar(root.querySelector('#arch-global-filters'), {
          fields: [
            {
              key: 'categoria',
              label: 'Tipo',
              type: 'select',
              value: filters.categoria,
              options: [
                { value: '', label: 'Todos' },
                { value: 'pdf', label: 'PDFs' },
                { value: 'imagen', label: 'Imágenes' },
                { value: 'otro', label: 'Otros' },
              ],
            },
            {
              key: 'entidad_tipo',
              label: 'Origen',
              type: 'select',
              value: filters.entidad_tipo,
              options: [
                { value: '', label: 'Todos' },
                ...ENTIDADES_ARCHIVO.map(e => ({ value: e.value, label: e.label })),
              ],
            },
            { key: 'q', label: 'Buscar', type: 'text', value: filters.q, placeholder: 'Nombre de archivo o autor...' },
          ],
          onChange: (vals) => {
            Object.assign(filters, vals);
            draw();
          },
        });

        const archHost = root.querySelector('#arch-global-table');
        if (viewMode === 'mosaico') {
          const visibles = archivos.slice(0, 120);
          archHost.innerHTML = archivos.length ? `
            ${archivos.length > visibles.length ? '<p class="muted text-sm mb-md">Mostrando los primeros 120 · usá los filtros o la vista Lista para el resto.</p>' : ''}
            <div class="arch-mosaic">
              ${visibles.map(a => {
                const ext = String((String(a.nombre_original || '').split('.').pop() || a.categoria || '')).toUpperCase().slice(0, 6);
                const thumb = (a.categoria === 'imagen' && a.existe !== false)
                  ? `<img src="/api/adjuntos/${a.id}/download" alt="" loading="lazy">`
                  : `<span class="badge ${a.existe === false ? 'badge-danger' : 'badge-info'}">${a.existe === false ? 'No encontrado' : esc(ext || '-')}</span>`;
                return `
                  <article class="arch-card">
                    <div class="arch-card-thumb">${thumb}</div>
                    <div class="arch-card-body">
                      ${a.existe === false
                        ? `${esc(a.nombre_original)}`
                        : `<a href="/api/adjuntos/${a.id}/download" target="_blank" rel="noopener" class="link-primary" data-arch-open>${esc(a.nombre_original)}</a>`}
                      <div class="muted text-sm">${entidadLink(a)}</div>
                      <div class="muted text-sm">${fmtTam(a.tamano)} · ${a.created_at ? fmtDateTimeAr(a.created_at) : '-'} · ${esc(a.autor_nombre || '-')}</div>
                      <div class="actions">
                        ${renderActionBtn({ icon: 'view', title: 'Ver / Editar PDF', attrs: { 'data-arch-view': a.id } })}
                        ${renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-arch-del': a.id } })}
                      </div>
                    </div>
                  </article>
                `;
              }).join('')}
            </div>
          ` : '<div class="card-body muted">No hay archivos cargados.</div>';
        } else if (viewMode === 'detalle') {
          if (!archivoSelId || !archivos.some(x => String(x.id) === String(archivoSelId))) {
            archivoSelId = archivos[0]?.id ? String(archivos[0].id) : '';
          }
          const sel = archivos.find(x => String(x.id) === String(archivoSelId)) || null;
          const visorDetalle = !sel ? '<p class="muted">Seleccioná un archivo de la lista.</p>'
            : sel.existe === false
              ? '<p class="muted">El archivo ya no está en el servidor.</p>'
              : sel.categoria === 'imagen'
                ? `<img src="/api/adjuntos/${sel.id}/download" alt="${esc(sel.nombre_original)}" class="arch-detalle-img" loading="lazy" decoding="async">`
                : sel.categoria === 'pdf'
                  ? `<iframe src="/api/adjuntos/${sel.id}/download" title="${esc(sel.nombre_original)}" class="arch-detalle-frame"></iframe>`
                  : '<p class="muted">Este formato no tiene vista previa. Descargalo para abrirlo.</p>';
          archHost.innerHTML = `
            <div class="arch-detalle-layout">
              <div class="arch-detalle-list">
                ${archivos.length ? archivos.map(a => `
                  <button type="button" class="arch-detalle-item ${String(a.id) === String(archivoSelId) ? 'active' : ''}" data-arch-sel="${a.id}">
                    <span>${esc(a.nombre_original)}</span>
                    <span class="muted text-sm">${esc(a.entidad_label || a.entidad_tipo || '')} · ${fmtTam(a.tamano)}</span>
                  </button>`).join('') : '<p class="muted">No hay archivos cargados.</p>'}
              </div>
              <div class="arch-detalle-panel">
                ${sel ? `
                  <h3>${esc(sel.nombre_original)}</h3>
                  <div class="arch-detalle-meta">
                    <div><span class="muted text-sm">Formato</span><div><span class="badge badge-info">${esc(String(sel.categoria || '').toUpperCase())}</span></div></div>
                    <div><span class="muted text-sm">Tamaño</span><div>${fmtTam(sel.tamano)}</div></div>
                    <div><span class="muted text-sm">Subido por</span><div>${esc(sel.autor_nombre || '-')}</div></div>
                    <div><span class="muted text-sm">Fecha</span><div>${sel.created_at ? fmtDateTimeAr(sel.created_at) : '-'}</div></div>
                    <div><span class="muted text-sm">Adjunto a</span><div>${entidadLink(sel)}</div></div>
                    <div><span class="muted text-sm">Estado</span><div>${sel.existe === false ? '<span class="badge badge-danger">No encontrado</span>' : '<span class="badge badge-ok">En el servidor</span>'}</div></div>
                  </div>
                  <div class="mt-md">${visorDetalle}</div>
                  <div class="actions mt-md">
                    ${sel.existe === false ? '' : `<a class="btn btn-sm" href="/api/adjuntos/${sel.id}/download" target="_blank" rel="noopener">Descargar</a>`}
                    ${renderActionBtn({ icon: 'view', title: 'Ver / Editar PDF', attrs: { 'data-arch-view': sel.id } })}
                    ${renderActionBtn({ icon: 'edit', title: 'Renombrar', attrs: { 'data-arch-rename': sel.id } })}
                    ${renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-arch-del': sel.id } })}
                  </div>
                ` : '<p class="muted">Seleccioná un archivo de la lista.</p>'}
              </div>
            </div>`;
        } else {
          renderDataTable(archHost, {
            tableKey: 'archivos_globales',
            emptyText: 'No hay archivos cargados.',
            rows: archivos,
            onRowClick: (a) => openFileViewerModal(a, { onSaved: draw }),
            columns: [
              {
                key: 'nombre_original',
                label: 'Archivo',
                render: (a) => (a.existe === false
                  ? `${esc(a.nombre_original)} <span class="badge badge-danger">No encontrado</span><div class="muted">El archivo ya no está en el servidor · ${fmtTam(a.tamano)}</div>`
                  : `<a href="/api/adjuntos/${a.id}/download" target="_blank" rel="noopener" class="link-primary" data-arch-open>${esc(a.nombre_original)}</a><div class="muted">${fmtTam(a.tamano)}${(a.etiquetas || []).length ? ` · ${(a.etiquetas || []).map((t) => `<span class="badge badge-info">${esc(t)}</span>`).join(' ')}` : ''}</div>`),
              },
              {
                key: 'entidad_nombre',
                label: 'Adjunto a',
                render: (a) => entidadLink(a),
              },
              { key: 'categoria', label: 'Formato', render: (a) => `<span class="badge badge-info">${esc(a.categoria.toUpperCase())}</span>` },
              { key: 'autor_nombre', label: 'Subido por', render: (a) => esc(a.autor_nombre || '-') },
              { key: 'created_at', label: 'Fecha', render: (a) => (a.created_at ? fmtDateTimeAr(a.created_at) : '-') },
              {
                key: 'acciones',
                label: '',
                align: 'right',
                render: (a) => `
                  <div class="actions">
                    ${renderActionBtn({ icon: 'view', title: 'Ver / Editar PDF', attrs: { 'data-arch-view': a.id } })}
                    <button type="button" class="btn btn-sm" data-arch-fav="${a.id}" title="${Number(a.favorito) === 1 ? 'Quitar de favoritos' : 'Marcar favorito'}">${Number(a.favorito) === 1 ? '★' : '☆'}</button>
                    ${renderActionBtn({ icon: 'link', title: 'Crear link compartido (7 días)', attrs: { 'data-arch-link': a.id } })}
                    ${renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-arch-del': a.id } })}
                  </div>
                `,
              },
            ],
          });
        }

        root.querySelectorAll('[data-arch-viewmode]').forEach(b => b.addEventListener('click', () => {
          setViewMode(b.dataset.archViewmode);
          draw();
        }));
        root.querySelectorAll('[data-arch-open]').forEach(b => b.addEventListener('click', (e) => e.stopPropagation()));
        root.querySelectorAll('[data-arch-sel]').forEach(b => b.addEventListener('click', () => {
          archivoSelId = String(b.dataset.archSel);
          const url = new URL(window.location.href);
          url.searchParams.set('view', 'detalle');
          url.searchParams.set('archivo', archivoSelId);
          window.history.replaceState({}, '', url);
          draw();
        }));
        root.querySelectorAll('[data-arch-rename]').forEach(b => b.addEventListener('click', async (e) => {
          e.stopPropagation();
          const arch = archivos.find(x => String(x.id) === b.dataset.archRename);
          if (!arch) return;
          const nuevo = await showPromptModal('Nuevo nombre del archivo:', arch.nombre_original);
          if (!nuevo || !String(nuevo).trim()) return;
          try {
            await api(`/api/adjuntos/${arch.id}`, { method: 'PUT', body: JSON.stringify({ nombre: String(nuevo).trim() }) });
            toast('Archivo renombrado');
            await draw();
          } catch (err) { toast(err.message, true); }
        }));

        root.querySelectorAll('[data-arch-view]').forEach(b => b.addEventListener('click', (e) => {
          e.stopPropagation();
          const a = archivos.find(x => String(x.id) === b.dataset.archView);
          if (a) openFileViewerModal(a, { onSaved: draw });
        }));
        root.querySelectorAll('[data-arch-del]').forEach(b => b.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!(await showConfirmModal('¿Eliminar este archivo?'))) return;
          await api(`/api/adjuntos/${b.dataset.archDel}`, { method: 'DELETE' });
          toast('Archivo eliminado');
          await draw();
        }));
        root.querySelectorAll('[data-arch-fav]').forEach(b => b.addEventListener('click', async (e) => {
          e.stopPropagation();
          const a = archivos.find(x => String(x.id) === b.dataset.archFav);
          try {
            await api(`/api/adjuntos/${b.dataset.archFav}/metadatos`, { method: 'PUT', body: { favorito: Number(a?.favorito) === 1 ? 0 : 1 } });
            await draw();
          } catch (err) { toast(err.message, true); }
        }));
        root.querySelectorAll('[data-arch-link]').forEach(b => b.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            const link = await api(`/api/adjuntos/${b.dataset.archLink}/link`, { method: 'POST', body: { dias_validez: 7 } });
            const urlCompleta = `${window.location.origin}${link.url}${window.location.search ? '' : ''}`;
            await navigator.clipboard?.writeText(urlCompleta).catch(() => null);
            toast(`Link creado (vence ${link.expira_at?.slice(0, 10)}). Copiado al portapapeles: ${urlCompleta}`);
          } catch (err) { toast(err.message, true); }
        }));
        root.querySelectorAll('[data-arch-solo-fav]').forEach(b => b.addEventListener('click', async () => {
          filters.favorito = filters.favorito ? '' : '1';
          await draw();
        }));
      },
    });
  };

  await draw();
}
