import { esc, exportRowsToCSV } from '../format.js';
import { ICONS } from '../icons.js';
import { mountMultiSelect, mountCombobox } from '../autocomplete.js';
import { mountColumnResizers, bindHeaderColumnPicker, renderColPickerMenuHtml, renderColPickerThHtml } from './tableEngine.js';
import { showPromptModal, showConfirmModal } from './modalEngine.js';
import { exportSheetRangeToPng, exportSheetRangeToPdf, copiarFilasComoImagen } from './sheetExport.js';
import { toast } from '../api.js';
import { pasoDe, valorTrasStep, expandirColumnasStepper } from './sheetSteps.js';

const pendingSheetFocus = new Map();

/**
 * Motor de tabla tipo hoja de cálculo (Spreadsheet Grid) para edición rápida inline,
 * navegación por teclado (Tab, Enter, Flechas, Esc) y pegado TSV desde planillas de cálculo.
 */
export function renderSpreadsheetTable(container, opts = {}) {
  const {
    rows = [],
    emptyText = 'Sin registros.',
    getRowId = (r, i) => r?.id ?? i,
    onCellChange = null,
    onDeleteRow = null,
    canDeleteRow = null,
    onAddRow = null,
    addRowLabel = '+ Agregar línea',
    defaultNewRow = null,
    onCreateRow = null,
    extraActions = null,
    footerHtml = '',
    tfootHtml = '',
    tfootId = '',
    compact = true,
    pasteEnabled = true,
    showDirty = true,
    className = '',
    groupBy = null,
    renderGroupRow = null,
    defaultCollapsed = false,
    resizable = true,
    tableKey = '',
    selectable = false,
    columnVisibility = false,
    copyActions = null,
    bulkActions = [],
    exportFilename = 'seleccion.csv',
    reorderColumns = true,
    onColumnReorder = null,
    onRowReorder = null,
  } = opts;
  let columns = Array.isArray(opts.columns) ? opts.columns : [];
  if (!container) return;

  const prefKey = `ve_sheet_prefs:${tableKey || `${window.location.pathname}:${container.id || 'default'}`}`;
  const loadSheetPrefs = () => {
    try {
      const raw = localStorage.getItem(prefKey);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  };
  const saveSheetPrefs = (next) => {
    try { localStorage.setItem(prefKey, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const colWidths = (loadSheetPrefs().colWidths && typeof loadSheetPrefs().colWidths === 'object')
    ? { ...loadSheetPrefs().colWidths }
    : {};
  const colIdDe = (c) => String(c.key || c.label || `col_${(opts.columns || []).indexOf(c)}`);
  const ordenColsSheet = Array.isArray(loadSheetPrefs().colOrder) ? loadSheetPrefs().colOrder.map(String) : [];
  if (ordenColsSheet.length && columns.length) {
    const porIdSheet = new Map(columns.map(c => [colIdDe(c), c]));
    columns = [
      ...ordenColsSheet.map(id => porIdSheet.get(id)).filter(Boolean),
      ...columns.filter(c => !ordenColsSheet.includes(colIdDe(c))),
    ];
  }
  // Steppers: columna sintética de acciones (−/+) separada tras cada numérica.
  columns = expandirColumnasStepper(columns);
  // Visibilidad de columnas (opt-in, mismo modelo que tableEngine): las ocultas
  // en prefs no se renderizan ni entran en copias/exportaciones; el stepper
  // sigue a su columna numérica y las columnas `lock` nunca se ocultan.
  const getDefaultHiddenIdsSheet = () => (opts.columns || [])
    .map((c, idx) => (c.defaultHidden ? colIdDe(c) : null))
    .filter(Boolean);
  const hiddenCols = new Set(columnVisibility && Array.isArray(loadSheetPrefs().hiddenCols) ? loadSheetPrefs().hiddenCols.map(String) : getDefaultHiddenIdsSheet());
  if (columnVisibility && hiddenCols.size) {
    columns = columns.filter((c) => (c.lock || !hiddenCols.has(colIdDe(c)))
      && !(c.__stepperFor && hiddenCols.has(String(c.__stepperFor))));
  }
  const toggleableColsSheet = columnVisibility
    ? (opts.columns || [])
      .map((c) => ({ id: colIdDe(c), label: c.label, lock: Boolean(c.lock) }))
      .filter((c) => c.label && c.label.toLowerCase() !== 'acciones')
    : [];

  const collapsedGroups = container.__veSheetCollapsed || new Set();
  container.__veSheetCollapsed = collapsedGroups;
  const selectedRowsSet = container.__veSheetSelected || new Set();
  container.__veSheetSelected = selectedRowsSet;

  let groupedEntries = null;
  let visibleRows = rows;
  if (groupBy) {
    const getGroupKey = typeof groupBy === 'function' ? groupBy : (r) => String(r?.[groupBy] ?? '');
    const map = new Map();
    for (const r of rows) {
      const k = getGroupKey(r);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    groupedEntries = Array.from(map.entries());
    if (defaultCollapsed && !container.__veSheetCollapsedInit) {
      for (const [k] of groupedEntries) collapsedGroups.add(k);
      container.__veSheetCollapsedInit = true;
    }
    visibleRows = [];
    for (const [k, gRows] of groupedEntries) {
      if (!collapsedGroups.has(k)) visibleRows.push(...gRows);
    }
  }

  const ordenFilasRefs = container.__veSheetRowOrderRefs;
  if (!groupedEntries && Array.isArray(ordenFilasRefs) && ordenFilasRefs.length) {
    const posRef = new Map(ordenFilasRefs.map((r, i) => [r, i]));
    visibleRows = [...visibleRows].sort((a, b) => {
      const pa = posRef.has(a) ? posRef.get(a) : Number.MAX_SAFE_INTEGER - visibleRows.indexOf(a);
      const pb = posRef.has(b) ? posRef.get(b) : Number.MAX_SAFE_INTEGER - visibleRows.indexOf(b);
      return pa - pb;
    });
  }
  const puedeReordenarFilasSheet = Boolean(onRowReorder) && !groupedEntries;

  const hasBlankAppend = typeof defaultNewRow === 'function';
  const displayRows = hasBlankAppend
    ? [...visibleRows, { ...defaultNewRow(), __isNew: true }]
    : visibleRows;

  if (!rows.length && !hasBlankAppend && !footerHtml && !onAddRow) {
    container.innerHTML = `<div class="empty-state">${esc(emptyText)}</div>`;
    return;
  }

  let focused = null; // { r, c }
  let editing = null; // { r, c, prevVal }
  let selStart = null;
  let selEnd = null;
  let clipboardInterno = null;
  let arrastrandoSel = false;
  let arrastreMovido = false;
  const dirtyCells = new Set();

  const isColEditable = (col, row) => {
    if (!col || col.type === 'readonly' || !col.type) return false;
    if (typeof col.editable === 'function') return Boolean(col.editable(row));
    if (col.editable === false) return false;
    return true;
  };

  const getCellRawValue = (row, col) => {
    if (!row || !col) return '';
    if (typeof col.getValue === 'function') return col.getValue(row);
    return row[col.key] ?? '';
  };

  const valorParaCopiar = (row, col) => {
    if (typeof col.exportValue === 'function') return col.exportValue(row) ?? '';
    const v = getCellRawValue(row, col);
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v && typeof v === 'object') return JSON.stringify(v);
    if (v !== '' && v !== null && v !== undefined) return v;
    if (typeof col.render === 'function') {
      const tmp = document.createElement('div');
      tmp.innerHTML = col.render(row);
      return (tmp.textContent || '').replace(/\s+/g, ' ').trim();
    }
    return '';
  };

  const matrizParaCopiar = () => {
    const cols = columns.filter(c => !c.__stepperFor && c.label);
    const sel = selectedRowsSet.size
      ? displayRows.filter((r, i) => !r.__isNew && selectedRowsSet.has(String(getRowId(r, i))))
      : [];
    const fuente = sel.length ? sel : displayRows.filter(r => !r.__isNew);
    return {
      headers: cols.map(c => String(c.label)),
      aligns: cols.map(c => (c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : 'left')),
      colWidths: cols.map(c => Math.min(300, Math.max(60, Number(colWidths[colIdDe(c)]) || Number(c.width) || 150))),
      rows: fuente.map(r => cols.map(c => valorParaCopiar(r, c))),
      seleccionadas: sel.length,
    };
  };

  const renderCellDisplay = (row, col, rIdx) => {
    // Columna sintética de acciones del stepper (col.stepper en la numérica):
    // botones −/+ en columna separada que commitean por el mismo camino que
    // la edición inline (onCellChange). El valor se muestra en su propia celda.
    if (col.__stepperFor) {
      const cIdx = columns.findIndex(cc => cc.key === col.__stepperFor);
      const nombre = col.__stepperLabel || 'cantidad';
      return `<span class="ve-stepper"><button type="button" class="btn btn-sm" data-sheet-step="-1" data-r="${rIdx}" data-c="${cIdx}" title="Restar" aria-label="Restar ${esc(nombre)}">−</button><button type="button" class="btn btn-sm" data-sheet-step="1" data-r="${rIdx}" data-c="${cIdx}" title="Sumar" aria-label="Sumar ${esc(nombre)}">+</button></span>`;
    }
    if (typeof col.render === 'function') return col.render(row, rIdx);
    const val = getCellRawValue(row, col);
    if (col.widget === 'tags' || col.type === 'chips' || col.type === 'multiselect') {
      const opts = typeof col.options === 'function' ? col.options(row) : (col.options || []);
      const arr = Array.isArray(val) ? val : [];
      if (!arr.length) return '<span class="muted">—</span>';
      return arr.map(v => {
        const found = opts.find(o => String(o.value) === String(v));
        return `<span class="ve-pill-tag">${esc(found ? found.label : String(v))}</span>`;
      }).join('');
    }
    if (col.widget === 'stock-indicator') {
      const info = typeof col.getStockInfo === 'function'
        ? col.getStockInfo(row)
        : {
            fisico: Number(row.stock_fisico ?? row.stock ?? 0),
            reservado: Number(row.stock_reservado ?? 0),
            disponible: Number(row.stock_disponible ?? row.disponible ?? 0),
          };
      const req = Number(val || 0);
      const isOk = Number(info.disponible) >= req;
      const tip = `Físico: ${info.fisico} | Reservado: ${info.reservado} | Disponible: ${info.disponible}`;
      return `<span class="ve-stock-indicator" title="${esc(tip)}"><span class="ve-stock-dot ${isOk ? 'is-ok' : 'is-low'}"></span><span>${esc(val ?? '')}</span></span>`;
    }
    if (col.type === 'checkbox') {
      return Number(val) === 1 || val === true
        ? '<span class="badge badge-ok">Sí</span>'
        : '<span class="muted">-</span>';
    }
    if (col.type === 'select') {
      const opts = typeof col.options === 'function' ? col.options(row) : (col.options || []);
      const found = opts.find(o => String(o.value) === String(val));
      return esc(found ? found.label : (val ?? ''));
    }
    return esc(val ?? '');
  };

  const hasActionsCol = Boolean(onDeleteRow || extraActions);

  const renderDataRow = (r, rIdx) => {
    const rid = r.__isNew ? '__new__' : String(getRowId(r, rIdx));
    return `
      <tr data-sheet-row="${rIdx}" data-row-id="${esc(rid)}" ${r.__isNew ? 'class="ve-sheet-new-row"' : ''}>
        ${puedeReordenarFilasSheet ? `<td class="ve-drag-handle" data-ve-row-handle="${esc(rid)}" title="Arrastrar para reordenar" aria-label="Arrastrar para reordenar fila">${r.__isNew ? '' : '⠿'}</td>` : ''}
        ${selectable ? `<td class="bulk-col">${r.__isNew ? '' : `<input type="checkbox" class="bulk-check" data-sheet-bulk-row="${esc(rid)}" ${selectedRowsSet.has(rid) ? 'checked' : ''} title="Seleccionar fila" aria-label="Seleccionar fila" />`}</td>` : ''}
        ${columns.map((c, cIdx) => {
          const editable = isColEditable(c, r);
          const cls = [
            've-sheet-cell',
            editable ? 'is-editable' : 'is-readonly',
            c.align === 'right' ? 'num' : c.align === 'center' ? 'text-center' : '',
            c.nowrap ? 'nowrap' : '',
          ].filter(Boolean).join(' ');
          return `<td class="${cls}" ${editable ? 'tabindex="0"' : ''} data-r="${rIdx}" data-c="${cIdx}">${renderCellDisplay(r, c, rIdx)}</td>`;
        }).join('')}
        ${hasActionsCol ? `
          <td class="actions nowrap">
            <div class="actions">
              ${!r.__isNew && typeof extraActions === 'function' ? extraActions(r, rIdx) : ''}
              ${!r.__isNew && onDeleteRow && (typeof canDeleteRow !== 'function' || canDeleteRow(r, rIdx)) ? `<button type="button" class="btn btn-icon btn-icon-danger" data-sheet-del="${rIdx}" title="Eliminar fila" aria-label="Eliminar fila">${ICONS.delete}</button>` : ''}
            </div>
          </td>
        ` : ''}
      </tr>
    `;
  };

  let tbodyHtml = '';
  if (groupedEntries) {
    let cursor = 0;
    for (const [gKey, gRows] of groupedEntries) {
      const isCollapsed = collapsedGroups.has(gKey);
      const caretHtml = `<span class="ve-matrix-caret">${isCollapsed ? '▸' : '▾'}</span>`;
      if (typeof renderGroupRow === 'function') {
        tbodyHtml += `<tr class="ve-sheet-group-row" data-sheet-group="${esc(gKey)}">${selectable ? '<td class="bulk-col"></td>' : ''}${renderGroupRow(gKey, gRows, isCollapsed, caretHtml)}</tr>`;
      } else {
        tbodyHtml += `<tr class="ve-sheet-group-row" data-sheet-group="${esc(gKey)}">${selectable ? '<td class="bulk-col"></td>' : ''}<td colspan="${columns.length + (hasActionsCol ? 1 : 0)}">${caretHtml} <strong>${esc(gKey)}</strong> <span class="badge badge-muted">${gRows.length}</span></td></tr>`;
      }
      if (!isCollapsed) {
        for (const r of gRows) {
          tbodyHtml += renderDataRow(r, cursor++);
        }
      } else {
        cursor += gRows.length;
      }
    }
    if (hasBlankAppend) {
      tbodyHtml += renderDataRow(displayRows[cursor], cursor);
    }
  } else {
    tbodyHtml = displayRows.map((r, rIdx) => renderDataRow(r, rIdx)).join('');
  }

  const hasSavedWidths = Object.keys(colWidths).length > 0;
  const mostrarPickerCols = columnVisibility && toggleableColsSheet.length > 1;
  const tfootHtmlFinal = (mostrarPickerCols && tfootHtml)
    ? String(tfootHtml).replace(/<\/tr>\s*$/, '<td class="ve-col-picker-td"></td></tr>')
    : tfootHtml;

  container.innerHTML = `
    ${selectable ? `
      <div class="bulk-bar" data-sheet-bulk-bar hidden>
        <div class="bulk-bar-info">
          <span data-sheet-bulk-count>0 seleccionados</span>
          <button type="button" class="btn btn-sm" data-sheet-bulk-clear>Limpiar</button>
        </div>
        <div class="bulk-bar-actions">
          ${bulkActions.map(a => `<button type="button" class="btn btn-sm ${a.variant === 'danger' ? 'btn-danger' : a.variant === 'primary' ? 'btn-primary' : ''}" data-sheet-bulk-act="${esc(a.id)}">${esc(a.label)}</button>`).join('')}
          <button type="button" class="btn btn-sm" data-sheet-bulk-export>Exportar CSV</button>
        </div>
      </div>
    ` : ''}
    ${(copyActions?.image || copyActions?.text) ? `<div class="actions ve-sheet-copybar mb-sm">${copyActions?.image ? '<button type="button" class="btn btn-sm btn-secondary" data-sheet-copy-image>Copiar imagen</button>' : ''}${copyActions?.text ? '<button type="button" class="btn btn-sm btn-secondary" data-sheet-copy-text>Copiar texto</button>' : ''}</div>` : ''}
    <div class="table-wrap">
      <table class="data-table ve-sheet-table ${compact ? 've-table-compact' : ''} ${esc(className)} no-bulk">
        <thead>
          <tr>
            ${puedeReordenarFilasSheet ? '<th class="ve-drag-th"></th>' : ''}
            ${selectable ? '<th class="bulk-col"><input type="checkbox" class="bulk-check" data-sheet-bulk-all title="Seleccionar todos" aria-label="Seleccionar todos" /></th>' : ''}
            ${columns.map((c, idx) => {
              const colId = String(c.key || idx);
              const canResize = resizable && c.resizable !== false;
              const cls = [
                c.align === 'right' ? 'num' : c.align === 'center' ? 'text-center' : '',
                canResize ? 've-resizable-th' : '',
              ].filter(Boolean).join(' ');
              const initAttr = !colWidths[colId] && c.width ? ` data-init-width="${esc(c.width)}"` : '';
              return `<th class="${cls}" data-col-id="${esc(colId)}" ${reorderColumns && !c.__stepperFor ? 'data-ve-col-drag="1"' : ''}${initAttr}>${esc(c.label)}${canResize ? `<span class="ve-col-resizer" data-ve-resize="${esc(colId)}" title="Arrastrar para ajustar ancho"></span>` : ''}</th>`;
            }).join('')}
            ${hasActionsCol ? '<th>Acciones</th>' : ''}
            ${mostrarPickerCols ? renderColPickerThHtml() : ''}
          </tr>
        </thead>
        <tbody>
          ${tbodyHtml}
          ${footerHtml || ''}
        </tbody>
        ${tfootHtmlFinal ? `<tfoot${tfootId ? ` id="${esc(tfootId)}"` : ''}>${tfootHtmlFinal}</tfoot>` : ''}
      </table>
    </div>
    ${columnVisibility && toggleableColsSheet.length > 1 ? renderColPickerMenuHtml(toggleableColsSheet, hiddenCols) : ''}
    ${(onAddRow || hasSavedWidths) ? `
      <div class="actions mt-sm">
        ${onAddRow ? `<button type="button" class="btn btn-sm" data-sheet-add>${esc(addRowLabel)}</button>` : ''}
        ${hasSavedWidths ? `<button type="button" class="btn btn-sm" data-ve-sheet-reset>Restaurar anchos</button>` : ''}
      </div>
    ` : ''}
  `;

  const table = container.querySelector('.ve-sheet-table');
  if (!table) return;
  table.querySelectorAll('th[data-init-width]').forEach((th) => {
    th.style.width = th.dataset.initWidth;
  });

  if (selectable) {
    const bulkBar = container.querySelector('[data-sheet-bulk-bar]');
    const bulkCount = container.querySelector('[data-sheet-bulk-count]');
    const bulkAll = container.querySelector('[data-sheet-bulk-all]');
    const bulkRowCbs = Array.from(container.querySelectorAll('[data-sheet-bulk-row]'));
    const todosIds = bulkRowCbs.map(cb => cb.dataset.sheetBulkRow);
    for (const rid of Array.from(selectedRowsSet)) {
      if (!todosIds.includes(rid)) selectedRowsSet.delete(rid);
    }
    const filasSeleccionadas = () => displayRows.filter((r, i) => !r.__isNew && selectedRowsSet.has(String(getRowId(r, i))));
    const syncBulk = () => {
      const n = selectedRowsSet.size;
      if (bulkBar) bulkBar.hidden = n === 0;
      if (bulkCount) bulkCount.textContent = `${n} ${n === 1 ? 'seleccionado' : 'seleccionados'}`;
      if (bulkAll) {
        bulkAll.checked = n > 0 && n === todosIds.length;
        bulkAll.indeterminate = n > 0 && n < todosIds.length;
      }
      bulkRowCbs.forEach(cb => {
        const isSel = selectedRowsSet.has(cb.dataset.sheetBulkRow);
        cb.checked = isSel;
        cb.closest('tr')?.classList.toggle('row-selected', isSel);
      });
    };
    let ultimoIdxBulk = -1;
    bulkRowCbs.forEach((cb, idx) => {
      cb.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.shiftKey && ultimoIdxBulk >= 0 && ultimoIdxBulk !== idx) {
          const [from, to] = ultimoIdxBulk < idx ? [ultimoIdxBulk, idx] : [idx, ultimoIdxBulk];
          const destino = cb.checked;
          for (let i = from; i <= to; i++) {
            const rid = bulkRowCbs[i].dataset.sheetBulkRow;
            if (destino) selectedRowsSet.add(rid);
            else selectedRowsSet.delete(rid);
          }
          syncBulk();
        }
        ultimoIdxBulk = idx;
      });
      cb.addEventListener('change', () => {
        if (cb.checked) selectedRowsSet.add(cb.dataset.sheetBulkRow);
        else selectedRowsSet.delete(cb.dataset.sheetBulkRow);
        syncBulk();
      });
    });
    bulkAll?.addEventListener('click', (e) => e.stopPropagation());
    bulkAll?.addEventListener('change', () => {
      if (bulkAll.checked) todosIds.forEach(rid => selectedRowsSet.add(rid));
      else todosIds.forEach(rid => selectedRowsSet.delete(rid));
      syncBulk();
    });
    container.querySelector('[data-sheet-bulk-clear]')?.addEventListener('click', () => {
      selectedRowsSet.clear();
      syncBulk();
    });
    container.querySelectorAll('[data-sheet-bulk-act]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const act = bulkActions.find(a => String(a.id) === String(btn.dataset.sheetBulkAct));
        if (!act) return;
        const sel = filasSeleccionadas();
        if (!sel.length) return;
        btn.disabled = true;
        try {
          await act.onClick?.(sel, { clear: () => { selectedRowsSet.clear(); syncBulk(); } });
        } finally {
          btn.disabled = false;
        }
      });
    });
    container.querySelector('[data-sheet-bulk-export]')?.addEventListener('click', () => {
      const sel = filasSeleccionadas();
      if (!sel.length) return;
      const cols = columns.filter(c => !c.__stepperFor && c.label && String(c.label).toLowerCase() !== 'acciones');
      const headers = cols.map(c => c.label);
      const matrix = sel.map(r => cols.map(c => valorParaCopiar(r, c)));
      exportRowsToCSV(headers, matrix, exportFilename);
    });
    syncBulk();
  }

  if (puedeReordenarFilasSheet) {
    let dragRowIdxSheet = null;
    container.querySelectorAll('[data-ve-row-handle]').forEach(handle => {
      handle.addEventListener('mousedown', () => {
        handle.closest('tr')?.setAttribute('draggable', 'true');
      });
    });
    container.querySelectorAll('tbody tr[data-sheet-row]').forEach(tr => {
      tr.addEventListener('dragstart', (e) => {
        if (tr.classList.contains('ve-sheet-new-row')) { e.preventDefault(); return; }
        dragRowIdxSheet = Number(tr.dataset.sheetRow);
        tr.classList.add('ve-row-dragging');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragRowIdxSheet)); } catch { /* sin dataTransfer */ }
      });
      tr.addEventListener('dragend', () => {
        dragRowIdxSheet = null;
        tr.removeAttribute('draggable');
        tr.classList.remove('ve-row-dragging');
        container.querySelectorAll('.ve-row-drop-before, .ve-row-drop-after').forEach(x => x.classList.remove('ve-row-drop-before', 've-row-drop-after'));
      });
      tr.addEventListener('dragover', (e) => {
        if (dragRowIdxSheet === null || Number(tr.dataset.sheetRow) === dragRowIdxSheet) return;
        if (tr.classList.contains('ve-sheet-new-row')) return;
        e.preventDefault();
        const rect = tr.getBoundingClientRect();
        const after = (e.clientY - rect.top) > rect.height / 2;
        tr.classList.toggle('ve-row-drop-after', after);
        tr.classList.toggle('ve-row-drop-before', !after);
      });
      tr.addEventListener('dragleave', () => tr.classList.remove('ve-row-drop-before', 've-row-drop-after'));
      tr.addEventListener('drop', (e) => {
        e.preventDefault();
        const targetIdx = Number(tr.dataset.sheetRow);
        if (dragRowIdxSheet === null || targetIdx === dragRowIdxSheet) return;
        const rect = tr.getBoundingClientRect();
        const after = (e.clientY - rect.top) > rect.height / 2;
        const datos = displayRows.filter(r => !r.__isNew);
        const [movida] = datos.splice(dragRowIdxSheet, 1);
        let destino = datos.indexOf(displayRows[targetIdx]);
        if (destino < 0) destino = datos.length;
        if (after) destino += 1;
        datos.splice(destino, 0, movida);
        container.__veSheetRowOrderRefs = [...datos];
        onRowReorder?.(datos);
        renderSpreadsheetTable(container, opts);
      });
    });
  }

  if (reorderColumns) {
    let dragColIdSheet = null;
    container.querySelectorAll('th[data-ve-col-drag]').forEach(th => {
      th.addEventListener('mousedown', (e) => {
        if (e.target.closest('.ve-col-resizer')) return;
        th.draggable = true;
      });
      th.addEventListener('dragstart', (e) => {
        dragColIdSheet = th.dataset.colId;
        th.classList.add('ve-col-dragging');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragColIdSheet); } catch { /* sin dataTransfer */ }
      });
      th.addEventListener('dragend', () => {
        dragColIdSheet = null;
        th.draggable = false;
        th.classList.remove('ve-col-dragging');
        container.querySelectorAll('.ve-col-drop-before, .ve-col-drop-after').forEach(x => x.classList.remove('ve-col-drop-before', 've-col-drop-after'));
      });
      th.addEventListener('dragover', (e) => {
        if (!dragColIdSheet || th.dataset.colId === dragColIdSheet) return;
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
        if (!dragColIdSheet || dragColIdSheet === targetId) return;
        const rect = th.getBoundingClientRect();
        const after = (e.clientX - rect.left) > rect.width / 2;
        const ids = columns.map(c => colIdDe(c));
        const from = ids.indexOf(dragColIdSheet);
        if (from < 0) return;
        ids.splice(from, 1);
        let to = ids.indexOf(targetId);
        if (to < 0) to = ids.length;
        if (after) to += 1;
        ids.splice(to, 0, dragColIdSheet);
        saveSheetPrefs({ ...loadSheetPrefs(), colOrder: ids });
        onColumnReorder?.(ids);
        renderSpreadsheetTable(container, opts);
      });
    });
  }

  if (resizable) {
    mountColumnResizers(container, {
      colWidths,
      onSave: () => {
        saveSheetPrefs({ ...loadSheetPrefs(), colWidths });
      },
    });
    container.querySelector('[data-ve-sheet-reset]')?.addEventListener('click', () => {
      Object.keys(colWidths).forEach(k => delete colWidths[k]);
      saveSheetPrefs({ ...loadSheetPrefs(), colWidths: {} });
      renderSpreadsheetTable(container, opts);
    });
  }

  if (groupedEntries) {
    table.querySelectorAll('[data-sheet-group]').forEach(tr => {
      tr.addEventListener('click', (e) => {
        if (e.target.closest('a, button, input, select')) return;
        const gKey = tr.dataset.sheetGroup;
        if (collapsedGroups.has(gKey)) collapsedGroups.delete(gKey);
        else collapsedGroups.add(gKey);
        renderSpreadsheetTable(container, opts);
      });
    });
  }

  const getCellEl = (r, c) => table.querySelector(`td[data-r="${r}"][data-c="${c}"]`);

  const rectSel = () => {
    const a = selStart || focused || { r: 0, c: 0 };
    const b = selEnd || a;
    return {
      r1: Math.min(a.r, b.r), r2: Math.max(a.r, b.r),
      c1: Math.min(a.c, b.c), c2: Math.max(a.c, b.c),
    };
  };

  const pintarSeleccion = () => {
    table.querySelectorAll('.ve-sheet-cell.is-in-selection').forEach(el => el.classList.remove('is-in-selection'));
    if (!selStart) return;
    const rect = rectSel();
    for (let rr = rect.r1; rr <= rect.r2; rr++) {
      for (let cc = rect.c1; cc <= rect.c2; cc++) {
        getCellEl(rr, cc)?.classList.add('is-in-selection');
      }
    }
  };

  const setFocus = (r, c, opts = {}) => {
    table.querySelectorAll('.ve-sheet-cell.is-focused').forEach(el => el.classList.remove('is-focused'));
    const el = getCellEl(r, c);
    if (el) {
      focused = { r, c };
      if (opts.extender && selStart) selEnd = { r, c };
      else { selStart = { r, c }; selEnd = { r, c }; }
      pintarSeleccion();
      el.classList.add('is-focused');
      el.focus({ preventScroll: false });
    }
  };

  const focusKey = container.id || container;

  const findMoveTarget = (r, c, dr, dc) => {
    let nr = r + dr;
    let nc = c + dc;
    const totalR = displayRows.length;
    const totalC = columns.length;
    if (dc !== 0) {
      let steps = 0;
      while (steps < totalR * totalC) {
        if (nc >= totalC) { nc = 0; nr++; }
        if (nc < 0) { nc = totalC - 1; nr--; }
        if (nr < 0 || nr >= totalR) return null;
        if (isColEditable(columns[nc], displayRows[nr])) return { r: nr, c: nc };
        nc += dc > 0 ? 1 : -1;
        steps++;
      }
      return null;
    }
    while (nr >= 0 && nr < totalR) {
      if (isColEditable(columns[nc], displayRows[nr])) return { r: nr, c: nc };
      nr += dr > 0 ? 1 : -1;
    }
    return null;
  };

  const moveFocus = (r, c, dr, dc) => {
    const target = findMoveTarget(r, c, dr, dc);
    if (target) setFocus(target.r, target.c);
  };

  const scheduleNextFocus = (r, c, dr, dc) => {
    const target = findMoveTarget(r, c, dr, dc);
    if (target) {
      pendingSheetFocus.set(focusKey, { r: target.r, c: target.c, ts: Date.now() });
    } else if (dr > 0) {
      pendingSheetFocus.set(focusKey, { r: r + dr, c, ts: Date.now() });
    }
  };

  const refreshSiblingCells = (r, skipC) => {
    if (!table.isConnected) return;
    columns.forEach((colDef, ci) => {
      if (ci === skipC) return;
      // La columna sintética del stepper no depende de las hermanas: no se
      // re-renderiza (conserva listeners por delegación y el foco del botón).
      if (colDef.__stepperFor) return;
      if (editing && editing.r === r && editing.c === ci) return;
      const cEl = getCellEl(r, ci);
      if (cEl) cEl.innerHTML = renderCellDisplay(displayRows[r], colDef, r);
    });
  };

  const commitValue = async (r, c, newVal, el, { prevValOverride, force = false } = {}) => {
    const row = displayRows[r];
    const col = columns[c];
    const prevVal = prevValOverride !== undefined ? prevValOverride : getCellRawValue(row, col);
    const parsed = typeof col.parse === 'function' ? col.parse(newVal) : newVal;

    editing = null;
    el.classList.remove('is-editing');

    if (!force && String(parsed ?? '') === String(prevVal ?? '')) {
      el.innerHTML = renderCellDisplay(row, col, r);
      return;
    }

    row[col.key] = parsed;
    dirtyCells.add(`${r}:${c}`);
    el.classList.add('is-saving');
    el.innerHTML = renderCellDisplay(row, col, r);

    if (row.__isNew && typeof onCreateRow === 'function') {
      try {
        const res = await onCreateRow({ row, key: col.key, value: parsed, prevValue: prevVal });
        el.classList.remove('is-saving', 'is-error');
        if (res !== false) {
          // Si onCreateRow devolvió true/objeto, promovemos la fila en memoria y re-renderizamos para generar una nueva fila vacía debajo
          if (!rows.includes(row)) {
            delete row.__isNew;
            rows.push(row);
          }
          renderSpreadsheetTable(container, opts);
        } else {
          refreshSiblingCells(r, c);
        }
      } catch (err) {
        row[col.key] = prevVal;
        el.classList.remove('is-saving');
        el.classList.add('is-error');
        el.innerHTML = renderCellDisplay(row, col, r);
        toast(err?.message || 'No se pudo guardar el registro', true);
      }
      return;
    }

    if (typeof onCellChange === 'function') {
      try {
        await onCellChange({ row, rowIndex: r, key: col.key, value: parsed, prevValue: prevVal, cellEl: el });
        el.classList.remove('is-saving', 'is-error');
        if (showDirty) el.classList.add('is-dirty');
        refreshSiblingCells(r, c);
      } catch (err) {
        row[col.key] = prevVal;
        el.classList.remove('is-saving');
        el.classList.add('is-error');
        el.innerHTML = renderCellDisplay(row, col, r);
        toast(err?.message || 'No se pudo guardar el cambio', true);
      }
    } else {
      el.classList.remove('is-saving');
      if (showDirty) el.classList.add('is-dirty');
      refreshSiblingCells(r, c);
    }
  };

  const startEdit = (r, c, initialChar = null) => {
    const row = displayRows[r];
    const col = columns[c];
    const el = getCellEl(r, c);
    if (!el || !isColEditable(col, row)) return;
    if (editing && (editing.r !== r || editing.c !== c)) {
      const prevEl = getCellEl(editing.r, editing.c);
      const inp = prevEl?.querySelector('input, select');
      if (inp && !inp.classList.contains('combo-input') && !prevEl.querySelector('.ve-sheet-chips-host')) {
        commitValue(editing.r, editing.c, inp.value, prevEl);
      }
    }

    const curVal = getCellRawValue(row, col);
    if (col.type === 'checkbox') {
      const nextBool = !(Number(curVal) === 1 || curVal === true);
      scheduleNextFocus(r, c, 0, 0);
      commitValue(r, c, nextBool ? 1 : 0, el);
      return;
    }

    if (col.widget === 'tags' || col.type === 'chips' || col.type === 'multiselect') {
      editing = { r, c, prevVal: curVal };
      el.classList.add('is-editing');
      const opts = typeof col.options === 'function' ? col.options(row) : (col.options || []);
      let currentVals = Array.isArray(curVal) ? [...curVal] : [];
      el.innerHTML = '<div class="ve-sheet-chips-host"></div>';
      const host = el.querySelector('.ve-sheet-chips-host');
      const multi = mountMultiSelect(host, {
        values: currentVals,
        placeholder: col.placeholder || 'Seleccionar...',
        items: opts,
        onChange: (vals) => { currentVals = vals; },
      });
      let chipsClosed = false;
      const finishChips = async (save, moveDir = null) => {
        if (chipsClosed) return;
        chipsClosed = true;
        document.removeEventListener('mousedown', closeAndCommit, true);
        if (moveDir) scheduleNextFocus(r, c, moveDir.dr, moveDir.dc);
        if (save) {
          await commitValue(r, c, multi ? multi.getValues() : currentVals, el);
        } else {
          editing = null;
          el.classList.remove('is-editing');
          el.innerHTML = renderCellDisplay(row, col, r);
        }
        if (table.isConnected) {
          if (moveDir) moveFocus(r, c, moveDir.dr, moveDir.dc);
          else setFocus(r, c);
        }
      };
      const closeAndCommit = (e) => {
        if (el.contains(e.target) || e.target.closest?.('.combo-menu')) return;
        finishChips(true, null);
      };
      setTimeout(() => document.addEventListener('mousedown', closeAndCommit, true), 0);
      const chipsInp = host.querySelector('input');
      if (chipsInp) {
        chipsInp.addEventListener('keydown', (e) => {
          if (e.key === 'Tab') {
            e.preventDefault();
            e.stopPropagation();
            finishChips(true, { dr: 0, dc: e.shiftKey ? -1 : 1 });
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            finishChips(false, null);
          } else if (e.key === 'Enter' && !document.querySelector('body > .combo-menu:not(.hidden)')) {
            e.preventDefault();
            e.stopPropagation();
            finishChips(true, { dr: 1, dc: 0 });
          }
        }, true);
        chipsInp.focus();
      }
      return;
    }

    if (col.type === 'select' || col.type === 'combobox') {
      editing = { r, c, prevVal: curVal };
      el.classList.add('is-editing');
      const opts = typeof col.options === 'function' ? col.options(row) : (col.options || []);
      el.innerHTML = '<div class="ve-sheet-combo-host"></div>';
      const host = el.querySelector('.ve-sheet-combo-host');
      let committed = false;
      const cleanupAndCommit = async (val, rawItem = null, moveDir = null) => {
        if (committed) return;
        committed = true;
        document.removeEventListener('mousedown', onOutside, true);
        if (moveDir) scheduleNextFocus(r, c, moveDir.dr, moveDir.dc);
        const prevValBeforePick = getCellRawValue(row, col);
        if (rawItem && typeof col.onPickItem === 'function') await col.onPickItem(row, rawItem);
        await commitValue(r, c, val, el, { prevValOverride: prevValBeforePick, force: Boolean(rawItem) });
        if (table.isConnected && moveDir) moveFocus(r, c, moveDir.dr, moveDir.dc);
      };
      const cancelComboEdit = () => {
        if (committed) return;
        committed = true;
        document.removeEventListener('mousedown', onOutside, true);
        editing = null;
        el.classList.remove('is-editing');
        el.innerHTML = renderCellDisplay(row, col, r);
      };
      const onOutside = (e) => {
        if (el.contains(e.target) || e.target.closest?.('.combo-menu')) return;
        cancelComboEdit();
      };
      mountCombobox(host, {
        value: curVal !== undefined && curVal !== null ? String(curVal) : '',
        items: opts.map(o => ({ value: String(o.value), label: o.label, raw: o.raw })),
        placeholder: col.placeholder || 'Elegir...',
        detailRoute: col.detailRoute,
        getDetailUrl: col.getDetailUrl,
        onSelect: (it) => {
          if (it) cleanupAndCommit(it.value, it.raw || it, { dr: 0, dc: 1 });
        },
      });
      setTimeout(() => document.addEventListener('mousedown', onOutside, true), 0);
      const inp = host.querySelector('input');
      if (inp) {
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Tab') {
            e.preventDefault();
            e.stopPropagation();
            const dc = e.shiftKey ? -1 : 1;
            cancelComboEdit();
            moveFocus(r, c, 0, dc);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelComboEdit();
            setFocus(r, c);
          } else if (e.key === 'Enter' && !document.querySelector('body > .combo-menu:not(.hidden)')) {
            e.preventDefault();
            e.stopPropagation();
            cancelComboEdit();
            moveFocus(r, c, 1, 0);
          }
        }, true);
        inp.focus();
        inp.click();
      }
      return;
    }

    editing = { r, c, prevVal: curVal };
    el.classList.add('is-editing');

    const editor = document.createElement('input');
    editor.className = 've-sheet-input';
    editor.type = col.type === 'number' ? 'number' : (col.type === 'date' ? 'date' : 'text');
    if (col.type === 'number') {
      if (col.step !== undefined) editor.step = String(col.step);
      if (col.min !== undefined) editor.min = String(col.min);
      if (col.max !== undefined) editor.max = String(col.max);
      editor.inputMode = col.inputMode || (Number.isInteger(pasoDe(col)) ? 'numeric' : 'decimal');
      editor.classList.add('num');
    }
    editor.value = initialChar !== null ? initialChar : String(curVal ?? '');

    el.innerHTML = '';
    el.appendChild(editor);
    editor.focus();
    if (initialChar === null) editor.select();

    let finished = false;
    const finish = (save, moveDir = null) => {
      if (finished) return;
      finished = true;
      if (save) {
        commitValue(r, c, editor.value, el);
      } else {
        editing = null;
        el.classList.remove('is-editing');
        el.innerHTML = renderCellDisplay(row, col, r);
      }
      if (moveDir) moveFocus(r, c, moveDir.dr, moveDir.dc);
      else setFocus(r, c);
    };

    editor.addEventListener('click', (e) => e.stopPropagation());
    editor.addEventListener('mousedown', (e) => e.stopPropagation());
    editor.addEventListener('blur', () => {
      if (!finished) finish(true);
    });
    editor.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        scheduleNextFocus(r, c, 1, 0);
        finish(true, { dr: 1, dc: 0 });
      } else if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        const dc = e.shiftKey ? -1 : 1;
        scheduleNextFocus(r, c, 0, dc);
        finish(true, { dr: 0, dc });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && col.type === 'number') {
        // Numérica: ↑ suma y ↓ resta un paso (Alt = ×10), sin salir de la celda.
        e.preventDefault();
        e.stopPropagation();
        const dir = (e.key === 'ArrowUp' ? 1 : -1) * (e.altKey ? 10 : 1);
        editor.value = String(valorTrasStep(col, editor.value, dir));
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (editor.type !== 'date') {
          e.preventDefault();
          e.stopPropagation();
          const dr = e.key === 'ArrowDown' ? 1 : -1;
          scheduleNextFocus(r, c, dr, 0);
          finish(true, { dr, dc: 0 });
        }
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && editor.type === 'text') {
        const atStart = editor.selectionStart === 0 && editor.selectionEnd === 0;
        const atEnd = editor.selectionStart === editor.value.length && editor.selectionEnd === editor.value.length;
        if (e.key === 'ArrowLeft' && atStart) {
          e.preventDefault();
          e.stopPropagation();
          scheduleNextFocus(r, c, 0, -1);
          finish(true, { dr: 0, dc: -1 });
        } else if (e.key === 'ArrowRight' && atEnd) {
          e.preventDefault();
          e.stopPropagation();
          scheduleNextFocus(r, c, 0, 1);
          finish(true, { dr: 0, dc: 1 });
        }
      }
    });
  };

  table.querySelectorAll('td.ve-sheet-cell.is-editable').forEach(el => {
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);

    el.addEventListener('click', () => {
      if (arrastreMovido) { arrastreMovido = false; return; }
      if (editing && editing.r === r && editing.c === c) return;
      setFocus(r, c);
      startEdit(r, c);
    });

    el.addEventListener('keydown', (e) => {
      if (editing && editing.r === r && editing.c === c) return;
      if (e.shiftKey && ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const base = selEnd || { r, c };
        const dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        const dc = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        const nr = Math.max(0, Math.min(displayRows.length - 1, base.r + dr));
        const nc = Math.max(0, Math.min(columns.length - 1, base.c + dc));
        if (!selStart) selStart = { r, c };
        setFocus(nr, nc, { extender: true });
        return;
      }
      if (e.key === 'Enter' || e.key === 'F2' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        startEdit(r, c);
      } else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        moveFocus(r, c, 0, 1);
      } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        moveFocus(r, c, 0, -1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (columns[c]?.type === 'number') {
          // Numérica sin editar: ↑/↓ suma o resta directo (Alt = ×10).
          const dir = (e.key === 'ArrowUp' ? 1 : -1) * (e.altKey ? 10 : 1);
          const col = columns[c];
          const next = valorTrasStep(col, getCellRawValue(displayRows[r], col), dir);
          if (String(next) !== String(getCellRawValue(displayRows[r], col))) {
            commitValue(r, c, String(next), el);
          }
        } else {
          moveFocus(r, c, e.key === 'ArrowDown' ? 1 : -1, 0);
        }
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (columns[c].type === 'text' || columns[c].type === 'number') {
          e.preventDefault();
          startEdit(r, c, e.key);
        }
      }
    });
  });

  const copiarSeleccion = async (cortar = false) => {
    const rect = rectSel();
    const matrix = [];
    for (let rr = rect.r1; rr <= rect.r2; rr++) {
      const rowArr = [];
      for (let cc = rect.c1; cc <= rect.c2; cc++) {
        const v = getCellRawValue(displayRows[rr], columns[cc]);
        rowArr.push(typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''));
      }
      matrix.push(rowArr);
    }
    clipboardInterno = matrix;
    const tsv = matrix.map(rowArr => rowArr.join('\t')).join('\n');
    try { await navigator.clipboard?.writeText(tsv); } catch { /* el interno alcanza */ }
    if (cortar) {
      for (let rr = rect.r1; rr <= rect.r2; rr++) {
        for (let cc = rect.c1; cc <= rect.c2; cc++) {
          if (!isColEditable(columns[cc], displayRows[rr])) continue;
          const cellEl = getCellEl(rr, cc);
          if (cellEl) await commitValue(rr, cc, '', cellEl);
        }
      }
    }
  };

  const pegarInterno = async (r0, c0) => {
    if (!clipboardInterno?.length) return;
    for (let dr = 0; dr < clipboardInterno.length; dr++) {
      const rr = r0 + dr;
      if (rr >= displayRows.length) break;
      for (let dc = 0; dc < clipboardInterno[dr].length; dc++) {
        const cc = c0 + dc;
        if (cc >= columns.length) continue;
        if (!isColEditable(columns[cc], displayRows[rr])) continue;
        const cellEl = getCellEl(rr, cc);
        if (cellEl) await commitValue(rr, cc, clipboardInterno[dr][dc], cellEl);
      }
    }
  };

  table.querySelectorAll('td.ve-sheet-cell').forEach(el => {
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || editing) return;
      if (e.shiftKey && selStart) {
        selEnd = { r, c };
        arrastreMovido = true;
        pintarSeleccion();
        return;
      }
      focused = { r, c };
      arrastrandoSel = true;
      arrastreMovido = false;
      selStart = { r, c };
      selEnd = { r, c };
      pintarSeleccion();
    });
    el.addEventListener('focusin', () => {
      if (!focused) focused = { r, c };
    });
    el.addEventListener('mouseover', (e) => {
      if (!arrastrandoSel || !(e.buttons & 1)) return;
      selEnd = { r, c };
      const rect = rectSel();
      if (rect.r2 > rect.r1 || rect.c2 > rect.c1) arrastreMovido = true;
      pintarSeleccion();
    });
    el.addEventListener('keydown', (e) => {
      if (editing) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = String(e.key || '').toLowerCase();
      if (k === 'c') { e.preventDefault(); e.stopPropagation(); copiarSeleccion(false); }
      else if (k === 'x') { e.preventDefault(); e.stopPropagation(); copiarSeleccion(true); }
      else if (k === 'v') {
        if (clipboardInterno?.length) { e.preventDefault(); e.stopPropagation(); pegarInterno(r, c); }
      } else if (k === 'a') {
        e.preventDefault();
        e.stopPropagation();
        selStart = { r: 0, c: 0 };
        selEnd = { r: displayRows.length - 1, c: columns.length - 1 };
        pintarSeleccion();
      }
    });
  });
  document.addEventListener('mouseup', () => { arrastrandoSel = false; });

  if (pasteEnabled) {
    table.addEventListener('paste', async (e) => {
      const text = e.clipboardData?.getData('text/plain');
      if (!text || (!text.includes('\t') && !text.includes('\n'))) return;
      const anclaDom = document.activeElement?.dataset;
      let anchor = editing
        ? { r: editing.r, c: editing.c }
        : (selStart ? { r: rectSel().r1, c: rectSel().c1 } : (focused || (anclaDom?.r !== undefined ? { r: Number(anclaDom.r), c: Number(anclaDom.c) } : null)));
      if (!anchor) return;
      e.preventDefault();
      if (editing) {
        const { r, c } = editing;
        const cellEl = getCellEl(r, c);
        const editorEl = cellEl?.querySelector('input, textarea, select');
        editing = null;
        focused = { r, c };
        if (editorEl) await commitValue(r, c, editorEl.value, cellEl);
      }
      const matrix = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
      for (let dr = 0; dr < matrix.length; dr++) {
        const rr = anchor.r + dr;
        if (rr >= displayRows.length) break;
        let cc = anchor.c;
        for (let dc = 0; dc < matrix[dr].length; dc++) {
          while (cc < columns.length && columns[cc].__stepperFor) cc++;
          if (cc >= columns.length) break;
          if (isColEditable(columns[cc], displayRows[rr])) {
            const cellEl = getCellEl(rr, cc);
            if (cellEl) await commitValue(rr, cc, matrix[dr][dc].trim(), cellEl);
          }
          cc++;
        }
      }
    });
  }

  if (onDeleteRow) {
    table.querySelectorAll('[data-sheet-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const rIdx = Number(btn.dataset.sheetDel);
        onDeleteRow(displayRows[rIdx], rIdx);
      });
    });
  }

  // Delegación: los botones del stepper sobreviven a re-renders de celdas
  // (refreshSiblingCells recrea contenido; un listener por botón moriría).
  table.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-sheet-step]');
    if (!btn || !table.contains(btn)) return;
    e.preventDefault();
    e.stopPropagation();
    const r = Number(btn.dataset.r);
    const c = Number(btn.dataset.c);
    const col = columns[c];
    const row = displayRows[r];
    const el = getCellEl(r, c);
    if (!col || !row || !el || !isColEditable(col, row)) return;
    const cur = Number(getCellRawValue(row, col)) || 0;
    const next = valorTrasStep(col, cur, Number(btn.dataset.sheetStep));
    if (next === cur) return;
    commitValue(r, c, String(next), el);
  });

  container.querySelector('[data-sheet-copy-text]')?.addEventListener('click', async () => {
    const { headers, rows, seleccionadas } = matrizParaCopiar();
    const encabezado = [copyActions?.title, copyActions?.subtitle].filter(Boolean).join('\n');
    const tsv = `${encabezado ? `${encabezado}\n\n` : ''}${[headers.join('\t'), ...rows.map(r => r.map(v => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'))].join('\n')}`;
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

  container.querySelector('[data-sheet-copy-image]')?.addEventListener('click', async () => {
    const { headers, rows, aligns, colWidths, seleccionadas } = matrizParaCopiar();
    const filename = String(opts.exportFilename || 'tabla.csv').replace(/\.csv$/i, '') + '.png';
    const copiado = await copiarFilasComoImagen({ headers, rows, aligns, colWidths, title: copyActions?.title || '', subtitle: copyActions?.subtitle || '', filename });
    toast(copiado ? (seleccionadas ? `${seleccionadas} línea(s) copiada(s) como imagen` : 'Imagen copiada al portapapeles') : 'Imagen descargada (el portapapeles no aceptó la copia)', copiado ? 'success' : true);
  });

  // Visibilidad de columnas (opt-in): mismo picker que tableEngine (menú
  // anclado al botón, persistencia en prefs, reset a defaults).
  if (columnVisibility && toggleableColsSheet.length > 1) {
    bindHeaderColumnPicker(
      container.querySelector('[data-ve-col-toggle]'),
      container.querySelector('[data-ve-col-menu]'),
      {
        hiddenCols,
        onToggle: () => {
          saveSheetPrefs({ ...loadSheetPrefs(), hiddenCols: [...hiddenCols], colWidths });
          renderSpreadsheetTable(container, opts);
        },
        onReset: () => {
          hiddenCols.clear();
          getDefaultHiddenIdsSheet().forEach((id) => hiddenCols.add(id));
          Object.keys(colWidths).forEach((k) => delete colWidths[k]);
          try { localStorage.removeItem(prefKey); } catch {}
          renderSpreadsheetTable(container, opts);
        },
      },
    );
  }

  if (onAddRow) {
    container.querySelector('[data-sheet-add]')?.addEventListener('click', () => {
      onAddRow();
    });
  }

  const pending = pendingSheetFocus.get(focusKey);
  if (pending && Date.now() - pending.ts < 2000 && displayRows.length > 0) {
    pendingSheetFocus.delete(focusKey);
    const tr = Math.max(0, Math.min(pending.r, displayRows.length - 1));
    const tc = Math.max(0, Math.min(pending.c, columns.length - 1));
    if (isColEditable(columns[tc], displayRows[tr])) setFocus(tr, tc);
    else moveFocus(tr, tc, 0, 1);
  }

  return {
    isDirty: () => dirtyCells.size > 0,
    clearDirty: () => {
      dirtyCells.clear();
      container.querySelectorAll('.is-dirty').forEach((el) => el.classList.remove('is-dirty'));
    },
    refresh: () => renderSpreadsheetTable(container, opts),
  };
}

function defaultColLetters(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const GS_BG_COLORS = [
  { id: '', label: 'Sin fondo' },
  { id: 'yellow', label: 'Amarillo' },
  { id: 'green', label: 'Verde' },
  { id: 'blue', label: 'Azul' },
  { id: 'red', label: 'Rojo' },
  { id: 'purple', label: 'Violeta' },
  { id: 'gray', label: 'Gris' },
  { id: 'orange', label: 'Naranja' },
  { id: 'pink', label: 'Rosa' },
  { id: 'cyan', label: 'Celeste' },
  { id: 'lime', label: 'Lima' },
  { id: 'brown', label: 'Ambarino' },
];

const GS_FG_COLORS = [
  { id: '', label: 'Texto' },
  { id: 'blue', label: 'Azul' },
  { id: 'green', label: 'Verde' },
  { id: 'red', label: 'Rojo' },
  { id: 'amber', label: 'Ámbar' },
  { id: 'orange', label: 'Naranja' },
  { id: 'pink', label: 'Rosa' },
  { id: 'cyan', label: 'Celeste' },
  { id: 'purple', label: 'Violeta' },
  { id: 'gray', label: 'Gris' },
];

const GS_BORDER_COLORS = [
  { id: '', label: 'Sin borde', cls: 'gs-bg-none' },
  { id: '#9AA3AD', label: 'Gris', cls: 'gs-borde-gris' },
  { id: '#334155', label: 'Gris oscuro', cls: 'gs-borde-grisoscuro' },
  { id: '#2563EB', label: 'Azul', cls: 'gs-borde-azul' },
  { id: '#DC2626', label: 'Rojo', cls: 'gs-borde-rojo' },
  { id: '#16A34A', label: 'Verde', cls: 'gs-borde-verde' },
  { id: '#111827', label: 'Negro', cls: 'gs-borde-negro' },
];

function applyCustomSheetFormat(val, pattern) {
  const pat = String(pattern || '').trim();
  if (!pat) return String(val);
  const num = Number(val);
  if (pat.includes('{v}')) {
    const formattedNum = Number.isFinite(num) && String(val).trim() !== ''
      ? new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(num)
      : String(val);
    return pat.replace(/\{v\}/g, formattedNum);
  }
  if (!Number.isFinite(num) || String(val).trim() === '') return String(val);
  if (/^0+$/.test(pat)) {
    return String(Math.trunc(num)).padStart(pat.length, '0');
  }
  const decMatch = pat.match(/\.([0#]+)/);
  const decimals = decMatch ? decMatch[1].length : 0;
  const formatted = new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: pat.includes('.0') ? decimals : 0,
    maximumFractionDigits: decimals,
  }).format(num);
  return pat.replace(/[#0.,]+/, formatted);
}

function formatSheetCellValue(val, fmt, customFmt = '') {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'boolean') return val ? 'VERDADERO' : 'FALSO';
  const s = String(val);
  if (s.startsWith('#')) return s;
  const num = Number(s);
  if (fmt === 'date') {
    const iso = s.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      return `${dd}/${mm}/${d.getFullYear()}`;
    }
    return s;
  }
  if (fmt === 'accounting' && Number.isFinite(num) && s.trim() !== '') {
    if (num === 0) return '$ -';
    const absStr = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(num));
    return num < 0 ? `($ ${absStr})` : `$ ${absStr}`;
  }
  if (fmt === 'currency' && Number.isFinite(num) && s.trim() !== '') {
    return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(num);
  }
  if (fmt === 'percent' && Number.isFinite(num) && s.trim() !== '') {
    return `${new Intl.NumberFormat('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(num * 100)}%`;
  }
  if (fmt === 'units' && Number.isFinite(num) && s.trim() !== '') {
    return `${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(num)} u.`;
  }
  if (fmt === 'number' && Number.isFinite(num) && s.trim() !== '') {
    return new Intl.NumberFormat('es-AR', { maximumFractionDigits: 4 }).format(num);
  }
  if (fmt === 'custom' && customFmt) {
    return applyCustomSheetFormat(val, customFmt);
  }
  return s;
}

/**
 * Motor de hoja de cálculo interactiva:
 * - Columnas A, B, C, D... y Filas numeradas 1, 2, 3...
 * - Barra de fórmulas (fx), colores de fondo/texto, negrita, cursiva, alineación, formatos numéricos
 * - Edición inline con teclado (Tab, Enter, Flechas, Esc, Supr) y pegado TSV desde planillas de cálculo
 */
function autoCompleteFormula(raw) {
  const s = String(raw ?? '');
  if (!s.trim().startsWith('=')) return s;
  let out = s.trimEnd().replace(/[,;]+$/, '');
  let inQuote = null;
  let balance = 0;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '(') {
      balance++;
    } else if (ch === ')' && balance > 0) {
      balance--;
    }
  }
  if (balance > 0) out += ')'.repeat(balance);
  return out;
}

export function mountGoogleSheet(container, opts = {}) {
  if (!container) return null;
  const {
    columns: initCols = [],
    rows: initRows = [],
    styles: initStyles = {},
    evaluateGrid = null,
    indexToColLetters = defaultColLetters,
    supportedFunctions = [],
    functionCatalog = null,
    onChange = null,
    onExportXlsx = null,
  } = opts;

  // Solapas (pestañas) del libro: cada una con sus columnas/filas/estilos.
  // Sin `tabs` explícitas se comporta como antes con una sola solapa.
  const _normSolapa = (t, idx) => ({
    nombre: String(t?.nombre || `Hoja ${idx + 1}`).trim() || `Hoja ${idx + 1}`,
    columnas: Array.isArray(t?.columnas) ? t.columnas : [],
    filas: Array.isArray(t?.filas) ? t.filas : [],
    estilos: (t?.estilos && typeof t.estilos === 'object' && !Array.isArray(t.estilos)) ? t.estilos : {},
    freezeRows: Math.max(0, Math.min(10, Number(t?.freezeRows) || 0)),
    freezeCols: Math.max(0, Math.min(6, Number(t?.freezeCols) || 0)),
  });
  let mouseUpBound = false;
  let fnCatalogBound = false;
  const fnCatalogEntries = (Array.isArray(functionCatalog) && functionCatalog.length)
    ? functionCatalog.map(f => ({ name: String(f.name || '').toUpperCase(), desc: f.desc || '', example: f.example || '' })).filter(f => f.name)
    : supportedFunctions.map(name => ({ name: String(name).toUpperCase(), desc: '', example: '' }));
  let solapas = (Array.isArray(opts.tabs) ? opts.tabs : []).slice(0, 20).map(_normSolapa);
  if (!solapas.length) {
    solapas = [{ nombre: opts.sheetName || 'Hoja 1', columnas: initCols, filas: initRows, estilos: initStyles }];
  }
  let activeTab = 0;
  let freezeRows = solapas[0]?.freezeRows || 0;
  let freezeCols = solapas[0]?.freezeCols || 0;
  const _filasDe = (t) => (Array.isArray(t?.filas) ? t.filas : []);
  const _colsDe = (t) => (Array.isArray(t?.columnas) ? t.columnas : []);
  let colCount = Math.max(6, _colsDe(solapas[0]).length || 0, ..._filasDe(solapas[0]).map(r => (Array.isArray(r) ? r.length : 0)));
  let rowCount = Math.max(10, _filasDe(solapas[0]).length || 0);
  let grid = Array.from({ length: rowCount }, (_, r) =>
    Array.from({ length: colCount }, (_, c) => (Array.isArray(_filasDe(solapas[0])[r]) ? (_filasDe(solapas[0])[r][c] ?? '') : '')),
  );
  let styles = { ...(solapas[0].estilos && typeof solapas[0].estilos === 'object' ? solapas[0].estilos : {}) };

  let active = { r: 0, c: 0 };
  let selStart = { r: 0, c: 0 };
  let selEnd = { r: 0, c: 0 };
  let tabRowOriginCol = null;
  let ultimoClickCelda = { r: -1, c: -1, t: 0 };
  let editing = null; // { r, c }
  let activeFormulaInp = null;
  let isDraggingSel = false;
  let headerDrag = null; // { type: 'row' | 'col', anchor } al arrastrar sobre los encabezados
  let isPickingFormula = false;
  let pickAnchor = null;
  let pickSpan = null; // { start, end } inside formula input

  const coordOf = (r, c) => `${indexToColLetters(c)}${r + 1}`;
  const getSelRect = () => ({
    r1: Math.max(0, Math.min(selStart.r, selEnd.r, rowCount - 1)),
    c1: Math.max(0, Math.min(selStart.c, selEnd.c, colCount - 1)),
    r2: Math.max(0, Math.min(Math.max(selStart.r, selEnd.r), rowCount - 1)),
    c2: Math.max(0, Math.min(Math.max(selStart.c, selEnd.c), colCount - 1)),
  });
  const isInRange = (r, c, rect) => r >= rect.r1 && r <= rect.r2 && c >= rect.c1 && c <= rect.c2;

  // Operaciones masivas sobre filas/columnas: insertar y eliminar rangos
  // completos remapeando los estilos para que el formato acompañe a la celda.
  const colLettersToIndex = (letters) => {
    let n = 0;
    for (const ch of String(letters || '').toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  };
  const parseCoord = (coord) => {
    const m = /^([A-Z]+)(\d+)$/.exec(String(coord || '').toUpperCase());
    if (!m) return null;
    return { r: Number(m[2]) - 1, c: colLettersToIndex(m[1]) };
  };
  const remapStyles = (fn) => {
    const next = {};
    Object.entries(styles).forEach(([coord, st]) => {
      const p = parseCoord(coord);
      if (!p) return;
      const np = fn(p.r, p.c);
      if (np) next[coordOf(np.r, np.c)] = st;
    });
    styles = next;
  };
  const insertarFilas = (at, count) => {
    const pos = Math.max(0, Math.min(at, rowCount));
    const n = Math.max(0, Math.floor(count) || 0);
    if (!n) return;
    grid.splice(pos, 0, ...Array.from({ length: n }, () => Array.from({ length: colCount }, () => '')));
    rowCount = grid.length;
    remapStyles((r, c) => (r >= pos ? { r: r + n, c } : { r, c }));
  };
  const insertarColumnas = (at, count) => {
    const pos = Math.max(0, Math.min(at, colCount));
    const n = Math.max(0, Math.floor(count) || 0);
    if (!n) return;
    grid.forEach(rowArr => rowArr.splice(pos, 0, ...Array.from({ length: n }, () => '')));
    colCount += n;
    remapStyles((r, c) => (c >= pos ? { r, c: c + n } : { r, c }));
  };
  const eliminarFilas = (r1, r2) => {
    if (rowCount <= 1) return false;
    const desde = Math.max(0, Math.min(r1, rowCount - 1));
    const delCount = Math.min(Math.max(0, r2 - r1 + 1), rowCount - 1);
    if (!delCount) return false;
    const hasta = desde + delCount - 1;
    grid.splice(desde, delCount);
    rowCount = grid.length;
    remapStyles((r, c) => {
      if (r < desde) return { r, c };
      if (r > hasta) return { r: r - delCount, c };
      return null;
    });
    return true;
  };
  const eliminarColumnas = (c1, c2) => {
    if (colCount <= 1) return false;
    const desde = Math.max(0, Math.min(c1, colCount - 1));
    const delCount = Math.min(Math.max(0, c2 - c1 + 1), colCount - 1);
    if (!delCount) return false;
    const hasta = desde + delCount - 1;
    grid.forEach(rowArr => rowArr.splice(desde, delCount));
    colCount -= delCount;
    remapStyles((r, c) => {
      if (c < desde) return { r, c };
      if (c > hasta) return { r, c: c - delCount };
      return null;
    });
    return true;
  };

  const buildColsPayload = () => Array.from({ length: colCount }, (_, c) => ({
    key: indexToColLetters(c),
    nombre: indexToColLetters(c),
    tipo: 'text',
  }));
  const snapshotActual = () => {
    if (!solapas[activeTab]) return;
    solapas[activeTab] = {
      nombre: solapas[activeTab].nombre,
      columnas: buildColsPayload(),
      filas: grid.map(r => [...r]),
      estilos: { ...styles },
      freezeRows,
      freezeCols,
    };
  };
  const getTabs = () => {
    snapshotActual();
    return solapas.map(t => ({
      nombre: t.nombre,
      columnas: (t.columnas || []).map(c => ({ ...c })),
      filas: (t.filas || []).map(r => (Array.isArray(r) ? [...r] : r)),
      estilos: { ...(t.estilos || {}) },
      freezeRows: t.freezeRows || 0,
      freezeCols: t.freezeCols || 0,
    }));
  };
  const cargarSolapa = (idx) => {
    const t = solapas[idx];
    if (!t) return;
    colCount = Math.max(6, _colsDe(t).length || 0, ..._filasDe(t).map(r => (Array.isArray(r) ? r.length : 0)));
    rowCount = Math.max(10, _filasDe(t).length || 0);
    grid = Array.from({ length: rowCount }, (_, r) =>
      Array.from({ length: colCount }, (_, c) => (Array.isArray(_filasDe(t)[r]) ? (_filasDe(t)[r][c] ?? '') : '')));
    styles = { ...(t.estilos && typeof t.estilos === 'object' ? t.estilos : {}) };
    freezeRows = Math.max(0, Math.min(10, Number(t.freezeRows) || 0));
    freezeCols = Math.max(0, Math.min(6, Number(t.freezeCols) || 0));
    active = { r: 0, c: 0 };
    selStart = { r: 0, c: 0 };
    selEnd = { r: 0, c: 0 };
    editing = null;
  };
  // Historial (deshacer/rehacer) y portapapeles interno de la grilla.
  let undoStack = [];
  let redoStack = [];
  let clipboardInterno = null;
  const focusActiveCell = () => {
    container.querySelector(`td.gs-cell[data-r="${active.r}"][data-c="${active.c}"]`)?.focus();
  };
  const pushHistory = () => {
    undoStack.push({ tabs: getTabs(), activeTab });
    if (undoStack.length > 50) undoStack.shift();
    redoStack = [];
  };
  const aplicarHistorial = (st) => {
    solapas = st.tabs.map((t, i) => _normSolapa(t, i));
    activeTab = Math.max(0, Math.min(st.activeTab, solapas.length - 1));
    cargarSolapa(activeTab);
  };
  const undo = () => {
    if (!undoStack.length) return;
    redoStack.push({ tabs: getTabs(), activeTab });
    aplicarHistorial(undoStack.pop());
    notify();
    render();
    focusActiveCell();
  };
  const redo = () => {
    if (!redoStack.length) return;
    undoStack.push({ tabs: getTabs(), activeTab });
    aplicarHistorial(redoStack.pop());
    notify();
    render();
    focusActiveCell();
  };
  const copiarSeleccion = (cortar = false) => {
    const rect = getSelRect();
    const matrix = [];
    for (let r = rect.r1; r <= rect.r2; r++) {
      const rowArr = [];
      for (let c = rect.c1; c <= rect.c2; c++) rowArr.push(grid[r]?.[c] ?? '');
      matrix.push(rowArr);
    }
    clipboardInterno = matrix;
    const tsv = matrix.map(rowArr => rowArr.join('\t')).join('\n');
    try { navigator.clipboard?.writeText(tsv)?.catch(() => {}); } catch { /* portapapeles interno alcanza */ }
    if (cortar) {
      pushHistory();
      for (let r = rect.r1; r <= rect.r2; r++) {
        for (let c = rect.c1; c <= rect.c2; c++) grid[r][c] = '';
      }
      notify();
      render();
      focusActiveCell();
    }
  };
  const pegarInterno = (r0, c0) => {
    if (!clipboardInterno?.length) return false;
    pushHistory();
    while (rowCount < r0 + clipboardInterno.length) {
      grid.push(Array.from({ length: colCount }, () => ''));
      rowCount = grid.length;
    }
    const maxCols = Math.max(...clipboardInterno.map(rowArr => rowArr.length));
    while (colCount < c0 + maxCols) {
      colCount += 1;
      grid.forEach(rowArr => rowArr.push(''));
    }
    clipboardInterno.forEach((rowArr, dr) => {
      rowArr.forEach((val, dc) => { grid[r0 + dr][c0 + dc] = val; });
    });
    notify();
    render();
    container.querySelector(`td.gs-cell[data-r="${r0}"][data-c="${c0}"]`)?.focus();
    return true;
  };

  const notify = () => {
    if (onChange) {
      onChange({
        columns: buildColsPayload(),
        rows: grid.map(r => [...r]),
        styles: { ...styles },
        tabs: getTabs(),
      });
    }
  };

  const evalAll = () => {
    if (typeof evaluateGrid === 'function') return evaluateGrid(grid);
    return grid.map(r => [...r]);
  };

  const computeStatsText = (evaluated, rect) => {
    if (rect.r1 === rect.r2 && rect.c1 === rect.c2) return '';
    let sum = 0;
    let count = 0;
    for (let r = rect.r1; r <= rect.r2; r++) {
      for (let c = rect.c1; c <= rect.c2; c++) {
        const v = evaluated[r]?.[c];
        const n = Number(v);
        if (v !== '' && v !== null && v !== undefined && Number.isFinite(n)) {
          sum += n;
          count++;
        }
      }
    }
    if (!count) return '';
    const avg = sum / count;
    const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
    return `Suma: ${fmt.format(sum)} · Prom: ${fmt.format(avg)} · N: ${count}`;
  };

  const render = () => {
    const evaluated = evalAll();
    const rect = getSelRect();
    const activeCoord = coordOf(active.r, active.c);
    const selLabel = (rect.r1 === rect.r2 && rect.c1 === rect.c2)
      ? activeCoord
      : `${coordOf(rect.r1, rect.c1)}:${coordOf(rect.r2, rect.c2)}`;
    const activeRaw = String(grid[active.r]?.[active.c] ?? '');
    const activeStyle = styles[activeCoord] || {};
    const statsText = computeStatsText(evaluated, rect);
    const filasSelCount = rect.r2 - rect.r1 + 1;
    const colsSelCount = rect.c2 - rect.c1 + 1;
    const selFilaCompleta = rect.c1 === 0 && rect.c2 === colCount - 1;
    const selColCompleta = rect.r1 === 0 && rect.r2 === rowCount - 1;
    // Al insertar se crea la misma cantidad que la seleccionada en esa dimension,
    // salvo cuando la seleccion abarca toda la hoja en esa dimension (1 sola).
    const nInsFilas = selColCompleta ? 1 : filasSelCount;
    const nInsCols = selFilaCompleta ? 1 : colsSelCount;

    container.innerHTML = `
      <div class="gs-sheet-wrap">
        <div class="gs-toolbar">
          <div class="gs-toolbar-group">
            <button type="button" class="rich-tb-btn ${activeStyle.bold ? 'rich-tb-btn-active' : ''}" data-gs-fmt="bold" title="Negrita"><strong>B</strong></button>
            <button type="button" class="rich-tb-btn ${activeStyle.italic ? 'rich-tb-btn-active' : ''}" data-gs-fmt="italic" title="Cursiva"><em>I</em></button>
          </div>
          <div class="gs-toolbar-group">
            <button type="button" class="rich-tb-btn ${(!activeStyle.align || activeStyle.align === 'left') ? 'rich-tb-btn-active' : ''}" data-gs-align="left" title="Alinear izquierda" aria-label="Alinear izquierda">${ICONS.alignLeft}</button>
            <button type="button" class="rich-tb-btn ${activeStyle.align === 'center' ? 'rich-tb-btn-active' : ''}" data-gs-align="center" title="Centrar" aria-label="Centrar">${ICONS.alignCenter}</button>
            <button type="button" class="rich-tb-btn ${activeStyle.align === 'right' ? 'rich-tb-btn-active' : ''}" data-gs-align="right" title="Alinear derecha" aria-label="Alinear derecha">${ICONS.alignRight}</button>
          </div>
          <div class="gs-toolbar-group">
            <span class="muted text-sm">Fondo:</span>
            ${GS_BG_COLORS.map(bg => `
              <button type="button" class="gs-swatch ${bg.id ? `gs-bg-${bg.id}` : 'gs-bg-none'} ${(activeStyle.bg || '') === bg.id ? 'active' : ''}" data-gs-bg="${bg.id}" title="${esc(bg.label)}" aria-label="${esc(bg.label)}"></button>
            `).join('')}
            <input type="color" class="gs-color-input" data-gs-bg-picker value="${esc(activeStyle.bgHex || '#ffffff')}" title="Fondo personalizado" aria-label="Fondo personalizado" />
          </div>
          <div class="gs-toolbar-group">
            <span class="muted text-sm">Borde:</span>
            ${GS_BORDER_COLORS.map(bc => `
              <button type="button" class="gs-swatch ${bc.cls} ${(activeStyle.bordeColor || '') === bc.id ? 'active' : ''}" data-gs-border="${bc.id}" title="${esc(bc.label)}" aria-label="Borde ${esc(bc.label)}"></button>
            `).join('')}
            <input type="color" class="gs-color-input" data-gs-border-picker value="${esc(activeStyle.bordeColor || '#334155')}" title="Color de borde personalizado" aria-label="Color de borde personalizado" />
            <button type="button" class="rich-tb-btn" data-gs-border-width title="Ancho del borde (1px / 2px)" aria-label="Ancho del borde">${activeStyle.bordeAncho || 1}px</button>
          </div>
          <div class="gs-toolbar-group">
            <input type="color" class="gs-color-input" data-gs-fg-picker value="${esc(activeStyle.fgHex || '#111827')}" title="Color de texto personalizado" aria-label="Color de texto personalizado" />
            <select class="gs-select" data-gs-fg title="Color de texto">
              ${GS_FG_COLORS.map(fg => `<option value="${fg.id}" ${(activeStyle.fg || '') === fg.id ? 'selected' : ''}>${esc(fg.label)}</option>`).join('')}
            </select>
            <select class="gs-select" data-gs-numfmt title="Formato de celda">
              <option value="" ${!activeStyle.fmt ? 'selected' : ''}>Auto</option>
              <option value="number" ${activeStyle.fmt === 'number' ? 'selected' : ''}>Número</option>
              <option value="currency" ${activeStyle.fmt === 'currency' ? 'selected' : ''}>Moneda $</option>
              <option value="accounting" ${activeStyle.fmt === 'accounting' ? 'selected' : ''}>Contabilidad</option>
              <option value="percent" ${activeStyle.fmt === 'percent' ? 'selected' : ''}>Porcentaje %</option>
              <option value="units" ${activeStyle.fmt === 'units' ? 'selected' : ''}>Unidades (u.)</option>
              <option value="date" ${activeStyle.fmt === 'date' ? 'selected' : ''}>Fecha</option>
              <option value="custom" ${activeStyle.fmt === 'custom' ? 'selected' : ''}>Personalizado</option>
            </select>
            ${activeStyle.fmt === 'custom' ? `
              <input type="text" class="gs-select" data-gs-customfmt value="${esc(activeStyle.customFmt || '')}" placeholder="Ej: {v} kg · #,##0.00 · 0000" title="Patrón personalizado ({v} representa el valor)" />
            ` : ''}
          </div>
          <div class="gs-toolbar-group">
            <span class="muted text-sm" title="Filas inmovilizadas al desplazar">${ICONS.freeze} Filas</span>
            <select class="gs-select" data-gs-freeze-rows title="Filas inmovilizadas" aria-label="Filas inmovilizadas">
              ${Array.from({ length: 6 }, (_, n) => `<option value="${n}" ${freezeRows === n ? 'selected' : ''}>${n === 0 ? 'Ninguna' : n}</option>`).join('')}
            </select>
            <span class="muted text-sm">Cols.</span>
            <select class="gs-select" data-gs-freeze-cols title="Columnas inmovilizadas" aria-label="Columnas inmovilizadas">
              ${Array.from({ length: 4 }, (_, n) => `<option value="${n}" ${freezeCols === n ? 'selected' : ''}>${n === 0 ? 'Ninguna' : n}</option>`).join('')}
            </select>
          </div>
          <div class="gs-toolbar-group gs-toolbar-right">
            <button type="button" class="rich-tb-btn" data-gs-act="ins-row-above" title="Insertar ${nInsFilas} fila${nInsFilas === 1 ? '' : 's'} arriba de la selección" aria-label="Insertar ${nInsFilas} fila${nInsFilas === 1 ? '' : 's'} arriba de la selección">${ICONS.rowAbove}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="ins-row-below" title="Insertar ${nInsFilas} fila${nInsFilas === 1 ? '' : 's'} debajo de la selección" aria-label="Insertar ${nInsFilas} fila${nInsFilas === 1 ? '' : 's'} debajo de la selección">${ICONS.rowBelow}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="ins-col-left" title="Insertar ${nInsCols} columna${nInsCols === 1 ? '' : 's'} a la izquierda de la selección" aria-label="Insertar ${nInsCols} columna${nInsCols === 1 ? '' : 's'} a la izquierda de la selección">${ICONS.colLeft}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="ins-col-right" title="Insertar ${nInsCols} columna${nInsCols === 1 ? '' : 's'} a la derecha de la selección" aria-label="Insertar ${nInsCols} columna${nInsCols === 1 ? '' : 's'} a la derecha de la selección">${ICONS.colRight}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="del-rows" title="Eliminar ${filasSelCount} fila${filasSelCount === 1 ? '' : 's'} seleccionada${filasSelCount === 1 ? '' : 's'}" aria-label="Eliminar ${filasSelCount} fila${filasSelCount === 1 ? '' : 's'} seleccionada${filasSelCount === 1 ? '' : 's'}">${ICONS.delete}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="del-cols" title="Eliminar ${colsSelCount} columna${colsSelCount === 1 ? '' : 's'} seleccionada${colsSelCount === 1 ? '' : 's'}" aria-label="Eliminar ${colsSelCount} columna${colsSelCount === 1 ? '' : 's'} seleccionada${colsSelCount === 1 ? '' : 's'}">${ICONS.delete}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="clear-fmt" title="Limpiar formato de selección" aria-label="Limpiar formato de selección">${ICONS.eraser}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="export-png" title="Exportar selección como imagen PNG" aria-label="Exportar selección como imagen PNG">${ICONS.image}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="export-pdf" title="Exportar selección a PDF" aria-label="Exportar selección a PDF">${ICONS.pdf}</button>
            <button type="button" class="rich-tb-btn" data-gs-act="export-xlsx" title="Exportar libro XLSX" aria-label="Exportar libro XLSX">${ICONS.receive}</button>
          </div>
        </div>

        <div class="gs-formula-bar">
          <span class="gs-coord-badge" id="gs-coord-badge">${esc(selLabel)}</span>
          <button type="button" class="gs-fx-btn" data-gs-fn-catalog-btn title="Catálogo de funciones" aria-label="Abrir catálogo de funciones" aria-haspopup="true" aria-expanded="false">fx</button>
          <input type="text" class="gs-fx-input" id="gs-fx-input" value="${esc(activeRaw)}" placeholder="Valor o fórmula" />
          ${statsText ? `<span class="gs-stats" id="gs-stats">${esc(statsText)}</span>` : '<span class="gs-stats hidden" id="gs-stats"></span>'}
        </div>
        <div class="gs-fn-suggest hidden" id="gs-fn-suggest"></div>
        <div class="gs-fn-catalog hidden" id="gs-fn-catalog" role="dialog" aria-label="Catálogo de funciones"></div>

        <div class="gs-grid-scroll">
          <table class="gs-grid" role="grid">
            <thead>
              <tr>
                <th class="gs-th-corner" title="Seleccionar todo">#</th>
                ${Array.from({ length: colCount }, (_, c) => `
                  <th class="gs-th-col ${c >= rect.c1 && c <= rect.c2 ? 'active' : ''}" data-gs-col="${c}">${esc(indexToColLetters(c))}${c === active.c ? `<button type="button" class="gs-head-del" data-gs-del-col="${c}" title="${selColCompleta && colsSelCount > 1 ? `Eliminar ${colsSelCount} columnas seleccionadas` : `Eliminar columna ${esc(indexToColLetters(c))}`}" aria-label="${selColCompleta && colsSelCount > 1 ? `Eliminar ${colsSelCount} columnas seleccionadas` : `Eliminar columna ${esc(indexToColLetters(c))}`}">−</button>` : ''}</th>
                `).join('')}
                <th class="gs-th-col gs-th-addcol"><button type="button" class="gs-edge-btn" data-gs-add-col title="Agregar columna" aria-label="Agregar columna">+</button></th>
              </tr>
            </thead>
            <tbody>
              ${grid.map((row, r) => `
                <tr>
                  <th class="gs-th-row ${r >= rect.r1 && r <= rect.r2 ? 'active' : ''}" data-gs-row="${r}">${r + 1}${r === active.r ? `<button type="button" class="gs-head-del" data-gs-del-row="${r}" title="${selFilaCompleta && filasSelCount > 1 ? `Eliminar ${filasSelCount} filas seleccionadas` : `Eliminar fila ${r + 1}`}" aria-label="${selFilaCompleta && filasSelCount > 1 ? `Eliminar ${filasSelCount} filas seleccionadas` : `Eliminar fila ${r + 1}`}">−</button>` : ''}</th>
                  ${row.map((_, c) => {
                    const coord = coordOf(r, c);
                    const st = styles[coord] || {};
                    const isAct = active.r === r && active.c === c;
                    const inRng = isInRange(r, c, rect) && !isAct;
                    const isEd = editing && editing.r === r && editing.c === c;
                    const evalVal = evaluated[r]?.[c] ?? '';
                    const formatted = formatSheetCellValue(evalVal, st.fmt, st.customFmt);
                    const isErr = typeof evalVal === 'string' && evalVal.startsWith('#');
                    const cls = [
                      'gs-cell',
                      isAct ? 'active' : '',
                      inRng ? 'in-range' : '',
                      isEd ? 'editing' : '',
                      st.bg ? `gs-bg-${st.bg}` : '',
                      st.fg ? `gs-fg-${st.fg}` : '',
                      st.bold ? 'gs-bold' : '',
                      st.italic ? 'gs-italic' : '',
                      st.align ? `gs-align-${st.align}` : (typeof evalVal === 'number' || (String(evalVal).trim() !== '' && Number.isFinite(Number(evalVal))) ? 'gs-align-right' : ''),
                      isErr ? 'gs-err' : '',
                    ].filter(Boolean).join(' ');
                    return `<td class="${cls}" data-r="${r}" data-c="${c}" tabindex="${isAct ? '0' : '-1'}">${
                      isEd
                        ? `<input type="text" class="gs-cell-input" value="${esc(grid[r][c] ?? '')}" />`
                        : `<span class="gs-cell-val">${esc(formatted)}</span>`
                    }</td>`;
                  }).join('')}
                </tr>
              `).join('')}
              <tr>
                <th class="gs-th-row gs-th-addrow"><button type="button" class="gs-edge-btn" data-gs-add-row title="Agregar fila" aria-label="Agregar fila">+</button></th>
                <td class="gs-addrow-pad" colspan="${colCount}"></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="gs-tabs" role="tablist" aria-label="Solapas de la hoja">
          ${solapas.map((t, i) => `<button type="button" role="tab" aria-selected="${i === activeTab}" class="gs-tab ${i === activeTab ? 'active' : ''}" data-gs-tab="${i}" title="${esc(t.nombre)}">${esc(t.nombre)}</button>`).join('')}
          <button type="button" class="gs-tab-add" data-gs-tab-add title="Nueva solapa" aria-label="Nueva solapa">+</button>
          ${solapas.length > 1 ? `<button type="button" class="gs-tab-tool" data-gs-tab-ren title="Renombrar solapa" aria-label="Renombrar solapa">✎</button><button type="button" class="gs-tab-tool" data-gs-tab-dup title="Duplicar solapa" aria-label="Duplicar solapa">⧉</button><button type="button" class="gs-tab-tool" data-gs-tab-del title="Eliminar solapa" aria-label="Eliminar solapa">×</button>` : ''}
        </div>
      </div>
    `;

    bindEvents(evaluated);
  };

  const setCellStyle = (patch) => {
    pushHistory();
    const rect = getSelRect();
    for (let r = rect.r1; r <= rect.r2; r++) {
      for (let c = rect.c1; c <= rect.c2; c++) {
        const coord = coordOf(r, c);
        const next = { ...(styles[coord] || {}), ...patch };
        Object.keys(next).forEach((k) => { if (!next[k]) delete next[k]; });
        if (Object.keys(next).length) styles[coord] = next;
        else delete styles[coord];
      }
    }
    notify();
    render();
  };

  const commitEdit = (r, c, val, moveR = 0, moveC = 0) => {
    const nuevoValor = autoCompleteFormula(val);
    if (grid[r] && grid[r][c] !== nuevoValor) {
      pushHistory();
      grid[r][c] = nuevoValor;
    }
    editing = null;
    activeFormulaInp = null;
    let targetCol = c + moveC;
    if (moveR > 0 && moveC === 0 && tabRowOriginCol !== null) {
      targetCol = tabRowOriginCol;
      tabRowOriginCol = null;
    } else if (moveR !== 0 && moveC === 0) {
      tabRowOriginCol = null;
    }
    const nr = Math.max(0, Math.min(rowCount - 1, r + moveR));
    const nc = Math.max(0, Math.min(colCount - 1, targetCol));
    active = { r: nr, c: nc };
    selStart = { r: nr, c: nc };
    selEnd = { r: nr, c: nc };
    notify();
    render();
    container.querySelector(`td.gs-cell[data-r="${active.r}"][data-c="${active.c}"]`)?.focus();
  };

  const startEdit = (r, c, seedChar = null) => {
    // El origen de la secuencia Tab lo fija el primer Tab (no el inicio de edición):
    // si no, un origen viejo (ej. columna 0 de una edición cancelada) secuestra el Enter.
    active = { r, c };
    selStart = { r, c };
    selEnd = { r, c };
    editing = { r, c };
    render();
    const inp = container.querySelector('td.gs-cell.editing .gs-cell-input');
    if (!inp) return;
    activeFormulaInp = inp;
    inp.focus();
    if (seedChar !== null) {
      inp.value = seedChar;
      inp.setSelectionRange(inp.value.length, inp.value.length);
    } else {
      inp.select();
    }
  };

  const insertarFuncionEnInput = (inp, fn) => {
    if (!inp) return;
    const val = inp.value;
    if (!val.trim().startsWith('=')) {
      inp.value = `=${fn}(`;
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    } else {
      const curPos = inp.selectionStart ?? val.length;
      const head = val.slice(0, curPos);
      const tail = val.slice(curPos);
      const replacedHead = head.replace(/([A-Za-z_.]+)$/, `${fn}(`);
      const nextHead = replacedHead === head ? `${head}${fn}(` : replacedHead;
      inp.value = `${nextHead}${tail}`;
      inp.focus();
      inp.setSelectionRange(nextHead.length, nextHead.length);
    }
    updateSuggestBox(inp);
  };

  const cerrarFnCatalog = () => {
    container.querySelector('#gs-fn-catalog')?.classList.add('hidden');
    const btn = container.querySelector('[data-gs-fn-catalog-btn]');
    btn?.classList.remove('is-open');
    btn?.setAttribute('aria-expanded', 'false');
  };

  const renderFnCatalog = (filtro = '') => {
    const box = container.querySelector('#gs-fn-catalog');
    if (!box) return;
    const q = String(filtro || '').trim().toUpperCase();
    const lista = fnCatalogEntries.filter(f => !q || f.name.includes(q) || f.desc.toUpperCase().includes(q));
    box.innerHTML = `
      <div class="gs-fn-cat-head">
        <input type="text" class="gs-fx-input" data-gs-fn-cat-search value="${esc(filtro)}" placeholder="Buscar función" aria-label="Buscar función" />
        <span class="muted text-sm">${lista.length} de ${fnCatalogEntries.length}</span>
      </div>
      ${lista.length ? lista.map(f => `
        <button type="button" class="gs-fn-cat-item" data-gs-fn-cat="${esc(f.name)}" title="${esc(f.example || f.name)}">
          <span class="gs-fn-cat-name">=${esc(f.name)}(</span>
          <span class="gs-fn-cat-desc">${esc(f.desc)}</span>
          ${f.example ? `<span class="gs-fn-cat-ex">${esc(f.example)}</span>` : ''}
        </button>`).join('') : '<div class="gs-fn-cat-empty">Ninguna función coincide con la búsqueda.</div>'}`;
    const search = box.querySelector('[data-gs-fn-cat-search]');
    search?.addEventListener('input', () => {
      const pos = search.selectionStart;
      renderFnCatalog(search.value);
      const nuevo = container.querySelector('[data-gs-fn-cat-search]');
      nuevo?.focus();
      if (pos !== null && pos !== undefined) nuevo?.setSelectionRange(pos, pos);
    });
    box.querySelectorAll('[data-gs-fn-cat]').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const target = (activeFormulaInp && container.contains(activeFormulaInp))
          ? activeFormulaInp
          : container.querySelector('#gs-fx-input');
        insertarFuncionEnInput(target, btn.dataset.gsFnCat);
        cerrarFnCatalog();
      });
    });
  };

  const abrirFnCatalog = () => {
    renderFnCatalog('');
    container.querySelector('#gs-fn-catalog')?.classList.remove('hidden');
    const btn = container.querySelector('[data-gs-fn-catalog-btn]');
    btn?.classList.add('is-open');
    btn?.setAttribute('aria-expanded', 'true');
    container.querySelector('[data-gs-fn-cat-search]')?.focus();
  };

  const updateSuggestBox = (inp) => {
    const box = container.querySelector('#gs-fn-suggest');
    if (!box || !inp) return;
    const val = inp.value;
    if (!val.trim().startsWith('=')) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const pos = inp.selectionStart ?? val.length;
    const before = val.slice(0, pos);
    const m = before.match(/([A-Za-z_.]+)$/);
    const prefix = m ? m[1].toUpperCase() : '';
    const matches = prefix
      ? supportedFunctions.filter(f => f.startsWith(prefix)).slice(0, 8)
      : supportedFunctions.slice(0, 6);
    if (!matches.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = matches.map(fn => `<button type="button" class="gs-fn-chip" data-gs-fn="${esc(fn)}">=${esc(fn)}(...)</button>`).join('');
    box.querySelectorAll('[data-gs-fn]').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        insertarFuncionEnInput(inp, btn.dataset.gsFn);
      });
    });
  };

  const refreshSelectionHighlight = (evaluated) => {
    const rect = getSelRect();
    const badge = container.querySelector('#gs-coord-badge');
    if (badge) {
      badge.textContent = (rect.r1 === rect.r2 && rect.c1 === rect.c2)
        ? coordOf(rect.r1, rect.c1)
        : `${coordOf(rect.r1, rect.c1)}:${coordOf(rect.r2, rect.c2)}`;
    }
    const statsEl = container.querySelector('#gs-stats');
    if (statsEl) {
      const txt = computeStatsText(evaluated, rect);
      statsEl.textContent = txt;
      statsEl.classList.toggle('hidden', !txt);
    }
    container.querySelectorAll('td.gs-cell').forEach(td => {
      const rr = Number(td.dataset.r);
      const cc = Number(td.dataset.c);
      const isAct = active.r === rr && active.c === cc;
      td.classList.toggle('in-range', isInRange(rr, cc, rect) && !isAct);
    });
  };

  const bindEvents = (evaluated) => {
    // Estilos por celda con valores arbitrarios (hex de importación): se aplican
    // por JS para no generar atributos de estilo en el template.
    container.querySelectorAll('td.gs-cell').forEach(td => {
      const st = styles[coordOf(Number(td.dataset.r), Number(td.dataset.c))] || {};
      if (st.bordeColor) td.style.border = `${Math.max(1, Number(st.bordeAncho) || 1)}px solid ${st.bordeColor}`;
      if (st.bgHex) td.style.background = st.bgHex;
      if (st.fgHex) td.style.color = st.fgHex;
    });

    // Congelamiento de filas/columnas de datos (los encabezados ya son sticky).
    if (freezeRows > 0 || freezeCols > 0) {
      const headerH = container.querySelector('.gs-grid thead tr')?.offsetHeight || 29;
      const rowH = container.querySelector('.gs-grid tbody tr')?.offsetHeight || 30;
      const rowHeadW = container.querySelector('.gs-th-row')?.offsetWidth || 44;
      const colLefts = [];
      let accLeft = rowHeadW;
      container.querySelectorAll('.gs-th-col').forEach(th => { colLefts.push(accLeft); accLeft += th.offsetWidth || 120; });
      container.querySelectorAll('td.gs-cell').forEach(td => {
        const r = Number(td.dataset.r);
        const c = Number(td.dataset.c);
        const congFila = freezeRows > 0 && r < freezeRows;
        const congCol = freezeCols > 0 && c < freezeCols;
        if (!congFila && !congCol) return;
        td.classList.add('gs-frozen');
        td.style.position = 'sticky';
        if (congFila) td.style.top = `${headerH + r * rowH}px`;
        if (congCol) td.style.left = `${colLefts[c] ?? rowHeadW}px`;
        td.style.zIndex = congFila && congCol ? '4' : '3';
      });
      const corner = container.querySelector('.gs-th-corner');
      if (corner) { corner.style.top = '0px'; corner.style.zIndex = '5'; }
    }

    container.querySelectorAll('[data-gs-fmt]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.gsFmt;
        const cur = Boolean(styles[coordOf(active.r, active.c)]?.[key]);
        setCellStyle({ [key]: !cur });
      });
    });

    container.querySelectorAll('[data-gs-align]').forEach(btn => {
      btn.addEventListener('click', () => setCellStyle({ align: btn.dataset.gsAlign }));
    });

    container.querySelectorAll('[data-gs-bg]').forEach(btn => {
      btn.addEventListener('click', () => setCellStyle({ bg: btn.dataset.gsBg || '', bgHex: '' }));
    });

    container.querySelector('[data-gs-bg-picker]')?.addEventListener('change', (e) => {
      setCellStyle({ bg: '', bgHex: e.target.value || '' });
    });
    container.querySelector('[data-gs-fg-picker]')?.addEventListener('change', (e) => {
      setCellStyle({ fg: '', fgHex: e.target.value || '' });
    });
    container.querySelector('[data-gs-border-picker]')?.addEventListener('change', (e) => {
      setCellStyle({ bordeColor: e.target.value || '' });
    });
    container.querySelector('[data-gs-freeze-rows]')?.addEventListener('change', (e) => {
      freezeRows = Math.max(0, Math.min(10, Number(e.target.value) || 0));
      notify();
      render();
    });
    container.querySelector('[data-gs-freeze-cols]')?.addEventListener('change', (e) => {
      freezeCols = Math.max(0, Math.min(6, Number(e.target.value) || 0));
      notify();
      render();
    });

    container.querySelectorAll('[data-gs-border]').forEach(btn => {
      btn.addEventListener('click', () => setCellStyle({ bordeColor: btn.dataset.gsBorder || '' }));
    });

    container.querySelector('[data-gs-border-width]')?.addEventListener('click', () => {
      const actual = Number(activeStyle.bordeAncho) || 1;
      const siguiente = actual >= 2 ? 1 : 2;
      const patch = { bordeAncho: siguiente };
      if (!activeStyle.bordeColor) patch.bordeColor = '#334155';
      setCellStyle(patch);
    });

    container.querySelector('[data-gs-fg]')?.addEventListener('change', (e) => {
      setCellStyle({ fg: e.target.value || '', fgHex: '' });
    });

    container.querySelector('[data-gs-numfmt]')?.addEventListener('change', (e) => {
      const nextFmt = e.target.value || '';
      if (nextFmt === 'custom') {
        const curCustom = styles[coordOf(active.r, active.c)]?.customFmt || '{v} kg';
        setCellStyle({ fmt: 'custom', customFmt: curCustom });
      } else {
        setCellStyle({ fmt: nextFmt, customFmt: '' });
      }
    });

    container.querySelector('[data-gs-customfmt]')?.addEventListener('change', (e) => {
      setCellStyle({ fmt: 'custom', customFmt: e.target.value || '' });
    });

    container.querySelectorAll('[data-gs-act]').forEach(btn => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.gsAct;
        const rect = getSelRect();
        const nFilasSel = rect.r2 - rect.r1 + 1;
        const nColsSel = rect.c2 - rect.c1 + 1;
        const nInsF = (rect.r1 === 0 && rect.r2 === rowCount - 1) ? 1 : nFilasSel;
        const nInsC = (rect.c1 === 0 && rect.c2 === colCount - 1) ? 1 : nColsSel;
        const desplazarSel = (dr, dc) => {
          active = { r: active.r + dr, c: active.c + dc };
          selStart = { r: selStart.r + dr, c: selStart.c + dc };
          selEnd = { r: selEnd.r + dr, c: selEnd.c + dc };
        };
        let opero = false;
        if (act === 'ins-row-above') {
          pushHistory();
          insertarFilas(rect.r1, nInsF);
          desplazarSel(nInsF, 0);
          opero = true;
        } else if (act === 'ins-row-below') {
          pushHistory();
          insertarFilas(rect.r2 + 1, nInsF);
          opero = true;
        } else if (act === 'ins-col-left') {
          pushHistory();
          insertarColumnas(rect.c1, nInsC);
          desplazarSel(0, nInsC);
          opero = true;
        } else if (act === 'ins-col-right') {
          pushHistory();
          insertarColumnas(rect.c2 + 1, nInsC);
          opero = true;
        } else if (act === 'del-rows' || act === 'del-row') {
          if (rowCount > 1) {
            pushHistory();
            eliminarFilas(rect.r1, rect.r2);
            active = { r: Math.min(rect.r1, rowCount - 1), c: Math.min(active.c, colCount - 1) };
            selStart = { ...active };
            selEnd = { ...active };
            opero = true;
          }
        } else if (act === 'del-cols' || act === 'del-col') {
          if (colCount > 1) {
            pushHistory();
            eliminarColumnas(rect.c1, rect.c2);
            active = { r: Math.min(active.r, rowCount - 1), c: Math.min(rect.c1, colCount - 1) };
            selStart = { ...active };
            selEnd = { ...active };
            opero = true;
          }
        } else if (act === 'clear-fmt') {
          pushHistory();
          opero = true;
          for (let r = rect.r1; r <= rect.r2; r++) {
            for (let c = rect.c1; c <= rect.c2; c++) delete styles[coordOf(r, c)];
          }
        } else if (act === 'export-png') {
          exportSheetRangeToPng({
            ...rect,
            evaluated,
            styles,
            coordOf,
            colLetters: indexToColLetters,
            formatVal: formatSheetCellValue,
          });
          return;
        } else if (act === 'export-pdf') {
          exportSheetRangeToPdf({
            ...rect,
            evaluated,
            styles,
            coordOf,
            colLetters: indexToColLetters,
            formatVal: formatSheetCellValue,
          });
          return;
        } else if (act === 'export-xlsx') {
          if (typeof onExportXlsx === 'function') {
            const datos = getData();
            const tabsLista = Array.isArray(datos.tabs) && datos.tabs.length
              ? datos.tabs
              : [{ nombre: opts.sheetName || 'Hoja 1', columnas: datos.columns, filas: datos.rows, estilos: datos.styles }];
            const cachedValues = {};
            if (typeof evaluateGrid === 'function') {
              tabsLista.forEach((tab, ti) => {
                const evaluada = evaluateGrid(tab.filas || []);
                const mapa = {};
                (tab.filas || []).forEach((row, r) => (row || []).forEach((raw, c) => {
                  if (typeof raw === 'string' && raw.startsWith('=')) {
                    const v = evaluada?.[r]?.[c];
                    if (v !== undefined && v !== null && v !== '') mapa[`${indexToColLetters(c)}${r + 1}`] = v;
                  }
                }));
                if (Object.keys(mapa).length) cachedValues[ti] = mapa;
              });
            }
            onExportXlsx({ cachedValues, tabs: tabsLista });
          }
          return;
        }
        notify();
        render();
        if (opero) focusActiveCell();
      });
    });

    container.querySelectorAll('[data-gs-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.gsTab);
        if (idx === activeTab || !solapas[idx]) return;
        snapshotActual();
        activeTab = idx;
        cargarSolapa(idx);
        notify();
        render();
      });
    });
    container.querySelector('[data-gs-tab-add]')?.addEventListener('click', () => {
      if (solapas.length >= 20) return;
      snapshotActual();
      let n = solapas.length + 1;
      let nombre = `Hoja ${n}`;
      while (solapas.some(t => t.nombre === nombre)) { n += 1; nombre = `Hoja ${n}`; }
      solapas.push({ nombre, columnas: [], filas: [], estilos: {} });
      activeTab = solapas.length - 1;
      cargarSolapa(activeTab);
      notify();
      render();
    });
    container.querySelector('[data-gs-tab-ren]')?.addEventListener('click', async () => {
      const nuevo = await showPromptModal('Nombre de la solapa:', { title: 'Renombrar solapa', defaultValue: solapas[activeTab]?.nombre || '' });
      if (nuevo === null) return;
      snapshotActual();
      solapas[activeTab].nombre = String(nuevo).trim() || solapas[activeTab].nombre;
      notify();
      render();
    });
    container.querySelector('[data-gs-tab-dup]')?.addEventListener('click', () => {
      if (solapas.length >= 20) return;
      snapshotActual();
      const src = solapas[activeTab];
      const copia = {
        nombre: `${src.nombre} copia`,
        columnas: (src.columnas || []).map(c => ({ ...c })),
        filas: (src.filas || []).map(r => (Array.isArray(r) ? [...r] : r)),
        estilos: { ...(src.estilos || {}) },
      };
      solapas.splice(activeTab + 1, 0, copia);
      activeTab += 1;
      cargarSolapa(activeTab);
      notify();
      render();
    });
    container.querySelector('[data-gs-tab-del]')?.addEventListener('click', async () => {
      if (solapas.length <= 1) return;
      if (!(await showConfirmModal(`¿Eliminar la solapa "${solapas[activeTab]?.nombre}"?`))) return;
      solapas.splice(activeTab, 1);
      activeTab = Math.max(0, activeTab - 1);
      cargarSolapa(activeTab);
      notify();
      render();
    });

    container.querySelector('[data-gs-add-row]')?.addEventListener('click', () => {
      pushHistory();
      grid.push(Array.from({ length: colCount }, () => ''));
      rowCount = grid.length;
      notify();
      render();
    });
    container.querySelector('[data-gs-add-col]')?.addEventListener('click', () => {
      pushHistory();
      colCount += 1;
      grid.forEach(rowArr => rowArr.push(''));
      notify();
      render();
    });
    container.querySelectorAll('[data-gs-del-row]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = Number(btn.dataset.gsDelRow);
        if (rowCount <= 1 || !grid[r]) return;
        const rect = getSelRect();
        const filaCompleta = rect.c1 === 0 && rect.c2 === colCount - 1;
        const r1 = filaCompleta ? rect.r1 : r;
        const r2 = filaCompleta ? rect.r2 : r;
        pushHistory();
        if (!eliminarFilas(r1, r2)) return;
        active = { r: Math.min(r1, rowCount - 1), c: Math.min(active.c, colCount - 1) };
        selStart = { ...active };
        selEnd = { ...active };
        notify();
        render();
        focusActiveCell();
      });
    });
    container.querySelectorAll('[data-gs-del-col]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const c = Number(btn.dataset.gsDelCol);
        if (colCount <= 1) return;
        const rect = getSelRect();
        const colCompleta = rect.r1 === 0 && rect.r2 === rowCount - 1;
        const c1 = colCompleta ? rect.c1 : c;
        const c2 = colCompleta ? rect.c2 : c;
        pushHistory();
        if (!eliminarColumnas(c1, c2)) return;
        active = { r: Math.min(active.r, rowCount - 1), c: Math.min(c1, colCount - 1) };
        selStart = { ...active };
        selEnd = { ...active };
        notify();
        render();
        focusActiveCell();
      });
    });

    container.querySelector('.gs-th-corner')?.addEventListener('click', () => {
      active = { r: 0, c: 0 };
      selStart = { r: 0, c: 0 };
      selEnd = { r: rowCount - 1, c: colCount - 1 };
      render();
    });
    const seleccionarColumnaCompleta = (anchor, c) => {
      const c1 = Math.min(anchor, c);
      const c2 = Math.max(anchor, c);
      active = { r: 0, c: anchor };
      selStart = { r: 0, c: c1 };
      selEnd = { r: rowCount - 1, c: c2 };
    };
    const seleccionarFilaCompleta = (anchor, r) => {
      const r1 = Math.min(anchor, r);
      const r2 = Math.max(anchor, r);
      active = { r: anchor, c: 0 };
      selStart = { r: r1, c: 0 };
      selEnd = { r: r2, c: colCount - 1 };
    };
    container.querySelectorAll('.gs-th-col').forEach(th => {
      if (th.dataset.gsCol === undefined) return;
      th.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        const c = Number(th.dataset.gsCol);
        const anchor = e.shiftKey ? active.c : c;
        headerDrag = e.shiftKey ? null : { type: 'col', anchor: c };
        seleccionarColumnaCompleta(anchor, c);
        render();
      });
      th.addEventListener('mouseenter', () => {
        if (!headerDrag || headerDrag.type !== 'col') return;
        seleccionarColumnaCompleta(headerDrag.anchor, Number(th.dataset.gsCol));
        render();
      });
    });
    container.querySelectorAll('.gs-th-row').forEach(th => {
      if (th.dataset.gsRow === undefined) return;
      th.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        const r = Number(th.dataset.gsRow);
        const anchor = e.shiftKey ? active.r : r;
        headerDrag = e.shiftKey ? null : { type: 'row', anchor: r };
        seleccionarFilaCompleta(anchor, r);
        render();
      });
      th.addEventListener('mouseenter', () => {
        if (!headerDrag || headerDrag.type !== 'row') return;
        seleccionarFilaCompleta(headerDrag.anchor, Number(th.dataset.gsRow));
        render();
      });
    });

    const fxInp = container.querySelector('#gs-fx-input');
    if (fxInp) {
      fxInp.addEventListener('focus', () => {
        activeFormulaInp = fxInp;
        updateSuggestBox(fxInp);
      });
      fxInp.addEventListener('input', () => updateSuggestBox(fxInp));
      fxInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitEdit(active.r, active.c, fxInp.value, 1, 0);
        }
      });
      fxInp.addEventListener('change', () => {
        const nuevoValorFx = autoCompleteFormula(fxInp.value);
        if (grid[active.r]?.[active.c] !== nuevoValorFx) pushHistory();
        grid[active.r][active.c] = nuevoValorFx;
        notify();
        render();
      });
    }

    const editInp = container.querySelector('td.gs-cell.editing .gs-cell-input');
    if (editInp) {
      activeFormulaInp = editInp;
      updateSuggestBox(editInp);
      editInp.addEventListener('input', () => {
        if (fxInp) fxInp.value = editInp.value;
        updateSuggestBox(editInp);
      });
      editInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          // stopPropagation: sin esto el evento burbujea a la celda y su handler
          // (ya fuera del modo edición) vuelve a abrir la misma celda en vez de bajar.
          e.preventDefault();
          e.stopPropagation();
          commitEdit(editing.r, editing.c, editInp.value, 1, 0);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          if (tabRowOriginCol === null) tabRowOriginCol = editing.c;
          commitEdit(editing.r, editing.c, editInp.value, 0, e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          editing = null;
          activeFormulaInp = null;
          tabRowOriginCol = null;
          render();
          container.querySelector(`td.gs-cell[data-r="${active.r}"][data-c="${active.c}"]`)?.focus();
        }
      });
      editInp.addEventListener('blur', () => {
        if (!editing || isPickingFormula) return;
        const nuevoValorBlur = autoCompleteFormula(editInp.value);
        if (grid[editing.r]?.[editing.c] !== nuevoValorBlur) pushHistory();
        grid[editing.r][editing.c] = nuevoValorBlur;
        editing = null;
        activeFormulaInp = null;
        tabRowOriginCol = null;
        notify();
        render();
      });
    }

    const isFormulaMode = () => {
      const inp = activeFormulaInp;
      return Boolean(inp && document.activeElement === inp && inp.value.trim().startsWith('='));
    };

    const applyFormulaPick = (r, c, isRange) => {
      const inp = activeFormulaInp;
      if (!inp) return;
      const refStr = isRange && pickAnchor && (pickAnchor.r !== r || pickAnchor.c !== c)
        ? `${coordOf(pickAnchor.r, pickAnchor.c)}:${coordOf(r, c)}`
        : coordOf(r, c);
      if (!pickSpan) {
        const start = inp.selectionStart ?? inp.value.length;
        const end = inp.selectionEnd ?? start;
        inp.value = inp.value.slice(0, start) + refStr + inp.value.slice(end);
        pickSpan = { start, end: start + refStr.length };
      } else {
        inp.value = inp.value.slice(0, pickSpan.start) + refStr + inp.value.slice(pickSpan.end);
        pickSpan.end = pickSpan.start + refStr.length;
      }
      inp.focus();
      inp.setSelectionRange(pickSpan.end, pickSpan.end);
      if (fxInp && inp !== fxInp) fxInp.value = inp.value;
    };

    container.querySelectorAll('td.gs-cell').forEach(td => {
      const r = Number(td.dataset.r);
      const c = Number(td.dataset.c);

      td.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (isFormulaMode() && !(editing && editing.r === r && editing.c === c)) {
          e.preventDefault();
          isPickingFormula = true;
          pickAnchor = { r, c };
          pickSpan = null;
          applyFormulaPick(r, c, false);
          return;
        }
        if (editing && editing.r === r && editing.c === c) return;
        // Doble click detectado en mousedown: el evento dblclick se pierde porque
        // la grilla se re-renderiza entre el segundo click y el dblclick.
        const ahoraMs = Date.now();
        const esDobleClick = ultimoClickCelda.r === r && ultimoClickCelda.c === c && (ahoraMs - ultimoClickCelda.t) < 400;
        ultimoClickCelda = { r, c, t: ahoraMs };
        if (editing) {
          const prevInp = container.querySelector('td.gs-cell.editing .gs-cell-input');
          if (prevInp) {
            const valorPrev = autoCompleteFormula(prevInp.value);
            if (grid[editing.r]?.[editing.c] !== valorPrev) pushHistory();
            grid[editing.r][editing.c] = valorPrev;
          }
          editing = null;
          notify();
          // Cerrar la edición anterior en el acto (re-render), no al soltar el mouse.
          render();
        }
        if (esDobleClick) {
          e.preventDefault();
          active = { r, c };
          selStart = { r, c };
          selEnd = { r, c };
          startEdit(r, c);
          return;
        }
        isDraggingSel = true;
        if (!e.shiftKey) tabRowOriginCol = null;
        if (e.shiftKey) {
          selEnd = { r, c };
          active = { r, c };
        } else {
          active = { r, c };
          selStart = { r, c };
          selEnd = { r, c };
        }
        refreshSelectionHighlight(evaluated);
      });

      td.addEventListener('mouseenter', () => {
        if (isPickingFormula) {
          applyFormulaPick(r, c, true);
          return;
        }
        if (isDraggingSel) {
          selEnd = { r, c };
          refreshSelectionHighlight(evaluated);
        }
      });

      td.addEventListener('dblclick', () => {
        if (editing && editing.r === r && editing.c === c) return;
        startEdit(r, c);
      });

      td.addEventListener('keydown', (e) => {
        if (editing) return;
        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          const k = e.key.toLowerCase();
          if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
          if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); return; }
          if (k === 'a') {
            e.preventDefault();
            selStart = { r: 0, c: 0 };
            selEnd = { r: rowCount - 1, c: colCount - 1 };
            active = { r: 0, c: 0 };
            render();
            focusActiveCell();
            return;
          }
          if (k === 'c') { e.preventDefault(); copiarSeleccion(false); return; }
          if (k === 'x') { e.preventDefault(); copiarSeleccion(true); return; }
          if (k === 'v') {
            if (clipboardInterno?.length) { e.preventDefault(); pegarInterno(r, c); }
            return;
          }
          if (k === 'enter') {
            e.preventDefault();
            const rectFill = getSelRect();
            const valorFill = grid[active.r]?.[active.c] ?? '';
            pushHistory();
            for (let rr = rectFill.r1; rr <= rectFill.r2; rr++) {
              for (let cc = rectFill.c1; cc <= rectFill.c2; cc++) grid[rr][cc] = valorFill;
            }
            notify();
            render();
            focusActiveCell();
            return;
          }
        }
        if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          const conCtrl = e.ctrlKey || e.metaKey;
          const nr = conCtrl ? (e.key === 'Home' ? 0 : rowCount - 1) : r;
          const nc = e.key === 'Home' ? 0 : colCount - 1;
          active = { r: nr, c: nc };
          selStart = { r: nr, c: nc };
          selEnd = { r: nr, c: nc };
          render();
          focusActiveCell();
          return;
        }
        if (e.key === 'PageDown' || e.key === 'PageUp') {
          e.preventDefault();
          const nr = Math.max(0, Math.min(rowCount - 1, r + (e.key === 'PageDown' ? 10 : -10)));
          active = { r: nr, c };
          selStart = { r: nr, c };
          selEnd = { r: nr, c };
          render();
          focusActiveCell();
          return;
        }
        if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault();
          startEdit(r, c);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          if (tabRowOriginCol === null) tabRowOriginCol = c;
          const nc = Math.max(0, Math.min(colCount - 1, c + (e.shiftKey ? -1 : 1)));
          active = { r, c: nc };
          selStart = { r, c: nc };
          selEnd = { r, c: nc };
          render();
          container.querySelector(`td.gs-cell[data-r="${active.r}"][data-c="${active.c}"]`)?.focus();
        } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          const dr = e.key === 'ArrowUp' ? -1 : (e.key === 'ArrowDown' ? 1 : 0);
          const dc = e.key === 'ArrowLeft' ? -1 : (e.key === 'ArrowRight' ? 1 : 0);
          if (dr !== 0) tabRowOriginCol = null;
          // Las flechas horizontales no inician una secuencia Tab: no fijan origen.
          const nr = Math.max(0, Math.min(rowCount - 1, r + dr));
          const nc = Math.max(0, Math.min(colCount - 1, c + dc));
          active = { r: nr, c: nc };
          if (e.shiftKey) selEnd = { r: nr, c: nc };
          else { selStart = { r: nr, c: nc }; selEnd = { r: nr, c: nc }; }
          render();
          container.querySelector(`td.gs-cell[data-r="${active.r}"][data-c="${active.c}"]`)?.focus();
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          const curRect = getSelRect();
          let hayContenido = false;
          for (let rr = curRect.r1; rr <= curRect.r2 && !hayContenido; rr++) {
            for (let cc = curRect.c1; cc <= curRect.c2; cc++) {
              if ((grid[rr]?.[cc] ?? '') !== '') { hayContenido = true; break; }
            }
          }
          if (hayContenido) pushHistory();
          for (let rr = curRect.r1; rr <= curRect.r2; rr++) {
            for (let cc = curRect.c1; cc <= curRect.c2; cc++) grid[rr][cc] = '';
          }
          notify();
          render();
          container.querySelector(`td.gs-cell[data-r="${r}"][data-c="${c}"]`)?.focus();
        } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          startEdit(r, c, e.key);
        }
      });

      td.addEventListener('paste', (e) => {
        if (editing) return;
        const text = e.clipboardData?.getData('text/plain');
        if (!text) return;
        e.preventDefault();
        const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        const maxPasteCols = Math.max(...lines.map(l => l.split('\t').length));
        pushHistory();
        while (rowCount < r + lines.length) {
          grid.push(Array.from({ length: colCount }, () => ''));
          rowCount = grid.length;
        }
        while (colCount < c + maxPasteCols) {
          colCount += 1;
          grid.forEach(rowArr => rowArr.push(''));
        }
        lines.forEach((line, dr) => {
          line.split('\t').forEach((val, dc) => {
            grid[r + dr][c + dc] = val;
          });
        });
        notify();
        render();
      });
    });

    const onDocMouseUp = () => {
      headerDrag = null;
      if (isPickingFormula) {
        isPickingFormula = false;
        pickAnchor = null;
        pickSpan = null;
        activeFormulaInp?.focus();
      }
      if (isDraggingSel) {
        isDraggingSel = false;
        render();
        container.querySelector(`td.gs-cell[data-r="${active.r}"][data-c="${active.c}"]`)?.focus();
      }
    };
    container.querySelector('[data-gs-fn-catalog-btn]')?.addEventListener('click', () => {
      const box = container.querySelector('#gs-fn-catalog');
      if (box && !box.classList.contains('hidden')) cerrarFnCatalog();
      else abrirFnCatalog();
    });

    // Listener de mouseup ÚNICO por montaje (no once por render): si se consume
    // en el mouseup de un doble-click, el próximo arrastre quedaba sin cierre.
    if (!mouseUpBound) {
      mouseUpBound = true;
      document.addEventListener('mouseup', onDocMouseUp);
    }
    if (!fnCatalogBound) {
      fnCatalogBound = true;
      document.addEventListener('mousedown', (e) => {
        const box = container.querySelector('#gs-fn-catalog');
        if (!box || box.classList.contains('hidden')) return;
        if (e.target.closest?.('#gs-fn-catalog') || e.target.closest?.('[data-gs-fn-catalog-btn]')) return;
        cerrarFnCatalog();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') cerrarFnCatalog();
      });
    }
  };

  render();
  return {
    getData: () => ({ columns: buildColsPayload(), rows: grid.map(r => [...r]), styles: { ...styles }, tabs: getTabs() }),
    addTabs: (nuevas = []) => {
      const list = (Array.isArray(nuevas) ? nuevas : []).slice(0, 20);
      if (!list.length) return 0;
      snapshotActual();
      const antes = solapas.length;
      for (const t of list) {
        if (solapas.length >= 20) break;
        solapas.push(_normSolapa(t, solapas.length));
      }
      const agregadas = solapas.length - antes;
      if (agregadas > 0) {
        activeTab = antes;
        cargarSolapa(activeTab);
      }
      notify();
      render();
      return agregadas;
    },
    rerender: render,
  };
}
