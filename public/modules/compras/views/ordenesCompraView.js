import { api, toast } from '../../../lib/api.js';
import { ESTADOS_OC } from '../../../lib/stateMachine.js';
import { esc, fmtMoney, fmtDate, renderActionBtn } from '../../../lib/format.js';
import {


  mountPageView,
  renderDataTable,
  showConfirmModal,
} from '../../../lib/engine/index.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


function ocEstadoBadge(estado) {
  if (estado === 'Facturada') return '<span class="badge badge-ok">Facturada</span>';
  if (estado === 'Enviada' || estado === 'Recibida Parcial') return `<span class="badge badge-parcial">${esc(estado)}</span>`;
  if (estado === 'Cancelada') return '<span class="badge badge-muted">Cancelada</span>';
  return '<span class="badge badge-muted">Borrador</span>';
}

export async function renderOrdenesCompraView() {
  const root = document.getElementById('app-view');

  const draw = async () => {
    const ordenes = await api('/api/ordenes-compra').catch(loadFailed([]));

    const borradores = ordenes.filter(o => o.estado === ESTADOS_OC.BORRADOR).length;
    const enviadas = ordenes.filter(o => o.estado === ESTADOS_OC.ENVIADA || o.estado === ESTADOS_OC.RECIBIDA_PARCIAL).length;
    const totalPendiente = ordenes
      .filter(o => ![ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA].includes(o.estado))
      .reduce((s, o) => s + Number(o.total_estimado || 0), 0);

    mountPageView(root, {
      title: 'Órdenes de Compra',
      subtitle: 'Pedidos internos a proveedores sin impacto fiscal ni contable hasta registrar la Factura de Compra.',
      actions: [{ label: '+ Nueva Orden de Compra', primary: true, href: '/ordenes-compra/nueva' }],
      kpis: [
        { label: 'Total OC', value: String(ordenes.length) },
        { label: 'Borradores', value: String(borradores) },
        { label: 'Enviadas / En Curso', value: String(enviadas), tone: 'success' },
        { label: 'Monto Estimado Pendiente', value: fmtMoney(totalPendiente), tone: 'accent' },
      ],
      tabs: [
        {
          id: 'listado',
          label: 'Órdenes de Compra',
          badge: ordenes.length,
          html: `
            <div class="card">
              <div class="card-header"><h2>Listado de Órdenes de Compra</h2></div>
              <div id="oc-list-table"></div>
            </div>
          `,
        },
      ],
      onAfterMount: () => {
        const listHost = root.querySelector('#oc-list-table');
        renderDataTable(listHost, {
          tableKey: 'ordenes_compra',
          emptyText: 'No hay órdenes de compra registradas.',
          rows: ordenes,
          groupByOptions: [
            { key: 'estado', label: 'Estado' },
            { key: 'proveedor_nombre', label: 'Proveedor', emptyLabel: 'Sin proveedor' },
          ],
          columns: [
            {
              key: 'numero',
              label: 'Número',
              render: o => `<a href="/ordenes-compra/${o.id}" data-link class="link-primary"><strong>${esc(o.numero)}</strong></a>`,
            },
            { key: 'fecha', label: 'Fecha', render: o => fmtDate(o.fecha) },
            { key: 'proveedor_nombre', label: 'Proveedor', render: o => esc(o.proveedor_nombre || '-') },
            {
              key: 'origen_tipo',
              label: 'Origen',
              render: o => (o.origen_tipo
                ? `<span class="badge badge-muted">${esc(o.origen_tipo)} #${o.origen_id || ''}</span>`
                : '<span class="muted">Manual</span>'),
            },
            { key: 'estado', label: 'Estado', render: o => ocEstadoBadge(o.estado) },
            { key: 'total_estimado', label: 'Total Estimado', align: 'right', render: o => `<strong>${fmtMoney(o.total_estimado)}</strong>` },
            {
              key: 'compra_id',
              label: 'Factura',
              render: o => (o.compra_id
                ? `<a href="/compras/${o.compra_id}" data-link class="badge badge-ok">Compra #${o.compra_id}</a>`
                : '<span class="muted">-</span>'),
            },
            {
              label: 'Acciones',
              align: 'right',
              render: o => `
                <div class="actions justify-end">
                  ${renderActionBtn({ icon: 'view', title: 'Abrir orden de compra', variant: 'primary', href: `/ordenes-compra/${o.id}` })}
                  ${[ESTADOS_OC.BORRADOR, ESTADOS_OC.CANCELADA].includes(o.estado) ? renderActionBtn({ icon: 'delete', title: 'Eliminar orden de compra', variant: 'danger', attrs: { 'data-del-oc': o.id } }) : ''}
                </div>
              `,
            },
          ],
        });

        listHost?.addEventListener('click', async (e) => {
          const delBtn = e.target.closest('[data-del-oc]');
          if (!delBtn) return;
          if (!(await showConfirmModal('¿Eliminar esta Orden de Compra?', { danger: true }))) return;
          try {
            await api(`/api/ordenes-compra/${delBtn.dataset.delOc}`, { method: 'DELETE' });
            toast('Orden de Compra eliminada');
            await draw();
          } catch (err) { toast(err.message, true); }
        });
      },
    });
  };

  await draw();
}
