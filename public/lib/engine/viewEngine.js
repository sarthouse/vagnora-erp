import { esc } from '../format.js';
import { api } from '../api.js';
import { mountAvatarUploader } from '../avatarUploader.js';
import { mountCombobox, mountMultiSelect } from '../autocomplete.js';
import { mountDetailView } from './detailEngine.js';
import { mountPageView, renderFilterBar, renderKpiStrip, renderViewSwitcher } from './layoutEngine.js';
import { renderDataTable } from './tableEngine.js';
import { renderHierarchyTree } from './viewsEngine.js';

// Borrador automatico (autosaveDraft): persiste el state del formulario en
// localStorage por (base, empresa, ruta, entidad) y lo ofrece al remontar.
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function draftStorageGet(key) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function draftStorageSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage no disponible o cuota */ }
}
function draftStorageClear(key) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}
function buildDraftKey(schema) {
  const dbName = (typeof window !== 'undefined' && window.__currentDbName) || 'db';
  const empresaId = (typeof window !== 'undefined' && (window.__currentUser?.empresa_id || window.__currentEmpresaId)) || 'x';
  const ruta = (typeof window !== 'undefined' && window.location.pathname) || 'vista';
  const entidad = schema?.draftKey || schema?.record?.id || schema?.recordId || 'nuevo';
  return `ve_draft:${dbName}:${empresaId}:${ruta}:${entidad}`;
}
function tiempoRelativoEs(ts) {
  const dif = Date.now() - Number(ts || 0);
  if (dif < 60e3) return 'recién';
  if (dif < 3600e3) return `hace ${Math.round(dif / 60e3)} min`;
  if (dif < 86400e3) return `hace ${Math.round(dif / 3600e3)} h`;
  return `hace ${Math.round(dif / 86400e3)} d`;
}

/**
 * @typedef {Object} ViewFieldSchema
 * @property {string} name
 * @property {string} label
 * @property {'text'|'number'|'select'|'checkbox'|'textarea'|'date'|'custom'} [type]
 * @property {'many2one'|'tags'|'stock-indicator'} [widget]
 * @property {string} [relation]
 * @property {string} [detailRoute]
 * @property {Function} [getDetailUrl]
 * @property {Function} [getSubtext]
 * @property {Array<{value:string|number, label:string, sublabel?:string, raw?:any}>|Function} [options]
 * @property {string} [placeholder]
 * @property {boolean} [required]
 * @property {boolean} [full]
 * @property {boolean} [readonly]
 * @property {number|string} [step]
 * @property {number|string} [min]
 * @property {number|string} [max]
 * @property {number} [rows]
 * @property {Function} [onCreate]
 * @property {Function} [onChange]
 * @property {Function} [render]
 */

/**
 * @typedef {Object} ViewSchema
 * @property {string} [entity]
 * @property {string} [endpoint]
 * @property {string} title
 * @property {string} [subtitle]
 * @property {{ label: string, href: string }} [breadcrumb]
 * @property {{ text: string, className?: string }} [badge]
 * @property {boolean} [readonly]
 * @property {{ actions?: Array, steps?: Array, currentStep?: string }} [statusbar]
 * @property {Array} [actions]
 * @property {Array} [steps]
 * @property {string} [currentStep]
 * @property {Array} [smartButtons]
 * @property {Array} [kpis]
 * @property {Object} [record]
 * @property {Object} [state]
 * @property {{ groups?: Array<{ title?: string, columns?: number, fields: ViewFieldSchema[] }>, tabs?: Array }} [sheet]
 * @property {{ entidadTipo?: string, entidadId?: string|number, titulo?: string, record?: Object, render?: Function }} [meta]
 * @property {string} [defaultTab]
 * @property {Function} [onAfterMount]
 * @property {{ rows?: Array, columns?: Array, filters?: Array, emptyText?: string }} [list]
 */

function resolveFieldDetailUrl(field, val) {
  if (!val) return null;
  if (typeof field.getDetailUrl === 'function') return field.getDetailUrl({ value: val });
  if (field.detailRoute) return String(field.detailRoute).replace(':id', encodeURIComponent(String(val)));
  if (field.relation) return `/${field.relation}/${encodeURIComponent(String(val))}`;
  return null;
}

function renderReadonlyFieldHtml(field, state) {
  const val = state[field.name];
  const opts = typeof field.options === 'function' ? field.options(state) : (field.options || []);

  if (field.widget === 'many2one') {
    const found = opts.find(o => String(o.value) === String(val ?? ''));
    const label = found ? found.label : (val || '—');
    const url = found ? resolveFieldDetailUrl(field, found.value) : null;
    const subtext = typeof field.getSubtext === 'function' ? field.getSubtext(found?.raw || found, state) : (found?.sublabel || '');
    return `
      <div>
        ${url ? `<a href="${esc(url)}" data-link class="ve-m2o-link">${esc(label)}</a>` : `<span>${esc(label)}</span>`}
        ${subtext ? `<span class="ve-m2o-subtext">${esc(subtext)}</span>` : ''}
      </div>
    `;
  }

  if (field.widget === 'tags' || field.type === 'multiselect') {
    const arr = Array.isArray(val) ? val : [];
    if (!arr.length) return '<span class="muted">—</span>';
    return arr.map(v => {
      const found = opts.find(o => String(o.value) === String(v));
      return `<span class="ve-pill-tag">${esc(found ? found.label : String(v))}</span>`;
    }).join('');
  }

  if (field.type === 'checkbox') {
    return val ? '<span class="badge badge-ok">Sí</span>' : '<span class="muted">No</span>';
  }

  if (field.type === 'select') {
    const found = opts.find(o => String(o.value) === String(val ?? ''));
    return `<span>${esc(found ? found.label : (val ?? '—'))}</span>`;
  }

  const display = (val !== undefined && val !== null && val !== '') ? String(val) : '—';
  return `<span>${esc(display)}</span>`;
}

/**
 * Renderiza una vista declarativa estilo Hoja Documental Vagnora (o Listado si solo se define `schema.list`).
 * @param {HTMLElement} container
 * @param {ViewSchema} schema
 */
export function mountViewSchema(container, schema = {}) {
  if (!container) return null;

  if (schema.list && !schema.sheet) {
    const { list } = schema;
    mountPageView(container, {
      breadcrumb: schema.breadcrumb || null,
      title: schema.title || '',
      subtitle: schema.subtitle || '',
      actions: schema.actions || schema.statusbar?.actions || [],
      kpis: schema.kpis || [],
      contentHtml: `
        <div class="card">
          ${list.filters ? '<div id="ve-schema-filters"></div>' : ''}
          <div id="ve-schema-table"></div>
        </div>
      `,
    });
    if (list.filters) {
      renderFilterBar(container.querySelector('#ve-schema-filters'), list.filters);
    }
    renderDataTable(container.querySelector('#ve-schema-table'), list);
    return { state: schema.state || {} };
  }

  const state = schema.state || { ...(schema.record || {}) };

  const autosaveDraft = schema.autosaveDraft === true;
  const draftKey = autosaveDraft ? buildDraftKey(schema) : null;
  let draftRestaurado = null;
  if (draftKey) {
    const raw = draftStorageGet(draftKey);
    if (raw?.state && typeof raw.state === 'object') {
      const recordTs = Date.parse(schema.record?.updated_at || schema.record?.actualizado_en || '');
      const vigente = Number.isFinite(raw.ts) && (Date.now() - raw.ts) < DRAFT_TTL_MS;
      const masNuevoQueRegistro = !Number.isFinite(recordTs) || raw.ts >= recordTs;
      if (vigente && masNuevoQueRegistro) {
        draftRestaurado = raw;
        Object.assign(state, raw.state);
      } else {
        draftStorageClear(draftKey);
      }
    }
  }
  const initialSnapshot = JSON.stringify(state);
  let draftTimer = null;
  const scheduleDraftSave = () => {
    if (!draftKey) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        if (JSON.stringify(state) === initialSnapshot) draftStorageClear(draftKey);
        else draftStorageSet(draftKey, { ts: Date.now(), state: { ...state } });
      } catch { /* estado no serializable: sin borrador */ }
    }, 400);
  };
  const groups = schema.sheet?.groups || [];
  const readonlyGlobal = Boolean(schema.readonly);
  const fieldControllers = [];
  const avatarField = schema.avatarField || '';
  const hasTopHero = Boolean(avatarField || schema.hero);

  const groupsHtml = groups.map((g, gIdx) => `
    <div class="ve-doc-sheet" data-sheet-group="${gIdx}">
      ${gIdx === 0 && hasTopHero ? `
        <div class="ve-doc-sheet-top">
          <div class="ve-doc-sheet-top-main" id="ve-schema-hero-main"></div>
          ${avatarField ? '<div id="ve-schema-avatar"></div>' : ''}
        </div>
      ` : ''}
      ${g.title ? `<h2 class="ve-doc-sheet-title">${esc(g.title)}</h2>` : ''}
      <div class="ve-doc-fields-grid">
        ${(g.fields || []).map((f, fIdx) => {
          const isReadonly = readonlyGlobal || Boolean(f.readonly);
          const fid = `ve-sf-${gIdx}-${fIdx}`;
          const fullCls = f.full ? 've-doc-field-full' : '';
          let ctrlHtml = '';

          if (isReadonly && f.type !== 'custom') {
            ctrlHtml = renderReadonlyFieldHtml(f, state);
          } else if (f.type === 'custom') {
            ctrlHtml = `<div id="${fid}-custom"></div>`;
          } else if (f.widget === 'many2one') {
            ctrlHtml = `<div id="${fid}-combo"></div>`;
          } else if (f.widget === 'tags' || f.type === 'multiselect') {
            ctrlHtml = `<div id="${fid}-ms"></div>`;
          } else if (f.type === 'checkbox') {
            const chk = state[f.name] ? 'checked' : '';
            ctrlHtml = `<label class="switch-field"><input type="checkbox" id="${fid}" name="${esc(f.name)}" ${chk} /></label>`;
          } else if (f.type === 'textarea') {
            ctrlHtml = `<textarea id="${fid}" name="${esc(f.name)}" rows="${Number(f.rows || 3)}" placeholder="${esc(f.placeholder || '')}">${esc(state[f.name] ?? '')}</textarea>`;
          } else if (f.type === 'select') {
            const opts = typeof f.options === 'function' ? f.options(state) : (f.options || []);
            const cur = String(state[f.name] ?? '');
            ctrlHtml = `
              <select id="${fid}" name="${esc(f.name)}" ${f.required ? 'required' : ''}>
                ${opts.map(o => `<option value="${esc(o.value)}" ${String(o.value) === cur ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
              </select>
            `;
          } else {
            const t = f.type || 'text';
            const attrs = [
              `id="${fid}"`,
              `type="${esc(t)}"`,
              `name="${esc(f.name)}"`,
              `value="${esc(state[f.name] ?? '')}"`,
              f.placeholder ? `placeholder="${esc(f.placeholder)}"` : '',
              f.required ? 'required' : '',
              f.step !== undefined ? `step="${esc(f.step)}"` : '',
              f.min !== undefined ? `min="${esc(f.min)}"` : '',
              f.max !== undefined ? `max="${esc(f.max)}"` : '',
            ].filter(Boolean).join(' ');
            ctrlHtml = `<input ${attrs} />`;
          }

          return `
            <div class="ve-doc-field ${fullCls}">
              <label class="ve-doc-field-label" for="${fid}">${esc(f.label)}${f.required && !isReadonly ? ' *' : ''}${f.help ? `<span class="field-help-icon" data-help="${esc(f.help)}" tabindex="0" role="note" aria-label="Ayuda">?</span>` : ''}</label>
              <div class="ve-doc-field-ctrl">${ctrlHtml}</div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `).join('');

  const footerHtml = schema.totalsSlot || schema.sheet?.footerHtml || '';
  const baseMainHtml = groups.length > 0
    ? groupsHtml
    : (hasTopHero ? `
      <div class="ve-doc-sheet">
        <div class="ve-doc-sheet-top">
          <div class="ve-doc-sheet-top-main" id="ve-schema-hero-main"></div>
          ${avatarField ? '<div id="ve-schema-avatar"></div>' : ''}
        </div>
      </div>
    ` : '');
  const draftBannerHtml = draftRestaurado ? `<div class="card mb-md"><div class="card-body"><strong>Borrador recuperado.</strong> <span class="muted">Tenés cambios sin guardar de ${esc(tiempoRelativoEs(draftRestaurado.ts))}. Podés seguir editando o descartarlo y empezar limpio.</span> <button type="button" class="btn btn-sm btn-secondary" id="ve-draft-discard">Descartar borrador</button></div></div>` : '';
  const mainHtml = `${draftBannerHtml}${baseMainHtml}${footerHtml ? `<div id="ve-schema-footer-slot">${footerHtml}</div>` : (typeof schema.sheet?.renderFooter === 'function' ? '<div id="ve-schema-footer-slot"></div>' : '')}`;

  const rawActions = schema.statusbar?.actions || schema.actions || [];
  const resolvedActions = rawActions.filter(a => (
    typeof a?.visible === 'function' ? Boolean(a.visible(state, schema.record)) : true
  ));

  const resolvedTabs = (schema.sheet?.tabs || []).map(t => ({
    ...t,
    onMount: t?.onMount || t?.render || (typeof t?.customRender === 'function' ? (el) => t.customRender(el, state) : undefined),
  }));

  let avatarCtrl = null;

  mountDetailView(container, {
    breadcrumb: schema.breadcrumb || null,
    title: schema.title || '',
    subtitle: schema.subtitle || '',
    badge: schema.badge || null,
    actions: resolvedActions,
    steps: schema.statusbar?.steps || schema.steps || [],
    currentStep: schema.statusbar?.currentStep ?? schema.currentStep ?? '',
    smartButtons: schema.smartButtons || [],
    kpis: schema.kpis || [],
    mainHtml,
    tabs: resolvedTabs,
    defaultTab: schema.defaultTab || null,
    meta: schema.meta || null,
    confirmOnLeave: Boolean(schema.confirmOnLeave),
    isDirtyExtra: typeof schema.isDirtyExtra === 'function' ? schema.isDirtyExtra : null,
    onAfterMount: (rootEl) => {
      if (draftKey) {
        rootEl.querySelector('#ve-draft-discard')?.addEventListener('click', () => {
          draftStorageClear(draftKey);
          window.location.reload();
        });
      }
      if (typeof schema.sheet?.renderFooter === 'function') {
        schema.sheet.renderFooter(rootEl.querySelector('#ve-schema-footer-slot'), state);
      }
      if (avatarField) {
        const avatarHost = rootEl.querySelector('#ve-schema-avatar');
        const fallback = typeof schema.avatarFallback === 'function'
          ? schema.avatarFallback(state)
          : (schema.avatarFallback || state.nombre || schema.title || '');
        avatarCtrl = mountAvatarUploader(avatarHost, {
          large: Boolean(schema.avatarLarge),
          currentUrl: state[avatarField] || '',
          fallbackText: fallback,
          readonly: readonlyGlobal,
          onUploaded: (url) => {
            state[avatarField] = url;
            scheduleDraftSave();
            schema.onAvatarChange?.(url, state);
          },
        });
      }

      if (typeof schema.hero?.render === 'function') {
        schema.hero.render(rootEl.querySelector('#ve-schema-hero-main'), state, {
          readonly: readonlyGlobal,
          avatarCtrl,
        });
      }

      groups.forEach((g, gIdx) => {
        (g.fields || []).forEach((f, fIdx) => {
          const isReadonly = readonlyGlobal || Boolean(f.readonly);
          const fid = `ve-sf-${gIdx}-${fIdx}`;

          if (f.type === 'custom' && typeof f.render === 'function') {
            f.render(rootEl.querySelector(`#${fid}-custom`), state, { readonly: isReadonly });
            return;
          }
          if (isReadonly) return;

          if (f.widget === 'many2one') {
            const opts = typeof f.options === 'function' ? f.options(state) : (f.options || []);
            const ctrl = mountCombobox(rootEl.querySelector(`#${fid}-combo`), {
              name: f.name,
              value: state[f.name] !== undefined && state[f.name] !== null ? String(state[f.name]) : '',
              items: opts.map(o => ({ value: String(o.value), label: o.label, sublabel: o.sublabel || '', raw: o.raw })),
              placeholder: f.placeholder || 'Buscar...',
              required: Boolean(f.required),
              allowFreeText: Boolean(f.allowFreeText),
              detailRoute: f.detailRoute || (f.relation ? `/${f.relation}/:id` : undefined),
              getDetailUrl: f.getDetailUrl,
              onCreate: f.onCreate,
              onSelect: (it) => {
                state[f.name] = it ? it.value : '';
                scheduleDraftSave();
                f.onChange?.(state[f.name], it, state);
              },
            });
            fieldControllers.push(ctrl);
            return;
          }

          if (f.widget === 'tags' || f.type === 'multiselect') {
            const opts = typeof f.options === 'function' ? f.options(state) : (f.options || []);
            const ctrl = mountMultiSelect(rootEl.querySelector(`#${fid}-ms`), {
              values: Array.isArray(state[f.name]) ? state[f.name] : [],
              items: opts.map(o => ({ value: String(o.value), label: o.label })),
              placeholder: f.placeholder || 'Seleccionar...',
              onChange: (vals) => {
                state[f.name] = vals;
                scheduleDraftSave();
                f.onChange?.(vals, state);
              },
            });
            fieldControllers.push(ctrl);
            return;
          }

          const el = rootEl.querySelector(`#${fid}`);
          if (!el) return;
          el.addEventListener('change', () => {
            if (f.type === 'checkbox') state[f.name] = el.checked;
            else if (f.type === 'number') state[f.name] = el.value === '' ? '' : Number(el.value);
            else state[f.name] = el.value;
            scheduleDraftSave();
            f.onChange?.(state[f.name], state);
          });
          if (f.type !== 'checkbox' && f.type !== 'select') {
            el.addEventListener('input', () => {
              state[f.name] = f.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
              scheduleDraftSave();
            });
          }
        });
      });

      schema.onAfterMount?.(rootEl, state);
    },
  });

  return {
    state,
    getValues: () => ({ ...state }),
    clearDraft: () => { if (draftKey) draftStorageClear(draftKey); },
  };
}

/** Lee el estado inicial de la vista desde la URL (solo claves declaradas). */
export function parseEntityUrlState(search, stateKeys = [], defaults = {}) {
  const params = new URLSearchParams(search || '');
  const out = { ...defaults };
  for (const key of stateKeys) {
    if (params.has(key)) out[key] = params.get(key);
  }
  return out;
}

/** Serializa el estado de la vista en la URL (solo claves declaradas no vacías). */
export function buildEntityUrlSearch(state, stateKeys = []) {
  const params = new URLSearchParams();
  for (const key of stateKeys) {
    const val = state?.[key];
    if (val !== undefined && val !== null && val !== '') params.set(key, String(val));
  }
  return params.toString();
}

/**
 * Vista por entidad (definición única): shell de página + modos conmutables
 * (lista / formulario / personalizados) sobre un datasource común.
 *
 * def = {
 *   title, subtitle, breadcrumb?,
 *   actions?: [{ label, href?, onClick?, primary? }],
 *   modes?: [{ id, label }],               // default: solo lista
 *   initialMode?: string, stateKeys?: string[], initialState?: Object,
 *   list: {
 *     load?: async (state) => rows,        // default: api(def.endpoint)
 *     applyFilters?: (rows, state) => rows,
 *     filters?: (state, rows) => [{ name, value, options }],
 *     searchPlaceholder?: string,
 *     kpis?: (rows) => [{ label, value, tone? }],
 *     table: Object | ((ctx) => Object),   // opciones de renderDataTable (sin rows)
 *     onMount?: (rootEl, rows, ctx) => void,
 *   },
 *   renderForm?: async (host, ctx) => void, // modo 'form'
 *   renderMode?: async (host, ctx) => void, // otros modos
 * }
 */
export async function mountEntityView(container, def = {}) {
  if (!container) return null;
  const modes = (def.modes && def.modes.length ? def.modes : (def.list?.tree
    ? [{ id: 'list', label: 'Lista' }, { id: 'tree', label: 'Árbol' }]
    : [{ id: 'list', label: 'Lista' }]));
  const stateKeys = [...new Set(['mode', 'recordId', ...(def.stateKeys || [])])];
  const defaults = { mode: def.initialMode || modes[0].id, search: '', ...(def.initialState || {}) };
  const fromUrl = typeof window !== 'undefined'
    ? parseEntityUrlState(window.location.search, stateKeys, defaults)
    : defaults;
  const state = { ...fromUrl };
  if (!modes.some(m => m.id === state.mode)) state.mode = defaults.mode;

  let allRows = [];
  let drawListToken = 0;

  const syncUrl = () => {
    if (typeof window === 'undefined' || typeof history === 'undefined') return;
    const base = new URLSearchParams(window.location.search);
    for (const key of stateKeys) base.delete(key);
    for (const [key, val] of Object.entries(parseEntityUrlState(`?${buildEntityUrlSearch(state, stateKeys)}`, stateKeys, {}))) {
      base.set(key, val);
    }
    const qs = base.toString();
    history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`);
  };

  const shellHtml = () => `
    <div id="ve-entity-header"></div>
    <div id="ve-entity-kpis"></div>
    <div id="ve-entity-switcher"></div>
    <div id="ve-entity-mode-host"></div>
  `;

  const renderShell = () => {
    const host = container.querySelector('#ve-entity-header');
    if (!host) return;
    if (state.mode === 'list' || state.mode === 'tree') {
      const actionsHtml = (def.actions || []).map((a, idx) => a.href
        ? `<a href="${esc(a.href)}" data-link class="${a.primary ? 'btn btn-primary' : 'btn'}">${esc(a.label)}</a>`
        : `<button type="button" class="btn ${a.primary ? 'btn-primary' : ''}" data-entity-action="${idx}">${esc(a.label)}</button>`).join('');
      host.innerHTML = `
        <div class="page-header">
          <div>
            ${def.breadcrumb ? `<div class="ve-detail-breadcrumb"><a href="${esc(def.breadcrumb.href)}" data-link>← ${esc(def.breadcrumb.label)}</a></div>` : ''}
            <h1>${esc(def.title || '')}</h1>
            ${def.subtitle ? `<p class="muted">${esc(def.subtitle)}</p>` : ''}
          </div>
          ${actionsHtml ? `<div class="actions">${actionsHtml}</div>` : ''}
        </div>`;
      host.querySelectorAll('[data-entity-action]').forEach(btn => {
        btn.addEventListener('click', () => def.actions?.[Number(btn.dataset.entityAction)]?.onClick?.(controller));
      });
    } else {
      host.innerHTML = '';
    }
    const sw = container.querySelector('#ve-entity-switcher');
    if (sw && modes.length > 1) {
      renderViewSwitcher(sw, {
        modes,
        active: state.mode,
        onChange: (modeId) => setMode(modeId),
      });
    }
  };

  const drawList = async () => {
    const host = container.querySelector('#ve-entity-mode-host');
    if (!host) return;
    const listDef = def.list || {};
    const token = ++drawListToken;
    try {
      allRows = listDef.load ? await listDef.load(state) : await api(def.endpoint);
      if (!Array.isArray(allRows)) allRows = allRows?.items || [];
    } catch (err) {
      host.innerHTML = `
        <div class="card"><div class="card-body">
          <div class="empty-state">${esc(err.message || 'No se pudieron cargar los datos.')}
            <div class="mt-md"><button type="button" class="btn btn-sm" data-entity-retry>Reintentar</button></div>
          </div>
        </div></div>`;
      host.querySelector('[data-entity-retry]')?.addEventListener('click', () => drawList());
      return;
    }
    if (token !== drawListToken) return;
    const filtered = listDef.applyFilters ? listDef.applyFilters(allRows, state) : allRows;
    const kpiHost = container.querySelector('#ve-entity-kpis');
    if (kpiHost && listDef.kpis) renderKpiStrip(kpiHost, listDef.kpis(allRows, state));
    const filtersSpec = typeof listDef.filters === 'function' ? listDef.filters(state, allRows) : (listDef.filters || []);
    // El contenedor de filtros se construye una sola vez: al filtrar solo se
    // reemplaza la tabla, así el buscador conserva foco y cursor tipee lo que tipee.
    if (!host.querySelector('#ve-entity-filters')) {
      host.innerHTML = `
        <div class="card">
          ${filtersSpec.length || listDef.searchPlaceholder !== false ? '<div id="ve-entity-filters"></div>' : ''}
          <div id="ve-entity-table"></div>
        </div>`;
    }
    if ((filtersSpec.length || listDef.searchPlaceholder !== false) && host.querySelector('#ve-entity-filters')) {
      renderFilterBar(host.querySelector('#ve-entity-filters'), {
        searchValue: state.search || '',
        searchPlaceholder: listDef.searchPlaceholder || 'Buscar...',
        filters: filtersSpec,
        onChange: (st) => {
          state.search = st.search || '';
          for (const f of filtersSpec) state[f.name] = st[f.name] ?? '';
          syncUrl();
          drawList();
        },
      });
    }
    const tableOpts = typeof listDef.table === 'function'
      ? listDef.table({ rows: filtered, allRows, state })
      : (listDef.table || {});
    if (state.mode === 'tree' && listDef.tree) {
      const treeOpts = listDef.tree;
      renderHierarchyTree(host.querySelector('#ve-entity-table'), {
        rows: filtered,
        idKey: treeOpts.idKey || 'id',
        parentKey: treeOpts.parentKey || 'padre_id',
        emptyText: treeOpts.emptyText || 'Sin registros para mostrar como árbol.',
        searchable: false,
        columns: treeOpts.columns || [],
        renderNode: treeOpts.renderNode,
        getSearchText: treeOpts.getSearchText,
        onAddChild: treeOpts.onAddChild,
        addChildLabel: treeOpts.addChildLabel || '+ Hijo',
      });
    } else {
      renderDataTable(host.querySelector('#ve-entity-table'), { ...tableOpts, rows: filtered });
    }
    listDef.onMount?.(host, filtered, { reload: () => drawList(), state, setMode });
  };

  const drawForm = async () => {
    const host = container.querySelector('#ve-entity-mode-host');
    if (!host) return;
    host.innerHTML = '';
    await def.renderForm?.(host, { recordId: state.recordId || null, state, setMode, reload: () => drawList() });
  };

  async function setMode(modeId, extra = {}) {
    state.mode = modeId;
    if ('recordId' in extra) state.recordId = extra.recordId;
    syncUrl();
    renderShell();
    const kpiHost = container.querySelector('#ve-entity-kpis');
    if (kpiHost && state.mode !== 'list') kpiHost.innerHTML = '';
    if (state.mode === 'list' || (state.mode === 'tree' && def.list?.tree)) await drawList();
    else if (state.mode === 'form') await drawForm();
    else await def.renderMode?.(container.querySelector('#ve-entity-mode-host'), { state, setMode, reload: () => drawList() });
  }

  const controller = { state, setMode, reload: () => drawList() };
  container.innerHTML = shellHtml();
  if (state.mode === 'list') {
    renderShell();
    await drawList();
  } else {
    await setMode(state.mode);
  }
  return controller;
}
