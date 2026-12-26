import { ESTADOS_VENTA, CLASES_DOCUMENTO } from '../../../lib/ssotConstants.js';
import { api, toast } from '../../../lib/api.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { esc, fmtMoney, getMetodosForCuenta, cargarConFallback } from '../../../lib/format.js';
import { calcularTotalesPos } from '../../../lib/posTotales.js';
import { leerColaOffline, encolarVentaOffline, sincronizarColaOffline, esErrorEncolableOffline } from '../../../lib/posOfflineQueue.js';
import { renderDataTable, showFormModal, createModal, showConfirmModal } from '../../../lib/engine/index.js';
import { registerViewShortcuts } from '../../../lib/shortcuts.js';
import { ESTADOS_CAJA_SESION, CARACTERES_DOCUMENTO, TIPOS_CUENTA_TESORERIA } from '../../../lib/ssotConstants.js';
import { mountBarcodeInput, watchHidBarcodeScanner } from '../../../lib/barcodeScanner.js';
import { openQuickCreateContactoModal } from '../../../lib/quickCreateModals.js';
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
    pendientesFactura: [],
    colaOffline: [],
    ventaProvisional: null,
    clientTxId: null,
    cart: [],
    contactoId: null,
    tipoComprobante: 'FA-B',
    caracter: CARACTERES_DOCUMENTO.FISCAL,
    emitirAfip: false,
    cuentaId: null,
    metodo: 'Efectivo',
    pagos: [{ metodo: 'Efectivo', cuentaId: null, monto: '' }],
    permitirFiado: false,
    permitirSinStock: false,
    mostrarSinStock: true,
    agruparPorModelo: true,
    imprimirAuto: false,
    impresoraTicketId: '',
    montoRecibido: '',
    ultimaVenta: null,
    showHistorial: false,
    searchText: '',
    ultimoEscaneado: null,
    catalogoColapsado: false,
    ultimoQuitado: null,
    scanError: null,
    flashIdx: -1,
    descEditIdx: -1,
  };

  const offlineHabilitado = () => typeof window.__featureEnabled !== 'function' || window.__featureEnabled('pos.offline');

  const offlineDbName = () => {
    // La clave incluye la empresa: una venta encolada bajo una empresa nunca
    // se sincroniza bajo otra por más que cambie la empresa activa.
    try {
      const dbName = new URLSearchParams(window.location.search).get('db') || window.__currentDbName || 'default';
      return `${dbName}:e${window.__currentUser?.empresa_id || 's-emp'}`;
    } catch { return 'default:s-emp'; }
  };

  const refrescarColaOffline = () => {
    state.colaOffline = leerColaOffline(null, offlineDbName());
  };

  const sincronizarOfflineAhora = async () => {
    if (!offlineHabilitado()) { toast('Las ventas sin conexión están desactivadas en Aplicaciones y Módulos.', 'info'); return; }
    refrescarColaOffline();
    if (!state.colaOffline.length) { toast('No hay ventas offline pendientes.', 'info'); return; }
    const { enviadas, marcadas } = await sincronizarColaOffline({
      dbName: offlineDbName(),
      enviar: (payload) => api('/api/pos/ventas', { method: 'POST', body: payload }),
    });
    refrescarColaOffline();
    if (enviadas > 0) toast(`${enviadas} venta(s) offline sincronizada(s).`, 'ok');
    if (marcadas > 0) toast(`${marcadas} venta(s) con error de validación quedaron marcadas para revisión.`, 'warn');
    if (enviadas > 0) { await loadContext(); await loadProductos(''); }
    render();
  };

  const totalesPosVivo = (subtotalCarrito) => {
    const cfg = state.contexto?.pos_config || {};
    const pagosVivos = (state.pagos || []).map(p => ({
      metodo: p.metodo || state.metodo || 'Efectivo',
      monto: (p.monto === '' || p.monto === null || p.monto === undefined) ? null : Number(p.monto),
    }));
    const sumaExpl = round2(pagosVivos.reduce((s2, p) => s2 + (p.monto || 0), 0));
    const pagosCompletos = pagosVivos.map(p => ({ metodo: p.metodo, monto: p.monto === null ? round2((totalesBaseCache() + recargoEstimado()) - sumaExpl) : p.monto }));
    function recargoEstimado() {
      // Embebido: primero se estima sin la fila vacía para no circular.
      const parcial = calcularTotalesPos({ subtotal: subtotalCarrito, pagos: pagosVivos.filter(p => p.monto !== null), recargos: cfg.recargos_pago || {} });
      return parcial.recargo_total;
    }
    function totalesBaseCache() { return subtotalCarrito; }
    return calcularTotalesPos({
      subtotal: subtotalCarrito,
      pagos: pagosCompletos,
      recargos: cfg.recargos_pago || {},
      redondeoVuelto: Number(cfg.redondeo_vuelto || 0),
      montoRecibido: state.montoRecibido !== '' && state.montoRecibido !== null && state.montoRecibido !== undefined ? Number(state.montoRecibido) : null,
    });
  };

  const loadContext = async () => {
    refrescarColaOffline();
    const { valores: [ctx, clientesRes, sesionesRes, pendientesRes], fallos } = await cargarConFallback([
      () => api('/api/pos/contexto'),
      () => api('/api/contactos?es_cliente=1&limit=200'),
      () => api('/api/pos/sesiones?limit=15'),
      () => api('/api/pos/pendientes-factura'),
    ], [null, [], [], []]);
    if (fallos > 0) toast('No se pudo cargar toda la información de la caja. Revisá la conexión y recargá.', 'error');
    state.pendientesFactura = Array.isArray(pendientesRes) ? pendientesRes : (pendientesRes?.rows || []);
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
    if (!state._metodoDefectoAplicado) {
      state._metodoDefectoAplicado = true;
      const defecto = String(ctx?.pos_config?.medio_pago_defecto || '').trim();
      if (defecto && (ctx?.metodos_pago || []).some(m => m.nombre === defecto)) {
        state.metodo = defecto;
        if (state.pagos?.[0] && !state.cart?.length) state.pagos[0].metodo = defecto;
      }
    }
    if (!state.pagos?.length) state.pagos = [{ metodo: state.metodo, cuentaId: state.cuentaId, monto: '' }];
    if (!state.pagos[0].cuentaId && state.cuentaId) state.pagos[0].cuentaId = state.cuentaId;
    if (!state.pagos[0].metodo) state.pagos[0].metodo = state.metodo;
    if (!state.impresoraTicketId && ctx?.impresoras_ticket?.length) {
      state.impresoraTicketId = ctx.impresoras_ticket[0].id;
    }
  };

  const imprimirTicket = async (ventaId) => {
    const res = await api(`/api/pos/ventas/${ventaId}/imprimir`, {
      method: 'POST',
      body: { impresora_id: state.impresoraTicketId || null, abrir_cajon: true },
    });
    if (res?.modo === 'termica') {
      toast('Ticket impreso en la térmica', 'ok');
      return res;
    }
    await openTicketPdf(ventaId);
    return res;
  };

  const loadProductos = async (q = '') => {
    const ses = state.contexto?.sesion;
    const params = new URLSearchParams({ q, limit: q ? '36' : '200' });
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

  const extraerTalle = (nombre) => (String(nombre || '').match(/\((\d+)\)\s*$/) || [])[1] || null;

  const registrarUltimoEscaneado = (prod, opts = {}) => {
    const loteSel = opts.lote || (Array.isArray(prod.lotes) && prod.lotes.length === 1 ? prod.lotes[0] : null);
    state.ultimoEscaneado = {
      producto_id: prod.id,
      nombre: prod.nombre || '',
      talle: opts.talle || extraerTalle(prod.nombre),
      sku: prod.sku || prod.codigo_barras || '',
      precio_unitario: Number(prod.precio_unitario || 0),
      stock_disponible: prod.stock_disponible !== undefined && prod.stock_disponible !== null ? Number(prod.stock_disponible) : null,
      imagen_url: prod.imagen_url || '',
      imagen_data: prod.imagen_data || '',
      lote: loteSel ? String(loteSel.lote || '') : '',
      serie: opts.serial ? String(opts.serial) : '',
    };
    state.ultimoQuitado = null;
  };

  let audioCtx = null;
  let flashTimer = null;
  let scanErrorTimer = null;

  const sonar = (frecuencia, durMs = 90, tipo = 'sine', demoraMs = 0) => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime + demoraMs / 1000;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = tipo;
      osc.frequency.value = frecuencia;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durMs / 1000);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + durMs / 1000 + 0.02);
    } catch { /* sin audio disponible */ }
  };
  const beepOk = () => sonar(880, 90, 'sine');
  const beepError = () => { sonar(220, 140, 'square'); sonar(220, 140, 'square', 180); };

  const limpiarErrorEscaneo = () => {
    state.scanError = null;
    if (scanErrorTimer) { clearTimeout(scanErrorTimer); scanErrorTimer = null; }
    document.querySelector('.pos-scan-error')?.remove();
  };

  const mostrarErrorEscaneo = (codigo) => {
    state.scanError = { codigo: String(codigo || '') };
    beepError();
    if (scanErrorTimer) clearTimeout(scanErrorTimer);
    scanErrorTimer = setTimeout(() => {
      state.scanError = null;
      scanErrorTimer = null;
      document.querySelector('.pos-scan-error')?.remove();
    }, 4000);
    const searchBar = document.querySelector('.pos-search-bar');
    if (!searchBar) return;
    document.querySelector('.pos-scan-error')?.remove();
    const div = document.createElement('div');
    div.className = 'pos-scan-error';
    div.setAttribute('role', 'alert');
    div.textContent = `Código no encontrado: ${state.scanError.codigo}`;
    searchBar.after(div);
  };

  const addToCart = (prod, opts = {}) => {
    const serialCodigo = opts.serial ? String(opts.serial).trim().toUpperCase() : '';
    const loteSel = opts.lote || (Array.isArray(prod.lotes) && prod.lotes.length === 1 ? prod.lotes[0] : null);
    const loteId = loteSel?.lote_id ?? null;
    const loteTxt = String(loteSel?.lote || '');
    const existingIdx = state.cart.findIndex(c => Number(c.producto_id) === Number(prod.id)
      && Number(c.lote_id || 0) === Number(loteId || 0)
      && String(c.lote || '') === loteTxt);
    const existing = existingIdx >= 0 ? state.cart[existingIdx] : null;
    if (existing) {
      existing.seriales = Array.isArray(existing.seriales) ? existing.seriales : [];
      if (serialCodigo) {
        if (!existing.seriales.includes(serialCodigo)) existing.seriales.push(serialCodigo);
        existing.cantidad = existing.seriales.length;
      } else {
        existing.cantidad = round2(existing.cantidad + 1);
        if (existing.requiere_serial) toast(`Cargá la serie de "${existing.nombre}" escaneándola o desde el carrito.`, 'warn');
      }
    } else {
      state.cart.push({
        producto_id: prod.id,
        nombre: prod.nombre,
        sku: prod.sku || prod.codigo_barras || '',
        udm: prod.udm || 'unidades',
        cantidad: serialCodigo ? 1 : 1,
        precio_unitario: Number(prod.precio_unitario || 0),
        descuento_pct: 0,
        alicuota_iva: Number(prod.alicuota_iva ?? 21),
        requiere_lote: Number(prod.requiere_lote || 0) === 1,
        requiere_serial: Number(prod.requiere_serial || 0) === 1,
        stock_disponible: prod.stock_disponible !== undefined ? Number(prod.stock_disponible) : null,
        lotes: Array.isArray(prod.lotes) ? prod.lotes : [],
        lote_id: loteId,
        lote: loteTxt,
        fecha_vencimiento: String(loteSel?.fecha_vencimiento || ''),
        seriales: serialCodigo ? [serialCodigo] : [],
      });
      if (Number(prod.requiere_serial || 0) === 1 && !serialCodigo) {
        toast(`Cargá la serie de "${prod.nombre}" escaneándola o desde el carrito.`, 'warn');
      }
    }
    registrarUltimoEscaneado(prod, { ...opts, lote: loteSel });
    if (opts.origen === 'escaneo') {
      limpiarErrorEscaneo();
      beepOk();
      state.flashIdx = existing ? existingIdx : state.cart.length - 1;
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        state.flashIdx = -1;
        flashTimer = null;
        appView.querySelector('.pos-cart-row-flash')?.classList.remove('pos-cart-row-flash');
      }, 650);
    } else {
      state.flashIdx = -1;
    }
    render();
  };

  const toggleCatalogo = () => {
    state.catalogoColapsado = !state.catalogoColapsado;
    render();
  };

  const TIPOS_CUENTA_POR_METODO = {
    efectivo: ['caja', 'efectivo'],
    transferencia: ['banco', 'billetera', 'digital'],
    mercadopago: ['billetera'],
    tarjetadedébito: ['banco'],
    tarjetadecrédito: ['banco'],
  };
  const cuentaHabitualParaMetodo = (metodo, cuentas) => {
    const tipos = TIPOS_CUENTA_POR_METODO[String(metodo || '').toLowerCase().replace(/\s+/g, '')] || [];
    return (cuentas || []).find(c => tipos.includes(String(c.tipo || '').toLowerCase())) || null;
  };
  const medioPagoDefecto = () => {
    const def = String(state.contexto?.pos_config?.medio_pago_defecto || 'Efectivo').trim();
    const cat = state.contexto?.metodos_pago || [];
    return !cat.length || cat.some(m => m.nombre === def) ? def : 'Efectivo';
  };

  const aplicarBillete = (valor, opts = {}) => {
    if (!document.getElementById('pos-recibido-input')) return;
    const totBillete = calcCartTotals();
    if (valor === 'exacto') {
      if (totBillete <= 0) return;
      state.montoRecibido = String(totBillete);
    } else {
      state.montoRecibido = String(round2((Number(state.montoRecibido) || 0) + (Number(valor) || 0)));
    }
    render();
    if (opts.focoBillete) {
      appView.querySelector(`[data-billete="${valor}"]`)?.focus();
    } else if (opts.focoSearch) {
      document.getElementById('pos-search-input')?.focus();
    }
  };

  const quitarDeCarrito = (idx) => {
    const item = state.cart[idx];
    if (!item) return;
    state.cart.splice(idx, 1);
    state.descEditIdx = -1;
    state.ultimoQuitado = {
      index: idx,
      item: { ...item, seriales: Array.isArray(item.seriales) ? [...item.seriales] : [], lotes: Array.isArray(item.lotes) ? [...item.lotes] : [] },
    };
    render();
  };

  const agregarPorCodigo = async (codigo) => {
    const cod = String(codigo || '').trim();
    if (!cod) return false;
    try {
      const ser = await api(`/api/pos/serial?codigo=${encodeURIComponent(cod)}`);
      if (ser?.producto_id) {
        if (!['en_stock', 'devuelto'].includes(String(ser.estado || ''))) {
          beepError();
          toast(`La serie ${ser.codigo} no está disponible (${ser.estado || 'sin estado'}).`, 'warn');
          return true;
        }
        let prod = state.productos.find(p => Number(p.id) === Number(ser.producto_id));
        if (!prod) {
          const list = await loadProductos(ser.codigo_barras || ser.sku || cod);
          prod = list.find(p => Number(p.id) === Number(ser.producto_id)) || state.productos.find(p => Number(p.id) === Number(ser.producto_id));
        }
        if (!prod) {
          prod = {
            id: ser.producto_id,
            nombre: ser.producto_nombre || ser.sku || `Producto #${ser.producto_id}`,
            sku: ser.sku || '',
            codigo_barras: ser.codigo_barras || '',
            precio_unitario: Number(ser.precio || 0),
            alicuota_iva: 21,
            requiere_serial: 1,
            requiere_lote: ser.lote_id ? 1 : 0,
            lotes: ser.lote_id ? [{ lote_id: ser.lote_id, lote: ser.lote || '', fecha_vencimiento: ser.fecha_vencimiento || '' }] : [],
          };
        }
        addToCart(prod, {
          origen: 'escaneo',
          serial: ser.codigo || cod,
          lote: ser.lote_id ? { lote_id: ser.lote_id, lote: ser.lote || '', fecha_vencimiento: ser.fecha_vencimiento || '' } : null,
        });
        toast(`Serie agregada: ${ser.codigo || cod}`, 'ok');
        return true;
      }
    } catch { /* no es una serie: sigue como código de producto */ }
    const list = await loadProductos(cod);
    if (list.length === 1 || list.some(p => p.exact_match)) {
      const prod = list.find(p => p.exact_match) || list[0];
      addToCart(prod, { origen: 'escaneo' });
      return true;
    }
    mostrarErrorEscaneo(cod);
    return false;
  };

  const openTicketPdf = async (ventaId) => {
    try {
      await openPdfFromGetEndpoint(`/api/print/venta/${ventaId}/pdf?formato=ticket80`);
    } catch (err) {
      if (offlineHabilitado() && esErrorEncolableOffline(err)) {
        const payloadEncolado = {
          client_tx_id: state.clientTxId || (state.clientTxId = (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)),
          monto_recibido: state.montoRecibido !== '' && state.montoRecibido !== null && state.montoRecibido !== undefined ? Number(state.montoRecibido) : undefined,
          caja_sesion_id: state.contexto.sesion.id,
          contacto_id: state.contactoId,
          caracter: state.caracter,
          tipo_comprobante: state.tipoComprobante,
          emitir_afip: state.emitirAfip,
          permitir_fiado: state.permitirFiado,
          permitir_sin_stock: state.permitirSinStock,
          lineas: state.cart.map(item => ({
            producto_id: item.producto_id,
            cantidad: item.cantidad,
            precio_unitario: item.precio_unitario,
            descuento_pct: item.descuento_pct || 0,
            alicuota_iva: item.alicuota_iva,
            udm: item.udm || 'unidades',
            lote_id: item.lote_id || null,
            lote: String(item.lote || '').trim(),
            fecha_vencimiento: String(item.fecha_vencimiento || '').trim(),
            seriales: Array.isArray(item.seriales) ? item.seriales : [],
          })),
          pagos: pagosPayload,
        };
        encolarVentaOffline(payloadEncolado, { dbName: offlineDbName() });
        refrescarColaOffline();
        state.ventaProvisional = { total };
        state.cart = [];
        state.montoRecibido = '';
        state.clientTxId = null;
        toast('Sin conexión: la venta quedó guardada como pendiente de sincronizar (ticket provisional).', 'warn');
        render();
        return;
      }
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

  const DENOMINACIONES_AR = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 25, 10, 5, 1];

  const handleCerrarCajaModal = async () => {
    const ses = state.contexto?.sesion;
    if (!ses) return;
    const esperado = Number(ses.saldo_esperado_efectivo || 0);
    createModal({
      title: `Cerrar Caja POS — Sesión #${ses.id}`,
      size: 'md',
      bodyHtml: `
        <p class="muted">Contá el efectivo por denominación. Esperado en caja: <strong>${fmtMoney(esperado)}</strong></p>
        <div class="pos-arqueo-grid">
          ${DENOMINACIONES_AR.map(d => `
            <label><span>${fmtMoney(d)}</span><input type="number" min="0" step="1" data-arqueo-cant="${d}" value="" placeholder="0" /></label>
          `).join('')}
        </div>
        <div class="pos-arqueo-total">
          <span>Contado: <strong data-arqueo-total>${fmtMoney(0)}</strong></span>
          <span>Diferencia: <strong data-arqueo-diff>${fmtMoney(-esperado)}</strong></span>
        </div>
        <label class="ve-field-full"><span>Observaciones de cierre</span><textarea data-arqueo-obs rows="2"></textarea></label>
      `,
      footerHtml: `
        <button type="button" class="btn" data-close-modal>Cancelar</button>
        <button type="button" class="btn btn-danger" data-arqueo-confirmar>Cerrar y Arquear Caja</button>
      `,
      onMount: (backdrop, cleanup) => {
        const recalcular = () => {
          let total = 0;
          backdrop.querySelectorAll('[data-arqueo-cant]').forEach(inp => {
            total += Number(inp.dataset.arqueoCant || 0) * Math.max(0, Number(inp.value || 0));
          });
          const totalEl = backdrop.querySelector('[data-arqueo-total]');
          const diffEl = backdrop.querySelector('[data-arqueo-diff]');
          if (totalEl) totalEl.textContent = fmtMoney(total);
          if (diffEl) diffEl.textContent = fmtMoney(round2(total - esperado));
          return round2(total);
        };
        backdrop.querySelectorAll('[data-arqueo-cant]').forEach(inp => inp.addEventListener('input', recalcular));
        backdrop.querySelector('[data-arqueo-confirmar]')?.addEventListener('click', async () => {
          const contado = recalcular();
          const arqueo = [...backdrop.querySelectorAll('[data-arqueo-cant]')]
            .map(inp => ({ denominacion: Number(inp.dataset.arqueoCant), cantidad: Math.max(0, Math.floor(Number(inp.value || 0))) }))
            .filter(d => d.cantidad > 0);
          try {
            const res = await api(`/api/pos/sesiones/${ses.id}/cerrar`, {
              method: 'POST',
              body: {
                saldo_contado_efectivo: contado,
                arqueo,
                observaciones: String(backdrop.querySelector('[data-arqueo-obs]')?.value || ''),
              },
            });
            const diff = Number(res?.sesion?.diferencia_arqueo || 0);
            toast(
              diff === 0
                ? 'Caja cerrada sin diferencias de arqueo'
                : `Caja cerrada. Diferencia de arqueo: ${fmtMoney(diff)}`,
              diff === 0 ? 'ok' : 'warn',
            );
            cleanup();
            state.cart = [];
            await loadContext();
            render();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
        backdrop.querySelector('[data-arqueo-cant]')?.focus();
      },
    });
  };

  const abrirModalTalles = (modelo) => {
    const vars = (state.productos || []).filter(p => String(p.nombre || '').replace(/\s*\(\d+\)\s*$/, '').trim() === modelo);
    if (!vars.length) return;
    createModal({
      title: modelo,
      size: 'md',
      bodyHtml: `
        <p class="muted">Elegí el talle para agregarlo al carrito.</p>
        <div class="pos-talles-grid">
          ${vars.map(p => {
            const talleTxt = (String(p.nombre || '').match(/\((\d+)\)\s*$/) || [])[1] || p.sku || '';
            const sinPrecio = !(Number(p.precio_unitario) > 0);
            const sinStock = !(Number(p.stock_disponible) > 0);
            return `
              <button type="button" class="pos-talle-btn${sinStock ? ' pos-talle-btn-sin-stock' : ''}" data-talle-add="${esc(p.id)}">
                <span class="pos-talle-num">${esc(talleTxt)}</span>
                <span class="pos-talle-meta">${Number(p.stock_disponible) < 0 ? `<span class="pos-stock-negativo">Stock: ${esc(p.stock_disponible)}</span>` : (sinStock ? '<span class="muted">Stock: 0</span>' : `<span class="pos-stock-ok">Stock: ${esc(p.stock_disponible)}</span>`)}</span>
                ${sinPrecio ? '<span class="pos-sin-precio">Sin precio</span>' : `<span class="pos-talle-precio">${fmtMoney(p.precio_unitario)}</span>`}
              </button>`;
          }).join('')}
        </div>
      `,
      footerHtml: '<button type="button" class="btn" data-close-modal>Cerrar</button>',
      onMount: (el, cleanup) => {
        el.querySelectorAll('[data-talle-add]').forEach(btn => {
          btn.addEventListener('click', () => {
            const prod = (state.productos || []).find(p => Number(p.id) === Number(btn.dataset.talleAdd));
            if (!prod) return;
            cleanup();
            addToCart(prod);
            document.getElementById('pos-search-input')?.focus();
          });
        });
      },
    });
  };

  const abrirModalNotaCredito = async (row) => {
    const ses = state.contexto?.sesion;
    let detalle = null;
    try {
      detalle = await api(`/api/ventas/${row.venta_id}`);
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    const lineasOrig = detalle?.lineas || [];
    const metodos = (state.contexto?.metodos_pago || []).map(m => m.nombre);
    const metodoOptsNc = (metodos.length ? metodos : ['Efectivo', 'Transferencia']).map(m =>
      `<option value="${esc(m)}" ${m === 'Efectivo' ? 'selected' : ''}>${esc(m)}</option>`,
    ).join('');
    createModal({
      title: `Nota de crédito — Venta ${row.numero || `#${row.venta_id}`}`,
      size: 'lg',
      bodyHtml: `
        <p class="muted">Devolución de mercadería. La cantidad vuelve al stock de la ubicación de la venta.</p>
        <div class="pos-nc-lines">
          ${lineasOrig.map(l => `
            <div class="pos-nc-line">
              <span class="pos-nc-desc">${esc(l.descripcion || l.producto_nombre || 'Ítem')}</span>
              <span class="muted">Vendidas: ${esc(l.cantidad)} · ${fmtMoney(l.precio_unitario)} c/u</span>
              <label><span>Devolver</span><input type="number" min="0" step="0.01" value="${esc(l.cantidad)}" data-nc-cantidad="${esc(l.id)}" data-nc-producto="${esc(l.producto_id || '')}" data-nc-precio="${esc(l.precio_unitario || 0)}" data-nc-alicuota="${esc(l.alicuota_iva ?? 21)}" /></label>
            </div>
          `).join('') || '<p class="muted">La venta no tiene líneas.</p>'}
        </div>
        <div class="pos-pay-grid">
          <label><span>Devolución de dinero ($)</span><input type="number" id="pos-nc-dev" min="0" step="0.01" value="${Number(row.total || 0).toFixed(2)}" /></label>
          <label><span>Medio de devolución</span><select id="pos-nc-metodo">${metodoOptsNc}</select></label>
        </div>
        <p class="muted">Poner 0 en la devolución deja el importe como saldo a favor del cliente.</p>
      `,
      footerHtml: `
        <button type="button" class="btn" data-close-modal>Cancelar</button>
        <button type="button" class="btn btn-primary" data-nc-confirmar>Emitir nota de crédito</button>
      `,
      onMount: (backdrop, cleanup) => {
        backdrop.querySelector('[data-nc-confirmar]')?.addEventListener('click', async () => {
          const lineas = [...backdrop.querySelectorAll('[data-nc-cantidad]')]
            .map(inp => ({
              id: Number(inp.dataset.ncCantidad),
              producto_id: Number(inp.dataset.ncProducto) || null,
              cantidad: Number(inp.value || 0),
              precio_unitario: Number(inp.dataset.ncPrecio || 0),
              alicuota_iva: Number(inp.dataset.ncAlicuota ?? 21),
            }))
            .filter(l => l.cantidad > 0);
          if (!lineas.length) { toast('Cargá al menos una cantidad a devolver mayor a 0.', 'warn'); return; }
          try {
            const res = await api(`/api/pos/ventas/${row.venta_id}/nota-credito`, {
              method: 'POST',
              body: {
                lineas,
                monto_devolucion: Number(backdrop.querySelector('#pos-nc-dev')?.value || 0),
                metodo: backdrop.querySelector('#pos-nc-metodo')?.value || 'Efectivo',
              },
            });
            toast(`Nota de crédito ${res.nc?.numero || `#${res.nc_id}`} emitida. Devolución: ${fmtMoney(res.monto_devolucion || 0)}`, 'ok');
            cleanup();
            await loadContext();
            await loadProductos('');
            render();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      },
    });
    void ses;
  };

  const handleTicketsModal = async () => {
    const ses = state.contexto?.sesion;
    if (!ses) return;
    let ventas = [];
    try {
      ventas = await api(`/api/pos/sesiones/${ses.id}/ventas`);
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    createModal({
      title: `Tickets de la sesión #${ses.id}`,
      size: 'lg',
      bodyHtml: ventas?.length ? '<div id="pos-tickets-host"></div>' : '<p class="muted">Esta sesión todavía no tiene ventas.</p>',
      footerHtml: '<button type="button" class="btn" data-close-modal>Cerrar</button>',
      onMount: (backdrop, cleanup) => {
        const host = backdrop.querySelector('#pos-tickets-host');
        if (host) {
          renderDataTable(host, {
            rows: ventas || [],
            emptyText: 'Esta sesión todavía no tiene ventas.',
            columns: [
              {
                label: 'Ticket',
                render: v => `<strong>${esc(v.numero || `#${v.venta_id}`)}</strong><div class="muted">${esc(String(v.fecha || '').slice(0, 10))}</div>`,
              },
              {
                label: 'Cliente',
                render: v => `${esc(v.contacto_nombre || '-')}<div class="muted">${esc(v.metodo || '')}</div>`,
              },
              {
                label: 'Monto',
                align: 'right',
                render: v => `${fmtMoney(v.total)}${Number(v.saldo_pendiente || 0) > 0.05 ? `<div class="muted">A cuenta: ${fmtMoney(v.saldo_pendiente)}</div>` : ''}`,
              },
              { label: 'Estado', render: v => esc(v.estado || '') },
              {
                label: 'Acciones',
                render: v => {
                  const anulada = v.estado === ESTADOS_VENTA.ANULADA;
                  const esNc = v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
                  return `
                    <span class="pos-ticket-actions">
                      <button type="button" class="btn btn-sm" data-ticket-pdf="${esc(v.venta_id)}" title="Reimprimir ticket en PDF" aria-label="Reimprimir ticket en PDF">PDF</button>
                      <button type="button" class="btn btn-sm" data-ticket-termica="${esc(v.venta_id)}" title="Imprimir en térmica" aria-label="Imprimir en térmica">Térmica</button>
                      <button type="button" class="btn btn-sm" data-ticket-nc="${esc(v.venta_id)}" ${anulada || esNc ? 'disabled' : ''} title="Nota de crédito por devolución" aria-label="Nota de crédito por devolución">Nota de crédito</button>
                      <button type="button" class="btn btn-sm btn-danger" data-ticket-anular="${esc(v.venta_id)}" ${anulada ? 'disabled' : ''} title="Anular venta" aria-label="Anular venta">Anular</button>
                    </span>
                  `;
                },
              },
            ],
          });
        }
        const porId = new Map((ventas || []).map(v => [Number(v.venta_id), v]));
        backdrop.querySelectorAll('[data-ticket-pdf]').forEach(btn => {
          btn.addEventListener('click', () => openTicketPdf(Number(btn.dataset.ticketPdf)));
        });
        backdrop.querySelectorAll('[data-ticket-termica]').forEach(btn => {
          btn.addEventListener('click', async () => {
            try { await imprimirTicket(Number(btn.dataset.ticketTermica)); } catch (err) { toast(err.message, 'error'); }
          });
        });
        backdrop.querySelectorAll('[data-ticket-nc]').forEach(btn => {
          btn.addEventListener('click', () => {
            const row = porId.get(Number(btn.dataset.ticketNc));
            if (row) abrirModalNotaCredito(row);
          });
        });
        backdrop.querySelectorAll('[data-ticket-anular]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const row = porId.get(Number(btn.dataset.ticketAnular));
            const ok = await showConfirmModal(
              `¿Anular la venta ${row?.numero || `#${btn.dataset.ticketAnular}`}? La mercadería vuelve al stock y el cobro se anula.`,
              { title: 'Anular venta POS', confirmText: 'Anular venta' },
            );
            if (!ok) return;
            try {
              await api(`/api/pos/ventas/${btn.dataset.ticketAnular}/anular`, { method: 'POST', body: {} });
              toast('Venta anulada. El stock volvió a la ubicación de la caja.', 'ok');
              cleanup();
              await loadContext();
              await loadProductos('');
              render();
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        });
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
    for (const item of state.cart) {
      if (item.requiere_lote && !item.lote_id && !String(item.lote || '').trim()) {
        toast(`Elegí el lote de "${item.nombre}" antes de cobrar.`, 'warn');
        return;
      }
      if (item.requiere_serial) {
        const cant = Math.round(Number(item.cantidad || 0));
        const cargadas = Array.isArray(item.seriales) ? item.seriales.length : 0;
        if (!cargadas || cargadas !== cant) {
          toast(`Cargá las series de "${item.nombre}" (${cargadas} de ${cant}). Escaneá cada serie o cargála en el carrito.`, 'warn');
          return;
        }
      }
    }
    const sinStockItems = state.cart.filter(i => i.stock_disponible !== null && i.stock_disponible !== undefined && Number(i.cantidad || 0) > Number(i.stock_disponible));
    if (sinStockItems.length && !state.permitirSinStock) {
      const ok = await showConfirmModal(
        `Sin stock suficiente en: ${sinStockItems.slice(0, 3).map(i => i.nombre).join(', ')}${sinStockItems.length > 3 ? ` y ${sinStockItems.length - 3} más` : ''}. ¿Vender sin stock de todos modos?`,
        { title: 'Venta sin stock', confirmText: 'Vender sin stock' },
      );
      if (!ok) {
        toast('Venta cancelada: hay líneas sin stock suficiente.', 'warn');
        return;
      }
      state.permitirSinStock = true;
    }
    const total = totalesPosVivo(calcCartTotals()).total_final;
    if (state.pagos.length === 1 && !state.permitirFiado && (state.pagos[0].monto === '' || state.pagos[0].monto === null || state.pagos[0].monto === undefined) && total > 0) {
      state.pagos[0].monto = total;
    }
    const unicoEfectivo = state.pagos.length === 1 && String(state.pagos[0].metodo || '').toLowerCase() === 'efectivo' && !state.permitirFiado;
    let pagosPayload;
    if (unicoEfectivo) {
      const montoFila = state.pagos[0].monto === '' || state.pagos[0].monto === null || state.pagos[0].monto === undefined ? null : Number(state.pagos[0].monto);
      if (montoFila !== null && montoFila < total - 0.05 && state.montoRecibido === '') {
        toast(`Faltan ${fmtMoney(round2(total - montoFila))} para completar el total.`, 'warn');
        return;
      }
      const recibido = state.montoRecibido !== '' ? Number(state.montoRecibido) : total;
      if (recibido < total) {
        toast(`El monto recibido (${fmtMoney(recibido)}) es menor al total (${fmtMoney(total)}).`, 'warn');
        return;
      }
      pagosPayload = [{ cuenta_id: state.pagos[0].cuentaId || state.cuentaId || state.contexto.sesion.cuenta_id, metodo: state.pagos[0].metodo, monto: total }];
    } else {
      const filas = state.pagos.map(p => ({
        cuenta_id: p.cuentaId || state.cuentaId || state.contexto.sesion.cuenta_id,
        metodo: String(p.metodo || 'Efectivo'),
        monto: (p.monto === '' || p.monto === null || p.monto === undefined) ? null : round2(Number(p.monto)),
      }));
      const vacias = filas.filter(f => f.monto === null);
      const sumaExplicit = round2(filas.reduce((s, f) => s + (f.monto || 0), 0));
      if (vacias.length > 1) {
        toast('Cargá el monto de cada medio de pago o dejá vacío solo el que completa el resto.', 'warn');
        return;
      }
      if (vacias.length === 1) vacias[0].monto = round2(total - sumaExplicit);
      pagosPayload = filas.filter(f => (f.monto || 0) > 0);
      const sumaPagos = round2(pagosPayload.reduce((s, f) => s + f.monto, 0));
      if (sumaPagos > total + 0.05) {
        toast(`Los pagos (${fmtMoney(sumaPagos)}) superan el total (${fmtMoney(total)}).`, 'warn');
        return;
      }
      if (sumaPagos < total - 0.05) {
        if (!state.permitirFiado) {
          toast(`Faltan ${fmtMoney(round2(total - sumaPagos))} para completar el total.`, 'warn');
          return;
        }
        const cfId = state.contexto?.consumidor_final?.id;
        if (!state.contactoId || Number(state.contactoId) === Number(cfId)) {
          toast('Para vender a cuenta corriente elegí un cliente identificado.', 'warn');
          return;
        }
      }
    }

    try {
      const res = await api('/api/pos/ventas', {
        method: 'POST',
        body: {
          client_tx_id: state.clientTxId || (state.clientTxId = (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)),
          monto_recibido: state.montoRecibido !== '' && state.montoRecibido !== null && state.montoRecibido !== undefined ? Number(state.montoRecibido) : undefined,
          caja_sesion_id: state.contexto.sesion.id,
          contacto_id: state.contactoId,
          caracter: state.caracter,
          tipo_comprobante: state.tipoComprobante,
          emitir_afip: state.emitirAfip,
          permitir_fiado: state.permitirFiado,
          permitir_sin_stock: state.permitirSinStock,
          lineas: state.cart.map(item => ({
            producto_id: item.producto_id,
            cantidad: item.cantidad,
            precio_unitario: item.precio_unitario,
            descuento_pct: item.descuento_pct || 0,
            alicuota_iva: item.alicuota_iva,
            udm: item.udm || 'unidades',
            lote_id: item.lote_id || null,
            lote: String(item.lote || '').trim(),
            fecha_vencimiento: String(item.fecha_vencimiento || '').trim(),
            seriales: Array.isArray(item.seriales) ? item.seriales : [],
          })),
          pagos: pagosPayload,
        },
      });
      state.ultimaVenta = res.venta;
      state.clientTxId = null;
      state.ventaProvisional = null;
      state.cart = [];
      state.montoRecibido = '';
      state.permitirFiado = false;
      state.permitirSinStock = false;
      {
        const metodoDefectoVenta = medioPagoDefecto();
        const cuentaDefectoVenta = cuentaHabitualParaMetodo(metodoDefectoVenta, state.contexto?.cuentas);
        state.metodo = metodoDefectoVenta;
        state.pagos = [{
          metodo: metodoDefectoVenta,
          cuentaId: cuentaDefectoVenta?.id || state.pagos[0]?.cuentaId || state.cuentaId,
          monto: '',
        }];
        if (cuentaDefectoVenta) state.cuentaId = cuentaDefectoVenta.id;
      }
      state.searchText = '';
      state.ultimoEscaneado = null;
      state.ultimoQuitado = null;
      state.descEditIdx = -1;
      await loadContext();
      await loadProductos('');
      if (res.afip_error) {
        toast(`Venta #${res.venta?.numero || res.venta_id} cobrada, pero falló AFIP: ${res.afip_error}`, 'warn');
      } else if (Number(res.saldo_pendiente || 0) > 0.05) {
        toast(`Venta ${res.venta?.numero || `#${res.venta_id}`} por ${fmtMoney(total)}. Queda a cuenta: ${fmtMoney(res.saldo_pendiente)}`, 'ok');
      } else {
        toast(`Venta ${res.venta?.numero || `#${res.venta_id}`} cobrada por ${fmtMoney(total)}`, 'ok');
      }
      if (state.imprimirAuto && res.venta_id) {
        try { await imprimirTicket(res.venta_id); } catch (err) { toast(err.message, 'error'); }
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
    if (!ctx) {
      appView.innerHTML = `<div class="page-header"><div><h1>Punto de Venta (POS)</h1><p class="muted">No se pudo cargar la caja. Recargá la página en unos segundos.</p></div></div>`;
      return;
    }
    const ses = ctx?.sesion || null;
    const total = calcCartTotals();
    const recibidoNum = state.montoRecibido !== '' ? Number(state.montoRecibido) : total;
    const primerMetodo = state.pagos?.[0]?.metodo || state.metodo;
    const vuelto = String(primerMetodo).toLowerCase() === 'efectivo' && state.pagos.length === 1 && !state.permitirFiado
      ? Math.max(0, round2(recibidoNum - total))
      : 0;
    const totalesVivos = totalesPosVivo(total);
    const vueltoMostrado = String(primerMetodo).toLowerCase() === 'efectivo' && state.pagos.length === 1 && !state.permitirFiado
      ? totalesVivos.vuelto_redondeado
      : vuelto;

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
        ${(ctx?.sesiones_abiertas || []).length ? `
          <div class="card mb-md">
            <div class="card-header"><h2>Sesiones abiertas de otros usuarios</h2></div>
            ${(ctx.sesiones_abiertas || []).map(s => `<p class="muted">Caja ${esc(s.cuenta_nombre || s.cuenta_id)} · Sesión #${esc(s.id)} de otro usuario: no se reutiliza automáticamente. Abrí tu propia sesión.</p>`).join('')}
          </div>` : ''}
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
    const metodosBase = (ctx?.metodos_pago || []).length
      ? ctx.metodos_pago.map(m => m.nombre)
      : ['Efectivo', 'Transferencia', 'Tarjeta Débito', 'Tarjeta Crédito', 'Mercado Pago'];
    const normalizarMetodo = (m) => String(m || '').toLowerCase().replace(/\s+/g, '');
    const cuentaPorId = (id) => (ctx?.cuentas || []).find(c => Number(c.id) === Number(id)) || null;
    const TIPOS_CON_METODOS_RESTRINGIDOS = new Set(['efectivo', 'caja', 'banco', 'billetera', 'cheque', 'digital']);
    const metodosForPago = (pago) => {
      const cta = cuentaPorId(pago?.cuentaId || state.cuentaId);
      const sinCheque = (m) => normalizarMetodo(m) !== 'cheque' && normalizarMetodo(m) !== 'endosocheque';
      if (!cta || !TIPOS_CON_METODOS_RESTRINGIDOS.has(String(cta.tipo || '').toLowerCase())) {
        return metodosBase.filter(sinCheque);
      }
      const tipoCta = String(cta.tipo || '').toLowerCase();
      const permitidosBase = (tipoCta === 'efectivo' || tipoCta === 'caja') ? ['Efectivo'] : getMetodosForCuenta(cta);
      const permitidos = permitidosBase.map(normalizarMetodo);
      const enCatalogo = metodosBase.filter(m => permitidos.includes(normalizarMetodo(m)) && sinCheque(m));
      return enCatalogo.length ? enCatalogo : metodosBase.filter(sinCheque);
    };
    const metodoOptsForPago = (pago) => metodosForPago(pago).map(m =>
      `<option value="${esc(m)}" ${m === pago.metodo ? 'selected' : ''}>${esc(m)}</option>`,
    ).join('');
    const cuentaOptsFor = (sel) => (ctx?.cuentas || []).map(c =>
      `<option value="${esc(c.id)}" ${Number(c.id) === Number(sel) ? 'selected' : ''}>${esc(c.nombre)}</option>`,
    ).join('');
    if (!state.pagos?.length) state.pagos = [{ metodo: state.metodo, cuentaId: state.cuentaId, monto: '' }];
    // El medio de pago se ajusta a los permitidos por el tipo de la cuenta destino.
    (state.pagos || []).forEach((pago, pi) => {
      const permitidosPago = metodosForPago(pago);
      if (!pago.metodo || !permitidosPago.some(m => normalizarMetodo(m) === normalizarMetodo(pago.metodo))) {
        const preferidos = ['efectivo', 'transferencia', 'mercadopago', 'tarjetadedébito', 'tarjetadecrédito'];
        pago.metodo = permitidosPago.find(m => preferidos.includes(normalizarMetodo(m))) || permitidosPago[0] || pago.metodo;
      }
      if (pi === 0) state.metodo = pago.metodo;
    });
    const unicoEfectivo = state.pagos.length === 1 && String(state.pagos[0].metodo || '').toLowerCase() === 'efectivo' && !state.permitirFiado;
    if (state.pagos.length === 1 && !state.permitirFiado && total > 0) state.pagos[0].monto = total;
    const sumaPagos = round2(state.pagos.reduce((s, p) => s + ((p.monto === '' || p.monto === null || p.monto === undefined) ? 0 : Number(p.monto || 0)), 0));
    const quedaCuenta = state.permitirFiado ? Math.max(0, round2(total - sumaPagos)) : Math.max(0, round2(total - sumaPagos));
    const motivoSinCobrar = (() => {
      if (!state.cart.length) return 'Sin productos en el carrito';
      if (total <= 0) return 'El total es cero';
      for (const item of state.cart) {
        if (item.requiere_lote && !item.lote_id && !String(item.lote || '').trim()) return `Falta elegir el lote de "${item.nombre}"`;
        if (item.requiere_serial) {
          const cargadas = Array.isArray(item.seriales) ? item.seriales.length : 0;
          if (!cargadas || cargadas !== Math.round(Number(item.cantidad || 0))) return `Faltan series en "${item.nombre}"`;
        }
      }
      if (unicoEfectivo) {
        const montoFila = state.pagos[0].monto === '' || state.pagos[0].monto === null || state.pagos[0].monto === undefined ? null : Number(state.pagos[0].monto);
        if (montoFila !== null && montoFila < total - 0.05 && state.montoRecibido === '') return 'El pago no cubre el total';
        const recibido = state.montoRecibido !== '' ? Number(state.montoRecibido) : total;
        if (recibido < total) return 'El monto recibido es menor al total';
      } else {
        const montos = state.pagos.map(pg => (pg.monto === '' || pg.monto === null || pg.monto === undefined) ? null : round2(Number(pg.monto)));
        const vacias = montos.filter(m => m === null).length;
        if (vacias > 1) return 'Cargá el monto de cada medio de pago';
        const sumaExplicit = round2(montos.reduce((s2, m) => s2 + (m || 0), 0));
        const sumaFinal = vacias === 1 ? total : sumaExplicit;
        if (sumaFinal > total + 0.05) return 'Los pagos superan el total';
        if (sumaFinal < total - 0.05) {
          if (!state.permitirFiado) return 'El pago no cubre el total';
          const cfId = state.contexto?.consumidor_final?.id;
          if (!state.contactoId || Number(state.contactoId) === Number(cfId)) return 'Elegí un cliente identificado para la cuenta corriente';
        }
      }
      return null;
    })();
    const puedeCobrar = !motivoSinCobrar;
    const impresorasTicket = ctx?.impresoras_ticket || [];
    const impresoraOpts = impresorasTicket.map(i =>
      `<option value="${esc(i.id)}" ${Number(i.id) === Number(state.impresoraTicketId) ? 'selected' : ''}>${esc(i.nombre)}</option>`,
    ).join('');

    const prodCardHtml = (p) => {
      const precio = Number(p.precio_unitario || 0);
      const stockN = Number(p.stock_disponible || 0);
      const imgSrc = p.imagen_url || p.imagen_data || '';
      const inicial = String(p.nombre || '?').trim().charAt(0).toUpperCase();
      return `
          <button type="button" class="pos-prod-card${stockN === 0 ? ' pos-prod-card-sin-stock' : ''}" data-pos-add="${esc(p.id)}">
            ${imgSrc ? `<img class="pos-prod-img" src="${esc(imgSrc)}" alt="" loading="lazy" />` : `<span class="pos-prod-img pos-prod-img-vacia" aria-hidden="true">${esc(inicial)}</span>`}
            <span class="pos-prod-card-main">
              <span class="pos-prod-name">${esc(p.nombre)}</span>
              <span class="pos-prod-meta">
                <span>${esc(p.codigo_barras || p.sku || `ID ${p.id}`)}</span>
                ${stockN > 0 ? `<span class="pos-stock-ok">Stock: ${esc(stockN)}</span>` : (stockN < 0 ? `<span class="pos-stock-negativo">Stock: ${esc(stockN)}</span>` : '<span class="muted">Stock: 0</span>')}
                ${Number(p.requiere_serial || 0) === 1 ? '<span>Con serie</span>' : (Number(p.requiere_lote || 0) === 1 ? '<span>Con lote</span>' : '')}
              </span>
              ${precio > 0 ? `<span class="pos-prod-price">${fmtMoney(precio)}</span>` : '<span class="pos-sin-precio">Sin precio</span>'}
            </span>
          </button>`;
    };
    const esVendibleAhora = (p) => Number(p.precio_unitario || 0) > 0 && Number(p.stock_disponible || 0) > 0;
    let productosVisibles = [...state.productos].sort((a, b) => Number(esVendibleAhora(b)) - Number(esVendibleAhora(a)));
    if (!state.mostrarSinStock) {
      productosVisibles = productosVisibles.filter(p => Number(p.stock_disponible || 0) > 0 && Number(p.precio_unitario || 0) > 0);
    }
    const gruposModelo = new Map();
    for (const p of productosVisibles) {
      const base = String(p.nombre || '').replace(/\s*\(\d+\)\s*$/, '').trim() || String(p.nombre || '');
      if (!gruposModelo.has(base)) gruposModelo.set(base, []);
      gruposModelo.get(base).push(p);
    }
    const verPorModelo = state.agruparPorModelo && !state.searchText && gruposModelo.size > 1;
    const prodCardsHtml = verPorModelo
      ? [...gruposModelo.entries()].map(([modelo, vars]) => {
          const precios = vars.map(v => Number(v.precio_unitario || 0)).filter(v => v > 0);
          const stockTotal = vars.reduce((s2, v) => s2 + Number(v.stock_disponible || 0), 0);
          return `
          <button type="button" class="pos-prod-card pos-modelo-card${stockTotal === 0 ? ' pos-prod-card-sin-stock' : ''}" data-pos-modelo-open="${esc(modelo)}">
            <span class="pos-modelo-bar" aria-hidden="true"></span>
            <span class="pos-prod-card-main">
              <span class="pos-prod-name">${esc(modelo)}</span>
              <span class="pos-prod-meta">
                <span>${vars.length} talles</span>
                <span class="${stockTotal < 0 ? 'pos-stock-negativo' : (stockTotal > 0 ? 'pos-stock-ok' : 'muted')}">Stock: ${esc(stockTotal)}</span>
              </span>
              ${precios.length ? `<span class="pos-prod-price pos-modelo-precio">desde ${fmtMoney(Math.min(...precios))}</span>` : '<span class="pos-sin-precio">Sin precio</span>'}
            </span>
          </button>`;
        }).join('')
      : productosVisibles.length
        ? productosVisibles.map(prodCardHtml).join('')
        : '<div class="muted pos-empty">No se encontraron productos para vender.</div>';
    const modelosChips = [...new Set(state.productos.map(p => String(p.nombre || '').replace(/\s*\(\d+\)\s*$/, '').trim()).filter(Boolean))];
    const togglesHtml = modelosChips.length > 1 ? `
            <span class="pos-catalog-toggles">
              <button type="button" class="pos-chip pos-chip-toggle ${state.agruparPorModelo ? 'is-active' : ''}" data-pos-toggle-agrupar aria-pressed="${state.agruparPorModelo}">Por modelo</button>
              <button type="button" class="pos-chip pos-chip-toggle ${state.mostrarSinStock ? '' : 'is-active'}" data-pos-toggle-sin-stock aria-pressed="${!state.mostrarSinStock}">Ocultar sin stock</button>
            </span>` : '';
    const chipsHtml = modelosChips.length > 1 ? `
            <div class="pos-model-chips" role="group" aria-label="Filtrar por modelo">
              <button type="button" class="pos-chip ${!state.searchText ? 'is-active' : ''}" data-pos-modelo="">Todos</button>
              ${modelosChips.map(m => `<button type="button" class="pos-chip ${state.searchText === m ? 'is-active' : ''}" data-pos-modelo="${esc(m)}">${esc(m)}</button>`).join('')}
            </div>` : '';

    const cartRowsHtml = state.cart.length
      ? state.cart.map((item, idx) => {
          const sinStockLinea = !state.permitirSinStock && item.stock_disponible !== null && item.stock_disponible !== undefined && Number(item.cantidad || 0) > Number(item.stock_disponible);
          const mostrarDesc = Number(item.descuento_pct || 0) > 0 || state.descEditIdx === idx;
          return `
          <div class="pos-cart-row${idx === state.flashIdx ? ' pos-cart-row-flash' : ''}${sinStockLinea ? ' pos-cart-row-sin-stock' : ''}" data-cart-idx="${idx}">
            <div class="pos-cart-info">
              <div class="pos-cart-heading">
                <div class="pos-cart-name">${esc(item.nombre)}</div>
                <div class="pos-cart-sub">${fmtMoney(item.subtotal)}</div>
              </div>
              <div class="pos-cart-sku-row">
                <span class="pos-sku-mono">${esc(item.sku)}</span>
                <input type="number" class="pos-cart-precio" data-cart-precio="${idx}" min="0" step="any" value="${Number(item.precio_unitario || 0)}" title="Precio unitario" aria-label="Precio unitario" />
                <span class="muted">c/u</span>
                <span class="muted pos-cart-iva" title="Alícuota que se aplica al facturar">IVA ${esc(item.alicuota_iva ?? 21)}%</span>
                ${mostrarDesc ? `<label class="pos-cart-desc">Desc. <input type="number" class="pos-cart-desc-input" data-cart-desc="${idx}" min="0" max="100" step="0.1" placeholder="0" value="${Number(item.descuento_pct || 0) > 0 ? esc(item.descuento_pct) : ''}" title="Descuento de la línea en porcentaje" aria-label="Descuento de la línea en porcentaje" /> %</label>` : `<button type="button" class="pos-cart-desc-btn" data-cart-desc-add="${idx}" title="Agregar descuento a la línea" aria-label="Agregar descuento a ${esc(item.nombre)}">+ Desc.</button>`}
                ${sinStockLinea ? '<span class="pos-badge-sin-stock">Sin stock</span>' : ''}
              </div>
              ${item.requiere_lote ? `
                <div class="pos-cart-lote">
                  ${Array.isArray(item.lotes) && item.lotes.length ? `
                    <label><span>Lote</span>
                      <select data-cart-lote="${idx}">
                        <option value="">Elegir lote</option>
                        ${item.lotes.map(l => `<option value="${esc(l.lote_id ?? l.lote)}" data-lote="${esc(l.lote || '')}" ${Number(item.lote_id || 0) === Number(l.lote_id || 0) && String(item.lote || '') === String(l.lote || '') ? 'selected' : ''}>${esc(l.lote || `Lote #${l.lote_id}`)} · disp ${esc(l.cantidad)}${l.fecha_vencimiento ? ` · vence ${esc(String(l.fecha_vencimiento).slice(0, 10))}` : ''}</option>`).join('')}
                      </select>
                    </label>
                  ` : `
                    <label><span>Lote</span><input type="text" data-cart-lote-text="${idx}" value="${esc(item.lote || '')}" placeholder="Lote" /></label>
                  `}
                </div>
              ` : ''}
              ${item.requiere_serial ? `
                <div class="pos-cart-seriales">
                  <span class="muted">Series: ${(item.seriales || []).length}/${esc(Math.round(Number(item.cantidad || 0)))}</span>
                  ${(item.seriales || []).map((cod, si) => `
                    <span class="pos-serie-chip"><code>${esc(cod)}</code><button type="button" data-cart-serie-del="${idx}:${si}" title="Quitar serie" aria-label="Quitar serie ${esc(cod)}">×</button></span>
                  `).join('')}
                  <span class="pos-serie-add">
                    <input type="text" placeholder="Serie" data-cart-serie-input="${idx}" />
                    <button type="button" class="btn btn-sm" data-cart-serie-add="${idx}">Agregar</button>
                  </span>
                </div>
              ` : ''}
            </div>
            <div class="pos-cart-controls">
              <button type="button" class="btn btn-sm" data-cart-dec="${idx}" title="Quitar uno" aria-label="Quitar uno de ${esc(item.nombre)}">−</button>
              <input type="number" class="pos-cart-qty" data-cart-qty="${idx}" min="0" step="any" value="${esc(item.cantidad)}" aria-label="Cantidad de ${esc(item.nombre)}" />
              <button type="button" class="btn btn-sm" data-cart-inc="${idx}" title="Agregar uno" aria-label="Agregar uno de ${esc(item.nombre)}">+</button>
              <button type="button" class="btn btn-sm pos-cart-del" data-cart-del="${idx}" title="Quitar línea" aria-label="Quitar línea ${esc(item.nombre)}">×</button>
            </div>
          </div>`;
        }).join('')
      : `<div class="pos-empty pos-cart-vacio">
          <svg class="pos-cart-vacio-icon" viewBox="0 0 48 32" width="48" height="32" fill="currentColor" aria-hidden="true" focusable="false"><rect x="2" y="4" width="3" height="24" rx="1"/><rect x="8" y="4" width="2" height="24" rx="1"/><rect x="13" y="4" width="5" height="24" rx="1"/><rect x="21" y="4" width="2" height="24" rx="1"/><rect x="26" y="4" width="4" height="24" rx="1"/><rect x="33" y="4" width="2" height="24" rx="1"/><rect x="38" y="4" width="5" height="24" rx="1"/><rect x="44" y="4" width="2" height="24" rx="1"/></svg>
          <div class="pos-cart-vacio-texto">Escaneá un producto para empezar</div>
          <div class="muted">Escaneá un código de barras o tocá un producto del catálogo.</div>
        </div>`;
    const ultimo = state.ultimoEscaneado;
    const ultimoItems = ultimo ? state.cart.filter(i => Number(i.producto_id) === Number(ultimo.producto_id) && (!ultimo.lote || String(i.lote || '') === String(ultimo.lote))) : [];
    const ultimoCartItem = ultimoItems[0] || null;
    const ultimoEnCarrito = ultimoItems.reduce((s2, i) => s2 + Number(i.cantidad || 0), 0);
    const ultimoPrecio = ultimoCartItem ? Number(ultimoCartItem.precio_unitario || 0) : Number(ultimo?.precio_unitario || 0);
    const ultimoStock = ultimo && ultimo.stock_disponible !== null && ultimo.stock_disponible !== undefined ? Number(ultimo.stock_disponible) : null;
    const ultimoImg = ultimo ? (ultimo.imagen_url || ultimo.imagen_data || '') : '';
    const ultimoHtml = `
      <section class="pos-ultimo card" aria-live="polite" aria-label="Último escaneado">
        <div class="pos-ultimo-title">Último escaneado</div>
        ${ultimo ? `
          <div class="pos-ultimo-body">
            ${ultimoImg ? `<img class="pos-ultimo-img" src="${esc(ultimoImg)}" alt="" loading="lazy" />` : ''}
            <div class="pos-ultimo-main">
              <div class="pos-ultimo-nombre">${esc(ultimo.nombre)}${ultimo.talle ? ` <span class="pos-ultimo-talle">Talle ${esc(ultimo.talle)}</span>` : ''}</div>
              <div class="pos-ultimo-meta"><span class="pos-sku-mono">${esc(ultimo.sku || 'Sin código')}</span>${ultimo.lote ? `<span>Lote ${esc(ultimo.lote)}</span>` : ''}${ultimo.serie ? `<span>Serie ${esc(ultimo.serie)}</span>` : ''}</div>
              <div class="pos-ultimo-meta">
                ${ultimoStock === null ? '<span class="muted">Stock: —</span>' : (ultimoStock > 0 ? `<span class="pos-stock-ok">Stock: ${esc(ultimoStock)}</span>` : (ultimoStock < 0 ? `<span class="pos-stock-negativo">Stock: ${esc(ultimoStock)}</span>` : '<span class="pos-stock-sin">Stock: 0</span>'))}
                ${ultimoEnCarrito > 0 ? `<span class="pos-ultimo-carrito">En carrito: ${esc(ultimoEnCarrito)}</span>` : ''}
              </div>
            </div>
            ${ultimoPrecio > 0 ? `<div class="pos-ultimo-precio">${fmtMoney(ultimoPrecio)}</div>` : '<span class="pos-sin-precio">Sin precio</span>'}
          </div>
        ` : '<p class="muted pos-ultimo-vacio">Todavía no se escaneó ningún producto.</p>'}
      </section>`;
    const undoHtml = state.ultimoQuitado ? `
      <div class="pos-undo-bar" role="status">
        <span>Quitaste "${esc(state.ultimoQuitado.item.nombre)}".</span>
        <button type="button" class="btn btn-sm" data-cart-undo>Deshacer</button>
        <button type="button" class="btn btn-sm pos-undo-close" data-cart-undo-close title="Cerrar" aria-label="Cerrar aviso de línea quitada">×</button>
      </div>` : '';
    const haySinStock = state.cart.some(i => !state.permitirSinStock && i.stock_disponible !== null && i.stock_disponible !== undefined && Number(i.cantidad || 0) > Number(i.stock_disponible));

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
          ${(state.pendientesFactura || []).length ? `<span class="badge badge-warn" title="Tickets vendidos sin factura fiscal emitida">${(state.pendientesFactura || []).length} pendiente(s) de facturar</span>` : ''}
          ${offlineHabilitado() && (state.colaOffline || []).length ? `<span class="badge badge-warn" title="Ventas guardadas sin conexión, pendientes de sincronizar">${(state.colaOffline || []).length} offline pendiente(s)</span><button type="button" class="btn btn-secondary" id="pos-btn-sync-offline">Sincronizar ahora</button>` : ''}
          ${state.ultimaVenta ? `<button type="button" class="btn" id="pos-btn-print-last" data-shortcut="f10">Imprimir Último Ticket (F10)</button>` : ''}
          <button type="button" class="btn" id="pos-btn-tickets">Tickets de la sesión</button>
          ${impresorasTicket.length ? `<button type="button" class="btn" id="pos-btn-cajon">Abrir cajón</button>` : ''}
          <button type="button" class="btn" id="pos-btn-mov" data-shortcut="f4">Ingreso / Retiro (F4)</button>
          <button type="button" class="btn" id="pos-btn-hist">${state.showHistorial ? 'Volver al POS' : 'Sesiones'}</button>
          <button type="button" class="btn btn-danger" id="pos-btn-cerrar" data-shortcut="f12">Cerrar Caja (F12)</button>
        </div>
      </div>

      ${(state.pendientesFactura || []).length ? `
        <div class="card mb-md pos-pendientes-panel">
          <div class="card-header"><h2>Tickets pendientes de emisión fiscal</h2></div>
          ${(state.pendientesFactura || []).map(p => `
            <div class="pos-pendiente-fila">
              <span>${esc(p.numero || `#${p.id}`)} · ${esc(fmtMoney(p.total))}</span>
              <button type="button" class="btn btn-secondary btn-sm" data-pos-reemitir="${esc(p.id)}">Reintentar emisión</button>
            </div>`).join('')}
        </div>
      ` : ''}
      ${state.showHistorial ? `
        <div class="card">
          <div class="card-header"><h2>Historial de Sesiones de Caja</h2></div>
          <div id="pos-sesiones-table"></div>
        </div>
      ` : `
        <div class="pos-layout ${state.catalogoColapsado ? 'catalogo-colapsado' : ''}">
          <div class="pos-left-col">
            ${state.ventaProvisional ? `<div class="card mb-md pos-pendientes-panel"><div class="card-header"><h2>Ticket provisional — Pendiente de sincronizar</h2></div><p class="muted">Venta por ${esc(fmtMoney(state.ventaProvisional.total))} guardada sin conexión. Al reconectar se sincroniza sola o con «Sincronizar ahora».</p></div>` : ''}
            ${(state.colaOffline || []).some((it) => it.error) ? `<div class="card mb-md pos-pendientes-panel"><div class="card-header"><h2>Ventas offline con error de validación</h2></div>${(state.colaOffline || []).filter((it) => it.error).map((it) => `<p class="muted">${esc(it.error)}</p>`).join('')}</div>` : ''}
            ${ultimoHtml}
            <div class="pos-catalog card">
              <div class="pos-catalog-head">
                <span class="pos-catalog-head-left"><span class="pos-catalog-title">Catálogo</span>${togglesHtml}</span>
                <button type="button" class="btn btn-sm pos-catalog-toggle" id="pos-btn-toggle-catalogo" aria-expanded="${!state.catalogoColapsado}" aria-controls="pos-catalogo-body" title="Mostrar u ocultar catálogo (Alt+C)">${state.catalogoColapsado ? 'Mostrar catálogo' : 'Ocultar catálogo'} <kbd class="pos-kbd" aria-hidden="true">Alt+C</kbd></button>
              </div>
              <div class="pos-search-bar">
                <input
                  type="search"
                  id="pos-search-input"
                  data-shortcut="f2"
                  placeholder="Escaneá código de barras, SKU o buscá producto..."
                  value="${esc(state.searchText)}"
                  autocomplete="off"
                />
                <kbd class="pos-kbd pos-kbd-search" aria-hidden="true">F2</kbd>
              </div>
              ${state.scanError ? `<div class="pos-scan-error" role="alert">Código no encontrado: <span class="pos-sku-mono">${esc(state.scanError.codigo)}</span></div>` : ''}
              <div id="pos-catalogo-body" ${state.catalogoColapsado ? 'hidden' : ''}>
                ${chipsHtml}
                <div class="pos-prod-grid" id="pos-prod-grid">${prodCardsHtml}</div>
              </div>
            </div>
          </div>

          <div class="pos-ticket card">
            <div class="pos-ticket-header">
              <label><span>Cliente <kbd class="pos-kbd" aria-hidden="true">F6</kbd></span>
                <span class="pos-cliente-row">
                  <select id="pos-cliente-select" data-shortcut="f6">${clienteOpts}</select>
                  <button type="button" class="btn btn-sm" id="pos-btn-nuevo-cliente" title="Nuevo cliente" aria-label="Nuevo cliente">+ Nuevo</button>
                </span>
              </label>
              <label>
                <span>Comprobante <kbd class="pos-kbd" aria-hidden="true">F7</kbd></span>
                <select id="pos-tipo-select">
                  <option value="FA-B" ${state.tipoComprobante === 'FA-B' ? 'selected' : ''}>Factura B</option>
                  <option value="FA-A" ${state.tipoComprobante === 'FA-A' ? 'selected' : ''}>Factura A</option>
                  <option value="FA-C" ${state.tipoComprobante === 'FA-C' ? 'selected' : ''}>Factura C</option>
                  <option value="FX" ${state.tipoComprobante === 'FX' ? 'selected' : ''}>Interno (FX)</option>
                </select>
              </label>
            </div>

            ${(() => {
              const tope = Number(ctx?.pos_config?.tope_consumidor_final || 0);
              const cfId = ctx?.consumidor_final?.id;
              const esCf = !state.contactoId || (cfId && Number(state.contactoId) === Number(cfId));
              return tope > 0 && esCf && total > tope
                ? `<div class="pos-stock-alert" role="alert">El total supera el tope para Consumidor Final (${fmtMoney(tope)}). Identificá al comprador.</div>`
                : '';
            })()}
            ${undoHtml}
            <div class="pos-cart-list">${cartRowsHtml}</div>

            <div class="pos-pay-box">
              ${(() => {
                const bruto = round2(state.cart.reduce((s2, i) => s2 + Number(i.cantidad || 0) * Number(i.precio_unitario || 0), 0));
                const descMonto = round2(bruto - total);
                const ivaInfo = round2(state.cart.reduce((s2, i) => {
                  const netoLinea = Number(i.cantidad || 0) * Number(i.precio_unitario || 0) * (1 - Number(i.descuento_pct || 0) / 100);
                  const alic = Number(i.alicuota_iva ?? 21);
                  return s2 + (alic > 0 ? netoLinea * alic / (100 + alic) : 0);
                }, 0));
                const topeDesc = ctx?.pos_config?.descuento_max_pos_pct;
                return `
                  <div class="pos-desglose">
                    <div><span>Subtotal</span><span>${fmtMoney(bruto)}</span></div>
                    ${descMonto > 0.005 ? `<div><span>Descuento</span><span>− ${fmtMoney(descMonto)}</span></div>` : ''}
                    ${topeDesc !== null && topeDesc !== undefined ? `<div><span>Descuento máx. de tu rol</span><span>${esc(topeDesc)}%</span></div>` : ''}
                    ${ivaInfo > 0.005 ? `<div><span>IVA incluido (informativo)</span><span>${fmtMoney(ivaInfo)}</span></div>` : ''}
                  </div>`;
              })()}
              <div class="pos-total-row">
                <span>Total a Cobrar</span>
                <strong class="pos-total-amount">${fmtMoney(total)}</strong>
              </div>
              <div class="pos-pagos">
                <div class="pos-pago-row pos-pago-head" aria-hidden="true">
                  <span>Cuenta Destino</span>
                  <span>Medio de Pago${state.pagos.length === 1 ? ' <kbd class="pos-kbd" aria-hidden="true">F8</kbd>' : ''}</span>
                  <span>Monto ($)</span>
                  <span></span>
                </div>
                ${state.pagos.map((pago, pi) => `
                  <div class="pos-pago-row">
                    <select data-pago-cuenta="${pi}" aria-label="Cuenta destino">${cuentaOptsFor(pago.cuentaId || state.cuentaId)}</select>
                    <select data-pago-metodo="${pi}" aria-label="Medio de pago">${metodoOptsForPago(pago)}</select>
                    ${state.pagos.length === 1 && !state.permitirFiado ? `<span class="pos-pago-monto-auto">${fmtMoney(total)}</span>` : `<input type="number" data-money="1" data-pago-monto="${pi}" step="0.01" min="0" placeholder="Resto" value="${esc(pago.monto)}" aria-label="Monto del pago" />`}
                    ${state.pagos.length > 1 ? `<button type="button" class="btn btn-sm btn-danger" data-pago-del="${pi}" title="Quitar medio de pago" aria-label="Quitar medio de pago">×</button>` : '<span></span>'}
                  </div>
                `).join('')}
                <div class="pos-pagos-resumen">
                  <button type="button" class="btn btn-sm" id="pos-btn-add-pago">+ Agregar medio de pago</button>
                  <span class="muted" data-pagos-resumen>${quedaCuenta > 0.05 ? `Falta: ${fmtMoney(quedaCuenta)}${state.permitirFiado ? ' · queda a cuenta del cliente' : ''}` : ''}</span>
                </div>
                ${unicoEfectivo ? `
                  <div class="pos-pay-grid">
                    <label>
                      <span>Recibido ($) <kbd class="pos-kbd" aria-hidden="true">Alt+R</kbd></span>
                      <input type="number" id="pos-recibido-input" data-money="1" data-shortcut="alt+r" step="0.01" min="0" placeholder="${total.toFixed(2)}" value="${esc(state.montoRecibido)}" />
                    </label>
                    <div class="pos-vuelto-box">
                      <span class="muted">Vuelto</span>
                      <strong>${fmtMoney(vueltoMostrado)}</strong>
                      ${totalesVivos.redondeo_diferencia > 0.005 ? `<span class="muted" title="Redondeo a la baja por denominación configurada">redondeo +${fmtMoney(totalesVivos.redondeo_diferencia)}</span>` : ''}
                      ${Math.abs(totalesVivos.recargo_total) > 0.005 ? `<span class="muted">${totalesVivos.recargo_total > 0 ? 'Recargo' : 'Bonificación'} ${fmtMoney(totalesVivos.recargo_total)}</span>` : ''}
                    </div>
                    <div class="pos-billetes">
                      <button type="button" class="btn btn-sm btn-primary" data-billete="exacto" title="Cargar el total exacto (tecla 0)">Exacto <kbd class="pos-kbd pos-kbd-btn" aria-hidden="true">0</kbd></button>
                      ${[1000, 5000, 10000, 20000, 50000, 100000].map((b, bi) => `<button type="button" class="btn btn-sm" data-billete="${b}" title="Sumar ${fmtMoney(b)} al recibido (tecla ${bi + 1})">${fmtMoney(b)} <kbd class="pos-kbd" aria-hidden="true">${bi + 1}</kbd></button>`).join('')}
                    </div>
                  </div>
                ` : ''}
              </div>
              <details class="pos-mas-opciones">
                <summary>Más opciones</summary>
                <div class="pos-mas-opciones-body">
              <label class="pos-afip-check switch-field">
                <input type="checkbox" id="pos-fiado-check" ${state.permitirFiado ? 'checked' : ''} />
                <span>Vender a cuenta corriente (el resto queda como saldo del cliente)</span>
              </label>
              <label class="pos-afip-check switch-field">
                <input type="checkbox" id="pos-sin-stock-check" ${state.permitirSinStock ? 'checked' : ''} />
                <span>Permitir vender sin stock en esta venta</span>
              </label>
              ${impresorasTicket.length ? `
                <div class="pos-pay-grid">
                  <label><span>Impresora de ticket</span><select id="pos-impresora-select">${impresoraOpts}</select></label>
                  <label class="pos-afip-check switch-field">
                    <input type="checkbox" id="pos-print-auto-check" ${state.imprimirAuto ? 'checked' : ''} />
                    <span>Imprimir ticket al cobrar</span>
                  </label>
                </div>
              ` : ''}
              <label class="pos-afip-check switch-field">
                <input type="checkbox" id="pos-afip-check" ${state.emitirAfip ? 'checked' : ''} />
                <span>Emitir CAE AFIP automáticamente</span>
              </label>
                </div>
              </details>
              <button type="button" class="btn btn-primary pos-pay-btn${haySinStock ? ' pos-pay-btn-atencion' : ''}" id="pos-btn-cobrar" data-shortcut="f9" ${puedeCobrar ? '' : 'disabled'} ${motivoSinCobrar ? `title="${esc(motivoSinCobrar)}"` : ''} aria-label="Cobrar y Confirmar">
                ${haySinStock ? 'Cobrar con confirmación' : 'Cobrar y Confirmar'} <kbd class="pos-kbd pos-kbd-btn" aria-hidden="true">F9</kbd>
              </button>
            </div>
          </div>
        </div>
      `}
    `;

    document.getElementById('pos-btn-sync-offline')?.addEventListener('click', () => { sincronizarOfflineAhora().catch((err) => toast(err.message, 'error')); });
    document.getElementById('pos-btn-mov')?.addEventListener('click', handleMovimientoModal);
    document.getElementById('pos-btn-cerrar')?.addEventListener('click', handleCerrarCajaModal);
    document.getElementById('pos-btn-hist')?.addEventListener('click', () => {
      state.showHistorial = !state.showHistorial;
      render();
    });
    document.getElementById('pos-btn-print-last')?.addEventListener('click', () => {
      if (state.ultimaVenta?.id) openTicketPdf(state.ultimaVenta.id);
    });
    appView.querySelectorAll('[data-pos-reemitir]').forEach(btn => btn.addEventListener('click', async () => {
      const ventaId = Number(btn.dataset.posReemitir);
      btn.disabled = true;
      try {
        await api(`/api/ventas/${ventaId}/facturar-ticket`, { method: 'POST', body: {} });
        toast('Factura emitida para el ticket', 'ok');
        await loadContext();
        render();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    }));
    document.getElementById('pos-btn-tickets')?.addEventListener('click', handleTicketsModal);
    document.getElementById('pos-btn-cajon')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/pos/caja/abrir-cajon', { method: 'POST', body: { impresora_id: state.impresoraTicketId || null } });
        toast(res?.modo === 'termica' ? 'Cajón abierto' : 'No hay impresora térmica configurada para abrir el cajón', res?.modo === 'termica' ? 'ok' : 'warn');
      } catch (err) { toast(err.message, 'error'); }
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
            ? state.productos.map(prodCardHtml).join('')
            : '<div class="muted pos-empty">No se encontraron productos para vender.</div>';
          bindProductClicks();
        }
      }, 150);
    });

    mountBarcodeInput(searchEl, {
      onScan: async (q) => {
        const ok = await agregarPorCodigo(q);
        if (ok) {
          state.searchText = '';
          await loadProductos('');
          render();
          document.getElementById('pos-search-input')?.focus();
        }
        // Sin coincidencia: el error ya se mostro inline bajo el buscador, con sonido.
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
        if (item.cantidad <= 1) { quitarDeCarrito(idx); return; }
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
      btn.addEventListener('click', () => quitarDeCarrito(Number(btn.dataset.cartDel)));
    });
    appView.querySelector('[data-cart-undo]')?.addEventListener('click', () => {
      const q = state.ultimoQuitado;
      if (!q) return;
      state.cart.splice(Math.min(q.index, state.cart.length), 0, q.item);
      state.ultimoQuitado = null;
      render();
      document.getElementById('pos-search-input')?.focus();
    });
    appView.querySelector('[data-cart-undo-close]')?.addEventListener('click', () => {
      state.ultimoQuitado = null;
      render();
      document.getElementById('pos-search-input')?.focus();
    });
    appView.querySelectorAll('[data-cart-precio]').forEach(inp => {
      inp.addEventListener('change', () => {
        const item = state.cart[Number(inp.dataset.cartPrecio)];
        if (!item) return;
        item.precio_unitario = Math.max(0, round2(Number(inp.value) || 0));
        render();
      });
    });
    appView.querySelectorAll('[data-cart-desc-add]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.descEditIdx = Number(btn.dataset.cartDescAdd);
        render();
        const inp = appView.querySelector(`[data-cart-desc="${state.descEditIdx}"]`);
        inp?.focus();
        inp?.select?.();
      });
    });
    appView.querySelectorAll('[data-cart-desc]').forEach(inp => {
      inp.addEventListener('change', () => {
        const item = state.cart[Number(inp.dataset.cartDesc)];
        if (!item) return;
        item.descuento_pct = Math.max(0, Math.min(100, Number(inp.value) || 0));
        if (item.descuento_pct === 0) state.descEditIdx = -1;
        render();
      });
    });
    document.getElementById('pos-sin-stock-check')?.addEventListener('change', (e) => {
      state.permitirSinStock = e.target.checked;
      render();
    });

    appView.querySelectorAll('[data-cart-qty]').forEach(inp => {
      inp.addEventListener('change', () => {
        const idx = Number(inp.dataset.cartQty);
        const qty = Number(inp.value);
        if (!state.cart[idx]) return;
        if (qty <= 0) { quitarDeCarrito(idx); return; }
        else state.cart[idx].cantidad = qty;
        render();
      });
    });

    appView.querySelectorAll('[data-cart-lote]').forEach(sel => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.cartLote);
        const item = state.cart[idx];
        if (!item) return;
        const opt = sel.options[sel.selectedIndex];
        const lote = item.lotes?.find(l => String(l.lote_id ?? l.lote) === String(sel.value));
        item.lote_id = lote?.lote_id ?? null;
        item.lote = String(opt?.dataset?.lote || lote?.lote || '').trim();
        item.fecha_vencimiento = String(lote?.fecha_vencimiento || '');
        render();
      });
    });
    appView.querySelectorAll('[data-cart-lote-text]').forEach(inp => {
      inp.addEventListener('change', () => {
        const item = state.cart[Number(inp.dataset.cartLoteText)];
        if (!item) return;
        item.lote_id = null;
        item.lote = String(inp.value || '').trim();
      });
    });

    const cargarSerieDesdeInput = (idx) => {
      const item = state.cart[idx];
      if (!item) return;
      const inp = appView.querySelector(`[data-cart-serie-input="${idx}"]`);
      const cod = String(inp?.value || '').trim().toUpperCase();
      if (!cod) { toast('Cargá la serie antes de agregar.', 'warn'); return; }
      item.seriales = Array.isArray(item.seriales) ? item.seriales : [];
      if (item.seriales.includes(cod)) { toast(`La serie ${cod} ya está en el carrito.`, 'warn'); return; }
      item.seriales.push(cod);
      if (item.seriales.length > Number(item.cantidad || 0)) item.cantidad = item.seriales.length;
      else item.cantidad = item.seriales.length;
      render();
      document.getElementById('pos-search-input')?.focus();
    };
    appView.querySelectorAll('[data-cart-serie-add]').forEach(btn => {
      btn.addEventListener('click', () => cargarSerieDesdeInput(Number(btn.dataset.cartSerieAdd)));
    });
    appView.querySelectorAll('[data-cart-serie-input]').forEach(inp => {
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); cargarSerieDesdeInput(Number(inp.dataset.cartSerieInput)); }
      });
    });
    appView.querySelectorAll('[data-cart-serie-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const [idxTxt, siTxt] = String(btn.dataset.cartSerieDel).split(':');
        const item = state.cart[Number(idxTxt)];
        if (!item || !Array.isArray(item.seriales)) return;
        item.seriales.splice(Number(siTxt), 1);
        item.cantidad = item.seriales.length;
        render();
      });
    });

    document.getElementById('pos-btn-nuevo-cliente')?.addEventListener('click', async () => {
      const cli = await openQuickCreateContactoModal({ soloClientes: true });
      if (!cli?.id) return;
      state.clientes = [{ id: cli.id, nombre: cli.nombre }, ...(state.clientes || []).filter(c => Number(c.id) !== Number(cli.id))];
      state.contactoId = Number(cli.id);
      state.permitirFiado = false;
      toast(`Cliente creado: ${cli.nombre}`, 'ok');
      render();
      document.getElementById('pos-search-input')?.focus();
    });

    document.getElementById('pos-cliente-select')?.addEventListener('change', (e) => {
      state.contactoId = Number(e.target.value);
      const cfId = state.contexto?.consumidor_final?.id;
      if (state.permitirFiado && (!state.contactoId || Number(state.contactoId) === Number(cfId))) {
        state.permitirFiado = false;
        render();
      }
    });
    document.getElementById('pos-tipo-select')?.addEventListener('change', (e) => {
      state.tipoComprobante = e.target.value;
      state.caracter = e.target.value === 'FX' ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL;
    });
    const actualizarResumenPagos = () => {
      const tot = totalesPosVivo(calcCartTotals()).total_final;
      const suma = round2(state.pagos.reduce((s, p) => s + ((p.monto === '' || p.monto === null || p.monto === undefined) ? 0 : Number(p.monto || 0)), 0));
      const falta = Math.max(0, round2(tot - suma));
      const resumenEl = appView.querySelector('[data-pagos-resumen]');
      if (resumenEl) resumenEl.textContent = falta > 0.05 ? `Falta: ${fmtMoney(falta)}${state.permitirFiado ? ' · queda a cuenta del cliente' : ''}` : '';
    };
    document.getElementById('pos-btn-toggle-catalogo')?.addEventListener('click', () => {
      toggleCatalogo();
      document.getElementById('pos-btn-toggle-catalogo')?.focus();
    });

    appView.querySelectorAll('[data-pos-modelo-open]').forEach(card => {
      card.addEventListener('click', () => abrirModalTalles(card.dataset.posModeloOpen));
    });
    appView.querySelector('[data-pos-toggle-agrupar]')?.addEventListener('click', () => {
      state.agruparPorModelo = !state.agruparPorModelo;
      render();
    });
    appView.querySelector('[data-pos-toggle-sin-stock]')?.addEventListener('click', () => {
      state.mostrarSinStock = !state.mostrarSinStock;
      render();
    });

    appView.querySelectorAll('[data-pos-modelo]').forEach(chip => {
      chip.addEventListener('click', async () => {
        const modelo = chip.dataset.posModelo || '';
        state.searchText = modelo;
        await loadProductos(modelo);
        render();
        document.getElementById('pos-search-input')?.focus();
      });
    });

    appView.querySelectorAll('[data-pago-metodo]').forEach(sel => {
      sel.addEventListener('change', () => {
        const pi = Number(sel.dataset.pagoMetodo);
        if (!state.pagos[pi]) return;
        state.pagos[pi].metodo = sel.value;
        if (pi === 0) state.metodo = sel.value;
        const habitual = cuentaHabitualParaMetodo(sel.value, ctx?.cuentas || state.contexto?.cuentas);
        if (habitual) {
          state.pagos[pi].cuentaId = habitual.id;
          if (pi === 0) state.cuentaId = habitual.id;
        }
        render();
      });
    });
    appView.querySelectorAll('[data-pago-cuenta]').forEach(sel => {
      sel.addEventListener('change', () => {
        const pi = Number(sel.dataset.pagoCuenta);
        if (!state.pagos[pi]) return;
        state.pagos[pi].cuentaId = Number(sel.value);
        if (pi === 0) state.cuentaId = Number(sel.value);
        // Sin re-renderizar, los metodos ofrecidos no se filtran por la cuenta nueva.
        render();
        appView.querySelector(`[data-pago-metodo="${pi}"]`)?.focus();
      });
    });
    appView.querySelectorAll('[data-pago-monto]').forEach(inp => {
      inp.addEventListener('input', () => {
        const pi = Number(inp.dataset.pagoMonto);
        if (!state.pagos[pi]) return;
        state.pagos[pi].monto = inp.value;
        actualizarResumenPagos();
      });
    });
    appView.querySelectorAll('[data-pago-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.pagos.splice(Number(btn.dataset.pagoDel), 1);
        if (!state.pagos.length) state.pagos = [{ metodo: state.metodo, cuentaId: state.cuentaId, monto: '' }];
        render();
      });
    });
    document.getElementById('pos-btn-add-pago')?.addEventListener('click', () => {
      const otroMetodo = metodosBase.find(m => m.toLowerCase() !== 'efectivo') || 'Transferencia';
      state.pagos.push({ metodo: otroMetodo, cuentaId: state.cuentaId, monto: '' });
      render();
      appView.querySelector(`[data-pago-cuenta="${state.pagos.length - 1}"]`)?.focus();
    });
    document.getElementById('pos-fiado-check')?.addEventListener('change', (e) => {
      state.permitirFiado = e.target.checked;
      render();
    });
    document.getElementById('pos-impresora-select')?.addEventListener('change', (e) => {
      state.impresoraTicketId = e.target.value;
    });
    document.getElementById('pos-print-auto-check')?.addEventListener('change', (e) => {
      state.imprimirAuto = e.target.checked;
    });
    appView.querySelectorAll('[data-billete]').forEach(btn => {
      btn.addEventListener('click', () => aplicarBillete(btn.dataset.billete, { focoBillete: true }));
    });

    document.getElementById('pos-recibido-input')?.addEventListener('input', (e) => {
      state.montoRecibido = e.target.value;
      const tot = totalesPosVivo(calcCartTotals()).total_final;
      const rec = e.target.value !== '' ? Number(e.target.value) : tot;
      const v = String(state.pagos[0]?.metodo || state.metodo).toLowerCase() === 'efectivo' ? totalesPosVivo(calcCartTotals()).vuelto_redondeado : 0;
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
    const sel = appView.querySelector('[data-pago-metodo="0"]');
    if (!sel || !sel.options.length) return;
    const nextIdx = (sel.selectedIndex + 1) % sel.options.length;
    state.metodo = sel.options[nextIdx].value;
    if (state.pagos[0]) state.pagos[0].metodo = state.metodo;
    const habitual = cuentaHabitualParaMetodo(state.metodo, state.contexto?.cuentas);
    if (habitual && state.pagos[0]) {
      state.pagos[0].cuentaId = habitual.id;
      state.cuentaId = habitual.id;
    }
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
      combo: 'alt+c',
      label: 'Mostrar u ocultar catálogo',
      allowInInput: true,
      handler: () => { toggleCatalogo(); focusSearch(); },
    },
    {
      combo: 'alt+backspace',
      label: 'Quitar último ítem del carrito',
      allowInInput: true,
      handler: () => {
        if (!state.cart.length) return;
        const nombreQuitado = state.cart[state.cart.length - 1]?.nombre;
        quitarDeCarrito(state.cart.length - 1);
        toast(`Quitado: ${nombreQuitado || 'ítem'}`, 'info');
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
        state.ultimoQuitado = null;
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

  let billeteTimer = null;
  const onBilleteKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const k = String(e.key || '');
    const denominaciones = [1000, 5000, 10000, 20000, 50000, 100000];
    const esDigitoBillete = ['0', '1', '2', '3', '4', '5', '6'].includes(k);
    const esExactoKey = k.toLowerCase() === 'e';
    if (!esDigitoBillete && !esExactoKey) return;
    const ae = document.activeElement;
    const esSearch = ae?.id === 'pos-search-input';
    const editable = !!(ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable));
    if (editable && !esSearch) return;
    if (!document.getElementById('pos-recibido-input')) return;
    if (esSearch) {
      if (esExactoKey) return;
      if (String(ae.value || '').trim() !== '') return;
    }
    if (billeteTimer) {
      clearTimeout(billeteTimer);
      billeteTimer = null;
      return;
    }
    const valor = (k === '0' || esExactoKey) ? 'exacto' : String(denominaciones[Number(k) - 1]);
    billeteTimer = setTimeout(() => {
      billeteTimer = null;
      if (esSearch) {
        const inp = document.getElementById('pos-search-input');
        if (inp) inp.value = '';
        state.searchText = '';
      }
      aplicarBillete(valor, esSearch ? { focoSearch: true } : {});
    }, 140);
  };
  document.addEventListener('keydown', onBilleteKeyDown);
  registerRouteUnmount(() => {
    document.removeEventListener('keydown', onBilleteKeyDown);
    if (billeteTimer) clearTimeout(billeteTimer);
  });

  const stopHidScanner = watchHidBarcodeScanner({
    onScan: async (code) => {
      if (!state.contexto?.sesion) return;
      const antes = state.cart.reduce((s, i) => s + Number(i.cantidad || 0), 0);
      const ok = await agregarPorCodigo(code);
      if (ok) {
        const despues = state.cart.reduce((s, i) => s + Number(i.cantidad || 0), 0);
        if (despues > antes) toast('Agregado al carrito', 'ok');
      }
      // Sin coincidencia: el error ya se mostro inline bajo el buscador, con sonido.
    },
  });
  registerRouteUnmount(() => stopHidScanner());
  if (!state._onlineListener) {
    state._onlineListener = () => { sincronizarOfflineAhora().catch(() => {}); };
    window.addEventListener('online', state._onlineListener);
    registerRouteUnmount(() => window.removeEventListener('online', state._onlineListener));
  }

  await loadContext();
  if (state.contexto?.sesion) {
    await loadProductos('');
  }
  render();
  document.getElementById('pos-search-input')?.focus();
}
