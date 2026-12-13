import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderFilterBar, renderDataTable, showConfirmModal } from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';

export async function renderHojasView() {
  const root = document.getElementById('app-view');
  const proyectos = await api('/api/proyectos').catch(() => []);
  const filters = { proyecto_id: '' };

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filters.proyecto_id) qs.set('proyecto_id', filters.proyecto_id);
    const hojas = await api(`/api/proyecto-hojas${qs.toString() ? `?${qs.toString()}` : ''}`).catch(() => []);

    mountPageView(root, {
      title: 'Tablas y Hojas de Cálculo',
      subtitle: 'Hojas tipadas con evaluación segura de fórmulas (=SUMA, =PROMEDIO, =SI) y exportación CSV.',
      actions: [
        { label: 'Proyectos', href: '/proyectos' },
        {
          label: 'Importar Excel',
          onClick: () => {
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = '.xlsx';
            inp.onchange = async () => {
              const file = inp.files?.[0];
              if (!file) return;
              try {
                const data_base64 = await new Promise((resolve, reject) => {
                  const r = new FileReader();
                  r.onload = () => resolve(String(r.result || ''));
                  r.onerror = () => reject(new Error('No se pudo leer el archivo'));
                  r.readAsDataURL(file);
                });
                const res = await api('/api/proyecto-hojas/importar-xlsx', {
                  method: 'POST',
                  body: JSON.stringify({
                    proyecto_id: filters.proyecto_id && filters.proyecto_id !== 'general' ? Number(filters.proyecto_id) : null,
                    data_base64,
                  }),
                });
                toast(`${res.created?.length || 0} hoja(s) importada(s) desde ${file.name}`);
                await draw();
              } catch (err) {
                toast(err.message, true);
              }
            };
            inp.click();
          },
        },
        {
          label: '+ Nueva Hoja',
          primary: true,
          href: '/proyectos/hojas/nuevo',
        },
      ],
      tabs: [
        {
          id: 'hojas',
          label: 'Hojas',
          badge: hojas.length,
          html: `
            <div class="card">
              <div id="hojas-filters"></div>
              <div id="hojas-table-host"></div>
            </div>
          `,
        },
      ],
      onAfterMount: () => {
        renderFilterBar(root.querySelector('#hojas-filters'), {
          fields: [
            {
              key: 'proyecto_id',
              label: 'Proyecto',
              type: 'select',
              value: filters.proyecto_id,
              options: [
                { value: '', label: 'Todos' },
                { value: 'general', label: 'Generales (sin proyecto)' },
                ...proyectos.map(p => ({ value: String(p.id), label: `${p.codigo} · ${p.nombre}` })),
              ],
            },
          ],
          onChange: (vals) => {
            Object.assign(filters, vals);
            draw();
          },
        });

        renderDataTable(root.querySelector('#hojas-table-host'), {
          tableKey: 'proyecto_hojas',
          emptyText: 'No hay hojas de cálculo creadas todavía.',
          rows: hojas,
          onRowClick: (h) => navigate(`/proyectos/hojas/${h.id}`),
          columns: [
            {
              key: 'nombre',
              label: 'Hoja',
              render: (h) => `<a href="/proyectos/hojas/${h.id}" data-link class="link-primary">${esc(h.nombre)}</a>${h.proyecto_nombre ? `<div class="muted">${esc(h.proyecto_codigo)} · ${esc(h.proyecto_nombre)}</div>` : ''}`,
            },
            { key: 'columnas', label: 'Columnas', align: 'right', render: (h) => String(h.columnas?.length || 0) },
            { key: 'filas', label: 'Filas', align: 'right', render: (h) => String(h.filas?.length || 0) },
            { key: 'updated_at', label: 'Actualizada', render: (h) => (h.updated_at ? fmtDate(h.updated_at) : '-') },
            {
              key: 'acciones',
              label: '',
              align: 'right',
              render: (h) => `
                <div class="actions">
                  ${renderActionBtn({ icon: 'edit', title: 'Abrir hoja', attrs: { 'data-hoja-edit': h.id } })}
                  ${renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-hoja-del': h.id } })}
                </div>
              `,
            },
          ],
        });

        root.querySelectorAll('[data-hoja-edit]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            navigate(`/proyectos/hojas/${btn.dataset.hojaEdit}`);
          });
        });

        root.querySelectorAll('[data-hoja-del]').forEach((btn) => {
          btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!(await showConfirmModal('¿Eliminar esta hoja de cálculo?'))) return;
            await api(`/api/proyecto-hojas/${btn.dataset.hojaDel}`, { method: 'DELETE' });
            toast('Hoja eliminada');
            await draw();
          });
        });
      },
    });
  };

  await draw();
}
