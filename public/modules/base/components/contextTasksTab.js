import { api, toast } from '../../../lib/api.js';
import { ESTADOS_TAREA } from '../../../lib/ssotConstants.js';
import { esc, fmtDate } from '../../../lib/format.js';
import { renderDataTable } from '../../../lib/engine/tableEngine.js';
import { showFormModal } from '../../../lib/engine/modalEngine.js';

export async function renderContextTasksPanel(host, { entidadTipo, entidadId, titulo = '' } = {}) {
  if (!host || !entidadTipo || !entidadId) return;

  const draw = async () => {
    const qs = new URLSearchParams({
      referencia_tipo: String(entidadTipo),
      referencia_id: String(entidadId),
    });
    const tareas = await api(`/api/tareas?${qs.toString()}`).catch(() => []);

    host.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Tareas Vinculadas</h2>
            <span class="muted text-sm">${esc(titulo || `${entidadTipo} #${entidadId}`)}</span>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btn-ctx-new-task">+ Nueva Tarea</button>
        </div>
        <div id="ctx-tasks-table"></div>
      </div>
    `;

    host.querySelector('#btn-ctx-new-task')?.addEventListener('click', async () => {
      const vals = await showFormModal({
        title: 'Nueva Tarea Contextual',
        submitLabel: 'Crear Tarea',
        fields: [
          { name: 'titulo', label: 'Título *', required: true, placeholder: 'Ej. Llamar al cliente / Revisar entrega' },
          { name: 'prioridad', label: 'Prioridad', type: 'select', value: 'Media', options: ['Baja', 'Media', 'Alta', 'Urgente'].map((p) => ({ value: p, label: p })) },
          { name: 'fecha_vencimiento', label: 'Vencimiento', type: 'date' },
          { name: 'descripcion', label: 'Descripción', type: 'textarea', rows: 3, full: true },
        ],
      });
      if (!vals) return;
      try {
        await api('/api/tareas', {
          method: 'POST',
          body: JSON.stringify({
            ...vals,
            referencia_tipo: String(entidadTipo),
            referencia_id: Number(entidadId),
          }),
        });
        toast('Tarea creada');
        await draw();
      } catch (err) {
        toast(err.message, true);
      }
    });

    renderDataTable(host.querySelector('#ctx-tasks-table'), {
      rows: tareas || [],
      emptyText: 'Sin tareas vinculadas a este registro.',
      columns: [
        { key: 'titulo', label: 'Tarea', render: (r) => `${esc(r.titulo)}` },
        { key: 'responsable_nombre', label: 'Responsable' },
        { key: 'prioridad', label: 'Prioridad' },
        { key: 'fecha_vencimiento', label: 'Vence', render: (r) => r.fecha_vencimiento ? fmtDate(r.fecha_vencimiento) : '<span class="muted">-</span>' },
        {
          key: 'estado',
          label: 'Estado',
          render: (r) => `<span class="badge ${r.estado === ESTADOS_TAREA.COMPLETADA ? 'badge-ok' : 'badge-parcial'}">${esc(r.estado)}</span>`,
        },
      ],
      actions: [
        {
          label: 'Completar',
          className: 'btn btn-sm',
          show: (r) => r.estado !== ESTADOS_TAREA.COMPLETADA && r.estado !== ESTADOS_TAREA.CANCELADA,
          onClick: async (r) => {
            try {
              await api(`/api/tareas/${r.id}`, {
                method: 'PUT',
                body: JSON.stringify({ estado: ESTADOS_TAREA.COMPLETADA }),
              });
              toast('Tarea completada');
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
      ],
    });
  };

  await draw();
}
