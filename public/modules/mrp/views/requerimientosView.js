import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { ESTADOS_REQUERIMIENTO } from '../../../lib/stateMachine.js';
import { esc, filterVisibleDocs, renderDocEstadoBadges, buildArchivarBulkActions, renderActionBtn } from '../../../lib/format.js';
import { showConfirmModal, mountEntityView } from '../../../lib/engine/index.js';

let pedShowHidden = false;

export async function renderRequerimientosView() {
  const root = document.getElementById('app-view');
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('hidden')) pedShowHidden = urlParams.get('hidden') === 'true';

  await mountEntityView(root, {
    title: 'Requerimientos de producción',
    subtitle: 'Requerimientos de producción con la lista de insumos de la receta.',
    actions: [
      {
        label: pedShowHidden ? 'Ocultar cancelados / archivados' : 'Mostrar cancelados / archivados',
        id: 'btn-ped-toggle-hidden',
        className: pedShowHidden ? 'btn btn-primary' : 'btn',
        onClick: (ctrl) => {
          const ahora = !(ctrl.state.hidden === true || ctrl.state.hidden === 'true');
          ctrl.state.hidden = ahora;
          pedShowHidden = ahora;
          ctrl.setMode('list');
        },
      },
      { label: '+ Nuevo requerimiento', href: '/requerimientos/nuevo', primary: true },
    ],
    stateKeys: ['search', 'estado', 'hidden'],
    initialState: { hidden: pedShowHidden },
    list: {
      load: async () => api('/api/requerimientos'),
      applyFilters: (rows, st) => {
        const showH = st.hidden === true || st.hidden === 'true';
        let out = filterVisibleDocs(rows, showH);
        if (st.estado) out = out.filter(p => p.estado === st.estado);
        const q = String(st.search || '').trim().toLowerCase();
        if (q) {
          out = out.filter(p => `${p.requerimiento} ${p.plantilla_nombre || ''} ${p.contacto_nombre || ''} ${p.numero || ''}`.toLowerCase().includes(q));
        }
        return out;
      },
      filters: (st, rows) => [
        {
          name: 'estado',
          value: st.estado || '',
          options: [
            { value: '', label: 'Todos los estados' },
            ...[...new Set(rows.map(p => p.estado).filter(Boolean))].map(e => ({ value: e, label: e })),
          ],
        },
      ],
      searchPlaceholder: 'Buscar requerimiento, producto o cliente...',
      table: {
        emptyText: 'No hay requerimientos registrados. Podés crear uno nuevo o enviar la curva actual desde Curva y Planificación.',
        exportFilename: `requerimientos_${new Date().toISOString().slice(0, 10)}.csv`,
        bulkActions: [
          {
            id: 'confirmar',
            label: 'Confirmar Borradores',
            variant: 'primary',
            confirm: (sel) => {
              const n = sel.filter(p => p.estado === ESTADOS_REQUERIMIENTO.BORRADOR).length;
              return n ? `¿Confirmar ${n} requerimiento(s) en Borrador?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(p => p.estado === ESTADOS_REQUERIMIENTO.BORRADOR);
              if (!targets.length) { toast('No hay requerimientos en Borrador en la selección', true); return; }
              let ok = 0; let errs = 0;
              for (const p of targets) {
                try { await api(`/api/requerimientos/${p.id}`, { method: 'PUT', body: JSON.stringify({ estado: ESTADOS_REQUERIMIENTO.CONFIRMADO }) }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} confirmado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await refreshKPIs();
              await renderRequerimientosView();
            },
          },
          {
            id: 'cancelar',
            label: 'Cancelar seleccionados',
            confirm: (sel) => {
              const n = sel.filter(p => ![ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO].includes(p.estado)).length;
              return n ? `¿Cancelar ${n} requerimiento(s) seleccionado(s)?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(p => ![ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO].includes(p.estado));
              if (!targets.length) { toast('No hay requerimientos cancelables en la selección', true); return; }
              let ok = 0; let errs = 0;
              for (const p of targets) {
                try { await api(`/api/requerimientos/${p.id}/cancelar`, { method: 'POST' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} cancelado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await refreshKPIs();
              await renderRequerimientosView();
            },
          },
          ...buildArchivarBulkActions({
            api,
            toast,
            endpointPrefix: '/api/requerimientos',
            showHidden: pedShowHidden,
            onDone: async () => { await refreshKPIs(); await renderRequerimientosView(); },
          }),
          {
            id: 'eliminar',
            label: 'Eliminar Borradores',
            variant: 'danger',
            confirm: (sel) => {
              const n = sel.filter(p => p.estado === ESTADOS_REQUERIMIENTO.BORRADOR).length;
              return n ? `¿Eliminar ${n} borrador(es) seleccionado(s)?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(p => p.estado === ESTADOS_REQUERIMIENTO.BORRADOR);
              if (!targets.length) { toast('Solo se pueden eliminar requerimientos en Borrador', true); return; }
              let ok = 0; let errs = 0;
              for (const p of targets) {
                try { await api(`/api/requerimientos/${p.id}`, { method: 'DELETE' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} borrador(es) eliminado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await refreshKPIs();
              await renderRequerimientosView();
            },
          },
        ],
        columns: [
          { label: 'Código', render: p => `<a href="/requerimientos/${p.id}" data-link class="link-primary"><strong>${esc(p.codigo || `#${p.requerimiento}`)}</strong></a>` },
          { label: 'Estado', render: p => renderDocEstadoBadges(p) },
          { label: 'Producto', render: p => `${esc(p.plantilla_nombre)}` },
          { label: 'Cliente', render: p => esc(p.contacto_nombre || '-') },
          { label: 'Fecha', render: p => esc(p.fecha || '-') },
          { label: 'Entrega Est.', render: p => esc(p.fecha_est || '-') },
          { label: 'Total', align: 'right', render: p => `<strong>${p.cantidad}</strong>` },
          {
            label: 'Acciones',
            render: p => `
              <div class="actions">
                ${p.estado === ESTADOS_REQUERIMIENTO.BORRADOR ? renderActionBtn({ icon: 'confirm', title: 'Confirmar requerimiento', variant: 'primary', attrs: { 'data-conf-ped': p.id, 'data-nro': p.codigo || p.requerimiento } }) : ''}
                ${renderActionBtn({ icon: 'view', title: 'Ver detalle de requerimiento', variant: p.estado === ESTADOS_REQUERIMIENTO.BORRADOR ? 'default' : 'primary', href: `/requerimientos/${p.id}` })}
                ${renderActionBtn({ icon: 'edit', title: 'Editar requerimiento', href: `/requerimientos/${p.id}/editar` })}
                ${p.estado === ESTADOS_REQUERIMIENTO.BORRADOR ? renderActionBtn({ icon: 'delete', title: 'Eliminar requerimiento', variant: 'danger', attrs: { 'data-del': p.id, 'data-nro': p.codigo || p.requerimiento } }) : ''}
              </div>
            `,
          },
        ],
      },
      onMount: (host) => {
        host.querySelectorAll('[data-conf-ped]').forEach(btn => {
          btn.addEventListener('click', async () => {
            try {
              await api(`/api/requerimientos/${btn.dataset.confPed}`, {
                method: 'PUT',
                body: JSON.stringify({ estado: ESTADOS_REQUERIMIENTO.CONFIRMADO }),
              });
              toast(`Requerimiento ${btn.dataset.nro} confirmado`);
              await refreshKPIs();
              await renderRequerimientosView();
            } catch (err) {
              toast(err.message, true);
            }
          });
        });

        host.querySelectorAll('[data-del]').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!(await showConfirmModal(`¿Eliminar el requerimiento ${btn.dataset.nro}?`))) return;
            try {
              await api(`/api/requerimientos/${btn.dataset.del}`, { method: 'DELETE' });
              toast('Requerimiento eliminado');
              await refreshKPIs();
              await renderRequerimientosView();
            } catch (err) {
              toast(err.message, true);
            }
          });
        });
      },
    },
  });
}
