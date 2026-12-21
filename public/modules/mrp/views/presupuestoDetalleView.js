import { api, toast } from '../../../lib/api.js';
import { exportRowsToCSV, esc, fmtMoney, fmtNum } from '../../../lib/format.js';
import { renderMetaPanel } from '../../../lib/metaPanel.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { compartirEnlacePortal } from '../../../lib/portalLink.js';
import { mountDetailView } from '../../../lib/engine/detailEngine.js';
import { renderDataTable } from '../../../lib/engine/index.js';

export async function renderPresupuestoDetalleView(container, params) {
  const p = await api(`/api/presupuestos/${params.id}`);

  const mainHtml = `
    <div class="card">
      <div class="card-header"><h2>Insumos</h2></div>
      <div id="presupuesto-insumos-table"></div>
      ${p.observaciones ? `<p class="muted sx-404273">Observaciones: ${esc(p.observaciones)}</p>` : ''}
    </div>
  `;

  mountDetailView(container, {
    breadcrumb: { label: 'Volver a Dashboard', href: '/' },
    title: `Presupuesto #${p.id} — ${p.titulo}`,
    subtitle: `Fecha: ${esc(p.fecha)}`,
    badge: { text: p.estado || 'Confirmado', className: 'badge-confirmado' },
    actions: [
      {
        label: 'Ver PDF',
        primary: true,
        onClick: async () => {
          try {
            await openPdfFromGetEndpoint(`/api/print/presupuesto/${p.id}/pdf`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
      {
        label: 'Descargar PDF',
        onClick: async () => {
          try {
            await openPdfFromGetEndpoint(`/api/print/presupuesto/${p.id}/pdf`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
      {
        label: 'Enlace al cliente',
        onClick: async () => {
          await compartirEnlacePortal({
            entidad_tipo: 'presupuesto',
            entidad_id: p.id,
            titulo: `Presupuesto ${p.titulo || ''}`.trim(),
            contacto_id: Number(p.contacto_id || 0) || null,
          });
        },
      },
      {
        label: 'Exportar CSV',
        onClick: () => {
          exportRowsToCSV(
            ['Producto', 'Categoría', 'Proveedor', 'Precio Unitario', 'Requerido', 'Mínimo Compra', 'A Comprar', 'Unidad', 'Subtotal'],
            p.items.map(it => [
              it.nombre,
              it.categoria,
              it.proveedor_nombre || '',
              Number(it.precio_unitario || 0),
              Number(it.cantidad || 0),
              Number(it.minimo_compra || 0),
              Number(it.a_comprar ?? it.cantidad ?? 0),
              it.udm,
              Number(it.subtotal || 0),
            ]),
            `presupuesto_${p.id}.csv`
          );
        },
      },
    ],
    smartButtons: [
      { label: 'Insumos', count: (p.items || []).length },
    ],
    kpis: [],
    mainHtml,
    sidebarHtml: '<div id="presupuesto-meta-panel"></div>',
    onMountSidebar: (sidebarEl) => {
      renderMetaPanel(sidebarEl.querySelector('#presupuesto-meta-panel'), {
        entidadTipo: 'presupuesto',
        entidadId: p.id,
        titulo: `Presupuesto #${p.id}`,
        record: p,
        compacto: true,
      });
    },
    onAfterMount: (rootEl) => {
      renderDataTable(rootEl.querySelector('#presupuesto-insumos-table'), {
        rows: p.items || [],
        selectable: false,
        paginate: false,
        emptyText: 'Sin insumos en el presupuesto.',
        columns: [
          { label: 'Producto', render: it => `${esc(it.nombre)}`, sum: () => '<strong>Total</strong>' },
          { label: 'Categoría', render: it => esc(it.categoria) },
          { label: 'Proveedor', render: it => esc(it.proveedor_nombre || '-') },
          { label: 'Precio Unit.', align: 'right', render: it => fmtMoney(it.precio_unitario) },
          { label: 'Requerido', align: 'right', render: it => fmtNum(it.cantidad, 4) },
          { label: 'Mín. Compra', align: 'right', render: it => it.minimo_compra > 0 ? fmtNum(it.minimo_compra, 3) : '-' },
          { label: 'A Comprar', align: 'right', render: it => `<strong>${fmtNum(it.a_comprar ?? it.cantidad, 4)}</strong>` },
          { label: 'Unidad', render: it => esc(it.udm) },
          { label: 'Subtotal', align: 'right', render: it => `<strong>${fmtMoney(it.subtotal)}</strong>`, sum: () => `<strong>${fmtMoney(p.total_monto)}</strong>` },
        ],
      });
    },
  });
}
