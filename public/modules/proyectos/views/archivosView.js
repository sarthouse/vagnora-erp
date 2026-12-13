import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTimeAr, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderFilterBar, renderDataTable, showConfirmModal } from '../../../lib/engine/index.js';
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
  if (urlMode === 'mosaico' || urlMode === 'lista') return urlMode;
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
  const filters = { categoria: '', entidad_tipo: '', q: '' };
  let viewMode = modoInicial();
  const setViewMode = (mode) => {
    viewMode = mode;
    try { localStorage.setItem('archivos_view_mode', mode); } catch { /* sin persistencia */ }
    const url = new URL(window.location.href);
    if (mode === 'mosaico') url.searchParams.set('view', 'mosaico');
    else url.searchParams.delete('view');
    window.history.replaceState({}, '', url);
  };

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filters.categoria) qs.set('categoria', filters.categoria);
    if (filters.entidad_tipo) qs.set('entidad_tipo', filters.entidad_tipo);
    if (filters.q) qs.set('q', filters.q);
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
                  <button type="button" class="btn ${viewMode === 'lista' ? 'btn-primary' : ''}" data-arch-viewmode="lista">Lista</button>
                  <button type="button" class="btn ${viewMode === 'mosaico' ? 'btn-primary' : ''}" data-arch-viewmode="mosaico">Mosaico</button>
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
                  : `<a href="/api/adjuntos/${a.id}/download" target="_blank" rel="noopener" class="link-primary" data-arch-open>${esc(a.nombre_original)}</a><div class="muted">${fmtTam(a.tamano)}</div>`),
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
      },
    });
  };

  await draw();
}
