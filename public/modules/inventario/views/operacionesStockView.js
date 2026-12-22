import { api, toast } from '../../../lib/api.js';
import { ESTADOS_OP_STOCK, TIPOS_OPERACION_STOCK, TIPOS_PRODUCTO } from '../../../lib/ssotConstants.js';
import { esc, fmtNum, productoCellHtml, badgeForEstado, renderPuntoVentaOptions, bindPuntoVentaSeq, bindNumeroPadding, isDocHidden, renderDocEstadoBadges, buildArchivarBulkActions, renderActionBtn, linkSeguimientoEnvio } from '../../../lib/format.js';
import { renderSpreadsheetTable, renderKpiStrip, renderFilterBar, renderDataTable, mountViewSchema, showConfirmModal, mountPageView, createModal } from '../../../lib/engine/index.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { mountCombobox } from '../../../lib/autocomplete.js';
import { quickCreateProveedor } from '../../contactos/components/quickCreateContacto.js';
import { quickCreateProducto, toProductoOption } from '../components/quickCreateProducto.js';
import { convertirLineasAjusteConteo, stockActualDesdeQuants } from '../lib/ajusteConteo.js';
import { mountBarcodeInput } from '../../../lib/barcodeScanner.js';
import { navigate } from '../../../router.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


const TIPO_LABELS = {
  recepcion: 'Recepción',
  entrega: 'Entrega',
  remito_taller: 'Traslado',
  traslado: 'Traslado',
  ajuste: 'Ajuste',
};

const TIPO_BADGE_CLASS = {
  recepcion: 'badge-confirmado',
  entrega: 'badge-primary',
  remito_taller: 'badge-confirmado',
  traslado: 'badge-confirmado',
  ajuste: 'badge-parcial',
};

const REFERENCIA_LABELS = {
  venta: 'Venta',
  compra: 'Compra',
  orden: 'Orden de compra',
  orden_produccion: 'Orden de producción',
  proyecto: 'Proyecto',
  operacion_stock: 'Operación',
  receta: 'Receta',
  caja_sesion: 'Sesión de caja',
};

function nombreReferencia(r) {
  const base = REFERENCIA_LABELS[r?.referencia_tipo] || r?.referencia_tipo || '';
  if (!base) return '-';
  return r.referencia_numero ? `${base} ${r.referencia_numero}` : `${base} #${r.referencia_id}`;
}

function renderTipoBadge(tipo) {
  return `<span class="badge ${TIPO_BADGE_CLASS[tipo] || 'badge-muted'}">${esc(TIPO_LABELS[tipo] || tipo || '-')}</span>`;
}

async function imprimirOperacionById(id) {
  await openPdfFromGetEndpoint(`/api/print/remito/${id}/pdf`);
}

let opShowHidden = false;

export async function renderOperacionesStockView() {
  const root = document.getElementById('app-view');
  const [operaciones, empresa] = await Promise.all([
    api('/api/operaciones-stock'),
    api('/api/empresa'),
  ]);

  let search = '';
  let filterTipo = new URLSearchParams(window.location.search).get('tipo') || '';
  let filterEstado = '';
  let filterContacto = '';
  let filterDesde = '';
  let filterHasta = '';

  const getFiltered = () => {
    const q = search.trim().toLowerCase();
    return operaciones.filter(o => {
      if (!opShowHidden && isDocHidden(o)) return false;
      if (filterTipo) {
        if (filterTipo === 'traslado') {
          if (o.tipo !== TIPOS_OPERACION_STOCK.TRASLADO && o.tipo !== TIPOS_OPERACION_STOCK.REMITO_TALLER) return false;
        } else if (o.tipo !== filterTipo) {
          return false;
        }
      }
      if (filterEstado && o.estado !== filterEstado) return false;
      if (filterContacto && String(o.contacto_id || '') !== String(filterContacto)) return false;
      if (filterDesde && (o.fecha || '') < filterDesde) return false;
      if (filterHasta && (o.fecha || '') > filterHasta) return false;
      if (q) {
        const hay = `${o.numero || ''} ${o.contacto_nombre || ''} ${o.motivo || ''} ${o.observaciones || ''} ${o.envio || ''} ${o.codigo_seguimiento || ''} ${o.origen_nombre || ''} ${o.destino_nombre || ''} ${o.referencia_tipo || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  };

  const contactosEnOps = Array.from(
    new Map(
      operaciones
        .filter(o => o.contacto_id && o.contacto_nombre)
        .map(o => [String(o.contacto_id), o.contacto_nombre])
    ).entries()
  ).sort((a, b) => a[1].localeCompare(b[1]));

  mountPageView(root, {
    title: 'Operaciones de Stock',
    subtitle: 'Recepciones, entregas, traslados y ajustes de inventario.',
    actions: [
      { label: opShowHidden ? 'Ocultar anuladas / archivadas' : 'Mostrar anuladas / archivadas', id: 'btn-op-toggle-hidden', className: opShowHidden ? 'btn btn-primary' : 'btn' },
      { label: '+ Nueva Operación', href: '/operaciones-stock/nueva', primary: true },
    ],
    bodyHtml: `
    <div id="op-kpis"></div>

    <div class="card">
      <div id="op-filters"></div>
      <div id="op-table-wrap"></div>
    </div>
  `,
  });

  const borradores = operaciones.filter(o => o.estado === ESTADOS_OP_STOCK.BORRADOR).length;
  const confirmados = operaciones.filter(o => o.estado === ESTADOS_OP_STOCK.CONFIRMADO).length;
  renderKpiStrip(root.querySelector('#op-kpis'), [
    { label: 'Borradores', value: String(borradores), tone: borradores > 0 ? 'warn' : 'default' },
    { label: 'Confirmadas', value: String(confirmados), tone: 'success' },
  ]);

  root.querySelector('#btn-op-toggle-hidden').addEventListener('click', () => {
    opShowHidden = !opShowHidden;
    renderOperacionesStockView();
  });

  const drawTable = () => {
    const filtered = getFiltered();
    renderDataTable(root.querySelector('#op-table-wrap'), {
      rows: filtered,
      emptyText: 'No hay operaciones ni remitos para los filtros seleccionados.',
      exportFilename: `operaciones_stock_${new Date().toISOString().slice(0, 10)}.csv`,
      bulkActions: [
        {
          id: 'confirmar',
          label: 'Confirmar Borradores',
          variant: 'primary',
          confirm: (sel) => {
            const n = sel.filter(o => o.estado === ESTADOS_OP_STOCK.BORRADOR).length;
            return n ? `¿Confirmar ${n} documento(s) en Borrador y actualizar el stock?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(o => o.estado === ESTADOS_OP_STOCK.BORRADOR);
            if (!targets.length) { toast('No hay documentos en Borrador en la selección', true); return; }
            let ok = 0; let errs = 0; let conSaldo = 0;
            for (const o of targets) {
              try {
                const res = await api(`/api/operaciones-stock/${o.id}/confirmar`, { method: 'POST' });
                ok++;
                if (res?.backorder_id) conSaldo++;
              } catch { errs++; }
            }
            toast(`${ok} confirmado(s)${conSaldo ? ` (${conSaldo} con saldo pendiente generado)` : ''}${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderOperacionesStockView();
          },
        },
        {
          id: 'anular',
          label: 'Anular Confirmados',
          confirm: (sel) => {
            const n = sel.filter(o => o.estado === ESTADOS_OP_STOCK.CONFIRMADO).length;
            return n ? `¿Anular ${n} documento(s) Confirmado(s) y revertir sus movimientos de stock?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(o => o.estado === ESTADOS_OP_STOCK.CONFIRMADO);
            if (!targets.length) { toast('No hay documentos Confirmados en la selección', true); return; }
            let ok = 0; let errs = 0;
            for (const o of targets) {
              try { await api(`/api/operaciones-stock/${o.id}/anular`, { method: 'POST' }); ok++; }
              catch { errs++; }
            }
            toast(`${ok} anulado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderOperacionesStockView();
          },
        },
        ...buildArchivarBulkActions({
          api,
          toast,
          endpointPrefix: '/api/operaciones-stock',
          showHidden: opShowHidden,
          onDone: () => renderOperacionesStockView(),
        }),
        {
          id: 'eliminar',
          label: 'Eliminar Borradores',
          variant: 'danger',
          confirm: (sel) => {
            const n = sel.filter(o => o.estado === ESTADOS_OP_STOCK.BORRADOR).length;
            return n ? `¿Eliminar ${n} borrador(es) seleccionado(s)?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(o => o.estado === ESTADOS_OP_STOCK.BORRADOR);
            if (!targets.length) { toast('Solo se pueden eliminar documentos en Borrador', true); return; }
            let ok = 0; let errs = 0;
            for (const o of targets) {
              try { await api(`/api/operaciones-stock/${o.id}`, { method: 'DELETE' }); ok++; }
              catch { errs++; }
            }
            toast(`${ok} eliminado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderOperacionesStockView();
          },
        },
      ],
      columns: [
        { label: 'Fecha', render: o => esc(o.fecha) },
        {
          label: 'Número',
          render: o => `<a href="/operaciones-stock/${o.id}" data-link class="link-primary">${esc(o.numero || '#' + o.id)}</a>`,
        },
        { label: 'Estado', render: o => renderDocEstadoBadges(o) },
        { label: 'Tipo', render: o => renderTipoBadge(o.tipo) },
        {
          label: 'Ubicación',
          render: o => {
            if (o.tipo === TIPOS_OPERACION_STOCK.TRASLADO) return `${esc(o.origen_nombre || '-')} → ${esc(o.destino_nombre || '-')}`;
            if (o.tipo === TIPOS_OPERACION_STOCK.ENTREGA || o.tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER) return esc(o.origen_nombre || o.destino_nombre || '-');
            return esc(o.destino_nombre || o.origen_nombre || '-');
          },
        },
        {
          label: 'Contacto',
          render: o => o.contacto_id
            ? `<a href="/contactos/${o.contacto_id}" data-link class="link-primary">${esc(o.contacto_nombre || '-')}</a>`
            : `<span class="muted">${esc(o.contacto_nombre || '-')}</span>`,
        },
        { label: 'Motivo', render: o => esc(o.motivo || '-') },
        {
          label: 'Doc. Origen',
          render: o => {
            if (!o.referencia_tipo || !o.referencia_id) return '<span class="muted">-</span>';
            const label = nombreReferencia(o);
            if (o.referencia_tipo === 'venta') return `<a href="/ventas/${o.referencia_id}" data-link class="link-primary">${esc(label)}</a>`;
            if (o.referencia_tipo === 'orden') return `<a href="/ordenes/${o.referencia_id}" data-link class="link-primary">${esc(label)}</a>`;
            if (o.referencia_tipo === 'compra') return `<a href="/compras/${o.referencia_id}" data-link class="link-primary">${esc(label)}</a>`;
            return `<span class="muted">${esc(label)}</span>`;
          },
        },
        {
          label: 'Acciones',
          render: o => `
            <div class="actions">
              ${o.estado === ESTADOS_OP_STOCK.BORRADOR ? renderActionBtn({ icon: 'confirm', title: 'Confirmar operación', variant: 'primary', attrs: { 'data-conf-op': o.id } }) : ''}
              ${o.estado === ESTADOS_OP_STOCK.CONFIRMADO ? renderActionBtn({ icon: 'cancel', title: 'Anular operación', attrs: { 'data-anul-op': o.id } }) : ''}
              ${renderActionBtn({ icon: 'view', title: 'Abrir operación', href: `/operaciones-stock/${o.id}` })}
              ${renderActionBtn({ icon: 'print', title: 'Imprimir remito', attrs: { 'data-print-op': o.id } })}
              ${o.estado === ESTADOS_OP_STOCK.CONFIRMADO ? renderActionBtn({ icon: 'edit', title: 'Firmar recepción/entrega', attrs: { 'data-sign-op': o.id } }) : ''}
              ${o.estado === ESTADOS_OP_STOCK.BORRADOR ? renderActionBtn({ icon: 'delete', title: 'Eliminar operación', variant: 'danger', attrs: { 'data-del-op': o.id } }) : ''}
            </div>
          `,
        },
      ],
    });

    root.querySelectorAll('[data-print-op]').forEach(btn => btn.addEventListener('click', async () => {
      try { await imprimirOperacionById(btn.dataset.printOp, empresa); }
      catch (err) { toast(err.message, true); }
    }));

    root.querySelectorAll('[data-sign-op]').forEach(btn => btn.addEventListener('click', () => {
      openFirmaModal({ entidadTipo: 'operacion_stock', entidadId: Number(btn.dataset.signOp), titulo: 'Remito / Operación de stock' });
    }));

    root.querySelectorAll('[data-conf-op]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        const res = await api(`/api/operaciones-stock/${btn.dataset.confOp}/confirmar`, { method: 'POST' });
        if (res?.backorder_id) {
          toast(`Confirmado parcialmente. Se generó el Borrador #${res.backorder_id} por el saldo pendiente.`);
        } else {
          toast('Documento confirmado y stock actualizado');
        }
        await renderOperacionesStockView();
      } catch (err) { toast(err.message, true); }
    }));

    root.querySelectorAll('[data-anul-op]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Anular este documento? Se generarán movimientos inversos para revertir el stock.'))) return;
      try {
        await api(`/api/operaciones-stock/${btn.dataset.anulOp}/anular`, { method: 'POST' });
        toast('Documento anulado');
        await renderOperacionesStockView();
      } catch (err) { toast(err.message, true); }
    }));

    root.querySelectorAll('[data-del-op]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Eliminar este borrador?'))) return;
      try {
        await api(`/api/operaciones-stock/${btn.dataset.delOp}`, { method: 'DELETE' });
        toast('Borrador eliminado');
        await renderOperacionesStockView();
      } catch (err) { toast(err.message, true); }
    }));
  };

  renderFilterBar(root.querySelector('#op-filters'), {
    searchValue: search,
    searchPlaceholder: 'Buscar número, contacto, motivo, ubicación o referencia...',
    filters: [
      {
        name: 'tipo',
        value: filterTipo,
        options: [
          { value: '', label: 'Todos los tipos' },
          { value: 'recepcion', label: 'Recepción' },
          { value: 'entrega', label: 'Entrega' },
          { value: 'traslado', label: 'Traslado' },
          { value: 'ajuste', label: 'Ajuste' },
        ],
      },
      {
        name: 'estado',
        value: filterEstado,
        options: [
          { value: '', label: 'Todos los estados' },
          { value: 'Borrador', label: 'Borrador' },
          { value: 'Confirmado', label: 'Confirmado' },
          { value: 'Anulado', label: 'Anulado' },
        ],
      },
      {
        name: 'contacto',
        value: filterContacto,
        options: [
          { value: '', label: 'Todos los contactos' },
          ...contactosEnOps.map(([cid, cname]) => ({ value: cid, label: cname })),
        ],
      },
    ],
    dateRange: { from: filterDesde, to: filterHasta },
    onChange: (st) => {
      search = st.search;
      filterTipo = st.tipo || '';
      filterEstado = st.estado || '';
      filterContacto = st.contacto || '';
      filterDesde = st.from || '';
      filterHasta = st.to || '';
      drawTable();
    },
  });

  drawTable();
}

export async function renderOperacionStockFormView({ mode = 'operacion' } = {}) {
  const root = document.getElementById('app-view');
  const [ubicaciones, productos, quants, contactos, puntosVenta, nextRemitoSeq, metodosEnvio, empresaCfg] = await Promise.all([
    api('/api/ubicaciones'),
    api('/api/productos'),
    api('/api/stock-quants'),
    api('/api/contactos'),
    api('/api/puntos-venta'),
    api('/api/secuencias/siguiente?tipo=operacion_stock'),
    api('/api/ventas/envios').catch(loadFailed([])),
    api('/api/empresa').catch(() => null),
  ]);
  const usaPresentacionesOps = Number(empresaCfg?.usa_presentaciones_ventas ?? 0) === 1;
  const proveedoresTransporte = (contactos || []).filter(c => Number(c.es_proveedor) === 1);

  const internas = ubicaciones.filter(u => u.activa && (u.tipo === 'interna' || u.tipo === 'dedicada'));
  const depCentral = internas.find(u => u.codigo === 'DEP-CENTRAL') || internas[0];
  const tallerExt = internas.find(u => u.codigo === 'TALLER-EXT') || internas[1] || depCentral;
  const prodTerm = internas.find(u => u.codigo === 'PROD-TERM') || depCentral;
  const virtAjuste = ubicaciones.find(u => u.codigo === 'VIRT-AJUSTE') || ubicaciones.find(u => u.tipo === 'virtual');

  const formState = {
    tipo: TIPOS_OPERACION_STOCK.TRASLADO,
    fecha: new Date().toISOString().slice(0, 10),
    origen_id: depCentral?.id ? String(depCentral.id) : '',
    destino_id: tallerExt?.id ? String(tallerExt.id) : '',
    ubicacion_id: depCentral?.id ? String(depCentral.id) : '',
    contacto_id: '',
    numero: mode === 'remito' ? (nextRemitoSeq?.numero || '') : '',
    motivo: '',
    referencia_externa: '',
    observaciones: '',
    metodo_envio_id: '',
    transportista_id: '',
    envio: '',
    codigo_seguimiento: '',
    patente: '',
    bultos: '',
  };
  const lineas = [];

  const getOriginIdForLotes = () => {
    if (formState.tipo === TIPOS_OPERACION_STOCK.TRASLADO) return Number(formState.origen_id) || null;
    if (formState.tipo === TIPOS_OPERACION_STOCK.ENTREGA) return prodTerm?.id ? Number(prodTerm.id) : null;
    if (formState.tipo === TIPOS_OPERACION_STOCK.AJUSTE) return Number(formState.ubicacion_id) || null;
    return null;
  };

  const esAjuste = () => formState.tipo === TIPOS_OPERACION_STOCK.AJUSTE;
  const stockActualDeLinea = (l) => (!l?.producto_id
    ? null
    : stockActualDesdeQuants(quants, { producto_id: l.producto_id, ubicacion_id: getOriginIdForLotes(), lote: l.lote || '' }));

  const draw = () => {
    document.querySelectorAll('.combo-menu').forEach(m => m.remove());
    const t = formState.tipo;
    const usaContacto = t === 'traslado' || t === 'entrega' || t === 'recepcion';
    const contactoReq = t === 'entrega' || t === 'recepcion';
    const contactoLabel = t === 'traslado' ? 'Destinatario' : t === 'entrega' ? 'Cliente *' : 'Proveedor *';

    mountViewSchema(root, {
      entity: 'operaciones_stock',
      breadcrumb: { label: 'Volver a Operaciones', href: '/operaciones-stock' },
      title: mode === 'remito' ? 'Nuevo Remito de Stock' : 'Nueva Operación de Stock',
      subtitle: 'Registrá traslados, entregas, recepciones o ajustes de inventario.',
      badge: { text: 'Borrador', className: 'badge-muted' },
      statusbar: {
        steps: [
          { key: 'Borrador', label: 'Borrador' },
          { key: 'Confirmado', label: 'Confirmado' },
        ],
        currentStep: 'Borrador',
      },
      kpis: [],
      sheet: {
        footerHtml: `
        <form id="form-op-stock" class="ve-doc-sheet">
          <div class="ve-doc-sheet-title">${mode === 'remito' ? 'Nuevo Remito' : 'Nueva Operación de Stock'}</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Tipo *</label>
              <div class="ve-doc-field-ctrl">
                <select id="op-tipo" name="tipo">
                  <option value="traslado" ${t === 'traslado' ? 'selected' : ''}>Traslado</option>
                  <option value="entrega" ${t === 'entrega' ? 'selected' : ''}>Entrega</option>
                  <option value="recepcion" ${t === 'recepcion' ? 'selected' : ''}>Recepción</option>
                  <option value="ajuste" ${t === 'ajuste' ? 'selected' : ''}>Ajuste</option>
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Fecha *</label>
              <div class="ve-doc-field-ctrl"><input type="date" id="op-fecha" name="fecha" required value="${esc(formState.fecha)}" /></div>
            </div>

            ${t === 'traslado' ? `
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Origen *</label>
                <div class="ve-doc-field-ctrl"><div id="op-origen-combo"></div></div>
              </div>
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Destino *</label>
                <div class="ve-doc-field-ctrl"><div id="op-destino-combo"></div></div>
              </div>
            ` : ''}

            ${t === 'recepcion' ? `
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Remito del proveedor</label>
                <div class="ve-doc-field-ctrl"><input type="text" id="op-ref-ext" name="referencia_externa" value="${esc(formState.referencia_externa)}" placeholder="Opcional" /></div>
              </div>
            ` : ''}

            ${t === 'ajuste' ? `
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Ubicación *</label>
                <div class="ve-doc-field-ctrl"><div id="op-ubicacion-combo"></div></div>
              </div>
            ` : ''}

            ${usaContacto ? `
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">${contactoLabel}</label>
                <div class="ve-doc-field-ctrl"><div id="op-contacto-combo"></div></div>
              </div>
            ` : ''}

            ${['entrega', 'remito_taller'].includes(t) ? `
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Punto de Venta</label>
                <div class="ve-doc-field-ctrl"><select name="punto_venta" id="op-rem-pv"><option value="" selected>Sin punto de venta (interno)</option>${renderPuntoVentaOptions(puntosVenta, '')}</select></div>
              </div>
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Número<span class="field-help-icon" data-help="Número sugerido. El definitivo se asigna recién al guardar." tabindex="0" role="note" aria-label="Ayuda">?</span></label>
                <div class="ve-doc-field-ctrl"><input type="text" id="op-numero" name="numero" value="${esc(formState.numero || '')}" placeholder="Automático" /></div>
              </div>
            ` : ''}

            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Motivo</label>
              <div class="ve-doc-field-ctrl"><input type="text" id="op-motivo" name="motivo" value="${esc(formState.motivo)}" placeholder="Ej: Conteo físico / Envío a taller" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Observaciones</label>
              <div class="ve-doc-field-ctrl"><input type="text" id="op-obs" name="observaciones" value="${esc(formState.observaciones)}" placeholder="Opcional" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Tipo de Envío</label>
              <div class="ve-doc-field-ctrl">
                <select id="op-metodo-envio" name="metodo_envio_id">
                  <option value="">-- Personalizado / Sin definir --</option>
                  ${(metodosEnvio || []).filter(m => Number(m.activo) !== 0).map(m => `<option value="${m.id}" ${String(formState.metodo_envio_id) === String(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Proveedor / Transportista</label>
              <div class="ve-doc-field-ctrl">
                <select id="op-transportista" name="transportista_id">
                  <option value="">-- Sin transportista asignado --</option>
                  ${proveedoresTransporte.map(p => `<option value="${p.id}" ${String(formState.transportista_id) === String(p.id) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Transporte / Detalle Envío</label>
              <div class="ve-doc-field-ctrl">
                <input type="text" id="op-envio" name="envio" value="${esc(formState.envio)}" placeholder="Ej: Andreani, Correo Argentino..." list="op-envio-list" />
                <datalist id="op-envio-list">
                  <option value="Retiro en Local"></option>
                  <option value="Flete Propio"></option>
                  <option value="Andreani"></option>
                  <option value="Correo Argentino"></option>
                  <option value="OCA"></option>
                  <option value="Expreso"></option>
                </datalist>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Código de Seguimiento</label>
              <div class="ve-doc-field-ctrl"><input type="text" id="op-seg" name="codigo_seguimiento" value="${esc(formState.codigo_seguimiento)}" placeholder="Ej: AR123456789" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Patente</label>
              <div class="ve-doc-field-ctrl"><input type="text" id="op-patente" name="patente" value="${esc(formState.patente || '')}" placeholder="Ej: AA123BB" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Bultos</label>
              <div class="ve-doc-field-ctrl"><input type="number" id="op-bultos" name="bultos" value="${esc(formState.bultos || '')}" min="0" step="1" /></div>
            </div>
          </div>

          <div class="mt-md">
            <div class="sx-fbf92c mb-sm">
              <strong>Detalle (${lineas.length})</strong>
              <span class="text-sm-muted">Click en celda para editar · Buscá por nombre, SKU o código de barras · Ctrl+V pega desde planilla</span>
            </div>
            <div class="mb-sm">
              <input type="search" id="op-barcode-scan" data-scan-input placeholder="Escanear producto, ubicación o lote (Enter)..." autocomplete="off" />
            </div>
            <div id="op-lines-sheet"></div>
          </div>

          <div class="ve-doc-sheet-actions">
            <a href="/operaciones-stock" data-link class="btn">Cancelar</a>
            <button type="button" id="btn-op-draft" class="btn">Guardar Borrador</button>
            <button type="submit" class="btn btn-primary">Confirmar Operación</button>
          </div>
        </form>
      `,
      },
      onAfterMount: () => {

    const syncFormMeta = () => {
      formState.fecha = root.querySelector('#op-fecha')?.value || formState.fecha;
      formState.motivo = root.querySelector('#op-motivo')?.value || '';
      formState.referencia_externa = root.querySelector('#op-ref-ext')?.value || formState.referencia_externa || '';
      formState.observaciones = root.querySelector('#op-obs')?.value || '';
      formState.metodo_envio_id = root.querySelector('#op-metodo-envio')?.value || '';
      formState.transportista_id = root.querySelector('#op-transportista')?.value || '';
      formState.envio = root.querySelector('#op-envio')?.value || '';
      formState.codigo_seguimiento = root.querySelector('#op-seg')?.value || '';
      formState.patente = root.querySelector('#op-patente')?.value || '';
      formState.bultos = root.querySelector('#op-bultos')?.value || '';
      const numInp = root.querySelector('#op-numero');
      if (numInp) formState.numero = numInp.value || '';
    };

    root.querySelector('#op-metodo-envio')?.addEventListener('change', (e) => {
      const m = (metodosEnvio || []).find(x => String(x.id) === String(e.target.value));
      if (!m) return;
      const transpSel = root.querySelector('#op-transportista');
      const envioInp = root.querySelector('#op-envio');
      if (m.proveedor_id && transpSel) transpSel.value = String(m.proveedor_id);
      if (m.nombre && envioInp && !envioInp.value.trim()) envioInp.value = m.nombre;
    });

    const ubicItems = internas.map(u => ({
      value: String(u.id),
      label: u.parent_nombre ? `${u.parent_nombre} / ${u.nombre}` : u.nombre,
      sublabel: u.codigo || u.tipo,
      raw: u,
    }));

    if (t === 'traslado') {
      mountCombobox(root.querySelector('#op-origen-combo'), {
        name: 'ubicacion_origen_id',
        value: formState.origen_id,
        required: true,
        placeholder: 'Buscar ubicación origen...',
        items: ubicItems,
        onSelect: (it) => {
          formState.origen_id = it ? String(it.value) : '';
          syncFormMeta();
          draw();
        },
      });
      mountCombobox(root.querySelector('#op-destino-combo'), {
        name: 'ubicacion_destino_id',
        value: formState.destino_id,
        required: true,
        placeholder: 'Buscar ubicación destino...',
        items: ubicItems,
        onSelect: (it) => { formState.destino_id = it ? String(it.value) : ''; },
      });
    } else if (t === 'ajuste') {
      mountCombobox(root.querySelector('#op-ubicacion-combo'), {
        name: 'ubicacion_id',
        value: formState.ubicacion_id,
        required: true,
        placeholder: 'Buscar ubicación...',
        items: ubicItems,
        onSelect: (it) => {
          formState.ubicacion_id = it ? String(it.value) : '';
          syncFormMeta();
          draw();
        },
      });
    }

    if (usaContacto) {
      const sortedContacts = contactos.slice().sort((a, b) => {
        if (t === 'traslado') return Number(Boolean(b.es_taller)) - Number(Boolean(a.es_taller));
        if (t === 'entrega') return Number(Boolean(b.es_cliente)) - Number(Boolean(a.es_cliente));
        return Number(Boolean(b.es_proveedor)) - Number(Boolean(a.es_proveedor));
      });
      mountCombobox(root.querySelector('#op-contacto-combo'), {
        name: 'contacto_id',
        required: contactoReq,
        value: formState.contacto_id,
        placeholder: 'Buscar o crear contacto...',
        items: sortedContacts.map(c => ({
          value: String(c.id),
          label: c.nombre,
          sublabel: c.es_taller ? 'Taller' : c.es_cliente ? 'Cliente' : 'Proveedor',
          raw: c,
        })),
        getDetailUrl: (it) => `/contactos/${it.value}`,
        onSelect: (it) => { formState.contacto_id = it ? String(it.value) : ''; },
        onCreate: async (q) => {
          const created = await quickCreateProveedor(q, { es_taller: t === 'traslado' });
          if (created) {
            contactos.push(created.raw);
            formState.contacto_id = created.value;
          }
          return created;
        },
      });
    }

    if (['entrega', 'remito_taller'].includes(t)) {
      bindPuntoVentaSeq(root.querySelector('#op-rem-pv'), root.querySelector('#op-numero'), () => (root.querySelector('#op-rem-pv')?.value ? 'remito_fiscal' : 'operacion_stock'), api);
    }
    bindNumeroPadding(root.querySelector('#op-numero'), () => ({
      pvDefault: root.querySelector('#op-rem-pv')?.value || 1,
      prefijo: nextRemitoSeq?.prefijo || '',
      sufijo: nextRemitoSeq?.sufijo || '',
      padding: nextRemitoSeq?.padding || 8,
    }));

    root.querySelector('#op-tipo').addEventListener('change', (e) => {
      syncFormMeta();
      formState.tipo = e.target.value;
      draw();
    });

    const prodItems = () => productos.map(p => toProductoOption(p));

    const consolidarLineasDuplicadas = () => {
      const parseSeriales = (l) => {
        let v = l.seriales ?? l.seriales_json;
        try { if (typeof v === 'string' && v.trim().startsWith('[')) v = JSON.parse(v); } catch { /* texto libre */ }
        return Array.isArray(v) ? v : String(v || '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
      };
      let cambio = false;
      const vistos = new Map();
      for (let i = 0; i < lineas.length; i++) {
        const l = lineas[i];
        if (!l.producto_id) continue;
        const clave = [l.producto_id, l.lote_id || '', String(l.lote || '').trim().toLowerCase(), l.presentacion_id || '', l.direccion || ''].join('|');
        const primera = vistos.get(clave);
        if (!primera) {
          vistos.set(clave, l);
          continue;
        }
        if (esAjuste() && primera.contado !== null && primera.contado !== undefined && l.contado !== null && l.contado !== undefined) {
          primera.contado = Number((Number(primera.contado || 0) + Number(l.contado || 0)).toFixed(4));
        } else {
          primera.cantidad = Number((Number(primera.cantidad || 0) + Number(l.cantidad || 0)).toFixed(4));
        }
        const seriales = [...new Set([...parseSeriales(primera), ...parseSeriales(l)])];
        if (seriales.length) primera.seriales = seriales.join(', ');
        lineas.splice(i, 1);
        i -= 1;
        cambio = true;
      }
      return cambio;
    };

    mountBarcodeInput(root.querySelector('#op-barcode-scan'), {
      onScan: (code) => {
        const q = code.toLowerCase();
        const found = productos.find(p =>
          String(p.codigo_barras || '').trim().toLowerCase() === q
          || String(p.sku || '').trim().toLowerCase() === q);
        if (!found) {
          // ¿Es una ubicación? (traslado/ajuste)
          const ubicFound = internas.find(u => String(u.codigo || '').trim().toLowerCase() === q);
          if (ubicFound) {
            const t = formState.tipo;
            if (t === TIPOS_OPERACION_STOCK.TRASLADO) {
              formState.destino_id = String(ubicFound.id);
              syncFormMeta();
              draw();
              toast(`Ubicación destino: ${ubicFound.nombre}`);
            } else if (t === TIPOS_OPERACION_STOCK.AJUSTE) {
              formState.ubicacion_id = String(ubicFound.id);
              syncFormMeta();
              draw();
              toast(`Ubicación: ${ubicFound.nombre}`);
            } else {
              toast(`Ubicación detectada: ${ubicFound.nombre} (esta operación no usa ubicación manual)`);
            }
            return;
          }
          // ¿Es un lote? Suma uno a la línea de ese producto y lote.
          const quantFound = quants.find(qu => String(qu.lote_codigo || '').trim().toLowerCase() === q && Number(qu.cantidad) > 0);
          if (quantFound) {
            const p = productos.find(pr => String(pr.id) === String(quantFound.producto_id));
            const sumarUno = (l) => {
              if (esAjuste() && l.contado !== null && l.contado !== undefined) l.contado = Number(l.contado || 0) + 1;
              else l.cantidad = Number(l.cantidad || 0) + 1;
            };
            const mismoLote = (l) => String(l.producto_id) === String(quantFound.producto_id)
              && ((l.lote_id && quantFound.lote_id && String(l.lote_id) === String(quantFound.lote_id))
                || (String(l.lote || '').trim() !== '' && String(l.lote || '').trim().toLowerCase() === String(quantFound.lote_codigo || '').trim().toLowerCase()));
            let target = lineas.find(mismoLote);
            if (target) {
              sumarUno(target);
              toast(`+1 lote ${quantFound.lote_codigo}`);
              renderLinesSheet();
              return;
            }
            target = [...lineas].reverse().find(l => String(l.producto_id) === String(quantFound.producto_id) && !l.lote && !l.lote_id);
            if (!target) {
              target = {
                producto_id: String(quantFound.producto_id), lote: quantFound.lote_codigo || '',
                lote_id: quantFound.lote_id || '', descripcion: p?.nombre || '', direccion: 'ingreso',
                cantidad: 1, udm: p?.udm || 'unidades', contado: null,
                _requiere_serial: Number(p?.requiere_serial || 0),
              };
              lineas.push(target);
            } else {
              const teniaProducto = Boolean(target.producto_id);
              target.producto_id = String(quantFound.producto_id);
              target.lote = quantFound.lote_codigo || '';
              target.lote_id = quantFound.lote_id || '';
              if (p && !target.descripcion) target.descripcion = p.nombre;
              if (teniaProducto) sumarUno(target);
            }
            target._requiere_serial = Number(p?.requiere_serial || 0);
            toast(`Lote ${quantFound.lote_codigo} asignado`);
            renderLinesSheet();
            return;
          }
          toast(`Código no reconocido: "${code}" (ni producto, ni ubicación, ni lote)`, true);
          return;
        }
        const existingLine = lineas.find(l => String(l.producto_id) === String(found.id));
        if (existingLine) {
          if (esAjuste() && existingLine.contado !== null && existingLine.contado !== undefined) {
            existingLine.contado = Number(existingLine.contado || 0) + 1;
          } else {
            existingLine.cantidad = Number(existingLine.cantidad || 0) + 1;
          }
        } else {
          const emptyIdx = lineas.findIndex(l => !l.producto_id);
          const nextLine = {
            producto_id: String(found.id),
            descripcion: found.nombre,
            direccion: 'ingreso',
            cantidad: 1,
            udm: found.udm || 'unidades',
            lote_id: null,
            lote: '',
            fecha_vencimiento: '',
            contado: null,
            _requiere_serial: Number(found.requiere_serial || 0),
          };
          if (emptyIdx >= 0) lineas[emptyIdx] = nextLine;
          else lineas.push(nextLine);
        }
        toast(`+1 ${found.nombre}`);
        renderLinesSheet();
      },
    });

    const renderLinesSheet = () => {
      const sheetHost = root.querySelector('#op-lines-sheet');
      if (!sheetHost) return;
      const origId = getOriginIdForLotes();
      renderSpreadsheetTable(sheetHost, {
        rows: lineas,
        compact: true,
        showDirty: false,
        columns: [
          {
            key: 'producto_id',
            label: 'Producto',
            type: 'combobox',
            placeholder: 'Buscar producto...',
            options: () => prodItems(),
            render: (l) => {
              const p = productos.find(pr => String(pr.id) === String(l.producto_id));
              return productoCellHtml(p);
            },
            onPickItem: async (l, raw) => {
              if (!raw) return;
              l.producto_id = String(raw.id);
              l.descripcion = raw.nombre;
              l.udm = raw.udm || 'unidades';
              l._requiere_serial = Number(raw.requiere_serial || 0);
              l.presentacion_id = null;
              l.presentacion_denominacion = '';
              if (usaPresentacionesOps) {
                try {
                  const tarifasProv = await api(`/api/producto-proveedores?producto_id=${raw.id}`).catch(() => []);
                  l._presentaciones = (tarifasProv || []).flatMap(t => t.presentaciones || []);
                } catch { l._presentaciones = []; }
              }
            },
          },
          {
            key: 'lote',
            label: 'Lote',
            type: 'combobox',
            placeholder: 'Lote / Quant (opcional)...',
            options: (l) => quants
              .filter(q => (!l.producto_id || String(q.producto_id) === String(l.producto_id)) && (!origId || Number(q.ubicacion_id) === origId) && Number(q.cantidad) > 0)
              .map(q => ({
                value: q.lote_codigo || '',
                label: q.lote_codigo ? `${q.lote_codigo} (Disp: ${q.cantidad})` : `Sin lote (Disp: ${q.cantidad})`,
                raw: q,
              })),
            onPickItem: (l, raw) => {
              l.lote = raw?.lote_codigo || '';
              l.lote_id = raw?.lote_id || '';
            },
            render: (l) => l.lote ? `<code>${esc(l.lote)}</code>` : '<span class="muted">-</span>',
          },
          {
            key: 'seriales',
            label: 'Series',
            type: 'text',
            placeholder: 'Series separadas por coma',
            getValue: (l) => {
              let v = l.seriales ?? l.seriales_json;
              try { if (typeof v === 'string' && v.trim().startsWith('[')) v = JSON.parse(v); } catch { /* texto libre */ }
              return Array.isArray(v) ? v.join(', ') : String(v || '');
            },
            render: (l) => {
              let v = l.seriales ?? l.seriales_json;
              try { if (typeof v === 'string' && v.trim().startsWith('[')) v = JSON.parse(v); } catch { /* texto libre */ }
              const arr = Array.isArray(v) ? v : String(v || '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
              return arr.length ? arr.map(c => `<code>${esc(c)}</code>`).join(' ') : '<span class="muted">-</span>';
            },
          },
          ...(esAjuste() && lineas.some(l => l.producto_id) ? [{
            key: 'stock_actual',
            label: 'Stock actual',
            type: 'readonly',
            align: 'right',
            nowrap: true,
            render: (l) => {
              const stock = stockActualDeLinea(l);
              return stock === null ? '<span class="muted">-</span>' : fmtNum(stock);
            },
          }] : []),
          ...(esAjuste() ? [{
            key: 'contado',
            label: 'Contado',
            type: 'number',
            step: 0.01,
            min: 0,
            align: 'right',
            placeholder: 'Lo que hay físicamente',
            getValue: (l) => (l.contado === null || l.contado === undefined ? '' : l.contado),
            parse: (v) => (v === '' || v === null || v === undefined ? null : Math.max(0, Number(v) || 0)),
          }, {
            key: 'diferencia',
            label: 'Diferencia',
            type: 'readonly',
            align: 'right',
            nowrap: true,
            render: (l) => {
              if (!l.producto_id || l.contado === null || l.contado === undefined || l.contado === '') return '<span class="muted">-</span>';
              const stock = stockActualDeLinea(l);
              if (stock === null) return '<span class="muted">-</span>';
              const diff = Number((Number(l.contado || 0) - stock).toFixed(4));
              if (diff === 0) return '<span class="muted">0</span>';
              return diff > 0
                ? `<span class="badge badge-ok">+${fmtNum(diff)}</span>`
                : `<span class="badge badge-danger">-${fmtNum(Math.abs(diff))}</span>`;
            },
          }] : []),
          ...(usaPresentacionesOps && !esAjuste() ? [{
            key: 'presentacion_id',
            label: 'Presentación',
            type: 'select',
            nowrap: true,
            options: (l) => {
              const opts = [{ value: '', label: 'Por unidad' }];
              for (const pr of (l._presentaciones || [])) opts.push({ value: String(pr.id), label: `${pr.denominacion} x${pr.cantidad_paquete}` });
              if (l.presentacion_id && !(l._presentaciones || []).some(pr => String(pr.id) === String(l.presentacion_id))) {
                opts.push({ value: String(l.presentacion_id), label: `${l.presentacion_denominacion || 'Presentación'} x${l.cantidad_paquete || 1}` });
              }
              return opts;
            },
            getValue: (l) => (l.presentacion_id ? String(l.presentacion_id) : ''),
            parse: (v) => (v ? Number(v) : null),
            render: (l) => l.presentacion_denominacion ? esc(l.presentacion_denominacion) : '<span class="muted">Por unidad</span>',
          }] : []),
          ...(esAjuste() ? [] : [{
            key: 'cantidad',
            label: 'Cantidad',
            type: 'number',
            step: 0.01,
            min: 0.01,
            align: 'right',
            parse: (v) => Math.max(0.01, Number(v) || 1),
          }]),
          {
            key: 'udm',
            label: 'Unidad',
            type: 'readonly',
            nowrap: true,
            render: (l) => `<span class="badge badge-muted">${esc(l.udm || 'unidades')}</span>`,
          },
        ],
        defaultNewRow: () => ({
          producto_id: '', lote: '', lote_id: '', descripcion: '', direccion: 'ingreso',
          cantidad: 1, udm: 'unidades', contado: null, _requiere_serial: 0,
        }),
        onCreateRow: ({ row }) => {
          if (!row.producto_id) return false;
          const { __isNew, ...cleanRow } = row;
          lineas.push(cleanRow);
          renderLinesSheet();
          return false;
        },
        onDeleteRow: (_row, idx) => {
          lineas.splice(idx, 1);
          renderLinesSheet();
        },
        onCellChange: async ({ row, key }) => {
          if (['producto_id', 'lote', 'presentacion_id'].includes(key) && consolidarLineasDuplicadas()) {
            renderLinesSheet();
            if (key !== 'presentacion_id' || !lineas.includes(row)) return;
          }
          if (key !== 'presentacion_id' || !usaPresentacionesOps || !row.producto_id || esAjuste()) return;
          try {
            const pr = await api(`/api/producto-proveedor-presentaciones/resolver?producto_id=${row.producto_id}&cantidad=${row.cantidad || 1}${row.presentacion_id ? `&presentacion_id=${row.presentacion_id}` : ''}`);
            if (!pr?.presentacion) {
              row.presentacion_id = null; row.presentacion_denominacion = ''; row.cantidad_paquete = 1; row.cantidad_paquetes = 0; row.precio_paquete = 0;
            } else {
              row.cantidad = pr.cantidad_normalizada;
              row.presentacion_id = pr.presentacion_id;
              row.presentacion_denominacion = pr.presentacion_denominacion;
              row.cantidad_paquete = pr.cantidad_paquete;
              row.cantidad_paquetes = pr.cantidad_paquetes;
              row.precio_paquete = pr.precio_paquete;
            }
            renderLinesSheet();
          } catch {}
        },
      });
    };
    renderLinesSheet();

    const submitOp = async (estado) => {
      syncFormMeta();
      if (contactoReq && !Number(formState.contacto_id)) {
        toast('Seleccioná o creá un contacto destinatario', true);
        return;
      }
      consolidarLineasDuplicadas();
      let lineasSalida = lineas.filter(l => l.producto_id);
      if (!lineasSalida.length) {
        toast('Cargá al menos un ítem', true);
        return;
      }
      if (esAjuste()) {
        if (!Number(formState.ubicacion_id)) { toast('Seleccioná una ubicación', true); return; }
        const sinLote = lineasSalida.find(l => {
          const prod = productos.find(pr => String(pr.id) === String(l.producto_id));
          return Number(prod?.requiere_lote || 0) === 1 && !String(l.lote || '').trim();
        });
        if (sinLote) {
          toast('Los productos con lote obligatorio requieren el lote cargado para ajustar por conteo', true);
          return;
        }
        // Stock fresco por producto al momento de guardar (no el de pantalla).
        const quantsPorProducto = new Map();
        for (const pid of [...new Set(lineasSalida.map(l => String(l.producto_id)))]) {
          const qs = await api(`/api/stock-quants?producto_id=${pid}&ubicacion_id=${formState.ubicacion_id}`).catch(() => null);
          if (!qs) {
            toast('No se pudo consultar el stock actual para calcular el ajuste', true);
            return;
          }
          quantsPorProducto.set(pid, Array.isArray(qs) ? qs : (qs?.items || []));
        }
        const conversion = convertirLineasAjusteConteo(lineasSalida, (l) =>
          stockActualDesdeQuants(quantsPorProducto.get(String(l.producto_id)) || [], {
            producto_id: l.producto_id, ubicacion_id: formState.ubicacion_id, lote: l.lote || '',
          }));
        if (conversion.errores.length) {
          toast(conversion.errores[0], true);
          return;
        }
        if (!conversion.lineas.length) {
          toast('La cantidad contada coincide con el stock en sistema. No hay ajuste para registrar.');
          return;
        }
        lineasSalida = conversion.lineas;
      }
      lineasSalida = lineasSalida.map((l) => {
        const limpia = {};
        for (const [k, v] of Object.entries(l)) {
          if (!k.startsWith('_') && k !== 'contado') limpia[k] = v;
        }
        return limpia;
      });
      const body = {
        tipo: formState.tipo,
        fecha: formState.fecha,
        estado,
        motivo: formState.motivo,
        referencia_externa: (formState.referencia_externa || '').trim(),
        observaciones: formState.observaciones,
        metodo_envio_id: formState.metodo_envio_id ? Number(formState.metodo_envio_id) : null,
        transportista_id: formState.transportista_id ? Number(formState.transportista_id) : null,
        envio: formState.envio,
        codigo_seguimiento: formState.codigo_seguimiento,
        patente: formState.patente || '',
        bultos: Number(formState.bultos || 0),
        lineas: lineasSalida,
      };
      if (formState.tipo === TIPOS_OPERACION_STOCK.TRASLADO) {
        body.ubicacion_origen_id = Number(formState.origen_id);
        body.ubicacion_destino_id = Number(formState.destino_id);
        if (Number(formState.contacto_id)) body.contacto_id = Number(formState.contacto_id);
        if (formState.numero) body.numero = formState.numero;
      } else if (formState.tipo === TIPOS_OPERACION_STOCK.AJUSTE) {
        if (!Number(formState.ubicacion_id)) { toast('Seleccioná una ubicación', true); return; }
        body.ubicacion_id = Number(formState.ubicacion_id);
      } else {
        body.contacto_id = Number(formState.contacto_id);
      }
      try {
        const res = await api('/api/operaciones-stock', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        toast(estado === 'Confirmado' ? 'Operación confirmada y stock actualizado' : 'Borrador guardado');
        navigate(res?.id ? `/operaciones-stock/${res.id}` : '/operaciones-stock');
      } catch (err) { toast(err.message, true); }
    };

    root.querySelector('#btn-op-draft').addEventListener('click', () => submitOp('Borrador'));
    root.querySelector('#form-op-stock').addEventListener('submit', (e) => {
      e.preventDefault();
      submitOp('Confirmado');
    });
      },
    });
  };
  draw();
}

export async function renderOperacionStockDetalleView({ id }) {
  const root = document.getElementById('app-view');
  const [data, empresa, metodosEnvio, proveedores, productosOps] = await Promise.all([
    api(`/api/operaciones-stock/${id}`),
    api('/api/empresa'),
    api('/api/ventas/envios').catch(loadFailed([])),
    api('/api/contactos?es_proveedor=1').catch(loadFailed([])),
    api('/api/productos').then(r => (Array.isArray(r) ? r : (r?.items || []))).catch(loadFailed([])),
  ]);
  const op = data?.operacion;
  const lineas = data?.lineas || [];
  if (!op) {
    root.innerHTML = `<div class="card"><div class="card-body"><p>Operación no encontrada.</p><a href="/traslados" data-link class="btn">Volver</a></div></div>`;
    return;
  }

  let refLink = '';
  if (op.referencia_tipo === 'venta' && op.referencia_id) refLink = `/ventas/${op.referencia_id}`;
  else if (op.referencia_tipo === 'orden' && op.referencia_id) refLink = `/ordenes/${op.referencia_id}`;
  else if (op.referencia_tipo === 'compra' && op.referencia_id) refLink = `/compras/${op.referencia_id}`;

  const totalUnidades = lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0);
  const tipoLabel = TIPO_LABELS[op.tipo] || op.tipo || 'Operación';

  const datosHtml = `
    <div class="ve-doc-sheet mb-md">
      <div class="ve-doc-sheet-title">${esc(op.numero || '#' + op.id)} — ${esc(tipoLabel)}</div>
      <div class="ve-doc-fields-grid">
        <div class="ve-doc-field">
          <span class="ve-doc-field-label">Fecha</span>
          <div class="ve-doc-field-ctrl">${esc(op.fecha || '-')}</div>
        </div>
        <div class="ve-doc-field">
          <span class="ve-doc-field-label">Origen → Destino</span>
          <div class="ve-doc-field-ctrl">${esc(`${op.origen_nombre || '-'} → ${op.destino_nombre || '-'}`)}</div>
        </div>
        <div class="ve-doc-field">
          <span class="ve-doc-field-label">Contacto</span>
          <div class="ve-doc-field-ctrl">${op.contacto_id ? `<a href="/contactos/${op.contacto_id}" data-link class="link-primary"><strong>${esc(op.contacto_nombre || op.contacto_razon_social || '-')}</strong></a>` : '<span class="muted">-</span>'}</div>
        </div>
        <div class="ve-doc-field">
          <span class="ve-doc-field-label">Documento Origen</span>
          <div class="ve-doc-field-ctrl">${refLink ? `<a href="${esc(refLink)}" data-link class="link-primary"><strong>${esc(nombreReferencia(op))}</strong></a>` : esc(op.referencia_tipo ? nombreReferencia(op) : '-')}</div>
        </div>
        <div class="ve-doc-field">
          <span class="ve-doc-field-label">Motivo</span>
          <div class="ve-doc-field-ctrl">${esc(op.motivo || '-')}</div>
        </div>
        <div class="ve-doc-field">
          <span class="ve-doc-field-label">Observaciones</span>
          <div class="ve-doc-field-ctrl">${esc(op.observaciones || '-')}</div>
        </div>
        <div class="ve-doc-field">
          <span class="ve-doc-field-label">Envío</span>
          <div class="ve-doc-field-ctrl"><span class="muted">Ver solapa Envío</span></div>
        </div>
      </div>
    </div>
  `;

  const isBorrador = op.estado === ESTADOS_OP_STOCK.BORRADOR;
  if (isBorrador) {
    lineas.forEach(l => {
      l.lote_edit = l.lote_codigo || l.lote || '';
      try {
        const sj = Array.isArray(l.seriales_json) ? l.seriales_json : JSON.parse(l.seriales_json || '[]');
        l.seriales_edit = Array.isArray(sj) ? sj.join(', ') : '';
      } catch { l.seriales_edit = ''; }
      l.a_procesar = Number(l.cantidad || 0);
    });
  }
  const incotermsBase = ['', 'EXW', 'FCA', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP', 'FAS', 'FOB', 'CFR', 'CIF'];
  const incotermActual = String(op.incoterm || '').toUpperCase();
  const incotermOptions = incotermsBase.includes(incotermActual) ? incotermsBase : ['', incotermActual, ...incotermsBase.slice(1)];
  const envioHtml = `
    <div class="card">
      <div class="card-body">
        <div class="ve-doc-fields-grid">
          <div class="ve-doc-field">
            <label class="ve-doc-field-label" for="opd-metodo-envio">Tipo de Envío</label>
            <div class="ve-doc-field-ctrl">
              <select id="opd-metodo-envio">
                <option value="">-- Personalizado / Sin definir --</option>
                ${(metodosEnvio || []).map(m => `<option value="${m.id}" ${Number(op.metodo_envio_id) === Number(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label" for="opd-transportista">Proveedor / Transportista</label>
            <div class="ve-doc-field-ctrl">
              <select id="opd-transportista">
                <option value="">-- Sin transportista asignado --</option>
                ${(proveedores || []).map(pr => `<option value="${pr.id}" ${Number(op.transportista_resuelto_id || op.transportista_id) === Number(pr.id) ? 'selected' : ''}>${esc(pr.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label" for="opd-envio">Transporte / Detalle</label>
            <div class="ve-doc-field-ctrl"><input type="text" id="opd-envio" value="${esc(op.envio || '')}" placeholder="Ej: Andreani, Correo Argentino..." /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label" for="opd-seg">Código de Seguimiento</label>
            <div class="ve-doc-field-ctrl"><input type="text" id="opd-seg" value="${esc(op.codigo_seguimiento || '')}" placeholder="Ej: AR123456789" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label" for="opd-incoterm">Incoterm</label>
            <div class="ve-doc-field-ctrl">
              <select id="opd-incoterm">
                ${incotermOptions.map(v => `<option value="${esc(v)}" ${v === incotermActual ? 'selected' : ''}>${v ? esc(v) : '-- Sin definir --'}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>
        <div class="actions mt-md">
          <button type="button" id="btn-opd-save-envio" class="btn btn-primary">Guardar envío</button>
          ${(() => { const seg = linkSeguimientoEnvio({ codigo_seguimiento: op.codigo_seguimiento, transportista: op.transportista_nombre || '', proveedor_envio: op.metodo_envio_nombre || op.envio || '' }); return seg.url ? `<a class="btn" href="${esc(seg.url)}" target="_blank" rel="noopener">Seguir envío</a><button type="button" class="btn" id="btn-opd-copy-seg">Copiar código</button>` : (seg.codigo ? `<button type="button" class="btn" id="btn-opd-copy-seg">Copiar código</button>` : ''); })()}
          <button type="button" class="btn" id="btn-opd-consultar-tracking">Consultar estado</button>
          <button type="button" class="btn" id="btn-opd-generar-etiqueta">Generar etiqueta</button>
        </div>
        <div id="opd-tracking-result" class="muted text-sm mt-sm" role="status"></div>
      </div>
    </div>
  `;

  const itemsHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Ítems (${lineas.length})</h2>
          ${isBorrador ? `<span class="muted text-sm">Podés ajustar la cantidad a procesar hoy; si es menor al total pedido se generará automáticamente un documento en Borrador por el saldo pendiente.</span>` : ''}
        </div>
        ${isBorrador ? `<button type="button" class="btn btn-sm" id="opd-add-line">+ Agregar ítem</button>` : ''}
      </div>
      ${isBorrador ? `<div id="opd-lines-sheet"></div>` : `<div id="opd-lines-readonly"></div>`}
    </div>
  `;

  const actions = [
    ...(op.estado === ESTADOS_OP_STOCK.CONFIRMADO ? [{
      label: 'Firmar recepción',
      onClick: () => openFirmaModal({ entidadTipo: 'operacion_stock', entidadId: id, titulo: `Remito ${op.numero || id}` }),
    }] : []),
    {
      label: 'Imprimir Remito',
      onClick: async () => {
        try { await imprimirOperacionById(id, empresa); }
        catch (err) { toast(err.message, true); }
      },
    },
  ];
  if (op.estado === ESTADOS_OP_STOCK.BORRADOR) {
    actions.push({
      label: 'Confirmar',
      primary: true,
      onClick: async () => {
        try {
          const partialLines = lineas.map(l => ({
            id: Number(l.id),
            producto_id: Number(l.producto_id),
            cantidad: Number(l.a_procesar) || 0,
            lote: String(l.lote_edit || '').trim() || undefined,
            seriales: String(l.seriales_edit || '').trim() || undefined,
            garantia_hasta: String(l.garantia_edit || '').trim() || undefined,
            ...(op.tipo === TIPOS_OPERACION_STOCK.AJUSTE ? { direccion: l.direccion || 'ingreso' } : {}),
          }));
          const res = await api(`/api/operaciones-stock/${id}/confirmar`, {
            method: 'POST',
            body: { lineas: partialLines, generar_backorder: true },
          });
          if (res?.backorder_id) {
            toast(`Confirmado parcialmente. Se generó el Borrador #${res.backorder_id} por el saldo pendiente.`);
          } else {
            toast('Documento confirmado y stock actualizado');
          }
          await renderOperacionStockDetalleView({ id });
        } catch (err) { toast(err.message, true); }
      },
    });
    actions.push({
      label: 'Eliminar',
      className: 'btn btn-danger',
      onClick: async () => {
        if (!(await showConfirmModal('¿Eliminar este borrador?'))) return;
        try {
          await api(`/api/operaciones-stock/${id}`, { method: 'DELETE' });
          toast('Borrador eliminado');
          navigate('/operaciones-stock');
        } catch (err) { toast(err.message, true); }
      },
    });
  } else if (op.estado === ESTADOS_OP_STOCK.CONFIRMADO) {
    actions.push({
      label: 'Anular',
      onClick: async () => {
        if (!(await showConfirmModal('¿Anular este documento? Se generarán movimientos inversos para revertir el stock.'))) return;
        try {
          await api(`/api/operaciones-stock/${id}/anular`, { method: 'POST' });
          toast('Documento anulado');
          await renderOperacionStockDetalleView({ id });
        } catch (err) { toast(err.message, true); }
      },
    });
  }

  const smartButtons = [{ label: 'Ítems', count: lineas.length }];
  if (refLink) {
    smartButtons.push({ label: nombreReferencia(op), count: '↗', href: refLink });
  }

  mountViewSchema(root, {
    entity: 'operaciones_stock',
    breadcrumb: { label: 'Volver a Operaciones', href: '/operaciones-stock' },
    title: `${op.numero || '#' + op.id} — ${tipoLabel}`,
    subtitle: `${esc(op.origen_nombre || '-')} → ${esc(op.destino_nombre || '-')} · Fecha: ${esc(op.fecha || '-')}`,
    badge: {
      text: op.estado,
      className: op.estado === ESTADOS_OP_STOCK.CONFIRMADO ? 'badge-ok' : op.estado === ESTADOS_OP_STOCK.ANULADO ? 'badge-danger' : 'badge-muted',
    },
    statusbar: {
      actions,
      steps: [
        { key: 'Borrador', label: 'Borrador' },
        { key: 'Confirmado', label: 'Confirmado' },
        ...(op.estado === ESTADOS_OP_STOCK.ANULADO ? [{ key: 'Anulado', label: 'Anulado' }] : []),
      ],
      currentStep: op.estado,
    },
    smartButtons,
    kpis: [],
    record: op,
    sheet: {
      footerHtml: datosHtml,
      tabs: [
        { id: 'items', label: 'Ítems', badge: lineas.length, html: itemsHtml },
        { id: 'envio', label: 'Envío', html: envioHtml },
      ],
    },
    meta: {
      entidadTipo: 'operacion_stock',
      entidadId: id,
      titulo: `Operación ${op.numero || '#' + id}`,
      record: op,
    },
    onAfterMount: (container) => {
      if (isBorrador) {
        const sheetHost = container.querySelector('#opd-lines-sheet');
        if (sheetHost) {
          renderSpreadsheetTable(sheetHost, {
            rows: lineas,
            emptyText: 'Sin líneas registradas.',
            compact: true,
            showDirty: false,
            columns: [
              { key: 'item_nombre', label: 'Producto', type: 'readonly', render: (l) => `${esc(l.item_nombre || l.descripcion || '-')}` },
              { key: 'sku', label: 'SKU', type: 'readonly', nowrap: true, render: (l) => `<span class="muted">${esc(l.sku || '-')}</span>` },
              { key: 'lote_edit', label: 'Lote', type: 'text', render: (l) => l.lote_edit ? `<code>${esc(l.lote_edit)}</code>` : '<span class="muted">-</span>' },
              { key: 'seriales_edit', label: 'Series', type: 'text', placeholder: 'Series separadas por coma', render: (l) => l.seriales_edit ? esc(l.seriales_edit) : '<span class="muted">-</span>' },
              { key: 'garantia_edit', label: 'Garantía hasta', type: 'date', render: (l) => l.garantia_edit ? esc(l.garantia_edit) : '<span class="muted">-</span>' },
              ...(op.tipo === TIPOS_OPERACION_STOCK.AJUSTE ? [{
                key: 'direccion',
                label: 'Dirección',
                type: 'select',
                nowrap: true,
                options: [
                  { value: 'ingreso', label: '+ Ingreso' },
                  { value: 'egreso', label: '- Egreso' },
                ],
                render: (l) => l.direccion === 'egreso'
                  ? '<span class="badge badge-danger">- Egreso</span>'
                  : '<span class="badge badge-ok">+ Ingreso</span>',
              }] : []),
              { key: 'cantidad', label: 'Pedido', type: 'readonly', align: 'right', nowrap: true, render: (l) => `<span class="muted">${fmtNum(l.cantidad)}</span>` },
              { key: 'a_procesar', label: 'A Procesar', type: 'number', step: 0.0001, min: 0, align: 'right', parse: (v, r) => Math.max(0, Number(v) || 0) },
              { key: 'udm', label: 'Unidad', type: 'readonly', nowrap: true, render: (l) => esc(l.udm || 'unidades') },
            ],
            onCellChange: () => {},
          });
        }
      } else {
        renderDataTable(container.querySelector('#opd-lines-readonly'), {
          rows: lineas,
          selectable: false,
          paginate: false,
          emptyText: 'Sin líneas registradas.',
          columns: [
            { label: 'Producto', render: l => `${esc(l.item_nombre || l.descripcion || '-')}` },
            { label: 'SKU', render: l => `<span class="muted">${esc(l.sku || '-')}</span>` },
            { label: 'Lote', render: l => (l.lote_codigo || l.lote) ? `<span class="badge badge-muted">${esc(l.lote_codigo || l.lote)}</span>` : '<span class="muted">-</span>' },
            { label: 'Series', render: l => { try { const arr = JSON.parse(l.seriales_json || '[]'); return Array.isArray(arr) && arr.length ? arr.map(c => `<code>${esc(c)}</code>`).join(' ') : '<span class="muted">-</span>'; } catch { return '<span class="muted">-</span>'; } } },
            ...(op.tipo === TIPOS_OPERACION_STOCK.AJUSTE ? [{
              label: 'Dirección',
              render: l => l.direccion === 'egreso'
                ? '<span class="badge badge-danger">- Egreso</span>'
                : '<span class="badge badge-ok">+ Ingreso</span>',
            }] : []),
            { label: 'Cantidad', align: 'right', render: l => `<strong>${fmtNum(l.cantidad)}</strong>` },
            { label: 'Unidad', render: l => esc(l.udm || 'unidades') },
          ],
        });
      }
      container.querySelector('#opd-metodo-envio')?.addEventListener('change', (e) => {
        const m = (metodosEnvio || []).find(x => String(x.id) === String(e.target.value));
        if (!m) return;
        const transpSel = container.querySelector('#opd-transportista');
        const envioInp = container.querySelector('#opd-envio');
        if (m.proveedor_id && transpSel) transpSel.value = String(m.proveedor_id);
        if (m.nombre && envioInp && !envioInp.value.trim()) envioInp.value = m.nombre;
      });
      container.querySelector('#opd-add-line')?.addEventListener('click', () => {
        const prodList = (productosOps || []).filter(pr => pr.tipo !== TIPOS_PRODUCTO.SERVICIO && Number(pr.activo) !== 0);
        const prodPorId = new Map(prodList.map(pr => [String(pr.id), pr]));
        const grupos = new Map();
        for (const pr of prodList) {
          const g = pr.plantilla_nombre || 'Productos';
          if (!grupos.has(g)) grupos.set(g, []);
          grupos.get(g).push(pr);
        }
        const opciones = [...grupos.entries()].map(([g, items]) => `
          <optgroup label="${esc(g)}">
            ${items.map(pr => `<option value="${esc(pr.id)}">${esc(pr.nombre)}${pr.sku ? ` (${esc(pr.sku)})` : ''}</option>`).join('')}
          </optgroup>`).join('');
        createModal({
          title: `Agregar ítem · ${esc(op.numero || '#' + op.id)}`,
          size: 'md',
          bodyHtml: `
            <form id="opd-add-form" class="form-grid">
              <label class="full"><span>Producto *</span>
                <select id="opd-add-prod" required>
                  <option value="">Elegí un producto...</option>
                  ${opciones}
                </select>
              </label>
              <label><span>Cantidad *</span><input type="number" id="opd-add-qty" step="0.0001" min="0.0001" required placeholder="Ej: 10" /></label>
              ${op.tipo === TIPOS_OPERACION_STOCK.AJUSTE ? `<label><span>Dirección *</span>
                <select id="opd-add-dir">
                  <option value="ingreso">+ Ingreso</option>
                  <option value="egreso">- Egreso</option>
                </select>
              </label>` : ''}
              <label id="opd-add-lote-wrap" class="full" hidden><span>Lote *</span><input type="text" id="opd-add-lote" placeholder="Código de lote..." /></label>
            </form>
          `,
          footerHtml: `
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="opd-add-form" class="btn btn-primary">Agregar ítem</button>
          `,
          onMount: (el, cleanup) => {
            const prodSel = el.querySelector('#opd-add-prod');
            const loteWrap = el.querySelector('#opd-add-lote-wrap');
            const loteInp = el.querySelector('#opd-add-lote');
            const syncLote = () => {
              const pr = prodPorId.get(String(prodSel.value || ''));
              const req = Number(pr?.requiere_lote) === 1;
              if (loteWrap) loteWrap.hidden = !req;
              if (loteInp) loteInp.required = req;
            };
            prodSel.addEventListener('change', syncLote);
            el.querySelector('[data-ve-cancel]')?.addEventListener('click', () => cleanup());
            el.querySelector('#opd-add-form')?.addEventListener('submit', async (ev) => {
              ev.preventDefault();
              const pr = prodPorId.get(String(prodSel.value || ''));
              if (!pr) { toast('Elegí un producto', true); return; }
              const qty = Number(el.querySelector('#opd-add-qty')?.value || 0);
              if (!(qty > 0)) { toast('La cantidad debe ser mayor a 0', true); return; }
              const lote = String(loteInp?.value || '').trim();
              if (Number(pr.requiere_lote) === 1 && !lote) { toast('Este producto requiere especificar un lote', true); return; }
              try {
                await api(`/api/operaciones-stock/${id}/lineas`, {
                  method: 'POST',
                  body: {
                    lineas: [{
                      producto_id: Number(pr.id),
                      cantidad: qty,
                      udm: pr.udm || 'unidades',
                      lote,
                      ...(op.tipo === TIPOS_OPERACION_STOCK.AJUSTE ? { direccion: el.querySelector('#opd-add-dir')?.value || 'ingreso' } : {}),
                    }],
                  },
                });
                toast('Ítem agregado a la operación');
                cleanup();
                await renderOperacionStockDetalleView({ id });
              } catch (err) { toast(err.message, true); }
            });
            prodSel.focus();
          },
        });
      });
      container.querySelector('#btn-opd-copy-seg')?.addEventListener('click', async () => {
        const cod = String(container.querySelector('#opd-seg')?.value || op.codigo_seguimiento || '').trim();
        if (!cod) return;
        try { await navigator.clipboard.writeText(cod); toast('Código de seguimiento copiado'); }
        catch { toast(cod); }
      });
      const mostrarTracking = (texto) => {
        const host = container.querySelector('#opd-tracking-result');
        if (host) host.textContent = texto;
      };
      container.querySelector('#btn-opd-consultar-tracking')?.addEventListener('click', async () => {
        try {
          mostrarTracking('Consultando el estado del envío…');
          const r = await api(`/api/operaciones/${id}/tracking/consultar`, { method: 'POST' });
          mostrarTracking([r.estado, r.detalle].filter(Boolean).join(' · ') || 'Sin novedades del proveedor.');
        } catch (err) { mostrarTracking(''); toast(err.message, true); }
      });
      container.querySelector('#btn-opd-generar-etiqueta')?.addEventListener('click', async () => {
        try {
          const r = await api(`/api/operaciones/${id}/etiqueta`, { method: 'POST', body: {} });
          mostrarTracking(r.codigo_seguimiento ? `Etiqueta creada. Código de seguimiento: ${r.codigo_seguimiento}` : 'Etiqueta creada con el proveedor.');
          if (r.etiqueta_url) window.open(r.etiqueta_url, '_blank', 'noopener');
          if (r.codigo_seguimiento && r.codigo_seguimiento !== String(op.codigo_seguimiento || '')) {
            await renderOperacionStockDetalleView({ id });
          }
        } catch (err) { mostrarTracking(''); toast(err.message, true); }
      });
      container.querySelector('#btn-opd-save-envio')?.addEventListener('click', async () => {
        try {
          const metodo_envio_id = container.querySelector('#opd-metodo-envio')?.value || '';
          const transportista_id = container.querySelector('#opd-transportista')?.value || '';
          const envio = container.querySelector('#opd-envio')?.value || '';
          const codigo_seguimiento = container.querySelector('#opd-seg')?.value || '';
          const incoterm = container.querySelector('#opd-incoterm')?.value || '';
          await api(`/api/operaciones-stock/${id}`, {
            method: 'PATCH',
            body: {
              metodo_envio_id: metodo_envio_id ? Number(metodo_envio_id) : null,
              transportista_id: transportista_id ? Number(transportista_id) : null,
              envio,
              codigo_seguimiento,
              incoterm,
            },
          });
          toast('Datos de envío y seguimiento guardados');
          await renderOperacionStockDetalleView({ id });
        } catch (err) { toast(err.message, true); }
      });
    },
  });
}
