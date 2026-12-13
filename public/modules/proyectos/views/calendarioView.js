import { api } from '../../../lib/api.js';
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

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filters.proyecto_id) qs.set('proyecto_id', filters.proyecto_id);
    const miId = window.__currentUser?.id || '';
    if (filters.mias === '1' && miId) qs.set('responsable_id', String(miId));
    else if (filters.responsable_id) qs.set('responsable_id', filters.responsable_id);
    const items = await api(`/api/proyectos/calendario${qs.toString() ? `?${qs.toString()}` : ''}`).catch(() => []);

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

        renderCalendarView(root.querySelector('#cal-global-host'), {
          events: items,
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
