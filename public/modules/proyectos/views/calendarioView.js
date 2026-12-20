import { api } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { mountPageView, renderFilterBar, renderCalendarView } from '../../../lib/engine/index.js';
import { openEventoModal } from '../components/eventoModal.js';

export async function renderCalendarioView() {
  const root = document.getElementById('app-view');
  const [proyectos, responsables] = await Promise.all([
    api('/api/proyectos').catch(() => []),
    api('/api/tareas/responsables').catch(() => []),
  ]);
  const filters = { proyecto_id: '', responsable_id: '', mias: '' };
  const ORIGENES_CAL = [
    { id: 'evento', label: 'Eventos' },
    { id: 'hito', label: 'Hitos' },
    { id: 'tarea', label: 'Tareas' },
    { id: 'suscripcion', label: 'Suscripciones' },
    { id: 'requerimiento', label: 'Requerimientos' },
    { id: 'afip', label: 'Vencimientos AFIP' },
    { id: 'factura_vencimiento', label: 'Vencimientos de facturas' },
  ];
  const origenesActivos = new Set(ORIGENES_CAL.map((o) => o.id));
  let todosItems = [];

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filters.proyecto_id) qs.set('proyecto_id', filters.proyecto_id);
    const miId = window.__currentUser?.id || '';
    if (filters.mias === '1' && miId) qs.set('responsable_id', String(miId));
    else if (filters.responsable_id) qs.set('responsable_id', filters.responsable_id);
    const items = await api(`/api/proyectos/calendario${qs.toString() ? `?${qs.toString()}` : ''}`).catch(() => []);
    todosItems = Array.isArray(items) ? items : [];

    mountPageView(root, {
      title: 'Calendario de Proyectos',
      subtitle: 'Vista unificada de reuniones, entregas, hitos y vencimientos de tareas.',
      actions: [
        { label: 'Proyectos', href: '/proyectos' },
        {
          label: '+ Nuevo Evento',
          primary: true,
          onClick: () => openEventoModal({ proyectos, responsables, onSaved: draw }),
        },
      ],
      tabs: [
        {
          id: 'cal',
          label: 'Calendario',
          html: `
            <div class="card">
              <div id="cal-global-filters"></div>
              <div id="cal-origenes" class="mb-sm"></div>
              <div id="cal-global-host"></div>
            </div>
          `,
        },
      ],
      onAfterMount: () => {
        renderFilterBar(root.querySelector('#cal-global-filters'), {
          filters: [
            {
              name: 'proyecto_id',
              value: filters.proyecto_id,
              options: [{ value: '', label: 'Proyecto: Todos' }, ...proyectos.map(p => ({ value: String(p.id), label: `${p.codigo} · ${p.nombre}` }))],
            },
            {
              name: 'responsable_id',
              value: filters.responsable_id,
              options: [{ value: '', label: 'Responsable: Todos' }, ...responsables.map(u => ({ value: String(u.id), label: u.nombre }))],
            },
            {
              name: 'mias',
              value: filters.mias,
              options: [{ value: '', label: 'Alcance: Todos' }, { value: '1', label: 'Solo mías' }],
            },
          ],
          onChange: (vals) => {
            Object.assign(filters, vals);
            draw();
          },
        });

        const chipsHost = root.querySelector('#cal-origenes');
        if (chipsHost) {
          chipsHost.innerHTML = ORIGENES_CAL.map((o) => {
            const activo = origenesActivos.has(o.id);
            return `<button type="button" class="btn btn-sm ${activo ? 'btn-primary' : 'btn-secondary'}" data-cal-origen="${o.id}" aria-pressed="${activo}">${esc(o.label)}</button>`;
          }).join(' ');
          chipsHost.querySelectorAll('[data-cal-origen]').forEach((btn) => btn.addEventListener('click', () => {
            const origen = btn.dataset.calOrigen;
            if (origenesActivos.has(origen)) origenesActivos.delete(origen);
            else origenesActivos.add(origen);
            draw();
          }));
        }
        renderCalendarView(root.querySelector('#cal-global-host'), {
          events: todosItems.filter((ev) => origenesActivos.has(ev.origen || 'evento')),
          onDateClick: (iso) => openEventoModal({ defaultDate: iso, proyectos, responsables, onSaved: draw }),
          onEventClick: (ev) => {
            if (ev.origen === 'evento') {
              openEventoModal({ evento: ev, proyectos, responsables, onSaved: draw });
            } else if (ev.proyecto_id) {
              navigate(`/proyectos/${ev.proyecto_id}`);
            } else {
              navigate('/tareas');
            }
          },
        });
      },
    });
  };

  await draw();
}
