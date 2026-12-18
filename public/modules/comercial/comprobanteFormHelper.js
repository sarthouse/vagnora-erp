import { api, toast } from '../../lib/api.js';
import { esc, fmtMoney, productoCellHtml, renderPuntoVentaOptions, bindPuntoVentaSeq, bindCuentaMetodoSync } from '../../lib/format.js';
import { mountCombobox } from '../../lib/autocomplete.js';
import { mountBarcodeInput } from '../../lib/barcodeScanner.js';
import { toProductoOption } from '../inventario/components/quickCreateProducto.js';
import { renderDataTable, renderSpreadsheetTable, showConfirmModal } from '../../lib/engine/index.js';
import {
  parseImpuestosIds,
  calcLineNet,
  calcDocumentTotals,
  computeMultiTaxDocTotals,
  renderDocTotalsBlock,
} from './taxHelper.js';

/**
 * Ejecuta una acción asíncrona bloqueando el botón para evitar doble envío.
 */
export async function withButtonLock(btn, loadingText, fn) {
  if (!btn) return fn();
  if (btn.disabled) return;
  const origText = btn.textContent;
  btn.disabled = true;
  if (loadingText) btn.textContent = loadingText;
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

/**
 * Construye metadatos de catálogo de impuestos para comprobantes comerciales.
 */
export function buildUdmOptionsForRow(row, prodMap, unidades = [], udmDefault = 'unidades') {
  const active = (unidades || []).filter(u => Number(u.activo) !== 0);
  const prod = row?.producto_id ? prodMap?.get(String(row.producto_id)) : null;
  const baseUdm = prod?.udm || row?.udm || udmDefault;
  const baseObj = active.find(u => u.nombre === baseUdm);
  const list = baseObj?.grupo
    ? active.filter(u => u.grupo === baseObj.grupo)
    : active;
  const opts = list.map(u => ({ value: u.nombre, label: u.nombre }));
  if (row?.udm && !opts.some(o => o.value === row.udm)) {
    opts.unshift({ value: row.udm, label: row.udm });
  }
  return opts.length ? opts : [{ value: baseUdm, label: baseUdm }];
}

export function buildComprobanteCatalogMeta(impuestosConfig = [], defaultIva = 21, { aplicaA = null } = {}) {
  const impCatalogList = (impuestosConfig || []).map(i => ({ ...i, alicuota: Number(i.alicuota_defecto ?? 0) }));
  const impCatalogMap = new Map(impCatalogList.map(i => [Number(i.id), i]));
  const impCatalogOptions = impCatalogList.map(i => ({ value: String(i.id), label: `${i.nombre} (${i.alicuota}%)` }));
  const otrosImpuestosConfig = (impuestosConfig || []).filter(ic => (
    ic.tipo !== 'iva'
    && ic.tipo !== 'retencion'
    && (!aplicaA || !ic.aplica_a || ic.aplica_a === 'ambos' || ic.aplica_a === aplicaA)
  ));
  const defaultIvaImp = impCatalogList.find(i => i.tipo === 'iva' && Number(i.alicuota) === defaultIva)
    || impCatalogList.find(i => i.tipo === 'iva')
    || null;
  return { impCatalogList, impCatalogMap, impCatalogOptions, otrosImpuestosConfig, defaultIvaImp };
}

/**
 * Calcula y renderiza el bloque unificado de totales (con soporte opcional de Margen).
 */
export function syncComprobanteTotals(hostEl, lineas, impCatalogMap, {
  extraImpuestos = [],
  noIva = false,
  calcMargen = false,
  prodMap = null,
} = {}) {
  const totals = computeMultiTaxDocTotals(lineas, impCatalogMap, {
    extraImpuestos,
    noIva,
    calcMargen,
    prodMap,
  });
  if (hostEl) hostEl.innerHTML = renderDocTotalsBlock(totals);
  return totals;
}

/**
 * Monta el combobox de cliente o proveedor con creación rápida.
 */
export function mountComprobanteContactoCombo(container, {
  name,
  value,
  placeholder = 'Buscar o crear...',
  contactos = [],
  onSelect,
  quickCreateFn,
  onCreated,
} = {}) {
  if (!container) return;
  mountCombobox(container, {
    name,
    required: true,
    value,
    placeholder,
    items: contactos.map(c => ({ value: String(c.id), label: c.nombre, sublabel: c.cuit || c.localidad || '', raw: c })),
    getDetailUrl: (it) => `/contactos/${it.value}`,
    onSelect,
    onCreate: async (q) => {
      const created = await quickCreateFn(q);
      if (created) {
        contactos.push(created.raw);
        onCreated?.(created);
      }
      return created;
    },
  });
}

/**
 * Monta la grilla editable de ítems de comprobante (sheetEngine) con chips de impuestos y Dto. %.
 */
export function normalizeQtyToPurchaseRule(qty, minQty = 1, mult = 1) {
  const m = Math.max(1, Number(mult) || 1);
  const min = Math.max(1, Number(minQty) || 1);
  const base = Math.max(min, Number(qty) || 0);
  if (m <= 1) return base;
  return Math.ceil(base / m) * m;
}

export function mountComprobanteLinesSheet(hostEl, {
  lineas,
  productos = [],
  prodMap,
  impCatalogMap,
  impCatalogOptions,
  defaultIva = 21,
  defaultIvaImp = null,
  editable = true,
  noIva = false,
  udmDefault = 'unidades',
  unidades = [],
  extraColumnsAfterDesc = [],
  onPickProducto,
  onCantidadChange,
  onPresentacionChange,
  onTotalsChange,
  docId = null,
  reorderEndpoint = null,
}) {
  if (!hostEl) return;
  const prodMapLocal = prodMap || new Map((productos || []).map(p => [String(p.id), p]));
  const prodItems = () => productos.map(toProductoOption);
  const newEmptyRow = () => ({
    producto_id: '',
    descripcion: '',
    lote: '',
    fecha_vencimiento: '',
    cantidad: 1,
    udm: udmDefault,
    precio_unitario: 0,
    descuento_pct: 0,
    impuestos_ids: defaultIvaImp ? [String(defaultIvaImp.id)] : [],
    alicuota_iva: defaultIva,
    subtotal: 0,
  });

  const consolidarLineasDuplicadas = () => {
    let cambio = false;
    const vistos = new Map();
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      if (!l.producto_id) continue;
      const clave = [
        l.producto_id,
        l.lote_id || '',
        String(l.lote || '').trim().toLowerCase(),
        l.presentacion_id || '',
        l.udm || '',
        Number(l.precio_unitario || 0),
        Number(l.descuento_pct || 0),
        parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json).slice().sort((a, b) => a - b).join(','),
      ].join('|');
      const primera = vistos.get(clave);
      if (!primera) {
        vistos.set(clave, l);
        continue;
      }
      primera.cantidad = Number((Number(primera.cantidad || 0) + Number(l.cantidad || 0)).toFixed(4));
      primera.subtotal = Number(calcLineNet(primera).toFixed(2));
      lineas.splice(i, 1);
      i -= 1;
      cambio = true;
    }
    return cambio;
  };

  const redraw = () => {
    renderSpreadsheetTable(hostEl, {
      rows: lineas,
      compact: true,
      onRowReorder: editable ? async (ordered) => {
        lineas.splice(0, lineas.length, ...ordered);
        lineas.forEach((l, i) => { l.orden = (i + 1) * 10; });
        onTotalsChange?.();
        if (docId && reorderEndpoint) {
          try {
            await api(reorderEndpoint, { method: 'PUT', body: JSON.stringify({ ids: ordered.map(l => l.id).filter(Boolean) }) });
          } catch (err) {
            toast(err.message, true);
          }
        }
      } : null,
      showDirty: false,
      columns: [
        {
          key: 'producto_id',
          label: 'Producto',
          type: 'combobox',
          editable: () => editable,
          placeholder: 'Buscar producto...',
          options: prodItems,
          render: (l) => {
            const p = prodMap.get(String(l.producto_id));
            return p ? productoCellHtml(p) : '<span class="muted">Seleccionar...</span>';
          },
          onPickItem: async (l, p) => {
            if (!p) return;
            await onPickProducto?.(l, p);
          },
        },
        {
          key: 'descripcion',
          label: 'Descripción',
          type: 'text',
          editable: () => editable,
          recomputeOnRowChange: true,
        },
        ...extraColumnsAfterDesc,
        {
          key: 'lote',
          label: 'Lote',
          type: 'text',
          width: 110,
          editable: () => editable,
          placeholder: 'Lote...',
        },
        {
          key: 'fecha_vencimiento',
          label: 'Venc. lote',
          type: 'date',
          width: 125,
          editable: () => editable,
        },
        {
          key: 'cantidad',
          label: 'Cant.',
          type: 'number',
          step: 0.01,
          min: 0,
          align: 'right',
          editable: () => editable,
          parse: (v) => Math.max(0, Number(v) || 0),
        },
        {
          key: 'udm',
          label: 'Unidad',
          type: 'select',
          nowrap: true,
          editable: () => editable,
          options: (row) => buildUdmOptionsForRow(row, prodMapLocal, unidades, udmDefault),
          render: (l) => `<span class="badge badge-muted">${esc(l.udm || udmDefault)}</span>`,
        },
        {
          key: 'precio_unitario',
          label: 'Precio',
          type: 'number',
          step: 0.01,
          min: 0,
          align: 'right',
          editable: () => editable,
          recomputeOnRowChange: true,
          parse: (v) => Math.max(0, Number(v) || 0),
          render: (l) => fmtMoney(l.precio_unitario),
        },
        {
          key: 'impuestos_ids',
          label: 'Impuestos',
          type: 'chips',
          placeholder: 'Sin impuestos...',
          editable: () => editable,
          recomputeOnRowChange: true,
          options: impCatalogOptions,
          getValue: (l) => parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json).map(String),
          render: (l) => {
            const ids = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
            if (!ids.length) return '<span class="muted">-</span>';
            return ids.map(iid => {
              const imp = impCatalogMap.get(iid);
              return `<span class="badge badge-muted sx-4aa43e">${esc(imp ? `${imp.nombre} ${imp.alicuota}%` : `#${iid}`)}</span>`;
            }).join('');
          },
        },
        {
          key: 'descuento_pct',
          label: 'Dto. %',
          type: 'number',
          step: 0.01,
          min: 0,
          max: 100,
          align: 'right',
          editable: () => editable,
          recomputeOnRowChange: true,
          parse: (v) => Math.max(0, Math.min(100, Number(v) || 0)),
          render: (l) => (Number(l.descuento_pct || 0) > 0 ? `${Number(l.descuento_pct)}%` : '<span class="muted">0%</span>'),
        },
        {
          key: 'subtotal',
          label: 'Subtotal',
          type: 'readonly',
          align: 'right',
          nowrap: true,
          render: (l) => `<strong>${fmtMoney(calcLineNet(l))}</strong>`,
        },
      ],
      ...(editable ? {
        defaultNewRow: newEmptyRow,
        onCreateRow: ({ row }) => {
          if (!row.producto_id && !String(row.descripcion || '').trim()) return false;
          const { __isNew, ...cleanRow } = row;
          cleanRow.subtotal = Number(calcLineNet(cleanRow).toFixed(2));
          lineas.push(cleanRow);
          consolidarLineasDuplicadas();
          onTotalsChange?.();
          redraw();
          return false;
        },
        onDeleteRow: (_row, idx) => {
          lineas.splice(idx, 1);
          redraw();
          onTotalsChange?.();
        },
      } : {}),
      onCellChange: async ({ rowIndex, key }) => {
        const row = lineas[rowIndex];
        if (row) {
          if (key === 'presentacion_id' && typeof onPresentacionChange === 'function') {
            const changed = await onPresentacionChange(row, rowIndex);
            if (changed === 'redraw') {
              row.subtotal = Number(calcLineNet(row).toFixed(2));
              onTotalsChange?.(rowIndex);
              redraw();
              return;
            }
          }
          if (key === 'cantidad' && typeof onCantidadChange === 'function') {
            const changed = await onCantidadChange(row, rowIndex);
            if (changed === 'redraw') {
              row.subtotal = Number(calcLineNet(row).toFixed(2));
              onTotalsChange?.(rowIndex);
              redraw();
              return;
            }
          }
          if (key === 'impuestos_ids') {
            const ids = parseImpuestosIds(row.impuestos_ids);
            const ivaChip = ids.map(id => impCatalogMap.get(id)).find(imp => imp?.tipo === 'iva');
            row.alicuota_iva = ivaChip ? Number(ivaChip.alicuota ?? ivaChip.alicuota_defecto ?? 0) : 0;
          }
          row.subtotal = Number(calcLineNet(row).toFixed(2));
        }
        if (['producto_id', 'lote', 'presentacion_id', 'precio_unitario', 'descuento_pct', 'impuestos_ids'].includes(key) && consolidarLineasDuplicadas()) {
          onTotalsChange?.(rowIndex);
          redraw();
          return;
        }
        onTotalsChange?.(rowIndex);
      },
    });
  };

  // Escaneo de ítems: input dedicado sobre la grilla (reconoce primero el
  // producto por código/SKU exacto y lo suma o crea la línea)
  if (editable && hostEl.parentNode && !hostEl.parentNode.querySelector('[data-scan-input]')) {
    const wrap = document.createElement('div');
    wrap.className = 'mb-sm';
    wrap.innerHTML = '<input type="search" data-scan-input placeholder="Escanear código de barras o SKU para sumar ítem (Enter)..." autocomplete="off" />';
    hostEl.parentNode.insertBefore(wrap, hostEl);
    mountBarcodeInput(wrap.querySelector('[data-scan-input]'), {
      onScan: async (code) => {
        const q = code.toLowerCase();
        let found = (productos || []).find(p =>
          String(p.codigo_barras || '').trim().toLowerCase() === q
          || String(p.sku || '').trim().toLowerCase() === q);
        let loteCodigo = '';
        let loteId = '';
        if (!found) {
          try {
            const qs = await api(`/api/stock-quants?search=${encodeURIComponent(code)}&pageSize=50`);
            const arr = Array.isArray(qs) ? qs : (qs?.items || []);
            const qf = arr.find(qu => String(qu.lote || qu.lote_codigo || '').trim().toLowerCase() === q && Number(qu.cantidad) > 0);
            if (qf) {
              found = (productos || []).find(p => String(p.id) === String(qf.producto_id));
              loteCodigo = qf.lote || qf.lote_codigo || '';
              loteId = qf.lote_id || '';
            }
          } catch { /* sin lote reconocido sigue el aviso de no encontrado */ }
        }
        if (!found) {
          toast(`Producto no encontrado para código "${code}"`, true);
          return;
        }
        let rowIdx = loteCodigo
          ? lineas.findIndex(l => String(l.producto_id) === String(found.id)
            && (String(l.lote || '').trim().toLowerCase() === loteCodigo.toLowerCase()
              || (loteId && String(l.lote_id) === String(loteId))))
          : lineas.findIndex(l => String(l.producto_id) === String(found.id));
        if (rowIdx >= 0) {
          const row = lineas[rowIdx];
          if (loteCodigo && !row.lote) {
            row.lote = loteCodigo;
            row.lote_id = loteId || row.lote_id || '';
          }
          row.cantidad = Number(row.cantidad || 0) + 1;
          row.subtotal = Number(calcLineNet(row).toFixed(2));
          toast(`+1 ${found.nombre}`);
        } else {
          let row = lineas.find(l => !l.producto_id);
          if (!row) {
            row = newEmptyRow();
            lineas.push(row);
          }
          rowIdx = lineas.indexOf(row);
          row.producto_id = String(found.id);
          row.descripcion = found.nombre;
          row.udm = found.udm || udmDefault;
          if (loteCodigo) {
            row.lote = loteCodigo;
            row.lote_id = loteId || '';
          }
          await onPickProducto?.(row, found);
          if (loteCodigo && !row.lote) row.lote = loteCodigo;
          row.subtotal = Number(calcLineNet(row).toFixed(2));
          toast(`+1 ${found.nombre}`);
        }
        consolidarLineasDuplicadas();
        onTotalsChange?.(rowIdx);
        redraw();
      },
    });
  }

  redraw();
  return redraw;
}

/**
 * Monta la sección de percepciones/retenciones sin tablas HTML manuales.
 */
export function mountGlobalImpuestosSection(hostEl, {
  impuestos,
  otrosImpuestosConfig = [],
  editable = true,
  aplicaA = 'ventas',
  getContactoId,
  getLineas,
  getCaracter,
  getTipoComprobante,
  onSyncHeader,
  onTotalsChange,
  onRedraw,
}) {
  if (!hostEl) return;

  const globalImpOptions = (otrosImpuestosConfig || []).filter(ic => (
    ic.tipo !== 'iva'
    && ic.tipo !== 'retencion'
    && (!aplicaA || !ic.aplica_a || ic.aplica_a === 'ambos' || ic.aplica_a === aplicaA)
  ));

  hostEl.innerHTML = `
    <div class="card-header">
      <span>Percepciones y Otros Impuestos</span>
      ${editable ? `
        <div class="flex-row-md">
          <button type="button" class="btn btn-sm btn-sugerir-iibb">Sugerir IIBB</button>
        </div>
      ` : ''}
    </div>
    <div class="global-imp-sheet"></div>
  `;

  const impComboOpts = globalImpOptions.map(ic => ({
    value: String(ic.id),
    label: `${ic.nombre} (${Number(ic.alicuota_defecto || 0)}%)`,
    sublabel: ic.tipo,
    raw: ic,
  }));

  const recalcImpRow = (row, changedKey) => {
    if (!row) return;
    if (changedKey === 'monto') {
      if (row.base_calculo !== 'fijo' && Number(row.base || 0) > 0) {
        row.alicuota = Number(((Number(row.monto || 0) / Number(row.base)) * 100).toFixed(4));
      }
      return;
    }
    if (row.base_calculo === 'fijo') {
      if (changedKey === 'alicuota') row.monto = Number(row.alicuota || 0);
      return;
    }
    row.monto = Number((((Number(row.base) || 0) * (Number(row.alicuota) || 0)) / 100).toFixed(2));
  };

  const applyImpConfigToRow = (row, cfg) => {
    if (!cfg) return;
    const t = calcDocumentTotals(getLineas(), impuestos, getCaracter(), getTipoComprobante());
    const base = cfg.base_calculo === 'total' ? Number((t.neto + t.ivaTotal).toFixed(2)) : cfg.base_calculo === 'fijo' ? 0 : t.neto;
    const alic = Number(cfg.alicuota_defecto || 0);
    row.impuesto_id = cfg.id;
    row.nombre = cfg.nombre;
    row.tipo = cfg.tipo;
    row.base_calculo = cfg.base_calculo || 'neto';
    row.base = base;
    row.alicuota = alic;
    row.monto = cfg.base_calculo === 'fijo' ? alic : Number((base * alic / 100).toFixed(2));
  };

  const renderSheet = () => {
    renderSpreadsheetTable(hostEl.querySelector('.global-imp-sheet'), {
      rows: impuestos,
      compact: true,
      showDirty: false,
      emptyText: 'Sin percepciones ni otros impuestos adicionales.',
      columns: [
        {
          key: 'impuesto_id',
          label: 'Impuesto',
          type: 'combobox',
          editable: () => editable,
          recomputeOnRowChange: true,
          placeholder: 'Elegir percepción o impuesto...',
          options: impComboOpts,
          onPickItem: (row, cfg) => {
            if (!cfg) return;
            onSyncHeader?.();
            applyImpConfigToRow(row, cfg);
          },
          render: imp => (imp.nombre ? `${esc(imp.nombre)}` : '<span class="muted">Elegir percepción o impuesto...</span>'),
        },
        {
          key: 'tipo',
          label: 'Tipo',
          type: 'readonly',
          render: imp => (imp.tipo ? `<span class="badge badge-muted">${esc(imp.tipo)}</span>` : '<span class="muted">-</span>'),
        },
        {
          key: 'base',
          label: 'Base',
          type: 'number',
          step: 0.01,
          min: 0,
          align: 'right',
          editable: () => editable,
          recomputeOnRowChange: true,
          parse: v => Math.max(0, Number(v) || 0),
          render: imp => fmtMoney(imp.base || 0),
        },
        {
          key: 'alicuota',
          label: 'Alícuota (%)',
          type: 'number',
          step: 0.0001,
          min: 0,
          align: 'right',
          editable: () => editable,
          recomputeOnRowChange: true,
          parse: v => Math.max(0, Number(v) || 0),
          render: imp => `${Number(imp.alicuota || 0)}%`,
        },
        {
          key: 'monto',
          label: 'Monto',
          type: 'number',
          step: 0.01,
          min: 0,
          align: 'right',
          editable: () => editable,
          recomputeOnRowChange: true,
          parse: v => Math.max(0, Number(v) || 0),
          render: imp => `<strong>${fmtMoney(imp.monto || 0)}</strong>`,
        },
      ],
      ...(editable ? {
        defaultNewRow: () => ({
          impuesto_id: '',
          nombre: '',
          tipo: '',
          base_calculo: 'neto',
          base: 0,
          alicuota: 0,
          monto: 0,
        }),
        onCreateRow: ({ row }) => {
          if (!row.impuesto_id && !row.nombre) return false;
          const { __isNew, ...cleanRow } = row;
          impuestos.push(cleanRow);
          onTotalsChange?.();
          renderSheet();
          return false;
        },
        onCellChange: ({ row, key }) => {
          recalcImpRow(row, key);
          onTotalsChange?.();
        },
        onDeleteRow: (_row, idx) => {
          onSyncHeader?.();
          impuestos.splice(idx, 1);
          onTotalsChange?.();
          renderSheet();
        },
      } : {}),
    });
  };

  renderSheet();

  hostEl.querySelector('.btn-sugerir-iibb')?.addEventListener('click', async (ev) => {
    onSyncHeader?.();
    const cId = getContactoId?.();
    if (!cId) { toast(`Seleccioná primero un ${aplicaA === 'compras' ? 'proveedor' : 'cliente'}`, true); return; }
    const t = calcDocumentTotals(getLineas(), impuestos, getCaracter(), getTipoComprobante());
    await withButtonLock(ev.currentTarget, 'Consultando...', async () => {
      try {
        const res = await api('/api/fiscal/sugerir-percepciones', {
          method: 'POST',
          body: JSON.stringify({
            contacto_id: Number(cId),
            neto: t.neto,
            total: Number((t.neto + t.ivaTotal).toFixed(2)),
            aplica_a: aplicaA,
          }),
        });
        const sugs = res.sugerencias || [];
        if (!sugs.length) { toast('Sin percepciones IIBB sugeridas para la jurisdicción del contacto'); return; }
        for (const s of sugs) {
          if (!impuestos.some(x => Number(x.impuesto_id) === Number(s.impuesto_id))) {
            impuestos.push({
              impuesto_id: s.impuesto_id,
              nombre: s.nombre,
              tipo: 'percepcion',
              base_calculo: 'neto',
              base: s.base_imponible,
              alicuota: s.alicuota,
              monto: s.monto,
            });
          }
        }
        toast(`Aplicadas ${sugs.length} percepción(es) IIBB (Jur. ${res.jurisdiccion_codigo || '-'})`);
        onRedraw?.();
      } catch (err) { toast(err.message, true); }
    });
  });
}

/**
 * Renderiza la tabla de Pagos o Cobros asociados al comprobante usando tableEngine.
 */
export function renderComprobantePagosCobrosTable(hostEl, {
  rows = [],
  emptyText = 'Sin movimientos asociados todavía.',
  printAttr,
  anulAttr,
  delAttr,
}) {
  if (!hostEl) return;
  renderDataTable(hostEl, {
    rows,
    selectable: false,
    paginate: false,
    emptyText,
    columns: [
      { label: 'Fecha', render: r => esc(r.fecha) },
      { label: 'Comprobante', render: r => `${esc(r.numero || `#${r.id}`)}` },
      { label: 'Cuenta', render: r => esc(r.cuenta_nombre || '-') },
      { label: 'Método', render: r => esc(r.metodo) },
      { label: 'Monto', align: 'right', render: r => `<strong>${fmtMoney(r.monto)}</strong>` },
      {
        label: 'Acciones',
        render: r => `
          <div class="actions">
            <button type="button" class="btn btn-sm" ${printAttr}="${r.id}">PDF</button>
            ${(r.estado || 'Confirmado') === 'Confirmado' ? `<button type="button" class="btn btn-sm" ${anulAttr}="${r.id}">Anular</button>` : ''}
            ${r.estado === 'Borrador' ? `<button type="button" class="btn btn-sm btn-danger" ${delAttr}="${r.id}">Eliminar</button>` : ''}
          </div>
        `,
      },
    ],
  });
}

/**
 * Calcula fecha de vencimiento sumando días de un término de pago.
 */
export function calcDueFromTerm(fechaStr, tpId, terminosPago = []) {
  const tp = (terminosPago || []).find(t => Number(t.id) === Number(tpId));
  if (!tp || !fechaStr) return '';
  const dt = new Date(`${String(fechaStr).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return '';
  dt.setUTCDate(dt.getUTCDate() + (Number(tp.dias) || 0));
  return dt.toISOString().slice(0, 10);
}

/**
 * Vincula selects de término de pago + fecha con el input de vencimiento.
 */
export function bindTerminoPagoVencimiento({ tpEl, fechaEl, vtoEl, terminosPago, onUpdate }) {
  const sync = () => {
    const tpVal = tpEl?.value || '';
    const fVal = fechaEl?.value || '';
    if (!tpVal || !fVal) return;
    const due = calcDueFromTerm(fVal, tpVal, terminosPago);
    if (due) {
      if (vtoEl) vtoEl.value = due;
      onUpdate?.(due);
    }
  };
  tpEl?.addEventListener('change', sync);
  fechaEl?.addEventListener('change', sync);
  return sync;
}

/**
 * Renderiza la tarjeta de trazabilidad (asiento contable y operaciones de stock).
 */
export function renderComprobanteTrazabilidadCard({ doc, ops = [], pendingStates = ['Borrador'] }) {
  return `
    <div class="card sx-a005fc">
      <div class="card-header"><h2>Trazabilidad / Documentos Vinculados</h2></div>
      <div class="card-body">
        <div class="actions">
          ${doc.asiento_id
            ? `<a href="/contabilidad" data-link class="btn btn-sm">Asiento Contable #${doc.asiento_id}${doc.estado === 'Anulada' ? ' (Revertido)' : ''}</a>`
            : `<span class="badge badge-muted">Sin asiento contable${pendingStates.includes(doc.estado) ? ' (pendiente de confirmación)' : ''}</span>`}
          ${ops.length
            ? ops.map(op => `<a href="/operaciones-stock/${op.id}" data-link class="btn btn-sm">${esc(op.tipo)}: ${esc(op.numero || '#' + op.id)} (${esc(op.estado)})</a>`).join('')
            : '<span class="badge badge-muted">Sin operaciones de stock</span>'}
        </div>
      </div>
    </div>
  `;
}

/**
 * Monta la sección completa de Pagos o Cobros asociados a un comprobante.
 */
export function mountComprobantePagosCobrosSection(hostEl, {
  titulo,
  total = 0,
  pagadoCobradoLabel = 'Pagado',
  pagadoCobrado = 0,
  saldoPendiente = 0,
  cuentas = [],
  puntosVenta = [],
  nextSeq = null,
  seqTipo = 'pago',
  endpointBase = '/api/tesoreria/pagos',
  submitLabel = '+ Registrar Pago',
  rows = [],
  emptyText = 'Sin movimientos asociados todavía.',
  buildPayload,
  onPrint,
  onDone,
  modoMovimiento = null,
  chequesEnCartera = [],
}) {
  if (!hostEl) return;
  const esPago = (modoMovimiento || seqTipo) === 'pago';
  const hoy = new Date().toISOString().slice(0, 10);
  hostEl.innerHTML = `
    <div class="card-header">
      <div>
        <h2>${esc(titulo)}</h2>
        <p class="muted text-sm">
          Total: <strong>${fmtMoney(total)}</strong> ·
          ${esc(pagadoCobradoLabel)}: <strong>${fmtMoney(pagadoCobrado)}</strong> ·
          Saldo Pendiente: <strong class="${Number(saldoPendiente) > 0 ? 'text-accent' : 'text-success'}">${fmtMoney(saldoPendiente)}</strong>
        </p>
      </div>
    </div>
    <div class="card-body">
      <form class="form-grid mb-md comp-mov-form">
        <label><span>Fecha *</span><input type="date" name="fecha" required value="${hoy}" /></label>
        <label>
          <span>Cuenta *</span>
          <select name="cuenta_id" required>
            ${cuentas.map(ct => `<option value="${ct.id}">${esc(ct.nombre)} (${fmtMoney(ct.saldo_actual)})</option>`).join('')}
            ${esPago && chequesEnCartera.length ? `<option value="__ENDOSO__">Endosar cheque de tercero (${chequesEnCartera.length} en cartera)</option>` : ''}
          </select>
        </label>
        <label>
          <span>Método</span>
          <select name="metodo">
            ${['Transferencia', 'Efectivo', 'Cheque', 'MercadoPago', 'Otro'].map(m => `<option value="${m}">${m}</option>`).join('')}
          </select>
        </label>
        <label>
          <span>Punto de Venta</span>
          <select name="punto_venta" class="comp-mov-pv">${renderPuntoVentaOptions(puntosVenta, nextSeq?.punto_venta)}</select>
        </label>
        <label><span>Comprobante<span class="field-help-icon" data-help="Número sugerido. El definitivo se asigna recién al guardar." tabindex="0" role="note" aria-label="Ayuda">?</span></span><input type="text" name="numero" class="comp-mov-num" value="${esc(nextSeq?.numero || '')}" /></label>
        <label><span>Monto *</span><input type="number" step="0.01" min="0.01" name="monto" required value="${Number(saldoPendiente) > 0 ? saldoPendiente : ''}" /></label>
        <div class="self-end"><button type="submit" class="btn btn-primary">${esc(submitLabel)}</button></div>
      </form>
      <div class="comp-mov-cheque-panel"></div>
      <div class="comp-mov-table"></div>
    </div>
  `;

  renderComprobantePagosCobrosTable(hostEl.querySelector('.comp-mov-table'), {
    rows,
    emptyText,
    printAttr: 'data-print-comp-mov',
    anulAttr: 'data-anul-comp-mov',
    delAttr: 'data-del-comp-mov',
  });

  bindPuntoVentaSeq(hostEl.querySelector('.comp-mov-pv'), hostEl.querySelector('.comp-mov-num'), seqTipo, api);
  const cuentaSel = hostEl.querySelector('.comp-mov-form select[name="cuenta_id"]');
  const metodoSel = hostEl.querySelector('.comp-mov-form select[name="metodo"]');
  const montoIn = hostEl.querySelector('.comp-mov-form input[name="monto"]');
  const chequePanel = hostEl.querySelector('.comp-mov-cheque-panel');
  bindCuentaMetodoSync(cuentaSel, metodoSel, cuentas);

  const syncChequePanel = () => {
    if (!chequePanel) return;
    const esEndoso = cuentaSel?.value === '__ENDOSO__';
    if (esEndoso) {
      metodoSel.innerHTML = '<option value="Endoso Cheque">Endoso Cheque</option>';
      if (montoIn) montoIn.readOnly = true;
      chequePanel.innerHTML = `
        <div class="form-grid mt-sm mb-md">
          <label><span>Cheque en cartera *</span>
            <select name="cheque_endoso_id" required>
              <option value="">-- Seleccionar cheque --</option>
              ${chequesEnCartera.map(ch => `<option value="${ch.id}">${esc(ch.numero)} · ${esc(ch.banco || 'Sin banco')} · Vence ${esc(ch.fecha_pago || '-')} · ${fmtMoney(ch.monto)}</option>`).join('')}
            </select>
          </label>
        </div>`;
      chequePanel.querySelector('[name="cheque_endoso_id"]')?.addEventListener('change', (ev) => {
        const ch = chequesEnCartera.find(x => String(x.id) === String(ev.target.value));
        if (ch && montoIn) montoIn.value = Number(ch.monto);
      });
      return;
    }
    if (montoIn) montoIn.readOnly = false;
    if (metodoSel?.value === 'Cheque') {
      chequePanel.innerHTML = `
        <div class="form-grid mt-sm mb-md">
          <label><span>Número de cheque *</span><input type="text" name="ch_numero" required placeholder="Ej: 12345678" /></label>
          ${esPago ? '' : '<label><span>Banco emisor</span><input type="text" name="ch_banco" placeholder="Ej: Banco Galicia" /></label>'}
          <label><span>Modalidad</span>
            <select name="ch_modalidad">
              <option value="diferido">Diferido</option>
              <option value="comun">Común</option>
            </select>
          </label>
          <label><span>Vencimiento *</span><input type="date" name="ch_fecha_pago" required value="${hoy}" /></label>
          ${esPago ? '' : `
            <label><span>Librador</span><input type="text" name="ch_librador" placeholder="Nombre o razón social" /></label>
            <label><span>CUIT del librador</span><input type="text" name="ch_cuit" placeholder="20-12345678-9" /></label>`}
          <label class="checkbox-field"><input type="checkbox" name="ch_echeq" /><span>E-Cheq</span></label>
          <label class="checkbox-field"><input type="checkbox" name="ch_cruzado" /><span>Cruzado</span></label>
          <label class="checkbox-field"><input type="checkbox" name="ch_noorden" /><span>No a la orden</span></label>
        </div>`;
    } else {
      chequePanel.innerHTML = '';
    }
  };
  cuentaSel?.addEventListener('change', syncChequePanel);
  metodoSel?.addEventListener('change', syncChequePanel);
  syncChequePanel();

  hostEl.querySelector('.comp-mov-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = buildPayload(fd);
    if (cuentaSel?.value === '__ENDOSO__') {
      const chId = chequePanel?.querySelector('[name="cheque_endoso_id"]')?.value || '';
      const ch = chequesEnCartera.find(x => String(x.id) === String(chId));
      if (!ch) { toast('Elegí el cheque de la cartera que vas a endosar', true); return; }
      payload.cuenta_id = null;
      payload.metodo = 'Endoso Cheque';
      payload.lineas = [{
        cheque_id: Number(ch.id),
        metodo: 'Endoso Cheque',
        monto: Number(ch.monto),
        referencia: `Endoso Ch. ${ch.numero}`,
      }];
    } else if (metodoSel?.value === 'Cheque') {
      const numeroCh = String(chequePanel?.querySelector('[name="ch_numero"]')?.value || '').trim();
      const vtoCh = chequePanel?.querySelector('[name="ch_fecha_pago"]')?.value || '';
      if (!numeroCh || !vtoCh) { toast('Cargá el número y el vencimiento del cheque', true); return; }
      payload.lineas = [{
        cuenta_id: Number(fd.get('cuenta_id')),
        metodo: 'Cheque',
        monto: Number(fd.get('monto')),
        referencia: `Ch. ${numeroCh}`,
        cheque: {
          numero: numeroCh,
          banco: String(chequePanel?.querySelector('[name="ch_banco"]')?.value || '').trim(),
          modalidad: chequePanel?.querySelector('[name="ch_modalidad"]')?.value || 'diferido',
          fecha_pago: vtoCh,
          fecha_emision: fd.get('fecha') || hoy,
          librador_nombre: String(chequePanel?.querySelector('[name="ch_librador"]')?.value || '').trim(),
          cuit_librador: String(chequePanel?.querySelector('[name="ch_cuit"]')?.value || '').trim(),
          echeq: Boolean(chequePanel?.querySelector('[name="ch_echeq"]')?.checked),
          cruzado: Boolean(chequePanel?.querySelector('[name="ch_cruzado"]')?.checked),
          no_a_la_orden: Boolean(chequePanel?.querySelector('[name="ch_noorden"]')?.checked),
        },
      }];
    }
    await withButtonLock(e.target.querySelector('button[type="submit"]'), 'Registrando...', async () => {
      try {
        await api(endpointBase, { method: 'POST', body: JSON.stringify(payload) });
        toast('Movimiento registrado');
        await onDone?.();
      } catch (err) { toast(err.message, true); }
    });
  });

  hostEl.querySelectorAll('[data-print-comp-mov]').forEach(btn => btn.addEventListener('click', async () => {
    try { await onPrint?.(btn.dataset.printCompMov); }
    catch (err) { toast(err.message, true); }
  }));
  hostEl.querySelectorAll('[data-anul-comp-mov]').forEach(btn => btn.addEventListener('click', async () => {
    if (!(await showConfirmModal('¿Anular este movimiento? Se revertirá su asiento contable y el saldo de la cuenta.'))) return;
    try {
      await api(`${endpointBase}/${btn.dataset.anulCompMov}/anular`, { method: 'POST' });
      toast('Movimiento anulado');
      await onDone?.();
    } catch (err) { toast(err.message, true); }
  }));
  hostEl.querySelectorAll('[data-del-comp-mov]').forEach(btn => btn.addEventListener('click', async () => {
    if (!(await showConfirmModal('¿Eliminar este movimiento en borrador?'))) return;
    try {
      await api(`${endpointBase}/${btn.dataset.delCompMov}`, { method: 'DELETE' });
      toast('Movimiento eliminado');
      await onDone?.();
    } catch (err) { toast(err.message, true); }
  }));
}

export async function mountComprobanteArcaTab(hostEl, { entidadTipo, entidadId, doc = {} } = {}) {
  if (!hostEl || !entidadId) return;
  const logs = await api(`/api/afip/xml?entidad_tipo=${encodeURIComponent(entidadTipo)}&entidad_id=${encodeURIComponent(entidadId)}`).catch(() => []);
  const latestOk = (logs || []).find(l => l.resultado === 'A') || (logs || [])[0] || null;
  const entorno = doc.afip_entorno || latestOk?.entorno || '';
  const entornoBadge = entorno === 'produccion'
    ? '<span class="badge badge-ok">Producción</span>'
    : (entorno === 'homologacion'
      ? '<span class="badge badge-warn">Homologación (Testing)</span>'
      : '<span class="badge badge-muted">Sin entorno registrado</span>');

  const estadoHtml = entidadTipo === 'venta'
    ? (doc.cae
      ? '<span class="badge badge-ok">Autorizado (CAE)</span>'
      : '<span class="badge badge-muted">Pendiente de emisión</span>')
    : (doc.afip_constatado
      ? `<span class="badge badge-ok">Constatado${doc.afip_constatado_fecha ? ` (${esc(doc.afip_constatado_fecha)})` : ''}</span>`
      : '<span class="badge badge-muted">Sin constatar</span>');

  hostEl.innerHTML = `
    <div class="card mb-md">
      <div class="card-header">
        <h2>Información ARCA / AFIP</h2>
        ${entornoBadge}
      </div>
      <div class="card-body">
        <div class="form-grid">
          <div class="field">
            <span class="field-title">Estado ARCA</span>
            <div>${estadoHtml}</div>
          </div>
          <div class="field">
            <span class="field-title">Entorno</span>
            <div>${entornoBadge}</div>
          </div>
          <div class="field">
            <span class="field-title">CAE</span>
            <div><code>${esc(doc.cae || '-')}</code></div>
          </div>
          <div class="field">
            <span class="field-title">Vencimiento CAE</span>
            <div>${esc(doc.cae_vto || '-')}</div>
          </div>
          ${doc.afip_constatado_obs ? `
            <div class="field full">
              <span class="field-title">Observaciones ARCA</span>
              <div class="muted">${esc(doc.afip_constatado_obs)}</div>
            </div>
          ` : ''}
        </div>
      </div>
    </div>

    <div class="card mb-md">
      <div class="card-header"><h2>Historial XML (Request / Response)</h2></div>
      <div id="arca-logs-table"></div>
    </div>

    <div id="arca-xml-viewer" class="card hidden"></div>
  `;

  const logsWrap = hostEl.querySelector('#arca-logs-table');
  const viewerEl = hostEl.querySelector('#arca-xml-viewer');

  renderDataTable(logsWrap, {
    rows: logs || [],
    selectable: false,
    paginate: false,
    emptyText: 'No hay transacciones XML registradas para este comprobante.',
    columns: [
      { label: 'Fecha', render: l => esc(l.created_at || '-') },
      { label: 'Servicio', render: l => `<code>${esc(l.servicio || '-')}</code>` },
      {
        label: 'Entorno',
        render: l => l.entorno === 'produccion'
          ? '<span class="badge badge-ok">Producción</span>'
          : '<span class="badge badge-warn">Homologación</span>',
      },
      {
        label: 'Resultado',
        render: l => l.resultado === 'A'
          ? '<span class="badge badge-ok">Aprobado (A)</span>'
          : `<span class="badge badge-cancelado">${esc(l.resultado || 'ERROR')}</span>`,
      },
      { label: 'CAE', render: l => esc(l.cae || '-') },
      { label: 'Detalle / Error', render: l => esc(l.error_msg || l.observaciones_json || '-') },
      {
        label: 'XML',
        align: 'right',
        render: l => `
          <div class="actions">
            <button type="button" class="btn btn-sm" data-view-xml="${l.id}">Ver XML</button>
            <a class="btn btn-sm" href="/api/afip/xml/${l.id}/download?parte=req">Req</a>
            <a class="btn btn-sm" href="/api/afip/xml/${l.id}/download?parte=res">Res</a>
          </div>
        `,
      },
    ],
  });

  hostEl.querySelectorAll('[data-view-xml]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        const det = await api(`/api/afip/xml/${btn.dataset.viewXml}`);
        if (!viewerEl) return;
        viewerEl.classList.remove('hidden');
        viewerEl.innerHTML = `
          <div class="card-header">
            <h2>XML Transacción #${esc(det.id)} (${esc(det.servicio)} · ${esc(det.entorno)})</h2>
            <button type="button" class="btn btn-sm" id="btn-close-xml-viewer">Cerrar</button>
          </div>
          <div class="card-body">
            <div class="mb-md">
              <strong class="text-xs">Request XML</strong>
              <pre class="text-xs">${esc(det.request_xml || '(vacío)')}</pre>
            </div>
            <div>
              <strong class="text-xs">Response XML</strong>
              <pre class="text-xs">${esc(det.response_xml || '(vacío)')}</pre>
            </div>
          </div>
        `;
        viewerEl.querySelector('#btn-close-xml-viewer')?.addEventListener('click', () => {
          viewerEl.classList.add('hidden');
        });
      } catch (err) { toast(err.message, true); }
    });
  });
}
