import { api, toast } from '../../../lib/api.js';
import { ESTADOS_DOCUMENTO_PROYECTO, TIPOS_DOCUMENTO_PROYECTO } from '../../../lib/ssotConstants.js';
import { esc, fmtDate, renderActionBtn } from '../../../lib/format.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import {
  mountPageView,
  renderFilterBar,
  renderDataTable,
  showConfirmModal,
} from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';

const TIPO_LABEL = {
  [TIPOS_DOCUMENTO_PROYECTO.ARTICULO]: 'Artículo',
  [TIPOS_DOCUMENTO_PROYECTO.INFORME]: 'Informe',
  [TIPOS_DOCUMENTO_PROYECTO.MINUTA]: 'Minuta',
  [TIPOS_DOCUMENTO_PROYECTO.GUIA]: 'Guía',
};

/** Ordena documentos en árbol pre-order (padre → hijos) calculando nivel de indentación. */
function buildTreeRows(docs) {
  const byParent = new Map();
  const ids = new Set(docs.map(d => d.id));
  for (const d of docs) {
    const pid = d.parent_id && ids.has(d.parent_id) ? d.parent_id : 0;
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(d);
  }
  const out = [];
  const walk = (pid, depth) => {
    for (const d of byParent.get(pid) || []) {
      out.push({ ...d, _depth: depth });
      walk(d.id, depth + 1);
    }
  };
  walk(0, 0);
  return out;
}

export async function renderDocumentosView() {
  const root = document.getElementById('app-view');
  const proyectos = await api('/api/proyectos').catch(() => []);
  const filters = { proyecto_id: '', tipo: '', estado: '', q: '' };

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filters.proyecto_id) qs.set('proyecto_id', filters.proyecto_id);
    if (filters.tipo) qs.set('tipo', filters.tipo);
    if (filters.estado) qs.set('estado', filters.estado);
    if (filters.q) qs.set('q', filters.q);
    const docs = await api(`/api/proyecto-documentos${qs.toString() ? `?${qs.toString()}` : ''}`).catch(() => []);
    const treeRows = buildTreeRows(docs);

    mountPageView(root, {
      title: 'Base de Conocimiento e Informes',
      subtitle: 'Artículos organizados por tema, minutas, guías e informes listos para imprimir.',
      actions: [
        { label: 'Proyectos', href: '/proyectos' },
        {
          label: '+ Nuevo Documento',
          primary: true,
          href: '/proyectos/documentos/nuevo',
        },
      ],
      tabs: [
        {
          id: 'wiki',
          label: 'Base de Conocimiento',
          badge: docs.length,
          html: `
            <div class="card">
              <div id="doc-filters"></div>
              <div id="doc-table-host"></div>
            </div>
          `,
        },
      ],
      onAfterMount: () => {
        renderFilterBar(root.querySelector('#doc-filters'), {
          fields: [
            {
              key: 'proyecto_id',
              label: 'Proyecto',
              type: 'select',
              value: filters.proyecto_id,
              options: [
                { value: '', label: 'Todos' },
                { value: 'general', label: 'Base de Conocimiento general' },
                ...proyectos.map(p => ({ value: String(p.id), label: `${p.codigo} · ${p.nombre}` })),
              ],
            },
            {
              key: 'tipo',
              label: 'Tipo',
              type: 'select',
              value: filters.tipo,
              options: [{ value: '', label: 'Todos' }, ...Object.entries(TIPO_LABEL).map(([value, label]) => ({ value, label }))],
            },
            {
              key: 'estado',
              label: 'Estado',
              type: 'select',
              value: filters.estado,
              options: [
                { value: '', label: 'Todos' },
                { value: ESTADOS_DOCUMENTO_PROYECTO.BORRADOR, label: 'Borrador' },
                { value: ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO, label: 'Publicado' },
              ],
            },
            { key: 'q', label: 'Buscar', type: 'text', value: filters.q, placeholder: 'Título, proyecto o autor...' },
          ],
          onChange: (vals) => {
            Object.assign(filters, vals);
            draw();
          },
        });

        renderDataTable(root.querySelector('#doc-table-host'), {
          tableKey: 'proyecto_documentos',
          emptyText: 'No hay documentos creados todavía.',
          rows: treeRows,
          onRowClick: (d) => navigate(`/proyectos/documentos/${d.id}`),
          columns: [
            {
              key: 'titulo',
              label: 'Título',
              render: (d) => {
                const indent = d._depth ? `${'└─ '.repeat(Math.min(d._depth, 4))}` : '';
                return `<a href="/proyectos/documentos/${d.id}" data-link class="link-primary"><strong>${esc(indent)}${esc(d.titulo)}</strong></a>${d.proyecto_nombre ? `<div class="muted">${esc(d.proyecto_codigo)} · ${esc(d.proyecto_nombre)}</div>` : ''}`;
              },
            },
            { key: 'tipo', label: 'Tipo', render: (d) => `<span class="badge badge-info">${esc(TIPO_LABEL[d.tipo] || d.tipo)}</span>` },
            {
              key: 'estado',
              label: 'Estado',
              render: (d) => `<span class="badge ${d.estado === ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO ? 'badge-ok' : 'badge-muted'}">${esc(d.estado)}</span>`,
            },
            { key: 'autor_nombre', label: 'Autor', render: (d) => esc(d.autor_nombre || '-') },
            { key: 'updated_at', label: 'Actualizado', render: (d) => (d.updated_at ? fmtDate(d.updated_at) : '-') },
            {
              key: 'acciones',
              label: '',
              align: 'right',
              render: (d) => `
                <div class="actions">
                  ${renderActionBtn({ icon: 'edit', title: 'Editar', attrs: { 'data-doc-edit': d.id } })}
                  ${renderActionBtn({ icon: 'pdf', title: 'Exportar PDF', attrs: { 'data-doc-pdf': d.id } })}
                  ${d.estado !== ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO ? renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-doc-del': d.id } }) : ''}
                </div>
              `,
            },
          ],
        });

        root.querySelectorAll('[data-doc-edit]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            navigate(`/proyectos/documentos/${btn.dataset.docEdit}`);
          });
        });
        root.querySelectorAll('[data-doc-pdf]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openPdfFromGetEndpoint(`/api/print/documento/${btn.dataset.docPdf}/pdf`);
          });
        });
        root.querySelectorAll('[data-doc-del]').forEach((btn) => {
          btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!(await showConfirmModal('¿Eliminar este documento?'))) return;
            try {
              await api(`/api/proyecto-documentos/${btn.dataset.docDel}`, { method: 'DELETE' });
              toast('Documento eliminado');
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        });
      },
    });
  };

  await draw();
}
