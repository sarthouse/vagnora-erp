import { esc, exportRowsToCSV } from '../format.js';
import { ICONS } from '../icons.js';
import { showConfirmModal } from './modalEngine.js';
import { toast } from '../api.js';
import { copiarFilasComoImagen } from './sheetExport.js';

let colMenuAbortCtrl = null;

function downloadCsv(filename, headers, matrixRows) {
  exportRowsToCSV(headers, matrixRows, filename || 'seleccion.csv');
}

function stripHtmlText(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  return (tmp.textContent || tmp.innerText || '').replace(/\s+/g, ' ').trim();
}

function extractSortComparable(val) {
  if (val === null || val === undefined) return { type: 'empty', val: '' };
  if (typeof val === 'number' && !Number.isNaN(val)) return { type: 'num', val };
  const s = String(val).trim();
  if (!s || s === '-') return { type: 'empty', val: '' };
  // Fecha ISO YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return { type: 'str', val: s };
  // Fecha DD/MM/YYYY
  const dmy = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmy) return { type: 'str', val: `${dmy[3]}-${dmy[2]}-${dmy[1]}` };
  // Número o moneda formateada ($ 1.234,56 o -1234.56)
  if (/^[-+$€\s]*[\d.,]+(%|\s*[a-zA-Z]{0,3})?$/.test(s)) {
    const clean = s.replace(/[^0-9,.-]/g, '');
    const normalized = clean.includes(',') && clean.includes('.')
      ? (clean.lastIndexOf(',') > clean.lastIndexOf('.') ? clean.replace(/\./g, '').replace(',', '.') : clean.replace(/,/g, ''))
      : clean.includes(',')
        ? clean.replace(',', '.')
        : clean;
    const n = Number(normalized);
    if (!Number.isNaN(n)) return { type: 'num', val: n };
  }
  return { type: 'str', val: s.toLowerCase() };
}

function compareSortValues(a, b, dir = 1) {
  if (a.type === 'empty' && b.type === 'empty') return 0;
  if (a.type === 'empty') return 1;
  if (b.type === 'empty') return -1;
  if (a.type === 'num' && b.type === 'num') return (a.val - b.val) * dir;
  return String(a.val).localeCompare(String(b.val), 'es', { numeric: true }) * dir;
}

function bindBulkBarAndCheckboxes(rootEl, { rows, idList, bulkActions = [], exportColumns = null, exportFilename = 'seleccion.csv', serverSide = false, totalRows: totalRowsAll = null, onExportAllRows = null, groupRowIds = null, preselectedIds = [], onSelectionChange = null }) {
  const bar = rootEl.querySelector('[data-bulk-bar]');
  const countEl = rootEl.querySelector('[data-bulk-count]');
  const clearBtn = rootEl.querySelector('[data-bulk-clear]');
  const allCb = rootEl.querySelector('[data-bulk-all]');
  const rowCbs = Array.from(rootEl.querySelectorAll('[data-bulk-row]'));
  const groupCbs = Array.from(rootEl.querySelectorAll('[data-bulk-group]'));
  if (!bar || (!rowCbs.length && !groupCbs.length)) return;

  const selected = new Set((preselectedIds || []).map(String));
  let lastClickedIdx = -1;

  const sync = () => {
    const n = selected.size;
    bar.hidden = n === 0;
    if (countEl) countEl.textContent = `${n} ${n === 1 ? 'seleccionado' : 'seleccionados'}`;
    if (allCb) {
      allCb.checked = n > 0 && n === idList.length;
      allCb.indeterminate = n > 0 && n < idList.length;
    }
    groupCbs.forEach(cb => {
      const rids = (groupRowIds && groupRowIds[cb.dataset.bulkGroup]) || [];
      const sel = rids.filter(rid => selected.has(String(rid))).length;
      cb.checked = rids.length > 0 && sel === rids.length;
      cb.indeterminate = sel > 0 && sel < rids.length;
      cb.closest('tr')?.classList.toggle('row-selected', rids.length > 0 && sel === rids.length);
    });
    rowCbs.forEach(cb => {
      const isSel = selected.has(cb.dataset.bulkRow);
      cb.checked = isSel;
      cb.closest('tr')?.classList.toggle('row-selected', isSel);
    });
    onSelectionChange?.([...selected]);
  };
  sync();

  allCb?.addEventListener('change', () => {
    if (allCb.checked) idList.forEach(rid => selected.add(String(rid)));
    else selected.clear();
    sync();
  });

  groupCbs.forEach(cb => {
    cb.addEventListener('change', () => {
      const rids = (groupRowIds && groupRowIds[cb.dataset.bulkGroup]) || [];
      if (cb.checked) rids.forEach(rid => selected.add(String(rid)));
      else rids.forEach(rid => selected.delete(String(rid)));
      sync();
    });
  });

  clearBtn?.addEventListener('click', () => {
    selected.clear();
    sync();
  });

  rowCbs.forEach((cb, idx) => {
    cb.addEventListener('click', (e) => {
      const id = cb.dataset.bulkRow;
      if (e.shiftKey && lastClickedIdx >= 0 && lastClickedIdx !== idx) {
        const [from, to] = lastClickedIdx < idx ? [lastClickedIdx, idx] : [idx, lastClickedIdx];
        const targetState = cb.checked;
        for (let i = from; i <= to; i++) {
          const rid = rowCbs[i].dataset.bulkRow;
          if (targetState) selected.add(rid);
          else selected.delete(rid);
        }
      } else {
        if (cb.checked) selected.add(id);
        else selected.delete(id);
      }
      lastClickedIdx = idx;
      sync();
    });
  });

  const getSelectedRows = () => {
    const out = [];
    for (let i = 0; i < idList.length; i++) {
      if (selected.has(idList[i])) out.push(rows[i]);
    }
    return out;
  };

  rootEl.querySelectorAll('[data-bulk-act]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const act = bulkActions.find(a => String(a.id) === String(btn.dataset.bulkAct));
      if (!act) return;
      const selRows = getSelectedRows();
      if (!selRows.length) return;
      if (act.confirm) {
        const msg = typeof act.confirm === 'function' ? act.confirm(selRows) : act.confirm;
        if (msg) {
          const ok = await showConfirmModal(msg, {
            title: act.label || 'Confirmar acción masiva',
            confirmText: act.confirmText || 'Continuar',
            danger: act.variant === 'danger',
          });
          if (!ok) return;
        }
      }
      btn.disabled = true;
      try {
        await act.onClick?.(selRows, { clear: () => { selected.clear(); sync(); } });
      } finally {
        btn.disabled = false;
      }
    });
  });

  rootEl.querySelector('[data-bulk-export]')?.addEventListener('click', async (e) => {
    let selRows = getSelectedRows();
    if (!selRows.length) return;
    // Server-side: si la selección cubre la página visible y hay más filas
    // filtradas, exportar el conjunto completo (no solo la página).
    if (serverSide && onExportAllRows && totalRowsAll !== null && selRows.length >= rows.length && Number(totalRowsAll) > rows.length) {
      const btn = e.currentTarget;
      if (btn) btn.disabled = true;
      try {
        selRows = await onExportAllRows();
      } catch (err) {
        if (btn) btn.disabled = false;
        return;
      }
      if (btn) btn.disabled = false;
      if (!selRows.length) return;
    }
    if (exportColumns) {
      const cols = exportColumns.filter(c => c.label && c.label.toLowerCase() !== 'acciones');
      const headers = cols.map(c => c.label);
      const matrix = selRows.map(r => cols.map(c => {
        if (typeof c.exportValue === 'function') return c.exportValue(r);
        if (c.key && r[c.key] !== undefined && r[c.key] !== null) {
          const v = r[c.key];
          if (typeof v === 'boolean') return v ? 1 : 0;
          if (typeof v === 'object') return JSON.stringify(v);
          return v;
        }
        if (c.render) return stripHtmlText(c.render(r));
        return '';
      }));
      downloadCsv(exportFilename, headers, matrix);
    } else {
      const table = rootEl.querySelector('table.data-table');
      if (!table) return;
      const ths = Array.from(table.querySelectorAll('thead th'));
      const keepIdx = ths
        .map((th, i) => ({
          i,
          text: th.dataset.colLabel || th.textContent.trim(),
          skip: th.classList.contains('bulk-col') || th.classList.contains('ve-col-picker-th'),
        }))
        .filter(x => !x.skip && x.text && x.text.toLowerCase() !== 'acciones');
      const headers = keepIdx.map(x => x.text);
      const trs = Array.from(table.querySelectorAll('tbody tr')).filter(tr => {
        const cb = tr.querySelector('[data-bulk-row]');
        return cb && selected.has(cb.dataset.bulkRow);
      });
      const matrix = trs.map(tr => {
        const tds = Array.from(tr.children);
        return keepIdx.map(x => (tds[x.i]?.textContent || '').replace(/\s+/g, ' ').trim());
      });
      downloadCsv(exportFilename, headers, matrix);
    }
  });
}

function renderBulkBarHtml(bulkActions = []) {
  return `
    <div class="bulk-bar" data-bulk-bar hidden>
      <div class="bulk-bar-info">
        <span data-bulk-count>0 seleccionados</span>
        <button type="button" class="btn btn-sm" data-bulk-clear>Limpiar</button>
      </div>
      <div class="bulk-bar-actions">
        ${bulkActions.map(a => {
          const cls = a.variant === 'primary' ? 'btn-primary' : a.variant === 'danger' ? 'btn-danger' : '';
          return `<button type="button" class="btn btn-sm ${cls}" data-bulk-act="${esc(a.id)}">${esc(a.label)}</button>`;
        }).join('')}
        <button type="button" class="btn btn-sm" data-bulk-export>Exportar CSV</button>
      </div>
    </div>
  `;
}

export function renderColPickerThHtml() {
  return `<th class="ve-col-picker-th" title="Mostrar u ocultar columnas"><button type="button" class="ve-col-picker-btn" data-ve-col-toggle aria-label="Mostrar u ocultar columnas" title="Mostrar u ocultar columnas">${ICONS.columns}</button></th>`;
}

export function renderColPickerMenuHtml(toggleableCols, hiddenCols) {
  return `
    <div class="ve-col-menu" data-ve-col-menu hidden>
      <div class="ve-col-menu-title">Columnas visibles</div>
      ${toggleableCols.map(({ id, label, lock }) => `
        <label class="ve-col-option">
          <input type="checkbox" data-ve-col-id="${esc(id)}" ${lock ? 'checked disabled' : (!hiddenCols.has(id) ? 'checked' : '')} />
          <span>${esc(label)}</span>
        </label>
      `).join('')}
      <div class="ve-col-menu-footer">
        <button type="button" class="btn btn-sm ve-col-reset-btn" data-ve-col-reset>Restaurar columnas y anchos</button>
      </div>
    </div>
  `;
}

let activeColMenuCleanup = null;
let activeColMenuReposition = null;

export function bindHeaderColumnPicker(triggerBtn, menuEl, { hiddenCols, onToggle, onReset }) {
  if (!triggerBtn || !menuEl) return;

  const closeMenu = () => {
    menuEl.hidden = true;
    if (activeColMenuCleanup === closeMenu) activeColMenuCleanup = null;
    if (activeColMenuReposition === positionMenu) activeColMenuReposition = null;
  };

  const positionMenu = () => {
    const rect = triggerBtn.getBoundingClientRect();
    menuEl.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    menuEl.style.left = 'auto';
    const menuH = menuEl.offsetHeight || 0;
    const maxTop = Math.max(8, window.innerHeight - menuH - 12);
    menuEl.style.top = `${Math.min(maxTop, rect.bottom + 4)}px`;
  };

  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = menuEl.hidden;
    if (activeColMenuCleanup && activeColMenuCleanup !== closeMenu) {
      activeColMenuCleanup();
    }
    menuEl.hidden = !willOpen;
    if (willOpen) {
      positionMenu();
      activeColMenuCleanup = closeMenu;
      activeColMenuReposition = positionMenu;
    } else {
      activeColMenuCleanup = null;
      activeColMenuReposition = null;
    }
  });

  menuEl.addEventListener('click', (e) => e.stopPropagation());

  menuEl.querySelectorAll('[data-ve-col-id]').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.disabled) return;
      const id = cb.dataset.veColId;
      if (cb.checked) hiddenCols.delete(id);
      else hiddenCols.add(id);
      onToggle?.(id, cb.checked);
    });
  });

  menuEl.querySelector('[data-ve-col-reset]')?.addEventListener('click', () => {
    closeMenu();
    onReset?.();
  });

  if (!colMenuAbortCtrl) {
    colMenuAbortCtrl = new AbortController();
    const { signal } = colMenuAbortCtrl;
    document.addEventListener('click', () => {
      activeColMenuCleanup?.();
    }, { signal });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') activeColMenuCleanup?.();
    }, { signal });
    window.addEventListener('scroll', (e) => {
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('[data-ve-col-menu]')) return;
      activeColMenuReposition?.();
    }, { capture: true, signal });
    window.addEventListener('resize', () => {
      activeColMenuReposition?.();
    }, { signal });
  }
}

export function destroyColMenuListeners() {
  if (colMenuAbortCtrl) {
    colMenuAbortCtrl.abort();
    colMenuAbortCtrl = null;
  }
}

export function mountColumnResizers(container, { colWidths = {}, onSave = null } = {}) {
  if (!container) return;
  container.querySelectorAll('th[data-col-id]').forEach(th => {
    // Ancho definido por la columna (data-ve-width/minwidth); el guardado por el usuario gana
    if (th.dataset.veWidth) th.style.width = th.dataset.veWidth;
    if (th.dataset.veMinwidth) th.style.minWidth = th.dataset.veMinwidth;
    const w = Number(colWidths[th.dataset.colId]);
    if (w >= 60) {
      th.style.width = `${w}px`;
      th.style.minWidth = `${w}px`;
    }
  });

  container.querySelectorAll('[data-ve-resize]').forEach(resizer => {
    resizer.addEventListener('click', (e) => e.stopPropagation());
    resizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const th = resizer.closest('th');
      const colId = resizer.dataset.veResize;
      if (!th || !colId) return;
      const startX = e.clientX;
      const startW = th.getBoundingClientRect().width;
      resizer.classList.add('is-resizing');
      document.body.classList.add('ve-col-resizing');

      const onMove = (ev) => {
        const nextW = Math.max(60, Math.round(startW + (ev.clientX - startX)));
        th.style.width = `${nextW}px`;
        th.style.minWidth = `${nextW}px`;
      };

      const onUp = (ev) => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        resizer.classList.remove('is-resizing');
        document.body.classList.remove('ve-col-resizing');
        const finalW = Math.max(60, Math.round(startW + (ev.clientX - startX)));
        th.style.width = `${finalW}px`;
        th.style.minWidth = `${finalW}px`;
        colWidths[colId] = finalW;
        if (typeof onSave === 'function') onSave(colWidths);
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

/**
 * Motor genérico de tablas de listado (ListView) con:
 * - Selección y acciones masivas (Shift+Click, Exportar CSV)
 * - Ordenamiento por columna (Click-to-sort en encabezados)
 * - Fila de totales opcional (c.sum / c.footer)
 * - Paginación ligera automática cuando hay más de pageSize filas
 * - Agrupamiento jerárquico desplegable de Vagnora (groupBy / groupByOptions)
 */
export function renderDataTable(container, {
  columns = [],
  rows = [],
  emptyText = 'Sin registros.',
  selectable = true,
  sortable = true,
  resizable = true,
  paginate = true,
  pageSize = 25,
  pageSizeOptions = [25, 50, 100, 0],
  serverSide = false,
  totalRows: serverTotalRows = null,
  page: initialPage = null,
  onPageChange = null,
  onExportAllRows = null,
  getRowId,
  bulkActions = [],
  copyActions = null,
  exportFilename = 'seleccion.csv',
  tableKey = '',
  groupBy = null,
  groupByOptions = [],
  defaultCollapsed = false,
  groupEmptyLabel = 'Sin definir',
  renderGroupRow = null,
  flattenSingleGroups = false,
  onGroupByChange = null,
  reorderColumns = true,
  onColumnReorder = null,
  onRowReorder = null,
  preselectedIds = [],
  onSelectionChange = null,
} = {}) {
  if (!container) return;
  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">${esc(emptyText)}</div>`;
    return;
  }

  const prefKey = `ve_table_prefs:${tableKey || `${window.location.pathname}:${container.id || 'default'}`}`;
  const loadPrefs = () => {
    try {
      const raw = localStorage.getItem(prefKey);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  };
  const savePrefs = (prefs) => {
    try { localStorage.setItem(prefKey, JSON.stringify(prefs)); } catch {}
  };
  const prefs = loadPrefs();
  const getColId = (c, idx) => String(c.key || c.label || `col_${idx}`);
  const getDefaultHiddenIds = () => columns
    .map((c, idx) => (c.defaultHidden ? getColId(c, idx) : null))
    .filter(Boolean);
  const hiddenCols = new Set(Array.isArray(prefs.hiddenCols) ? prefs.hiddenCols : getDefaultHiddenIds());
  const colWidths = (prefs.colWidths && typeof prefs.colWidths === 'object') ? { ...prefs.colWidths } : {};
  const ordenColsPrefs = Array.isArray(prefs.colOrder) ? prefs.colOrder.map(String) : [];
  const porColId = new Map(columns.map((c, i) => [getColId(c, i), c]));
  const columnasOrdenadas = [
    ...ordenColsPrefs.map(id => porColId.get(id)).filter(Boolean),
    ...columns.filter((c, i) => !ordenColsPrefs.includes(getColId(c, i))),
  ];
  let rowOrderIds = container.__veRowOrderIds || (Array.isArray(prefs.rowOrderIds) ? prefs.rowOrderIds.map(String) : null);

  let sortColIdx = container.__veSortColIdx ?? -1;
  let sortDir = container.__veSortDir ?? 1;
  if (sortColIdx < 0 && prefs.sortColId) {
    const idxPref = columns.findIndex((c, i) => getColId(c, i) === prefs.sortColId);
    if (idxPref >= 0) {
      sortColIdx = idxPref;
      sortDir = prefs.sortDir === -1 ? -1 : 1;
    }
  }
  let currentPage = container.__vePage ?? 1;
  let currentPageSize = container.__vePageSize !== undefined ? container.__vePageSize : pageSize;
  let activeGroupBy = container.__veGroupBy !== undefined
    ? container.__veGroupBy
    : (prefs.groupBy !== undefined ? prefs.groupBy : groupBy);
  const collapsedGroups = container.__veCollapsedGroups || new Set();
  container.__veCollapsedGroups = collapsedGroups;

  const resolveId = typeof getRowId === 'function' ? getRowId : (r, i) => (r?.id !== undefined && r?.id !== null ? r.id : i);

  const getColSortValue = (row, col) => {
    if (typeof col.sortValue === 'function') return extractSortComparable(col.sortValue(row));
    if (col.key && row[col.key] !== undefined) return extractSortComparable(row[col.key]);
    if (col.render) return extractSortComparable(stripHtmlText(col.render(row)));
    return { type: 'empty', val: '' };
  };

  const drawTable = () => {
    const visibleColumns = columnasOrdenadas.filter((c) => {
      const idx = columns.indexOf(c);
      const isAction = !c.label || c.label.toLowerCase() === 'acciones';
      return c.lock || isAction || !hiddenCols.has(getColId(c, idx));
    });
    const activeColumns = visibleColumns.length ? visibleColumns : columns;

    const orderedRows = [...rows];
    if (!serverSide && sortable && sortColIdx >= 0 && sortColIdx < columns.length) {
      const col = columns[sortColIdx];
      orderedRows.sort((a, b) => compareSortValues(getColSortValue(a, col), getColSortValue(b, col), sortDir));
    } else if (!serverSide && Array.isArray(rowOrderIds) && rowOrderIds.length) {
      const posById = new Map(rowOrderIds.map((id, i) => [String(id), i]));
      const posPorFila = new Map(rows.map((r, i) => [r, posById.has(String(resolveId(r, i))) ? posById.get(String(resolveId(r, i))) : Number.MAX_SAFE_INTEGER - i]));
      orderedRows.sort((a, b) => (posPorFila.get(a) ?? 0) - (posPorFila.get(b) ?? 0));
    }

    const totalRows = serverSide && serverTotalRows !== null ? Number(serverTotalRows) : orderedRows.length;
    const isGrouped = Boolean(activeGroupBy);
    const groupOpt = typeof activeGroupBy === 'string'
      ? (groupByOptions || []).find(o => o.key === activeGroupBy) || null
      : null;

    let groupedEntries = null;
    let visibleRows = orderedRows;
    let startIdx = 0;
    let totalPages = 1;
    let showPager = false;

    if (isGrouped) {
      const emptyLbl = groupOpt?.emptyLabel || groupEmptyLabel;
      const getGroupVal = typeof activeGroupBy === 'function'
        ? activeGroupBy
        : (typeof groupOpt?.getValue === 'function'
          ? groupOpt.getValue
          : (r) => r?.[activeGroupBy]);
      const gMap = new Map();
      for (const r of orderedRows) {
        const raw = getGroupVal(r);
        const key = (raw !== null && raw !== undefined && String(raw).trim() !== '') ? String(raw).trim() : emptyLbl;
        if (!gMap.has(key)) gMap.set(key, []);
        gMap.get(key).push(r);
      }
      groupedEntries = Array.from(gMap.entries()).sort(([ka], [kb]) => {
        if (ka === emptyLbl && kb !== emptyLbl) return 1;
        if (kb === emptyLbl && ka !== emptyLbl) return -1;
        return ka.localeCompare(kb, 'es', { numeric: true });
      });
      if (defaultCollapsed && !container.__veCollapsedInitFor?.[String(activeGroupBy)]) {
        container.__veCollapsedInitFor = { ...(container.__veCollapsedInitFor || {}), [String(activeGroupBy)]: true };
        for (const [k] of groupedEntries) collapsedGroups.add(k);
      }
      visibleRows = [];
      for (const [k, gRows] of groupedEntries) {
        if ((flattenSingleGroups && gRows.length === 1) || !collapsedGroups.has(k)) {
          visibleRows.push(...gRows);
        }
      }
    } else {
      const effectiveSize = paginate ? Number(currentPageSize || 0) : 0;
      if (serverSide && initialPage !== null) currentPage = Math.max(1, Number(initialPage) || 1);
      totalPages = effectiveSize > 0 ? Math.max(1, Math.ceil(totalRows / effectiveSize)) : 1;
      if (currentPage > totalPages) currentPage = totalPages;
      if (currentPage < 1) currentPage = 1;
      container.__vePage = currentPage;

      startIdx = effectiveSize > 0 ? (currentPage - 1) * effectiveSize : 0;
      visibleRows = (!serverSide && effectiveSize > 0 && totalRows > effectiveSize)
        ? orderedRows.slice(startIdx, startIdx + effectiveSize)
        : orderedRows;
      showPager = paginate && (serverSide ? totalRows > 0 : totalRows > Math.min(...pageSizeOptions.filter(n => n > 0), pageSize || 25));
    }
    const fromNum = totalRows === 0 ? 0 : startIdx + 1;
    const toNum = startIdx + visibleRows.length;

    const idList = visibleRows.map((r, i) => String(resolveId(r, i)));
    const hasFooter = activeColumns.some(c => typeof c.sum === 'function' || c.footer !== undefined);
    const toggleableCols = columnasOrdenadas
      .map((c) => ({ idx: columns.indexOf(c), id: getColId(c, columns.indexOf(c)), label: c.label, lock: Boolean(c.lock) }))
      .filter(c => c.label && c.label.toLowerCase() !== 'acciones');
    const showColPicker = toggleableCols.length > 1;
    const puedeReordenarFilas = Boolean(onRowReorder) && !serverSide && !groupedEntries && sortColIdx < 0 && visibleRows.length === orderedRows.length;
    const totalColSpan = activeColumns.length + (selectable ? 1 : 0) + (puedeReordenarFilas ? 1 : 0) + (showColPicker ? 1 : 0);

    const renderDataRow = (r, visibleIdx, isTreeChild = false) => {
      const rid = idList[visibleIdx];
      return `
        <tr data-row-id="${esc(rid)}" ${isTreeChild ? 'class="ve-tree-child-row"' : ''}>
          ${selectable ? `<td class="bulk-col"><input type="checkbox" class="bulk-check" data-bulk-row="${esc(rid)}" /></td>` : ''}
          ${puedeReordenarFilas ? `<td class="ve-drag-handle" data-ve-row-handle="${esc(rid)}" title="Arrastrar para reordenar" aria-label="Arrastrar para reordenar fila">⠿</td>` : ''}
          ${activeColumns.map(c => {
            const content = c.render ? c.render(r) : esc(r[c.key] ?? '');
            const tdCls = [
              c.align === 'right' ? 'num' : '',
              c.nowrap ? 'nowrap' : '',
            ].filter(Boolean).join(' ');
            return `<td class="${tdCls}">${content}</td>`;
          }).join('')}
          ${showColPicker ? '<td class="ve-col-picker-td"></td>' : ''}
        </tr>
      `;
    };

    let tbodyHtml = '';
    const groupRowIds = {};
    if (groupedEntries) {
      let cursor = 0;
      for (const [gKey, gRows] of groupedEntries) {
        const ridsDelGrupo = gRows.map((_, gi) => idList[cursor + gi]).filter(v => v !== undefined);
        groupRowIds[gKey] = ridsDelGrupo;
        if (flattenSingleGroups && gRows.length === 1) {
          tbodyHtml += renderDataRow(gRows[0], cursor, false);
          cursor++;
          continue;
        }
        const isCollapsed = collapsedGroups.has(gKey);
        const caretHtml = `<span class="ve-tree-caret">${isCollapsed ? '▸' : '▾'}</span>`;
        if (typeof renderGroupRow === 'function') {
          tbodyHtml += `<tr class="ve-tree-group-row" data-ve-group="${esc(gKey)}">${renderGroupRow(gKey, gRows, isCollapsed, caretHtml, activeColumns, { selectable, showColPicker, groupRowIds: ridsDelGrupo })}</tr>`;
        } else {
          const hasGroupSums = activeColumns.some(c => typeof c.sum === 'function');
          if (hasGroupSums) {
            tbodyHtml += `
              <tr class="ve-tree-group-row" data-ve-group="${esc(gKey)}">
                ${selectable ? `<td class="bulk-col"><input type="checkbox" class="bulk-check" data-bulk-group="${esc(gKey)}" title="Seleccionar variantes del grupo" aria-label="Seleccionar variantes del grupo ${esc(gKey)}" /></td>` : ''}
                ${activeColumns.map((c, idx) => {
                  if (idx === 0) {
                    return `<td>${caretHtml}<span>${esc(gKey)}</span><span class="ve-tree-badge">(${gRows.length})</span></td>`;
                  }
                  if (typeof c.sum === 'function') {
                    return `<td class="${c.align === 'right' ? 'num' : ''}">${c.sum(gRows)}</td>`;
                  }
                  return '<td></td>';
                }).join('')}
                ${showColPicker ? '<td class="ve-col-picker-td"></td>' : ''}
              </tr>
            `;
          } else {
            tbodyHtml += `
              <tr class="ve-tree-group-row" data-ve-group="${esc(gKey)}">
                ${selectable ? `<td class="bulk-col"><input type="checkbox" class="bulk-check" data-bulk-group="${esc(gKey)}" title="Seleccionar variantes del grupo" aria-label="Seleccionar variantes del grupo ${esc(gKey)}" /></td>` : ''}
                <td colspan="${totalColSpan - (selectable ? 1 : 0)}">${caretHtml}<span>${esc(gKey)}</span><span class="ve-tree-badge">(${gRows.length})</span></td>
              </tr>
            `;
          }
        }
        if (!isCollapsed) {
          for (let j = 0; j < gRows.length; j++) {
            tbodyHtml += renderDataRow(gRows[j], cursor, true);
            cursor++;
          }
        } else {
          cursor += gRows.length;
        }
      }
    } else {
      tbodyHtml = visibleRows.map((r, i) => renderDataRow(r, i, false)).join('');
    }

    const showGroupBar = (groupByOptions && groupByOptions.length > 0) || isGrouped;

    container.innerHTML = `
      ${showGroupBar ? `
        <div class="ve-table-groupbar">
          <div class="ve-table-groupbar-left">
            ${groupByOptions.length ? `
              <span class="muted nowrap">Agrupar por:</span>
              <select class="w-auto ve-group-select" data-ve-group-by aria-label="Agrupar por">
                <option value="">Sin agrupar</option>
                ${groupByOptions.map(o => `<option value="${esc(o.key)}" ${activeGroupBy === o.key ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
              </select>
            ` : ''}
            ${isGrouped ? `
              <button type="button" class="btn btn-sm" data-ve-expand-all>Expandir todo</button>
              <button type="button" class="btn btn-sm" data-ve-collapse-all>Contraer todo</button>
            ` : ''}
          </div>
          ${isGrouped ? `<span class="muted ve-table-groupbar-meta">${groupedEntries.length} grupos · ${totalRows} registros</span>` : ''}
        </div>
      ` : ''}
      ${selectable ? renderBulkBarHtml(bulkActions) : ''}
      ${(copyActions?.image || copyActions?.text) ? `<div class="actions ve-sheet-copybar mb-sm">${copyActions?.image ? '<button type="button" class="btn btn-sm btn-secondary" data-ve-copy-image>Copiar imagen</button>' : ''}${copyActions?.text ? '<button type="button" class="btn btn-sm btn-secondary" data-ve-copy-text>Copiar texto</button>' : ''}</div>` : ''}
      <div class="table-wrap" data-tour="data-table">
        <table class="data-table${selectable ? '' : ' no-bulk'}">
          <thead>
            <tr>
              ${selectable ? '<th class="bulk-col"><input type="checkbox" class="bulk-check" data-bulk-all title="Seleccionar todos" /></th>' : ''}
              ${puedeReordenarFilas ? '<th class="ve-drag-th"></th>' : ''}
              ${activeColumns.map((c) => {
                const idx = columns.indexOf(c);
                const colId = getColId(c, idx);
                const isActionCol = !c.label || c.label.toLowerCase() === 'acciones' || c.sortable === false;
                const isFixedAction = !c.label || c.label.toLowerCase() === 'acciones';
                const canSort = sortable && !isActionCol;
                const canResize = resizable && !isFixedAction && c.resizable !== false;
                const activeSort = sortColIdx === idx;
                const arrow = activeSort ? (sortDir === 1 ? ' ▲' : ' ▼') : '';
                const cls = [
                  c.align === 'right' ? 'num' : '',
                  canSort ? 've-sortable-th' : '',
                  activeSort ? 've-sorted-th' : '',
                  canResize ? 've-resizable-th' : '',
                ].filter(Boolean).join(' ');
                const widthAttrs = [
                  c.width !== undefined ? `data-ve-width="${esc(typeof c.width === 'number' ? `${c.width}px` : c.width)}"` : '',
                  c.minWidth !== undefined ? `data-ve-minwidth="${esc(typeof c.minWidth === 'number' ? `${c.minWidth}px` : c.minWidth)}"` : '',
                ].filter(Boolean).join(' ');
                return `<th class="${cls}" data-col-id="${esc(colId)}" data-col-label="${esc(c.label)}" ${reorderColumns && !isFixedAction ? 'data-ve-col-drag="1"' : ''} ${widthAttrs} ${canSort ? `data-ve-sort="${idx}" tabindex="0" role="button" aria-label="Ordenar por ${esc(c.label)}" aria-sort="${activeSort ? (sortDir === 1 ? 'ascending' : 'descending') : 'none'}" title="Ordenar por ${esc(c.label)}"` : ''}>${c.help ? `<span class="ve-th-help" data-help="${esc(c.help)}" tabindex="0">${esc(c.label)}</span>` : esc(c.label)}${arrow ? `<span class="ve-sort-ind">${arrow}</span>` : ''}${canResize ? `<span class="ve-col-resizer" data-ve-resize="${esc(colId)}" aria-hidden="true"></span>` : ''}</th>`;
              }).join('')}
              ${showColPicker ? renderColPickerThHtml() : ''}
            </tr>
          </thead>
          <tbody>
            ${tbodyHtml}
          </tbody>
          ${hasFooter ? `
            <tfoot>
              <tr>
                ${selectable ? '<td class="bulk-col"></td>' : ''}
                ${puedeReordenarFilas ? '<td></td>' : ''}
                ${activeColumns.map((c, idx) => {
                  const content = typeof c.sum === 'function'
                    ? c.sum(orderedRows)
                    : (c.footer !== undefined ? c.footer : (idx === 0 ? 'Totales' : ''));
                  return `<td class="${c.align === 'right' ? 'num' : ''}">${content}</td>`;
                }).join('')}
                ${showColPicker ? '<td class="ve-col-picker-td"></td>' : ''}
              </tr>
            </tfoot>
          ` : ''}
        </table>
      </div>
      ${showColPicker ? renderColPickerMenuHtml(toggleableCols, hiddenCols) : ''}
      ${showPager ? `
        <div class="ve-table-pager">
          <div class="sx-72fafc">
            <span class="muted">Mostrando ${fromNum}–${toNum} de ${totalRows} registros</span>
            <select class="input-sm sx-83b5ce" data-ve-page-size title="Registros por página">
              ${pageSizeOptions.map(opt => `<option value="${opt}" ${Number(currentPageSize) === Number(opt) ? 'selected' : ''}>${opt === 0 ? 'Todos' : `${opt} / pág.`}</option>`).join('')}
            </select>
          </div>
          ${totalPages > 1 ? `
            <div class="ve-pager-controls">
              <button type="button" class="btn btn-sm" data-ve-page="prev" ${currentPage <= 1 ? 'disabled' : ''}>‹ Anterior</button>
              <span class="ve-pager-info">Página ${currentPage} de ${totalPages}</span>
              <button type="button" class="btn btn-sm" data-ve-page="next" ${currentPage >= totalPages ? 'disabled' : ''}>Siguiente ›</button>
            </div>
          ` : ''}
        </div>
      ` : ''}
    `;

    if (selectable) {
      bindBulkBarAndCheckboxes(container, {
        rows: visibleRows,
        idList,
        bulkActions,
        exportColumns: activeColumns,
        exportFilename,
        serverSide,
        totalRowsAll: totalRows,
        onExportAllRows,
        groupRowIds,
        preselectedIds,
        onSelectionChange,
      });
    }

    if (copyActions?.image || copyActions?.text) {
      const colsCopy = activeColumns.filter((c) => c.label && c.label.toLowerCase() !== 'acciones');
      const valorCopy = (r, c) => {
        if (typeof c.exportValue === 'function') return c.exportValue(r) ?? '';
        if (c.key && r[c.key] !== undefined && r[c.key] !== null) {
          const v = r[c.key];
          if (typeof v === 'boolean') return v ? 1 : 0;
          if (typeof v === 'object') return JSON.stringify(v);
          return v;
        }
        if (c.render) return stripHtmlText(c.render(r));
        return '';
      };
      const matrizCopy = () => {
        const selIds = new Set(Array.from(container.querySelectorAll('[data-bulk-row]:checked')).map((cb) => cb.dataset.bulkRow));
        const selRows = selIds.size ? visibleRows.filter((r, i) => selIds.has(String(idList[i]))) : [];
        return {
          headers: colsCopy.map((c) => String(c.label)),
          aligns: colsCopy.map((c) => (c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : 'left')),
          colWidths: colsCopy.map((c) => Math.min(300, Math.max(60, Number(colWidths[getColId(c, columns.indexOf(c))]) || Number(c.width) || 150))),
          rows: (selRows.length ? selRows : visibleRows).map((r) => colsCopy.map((c) => valorCopy(r, c))),
          seleccionadas: selRows.length,
        };
      };
      container.querySelector('[data-ve-copy-text]')?.addEventListener('click', async () => {
        const { headers, rows, seleccionadas } = matrizCopy();
        const encabezado = [copyActions?.title, copyActions?.subtitle].filter(Boolean).join('\n');
        const tsv = `${encabezado ? `${encabezado}\n\n` : ''}${[headers.join('\t'), ...rows.map((r) => r.map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'))].join('\n')}`;
        const msgOk = seleccionadas ? `${seleccionadas} línea(s) copiada(s) como texto` : 'Tabla copiada como texto';
        try {
          await navigator.clipboard.writeText(tsv);
          toast(msgOk, 'success');
        } catch {
          const ta = document.createElement('textarea');
          ta.value = tsv;
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand?.('copy');
          ta.remove();
          if (ok) toast(msgOk, 'success');
          else toast('No se pudo copiar al portapapeles', true);
        }
      });
      container.querySelector('[data-ve-copy-image]')?.addEventListener('click', async () => {
        const { headers, rows, aligns, colWidths: anchoCols, seleccionadas } = matrizCopy();
        const filename = String(exportFilename || 'tabla.csv').replace(/\.csv$/i, '') + '.png';
        const copiado = await copiarFilasComoImagen({ headers, rows, aligns, colWidths: anchoCols, title: copyActions?.title || '', subtitle: copyActions?.subtitle || '', filename });
        toast(copiado ? (seleccionadas ? `${seleccionadas} línea(s) copiada(s) como imagen` : 'Imagen copiada al portapapeles') : 'Imagen descargada (el portapapeles no aceptó la copia)', copiado ? 'success' : true);
      });
    }

    const emitServerPage = () => {
      const col = sortColIdx >= 0 && sortColIdx < columns.length ? columns[sortColIdx] : null;
      onPageChange?.({
        page: currentPage,
        pageSize: currentPageSize,
        sortBy: col?.sortKey || col?.key || null,
        sortDir: sortDir === -1 ? 'DESC' : 'ASC',
      });
    };

    const toggleOrden = (idx) => {
      if (sortColIdx === idx) {
        if (sortDir === 1) sortDir = -1;
        else { sortColIdx = -1; sortDir = 1; }
      } else {
        sortColIdx = idx;
        sortDir = 1;
      }
      container.__veSortColIdx = sortColIdx;
      container.__veSortDir = sortDir;
      savePrefs({
        ...loadPrefs(),
        sortColId: sortColIdx >= 0 ? getColId(columns[sortColIdx], sortColIdx) : null,
        sortDir,
      });
      if (serverSide && typeof onPageChange === 'function') {
        currentPage = 1;
        emitServerPage();
        return;
      }
      drawTable();
    };

    container.querySelectorAll('[data-ve-sort]').forEach(th => {
      th.addEventListener('click', () => toggleOrden(Number(th.dataset.veSort)));
      th.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleOrden(Number(th.dataset.veSort));
        }
      });
    });

    if (reorderColumns) {
      let dragColId = null;
      container.querySelectorAll('th[data-ve-col-drag]').forEach(th => {
        th.addEventListener('mousedown', (e) => {
          if (e.target.closest('.ve-col-resizer')) return;
          th.draggable = true;
        });
        th.addEventListener('dragstart', (e) => {
          if (th.dataset.colLabel?.toLowerCase() === 'acciones') { e.preventDefault(); return; }
          dragColId = th.dataset.colId;
          th.classList.add('ve-col-dragging');
          try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragColId); } catch { /* sin dataTransfer */ }
        });
        th.addEventListener('dragend', () => {
          dragColId = null;
          th.draggable = false;
          th.classList.remove('ve-col-dragging');
          container.querySelectorAll('.ve-col-drop-before, .ve-col-drop-after').forEach(x => x.classList.remove('ve-col-drop-before', 've-col-drop-after'));
        });
        th.addEventListener('dragover', (e) => {
          if (!dragColId || th.dataset.colId === dragColId) return;
          e.preventDefault();
          const rect = th.getBoundingClientRect();
          const after = (e.clientX - rect.left) > rect.width / 2;
          th.classList.toggle('ve-col-drop-after', after);
          th.classList.toggle('ve-col-drop-before', !after);
        });
        th.addEventListener('dragleave', () => th.classList.remove('ve-col-drop-before', 've-col-drop-after'));
        th.addEventListener('drop', (e) => {
          e.preventDefault();
          const targetId = th.dataset.colId;
          if (!dragColId || dragColId === targetId) return;
          const rect = th.getBoundingClientRect();
          const after = (e.clientX - rect.left) > rect.width / 2;
          const ids = columnasOrdenadas.map((c) => getColId(c, columns.indexOf(c)));
          const from = ids.indexOf(dragColId);
          if (from < 0) return;
          ids.splice(from, 1);
          let to = ids.indexOf(targetId);
          if (to < 0) to = ids.length;
          if (after) to += 1;
          ids.splice(to, 0, dragColId);
          savePrefs({ ...loadPrefs(), colOrder: ids });
          onColumnReorder?.(ids);
          drawTable();
        });
      });
    }

    if (puedeReordenarFilas) {
      let dragRowId = null;
      const filasTbody = () => Array.from(container.querySelectorAll('tbody tr[data-row-id]'));
      container.querySelectorAll('[data-ve-row-handle]').forEach(handle => {
        handle.addEventListener('mousedown', () => {
          handle.closest('tr')?.setAttribute('draggable', 'true');
        });
      });
      container.querySelectorAll('tbody tr[data-row-id]').forEach(tr => {
        tr.addEventListener('dragstart', (e) => {
          dragRowId = tr.dataset.rowId;
          tr.classList.add('ve-row-dragging');
          try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragRowId); } catch { /* sin dataTransfer */ }
        });
        tr.addEventListener('dragend', () => {
          dragRowId = null;
          tr.removeAttribute('draggable');
          tr.classList.remove('ve-row-dragging');
          container.querySelectorAll('.ve-row-drop-before, .ve-row-drop-after').forEach(x => x.classList.remove('ve-row-drop-before', 've-row-drop-after'));
        });
        tr.addEventListener('dragover', (e) => {
          if (!dragRowId || tr.dataset.rowId === dragRowId) return;
          e.preventDefault();
          const rect = tr.getBoundingClientRect();
          const after = (e.clientY - rect.top) > rect.height / 2;
          tr.classList.toggle('ve-row-drop-after', after);
          tr.classList.toggle('ve-row-drop-before', !after);
        });
        tr.addEventListener('dragleave', () => tr.classList.remove('ve-row-drop-before', 've-row-drop-after'));
        tr.addEventListener('drop', (e) => {
          e.preventDefault();
          const targetId = tr.dataset.rowId;
          if (!dragRowId || dragRowId === targetId) return;
          const rect = tr.getBoundingClientRect();
          const after = (e.clientY - rect.top) > rect.height / 2;
          const ids = orderedRows.map((r, i) => String(resolveId(r, i)));
          const from = ids.indexOf(dragRowId);
          if (from < 0) return;
          const [movida] = orderedRows.splice(from, 1);
          ids.splice(from, 1);
          let to = ids.indexOf(targetId);
          if (to < 0) to = ids.length;
          if (after) to += 1;
          orderedRows.splice(to, 0, movida);
          ids.splice(to, 0, dragRowId);
          rowOrderIds = ids;
          container.__veRowOrderIds = ids;
          savePrefs({ ...loadPrefs(), rowOrderIds: ids });
          onRowReorder?.(orderedRows);
          drawTable();
        });
      });
      void filasTbody;
    }

    container.querySelector('[data-ve-page-size]')?.addEventListener('change', (e) => {
      currentPageSize = Number(e.target.value);
      container.__vePageSize = currentPageSize;
      currentPage = 1;
      if (serverSide && typeof onPageChange === 'function') { emitServerPage(); return; }
      drawTable();
    });
    container.querySelector('[data-ve-page="prev"]')?.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        if (serverSide && typeof onPageChange === 'function') { emitServerPage(); return; }
        drawTable();
      }
    });
    container.querySelector('[data-ve-page="next"]')?.addEventListener('click', () => {
      if (currentPage < totalPages) {
        currentPage++;
        if (serverSide && typeof onPageChange === 'function') { emitServerPage(); return; }
        drawTable();
      }
    });

    container.querySelector('[data-ve-group-by]')?.addEventListener('change', (e) => {
      activeGroupBy = e.target.value || null;
      container.__veGroupBy = activeGroupBy;
      collapsedGroups.clear();
      currentPage = 1;
      savePrefs({ ...loadPrefs(), hiddenCols: [...hiddenCols], groupBy: activeGroupBy });
      if (typeof onGroupByChange === 'function') {
        onGroupByChange(activeGroupBy);
        return;
      }
      drawTable();
    });

    container.querySelector('[data-ve-expand-all]')?.addEventListener('click', () => {
      collapsedGroups.clear();
      drawTable();
    });

    container.querySelector('[data-ve-collapse-all]')?.addEventListener('click', () => {
      if (groupedEntries) {
        for (const [k] of groupedEntries) collapsedGroups.add(k);
        drawTable();
      }
    });

    container.querySelectorAll('[data-ve-group]').forEach(tr => {
      tr.addEventListener('click', (e) => {
        if (e.target?.closest?.('input, button, a, select, textarea')) return;
        const gKey = tr.dataset.veGroup;
        if (collapsedGroups.has(gKey)) collapsedGroups.delete(gKey);
        else collapsedGroups.add(gKey);
        drawTable();
      });
    });

    if (showColPicker) {
      bindHeaderColumnPicker(
        container.querySelector('[data-ve-col-toggle]'),
        container.querySelector('[data-ve-col-menu]'),
        {
          hiddenCols,
          onToggle: () => {
            savePrefs({ ...loadPrefs(), hiddenCols: [...hiddenCols], colWidths });
            drawTable();
          },
          onReset: () => {
            hiddenCols.clear();
            getDefaultHiddenIds().forEach(id => hiddenCols.add(id));
            Object.keys(colWidths).forEach(k => delete colWidths[k]);
            try { localStorage.removeItem(prefKey); } catch {}
            drawTable();
          },
        }
      );
    }

    if (resizable) {
      mountColumnResizers(container, {
        colWidths,
        onSave: () => savePrefs({ ...loadPrefs(), hiddenCols: [...hiddenCols], colWidths }),
      });
    }
  };

  drawTable();
}

/**
 * Agrega selección, barra de acciones masivas y ordenamiento por columna a una tabla HTML existente.
 */
export function attachBulkSelection(container, {
  rows = [],
  getRowId,
  bulkActions = [],
  exportFilename = 'seleccion.csv',
  tableSelector = 'table.data-table',
} = {}) {
  if (!container) return;
  const table = container.matches(tableSelector) ? container : container.querySelector(tableSelector);
  if (!table) return;
  const tbody = table.querySelector('tbody');
  const tbodyRows = Array.from(table.querySelectorAll('tbody tr'));
  if (!tbodyRows.length) return;

  // Evitar duplicar si ya fue adjuntado
  if (table.querySelector('th.bulk-col')) return;

  const resolveId = typeof getRowId === 'function' ? getRowId : (r, i) => (r?.id !== undefined && r?.id !== null ? r.id : i);
  const idList = tbodyRows.map((tr, i) => {
    const r = rows[i];
    if (r !== undefined) return String(resolveId(r, i));
    return String(tr.dataset.rowId ?? tr.dataset.id ?? i);
  });

  const headTr = table.querySelector('thead tr');
  if (headTr) {
    const th = document.createElement('th');
    th.className = 'bulk-col';
    th.innerHTML = '<input type="checkbox" class="bulk-check" data-bulk-all title="Seleccionar todos" />';
    headTr.insertBefore(th, headTr.firstChild);

    // Habilitar ordenamiento click-to-sort en encabezados de tablas estáticas
    const allThs = Array.from(headTr.children);
    allThs.forEach((colTh, colIdx) => {
      if (colIdx === 0) return;
      const label = colTh.textContent.trim();
      if (!label || label.toLowerCase() === 'acciones') return;
      colTh.dataset.colLabel = label;
      colTh.classList.add('ve-sortable-th');
      colTh.title = `Ordenar por ${label}`;
      colTh.addEventListener('click', () => {
        const prevDir = Number(colTh.dataset.sortDir || 0);
        const nextDir = prevDir === 1 ? -1 : 1;
        allThs.forEach(h => {
          delete h.dataset.sortDir;
          h.classList.remove('ve-sorted-th');
          h.querySelector('.ve-sort-ind')?.remove();
        });
        colTh.dataset.sortDir = String(nextDir);
        colTh.classList.add('ve-sorted-th');
        const ind = document.createElement('span');
        ind.className = 've-sort-ind';
        ind.textContent = nextDir === 1 ? ' ▲' : ' ▼';
        colTh.appendChild(ind);

        const currentTrs = Array.from(tbody.querySelectorAll('tr'));
        currentTrs.sort((trA, trB) => {
          const cellA = trA.children[colIdx]?.textContent || '';
          const cellB = trB.children[colIdx]?.textContent || '';
          return compareSortValues(extractSortComparable(cellA), extractSortComparable(cellB), nextDir);
        });
        currentTrs.forEach(tr => tbody.appendChild(tr));
      });
    });
  }

  tbodyRows.forEach((tr, i) => {
    const td = document.createElement('td');
    td.className = 'bulk-col';
    td.innerHTML = `<input type="checkbox" class="bulk-check" data-bulk-row="${esc(idList[i])}" />`;
    tr.insertBefore(td, tr.firstChild);
  });

  // El pie también lleva la columna inyectada: sin esto, los totales de la
  // fila de totales quedan corridos una columna a la izquierda.
  const footTr = table.querySelector('tfoot tr');
  if (footTr) {
    const footCells = Array.from(footTr.children);
    if (footCells.length === 1 && footCells[0].hasAttribute('colspan')) {
      footCells[0].setAttribute('colspan', String(Number(footCells[0].getAttribute('colspan') || 1) + 1));
    } else {
      const td = document.createElement('td');
      td.className = 'bulk-col';
      footTr.insertBefore(td, footTr.firstChild);
    }
  }

  const barWrap = document.createElement('div');
  barWrap.innerHTML = renderBulkBarHtml(bulkActions);
  const barEl = barWrap.firstElementChild;
  const tableWrap = table.closest('.table-wrap') || table;
  tableWrap.parentNode.insertBefore(barEl, tableWrap);

  bindBulkBarAndCheckboxes(tableWrap.parentNode, {
    rows: rows.length ? rows : tbodyRows.map((tr, i) => ({ id: idList[i], _tr: tr })),
    idList,
    bulkActions,
    exportFilename,
  });

  attachTableToolbar(table);
}

function attachTableToolbar(table) {
  if (!table || table.dataset.veToolbarBound === '1') return;
  const tableWrap = table.closest('.table-wrap') || table;
  const parent = tableWrap.parentNode;
  if (!parent) {
    table.dataset.veToolbarBound = '1';
    return;
  }
  const headTr = table.querySelector('thead tr');
  if (!headTr || headTr.querySelector('.ve-col-picker-th')) {
    table.dataset.veToolbarBound = '1';
    return;
  }
  table.dataset.veToolbarBound = '1';

  const ths = Array.from(headTr.children);
  const toggleable = ths
    .map((th, idx) => ({
      idx,
      id: (th.textContent || '').replace(/[▲▼]/g, '').trim(),
      label: (th.textContent || '').replace(/[▲▼]/g, '').trim(),
      isBulk: th.classList.contains('bulk-col'),
    }))
    .filter(c => !c.isBulk && c.label && c.label.toLowerCase() !== 'acciones');

  if (toggleable.length <= 1) return;

  const firstLabel = toggleable.slice(0, 3).map(c => c.label).join('|');
  const prefKey = `ve_table_prefs:${window.location.pathname}:${table.id || firstLabel || 'manual'}`;
  const loadPrefs = () => {
    try { return JSON.parse(localStorage.getItem(prefKey) || '{}'); } catch { return {}; }
  };
  const savePrefs = (p) => {
    try { localStorage.setItem(prefKey, JSON.stringify(p)); } catch {}
  };

  const prefs = loadPrefs();
  const hiddenCols = new Set(Array.isArray(prefs.hiddenCols) ? prefs.hiddenCols : []);

  const applyPrefs = () => {
    const allRows = table.querySelectorAll('thead tr, tbody tr, tfoot tr');
    allRows.forEach(tr => {
      const cells = Array.from(tr.children);
      if (cells.length === 1 && cells[0].hasAttribute('colspan')) return;
      toggleable.forEach(({ idx, id }) => {
        const cell = cells[idx];
        if (cell) cell.classList.toggle('ve-col-hidden', hiddenCols.has(id));
      });
    });
  };

  const thWrap = document.createElement('tr');
  thWrap.innerHTML = renderColPickerThHtml();
  headTr.appendChild(thWrap.firstElementChild);

  table.querySelectorAll('tbody tr, tfoot tr').forEach(tr => {
    const cells = Array.from(tr.children);
    if (cells.length === 1 && cells[0].hasAttribute('colspan')) {
      cells[0].setAttribute('colspan', String(Number(cells[0].getAttribute('colspan') || 1) + 1));
      return;
    }
    const td = document.createElement('td');
    td.className = 've-col-picker-td';
    tr.appendChild(td);
  });

  const menuWrap = document.createElement('div');
  menuWrap.innerHTML = renderColPickerMenuHtml(toggleable, hiddenCols);
  const colMenu = menuWrap.firstElementChild;
  parent.appendChild(colMenu);

  const colToggle = headTr.querySelector('[data-ve-col-toggle]');
  bindHeaderColumnPicker(colToggle, colMenu, {
    hiddenCols,
    onToggle: () => {
      savePrefs({ hiddenCols: [...hiddenCols] });
      applyPrefs();
    },
  });

  applyPrefs();
}

/**
 * Observa un contenedor raíz (ej. #app-view) y adjunta selección + Exportar CSV + Ordenamiento
 * a cualquier <table class="data-table"> de listado que no esté dentro de un <form> o modal
 * ni tenga la clase .no-bulk ni ya haya sido inicializada.
 */
export function observeTableBulkSelection(rootEl) {
  if (!rootEl || rootEl.dataset.bulkObserverBound) return;
  rootEl.dataset.bulkObserverBound = '1';

  const scan = () => {
    rootEl.querySelectorAll('table.data-table').forEach(table => {
      if (table.closest('form')) return;
      if (table.closest('.ve-modal')) return;
      if (table.classList.contains('no-bulk')) return;
      if (!table.querySelector('thead tr')) return;
      if (table.querySelector('th.bulk-col')) return;
      const tbodyRows = table.querySelectorAll('tbody tr');
      if (!tbodyRows.length) return;
      if (tbodyRows.length === 1 && tbodyRows[0].children.length === 1 && tbodyRows[0].firstElementChild?.hasAttribute('colspan')) return;
      attachBulkSelection(table, { exportFilename: 'listado_seleccion.csv' });
    });
  };

  let scheduled = false;
  const obs = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      scan();
    });
  });
  obs.observe(rootEl, { childList: true, subtree: true });
  scan();
}
