import { api, toast } from '../../../lib/api.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { esc, fmtMoney } from '../../../lib/format.js';
import { renderDataTable, showFormModal } from '../../../lib/engine/index.js';
import { registerViewShortcuts } from '../../../lib/shortcuts.js';
import { ESTADOS_CAJA_SESION, CARACTERES_DOCUMENTO, TIPOS_CUENTA_TESORERIA } from '../../../lib/ssotConstants.js';
import { mountBarcodeInput, watchHidBarcodeScanner } from '../../../lib/barcodeScanner.js';
import { registerRouteUnmount } from '../../../router.js';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export async function renderPosView() {
  const appView = document.getElementById('app-view');
  if (!appView) return;

  const state = {
    contexto: null,
    productos: [],
    clientes: [],
    sesiones: [],
    cart: [],
    contactoId: null,
    tipoComprobante: 'FA-B',
    caracter: CARACTERES_DOCUMENTO.FISCAL,
    emitirAfip: false,
    cuentaId: null,
    metodo: 'Efectivo',
    montoRecibido: '',
    ultimaVenta: null,
    showHistorial: false,
    searchText: '',
  };

  const loadContext = async () => {
    const [ctx, clientesRes, sesionesRes] = await Promise.all([
      api('/api/pos/contexto'),
      api('/api/contactos?es_cliente=1&limit=200').catch(() => []),
      api('/api/pos/sesiones?limit=15').catch(() => []),
    ]);
    state.contexto = ctx;
    state.clientes = Array.isArray(clientesRes) ? clientesRes : (clientesRes?.rows || []);
    state.sesiones = Array.isArray(sesionesRes) ? sesionesRes : [];
    if (!state.contactoId && ctx?.consumidor_final?.id) {
      state.contactoId = ctx.consumidor_final.id;
    }
    if (ctx?.sesion?.cuenta_id) {
      state.cuentaId = ctx.sesion.cuenta_id;
    } else if (!state.cuentaId && ctx?.cuentas?.length) {
      const caja = ctx.cuentas.find(c => c.tipo === TIPOS_CUENTA_TESORERIA.CAJA || c.tipo === TIPOS_CUENTA_TESORERIA.EFECTIVO) || ctx.cuentas[0];
      state.cuentaId = caja.id;
    }
    if (ctx?.metodos_pago?.length && !ctx.metodos_pago.some(m => m.nombre === state.metodo)) {
      state.metodo = ctx.metodos_pago[0].nombre;
    }
  };

  const loadProductos = async (q = '') => {
    const ses = state.contexto?.sesion;
    const params = new URLSearchParams({ q, limit: '36' });
    if (ses?.lista_precio_id) params.set('lista_precio_id', String(ses.lista_precio_id));
    if (ses?.ubicacion_id) params.set('ubicacion_id', String(ses.ubicacion_id));
    state.productos = await api(`/api/pos/productos?${params.toString()}`);
    return state.productos;
  };

  const calcCartTotals = () => {
    let total = 0;
    for (const item of state.cart) {
      const sub = round2(item.cantidad * item.precio_unitario * (1 - (Number(item.descuento_pct || 0) / 100)));
      item.subtotal = sub;
      total += sub;
    }
    return round2(total);
  };

  const addToCart = (prod) => {
    const existing = state.cart.find(c => Number(c.producto_id) === Number(prod.id));
    if (existing) {
      existing.cantidad = round2(existing.cantidad + 1);
    } else {
      state.cart.push({
        producto_id: prod.id,
        nombre: prod.nombre,
        sku: prod.sku || prod.codigo_barras || '',
        cantidad: 1,
        precio_unitario: Number(prod.precio_unitario || 0),
        descuento_pct: 0,
        alicuota_iva: Number(prod.alicuota_iva ?? 21),
      });
    }
    render();
  };

  const openTicketPdf = async (ventaId) => {
    try {
      await openPdfFromGetEndpoint(`/api/print/venta/${ventaId}/pdf?formato=ticket80`);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleMovimientoModal = async () => {
    const ses = state.contexto?.sesion;
    if (!ses) return;
    await showFormModal({
      title: `Movimiento de Caja — Sesión #${ses.id}`,
      fields: [
        {
          name: 'tipo',
          label: 'Tipo',
          type: 'select',
          required: true,
          options: [
            { value: 'ingreso', label: 'Ingreso de efectivo' },
            { value: 'retiro', label: 'Retiro de efectivo' },
          ],
        },
        { name: 'monto', label: 'Monto ($)', type: 'number', required: true, min: 0.01, step: '0.01' },
        { name: 'concepto', label: 'Concepto', type: 'text', placeholder: 'Ej: Cambio inicial / Pago flete' },
      ],
      initialState: { tipo: 'retiro', monto: '', concepto: '' },
      submitText: 'Registrar',
      onSubmit: async (data) => {
        await api(`/api/pos/sesiones/${ses.id}/movimientos`, { method: 'POST', body: data });
        toast('Movimiento registrado en caja', 'ok');
        await loadContext();
        render();
      },
    });
  };

  const handleCerrarCajaModal = async () => {
    const ses = state.contexto?.sesion;
    if (!ses) return;
    await showFormModal({
      title: `Cerrar Caja POS — Sesión #${ses.id}`,
      fields: [
        {
          name: 'saldo_contado_efectivo',
          label: `Efectivo contado (Esperado: ${fmtMoney(ses.saldo_esperado_efectivo)})`,
          type: 'number',
          required: true,
          min: 0,
          step: '0.01',
        },
        { name: 'observaciones', label: 'Observaciones de cierre', type: 'textarea', full: true },
      ],
      initialState: {
        saldo_contado_efectivo: Number(ses.saldo_esperado_efectivo || 0).toFixed(2),
        observaciones: '',
      },
      submitText: 'Cerrar y Arquear Caja',
      onSubmit: async (data) => {
        const res = await api(`/api/pos/sesiones/${ses.id}/cerrar`, { method: 'POST', body: data });
        const diff = Number(res?.sesion?.diferencia_arqueo || 0);
        toast(
          diff === 0
            ? 'Caja cerrada sin diferencias de arqueo'
            : `Caja cerrada. Diferencia de arqueo: ${fmtMoney(diff)}`,
          diff === 0 ? 'ok' : 'warn',
        );
        state.cart = [];
        await loadContext();
        render();
      },
    });
  };

  const handleCobrar = async () => {
    if (!state.contexto?.sesion) {
      toast('Abrí una sesión de caja antes de cobrar.', 'warn');
      return;
    }
    if (state.cart.length === 0) {
      toast('Agregá al menos un producto al carrito.', 'warn');
      return;
    }
    const total = calcCartTotals();
    const recibido = state.montoRecibido !== '' ? Number(state.montoRecibido) : total;
    if (state.metodo.toLowerCase() === 'efectivo' && recibido < total) {
      toast(`El monto recibido (${fmtMoney(recibido)}) es menor al total (${fmtMoney(total)}).`, 'warn');
      return;
    }

    try {
      const res = await api('/api/pos/ventas', {
        method: 'POST',
        body: {
          caja_sesion_id: state.contexto.sesion.id,
          contacto_id: state.contactoId,
          caracter: state.caracter,
          tipo_comprobante: state.tipoComprobante,
          emitir_afip: state.emitirAfip,
          lineas: state.cart,
          pagos: [{
            cuenta_id: state.cuentaId || state.contexto.sesion.cuenta_id,
            metodo: state.metodo,
            monto: total,
          }],
        },
      });
      state.ultimaVenta = res.venta;
      state.cart = [];
      state.montoRecibido = '';
      state.searchText = '';
      await loadContext();
      await loadProductos('');
      if (res.afip_error) {
        toast(`Venta #${res.venta?.numero || res.venta_id} cobrada, pero falló AFIP: ${res.afip_error}`, 'warn');
      } else {
        toast(`Venta ${res.venta?.numero || `#${res.venta_id}`} cobrada por ${fmtMoney(total)}`, 'ok');
      }
      render();
      document.getElementById('pos-search-input')?.focus();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const renderHistorial = (host) => {
    if (!host) return;
    renderDataTable(host, {
      rows: state.sesiones,
      emptyText: 'Sin sesiones de caja registradas.',
      columns: [
        { label: '#', render: r => `#${r.id}` },
        { label: 'Cuenta / Caja', render: r => esc(r.cuenta_nombre || `Cuenta #${r.cuenta_id}`) },
        { label: 'Estado', render: r => `<span class="badge ${r.estado === ESTADOS_CAJA_SESION.ABIERTA ? 'badge-ok' : 'badge-muted'}">${esc(r.estado)}</span>` },
        { label: 'Apertura', render: r => esc((r.fecha_apertura || '').slice(0, 16).replace('T', ' ')) },
        { label: 'Inicial', align: 'right', render: r => fmtMoney(r.saldo_inicial) },
        { label: 'Ventas', align: 'right', render: r => fmtMoney(r.total_ventas) },
        { label: 'Esperado Ef.', align: 'right', render: r => fmtMoney(r.saldo_esperado_efectivo) },
        { label: 'Diferencia', align: 'right', render: r => fmtMoney(r.diferencia_arqueo) },
      ],
    });
  };

  const render = () => {
    const ctx = state.contexto;
    const ses = ctx?.sesion || null;
    const total = calcCartTotals();
    const recibidoNum = state.montoRecibido !== '' ? Number(state.montoRecibido) : total;
    const vuelto = state.metodo.toLowerCase() === 'efectivo' ? Math.max(0, round2(recibidoNum - total)) : 0;

    if (!ses) {
      const cuentasOpts = (ctx?.cuentas || []).map(c => `<option value="${esc(c.id)}" ${Number(c.id) === Number(state.cuentaId) ? 'selected' : ''}>${esc(c.nombre)} (${esc(c.tipo)})</option>`).join('');
      const ubiOpts = `<option value="">-- Stock general --</option>` + (ctx?.ubicaciones || []).map(u => `<option value="${esc(u.id)}">${esc(u.nombre)}</option>`).join('');
      const listaOpts = `<option value="">-- Precio base --</option>` + (ctx?.listas_precios || []).map(l => `<option value="${esc(l.id)}">${esc(l.nombre)}</option>`).join('');
      const pvOpts = `<option value="">-- Por defecto --</option>` + (ctx?.puntos_venta || []).map(p => `<option value="${esc(p.numero)}">PV ${esc(p.numero)}</option>`).join('');

      appView.innerHTML = `
        <div class="page-header">
          <div>
            <h1>Punto de Venta (POS)</h1>
            <p class="muted">Abrí una sesión de caja para comenzar a cobrar en mostrador.</p>
          </div>
        </div>
        <div class="card mb-md">
          <div class="card-header"><h2>Apertura de Caja</h2></div>
          <form id="pos-open-form" class="form-grid" data-allow-enter="true">
            <label><span>Caja / Cuenta *</span><select name="cuenta_id" required>${cuentasOpts}</select></label>
            <label><span>Saldo Inicial Efectivo ($)</span><input type="number" name="saldo_inicial" step="0.01" min="0" value="0" required /></label>
            <label><span>Depósito / Ubicación</span><select name="ubicacion_id">${ubiOpts}</select></label>
            <label><span>Lista de Precios</span><select name="lista_precio_id">${listaOpts}</select></label>
            <label><span>Punto de Venta</span><select name="punto_venta">${pvOpts}</select></label>
            <label class="full"><span>Observaciones</span><input type="text" name="observaciones" placeholder="Turno mañana / caja principal" /></label>
            <div class="full pos-open-actions">
              <button type="submit" class="btn btn-primary">Abrir Caja POS</button>
            </div>
          </form>
        </div>
        <div class="card">
          <div class="card-header"><h2>Historial de Sesiones</h2></div>
          <div id="pos-sesiones-table"></div>
        </div>
      `;

      document.getElementById('pos-open-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        try {
          await api('/api/pos/sesiones/abrir', {
            method: 'POST',
            body: {
              cuenta_id: Number(fd.get('cuenta_id')),
              saldo_inicial: Number(fd.get('saldo_inicial') || 0),
              ubicacion_id: fd.get('ubicacion_id') ? Number(fd.get('ubicacion_id')) : null,
              lista_precio_id: fd.get('lista_precio_id') ? Number(fd.get('lista_precio_id')) : null,
              punto_venta: fd.get('punto_venta') || '',
              observaciones: fd.get('observaciones') || '',
            },
          });
          toast('Sesión POS abierta', 'ok');
          await loadContext();
          await loadProductos('');
          render();
          document.getElementById('pos-search-input')?.focus();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
      renderHistorial(document.getElementById('pos-sesiones-table'));
      return;
    }

    const clienteOpts = (state.clientes || []).map(c =>
      `<option value="${esc(c.id)}" ${Number(c.id) === Number(state.contactoId) ? 'selected' : ''}>${esc(c.nombre)}</option>`,
    ).join('');
    const metodoOpts = (ctx?.metodos_pago || []).length
      ? ctx.metodos_pago.map(m => `<option value="${esc(m.nombre)}" ${m.nombre === state.metodo ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')
      : ['Efectivo', 'Transferencia', 'Tarjeta Débito', 'Tarjeta Crédito', 'Mercado Pago'].map(m =>
        `<option value="${esc(m)}" ${m === state.metodo ? 'selected' : ''}>${esc(m)}</option>`,
      ).join('');
    const cuentaOpts = (ctx?.cuentas || []).map(c =>
      `<option value="${esc(c.id)}" ${Number(c.id) === Number(state.cuentaId) ? 'selected' : ''}>${esc(c.nombre)}</option>`,
    ).join('');

    const prodCardsHtml = state.productos.length
      ? state.productos.map(p => `
          <button type="button" class="pos-prod-card" data-pos-add="${esc(p.id)}">
            <div class="pos-prod-name">${esc(p.nombre)}</div>
            <div class="pos-prod-meta">
              <span>${esc(p.codigo_barras || p.sku || `ID ${p.id}`)}</span>
              <span>Stock: ${esc(p.stock_disponible)}</span>
            </div>
            <div class="pos-prod-price">${fmtMoney(p.precio_unitario)}</div>
          </button>
        `).join('')
      : '<div class="muted pos-empty">No se encontraron productos para vender.</div>';

    const cartRowsHtml = state.cart.length
      ? state.cart.map((item, idx) => `
          <div class="pos-cart-row" data-cart-idx="${idx}">
            <div class="pos-cart-info">
              <div class="pos-cart-name">${esc(item.nombre)}</div>
              <div class="pos-cart-sku muted">${esc(item.sku)} · ${fmtMoney(item.precio_unitario)} c/u</div>
            </div>
            <div class="pos-cart-controls">
              <button type="button" class="btn btn-sm" data-cart-dec="${idx}">−</button>
              <input type="number" class="pos-cart-qty" data-cart-qty="${idx}" min="0.01" step="1" value="${esc(item.cantidad)}" />
              <button type="button" class="btn btn-sm" data-cart-inc="${idx}">+</button>
              <div class="pos-cart-sub">${fmtMoney(item.subtotal)}</div>
              <button type="button" class="btn btn-sm btn-danger" data-cart-del="${idx}" title="Quitar">×</button>
            </div>
          </div>
        `).join('')
      : '<div class="muted pos-empty">Escaneá un código de barras o hacé clic en un producto.</div>';

    appView.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Punto de Venta (POS)</h1>
          <div class="pos-session-badges">
            <span class="badge badge-ok">Sesión #${esc(ses.id)} Abierta</span>
            <span class="badge badge-muted">Ventas: ${fmtMoney(ses.total_ventas)}</span>
            <span class="badge badge-muted">Efectivo esperado: ${fmtMoney(ses.saldo_esperado_efectivo)}</span>
          </div>
        </div>
        <div class="actions">
          ${state.ultimaVenta ? `<button type="button" class="btn" id="pos-btn-print-last" data-shortcut="f10">Imprimir Último Ticket (F10)</button>` : ''}
          <button type="button" class="btn" id="pos-btn-mov" data-shortcut="f4">Ingreso / Retiro (F4)</button>
          <button type="button" class="btn" id="pos-btn-hist">${state.showHistorial ? 'Volver al POS' : 'Sesiones'}</button>
          <button type="button" class="btn btn-danger" id="pos-btn-cerrar" data-shortcut="f12">Cerrar Caja (F12)</button>
        </div>
      </div>

      ${state.showHistorial ? `
        <div class="card">
          <div class="card-header"><h2>Historial de Sesiones de Caja</h2></div>
          <div id="pos-sesiones-table"></div>
        </div>
      ` : `
        <div class="pos-layout">
          <div class="pos-catalog card">
            <div class="pos-search-bar">
              <input
                type="search"
                id="pos-search-input"
                data-shortcut="f2"
                placeholder="Escaneá código de barras, SKU o buscá producto (F2)..."
                value="${esc(state.searchText)}"
                autocomplete="off"
              />
            </div>
            <div class="pos-prod-grid" id="pos-prod-grid">${prodCardsHtml}</div>
          </div>

          <div class="pos-ticket card">
            <div class="pos-ticket-header">
              <label><span>Cliente (F6)</span><select id="pos-cliente-select" data-shortcut="f6">${clienteOpts}</select></label>
              <label>
                <span>Comprobante (F7)</span>
                <select id="pos-tipo-select">
                  <option value="FA-B" ${state.tipoComprobante === 'FA-B' ? 'selected' : ''}>Factura B</option>
                  <option value="FA-A" ${state.tipoComprobante === 'FA-A' ? 'selected' : ''}>Factura A</option>
                  <option value="FA-C" ${state.tipoComprobante === 'FA-C' ? 'selected' : ''}>Factura C</option>
                  <option value="FX" ${state.tipoComprobante === 'FX' ? 'selected' : ''}>Interno (FX)</option>
                </select>
              </label>
            </div>

            <div class="pos-cart-list">${cartRowsHtml}</div>

            <div class="pos-pay-box">
              <div class="pos-total-row">
                <span>Total a Cobrar</span>
                <strong class="pos-total-amount">${fmtMoney(total)}</strong>
              </div>
              <div class="pos-pay-grid">
                <label><span>Medio de Pago (F8)</span><select id="pos-metodo-select">${metodoOpts}</select></label>
                <label><span>Cuenta Destino</span><select id="pos-cuenta-select">${cuentaOpts}</select></label>
                <label>
                  <span>Recibido ($) (Alt+R)</span>
                  <input type="number" id="pos-recibido-input" data-shortcut="alt+r" step="0.01" min="0" placeholder="${total.toFixed(2)}" value="${esc(state.montoRecibido)}" />
                </label>
                <div class="pos-vuelto-box">
                  <span class="muted">Vuelto</span>
                  <strong>${fmtMoney(vuelto)}</strong>
                </div>
              </div>
              <label class="pos-afip-check">
                <input type="checkbox" id="pos-afip-check" ${state.emitirAfip ? 'checked' : ''} />
                <span>Emitir CAE AFIP automáticamente</span>
              </label>
              <button type="button" class="btn btn-primary pos-pay-btn" id="pos-btn-cobrar" data-shortcut="f9">
                Cobrar y Confirmar (F9)
              </button>
            </div>
          </div>
        </div>
      `}
    `;

    document.getElementById('pos-btn-mov')?.addEventListener('click', handleMovimientoModal);
    document.getElementById('pos-btn-cerrar')?.addEventListener('click', handleCerrarCajaModal);
    document.getElementById('pos-btn-hist')?.addEventListener('click', () => {
      state.showHistorial = !state.showHistorial;
      render();
    });
    document.getElementById('pos-btn-print-last')?.addEventListener('click', () => {
      if (state.ultimaVenta?.id) openTicketPdf(state.ultimaVenta.id);
    });

    if (state.showHistorial) {
      renderHistorial(document.getElementById('pos-sesiones-table'));
      return;
    }

    const searchEl = document.getElementById('pos-search-input');
    let searchTimer = null;
    searchEl?.addEventListener('input', (e) => {
      state.searchText = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        await loadProductos(state.searchText);
        const grid = document.getElementById('pos-prod-grid');
        if (grid) {
          grid.innerHTML = state.productos.length
            ? state.productos.map(p => `
                <button type="button" class="pos-prod-card" data-pos-add="${esc(p.id)}">
                  <div class="pos-prod-name">${esc(p.nombre)}</div>
                  <div class="pos-prod-meta">
                    <span>${esc(p.codigo_barras || p.sku || `ID ${p.id}`)}</span>
                    <span>Stock: ${esc(p.stock_disponible)}</span>
                  </div>
                  <div class="pos-prod-price">${fmtMoney(p.precio_unitario)}</div>
                </button>
              `).join('')
            : '<div class="muted pos-empty">No se encontraron productos para vender.</div>';
          bindProductClicks();
        }
      }, 150);
    });

    mountBarcodeInput(searchEl, {
      onScan: async (q) => {
        const list = await loadProductos(q);
        if (list.length === 1 || list.some(p => p.exact_match)) {
          addToCart(list[0]);
          state.searchText = '';
          await loadProductos('');
          render();
          document.getElementById('pos-search-input')?.focus();
        } else {
          toast(`No se encontró coincidencia exacta para "${q}"`, 'warn');
        }
      },
    });

    const bindProductClicks = () => {
      appView.querySelectorAll('[data-pos-add]').forEach(btn => {
        btn.addEventListener('click', () => {
          const prod = state.productos.find(p => Number(p.id) === Number(btn.dataset.posAdd));
          if (prod) addToCart(prod);
        });
      });
    };
    bindProductClicks();

    appView.querySelectorAll('[data-cart-dec]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.cartDec);
        const item = state.cart[idx];
        if (!item) return;
        if (item.cantidad <= 1) state.cart.splice(idx, 1);
        else item.cantidad = round2(item.cantidad - 1);
        render();
      });
    });
    appView.querySelectorAll('[data-cart-inc]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.cartInc);
        const item = state.cart[idx];
        if (!item) return;
        item.cantidad = round2(item.cantidad + 1);
        render();
      });
    });
    appView.querySelectorAll('[data-cart-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.cart.splice(Number(btn.dataset.cartDel), 1);
        render();
      });
    });
    appView.querySelectorAll('[data-cart-qty]').forEach(inp => {
      inp.addEventListener('change', () => {
        const idx = Number(inp.dataset.cartQty);
        const qty = Number(inp.value);
        if (!state.cart[idx]) return;
        if (qty <= 0) state.cart.splice(idx, 1);
        else state.cart[idx].cantidad = qty;
        render();
      });
    });

    document.getElementById('pos-cliente-select')?.addEventListener('change', (e) => {
      state.contactoId = Number(e.target.value);
    });
    document.getElementById('pos-tipo-select')?.addEventListener('change', (e) => {
      state.tipoComprobante = e.target.value;
      state.caracter = e.target.value === 'FX' ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL;
    });
    document.getElementById('pos-metodo-select')?.addEventListener('change', (e) => {
      state.metodo = e.target.value;
      render();
    });
    document.getElementById('pos-cuenta-select')?.addEventListener('change', (e) => {
      state.cuentaId = Number(e.target.value);
    });
    document.getElementById('pos-recibido-input')?.addEventListener('input', (e) => {
      state.montoRecibido = e.target.value;
      const tot = calcCartTotals();
      const rec = e.target.value !== '' ? Number(e.target.value) : tot;
      const v = state.metodo.toLowerCase() === 'efectivo' ? Math.max(0, round2(rec - tot)) : 0;
      const vueltoEl = appView.querySelector('.pos-vuelto-box strong');
      if (vueltoEl) vueltoEl.textContent = fmtMoney(v);
    });
    document.getElementById('pos-afip-check')?.addEventListener('change', (e) => {
      state.emitirAfip = e.target.checked;
    });
    document.getElementById('pos-btn-cobrar')?.addEventListener('click', handleCobrar);
  };

  const focusSearch = () => {
    const el = document.getElementById('pos-search-input');
    if (el) {
      el.focus();
      if (typeof el.select === 'function') el.select();
    }
  };

  const focusLastCartQty = () => {
    const inputs = appView.querySelectorAll('.pos-cart-qty');
    const last = inputs[inputs.length - 1];
    if (last) {
      last.focus();
      if (typeof last.select === 'function') last.select();
    } else {
      toast('El carrito está vacío', 'warn');
    }
  };

  const cycleTipoComprobante = () => {
    const tipos = ['FA-B', 'FA-A', 'FA-C', 'FX'];
    const idx = tipos.indexOf(state.tipoComprobante);
    const next = tipos[(idx + 1) % tipos.length];
    state.tipoComprobante = next;
    state.caracter = next === 'FX' ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL;
    render();
    toast(`Comprobante: ${next}`, 'info');
  };

  const cycleMetodoPago = () => {
    const sel = document.getElementById('pos-metodo-select');
    if (!sel || !sel.options.length) return;
    const nextIdx = (sel.selectedIndex + 1) % sel.options.length;
    state.metodo = sel.options[nextIdx].value;
    render();
    toast(`Medio de pago: ${state.metodo}`, 'info');
  };

  registerViewShortcuts([
    { combo: 'f2', label: 'Enfocar buscador / lector de barras', allowInInput: true, handler: focusSearch },
    { combo: 'f3', label: 'Editar cantidad del último ítem', allowInInput: true, handler: focusLastCartQty },
    { combo: 'f4', label: 'Ingreso / retiro de caja POS', allowInInput: true, handler: handleMovimientoModal },
    { combo: 'f6', label: 'Seleccionar cliente', allowInInput: true, handler: () => document.getElementById('pos-cliente-select')?.focus() },
    { combo: 'f7', label: 'Cambiar tipo de comprobante', allowInInput: true, handler: cycleTipoComprobante },
    { combo: 'f8', label: 'Cambiar medio de pago', allowInInput: true, handler: cycleMetodoPago },
    { combo: 'f9', label: 'Cobrar y confirmar venta POS', allowInInput: true, handler: handleCobrar },
    {
      combo: 'f10',
      label: 'Imprimir último ticket',
      allowInInput: true,
      handler: () => {
        if (state.ultimaVenta?.id) openTicketPdf(state.ultimaVenta.id);
        else toast('Todavía no hay una venta reciente para reimprimir', 'warn');
      },
    },
    {
      combo: 'f12',
      label: 'Cerrar caja POS',
      allowInInput: true,
      handler: handleCerrarCajaModal,
    },
    {
      combo: 'alt+r',
      label: 'Ingresar monto recibido ($)',
      allowInInput: true,
      handler: () => {
        const el = document.getElementById('pos-recibido-input');
        if (el) { el.focus(); el.select?.(); }
      },
    },
    {
      combo: 'alt+backspace',
      label: 'Quitar último ítem del carrito',
      allowInInput: true,
      handler: () => {
        if (!state.cart.length) return;
        const removed = state.cart.pop();
        render();
        toast(`Quitado: ${removed?.nombre || 'ítem'}`, 'info');
        focusSearch();
      },
    },
    {
      combo: 'alt+x',
      label: 'Vaciar carrito POS',
      allowInInput: true,
      handler: () => {
        if (!state.cart.length) return;
        state.cart = [];
        state.montoRecibido = '';
        render();
        toast('Carrito vaciado', 'info');
        focusSearch();
      },
    },
    {
      combo: 'escape',
      label: 'Limpiar búsqueda y volver al escáner',
      allowInInput: true,
      handler: () => {
        if (state.searchText) {
          state.searchText = '';
          render();
        }
        focusSearch();
      },
    },
  ]);

  const stopHidScanner = watchHidBarcodeScanner({
    onScan: async (code) => {
      if (!state.contexto?.sesion) return;
      const list = await loadProductos(code);
      if (list.length === 1 || list.some(p => p.exact_match)) {
        addToCart(list[0]);
        toast(`Escaneado: ${list[0].nombre}`, 'ok');
      } else {
        toast(`Código no encontrado: ${code}`, 'warn');
      }
    },
  });
  registerRouteUnmount(() => stopHidScanner());

  await loadContext();
  if (state.contexto?.sesion) {
    await loadProductos('');
  }
  render();
  document.getElementById('pos-search-input')?.focus();
}
