import { api, toast } from '../../../lib/api.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { compartirEnlacePortal } from '../../../lib/portalLink.js';
import { ESTADOS_OC, TIPOS_IMPUESTO } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, productoCellHtml } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { mountCombobox } from '../../../lib/autocomplete.js';
import { quickCreateProveedor } from '../../contactos/components/quickCreateContacto.js';
import { toProductoOption } from '../../inventario/components/quickCreateProducto.js';
import {
  parseImpuestosIds,
  calcLineNet,
  computeMultiTaxDocTotals,
  renderDocTotalsBlock,
} from '../../comercial/taxHelper.js';
import { buildUdmOptionsForRow, normalizeQtyToPurchaseRule } from '../../comercial/comprobanteFormHelper.js';
import { mountBarcodeInput } from '../../../lib/barcodeScanner.js';
import {


  mountViewSchema,
  renderSpreadsheetTable,
  showConfirmModal,
} from '../../../lib/engine/index.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


function ocEstadoBadge(estado) {
  if (estado === 'Facturada') return '<span class="badge badge-ok">Facturada</span>';
  if (estado === 'Enviada' || estado === 'Recibida Parcial') return `<span class="badge badge-parcial">${esc(estado)}</span>`;
  if (estado === 'Cancelada') return '<span class="badge badge-muted">Cancelada</span>';
  return '<span class="badge badge-muted">Borrador</span>';
}

export async function renderOrdenCompraDetalleView({ id } = {}) {
  const root = document.getElementById('app-view');
  const isNew = !id;

  const [detalle, proveedores, productos, impuestos, unidades] = await Promise.all([
    isNew ? Promise.resolve(null) : api(`/api/ordenes-compra/${id}`).catch(() => null),
    api('/api/contactos?es_proveedor=1').catch(loadFailed([])),
    api('/api/productos').catch(loadFailed([])),
    api('/api/impuestos?aplica_a=compras&solo_activos=1').catch(loadFailed([])),
    api('/api/unidades').catch(loadFailed([])),
  ]);
  const prodMap = new Map((productos || []).map(p => [String(p.id), p]));

  if (!isNew && !detalle?.orden) {
    root.innerHTML = '<div class="empty-state">Orden de Compra no encontrada.</div>';
    return;
  }

  const impList = (impuestos || []).map(i => ({ ...i, alicuota: Number(i.alicuota_defecto ?? i.alicuota ?? 0) }));
  const impMap = new Map(impList.map(i => [Number(i.id), i]));
  const impOptions = impList.map(i => ({ value: String(i.id), label: `${i.nombre} (${i.alicuota}%)` }));
  const defaultIvaImp = impList.find(i => i.tipo === TIPOS_IMPUESTO.IVA && Number(i.alicuota) === 21) || impList.find(i => i.tipo === TIPOS_IMPUESTO.IVA) || null;

  const orden = isNew
    ? {
        numero: 'Borrador',
        estado: ESTADOS_OC.BORRADOR,
        proveedor_id: proveedores[0]?.id || '',
        proveedor_nombre: proveedores[0]?.nombre || '',
        fecha: new Date().toISOString().slice(0, 10),
        fecha_entrega_est: '',
        observaciones: '',
      }
    : detalle.orden;

  const lineas = isNew ? [] : (detalle.lineas || []);
  const editable = isNew || ![ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA].includes(orden.estado);
  const totals = computeMultiTaxDocTotals(lineas, impMap);

  const cabeceraHtml = `
    <div class="ve-doc-sheet">
      <h2 class="ve-doc-sheet-title">${isNew ? 'Nueva Orden de Compra' : esc(orden.numero)}</h2>
      ${!isNew && Number(orden.proveedor_a_definir) === 1 ? '<div><span class="badge badge-warn">Proveedor a definir: asigná el proveedor real antes de enviar</span></div>' : ''}
      <form id="form-oc-cabecera">
        <div class="ve-doc-fields-grid">
          <div class="ve-doc-field">
            <span class="ve-doc-field-label">Proveedor *</span>
            <div class="ve-doc-field-ctrl">
              ${editable
                ? '<div id="oc-prov-combo"></div>'
                : (orden.proveedor_id
                    ? `<a href="/contactos/${orden.proveedor_id}" data-link class="ve-m2o-link">${esc(orden.proveedor_nombre || '-')}</a>`
                    : `<span>${esc(orden.proveedor_nombre || '-')}</span>`)}
            </div>
          </div>
          <div class="ve-doc-field">
            <span class="ve-doc-field-label">Fecha *</span>
            <div class="ve-doc-field-ctrl">
              <input type="date" name="fecha" value="${esc(orden.fecha || '')}" ${editable ? '' : 'disabled'} required />
            </div>
          </div>
          <div class="ve-doc-field">
            <span class="ve-doc-field-label">Entrega Estimada</span>
            <div class="ve-doc-field-ctrl">
              <input type="date" name="fecha_entrega_est" value="${esc(orden.fecha_entrega_est || '')}" ${editable ? '' : 'disabled'} />
            </div>
          </div>
          <div class="ve-doc-field">
            <span class="ve-doc-field-label">Origen</span>
            <div class="ve-doc-field-ctrl">
              <input type="text" value="${esc(orden.origen_tipo ? `${orden.origen_tipo} #${orden.origen_id || ''}` : 'Manual')}" disabled />
            </div>
          </div>
          <div class="ve-doc-field ve-doc-field-full">
            <span class="ve-doc-field-label">Observaciones</span>
            <div class="ve-doc-field-ctrl">
              <input type="text" name="observaciones" value="${esc(orden.observaciones || '')}" placeholder="Notas o condiciones de entrega..." ${editable ? '' : 'disabled'} />
            </div>
          </div>
        </div>
        ${!isNew && editable ? '<div class="ve-doc-sheet-actions"><button type="submit" class="btn btn-sm btn-primary">Guardar Cabecera</button></div>' : ''}
      </form>
    </div>
  `;

  const itemsCardHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Ítems de la Orden (${lineas.length})</h2>
          <span class="muted text-sm">${editable ? 'Buscá por nombre, SKU o código de barras. Click en celda para editar o completá la fila inferior para agregar ítems.' : 'Orden cerrada / solo lectura.'}</span>
        </div>
      </div>
      <div id="oc-det-lines-sheet"></div>
      <div id="oc-det-totals-host">${renderDocTotalsBlock(totals)}</div>
    </div>
  `;

  const actions = [];
  if (isNew) {
    actions.push({
      label: 'Crear Orden de Compra',
      primary: true,
      onClick: () => root.querySelector('#form-oc-cabecera')?.requestSubmit(),
    });
    actions.push({
      label: 'Cancelar',
      href: '/ordenes-compra',
    });
  } else {
    if (orden.estado === ESTADOS_OC.BORRADOR || orden.estado === ESTADOS_OC.PENDIENTE_APROBACION) {
      const esPendienteAprobacion = orden.estado === ESTADOS_OC.PENDIENTE_APROBACION;
      actions.push({
        label: esPendienteAprobacion ? 'Aprobar y enviar' : 'Marcar como Enviada',
        className: esPendienteAprobacion ? 'btn btn-primary' : 'btn btn-secondary',
        onClick: async () => {
          try {
            const res = await api(`/api/ordenes-compra/${id}/enviar`, { method: 'POST', body: '{}' });
            toast(res?.estado === ESTADOS_OC.PENDIENTE_APROBACION
              ? 'Orden pendiente de aprobación (supera el monto configurado)'
              : 'Orden de Compra marcada como Enviada');
            await renderOrdenCompraDetalleView({ id });
          } catch (err) { toast(err.message, true); }
        },
      });
    }
    if (editable) {
      actions.push({
        label: 'Registrar Factura de Compra',
        primary: true,
        onClick: async () => {
          const ok = await showConfirmModal('¿Generar el borrador de Factura de Compra desde esta Orden de Compra y abrir su ficha?');
          if (!ok) return;
          try {
            const res = await api(`/api/ordenes-compra/${id}/convertir-compra`, {
              method: 'POST',
              body: JSON.stringify({ estado: ESTADOS_OC.BORRADOR }),
            });
            toast('Factura de Compra generada desde OC');
            navigate(`/compras/${res.compra_id}`);
          } catch (err) { toast(err.message, true); }
        },
      });
      actions.push({
        label: 'Cancelar OC',
        className: 'btn btn-danger',
        onClick: async () => {
          if (!(await showConfirmModal('¿Cancelar esta Orden de Compra?', { danger: true }))) return;
          try {
            await api(`/api/ordenes-compra/${id}/cancelar`, { method: 'POST', body: '{}' });
            toast('Orden de Compra cancelada');
            await renderOrdenCompraDetalleView({ id });
          } catch (err) { toast(err.message, true); }
        },
      });
    }
    if (orden.compra_id) {
      actions.push({
        label: `Abrir Compra #${orden.compra_id}`,
        primary: true,
        href: `/compras/${orden.compra_id}`,
      });
    }
    actions.push({
      label: 'Enlace al proveedor',
      onClick: async () => {
        await compartirEnlacePortal({
          entidad_tipo: 'orden_compra',
          entidad_id: id,
          titulo: `Orden de compra ${orden.numero || ''}`.trim(),
          contacto_id: Number(orden.proveedor_id || orden.contacto_id || 0) || null,
        });
      },
    });
    actions.push({
      label: 'Imprimir OC',
      onClick: async () => {
        try {
          await openPdfFromGetEndpoint(`/api/print/orden-compra/${id}/pdf`);
        } catch (err) { toast(err.message, true); }
      },
    });
    if ([ESTADOS_OC.BORRADOR, ESTADOS_OC.CANCELADA].includes(orden.estado)) {
      actions.push({
        label: 'Eliminar OC',
        className: 'btn btn-danger',
        onClick: async () => {
          if (!(await showConfirmModal('¿Eliminar esta Orden de Compra?', { danger: true }))) return;
          try {
            await api(`/api/ordenes-compra/${id}`, { method: 'DELETE' });
            toast('Orden de Compra eliminada');
            navigate('/ordenes-compra');
          } catch (err) { toast(err.message, true); }
        },
      });
    }
  }

  const ocSteps = orden.estado === ESTADOS_OC.CANCELADA
    ? [{ key: 'Borrador', label: 'Borrador' }, { key: 'Cancelada', label: 'Cancelada' }]
    : [{ key: 'Borrador', label: 'Borrador' }, { key: 'Enviada', label: 'Enviada' }, { key: 'Facturada', label: 'Facturada' }];

  mountViewSchema(root, {
    entity: 'ordenes_compra',
    breadcrumb: { label: 'Volver a Órdenes de Compra', href: '/ordenes-compra' },
    title: isNew ? 'Nueva Orden de Compra' : orden.numero,
    badge: isNew ? { text: 'Nuevo', className: 'badge-muted' } : { text: orden.estado, className: orden.estado === ESTADOS_OC.FACTURADA ? 'badge-ok' : (orden.estado === ESTADOS_OC.ENVIADA || orden.estado === ESTADOS_OC.RECIBIDA_PARCIAL ? 'badge-parcial' : 'badge-muted') },
    subtitle: isNew
      ? 'Completá los datos del proveedor y cargá los ítems con sus impuestos y descuentos.'
      : `Proveedor: <strong>${esc(orden.proveedor_nombre || '-')}</strong> · Fecha: <strong>${esc(fmtDate(orden.fecha))}</strong>${orden.origen_tipo ? ` · Origen: <strong>${esc(orden.origen_tipo)} #${orden.origen_id || ''}</strong>` : ''}`,
    statusbar: {
      actions,
      steps: ocSteps,
      currentStep: isNew ? 'Borrador' : (orden.estado === ESTADOS_OC.RECIBIDA_PARCIAL ? 'Enviada' : orden.estado),
    },
    kpis: [],
    record: orden,
    sheet: {
      footerHtml: isNew ? `${cabeceraHtml}${itemsCardHtml}` : cabeceraHtml,
      tabs: isNew ? [] : [
        { id: 'items', label: 'Ítems de la Orden', badge: lineas.length, html: itemsCardHtml },
      ],
    },
    meta: isNew ? null : {
      entidadTipo: 'orden_compra',
      entidadId: id,
      titulo: `Orden de Compra ${orden.numero}`,
      record: orden,
    },
    onAfterMount: () => {
      if (editable) {
        mountCombobox(root.querySelector('#oc-prov-combo'), {
          name: 'proveedor_id',
          required: true,
          value: orden.proveedor_id ? String(orden.proveedor_id) : '',
          placeholder: 'Buscar o crear proveedor...',
          items: (proveedores || []).filter(p => Number(p.es_proveedor_a_definir) !== 1).map(p => ({ value: String(p.id), label: p.nombre, sublabel: p.cuit || '', raw: p })),
          detailRoute: '/contactos/:id',
          onSelect: (it) => { orden.proveedor_id = it ? Number(it.value) : ''; },
          onCreate: async (q) => {
            const created = await quickCreateProveedor(q);
            if (created) {
              proveedores.push(created.raw);
              orden.proveedor_id = Number(created.value);
            }
            return created;
          },
        });
      }
      const sheetHost = root.querySelector('#oc-det-lines-sheet');
      const totalsHost = root.querySelector('#oc-det-totals-host');
      const formCabecera = root.querySelector('#form-oc-cabecera');
      const prodOpts = (productos || []).map(toProductoOption);

      const refreshTotals = () => {
        if (totalsHost) totalsHost.innerHTML = renderDocTotalsBlock(computeMultiTaxDocTotals(lineas, impMap));
      };

      const consolidarLineasOCVista = () => {
        let cambio = false;
        const vistos = new Map();
        for (let i = 0; i < lineas.length; i++) {
          const l = lineas[i];
          if (!l.producto_id) continue;
          const clave = [
            l.producto_id,
            l.presentacion_id || '',
            l.udm || 'unidades',
            Number(l.precio_unitario || 0),
            Number(l.descuento_pct || 0),
            parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json).slice().sort((a, b) => a - b).join(','),
          ].join('|');
          const previa = vistos.get(clave);
          if (!previa) {
            vistos.set(clave, l);
            continue;
          }
          previa.cantidad = Number((Number(previa.cantidad || 0) + Number(l.cantidad || 0)).toFixed(4));
          lineas.splice(i, 1);
          i -= 1;
          cambio = true;
        }
        return cambio;
      };

      const renderLinesSheet = () => {
        if (!sheetHost) return;
        renderSpreadsheetTable(sheetHost, {
          rows: lineas,
          onRowReorder: editable ? async (ordered) => {
            lineas.splice(0, lineas.length, ...ordered);
            lineas.forEach((l, i) => { l.orden = (i + 1) * 10; });
            if (!isNew) {
              try {
                await api(`/api/ordenes-compra/${id}/lineas-orden`, { method: 'PUT', body: JSON.stringify({ ids: ordered.map(l => l.id).filter(Boolean) }) });
              } catch (err) {
                toast(err.message, true);
              }
            }
          } : null,
          emptyText: 'Sin ítems en esta orden de compra.',
          compact: true,
          ...(editable ? {
            defaultNewRow: () => ({
              producto_id: '',
              producto_nombre: '',
              descripcion: '',
              cantidad: 1,
              udm: 'unidades',
              precio_unitario: 0,
              descuento_pct: 0,
              impuestos_ids: defaultIvaImp ? [String(defaultIvaImp.id)] : [],
              alicuota_iva: defaultIvaImp ? Number(defaultIvaImp.alicuota) : 21,
            }),
            onCreateRow: async ({ row }) => {
              if (!row.producto_id && !String(row.descripcion || '').trim()) return false;
              const impIds = parseImpuestosIds(row.impuestos_ids);
              if (isNew) {
                lineas.push({
                  id: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  producto_id: row.producto_id ? Number(row.producto_id) : null,
                  producto_nombre: row.producto_nombre || '',
                  descripcion: String(row.descripcion || '').trim(),
                  cantidad: Math.max(0, Number(row.cantidad || 1)),
                  udm: row.udm || 'unidades',
                  precio_unitario: Math.max(0, Number(row.precio_unitario || 0)),
                  descuento_pct: Math.max(0, Math.min(100, Number(row.descuento_pct || 0))),
                  impuestos_ids: impIds,
                  alicuota_iva: impIds.reduce((s, iid) => s + Number(impMap.get(iid)?.alicuota || 0), 0),
                });
                consolidarLineasOCVista();
                refreshTotals();
                renderLinesSheet();
                return false;
              }
              try {
                await api(`/api/ordenes-compra/${id}/lineas`, {
                  method: 'POST',
                  body: JSON.stringify({
                    ...row,
                    impuestos_ids: impIds,
                  }),
                });
                toast('Ítem agregado a la OC');
                await renderOrdenCompraDetalleView({ id });
                return false;
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            },
          } : {}),
          columns: [
            {
              key: 'producto_id',
              label: 'Producto / Insumo',
              type: 'combobox',
              editable: () => editable,
              placeholder: 'Buscar por nombre, SKU o cód. barras...',
              options: prodOpts,
              onPickItem: async (l, p) => {
                if (!p) return;
                l.producto_id = p.id;
                l.producto_nombre = p.nombre;
                l.sku = p.sku || l.sku || '';
                l.codigo_barras = p.codigo_barras || l.codigo_barras || '';
                l.descripcion = p.nombre;
                l.udm = p.udm || 'unidades';
                const prodImpIds = parseImpuestosIds(p.impuestos_compra_json);
                if (prodImpIds.length > 0) {
                  l.impuestos_ids = prodImpIds.map(String);
                } else if (defaultIvaImp) {
                  l.impuestos_ids = [String(defaultIvaImp.id)];
                }
                const provId = formCabecera?.querySelector('[name="proveedor_id"]')?.value || orden.proveedor_id;
                let resolvedPrice = Number(p.costo || p.precio || 0);
                if (provId) {
                  try {
                    let res = await api(`/api/producto-proveedores/resolver?contacto_id=${provId}&producto_id=${p.id}&cantidad=${Number(l.cantidad || 1)}&precio_base=${resolvedPrice}${l.presentacion_id ? `&presentacion_id=${l.presentacion_id}` : ''}`);
                    const minQ = Math.max(1, Number(res?.cantidad_minima || 1));
                    const mult = Math.max(1, Number(res?.multiplo_compra || 1));
                    l._min_compra = minQ;
                    l._multiplo_compra = mult;
                    l._presentaciones = res?.presentaciones || [];
                    if (res?.tarifa_id || res?.presentacion) {
                      l.presentacion_id = res.presentacion_id;
                      l.presentacion_denominacion = res.presentacion_denominacion;
                      l.cantidad_paquete = res.cantidad_paquete;
                      l.cantidad_paquetes = res.cantidad_paquetes;
                      l.precio_paquete = res.precio_paquete;
                    }
                    const targetQty = (res?.tarifa_id && Number(res.cantidad_normalizada) > 0)
                      ? Number(res.cantidad_normalizada)
                      : normalizeQtyToPurchaseRule(l.cantidad || 1, minQ, mult);
                    if (targetQty > Number(l.cantidad || 1)) {
                      l.cantidad = targetQty;
                      res = await api(`/api/producto-proveedores/resolver?contacto_id=${provId}&producto_id=${p.id}&cantidad=${l.cantidad}&precio_base=${resolvedPrice}${l.presentacion_id ? `&presentacion_id=${l.presentacion_id}` : ''}`);
                      l._presentaciones = res?.presentaciones || l._presentaciones;
                    }
                    if (res && res.origen !== 'costo_catalogo' && res.precio_unitario !== undefined) resolvedPrice = Number(res.precio_unitario);
                    else if (res?.precio_minimo_regla !== null && res?.precio_minimo_regla !== undefined) resolvedPrice = Number(res.precio_minimo_regla);
                  } catch { /* fallback to product cost */ }
                }
                l.precio_unitario = resolvedPrice;
              },
              render: l => (l.producto_nombre ? productoCellHtml({ nombre: l.producto_nombre, sku: l.sku || '', codigo_barras: l.codigo_barras || '' }) : '<span class="muted">Seleccionar...</span>'),
            },
            {
              key: 'descripcion',
              label: 'Descripción',
              type: 'text',
              editable: () => editable,
            },
            {
              key: 'cantidad',
              label: 'Cantidad',
              type: 'number',
              min: 0.01,
              step: 0.01,
              align: 'right',
              editable: () => editable,
              parse: v => Math.max(0, Number(v) || 0),
            },
            {
              key: 'presentacion_id',
              label: 'Presentación',
              type: 'select',
              nowrap: true,
              editable: () => editable,
              options: (row) => {
                const opts = [{ value: '', label: 'Por unidad' }];
                for (const pr of (row._presentaciones || [])) opts.push({ value: String(pr.id), label: `${pr.denominacion} x${pr.cantidad_paquete}` });
                if (row.presentacion_id && !(row._presentaciones || []).some(pr => String(pr.id) === String(row.presentacion_id))) {
                  opts.push({ value: String(row.presentacion_id), label: `${row.presentacion_denominacion || 'Presentación'} x${row.cantidad_paquete || 1}` });
                }
                return opts;
              },
              getValue: (l) => (l.presentacion_id ? String(l.presentacion_id) : ''),
              parse: (v) => (v ? Number(v) : null),
              render: (l) => l.presentacion_denominacion ? esc(l.presentacion_denominacion) : '<span class="muted">Por unidad</span>',
            },
            {
              key: 'udm',
              label: 'UdM',
              type: 'select',
              nowrap: true,
              editable: () => editable,
              options: (row) => buildUdmOptionsForRow(row, prodMap, unidades, 'unidades'),
              render: l => `<span class="badge badge-muted">${esc(l.udm || 'unidades')}</span>`,
            },
            {
              key: 'precio_unitario',
              label: 'Precio Unit.',
              type: 'number',
              min: 0,
              step: 0.01,
              align: 'right',
              editable: () => editable,
              parse: v => Math.max(0, Number(v) || 0),
              render: l => fmtMoney(l.precio_unitario || 0),
            },
            {
              key: 'impuestos_ids',
              label: 'Impuestos',
              type: 'chips',
              placeholder: 'Sin impuestos...',
              editable: () => editable,
              options: impOptions,
              getValue: l => parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json).map(String),
              render: l => {
                const ids = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
                if (!ids.length) {
                  return Number(l.alicuota_iva || 0) > 0
                    ? `<span class="badge badge-muted">${Number(l.alicuota_iva)}%</span>`
                    : '<span class="muted">-</span>';
                }
                return ids.map(iid => {
                  const imp = impMap.get(iid);
                  const txt = imp ? `${imp.nombre} ${imp.alicuota}%` : `#${iid}`;
                  return `<span class="badge badge-muted sx-4aa43e">${esc(txt)}</span>`;
                }).join('');
              },
            },
            {
              key: 'descuento_pct',
              label: 'Dto. %',
              type: 'number',
              min: 0,
              max: 100,
              step: 0.01,
              align: 'right',
              editable: () => editable,
              parse: v => Math.max(0, Math.min(100, Number(v) || 0)),
              render: l => (Number(l.descuento_pct || 0) > 0 ? `${Number(l.descuento_pct)}%` : '<span class="muted">0%</span>'),
            },
            {
              key: 'subtotal',
              label: 'Subtotal',
              align: 'right',
              editable: () => false,
              render: l => `<strong>${fmtMoney(calcLineNet(l))}</strong>`,
            },
          ],
          onCellChange: async ({ row, key, value }) => {
            let finalValue = value;
            if (key === 'presentacion_id') {
              const provIdPres = formCabecera?.querySelector('[name="proveedor_id"]')?.value || orden.proveedor_id;
              if (provIdPres && row.producto_id) {
                try {
                  const pr = await api(`/api/producto-proveedores/resolver?contacto_id=${provIdPres}&producto_id=${row.producto_id}&cantidad=${Number(row.cantidad || 1)}${value ? `&presentacion_id=${value}` : ''}`);
                  if (pr && (pr.tarifa_id || pr.presentacion)) {
                    row._presentaciones = pr.presentaciones || [];
                    row.cantidad = pr.cantidad_normalizada;
                    row.precio_unitario = pr.precio_unitario;
                    row.presentacion_id = pr.presentacion_id;
                    row.presentacion_denominacion = pr.presentacion_denominacion;
                    row.cantidad_paquete = pr.cantidad_paquete;
                    row.cantidad_paquetes = pr.cantidad_paquetes;
                    row.precio_paquete = pr.precio_paquete;
                    finalValue = pr.presentacion_id;
                    toast('Presentación aplicada: cantidad y precio re-resueltos');
                  }
                } catch {}
              }
            }
            if (key === 'cantidad') {
              const provId = formCabecera?.querySelector('[name="proveedor_id"]')?.value || orden.proveedor_id;
              if (provId && row.producto_id && (!row._min_compra || !row._multiplo_compra)) {
                try {
                  const res = await api(`/api/producto-proveedores/resolver?contacto_id=${provId}&producto_id=${row.producto_id}&cantidad=${Number(value || 1)}`);
                  row._min_compra = Math.max(1, Number(res?.cantidad_minima || 1));
                  row._multiplo_compra = Math.max(1, Number(res?.multiplo_compra || 1));
                } catch {}
              }
              const minQ = Math.max(1, Number(row._min_compra || 1));
              const mult = Math.max(1, Number(row._multiplo_compra || 1));
              if (minQ > 1 || mult > 1) {
                const normQty = normalizeQtyToPurchaseRule(value, minQ, mult);
                if (normQty !== Number(value)) {
                  finalValue = normQty;
                  row.cantidad = normQty;
                  toast(mult > 1
                    ? `Cantidad ajustada a múltiplo de ${mult} (mínimo ${minQ})`
                    : `Cantidad ajustada al mínimo del proveedor (${minQ})`);
                }
              }
            }
            if (isNew) {
              row[key] = key === 'impuestos_ids' ? parseImpuestosIds(finalValue) : finalValue;
              if (['producto_id', 'precio_unitario', 'descuento_pct', 'impuestos_ids', 'presentacion_id'].includes(key) && consolidarLineasOCVista()) {
                refreshTotals();
                renderLinesSheet();
                return;
              }
              refreshTotals();
              return;
            }
            try {
              const payload = key === 'impuestos_ids'
                ? { impuestos_ids: parseImpuestosIds(finalValue) }
                : key === 'producto_id'
                  ? {
                      producto_id: row.producto_id ? Number(row.producto_id) : null,
                      descripcion: row.descripcion,
                      cantidad: Number(row.cantidad || 1),
                      udm: row.udm,
                      precio_unitario: Number(row.precio_unitario || 0),
                      impuestos_ids: parseImpuestosIds(row.impuestos_ids),
                    }
                  : { [key]: finalValue };
              await api(`/api/ordenes-compra/lineas/${row.id}`, {
                method: 'PUT',
                body: JSON.stringify(payload),
              });
              toast('Línea actualizada');
              await renderOrdenCompraDetalleView({ id });
            } catch (err) {
              toast(err.message, true);
              throw err;
            }
          },
          canDeleteRow: l => editable && !l.__isNew,
          onDeleteRow: async (l, idx) => {
            if (isNew) {
              lineas.splice(idx, 1);
              refreshTotals();
              renderLinesSheet();
              return;
            }
            if (!(await showConfirmModal('¿Quitar este ítem de la Orden de Compra?'))) return;
            try {
              await api(`/api/ordenes-compra/lineas/${l.id}`, { method: 'DELETE' });
              toast('Ítem quitado');
              await renderOrdenCompraDetalleView({ id });
            } catch (err) { toast(err.message, true); }
          },
        });
      };

      renderLinesSheet();

      if (editable && sheetHost?.parentNode && !sheetHost.parentNode.querySelector('[data-scan-input]')) {
        const wrapScan = document.createElement('div');
        wrapScan.className = 'mb-sm';
        wrapScan.innerHTML = '<input type="search" data-scan-input placeholder="Escanear código de barras, SKU o lote para sumar ítem (Enter)..." autocomplete="off" />';
        sheetHost.parentNode.insertBefore(wrapScan, sheetHost);
        mountBarcodeInput(wrapScan.querySelector('[data-scan-input]'), {
          onScan: async (code) => {
            const q = code.toLowerCase();
            let found = (productos || []).find(p =>
              String(p.codigo_barras || '').trim().toLowerCase() === q
              || String(p.sku || '').trim().toLowerCase() === q);
            if (!found) {
              try {
                const qs = await api(`/api/stock-quants?search=${encodeURIComponent(code)}&pageSize=50`);
                const arr = Array.isArray(qs) ? qs : (qs?.items || []);
                const qf = arr.find(qu => String(qu.lote || qu.lote_codigo || '').trim().toLowerCase() === q && Number(qu.cantidad) > 0);
                if (qf) found = (productos || []).find(p => String(p.id) === String(qf.producto_id));
              } catch { /* sigue el aviso de no encontrado */ }
            }
            if (!found) {
              toast(`Producto no encontrado para código "${code}"`, true);
              return;
            }
            const existente = lineas.find(l => String(l.producto_id) === String(found.id));
            if (existente) {
              existente.cantidad = Number(existente.cantidad || 0) + 1;
              if (isNew) {
                consolidarLineasOCVista();
                refreshTotals();
                renderLinesSheet();
                toast(`+1 ${found.nombre}`);
              } else {
                try {
                  await api(`/api/ordenes-compra/lineas/${existente.id}`, {
                    method: 'PUT',
                    body: JSON.stringify({ cantidad: existente.cantidad }),
                  });
                  toast(`+1 ${found.nombre}`);
                  await renderOrdenCompraDetalleView({ id });
                } catch (err) { toast(err.message, true); }
              }
              return;
            }
            if (isNew) {
              lineas.push({
                id: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                producto_id: found.id,
                producto_nombre: found.nombre || '',
                descripcion: found.nombre || '',
                cantidad: 1,
                udm: found.udm || 'unidades',
                precio_unitario: Number(found.costo || found.precio || 0),
                descuento_pct: 0,
                impuestos_ids: defaultIvaImp ? [String(defaultIvaImp.id)] : [],
                alicuota_iva: defaultIvaImp ? Number(defaultIvaImp.alicuota) : 21,
              });
              consolidarLineasOCVista();
              refreshTotals();
              renderLinesSheet();
              toast(`+1 ${found.nombre}`);
            } else {
              try {
                await api(`/api/ordenes-compra/${id}/lineas`, {
                  method: 'POST',
                  body: JSON.stringify({
                    producto_id: found.id,
                    descripcion: found.nombre || '',
                    cantidad: 1,
                    udm: found.udm || 'unidades',
                    precio_unitario: Number(found.costo || found.precio || 0),
                    impuestos_ids: defaultIvaImp ? [String(defaultIvaImp.id)] : [],
                  }),
                });
                toast(`+1 ${found.nombre}`);
                await renderOrdenCompraDetalleView({ id });
              } catch (err) { toast(err.message, true); }
            }
          },
        });
      }

      formCabecera?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(formCabecera);
        const body = {
          proveedor_id: fd.get('proveedor_id') ? Number(fd.get('proveedor_id')) : null,
          fecha: fd.get('fecha'),
          fecha_entrega_est: fd.get('fecha_entrega_est') || '',
          observaciones: fd.get('observaciones') || '',
        };
        if (!body.proveedor_id) {
          toast('Seleccioná un proveedor', true);
          return;
        }
        try {
          if (isNew) {
            body.lineas = lineas.map(l => ({
              producto_id: l.producto_id || null,
              descripcion: l.descripcion || '',
              cantidad: Number(l.cantidad || 1),
              udm: l.udm || 'unidades',
              precio_unitario: Number(l.precio_unitario || 0),
              descuento_pct: Number(l.descuento_pct || 0),
              impuestos_ids: parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json),
            }));
            const res = await api('/api/ordenes-compra', {
              method: 'POST',
              body: JSON.stringify(body),
            });
            toast('Orden de Compra creada');
            navigate(`/ordenes-compra/${res.id}`);
          } else {
            await api(`/api/ordenes-compra/${id}`, {
              method: 'PUT',
              body: JSON.stringify(body),
            });
            toast('Cabecera actualizada');
            await renderOrdenCompraDetalleView({ id });
          }
        } catch (err) {
          toast(err.message, true);
        }
      });
    },
  });
}
