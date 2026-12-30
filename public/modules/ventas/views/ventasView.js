import { api, toast } from '../../../lib/api.js';
import { CARACTERES_DOCUMENTO, CLASES_DOCUMENTO, TIPOS_IMPUESTO, ESTADOS_OP_STOCK, TIPOS_OPERACION_STOCK } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, renderPuntoVentaOptions, bindPuntoVentaSeq, bindNumeroPadding, bindCuentaMetodoSync, exportRowsToCSV, isDocHidden, renderDocEstadoBadges, buildArchivarBulkActions, renderActionBtn, columnaModificacion } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { descargarExportacion } from '../../../lib/exportJobs.js';
import { compartirEnlacePortal } from '../../../lib/portalLink.js';
import { quickCreateCliente } from '../../contactos/components/quickCreateContacto.js';
import { calcDocumentTotals, parseImpuestosIds, calcLineNet } from '../../comercial/taxHelper.js';
import { renderKpiStrip, renderFilterBar, renderDataTable, mountViewSchema, showConfirmModal, showFormModal, showPromptModal, mountPageView } from '../../../lib/engine/index.js';
import { COMPROBANTES_AR, resolveComprobanteMeta, resolveLetraFiscalClient } from '../../../lib/comprobantesAr.js';
import { ESTADOS_VENTA } from '../../../lib/stateMachine.js';

const DRAFT_VENTA_STATES = [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO];
import {


  withButtonLock,
  buildComprobanteCatalogMeta,
  syncComprobanteTotals,
  mountComprobanteContactoCombo,
  mountComprobanteLinesSheet,
  mountGlobalImpuestosSection,
  calcDueFromTerm,
  bindTerminoPagoVencimiento,
  renderComprobanteTrazabilidadCard,
  mountComprobantePagosCobrosSection,
  mountComprobanteArcaTab,
} from '../../comercial/comprobanteFormHelper.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


// Facturación diferida de una venta interna: elegible y modal de fecha
// compartidos entre la ficha, el botón por fila y la acción masiva.
const esVentaFacturable = (v) => Boolean(v)
  && v.caracter === CARACTERES_DOCUMENTO.INTERNO
  && (!v.clase_documento || v.clase_documento === CLASES_DOCUMENTO.FACTURA)
  && [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(v.estado)
  && !v.facturado_por_id;

async function pedirFechaFacturacion(titulo, ventas = []) {
  const hoy = new Date().toISOString().slice(0, 10);
  const diasEntre = (desde, hasta) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000);
  return showFormModal({
    title: titulo,
    submitText: 'Facturar',
    initialState: { modo_fecha: 'hoy', fecha: hoy },
    fields: [
      {
        name: 'modo_fecha',
        label: 'Fecha de emisión de la factura',
        help: 'La fecha elegida es la que se emite ante ARCA. Con “fecha original”, cada factura sale con la fecha de su venta interna.',
        type: 'select',
        required: true,
        options: [
          { value: 'hoy', label: `Fecha de hoy (${hoy})` },
          { value: 'original', label: 'Fecha original de cada comprobante' },
          { value: 'elegida', label: 'Otra fecha para todas' },
        ],
      },
      { name: 'fecha', label: 'Fecha a utilizar', type: 'date' },
    ],
    onSubmit: (data) => {
      if (data.modo_fecha === 'elegida') {
        if (!data.fecha) { toast('Elegí una fecha para facturar.', true); return false; }
        if (data.fecha > hoy) { toast('La fecha de emisión no puede ser futura.', true); return false; }
      }
      // Ventana ARCA: productos 5 días corridos, servicios 10. Se avisa y
      // bloquea acá (y el backend vuelve a bloquear) antes de pedir el CAE.
      if (data.modo_fecha === 'original' || data.modo_fecha === 'elegida') {
        const fuera = (Array.isArray(ventas) ? ventas : []).filter((v) => {
          const f = data.modo_fecha === 'original' ? String(v.fecha || '').slice(0, 10) : data.fecha;
          const max = Number(v.afip_concepto) > 1 ? 10 : 5;
          return f && diasEntre(f, hoy) > max;
        });
        if (fuera.length) {
          toast(`ARCA no acepta retroactividad mayor a 5 días (productos) / 10 (servicios): ${fuera.length} comprobante(s) queda(n) fuera de ventana (ej. ${fuera[0].numero || `#${fuera[0].id}`}). Usá la fecha de hoy o una fecha dentro de la ventana.`, true);
          return false;
        }
      }
      return { modo_fecha: data.modo_fecha || 'hoy', fecha: data.modo_fecha === 'elegida' ? data.fecha : null };
    },
  });
}

async function facturarVentaConFecha(v, modoFecha) {
  const endpoint = Number(v.pendiente_factura) === 1
    ? `/api/ventas/${v.id}/facturar-ticket`
    : `/api/ventas/${v.id}/facturar`;
  return api(endpoint, { method: 'POST', body: JSON.stringify(modoFecha || {}) });
}

let vtaShowHidden = false;

export async function renderVentasView() {
  const root = document.getElementById('app-view');
  const urlParamsVta = new URLSearchParams(window.location.search);
  if (urlParamsVta.has('hidden')) vtaShowHidden = urlParamsVta.get('hidden') === '1';
  let filterEstado = urlParamsVta.get('estado') || '';
  let filterClase = urlParamsVta.get('clase') || '';
  let filterDesde = urlParamsVta.get('desde') || '';
  let filterHasta = urlParamsVta.get('hasta') || '';
  let search = urlParamsVta.get('q') || '';
  let pageState = {
    page: Math.max(1, parseInt(urlParamsVta.get('page'), 10) || 1),
    pageSize: Math.max(1, parseInt(urlParamsVta.get('pageSize'), 10) || 25),
    sortBy: urlParamsVta.get('sortBy') || null,
    sortDir: urlParamsVta.get('sortDir') === 'ASC' ? 'ASC' : 'DESC',
  };
  let ventasKpis = null;

  const fetchVentasPage = async () => {
    const params = new URLSearchParams({ page: pageState.page, pageSize: pageState.pageSize });
    if (search.trim()) params.set('search', search.trim());
    if (filterEstado) params.set('estado', filterEstado);
    if (filterClase) params.set('clase', filterClase);
    if (vtaShowHidden) params.set('archivadas', '1');
          if (filterDesde) params.set('desde', filterDesde);
          if (filterHasta) params.set('hasta', filterHasta);
    if (filterDesde) params.set('desde', filterDesde);
    if (filterHasta) params.set('hasta', filterHasta);
    if (pageState.sortBy) { params.set('sortBy', pageState.sortBy); params.set('sortDir', pageState.sortDir); }
    const res = await api(`/api/ventas?${params}`).catch(loadFailed(null));
    const items = Array.isArray(res) ? res : (res?.items || []);
    ventasKpis = (!Array.isArray(res) && res?.kpis) || null;
    return { items, total: Array.isArray(res) ? items.length : (res?.total || 0) };
  };

  const drawTable = (items, total) => {
    renderDataTable(root.querySelector('#vta-table-wrap'), {
      rows: items,
      serverSide: true,
      totalRows: total,
      page: pageState.page,
      pageSize: pageState.pageSize,
      onPageChange: async ({ page, pageSize, sortBy, sortDir }) => {
        pageState = { page: page || 1, pageSize: pageSize || 25, sortBy: sortBy || null, sortDir: sortDir || 'DESC' };
        const res = await fetchVentasPage();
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
          if (vtaShowHidden) params.set('archivadas', '1');
          if (filterDesde) params.set('desde', filterDesde);
          if (filterHasta) params.set('hasta', filterHasta);
    if (filterDesde) params.set('desde', filterDesde);
    if (filterHasta) params.set('hasta', filterHasta);
          if (pageState.sortBy) { params.set('sortBy', pageState.sortBy); params.set('sortDir', pageState.sortDir); }
          const res = await api(`/api/ventas?${params}`);
          const items = res?.items || [];
          out.push(...items);
          if (!items.length || out.length >= (res?.total || 0)) break;
          p++;
        }
        return out;
      },
      emptyText: 'No hay ventas registradas para ese filtro.',
      exportFilename: `ventas_${new Date().toISOString().slice(0, 10)}.csv`,
      bulkActions: [
        {
          id: 'emitir-afip',
          label: 'Emitir en AFIP',
          variant: 'primary',
          confirm: (sel) => {
            const n = sel.filter(v => v.caracter === CARACTERES_DOCUMENTO.FISCAL && !v.cae).length;
            return n ? `¿Solicitar CAE en AFIP para ${n} comprobante(s) seleccionado(s)?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(v => v.caracter === CARACTERES_DOCUMENTO.FISCAL && !v.cae);
            if (!targets.length) { toast('No hay ventas fiscales sin CAE en la selección', true); return; }
            let ok = 0; let errs = 0;
            for (const v of targets) {
              try { await api(`/api/ventas/${v.id}/cae`, { method: 'POST' }); ok++; }
              catch { errs++; }
            }
            toast(`${ok} emitida(s) en AFIP${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderVentasView();
          },
        },
        {
          id: 'facturar',
          label: 'Facturar seleccionadas',
          variant: 'primary',
          confirm: (sel) => {
            const n = sel.filter(esVentaFacturable).length;
            return n ? `¿Emitir las facturas fiscales de ${n} venta(s) interna(s) seleccionada(s)? Cada una pide su CAE en ARCA.` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(esVentaFacturable);
            if (!targets.length) { toast('No hay ventas internas facturables en la selección', true); return; }
            const modoFecha = await pedirFechaFacturacion(`Facturar ${targets.length} venta(s) interna(s)`, targets);
            if (!modoFecha) return;
            let ok = 0;
            const errores = [];
            for (const v of targets) {
              try {
                await facturarVentaConFecha(v, modoFecha);
                ok++;
              } catch (err) {
                errores.push(`${v.numero || `#${v.id}`}: ${err.message || err}`);
              }
            }
            toast(`${ok} factura(s) emitida(s)${errores.length ? `, ${errores.length} con error (${errores[0]})` : ''}`, errores.length > 0);
            await renderVentasView();
          },
        },
        {
          id: 'anular',
          label: 'Anular seleccionadas',
          confirm: (sel) => {
            const n = sel.filter(v => v.estado !== ESTADOS_VENTA.ANULADA && !v.cae).length;
            return n ? `¿Anular ${n} venta(s) sin CAE seleccionada(s)?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(v => v.estado !== ESTADOS_VENTA.ANULADA && !v.cae);
            if (!targets.length) { toast('No hay ventas anulables sin CAE en la selección', true); return; }
            let ok = 0; let errs = 0;
            for (const v of targets) {
              try { await api(`/api/ventas/${v.id}`, { method: 'PUT', body: JSON.stringify({ estado: ESTADOS_VENTA.ANULADA }) }); ok++; }
              catch { errs++; }
            }
            toast(`${ok} anulada(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderVentasView();
          },
        },
        {
          id: 'descargar-zip',
          label: 'Descargar ZIP',
          onClick: async (sel) => {
            try {
              await descargarExportacion('zip_ventas', { ids: sel.map(v => v.id) });
              toast('ZIP listo');
            } catch (err) { toast(err.message, true); }
          },
        },
        ...buildArchivarBulkActions({
          api,
          toast,
          endpointPrefix: '/api/ventas',
          showHidden: vtaShowHidden,
          onDone: () => renderVentasView(),
        }),
        {
          id: 'eliminar',
          label: 'Eliminar Borradores',
          variant: 'danger',
          confirm: (sel) => {
            const n = sel.filter(v => DRAFT_VENTA_STATES.includes(v.estado)).length;
            return n ? `¿Eliminar ${n} borrador(es) / presupuesto(s)?` : null;
          },
          onClick: async (sel) => {
            const targets = sel.filter(v => DRAFT_VENTA_STATES.includes(v.estado));
            if (!targets.length) { toast('Solo se pueden eliminar ventas en Borrador o Presupuesto', true); return; }
            let ok = 0; let errs = 0;
            for (const v of targets) {
              try { await api(`/api/ventas/${v.id}`, { method: 'DELETE' }); ok++; }
              catch { errs++; }
            }
            toast(`${ok} eliminada(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
            await renderVentasView();
          },
        },
      ],
      columns: [
        { label: 'Fecha', sortKey: 'fecha', render: v => esc(v.fecha) },
        {
          label: 'Número',
          sortKey: 'numero',
          render: v => `<a href="/ventas/${v.id}" data-link class="link-primary">${esc(v.numero || '#' + v.id)}</a>${v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? ' <span class="badge badge-parcial">NC</span>' : v.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? ' <span class="badge badge-muted">ND</span>' : ''}`,
        },
        { label: 'Estado', sortKey: 'estado', render: v => renderDocEstadoBadges(v) },
        {
          label: 'AFIP',
          render: v => v.caracter === CARACTERES_DOCUMENTO.INTERNO
            ? '<span class="badge badge-muted">Interno</span>'
            : (v.cae ? `<span class="badge badge-ok" title="CAE ${esc(v.cae)}">CAE</span>` : '<span class="badge badge-warn">Sin CAE</span>'),
        },
        { label: 'Cliente', sortKey: 'cliente_nombre', render: v => `<a href="/contactos/${v.cliente_id || v.contacto_id}" data-link class="link-primary">${esc(v.cliente_nombre)}</a>` },
        { label: 'Vendedor', render: v => esc(v.vendedor_nombre || v.comisionista_nombre || '-') },
        { label: 'Total', sortKey: 'total', align: 'right', render: v => `<strong>${fmtMoney(v.total, 'ventas')}</strong>` },
        { label: 'Cobrado', align: 'right', render: v => fmtMoney(Number(v.cobrado || 0)) },
        {
          label: 'Saldo',
          help: 'Total de la venta menos lo cobrado: lo que falta cobrar.',
          align: 'right',
          render: v => {
            const saldo = Math.max(0, Number(v.total || 0) - Number(v.cobrado || 0));
            return `<strong class="${saldo > 0 ? 'text-accent' : 'text-success'}">${fmtMoney(saldo, 'ventas')}</strong>`;
          },
        },
        columnaModificacion(),
        {
          label: 'Acciones',
          render: v => `
            <div class="actions">
              ${esVentaFacturable(v) ? renderActionBtn({ icon: 'fileText', title: 'Facturar (emitir factura fiscal)', attrs: { 'data-facturar-vta': v.id } }) : ''}
              ${v.estado !== ESTADOS_VENTA.ANULADA && !v.cae && [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(v.estado) ? renderActionBtn({ icon: 'cancel', title: 'Anular venta', attrs: { 'data-anul-vta': v.id } }) : ''}
              ${renderActionBtn({ icon: 'pdf', title: DRAFT_VENTA_STATES.includes(v.estado) ? 'Imprimir presupuesto PDF' : 'Imprimir comprobante PDF', attrs: { 'data-print-pdf-vta': v.id } })}
              ${renderActionBtn({ icon: 'print', title: 'Imprimir remito', attrs: { 'data-print-vta': v.id } })}
              ${renderActionBtn({ icon: 'view', title: 'Abrir venta', href: `/ventas/${v.id}` })}
              ${DRAFT_VENTA_STATES.includes(v.estado) ? renderActionBtn({ icon: 'delete', title: 'Eliminar venta', variant: 'danger', attrs: { 'data-del-vta': v.id } }) : ''}
            </div>
          `,
        },
      ],
    });

    root.querySelectorAll('[data-print-pdf-vta]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await openPdfFromGetEndpoint(`/api/print/venta/${btn.dataset.printPdfVta}/pdf`);
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
    root.querySelectorAll('[data-print-vta]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          const data = await api(`/api/ventas/${btn.dataset.printVta}`);
          const vta = data.venta || {};
          const resOps = await api(`/api/operaciones-stock?referencia_tipo=venta&referencia_id=${btn.dataset.printVta}`).catch(() => null);
          const itemsOps = (Array.isArray(resOps) ? resOps : (resOps?.items || []))
            .filter(o => String(o.referencia_tipo || '') === 'venta' && Number(o.referencia_id) === Number(btn.dataset.printVta));
          const opEntrega = itemsOps.find(o => o.tipo === TIPOS_OPERACION_STOCK.ENTREGA && o.estado === ESTADOS_OP_STOCK.CONFIRMADO) || itemsOps.find(o => o.tipo === TIPOS_OPERACION_STOCK.ENTREGA) || itemsOps[0];
          if (!opEntrega?.id) {
            toast('La venta no tiene una operación de entrega registrada.', true);
          } else {
            await openPdfFromGetEndpoint(`/api/print/remito/${opEntrega.id}/pdf`);
          }
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
    root.querySelectorAll('[data-facturar-vta]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const v = items.find(x => String(x.id) === String(btn.dataset.facturarVta));
        if (!v || !esVentaFacturable(v)) return;
        const modoFecha = await pedirFechaFacturacion('Facturar venta interna', [v]);
        if (!modoFecha) return;
        try {
          const res = await facturarVentaConFecha(v, modoFecha);
          toast(`Factura fiscal emitida${res?.cae ? ` (CAE ${res.cae})` : ''}`);
          await renderVentasView();
        } catch (err) { toast(err.message, true); }
      });
    });
    root.querySelectorAll('[data-anul-vta]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Anular esta venta? Se revertirán el asiento contable y las operaciones de stock asociadas.'))) return;
        try {
          await api(`/api/ventas/${btn.dataset.anulVta}`, {
            method: 'PUT',
            body: JSON.stringify({ estado: ESTADOS_VENTA.ANULADA }),
          });
          toast('Venta anulada');
          await renderVentasView();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    root.querySelectorAll('[data-del-vta]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Eliminar esta venta?'))) return;
        try {
          await api(`/api/ventas/${btn.dataset.delVta}`, { method: 'DELETE' });
          toast('Venta eliminada');
          await renderVentasView();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  };

  const draw = async () => {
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
      setP('hidden', vtaShowHidden ? '1' : '');
      window.history.replaceState({}, '', u);
    }
    const pageRes = await fetchVentasPage();
    mountPageView(root, {
      title: 'Ventas',
      subtitle: 'Registro de ventas y cobros.',
      actions: [
        { label: vtaShowHidden ? 'Ocultar anuladas / archivadas' : 'Mostrar anuladas / archivadas', id: 'btn-vta-toggle-hidden', className: vtaShowHidden ? 'btn btn-primary' : 'btn' },
        { label: 'Envíos, Cupones y Recargos', href: '/ventas/reglas' },
        {
          label: 'Exporte contable',
          onClick: async () => {
            try {
              await descargarExportacion('comprobantes_ventas', {
                estado: filterEstado || undefined,
                clase: filterClase || undefined,
                search: search || undefined,
              });
              toast('Exporte contable listo');
            } catch (err) { toast(err.message, true); }
          },
        },
        { label: '+ Nueva Venta', href: '/ventas/nueva', primary: true },
      ],
      bodyHtml: `
      <div id="vta-kpis"></div>
      <div id="vta-monotributo" class="mb-3"></div>

      <div class="card">
        <div id="vta-filters"></div>
        <div id="vta-table-wrap"></div>
      </div>
    `,
    });
    root.querySelector('#btn-vta-toggle-hidden').addEventListener('click', () => {
      vtaShowHidden = !vtaShowHidden;
      pageState.page = 1;
      draw();
    });
    const renderVtaKpis = () => {
      const k = ventasKpis || {};
      renderKpiStrip(root.querySelector('#vta-kpis'), [
        { label: 'Ventas Confirmadas', value: fmtMoney(k.confirmadas_total || 0, 'ventas') },
        { label: 'Presupuestos', value: String(k.presupuestos || 0), tone: (k.presupuestos || 0) > 0 ? 'warn' : 'default' },
        { label: 'Cobrado', value: fmtMoney(k.cobrado || 0, 'ventas'), tone: 'success' },
        { label: 'Por Cobrar', value: fmtMoney(k.por_cobrar || 0, 'ventas'), tone: (k.por_cobrar || 0) > 0 ? 'accent' : 'default' },
      ]);
    };
    renderVtaKpis();
    {
      const host = root.querySelector('#vta-monotributo');
      if (host) {
        api('/api/ventas/monotributo-control').catch(loadFailed(null)).then(mono => {
          if (!mono?.es_monotributista) { host.innerHTML = ''; return; }
          const pct = mono.porcentaje;
          const tonePct = mono.estado === 'excedido' ? 'danger' : (mono.estado === 'critico' || mono.estado === 'atencion') ? 'warn' : mono.estado === 'ok' ? 'ok' : 'default';
          const estadoLabel = { ok: 'En verde', atencion: 'Cerca del límite', critico: 'Muy cerca del límite', excedido: 'Excedido', sin_limite: 'Sin límite' }[mono.estado] || mono.estado;
          renderKpiStrip(host, [
            { label: `Monotributo ${mono.anio} — Facturación fiscal`, value: fmtMoney(mono.acumulado || 0, 'ventas'), sub: `${mono.cantidad_comprobantes || 0} comprobantes fiscales confirmados` },
            { label: '% del límite anual', value: pct === null ? 'Sin límite' : `${pct}%`, tone: tonePct, sub: mono.categoria ? `Categoría ${mono.categoria}` : 'Cargá categoría y límite en Configuración' },
            { label: 'Restante anual', value: mono.restante === null ? '—' : fmtMoney(mono.restante, 'ventas'), tone: tonePct, sub: mono.limite_anual ? `Límite: ${fmtMoney(mono.limite_anual, 'ventas')}` : 'Sin límite cargado' },
            { label: 'Estado', value: estadoLabel, tone: tonePct, sub: 'Solo facturas fiscales del sistema' },
          ]);
        });
      }
    }
    renderFilterBar(root.querySelector('#vta-filters'), {
      searchValue: search,
      searchPlaceholder: 'Buscar número, cliente u observación...',
      dateRange: { from: filterDesde, to: filterHasta },
      filters: [
        {
          name: 'estado',
          value: filterEstado,
          options: [
            { value: '', label: 'Todos los estados' },
            ...[ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA, ESTADOS_VENTA.ANULADA].map(st => ({ value: st, label: st })),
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
        const res = await fetchVentasPage();
        renderVtaKpis();
        drawTable(res.items, res.total);
      },
    });
    drawTable(pageRes.items, pageRes.total);
  };
  await draw();
}

export async function renderVentaFormView({ id } = {}) {
  const root = document.getElementById('app-view');
  const isEdit = Boolean(id);
  const params = new URLSearchParams(window.location.search);
  const pedidoIdParam = !isEdit ? (params.get('requerimiento_id') || params.get('pedido_id')) : null;

  const [clientes, productos, empresa, puntosVenta, nextSeq, existing, impuestosConfig, ubicaciones, diarios, enviosConfig, recargosConfig, cuentas, nextCobroSeq, terminosPago, usuariosVendedores, metodosPago, listasPrecios, operacionesStock, unidades, pedidoSource, tiposComprobanteDb, estadoMeli] = await Promise.all([
    api('/api/contactos?es_cliente=1'),
    api('/api/productos?se_vende=1'),
    api('/api/empresa'),
    api('/api/puntos-venta'),
    !isEdit ? api('/api/secuencias/siguiente?code=FA-A') : Promise.resolve(null),
    isEdit ? api(`/api/ventas/${id}`) : Promise.resolve(null),
    api('/api/impuestos?aplica_a=ventas&solo_activos=1').catch(loadFailed([])),
    api('/api/ubicaciones').catch(loadFailed([])),
    api('/api/tesoreria/diarios').catch(loadFailed([])),
    api('/api/ventas/envios').catch(loadFailed([])),
    api('/api/ventas/recargos').catch(loadFailed([])),
    isEdit ? api('/api/tesoreria/cuentas').catch(loadFailed([])) : Promise.resolve([]),
    isEdit ? api('/api/secuencias/siguiente?tipo=cobro').catch(() => null) : Promise.resolve(null),
    api('/api/terminos-pago?solo_activos=1').catch(loadFailed([])),
    api('/api/usuarios').catch(loadFailed([])),
    api('/api/metodos-pago?solo_activos=1').catch(loadFailed([])),
    api('/api/listas-precios?solo_activos=1').catch(loadFailed([])),
    isEdit ? api('/api/operaciones-stock').catch(loadFailed([])) : Promise.resolve([]),
    api('/api/unidades').catch(loadFailed([])),
    pedidoIdParam ? api(`/api/requerimientos/${pedidoIdParam}`).catch(() => null) : Promise.resolve(null),
    api('/api/config/tipos-comprobante?activo=1&ambito=ventas').catch(loadFailed([])),
    isEdit ? api(`/api/meli/factura-fiscal/estado?venta_id=${id}`).catch(() => null) : Promise.resolve(null),
  ]);
  const opsVenta = (operacionesStock || []).filter(o => o.referencia_tipo === 'venta' && Number(o.referencia_id) === Number(id));
  const prevEstado = existing?.venta?.estado || ESTADOS_VENTA.CONFIRMADA;
  const cobroBundle = existing;
  const clientesProveedoresOpts = (clientes || []).filter(c => Number(c.es_proveedor) === 1);
  const enviosActivos = (enviosConfig || []).filter(e => e.activo !== 0);
  const recargosActivos = (recargosConfig || []).filter(r => r.activo !== 0);
  const ubicacionesActivas = (ubicaciones || []).filter(u => (u.activa !== 0 && u.activo !== 0) && ['interna', 'dedicada', '', null, undefined].includes(u.tipo));
  const diariosVentas = (diarios || []).filter(d => d.tipo === 'ventas' && d.activo !== 0);
  const defaultDiarioFor = (caracter) => {
    const wantFiscal = caracter === 'fiscal';
    return diariosVentas.find(d => (Number(d.es_fiscal) === 1 || d.caracter === CARACTERES_DOCUMENTO.FISCAL) === wantFiscal)
      || diariosVentas[0]
      || null;
  };

  const defaultIva = Number(empresa?.alicuota_iva_ventas_defecto ?? empresa?.alicuota_iva_defecto ?? 21);
  const v = existing?.venta ? {
    ...existing.venta,
    cliente_id: String(existing.venta.contacto_id || existing.venta.cliente_id || ''),
  } : {
    numero: nextSeq?.numero || 'FA 0001-00000001',
    clase_documento: CLASES_DOCUMENTO.FACTURA,
    fecha: new Date().toISOString().slice(0, 10),
    fecha_vencimiento: '',
    fecha_entrega_est: pedidoSource?.pedido?.fecha_est || '',
    cliente_id: params.get('cliente_id') || (pedidoSource?.pedido?.contacto_id ? String(pedidoSource.pedido.contacto_id) : '') || (clientes[0]?.id ?? ''),
    estado: ESTADOS_VENTA.BORRADOR,
    caracter: CARACTERES_DOCUMENTO.FISCAL,
    tipo_comprobante: 'FA-A',
    punto_venta: nextSeq?.punto_venta || null,
    cae: '',
    cae_vto: '',
    alicuota_iva: defaultIva,
    observaciones: pedidoSource?.pedido ? `Requerimiento #${pedidoSource.pedido.pedido}` : '',
  };
  const initCliente = clientes.find(c => String(c.id) === String(v.cliente_id));
  if (!isEdit && initCliente) {
    if (!v.termino_pago_id && initCliente.termino_pago_id) v.termino_pago_id = initCliente.termino_pago_id;
    if (!v.metodo_pago_id && initCliente.metodo_pago_id) v.metodo_pago_id = initCliente.metodo_pago_id;
    if (!v.lista_precio_id && initCliente.lista_precio_id) v.lista_precio_id = initCliente.lista_precio_id;
    if (!v.vendedor_usuario_id && initCliente.vendedor_usuario_id) v.vendedor_usuario_id = initCliente.vendedor_usuario_id;
    if (!v.comisionista_contacto_id && initCliente.comisionista_contacto_id) v.comisionista_contacto_id = initCliente.comisionista_contacto_id;
    if (!v.fecha_vencimiento && v.termino_pago_id) v.fecha_vencimiento = calcDueFromTerm(v.fecha, v.termino_pago_id, terminosPago);
  }
  const initLetra = (!isEdit && v.caracter === CARACTERES_DOCUMENTO.FISCAL && initCliente)
    ? (resolveLetraFiscalClient(empresa?.condicion_iva, initCliente.condicion_iva) || 'B')
    : null;
  const initTipo = (!isEdit && initLetra) ? `FA-${initLetra}` : (v.tipo_comprobante || (v.caracter === CARACTERES_DOCUMENTO.INTERNO ? 'FX' : 'FA-A'));
  const initMeta = resolveComprobanteMeta(initTipo, v.clase_documento);
  v.tipo_comprobante = initMeta.code;
  v.clase_documento = initMeta.clase;
  v.caracter = initMeta.caracter;
  if (!isEdit && v.tipo_comprobante !== 'FA-A') {
    try {
      const pvInit = v.punto_venta || nextSeq?.punto_venta || '';
      const seqInit = await api(`/api/secuencias/siguiente?code=${encodeURIComponent(v.tipo_comprobante)}${pvInit ? `&punto_venta=${pvInit}` : ''}`);
      if (seqInit?.numero) v.numero = seqInit.numero;
    } catch { /* fallback nextSeq */ }
  }
  if (!v.diario_id) {
    v.diario_id = defaultDiarioFor(v.caracter)?.id || null;
  }

  let lineas = (existing?.lineas || []).map(l => ({
    producto_id: l.producto_id ? String(l.producto_id) : '',
    tipo_linea: l.tipo_linea || 'producto',
    descripcion: l.descripcion || '',
    cantidad: Number(l.cantidad) || 0,
    udm: l.udm || 'pares',
    precio_unitario: Number(l.precio_unitario) || 0,
    descuento_pct: Number(l.descuento_pct || 0),
    impuestos_ids: parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json),
    alicuota_iva: Number(l.alicuota_iva ?? v.alicuota_iva ?? defaultIva),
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

  const prodMap = new Map(productos.map(p => [String(p.id), p]));
  const { impCatalogMap, impCatalogOptions, otrosImpuestosConfig, defaultIvaImp } = buildComprobanteCatalogMeta(impuestosConfig, defaultIva, { aplicaA: 'ventas' });

  if (!isEdit && Array.isArray(pedidoSource?.lineas) && lineas.length === 0) {
    const srcLineas = pedidoSource.lineas.filter(pl => Number(pl.cantidad) > 0);
    lineas = await Promise.all(srcLineas.map(async (pl) => {
      const p = prodMap.get(String(pl.producto_id));
      const cantidad = Number(pl.cantidad) || 0;
      let precioUnit = Number(p?.precio || 0);
      if (p && (v.lista_precio_id || v.cliente_id)) {
        try {
          const lpQ = v.lista_precio_id ? `&lista_precio_id=${v.lista_precio_id}` : '';
          const cliQ = v.cliente_id ? `&contacto_id=${v.cliente_id}` : '';
          const pr = await api(`/api/listas-precios/resolver?producto_id=${p.id}&cantidad=${cantidad || 1}${lpQ}${cliQ}`);
          if (pr && typeof pr.precio_unitario === 'number') precioUnit = pr.precio_unitario;
        } catch { /* fallback a precio base */ }
      }
      const prodImpIds = p ? parseImpuestosIds(p.impuestos_venta_ids ?? p.impuestos_venta_json) : [];
      const impIds = prodImpIds.length > 0
        ? prodImpIds.map(String)
        : (defaultIvaImp ? [String(defaultIvaImp.id)] : []);
      const alic = Number(p?.alicuota_iva ?? v.alicuota_iva ?? defaultIva);
      const row = {
        producto_id: String(pl.producto_id),
        tipo_linea: 'producto',
        descripcion: p?.nombre || pl.producto_nombre || pl.sku || `Producto #${pl.producto_id}`,
        cantidad,
        udm: p?.udm || 'pares',
        precio_unitario: precioUnit,
        descuento_pct: 0,
        impuestos_ids: impIds,
        alicuota_iva: alic,
        subtotal: 0,
      };
      row.subtotal = Number(calcLineNet(row).toFixed(2));
      return row;
    }));
  }

  let captureForm = null;
  const render = () => {
    document.querySelectorAll('.combo-menu').forEach(m => m.remove());
    const noIvaNow = v.caracter === CARACTERES_DOCUMENTO.INTERNO || /-C$/i.test(String(v.tipo_comprobante || ''));
    const selectedDiario = diariosVentas.find(d => String(d.id) === String(v.diario_id));
    const diarioEsFiscal = selectedDiario
      ? (Number(selectedDiario.es_fiscal) === 1 || selectedDiario.caracter === CARACTERES_DOCUMENTO.FISCAL)
      : (v.caracter === CARACTERES_DOCUMENTO.FISCAL);
    const currentCliente = clientes.find(c => String(c.id) === String(v.cliente_id));
    const letraFiscalPermitida = diarioEsFiscal
      ? resolveLetraFiscalClient(empresa?.condicion_iva, currentCliente?.condicion_iva)
      : null;
    const targetClase = isEdit ? (v.clase_documento || 'factura') : 'factura';
    const catalogBase = (Array.isArray(tiposComprobanteDb) && tiposComprobanteDb.length > 0) ? tiposComprobanteDb : COMPROBANTES_AR;
    const allowedComprobantes = catalogBase.filter(c => {
      if (diarioEsFiscal ? c.caracter !== CARACTERES_DOCUMENTO.FISCAL : c.caracter !== CARACTERES_DOCUMENTO.INTERNO) return false;
      if (c.clase !== targetClase) return false;
      if (!diarioEsFiscal || !letraFiscalPermitida) return true;
      if (isEdit && c.code === v.tipo_comprobante) return true;
      if (letraFiscalPermitida === 'A') return c.letra === 'A' || c.letra === 'M';
      return c.letra === letraFiscalPermitida;
    });
    if (!isEdit && allowedComprobantes.length > 0 && !allowedComprobantes.some(c => c.code === v.tipo_comprobante)) {
      v.tipo_comprobante = allowedComprobantes[0].code;
      v.clase_documento = allowedComprobantes[0].clase;
      v.caracter = allowedComprobantes[0].caracter;
    }
    const pvObj = puntosVenta.find(p => Number(p.numero) === Number(v.punto_venta || nextSeq?.punto_venta));
    const isPvElectronico = Boolean(pvObj?.es_electronica);
    const curStep = v.estado || ESTADOS_VENTA.BORRADOR;
    const vtaSteps = curStep === ESTADOS_VENTA.ANULADA
      ? [{ key: ESTADOS_VENTA.BORRADOR, label: ESTADOS_VENTA.BORRADOR }, { key: ESTADOS_VENTA.ANULADA, label: ESTADOS_VENTA.ANULADA }]
      : (curStep === ESTADOS_VENTA.PRESUPUESTO
          ? [{ key: ESTADOS_VENTA.PRESUPUESTO, label: ESTADOS_VENTA.PRESUPUESTO }, { key: ESTADOS_VENTA.CONFIRMADA, label: ESTADOS_VENTA.CONFIRMADA }, { key: ESTADOS_VENTA.ENTREGADA, label: ESTADOS_VENTA.ENTREGADA }]
          : [{ key: ESTADOS_VENTA.BORRADOR, label: ESTADOS_VENTA.BORRADOR }, { key: ESTADOS_VENTA.CONFIRMADA, label: ESTADOS_VENTA.CONFIRMADA }, { key: ESTADOS_VENTA.ENTREGADA, label: ESTADOS_VENTA.ENTREGADA }]);

    const mainHtml = `
      <form id="form-venta">
        <div class="ve-doc-sheet mb-md">
          <h2 class="ve-doc-sheet-title">${isEdit ? esc(v.numero || `Venta #${id}`) : 'Nueva Venta'}</h2>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Cliente *</span>
              <div class="ve-doc-field-ctrl"><div id="vta-cli-combo"></div></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha *</span>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha" id="vta-fecha" required value="${esc(v.fecha)}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Tipo Comprobante *<span class="field-help-icon" data-help="Factura X = interna, sin validez fiscal. FA/FB/FC = fiscal según la condición IVA del cliente." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="tipo_comprobante" id="vta-tipo" ${isEdit ? 'disabled' : ''}>
                  ${Array.from(new Set(allowedComprobantes.map(c => c.group))).map(grp => `
                    <optgroup label="${esc(grp)}">
                      ${allowedComprobantes.filter(c => c.group === grp).map(c => `<option value="${c.code}" ${v.tipo_comprobante === c.code ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
                    </optgroup>
                  `).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Punto de Venta</span>
              <div class="ve-doc-field-ctrl"><select name="punto_venta" id="vta-pv" ${isEdit ? 'disabled' : ''}>${renderPuntoVentaOptions(puntosVenta, v.punto_venta || nextSeq?.punto_venta)}</select></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Diario Contable<span class="field-help-icon" data-help="Libro donde van los asientos de esta venta. Diario interno = control operativo; diario fiscal = el que emite CAE." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="diario_id" id="vta-diario" ${isEdit ? 'disabled' : ''}>
                  <option value="">-- Automático --</option>
                  ${diariosVentas.map(d => `<option value="${d.id}" ${String(v.diario_id || '') === String(d.id) ? 'selected' : ''}>${esc(d.codigo)} · ${esc(d.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Número<span class="field-help-icon" data-help="Número sugerido. El definitivo se asigna recién al guardar." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl"><input type="text" name="numero" id="vta-num" value="${esc(v.numero || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Término de Pago<span class="field-help-icon" data-help="Plazo para cobrarle al cliente: se usa para calcular el vencimiento." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="termino_pago_id" id="vta-tp">
                  <option value="">-- Manual / Contado --</option>
                  ${(terminosPago || []).map(t => `<option value="${t.id}" ${Number(v.termino_pago_id) === Number(t.id) ? 'selected' : ''}>${esc(t.nombre)} (${t.dias}d)</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Vencimiento</span>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_vencimiento" id="vta-vto" value="${esc(v.fecha_vencimiento || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Método de Pago</span>
              <div class="ve-doc-field-ctrl">
                <select name="metodo_pago_id" id="vta-mp">
                  <option value="">-- Sin definir --</option>
                  ${(metodosPago || []).map(m => `<option value="${m.id}" ${Number(v.metodo_pago_id) === Number(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Lista de Precios<span class="field-help-icon" data-help="Tarifa que se aplica a las líneas. Vacío = precios de cada producto." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="lista_precio_id" id="vta-lp">
                  <option value="">-- Lista por defecto --</option>
                  ${(listasPrecios || []).map(l => `<option value="${l.id}" ${Number(v.lista_precio_id) === Number(l.id) ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Vendedor (usuario)</span>
              <div class="ve-doc-field-ctrl">
                <select name="vendedor_usuario_id" id="vta-vendedor">
                  <option value="">-- Heredar del cliente --</option>
                  ${(usuariosVendedores || []).map(u => `<option value="${u.id}" ${Number(v.vendedor_usuario_id) === Number(u.id) ? 'selected' : ''}>${esc(u.nombre || u.username)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Comisionista externo</span>
              <div class="ve-doc-field-ctrl">
                <select name="comisionista_contacto_id" id="vta-comisionista">
                  <option value="">-- Heredar del cliente --</option>
                  ${(clientesProveedoresOpts || []).map(c => `<option value="${c.id}" ${Number(v.comisionista_contacto_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Entrega Estimada</span>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_entrega_est" value="${esc(v.fecha_entrega_est || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Estado *</span>
              <div class="ve-doc-field-ctrl">
                <input type="text" value="${esc(v.estado || ESTADOS_VENTA.BORRADOR)}" readonly />
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Depósito Origen<span class="field-help-icon" data-help="De dónde sale la mercadería al entregar. Vacío = depósito por defecto." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="ubicacion_id" id="vta-ubicacion">
                  <option value="">-- Por defecto --</option>
                  ${ubicacionesActivas.map(u => `<option value="${u.id}" ${String(v.ubicacion_id || '') === String(u.id) ? 'selected' : ''}>${esc(u.codigo)} · ${esc(u.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Concepto ARCA<span class="field-help-icon" data-help="1 = productos · 2 = servicios · 3 = otros conceptos. En servicios se informan las fechas del servicio (ventana ARCA de 10 días)." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl">
                <select name="afip_concepto" id="vta-afip-concepto">
                  <option value="1" ${Number(v.afip_concepto || 1) === 1 ? 'selected' : ''}>1 · Productos</option>
                  <option value="2" ${Number(v.afip_concepto || 1) === 2 ? 'selected' : ''}>2 · Servicios</option>
                  <option value="3" ${Number(v.afip_concepto || 1) === 3 ? 'selected' : ''}>3 · Otros conceptos</option>
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Servicio desde</span>
              <div class="ve-doc-field-ctrl"><input type="date" name="afip_fch_serv_desde" value="${esc(v.afip_fch_serv_desde || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Servicio hasta</span>
              <div class="ve-doc-field-ctrl"><input type="date" name="afip_fch_serv_hasta" value="${esc(v.afip_fch_serv_hasta || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha de pago (exportación)<span class="field-help-icon" data-help="Obligatoria en comprobantes E de servicios. En bienes va en el detalle WSFEX." tabindex="0" role="note" aria-label="Ayuda">?</span></span>
              <div class="ve-doc-field-ctrl"><input type="date" name="afip_fch_pago" value="${esc(v.afip_fch_pago || '')}" /></div>
            </div>
            ${/-E$/i.test(String(v.tipo_comprobante || '')) ? `
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Tipo exportación</span>
              <div class="ve-doc-field-ctrl">
                <select name="exp_tipo">
                  <option value="1" ${Number(v.exp_tipo || 1) === 1 ? 'selected' : ''}>1 · Bienes</option>
                  <option value="2" ${Number(v.exp_tipo || 1) === 2 ? 'selected' : ''}>2 · Servicios</option>
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Permiso de embarque</span>
              <div class="ve-doc-field-ctrl"><input type="text" name="exp_permiso_embarque" value="${esc(v.exp_permiso_embarque || '')}" placeholder="N.º de despacho" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Destino mercadería (cód. país AFIP)</span>
              <div class="ve-doc-field-ctrl"><input type="text" inputmode="numeric" name="exp_destino_mercaderia" value="${esc(v.exp_destino_mercaderia || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">País destino (CUIT país)</span>
              <div class="ve-doc-field-ctrl"><input type="text" inputmode="numeric" name="exp_pais_destino" value="${esc(v.exp_pais_destino || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Incoterm</span>
              <div class="ve-doc-field-ctrl"><input type="text" name="exp_incoterm" value="${esc(v.exp_incoterm || '')}" placeholder="FOB, CIF, EXW…" /></div>
            </div>
            ` : ''}
            ${v.caracter === CARACTERES_DOCUMENTO.FISCAL ? `
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">CAE</span>
                <div class="ve-doc-field-ctrl"><input type="text" name="cae" value="${esc(v.cae || '')}" ${isPvElectronico && !v.cae ? 'readonly' : ''} placeholder="${isPvElectronico ? 'Autocompletado al validar ARCA' : 'Opcional'}" /></div>
              </div>
              <div class="ve-doc-field">
                <span class="ve-doc-field-label">Vto. CAE</span>
                <div class="ve-doc-field-ctrl"><input type="date" name="cae_vto" value="${esc(v.cae_vto || '')}" ${isPvElectronico && !v.cae ? 'readonly' : ''} /></div>
              </div>
            ` : ''}
            ${(v.external_source || v.woo_id || v.meli_order_id) ? `
            <div class="ve-doc-field ve-doc-field-full">
              <span class="ve-doc-field-label">Origen</span>
              <div class="ve-doc-field-ctrl text-sm">
                ${v.woo_id ? `Pedido WooCommerce #${esc(v.external_id || v.woo_id)} · <a href="/woo" data-link class="link-primary">Ver pedidos</a>` : ''}
                ${v.meli_order_id ? `Orden Mercado Libre #${esc(v.external_id || v.meli_order_id)} · <a href="/mercadolibre" data-link class="link-primary">Ver órdenes</a>` : ''}
                ${(!v.woo_id && !v.meli_order_id && v.external_source) ? `${esc(v.external_source)}${v.external_id ? ` #${esc(v.external_id)}` : ''}` : ''}
              </div>
            </div>` : ''}
            <div class="ve-doc-field ve-doc-field-full">
              <span class="ve-doc-field-label">Observaciones</span>
              <div class="ve-doc-field-ctrl"><input type="text" name="observaciones" placeholder="Opcional" value="${esc(v.observaciones || '')}" /></div>
            </div>
          </div>
        </div>

        <div class="card mb-md">
          <div class="card-header">
            <h2>Detalle de Venta</h2>
            <span class="text-sm-muted">Buscá por nombre, SKU o cód. barras · Click para editar · Tab/Enter navega</span>
          </div>
          <div id="vta-lines-sheet"></div>
          <div class="ve-doc-extra-actions">
            <button type="button" id="btn-vta-add-cupon" class="btn btn-sm">Cupón${v.cupon_codigo ? ` (${esc(v.cupon_codigo)})` : ''}</button>
            <button type="button" id="btn-vta-add-recargo" class="btn btn-sm">Recargo</button>
            <button type="button" id="btn-vta-add-envio" class="btn btn-sm">Agregar Envío</button>
          </div>
          <div id="vta-totals-host"></div>
        </div>

        ${(existing?.seriales?.length) ? `<div class="card mb-md"><div class="card-header"><h2>Series entregadas</h2></div><div class="card-body">${existing.seriales.map(sr => `<div><code>${esc(sr.codigo)}</code> <span class="muted text-sm">Línea #${esc(sr.venta_linea_id || '-')} · ${esc(sr.serial_estado || '')}${sr.garantia_hasta ? ` · Garantía hasta ${esc(sr.garantia_hasta)}` : ''}</span></div>`).join('')}</div></div>` : ''}

        <div id="vta-global-imp-card" class="card mb-md"></div>
      </form>
    `;

    const tabs = isEdit ? [
      {
        id: 'cobros',
        label: 'Cobros',
        html: `
          <div class="card mb-md">
            <h3 class="ve-doc-sheet-title mb-sm">Cobro online con Mercado Pago</h3>
            <p class="muted text-sm">Generá un link de pago por el saldo de esta venta y compartilo con el cliente. Cuando paga, la acreditación aparece en Mercado Pago y se concilia contra esta venta.</p>
            <div id="vta-mp-host"></div>
          </div>
          <div id="vta-cobros-card" class="card sx-a005fc"></div>
        `,
      },
      {
        id: 'auditoria',
        label: 'Auditoría',
        badge: v.cae ? 'CAE' : undefined,
        html: `
          <div class="card mb-md">
            <div class="card-header"><h3>Datos de auditoría</h3></div>
            <div class="card-body">
              <div><strong>Creado:</strong> ${esc(v.created_at ? String(v.created_at).replace('T', ' ').slice(0, 16) : '—')}${v.autor_nombre ? ` · ${esc(v.autor_nombre)}` : ''}</div>
              <div><strong>Última modificación:</strong> ${esc(v.updated_at ? String(v.updated_at).replace('T', ' ').slice(0, 16) : '—')}${v.actualizado_por_nombre ? ` · ${esc(v.actualizado_por_nombre)}` : ''}</div>
              ${v.asiento_id ? `<div><strong>Asiento de venta:</strong> <a href="/contabilidad" data-link class="link-primary">Asiento #${v.asiento_id}</a></div>` : ''}
              ${v.cmv_asiento_id ? `<div><strong>Asiento de CMV:</strong> <a href="/contabilidad" data-link class="link-primary">Asiento #${v.cmv_asiento_id}</a></div>` : ''}
            </div>
          </div>
          ${renderComprobanteTrazabilidadCard({ doc: v, ops: opsVenta, pendingStates: DRAFT_VENTA_STATES })}
          ${(v.caracter === CARACTERES_DOCUMENTO.FISCAL || v.cae) ? '<div id="vta-arca-tab"></div>' : ''}
          ${/^FCE-[ABC]$/i.test(String(v.tipo_comprobante || '')) ? '<div id="vta-fce-host"></div>' : ''}
        `,
      },
    ] : [];

    const saveVentaWithEstado = async (targetEstado, btnEl, lockLabel = 'Guardando...') => {
      captureForm?.();
      if (!Number(v.cliente_id)) {
        toast('Seleccioná o creá un cliente', true);
        return;
      }
      const confirmaFiscal = [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(targetEstado);
      if (confirmaFiscal && Number(v.afip_concepto) > 1) {
        if (!v.afip_fch_serv_desde || !v.afip_fch_serv_hasta) {
          toast('En servicios (Concepto 2/3) cargá las fechas del servicio (desde/hasta).', true);
          return;
        }
        if (v.afip_fch_serv_desde > v.afip_fch_serv_hasta) {
          toast('La fecha de servicio “desde” no puede ser posterior a “hasta”.', true);
          return;
        }
      }
      if (confirmaFiscal && /-E$/i.test(String(v.tipo_comprobante || ''))) {
        if (Number(v.exp_tipo || 1) === 2 && !v.afip_fch_pago) {
          toast('En exportación de servicios cargá la fecha de pago.', true);
          return;
        }
        if (Number(v.exp_tipo || 1) === 1 && (!v.exp_permiso_embarque || !v.exp_incoterm)) {
          toast('En exportación de bienes cargá permiso de embarque e Incoterm.', true);
          return;
        }
      }
      const requiereAfip = targetEstado === ESTADOS_VENTA.CONFIRMADA && diarioEsFiscal && !String(v.cae || '').trim();
      const nextEstado = requiereAfip ? ESTADOS_VENTA.BORRADOR : (targetEstado || v.estado || ESTADOS_VENTA.BORRADOR);
      const payload = {
        ...v,
        contacto_id: Number(v.cliente_id),
        cliente_id: Number(v.cliente_id),
        estado: nextEstado,
        lineas,
        impuestos,
      };
      await withButtonLock(btnEl || root.querySelector('.ve-detail-actions .btn-primary'), lockLabel, async () => {
        try {
          if (requiereAfip) {
            const ventaId = isEdit ? id : (await api('/api/ventas', { method: 'POST', body: JSON.stringify(payload) })).id;
            if (isEdit) await api(`/api/ventas/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
            try {
              const res = await api(`/api/ventas/${ventaId}/cae`, { method: 'POST' });
              toast(`Validada en AFIP y confirmada. CAE ${res.cae}`);
            } catch (err) {
              toast(`Queda en Borrador: ${err.message}`, true);
            }
            if (isEdit) await renderVentaFormView({ id });
            else navigate(`/ventas/${ventaId}`);
            return;
          }
          if (isEdit) {
            await api(`/api/ventas/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
            const pasoAConfirmada = DRAFT_VENTA_STATES.includes(prevEstado) && [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(nextEstado);
            if (nextEstado === ESTADOS_VENTA.ENTREGADA && prevEstado === ESTADOS_VENTA.CONFIRMADA) {
              toast('Entrega confirmada');
            } else if (nextEstado === ESTADOS_VENTA.PRESUPUESTO && prevEstado === ESTADOS_VENTA.BORRADOR) {
              toast('Venta marcada como Presupuesto');
            } else {
              toast(pasoAConfirmada ? 'Venta confirmada: se generó el asiento contable y la operación de stock' : 'Venta actualizada');
            }
            await renderVentaFormView({ id });
          } else {
            const res = await api('/api/ventas', { method: 'POST', body: JSON.stringify(payload) });
            toast(nextEstado === ESTADOS_VENTA.CONFIRMADA ? 'Venta confirmada y registrada' : 'Venta registrada');
            navigate(`/ventas/${res.id}`);
          }
        } catch (err) { toast(err.message, true); }
      });
    };

    const actions = [
      ...(v.estado !== ESTADOS_VENTA.ANULADA ? [{
        label: isEdit ? (DRAFT_VENTA_STATES.includes(v.estado) ? 'Guardar Borrador' : 'Guardar Cambios') : 'Guardar Borrador',
        onClick: () => root.querySelector('#form-venta')?.requestSubmit(),
      }] : []),
      ...(v.estado === ESTADOS_VENTA.BORRADOR ? [{
        label: 'Presupuesto',
        onClick: (ev) => saveVentaWithEstado(ESTADOS_VENTA.PRESUPUESTO, ev?.currentTarget, 'Actualizando...'),
      }] : []),
      ...(DRAFT_VENTA_STATES.includes(v.estado) ? [{
        label: 'Confirmar Venta',
        primary: true,
        onClick: (ev) => saveVentaWithEstado(ESTADOS_VENTA.CONFIRMADA, ev?.currentTarget, 'Confirmando...'),
      }] : []),
      ...(isEdit && v.estado === ESTADOS_VENTA.CONFIRMADA ? [{
        label: 'Confirmar Entrega',
        primary: true,
        onClick: (ev) => saveVentaWithEstado(ESTADOS_VENTA.ENTREGADA, ev?.currentTarget, 'Confirmando entrega...'),
      }] : []),
      ...(isEdit && v.caracter === CARACTERES_DOCUMENTO.INTERNO && Number(v.pendiente_factura) === 1 && !v.facturado_por_id && [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(v.estado) ? [{
        label: 'Emitir factura fiscal',
        primary: true,
        onClick: async (ev) => {
          const modoFecha = await pedirFechaFacturacion('Facturar ticket', [v]);
          if (!modoFecha) return;
          await withButtonLock(ev?.currentTarget, 'Facturando...', async () => {
            try {
              const res = await facturarVentaConFecha(v, modoFecha);
              toast(`Factura emitida. CAE ${res.cae}`);
              navigate(`/ventas/${res.venta_fiscal_id}`);
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit ? [{
        label: 'Enlace al cliente',
        onClick: async () => {
          await compartirEnlacePortal({
            entidad_tipo: 'venta',
            entidad_id: id,
            titulo: `Comprobante ${v.numero || ''}`.trim(),
            contacto_id: Number(v.cliente_id || v.contacto_id || 0) || null,
          });
        },
      }] : []),
      ...(isEdit && v.facturado_por_id ? [{
        label: 'Ver factura fiscal',
        href: `/ventas/${v.facturado_por_id}`,
      }] : []),
      ...(isEdit && v.caracter === CARACTERES_DOCUMENTO.FISCAL && !v.cae && puntosVenta.find(p => Number(p.numero) === Number(v.punto_venta))?.es_electronica ? [{
        label: 'Solicitar CAE (AFIP)',
        className: 'btn btn-secondary',
        onClick: async (ev) => {
          if (!(await showConfirmModal('¿Autorizar este comprobante ante AFIP (WSFEv1) y solicitar CAE?'))) return;
          await withButtonLock(ev?.currentTarget, 'Autorizando...', async () => {
            try {
              const res = await api(`/api/ventas/${id}/cae`, { method: 'POST' });
              toast(`CAE otorgado: ${res.cae} (Vto. ${res.cae_vto})`);
              await renderVentaFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && v.caracter === CARACTERES_DOCUMENTO.FISCAL && !v.cae ? [{
        label: 'Recuperar CAE de ARCA',
        className: 'btn btn-secondary',
        onClick: async (ev) => {
          await withButtonLock(ev?.currentTarget, 'Consultando...', async () => {
            try {
              const res = await api(`/api/ventas/${id}/cae-recuperar`, { method: 'POST' });
              toast(`CAE recuperado: ${res.cae} (${res.numero})`);
              await renderVentaFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }, {
        label: 'Emitir con CAEA (contingencia)',
        className: 'btn btn-secondary',
        onClick: async (ev) => {
          if (!(await showConfirmModal('¿Emitir este comprobante con CAEA (contingencia offline)? La emisión queda pendiente de informe a ARCA dentro del período.'))) return;
          await withButtonLock(ev?.currentTarget, 'Emitiendo...', async () => {
            try {
              const res = await api(`/api/ventas/${id}/caea`, { method: 'POST' });
              toast(`Emitido con CAEA ${res.cae} (${res.numero})`);
              await renderVentaFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && v.caracter === CARACTERES_DOCUMENTO.FISCAL && v.cae ? [{
        label: 'XML AFIP',
        onClick: async () => {
          try {
            const logs = await api(`/api/afip/xml?entidad_tipo=venta&entidad_id=${id}`);
            const ok = logs.find(l => l.resultado === 'A') || logs[0];
            if (!ok) { toast('No hay XML AFIP archivado para esta venta', true); return; }
            window.location.href = `/api/afip/xml/${ok.id}/download?parte=res`;
          } catch (err) { toast(err.message, true); }
        },
      }] : []),
      ...(isEdit && estadoMeli?.elegible && !estadoMeli.ya_subido ? [{
        label: v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? 'Subir nota de crédito a MeLi' : 'Subir a Mercado Libre',
        onClick: async (ev) => {
          const esNc = v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
          const mensaje = esNc && estadoMeli.documento_id
            ? 'Mercado Libre ya tiene la factura subida: se va a reemplazar por esta nota de crédito. El comprador va a ver la nota en el detalle de la compra.'
            : 'Se va a subir el PDF de este comprobante fiscal a la orden de Mercado Libre. El comprador lo va a poder descargar desde el detalle de la compra.';
          if (!(await showConfirmModal(mensaje))) return;
          await withButtonLock(ev?.currentTarget, 'Subiendo...', async () => {
            try {
              const res = await api('/api/meli/factura-fiscal/subir', { method: 'POST', body: JSON.stringify({ venta_id: Number(id) }) });
              toast(res?.ya_subido ? 'Este comprobante ya estaba subido a Mercado Libre' : 'Comprobante fiscal subido a Mercado Libre');
              await renderVentaFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && estadoMeli?.documento_id ? [{
        label: 'Quitar de Mercado Libre',
        className: 'btn btn-danger',
        onClick: async (ev) => {
          if (!(await showConfirmModal('¿Bajar el comprobante fiscal de Mercado Libre? El comprador dejará de verlo en el detalle de la compra.'))) return;
          await withButtonLock(ev?.currentTarget, 'Bajando...', async () => {
            try {
              await api('/api/meli/factura-fiscal/bajar', { method: 'POST', body: JSON.stringify({ venta_id: Number(id) }) });
              toast('Comprobante fiscal bajado de Mercado Libre');
              await renderVentaFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && v.clase_documento === CLASES_DOCUMENTO.FACTURA && [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(v.estado) ? [
        { label: 'Emitir Nota de Crédito', href: `/ventas/notas-credito/nueva?origen_id=${id}` },
        { label: 'Emitir Nota de Débito', href: `/ventas/notas-debito/nueva?origen_id=${id}` },
      ] : []),
      ...(isEdit && v.estado !== ESTADOS_VENTA.ANULADA && !v.cae ? [{
        label: 'Anular Venta',
        className: 'btn btn-danger',
        onClick: async (ev) => {
          if (!(await showConfirmModal('¿Anular esta venta? Se revertirán el asiento contable y las operaciones de stock asociadas.'))) return;
          await withButtonLock(ev?.currentTarget, 'Anulando...', async () => {
            try {
              await api(`/api/ventas/${id}`, { method: 'PUT', body: JSON.stringify({ estado: ESTADOS_VENTA.ANULADA }) });
              toast('Venta anulada');
              await renderVentaFormView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(() => {
        const emitVentaPdf = async () => {
          if (!isEdit) {
            toast('Guardá la venta para imprimir el comprobante.', 'warn');
            return;
          }
          await openPdfFromGetEndpoint(`/api/print/venta/${id}/pdf`);
        };
        const puedeFacturar = isEdit
          && v.caracter === CARACTERES_DOCUMENTO.INTERNO
          && Number(v.pendiente_factura) !== 1
          && v.clase_documento === CLASES_DOCUMENTO.FACTURA
          && (v.estado === ESTADOS_VENTA.CONFIRMADA || v.estado === ESTADOS_VENTA.ENTREGADA)
          && !v.facturado_por_id;
        return [
          ...(puedeFacturar ? [{
            label: 'Facturar',
            onClick: async () => {
              const modoFecha = await pedirFechaFacturacion('Facturar venta interna', [v]);
              if (!modoFecha) return;
              try {
                const res = await facturarVentaConFecha(v, modoFecha);
                toast('Factura fiscal emitida');
                if (res?.venta_fiscal_id) navigate(`/ventas/${res.venta_fiscal_id}`);
              } catch (err) { toast(err.message, true); }
            },
          }] : []),
          {
            label: DRAFT_VENTA_STATES.includes(v.estado) ? 'Ver Presupuesto PDF' : 'Ver PDF',
            onClick: async () => {
              // Guardada y confirmada: el mismo motor de impresión que el resto,
              // generando el PDF desde la DB en el servidor y mostrándolo en el visor.
              if (isEdit && !DRAFT_VENTA_STATES.includes(v.estado)) {
                try {
                  const nombre = `Venta_${String(v.numero || id).replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
                  await openPdfFromGetEndpoint(`/api/print/venta/${id}/pdf`, nombre);
                } catch (err) { toast(err.message, true); }
                return;
              }
              return emitVentaPdf(false);
            },
          },
        ];
      })(),
      { label: 'Cancelar', href: '/ventas' },
    ];

    mountViewSchema(root, {
      entity: 'ventas',
      breadcrumb: { label: 'Volver a Ventas', href: '/ventas' },
      title: isEdit ? `Venta ${v.numero || '#' + id}` : 'Nueva Venta',
      subtitle: isEdit ? renderDocEstadoBadges(v) : '',
      badge: isEdit
        ? { text: v.estado, className: (v.estado === ESTADOS_VENTA.CONFIRMADA || v.estado === ESTADOS_VENTA.ENTREGADA) ? 'badge-ok' : v.estado === ESTADOS_VENTA.ANULADA ? 'badge-danger' : 'badge-muted' }
        : { text: 'Nuevo', className: 'badge-muted' },
      statusbar: {
        actions,
        steps: vtaSteps,
        currentStep: curStep,
      },
      kpis: [],
      record: v,
      sheet: {
        footerHtml: mainHtml,
        tabs,
      },
      meta: isEdit ? {
        entidadTipo: 'venta',
        entidadId: id,
        titulo: `Venta ${v.numero || '#' + id}`,
        record: v,
      } : null,
      onAfterMount: () => {
        const syncTotals = () => syncComprobanteTotals(root.querySelector('#vta-totals-host'), lineas, impCatalogMap, {
          extraImpuestos: impuestos,
          noIva: v.caracter === CARACTERES_DOCUMENTO.INTERNO || /-C$/i.test(String(v.tipo_comprobante || '')),
          calcMargen: true,
          prodMap,
        });
        syncTotals();
        mountComprobanteArcaTab(root.querySelector('#vta-arca-tab'), { entidadTipo: 'venta', entidadId: id, doc: v });

        const mountFceSeguimiento = async (registro) => {
          const host = root.querySelector('#vta-fce-host');
          if (!host) return;
          if (typeof window.__featureEnabled === 'function' && !window.__featureEnabled('afip.fce_seguimiento')) { host.innerHTML = ''; return; }
          const hoy = new Date().toISOString().slice(0, 10);
          const vence = String(registro.fce_vence_aceptacion_tacita || '').slice(0, 10) || String(registro.fecha_vencimiento || '').slice(0, 10);
          const estadoCrudo = String(registro.fce_estado || '').trim() || 'Pendiente';
          const estadoEfectivo = estadoCrudo === 'Pendiente' && vence && vence < hoy ? 'AceptadaTacita' : estadoCrudo;
          const estadoTexto = { Pendiente: 'Pendiente de aceptación', Aceptada: 'Aceptada', AceptadaTacita: 'Aceptada tácita', Rechazada: 'Rechazada', Cedida: 'Cedida' }[estadoEfectivo] || estadoEfectivo;
          const cedida = estadoCrudo === 'Cedida';
          const cuentas = await api('/api/tesoreria/cuentas').catch(() => []);
          const cuentaOpts = (cuentas || []).filter((c) => c.activa !== 0).map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}</option>`).join('');
          host.innerHTML = `
            <div class="card mb-md">
              <div class="card-header"><h3>Seguimiento de Factura de Crédito</h3><span class="badge ${estadoEfectivo === 'Rechazada' ? 'badge-warn' : 'badge-ok'}">${esc(estadoTexto)}</span></div>
              <div class="card-body">
                <div class="form-grid">
                  <div class="field"><span class="field-title">Estado de aceptación</span><div>${esc(estadoTexto)}${registro.fce_estado_fecha ? ` · ${esc(String(registro.fce_estado_fecha).slice(0, 10))}` : ''}</div></div>
                  <div class="field"><span class="field-title">Aceptación tácita vence</span><div>${esc(vence || '—')}</div></div>
                  ${cedida ? `<div class="field"><span class="field-title">Cedida a</span><div>${esc(registro.fce_cesion_entidad || '—')} · ${esc(String(registro.fce_cesion_fecha || '').slice(0, 10))} · Descuento ${esc(fmtMoney(registro.fce_cesion_descuento || 0))}</div></div>` : ''}
                </div>
                ${cedida ? '' : `
                <div class="form-grid mt-md">
                  <div class="field"><label for="vta-fce-estado">Estado</label>
                    <select id="vta-fce-estado">
                      <option value="Pendiente" ${estadoCrudo === 'Pendiente' ? 'selected' : ''}>Pendiente de aceptación</option>
                      <option value="Aceptada" ${estadoCrudo === 'Aceptada' ? 'selected' : ''}>Aceptada</option>
                      <option value="Rechazada" ${estadoCrudo === 'Rechazada' ? 'selected' : ''}>Rechazada</option>
                    </select></div>
                  <div class="field"><label for="vta-fce-fecha">Fecha del estado</label><input type="date" id="vta-fce-fecha" value="${esc(hoy)}"></div>
                  <div class="field"><span class="field-title">&nbsp;</span><div><button type="button" class="btn btn-primary" id="vta-fce-guardar-estado">Guardar estado</button> <button type="button" class="btn btn-secondary" id="vta-fce-sincronizar">Actualizar estado en ARCA</button></div></div>
                </div>
                <h3 class="mt-md mb-sm">Cesión a banco o factor</h3>
                <div class="form-grid">
                  <div class="field"><label for="vta-fce-entidad">Banco o factor</label><input type="text" id="vta-fce-entidad" placeholder="Nombre de la entidad"></div>
                  <div class="field"><label for="vta-fce-fecha-cesion">Fecha de cesión</label><input type="date" id="vta-fce-fecha-cesion" value="${esc(hoy)}"></div>
                  <div class="field"><label for="vta-fce-descuento">Descuento aplicado</label><input type="number" step="0.01" min="0" id="vta-fce-descuento" value="0"></div>
                  <div class="field"><label for="vta-fce-cuenta">Cuenta de acreditación</label><select id="vta-fce-cuenta">${cuentaOpts}</select></div>
                  <div class="field"><label for="vta-fce-metodo">Método</label><select id="vta-fce-metodo"></select></div>
                  <div class="field"><span class="field-title">&nbsp;</span><div><button type="button" class="btn btn-primary" id="vta-fce-cesionar">Registrar cesión</button></div></div>
                </div>`}
              </div>
            </div>`;
          const refrescarMetodos = () => {
            const selCuenta = host.querySelector('#vta-fce-cuenta');
            const selMetodo = host.querySelector('#vta-fce-metodo');
            if (!selCuenta || !selMetodo) return;
            const cta = (cuentas || []).find((c) => Number(c.id) === Number(selCuenta.value));
            const metodos = getMetodosForCuenta(cta);
            selMetodo.innerHTML = metodos.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
          };
          refrescarMetodos();
          host.querySelector('#vta-fce-cuenta')?.addEventListener('change', refrescarMetodos);
          host.querySelector('#vta-fce-guardar-estado')?.addEventListener('click', async () => {
            try {
              const resp = await api(`/api/ventas/${id}/fce-estado`, { method: 'POST', body: { estado: host.querySelector('#vta-fce-estado')?.value, fecha: host.querySelector('#vta-fce-fecha')?.value } });
              toast('Estado de la FCE actualizado');
              await mountFceSeguimiento({ ...registro, fce_estado: resp.fce_estado_registrado || resp.fce_estado, fce_estado_fecha: resp.fce_estado_fecha, fce_vence_aceptacion_tacita: resp.fce_vence_aceptacion_tacita });
            } catch (err) { toast(err.message, true); }
          });
          host.querySelector('#vta-fce-sincronizar')?.addEventListener('click', async () => {
            try {
              const resp = await api(`/api/ventas/${id}/fce-sincronizar`, { method: 'POST', body: {} });
              toast(`Estado sincronizado desde ARCA: ${resp.fce_estado_registrado || resp.fce_estado}${resp.estado_arca ? ` (${resp.estado_arca})` : ''}`);
              await mountFceSeguimiento({ ...registro, fce_estado: resp.fce_estado_registrado || resp.fce_estado, fce_estado_fecha: resp.fce_estado_fecha, fce_vence_aceptacion_tacita: resp.fce_vence_aceptacion_tacita });
            } catch (err) { toast(err.message, true); }
          });
          host.querySelector('#vta-fce-cesionar')?.addEventListener('click', async () => {
            try {
              const resp = await api(`/api/ventas/${id}/fce-cesion`, { method: 'POST', body: {
                entidad: host.querySelector('#vta-fce-entidad')?.value || '',
                fecha: host.querySelector('#vta-fce-fecha-cesion')?.value || '',
                descuento: Number(host.querySelector('#vta-fce-descuento')?.value || 0),
                cuenta_tesoreria_id: host.querySelector('#vta-fce-cuenta')?.value || '',
                metodo: host.querySelector('#vta-fce-metodo')?.value || 'Transferencia',
              } });
              toast('Cesión registrada');
              await mountFceSeguimiento({ ...registro, fce_estado: 'Cedida', fce_estado_fecha: resp.fce_cesion_fecha, fce_cesion_entidad: resp.fce_cesion_entidad, fce_cesion_fecha: resp.fce_cesion_fecha, fce_cesion_descuento: resp.fce_cesion_descuento });
            } catch (err) { toast(err.message, true); }
          });
        };
        mountFceSeguimiento(v).catch(() => null);

        const capture = () => {
          const fd = new FormData(root.querySelector('#form-venta'));
          const fdCli = fd.get('cliente_id');
          if (fdCli) v.cliente_id = fdCli;
          if (fd.get('tipo_comprobante')) {
            const meta = resolveComprobanteMeta(fd.get('tipo_comprobante'), v.clase_documento);
            v.tipo_comprobante = meta.code;
            v.clase_documento = meta.clase;
            v.caracter = meta.caracter;
          }
          if (fd.get('punto_venta')) v.punto_venta = Number(fd.get('punto_venta'));
          if (fd.has('diario_id')) v.diario_id = fd.get('diario_id') ? Number(fd.get('diario_id')) : null;
          v.numero = fd.get('numero');
          v.fecha = fd.get('fecha');
          v.termino_pago_id = fd.get('termino_pago_id') ? Number(fd.get('termino_pago_id')) : null;
          v.fecha_vencimiento = fd.get('fecha_vencimiento') || '';
          v.metodo_pago_id = fd.get('metodo_pago_id') ? Number(fd.get('metodo_pago_id')) : null;
          v.lista_precio_id = fd.get('lista_precio_id') ? Number(fd.get('lista_precio_id')) : null;
          v.vendedor_usuario_id = fd.get('vendedor_usuario_id') ? Number(fd.get('vendedor_usuario_id')) : null;
          v.comisionista_contacto_id = fd.get('comisionista_contacto_id') ? Number(fd.get('comisionista_contacto_id')) : null;
          v.fecha_entrega_est = fd.get('fecha_entrega_est');
          v.ubicacion_id = fd.get('ubicacion_id') ? Number(fd.get('ubicacion_id')) : null;
          v.afip_concepto = fd.get('afip_concepto') ? Number(fd.get('afip_concepto')) : 1;
          v.afip_fch_serv_desde = fd.get('afip_fch_serv_desde') || '';
          v.afip_fch_serv_hasta = fd.get('afip_fch_serv_hasta') || '';
          v.afip_fch_pago = fd.get('afip_fch_pago') || '';
          if (fd.has('exp_tipo')) v.exp_tipo = Number(fd.get('exp_tipo')) || 1;
          if (fd.has('exp_permiso_embarque')) v.exp_permiso_embarque = fd.get('exp_permiso_embarque') || '';
          if (fd.has('exp_destino_mercaderia')) v.exp_destino_mercaderia = fd.get('exp_destino_mercaderia') || '';
          if (fd.has('exp_pais_destino')) v.exp_pais_destino = fd.get('exp_pais_destino') || '';
          if (fd.has('exp_incoterm')) v.exp_incoterm = fd.get('exp_incoterm') || '';
          if (fd.has('cae')) v.cae = fd.get('cae');
          if (fd.has('cae_vto')) v.cae_vto = fd.get('cae_vto');
          v.observaciones = fd.get('observaciones');
        };
        captureForm = capture;

        mountGlobalImpuestosSection(root.querySelector('#vta-global-imp-card'), {
          impuestos,
          otrosImpuestosConfig,
          editable: true,
          aplicaA: 'ventas',
          getContactoId: () => v.cliente_id || v.contacto_id,
          getLineas: () => lineas,
          getCaracter: () => v.caracter,
          getTipoComprobante: () => v.tipo_comprobante,
          onSyncHeader: capture,
          onTotalsChange: syncTotals,
          onRedraw: render,
        });

        if (isEdit) {
          mountComprobantePagosCobrosSection(root.querySelector('#vta-cobros-card'), {
            titulo: 'Cobros Asociados',
            total: cobroBundle?.venta?.total ?? v.total ?? 0,
            pagadoCobradoLabel: 'Cobrado',
            pagadoCobrado: cobroBundle?.venta?.cobrado ?? 0,
            saldoPendiente: cobroBundle?.venta?.saldo_pendiente ?? 0,
            cuentas,
            puntosVenta,
            nextSeq: nextCobroSeq,
            seqTipo: 'cobro',
            endpointBase: '/api/tesoreria/cobros',
            submitLabel: '+ Registrar Cobro',
            rows: cobroBundle?.cobros || [],
            emptyText: 'Sin cobros asociados todavía.',
            buildPayload: (fd) => ({
              fecha: fd.get('fecha'),
              cuenta_id: Number(fd.get('cuenta_id')),
              contacto_id: v.cliente_id ? Number(v.cliente_id) : null,
              venta_id: Number(id),
              metodo: fd.get('metodo'),
              punto_venta: fd.get('punto_venta') ? Number(fd.get('punto_venta')) : null,
              numero: fd.get('numero'),
              monto: Number(fd.get('monto')),
              concepto: `Cobro Venta ${v.numero || '#' + id}`,
            }),
            onPrint: async (movId) => {
              const cb = (cobroBundle?.cobros || []).find(x => String(x.id) === String(movId));
              if (cb?.id) await openPdfFromGetEndpoint(`/api/print/cobro/${cb.id}/pdf`);
            },
            onDone: () => renderVentaFormView({ id }),
          });

          const mpHost = root.querySelector('#vta-mp-host');
          const saldoMp = Number(cobroBundle?.venta?.saldo_pendiente ?? v.saldo_pendiente ?? 0);
          const puedeCobrarOnline = [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(v.estado);
          const renderMpHost = async () => {
            if (!mpHost) return;
            const cuentasMp = await api('/api/mercadopago/cuentas').catch(loadFailed([]));
            const selCuentas = (cuentasMp.length > 1)
              ? `<label class="text-sm">Cuenta MP <select id="vta-mp-cuenta" aria-label="Cuenta de Mercado Pago para cobrar">${cuentasMp.map(cu => `<option value="${cu.id}" ${Number(cu.es_default) === 1 ? 'selected' : ''}>${esc(cu.nombre_cuenta || ('Cuenta #' + cu.id))}${Number(cu.es_default) === 1 ? ' (predeterminada)' : ''}</option>`).join('')}</select></label>`
              : '';
            if (!puedeCobrarOnline) {
              mpHost.innerHTML = '<p class="muted text-sm">El link de pago está disponible cuando la venta esté confirmada o entregada.</p>';
              return;
            }
            if (saldoMp <= 0.005) {
              mpHost.innerHTML = `<p class="muted text-sm">Esta venta ya está cobrada: no hace falta un link de pago.${v.mp_link_pago ? ` <a href="${esc(v.mp_link_pago)}" target="_blank" rel="noopener" class="link-primary">Ver link generado</a> <button type="button" class="btn btn-sm" id="btn-vta-mp-quitar">Quitar link</button>` : ''}</p>`;
              return;
            }
            mpHost.innerHTML = v.mp_link_pago
              ? `<div class="ve-doc-extra-actions">${selCuentas}<a class="btn btn-primary btn-sm" href="${esc(v.mp_link_pago)}" target="_blank" rel="noopener">Abrir link de pago</a> <button type="button" class="btn btn-sm" id="btn-vta-mp-copy">Copiar link</button> <button type="button" class="btn btn-sm" id="btn-vta-mp-nuevo">Generar uno nuevo</button> <button type="button" class="btn btn-sm" id="btn-vta-mp-quitar">Quitar link</button></div>`
              : `<div class="ve-doc-extra-actions">${selCuentas}<button type="button" class="btn btn-primary btn-sm" id="btn-vta-mp-crear">Generar link de pago</button></div>`;
          };
          renderMpHost().catch(() => {});
          const generarLinkMp = async (btnEl) => {
            await withButtonLock(btnEl, 'Generando link...', async () => {
              try {
                const cuentaId = mpHost?.querySelector('#vta-mp-cuenta')?.value;
                const res = await api(`/api/mercadopago/ventas/${id}/crear-preferencia`, {
                  method: 'POST',
                  body: JSON.stringify(cuentaId ? { cuenta_id: Number(cuentaId) } : {}),
                });
                const link = res?.init_point || '';
                v.mp_link_pago = link;
                toast('Link de pago generado');
                await renderMpHost();
              } catch (err) { toast(err.message, true); }
            });
          };
          mpHost?.addEventListener('click', async (e) => {
            const btn = e.target.closest?.('button');
            if (!btn) return;
            if (btn.id === 'btn-vta-mp-copy') {
              try {
                await navigator.clipboard.writeText(v.mp_link_pago || '');
                toast('Link de pago copiado');
              } catch { toast(v.mp_link_pago || '', true); }
            } else if (btn.id === 'btn-vta-mp-quitar') {
              await withButtonLock(btn, 'Quitando...', async () => {
                try {
                  await api(`/api/mercadopago/ventas/${id}/eliminar-link`, { method: 'POST', body: '{}' });
                  v.mp_link_pago = '';
                  toast('Link de pago quitado');
                  await renderMpHost();
                } catch (err) { toast(err.message, true); }
              });
            } else if (btn.id === 'btn-vta-mp-crear' || btn.id === 'btn-vta-mp-nuevo') {
              await generarLinkMp(btn);
            }
          });

        }

        const refreshNumeroFromSeq = async () => {
          if (isEdit) return;
          try {
            const pv = v.punto_venta || '';
            const s = await api(`/api/secuencias/siguiente?code=${encodeURIComponent(v.tipo_comprobante)}${pv ? `&punto_venta=${pv}` : ''}`);
            if (s?.numero) v.numero = s.numero;
          } catch { /* ignore */ }
        };

        root.querySelector('#vta-tipo')?.addEventListener('change', async (e) => {
          capture();
          const prevCaracter = v.caracter;
          const meta = resolveComprobanteMeta(e.target.value, v.clase_documento);
          v.tipo_comprobante = meta.code;
          v.clase_documento = meta.clase;
          v.caracter = meta.caracter;
          if (!isEdit && (prevCaracter !== v.caracter || !v.diario_id)) {
            v.diario_id = defaultDiarioFor(v.caracter)?.id || null;
          }
          await refreshNumeroFromSeq();
          render();
        });
        root.querySelector('#vta-diario')?.addEventListener('change', async (e) => {
          capture();
          const d = diariosVentas.find(x => String(x.id) === String(e.target.value));
          if (d) {
            const esFiscal = Number(d.es_fiscal) === 1 || d.caracter === CARACTERES_DOCUMENTO.FISCAL;
            v.diario_id = d.id;
            v.caracter = esFiscal ? 'fiscal' : 'interno';
            if (d.punto_venta_id) {
              const pv = puntosVenta.find(p => Number(p.id) === Number(d.punto_venta_id));
              if (pv) v.punto_venta = pv.numero;
            }
            if (!esFiscal) {
              const nextCode = v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? 'NCX' : v.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? 'NDX' : 'FX';
              const meta = resolveComprobanteMeta(nextCode, v.clase_documento);
              v.tipo_comprobante = meta.code;
              v.clase_documento = meta.clase;
            } else if (v.caracter === CARACTERES_DOCUMENTO.FISCAL) {
              const cli = clientes.find(c => String(c.id) === String(v.cliente_id));
              const letra = resolveLetraFiscalClient(empresa?.condicion_iva, cli?.condicion_iva) || 'B';
              const pref = v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? 'NC' : v.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? 'ND' : 'FA';
              const meta = resolveComprobanteMeta(`${pref}-${letra}`, v.clase_documento);
              v.tipo_comprobante = meta.code;
              v.clase_documento = meta.clase;
            }
          }
          await refreshNumeroFromSeq();
          render();
        });
        root.querySelector('#vta-pv')?.addEventListener('change', async (e) => {
          capture();
          v.punto_venta = e.target.value ? Number(e.target.value) : null;
          await refreshNumeroFromSeq();
          render();
        });
        bindTerminoPagoVencimiento({
          tpEl: root.querySelector('#vta-tp'),
          fechaEl: root.querySelector('#vta-fecha'),
          vtoEl: root.querySelector('#vta-vto'),
          terminosPago,
          onUpdate: (due) => { v.fecha_vencimiento = due; },
        });

        mountComprobanteContactoCombo(root.querySelector('#vta-cli-combo'), {
          name: 'cliente_id',
          value: v.cliente_id,
          placeholder: 'Buscar o crear cliente...',
          contactos: clientes,
          quickCreateFn: (q) => quickCreateCliente(q),
          onCreated: (created) => { v.cliente_id = created.value; },
          onSelect: async (it) => {
            v.cliente_id = it ? String(it.value) : '';
            if (it?.raw && !isEdit) {
              if (it.raw.termino_pago_id) {
                v.termino_pago_id = it.raw.termino_pago_id;
                const tpEl = root.querySelector('#vta-tp');
                if (tpEl) tpEl.value = String(v.termino_pago_id);
                const due = calcDueFromTerm(root.querySelector('#vta-fecha')?.value || v.fecha, v.termino_pago_id);
                if (due) {
                  v.fecha_vencimiento = due;
                  const vtoEl = root.querySelector('#vta-vto');
                  if (vtoEl) vtoEl.value = due;
                }
              }
              if (it.raw.metodo_pago_id) {
                v.metodo_pago_id = it.raw.metodo_pago_id;
                const mpEl = root.querySelector('#vta-mp');
                if (mpEl) mpEl.value = String(v.metodo_pago_id);
              }
              if (it.raw.lista_precio_id) {
                v.lista_precio_id = it.raw.lista_precio_id;
                const lpEl = root.querySelector('#vta-lp');
                if (lpEl) lpEl.value = String(v.lista_precio_id);
              }
            }
            if (it?.raw && v.caracter === CARACTERES_DOCUMENTO.FISCAL && !isEdit) {
              const letra = resolveLetraFiscalClient(empresa?.condicion_iva, it.raw.condicion_iva) || 'B';
              const pref = v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? 'NC' : v.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? 'ND' : 'FA';
              const meta = resolveComprobanteMeta(`${pref}-${letra}`, v.clase_documento);
              v.tipo_comprobante = meta.code;
              v.clase_documento = meta.clase;
              v.caracter = meta.caracter;
              const tipoSel = root.querySelector('#vta-tipo');
              if (tipoSel) {
                tipoSel.value = v.tipo_comprobante;
                tipoSel.dispatchEvent(new Event('change', { bubbles: true }));
              }
              await refreshNumeroFromSeq();
              const numEl = root.querySelector('#vta-num');
              if (numEl) numEl.value = v.numero || '';
              syncTotals();
            }
          },
        });

        mountComprobanteLinesSheet(root.querySelector('#vta-lines-sheet'), {
          lineas,
          productos,
          prodMap,
          impCatalogMap,
          impCatalogOptions,
          defaultIva,
          defaultIvaImp,
          editable: true,
          docId: id || null,
          reorderEndpoint: id ? `/api/ventas/${id}/lineas-orden` : null,
          noIva: noIvaNow,
          udmDefault: 'pares',
          unidades,
          extraColumnsAfterDesc: Number(empresa?.usa_presentaciones_ventas ?? 0) === 1 ? [{
              key: 'presentacion_id',
              label: 'Presentación',
              type: 'select',
              editable: () => true,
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
            }] : [],
          onTotalsChange: syncTotals,
          onPresentacionChange: async (l) => {
            if (!l.producto_id) return false;
            try {
              const pr = await api(`/api/producto-proveedor-presentaciones/resolver?producto_id=${l.producto_id}&cantidad=${l.cantidad || 1}${l.presentacion_id ? `&presentacion_id=${l.presentacion_id}` : ''}`);
              if (!pr?.presentacion) {
                l.presentacion_id = null; l.presentacion_denominacion = ''; l.cantidad_paquete = 1; l.cantidad_paquetes = 0; l.precio_paquete = 0;
                return 'redraw';
              }
              l.cantidad = pr.cantidad_normalizada;
              l.presentacion_id = pr.presentacion_id;
              l.presentacion_denominacion = pr.presentacion_denominacion;
              l.cantidad_paquete = pr.cantidad_paquete;
              l.cantidad_paquetes = pr.cantidad_paquetes;
              l.precio_paquete = pr.precio_paquete;
              return 'redraw';
            } catch {}
            return false;
          },
          onPickProducto: async (l, p) => {
            l.producto_id = String(p.id);
            l.descripcion = p.nombre;
            l.udm = p.udm || 'pares';
            let resolvedPrice = Number(p.precio || 0);
            try {
              const lpId = root.querySelector('#vta-lp')?.value || v.lista_precio_id || '';
              const cliId = v.cliente_id || '';
              const pr = await api(`/api/listas-precios/resolver?producto_id=${p.id}&cantidad=${l.cantidad || 1}${lpId ? `&lista_precio_id=${lpId}` : ''}${cliId ? `&contacto_id=${cliId}` : ''}`);
              if (pr && typeof pr.precio_unitario === 'number') resolvedPrice = pr.precio_unitario;
            } catch {}
            l.precio_unitario = resolvedPrice;
            try {
              const tarifasProv = await api(`/api/producto-proveedores?producto_id=${p.id}`).catch(() => []);
              l._presentaciones = (tarifasProv || []).flatMap(t => t.presentaciones || []);
            } catch { l._presentaciones = []; }
            l.descuento_pct = Number(l.descuento_pct || 0);
            l.alicuota_iva = Number(p.alicuota_iva ?? defaultIva);
            const prodImpIds = parseImpuestosIds(p.impuestos_venta_ids ?? p.impuestos_venta_json);
            if (prodImpIds.length > 0) l.impuestos_ids = prodImpIds.map(String);
            else if (defaultIvaImp) l.impuestos_ids = [String(defaultIvaImp.id)];
            l.subtotal = Number(calcLineNet(l).toFixed(2));
            if (Array.isArray(p.impuestos_venta_ids) && p.impuestos_venta_ids.length) {
              const t = calcDocumentTotals(lineas, impuestos, v.caracter, v.tipo_comprobante);
              let addedTax = false;
              for (const taxId of p.impuestos_venta_ids) {
                const cfg = impuestosConfig.find(c => Number(c.id) === Number(taxId) && c.tipo !== TIPOS_IMPUESTO.IVA);
                if (cfg && !impuestos.some(x => Number(x.impuesto_id) === Number(cfg.id))) {
                  const base = cfg.base_calculo === 'total' ? Number((t.neto + t.ivaTotal).toFixed(2)) : cfg.base_calculo === 'fijo' ? 0 : t.neto;
                  const alic = Number(cfg.alicuota_defecto || 0);
                  const monto = cfg.base_calculo === 'fijo' ? alic : Number((base * alic / 100).toFixed(2));
                  impuestos.push({ impuesto_id: cfg.id, nombre: cfg.nombre, tipo: cfg.tipo, base_calculo: cfg.base_calculo, base, alicuota: alic, monto });
                  addedTax = true;
                }
              }
              if (addedTax) { capture(); render(); }
            }
          },
        });

        if (!isEdit) bindPuntoVentaSeq(root.querySelector('#vta-pv'), root.querySelector('#vta-num'), 'venta', api, () => v.tipo_comprobante);
        bindNumeroPadding(root.querySelector('#vta-num'), () => ({
          padding: nextSeq?.padding || 8,
          prefijo: nextSeq?.prefijo || '',
          sufijo: nextSeq?.sufijo || '',
          pvDefault: Number(root.querySelector('#vta-pv')?.value || nextSeq?.punto_venta || 1),
        }));

        root.querySelector('#btn-vta-add-envio')?.addEventListener('click', () => {
          capture();
          if (!enviosActivos.length) {
            toast('No hay tipos de envío configurados en Condiciones Comerciales', true);
            return;
          }
          showFormModal({
            title: 'Agregar Envío',
            submitText: 'Agregar Envío',
            initialState: { envio_id: String(enviosActivos[0].id) },
            fields: [{
              name: 'envio_id',
              label: 'Tipo de envío *',
              type: 'select',
              required: true,
              options: enviosActivos.map(e => ({ value: String(e.id), label: `${e.nombre} (${fmtMoney(e.precio, 'ventas')})` })),
            }],
            onSubmit: (data) => {
              const env = enviosActivos.find(e => String(e.id) === String(data.envio_id));
              if (!env) return false;
              const netoProd = lineas.filter(l => !l.tipo_linea || l.tipo_linea === 'producto').reduce((s, l) => s + (Number(l.subtotal) || 0), 0);
              const esGratis = env.tipo_tarifa === 'gratis_desde' && netoProd >= Number(env.monto_minimo_gratis || 0);
              const precio = esGratis ? 0 : Number(env.precio || 0);
              for (let i = lineas.length - 1; i >= 0; i--) {
                if (lineas[i].tipo_linea === 'envio') lineas.splice(i, 1);
              }
              lineas.push({
                producto_id: '',
                tipo_linea: 'envio',
                descripcion: `Envío: ${env.nombre}${esGratis ? ' (Bonificado)' : ''}`,
                cantidad: 1,
                udm: 'servicio',
                precio_unitario: precio,
                impuestos_ids: defaultIvaImp && !noIvaNow ? [String(defaultIvaImp.id)] : [],
                alicuota_iva: Number(env.alicuota_iva ?? defaultIva),
                subtotal: precio,
              });
              render();
              return true;
            },
          });
        });

        root.querySelector('#btn-vta-add-cupon')?.addEventListener('click', async () => {
          capture();
          const rawCode = await showPromptModal('Ingresá el código de cupón de descuento:', {
            title: 'Aplicar Cupón',
            defaultValue: v.cupon_codigo || '',
            placeholder: 'Ej: PROMO10',
            confirmText: 'Validar y Aplicar',
          });
          if (!rawCode) return;
          const codigo = String(rawCode).trim().toUpperCase();
          if (!codigo) return;
          const netoProd = lineas.filter(l => !l.tipo_linea || l.tipo_linea === 'producto').reduce((s, l) => s + (Number(l.subtotal) || 0), 0);
          try {
            const res = await api('/api/ventas/cupones/validar', { method: 'POST', body: JSON.stringify({ codigo, subtotal: netoProd, fecha: v.fecha }) });
            v.cupon_codigo = res.codigo;
            if (res.envio_gratis) {
              lineas.forEach(l => {
                if (l.tipo_linea === 'envio') {
                  l.precio_unitario = 0;
                  l.subtotal = 0;
                  if (!l.descripcion.includes('(Cupón')) l.descripcion += ` (Cupón ${res.codigo})`;
                }
              });
              toast(`Cupón ${res.codigo}: envío gratis aplicado`);
            } else {
              for (let i = lineas.length - 1; i >= 0; i--) {
                if (lineas[i].tipo_linea === 'descuento') lineas.splice(i, 1);
              }
              lineas.push({
                producto_id: '',
                tipo_linea: 'descuento',
                descripcion: `Descuento Cupón ${res.codigo}`,
                cantidad: 1,
                udm: 'un.',
                precio_unitario: -res.descuento,
                impuestos_ids: defaultIvaImp && !noIvaNow ? [String(defaultIvaImp.id)] : [],
                alicuota_iva: Number(res.alicuota_iva ?? defaultIva),
                subtotal: -res.descuento,
              });
              toast(`Cupón ${res.codigo} aplicado (-${fmtMoney(res.descuento, 'ventas')})`);
            }
            render();
          } catch (err) { toast(err.message, true); }
        });

        root.querySelector('#btn-vta-add-recargo')?.addEventListener('click', () => {
          capture();
          if (!recargosActivos.length) {
            toast('No hay recargos configurados en Condiciones Comerciales', true);
            return;
          }
          showFormModal({
            title: 'Agregar Recargo por Medio de Pago',
            submitText: 'Agregar Recargo',
            initialState: { recargo_id: String(recargosActivos[0].id) },
            fields: [{
              name: 'recargo_id',
              label: 'Recargo *',
              type: 'select',
              required: true,
              options: recargosActivos.map(r => ({ value: String(r.id), label: `${r.nombre} (${r.tipo === 'porcentaje' ? `${r.valor}%` : fmtMoney(r.valor, 'ventas')})` })),
            }],
            onSubmit: (data) => {
              const rec = recargosActivos.find(r => String(r.id) === String(data.recargo_id));
              if (!rec) return false;
              const netoBase = lineas.filter(l => l.tipo_linea !== 'recargo').reduce((s, l) => s + (Number(l.subtotal) || 0), 0);
              const monto = rec.tipo === 'porcentaje' ? Number((Math.max(0, netoBase) * Number(rec.valor || 0) / 100).toFixed(2)) : Number(rec.valor || 0);
              for (let i = lineas.length - 1; i >= 0; i--) {
                if (lineas[i].tipo_linea === 'recargo') lineas.splice(i, 1);
              }
              lineas.push({
                producto_id: '',
                tipo_linea: 'recargo',
                descripcion: `Recargo: ${rec.nombre}`,
                cantidad: 1,
                udm: 'servicio',
                precio_unitario: monto,
                impuestos_ids: defaultIvaImp && !noIvaNow ? [String(defaultIvaImp.id)] : [],
                alicuota_iva: Number(rec.alicuota_iva ?? defaultIva),
                subtotal: monto,
              });
              render();
              return true;
            },
          });
        });

        root.querySelector('#form-venta')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          await saveVentaWithEstado(v.estado || ESTADOS_VENTA.BORRADOR, root.querySelector('.ve-detail-actions .btn-primary'));
        });
      },
    });
  };
  render();
}
