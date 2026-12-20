import { api } from '../../../lib/api.js';
import { esc, renderActionBtn } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { api as apiCall, toast } from '../../../lib/api.js';
import { mountPageView, renderFilterBar, renderCalendarView, createModal, showPromptModal, showConfirmModal } from '../../../lib/engine/index.js';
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
    { id: 'caso', label: 'Casos / RMA' },
    { id: 'rrhh_vencimiento', label: 'Legales RRHH' },
    { id: 'flota', label: 'Flotas' },
    { id: 'crm', label: 'CRM' },
    { id: 'legal', label: 'Legal' },
  ];
  const origenesActivos = new Set(ORIGENES_CAL.map((o) => o.id));
  let todosItems = [];

  const abrirGestorFeeds = async () => {
    const feeds = await apiCall('/api/config/calendario-feeds').catch((err) => { toast(err.message, true); return null; });
    if (!feeds) return;
    const urlAbsoluta = (ruta) => `${window.location.origin}${ruta}`;
    createModal({
      title: 'Sincronizar calendario (.ics)',
      size: 'md',
      bodyHtml: `
        <p class="muted">Suscribí esta agenda en Google Calendar, Outlook o Apple Calendar con la URL del feed. El enlace lleva un token propio: si se filtra, rotalo o revocalo.</p>
        <div class="mb-md"><button type="button" class="btn btn-primary btn-sm" id="feed-crear">+ Nuevo enlace de sincronización</button></div>
        <div id="feed-url-uno" class="mb-md"></div>
        <div id="feed-lista">
          ${(feeds || []).length ? (feeds || []).map((f) => `
            <div class="card mb-sm">
              <div class="card-header">
                <div><strong>${esc(f.nombre || 'Feed')}</strong> <span class="muted text-sm">Creado: ${esc(f.creado_en || '-')}</span></div>
                <div class="actions">
                  ${renderActionBtn({ icon: 'history', title: 'Rotar enlace', className: 'btn-sm', attrs: { 'data-feed-rotar': f.id } })}
                  ${renderActionBtn({ icon: 'cancel', title: 'Revocar', className: 'btn-sm', attrs: { 'data-feed-revocar': f.id } })}
                </div>
              </div>
              <p class="muted text-sm">Estado: ${Number(f.activo) === 1 ? 'Activo' : 'Revocado'} · Último uso: ${esc(f.ultimo_uso_en || 'Sin uso todavía')}</p>
            </div>`).join('') : '<p class="muted">Todavía no hay enlaces de sincronización.</p>'}
        </div>
      `,
      onMount: (el) => {
        const mostrarUrl = (url) => {
          const host = el.querySelector('#enlace-uno');
          if (!host) return;
          host.innerHTML = `<label class="ve-doc-field-label">URL de suscripción (se muestra una sola vez)</label><input type="text" readonly class="input" id="feed-url-input" value="${esc(url)}"><button type="button" class="btn btn-secondary btn-sm mt-sm" id="feed-copiar-url">Copiar URL</button>`;
          host.querySelector('#enlace-input')?.select();
          host.querySelector('#enlace-copiar')?.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(url); toast('URL copiada'); }
            catch { host.querySelector('#enlace-input')?.select(); toast('Seleccioná la URL para copiarla manualmente'); }
          });
        };
        el.querySelector('#enlace-crear')?.addEventListener('click', async () => {
          const nombre = await showPromptModal('Nombre del enlace de sincronización:', { title: 'Nuevo enlace de calendario', defaultValue: 'Mi calendario', required: true });
          if (!nombre) return;
          try {
            const res = await apiCall('/api/config/calendario-feeds', { method: 'POST', body: { nombre: String(nombre).trim() } });
            mostrarUrl(urlAbsoluta(res.url));
            toast('Enlace de sincronización creado');
          } catch (err) { toast(err.message, true); }
        });
        el.querySelectorAll('[data-feed-rotar]').forEach((btn) => btn.addEventListener('click', async () => {
          try {
            const res = await apiCall(`/api/config/calendario-feeds/${btn.dataset.feedRotar}/rotar`, { method: 'POST', body: {} });
            mostrarUrl(urlAbsoluta(res.url));
            toast('Enlace rotado: el anterior dejó de funcionar');
          } catch (err) { toast(err.message, true); }
        }));
        el.querySelectorAll('[data-feed-revocar]').forEach((btn) => btn.addEventListener('click', async () => {
          if (!(await showConfirmModal('¿Revocar este enlace de sincronización? Los calendarios suscriptos dejarán de recibir novedades.'))) return;
          try { await apiCall(`/api/config/calendario-feeds/${btn.dataset.feedRevocar}/revocar`, { method: 'POST', body: {} }); toast('Enlace revocado'); }
          catch (err) { toast(err.message, true); }
        }));
      },
    });
  };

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
        { label: 'Sincronizar calendario', onClick: () => abrirGestorFeeds() },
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
