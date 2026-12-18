import { esc, fmtMoney } from '../../../lib/format.js';

function metaProducto(p) {
  const stockTxt = p?.stock_disponible !== undefined
    ? ` · Stock: ${esc(p.stock_disponible)}`
    : (p?.stock !== undefined ? ` · Stock: ${esc(p.stock)}` : '');
  return `${esc(p?.sku || p?.codigo_barras || '')}${p?.precio !== undefined ? ` · ${fmtMoney(p.precio)}` : ''}${stockTxt}`;
}

export function crmProductoInteresHtml(productos = [], seleccionados = new Set()) {
  return `
    <div class="crm-prod-picker">
      <div class="crm-prod-selected" data-crm-prod-selected></div>
      <div class="crm-prod-search">
        <input type="search" data-crm-prod-search placeholder="Buscar por nombre, SKU o código de barras..." autocomplete="off" aria-label="Buscar producto" />
        <div class="crm-prod-results" data-crm-prod-results hidden></div>
      </div>
    </div>
  `;
}

export function bindCrmProductoInteresPicker(rootEl, { productos = [], seleccionados = new Set(), onChange = null } = {}) {
  if (!rootEl) return { enfocarBuscador: () => {} };
  const picker = rootEl.querySelector('.crm-prod-picker');
  const hostSel = picker?.querySelector('[data-crm-prod-selected]');
  const input = picker?.querySelector('[data-crm-prod-search]');
  const hostRes = picker?.querySelector('[data-crm-prod-results]');

  const pintarSeleccionados = () => {
    if (!hostSel) return;
    hostSel.innerHTML = Array.from(seleccionados).map(pid => {
      const p = (productos || []).find(x => Number(x.id) === Number(pid));
      return `
        <div class="crm-prod-card">
          <div class="crm-prod-card-main">
            <div class="crm-prod-card-name">${esc(p?.nombre || `Producto #${pid}`)}</div>
            <div class="crm-prod-card-meta">${p ? metaProducto(p) : ''}</div>
          </div>
          <button type="button" class="btn btn-sm btn-danger" data-crm-rm-prod="${esc(pid)}" title="Quitar producto" aria-label="Quitar producto ${esc(p?.nombre || pid)}">Quitar</button>
        </div>
      `;
    }).join('') || '<p class="muted crm-prod-empty">Sin productos elegidos. Buscá y agregá el primero.</p>';
  };

  const pintarResultados = () => {
    if (!hostRes || !input) return;
    const q = String(input.value || '').trim().toLowerCase();
    if (!q) { hostRes.innerHTML = ''; hostRes.hidden = true; return; }
    const encontrados = (productos || [])
      .filter(p => !seleccionados.has(Number(p.id)))
      .filter(p => [p.nombre, p.sku, p.codigo_barras, p.codigo].some(v => String(v || '').toLowerCase().includes(q)))
      .slice(0, 8);
    hostRes.hidden = false;
    hostRes.innerHTML = encontrados.length ? encontrados.map(p => `
      <button type="button" class="crm-prod-result" data-crm-add-prod="${esc(p.id)}">
        <span class="crm-prod-result-main">
          <span class="crm-prod-card-name">${esc(p.nombre)}</span>
          <span class="crm-prod-card-meta">${metaProducto(p)}</span>
        </span>
        <span class="btn btn-sm btn-primary">Agregar</span>
      </button>
    `).join('') : '<div class="crm-prod-result-empty muted">Sin resultados para esta búsqueda.</div>';
  };

  pintarSeleccionados();

  picker?.addEventListener('input', (ev) => {
    if (ev.target?.matches('[data-crm-prod-search]')) pintarResultados();
  });
  picker?.addEventListener('focusin', (ev) => {
    if (ev.target?.matches('[data-crm-prod-search]')) pintarResultados();
  });
  picker?.addEventListener('click', (ev) => {
    const btnAdd = ev.target?.closest?.('[data-crm-add-prod]');
    const btnRm = ev.target?.closest?.('[data-crm-rm-prod]');
    if (btnAdd) {
      seleccionados.add(Number(btnAdd.dataset.crmAddProd));
      if (input) input.value = '';
      pintarSeleccionados();
      pintarResultados();
      onChange?.('add');
      return;
    }
    if (btnRm) {
      seleccionados.delete(Number(btnRm.dataset.crmRmProd));
      pintarSeleccionados();
      pintarResultados();
      onChange?.('remove');
    }
  });

  return {
    enfocarBuscador: () => input?.focus(),
    pintarSeleccionados,
  };
}
