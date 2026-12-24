import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { ESTADOS_PEDIDO } from '../../../lib/stateMachine.js';
import { esc, filterVisibleDocs, renderDocEstadoBadges, buildArchivarBulkActions, renderActionBtn } from '../../../lib/format.js';
import { showConfirmModal, mountEntityView } from '../../../lib/engine/index.js';

let pedShowHidden = false;

export async function renderPedidosView() {
  const root = document.getElementById('app-view');
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('hidden')) pedShowHidden = urlParams.get('hidden') === 'true';

  await mountEntityView(root, {
    title: 'Requerimientos de producción',
    subtitle: 'Requerimientos de producción con snapshot congelado de receta e insumos a comprar.',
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
      { label: '+ Nuevo requerimiento', href: '/pedidos/nuevo', primary: true },
    ],
    stateKeys: ['search', 'estado', 'hidden'],
    initialState: { hidden: pedShowHidden },
    list: {
      load: async () => api('/api/pedidos'),
      applyFilters: (rows, st) => {
        const showH = st.hidden === true || st.hidden === 'true';
        let out = filterVisibleDocs(rows, showH);
        if (st.estado) out = out.filter(p => p.estado === st.estado);
        const q = String(st.search || '').trim().toLowerCase();
        if (q) {
          out = out.filter(p => `${p.pedido} ${p.plantilla_nombre || ''} ${p.contacto_nombre || ''} ${p.numero || ''}`.toLowerCase().includes(q));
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
      searchPlaceholder: 'Buscar pedido, producto o cliente...',
      table: {
        emptyText: 'No hay pedidos registrados. Podés crear uno nuevo o enviar la curva actual desde Curva y Planificación.',
        exportFilename: `pedidos_${new Date().toISOString().slice(0, 10)}.csv`,
        bulkActions: [
          {
            id: 'confirmar',
            label: 'Confirmar Borradores',
            variant: 'primary',
            confirm: (sel) => {
              const n = sel.filter(p => p.estado === ESTADOS_PEDIDO.BORRADOR).length;
              return n ? `¿Confirmar ${n} pedido(s) en Borrador?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(p => p.estado === ESTADOS_PEDIDO.BORRADOR);
              if (!targets.length) { toast('No hay pedidos en Borrador en la selección', true); return; }
              let ok = 0; let errs = 0;
              for (const p of targets) {
                try { await api(`/api/pedidos/${p.id}`, { method: 'PUT', body: JSON.stringify({ estado: ESTADOS_PEDIDO.CONFIRMADO }) }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} confirmado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await refreshKPIs();
              await renderPedidosView();
            },
          },
          {
            id: 'cancelar',
            label: 'Cancelar seleccionados',
            confirm: (sel) => {
              const n = sel.filter(p => ![ESTADOS_PEDIDO.ENTREGADO, ESTADOS_PEDIDO.CANCELADO].includes(p.estado)).length;
              return n ? `¿Cancelar ${n} pedido(s) seleccionado(s)?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(p => ![ESTADOS_PEDIDO.ENTREGADO, ESTADOS_PEDIDO.CANCELADO].includes(p.estado));
              if (!targets.length) { toast('No hay pedidos cancelables en la selección', true); return; }
              let ok = 0; let errs = 0;
              for (const p of targets) {
                try { await api(`/api/pedidos/${p.id}/cancelar`, { method: 'POST' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} cancelado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await refreshKPIs();
              await renderPedidosView();
            },
          },
          ...buildArchivarBulkActions({
            api,
            toast,
            endpointPrefix: '/api/pedidos',
            showHidden: pedShowHidden,
            onDone: async () => { await refreshKPIs(); await renderPedidosView(); },
          }),
          {
            id: 'eliminar',
            label: 'Eliminar Borradores',
            variant: 'danger',
            confirm: (sel) => {
              const n = sel.filter(p => p.estado === ESTADOS_PEDIDO.BORRADOR).length;
              return n ? `¿Eliminar ${n} borrador(es) seleccionado(s)?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(p => p.estado === ESTADOS_PEDIDO.BORRADOR);
              if (!targets.length) { toast('Solo se pueden eliminar pedidos en Borrador', true); return; }
              let ok = 0; let errs = 0;
              for (const p of targets) {
                try { await api(`/api/pedidos/${p.id}`, { method: 'DELETE' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} borrador(es) eliminado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await refreshKPIs();
              await renderPedidosView();
            },
          },
        ],
        columns: [
          { label: 'Req. #', render: p => `<a href="/pedidos/${p.id}" data-link class="link-primary"><strong>#${p.pedido}</strong></a>` },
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
                ${p.estado === ESTADOS_PEDIDO.BORRADOR ? renderActionBtn({ icon: 'confirm', title: 'Confirmar pedido', variant: 'primary', attrs: { 'data-conf-ped': p.id, 'data-nro': p.pedido } }) : ''}
                ${renderActionBtn({ icon: 'view', title: 'Ver detalle de pedido', variant: p.estado === ESTADOS_PEDIDO.BORRADOR ? 'default' : 'primary', href: `/pedidos/${p.id}` })}
                ${renderActionBtn({ icon: 'edit', title: 'Editar pedido', href: `/pedidos/${p.id}/editar` })}
                ${p.estado === ESTADOS_PEDIDO.BORRADOR ? renderActionBtn({ icon: 'delete', title: 'Eliminar pedido', variant: 'danger', attrs: { 'data-del': p.id, 'data-nro': p.pedido } }) : ''}
              </div>
            `,
          },
        ],
      },
      onMount: (host) => {
        host.querySelectorAll('[data-conf-ped]').forEach(btn => {
          btn.addEventListener('click', async () => {
            try {
              await api(`/api/pedidos/${btn.dataset.confPed}`, {
                method: 'PUT',
                body: JSON.stringify({ estado: ESTADOS_PEDIDO.CONFIRMADO }),
              });
              toast(`Requerimiento #${btn.dataset.nro} confirmado`);
              await refreshKPIs();
              await renderPedidosView();
            } catch (err) {
              toast(err.message, true);
            }
          });
        });

        host.querySelectorAll('[data-del]').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!(await showConfirmModal(`¿Eliminar el pedido #${btn.dataset.nro}?`))) return;
            try {
              await api(`/api/pedidos/${btn.dataset.del}`, { method: 'DELETE' });
              toast('Requerimiento eliminado');
              await refreshKPIs();
              await renderPedidosView();
            } catch (err) {
              toast(err.message, true);
            }
          });
        });
      },
    },
  });
}
