import { api, toast } from '../../../lib/api.js';
import { ESTADOS_COMPRA, ESTADOS_OP_STOCK, CLASES_DOCUMENTO, CARACTERES_DOCUMENTO, TIPOS_PLAN_CUENTA, TIPOS_IMPUESTO, TIPOS_OPERACION_STOCK } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, badgeForEstado, renderPuntoVentaOptions, bindPuntoVentaSeq, bindNumeroPadding, bindCuentaMetodoSync, exportRowsToCSV, isDocHidden, renderDocEstadoBadges, buildArchivarBulkActions, renderActionBtn, columnaModificacion } from '../../../lib/format.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { descargarExportacion } from '../../../lib/exportJobs.js';
import { compartirEnlacePortal } from '../../../lib/portalLink.js';
import { quickCreateProveedor } from '../../contactos/components/quickCreateContacto.js';
import { calcDocumentTotals, parseImpuestosIds, calcLineNet } from '../../comercial/taxHelper.js';
import { renderKpiStrip, renderFilterBar, renderDataTable, mountViewSchema, showConfirmModal, showPromptModal, mountPageView } from '../../../lib/engine/index.js';
import {
  withButtonLock,
  buildComprobanteCatalogMeta,
  syncComprobanteTotals,
  mountComprobanteContactoCombo,
  mountComprobanteLinesSheet,
  normalizeQtyToPurchaseRule,
  mountGlobalImpuestosSection,
  calcDueFromTerm,
  bindTerminoPagoVencimiento,
  renderComprobanteTrazabilidadCard,
  mountComprobantePagosCobrosSection,
  mountComprobanteArcaTab,
} from '../../comercial/comprobanteFormHelper.js';
import { navigate } from '../../../router.js';
import { COMPROBANTES_AR, resolveLetraFiscalClient } from '../../../lib/comprobantesAr.js';
import { renderContextTasksPanel } from '../../base/components/contextTasksTab.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


async function imprimirComprobanteCompra(compraId) {
  // Mismo motor de impresión que el resto: PDF generado desde la DB y visor interno.
  await openPdfFromGetEndpoint(`/api/print/compra/${compraId}/pdf`, `Compra_${compraId}.pdf`);
}

async function abrirRemitoPorReferencia(referenciaTipo, referenciaId, tipoOp, mensajeSinOperacion) {
  const res = await api(`/api/operaciones-stock?${referenciaTipo ? `referencia_tipo=${referenciaTipo}&` : ''}referencia_id=${referenciaId}`).catch(() => null);
  const items = (Array.isArray(res) ? res : (res?.items || []))
    .filter(o => String(o.referencia_tipo || '') === String(referenciaTipo) && Number(o.referencia_id) === Number(referenciaId));
  const op = items.find(o => o.tipo === tipoOp && o.estado === ESTADOS_OP_STOCK.CONFIRMADO) || items.find(o => o.tipo === tipoOp) || items[0];
  if (!op?.id) {
    toast(mensajeSinOperacion, true);
    return;
  }
  await openPdfFromGetEndpoint(`/api/print/remito/${op.id}/pdf`);
}

async function imprimirRemitoCompra(compraId) {
  await abrirRemitoPorReferencia('compra', compraId, 'recepcion', 'La compra no tiene una operación de recepción registrada.');
}

let cmpShowHidden = false;

export async function renderComprasView() {
  const root = document.getElementById('app-view');
  const empresa = await api('/api/empresa').catch(loadFailed({}));

  const urlParamsCmp = new URLSearchParams(window.location.search);
  if (urlParamsCmp.has('hidden')) cmpShowHidden = urlParamsCmp.get('hidden') === '1';
  let filterEstado = urlParamsCmp.get('estado') || '';
  let filterClase = urlParamsCmp.get('clase') || '';
  let filterDesde = urlParamsCmp.get('desde') || '';
  let filterHasta = urlParamsCmp.get('hasta') || '';
  let search = urlParamsCmp.get('q') || '';
  let pageState = {
    page: Math.max(1, parseInt(urlParamsCmp.get('page'), 10) || 1),
    pageSize: Math.max(1, parseInt(urlParamsCmp.get('pageSize'), 10) || 25),
    sortBy: urlParamsCmp.get('sortBy') || null,
    sortDir: urlParamsCmp.get('sortDir') === 'ASC' ? 'ASC' : 'DESC',
  };
  let comprasKpis = null;

  const fetchComprasPage = async () => {
    const params = new URLSearchParams({ page: pageState.page, pageSize: pageState.pageSize });
    if (search.trim()) params.set('search', search.trim());
    if (filterEstado) params.set('estado', filterEstado);
    if (filterClase) params.set('clase', filterClase);
    if (cmpShowHidden) params.set('archivadas', '1');
    if (filterDesde) params.set('desde', filterDesde);
    if (filterHasta) params.set('hasta', filterHasta);
    if (pageState.sortBy) { params.set('sortBy', pageState.sortBy); params.set('sortDir', pageState.sortDir); }
    const res = await api(`/api/compras?${params}`).catch(loadFailed(null));
    const items = Array.isArray(res) ? res : (res?.items || []);
    comprasKpis = (!Array.isArray(res) && res?.kpis) || null;
    return { items, total: Array.isArray(res) ? items.length : (res?.total || 0) };
  };
  const paginaInicial = await fetchComprasPage();

  mountPageView(root, {
    title: 'Compras',
    subtitle: 'Registro de compras a proveedores.',
    actions: [
      { label: cmpShowHidden ? 'Ocultar anuladas / archivadas' : 'Mostrar anuladas / archivadas', id: 'btn-cmp-toggle-hidden', className: cmpShowHidden ? 'btn btn-primary' : 'btn' },
      {
        label: 'Exporte contable',
        onClick: async () => {
          try {
            await descargarExportacion('comprobantes_compras', {
              estado: filterEstado || undefined,
              clase: filterClase || undefined,
              search: search || undefined,
            });
            toast('Exporte contable listo');
          } catch (err) { toast(err.message, true); }
        },
      },
      { label: '+ Nueva Compra', href: '/compras/nueva', primary: true },
    ],
    bodyHtml: `
    <div id="cmp-kpis"></div>

    <div class="card">
      <div id="cmp-filters"></div>
      <div id="cmp-table-wrap"></div>
    </div>
  `,
  });

  {
    const u = new URL(window.location.href);
    const setP = (k, v) => { if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v)); else u.searchParams.delete(k); };
    setP('q', search.trim());
    setP('estado', filterEstado);
    setP('clase', filterClase);
    setP('desde', filterDesde);
    setP('hasta', filterHasta);
    setP('page', pageState.page > 1 ? pageState.page : '');
    setP('pageSize', pageState.pageSize !== 25 ? pageState.pageSize : '');
    setP('sortBy', pageState.sortBy || '');
    setP('sortDir', pageState.sortBy ? pageState.sortDir : '');
    setP('hidden', cmpShowHidden ? '1' : '');
    window.history.replaceState({}, '', u);
  }
  root.querySelector('#btn-cmp-toggle-hidden').addEventListener('click', () => {
    cmpShowHidden = !cmpShowHidden;
    renderComprasView();
  });

  const renderCmpKpis = () => {
    const k = comprasKpis || {};
    renderKpiStrip(root.querySelector('#cmp-kpis'), [
      { label: 'Compras Confirmadas', value: fmtMoney(k.confirmadas_total || 0, 'compras') },
      { label: 'En Borrador', value: String(k.en_borrador || 0), tone: (k.en_borrador || 0) > 0 ? 'warn' : 'default' },
      { label: 'Total Pagado', value: fmtMoney(k.pagado || 0, 'compras'), tone: 'success' },
      { label: 'Saldo por Pagar', value: fmtMoney(k.saldo_pendiente || 0, 'compras'), tone: (k.saldo_pendiente || 0) > 0 ? 'accent' : 'default' },
    ]);
  };
  renderCmpKpis();

  const drawTable = (items, total) => {
    renderDataTable(root.querySelector('#cmp-table-wrap'), {
      rows: items,
      serverSide: true,
      totalRows: total,
      page: pageState.page,
      pageSize: pageState.pageSize,
      onPageChange: async ({ page, pageSize, sortBy, sortDir }) => {
        pageState = { page: page || 1, pageSize: pageSize || 25, sortBy: sortBy || null, sortDir: sortDir || 'DESC' };
        const res = await fetchComprasPage();
        drawTable(res.items, res.total);
      },
      onExportAllRows: async () => {
        const out = [];
        let p = 1;
        for (;;) {
          const params = new URLSearchParams({ page: p, pageSize: 500 });
          if (search.trim()) params.set('search', search.trim());
          if (filterEstado) params.set('estado', filterEstado);
          if (filterClase) params.set('clase', filterClase);
          if (cmpShowHidden) params.set('archivadas', '1');
          if (filterDesde) params.set('desde', filterDesde);
          if (filterHasta) params.set('hasta', filterHasta);
          if (pageState.sortBy) { params.set('sortBy', pageState.sortBy); params.set('sortDir', pageState.sortDir); }
          const res = await api(`/api/compras?${params}`);
          const items = res?.items || [];
          out.push(...items);
          if (!items.length || out.length >= (res?.total || 0)) break;
          p++;
        }
        return out;
      },
      emptyText: 'No hay compras registradas para ese filtro.',
      exportFilename: `compras_${new Date().toISOString().slice(0, 10)}.csv`,
      bulkActions: [
        {
          id: 'anular',
          label: 'Anular Confirmadas',
          confirm: (sel) => {
            const n = sel.filter(c => c.estado === ESTADOS_COMPRA.CONFIRMADO).length;
            return n ? `¿Anular ${n} compra(s) confirmada(s) y revertir su asiento/stock?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(c => c.estado === ESTADOS_COMPRA.CONFIRMADO);
            if (!targets.length) { toast('No hay compras confirmadas en la selección', true); return; }
            let ok = 0; let errs = 0;
            for (const c of targets) {
              try { await api(`/api/compras/${c.id}/anular`, { method: 'POST' }); ok++; }
              catch { errs++; }
            }
            toast(`${ok} anulada(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderComprasView();
          },
        },
        {
          id: 'descargar-zip',
          label: 'Descargar ZIP',
          onClick: async (sel) => {
            try {
              await descargarExportacion('zip_compras', { ids: sel.map(c => c.id) });
              toast('ZIP listo');
            } catch (err) { toast(err.message, true); }
          },
        },
        ...buildArchivarBulkActions({
          api,
          toast,
          endpointPrefix: '/api/compras',
          showHidden: cmpShowHidden,
          onDone: () => renderComprasView(),
        }),
        {
          id: 'eliminar',
          label: 'Eliminar Borradores',
          variant: 'danger',
          confirm: (sel) => {
            const n = sel.filter(c => c.estado === ESTADOS_COMPRA.BORRADOR).length;
            return n ? `¿Eliminar ${n} compra(s) en Borrador?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(c => c.estado === ESTADOS_COMPRA.BORRADOR);
            if (!targets.length) { toast('Solo se pueden eliminar compras en Borrador', true); return; }
            let ok = 0; let errs = 0;
            for (const c of targets) {
              try { await api(`/api/compras/${c.id}`, { method: 'DELETE' }); ok++; }
              catch { errs++; }
            }
            toast(`${ok} borrador(es) eliminado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderComprasView();
          },
        },
      ],
      columns: [
        { label: 'Fecha', sortKey: 'fecha', render: c => esc(c.fecha) },
        {
          label: 'Número',
          sortKey: 'numero',
          render: c => `<a href="/compras/${c.id}" data-link class="link-primary">${esc(c.numero || '#' + c.id)}</a>${c.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? ' <span class="badge badge-parcial">NC</span>' : c.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? ' <span class="badge badge-muted">ND</span>' : ''}`,
        },
        { label: 'Estado', sortKey: 'estado', render: c => renderDocEstadoBadges(c) },
        {
          label: 'AFIP',
          render: c => c.caracter === CARACTERES_DOCUMENTO.INTERNO
            ? '<span class="badge badge-muted">Interno</span>'
            : (c.afip_constatado ? `<span class="badge badge-ok" title="Constatado en AFIP ${esc(c.afip_constatado_fecha || '')}">AFIP OK</span>` : '<span class="badge badge-muted">-</span>'),
        },
        { label: 'Proveedor', sortKey: 'proveedor_nombre', render: c => `<a href="/contactos/${c.proveedor_id || c.contacto_id}" data-link class="link-primary">${esc(c.proveedor_nombre)}</a>` },
        { label: 'Total', sortKey: 'total', align: 'right', render: c => `<strong>${fmtMoney(c.total, 'compras')}</strong>` },
        { label: 'Pagado', align: 'right', render: c => fmtMoney(c.pagado, 'compras') },
        { label: 'Saldo', align: 'right', render: c => `<strong class="${c.saldo_pendiente > 0 ? 'text-accent' : 'text-success'}">${fmtMoney(c.saldo_pendiente, 'compras')}</strong>` },
        columnaModificacion(),
        {
          label: 'Acciones',
          render: c => `
            <div class="actions">
              ${c.estado === ESTADOS_COMPRA.BORRADOR ? renderActionBtn({ icon: 'confirm', title: 'Confirmar compra', variant: 'primary', attrs: { 'data-conf-cmp': c.id, 'data-caracter': c.caracter || 'fiscal' } }) : ''}
              ${c.estado === ESTADOS_COMPRA.CONFIRMADO ? renderActionBtn({ icon: 'cancel', title: 'Anular compra', attrs: { 'data-anul-cmp': c.id } }) : ''}
              ${c.caracter === CARACTERES_DOCUMENTO.FISCAL && c.cae && !c.afip_constatado ? renderActionBtn({ icon: 'check', title: 'Constatar en AFIP', attrs: { 'data-constatar-cmp': c.id } }) : ''}
              ${c.afip_constatado ? renderActionBtn({ icon: 'link', title: 'Ver XML AFIP', attrs: { 'data-xml-cmp': c.id } }) : ''}
              ${renderActionBtn({ icon: 'view', title: 'Abrir compra', href: `/compras/${c.id}` })}
              ${renderActionBtn({ icon: 'pdf', title: 'Imprimir comprobante de compra', attrs: { 'data-print-pdf-cmp': c.id } })}
              ${renderActionBtn({ icon: 'print', title: 'Imprimir remito', attrs: { 'data-print-cmp': c.id } })}
              ${c.estado === ESTADOS_COMPRA.BORRADOR ? renderActionBtn({ icon: 'delete', title: 'Eliminar compra', variant: 'danger', attrs: { 'data-del-cmp': c.id } }) : ''}
            </div>
          `,
        },
      ],
    });

    root.querySelectorAll('[data-xml-cmp]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        const logs = await api(`/api/afip/xml?entidad_tipo=compra&entidad_id=${btn.dataset.xmlCmp}`);
        const ok = logs.find(l => l.resultado === 'A') || logs[0];
        if (!ok) { toast('No hay XML AFIP archivado para esta compra', true); return; }
        window.location.href = `/api/afip/xml/${ok.id}/download?parte=res`;
      } catch (err) { toast(err.message, true); }
    }));
    root.querySelectorAll('[data-constatar-cmp]').forEach(btn => btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Constatando...';
      try {
        const r = await api(`/api/compras/${btn.dataset.constatarCmp}/constatar`, { method: 'POST' });
        toast(`Comprobante constatado en AFIP (${r.entorno})${r.obs_texto ? ': ' + r.obs_texto : ''}`);
        await renderComprasView();
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
        btn.textContent = 'Constatar AFIP';
      }
    }));
    root.querySelectorAll('[data-conf-cmp]').forEach(btn => btn.addEventListener('click', async () => {
      const esFiscal = btn.dataset.caracter !== CARACTERES_DOCUMENTO.INTERNO;
      const nro = esFiscal ? (await showPromptModal('Ingresá el número de factura del proveedor:')) : '';
      if (esFiscal && (!nro || !nro.trim())) return;
      try {
        await api(`/api/compras/${btn.dataset.confCmp}/confirmar`, {
          method: 'POST',
          body: JSON.stringify({ numero: nro ? nro.trim() : '' }),
        });
        toast('Compra confirmada y recepción generada en Borrador');
        await renderComprasView();
      } catch (err) { toast(err.message, true); }
    }));
    root.querySelectorAll('[data-print-cmp]').forEach(btn => btn.addEventListener('click', async () => {
      try { await imprimirRemitoCompra(btn.dataset.printCmp, empresa); }
      catch (err) { toast(err.message, true); }
    }));
    root.querySelectorAll('[data-print-pdf-cmp]').forEach(btn => btn.addEventListener('click', async () => {
      try { await imprimirComprobanteCompra(btn.dataset.printPdfCmp); }
      catch (err) { toast(err.message, true); }
    }));
    root.querySelectorAll('[data-anul-cmp]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Anular esta compra? Se revertirán su asiento y operaciones de stock asociadas.'))) return;
      try {
        await api(`/api/compras/${btn.dataset.anulCmp}/anular`, { method: 'POST' });
        toast('Compra anulada');
        await renderComprasView();
      } catch (err) { toast(err.message, true); }
    }));

    root.querySelectorAll('[data-del-cmp]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Eliminar esta compra?'))) return;
      try {
        await api(`/api/compras/${btn.dataset.delCmp}`, { method: 'DELETE' });
        toast('Compra eliminada');
        await renderComprasView();
      } catch (err) { toast(err.message, true); }
    }));
  };

  const cmpEstados = [...new Set(Object.values(ESTADOS_COMPRA))];
  renderFilterBar(root.querySelector('#cmp-filters'), {
    searchValue: search,
    searchPlaceholder: 'Buscar número, proveedor u observación...',
    dateRange: { from: filterDesde, to: filterHasta },
    filters: [
      {
        name: 'estado',
        value: filterEstado,
        options: [
          { value: '', label: 'Todos los estados' },
          ...cmpEstados.map(st => ({ value: st, label: st })),
        ],
      },
      {
        name: 'clase',
        value: filterClase,
        options: [
          { value: '', label: 'Todos los comprobantes' },
          { value: 'factura', label: 'Facturas' },
          { value: 'nota_credito', label: 'Notas de Crédito' },
          { value: 'nota_debito', label: 'Notas de Débito' },
        ],
      },
    ],
    onChange: async (st) => {
      search = st.search;
      filterEstado = st.estado || '';
      filterClase = st.clase || '';
      filterDesde = st.from || '';
      filterHasta = st.to || '';
      pageState.page = 1;
      const res = await fetchComprasPage();
      renderCmpKpis();
      drawTable(res.items, res.total);
    },
  });
  drawTable(paginaInicial.items, paginaInicial.total);
}

export async function renderCompraFormView({ id } = {}) {
  const root = document.getElementById('app-view');
  const isEdit = Boolean(id);
  const params = new URLSearchParams(window.location.search);

  const [proveedores, productos, empresa, cuentas, puntosVenta, nextCompraSeq, nextPagoSeq, existing, comprasList, impuestosConfig, planCuentas, ubicaciones, terminosPago, metodosPago, operacionesStock, unidades, tiposComprobanteDb] = await Promise.all([
    api('/api/contactos?es_proveedor=1'),
    api('/api/productos?se_compra=1'),
    api('/api/empresa'),
    api('/api/tesoreria/cuentas'),
    api('/api/puntos-venta'),
    !isEdit ? api('/api/secuencias/siguiente?tipo=compra') : Promise.resolve(null),
    isEdit ? api('/api/secuencias/siguiente?tipo=pago') : Promise.resolve(null),
    isEdit ? api(`/api/compras/${id}`) : Promise.resolve(null),
    api('/api/compras'),
    api('/api/impuestos?aplica_a=compras&solo_activos=1').catch(loadFailed([])),
    api('/api/tesoreria/plan-cuentas').catch(loadFailed([])),
    api('/api/ubicaciones').catch(loadFailed([])),
    api('/api/terminos-pago?solo_activos=1').catch(loadFailed([])),
    api('/api/metodos-pago?solo_activos=1').catch(loadFailed([])),
    isEdit ? api('/api/operaciones-stock').catch(loadFailed([])) : Promise.resolve([]),
    api('/api/unidades').catch(loadFailed([])),
    api('/api/config/tipos-comprobante?activo=1&ambito=compras').catch(loadFailed([])),
  ]);
  const opsCompra = (operacionesStock || []).filter(o => o.referencia_tipo === 'compra' && Number(o.referencia_id) === Number(id));
  const chequesEnCartera = isEdit ? await api('/api/tesoreria/cheques?origen=terceros&estado=En+Cartera').catch(loadFailed([])) : [];

  const ubicacionesActivas = (ubicaciones || []).filter(u => (u.activa !== 0 && u.activo !== 0) && ['interna', 'dedicada', '', null, undefined].includes(u.tipo));
  const cuentasEgreso = planCuentas.filter(pc => pc.activo !== 0 && pc.imputable !== 0 && pc.tipo === TIPOS_PLAN_CUENTA.EGRESO);
  const prodMap = new Map(productos.map(p => [String(p.id), p]));
  const defaultIva = Number(empresa?.alicuota_iva_compras_defecto ?? empresa?.alicuota_iva_defecto ?? 21);

  const c = existing?.compra || null;
  const isBorrador = !isEdit || c?.estado === ESTADOS_COMPRA.BORRADOR;
  const editable = isBorrador;

  let proveedorId = String(c?.contacto_id || c?.proveedor_id || params.get('proveedor_id') || '');
  let ubicacionId = c?.ubicacion_id ? String(c.ubicacion_id) : '';
  let claseDocumento = c?.clase_documento || 'factura';
  let comprobanteOrigenId = c?.comprobante_origen_id ? String(c.comprobante_origen_id) : '';
  let caracter = c?.caracter || 'fiscal';
  let tipoComprobante = c?.tipo_comprobante || (caracter === 'interno' ? 'INT' : 'FA-A');
  let numero = c?.numero || (caracter === 'interno' && nextCompraSeq?.numero ? nextCompraSeq.numero : '');
  let fecha = c?.fecha || new Date().toISOString().slice(0, 10);
  let fechaVencimiento = c?.fecha_vencimiento || '';
  let terminoPagoId = c?.termino_pago_id ? String(c.termino_pago_id) : '';
  let metodoPagoId = c?.metodo_pago_id ? String(c.metodo_pago_id) : '';
  if (!isEdit && proveedorId) {
    const initProv = proveedores.find(p => String(p.id) === String(proveedorId));
    if (initProv) {
      terminoPagoId = String(initProv.termino_pago_compra_id || initProv.termino_pago_id || '');
      metodoPagoId = String(initProv.metodo_pago_id || '');
      if (!fechaVencimiento && terminoPagoId) fechaVencimiento = calcDueFromTerm(fecha, terminoPagoId, terminosPago);
    }
  }
  let cae = c?.cae || '';

  let lineas = (existing?.lineas || []).map(l => ({
    producto_id: l.producto_id ? String(l.producto_id) : '',
    plan_cuenta_id: l.plan_cuenta_id ? Number(l.plan_cuenta_id) : '',
    descripcion: l.descripcion || l.item_nombre || '',
    cantidad: Number(l.cantidad) || 0,
    udm: l.udm || 'unidades',
    precio_unitario: Number(l.precio_unitario) || 0,
    descuento_pct: Number(l.descuento_pct || 0),
    impuestos_ids: parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json),
    alicuota_iva: Number(l.alicuota_iva ?? defaultIva),
    subtotal: Number(l.subtotal) || 0,
    presentacion_id: l.presentacion_id ? Number(l.presentacion_id) : null,
    presentacion_denominacion: l.presentacion_denominacion || '',
    cantidad_paquete: Number(l.cantidad_paquete) || 1,
    cantidad_paquetes: Number(l.cantidad_paquetes) || 0,
    precio_paquete: Number(l.precio_paquete) || 0,
  }));

  let impuestos = (existing?.impuestos || []).map(imp => ({
    impuesto_id: imp.impuesto_id || null,
    nombre: imp.nombre || '',
    tipo: imp.tipo || 'percepcion',
    base: Number(imp.base) || 0,
    alicuota: Number(imp.alicuota) || 0,
    monto: Number(imp.monto) || 0,
  }));

  const { impCatalogMap, impCatalogOptions, otrosImpuestosConfig, defaultIvaImp } = buildComprobanteCatalogMeta(impuestosConfig, defaultIva, { aplicaA: 'compras' });

  const draw = () => {
    document.querySelectorAll('.combo-menu').forEach(m => m.remove());
    const noIvaNow = caracter === 'interno' || /-C$/i.test(String(tipoComprobante || ''));
    const pagos = existing?.pagos || [];
    const curStep = isEdit ? (c?.estado || 'Borrador') : 'Borrador';
    const cmpSteps = curStep === 'Anulada'
      ? [{ key: 'Borrador', label: 'Borrador' }, { key: 'Anulada', label: 'Anulada' }]
      : [{ key: 'Borrador', label: 'Borrador' }, { key: 'Confirmado', label: 'Confirmado' }];

    const mainHtml = `
      <form id="form-compra">
        <div class="ve-doc-sheet mb-md">
          <h2 class="ve-doc-sheet-title">${isEdit ? esc(c?.numero || `Compra #${id}`) : 'Nueva Compra'}</h2>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Proveedor *</span>
              <div class="ve-doc-field-ctrl">${editable ? '<div id="cmp-prov-combo"></div>' : `<input type="text" value="${esc(c?.proveedor_nombre || '')}" disabled />`}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha *</span>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha" id="cmp-fecha" required value="${esc(fecha)}" ${editable ? '' : 'disabled'} /></div>
            </div>
            ${isEdit && claseDocumento !== 'factura' ? `
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">Clase<span class="field-help-icon" data-help="Clase del comprobante del proveedor: factura, nota de crédito o nota de débito." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
                <div class="ve-doc-field-ctrl">
                  <input type="text" value="${esc(claseDocumento === 'nota_credito' ? 'Nota de Crédito' : 'Nota de Débito')}" readonly />
                </div>
              </div>
            ` : ''}
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Carácter<span class="field-help-icon" data-help="Fiscal = computa IVA crédito y se puede constatar en AFIP. Interno = solo control operativo, sin efecto fiscal." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="caracter" id="cmp-caracter" ${editable ? '' : 'disabled'}>
                  <option value="fiscal" ${caracter === 'fiscal' ? 'selected' : ''}>Factura Fiscal</option>
                  <option value="interno" ${caracter === 'interno' ? 'selected' : ''}>Comprobante Interno</option>
                </select>
              </div>
            </div>
            ${claseDocumento !== 'factura' ? `
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">Comprobante Origen</span>
                <div class="ve-doc-field-ctrl">
                  <select name="comprobante_origen_id" id="cmp-origen-doc" ${editable ? '' : 'disabled'}>
                    <option value="">-- Opcional --</option>
                    ${comprasList.filter(x => x.clase_documento === CLASES_DOCUMENTO.FACTURA).map(x => `<option value="${x.id}" ${String(x.id) === comprobanteOrigenId ? 'selected' : ''}>${esc(x.numero || '#' + x.id)} (${esc(x.proveedor_nombre)})</option>`).join('')}
                  </select>
                </div>
              </div>
            ` : ''}
            ${caracter === 'fiscal' ? (() => {
              const currentProv = proveedores.find(p => String(p.id) === String(proveedorId));
              const letraPermitida = resolveLetraFiscalClient(currentProv?.condicion_iva, empresa?.condicion_iva);
              const targetClase = isEdit ? claseDocumento : 'factura';
              const catalogBase = (Array.isArray(tiposComprobanteDb) && tiposComprobanteDb.length > 0) ? tiposComprobanteDb : COMPROBANTES_AR;
              const allowedCompraComps = catalogBase.filter(c => {
                if (c.caracter !== CARACTERES_DOCUMENTO.FISCAL || c.clase !== targetClase) return false;
                if (!letraPermitida) return true;
                if (isEdit && c.code === tipoComprobante) return true;
                if (letraPermitida === 'A') return c.letra === 'A' || c.letra === 'M';
                return c.letra === letraPermitida;
              });
              if (!isEdit && allowedCompraComps.length > 0 && !allowedCompraComps.some(c => c.code === tipoComprobante)) {
                tipoComprobante = allowedCompraComps[0].code;
              }
              return `
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">Tipo Comprobante</span>
                <div class="ve-doc-field-ctrl">
                  <select name="tipo_comprobante" id="cmp-tipo" ${editable ? '' : 'disabled'}>
                    ${allowedCompraComps.map(c => `<option value="${c.code}" ${tipoComprobante === c.code ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
                  </select>
                </div>
              </div>`;
            })() + `
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">Nº Factura</span>
                <div class="ve-doc-field-ctrl"><input type="text" name="numero" id="cmp-num" value="${esc(numero)}" placeholder="0001-00012345" ${editable ? '' : 'disabled'} /></div>
              </div>
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">CAE</span>
                <div class="ve-doc-field-ctrl sx-a59865">
                  <input type="text" name="cae" id="cmp-cae" value="${esc(cae)}" placeholder="Opcional" class="sx-fc7f9d" ${editable ? '' : 'disabled'} />
                  ${editable ? `<button type="button" class="btn btn-sm sx-d062a8" id="btn-cmp-constatar" title="Constatar comprobante en AFIP (WSCDC)">Constatar</button>` : ''}
                </div>
              </div>
            ` : `
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">Punto de Venta</span>
                <div class="ve-doc-field-ctrl"><select name="punto_venta" id="cmp-pv" ${editable ? '' : 'disabled'}>${renderPuntoVentaOptions(puntosVenta, c?.punto_venta ?? nextCompraSeq?.punto_venta)}</select></div>
              </div>
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">Número Interno<span class="field-help-icon" data-help="Número sugerido. El definitivo se asigna recién al guardar." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
                <div class="ve-doc-field-ctrl"><input type="text" name="numero" id="cmp-num" value="${esc(numero || nextCompraSeq?.numero || '')}" ${editable ? '' : 'disabled'} /></div>
              </div>
            `}
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Remito del proveedor</span>
              <div class="ve-doc-field-ctrl"><input type="text" name="numero_remito_proveedor" id="cmp-remito-prov" value="${esc(c?.numero_remito_proveedor || '')}" placeholder="Opcional" ${editable ? '' : 'disabled'} /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Estado *</span>
              <div class="ve-doc-field-ctrl">
                <input type="text" value="${esc(isEdit ? (c?.estado || 'Borrador') : 'Borrador')}" readonly />
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Término de Pago<span class="field-help-icon" data-help="Plazo para pagarle al proveedor: se usa para calcular el vencimiento." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="termino_pago_id" id="cmp-tp" ${editable ? '' : 'disabled'}>
                  <option value="">-- Manual / Contado --</option>
                  ${(terminosPago || []).map(t => `<option value="${t.id}" ${Number(terminoPagoId) === Number(t.id) ? 'selected' : ''}>${esc(t.nombre)} (${t.dias}d)</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Vencimiento</span>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_vencimiento" id="cmp-vto" value="${esc(fechaVencimiento)}" ${editable ? '' : 'disabled'} /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Método de Pago</span>
              <div class="ve-doc-field-ctrl">
                <select name="metodo_pago_id" id="cmp-mp" ${editable ? '' : 'disabled'}>
                  <option value="">-- Sin definir --</option>
                  ${(metodosPago || []).map(m => `<option value="${m.id}" ${Number(metodoPagoId) === Number(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Depósito Destino</span>
              <div class="ve-doc-field-ctrl">
                <select name="ubicacion_id" id="cmp-ubicacion" ${editable ? '' : 'disabled'}>
                  <option value="">-- Por defecto --</option>
                  ${ubicacionesActivas.map(u => `<option value="${u.id}" ${String(ubicacionId || '') === String(u.id) ? 'selected' : ''}>${esc(u.codigo)} · ${esc(u.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
          </div>
        </div>

        <div class="card mb-md">
          <div class="card-header">
            <div>
              <h2>Detalle de Compra</h2>
              ${editable ? '<span class="text-sm-muted">Buscá por nombre, SKU o cód. barras · Click para editar · Tab/Enter navega</span>' : ''}
            </div>
          </div>
          <div id="cmp-lines-sheet"></div>
          <div id="cmp-totals-host"></div>
        </div>

        <div id="cmp-global-imp-card" class="card mb-md"></div>
      </form>
    `;

    const tabs = (isEdit && c) ? [
      {
        id: 'pagos',
        label: 'Pagos',
        html: `
          <div id="cmp-pagos-card" class="card sx-02752b"></div>
        `,
      },
      {
        id: 'tareas',
        label: 'Tareas',
        html: '<div id="cmp-tareas-host"></div>',
      },
      {
        id: 'auditoria',
        label: 'Auditoría',
        badge: c.afip_constatado ? 'OK' : (c.cae ? 'CAE' : undefined),
        html: `
          <div class="card mb-md">
            <div class="card-header"><h3>Datos de auditoría</h3></div>
            <div class="card-body">
              <div><strong>Creado:</strong> ${esc(c.created_at ? String(c.created_at).replace('T', ' ').slice(0, 16) : '—')}${c.autor_nombre ? ` · ${esc(c.autor_nombre)}` : ''}</div>
              <div><strong>Última modificación:</strong> ${esc(c.updated_at ? String(c.updated_at).replace('T', ' ').slice(0, 16) : '—')}${c.actualizado_por_nombre ? ` · ${esc(c.actualizado_por_nombre)}` : ''}</div>
              ${c.asiento_id ? `<div><strong>Asiento de compra:</strong> <a href="/contabilidad" data-link class="link-primary">Asiento #${c.asiento_id}</a></div>` : ''}
            </div>
          </div>
          ${renderComprobanteTrazabilidadCard({ doc: c, ops: opsCompra, pendingStates: ['Borrador'] })}
          ${((c.caracter === CARACTERES_DOCUMENTO.FISCAL || c.cae || c.afip_constatado) ? '<div id="cmp-arca-tab"></div>' : '')}
        `,
      },
    ] : [];

    const actions = [
      ...(editable ? [{
        label: isEdit ? 'Guardar Borrador' : 'Guardar Compra',
        primary: true,
        onClick: () => root.querySelector('#form-compra')?.requestSubmit(),
      }] : []),
      ...(isEdit && c?.estado === ESTADOS_COMPRA.BORRADOR ? [{
        label: 'Confirmar Compra',
        className: 'btn btn-secondary',
        onClick: async (ev) => {
          const esFiscal = c.caracter !== CARACTERES_DOCUMENTO.INTERNO;
          const nro = esFiscal && !c.numero ? (await showPromptModal('Ingresá el número de factura del proveedor:')) : (c.numero || '');
          if (esFiscal && !c.numero && (!nro || !nro.trim())) return;
          await withButtonLock(ev?.currentTarget, 'Confirmando...', async () => {
            try {
              await api(`/api/compras/${c.id}/confirmar`, { method: 'POST', body: JSON.stringify({ numero: nro ? nro.trim() : '' }) });
              toast('Compra confirmada y recepción generada en Borrador');
              await renderCompraFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && claseDocumento === 'factura' && c?.estado === ESTADOS_COMPRA.CONFIRMADO ? [
        { label: 'Emitir Nota de Crédito', href: `/compras/notas-credito/nueva?origen_id=${id}` },
        { label: 'Emitir Nota de Débito', href: `/compras/notas-debito/nueva?origen_id=${id}` },
      ] : []),
      ...(isEdit && c?.estado === ESTADOS_COMPRA.CONFIRMADO ? [{
        label: 'Anular Compra',
        className: 'btn btn-danger',
        onClick: async (ev) => {
          if (!(await showConfirmModal('¿Anular esta compra? Se revertirán su asiento y operaciones de stock asociadas.'))) return;
          await withButtonLock(ev?.currentTarget, 'Anulando...', async () => {
            try {
              await api(`/api/compras/${c.id}/anular`, { method: 'POST' });
              toast('Compra anulada');
              await renderCompraFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && c?.caracter === CARACTERES_DOCUMENTO.FISCAL && c.cae && !c.afip_constatado ? [{
        label: 'Constatar AFIP',
        onClick: async (ev) => {
          await withButtonLock(ev?.currentTarget, 'Constatando...', async () => {
            try {
              const r = await api(`/api/compras/${c.id}/constatar`, { method: 'POST' });
              toast(`Comprobante constatado en AFIP (${r.entorno})${r.obs_texto ? ': ' + r.obs_texto : ''}`);
              await renderCompraFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && c?.afip_constatado ? [{
        label: 'XML AFIP',
        onClick: async () => {
          try {
            const logs = await api(`/api/afip/xml?entidad_tipo=compra&entidad_id=${c.id}`);
            const ok = logs.find(l => l.resultado === 'A') || logs[0];
            if (!ok) { toast('No hay XML AFIP archivado para esta compra', true); return; }
            window.location.href = `/api/afip/xml/${ok.id}/download?parte=res`;
          } catch (err) { toast(err.message, true); }
        },
      }] : []),
      ...(isEdit && c ? [{
        label: 'Imprimir Comprobante',
        onClick: async () => {
          try { await imprimirComprobanteCompra(c.id); }
          catch (err) { toast(err.message, true); }
        },
      },
      {
        label: 'Imprimir Remito',
        onClick: async () => {
          try { await imprimirRemitoCompra(c.id, empresa); }
          catch (err) { toast(err.message, true); }
        },
      },
      {
        label: 'Enlace al proveedor',
        onClick: async () => {
          await compartirEnlacePortal({
            entidad_tipo: 'compra',
            entidad_id: c.id,
            titulo: `Comprobante ${c.numero || ''}`.trim(),
            contacto_id: Number(c.contacto_id || c.proveedor_id || 0) || null,
          });
        },
      }] : []),
      ...(editable ? [{ label: 'Cancelar', href: '/compras' }] : []),
    ];

    mountViewSchema(root, {
      entity: 'compras',
      breadcrumb: { label: 'Volver a Compras', href: '/compras' },
      title: isEdit ? `Compra ${c?.numero || '#' + id}` : 'Nueva Compra',
      subtitle: isEdit && c ? `${esc(c.proveedor_nombre || '')}${c.afip_constatado ? ' · <span class="badge badge-ok">AFIP Constatado</span>' : ''}` : 'Registro de comprobante de compra a proveedor.',
      badge: isEdit && c
        ? { text: c.estado, className: c.estado === ESTADOS_COMPRA.CONFIRMADO ? 'badge-ok' : c.estado === ESTADOS_COMPRA.ANULADA ? 'badge-danger' : 'badge-muted' }
        : { text: 'Nuevo', className: 'badge-muted' },
      statusbar: {
        actions,
        steps: cmpSteps,
        currentStep: curStep,
      },
      kpis: [],
      record: c || {},
      sheet: {
        footerHtml: mainHtml,
        tabs,
      },
      meta: (isEdit && c) ? {
        entidadTipo: 'compra',
        entidadId: c.id,
        titulo: `Compra ${c.numero || '#' + c.id}`,
        record: c,
      } : null,
      onAfterMount: () => {
        const syncTotals = () => syncComprobanteTotals(root.querySelector('#cmp-totals-host'), lineas, impCatalogMap, {
          extraImpuestos: impuestos,
          noIva: caracter === 'interno' || /-C$/i.test(String(tipoComprobante || '')),
        });
        syncTotals();
        if (isEdit && c) {
          mountComprobanteArcaTab(root.querySelector('#cmp-arca-tab'), { entidadTipo: 'compra', entidadId: c.id, doc: c });
        }

        const syncHeaderMeta = () => {
          numero = root.querySelector('#cmp-num')?.value ?? numero;
          fecha = root.querySelector('#cmp-fecha')?.value || fecha;
          terminoPagoId = root.querySelector('#cmp-tp')?.value ?? terminoPagoId;
          fechaVencimiento = root.querySelector('#cmp-vto')?.value ?? fechaVencimiento;
          metodoPagoId = root.querySelector('#cmp-mp')?.value ?? metodoPagoId;
          cae = root.querySelector('#cmp-cae')?.value ?? cae;
          ubicacionId = root.querySelector('#cmp-ubicacion')?.value ?? ubicacionId;
        };

        mountGlobalImpuestosSection(root.querySelector('#cmp-global-imp-card'), {
          impuestos,
          otrosImpuestosConfig,
          editable,
          aplicaA: 'compras',
          getContactoId: () => proveedorId,
          getLineas: () => lineas,
          getCaracter: () => caracter,
          getTipoComprobante: () => tipoComprobante,
          onSyncHeader: syncHeaderMeta,
          onTotalsChange: syncTotals,
          onRedraw: draw,
        });

        if (isEdit && c) {
          mountComprobantePagosCobrosSection(root.querySelector('#cmp-pagos-card'), {
            titulo: 'Pagos Asociados',
            total: c.total,
            pagadoCobradoLabel: 'Pagado',
            pagadoCobrado: c.pagado,
            saldoPendiente: c.saldo_pendiente,
            cuentas,
            puntosVenta,
            nextSeq: nextPagoSeq,
            seqTipo: 'pago',
            endpointBase: '/api/tesoreria/pagos',
            modoMovimiento: 'pago',
            chequesEnCartera,
            submitLabel: '+ Registrar Pago',
            rows: pagos,
            emptyText: 'Sin pagos asociados todavía.',
            buildPayload: (fd) => ({
              fecha: fd.get('fecha'),
              cuenta_id: Number(fd.get('cuenta_id')),
              proveedor_id: c.contacto_id || c.proveedor_id,
              compra_id: c.id,
              metodo: fd.get('metodo'),
              numero: fd.get('numero'),
              monto: Number(fd.get('monto')),
              concepto: `Pago compra ${c.numero || '#' + c.id}`,
            }),
            onPrint: async (movId) => {
              await openPdfFromGetEndpoint(`/api/print/pago/${movId}/pdf`);
            },
            onDone: () => renderCompraFormView({ id }),
          });

          renderContextTasksPanel(root.querySelector('#cmp-tareas-host'), {
            entidadTipo: 'compra',
            entidadId: id,
            titulo: c.numero || `Compra #${id}`,
          }).catch(() => {});
        }

        if (editable) {
          mountComprobanteContactoCombo(root.querySelector('#cmp-prov-combo'), {
            name: 'proveedor_id',
            value: proveedorId,
            placeholder: 'Buscar o crear proveedor...',
            contactos: proveedores,
            quickCreateFn: (q) => quickCreateProveedor(q, { es_taller: false }),
            onCreated: (created) => { proveedorId = created.value; },
            onSelect: (it) => {
              proveedorId = it ? String(it.value) : '';
              if (it?.raw && !isEdit) {
                const tp = it.raw.termino_pago_compra_id || it.raw.termino_pago_id || '';
                if (tp) {
                  terminoPagoId = String(tp);
                  const tpEl = root.querySelector('#cmp-tp');
                  if (tpEl) tpEl.value = terminoPagoId;
                  const due = calcDueFromTerm(root.querySelector('#cmp-fecha')?.value || fecha, terminoPagoId);
                  if (due) {
                    fechaVencimiento = due;
                    const vtoEl = root.querySelector('#cmp-vto');
                    if (vtoEl) vtoEl.value = due;
                  }
                }
                if (it.raw.metodo_pago_id) {
                  metodoPagoId = String(it.raw.metodo_pago_id);
                  const mpEl = root.querySelector('#cmp-mp');
                  if (mpEl) mpEl.value = metodoPagoId;
                }
                if (caracter === 'fiscal') {
                  const letra = resolveLetraFiscalClient(it.raw.condicion_iva, empresa?.condicion_iva);
                  if (letra) {
                    tipoComprobante = `FA-${letra}`;
                    syncHeaderMeta();
                    draw();
                  }
                }
              }
            },
          });

          bindTerminoPagoVencimiento({
            tpEl: root.querySelector('#cmp-tp'),
            fechaEl: root.querySelector('#cmp-fecha'),
            vtoEl: root.querySelector('#cmp-vto'),
            terminosPago,
            onUpdate: (due) => { fechaVencimiento = due; },
          });
          root.querySelector('#cmp-caracter')?.addEventListener('change', (e) => {
            syncHeaderMeta();
            caracter = e.target.value;
            tipoComprobante = caracter === 'interno' ? 'INT' : 'FA-A';
            numero = caracter === 'interno' ? (nextCompraSeq?.numero || '') : '';
            draw();
          });
          root.querySelector('#cmp-tipo')?.addEventListener('change', (e) => {
            syncHeaderMeta();
            tipoComprobante = e.target.value;
            draw();
          });

        }

        const cuentaOpts = [
          { value: '', label: '-- Por defecto --' },
          ...cuentasEgreso.map(pc => ({ value: String(pc.id), label: `${pc.codigo} ${pc.nombre}` })),
        ];
          mountComprobanteLinesSheet(root.querySelector('#cmp-lines-sheet'), {
            lineas,
            productos,
            prodMap,
            impCatalogMap,
            impCatalogOptions,
            defaultIva,
            defaultIvaImp,
            editable,
            docId: id || null,
            reorderEndpoint: id ? `/api/compras/${id}/lineas-orden` : null,
            noIva: noIvaNow,
            udmDefault: 'unidades',
            unidades,
            extraColumnsAfterDesc: [
              { key: 'plan_cuenta_id', label: 'Cuenta Gasto', type: 'select', editable: () => editable, options: cuentaOpts, parse: v => (v ? Number(v) : '') },
              {
              key: 'presentacion_id',
              label: 'Presentación',
              type: 'select',
              editable: () => editable,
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
            },
            ],
            onTotalsChange: syncTotals,
            onPresentacionChange: async (l) => {
              if (!proveedorId || !l.producto_id) return false;
              try {
                const p = prodMap.get(String(l.producto_id));
                const baseC = Number(p?.costo || p?.precio || l.precio_unitario || 0);
                const pr = await api(`/api/producto-proveedores/resolver?contacto_id=${proveedorId}&producto_id=${l.producto_id}&cantidad=${l.cantidad || 1}&precio_base=${baseC}${l.presentacion_id ? `&presentacion_id=${l.presentacion_id}` : ''}`);
                if (!pr) return false;
                l._presentaciones = pr.presentaciones || [];
                if (pr.tarifa_id || pr.presentacion) {
                  l.cantidad = pr.cantidad_normalizada;
                  l.precio_unitario = pr.precio_unitario;
                  l.presentacion_id = pr.presentacion_id;
                  l.presentacion_denominacion = pr.presentacion_denominacion;
                  l.cantidad_paquete = pr.cantidad_paquete;
                  l.cantidad_paquetes = pr.cantidad_paquetes;
                  l.precio_paquete = pr.precio_paquete;
                  return 'redraw';
                }
              } catch {}
              return false;
            },
            onCantidadChange: async (l) => {
              const minQ = Math.max(1, Number(l._min_compra || 1));
              const mult = Math.max(1, Number(l._multiplo_compra || 1));
              let adjusted = false;
              if (minQ > 1 || mult > 1) {
                const normQty = normalizeQtyToPurchaseRule(l.cantidad, minQ, mult);
                if (normQty !== Number(l.cantidad)) {
                  l.cantidad = normQty;
                  adjusted = true;
                  toast(mult > 1
                    ? `Cantidad ajustada a múltiplo de ${mult} (mínimo ${minQ})`
                    : `Cantidad ajustada al mínimo del proveedor (${minQ})`);
                }
              }
              if (proveedorId && l.producto_id) {
                try {
                  const p = prodMap.get(String(l.producto_id));
                  const baseC = Number(p?.costo || p?.precio || l.precio_unitario || 0);
                  const pr = await api(`/api/producto-proveedores/resolver?contacto_id=${proveedorId}&producto_id=${l.producto_id}&cantidad=${l.cantidad || 1}&precio_base=${baseC}${l.presentacion_id ? `&presentacion_id=${l.presentacion_id}` : ''}`);
                  if (pr && pr.origen !== 'costo_catalogo' && typeof pr.precio_unitario === 'number') {
                    l.precio_unitario = pr.precio_unitario;
                    adjusted = true;
                  }
                  if (pr && (pr.tarifa_id || pr.presentacion)) {
                    l._presentaciones = pr.presentaciones || [];
                    if (Number(pr.cantidad_normalizada) > 0 && Number(pr.cantidad_normalizada) !== Number(l.cantidad)) {
                      l.cantidad = pr.cantidad_normalizada;
                      adjusted = true;
                    }
                    l.presentacion_id = pr.presentacion_id;
                    l.presentacion_denominacion = pr.presentacion_denominacion;
                    l.cantidad_paquete = pr.cantidad_paquete;
                    l.cantidad_paquetes = pr.cantidad_paquetes;
                    l.precio_paquete = pr.precio_paquete;
                  }
                } catch {}
              }
              return adjusted ? 'redraw' : false;
            },
            onPickProducto: async (l, p) => {
              l.producto_id = String(p.id);
              l.descripcion = p.nombre;
              l.udm = p.udm || 'unidades';
              let resolvedCosto = Number(p.costo || p.precio || 0);
              try {
                if (proveedorId) {
                  let pr = await api(`/api/producto-proveedores/resolver?contacto_id=${proveedorId}&producto_id=${p.id}&cantidad=${l.cantidad || 1}&precio_base=${resolvedCosto}${l.presentacion_id ? `&presentacion_id=${l.presentacion_id}` : ''}`);
                  const minQ = Math.max(1, Number(pr?.cantidad_minima || 1));
                  const mult = Math.max(1, Number(pr?.multiplo_compra || 1));
                  l._min_compra = minQ;
                  l._multiplo_compra = mult;
                  l._presentaciones = pr?.presentaciones || [];
                  if (pr?.tarifa_id || pr?.presentacion) {
                    l.presentacion_id = pr.presentacion_id;
                    l.presentacion_denominacion = pr.presentacion_denominacion;
                    l.cantidad_paquete = pr.cantidad_paquete;
                    l.cantidad_paquetes = pr.cantidad_paquetes;
                    l.precio_paquete = pr.precio_paquete;
                  }
                  const targetQty = (pr?.tarifa_id && Number(pr.cantidad_normalizada) > 0)
                    ? Number(pr.cantidad_normalizada)
                    : normalizeQtyToPurchaseRule(l.cantidad || 1, minQ, mult);
                  if (targetQty > Number(l.cantidad || 1)) {
                    l.cantidad = targetQty;
                    pr = await api(`/api/producto-proveedores/resolver?contacto_id=${proveedorId}&producto_id=${p.id}&cantidad=${l.cantidad}&precio_base=${resolvedCosto}${l.presentacion_id ? `&presentacion_id=${l.presentacion_id}` : ''}`);
                    l._presentaciones = pr?.presentaciones || l._presentaciones;
                  }
                  if (pr && pr.origen !== 'costo_catalogo' && typeof pr.precio_unitario === 'number') resolvedCosto = pr.precio_unitario;
                  else if (pr?.precio_minimo_regla !== null && pr?.precio_minimo_regla !== undefined) resolvedCosto = Number(pr.precio_minimo_regla);
                }
              } catch {}
              l.precio_unitario = resolvedCosto;
              l.descuento_pct = Number(l.descuento_pct || 0);
              l.alicuota_iva = Number(p.alicuota_iva_compra ?? p.alicuota_iva ?? defaultIva);
              const prodImpIds = parseImpuestosIds(p.impuestos_compra_ids ?? p.impuestos_compra_json);
              if (prodImpIds.length > 0) l.impuestos_ids = prodImpIds.map(String);
              else if (defaultIvaImp) l.impuestos_ids = [String(defaultIvaImp.id)];
              l.subtotal = Number(calcLineNet(l).toFixed(2));
              if (Array.isArray(p.impuestos_compra_ids) && p.impuestos_compra_ids.length) {
                const t = calcDocumentTotals(lineas, impuestos, caracter, tipoComprobante);
                let addedTax = false;
                for (const taxId of p.impuestos_compra_ids) {
                  const cfg = impuestosConfig.find(x => Number(x.id) === Number(taxId) && x.tipo !== TIPOS_IMPUESTO.IVA);
                  if (cfg && !impuestos.some(x => Number(x.impuesto_id) === Number(cfg.id))) {
                    const base = cfg.base_calculo === 'total' ? Number((t.neto + t.ivaTotal).toFixed(2)) : cfg.base_calculo === 'fijo' ? 0 : t.neto;
                    const alic = Number(cfg.alicuota_defecto || 0);
                    const monto = cfg.base_calculo === 'fijo' ? alic : Number((base * alic / 100).toFixed(2));
                    impuestos.push({ impuesto_id: cfg.id, nombre: cfg.nombre, tipo: cfg.tipo, base_calculo: cfg.base_calculo, base, alicuota: alic, monto });
                    addedTax = true;
                  }
                }
                if (addedTax) { syncHeaderMeta(); draw(); }
              }
            },
          });

        if (editable) {
          root.querySelector('#btn-cmp-constatar')?.addEventListener('click', async (ev) => {
            syncHeaderMeta();
            const t = calcDocumentTotals(lineas, impuestos, caracter, tipoComprobante);
            await withButtonLock(ev.currentTarget, 'Constatando...', async () => {
              try {
                const r = await api('/api/compras/constatar', {
                  method: 'POST',
                  body: JSON.stringify({
                    contacto_id: proveedorId ? Number(proveedorId) : null,
                    tipo_comprobante: tipoComprobante,
                    numero,
                    fecha,
                    total: t.total,
                    cae,
                  }),
                });
                toast(`Comprobante constatado en AFIP (${r.entorno})${r.obs_texto ? ': ' + r.obs_texto : ''}`);
              } catch (err) { toast(err.message, true); }
            });
          });

          if (caracter === 'interno') {
            bindPuntoVentaSeq(root.querySelector('#cmp-pv'), root.querySelector('#cmp-num'), 'compra', api);
          }
          bindNumeroPadding(root.querySelector('#cmp-num'), () => ({
            padding: nextCompraSeq?.padding || 8,
            prefijo: nextCompraSeq?.prefijo || '',
            sufijo: nextCompraSeq?.sufijo || '',
            pvDefault: Number(root.querySelector('#cmp-pv')?.value || nextCompraSeq?.punto_venta || 1),
          }));

          root.querySelector('#cmp-clase')?.addEventListener('change', (e) => {
            syncHeaderMeta();
            claseDocumento = e.target.value;
            if (caracter === 'fiscal') {
              tipoComprobante = claseDocumento === 'nota_credito' ? 'NC-A' : claseDocumento === 'nota_debito' ? 'ND-A' : 'FA-A';
            }
            draw();
          });
          root.querySelector('#cmp-origen-doc')?.addEventListener('change', (e) => { comprobanteOrigenId = e.target.value; });

          root.querySelector('#form-compra')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            if (!Number(fd.get('proveedor_id'))) {
              toast('Seleccioná o creá un proveedor', true);
              return;
            }
            await withButtonLock(root.querySelector('.ve-detail-actions .btn-primary'), 'Guardando...', async () => {
              try {
                const payload = {
                  proveedor_id: Number(fd.get('proveedor_id')),
                  ubicacion_id: fd.get('ubicacion_id') ? Number(fd.get('ubicacion_id')) : null,
                  clase_documento: claseDocumento,
                  comprobante_origen_id: comprobanteOrigenId ? Number(comprobanteOrigenId) : null,
                  caracter,
                  tipo_comprobante: tipoComprobante,
                  punto_venta: fd.get('punto_venta') ? Number(fd.get('punto_venta')) : null,
                  numero: fd.get('numero'),
                  fecha: fd.get('fecha'),
                  termino_pago_id: fd.get('termino_pago_id') ? Number(fd.get('termino_pago_id')) : null,
                  fecha_vencimiento: fd.get('fecha_vencimiento') || '',
                  metodo_pago_id: fd.get('metodo_pago_id') ? Number(fd.get('metodo_pago_id')) : null,
                  cae: fd.get('cae') || '',
                  numero_remito_proveedor: fd.get('numero_remito_proveedor') || '',
                  lineas,
                  impuestos,
                };
                if (isEdit) {
                  await api(`/api/compras/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
                  toast('Borrador de compra actualizado');
                  await renderCompraFormView({ id });
                } else {
                  const res = await api('/api/compras', { method: 'POST', body: JSON.stringify({ ...payload, estado: fd.get('estado') || ESTADOS_COMPRA.BORRADOR }) });
                  toast('Compra registrada');
                  navigate(res?.id ? `/compras/${res.id}` : '/compras');
                }
              } catch (err) { toast(err.message, true); }
            });
          });
        }
      },
    });
  };

  draw();
}
