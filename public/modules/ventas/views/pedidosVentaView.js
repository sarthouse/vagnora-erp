import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showConfirmModal, showFormModal } from '../../../lib/engine/index.js';

/**
 * Pedidos de venta internos (§41): lista + detalle con remito y facturación
 * parciales por línea. La reserva de stock nace al crear el pedido.
 */
export async function renderPedidosVentaView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const [clientes, productos, ubicaciones] = await Promise.all([
    api('/api/contactos?es_cliente=1&limit=500').catch(() => []),
    api('/api/productos?se_vende=1').then((r) => (Array.isArray(r) ? r : (r?.items || []))).catch(() => []),
    api('/api/ubicaciones').catch(() => []),
  ]);
  const clientePorId = new Map((clientes || []).map((c) => [Number(c.id), c.nombre || '']));

  const estadoBadge = (estado) => {
    if (estado === 'Abierto') return '<span class="badge badge-warn">Abierto</span>';
    if (estado === 'Cerrado') return '<span class="badge badge-ok">Cerrado</span>';
    return '<span class="badge badge-danger">Anulado</span>';
  };

  let pedidoAbierto = null;

  const leerCantidades = (card, clase) => [...card.querySelectorAll(`.pv-${clase}`)]
    .map((inp) => ({ item_id: Number(inp.dataset.itemId), cantidad: Number(inp.value || 0) }))
    .filter((c) => c.item_id > 0 && c.cantidad > 0);

  const abrirDetalle = async (id) => {
    const pedido = await api(`/api/pedidos-venta/${id}`).catch(() => null);
    if (!pedido) { toast('No se pudo cargar el pedido.', true); return; }
    pedidoAbierto = pedido;
    const card = root.querySelector('#pv-detalle-card');
    if (card) card.hidden = false;
    root.querySelector('#pv-detalle-titulo').innerHTML = `${esc(pedido.numero || `Pedido #${pedido.id}`)} ${estadoBadge(pedido.estado)}`;
    root.querySelector('#pv-detalle-sub').textContent =
      `${clientePorId.get(Number(pedido.contacto_id)) || pedido.contacto_nombre || ''} · ${fmtDate(pedido.fecha)}${pedido.etiqueta ? ` · ${pedido.etiqueta}` : ''} · Pendiente facturar ${pedido.pendiente_facturar} · Pendiente remitir ${pedido.pendiente_remitir}`;
    const editable = pedido.estado === 'Abierto';
    root.querySelector('#pv-remitir').disabled = !editable;
    root.querySelector('#pv-facturar').disabled = !editable;
    root.querySelector('#pv-facturar-entrega').disabled = !editable;
    renderDataTable(root.querySelector('#pv-detalle-lineas'), {
      rows: pedido.items || [],
      emptyText: 'El pedido no tiene líneas.',
      columns: [
        { label: 'Descripción', render: r => esc(r.descripcion || '—') },
        { label: 'Cantidad', align: 'right', render: r => esc(String(r.cantidad)) },
        { label: 'Facturada', align: 'right', render: r => esc(String(r.cantidad_facturada ?? 0)) },
        { label: 'Remitida', align: 'right', render: r => esc(String(r.cantidad_remitida ?? 0)) },
        { label: 'Precio', align: 'right', render: r => esc(fmtMoney(r.precio_unitario || 0)) },
        {
          label: 'A remitir', align: 'right',
          render: r => editable
            ? `<input type="number" min="0" step="any" class="input pv-remitir-cant" data-item-id="${esc(r.id)}" value="${esc(r.cantidad - (r.cantidad_remitida || 0))}" aria-label="Cantidad a remitir">`
            : '—',
        },
        {
          label: 'A facturar', align: 'right',
          render: r => editable
            ? `<input type="number" min="0" step="any" class="input pv-facturar-cant" data-item-id="${esc(r.id)}" value="${esc(r.cantidad - (r.cantidad_facturada || 0))}" aria-label="Cantidad a facturar">`
            : '—',
        },
      ],
    });
    card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const draw = async () => {
    const pedidos = await api('/api/pedidos-venta').catch(() => []);
    mountPageView(root, {
      title: 'Pedidos de venta',
      subtitle: 'Pedido → reserva de stock → remito y/o facturación parcial.',
      actions: [{ label: '+ Nuevo pedido', id: 'btn-pv-nuevo', primary: true }],
      bodyHtml: `
        <div class="card">
          <div class="card-header"><div><h2>Pedidos</h2><span class="muted text-sm">Al crear, el stock queda reservado en el depósito elegido.</span></div></div>
          <div id="pv-tabla"></div>
        </div>
        <div class="card mt-md" id="pv-detalle-card" hidden>
          <div class="card-header">
            <div><h2 id="pv-detalle-titulo">Detalle</h2><span class="muted text-sm" id="pv-detalle-sub"></span></div>
            <div class="actions">
              ${renderActionBtn({ icon: 'send', title: 'Armar mail', attrs: { id: 'pv-mail' } })}
              ${renderActionBtn({ icon: 'duplicate', title: 'Duplicar', attrs: { id: 'pv-duplicar' } })}
              ${renderActionBtn({ icon: 'confirm', title: 'Cerrar', attrs: { id: 'pv-cerrar' } })}
              ${renderActionBtn({ icon: 'history', title: 'Reabrir', attrs: { id: 'pv-reabrir' } })}
              ${renderActionBtn({ icon: 'cancel', title: 'Anular', variant: 'danger', attrs: { id: 'pv-anular' } })}
            </div>
          </div>
          <div id="pv-detalle-lineas"></div>
          <div class="actions mt-md">
            <button type="button" class="btn btn-sm" id="pv-remitir">Generar remito</button>
            <button type="button" class="btn btn-sm" id="pv-facturar">Facturar (sin entrega)</button>
            <button type="button" class="btn btn-sm btn-primary" id="pv-facturar-entrega">Facturar con entrega inmediata</button>
          </div>
        </div>`,
    });

    renderDataTable(root.querySelector('#pv-tabla'), {
      rows: pedidos || [],
      emptyText: 'Todavía no hay pedidos de venta.',
      columns: [
        { label: 'Número', render: r => esc(r.numero || `#${r.id}`) },
        { label: 'Cliente', render: r => esc(r.contacto_nombre || clientePorId.get(Number(r.contacto_id)) || '—') },
        { label: 'Fecha', render: r => esc(fmtDate(r.fecha)) },
        { label: 'Estado', render: r => estadoBadge(r.estado) },
        { label: 'Etiqueta', render: r => esc(r.etiqueta || '—') },
        { label: 'Pend. facturar', align: 'right', render: r => esc(String(r.pendiente_facturar ?? 0)) },
        { label: 'Pend. remitir', align: 'right', render: r => esc(String(r.pendiente_remitir ?? 0)) },
        { label: 'Total', align: 'right', render: r => esc(fmtMoney(r.total || 0)) },
        {
          label: 'Acciones', align: 'right',
          render: r => `<div class="actions">${renderActionBtn({ icon: 'view', title: 'Ver detalle', attrs: { 'data-pv-abrir': String(r.id) } })}</div>`,
        },
      ],
    });
    root.querySelectorAll('[data-pv-abrir]').forEach((btn) => btn.addEventListener('click', () => abrirDetalle(Number(btn.dataset.pvAbrir))));

    const refrescar = async () => { await draw(); if (pedidoAbierto?.id) await abrirDetalle(pedidoAbierto.id); };

    root.querySelector('#pv-remitir')?.addEventListener('click', async () => {
      if (!pedidoAbierto) return;
      const cantidades = leerCantidades(root, 'remitir-cant');
      if (!cantidades.length) { toast('Indicá al menos una cantidad a remitir.', true); return; }
      try {
        await api(`/api/pedidos-venta/${pedidoAbierto.id}/remito`, { method: 'POST', body: { cantidades } });
        toast('Remito generado: el stock ya salió del depósito.');
        await refrescar();
      } catch (err) { toast(err.message, true); }
    });

    const facturar = async (entregaInmediata) => {
      if (!pedidoAbierto) return;
      const cantidades = leerCantidades(root, 'facturar-cant');
      if (!cantidades.length) { toast('Indicá al menos una cantidad a facturar.', true); return; }
      try {
        const res = await api(`/api/pedidos-venta/${pedidoAbierto.id}/facturar`, { method: 'POST', body: { cantidades, entrega_inmediata: entregaInmediata } });
        toast(`Venta creada (${res?.venta_id ? `#${res.venta_id}` : 'ver comprobantes'}).`);
        await refrescar();
      } catch (err) { toast(err.message, true); }
    };
    root.querySelector('#pv-facturar')?.addEventListener('click', () => facturar(false));
    root.querySelector('#pv-facturar-entrega')?.addEventListener('click', () => facturar(true));

    root.querySelector('#pv-duplicar')?.addEventListener('click', async () => {
      if (!pedidoAbierto) return;
      try {
        const nuevo = await api(`/api/pedidos-venta/${pedidoAbierto.id}/duplicar`, { method: 'POST', body: {} });
        toast(`Pedido duplicado: ${nuevo?.numero || ''}`);
        pedidoAbierto = nuevo || pedidoAbierto;
        await draw();
        if (nuevo?.id) await abrirDetalle(nuevo.id);
      } catch (err) { toast(err.message, true); }
    });
    root.querySelector('#pv-cerrar')?.addEventListener('click', async () => {
      if (!pedidoAbierto) return;
      try { await api(`/api/pedidos-venta/${pedidoAbierto.id}/cerrar`, { method: 'POST', body: {} }); toast('Pedido cerrado (reserva liberada).'); await refrescar(); }
      catch (err) { toast(err.message, true); }
    });
    root.querySelector('#pv-reabrir')?.addEventListener('click', async () => {
      if (!pedidoAbierto) return;
      try { await api(`/api/pedidos-venta/${pedidoAbierto.id}/reabrir`, { method: 'POST', body: {} }); toast('Pedido reabierto.'); await refrescar(); }
      catch (err) { toast(err.message, true); }
    });
    root.querySelector('#pv-anular')?.addEventListener('click', async () => {
      if (!pedidoAbierto) return;
      const ok = await showConfirmModal({ title: 'Anular pedido', message: `¿Anulás el pedido ${pedidoAbierto.numero || `#${pedidoAbierto.id}`}? Se libera la reserva de stock.`, confirmText: 'Anular' });
      if (!ok) return;
      try { await api(`/api/pedidos-venta/${pedidoAbierto.id}/anular`, { method: 'POST', body: {} }); toast('Pedido anulado.'); await refrescar(); }
      catch (err) { toast(err.message, true); }
    });
    root.querySelector('#pv-mail')?.addEventListener('click', async () => {
      if (!pedidoAbierto) return;
      try {
        const mail = await api(`/api/pedidos-venta/${pedidoAbierto.id}/mail`);
        const href = `mailto:${encodeURIComponent(mail.para || '')}?subject=${encodeURIComponent(mail.asunto || '')}&body=${encodeURIComponent(mail.cuerpo || '')}`;
        window.open(href, '_self');
      } catch (err) { toast(err.message, true); }
    });

    root.querySelector('#btn-pv-nuevo')?.addEventListener('click', () => {
      showFormModal({
        title: 'Nuevo pedido de venta',
        submitText: 'Crear pedido (reservar stock)',
        size: 'md',
        initialState: { contacto_id: '', ubicacion_stock_id: '', etiqueta: '', observaciones: '' },
        fields: [
          {
            name: 'contacto_id', label: 'Cliente', type: 'select', required: true,
            options: [{ value: '', label: 'Seleccioná un cliente' }, ...(clientes || []).map((c) => ({ value: String(c.id), label: c.nombre || `Cliente #${c.id}` }))],
          },
          {
            name: 'ubicacion_stock_id', label: 'Depósito de reserva', type: 'select',
            options: [{ value: '', label: 'Depósito habitual' }, ...(ubicaciones || []).map((u) => ({ value: String(u.id), label: `${u.codigo || ''} ${u.nombre || ''}`.trim() }))],
          },
          { name: 'etiqueta', label: 'Etiqueta', type: 'text', placeholder: 'Ej: retira en sucursal' },
          { name: 'observaciones', label: 'Observaciones', type: 'textarea' },
        ],
        onMount: (el, _cleanup, state) => {
          const form = el.querySelector('form');
          if (!form) return;
          const host = document.createElement('div');
          host.className = 'mt-md';
          host.innerHTML = `
            <div class="mb-sm"><span>Líneas del pedido</span></div>
            <div class="pv-items"></div>
            <button type="button" class="btn btn-secondary btn-sm mt-sm">Agregar línea</button>`;
          form.insertAdjacentElement('afterend', host);
          const lista = host.querySelector('.pv-items');
          const opcionesProducto = (sel) => (productos || []).map((p) => {
            const precio = Number(p.precio || 0);
            return `<option value="${p.id}" data-precio="${precio}" ${Number(p.id) === Number(sel) ? 'selected' : ''}>${esc(p.nombre || `Producto #${p.id}`)}${precio > 0 ? ` · ${fmtMoney(precio)}` : ''}</option>`;
          }).join('');
          const leerLineas = () => [...lista.querySelectorAll('[data-pv-item]')].map((fila) => ({
            producto_id: Number(fila.querySelector('.pv-item-producto')?.value || 0),
            cantidad: Number(fila.querySelector('.pv-item-cantidad')?.value || 0),
            precio_unitario: Number(fila.querySelector('.pv-item-precio')?.value || 0),
            alicuota_iva: Number(fila.querySelector('.pv-item-iva')?.value || 0),
          })).filter((l) => l.producto_id > 0 && l.cantidad > 0);
          const agregarFila = (item = {}) => {
            const fila = document.createElement('div');
            fila.className = 'form-row mb-sm';
            fila.dataset.pvItem = '';
            fila.innerHTML = `
              <select class="input pv-item-producto" aria-label="Producto">${opcionesProducto(item.producto_id)}</select>
              <input type="number" class="input pv-item-cantidad" aria-label="Cantidad" min="0.01" step="any" value="${esc(item.cantidad ?? 1)}">
              <input type="number" class="input pv-item-precio" aria-label="Precio unitario" min="0" step="0.01" value="${esc(item.precio_unitario ?? 0)}">
              <input type="number" class="input pv-item-iva" aria-label="Alícuota IVA %" min="0" step="0.5" value="${esc(item.alicuota_iva ?? 0)}">
              <button type="button" class="btn btn-sm pv-item-quitar">Quitar</button>`;
            fila.querySelector('.pv-item-producto')?.addEventListener('change', (e) => {
              const opt = e.target.selectedOptions?.[0];
              const precioInp = fila.querySelector('.pv-item-precio');
              if (precioInp && opt?.dataset.precio) precioInp.value = opt.dataset.precio;
            });
            fila.querySelector('.pv-item-quitar')?.addEventListener('click', () => fila.remove());
            lista.appendChild(fila);
          };
          host.querySelector('.btn')?.addEventListener('click', () => agregarFila());
          agregarFila();
          state._leerLineasPedidoVenta = leerLineas;
        },
        onSubmit: async (data) => {
          const lineas = data._leerLineasPedidoVenta ? data._leerLineasPedidoVenta() : [];
          if (!lineas.length) { toast('Agregá al menos una línea con cantidad mayor a 0.', true); return false; }
          try {
            await api('/api/pedidos-venta', {
              method: 'POST',
              body: {
                contacto_id: Number(data.contacto_id || 0),
                ubicacion_stock_id: data.ubicacion_stock_id ? Number(data.ubicacion_stock_id) : null,
                etiqueta: data.etiqueta || '',
                observaciones: data.observaciones || '',
                lineas,
              },
            });
            toast('Pedido creado: el stock quedó reservado.');
            await draw();
            return true;
          } catch (err) { toast(err.message, true); return false; }
        },
      });
    });
  };

  await draw();
}
