import { api, toast } from '../../../lib/api.js';
import { ESTADOS_CARPETA } from '../../../lib/ssotConstants.js';
import { esc, renderActionBtn } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { renderMetaPanel } from '../../../lib/metaPanel.js';
import {
  mountPageView,
  renderDataTable,
  createModal,
  showConfirmModal,
} from '../../../lib/engine/index.js';

function buildCarpetaTree(rows) {
  const byParent = new Map();
  const ids = new Set(rows.map(r => r.id));
  for (const r of rows) {
    const pid = r.parent_id && ids.has(r.parent_id) ? r.parent_id : 0;
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(r);
  }
  const out = [];
  const walk = (pid, depth) => {
    for (const r of byParent.get(pid) || []) {
      out.push({ ...r, _depth: depth });
      walk(r.id, depth + 1);
    }
  };
  walk(0, 0);
  return out;
}

export async function renderExpedientesView() {
  const root = document.getElementById('app-view');
  const [proyectos, contactos, responsables] = await Promise.all([
    api('/api/proyectos').catch(() => []),
    api('/api/contactos?limit=200').catch(() => []),
    api('/api/tareas/responsables').catch(() => []),
  ]);

  const draw = async () => {
    const carpetas = await api('/api/carpetas').catch(() => []);
    const treeRows = buildCarpetaTree(carpetas);

    const openCarpetaModal = (item = null) => {
      const isEdit = Boolean(item?.id);
      const otras = carpetas.filter(c => !isEdit || c.id !== item.id);
      createModal({
        title: isEdit ? `Editar · ${item.nombre}` : 'Nueva Carpeta / Expediente',
        size: 'lg',
        bodyHtml: `
          <form id="form-carpeta-modal" class="form-grid">
            <label class="full">
              <span>Nombre *</span>
              <input type="text" name="nombre" required value="${esc(item?.nombre || '')}" placeholder="Ej: Expediente Cliente Sur 2026" />
            </label>
            <label>
              <span>Tipo</span>
              <select name="tipo">
                <option value="expediente" ${(item?.tipo || 'expediente') === 'expediente' ? 'selected' : ''}>Expediente</option>
                <option value="carpeta" ${item?.tipo === 'carpeta' ? 'selected' : ''}>Carpeta</option>
              </select>
            </label>
            <label>
              <span>Estado</span>
              <select name="estado">
                ${Object.values(ESTADOS_CARPETA).map(e => `<option value="${e}" ${(item?.estado || ESTADOS_CARPETA.ABIERTO) === e ? 'selected' : ''}>${e}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Ubicación / Carpeta principal</span>
              <select name="parent_id">
                <option value="">-- Nivel raíz --</option>
                ${otras.map(c => `<option value="${c.id}" ${String(item?.parent_id || '') === String(c.id) ? 'selected' : ''}>${esc(c.codigo ? `${c.codigo} · ` : '')}${esc(c.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Código</span>
              <input type="text" name="codigo" value="${esc(item?.codigo || '')}" placeholder="Automático para expedientes" />
            </label>
            <label>
              <span>Proyecto vinculado</span>
              <select name="proyecto_id">
                <option value="">-- Ninguno --</option>
                ${proyectos.map(p => `<option value="${p.id}" ${String(item?.proyecto_id || '') === String(p.id) ? 'selected' : ''}>${esc(p.codigo)} · ${esc(p.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Cliente / Contacto</span>
              <select name="contacto_id">
                <option value="">-- Ninguno --</option>
                ${(Array.isArray(contactos) ? contactos : []).map(c => `<option value="${c.id}" ${String(item?.contacto_id || '') === String(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
              </select>
            </label>
            <label class="full">
              <span>Responsable</span>
              <select name="responsable_id">
                <option value="">-- Sin asignar --</option>
                ${responsables.map(u => `<option value="${u.id}" ${String(item?.responsable_id || '') === String(u.id) ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
              </select>
            </label>
          </form>
        `,
        footerHtml: `
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-carpeta-modal" class="btn btn-primary">${isEdit ? 'Guardar' : 'Crear'}</button>
          </div>
        `,
        onMount: (el, cleanup) => {
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('input[name="nombre"]')?.focus();
          el.querySelector('#form-carpeta-modal')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = {
              nombre: fd.get('nombre'),
              tipo: fd.get('tipo'),
              estado: fd.get('estado'),
              parent_id: fd.get('parent_id') ? Number(fd.get('parent_id')) : null,
              codigo: fd.get('codigo') || '',
              proyecto_id: fd.get('proyecto_id') ? Number(fd.get('proyecto_id')) : null,
              contacto_id: fd.get('contacto_id') ? Number(fd.get('contacto_id')) : null,
              responsable_id: fd.get('responsable_id') ? Number(fd.get('responsable_id')) : null,
            };
            try {
              if (isEdit) await api(`/api/carpetas/${item.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              else await api('/api/carpetas', { method: 'POST', body: JSON.stringify(payload) });
              toast(isEdit ? 'Carpeta actualizada' : 'Carpeta creada');
              cleanup();
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        },
      });
    };

    const openContenidoModal = async (item) => {
      const data = await api(`/api/carpetas/${item.id}/contenido`).catch(() => null);
      if (!data) return;
      createModal({
        title: `${item.codigo ? `${item.codigo} · ` : ''}${item.nombre}`,
        size: 'xl',
        bodyHtml: `
          <div class="ve-detail-grid has-sidebar">
            <div class="ve-detail-main">
              <div class="kv-grid">
                <div><span class="muted">Subcarpetas</span><strong>${data.subcarpetas.length}</strong></div>
                <div><span class="muted">Contratos</span><strong>${data.contratos.length}</strong></div>
                <div><span class="muted">Documentos</span><strong>${data.documentos.length}</strong></div>
                <div><span class="muted">Hojas</span><strong>${data.hojas.length}</strong></div>
                <div><span class="muted">Archivos</span><strong>${data.adjuntos.length}</strong></div>
                <div><span class="muted">Tareas</span><strong>${data.tareas.length}</strong></div>
              </div>
              ${data.contratos.length ? `<div class="card"><div class="card-header"><strong>Contratos</strong></div><ul>${data.contratos.map(c => `<li>${esc(c.numero)} · ${esc(c.titulo)} (${esc(c.estado)})</li>`).join('')}</ul></div>` : ''}
              ${data.documentos.length ? `<div class="card"><div class="card-header"><strong>Documentos del Proyecto</strong></div><ul>${data.documentos.map(d => `<li>${esc(d.titulo)} (${esc(d.estado)})</li>`).join('')}</ul></div>` : ''}
            </div>
            <aside class="ve-detail-sidebar" id="exp-meta-panel"></aside>
          </div>
        `,
        footerHtml: '<div class="actions"><button type="button" class="btn" data-ve-cancel>Cerrar</button></div>',
        onMount: (el, cleanup) => {
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          renderMetaPanel(el.querySelector('#exp-meta-panel'), {
            entidadTipo: 'carpeta',
            entidadId: item.id,
            titulo: item.nombre,
            record: item,
            compacto: true,
          });
        },
      });
    };

    mountPageView(root, {
      title: 'Expedientes y Carpetas',
      subtitle: 'Organizá contratos, documentos, hojas de cálculo y archivos en carpetas jerárquicas.',
      actions: [
        { label: 'Contratos', href: '/proyectos/contratos' },
        { label: '+ Nuevo Expediente / Carpeta', primary: true, href: '/proyectos/expedientes/nuevo' },
      ],
      tabs: [
        {
          id: 'arbol',
          label: 'Carpetas y Expedientes',
          badge: carpetas.length,
          html: '<div class="card"><div id="exp-table-host"></div></div>',
        },
      ],
      onAfterMount: () => {
        renderDataTable(root.querySelector('#exp-table-host'), {
          tableKey: 'proyecto_carpetas',
          emptyText: 'No hay carpetas ni expedientes creados.',
          rows: treeRows,
          onRowClick: (c) => navigate(`/proyectos/expedientes/${c.id}`),
          columns: [
            {
              key: 'nombre',
              label: 'Nombre',
              render: (c) => {
                const indent = c._depth ? `${'└─ '.repeat(Math.min(c._depth, 4))}` : '';
                return `<a href="/proyectos/expedientes/${c.id}" data-link class="link-primary"><strong>${esc(indent)}${esc(c.nombre)}</strong></a>${c.codigo ? ` <span class="muted">(${esc(c.codigo)})</span>` : ''}`;
              },
            },
            { key: 'tipo', label: 'Tipo', render: (c) => (c.tipo === 'expediente' ? '<span class="badge badge-info">Expediente</span>' : '<span class="badge badge-muted">Carpeta</span>') },
            { key: 'estado', label: 'Estado', render: (c) => `<span class="badge badge-muted">${esc(c.estado)}</span>` },
            { key: 'contacto_nombre', label: 'Cliente / Contacto', render: (c) => esc(c.contacto_nombre || '-') },
            { key: 'proyecto_nombre', label: 'Proyecto', render: (c) => esc(c.proyecto_nombre || '-') },
            {
              key: 'acciones',
              label: '',
              align: 'right',
              render: (c) => `
                <div class="actions">
                  ${renderActionBtn({ icon: 'view', title: 'Ver contenido', attrs: { 'data-carp-view': c.id } })}
                  ${renderActionBtn({ icon: 'edit', title: 'Editar', attrs: { 'data-carp-edit': c.id } })}
                  ${renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-carp-del': c.id } })}
                </div>
              `,
            },
          ],
        });

        root.querySelectorAll('[data-carp-view]').forEach(b => b.addEventListener('click', (e) => {
          e.stopPropagation();
          navigate(`/proyectos/expedientes/${b.dataset.carpView}`);
        }));
        root.querySelectorAll('[data-carp-edit]').forEach(b => b.addEventListener('click', (e) => {
          e.stopPropagation();
          navigate(`/proyectos/expedientes/${b.dataset.carpEdit}`);
        }));
        root.querySelectorAll('[data-carp-del]').forEach(b => b.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!(await showConfirmModal('¿Eliminar esta carpeta/expediente?'))) return;
          await api(`/api/carpetas/${b.dataset.carpDel}`, { method: 'DELETE' });
          toast('Eliminado');
          await draw();
        }));
      },
    });
  };

  await draw();
}
