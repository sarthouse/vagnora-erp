import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum, fmtMoney, badgeForTipo, renderActionBtn, cargarConFallback } from '../../../lib/format.js';
import { renderMetaPanel } from '../../../lib/metaPanel.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { mountCombobox } from '../../../lib/autocomplete.js';
import { renderDataTable, renderFilterBar, showFormModal, mountPageView } from '../../../lib/engine/index.js';
import { LENGUAJES_IMPRESION, ESTADOS_OP_STOCK } from '../../../lib/ssotConstants.js';
import { printEtiquetasRapido } from '../../../lib/barcodeScanner.js';
import { openAjusteStockModal } from '../components/ajusteStockModal.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};

const MOV_LABEL = {
  compra: '<span class="badge badge-ok">Recepción</span>',
  entrada: '<span class="badge badge-ok">Recepción</span>',
  entrada_compra: '<span class="badge badge-ok">Recepción</span>',
  ingreso_produccion: '<span class="badge badge-ok">Producción</span>',
  venta: '<span class="badge badge-confirmado">Entrega</span>',
  salida: '<span class="badge badge-confirmado">Entrega</span>',
  remito_taller: '<span class="badge badge-confirmado">Traslado</span>',
  salida_remito: '<span class="badge badge-confirmado">Traslado</span>',
  consumo_produccion: '<span class="badge badge-parcial">Producción</span>',
  consumo_op: '<span class="badge badge-parcial">Producción</span>',
  transferencia: '<span class="badge badge-confirmado">Traslado</span>',
  ajuste: '<span class="badge badge-muted">Ajuste</span>',
};

export async function renderInventarioView() {
  const root = document.getElementById('app-view');
  const urlParamsInv = new URLSearchParams(window.location.search);
  let movCompFilter = urlParamsInv.get('prod') || '';
  let movPageState = { page: 1, pageSize: 25, sortBy: null, sortDir: 'DESC' };
  let movsTotal = 0;
  const fetchMovsPage = async () => {
    const params = new URLSearchParams({ page: movPageState.page, pageSize: movPageState.pageSize });
    if (movCompFilter) params.set('producto_id', movCompFilter);
    if (movPageState.sortBy) { params.set('sortBy', movPageState.sortBy); params.set('sortDir', movPageState.sortDir); }
    const res = await api(`/api/movimientos-stock?${params}`).catch(loadFailed(null));
    const items = Array.isArray(res) ? res : (res?.items || []);
    movsTotal = Array.isArray(res) ? items.length : (res?.total || 0);
    return items;
  };

  const [inventario, movimientosIniciales, ubicaciones, quants] = await Promise.all([
    api('/api/inventario'),
    fetchMovsPage(),
    api('/api/ubicaciones'),
    api('/api/stock-quants?solo_internas=1'),
  ]);
  let movimientos = movimientosIniciales;

  let onlyAlerts = urlParamsInv.get('alerts') === '1';
  let search = urlParamsInv.get('q') || '';
  let ubicFilter = urlParamsInv.get('ubicacion_id') || '';
  let catFilter = urlParamsInv.get('cat') || '';
  let tipoFilter = urlParamsInv.get('tipo') || '';
  let quantUbicFilter = urlParamsInv.get('quantUbic') || '';
  let invGroupBy = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ve_table_prefs:inventario_saldos') || 'null');
      return saved && saved.groupBy !== undefined ? saved.groupBy : 'plantilla';
    } catch { return 'plantilla'; }
  })();

  const invById = new Map(inventario.map(i => [Number(i.id), i]));
  const ubicacionesFiltro = ubicaciones.filter(u => u.tipo === 'interna' || u.tipo === 'dedicada');
  const categoriasUnicas = [...new Set(inventario.map(i => i.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const tiposUnicos = [...new Set(inventario.map(i => i.tipo).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const hijosPorUbic = new Map();
  for (const u of ubicaciones) {
    if (!u.parent_id) continue;
    const padre = String(u.parent_id);
    if (!hijosPorUbic.has(padre)) hijosPorUbic.set(padre, []);
    hijosPorUbic.get(padre).push(String(u.id));
  }
  const idsSubarbol = (raiz) => {
    const salida = new Set([String(raiz)]);
    const cola = [String(raiz)];
    while (cola.length) {
      const actual = cola.shift();
      for (const hijo of hijosPorUbic.get(actual) || []) {
        if (!salida.has(hijo)) { salida.add(hijo); cola.push(hijo); }
      }
    }
    return salida;
  };
  const prodIdsPorUbic = new Map();
  for (const q of quants) {
    const uid = String(q.ubicacion_id || '');
    if (!uid) continue;
    if (!prodIdsPorUbic.has(uid)) prodIdsPorUbic.set(uid, new Set());
    prodIdsPorUbic.get(uid).add(Number(q.producto_id));
  }

  const alertasCount = inventario.filter(i => i.alerta_minimo).length;
  const conFaltante = inventario.filter(i => i.a_comprar > 0).length;

  const draw = async () => {
    {
      const u = new URL(window.location.href);
      const setP = (k, v) => { if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v)); else u.searchParams.delete(k); };
      setP('q', search.trim());
      setP('ubicacion_id', ubicFilter);
      setP('alerts', onlyAlerts ? '1' : '');
      setP('prod', movCompFilter);
      setP('cat', catFilter);
      setP('tipo', tipoFilter);
      setP('quantUbic', quantUbicFilter);
      window.history.replaceState({}, '', u);
    }
    movimientos = await fetchMovsPage();
    document.querySelectorAll('.combo-menu').forEach(m => m.remove());
    const matchesInvFilters = (i) => {
      if (onlyAlerts && !i.alerta_minimo) return false;
      if (catFilter && String(i.categoria || '') !== catFilter) return false;
      if (tipoFilter && String(i.tipo || '') !== tipoFilter) return false;
      if (ubicFilter && ![...idsSubarbol(ubicFilter)].some(uid => prodIdsPorUbic.get(uid)?.has(Number(i.id)))) return false;
      if (search) {
        const q = search.toLowerCase();
        const hay = [i.nombre, i.sku, i.codigo_barras, i.plantilla_nombre, i.proveedor_nombre, i.categoria, i.lote]
          .some(v => String(v || '').toLowerCase().includes(q));
        if (!hay) return false;
      }
      return true;
    };

    const filteredInv = inventario.filter(matchesInvFilters);
    const isUbicHierarchy = invGroupBy === 'ubicacion' || invGroupBy === 'ubicacion_producto_lote';
    const quantRows = isUbicHierarchy
      ? quants
        .filter(q => !ubicFilter || idsSubarbol(ubicFilter).has(String(q.ubicacion_id)))
        .map((q, idx) => {
          const base = invById.get(Number(q.producto_id)) || {};
          return {
            ...base,
            id: `${q.ubicacion_id}-${q.producto_id}-${q.lote || idx}`,
            producto_id: q.producto_id,
            nombre: q.item_nombre || base.nombre || '',
            udm: q.udm || base.udm || 'u.',
            ubicacion_id: q.ubicacion_id,
            ubicacion_nombre: q.ubicacion_nombre || 'Sin ubicación',
            lote: q.lote || '',
            stock: Number(q.cantidad || 0),
            stock_reservado: Number(q.cantidad_reservada || 0),
            stock_disponible: Number(q.disponible ?? (Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0))),
          };
        })
        .filter(r => {
          if (onlyAlerts && !r.alerta_minimo) return false;
          if (catFilter && String(r.categoria || '') !== catFilter) return false;
          if (tipoFilter && String(r.tipo || '') !== tipoFilter) return false;
          if (search) {
            const q = search.toLowerCase();
            return [r.nombre, r.sku, r.plantilla_nombre, r.proveedor_nombre, r.ubicacion_nombre, r.lote]
              .some(v => String(v || '').toLowerCase().includes(q));
          }
          return true;
        })
      : filteredInv;

    const filteredMovs = movimientos;

    mountPageView(root, {
      title: 'Existencias',
      subtitle: 'Saldos por producto, ubicaciones y movimientos de stock.',
      actions: [
        { label: 'Exportar PDF', id: 'btn-inv-pdf' },
        { label: 'PDF por lote', id: 'btn-inv-pdf-lote' },
        { label: 'Códigos internos', id: 'btn-inv-codigos' },
        { label: 'Ajustar stock', id: 'btn-inv-ajuste' },
        { label: 'Conteo cíclico', href: '/inventario/conteos-ciclicos' },
        { label: 'Ver operaciones', href: '/operaciones-stock' },
        { label: '+ Nueva Operación', href: '/operaciones-stock', primary: true },
      ],
      bodyHtml: `
      <div class="summary-cards">
        <div class="summary-card">
          <div class="label">Productos</div>
          <div class="val">${inventario.length}</div>
        </div>
        <div class="summary-card">
          <div class="label">Bajo Stock Mínimo</div>
          <div class="val text-accent">${alertasCount}</div>
        </div>
        <div class="summary-card">
          <div class="label">A Reponer</div>
          <div class="val">${conFaltante}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Saldos por Producto</h2>
          <label class="switch-field">
            <input type="checkbox" id="inv-only-alerts" ${onlyAlerts ? 'checked' : ''} />
            <span>Solo bajo stock mínimo</span>
          </label>
        </div>
        <div id="inv-filterbar"></div>
        <div id="inv-stock-table"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Saldos por Ubicación (${quants.filter(q => !quantUbicFilter || idsSubarbol(quantUbicFilter).has(String(q.ubicacion_id))).length})</h2>
          <select id="quant-ubic-filter" class="input-sm">
            <option value="">Todas las ubicaciones internas</option>
            ${ubicaciones.filter(u => u.tipo === 'interna').map(u => `<option value="${u.id}" ${String(quantUbicFilter) === String(u.id) ? 'selected' : ''}>${esc(u.parent_nombre ? `${u.parent_nombre} / ${u.nombre}` : u.nombre)}</option>`).join('')}
          </select>
        </div>
        <div id="inv-quants-table"></div>
      </div>

      <div class="ve-detail-grid" id="inv-mov-grid">
        <div class="card ve-detail-main">
          <div class="card-header">
            <h2>Movimientos de Stock</h2>
            <select id="mov-comp-filter" class="input-sm">
              <option value="">Todos los productos</option>
              ${inventario.map(i => `<option value="${i.id}" ${String(movCompFilter) === String(i.id) ? 'selected' : ''}>${esc(i.nombre)}</option>`).join('')}
            </select>
          </div>
          <div id="inv-movs-table"></div>
        </div>
        <aside class="ve-detail-sidebar" id="inv-meta-panel" hidden></aside>
      </div>
    `,
    });

    const isFiltering = Boolean(search.trim() || onlyAlerts || ubicFilter || catFilter || tipoFilter);
    renderDataTable(root.querySelector('#inv-stock-table'), {
      rows: quantRows,
      tableKey: 'inventario_saldos',
      emptyText: 'No hay componentes para mostrar.',
      exportFilename: `existencias_${new Date().toISOString().slice(0, 10)}.csv`,
      groupBy: invGroupBy,
      defaultCollapsed: !isFiltering,
      flattenSingleGroups: invGroupBy === 'plantilla',
      onGroupByChange: (nextGroup) => {
        invGroupBy = nextGroup || null;
        draw();
      },
      groupByOptions: [
        { key: 'plantilla', label: 'Plantilla', getValue: (i) => i.plantilla_nombre || i.nombre },
        ...(inventario.some(i => i.categoria) ? [{ key: 'categoria', label: 'Categoría', emptyLabel: 'Sin categoría' }] : []),
        { key: 'tipo', label: 'Tipo', emptyLabel: 'Sin tipo' },
        { key: 'proveedor_nombre', label: 'Proveedor', emptyLabel: 'Sin proveedor' },
        { key: 'ubicacion', label: 'Ubicación', getValue: (r) => r.ubicacion_nombre || 'Sin ubicación' },
        { key: 'ubicacion_producto_lote', label: 'Ubicación → Producto → Lote', getValue: (r) => `${r.ubicacion_nombre || 'Sin ubicación'} → ${r.nombre} → ${r.lote || 'Sin lote'}` },
      ],
      columns: [
        {
          key: 'nombre',
          label: 'Componente',
          render: i => `<a href="${i.plantilla_id ? `/plantillas/${i.plantilla_id}` : '/productos'}" data-link class="link-primary">${esc(i.nombre)}</a>`,
        },
        { key: 'tipo', label: 'Tipo', render: i => badgeForTipo(i.tipo) },
        { key: 'proveedor_nombre', label: 'Proveedor', render: i => esc(i.proveedor_nombre || '-') },
        {
          key: 'stock',
          label: 'Stock Físico',
          align: 'right',
          nowrap: true,
          render: i => `${fmtNum(i.stock, undefined, 'stock')} ${esc(i.udm)}`,
          sum: (gRows) => `<strong>${fmtNum(gRows.reduce((s, r) => s + Number(r.stock || 0), 0))} ${esc(gRows[0]?.udm || '')}</strong>`,
        },
        {
          key: 'stock_reservado',
          label: 'Reservado',
          help: 'Cantidad apartada por ventas y órdenes de producción todavía en borrador.',
          align: 'right',
          nowrap: true,
          render: i => fmtNum(i.stock_reservado ?? i.reservado, undefined, 'stock'),
          sum: (gRows) => `<strong>${fmtNum(gRows.reduce((s, r) => s + Number(r.stock_reservado ?? r.reservado ?? 0), 0))}</strong>`,
        },
        {
          key: 'stock_disponible',
          label: 'Disponible',
          help: 'Físico menos reservado: lo que realmente podés vender o entregar hoy.',
          align: 'right',
          nowrap: true,
          render: i => `<strong class="${(i.stock_disponible ?? i.disponible) < 0 ? 'text-accent' : ''}">${fmtNum(i.stock_disponible ?? i.disponible, undefined, 'stock')}</strong>`,
          sum: (gRows) => {
            const sumDisp = gRows.reduce((s, r) => s + Number(r.stock_disponible ?? r.disponible ?? 0), 0);
            return `<strong class="${sumDisp < 0 ? 'text-accent' : ''}">${fmtNum(sumDisp, undefined, 'stock')}</strong>`;
          },
        },
        {
          key: 'stock_proximo',
          label: 'Próximo',
          align: 'right',
          nowrap: true,
          render: i => fmtNum(i.stock_proximo ?? i.proximo, undefined, 'stock'),
          sum: (gRows) => `<strong>${fmtNum(gRows.reduce((s, r) => s + Number(r.stock_proximo ?? r.proximo ?? 0), 0))}</strong>`,
        },
        {
          key: 'stock_minimo',
          label: 'Stock Mínimo',
          align: 'right',
          nowrap: true,
          render: i => fmtNum(i.stock_minimo, undefined, 'stock'),
          sum: (gRows) => fmtNum(gRows.reduce((s, r) => s + Number(r.stock_minimo || 0), 0)),
        },
        {
          key: 'a_comprar',
          label: 'A Comprar',
          align: 'right',
          nowrap: true,
          render: i => `<strong>${i.a_comprar > 0 ? fmtNum(i.a_comprar, undefined, 'stock') : '-'}</strong>`,
          sum: (gRows) => {
            const sumComp = gRows.reduce((s, r) => s + Number(r.a_comprar || 0), 0);
            return `<strong>${sumComp > 0 ? fmtNum(sumComp, undefined, 'stock') : '-'}</strong>`;
          },
        },
        {
          key: 'alerta_minimo',
          label: 'Estado',
          render: i => i.alerta_minimo ? '<span class="badge badge-cancelado">Stock Bajo</span>' : '<span class="badge badge-ok">OK</span>',
          sum: (gRows) => gRows.some(r => r.alerta_minimo) ? '<span class="badge badge-cancelado">Stock Bajo</span>' : '<span class="badge badge-ok">OK</span>',
        },
      ],
    });

    const filteredQuants = quants.filter(q => !quantUbicFilter || idsSubarbol(quantUbicFilter).has(String(q.ubicacion_id)));
    renderDataTable(root.querySelector('#inv-quants-table'), {
      rows: filteredQuants,
      tableKey: 'inventario_quants',
      emptyText: 'No hay stock registrado en ubicaciones internas todavía.',
      exportFilename: `stock_ubicaciones_${new Date().toISOString().slice(0, 10)}.csv`,
      getRowId: (q, idx) => `${q.ubicacion_id}-${q.producto_id}-${q.lote || idx}`,
      bulkActions: [
        {
          id: 'print-labels',
          label: 'Imprimir etiquetas',
          variant: 'primary',
          confirm: (sel) => (sel.length ? `¿Imprimir las etiquetas de ${sel.length} lote(s) con la impresora y plantilla predeterminadas (cantidad según disponible)?` : null),
          onClick: async (sel) => {
            const ids = sel.map(r => Number(r.id)).filter(n => Number.isInteger(n) && n > 0);
            if (!ids.length) {
              toast('La selección no tiene lotes imprimibles en esta vista', true);
              return;
            }
            try {
              await printEtiquetasRapido({ entidad: 'stock_quant', ids, copias_segun_stock: true });
            } catch (err) { toast(err.message, true); }
          },
        },
        {
          id: 'print-labels-options',
          label: 'Opciones de impresión…',
          onClick: async (sel) => {
            const ids = sel.map(r => Number(r.id)).filter(n => Number.isInteger(n) && n > 0);
            if (!ids.length) {
              toast('La selección no tiene lotes imprimibles en esta vista', true);
              return;
            }
            const { valores: [tplData], fallos: fallosTpl } = await cargarConFallback([
              () => api('/api/etiquetas/plantillas?entidad=stock_quant'),
            ], [null]);
            if (fallosTpl > 0) toast('No se pudieron cargar las plantillas; se usa la predeterminada del sistema.', true);
            const plantillas = tplData?.plantillas || [];
            const vals = await showFormModal({
              title: 'Imprimir etiquetas de stock',
              submitLabel: 'Generar / Imprimir',
              fields: [
                {
                  key: 'plantilla_id',
                  label: 'Plantilla',
                  type: 'select',
                  value: '',
                  options: [
                    { value: '', label: 'Predeterminada del sistema' },
                    ...plantillas.map(p => ({ value: String(p.id), label: p.nombre })),
                  ],
                },
                {
                  key: 'segun_stock',
                  label: 'Cantidad por etiqueta',
                  type: 'select',
                  value: 'stock',
                  options: [
                    { value: 'stock', label: 'Según disponible' },
                    { value: 'manual', label: 'Manual (copias)' },
                  ],
                },
                { key: 'copias', label: 'Copias (si es manual)', type: 'number', value: 1, min: 1, max: 500 },
                {
                  key: 'lenguaje',
                  label: 'Formato de salida',
                  type: 'select',
                  value: LENGUAJES_IMPRESION.PDF,
                  options: Object.values(LENGUAJES_IMPRESION).map(l => ({ value: l, label: l.toUpperCase() })),
                },
              ],
            });
            if (!vals) return;
            try {
              await printEtiquetasRapido({
                entidad: 'stock_quant',
                ids,
                copias: Number(vals.copias) || 1,
                copias_segun_stock: vals.segun_stock === 'stock',
                lenguaje: vals.lenguaje || LENGUAJES_IMPRESION.PDF,
                plantilla_id: vals.plantilla_id ? Number(vals.plantilla_id) : null,
              });
            } catch (err) { toast(err.message, true); }
          },
        },
      ],
      groupByOptions: [
        { key: 'ubicacion_nombre', label: 'Ubicación' },
        { key: 'item_nombre', label: 'Producto / Material' },
      ],
      columns: [
        { label: 'Ubicación', render: q => `<span class="badge badge-muted">${esc(q.ubicacion_nombre)}</span>` },
        { label: 'Producto / Material', render: q => `${esc(q.item_nombre)}` },
        { label: 'Lote', render: q => `<span class="muted">${esc(q.lote || '—')}</span>` },
        {
          label: 'Vencimiento',
          render: q => {
            const vto = q.lote_fecha_vencimiento ? String(q.lote_fecha_vencimiento).slice(0, 10) : '';
            if (!vto) return '<span class="muted">—</span>';
            const hoy = new Date().toISOString().slice(0, 10);
            const dias = Math.ceil((Date.parse(`${vto}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86400000);
            if (dias < 0) return `<span class="badge badge-danger">Vencido · ${esc(vto)}</span>`;
            if (dias <= 30) return `<span class="badge badge-warn">${esc(vto)} · en ${dias} días</span>`;
            return `<span class="muted">${esc(vto)}</span>`;
          },
        },
        { label: 'Cantidad', align: 'right', render: q => `<strong>${fmtNum(q.cantidad, undefined, 'stock')} ${esc(q.udm)}</strong>` },
        { label: 'Reservado', help: 'Cantidad apartada por ventas y órdenes de producción todavía en borrador.', align: 'right', render: q => fmtNum(q.cantidad_reservada || 0, undefined, 'stock') },
        { label: 'Disponible', help: 'Físico menos reservado: lo que realmente podés vender o entregar hoy.', align: 'right', render: q => `<strong>${fmtNum(q.disponible ?? (Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)))} ${esc(q.udm)}</strong>` },
        { label: 'Valor', align: 'right', render: q => fmtMoney(q.valor_disponible || 0) },
      ],
    });

    renderDataTable(root.querySelector('#inv-movs-table'), {
      rows: filteredMovs,
      serverSide: true,
      totalRows: movsTotal,
      page: movPageState.page,
      pageSize: movPageState.pageSize,
      onPageChange: async ({ page, pageSize, sortBy, sortDir }) => {
        movPageState = { page: page || 1, pageSize: pageSize || 25, sortBy: sortBy || null, sortDir: sortDir || 'DESC' };
        draw();
      },
      emptyText: 'No hay movimientos registrados todavía.',
      exportFilename: `movimientos_stock_${new Date().toISOString().slice(0, 10)}.csv`,
      columns: [
        { label: 'Fecha', render: m => esc(m.fecha) },
        { label: 'Movimiento', render: m => MOV_LABEL[m.tipo] || esc(m.tipo) },
        { label: 'Producto', render: m => `${esc(m.componente_nombre)}` },
        {
          label: 'Ubicación',
          render: m => m.tipo === 'transferencia'
            ? `${esc(m.origen_nombre || '—')} → ${esc(m.destino_nombre || '—')}`
            : esc(m.destino_nombre || m.origen_nombre || '—'),
        },
        { label: 'Lote', render: m => `<span class="muted">${esc(m.lote || '—')}</span>` },
        { label: 'Cantidad', align: 'right', render: m => `<strong>${m.cantidad > 0 ? '+' : ''}${fmtNum(m.cantidad, undefined, 'stock')} ${esc(m.udm)}</strong>` },
        { label: 'Stock Total', align: 'right', render: m => `${fmtNum(m.stock_resultante, undefined, 'stock')} ${esc(m.udm)}` },
        { label: 'Referencia / Nota', render: m => `<span class="muted">${esc(m.nota || '-')}</span>` },
        {
          label: 'Acciones',
          render: m => `
            <div class="actions">
              ${m.referencia_tipo === 'operacion_stock' && m.referencia_id ? renderActionBtn({ icon: 'view', title: 'Ver operación', href: `/operaciones-stock/${m.referencia_id}` }) : ''}
              ${renderActionBtn({ icon: 'print', title: 'Imprimir remito', attrs: { 'data-print-mov': m.id } })}
              ${renderActionBtn({ icon: 'history', title: 'Notas y adjuntos', attrs: { 'data-meta-mov': m.id } })}
            </div>
          `,
        },
      ],
    });

    root.querySelector('#btn-inv-pdf')?.addEventListener('click', async () => {
      try {
        const qsEx = new URLSearchParams({ search: search || '', onlyAlerts: onlyAlerts ? '1' : '', categoria: catFilter || '', tipo: tipoFilter || '', ubicacion_id: ubicFilter || '' }).toString();
        await openPdfFromGetEndpoint(`/api/print/existencias/pdf?${qsEx}`);
      } catch (err) {
        toast(err.message, true);
      }
    });

    root.querySelector('#btn-inv-pdf-lote')?.addEventListener('click', async () => {
      try {
        const itemsLote = quants
          .filter(q => !ubicFilter || String(q.ubicacion_id) === String(ubicFilter))
          .map(q => {
            const base = invById.get(Number(q.producto_id)) || {};
            const disponible = Number(q.disponible ?? (Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)));
            const costo = Number(q.costo_valuacion || q.lote_costo_unitario || base.costo || 0);
            return {
              ...base,
              nombre: q.item_nombre || base.nombre || '',
              lote: q.lote || '',
              lote_fecha_vencimiento: q.lote_fecha_vencimiento || '',
              ubicacion_nombre: q.ubicacion_nombre || '',
              stock: Number(q.cantidad || 0),
              reservado: Number(q.cantidad_reservada || 0),
              disponible,
              costo,
              valor_disponible: disponible * costo,
            };
          })
          .filter(r => {
            if (!search) return true;
            const qq = search.toLowerCase();
            return [r.nombre, r.sku, r.lote, r.ubicacion_nombre].some(v => String(v || '').toLowerCase().includes(qq));
          });
        const qsLote = new URLSearchParams({ detalle_lote: '1', search: search || '', ubicacion_id: ubicFilter || '' }).toString();
        await openPdfFromGetEndpoint(`/api/print/existencias/pdf?${qsLote}`);
      } catch (err) {
        toast(err.message, true);
      }
    });

    root.querySelector('#btn-inv-codigos')?.addEventListener('click', async () => {
      try {
        const items = filteredInv
          .map(i => ({ nombre: i.nombre, sku: i.sku || '', codigo_barras: i.codigo_barras || '', id: i.id }))
          .filter(i => i.codigo_barras || i.sku || i.id);
        await openPdfFromGetEndpoint(`/api/print/codigos-interno/pdf?ids=${items.map(i => i.id).filter(Boolean).join(',')}`);
      } catch (err) {
        toast(err.message, true);
      }
    });

    root.querySelectorAll('[data-meta-mov]').forEach(btn => btn.addEventListener('click', () => {
      const m = movimientos.find(x => String(x.id) === String(btn.dataset.metaMov));
      const grid = root.querySelector('#inv-mov-grid');
      const panel = root.querySelector('#inv-meta-panel');
      grid?.classList.add('has-sidebar');
      if (panel) panel.hidden = false;
      renderMetaPanel(panel, {
        entidadTipo: 'movimiento',
        entidadId: btn.dataset.metaMov,
        titulo: `Movimiento #${btn.dataset.metaMov} — ${m?.componente_nombre || ''}`,
        record: m || null,
        compacto: true,
        onClose: () => {
          grid?.classList.remove('has-sidebar');
          if (panel) panel.hidden = true;
        },
      });
    }));

    root.querySelector('#inv-only-alerts').addEventListener('change', (e) => {
      onlyAlerts = e.target.checked;
      draw();
    });

    renderFilterBar(root.querySelector('#inv-filterbar'), {
      searchValue: search,
      searchPlaceholder: 'Buscar por producto, SKU, plantilla o proveedor...',
      filters: [
        {
          name: 'ubicacion_id',
          label: 'Ubicación',
          value: ubicFilter,
          options: [
            { value: '', label: 'Todas las ubicaciones' },
            ...ubicacionesFiltro.map(u => ({ value: String(u.id), label: u.parent_nombre ? `${u.parent_nombre} / ${u.nombre}` : u.nombre })),
          ],
        },
        {
          name: 'categoria',
          label: 'Categoría',
          value: catFilter,
          options: [
            { value: '', label: 'Todas las categorías' },
            ...categoriasUnicas.map(c => ({ value: c, label: c })),
          ],
        },
        {
          name: 'tipo',
          label: 'Tipo',
          value: tipoFilter,
          options: [
            { value: '', label: 'Todos los tipos' },
            ...tiposUnicos.map(t => ({ value: t, label: t })),
          ],
        },
      ],
      onChange: (st) => {
        search = st.search;
        ubicFilter = st.ubicacion_id ?? '';
        catFilter = st.categoria ?? '';
        tipoFilter = st.tipo ?? '';
        draw();
        const el = root.querySelector('#inv-filterbar .ve-search');
        if (el && document.activeElement !== el && st.search !== undefined) {
          el.focus();
          try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* ignore */ }
        }
      },
    });

    root.querySelector('#quant-ubic-filter')?.addEventListener('change', (e) => {
      quantUbicFilter = e.target.value;
      draw();
    });

    root.querySelector('#mov-comp-filter').addEventListener('change', (e) => {
      movCompFilter = e.target.value;
      movPageState.page = 1;
      draw();
    });

    // (El toggle de modo de movimientos anterior no filtraba nada: removido.)

    root.querySelector('#btn-inv-ajuste')?.addEventListener('click', () => {
      openAjusteStockModal({ onSaved: () => renderInventarioView() });
    });

    root.querySelectorAll('[data-print-mov]').forEach(btn => btn.addEventListener('click', async () => {
      const m = movimientos.find(x => String(x.id) === String(btn.dataset.printMov));
      if (!m) return;
      try {
        let opId = m.referencia_tipo === 'operacion_stock' ? m.referencia_id : null;
        if (!opId && m.referencia_tipo && m.referencia_id) {
          const resOps = await api(`/api/operaciones-stock?referencia_tipo=${m.referencia_tipo}&referencia_id=${m.referencia_id}`).catch(() => null);
          const itemsOps = Array.isArray(resOps) ? resOps : (resOps?.items || []);
          opId = itemsOps.find(o => o.estado === ESTADOS_OP_STOCK.CONFIRMADO)?.id || itemsOps[0]?.id || null;
        }
        if (!opId) {
          toast('El movimiento no tiene una operación asociada para imprimir el remito.', true);
          return;
        }
        await openPdfFromGetEndpoint(`/api/print/remito/${opId}/pdf`);
      } catch (err) { toast(err.message, true); }
    }));
  };

  await draw();
}
