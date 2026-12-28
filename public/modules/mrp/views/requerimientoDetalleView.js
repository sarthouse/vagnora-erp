import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { esc, fmtMoney, fmtNum, badgeForEstado, badgeForTipo, downloadCSV } from '../../../lib/format.js';
import { mountViewSchema, renderSpreadsheetTable, showConfirmModal, renderDataTable } from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';
import { ESTADOS_REQUERIMIENTO, TIPOS_PRODUCTO } from '../../../lib/ssotConstants.js';

export async function renderRequerimientoDetalleView({ id }) {
  const root = document.getElementById('app-view');
  const detail = await api(`/api/requerimientos/${id}`);
  const { requerimiento, lineas, snapshot, entregas, pendiente, ordenes = [] } = detail;

  const totalCosto = snapshot.reduce((acc, s) => acc + Number(s.subtotal || 0), 0);
  const pendTotal = Number(pendiente?.total ?? 0);
  const pendMap = new Map((pendiente?.lineas || []).map(l => [Number(l.producto_id), l]));

  const detalleHtml = `
    <div class="card">
      <div class="card-header"><h2>Detalle del requerimiento vs. pendiente</h2></div>
      <div id="requerimiento-detalle-sheet"></div>
      ${requerimiento.observaciones ? `<p class="muted sx-404273">Observaciones: ${esc(requerimiento.observaciones)}</p>` : ''}
    </div>
  `;

  const snapshotHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Insumos a Comprar</h2>
          <p class="muted">La lista de insumos se guarda al registrar el requerimiento, con proveedor, mínimo de compra y estado.</p>
        </div>
      </div>
      <div id="requerimiento-snapshot-sheet"></div>
    </div>
  `;

  const entregasHtml = `
    <div class="card">
      <div class="card-header">
        <h2>Entregas del requerimiento</h2>
      </div>
      <div id="requerimiento-entregas-table"></div>
    </div>
  `;

  const isBorrador = requerimiento.estado === ESTADOS_REQUERIMIENTO.BORRADOR;
  const estadoBadgeClass = requerimiento.estado === ESTADOS_REQUERIMIENTO.ENTREGADO ? 'badge-ok' : (requerimiento.estado === ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL || requerimiento.estado === 'Parcial') ? 'badge-warn' : requerimiento.estado === ESTADOS_REQUERIMIENTO.CONFIRMADO ? 'badge-confirmado' : 'badge-muted';

  const clienteHtml = requerimiento.contacto_nombre
    ? (requerimiento.contacto_id
      ? `Cliente: <a href="/contactos/${requerimiento.contacto_id}" data-link class="link-primary"><strong>${esc(requerimiento.contacto_nombre)}</strong></a> · `
      : `Cliente: <strong>${esc(requerimiento.contacto_nombre)}</strong> · `)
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
    entity: 'requerimientos',
    breadcrumb: { label: 'Volver a requerimientos', href: '/requerimientos' },
    title: `Requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`} — ${requerimiento.plantilla_nombre}`,
    subtitle: `${clienteHtml}Fecha del requerimiento: ${esc(requerimiento.fecha || '-')} · Entrega estimada: ${esc(requerimiento.fecha_est || '-')}`,
    badge: { text: requerimiento.estado || ESTADOS_REQUERIMIENTO.BORRADOR, className: estadoBadgeClass },
    statusbar: {
      actions: [
      { label: '+ Nuevo requerimiento', href: '/requerimientos/nuevo' },
      ...(isBorrador ? [{
        label: 'Confirmar requerimiento',
        primary: true,
        onClick: async () => {
          try {
            await api(`/api/requerimientos/${requerimiento.id}`, {
              method: 'PUT',
              body: JSON.stringify({ estado: ESTADOS_REQUERIMIENTO.CONFIRMADO }),
            });
            await refreshKPIs();
            toast('Requerimiento confirmado');
            await renderRequerimientoDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
      ...(requerimiento.estado !== ESTADOS_REQUERIMIENTO.CANCELADO ? [{ label: '+ Crear Venta', href: `/ventas/nueva?requerimiento_id=${requerimiento.id}` }] : []),
      { label: 'Imprimir requerimiento', onClick: async () => { await openPdfFromGetEndpoint(`/api/print/requerimiento/${requerimiento.id}/pdf`); } },
      { label: 'Editar requerimiento', href: `/requerimientos/${requerimiento.id}/editar` },
      ...(!isBorrador && !ordenes.length && requerimiento.plantilla_id && requerimiento.estado !== ESTADOS_REQUERIMIENTO.CANCELADO ? [{
        label: 'Lanzar Orden de Producción',
        primary: true,
        onClick: async () => {
          try {
            const res = await api('/api/ordenes', {
              method: 'POST',
              body: JSON.stringify({
                plantilla_id: requerimiento.plantilla_id,
                requerimiento_id: requerimiento.id,
                receta_id: requerimiento.receta_id || null,
                notas: `Generada desde requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`}`,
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
      ...(![ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO].includes(requerimiento.estado) ? [{
        label: 'Cancelar requerimiento',
        className: 'btn btn-danger',
        onClick: async () => {
          if (!(await showConfirmModal('¿Cancelar este requerimiento?'))) return;
          try {
            await api(`/api/requerimientos/${requerimiento.id}/cancelar`, { method: 'POST' });
            await refreshKPIs();
            toast('Requerimiento cancelado');
            await renderRequerimientoDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
    ],
    steps: [
      { key: ESTADOS_REQUERIMIENTO.BORRADOR, label: ESTADOS_REQUERIMIENTO.BORRADOR },
      { key: ESTADOS_REQUERIMIENTO.CONFIRMADO, label: ESTADOS_REQUERIMIENTO.CONFIRMADO },
      { key: ESTADOS_REQUERIMIENTO.EN_PRODUCCION, label: ESTADOS_REQUERIMIENTO.EN_PRODUCCION },
      { key: ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL, label: 'Parcial' },
      { key: ESTADOS_REQUERIMIENTO.ENTREGADO, label: ESTADOS_REQUERIMIENTO.ENTREGADO },
    ],
    currentStep: requerimiento.estado,
    },
    smartButtons: [
      ...(ordenes.length > 0 ? [{ label: 'Órdenes', count: ordenes.length, href: ordenes.length === 1 ? `/ordenes/${ordenes[0].id}` : '/ordenes' }] : []),
      { label: 'Entregas', count: entregas.length, href: '/operaciones-stock' },
      { label: 'Insumos', count: snapshot.length },
    ],
    kpis: [],
    record: requerimiento,
    sheet: {
      footerHtml: `
        <div class="ve-doc-sheet mb-md">
          <div class="ve-doc-sheet-title">Requerimiento ${esc(requerimiento.codigo || `#${requerimiento.requerimiento}`)} — ${esc(requerimiento.plantilla_nombre)}</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Producto</span>
              <div class="ve-doc-field-ctrl">${requerimiento.plantilla_id ? `<a href="/plantillas/${requerimiento.plantilla_id}" data-link class="link-primary"><strong>${esc(requerimiento.plantilla_nombre)}</strong></a>` : esc(requerimiento.plantilla_nombre || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Venta vinculada</span>
              <div class="ve-doc-field-ctrl">${requerimiento.venta_id ? `<a href="/ventas/${requerimiento.venta_id}" data-link class="link-primary"><strong>${esc(requerimiento.venta_numero || `Venta #${requerimiento.venta_id}`)}</strong></a>` : '<span class="muted">Sin vincular</span>'}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Cliente</span>
              <div class="ve-doc-field-ctrl">${requerimiento.contacto_nombre ? (requerimiento.contacto_id ? `<a href="/contactos/${requerimiento.contacto_id}" data-link class="link-primary"><strong>${esc(requerimiento.contacto_nombre)}</strong></a>` : `<strong>${esc(requerimiento.contacto_nombre)}</strong>`) : '<span class="muted">Sin cliente</span>'}</div>
            </div>
          </div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha del requerimiento</span>
              <div class="ve-doc-field-ctrl">${esc(requerimiento.fecha || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Entrega Estimada</span>
              <div class="ve-doc-field-ctrl">${esc(requerimiento.fecha_est || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Total / Pendiente</span>
              <div class="ve-doc-field-ctrl"><strong>${requerimiento.cantidad} u.</strong> <span class="${pendTotal > 0 ? 'text-warn' : 'text-success'}">(Pendiente: ${pendTotal} u.)</span></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Entregas Registradas</span>
              <div class="ve-doc-field-ctrl">${entregas.length}</div>
            </div>
            ${requerimiento.observaciones ? `
            <div class="ve-doc-field ve-doc-field-full">
              <span class="ve-doc-field-label">Observaciones</span>
              <div class="ve-doc-field-ctrl">${esc(requerimiento.observaciones)}</div>
            </div>` : ''}
          </div>
          <div class="ve-doc-totals-wrap">
            <div class="ve-doc-totals">
              <div class="ve-doc-totals-row ve-doc-totals-total"><span>Costo total de insumos:</span><strong>${fmtMoney(totalCosto)}</strong></div>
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
      entidadTipo: 'requerimiento',
      entidadId: id,
      titulo: `Requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`}`,
      record: requerimiento,
    },
    onAfterMount: (container) => {
      const detalleRows = (lineas || []).map(l => {
        const p = pendMap.get(Number(l.producto_id));
        return {
          ...l,
          pendiente: p ? p.pendiente : l.cantidad,
        };
      });
      renderSpreadsheetTable(container.querySelector('#requerimiento-detalle-sheet'), {
        rows: detalleRows,
        emptyText: 'Este requerimiento no tiene líneas.',
        compact: true,
        pasteEnabled: false,
        showDirty: false,
        copyActions: {
          image: true,
          text: true,
          title: `Requerimiento #${requerimiento.requerimiento} — ${requerimiento.plantilla_nombre || ''}`,
          subtitle: `Fecha: ${requerimiento.fecha || '-'} · Entrega estimada: ${requerimiento.fecha_est || '-'} · Cliente: ${requerimiento.contacto_nombre || '-'} · Estado: ${requerimiento.estado || '-'} · Total: ${requerimiento.cantidad} u. · Pendiente: ${pendTotal} u.`,
        },
        exportFilename: `requerimiento_${requerimiento.requerimiento}_detalle.csv`,
        columns: [
          {
            key: 'sku',
            label: 'Código',
            type: 'readonly',
            nowrap: true,
            width: 110,
            render: (l) => l.sku ? `<code>${esc(l.sku)}</code>` : '<span class="muted">—</span>',
          },
          {
            key: 'producto_nombre',
            label: 'Producto',
            type: 'readonly',
            render: (l) => {
              const nombre = l.producto_nombre || l.combinacion || '-';
              const detalle = l.combinacion && l.combinacion !== nombre ? l.combinacion : '';
              return `<strong>${esc(nombre)}</strong>${detalle ? `<div class="muted text-sm">${esc(detalle)}</div>` : ''}`;
            },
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
            <td></td>
            <td><strong>Total</strong></td>
            <td class="num"><strong>${fmtNum(requerimiento.cantidad)}</strong></td>
            <td class="num"><strong>${fmtNum(pendTotal)}</strong></td>
          </tr>
        `,
      });

      renderSpreadsheetTable(container.querySelector('#requerimiento-snapshot-sheet'), {
        rows: snapshot,
        emptyText: 'Este requerimiento no tiene insumos cargados.',
        compact: true,
        pasteEnabled: false,
        showDirty: false,
        columns: [
          {
            key: 'comprado',
            label: 'Comprado',
            type: 'checkbox',
            align: 'center',
            editable: () => ![ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO].includes(requerimiento.estado),
            render: (item) => Number(item.comprado) === 1
              ? '<span class="badge badge-ok">Sí</span>'
              : '<span class="muted">No</span>',
          },
          { key: 'nombre', label: 'Producto / Insumo', type: 'readonly', render: (item) => `${esc(item.nombre)}` },
          { key: 'tipo', label: 'Tipo', type: 'readonly', render: (item) => badgeForTipo(item.tipo) },
          { key: 'categoria', label: 'Categoría', type: 'readonly', render: (item) => `<span class="badge badge-muted">${esc(item.categoria)}</span>` },
          { key: 'proveedor_nombre', label: 'Proveedor', type: 'readonly', render: (item) => (!item.proveedor_nombre && Number(item.faltante) > 0 && item.tipo !== TIPOS_PRODUCTO.SERVICIO) ? '<span class="badge badge-warn">Sin proveedor</span>' : esc(item.proveedor_nombre || '-') },
          { key: 'cantidad_requerida', label: 'Req. Exacto', type: 'readonly', align: 'right', nowrap: true, render: (item) => fmtNum(item.cantidad_requerida) },
          { key: 'stock_disponible', label: 'Stock disponible', type: 'readonly', align: 'right', nowrap: true, render: (item) => item.tipo === TIPOS_PRODUCTO.SERVICIO ? '-' : fmtNum(item.stock_disponible) },
          { key: 'faltante', label: 'Falta', type: 'readonly', align: 'right', nowrap: true, render: (item) => item.tipo === TIPOS_PRODUCTO.SERVICIO ? '-' : (Number(item.faltante) > 0 ? `<strong>${fmtNum(item.faltante)}</strong>` : '<span class="muted">0</span>') },
          { key: 'minimo_compra', label: 'Mín. Compra', type: 'readonly', align: 'right', nowrap: true, render: (item) => item.tipo === TIPOS_PRODUCTO.SERVICIO ? '-' : fmtNum(item.minimo_compra) },
          { key: 'cantidad_a_comprar', label: 'Lote de compra', type: 'readonly', align: 'right', nowrap: true, render: (item) => `<strong>${fmtNum(item.cantidad_a_comprar)}</strong>` },
          { key: 'udm', label: 'UdM', type: 'readonly', nowrap: true },
          { key: 'precio_unitario', label: 'Precio Unit.', type: 'readonly', align: 'right', nowrap: true, render: (item) => fmtMoney(item.precio_unitario) },
          { key: 'subtotal', label: 'Subtotal', type: 'readonly', align: 'right', nowrap: true, render: (item) => `<strong>${fmtMoney(item.subtotal)}</strong>` },
        ],
        tfootHtml: snapshot.length > 0 ? `
          <tr>
            <td colspan="12"><strong>Total de materiales y servicios</strong></td>
            <td class="num"><strong>${fmtMoney(totalCosto)}</strong></td>
          </tr>
        ` : '',
        onCellChange: async ({ row, key, value }) => {
          if (key !== 'comprado') return;
          try {
            await api(`/api/requerimiento-insumos/${row.id}`, {
              method: 'PUT',
              body: JSON.stringify({ comprado: Boolean(Number(value)) }),
            });
            toast(Number(value) ? 'Marcado como comprado' : 'Desmarcado');
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });

      renderDataTable(container.querySelector('#requerimiento-entregas-table'), {
        rows: entregas,
        selectable: false,
        paginate: false,
        emptyText: 'Aún no se registraron entregas para este requerimiento.',
        columns: [
          { label: 'Entrega #', render: e => `#${esc(e.nro_entrega)}` },
          { label: 'Fecha', render: e => esc(e.fecha || '-') },
          { label: 'Total', align: 'right', render: e => `<strong>${esc(e.total)}</strong>` },
          { label: 'Observaciones', render: e => `<span class="muted">${esc(e.observaciones || '-')}</span>` },
        ],
      });

      container.querySelector('#btn-export-snapshot')?.addEventListener('click', () => {
        const header = ['Producto', 'Categoria', 'Proveedor', 'Requerido', 'StockDisponible', 'Falta', 'MinimoCompra', 'LoteCompra', 'UdM', 'PrecioUnitario', 'Subtotal', 'Comprado'];
        const lines = [header.join(',')];
        for (const s of snapshot) {
          lines.push([
            `"${(s.nombre || '').replace(/"/g, '""')}"`,
            `"${(s.categoria || '').replace(/"/g, '""')}"`,
            `"${(s.proveedor_nombre || '').replace(/"/g, '""')}"`,
            s.cantidad_requerida,
            s.stock_disponible ?? '',
            s.faltante ?? '',
            s.minimo_compra,
            s.cantidad_a_comprar,
            `"${s.udm}"`,
            s.precio_unitario,
            s.subtotal,
            s.comprado ? 'SI' : 'NO',
          ].join(','));
        }
        downloadCSV(lines.join('\n'), `requerimiento_${requerimiento.requerimiento}_insumos.csv`);
      });
    },
  });
}
