import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum, renderActionBtn } from '../../../lib/format.js';
import { renderHierarchyTree, renderViewSwitcher, persistedViewMode, savePersistedViewMode, renderSpreadsheetTable, renderDataTable, mountPageView } from '../../../lib/engine/index.js';
import { showConfirmModal, showPromptModal, showFormModal } from '../../../lib/engine/index.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};



const CATALOGO_SUBNAV = [
  { id: 'categorias', label: 'Categorías', href: '/inventario/categorias' },
  { id: 'variantes', label: 'Variantes', href: '/inventario/variantes' },
  { id: 'unidades', label: 'Unidades', href: '/inventario/unidades' },
  { id: 'ubicaciones', label: 'Ubicaciones', href: '/inventario/ubicaciones' },
];
const subnavCatalogo = (activo) => `<div class="actions mb-md">${CATALOGO_SUBNAV.map((c) => c.id === activo
  ? `<span class="btn btn-primary btn-sm">${esc(c.label)}</span>`
  : `<a class="btn btn-secondary btn-sm" href="${esc(c.href)}" data-link>${esc(c.label)}</a>`).join('')}</div>`;

let catViewMode = persistedViewMode('ve_view_mode:categorias', [
  { id: 'lista' }, { id: 'arbol' },
], 'lista');

export async function renderCategoriasView() {
  const root = document.getElementById('app-view');
  const config = await api('/api/config');
  const categorias = config.categorias || [];

  mountPageView(root, {
    title: 'Categorías',
    subtitle: 'Organizá tus productos en categorías y subcategorías jerárquicas.',
    actions: [
      { html: '<div id="cat-view-switch"></div>' },
    ],
    bodyHtml: `
    ${subnavCatalogo('categorias')}
    <div class="card">
      <div class="card-header">
        <h2>Categorías</h2>
      </div>
      <div id="cat-list-container"></div>
    </div>
  `,
  });

  const renderCatBody = () => {
    renderViewSwitcher(root.querySelector('#cat-view-switch'), {
      active: catViewMode,
      modes: [
        { id: 'lista', label: 'Lista Editable' },
        { id: 'arbol', label: 'Árbol Jerárquico' },
      ],
      onChange: (mode) => {
        catViewMode = mode;
        savePersistedViewMode('ve_view_mode:categorias', mode);
        renderCatBody();
      },
    });

    const container = root.querySelector('#cat-list-container');
    if (catViewMode === 'arbol') {
      renderHierarchyTree(container, {
        rows: categorias,
        idKey: 'id',
        parentKey: 'padre_id',
        searchable: true,
        searchPlaceholder: 'Buscar categoría...',
        addChildLabel: '+ Subcategoría',
        onAddChild: async (parentCat) => {
          const nombre = await showPromptModal(`Nueva subcategoría dentro de "${parentCat.nombre}":`, {
            title: 'Nueva subcategoría',
            placeholder: 'Nombre',
          });
          if (!nombre || !nombre.trim()) return;
          try {
            await api('/api/categorias', {
              method: 'POST',
              body: JSON.stringify({ nombre: nombre.trim(), padre_id: parentCat.id }),
            });
            toast('Subcategoría creada');
            renderCategoriasView();
          } catch (err) {
            toast(err.message, 'error');
          }
        },
        emptyText: 'No hay categorías cargadas.',
        renderNode: (c) => `
          <div>
            <strong>${esc(c.nombre)}</strong>
            ${c.descripcion ? `<span class="muted sx-04a5ff">— ${esc(c.descripcion)}</span>` : ''}
          </div>
        `,
      });
      return;
    }

    renderSpreadsheetTable(container, {
      rows: categorias,
      emptyText: 'No hay categorías cargadas.',
      compact: true,
      defaultNewRow: () => ({ nombre: '', padre_id: null, padre_nombre: '', descripcion: '' }),
      onCreateRow: async ({ row }) => {
        if (!String(row.nombre || '').trim()) return false;
        try {
          const res = await api('/api/categorias', {
            method: 'POST',
            body: JSON.stringify({
              nombre: String(row.nombre).trim(),
              padre_id: row.padre_id ? Number(row.padre_id) : null,
              descripcion: row.descripcion || '',
            }),
          });
          if (res?.id) row.id = res.id;
          if (row.padre_id) {
            const padre = categorias.find(p => Number(p.id) === Number(row.padre_id));
            row.padre_nombre = padre ? (padre.display_name || (padre.padre_nombre ? `${padre.padre_nombre} / ${padre.nombre}` : padre.nombre)) : '';
          }
          toast('Categoría agregada');
          return true;
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
      columns: [
        { key: 'nombre', label: 'Nombre', type: 'text', parse: (v) => String(v || '').trim(), render: (c) => c.nombre ? esc(c.nombre) : '<span class="muted">Nueva categoría...</span>' },
        {
          key: 'padre_id',
          label: 'Categoría Padre',
          type: 'select',
          options: (c) => [
            { value: '', label: '-- Ninguna --' },
            ...categorias.filter(p => p.id !== c.id).map(p => ({
              value: String(p.id),
              label: p.display_name || (p.padre_nombre ? `${p.padre_nombre} / ${p.nombre}` : p.nombre),
            })),
          ],
          getValue: (c) => (c.padre_id ? String(c.padre_id) : ''),
          parse: (v) => (v ? Number(v) : null),
          render: (c) => esc(c.padre_nombre || '-- Ninguna --'),
        },
        {
          key: 'descripcion',
          label: 'Descripción',
          type: 'text',
          render: (c) => c.descripcion ? esc(c.descripcion) : '<span class="muted">Sin descripción</span>',
        },
      ],
      onDeleteRow: async (c) => {
        if (!(await showConfirmModal('¿Eliminar esta categoría?'))) return;
        try {
          await api(`/api/categorias/${c.id}`, { method: 'DELETE' });
          toast('Categoría eliminada');
          await renderCategoriasView();
        } catch (err) {
          toast(err.message, true);
        }
      },
      onCellChange: async ({ row, key, value }) => {
        try {
          await api(`/api/categorias/${row.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              nombre: key === 'nombre' ? value : row.nombre,
              padre_id: key === 'padre_id' ? value : (row.padre_id || null),
              descripcion: key === 'descripcion' ? value : (row.descripcion || ''),
            }),
          });
          toast('Categoría actualizada');
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
    });
  };

  renderCatBody();
}

export async function renderVariantesView() {
  const root = document.getElementById('app-view');
  const config = await api('/api/config');
  const variantes = config.variantes || [];

  const gruposMap = new Map();
  for (const v of variantes) {
    const attr = String(v.atributo || '').trim();
    if (!attr) continue;
    if (!gruposMap.has(attr)) gruposMap.set(attr, []);
    gruposMap.get(attr).push(v);
  }
  const grupos = Array.from(gruposMap.entries());

  mountPageView(root, {
    title: 'Variantes',
    subtitle: 'Atributos y valores agrupados horizontalmente para clasificar productos y componentes.',
    actions: [
      { label: 'Generar Talles 35–45', id: 'btn-seed-talles' },
    ],
    bodyHtml: `
    ${subnavCatalogo('variantes')}
    <div class="card">
      <div class="card-header">
        <h2>Atributos y Valores</h2>
      </div>
      <div class="card-body">
        <div id="cat-variantes-table"></div>
      </div>
    </div>
  `,
  });

  const tableRows = [
    ...grupos.map(([attr, vals]) => ({ id: attr, attr, vals })),
    { id: '__new__', __isNewAttr: true },
  ];

  renderDataTable(root.querySelector('#cat-variantes-table'), {
    rows: tableRows,
    selectable: false,
    sortable: false,
    paginate: false,
    emptyText: 'No hay variantes configuradas.',
    columns: [
      {
        key: 'attr',
        label: 'Atributo',
        render: (r) => r.__isNewAttr
          ? '<input type="text" id="new-var-attr" class="input-sm" placeholder="Nuevo atributo (ej. ColorBase)..." />'
          : `<strong>${esc(r.attr)}</strong> <span class="badge badge-muted">${r.vals.length}</span>`,
      },
      {
        key: 'vals',
        label: 'Valores',
        render: (r) => r.__isNewAttr
          ? '<input type="text" id="new-var-val" class="input-sm" placeholder="Primer valor (ej. Negro)..." />'
          : `
            <div class="attr-badges">
              ${r.vals.map(v => `
                <span class="badge-pill">
                  <span>${esc(v.valor)}</span>
                  <button type="button" class="attr-badge-remove" data-del-var="${v.id}" data-var-label="${esc(`${r.attr}: ${v.valor}`)}" title="Eliminar valor" aria-label="Eliminar ${esc(v.valor)}">×</button>
                </span>
              `).join('')}
              <span class="inline-add-val">
                <input type="text" class="input-sm" data-add-val-attr="${esc(r.attr)}" placeholder="+ Agregar valor..." />
              </span>
            </div>
          `,
      },
      {
        key: 'acciones',
        label: 'Acciones',
        align: 'right',
        nowrap: true,
        render: (r) => r.__isNewAttr
          ? '<button type="button" id="btn-add-new-attr" class="btn btn-primary">+ Agregar</button>'
          : renderActionBtn({ icon: 'trash', title: `Eliminar atributo ${r.attr}`, attrs: { 'data-del-attr': r.attr } }),
      },
    ],
  });

  root.querySelectorAll('[data-del-var]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.delVar;
    const label = btn.dataset.varLabel || '';
    if (!(await showConfirmModal(`¿Eliminar la variante "${label}"?`))) return;
    try {
      await api(`/api/variantes/${id}`, { method: 'DELETE' });
      toast('Valor eliminado');
      await renderVariantesView();
    } catch (err) { toast(err.message, true); }
  }));

  root.querySelectorAll('[data-del-attr]').forEach(btn => btn.addEventListener('click', async () => {
    const attr = btn.dataset.delAttr;
    if (!(await showConfirmModal(`¿Eliminar todo el atributo "${attr}" y sus valores?`))) return;
    try {
      await api(`/api/variantes/atributo/${encodeURIComponent(attr)}`, { method: 'DELETE' });
      toast(`Atributo "${attr}" eliminado`);
      await renderVariantesView();
    } catch (err) { toast(err.message, true); }
  }));

  root.querySelectorAll('[data-add-val-attr]').forEach(inp => inp.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const attr = inp.dataset.addValAttr;
    const valor = inp.value.trim();
    if (!valor) return;
    try {
      await api('/api/variantes', { method: 'POST', body: JSON.stringify({ atributo: attr, valor }) });
      toast('Valor agregado');
      await renderVariantesView();
    } catch (err) { toast(err.message, true); }
  }));

  const createAttr = async () => {
    const atributo = root.querySelector('#new-var-attr')?.value.trim() || '';
    const valor = root.querySelector('#new-var-val')?.value.trim() || '';
    if (!atributo || !valor) {
      toast('Ingresá atributo y primer valor', true);
      return;
    }
    try {
      await api('/api/variantes', { method: 'POST', body: JSON.stringify({ atributo, valor }) });
      toast('Atributo agregado');
      await renderVariantesView();
    } catch (err) { toast(err.message, true); }
  };

  root.querySelector('#btn-add-new-attr')?.addEventListener('click', createAttr);
  root.querySelector('#new-var-val')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); createAttr(); }
  });

  root.querySelector('#btn-seed-talles')?.addEventListener('click', async () => {
    try {
      await api('/api/variantes/seed-talles', { method: 'POST' });
      toast('Talles 35–45 generados');
      await renderVariantesView();
    } catch (err) { toast(err.message, true); }
  });
}

export async function renderUnidadesView() {
  const root = document.getElementById('app-view');
  const config = await api('/api/config');
  const unidades = config.unidades || [];

  const gruposOrden = ['Cantidad', 'Longitud', 'Masa', 'Superficie', 'Volumen'];
  const gruposMap = new Map(gruposOrden.map(g => [g, []]));
  for (const u of unidades) {
    const g = String(u.grupo || 'General').trim() || 'General';
    if (!gruposMap.has(g)) gruposMap.set(g, []);
    gruposMap.get(g).push(u);
  }
  const gruposVisibles = Array.from(gruposMap.entries()).filter(([g, list]) => list.length > 0 || gruposOrden.includes(g));

  const openUnitModal = async ({ grupo = 'Cantidad', unidad = null } = {}) => {
    const isEdit = Boolean(unidad?.id);
    const res = await showFormModal({
      title: isEdit ? `Editar Unidad "${unidad.nombre}"` : `Nueva Unidad (${grupo})`,
      submitLabel: isEdit ? 'Guardar' : 'Crear Unidad',
      fields: [
        { name: 'grupo', label: 'Categoría *', type: 'text', required: true, value: unidad?.grupo || grupo },
        { name: 'nombre', label: 'Nombre *', type: 'text', required: true, value: unidad?.nombre || '', placeholder: 'ej. cajas' },
        { name: 'factor', label: 'Factor respecto a Base *', type: 'number', required: true, value: String(unidad?.factor ?? 1), step: 'any', min: '0.000001' },
      ],
    });
    if (!res) return;
    try {
      const payload = {
        nombre: String(res.nombre || '').trim(),
        grupo: String(res.grupo || grupo).trim() || 'General',
        factor: Math.max(0.000001, Number(res.factor) || 1),
      };
      if (isEdit) {
        await api(`/api/unidades/${unidad.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Unidad actualizada');
      } else {
        await api('/api/unidades', { method: 'POST', body: JSON.stringify(payload) });
        toast('Unidad agregada');
      }
      await renderUnidadesView();
    } catch (err) { toast(err.message, true); }
  };

  mountPageView(root, {
    title: 'Unidades de Medida',
    subtitle: 'Agrupadas por categoría; la unidad base tiene factor ×1 y las demás muestran su factor de conversión.',
    actions: [
      { label: '+ Nueva Unidad', id: 'btn-add-unit-top', primary: true },
    ],
    bodyHtml: `
    ${subnavCatalogo('unidades')}
    <div class="card">
      <div class="card-header">
        <h2>Categorías y Unidades</h2>
      </div>
      <div class="card-body">
        <div id="cat-unidades-table"></div>
      </div>
    </div>
  `,
  });

  renderDataTable(root.querySelector('#cat-unidades-table'), {
    rows: gruposVisibles.map(([grupo, list]) => ({ id: grupo, grupo, list })),
    selectable: false,
    sortable: false,
    paginate: false,
    emptyText: 'Sin unidades configuradas.',
    columns: [
      {
        key: 'grupo',
        label: 'Categoría',
        nowrap: true,
        render: (r) => `${esc(r.grupo)} <span class="badge badge-muted">${r.list.length}</span>`,
      },
      {
        key: 'unidades',
        label: 'Unidades',
        render: (r) => `
          <div class="attr-badges">
            ${r.list.length === 0 ? '<span class="muted">Sin unidades</span>' : r.list.map(u => {
              const isBase = Number(u.factor) === 1;
              const fLabel = isBase ? 'Base ×1' : `×${u.factor}`;
              return `
                <span class="badge-pill uom${isBase ? ' base' : ''}">
                  <button type="button" class="uom-edit-btn" data-edit-unit="${u.id}" title="Editar unidad">
                    <span>${esc(u.nombre)}</span>
                    <span class="uom-ratio">${esc(fLabel)}</span>
                  </button>
                  <button type="button" class="attr-badge-remove" data-del-unit="${u.id}" data-unit-name="${esc(u.nombre)}" title="Eliminar unidad" aria-label="Eliminar ${esc(u.nombre)}">×</button>
                </span>
              `;
            }).join('')}
          </div>
        `,
      },
      {
        key: 'acciones',
        label: 'Acciones',
        align: 'right',
        nowrap: true,
        render: (r) => `<button type="button" class="btn" data-add-unit-grupo="${esc(r.grupo)}">+ Agregar</button>`,
      },
    ],
  });

  root.querySelector('#btn-add-unit-top')?.addEventListener('click', () => openUnitModal({ grupo: 'Cantidad' }));
  root.querySelectorAll('[data-add-unit-grupo]').forEach(btn => btn.addEventListener('click', () => {
    openUnitModal({ grupo: btn.dataset.addUnitGrupo });
  }));
  root.querySelectorAll('[data-edit-unit]').forEach(btn => btn.addEventListener('click', () => {
    const u = unidades.find(x => String(x.id) === String(btn.dataset.editUnit));
    if (u) openUnitModal({ grupo: u.grupo, unidad: u });
  }));
  root.querySelectorAll('[data-del-unit]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.delUnit;
    const nombre = btn.dataset.unitName || '';
    if (!(await showConfirmModal(`¿Eliminar la unidad "${nombre}"?`))) return;
    try {
      await api(`/api/unidades/${id}`, { method: 'DELETE' });
      toast('Unidad eliminada');
      await renderUnidadesView();
    } catch (err) { toast(err.message, true); }
  }));
}

export async function renderUbicacionesView() {
  const root = document.getElementById('app-view');
  const [ubicaciones, quants] = await Promise.all([
    api('/api/ubicaciones'),
    api('/api/stock-quants').catch(loadFailed([])),
  ]);
  const stockByUbicId = new Map();
  for (const q of (quants || [])) {
    const uid = Number(q.ubicacion_id);
    if (!uid) continue;
    stockByUbicId.set(uid, (stockByUbicId.get(uid) || 0) + Number(q.cantidad || 0));
  }
  const internasUbic = ubicaciones.filter(u => u.tipo === 'interna' && u.activa);

  let ubicViewMode = persistedViewMode('ve_view_mode:ubicaciones', [
    { id: 'lista' }, { id: 'arbol' },
  ], 'lista');

  mountPageView(root, {
    title: 'Ubicaciones',
    subtitle: 'Ubicaciones internas, dedicadas y virtuales.',
    actions: [
      { html: '<div id="ubic-view-switch"></div>' },
    ],
    bodyHtml: `
    ${subnavCatalogo('ubicaciones')}
    <div class="card">
      <div class="card-header">
        <h2>Ubicaciones</h2>
      </div>
      <div class="card-body">
        <div id="ubic-sheet-host"></div>
        <div id="ubic-tree-host"></div>
      </div>
    </div>
  `,
  });

  const aplicarModoUbic = () => {
    const esArbol = ubicViewMode === 'arbol';
    root.querySelector('#ubic-sheet-host')?.toggleAttribute('hidden', esArbol);
    root.querySelector('#ubic-tree-host')?.toggleAttribute('hidden', !esArbol);
  };
  renderViewSwitcher(root.querySelector('#ubic-view-switch'), {
    active: ubicViewMode,
    modes: [
      { id: 'lista', label: 'Lista Editable' },
      { id: 'arbol', label: 'Árbol Jerárquico' },
    ],
    onChange: (mode) => {
      ubicViewMode = mode;
      savePersistedViewMode('ve_view_mode:ubicaciones', mode);
      aplicarModoUbic();
    },
  });
  aplicarModoUbic();

  renderSpreadsheetTable(root.querySelector('#ubic-sheet-host'), {
    rows: ubicaciones,
    emptyText: 'Sin ubicaciones cargadas.',
    compact: true,
    defaultNewRow: () => ({ codigo: '', nombre: '', tipo: 'interna', parent_id: null, parent_nombre: '', activa: 1, lat: null, lng: null }),
    onCreateRow: async ({ row }) => {
      if (!String(row.nombre || '').trim()) return false;
      try {
        const nombre = String(row.nombre).trim();
        const codigo = String(row.codigo || '').trim();
        const tipo = row.tipo || 'interna';
        const parent_id = row.parent_id ? Number(row.parent_id) : null;
        const res = await api('/api/ubicaciones', {
          method: 'POST',
          body: JSON.stringify({ nombre, codigo, tipo, parent_id, lat: row.lat === '' || row.lat == null ? null : Number(row.lat), lng: row.lng === '' || row.lng == null ? null : Number(row.lng) }),
        });
        if (res?.id) row.id = res.id;
        row.codigo = codigo || nombre.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 20);
        if (parent_id) {
          const padre = ubicaciones.find(u => Number(u.id) === parent_id);
          row.parent_nombre = padre ? padre.nombre : '';
        }
        toast('Ubicación creada');
        return true;
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
    columns: [
      {
        key: 'codigo',
        label: 'Código',
        type: 'text',
        nowrap: true,
        editable: (u) => Boolean(u.__isNew),
        parse: (v) => String(v || '').trim().toUpperCase(),
        render: (u) => u.codigo ? `<code>${esc(u.codigo)}</code>` : '<span class="muted">Auto</span>',
      },
      {
        key: 'nombre',
        label: 'Nombre',
        type: 'text',
        editable: (u) => !(u.es_sistema || u.es_default),
        parse: (v) => String(v || '').trim(),
        render: (u) => u.nombre ? `${esc(u.nombre)}` : '<span class="muted">Nueva ubicación...</span>',
      },
      {
        key: 'tipo',
        label: 'Tipo',
        type: 'select',
        editable: (u) => !(u.es_sistema || u.es_default),
        options: [
          { value: 'interna', label: 'Interna' },
          { value: 'dedicada', label: 'Dedicada' },
          { value: 'virtual', label: 'Virtual' },
        ],
        render: (u) => u.tipo === 'virtual'
          ? '<span class="badge badge-muted">Virtual</span>'
          : (u.tipo === 'dedicada' ? '<span class="badge badge-parcial">Dedicada</span>' : '<span class="badge badge-confirmado">Interna</span>'),
      },
      {
        key: 'parent_id',
        label: 'Ubicación Padre',
        type: 'select',
        editable: (u) => Boolean(u.__isNew) || !(u.es_sistema || u.es_default),
        options: (u) => [
          { value: '', label: '-- Sin padre --' },
          ...internasUbic.filter(p => p.id !== u.id).map(p => ({ value: String(p.id), label: `${p.nombre} (${p.codigo})` })),
        ],
        getValue: (u) => (u.parent_id ? String(u.parent_id) : ''),
        parse: (v) => (v ? Number(v) : null),
        render: (u) => `<span class="muted">${esc(u.parent_nombre || '—')}</span>`,
      },
      {
        key: 'lat',
        label: 'Latitud',
        type: 'number',
        align: 'right',
        editable: (u) => !(u.es_sistema || u.es_default),
        parse: (v) => (v === '' || v == null ? null : Number(v)),
        render: (u) => u.lat != null ? esc(u.lat) : '<span class="muted">-</span>',
      },
      {
        key: 'lng',
        label: 'Longitud',
        type: 'number',
        align: 'right',
        editable: (u) => !(u.es_sistema || u.es_default),
        parse: (v) => (v === '' || v == null ? null : Number(v)),
        render: (u) => u.lng != null ? esc(u.lng) : '<span class="muted">-</span>',
      },
      {
        key: 'activa',
        label: 'Activa',
        type: 'checkbox',
        align: 'center',
        editable: (u) => !u.__isNew && !(u.es_sistema || u.es_default),
      },
    ],
    canDeleteRow: (u) => !(u.es_sistema || u.es_default),
    extraActions: (u) => (u.es_sistema || u.es_default)
      ? '<span class="badge badge-muted">Protegida</span>'
      : '',
    onDeleteRow: async (u) => {
      if (u.es_sistema || u.es_default) return;
      if (!(await showConfirmModal('¿Eliminar esta ubicación?'))) return;
      try {
        await api(`/api/ubicaciones/${u.id}`, { method: 'DELETE' });
        toast('Ubicación eliminada');
        await renderUbicacionesView();
      } catch (err) {
        toast(err.message, true);
      }
    },
    onCellChange: async ({ row, key, value }) => {
      try {
        await api(`/api/ubicaciones/${row.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            nombre: key === 'nombre' ? value : row.nombre,
            tipo: key === 'tipo' ? value : row.tipo,
            parent_id: key === 'parent_id' ? value : (row.parent_id || null),
            lat: key === 'lat' ? (value === '' || value == null ? null : Number(value)) : (row.lat ?? null),
            lng: key === 'lng' ? (value === '' || value == null ? null : Number(value)) : (row.lng ?? null),
            activa: key === 'activa' ? Boolean(Number(value)) : Boolean(row.activa),
          }),
        });
        if (key === 'parent_id') {
          const padre = ubicaciones.find(u => Number(u.id) === Number(value));
          row.parent_nombre = padre ? padre.nombre : '';
        }
        toast('Ubicación actualizada');
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
  });

  renderHierarchyTree(root.querySelector('#ubic-tree-host'), {
    rows: ubicaciones,
    idKey: 'id',
    parentKey: 'parent_id',
    emptyText: 'Sin ubicaciones cargadas.',
    searchable: true,
    searchPlaceholder: 'Buscar ubicación o código...',
    getSearchText: (u) => `${u.nombre || ''} ${u.codigo || ''} ${u.tipo || ''}`,
    addChildLabel: '+ Sub-ubicación',
    onAddChild: async (parent) => {
      const nombre = await showPromptModal(`Nueva sub-ubicación dentro de "${parent.nombre}"`, {
        placeholder: 'Nombre de la sub-ubicación',
      });
      if (!nombre || !nombre.trim()) return;
      try {
        await api('/api/ubicaciones', {
          method: 'POST',
          body: JSON.stringify({
            nombre: nombre.trim(),
            tipo: parent.tipo || 'interna',
            parent_id: parent.id,
          }),
        });
        toast('Sub-ubicación creada');
        await renderUbicacionesView();
      } catch (err) {
        toast(err.message, true);
      }
    },
    renderNode: (u) => {
      const totalStock = stockByUbicId.get(Number(u.id)) || 0;
      return `
        <span><strong>${esc(u.nombre)}</strong></span>
        ${u.codigo ? `<code>${esc(u.codigo)}</code>` : ''}
        <span class="badge ${u.tipo === 'virtual' ? 'badge-muted' : (u.tipo === 'dedicada' ? 'badge-parcial' : 'badge-confirmado')}">${esc(u.tipo || 'interna')}</span>
        <span class="badge badge-muted">Stock: ${fmtNum(totalStock)}</span>
        ${Number(u.activa) === 0 ? '<span class="badge badge-anulado">Inactiva</span>' : ''}
      `;
    },
  });
}
