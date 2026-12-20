import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { esc, fmtMoney, fmtNum, badgeForEstado, badgeForTipo, downloadCSV } from '../../../lib/format.js';
import { mountViewSchema, renderSpreadsheetTable, showConfirmModal, renderDataTable } from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';
import { ESTADOS_PEDIDO, TIPOS_PRODUCTO } from '../../../lib/ssotConstants.js';

export async function renderPedidoDetalleView({ id }) {
  const root = document.getElementById('app-view');
  const detail = await api(`/api/pedidos/${id}`);
  const { pedido, lineas, snapshot, entregas, pendiente, ordenes = [] } = detail;

  const totalCosto = snapshot.reduce((acc, s) => acc + Number(s.subtotal || 0), 0);
  const pendTotal = Number(pendiente?.total ?? 0);
  const pendMap = new Map((pendiente?.lineas || []).map(l => [Number(l.producto_id), l]));

  const detalleHtml = `
    <div class="card">
      <div class="card-header"><h2>Detalle del requerimiento vs. pendiente</h2></div>
      <div id="pedido-detalle-sheet"></div>
      ${pedido.observaciones ? `<p class="muted sx-404273">Observaciones: ${esc(pedido.observaciones)}</p>` : ''}
    </div>
  `;

  const snapshotHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Insumos a Comprar</h2>
          <p class="muted">Snapshot congelado al registrar el requerimiento con proveedor, mínimo de compra y estado.</p>
        </div>
      </div>
      <div id="pedido-snapshot-sheet"></div>
    </div>
  `;

  const entregasHtml = `
    <div class="card">
      <div class="card-header">
        <h2>Entregas del requerimiento</h2>
        <a href="/entregas/nueva?lote=${pedido.pedido}" data-link class="btn">+ Nueva Entrega</a>
      </div>
      <div id="pedido-entregas-table"></div>
    </div>
  `;

  const isBorrador = pedido.estado === ESTADOS_PEDIDO.BORRADOR;
  const estadoBadgeClass = pedido.estado === ESTADOS_PEDIDO.ENTREGADO ? 'badge-ok' : (pedido.estado === ESTADOS_PEDIDO.ENTREGA_PARCIAL || pedido.estado === 'Parcial') ? 'badge-warn' : pedido.estado === ESTADOS_PEDIDO.CONFIRMADO ? 'badge-confirmado' : 'badge-muted';

  const clienteHtml = pedido.contacto_nombre
    ? (pedido.contacto_id
      ? `Cliente: <a href="/contactos/${pedido.contacto_id}" data-link class="link-primary"><strong>${esc(pedido.contacto_nombre)}</strong></a> · `
      : `Cliente: <strong>${esc(pedido.contacto_nombre)}</strong> · `)
    : '';

  const vinculadosHtml = ordenes.length > 0 ? `
    <div class="card mb-md">
      <div class="card-header"><h3>Documentos Vinculados</h3></div>
      <div class="actions">
        ${ordenes.map(o => `<a href="/ordenes/${o.id}" data-link class="btn">Orden: ${esc(o.codigo)} (${esc(o.estado)})</a>`).join('')}
      </div>
    </div>
  ` : '';

  mountViewSchema(root, {
    entity: 'pedidos',
    breadcrumb: { label: 'Volver a requerimientos', href: '/pedidos' },
    title: `Requerimiento #${pedido.pedido} — ${pedido.plantilla_nombre}`,
    subtitle: `${clienteHtml}Fecha del requerimiento: ${esc(pedido.fecha || '-')} · Entrega estimada: ${esc(pedido.fecha_est || '-')}`,
    badge: { text: pedido.estado || ESTADOS_PEDIDO.BORRADOR, className: estadoBadgeClass },
    statusbar: {
      actions: [
      { label: '+ Nuevo requerimiento', href: '/pedidos/nuevo' },
      ...(isBorrador ? [{
        label: 'Confirmar requerimiento',
        primary: true,
        onClick: async () => {
          try {
            await api(`/api/pedidos/${pedido.id}`, {
              method: 'PUT',
              body: JSON.stringify({ estado: ESTADOS_PEDIDO.CONFIRMADO }),
            });
            await refreshKPIs();
            toast('Requerimiento confirmado');
            await renderPedidoDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
      ...(!isBorrador && pedido.estado !== ESTADOS_PEDIDO.CANCELADO ? [{ label: '+ Registrar Entrega', href: `/entregas/nueva?lote=${pedido.pedido}` }] : []),
      ...(pedido.estado !== ESTADOS_PEDIDO.CANCELADO ? [{ label: '+ Crear Venta', href: `/ventas/nueva?pedido_id=${pedido.id}` }] : []),
      { label: 'Imprimir requerimiento', onClick: async () => { await openPdfFromGetEndpoint(`/api/print/pedido/${pedido.id}/pdf`); } },
      { label: 'Editar requerimiento', href: `/pedidos/${pedido.id}/editar` },
      ...(!isBorrador && pedido.plantilla_id && pedido.estado !== ESTADOS_PEDIDO.CANCELADO ? [{
        label: 'Lanzar Orden de Producción',
        primary: true,
        onClick: async () => {
          try {
            const res = await api('/api/ordenes', {
              method: 'POST',
              body: JSON.stringify({
                plantilla_id: pedido.plantilla_id,
                pedido_id: pedido.id,
                receta_id: pedido.receta_id || null,
                notas: `Generada desde requerimiento #${pedido.pedido}`,
              }),
            });
            await refreshKPIs();
            toast('Orden de producción creada');
            navigate(`/ordenes/${res.id}`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
      ...(![ESTADOS_PEDIDO.ENTREGADO, ESTADOS_PEDIDO.CANCELADO].includes(pedido.estado) ? [{
        label: 'Cancelar requerimiento',
        className: 'btn btn-danger',
        onClick: async () => {
          if (!(await showConfirmModal('¿Cancelar este requerimiento?'))) return;
          try {
            await api(`/api/pedidos/${pedido.id}/cancelar`, { method: 'POST' });
            await refreshKPIs();
            toast('Requerimiento cancelado');
            await renderPedidoDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
    ],
    steps: [
      { key: ESTADOS_PEDIDO.BORRADOR, label: ESTADOS_PEDIDO.BORRADOR },
      { key: ESTADOS_PEDIDO.CONFIRMADO, label: ESTADOS_PEDIDO.CONFIRMADO },
      { key: ESTADOS_PEDIDO.EN_PRODUCCION, label: ESTADOS_PEDIDO.EN_PRODUCCION },
      { key: ESTADOS_PEDIDO.ENTREGA_PARCIAL, label: 'Parcial' },
      { key: ESTADOS_PEDIDO.ENTREGADO, label: ESTADOS_PEDIDO.ENTREGADO },
    ],
    currentStep: pedido.estado,
    },
    smartButtons: [
      ...(ordenes.length > 0 ? [{ label: 'Órdenes', count: ordenes.length, href: ordenes.length === 1 ? `/ordenes/${ordenes[0].id}` : '/ordenes' }] : []),
      { label: 'Entregas', count: entregas.length, href: '/entregas' },
      { label: 'Insumos', count: snapshot.length },
    ],
    kpis: [],
    record: pedido,
    sheet: {
      footerHtml: `
        <div class="ve-doc-sheet mb-md">
          <div class="ve-doc-sheet-title">Requerimiento #${esc(pedido.pedido)} — ${esc(pedido.plantilla_nombre)}</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Producto</span>
              <div class="ve-doc-field-ctrl">${pedido.plantilla_id ? `<a href="/plantillas/${pedido.plantilla_id}" data-link class="link-primary"><strong>${esc(pedido.plantilla_nombre)}</strong></a>` : esc(pedido.plantilla_nombre || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Venta vinculada</span>
              <div class="ve-doc-field-ctrl">${pedido.venta_id ? `<a href="/ventas/${pedido.venta_id}" data-link class="link-primary"><strong>${esc(pedido.venta_numero || `Venta #${pedido.venta_id}`)}</strong></a>` : '<span class="muted">Sin vincular</span>'}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Cliente</span>
              <div class="ve-doc-field-ctrl">${pedido.contacto_nombre ? (pedido.contacto_id ? `<a href="/contactos/${pedido.contacto_id}" data-link class="link-primary"><strong>${esc(pedido.contacto_nombre)}</strong></a>` : `<strong>${esc(pedido.contacto_nombre)}</strong>`) : '<span class="muted">Sin cliente</span>'}</div>
            </div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha del requerimiento</span>
              <div class="ve-doc-field-ctrl">${esc(pedido.fecha || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Entrega Estimada</span>
              <div class="ve-doc-field-ctrl">${esc(pedido.fecha_est || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Total / Pendiente</span>
              <div class="ve-doc-field-ctrl"><strong>${pedido.cantidad} u.</strong> <span class="${pendTotal > 0 ? 'text-warn' : 'text-success'}">(Pendiente: ${pendTotal} u.)</span></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Entregas Registradas</span>
              <div class="ve-doc-field-ctrl">${entregas.length}</div>
            </div>
            ${pedido.observaciones ? `
            <div class="ve-doc-field ve-doc-field-full">
              <span class="ve-doc-field-label">Observaciones</span>
              <div class="ve-doc-field-ctrl">${esc(pedido.observaciones)}</div>
            </div>` : ''}
          </div>
          <div class="ve-doc-totals-wrap">
            <div class="ve-doc-totals">
              <div class="ve-doc-totals-row ve-doc-totals-total"><span>Costo Total Snapshot:</span><strong>${fmtMoney(totalCosto)}</strong></div>
            </div>
          </div>
        </div>
        ${vinculadosHtml}
      `,
      tabs: [
        { id: 'detalle', label: 'Detalle vs Pendiente', badge: (lineas || []).length, html: detalleHtml },
        { id: 'insumos', label: 'Insumos a Comprar', badge: snapshot.length, html: snapshotHtml },
        { id: 'entregas', label: 'Entregas', badge: entregas.length, html: entregasHtml },
      ],
    },
    defaultTab: 'detalle',
    meta: {
      entidadTipo: 'pedido',
      entidadId: id,
      titulo: `Requerimiento #${pedido.pedido}`,
      record: pedido,
    },
    onAfterMount: (container) => {
      const detalleRows = (lineas || []).map(l => {
        const p = pendMap.get(Number(l.producto_id));
        return {
          ...l,
          pendiente: p ? p.pendiente : l.cantidad,
        };
      });
      renderSpreadsheetTable(container.querySelector('#pedido-detalle-sheet'), {
        rows: detalleRows,
        emptyText: 'Este requerimiento no tiene líneas.',
        compact: true,
        pasteEnabled: false,
        showDirty: false,
        columns: [
          {
            key: 'producto_nombre',
            label: 'Producto',
            type: 'readonly',
            render: (l) => `${esc(l.combinacion || l.sku || l.producto_nombre)}`,
          },
          {
            key: 'cantidad',
            label: 'Requerimiento original',
            type: 'readonly',
            align: 'right',
            nowrap: true,
            render: (l) => fmtNum(l.cantidad),
          },
          {
            key: 'pendiente',
            label: 'Pendiente',
            type: 'readonly',
            align: 'right',
            nowrap: true,
            render: (l) => fmtNum(l.pendiente),
          },
        ],
        tfootHtml: `
          <tr>
            <td><strong>Total</strong></td>
            <td class="num"><strong>${fmtNum(pedido.cantidad)}</strong></td>
            <td class="num"><strong>${fmtNum(pendTotal)}</strong></td>
          </tr>
        `,
      });

      renderSpreadsheetTable(container.querySelector('#pedido-snapshot-sheet'), {
        rows: snapshot,
        emptyText: 'Este requerimiento no tiene insumos en su snapshot.',
        compact: true,
        pasteEnabled: false,
        showDirty: false,
        columns: [
          {
            key: 'comprado',
            label: 'Comprado',
            type: 'checkbox',
            align: 'center',
            editable: () => ![ESTADOS_PEDIDO.ENTREGADO, ESTADOS_PEDIDO.CANCELADO].includes(pedido.estado),
            render: (item) => Number(item.comprado) === 1
              ? '<span class="badge badge-ok">Sí</span>'
              : '<span class="muted">No</span>',
          },
          { key: 'nombre', label: 'Producto / Insumo', type: 'readonly', render: (item) => `${esc(item.nombre)}` },
          { key: 'tipo', label: 'Tipo', type: 'readonly', render: (item) => badgeForTipo(item.tipo) },
          { key: 'categoria', label: 'Categoría', type: 'readonly', render: (item) => `<span class="badge badge-muted">${esc(item.categoria)}</span>` },
          { key: 'proveedor_nombre', label: 'Proveedor', type: 'readonly', render: (item) => esc(item.proveedor_nombre || '-') },
          { key: 'cantidad_requerida', label: 'Req. Exacto', type: 'readonly', align: 'right', nowrap: true, render: (item) => fmtNum(item.cantidad_requerida) },
          { key: 'minimo_compra', label: 'Mín. Compra', type: 'readonly', align: 'right', nowrap: true, render: (item) => item.tipo === TIPOS_PRODUCTO.SERVICIO ? '-' : fmtNum(item.minimo_compra) },
          { key: 'cantidad_a_comprar', label: 'A Comprar', type: 'readonly', align: 'right', nowrap: true, render: (item) => `<strong>${fmtNum(item.cantidad_a_comprar)}</strong>` },
          { key: 'udm', label: 'UdM', type: 'readonly', nowrap: true },
          { key: 'precio_unitario', label: 'Precio Unit.', type: 'readonly', align: 'right', nowrap: true, render: (item) => fmtMoney(item.precio_unitario) },
          { key: 'subtotal', label: 'Subtotal', type: 'readonly', align: 'right', nowrap: true, render: (item) => `<strong>${fmtMoney(item.subtotal)}</strong>` },
        ],
        tfootHtml: snapshot.length > 0 ? `
          <tr>
            <td colspan="10"><strong>Total Materiales y Servicios Snapshot</strong></td>
            <td class="num"><strong>${fmtMoney(totalCosto)}</strong></td>
          </tr>
        ` : '',
        onCellChange: async ({ row, key, value }) => {
          if (key !== 'comprado') return;
          try {
            await api(`/api/pedido-insumos/${row.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ comprado: Boolean(Number(value)) }),
            });
            toast(Number(value) ? 'Marcado como comprado' : 'Desmarcado');
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });

      renderDataTable(container.querySelector('#pedido-entregas-table'), {
        rows: entregas,
        selectable: false,
        paginate: false,
        emptyText: 'Aún no se registraron entregas para este pedido.',
        columns: [
          { label: 'Entrega #', render: e => `#${esc(e.nro_entrega)}` },
          { label: 'Fecha', render: e => esc(e.fecha || '-') },
          { label: 'Total', align: 'right', render: e => `<strong>${esc(e.total)}</strong>` },
          { label: 'Observaciones', render: e => `<span class="muted">${esc(e.observaciones || '-')}</span>` },
          { label: 'Acciones', render: e => `<a href="/entregas/${e.id}/editar" data-link class="btn">Editar</a>` },
        ],
      });

      container.querySelector('#btn-export-snapshot')?.addEventListener('click', () => {
        const header = ['Producto', 'Categoria', 'Proveedor', 'Requerido', 'MinimoCompra', 'AComprar', 'UdM', 'PrecioUnitario', 'Subtotal', 'Comprado'];
        const lines = [header.join(',')];
        for (const s of snapshot) {
          lines.push([
            `"${(s.nombre || '').replace(/"/g, '""')}"`,
            `"${(s.categoria || '').replace(/"/g, '""')}"`,
            `"${(s.proveedor_nombre || '').replace(/"/g, '""')}"`,
            s.cantidad_requerida,
            s.minimo_compra,
            s.cantidad_a_comprar,
            `"${s.udm}"`,
            s.precio_unitario,
            s.subtotal,
            s.comprado ? 'SI' : 'NO',
          ].join(','));
        }
        downloadCSV(lines.join('\n'), `pedido_${pedido.pedido}_insumos.csv`);
      });
    },
  });
}
