import { esc } from './format.js';

/**
 * Convierte un contenedor en un input buscador con dropdown y creación dinámica.
 * @param {HTMLElement} container
 * @param {Object} opts
 * @param {Array<{value:string|number, label:string, sublabel?:string, raw?:any}>} opts.items
 * @param {string|number} [opts.value]
 * @param {string} [opts.name]
 * @param {string} [opts.placeholder]
 * @param {boolean} [opts.required]
 * @param {(item: any) => void} [opts.onSelect]
 * @param {(query: string) => Promise<{value:string|number, label:string, sublabel?:string, raw?:any}|null>} [opts.onCreate]
 */
let comboSeq = 0;

function normText(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function normCompact(s) {
  return normText(s).replace(/[-.\s/]+/g, '');
}

function positionFloatingMenu(anchorEl, menuEl) {
  const rect = anchorEl.getBoundingClientRect();
  const menuW = Math.max(rect.width, 220);
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
  menuEl.style.left = `${left}px`;
  menuEl.style.width = `${menuW}px`;
  menuEl.style.maxHeight = '260px';

  const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 8);
  const spaceAbove = Math.max(0, rect.top - 8);
  const naturalH = Math.min(menuEl.scrollHeight || 220, 260);

  if (spaceBelow < naturalH && spaceAbove > spaceBelow) {
    const maxH = Math.max(80, Math.min(260, spaceAbove));
    menuEl.style.maxHeight = `${maxH}px`;
    const actualH = Math.min(menuEl.scrollHeight || naturalH, maxH);
    menuEl.style.top = `${Math.max(8, rect.top - actualH - 4)}px`;
    menuEl.dataset.placement = 'top';
  } else {
    const maxH = Math.max(80, Math.min(260, spaceBelow));
    menuEl.style.maxHeight = `${maxH}px`;
    menuEl.style.top = `${rect.bottom + 4}px`;
    menuEl.dataset.placement = 'bottom';
  }
}

function levenshteinBounded(a, b, maxDist) {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const n = a.length;
  const m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[m];
}

function isSubsequence(needle, haystack) {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (needle[i] === haystack[j]) i++;
  }
  return i === needle.length;
}

function scoreItemQuery(item, q, qCompact) {
  if (!q) return 1;
  const labelNorm = normText(item.label);
  const subNorm = item.sublabel ? normText(item.sublabel) : '';
  const extraNorm = item.searchText ? normText(item.searchText) : '';
  const fullNorm = [labelNorm, subNorm, extraNorm].filter(Boolean).join(' ');
  const fullCompact = normCompact(fullNorm);

  if (labelNorm === q || (qCompact && normCompact(item.raw?.sku || item.raw?.codigo_barras || '') === qCompact)) return 1000;
  if (labelNorm.startsWith(q)) return 900;
  if (fullNorm.includes(q)) return 750;
  if (qCompact && fullCompact.includes(qCompact)) return 700;

  const words = fullNorm.split(/\s+/).filter(Boolean);
  const tokens = q.split(/\s+/).filter(Boolean);
  let tokenScore = 0;
  let allMatched = true;

  for (const tok of tokens) {
    const tokC = normCompact(tok);
    if (fullNorm.includes(tok) || (tokC && fullCompact.includes(tokC))) {
      tokenScore += labelNorm.includes(tok) ? 120 : 90;
      continue;
    }
    if (tok.length >= 4) {
      const maxD = tok.length >= 7 ? 2 : 1;
      let bestD = maxD + 1;
      for (const w of words) {
        if (w.length < 3) continue;
        const d = levenshteinBounded(tok, w, maxD);
        if (d < bestD) bestD = d;
        if (bestD === 1) break;
      }
      if (bestD <= maxD) {
        tokenScore += 60 - bestD * 15;
        continue;
      }
    }
    allMatched = false;
    break;
  }

  if (allMatched && tokens.length > 0) return 300 + tokenScore;
  if (qCompact.length >= 3 && isSubsequence(qCompact, fullCompact)) return 150;
  return 0;
}

function matchItemQuery(item, q, qCompact) {
  return scoreItemQuery(item, q, qCompact) > 0;
}

/**
 * Campo de fila editable: muestra un badge con el valor actual y, al hacer
 * clic, lo reemplaza por un combobox propio (menú estilizado, no el nativo
 * del navegador). Al elegir (o cancelar con Escape/blur) restaura el badge.
 * opts: { items, value, badgeClassFor(value), onSelect(value), placeholder? }
 */
export function mountRowFieldSelect(container, opts = {}) {
  if (!container) return null;
  const items = (opts.items || []).map(i => ({ value: String(i.value), label: i.label }));
  let current = opts.value !== undefined && opts.value !== null ? String(opts.value) : '';
  let editing = false;

  const labelOf = (val) => items.find(i => i.value === val)?.label || val;
  const paintBadge = () => {
    editing = false;
    const cls = opts.badgeClassFor ? opts.badgeClassFor(current) : 'badge-muted';
    container.innerHTML = `
      <button type="button" class="row-field-btn" title="Cambiar" aria-label="Cambiar valor">
        <span class="badge ${esc(cls)}">${esc(labelOf(current))}</span><span class="row-field-chev" aria-hidden="true">▾</span>
      </button>`;
    container.querySelector('.row-field-btn')?.addEventListener('click', startEdit);
  };

  const startEdit = () => {
    if (editing) return;
    editing = true;
    container.innerHTML = '<div class="row-field-editor"></div>';
    const host = container.querySelector('.row-field-editor');
    let decided = false;
    const combo = mountCombobox(host, {
      items,
      value: current,
      placeholder: opts.placeholder || 'Buscar...',
      onSelect: (item) => {
        decided = true;
        const next = item ? String(item.value) : current;
        if (next && next !== current) {
          current = next;
          paintBadge();
          opts.onSelect?.(next);
        } else {
          paintBadge();
        }
      },
      onClose: () => {
        if (!decided) paintBadge();
      },
    });
    host.querySelector('.combo-input')?.focus();
    return combo;
  };

  paintBadge();
  return {
    getValue: () => current,
    setValue: (val) => { current = String(val ?? ''); paintBadge(); },
  };
}

export function cleanupOrphanComboMenus(ownerId = '') {
  document.querySelectorAll('body > .combo-menu').forEach(m => {
    if (ownerId && m.dataset.owner === ownerId) {
      m.remove();
      return;
    }
    if (!m.__comboInput || !document.body.contains(m.__comboInput)) {
      m.remove();
    }
  });
}

export function mountCombobox(container, opts) {
  if (!container) return null;
  const items = opts.items || [];
  let selectedValue = opts.value !== undefined && opts.value !== null ? String(opts.value) : '';
  const currentItem = () => items.find(i => String(i.value) === selectedValue) || null;

  container.classList.add('combo-wrap');
  const resolveDetailUrl = typeof opts.getDetailUrl === 'function'
    ? opts.getDetailUrl
    : (opts.detailRoute ? (it) => (it?.value ? String(opts.detailRoute).replace(':id', encodeURIComponent(it.value)) : null) : null);
  const initialItem = currentItem();
  const initialLabel = initialItem?.label ?? (opts.allowFreeText && selectedValue ? selectedValue : '');
  const initialDetailUrl = (resolveDetailUrl && initialItem) ? resolveDetailUrl(initialItem) : null;
  const menuId = `combo-menu-${++comboSeq}`;
  container.innerHTML = `
    ${opts.name ? `<input type="hidden" name="${esc(opts.name)}" value="${esc(selectedValue)}" ${opts.required ? 'required' : ''} />` : ''}
    <input type="text" class="combo-input" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="${menuId}" aria-autocomplete="list" autocomplete="off" data-bwignore="true" data-lpignore="true" data-1p-ignore="true" data-form-type="other" placeholder="${esc(opts.placeholder || 'Buscar...')}" value="${esc(initialLabel)}" />
    <button type="button" class="combo-clear hidden" aria-label="Limpiar selección" title="Limpiar selección">&times;</button>
    <span class="combo-chev" aria-hidden="true">▾</span>
    ${resolveDetailUrl ? `<a href="${esc(initialDetailUrl || '#')}" data-link class="combo-detail-btn${initialDetailUrl ? '' : ' hidden'}" title="Ir al detalle" tabindex="-1">&#8599;</a>` : ''}
  `;

  const hiddenEl = opts.name ? container.querySelector('input[type="hidden"]') : null;
  const inputEl = container.querySelector('.combo-input');
  const detailBtn = resolveDetailUrl ? container.querySelector('.combo-detail-btn') : null;
  const clearBtn = container.querySelector('.combo-clear');
  const chevEl = container.querySelector('.combo-chev');

  const syncAffordances = () => {
    const tieneDetalle = Boolean(detailBtn && !detailBtn.classList.contains('hidden'));
    const tieneValor = Boolean(selectedValue);
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !tieneValor);
      clearBtn.style.right = tieneDetalle ? '34px' : '28px';
    }
    if (chevEl) chevEl.style.display = tieneDetalle ? 'none' : '';
    inputEl.style.paddingRight = `${(tieneDetalle ? 32 : 28) + (tieneValor ? 22 : 0)}px`;
  };
  syncAffordances();

  const syncDetailBtn = (item) => {
    if (!detailBtn || !resolveDetailUrl) return;
    const url = item ? resolveDetailUrl(item) : null;
    if (url) {
      detailBtn.href = url;
      detailBtn.classList.remove('hidden');
    } else {
      detailBtn.href = '#';
      detailBtn.classList.add('hidden');
    }
    syncAffordances();
  };
  detailBtn?.addEventListener('mousedown', (e) => e.stopPropagation());

  const ownerId = container.id || '';
  cleanupOrphanComboMenus(ownerId);

  const menuEl = document.createElement('div');
  menuEl.className = 'combo-menu hidden';
  menuEl.id = menuId;
  menuEl.setAttribute('role', 'listbox');
  if (ownerId) menuEl.dataset.owner = ownerId;
  menuEl.__comboInput = inputEl;
  document.body.appendChild(menuEl);

  let activeIdx = -1;
  let visibleEntries = [];
  let isOpen = false;
  let creating = false;

  const positionMenu = () => positionFloatingMenu(inputEl, menuEl);

  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    menuEl.classList.add('hidden');
    activeIdx = -1;
    inputEl.setAttribute('aria-expanded', 'false');
    inputEl.removeAttribute('aria-activedescendant');
    container.classList.remove('is-open');
    opts.onClose?.();
  };

  const selectItem = (item) => {
    selectedValue = item ? String(item.value) : '';
    if (hiddenEl) hiddenEl.value = selectedValue;
    inputEl.value = item ? item.label : '';
    syncDetailBtn(item || null);
    syncAffordances();
    close();
    opts.onSelect?.(item || null);
  };

  const buildEntries = (query) => {
    const q = normText(query);
    const qCompact = normCompact(query);
    const filtered = q
      ? items
          .map(i => ({ item: i, score: scoreItemQuery(i, q, qCompact) }))
          .filter(x => x.score > 0)
          .sort((a, b) => b.score - a.score)
          .map(x => x.item)
      : items.slice(0, 50);

    const list = filtered.slice(0, 40).map(item => ({ type: 'item', item }));
    const rawQ = (query || '').trim();
    const exact = rawQ && items.some(i => normText(i.label) === normText(rawQ));
    if (opts.onCreate && rawQ && !exact) {
      list.push({ type: 'create', query: rawQ });
    }
    return list;
  };

  const renderMenu = (showAll = false) => {
    visibleEntries = buildEntries(showAll ? '' : inputEl.value);
    if (!visibleEntries.length) {
      menuEl.innerHTML = `<div class="combo-empty">Sin resultados</div>`;
      return;
    }
    if (activeIdx >= visibleEntries.length) activeIdx = visibleEntries.length - 1;

    menuEl.innerHTML = visibleEntries.map((entry, idx) => {
      const cls = idx === activeIdx ? ' active' : '';
      if (entry.type === 'create') {
        return `<button type="button" class="combo-option combo-create${cls}" data-idx="${idx}">+ Crear "${esc(entry.query)}"</button>`;
      }
      return `
        <button type="button" class="combo-option${cls}" data-idx="${idx}" id="${menuId}-opt-${idx}" role="option" aria-selected="${idx === activeIdx}">
          <span>${esc(entry.item.label)}</span>
          ${entry.item.sublabel ? `<small class="muted">${esc(entry.item.sublabel)}</small>` : ''}
        </button>
      `;
    }).join('');

    menuEl.querySelectorAll('.combo-option').forEach(btn => {
      btn.addEventListener('mousedown', async (e) => {
        e.preventDefault();
        await handlePick(Number(btn.dataset.idx));
      });
    });
    menuEl.querySelector('.combo-option.active')?.scrollIntoView({ block: 'nearest' });
  };

  const syncActiveOption = () => {
    const optsEls = menuEl.querySelectorAll('.combo-option[data-idx]');
    optsEls.forEach((btn, idx) => {
      btn.classList.toggle('active', idx === activeIdx);
      btn.setAttribute('aria-selected', String(idx === activeIdx));
    });
    if (optsEls[activeIdx]) inputEl.setAttribute('aria-activedescendant', optsEls[activeIdx].id);
    else inputEl.removeAttribute('aria-activedescendant');
    optsEls[activeIdx]?.scrollIntoView({ block: 'nearest' });
  };

  const handlePick = async (idx) => {
    const entry = visibleEntries[idx];
    if (!entry) return;
    if (entry.type === 'item') {
      selectItem(entry.item);
      return;
    }
    if (entry.type === 'create' && opts.onCreate && !creating) {
      creating = true;
      inputEl.disabled = true;
      try {
        const created = await opts.onCreate(entry.query);
        if (created) {
          items.push(created);
          selectItem(created);
        }
      } finally {
        creating = false;
        inputEl.disabled = false;
      }
    }
  };

  const open = (showAll = false) => {
    if (!document.body.contains(inputEl)) {
      menuEl.remove();
      return;
    }
    isOpen = true;
    activeIdx = 0;
    renderMenu(showAll);
    menuEl.classList.remove('hidden');
    inputEl.setAttribute('aria-expanded', 'true');
    container.classList.add('is-open');
    syncActiveOption();
    positionMenu();
  };

  clearBtn?.addEventListener('click', () => {
    selectedValue = '';
    if (hiddenEl) hiddenEl.value = '';
    inputEl.value = '';
    syncDetailBtn(null);
    syncAffordances();
    opts.onSelect?.(null);
    inputEl.focus();
  });

  inputEl.addEventListener('focus', () => {
    const cur = currentItem();
    open(!inputEl.value || (cur && inputEl.value.trim() === cur.label));
  });

  inputEl.addEventListener('click', () => {
    const cur = currentItem();
    if (!isOpen) open(!inputEl.value || (cur && inputEl.value.trim() === cur.label));
  });

  inputEl.addEventListener('input', () => {
    const raw = inputEl.value.trim();
    if (!raw && selectedValue) {
      selectedValue = '';
      if (hiddenEl) hiddenEl.value = '';
      syncDetailBtn(null);
      opts.onSelect?.(null);
    } else if (opts.allowFreeText && raw) {
      const exactMatch = items.find(i => normText(i.label) === normText(raw));
      if (exactMatch) {
        selectedValue = String(exactMatch.value);
        if (hiddenEl) hiddenEl.value = selectedValue;
        syncDetailBtn(exactMatch);
        opts.onSelect?.(exactMatch);
      } else {
        selectedValue = raw;
        if (hiddenEl) hiddenEl.value = raw;
        syncDetailBtn(null);
        opts.onSelect?.({ value: raw, label: raw });
      }
    }
    if (!isOpen) open();
    else {
      activeIdx = 0;
      positionMenu();
      renderMenu();
    }
  });

  inputEl.addEventListener('keydown', async (e) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      open();
      return;
    }
    if (!isOpen) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (visibleEntries.length) {
        activeIdx = (activeIdx + 1) % visibleEntries.length;
        syncActiveOption();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (visibleEntries.length) {
        activeIdx = (activeIdx - 1 + visibleEntries.length) % visibleEntries.length;
        syncActiveOption();
      }
    } else if (e.key === 'Enter') {
      if (visibleEntries.length && activeIdx >= 0) {
        e.preventDefault();
        e.stopPropagation();
        await handlePick(activeIdx);
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
  });

  inputEl.addEventListener('blur', () => {
    setTimeout(() => {
      close();
      const cur = currentItem();
      if (cur && inputEl.value.trim() !== cur.label) {
        inputEl.value = cur.label;
      } else if (!cur && !opts.allowFreeText && inputEl.value.trim()) {
        inputEl.value = '';
      }
    }, 120);
  });

  const onReposition = () => {
    if (!document.body.contains(inputEl)) {
      menuEl.remove();
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
      return;
    }
    if (isOpen) positionMenu();
  };
  window.addEventListener('scroll', onReposition, true);
  window.addEventListener('resize', onReposition);

  let destruido = false;
  const destroy = () => {
    if (destruido) return;
    destruido = true;
    vigilante.disconnect();
    menuEl.remove();
    window.removeEventListener('scroll', onReposition, true);
    window.removeEventListener('resize', onReposition);
  };
  const vigilante = new MutationObserver(() => {
    if (!document.body.contains(container)) destroy();
  });
  vigilante.observe(document.body, { childList: true, subtree: true });

  return {
    selectItem,
    close,
    destroy,
    getValue: () => selectedValue,
    getItem: () => currentItem(),
    setItems: (nextItems) => {
      items.splice(0, items.length, ...(nextItems || []));
    },
  };
}

/**
 * Selector múltiple 1-N con chips/tags buscables (Vagnora ERP).
 * @param {HTMLElement} container
 * @param {Object} opts
 * @param {Array<{value:string|number, label:string, sublabel?:string, raw?:any}>} opts.items
 * @param {Array<string|number>} [opts.values]
 * @param {string} [opts.placeholder]
 * @param {(values: string[], selectedItems: any[]) => void} [opts.onChange]
 */
export function mountMultiSelect(container, opts = {}) {
  if (!container) return null;
  const items = opts.items || [];
  let selectedSet = new Set((opts.values || []).map(v => String(v)));

  container.classList.add('ve-multiselect');
  container.innerHTML = `
    <div class="ve-ms-control">
      <div class="ve-ms-chips"></div>
      <input type="text" class="ve-ms-input" autocomplete="off" placeholder="${esc(opts.placeholder || 'Seleccionar...')}" />
    </div>
  `;

  const controlEl = container.querySelector('.ve-ms-control');
  const chipsEl = container.querySelector('.ve-ms-chips');
  const inputEl = container.querySelector('.ve-ms-input');

  const ownerId = container.id || '';
  cleanupOrphanComboMenus(ownerId);

  const menuEl = document.createElement('div');
  menuEl.className = 'combo-menu hidden';
  if (ownerId) menuEl.dataset.owner = ownerId;
  menuEl.__comboInput = inputEl;
  document.body.appendChild(menuEl);

  let isOpen = false;
  let activeIdx = 0;
  let visibleItems = [];

  const getSelectedObjects = () => items.filter(i => selectedSet.has(String(i.value)));

  const renderChips = () => {
    const sel = getSelectedObjects();
    chipsEl.innerHTML = sel.map(it => `
      <span class="ve-ms-chip" data-val="${esc(it.value)}">
        <span>${esc(it.label)}</span>
        <button type="button" class="ve-ms-chip-rm" data-rm="${esc(it.value)}" aria-label="Quitar">×</button>
      </span>
    `).join('');
    inputEl.placeholder = sel.length ? '' : (opts.placeholder || 'Seleccionar...');
    chipsEl.querySelectorAll('[data-rm]').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectedSet.delete(String(btn.dataset.rm));
        emitChange();
        renderChips();
        if (isOpen) renderMenu();
      });
    });
  };

  const emitChange = () => {
    const vals = Array.from(selectedSet);
    opts.onChange?.(vals, getSelectedObjects());
  };

  const positionMenu = () => positionFloatingMenu(controlEl, menuEl);

  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    menuEl.classList.add('hidden');
  };

  const renderMenu = () => {
    const q = normText(inputEl.value);
    const qCompact = normCompact(inputEl.value);
    visibleItems = items.filter(i => {
      if (selectedSet.has(String(i.value))) return false;
      return matchItemQuery(i, q, qCompact);
    });

    if (!visibleItems.length) {
      menuEl.innerHTML = `
        ${opts.allowSelectAll !== false && selectedSet.size > 0 ? `<button type="button" class="combo-option combo-create" data-clear-all="1">× Quitar todo (${selectedSet.size})</button>` : ''}
        <div class="combo-empty">${items.length && selectedSet.size === items.length ? 'Todos seleccionados' : 'Sin resultados'}</div>
      `;
      menuEl.querySelector('[data-clear-all]')?.addEventListener('mousedown', (e) => {
        e.preventDefault();
        selectedSet.clear();
        emitChange();
        renderChips();
        positionMenu();
        renderMenu();
      });
      return;
    }
    if (activeIdx >= visibleItems.length) activeIdx = 0;

    const actionsHtml = opts.allowSelectAll !== false ? `
      ${visibleItems.length > 1 ? `<button type="button" class="combo-option combo-create" data-select-all="1">✓ Seleccionar todo (${visibleItems.length})</button>` : ''}
      ${selectedSet.size > 0 ? `<button type="button" class="combo-option sx-6e2b50" data-clear-all="1">× Quitar todo (${selectedSet.size})</button>` : ''}
    ` : '';

    menuEl.innerHTML = actionsHtml + visibleItems.map((it, idx) => `
      <button type="button" class="combo-option${idx === activeIdx ? ' active' : ''}" data-idx="${idx}">
        <span>${esc(it.label)}</span>
        ${it.sublabel ? `<small class="muted">${esc(it.sublabel)}</small>` : ''}
      </button>
    `).join('');

    menuEl.querySelector('[data-select-all]')?.addEventListener('mousedown', (e) => {
      e.preventDefault();
      for (const it of visibleItems) selectedSet.add(String(it.value));
      inputEl.value = '';
      emitChange();
      renderChips();
      positionMenu();
      renderMenu();
    });
    menuEl.querySelector('[data-clear-all]')?.addEventListener('mousedown', (e) => {
      e.preventDefault();
      selectedSet.clear();
      emitChange();
      renderChips();
      positionMenu();
      renderMenu();
    });

    menuEl.querySelectorAll('.combo-option[data-idx]').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const picked = visibleItems[Number(btn.dataset.idx)];
        if (picked) {
          selectedSet.add(String(picked.value));
          inputEl.value = '';
          emitChange();
          renderChips();
          positionMenu();
          renderMenu();
        }
      });
    });
    menuEl.querySelector('.combo-option.active')?.scrollIntoView({ block: 'nearest' });
  };

  const syncActiveOption = () => {
    const optsEls = menuEl.querySelectorAll('.combo-option[data-idx]');
    optsEls.forEach((btn, idx) => btn.classList.toggle('active', idx === activeIdx));
    optsEls[activeIdx]?.scrollIntoView({ block: 'nearest' });
  };

  const open = () => {
    if (!document.body.contains(inputEl)) {
      menuEl.remove();
      return;
    }
    isOpen = true;
    activeIdx = 0;
    renderMenu();
    menuEl.classList.remove('hidden');
    positionMenu();
  };

  controlEl.addEventListener('click', () => {
    inputEl.focus();
    open();
  });
  inputEl.addEventListener('focus', () => open());
  inputEl.addEventListener('input', () => {
    if (!isOpen) open();
    else {
      activeIdx = 0;
      renderMenu();
      positionMenu();
    }
  });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && !inputEl.value && selectedSet.size > 0) {
      const last = Array.from(selectedSet).pop();
      selectedSet.delete(last);
      emitChange();
      renderChips();
      if (isOpen) renderMenu();
      return;
    }
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      open();
      return;
    }
    if (!isOpen) return;
    if (e.key === 'ArrowDown' && visibleItems.length) {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % visibleItems.length;
      syncActiveOption();
    } else if (e.key === 'ArrowUp' && visibleItems.length) {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + visibleItems.length) % visibleItems.length;
      syncActiveOption();
    } else if (e.key === 'Enter' && visibleItems.length && activeIdx >= 0) {
      e.preventDefault();
      e.stopPropagation();
      const picked = visibleItems[activeIdx];
      if (picked) {
        selectedSet.add(String(picked.value));
        inputEl.value = '';
        emitChange();
        renderChips();
        positionMenu();
        renderMenu();
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
  });
  inputEl.addEventListener('blur', () => {
    setTimeout(() => {
      close();
      inputEl.value = '';
    }, 120);
  });

  const onReposition = () => {
    if (!document.body.contains(inputEl)) {
      menuEl.remove();
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
      return;
    }
    if (isOpen) positionMenu();
  };
  window.addEventListener('scroll', onReposition, true);
  window.addEventListener('resize', onReposition);

  renderChips();

  return {
    getValues: () => Array.from(selectedSet),
    setValues: (vals) => {
      selectedSet = new Set((vals || []).map(v => String(v)));
      renderChips();
    },
    destroy: () => {
      menuEl.remove();
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
    },
  };
}

/**
 * Convierte un <select> nativo en un input buscador sin creación dinámica.
 * Mantiene el <select> oculto en el DOM para preservar FormData, required y listeners existentes.
 */
export function enhanceSelect(selectEl) {
  if (!selectEl || selectEl.tagName !== 'SELECT') return null;
  if (selectEl.multiple || selectEl.dataset.comboEnhanced === '1' || selectEl.dataset.noSearch === '1') return null;
  if (!selectEl.parentNode) return null;

  const wasFocused = document.activeElement === selectEl;
  if (wasFocused) selectEl.blur();
  selectEl.dataset.comboEnhanced = '1';
  selectEl.classList.add('select-sr-hidden');
  selectEl.tabIndex = -1;
  selectEl.inert = true;
  selectEl.setAttribute('aria-hidden', 'true');
  const wrap = document.createElement('div');
  wrap.className = 'combo-wrap combo-from-select';
  if (selectEl.classList.contains('w-auto')) wrap.classList.add('w-auto');
  if (selectEl.classList.contains('input-sm')) wrap.classList.add('input-sm');
  if (selectEl.style.width) wrap.style.width = selectEl.style.width;
  if (selectEl.style.minWidth) wrap.style.minWidth = selectEl.style.minWidth;
  selectEl.insertAdjacentElement('afterend', wrap);
  if (wasFocused) queueMicrotask(() => wrap.querySelector('input')?.focus());

  let items = [];
  let syncingFromSelect = false;
  let combo = null;

  const readOptions = () => Array.from(selectEl.options)
    .filter(opt => !opt.disabled)
    .map(opt => ({ value: opt.value, label: opt.textContent.trim() }));

  const getEmptyPlaceholder = () => {
    const emptyOpt = Array.from(selectEl.options).find(o => o.value === '');
    return emptyOpt ? emptyOpt.textContent.trim() : 'Buscar...';
  };

  const syncInputDisplay = () => {
    const inputEl = wrap.querySelector('.combo-input');
    if (!inputEl) return;
    const curVal = String(selectEl.value ?? '');
    const match = items.find(i => String(i.value) === curVal);
    inputEl.placeholder = getEmptyPlaceholder();
    inputEl.disabled = Boolean(selectEl.disabled);
    if (match && match.value !== '') {
      inputEl.value = match.label;
    } else if (curVal) {
      // Valor sin ítem visible (opción deshabilitada o aún no cargada):
      // mostrar el texto del select en vez de dejar el buscador vacío.
      inputEl.value = selectEl.selectedOptions?.[0]?.textContent?.trim() || curVal;
    } else {
      inputEl.value = '';
    }
  };

  const selName = String(selectEl.name || '').toLowerCase();
  const isContactoSel = ['contacto_id', 'cliente_id', 'proveedor_id', 'taller_id'].includes(selName);
  const isProyectoSel = selName === 'proyecto_id';
  const quickOnCreate = (isContactoSel || isProyectoSel) ? async (query) => {
    const mod = await import('./quickCreateModals.js');
    const created = isProyectoSel
      ? await mod.openQuickCreateProyectoModal({ initialName: query })
      : await mod.openQuickCreateContactoModal({
          initialName: query,
          soloClientes: selName === 'cliente_id' || window.location.pathname.startsWith('/crm'),
          defaultEsCliente: selName === 'cliente_id' || selName === 'contacto_id',
          defaultEsProveedor: selName === 'proveedor_id',
          defaultEsTaller: selName === 'taller_id',
        });
    if (!created?.id) return null;
    const opt = document.createElement('option');
    opt.value = String(created.id);
    opt.textContent = created.nombre;
    selectEl.appendChild(opt);
    selectEl.value = String(created.id);
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    return { value: String(created.id), label: created.nombre };
  } : null;

  let refreshingCombo = false;
  const mountOrRefresh = () => {
    items = readOptions();
    if (combo?.destroy) {
      refreshingCombo = true;
      combo.destroy();
      refreshingCombo = false;
    }
    combo = mountCombobox(wrap, {
      items,
      value: selectEl.value,
      placeholder: getEmptyPlaceholder(),
      onCreate: quickOnCreate,
      createLabel: (q) => `+ Crear "${q}"`,
      onSelect: (item) => {
        if (syncingFromSelect) return;
        if (!item && !Array.from(selectEl.options).some(o => o.value === '')) return;
        const nextVal = item ? String(item.value) : '';
        if (selectEl.value !== nextVal) {
          selectEl.value = nextVal;
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncInputDisplay();
      },
    });
    const rawDestroy = combo.destroy;
    combo.destroy = () => {
      if (!refreshingCombo) {
        optObserver.disconnect();
        selectEl.removeEventListener('change', onSelectChange);
      }
      rawDestroy?.();
    };
    syncInputDisplay();
  };

  mountOrRefresh();

  const onSelectChange = () => {
    syncingFromSelect = true;
    syncInputDisplay();
    syncingFromSelect = false;
  };
  selectEl.addEventListener('change', onSelectChange);

  const optObserver = new MutationObserver(() => {
    mountOrRefresh();
  });
  optObserver.observe(selectEl, { childList: true, attributes: true, attributeFilter: ['disabled'] });

  return combo;
}

export function enhanceAllSelects(rootEl = document.body) {
  if (!rootEl) return;
  rootEl.querySelectorAll('select:not([data-combo-enhanced="1"]):not([data-no-search="1"]):not([multiple])').forEach(enhanceSelect);
}

export function observeSelects(rootEl = document.body) {
  if (!rootEl) return;
  enhanceAllSelects(rootEl);
  if (rootEl.__selectObserverAttached) return;
  rootEl.__selectObserverAttached = true;

  let pending = false;
  const observer = new MutationObserver((mutations) => {
    let hasRelevant = false;
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.classList?.contains('combo-wrap') || node.classList?.contains('combo-menu')) continue;
        if (node.tagName === 'SELECT' || node.querySelector?.('select:not([data-combo-enhanced="1"]):not([data-no-search="1"]):not([multiple])')) {
          hasRelevant = true;
          break;
        }
      }
      if (hasRelevant) break;
    }
    if (!hasRelevant || pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      enhanceAllSelects(rootEl);
    });
  });
  observer.observe(rootEl, { childList: true, subtree: true });
}

/**
 * Picker de entidad estándar (wrapper fino sobre mountCombobox): unifica
 * el selector buscable de contactos, productos y cuentas para reemplazar
 * de a poco los <select> largos de los formularios.
 * opts: { tipo: 'contacto'|'producto'|'cuenta', items: [{value,label,...}],
 *         value, name, placeholder, required, onSelect(item) }
 */
export function createEntityPicker(container, opts = {}) {
  if (!container) return null;
  const tipo = String(opts.tipo || 'contacto');
  const placeholders = {
    contacto: 'Buscar contacto…',
    producto: 'Buscar producto…',
    cuenta: 'Buscar cuenta…',
  };
  const rutasDetalle = {
    contacto: (it) => (it?.value ? `/contactos/${it.value}` : null),
    producto: (it) => (it?.plantilla_id ? `/plantillas/${it.plantilla_id}` : (it?.value ? `/plantillas/${it.value}` : null)),
    cuenta: () => null,
  };
  return mountCombobox(container, {
    items: opts.items || [],
    value: opts.value,
    name: opts.name,
    placeholder: opts.placeholder || placeholders[tipo] || 'Buscar…',
    required: opts.required,
    allowFreeText: Boolean(opts.allowFreeText),
    getDetailUrl: rutasDetalle[tipo] || (() => null),
    onSelect: opts.onSelect || null,
  });
}
