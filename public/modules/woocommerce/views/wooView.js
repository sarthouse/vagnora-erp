import { api, toast } from '../../../lib/api.js';
import { ETIQUETAS_ESTADO_PEDIDO_WOO, ESTADOS_PEDIDO_WOO_VENTA_DEFAULT, ESTADOS_PEDIDO_WOO_VENTA_PERMITIDOS } from '../../../lib/ssotConstants.js';
import { esc, exportRowsToCSV, fmtMoney, fmtNum, fmtDateAr } from '../../../lib/format.js';
import { renderActionBtn } from '../../../lib/icons.js';
import { mountCombobox, cleanupOrphanComboMenus } from '../../../lib/autocomplete.js';
import {
  mountPageView,
  renderSpreadsheetTable,
  renderDataTable,
  renderKpiStrip,
  createModal,
  showConfirmModal,
  showPromptModal,
  showFormModal,
  renderComboFlowChart,
  renderFilterBar,
} from '../../../lib/engine/index.js';

function renderOrderBadges(r) {
  const parts = [];
  if (Number(r.has_backorder) === 1) parts.push('<span class="badge badge-warn">Reserva / Backorder</span>');
  if (Number(r.es_mock) === 1 && String(r.sync_estado || '').toLowerCase() !== 'mock') parts.push('<span class="badge badge-info">PRUEBA</span>');
  if (Number(r.es_historico) === 1 && String(r.sync_estado || '').toLowerCase() !== 'historico') parts.push('<span class="badge">HISTÓRICO</span>');
  return parts.join(' ');
}

function wooProductStatusLabel(status) {
  const s = String(status || '').toLowerCase();
  const map = {
    publish: 'Publicado',
    draft: 'Borrador',
    pending: 'Pendiente',
    private: 'Privado',
    future: 'Programado',
    trash: 'Papelera',
  };
  return map[s] || status || '—';
}

function wooProductStatusBadge(status) {
  const s = String(status || '').toLowerCase();
  const cls = s === 'publish' ? 'badge badge-ok'
    : s === 'draft' ? 'badge badge-warn'
    : s === 'private' ? 'badge'
    : s === 'pending' ? 'badge badge-info'
    : s === 'trash' ? 'badge badge-danger'
    : 'badge';
  return `<span class="${cls}">${esc(wooProductStatusLabel(s))}</span>`;
}

const ETIQUETAS_ESTADO_PEDIDO_WOO_VIEW = { ...ETIQUETAS_ESTADO_PEDIDO_WOO, 'checkout-draft': 'Borrador de pago' };

function wooOrderStatusLabel(status) {
  const key = String(status || '').toLowerCase();
  return ETIQUETAS_ESTADO_PEDIDO_WOO_VIEW[key] || status || '—';
}

function wooSyncEstadoLabel(status) {
  const map = {
    pendiente: 'Pendiente',
    procesado: 'Procesado',
    error: 'Error',
    historico: 'Histórico',
    mock: 'Prueba',
  };
  const key = String(status || '').toLowerCase();
  return map[key] || status || '—';
}

function wooOrderStatusBadge(status) {
  const s = String(status || '').toLowerCase();
  const cls = s === 'completed' ? 'badge badge-ok'
    : s === 'processing' ? 'badge badge-info'
    : (s === 'on-hold' || s === 'pending') ? 'badge badge-warn'
    : (s === 'cancelled' || s === 'failed' || s === 'refunded' || s === 'trash') ? 'badge badge-danger'
    : 'badge';
  return `<span class="${cls}">${esc(wooOrderStatusLabel(s))}</span>`;
}

function wooSyncEstadoBadge(status) {
  const s = String(status || '').toLowerCase();
  const cls = s === 'procesado' ? 'badge badge-ok'
    : s === 'pendiente' ? 'badge badge-warn'
    : s === 'error' ? 'badge badge-danger'
    : s === 'mock' ? 'badge badge-info'
    : 'badge';
  return `<span class="${cls}">${esc(wooSyncEstadoLabel(s))}</span>`;
}

function wooTipoProductoLabel(tipo) {
  const map = {
    simple: 'Simple',
    variable: 'Variable',
    variation: 'Variación',
  };
  const key = String(tipo || '').toLowerCase();
  return map[key] || tipo || '—';
}

function parseJsonSafe(raw, fallback = {}) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function getWooOrderBilling(r) {
  return parseJsonSafe(r.billing_json, {});
}

function getWooOrderShipping(r) {
  return parseJsonSafe(r.shipping_json, {});
}

function getWooOrderCliente(r) {
  if (r.contacto_nombre) return r.contacto_nombre;
  const b = getWooOrderBilling(r);
  const s = getWooOrderShipping(r);
  return [b.first_name, b.last_name].filter(Boolean).join(' ')
    || b.company
    || [s.first_name, s.last_name].filter(Boolean).join(' ')
    || b.email
    || '—';
}

function getWooOrderDireccion(r) {
  const b = getWooOrderBilling(r);
  const s = getWooOrderShipping(r);
  const shippingAddr = [s.address_1, s.address_2, s.city, s.state, s.postcode].filter(Boolean).join(', ');
  const billingAddr = [b.address_1, b.address_2, b.city, b.state, b.postcode].filter(Boolean).join(', ');
  return shippingAddr || billingAddr || '—';
}

function getWooOrderItems(r) {
  if (r.items_texto) return r.items_texto;
  const raw = parseJsonSafe(r.raw_json, {});
  const items = Array.isArray(raw.line_items) ? raw.line_items : [];
  if (items.length === 0) return '—';
  const first = items[0]?.name || items[0]?.sku || 'Ítem';
  return items.length > 1 ? `${first} +${items.length - 1}` : first;
}

export async function renderWooPedidoDetalleView(params) {
  const root = document.getElementById('app-view');
  if (!root) return;
  const id = Number(params?.id);
  let det = null;
  try {
    det = await api(`/api/woo/pedidos/${id}`);
  } catch (err) {
    mountPageView(root, {
      title: 'Pedido WooCommerce',
      subtitle: 'Detalle del pedido',
      bodyHtml: `<div class="card"><div class="card-body"><p>${esc(err.message || 'No se pudo cargar el pedido.')}</p><p><a href="/woo" data-link class="link-primary">Volver a WooCommerce</a></p></div></div>`,
    });
    return;
  }
  const billing = det.billing || {};
  const shipping = det.shipping || {};
  const transitions = Array.isArray(det.allowed_transitions) ? det.allowed_transitions : [];
  const allStatuses = [...new Set([det.status, ...transitions].filter(Boolean))];

  mountPageView(root, {
    title: `Pedido WooCommerce #${esc(det.order_number || det.woo_id)}`,
    subtitle: 'Estado del pedido en WooCommerce y en el ERP.',
    bodyHtml: `
      <p class="mb-md"><a href="/woo" data-link class="link-primary">← Volver a pedidos</a></p>
      <div class="modal-stack">
        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Resumen</strong>
              <div class="muted text-sm">Estado del pedido en WooCommerce y en el ERP.</div>
            </div>
            <div class="detail-badges">
              ${wooOrderStatusBadge(det.status)}
              ${wooSyncEstadoBadge(det.sync_estado)}
              ${renderOrderBadges(det)}
            </div>
          </div>
          <div class="form-grid">
            <div><div class="muted text-sm">Fecha</div><div>${esc(String(det.date_created || '').slice(0, 16).replace('T', ' ') || '—')}</div></div>
            <div><div class="muted text-sm">Total</div><div><strong>${fmtMoney(det.total)}</strong></div></div>
            <div><div class="muted text-sm">Pago</div><div>${esc(det.payment_method_title || det.payment_method || '—')}</div>${(Array.isArray(det.mp_payment_ids) && det.mp_payment_ids.length) ? `<div class="text-sm muted">Mercado Pago: ${det.mp_payment_ids.map(id => esc(String(id))).join(', ')}</div>` : (det.mp_payment_id ? `<div class="text-sm muted">Mercado Pago: ${esc(String(det.mp_payment_id))}</div>` : '')}</div>
            <div><div class="muted text-sm">Venta ERP</div><div>${det.venta_id ? `<a href="/ventas/${det.venta_id}" data-link class="link-primary">${esc(det.venta_numero || ('#' + det.venta_id))}</a>` : '—'}</div></div>
            <div><div class="muted text-sm">Cobro ERP</div><div>${det.cobro_id ? `<a href="/tesoreria/cobros" data-link class="link-primary">${esc(det.cobro_numero || ('#' + det.cobro_id))}</a>` : '—'}</div></div>
          </div>
        </div>

        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Estado del pedido</strong>
              <div class="muted text-sm">Actualizá el estado local y, si querés, sincronizalo con WooCommerce.</div>
            </div>
          </div>
          <div class="form-grid">
            <label>Nuevo estado
              <select id="woo-det-status" class="input">
                ${allStatuses.map(st => `<option value="${esc(st)}" ${st === det.status ? 'selected' : ''}>${esc(wooOrderStatusLabel(st))}</option>`).join('')}
              </select>
            </label>
            <div>
              <div class="muted text-sm">Acciones</div>
              <div class="actions">
                <label class="switch-field text-sm"><input type="checkbox" id="woo-det-sync-woo" /><span>Sincronizar con WooCommerce</span></label>
                <button type="button" class="btn btn-primary" id="woo-det-save-status">Actualizar estado</button>
                ${det.venta_id ? `<a href="/ventas/${det.venta_id}" data-link class="btn btn-secondary">Abrir venta ${esc(det.venta_numero || '')}</a><button type="button" class="btn btn-secondary" id="woo-det-desvincular">Marcar no facturado</button>` : `<button type="button" class="btn btn-secondary" id="woo-det-crear-venta">Crear venta…</button>`}
                ${Number(det.reserva_operacion_id) ? `<button type="button" class="btn btn-secondary" id="woo-det-liberar-reserva">Liberar reserva</button>` : ''}
              </div>
            </div>
          </div>
        </div>

        ${Number(det.es_historico) === 1 ? `
          <div class="card card-flat">
            <strong>Pedido histórico</strong>
            <div class="muted text-sm mt-1">Es anterior a la fecha de corte configurada. Se guarda para consulta y analítica, pero no generó venta, cobro ni movimiento de stock.</div>
          </div>` : ''}
        ${Number(det.es_mock) === 1 ? `
          <div class="card card-flat">
            <strong>Pedido de prueba</strong>
            <div class="muted text-sm mt-1">Se cargó en modo simulación y no afecta ventas, cobros ni stock.</div>
          </div>` : ''}

        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Cliente y direcciones</strong>
              <div class="muted text-sm">Datos de facturación y envío recibidos desde WooCommerce.</div>
            </div>
          </div>
          <div class="form-grid">
            <div>
              <div class="muted text-sm">Facturación</div>
              <div><strong>${esc([billing.first_name, billing.last_name].filter(Boolean).join(' ') || det.contacto_nombre || '—')}</strong></div>
              <div class="text-sm">${esc(billing.email || '—')} · ${esc(billing.phone || '—')}</div>
              <div class="text-sm muted">${esc([billing.address_1, billing.address_2, billing.city, billing.state, billing.postcode].filter(Boolean).join(', ') || '—')}</div>
            </div>
            <div>
              <div class="muted text-sm">Envío</div>
              <div><strong>${esc([shipping.first_name, shipping.last_name].filter(Boolean).join(' ') || '—')}</strong></div>
              <div class="text-sm muted">${esc([shipping.address_1, shipping.address_2, shipping.city, shipping.state, shipping.postcode].filter(Boolean).join(', ') || 'Igual a facturación')}</div>
            </div>
          </div>
        </div>

        ${det.sync_error ? `<div class="card card-flat"><strong>Aviso de sincronización</strong><div class="text-sm mt-1">${esc(det.sync_error)}</div></div>` : ''}

        ${(() => {
          const mapaMeta = new Map((det.meta_data || []).map(m => [String(m.key || '').toLowerCase(), String(m.value ?? '').trim()]));
          const buscarMeta = (...claves) => claves.map(k => mapaMeta.get(k)).find(v => v && v !== '(none)') || '';
          const filasAtrib = [
            ['Origen (UTM source)', buscarMeta('_wc_order_attribution_utm_source', 'utm_source')],
            ['Medio (UTM medium)', buscarMeta('_wc_order_attribution_utm_medium', 'utm_medium')],
            ['Campaña (UTM campaign)', buscarMeta('_wc_order_attribution_utm_campaign', 'utm_campaign')],
            ['Click ID', buscarMeta('ctwa_clid', 'fbclid', 'gclid', 'ttclid', 'msclkid')],
          ].filter(([, v]) => v);
          return filasAtrib.length ? `<div class="card card-flat"><strong>Atribución</strong><div class="form-grid mt-sm">${filasAtrib.map(([label, valor]) => `<div><div class="muted text-sm">${esc(label)}</div><div>${esc(valor)}</div></div>`).join('')}</div></div>` : '';
        })()}

        ${det.customer_note ? `<div class="card card-flat"><strong>Nota del cliente</strong><div class="text-sm mt-1">${esc(det.customer_note)}</div></div>` : ''}

        <div class="card card-flat">
          <div class="card-header">
            <div><strong>Ítems del pedido</strong><div class="muted text-sm">Productos recibidos en la orden.</div></div>
          </div>
          <div id="woo-det-items-sheet"></div>
        </div>

        <details class="card card-flat">
          <summary class="card-header"><strong>Metadatos importados (técnico)</strong></summary>
          <div id="woo-det-meta-sheet"></div>
        </details>

        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Notas del pedido</strong>
              <div class="muted text-sm">Consultar o enviar notas por la API de WooCommerce.</div>
            </div>
            <button type="button" class="btn btn-secondary" id="woo-det-load-notes">Consultar notas</button>
          </div>
          <div id="woo-det-notes-list" class="text-sm muted mb-3">Presioná "Consultar notas" para cargar el historial en vivo.</div>
          <div class="form-grid">
            <label>Nota
              <input type="text" id="woo-det-note-text" class="input" placeholder="Escribir nota..." />
            </label>
            <div>
              <div class="muted text-sm">Enviar</div>
              <div class="actions">
                <label class="switch-field text-sm"><input type="checkbox" id="woo-det-note-customer" /><span>Enviar al cliente (email)</span></label>
                <button type="button" class="btn btn-primary" id="woo-det-send-note">Enviar nota</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `,
  });

  const el = root;
  {

      renderSpreadsheetTable(el.querySelector('#woo-det-items-sheet'), {
        rows: det.line_items || [],
        compact: true,
        readOnly: true,
        columns: [
          { key: 'sku', label: 'SKU', width: 110 },
          { key: 'name', label: 'Producto en la tienda', width: 220 },
          {
            key: 'local_producto_id',
            label: 'Vinculado a',
            width: 170,
            render: it => it.local_producto_id
              ? `<span class="badge badge-ok">${esc(it.local_nombre || it.local_sku)}</span>`
              : '<span class="badge badge-warn">Sin mapear</span>',
          },
          { key: 'quantity', label: 'Cant.', width: 70, align: 'right', render: it => fmtNum(it.quantity) },
          { key: 'total', label: 'Total', width: 110, align: 'right', render: it => fmtMoney(it.total ?? it.subtotal) },
        ],
      });

      renderSpreadsheetTable(el.querySelector('#woo-det-meta-sheet'), {
        rows: (det.meta_data || []).map(m => ({
          key: m.key,
          value: typeof m.value === 'object' ? JSON.stringify(m.value) : String(m.value ?? ''),
        })),
        compact: true,
        readOnly: true,
        columns: [
          { key: 'key', label: 'Clave', width: 220 },
          { key: 'value', label: 'Valor', width: 420 },
        ],
      });

      el.querySelector('#woo-det-save-status')?.addEventListener('click', async () => {
        const status = el.querySelector('#woo-det-status')?.value;
        const sync_woo = Boolean(el.querySelector('#woo-det-sync-woo')?.checked);
        try {
          await api(`/api/woo/pedidos/${det.id}/estado`, { method: 'PUT', body: { status, sync_woo } });
          toast('Estado actualizado', 'success');
          await renderWooPedidoDetalleView(params);
        } catch (err) {
          toast(err.message || 'No se pudo cambiar el estado', 'error');
        }
      });

      // Generación revisable (§41): se revisan entrega, cobro y depósito
      // antes de crear la venta desde el pedido.
      const abrirRevisionVenta = async () => {
        const [ubicacionesRev, cuentasRev] = await Promise.all([
          api('/api/ubicaciones').catch(() => []),
          api('/api/tesoreria/cuentas').catch(() => []),
        ]);
        showFormModal({
          title: `Crear venta desde el pedido ${det.order_number || `#${det.id}`}`,
          submitText: 'Crear venta',
          size: 'md',
          initialState: { entrega_inmediata: 'si', registrar_cobro: 'si', ubicacion_stock_id: '', cuenta_cobro_id: '' },
          fields: [
            {
              name: 'entrega_inmediata', label: 'Entregar al facturar', type: 'select',
              options: [
                { value: 'si', label: 'Sí: confirmar la venta y entregar el stock' },
                { value: 'no', label: 'No: dejar la venta en Presupuesto (pendiente de entrega)' },
              ],
            },
            {
              name: 'registrar_cobro', label: 'Registrar el cobro', type: 'select',
              options: [
                { value: 'si', label: 'Sí, con la cuenta mapeada del método de pago' },
                { value: 'no', label: 'No registrar cobro ahora' },
              ],
            },
            {
              name: 'cuenta_cobro_id', label: 'Cuenta del cobro (vacío = mapeada)', type: 'select',
              options: [
                { value: '', label: 'Cuenta mapeada del método de pago' },
                ...(cuentasRev || []).map((c) => ({ value: String(c.id), label: `${c.nombre}${c.tipo ? ` (${c.tipo})` : ''}` })),
              ],
            },
            {
              name: 'ubicacion_stock_id', label: 'Depósito de entrega (vacío = el de la tienda)', type: 'select',
              options: [
                { value: '', label: 'Depósito configurado en la tienda' },
                ...(ubicacionesRev || []).filter((u) => ['interna', 'dedicada', '', null, undefined].includes(u.tipo)).map((u) => ({ value: String(u.id), label: u.parent_nombre ? `${u.parent_nombre} / ${u.nombre}` : u.nombre })),
              ],
            },
          ],
          onSubmit: async (data) => {
            try {
              const res = await api(`/api/woo/pedidos/${det.id}/crear-venta`, {
                method: 'POST',
                body: {
                  entrega_inmediata: data.entrega_inmediata === 'si',
                  registrar_cobro: data.registrar_cobro === 'si',
                  cuenta_cobro_id: data.cuenta_cobro_id ? Number(data.cuenta_cobro_id) : undefined,
                  ubicacion_stock_id: data.ubicacion_stock_id ? Number(data.ubicacion_stock_id) : undefined,
                },
              });
              if (res?.venta_id) {
                toast(res.created ? 'Venta creada desde el pedido' : 'El pedido ya tenía una venta vinculada', 'success');
                await renderWooPedidoDetalleView(params);
                return true;
              }
              if (res?.omitido_pago) {
                toast('Este pedido se paga con un método que no corresponde a esta tienda: lo factura la otra empresa.', 'error');
              } else {
                toast('El pedido quedó guardado sin facturar: revisá que su estado esté habilitado en Configuración.', 'error');
              }
              return false;
            } catch (err) {
              toast(err.message || 'No se pudo crear la venta', 'error');
              return false;
            }
          },
        });
      };

      el.querySelector('#woo-det-crear-venta')?.addEventListener('click', () => { abrirRevisionVenta(); });

      el.querySelector('#woo-det-desvincular')?.addEventListener('click', async () => {
        const ok = await showConfirmModal({ title: 'Marcar no facturado', message: 'Se desvincula la venta anulada de este pedido para poder re-facturarlo. ¿Continuar?', confirmText: 'Desvincular' });
        if (!ok) return;
        try {
          await api(`/api/woo/pedidos/${det.id}/desvincular-venta`, { method: 'POST', body: {} });
          toast('Pedido marcado no facturado: ya podés crear la venta otra vez.', 'success');
          await renderWooPedidoDetalleView(params);
        } catch (err) { toast(err.message || 'No se pudo desvincular', 'error'); }
      });

      el.querySelector('#woo-det-liberar-reserva')?.addEventListener('click', async () => {
        try {
          await api(`/api/woo/pedidos/${det.id}/liberar-reserva`, { method: 'POST', body: {} });
          toast('Reserva liberada.', 'success');
          await renderWooPedidoDetalleView(params);
        } catch (err) { toast(err.message || 'No se pudo liberar la reserva', 'error'); }
      });

      el.querySelector('#woo-det-load-notes')?.addEventListener('click', async () => {
        const listEl = el.querySelector('#woo-det-notes-list');
        try {
          const notes = await api(`/api/woo/pedidos/${det.id}/notes`);
          listEl.innerHTML = notes.length
            ? notes.map(n => `<div class="mb-1"><span class="badge">${n.customer_note ? 'Cliente' : 'Interna'}</span> <strong>${esc(String(n.date_created || '').slice(0, 16))}</strong>: ${esc(n.note)}</div>`).join('')
            : '<div class="muted">Sin notas registradas en WooCommerce.</div>';
        } catch (err) {
          toast(err.message || 'Error consultando notas', 'error');
        }
      });

      el.querySelector('#woo-det-send-note')?.addEventListener('click', async () => {
        const note = el.querySelector('#woo-det-note-text')?.value?.trim();
        const customer_note = Boolean(el.querySelector('#woo-det-note-customer')?.checked);
        if (!note) return;
        try {
          await api(`/api/woo/pedidos/${det.id}/notes`, { method: 'POST', body: { note, customer_note } });
          toast('Nota enviada a WooCommerce', 'success');
          el.querySelector('#woo-det-note-text').value = '';
          el.querySelector('#woo-det-load-notes')?.click();
        } catch (err) {
          toast(err.message || 'Error enviando nota', 'error');
        }
      });
  }
}

async function openWooProductoModal(id, localProductos, onDone) {
  const det = await api(`/api/woo/productos/${id}`);
  const vars = Array.isArray(det.variations) ? det.variations : [];
  const productoItems = (localProductos || []).map(p => ({
    value: String(p.id),
    label: p.nombre || `Producto #${p.id}`,
    sublabel: [p.sku, p.tipo].filter(Boolean).join(' · '),
    raw: p,
  }));

  const modal = createModal({
    title: `Producto WooCommerce · ${esc(det.name || '#' + det.woo_id)}`,
    size: 'lg',
    bodyHtml: `
      <div class="modal-stack">
        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Resumen</strong>
              <div class="muted text-sm">Datos principales traídos desde WooCommerce.</div>
            </div>
            <div class="detail-badges">
              ${wooProductStatusBadge(det.status)}
              <span class="badge">${esc(wooTipoProductoLabel(det.tipo))}</span>
              <span class="badge">Woo ID ${esc(det.woo_id)}</span>
            </div>
          </div>
          <div class="form-grid">
            <div><div class="muted text-sm">Nombre</div><div><strong>${esc(det.name || '—')}</strong></div></div>
            <div><div class="muted text-sm">SKU</div><div><code>${esc(det.sku || '—')}</code></div></div>
            <div><div class="muted text-sm">Precio normal</div><div>${fmtMoney(det.regular_price)}</div></div>
            <div><div class="muted text-sm">Precio oferta</div><div>${det.sale_price !== null && det.sale_price !== undefined ? fmtMoney(det.sale_price) : '—'}</div></div>
            <div><div class="muted text-sm">Stock Woo</div><div>${det.stock_quantity !== null && det.stock_quantity !== undefined ? fmtNum(det.stock_quantity) : '—'}</div></div>
            <div><div class="muted text-sm">Backorders</div><div>${esc(det.backorders || 'no')}</div></div>
          </div>
        </div>

        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Vínculo con ERP</strong>
              <div class="muted text-sm">Buscá un producto del ERP por nombre o SKU y vinculalo.</div>
            </div>
            <div>
              ${det.producto_id
                ? `<span class="badge badge-ok">Vinculado: ${esc(det.local_nombre || det.local_sku || `#${det.producto_id}`)}</span>`
                : '<span class="badge badge-warn">Sin vincular</span>'}
            </div>
          </div>
          <div class="form-grid">
            <label>Producto ERP
              <div id="woo-prod-link-combo"></div>
            </label>
            <div>
              <div class="muted text-sm">Acciones</div>
              <div class="actions">
                <button type="button" class="btn btn-primary" id="woo-prod-link-save">Vincular</button>
                ${det.producto_id ? `<button type="button" class="btn btn-secondary" id="woo-prod-unlink">Desvincular</button>` : ''}
                ${!det.producto_id ? `<button type="button" class="btn btn-secondary" id="woo-prod-import-one">Importar como nuevo</button>` : ''}
              </div>
            </div>
          </div>
        </div>

        ${vars.length > 0 ? `
        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Variaciones</strong>
              <div class="muted text-sm">${vars.length} variaciones importadas desde WooCommerce.</div>
            </div>
          </div>
          <div id="woo-prod-vars-sheet"></div>
        </div>` : ''}

        <div class="card card-flat">
          <div class="card-header">
            <div>
              <strong>Atributos</strong>
              <div class="muted text-sm">Atributos y opciones informadas por WooCommerce.</div>
            </div>
          </div>
          <div id="woo-prod-attrs-sheet"></div>
        </div>
      </div>
    `,
    footerHtml: '<button type="button" class="btn btn-secondary" data-modal-close>Cerrar</button>',
    onMount: (el) => {
      el.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', () => modal.close()));

      const combo = mountCombobox(el.querySelector('#woo-prod-link-combo'), {
        items: productoItems,
        value: det.producto_id ? String(det.producto_id) : '',
        placeholder: 'Buscar por nombre o SKU...',
      });

      if (vars.length > 0) {
        renderSpreadsheetTable(el.querySelector('#woo-prod-vars-sheet'), {
          rows: vars,
          compact: true,
          readOnly: true,
          columns: [
            { key: 'woo_id', label: 'N° en la tienda', width: 85 },
            { key: 'sku', label: 'SKU', width: 120 },
            { key: 'name', label: 'Variación', width: 220 },
            { key: 'local_nombre', label: 'En el sistema', width: 180 },
            { key: 'regular_price', label: 'Precio', width: 100, align: 'right', render: v => fmtMoney(v.regular_price) },
          ],
        });
      }

      renderSpreadsheetTable(el.querySelector('#woo-prod-attrs-sheet'), {
        rows: (det.attributes || []).map(a => ({
          name: a.name || a.atributo || '',
          options: Array.isArray(a.options) ? a.options.join(', ') : (a.option || ''),
        })),
        compact: true,
        readOnly: true,
        columns: [
          { key: 'name', label: 'Atributo', width: 180 },
          { key: 'options', label: 'Opciones', width: 420 },
        ],
      });

      el.querySelector('#woo-prod-link-save')?.addEventListener('click', async () => {
        const producto_id = Number(combo?.getValue?.() || 0);
        if (!producto_id) {
          toast('Seleccioná un producto del ERP', 'error');
          return;
        }
        try {
          await api(`/api/woo/productos/${det.id}/vincular`, { method: 'PUT', body: { producto_id } });
          toast('Producto vinculado con ERP', 'success');
          modal.close();
          if (onDone) await onDone();
        } catch (err) {
          toast(err.message || 'Error vinculando producto', 'error');
        }
      });

      el.querySelector('#woo-prod-unlink')?.addEventListener('click', async () => {
        try {
          await api(`/api/woo/productos/${det.id}/vincular`, { method: 'DELETE' });
          toast('Producto desvinculado', 'success');
          modal.close();
          if (onDone) await onDone();
        } catch (err) {
          toast(err.message || 'Error desvinculando producto', 'error');
        }
      });

      el.querySelector('#woo-prod-import-one')?.addEventListener('click', async () => {
        try {
          const res = await api(`/api/woo/productos/${det.id}/importar-erp`, { method: 'POST', body: {} });
          toast(`Producto importado al ERP (Plantilla #${res.plantilla_id})`, 'success');
          modal.close();
          if (onDone) await onDone();
        } catch (err) {
          toast(err.message || 'Error importando producto', 'error');
        }
      });
    },
  });
}

async function openMockImportModal(onDone) {
  const modal = createModal({
    title: 'Importar pedidos de ejemplo (Sin afectar stock ni contabilidad)',
    size: 'md',
    bodyHtml: `
      <p class="text-sm muted mb-2">Pegá un JSON con array de pedidos o un objeto <code>{ "pedidos": [...] }</code>.</p>
      <textarea id="woo-mock-json" class="input" rows="10" placeholder='{"pedidos": [...]}'></textarea>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="woo-mock-submit">Importar ejemplos</button>
    `,
    onMount: (el) => {
      el.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', () => modal.close()));
      el.querySelector('#woo-mock-submit')?.addEventListener('click', async () => {
        try {
          const raw = JSON.parse(el.querySelector('#woo-mock-json')?.value || '{}');
          const res = await api('/api/woo/pedidos/mock', { method: 'POST', body: raw });
          toast(`Pedidos de ejemplo importados (${res.count})`, 'success');
          modal.close();
          if (onDone) await onDone();
        } catch (err) {
          toast(err.message || 'JSON inválido o error en importación mock', 'error');
        }
      });
    },
  });
}

export async function renderWooView() {
  const root = document.getElementById('app-view');
  let anaDesde = '';
  let anaSerieDesde = '';
  let anaSerieHasta = '';
  let anaSerieMin = '0';
  let anaHasta = '';
  let anaAgrupacion = ['dia', 'semana', 'mes'].includes(localStorage.getItem('woo_ana_agrupacion')) ? localStorage.getItem('woo_ana_agrupacion') : 'dia';
  let anaDiasPreset = (() => { const v = localStorage.getItem('woo_ana_dias'); return v === null ? '30' : (['7', '14', '30', '60', '90', '180', ''].includes(v) ? v : '30'); })();
  let anaProdQ = '';
  let anaProdCat = '';
  let anaProdCatErp = '';
  let anaCurvaVentana = '90';
  let anaCurvaObjetivo = '45';
  let anaCurvaData = null;
  const selectedTiendaId = Number(new URLSearchParams(window.location.search).get('tienda_id') || localStorage.getItem('woo_tienda_id') || 0) || null;
  const loadFailed = (fallback) => (err) => {
    toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
    return fallback;
  };
  const qs = selectedTiendaId ? `?tienda_id=${selectedTiendaId}` : '';
  const qsAmp = selectedTiendaId ? `&tienda_id=${selectedTiendaId}` : '';

  const [
    tiendas,
    config,
    pedidos,
    analytics,
    productos,
    clientes,
    cupones,
    descuentos,
    metodosEnvio,
    metodosPago,
    logs,
    ubicaciones,
    listas,
    diarios,
    terminos,
    localProductos,
    localMetodosPago,
    cuentas,
    tiendasGlobales,
    categoriasWoo,
    erpCategorias,
  ] = await Promise.all([
    api('/api/woo/tiendas').catch(loadFailed([])),
    api(`/api/woo/config${qs}`).catch(loadFailed({})),
    api(`/api/woo/pedidos${qs}`).catch(loadFailed([])),
    api(`/api/woo/analytics?incluir_mock=0&agrupacion=${anaAgrupacion}${anaDiasPreset ? `&dias=${anaDiasPreset}` : ''}${qsAmp}`).catch(loadFailed({ kpis: {}, por_estado: [], top_productos: [], categorias_woo: [], por_envio: [], por_provincia: [], top_cupones: [], alertas: {} })),
    api(`/api/woo/productos${qs}`).catch(loadFailed([])),
    api(`/api/woo/clientes${qs}`).catch(loadFailed([])),
    api(`/api/woo/cupones${qs}`).catch(loadFailed([])),
    api(`/api/woo/descuentos${qs}`).catch(loadFailed([])),
    api(`/api/woo/metodos-envio${qs}`).catch(loadFailed([])),
    api(`/api/woo/metodos-pago${qs}`).catch(loadFailed([])),
    api(`/api/woo/logs${qs}`).catch(loadFailed([])),
    api('/api/ubicaciones').catch(loadFailed([])),
    api('/api/listas-precios').catch(loadFailed([])),
    api('/api/tesoreria/diarios').catch(loadFailed([])),
    api('/api/terminos-pago').catch(loadFailed([])),
    api('/api/productos').catch(loadFailed([])),
    api('/api/metodos-pago').catch(loadFailed([])),
    api('/api/tesoreria/cuentas').catch(loadFailed([])),
    api('/api/woo/tiendas-globales').catch(loadFailed([])),
    api(`/api/woo/categorias${qs}`).catch(loadFailed([])),
    api('/api/categorias').catch(loadFailed([])),
  ]);

  const prodOptions = [{ value: '', label: '— Sin mapear —' }].concat(
    (localProductos || []).map(p => ({ value: String(p.id), label: `${p.sku ? p.sku + ' · ' : ''}${p.nombre}` }))
  );
  const mpOptions = [{ value: '', label: '— Sin mapear —' }].concat(
    (localMetodosPago || []).map(m => ({ value: String(m.id), label: m.nombre }))
  );
  const cuentaOptions = [{ value: '', label: '— Sin mapear —' }].concat(
    (cuentas || []).map(c => ({ value: String(c.id), label: `${c.nombre}${c.tipo ? ' (' + c.tipo + ')' : ''}` }))
  );
  // Categorías ERP aplanadas con ruta completa (Padre / Hija) para el mapeo.
  const erpCatPath = (() => {
    const porId = new Map((erpCategorias || []).map(c => [Number(c.id), c]));
    const ruta = (c, vistos = new Set()) => {
      if (!c || vistos.has(Number(c.id))) return String(c?.nombre || '');
      vistos.add(Number(c.id));
      const padre = porId.get(Number(c.padre_id ?? c.padre));
      const mia = String(c.nombre || '');
      return padre ? `${ruta(padre, vistos)} / ${mia}` : mia;
    };
    return ruta;
  })();
  const erpCatOptions = [{ value: '', label: '— Sin mapear —' }].concat(
    [...(erpCategorias || [])]
      .map(c => ({ value: String(c.id), label: erpCatPath(c) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es'))
  );

  const analiticaHtml = `
    <div id="woo-analytics-kpis" class="mb-3"></div>
    <div class="ana-toolbar ve-toolbar-actions mb-3">
      <label class="text-sm">Período
        <select id="woo-ana-dias" aria-label="Período rápido">
          <option value="7" ${anaDiasPreset === '7' ? 'selected' : ''}>Últimos 7 días</option>
          <option value="14" ${anaDiasPreset === '14' ? 'selected' : ''}>Últimos 14 días</option>
          <option value="30" ${anaDiasPreset === '30' ? 'selected' : ''}>Últimos 30 días</option>
          <option value="60" ${anaDiasPreset === '60' ? 'selected' : ''}>Últimos 60 días</option>
          <option value="90" ${anaDiasPreset === '90' ? 'selected' : ''}>Últimos 90 días</option>
          <option value="180" ${anaDiasPreset === '180' ? 'selected' : ''}>Últimos 180 días</option>
          <option value="" ${anaDiasPreset === '' ? 'selected' : ''}>Personalizado</option>
        </select>
      </label>
      <label class="text-sm">Segmentar por
        <select id="woo-ana-agrupacion" aria-label="Segmentar evolución por">
          <option value="dia" ${anaAgrupacion === 'dia' ? 'selected' : ''}>Día</option>
          <option value="semana" ${anaAgrupacion === 'semana' ? 'selected' : ''}>Semana</option>
          <option value="mes" ${anaAgrupacion === 'mes' ? 'selected' : ''}>Mes</option>
        </select>
      </label>
      <label class="text-sm">Desde <input type="date" id="woo-ana-desde" value="${esc(anaDesde)}" aria-label="Fecha desde" /></label>
      <label class="text-sm">Hasta <input type="date" id="woo-ana-hasta" value="${esc(anaHasta)}" aria-label="Fecha hasta" /></label>
      <label class="switch-field text-sm"><input type="checkbox" id="woo-ana-incluir-mock" /><span>Incluir pedidos de ejemplo</span></label>
      <button type="button" class="btn btn-secondary" id="woo-ana-refresh">Actualizar Analítica</button>
    </div>
    <div id="woo-ana-chart" class="mb-3"></div>
    <div class="card mb-3">
      <div class="card-header">
        <div>
          <h2>Alertas Operativas</h2>
          <span class="muted text-sm">Reservas/backorders, errores de sincronización y SKUs sin vínculo en ERP. Sin fechas se muestran los últimos 30 días con datos.</span>
        </div>
      </div>
      <div id="woo-analytics-alerts" class="actions">
        <span class="badge badge-warn">Backorder / Reserva: ${analytics.alertas?.backorder_count || 0}</span>
        <span class="badge badge-danger">Errores de sync: ${analytics.alertas?.error_count || 0}</span>
        <span class="badge badge-warn">Sin cobro asociado: ${analytics.alertas?.sin_cobro_count || 0}</span>
        <span class="badge">SKUs sin mapear: ${analytics.alertas?.skus_sin_mapear_count || 0}</span>
      </div>
    </div>
    <div class="card mb-3">
      <div class="card-header"><h3 id="woo-ana-serie-title">Detalle diario</h3></div>
      <div class="ve-toolbar-actions mb-md">
        <label class="text-sm">Desde <input type="date" id="woo-ana-serie-desde" aria-label="Fecha desde" /></label>
        <label class="text-sm">Hasta <input type="date" id="woo-ana-serie-hasta" aria-label="Fecha hasta" /></label>
        <label class="text-sm">Facturación mínima
          <select id="woo-ana-serie-minfact" aria-label="Facturación mínima">
            <option value="0">Cualquiera</option>
            <option value="100000">≥ $100.000</option>
            <option value="500000">≥ $500.000</option>
            <option value="1000000">≥ $1.000.000</option>
          </select>
        </label>
      </div>
      <div id="woo-ana-serie-filters"></div>
      <div id="woo-ana-serie-table"></div>
    </div>
    <div class="card mb-3">
      <div class="card-header"><h3>Top Productos y Variantes</h3></div>
      <div class="ve-toolbar-actions mb-md">
        <label class="text-sm">Buscar producto
          <input type="search" id="woo-ana-prod-q" placeholder="SKU o nombre…" aria-label="Buscar producto por SKU o nombre" />
        </label>
        <label class="text-sm">Categoría WooCommerce
          <select id="woo-ana-prod-cat" aria-label="Filtrar por categoría WooCommerce">
            <option value="">Todas</option>
          </select>
        </label>
        <label class="text-sm">Categoría ERP (mapeada)
          <select id="woo-ana-prod-cat-erp" aria-label="Filtrar por categoría ERP mapeada">
            <option value="">Todas</option>
          </select>
        </label>
        <span class="muted text-sm">Los filtros acotan el Top y el asistente de curva; no cambian los KPIs del período.</span>
      </div>
      <div id="woo-ana-productos-sheet"></div>
    </div>
    <div class="card mb-3">
      <div class="card-header">
        <div>
          <h3>Asistente de curva de producción</h3>
          <span class="muted text-sm" id="woo-ana-curva-meta">Unidades vendidas por variante en los últimos 180 días y sugerido según la ventana elegida. Solo informe: no crea requerimientos.</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary" id="woo-ana-curva-csv">Exportar CSV</button>
        </div>
      </div>
      <div class="ve-toolbar-actions mb-md">
        <label class="text-sm">Ventana de cálculo
          <select id="woo-ana-curva-ventana" aria-label="Ventana de cálculo del sugerido">
            <option value="30" ${anaCurvaVentana === '30' ? 'selected' : ''}>30 días</option>
            <option value="60" ${anaCurvaVentana === '60' ? 'selected' : ''}>60 días</option>
            <option value="90" ${anaCurvaVentana === '90' ? 'selected' : ''}>90 días</option>
            <option value="180" ${anaCurvaVentana === '180' ? 'selected' : ''}>180 días</option>
          </select>
        </label>
        <label class="text-sm">Cubrir próximos días
          <input type="number" id="woo-ana-curva-objetivo" min="1" max="365" value="${esc(anaCurvaObjetivo)}" aria-label="Días de cobertura del sugerido" />
        </label>
        <span class="muted text-sm">Sugerido = velocidad diaria de la ventana × (cobertura + lead) − disponible − en camino.</span>
      </div>
      <div id="woo-ana-curva-sheet"></div>
    </div>
    <div class="form-grid">
      <div class="card">
        <div class="card-header"><h3>Métodos de envío</h3></div>
        <div id="woo-ana-envios-sheet"></div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Provincias</h3></div>
        <div id="woo-ana-provincias-sheet"></div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Cupones usados</h3></div>
        <div id="woo-ana-cupones-sheet"></div>
      </div>
    </div>
  `;

  const pedidosHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Pedidos WooCommerce</h2>
          <span class="muted text-sm">Pedidos traídos desde la tienda. Los más recientes aparecen primero; los anteriores a la fecha de corte se guardan como histórico.</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary" id="woo-btn-retry-errors">Reprocesar Errores</button>
          <button type="button" class="btn btn-secondary" id="woo-btn-ventas-historicas">Crear ventas históricas</button>
          <button type="button" class="btn btn-secondary" id="woo-btn-polling">Buscar pedidos ahora</button>
          <button type="button" class="btn btn-secondary" id="woo-btn-sync-historico">Traer histórico completo</button>
          <button type="button" class="btn btn-primary" id="woo-btn-sync-pedidos">Sincronizar Pedidos</button>
        </div>
      </div>
      <div class="ve-toolbar-actions mb-md" id="woo-ped-pills">
        <button type="button" class="chip-toggle active" data-woo-ped-pill="all">Todos (${pedidos.length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="processing">Procesando (${pedidos.filter(r => r.status === 'processing').length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="completed">Completados (${pedidos.filter(r => r.status === 'completed').length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="hold">En espera (${pedidos.filter(r => r.status === 'on-hold' || r.status === 'pending').length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="cancelled">Cancelados (${pedidos.filter(r => r.status === 'cancelled').length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="error">Con error (${pedidos.filter(r => r.sync_estado === 'error').length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="mock">Ejemplos (${pedidos.filter(r => Number(r.es_mock) === 1).length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="historico">Histórico (${pedidos.filter(r => Number(r.es_historico) === 1).length})</button>
        <button type="button" class="chip-toggle" data-woo-ped-pill="sin-facturar">Sin facturar (${pedidos.filter(r => r.estado_facturacion === 'Pendiente').length})</button>
      </div>
      <div class="form-grid mb-md">
        <label>Buscar pedido / cliente / dirección / ítem / venta ERP
          <input type="text" id="woo-ped-search" placeholder="Ej: 1234, nombre, calle, producto, FX 0001…" />
        </label>
        <label>Desde
          <input type="date" id="woo-ped-desde" aria-label="Fecha desde" />
        </label>
        <label>Hasta
          <input type="date" id="woo-ped-hasta" aria-label="Fecha hasta" />
        </label>
      </div>
      <div id="woo-pedidos-sheet"></div>
    </div>
  `;

  const productosHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Catálogo WooCommerce</h2>
          <span class="muted text-sm">Productos simples, variables y variaciones mapeados por vínculo con la tienda y SKU.</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary" id="woo-btn-importar-erp-masivo">Importar productos (Masivo)</button>
          <button type="button" class="btn btn-secondary" id="woo-btn-sync-masivo">Sincronizar (Masivo)</button>
          <button type="button" class="btn btn-secondary" id="woo-btn-sync-stock">Sincronizar Stock → Woo</button>
          <button type="button" class="btn btn-secondary" id="woo-btn-sync-precios">Sincronizar Precios → Woo</button>
          <button type="button" class="btn btn-primary" id="woo-btn-import-productos">Importar desde Woo</button>
        </div>
      </div>
      <div class="ve-toolbar-actions mb-md" id="woo-prod-pills">
        <button type="button" class="chip-toggle active" data-woo-prod-pill="all">Todos (${productos.length})</button>
        <button type="button" class="chip-toggle" data-woo-prod-pill="unlinked">Sin vincular (${productos.filter(r => !r.producto_id).length})</button>
        <button type="button" class="chip-toggle" data-woo-prod-pill="linked">Vinculados (${productos.filter(r => Boolean(r.producto_id)).length})</button>
        <button type="button" class="chip-toggle" data-woo-prod-pill="sku_diff">SKU distinto (${productos.filter(r => r.producto_id && r.sku && r.local_sku && String(r.sku).trim() !== String(r.local_sku).trim()).length})</button>
        <button type="button" class="chip-toggle" data-woo-prod-pill="simple">Simples (${productos.filter(r => r.tipo === 'simple').length})</button>
        <button type="button" class="chip-toggle" data-woo-prod-pill="variable">Variables (${productos.filter(r => r.tipo === 'variable').length})</button>
      </div>
      <div class="form-grid mb-md">
        <label>Buscar producto / SKU / Woo ID
          <input type="text" id="woo-prod-search" placeholder="Ej: 30143, Pantalón, 2259..." />
        </label>
        <label>Tipo
          <select id="woo-prod-tipo">
            <option value="">Todos</option>
            <option value="simple">Simple</option>
            <option value="variable">Variable</option>
            <option value="variation">Variación</option>
          </select>
        </label>
        <label>Estado Woo
          <select id="woo-prod-status">
            <option value="">Todos</option>
            <option value="publish">Publicado</option>
            <option value="draft">Borrador</option>
            <option value="pending">Pendiente</option>
            <option value="private">Privado</option>
            <option value="future">Programado</option>
            <option value="trash">Papelera</option>
          </select>
        </label>
        <label>Categoría WooCommerce
          <select id="woo-prod-categoria">
            <option value="">Todas</option>
            ${(categoriasWoo || []).map(c => `<option value="${esc(c.woo_id)}">${esc(c.padre_nombre ? `${c.padre_nombre} / ${c.nombre}` : c.nombre)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div id="woo-productos-sheet"></div>
    </div>
  `;

  const clientesHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Clientes WooCommerce</h2>
          <span class="muted text-sm">Solo compradores reales con datos fiscales o pedidos (omite cuentas vacías / afiliados).</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-primary" id="woo-btn-import-clientes">Importar Clientes</button>
        </div>
      </div>
      <div id="woo-clientes-sheet"></div>
    </div>
  `;

  const cuponesHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Cupones WooCommerce</h2>
          <span class="muted text-sm">Cupones sincronizados desde la tienda.</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-primary" id="woo-btn-import-cupones">Importar Cupones</button>
        </div>
      </div>
      <div id="woo-cupones-sheet"></div>
    </div>
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Descuentos Aplicados en Pedidos</h2>
          <span class="muted text-sm">Detalle de cupones y cargos aplicados en ventas originadas en WooCommerce.</span>
        </div>
      </div>
      <div id="woo-descuentos-sheet"></div>
    </div>
  `;

  const mapeoHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Métodos de Envío</h2>
          <span class="muted text-sm">Mapeá cada método de envío de WooCommerce a un producto/servicio del ERP.</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary" id="woo-btn-import-envios">Importar Envíos</button>
        </div>
      </div>
      <div id="woo-envios-sheet"></div>
    </div>
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Pasarelas de Pago</h2>
          <span class="muted text-sm">Mapeá cada gateway de WooCommerce a un método de pago y cuenta contable para cobros automáticos.</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary" id="woo-btn-import-pagos">Importar Pasarelas</button>
        </div>
      </div>
      <div id="woo-pagos-sheet"></div>
    </div>
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Categorías WooCommerce</h2>
          <span class="muted text-sm">Mapeá cada categoría de la tienda a una categoría del ERP: alimenta los filtros de analítica, el asistente de curva y la búsqueda de productos.</span>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary" id="woo-btn-import-categorias">Importar Categorías</button>
        </div>
      </div>
      <div id="woo-categorias-sheet"></div>
    </div>
  `;

  const logsHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Historial de sincronización</h2>
          <span class="muted text-sm">Últimos 200 eventos de sincronización: búsquedas automáticas, importación y envío de stock/precios.</span>
        </div>
      </div>
      <div id="woo-logs-sheet"></div>
    </div>
  `;

  const configHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Configuración de WooCommerce</h2>
          <span class="muted text-sm">Conexión directa y segura con tu tienda online. ${config?.nombre_tienda ? `Tienda actual: <strong>${esc(config.nombre_tienda)}</strong>.` : ''}</span>
        </div>
        <div class="actions">
          <label class="text-sm">Tienda
            <select id="woo-tienda-select" class="input">
              <option value="">Principal / automática</option>
              ${(tiendas || []).map(t => '<option value="' + t.id + '" ' + (String(selectedTiendaId || config.id || '') === String(t.id) ? 'selected' : '') + '>' + esc(t.nombre_tienda || ('Tienda #' + t.id)) + (Number(t.es_default) ? ' (principal)' : '') + '</option>').join('')}
            </select>
          </label>
          <button type="button" class="btn btn-secondary" id="woo-btn-nueva-tienda">Agregar tienda</button>
          <button type="button" class="btn btn-secondary" id="woo-btn-test">Probar conexión</button>
        </div>
      </div>
      <form id="woo-config-form" class="form-grid config-form">
        <input type="hidden" name="tienda_id" value="${esc(String(config.id || selectedTiendaId || ''))}" />
        <div class="full"><h3 class="config-section-title">Conexión</h3></div>
        <label>Nombre de la tienda
          <input type="text" name="nombre_tienda" value="${esc(config.nombre_tienda || 'Tienda Principal')}" placeholder="Ej: Tienda principal" />
        </label>
        <label class="switch-field"><input type="checkbox" name="es_default" ${Number(config.es_default ?? 1) ? 'checked' : ''} /><span>Tienda principal</span></label>
        <label>URL Tienda
          <input type="url" name="store_url" value="${esc(config.store_url || '')}" placeholder="https://mitienda.com" />
        </label>
        <label>Clave de acceso
          <input type="text" name="consumer_key" value="${esc(config.consumer_key || '')}" placeholder="ck_..." autocomplete="off" />
        </label>
        <label>Clave secreta
          <input type="password" name="consumer_secret" value="${esc(config.consumer_secret || '')}" placeholder="cs_..." autocomplete="off" />
        </label>
        <label>Secreto del webhook
          <input type="password" name="webhook_secreto" value="${esc(config.webhook_secreto || '')}" placeholder="Secreto cargado en WooCommerce" autocomplete="off" />
          <span class="muted text-sm">Valida los avisos de pedidos en tiempo real (URL: /api/woocommerce/notificaciones).</span>
        </label>
        <div class="full"><h3 class="config-section-title">Importación automática</h3></div>
        <label>Frecuencia de consulta en minutos
          <input type="number" min="1" name="polling_intervalo_min" value="${esc(String(config.polling_intervalo_min || 3))}" />
        </label>
        <label>Última actualización de pedidos
          <input type="text" name="ultimo_sync_pedidos_at" value="${esc(config.ultimo_sync_pedidos_at || '')}" readonly />
        </label>
        <label>Traer pedidos desde
          <input type="date" name="fecha_corte_historico" value="${esc(String(config.fecha_corte_historico || '').slice(0, 10))}" />
          <span class="muted text-sm">Los pedidos anteriores a esta fecha se guardan como histórico: no generan venta, cobro ni movimiento de stock.</span>
        </label>
        <div class="full form-group">
          <span class="form-label">Importar y facturar pedidos en estado</span>
          <div class="checkbox-group">
            ${(() => {
              const selected = new Set(String(config.estados_venta || ESTADOS_PEDIDO_WOO_VENTA_DEFAULT.join(',')).split(',').map(s => s.trim()).filter(Boolean));
              const opts = ESTADOS_PEDIDO_WOO_VENTA_PERMITIDOS.map((value) => ({ value, label: ETIQUETAS_ESTADO_PEDIDO_WOO[value] || value }));
              return opts.map(o => `<label><input type="checkbox" name="estados_venta" value="${o.value}" ${selected.has(o.value) ? 'checked' : ''} /> ${o.label}</label>`).join('');
            })()}
          </div>
          <span class="muted text-sm">Solo los pedidos con estos estados crean venta/cobro. Los demás se guardan como pendientes.</span>
        </div>
        <label>Métodos de pago que factura esta tienda
          <input type="text" name="payment_methods" value="${esc(config.payment_methods || '')}" placeholder="Ej: bacs, mercadopago" />
          <span class="muted text-sm">IDs de gateway de WooCommerce separados por coma. Vacío = todos. Cuando dos empresas venden en la misma tienda, cada una deja solo los métodos que factura ella.</span>
        </label>
        <label>Tienda global (misma tienda física, varias empresas)
          <select name="tienda_global_id">
            <option value="">Sin tienda global (conexión de este perfil)</option>
            ${(tiendasGlobales || []).map(g => `<option value="${g.id}" ${Number(config.tienda_global_id) === Number(g.id) ? 'selected' : ''}>${esc(g.nombre_tienda || g.store_url || `Global #${g.id}`)}</option>`).join('')}
          </select>
          <span class="muted text-sm">Con tienda global, la conexión y el webhook se comparten una sola vez y los pedidos se despachan a cada empresa según sus métodos de pago. Las credenciales de este perfil quedan ignoradas.</span>
        </label>
        <div class="full"><button type="button" class="btn btn-secondary" id="woo-btn-migrar-global">Agrupar tiendas actuales en una global</button>
          <span class="muted text-sm"> Migra una sola vez: agrupa los perfiles con la misma URL y credenciales y espeja los pedidos ya importados. Solo perfil sistema.</span>
        </div>
        <div class="full"><h3 class="config-section-title">Precios y stock</h3></div>
        <label>Depósito para calcular stock
          <select name="ubicacion_stock_id">
            <option value="">Todas las internas/dedicadas</option>
            ${(ubicaciones || []).filter(u => ['interna', 'dedicada', '', null, undefined].includes(u.tipo)).map(u => `<option value="${u.id}" ${Number(config.ubicacion_stock_id) === Number(u.id) ? 'selected' : ''}>${esc(u.parent_nombre ? `${u.parent_nombre} / ${u.nombre}` : u.nombre)}</option>`).join('')}
          </select>
        </label>
        <label>Lista Precio Normal
          <select name="lista_precio_normal_id">
            <option value="">Precio base producto</option>
            ${(listas || []).map(l => `<option value="${l.id}" ${Number(config.lista_precio_normal_id) === Number(l.id) ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}
          </select>
        </label>
        <label>Lista Precio Oferta
          <select name="lista_precio_oferta_id">
            <option value="">Sin lista de oferta</option>
            ${(listas || []).map(l => `<option value="${l.id}" ${Number(config.lista_precio_oferta_id) === Number(l.id) ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}
          </select>
        </label>
        <label>Diario Venta por Defecto
          <select name="diario_venta_id">
            <option value="">Automático</option>
            ${(diarios || []).filter(d => d.tipo === 'ventas').map(d => `<option value="${d.id}" ${Number(config.diario_venta_id) === Number(d.id) ? 'selected' : ''}>${esc(d.nombre)}</option>`).join('')}
          </select>
        </label>
        <label>Término de Pago
          <select name="termino_pago_id">
            <option value="">Por defecto</option>
            ${(terminos || []).map(t => `<option value="${t.id}" ${Number(config.termino_pago_id) === Number(t.id) ? 'selected' : ''}>${esc(t.nombre)}</option>`).join('')}
          </select>
        </label>
        <div class="full"><h3 class="config-section-title">Automatizaciones</h3></div>
        <div class="checkbox-group">
          <label class="switch-field"><input type="checkbox" name="activo" ${Number(config.activo) ? 'checked' : ''} /><span>Integración activa</span></label>
          <label class="switch-field"><input type="checkbox" name="polling_activo" ${Number(config.polling_activo) ? 'checked' : ''} /><span>Buscar pedidos automáticamente</span></label>
          <label class="switch-field"><input type="checkbox" name="sync_stock_auto" ${Number(config.sync_stock_auto) ? 'checked' : ''} /><span>Actualizar stock al confirmar ventas</span></label>
          <label class="switch-field"><input type="checkbox" name="auto_confirmar_venta" ${Number(config.auto_confirmar_venta) ? 'checked' : ''} /><span>Confirmar ventas automáticamente</span></label>
          <label class="switch-field"><input type="checkbox" name="auto_registrar_cobro" ${Number(config.auto_registrar_cobro) ? 'checked' : ''} /><span>Registrar cobros automáticamente</span></label>
          <label class="switch-field"><input type="checkbox" name="validar_padron_afip" ${Number(config.validar_padron_afip) ? 'checked' : ''} /><span>Validar CUIT en padrón ARCA</span></label>
          <label class="switch-field"><input type="checkbox" name="publica_stock" ${Number(config.publica_stock ?? 1) ? 'checked' : ''} /><span>Este perfil publica el stock en la tienda</span></label>
          <label class="switch-field"><input type="checkbox" name="publica_precio" ${Number(config.publica_precio ?? 1) ? 'checked' : ''} /><span>Este perfil publica los precios en la tienda</span></label>
          <label class="switch-field"><input type="checkbox" name="reservar_al_ingresar" ${Number(config.reservar_al_ingresar) ? 'checked' : ''} /><span>Reservar stock al ingresar pedidos aún no facturables</span></label>
          <label class="switch-field"><input type="checkbox" name="modo_mock" ${Number(config.modo_mock) ? 'checked' : ''} /><span>Modo de prueba</span></label>
        </div>
        <div class="full"><h3 class="config-section-title">Avanzado</h3></div>
        <label>Campo de DNI/CUIT en la tienda
          <input type="text" name="meta_key_dni" value="${esc(config.meta_key_dni || 'billing_dni')}" />
          <span class="muted text-sm">Nombre interno del campo en tu tienda (por defecto: billing_dni). Solo tocar si tu tienda usa otro nombre.</span>
        </label>
        <label>Campo de tipo de documento en la tienda
          <input type="text" name="meta_key_tipo_documento" value="${esc(config.meta_key_tipo_documento || '')}" placeholder="Ej.: billing_tipo_documento" />
          <span class="muted text-sm">Campo que indica si el documento es CUIT, DNI u otro. Si lo dejás vacío, se deduce por la cantidad de dígitos (DNI siempre queda como Consumidor Final).</span>
        </label>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Guardar Configuración</button>
        </div>
      </form>
    </div>
  `;

  mountPageView(root, {
    actions: [{
      label: 'Sincronizar todo', primary: true,
      onClick: async () => {
        try {
          toast('Sincronizando todo con la tienda…');
          const res = await api('/api/woo/sync/todo', { method: 'POST', body: JSON.stringify({ tienda_id: selectedTiendaId || undefined }) });
          const errores = Object.entries(res || {}).filter(([, v]) => v && v.error).map(([k]) => k);
          toast(errores.length ? `Sincronización con errores en: ${errores.join(', ')}` : 'Sincronización completa', !errores.length ? false : true, errores.length ? true : false);
          await renderWooView();
        } catch (err) { toast(err.message, true); }
      },
    }],
    title: 'WooCommerce',
    subtitle: 'Sincronizá productos, stock, precios y pedidos con tu tienda online.',
    tabs: [
      { id: 'analitica', label: 'Analítica', html: analiticaHtml },
      { id: 'pedidos', label: 'Pedidos', badge: pedidos.length, html: pedidosHtml },
      { id: 'productos', label: 'Productos', badge: productos.length, html: productosHtml },
      { id: 'clientes', label: 'Clientes', badge: clientes.length, html: clientesHtml },
      { id: 'cupones', label: 'Cupones y Descuentos', badge: cupones.length, html: cuponesHtml },
      { id: 'mapeo', label: 'Envíos y Pagos', badge: metodosEnvio.length + metodosPago.length + (categoriasWoo || []).length, html: mapeoHtml },
      { id: 'logs', label: 'Historial', badge: logs.length, html: logsHtml },
      { id: 'config', label: 'Configuración', html: configHtml },
    ],
    onAfterMount: () => {
      const deltaSub = (ana) => {
        const pct = ana?.comparativo?.variacion_pct;
        if (pct === null || pct === undefined) return 'Sin datos del período anterior';
        const n = Number(pct);
        const ant = ana?.comparativo?.total_anterior;
        return `${n > 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')}% vs período anterior${ant !== undefined ? ` · Ant: ${fmtMoney(ant)}` : ''}`;
      };

      const renderAnalyticsSection = (ana) => {
        const k = ana.kpis || {};
        renderKpiStrip(root.querySelector('#woo-analytics-kpis'), [
          { label: 'Facturación Woo', value: fmtMoney(k.facturacion_total || 0), tone: 'primary', sub: deltaSub(ana) },
          { label: 'Pedidos Totales', value: fmtNum(k.total_pedidos || 0), sub: `${k.pedidos_vigentes || 0} vig. · ${k.pedidos_historicos || 0} hist.` },
          { label: 'Ticket Promedio', value: fmtMoney(k.ticket_promedio || 0) },
          { label: 'Cobrados', value: fmtNum(k.cobrados_count || 0), sub: `Envíos: ${fmtMoney(k.envios_total || 0)}` },
        ]);
        const alertsHost = root.querySelector('#woo-analytics-alerts');
        if (alertsHost) {
          const a = ana.alertas || {};
          alertsHost.innerHTML = `
            <span class="badge badge-warn">Backorder / Reserva: ${a.backorder_count || 0}</span>
            <span class="badge badge-danger">Errores de sync: ${a.error_count || 0}</span>
            <span class="badge badge-warn">Sin cobro asociado: ${a.sin_cobro_count || 0}</span>
            <span class="badge">SKUs sin mapear: ${a.skus_sin_mapear_count || 0}</span>`;
        }
        {
          const dEl = root.querySelector('#woo-ana-desde');
          const hEl = root.querySelector('#woo-ana-hasta');
          if (dEl && ana.rango?.desde && document.activeElement !== dEl) dEl.value = ana.rango.desde;
          if (hEl && ana.rango?.hasta && document.activeElement !== hEl) hEl.value = ana.rango.hasta;
        }
        const agrActiva = ana.agrupacion || anaAgrupacion;
        const tituloPeriodo = agrActiva === 'mes' ? 'mensual' : agrActiva === 'semana' ? 'semanal' : 'diaria';
        const labelPeriodo = (r) => {
          const f = String(r.fecha || '');
          if (agrActiva === 'mes') return `${f.slice(5, 7)}/${f.slice(0, 4)}`;
          return fmtDateAr(r.fecha) || r.fecha;
        };
        const serieRows = ana.serie || ana.serie_diaria || [];
        const serieTitleEl = root.querySelector('#woo-ana-serie-title');
        if (serieTitleEl) serieTitleEl.textContent = `Detalle ${tituloPeriodo}`;
        const chartSeries = serieRows.map(r => ({
          label: labelPeriodo(r),
          entradas: Number(r.facturacion || 0),
          salidas: Number(r.envios || 0) + Number(r.descuentos || 0),
        }));
        renderComboFlowChart(root.querySelector('#woo-ana-chart'), {
          series: chartSeries,
          formatValue: (v) => fmtMoney(v),
          title: `Evolución ${tituloPeriodo} de facturación`,
          subtitle: 'Barras por período: facturación (+) y envíos + descuentos (−).',
          legendEntradas: 'Facturación (+)',
          legendSalidas: 'Envíos y descuentos (−)',
          showSaldoLine: false,
          showProjectionLegend: false,
          showMinLine: false,
          emptyText: 'Sin datos en el período seleccionado.',
        });
        const drawSerieAna = () => {
          const host = root.querySelector('#woo-ana-serie-table');
          if (!host) return;
          const minFact = Number(anaSerieMin || 0);
          const rows = serieRows
            .filter(r => {
              const fDesde = String(r.desde || r.fecha || '').slice(0, 10);
              const fHasta = String(r.hasta || r.fecha || '').slice(0, 10);
              if (anaSerieDesde && fHasta < anaSerieDesde) return false;
              if (anaSerieHasta && fDesde > anaSerieHasta) return false;
              if (minFact && Number(r.facturacion || 0) < minFact) return false;
              return true;
            })
            .slice()
            .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
          renderDataTable(host, {
            rows,
            selectable: false,
            paginate: true,
            pageSize: 15,
            emptyText: 'Sin datos para esos filtros.',
            exportFilename: `detalle-${agrActiva}-woo.csv`,
            columns: [
              { key: 'fecha', label: agrActiva === 'dia' ? 'Fecha' : 'Período', width: 115, render: r => esc(labelPeriodo(r)) },
              { key: 'count', label: 'Pedidos', width: 90, align: 'right' },
              { key: 'facturacion', label: 'Facturación', width: 130, align: 'right', render: r => fmtMoney(r.facturacion) },
              { key: 'envios', label: 'Envíos', width: 110, align: 'right', render: r => fmtMoney(r.envios) },
              { key: 'descuentos', label: 'Descuentos', width: 120, align: 'right', render: r => fmtMoney(r.descuentos) },
            ],
          });
        };
        {
          const desdeEl = root.querySelector('#woo-ana-serie-desde');
          const hastaEl = root.querySelector('#woo-ana-serie-hasta');
          const minEl = root.querySelector('#woo-ana-serie-minfact');
          if (desdeEl && !desdeEl.dataset.veBound) {
            desdeEl.dataset.veBound = '1';
            desdeEl.value = anaSerieDesde || '';
            hastaEl.value = anaSerieHasta || '';
            minEl.value = anaSerieMin || '0';
            desdeEl.addEventListener('change', (e) => { anaSerieDesde = e.target.value; drawSerieAna(); });
            hastaEl.addEventListener('change', (e) => { anaSerieHasta = e.target.value; drawSerieAna(); });
            minEl.addEventListener('change', (e) => { anaSerieMin = e.target.value; drawSerieAna(); });
          }
        }
        drawSerieAna();
        {
          const factTotal = Number(ana.kpis?.facturacion_total || 0);
          const catSel = root.querySelector('#woo-ana-prod-cat');
          if (catSel && Array.isArray(ana.categorias_woo)) {
            const prevQ = root.querySelector('#woo-ana-prod-q');
            if (prevQ && document.activeElement !== prevQ) prevQ.value = anaProdQ;
            catSel.innerHTML = `<option value="">Todas</option>${ana.categorias_woo.map(c => `<option value="${esc(c)}" ${c === anaProdCat ? 'selected' : ''}>${esc(c)}</option>`).join('')}`;
          }
          const catErpSel = root.querySelector('#woo-ana-prod-cat-erp');
          if (catErpSel && Array.isArray(ana.categorias_erp_disponibles)) {
            catErpSel.innerHTML = `<option value="">Todas</option>${ana.categorias_erp_disponibles.map(c => `<option value="${esc(c.id)}" ${String(c.id) === String(anaProdCatErp) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}`;
          }
          renderDataTable(root.querySelector('#woo-ana-productos-sheet'), {
            rows: ana.top_productos || [],
            selectable: false,
            paginate: false,
            emptyText: 'Sin productos vendidos en el período.',
            columns: [
              { key: 'sku', label: 'SKU', width: 100 },
              { key: 'nombre', label: 'Producto', width: 210 },
              { key: 'categoria', label: 'Categoría Woo', width: 160, render: r => esc(r.categoria || ((r.categorias || []).join(' / ') || '—')) },
              { key: 'categoria_erp', label: 'Categoría ERP', width: 150, render: r => esc(r.categoria_erp || '—') },
              { key: 'cantidad', label: 'Unidades', width: 85, align: 'right' },
              { key: 'importe', label: 'Importe', width: 120, align: 'right', render: r => fmtMoney(r.importe) },
              {
                key: 'participacion', label: 'Participación', width: 105, align: 'right',
                render: r => factTotal > 0 ? `${fmtNum((Number(r.importe || 0) / factTotal) * 100, 1)}%` : '-',
              },
              {
                key: 'ticket', label: 'Ticket prom.', width: 110, align: 'right',
                render: r => fmtMoney(Number(r.cantidad || 0) > 0 ? Number(r.importe || 0) / Number(r.cantidad) : 0),
              },
            ],
          });
        }
        renderSpreadsheetTable(root.querySelector('#woo-ana-envios-sheet'), {
          rows: ana.por_envio || [],
          compact: true,
          readOnly: true,
          columns: [
            { key: 'metodo', label: 'Método Envío', width: 200 },
            { key: 'count', label: 'Pedidos', width: 80, align: 'right' },
            { key: 'total', label: 'Total', width: 110, align: 'right', render: r => fmtMoney(r.total) },
          ],
        });
        renderSpreadsheetTable(root.querySelector('#woo-ana-provincias-sheet'), {
          rows: ana.por_provincia || [],
          compact: true,
          readOnly: true,
          columns: [
            { key: 'provincia', label: 'Provincia', width: 200 },
            { key: 'count', label: 'Pedidos', width: 80, align: 'right' },
            { key: 'total', label: 'Total', width: 110, align: 'right', render: r => fmtMoney(r.total) },
          ],
        });
        renderDataTable(root.querySelector('#woo-ana-cupones-sheet'), {
          rows: ana.top_cupones || [],
          selectable: false,
          paginate: false,
          emptyText: 'Sin cupones usados en el período.',
          columns: [
            { key: 'codigo', label: 'Cupón', width: 180 },
            { key: 'usos', label: 'Usos', width: 80, align: 'right' },
            { key: 'monto', label: 'Descuento total', width: 130, align: 'right', render: r => fmtMoney(r.monto) },
          ],
        });
      };

      renderAnalyticsSection(analytics);

      const drawCurvaWoo = (data) => {
        anaCurvaData = data || null;
        const filas = data?.filas || [];
        const meta = root.querySelector('#woo-ana-curva-meta');
        if (meta && data) {
          meta.textContent = `Ventana ${data.ventana_dias} días · Cobertura ${data.objetivo_dias} días · Hasta ${data.hasta || '—'} · Sugerido total: ${fmtNum(data.total_sugerido || 0)} uds · Ítems sin mapear excluidos: ${data.sin_mapear_count || 0}. Solo variantes vinculadas al ERP.`;
        }
        renderSpreadsheetTable(root.querySelector('#woo-ana-curva-sheet'), {
          rows: filas,
          compact: true,
          readOnly: true,
          emptyText: 'Sin ventas mapeadas en los últimos 180 días.',
          columns: [
            { key: 'categoria', label: 'Categoría Woo', width: 150, render: r => esc(r.categoria || ((r.categorias || []).join(' / ') || '—')) },
            { key: 'categoria_erp', label: 'Categoría ERP', width: 150, render: r => esc(r.categoria_erp || '—') },
            { key: 'sku', label: 'SKU', width: 100 },
            { key: 'nombre', label: 'Producto / Variante', width: 210 },
            { key: 'cantidad_30', label: '30d', width: 60, align: 'right' },
            { key: 'cantidad_60', label: '60d', width: 60, align: 'right' },
            { key: 'cantidad_90', label: '90d', width: 60, align: 'right' },
            { key: 'cantidad_180', label: '180d', width: 65, align: 'right' },
            { key: 'velocidad_diaria', label: 'Vel./día', width: 80, align: 'right', render: r => fmtNum(r.velocidad_diaria || 0, 2) },
            { key: 'disponible', label: 'Disponible', width: 90, align: 'right', render: r => fmtNum(r.disponible || 0) },
            { key: 'en_camino', label: 'En camino', width: 90, align: 'right', render: r => fmtNum(r.en_camino || 0) },
            { key: 'sugerido', label: 'Sugerido', width: 90, align: 'right', render: r => `<strong>${fmtNum(r.sugerido || 0)}</strong>` },
          ],
        });
      };

      const cargarCurvaWoo = async () => {
        const incluirMock = root.querySelector('#woo-ana-incluir-mock')?.checked ? '1' : '0';
        const params = new URLSearchParams({
          incluir_mock: incluirMock,
          ventana_dias: anaCurvaVentana,
          objetivo_dias: anaCurvaObjetivo || '45',
        });
        if (anaProdQ) params.set('q', anaProdQ);
        if (anaProdCat) params.set('categoria', anaProdCat);
        if (anaProdCatErp) params.set('categoria_erp_id', anaProdCatErp);
        const tid = selectedTiendaId || config?.id;
        if (tid) params.set('tienda_id', tid);
        const fresh = await api(`/api/woo/analytics/curva?${params}`).catch(() => null);
        if (fresh) drawCurvaWoo(fresh);
      };

      const cargarAnaliticaWoo = async () => {
        const incluirMock = root.querySelector('#woo-ana-incluir-mock')?.checked ? '1' : '0';
        const params = new URLSearchParams({ incluir_mock: incluirMock, agrupacion: anaAgrupacion });
        if (anaDiasPreset) params.set('dias', anaDiasPreset);
        if (anaDesde) params.set('desde', anaDesde);
        if (anaHasta) params.set('hasta', anaHasta);
        if (anaProdQ) params.set('q', anaProdQ);
        if (anaProdCat) params.set('categoria', anaProdCat);
        if (anaProdCatErp) params.set('categoria_erp_id', anaProdCatErp);
        const tid = selectedTiendaId || config?.id;
        if (tid) params.set('tienda_id', tid);
        const fresh = await api(`/api/woo/analytics?${params}`).catch(() => null);
        if (fresh) renderAnalyticsSection(fresh);
        cargarCurvaWoo();
      };
      root.querySelector('#woo-ana-refresh')?.addEventListener('click', cargarAnaliticaWoo);
      root.querySelector('#woo-ana-agrupacion')?.addEventListener('change', (e) => { anaAgrupacion = e.target.value; localStorage.setItem('woo_ana_agrupacion', anaAgrupacion); cargarAnaliticaWoo(); });
      root.querySelector('#woo-ana-dias')?.addEventListener('change', (e) => {
        anaDiasPreset = e.target.value;
        localStorage.setItem('woo_ana_dias', anaDiasPreset);
        if (anaDiasPreset) {
          anaDesde = ''; anaHasta = '';
          const dEl = root.querySelector('#woo-ana-desde');
          const hEl = root.querySelector('#woo-ana-hasta');
          if (dEl) dEl.value = '';
          if (hEl) hEl.value = '';
        }
        cargarAnaliticaWoo();
      });
      const limpiarPresetWoo = () => {
        if (!anaDiasPreset) return;
        anaDiasPreset = '';
        localStorage.setItem('woo_ana_dias', '');
        const sEl = root.querySelector('#woo-ana-dias');
        if (sEl) sEl.value = '';
      };
      root.querySelector('#woo-ana-desde')?.addEventListener('change', (e) => { anaDesde = e.target.value; limpiarPresetWoo(); cargarAnaliticaWoo(); });
      root.querySelector('#woo-ana-hasta')?.addEventListener('change', (e) => { anaHasta = e.target.value; limpiarPresetWoo(); cargarAnaliticaWoo(); });
      root.querySelector('#woo-ana-prod-q')?.addEventListener('change', (e) => { anaProdQ = e.target.value.trim(); cargarAnaliticaWoo(); });
      root.querySelector('#woo-ana-prod-cat')?.addEventListener('change', (e) => { anaProdCat = e.target.value; cargarAnaliticaWoo(); });
      root.querySelector('#woo-ana-prod-cat-erp')?.addEventListener('change', (e) => { anaProdCatErp = e.target.value; cargarAnaliticaWoo(); });
      root.querySelector('#woo-ana-curva-ventana')?.addEventListener('change', (e) => { anaCurvaVentana = e.target.value; cargarCurvaWoo(); });
      root.querySelector('#woo-ana-curva-objetivo')?.addEventListener('change', (e) => { anaCurvaObjetivo = e.target.value || '45'; cargarCurvaWoo(); });
      root.querySelector('#woo-ana-curva-csv')?.addEventListener('click', () => {
        const filas = anaCurvaData?.filas || [];
        if (!filas.length) { toast('Sin filas para exportar en el asistente de curva.', true); return; }
        exportRowsToCSV(
          ['Categoría Woo', 'Categoría ERP', 'SKU', 'Producto', 'Und 30d', 'Und 60d', 'Und 90d', 'Und 180d', 'Vel/día', 'Disponible', 'En camino', 'Lead días', 'Sugerido'],
          filas.map(r => [r.categoria || (r.categorias || []).join(' / '), r.categoria_erp || '', r.sku, r.nombre, r.cantidad_30, r.cantidad_60, r.cantidad_90, r.cantidad_180, r.velocidad_diaria, r.disponible, r.en_camino, r.lead_time_dias, r.sugerido]),
          `woo_curva_asistente_${new Date().toISOString().slice(0, 10)}.csv`,
        );
      });
      cargarCurvaWoo();

      let wooPedPill = 'all';
      let wooPedSearch = '';
      let wooPedDesde = '';
      let wooPedHasta = '';
      const renderWooPedidos = () => {
        const q = wooPedSearch.trim().toLowerCase();
        const rows = pedidos.filter((r) => {
          if (wooPedPill === 'processing' && r.status !== 'processing') return false;
          if (wooPedPill === 'completed' && r.status !== 'completed') return false;
          if (wooPedPill === 'hold' && r.status !== 'on-hold' && r.status !== 'pending') return false;
          if (wooPedPill === 'cancelled' && r.status !== 'cancelled') return false;
          if (wooPedPill === 'error' && r.sync_estado !== 'error') return false;
          if (wooPedPill === 'mock' && Number(r.es_mock) !== 1) return false;
          if (wooPedPill === 'historico' && Number(r.es_historico) !== 1) return false;
          if (wooPedPill === 'sin-facturar' && r.estado_facturacion !== 'Pendiente') return false;
          const fechaPed = String(r.date_created || '').slice(0, 10);
          if (wooPedDesde && fechaPed < wooPedDesde) return false;
          if (wooPedHasta && fechaPed > wooPedHasta) return false;
          if (!q) return true;
          const hay = `${r.woo_id || ''} ${r.order_number || ''} ${getWooOrderCliente(r)} ${getWooOrderDireccion(r)} ${getWooOrderItems(r)} ${r.venta_numero || ''} ${r.status || ''}`.toLowerCase();
          return hay.includes(q);
        });
        renderDataTable(root.querySelector('#woo-pedidos-sheet'), {
          rows,
          compact: true,
          showColPicker: true,
          tableKey: 'woo:pedidos',
          exportFilename: `woo_pedidos_${new Date().toISOString().slice(0, 10)}.csv`,
          emptyText: 'No hay pedidos para ese filtro.',
          bulkActions: [
            {
              id: 'reprocesar',
              label: 'Reprocesar errores',
              confirm: (sel) => {
                const n = sel.filter(r => r.sync_estado === 'error').length;
                return n ? `¿Reprocesar pedidos con error? (${n} seleccionado(s) con error; se ejecuta el reproceso global de errores)` : null;
              },
              onClick: async (sel) => {
                const targets = sel.filter(r => r.sync_estado === 'error');
                if (!targets.length) { toast('No hay pedidos con error en la selección', true); return; }
                const res = await api('/api/woo/pedidos/reprocesar-errores', { method: 'POST', body: {} });
                toast(`Reproceso ejecutado${res?.count !== undefined ? ` (${res.count})` : ''}`, 'success');
                await renderWooView();
              },
            },
            {
              id: 'crear-ventas-seleccion',
              label: 'Crear ventas de la selección',
              confirm: (sel) => {
                const n = sel.filter(r => !r.venta_id).length;
                return n ? `¿Crear las ventas de ${n} pedido(s) seleccionado(s) sin venta? Los no elegibles se reportan por ítem.` : null;
              },
              onClick: async (sel) => {
                const ids = sel.filter(r => !r.venta_id).map(r => Number(r.id)).filter(Boolean);
                if (!ids.length) { toast('No hay pedidos sin venta en la selección', true); return; }
                const res = await api('/api/woo/pedidos/crear-ventas-masivo', { method: 'POST', body: { pedido_ids: ids, opts: {} } });
                const omit = Array.isArray(res?.omitidas) ? res.omitidas : [];
                toast(`Ventas creadas: ${res?.creadas ?? 0} · omitidas: ${omit.length}${res?.errores?.length ? ` · errores: ${res.errores.length}` : ''}${omit[0] ? ` · Ej.: ${omit[0].numero} (${omit[0].motivo})` : ''}`, (res?.creadas ?? 0) > 0 ? 'success' : true);
                await renderWooView();
              },
            },
          ],
          columns: [
            { key: 'woo_id', label: 'N° en la tienda', width: 80 },
            { key: 'order_number', label: 'N° Pedido', width: 95 },
            { key: 'tienda_id', label: 'Tienda', width: 115, render: r => esc((tiendas || []).find(t => Number(t.id) === Number(r.tienda_id))?.nombre_tienda || (Number(r.tienda_id) ? `Tienda #${r.tienda_id}` : '—')) },
            { key: 'date_created', label: 'Fecha', width: 135, render: r => esc(String(r.date_created || '').slice(0, 16).replace('T', ' ')) },
            { key: 'cliente', label: 'Cliente', width: 185, render: r => esc(getWooOrderCliente(r)) },
            { key: 'direccion', label: 'Dirección', width: 220, render: r => esc(getWooOrderDireccion(r)) },
            { key: 'items', label: 'Ítems', width: 190, render: r => esc(getWooOrderItems(r)) },
            { key: 'status', label: 'Estado en la tienda', width: 125, render: r => wooOrderStatusBadge(r.status), exportValue: r => wooOrderStatusLabel(r.status) },
            { key: 'sync_estado', label: 'Estado', help: 'Qué hizo el sistema con el pedido: procesado (ya tiene venta), pendiente o con error para reprocesar.', width: 190, render: r => `${wooSyncEstadoBadge(r.sync_estado)} ${renderOrderBadges(r)}`, exportValue: r => wooSyncEstadoLabel(r.sync_estado) },
            { key: 'total', label: 'Total', width: 105, align: 'right', render: r => fmtMoney(r.total) },
            {
              key: 'venta_id',
              label: 'Venta',
              width: 110,
              render: r => r.venta_id ? `<a href="/ventas/${r.venta_id}" data-link class="link-primary">${esc(r.venta_numero || ('#' + r.venta_id))}</a>` : '-',
            },
            {
              key: 'estado_facturacion',
              label: 'Facturación',
              width: 150,
              render: r => r.estado_facturacion === 'Facturada'
                ? `<span class="badge badge-ok">Facturada</span><div class="muted text-sm">${esc(r.estado_entrega || '')}</div>`
                : `<span class="badge badge-warn">Sin facturar</span>${Number(r.reserva_activa) === 1 ? ' <span class="badge badge-info">Reservado</span>' : ''}`,
              exportValue: r => `${r.estado_facturacion || ''} · ${r.estado_entrega || ''}`,
            },
            {
              key: 'acciones',
              label: 'Detalle',
              width: 90,
              render: r => `<div class="actions">${renderActionBtn({ icon: 'view', title: 'Ver detalle pedido', href: `/woo/pedidos/${r.id}`, className: 'woo-btn-ver-pedido' })}</div>`,
            },
          ],
        });
      };
      renderWooPedidos();
      root.querySelectorAll('[data-woo-ped-pill]').forEach((btn) => {
        btn.addEventListener('click', () => {
          wooPedPill = btn.dataset.wooPedPill;
          root.querySelectorAll('[data-woo-ped-pill]').forEach(b => b.classList.toggle('active', b.dataset.wooPedPill === wooPedPill));
          renderWooPedidos();
        });
      });
      root.querySelector('#woo-ped-search')?.addEventListener('input', (e) => {
        wooPedSearch = e.target.value;
        renderWooPedidos();
      });
      root.querySelector('#woo-ped-desde')?.addEventListener('change', (e) => {
        wooPedDesde = e.target.value;
        renderWooPedidos();
      });
      root.querySelector('#woo-ped-hasta')?.addEventListener('change', (e) => {
        wooPedHasta = e.target.value;
        renderWooPedidos();
      });

      let wooProdPill = 'all';
      let wooProdSearch = '';
      let wooProdTipo = '';
      let wooProdStatus = '';
      let wooProdCategoria = '';
      // Las variaciones no traen categorías: heredan las del producto padre.
      const catsPorPadreWoo = new Map((productos || []).filter(r => Number(r.woo_parent_id || 0) === 0).map(r => [Number(r.woo_id), Array.isArray(r.categorias) ? r.categorias : []]));
      const catsEfectivas = (r) => {
        if (Array.isArray(r.categorias) && r.categorias.length) return r.categorias;
        return catsPorPadreWoo.get(Number(r.woo_parent_id || 0)) || [];
      };
      const nombreCatErpDe = (wooCatId) => (categoriasWoo || []).find(c => Number(c.woo_id) === Number(wooCatId))?.erp_categoria_nombre || '';
      const renderWooProductos = () => {
        const q = wooProdSearch.trim().toLowerCase();
        const rows = productos.filter((r) => {
          const skuDiff = Boolean(r.producto_id && r.sku && r.local_sku && String(r.sku).trim() !== String(r.local_sku).trim());
          if (wooProdPill === 'unlinked' && r.producto_id) return false;
          if (wooProdPill === 'linked' && !r.producto_id) return false;
          if (wooProdPill === 'sku_diff' && !skuDiff) return false;
          if (wooProdPill === 'simple' && r.tipo !== 'simple') return false;
          if (wooProdPill === 'variable' && r.tipo !== 'variable') return false;
          if (wooProdTipo && r.tipo !== wooProdTipo) return false;
          if (wooProdStatus && String(r.status || '').toLowerCase() !== wooProdStatus) return false;
          if (wooProdCategoria && !catsEfectivas(r).some(c => Number(c.woo_id) === Number(wooProdCategoria))) return false;
          if (!q) return true;
          const catsTxt = catsEfectivas(r).map(c => `${c.nombre || ''} ${nombreCatErpDe(c.woo_id)}`).join(' ');
          const hay = `${r.woo_id || ''} ${r.sku || ''} ${r.local_sku || ''} ${r.name || ''} ${r.local_nombre || ''} ${r.status || ''} ${catsTxt}`.toLowerCase();
          return hay.includes(q);
        });
        renderDataTable(root.querySelector('#woo-productos-sheet'), {
          rows,
          compact: true,
          showColPicker: true,
          tableKey: 'woo:productos',
          exportFilename: `woo_productos_${new Date().toISOString().slice(0, 10)}.csv`,
          emptyText: 'No hay productos para ese filtro.',
          bulkActions: [
            {
              id: 'importar-erp',
              label: 'Importar al ERP',
              variant: 'primary',
              confirm: (sel) => {
                const n = sel.filter(r => !r.producto_id).length;
                return n ? `¿Importar ${n} producto(s) de WooCommerce al ERP?` : null;
              },
              onClick: async (sel) => {
                const targets = sel.filter(r => !r.producto_id);
                if (!targets.length) { toast('No hay productos sin vincular en la selección', true); return; }
                let ok = 0; let errs = 0;
                for (const r of targets) {
                  try { await api(`/api/woo/productos/${Number(r.id)}/importar-erp`, { method: 'POST', body: {} }); ok++; }
                  catch { errs++; }
                }
                toast(`${ok} importado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
                await renderWooView();
              },
            },
            {
              id: 'sync-woo',
              label: 'Sincronizar a Woo',
              confirm: (sel) => {
                const n = sel.filter(r => r.producto_id).length;
                return n ? `¿Sincronizar stock y precio de ${n} producto(s) vinculado(s) hacia WooCommerce?` : null;
              },
              onClick: async (sel) => {
                const targets = [...new Set(sel.filter(r => r.producto_id).map(r => Number(r.producto_id)))];
                if (!targets.length) { toast('No hay productos vinculados al ERP en la selección', true); return; }
                let ok = 0; let errs = 0;
                for (const prodId of targets) {
                  try { await api(`/api/woo/productos/${prodId}/sincronizar`, { method: 'POST', body: {} }); ok++; }
                  catch { errs++; }
                }
                toast(`${ok} sincronizado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
                await renderWooView();
              },
            },
          ],
          columns: [
            { key: 'woo_id', label: 'N° en la tienda', width: 80 },
            { key: 'tipo', label: 'Tipo', width: 95, render: r => esc(wooTipoProductoLabel(r.tipo)), exportValue: r => wooTipoProductoLabel(r.tipo) },
            { key: 'status', label: 'Estado', width: 110, render: r => wooProductStatusBadge(r.status), exportValue: r => wooProductStatusLabel(r.status) },
            {
              key: 'sku',
              label: 'SKU',
              width: 125,
              render: r => {
                const diff = r.producto_id && r.sku && r.local_sku && String(r.sku).trim() !== String(r.local_sku).trim();
                return `<code>${esc(r.sku || '-')}</code>${diff ? ` <span class="badge badge-parcial" title="ERP: ${esc(r.local_sku)}">Código distinto</span>` : ''}`;
              },
            },
            { key: 'name', label: 'Producto en la tienda', width: 210 },
            {
              key: 'categorias',
              label: 'Categoría',
              width: 180,
              exportValue: r => catsEfectivas(r).map(c => c.nombre).join(' / '),
              render: r => {
                const cats = catsEfectivas(r);
                if (!cats.length) return '<span class="muted">—</span>';
                const erps = [...new Set(cats.map(c => nombreCatErpDe(c.woo_id)).filter(Boolean))];
                return `<div>${esc(cats.map(c => c.nombre).join(' / '))}</div>${erps.length ? `<div class="muted text-sm">ERP: ${esc(erps.join(' / '))}</div>` : ''}`;
              },
            },
            {
              key: 'local_nombre',
              label: 'Vinculado a',
              width: 250,
              exportValue: r => r.local_nombre || r.local_sku || '',
              render: r => `<div class="woo-vinc-cell${r.producto_id ? '' : ' vinc-pendiente'}" data-woo-vinc-row="${r.id}"><div class="woo-vinc-combo"></div></div>`,
            },
            { key: 'regular_price', label: 'Precio Normal', width: 105, align: 'right', render: r => fmtMoney(r.regular_price) },
            { key: 'stock_quantity', label: 'Stock Woo', width: 85, align: 'right', render: r => r.stock_quantity !== null && r.stock_quantity !== undefined ? fmtNum(r.stock_quantity) : '-' },
            {
              key: 'acciones',
              label: 'Acción',
              width: 170,
              render: r => !r.producto_id
                ? `<div class="actions">${renderActionBtn({ icon: 'view', title: 'Ver detalle', className: 'woo-btn-ver-prod', attrs: { 'data-id': r.id } })}${renderActionBtn({ icon: 'plus', title: 'Importar producto al ERP', className: 'woo-btn-imp-prod', attrs: { 'data-id': r.id } })}</div>`
                : `<div class="actions">${renderActionBtn({ icon: 'view', title: 'Ver detalle', className: 'woo-btn-ver-prod', attrs: { 'data-id': r.id } })}${renderActionBtn({ icon: 'sync', title: 'Sincronizar stock y precio', className: 'woo-btn-sync-prod', attrs: { 'data-prod-id': r.producto_id } })}${renderActionBtn({ icon: 'cancel', title: 'Desvincular producto', variant: 'danger', className: 'woo-btn-unlink-prod', attrs: { 'data-id': r.id } })}</div>`,
            },
          ],
        });

        // Vínculo inline: combo buscable en la celda; al elegir guarda al instante
        // y actualiza la fila en el lugar sin recargar toda la vista ni perder el scroll.
        cleanupOrphanComboMenus();
        const actualizarPillsWoo = () => {
          const setPill = (key, label) => {
            const btn = root.querySelector(`[data-woo-prod-pill="${key}"]`);
            if (btn) btn.textContent = label;
          };
          setPill('all', `Todos (${productos.length})`);
          setPill('unlinked', `Sin vincular (${productos.filter(r => !r.producto_id).length})`);
          setPill('linked', `Vinculados (${productos.filter(r => Boolean(r.producto_id)).length})`);
          setPill('sku_diff', `SKU distinto (${productos.filter(r => r.producto_id && r.sku && r.local_sku && String(r.sku).trim() !== String(r.local_sku).trim()).length})`);
          setPill('simple', `Simples (${productos.filter(r => r.tipo === 'simple').length})`);
          setPill('variable', `Variables (${productos.filter(r => r.tipo === 'variable').length})`);
        };
        const actualizarFilaVinculo = (row, cellEl) => {
          const tr = cellEl?.closest('tr');
          cellEl?.classList.toggle('vinc-pendiente', !row.producto_id);
          if (tr) {
            const skuTd = tr.querySelector('td code')?.closest('td');
            if (skuTd) {
              const diff = row.producto_id && row.sku && row.local_sku && String(row.sku).trim() !== String(row.local_sku).trim();
              skuTd.innerHTML = `<code>${esc(row.sku || '-')}</code>${diff ? ` <span class="badge badge-parcial" title="ERP: ${esc(row.local_sku)}">Código distinto</span>` : ''}`;
            }
            const actDiv = tr.querySelector('td:last-child .actions');
            if (actDiv) {
              actDiv.innerHTML = !row.producto_id
                ? `${renderActionBtn({ icon: 'view', title: 'Ver detalle', className: 'woo-btn-ver-prod', attrs: { 'data-id': row.id } })}${renderActionBtn({ icon: 'plus', title: 'Importar producto al ERP', className: 'woo-btn-imp-prod', attrs: { 'data-id': row.id } })}`
                : `${renderActionBtn({ icon: 'view', title: 'Ver detalle', className: 'woo-btn-ver-prod', attrs: { 'data-id': row.id } })}${renderActionBtn({ icon: 'sync', title: 'Sincronizar stock y precio', className: 'woo-btn-sync-prod', attrs: { 'data-prod-id': row.producto_id } })}${renderActionBtn({ icon: 'cancel', title: 'Desvincular producto', variant: 'danger', className: 'woo-btn-unlink-prod', attrs: { 'data-id': row.id } })}`;
            }
          }
          actualizarPillsWoo();
        };
        const enfocarSiguientePendiente = (cellActual) => {
          const celdas = Array.from(root.querySelectorAll('#woo-productos-sheet [data-woo-vinc-row]'));
          const idx = celdas.indexOf(cellActual);
          const siguiente = celdas.slice(idx + 1).find(c => c.classList.contains('vinc-pendiente'))
            || celdas.slice(0, Math.max(0, idx)).find(c => c.classList.contains('vinc-pendiente'));
          const input = siguiente?.querySelector('input');
          if (input) input.focus({ preventScroll: false });
        };

        const productoItemsInline = (localProductos || []).map(p => ({
          value: String(p.id),
          label: `${p.sku ? `${p.sku} · ` : ''}${p.nombre || `Producto #${p.id}`}`,
          sublabel: p.nombre || '',
        }));
        root.querySelectorAll('#woo-productos-sheet [data-woo-vinc-row]').forEach((cell) => {
          cell.addEventListener('mousedown', (e) => e.stopPropagation());
          const row = productos.find(r => String(r.id) === cell.dataset.wooVincRow);
          if (!row) return;
          mountCombobox(cell.querySelector('.woo-vinc-combo'), {
            items: productoItemsInline,
            value: row.producto_id ? String(row.producto_id) : '',
            placeholder: 'Buscar y vincular…',
            onSelect: async (item) => {
              if (!item) return;
              const productoId = Number(item.value);
              if (!productoId || productoId === Number(row.producto_id || 0)) return;
              try {
                await api(`/api/woo/productos/${row.id}/vincular`, { method: 'PUT', body: { producto_id: productoId } });
                const prodLocal = (localProductos || []).find(p => Number(p.id) === productoId);
                row.producto_id = productoId;
                row.local_nombre = prodLocal?.nombre || '';
                row.local_sku = prodLocal?.sku || '';
                row.local_precio = prodLocal?.precio ?? row.local_precio;
                actualizarFilaVinculo(row, cell);
                toast('Producto vinculado con ERP', 'success');
                enfocarSiguientePendiente(cell);
              } catch (err) {
                toast(err.message || 'Error vinculando producto', 'error');
                renderWooProductos();
              }
            },
          });
        });
      };
      renderWooProductos();
      root.querySelectorAll('[data-woo-prod-pill]').forEach((btn) => {
        btn.addEventListener('click', () => {
          wooProdPill = btn.dataset.wooProdPill;
          root.querySelectorAll('[data-woo-prod-pill]').forEach(b => b.classList.toggle('active', b.dataset.wooProdPill === wooProdPill));
          renderWooProductos();
        });
      });
      root.querySelector('#woo-prod-search')?.addEventListener('input', (e) => {
        wooProdSearch = e.target.value;
        renderWooProductos();
      });
      root.querySelector('#woo-prod-tipo')?.addEventListener('change', (e) => {
        wooProdTipo = e.target.value;
        renderWooProductos();
      });
      root.querySelector('#woo-prod-status')?.addEventListener('change', (e) => {
        wooProdStatus = e.target.value;
        renderWooProductos();
      });
      root.querySelector('#woo-prod-categoria')?.addEventListener('change', (e) => {
        wooProdCategoria = e.target.value;
        renderWooProductos();
      });

      root.querySelector('#woo-productos-sheet')?.addEventListener('click', async (ev) => {
        const verBtn = ev.target.closest('.woo-btn-ver-prod');
        if (verBtn) {
          await openWooProductoModal(Number(verBtn.dataset.id), localProductos, renderWooView);
          return;
        }
        const impBtn = ev.target.closest('.woo-btn-imp-prod');
        if (impBtn) {
          try {
            const res = await api(`/api/woo/productos/${Number(impBtn.dataset.id)}/importar-erp`, { method: 'POST', body: {} });
            toast(`Producto importado al ERP (Plantilla #${res.plantilla_id})`, 'success');
            await renderWooView();
          } catch (err) {
            toast(err.message || 'Error importando producto', 'error');
          }
          return;
        }
        const unlinkBtn = ev.target.closest('.woo-btn-unlink-prod');
        if (unlinkBtn) {
          const rowId = Number(unlinkBtn.dataset.id);
          try {
            await api(`/api/woo/productos/${rowId}/vincular`, { method: 'DELETE' });
            const row = productos.find(r => Number(r.id) === rowId);
            if (row) {
              row.producto_id = null;
              row.local_nombre = '';
              row.local_sku = '';
              const tr = unlinkBtn.closest('tr');
              const cell = tr?.querySelector('[data-woo-vinc-row]');
              cell?.classList.add('vinc-pendiente');
              const inp = cell?.querySelector('input');
              if (inp) inp.value = '';
              const skuTd = tr?.querySelector('td code')?.closest('td');
              if (skuTd) skuTd.innerHTML = `<code>${esc(row.sku || '-')}</code>`;
              const actDiv = tr?.querySelector('td:last-child .actions');
              if (actDiv) {
                actDiv.innerHTML = `${renderActionBtn({ icon: 'view', title: 'Ver detalle', className: 'woo-btn-ver-prod', attrs: { 'data-id': row.id } })}${renderActionBtn({ icon: 'plus', title: 'Importar producto al ERP', className: 'woo-btn-imp-prod', attrs: { 'data-id': row.id } })}`;
              }
              const setPill = (key, label) => {
                const btn = root.querySelector(`[data-woo-prod-pill="${key}"]`);
                if (btn) btn.textContent = label;
              };
              setPill('all', `Todos (${productos.length})`);
              setPill('unlinked', `Sin vincular (${productos.filter(r => !r.producto_id).length})`);
              setPill('linked', `Vinculados (${productos.filter(r => Boolean(r.producto_id)).length})`);
              setPill('sku_diff', `SKU distinto (${productos.filter(r => r.producto_id && r.sku && r.local_sku && String(r.sku).trim() !== String(r.local_sku).trim()).length})`);
            }
            toast('Producto desvinculado', 'success');
          } catch (err) {
            toast(err.message || 'Error desvinculando producto', 'error');
          }
          return;
        }
        const syncBtn = ev.target.closest('.woo-btn-sync-prod');
        if (syncBtn) {
          try {
            await api(`/api/woo/productos/${Number(syncBtn.dataset.prodId)}/sincronizar`, { method: 'POST', body: {} });
            toast('Producto sincronizado con WooCommerce', 'success');
            await renderWooView();
          } catch (err) {
            toast(err.message || 'Error sincronizando producto', 'error');
          }
        }
      });

      root.querySelector('#woo-envios-sheet')?.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('.woo-btn-edit-envio');
        if (!btn) return;
        const row = metodosEnvio.find(r => Number(r.id) === Number(btn.dataset.id));
        if (!row) return;
        const res = await showFormModal({
          title: `Mapear envío: ${row.title || row.method_id || ''}`,
          submitText: 'Guardar',
          fields: [
            { name: 'producto_servicio_id', label: 'Producto / Servicio ERP', type: 'select', options: [{ value: '', label: '— Sin mapear —' }, ...prodOptions.map(o => ({ value: String(o.value), label: o.label }))], value: row.producto_servicio_id ? String(row.producto_servicio_id) : '' },
          ],
        });
        if (!res) return;
        try {
          await api(`/api/woo/metodos-envio/${row.id}`, { method: 'PUT', body: { producto_servicio_id: res.producto_servicio_id || null } });
          toast('Método de envío actualizado', 'success');
          await renderWooView();
        } catch (err) {
          toast(err.message || 'No se pudo actualizar el método de envío', 'error');
        }
      });

      root.querySelector('#woo-pagos-sheet')?.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('.woo-btn-edit-pago');
        if (!btn) return;
        const row = metodosPago.find(r => Number(r.id) === Number(btn.dataset.id));
        if (!row) return;
        const res = await showFormModal({
          title: `Mapear pasarela: ${row.title || row.gateway_id || ''}`,
          submitText: 'Guardar',
          fields: [
            { name: 'metodo_pago_id', label: 'Método Pago ERP', type: 'select', options: [{ value: '', label: '— Sin mapear —' }, ...mpOptions.map(o => ({ value: String(o.value), label: o.label }))], value: row.metodo_pago_id ? String(row.metodo_pago_id) : '' },
            { name: 'cuenta_id', label: 'Cuenta Contable / Tesorería', type: 'select', options: [{ value: '', label: '— Sin mapear —' }, ...cuentaOptions.map(o => ({ value: String(o.value), label: o.label }))], value: row.cuenta_id ? String(row.cuenta_id) : '' },
          ],
        });
        if (!res) return;
        try {
          await api(`/api/woo/metodos-pago/${row.id}`, {
            method: 'PUT',
            body: {
              metodo_pago_id: res.metodo_pago_id || null,
              cuenta_id: res.cuenta_id || null,
            },
          });
          toast('Pasarela de pago actualizada', 'success');
          await renderWooView();
        } catch (err) {
          toast(err.message || 'No se pudo actualizar la pasarela', 'error');
        }
      });

      root.querySelector('#woo-categorias-sheet')?.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('.woo-btn-edit-categoria');
        if (!btn) return;
        const row = (categoriasWoo || []).find(r => Number(r.id) === Number(btn.dataset.id));
        if (!row) return;
        const res = await showFormModal({
          title: `Mapear categoría: ${row.padre_nombre ? `${row.padre_nombre} / ` : ''}${row.nombre || ''}`,
          submitText: 'Guardar',
          fields: [
            { name: 'erp_categoria_id', label: 'Categoría ERP', type: 'select', options: erpCatOptions, value: row.erp_categoria_id ? String(row.erp_categoria_id) : '' },
          ],
        });
        if (!res) return;
        try {
          await api(`/api/woo/categorias/${row.id}/mapear`, { method: 'PUT', body: { erp_categoria_id: res.erp_categoria_id ? Number(res.erp_categoria_id) : null } });
          toast('Categoría mapeada', 'success');
          await renderWooView();
        } catch (err) {
          toast(err.message || 'No se pudo mapear la categoría', 'error');
        }
      });

      renderDataTable(root.querySelector('#woo-clientes-sheet'), {
        rows: clientes,
        compact: true,
        showColPicker: true,
        tableKey: 'woo:clientes',
        exportFilename: `woo_clientes_${new Date().toISOString().slice(0, 10)}.csv`,
        emptyText: 'No hay clientes importados.',
        columns: [
          { key: 'woo_id', label: 'N° en la tienda', width: 80 },
          { key: 'email', label: 'Email', width: 200 },
          { key: 'dni', label: 'DNI/CUIT', width: 120 },
          { key: 'first_name', label: 'Nombre', width: 130 },
          { key: 'last_name', label: 'Apellido', width: 130 },
          { key: 'contacto_nombre', label: 'Contacto ERP', width: 200 },
        ],
      });

      renderDataTable(root.querySelector('#woo-cupones-sheet'), {
        rows: cupones,
        compact: true,
        showColPicker: true,
        tableKey: 'woo:cupones',
        exportFilename: `woo_cupones_${new Date().toISOString().slice(0, 10)}.csv`,
        emptyText: 'No hay cupones importados.',
        columns: [
          { key: 'woo_id', label: 'N° en la tienda', width: 80 },
          { key: 'code', label: 'Código', width: 150 },
          { key: 'discount_type', label: 'Tipo', width: 140 },
          { key: 'amount', label: 'Monto / %', width: 110, align: 'right', render: r => fmtNum(r.amount) },
          { key: 'usage_count', label: 'Usos', width: 80, align: 'right' },
          { key: 'date_expires', label: 'Vencimiento', width: 150 },
        ],
      });

      renderDataTable(root.querySelector('#woo-descuentos-sheet'), {
        rows: descuentos,
        compact: true,
        showColPicker: true,
        tableKey: 'woo:descuentos',
        exportFilename: `woo_descuentos_${new Date().toISOString().slice(0, 10)}.csv`,
        emptyText: 'No hay descuentos importados.',
        columns: [
          { key: 'woo_order_number', label: 'Pedido Woo', width: 110 },
          { key: 'venta_numero', label: 'Venta', width: 120 },
          { key: 'tipo', label: 'Tipo', width: 90 },
          { key: 'codigo', label: 'Código', width: 140 },
          { key: 'descripcion', label: 'Descripción', width: 220 },
          { key: 'monto', label: 'Monto', width: 110, align: 'right', render: r => fmtMoney(r.monto) },
        ],
      });

      renderDataTable(root.querySelector('#woo-envios-sheet'), {
        rows: metodosEnvio,
        compact: true,
        showColPicker: true,
        tableKey: 'woo:envios',
        exportFilename: `woo_metodos_envio_${new Date().toISOString().slice(0, 10)}.csv`,
        emptyText: 'No hay métodos de envío importados.',
        columns: [
          { key: 'method_id', label: 'Identificador', width: 160 },
          { key: 'title', label: 'Título Woo', width: 200 },
          {
            key: 'producto_servicio_id',
            label: 'Producto / Servicio ERP',
            width: 260,
            render: r => {
              const p = (localProductos || []).find(x => Number(x.id) === Number(r.producto_servicio_id));
              return esc(p ? (p.nombre || p.sku || `#${p.id}`) : (r.producto_servicio_id ? `#${r.producto_servicio_id}` : '—'));
            },
            exportValue: r => r.producto_servicio_id || '',
          },
          {
            key: 'acciones',
            label: 'Acción',
            width: 90,
            render: r => `<div class="actions">${renderActionBtn({ icon: 'edit', title: 'Editar mapeo', className: 'woo-btn-edit-envio', attrs: { 'data-id': r.id } })}</div>`,
          },
        ],
      });

      renderDataTable(root.querySelector('#woo-pagos-sheet'), {
        rows: metodosPago,
        compact: true,
        showColPicker: true,
        tableKey: 'woo:pagos',
        exportFilename: `woo_metodos_pago_${new Date().toISOString().slice(0, 10)}.csv`,
        emptyText: 'No hay pasarelas importadas.',
        columns: [
          { key: 'gateway_id', label: 'Identificador', width: 160 },
          { key: 'title', label: 'Título Woo', width: 200 },
          {
            key: 'metodo_pago_id',
            label: 'Método Pago ERP',
            width: 200,
            render: r => {
              const m = (localMetodosPago || []).find(x => Number(x.id) === Number(r.metodo_pago_id));
              return esc(m ? m.nombre : (r.metodo_pago_id ? `#${r.metodo_pago_id}` : '—'));
            },
            exportValue: r => r.metodo_pago_id || '',
          },
          {
            key: 'cuenta_id',
            label: 'Cuenta Contable',
            width: 240,
            render: r => {
              const c = (cuentas || []).find(x => Number(x.id) === Number(r.cuenta_id));
              return esc(c ? (c.codigo ? `${c.codigo} · ${c.nombre}` : c.nombre) : (r.cuenta_id ? `#${r.cuenta_id}` : '—'));
            },
            exportValue: r => r.cuenta_id || '',
          },
          {
            key: 'acciones',
            label: 'Acción',
            width: 90,
            render: r => `<div class="actions">${renderActionBtn({ icon: 'edit', title: 'Editar mapeo', className: 'woo-btn-edit-pago', attrs: { 'data-id': r.id } })}</div>`,
          },
        ],
      });

      renderDataTable(root.querySelector('#woo-categorias-sheet'), {
        rows: categoriasWoo,
        compact: true,
        showColPicker: true,
        tableKey: 'woo:categorias',
        exportFilename: `woo_categorias_${new Date().toISOString().slice(0, 10)}.csv`,
        emptyText: 'No hay categorías importadas. Tocá Importar Categorías.',
        columns: [
          {
            key: 'nombre',
            label: 'Categoría Woo',
            width: 260,
            render: r => r.padre_nombre ? `<span class="muted">${esc(r.padre_nombre)} / </span>${esc(r.nombre)}` : esc(r.nombre),
          },
          { key: 'slug', label: 'Slug', width: 160 },
          { key: 'cuenta_productos', label: 'Productos', width: 95, align: 'right' },
          {
            key: 'erp_categoria_nombre',
            label: 'Categoría ERP',
            width: 240,
            exportValue: r => r.erp_categoria_nombre || '',
            render: r => r.erp_categoria_id ? esc(r.erp_categoria_nombre || `#${r.erp_categoria_id}`) : '<span class="muted">Sin mapear</span>',
          },
          {
            key: 'acciones',
            label: 'Acción',
            width: 90,
            render: r => `<div class="actions">${renderActionBtn({ icon: 'edit', title: 'Editar mapeo', className: 'woo-btn-edit-categoria', attrs: { 'data-id': r.id } })}</div>`,
          },
        ],
      });

      renderSpreadsheetTable(root.querySelector('#woo-logs-sheet'), {
        rows: logs,
        compact: true,
        readOnly: true,
        columns: [
          { key: 'created_at', label: 'Fecha', width: 160 },
          { key: 'direccion', label: 'Dirección', width: 90 },
          { key: 'entidad', label: 'Entidad', width: 100 },
          { key: 'referencia', label: 'Ref', width: 90 },
          { key: 'estado', label: 'Estado', width: 80 },
          { key: 'mensaje', label: 'Mensaje', width: 420 },
        ],
      });

      const runAction = (btnId, endpoint, body = {}, msgOk = 'Sincronización completada', confirmText = '') => {
        const btn = root.querySelector(btnId);
        if (!btn) return;
        btn.addEventListener('click', async () => {
          if (confirmText) {
            const ok = await showConfirmModal(confirmText, { title: 'Confirmar operación sensible', confirmLabel: 'Confirmar' });
            if (!ok) return;
          }
          btn.disabled = true;
          try {
            const res = await api(endpoint, { method: 'POST', body: { ...body, ...(selectedTiendaId ? { tienda_id: selectedTiendaId } : (config?.id ? { tienda_id: config.id } : {})) } });
            toast(`${msgOk}${res?.count !== undefined ? ` (${res.count})` : ''}`, 'success');
            await renderWooView();
          } catch (err) {
            toast(err.message || 'Error en sincronización', 'error');
          } finally {
            btn.disabled = false;
          }
        });
      };

      root.querySelector('#woo-btn-mock-import')?.addEventListener('click', () => openMockImportModal(renderWooView));
      runAction('#woo-btn-mock-clear', '/api/woo/pedidos/mock/clear', {}, 'Pedidos de ejemplo eliminados', '¿Eliminar todos los pedidos cargados como ejemplo?');
      runAction('#woo-btn-retry-errors', '/api/woo/pedidos/reprocesar-errores', {}, 'Reproceso de errores finalizado');
      root.querySelector('#woo-btn-ventas-historicas')?.addEventListener('click', async () => {
        const tiendaId = selectedTiendaId || config?.id || null;
        try {
          const prev = await api('/api/woo/pedidos/crear-ventas-historicas', { method: 'POST', body: { preview: true, ...(tiendaId ? { tienda_id: tiendaId } : {}) } });
          if (!prev?.elegibles) { toast(`Sin pedidos históricos elegibles (${prev?.omitidas?.length || 0} omitidos)`); return; }
          const ok = await showConfirmModal(`Hay ${prev.elegibles} pedido(s) histórico(s) sin venta en estado facturable. ¿Crear sus ventas ahora?`, { title: 'Crear ventas históricas', confirmLabel: 'Crear ventas' });
          if (!ok) return;
          const res = await api('/api/woo/pedidos/crear-ventas-historicas', { method: 'POST', body: { ...(tiendaId ? { tienda_id: tiendaId } : {}) } });
          toast(`Ventas históricas: ${res.creadas} creadas · ${res.omitidas?.length || 0} omitidas · ${res.errores?.length || 0} errores`);
          await renderWooView();
        } catch (err) { toast(err.message || 'Error en ventas históricas', 'error'); }
      });
      runAction('#woo-btn-polling', '/api/woo/sync/pedidos', { polling: true }, 'Búsqueda de pedidos ejecutada');
      runAction('#woo-btn-sync-pedidos', '/api/woo/sync/pedidos', { page: 1, per_page: 100 }, 'Pedidos sincronizados (últimos modificados)');

      // Histórico completo: recorre todas las páginas de la tienda. Se hace desde
      // el navegador para poder mostrar progreso y no colgar una sola petición.
      const histBtn = root.querySelector('#woo-btn-sync-historico');
      if (histBtn) {
        histBtn.addEventListener('click', async () => {
          const ok = await showConfirmModal(
            'Se va a recorrer todo el historial de pedidos de la tienda. Los anteriores a la fecha de corte se guardan como histórico; los posteriores generan venta y cobro. ¿Continuar?',
            { title: 'Traer histórico completo', confirmLabel: 'Traer todo' },
          );
          if (!ok) return;
          const originalText = histBtn.textContent;
          histBtn.disabled = true;
          let page = 1;
          let total = 0;
          let created = 0;
          let errors = 0;
          try {
            while (page <= 500) {
              histBtn.textContent = `Importando... ${total} pedidos`;
              const res = await api('/api/woo/sync/pedidos', { method: 'POST', body: { page, per_page: 100, order: 'asc' } });
              total += Number(res?.count || 0);
              created += Number(res?.created || 0);
              errors += Number(res?.errors || 0);
              if (Number(res?.count || 0) < 100) break;
              page++;
            }
            toast(`Histórico importado: ${total} pedidos, ${created} ventas nuevas${errors ? `, ${errors} con error` : ''}`, 'success');
            await renderWooView();
          } catch (err) {
            toast(err.message || 'Error trayendo el histórico', 'error');
          } finally {
            histBtn.disabled = false;
            histBtn.textContent = originalText;
          }
        });
      }
      runAction('#woo-btn-importar-erp-masivo', '/api/woo/productos/importar-erp-masivo', {}, 'Productos importados al ERP masivamente');
      runAction('#woo-btn-sync-masivo', '/api/woo/productos/sincronizar-masivo', {}, 'Sincronización masiva completada', '¿Sincronizar masivamente stock y precios hacia WooCommerce?');
      runAction('#woo-btn-import-productos', '/api/woo/sync/productos', {}, 'Productos importados');
      runAction('#woo-btn-sync-stock', '/api/woo/sync/stock', {}, 'Stock enviado a WooCommerce', '¿Sobrescribir stock en WooCommerce con el stock disponible del ERP?');
      runAction('#woo-btn-sync-precios', '/api/woo/sync/precios', {}, 'Precios enviados a WooCommerce', '¿Sobrescribir precios en WooCommerce con las listas del ERP?');
      runAction('#woo-btn-import-clientes', '/api/woo/sync/clientes', {}, 'Clientes importados');
      runAction('#woo-btn-import-cupones', '/api/woo/sync/cupones', {}, 'Cupones importados');
      runAction('#woo-btn-import-envios', '/api/woo/sync/metodos-envio', {}, 'Métodos de envío importados');
      runAction('#woo-btn-import-categorias', '/api/woo/sync/categorias', {}, 'Categorías importadas');
      runAction('#woo-btn-import-pagos', '/api/woo/sync/metodos-pago', {}, 'Pasarelas importadas');
      runAction('#woo-btn-test', '/api/woo/config/test', {}, 'Conexión exitosa con WooCommerce');

      root.querySelector('#woo-tienda-select')?.addEventListener('change', (e) => {
        const v = e.target.value;
        if (v) localStorage.setItem('woo_tienda_id', v); else localStorage.removeItem('woo_tienda_id');
        const url = new URL(window.location.href);
        if (v) url.searchParams.set('tienda_id', v); else url.searchParams.delete('tienda_id');
        window.history.replaceState({}, '', url);
        renderWooView();
      });
      root.querySelector('#woo-btn-nueva-tienda')?.addEventListener('click', async () => {
        const nombre = await showPromptModal('Nombre de la nueva tienda WooCommerce:', { title: 'Nueva tienda', defaultValue: 'Nueva tienda', required: true });
        if (!nombre) return;
        try {
          const created = await api('/api/woo/tiendas', { method: 'POST', body: { nombre_tienda: nombre, activo: 0, es_default: 0 } });
          toast('Tienda creada. Completá las credenciales y guardá.', 'success');
          localStorage.setItem('woo_tienda_id', String(created?.id || ''));
          await renderWooView();
        } catch (err) { toast(err.message || 'No se pudo crear la tienda', 'error'); }
      });
      root.querySelector('#woo-btn-migrar-global')?.addEventListener('click', async () => {
        const ok = await showConfirmModal({ title: 'Agrupar en tienda global', message: 'Se van a agrupar los perfiles que apunten a la misma tienda física (misma URL y credenciales) en una tienda global compartida, y se espejan los pedidos ya importados. ¿Continuar?', confirmText: 'Migrar' });
        if (!ok) return;
        try {
          const res = await api('/api/woo/tiendas-globales/migrar', { method: 'POST', body: {} });
          toast(`Migración lista: ${res?.globales_creadas ?? 0} global(es), ${res?.perfiles_vinculados ?? 0} perfil(es) vinculado(s), ${res?.pedidos_globales ?? 0} pedido(s) espejado(s).`, 'success');
          await renderWooView();
        } catch (err) { toast(err.message || 'No se pudo migrar', 'error'); }
      });
      const form = root.querySelector('#woo-config-form');
      if (form) {
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(form);
          const estadosVenta = [...form.querySelectorAll('[name="estados_venta"]:checked')].map(i => i.value);
          const payload = {
            tienda_id: fd.get('tienda_id') || undefined,
            nombre_tienda: fd.get('nombre_tienda') || 'Tienda Principal',
            es_default: form.querySelector('[name="es_default"]').checked ? 1 : 0,
            store_url: fd.get('store_url'),
            consumer_key: fd.get('consumer_key'),
            consumer_secret: fd.get('consumer_secret'),
            webhook_secreto: fd.get('webhook_secreto') || '',
            meta_key_dni: fd.get('meta_key_dni'),
            meta_key_tipo_documento: fd.get('meta_key_tipo_documento'),
            polling_intervalo_min: Number(fd.get('polling_intervalo_min') || 3),
            fecha_corte_historico: fd.get('fecha_corte_historico') || '',
            ubicacion_stock_id: fd.get('ubicacion_stock_id') || null,
            lista_precio_normal_id: fd.get('lista_precio_normal_id') || null,
            lista_precio_oferta_id: fd.get('lista_precio_oferta_id') || null,
            diario_venta_id: fd.get('diario_venta_id') || null,
            termino_pago_id: fd.get('termino_pago_id') || null,
            estados_venta: estadosVenta,
            payment_methods: fd.get('payment_methods') || '',
            tienda_global_id: fd.get('tienda_global_id') || null,
            publica_stock: form.querySelector('[name="publica_stock"]').checked ? 1 : 0,
            publica_precio: form.querySelector('[name="publica_precio"]').checked ? 1 : 0,
            reservar_al_ingresar: form.querySelector('[name="reservar_al_ingresar"]').checked ? 1 : 0,
            activo: form.querySelector('[name="activo"]').checked ? 1 : 0,
            polling_activo: form.querySelector('[name="polling_activo"]').checked ? 1 : 0,
            sync_stock_auto: form.querySelector('[name="sync_stock_auto"]').checked ? 1 : 0,
            auto_confirmar_venta: form.querySelector('[name="auto_confirmar_venta"]').checked ? 1 : 0,
            auto_registrar_cobro: form.querySelector('[name="auto_registrar_cobro"]').checked ? 1 : 0,
            validar_padron_afip: form.querySelector('[name="validar_padron_afip"]').checked ? 1 : 0,
            modo_mock: form.querySelector('[name="modo_mock"]').checked ? 1 : 0,
          };
          try {
            await api('/api/woo/config', { method: 'PUT', body: payload });
            toast('Configuración WooCommerce guardada', 'success');
            await renderWooView();
          } catch (err) {
            toast(err.message || 'Error guardando configuración', 'error');
          }
        });
      }
    },
  });
}
