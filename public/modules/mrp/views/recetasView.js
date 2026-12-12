import { api, toast } from '../../../lib/api.js';
import { navigate } from '../../../router.js';
import { esc, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { renderDataTable, renderFilterBar, showConfirmModal, mountDetailView, mountFormFields } from '../../../lib/engine/index.js';

export async function renderRecetasView() {
  const root = document.getElementById('app-view');
  const [recetas, plantillas] = await Promise.all([
    api('/api/recetas'),
    api('/api/plantillas?se_fabrica=1'),
  ]);

  let filterPlantilla = '';
  let search = '';

  const draw = () => {
    const filtered = recetas.filter(r => {
      if (filterPlantilla && String(r.plantilla_id) !== String(filterPlantilla)) return false;
      if (search) {
        const hay = `${r.nombre} ${r.referencia} ${r.plantilla_nombre}`.toLowerCase();
        if (!hay.includes(search.toLowerCase())) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Recetas</h1>
          <p class="muted">Cada producto fabricable puede tener múltiples recetas; marcá una como activa para calcular el presupuesto y la producción.</p>
        </div>
        <div class="actions">
          <a href="/recetas/nueva" data-link class="btn btn-primary">+ Nueva Receta</a>
        </div>
      </div>

      <div class="card">
        <div id="rec-filterbar"></div>

        <div id="recetas-table-wrap"></div>
      </div>
    `;

    renderDataTable(root.querySelector('#recetas-table-wrap'), {
      rows: filtered,
      exportFilename: `recetas_${new Date().toISOString().slice(0, 10)}.csv`,
      // Sin bulk de eliminación a propósito: el borrado es individual y solo
      // para recetas no activas (guarda de la acción por fila).
      emptyText: recetas.length === 0
        ? 'Todavía no hay recetas cargadas. Creá una nueva receta para definir los insumos de tus productos.'
        : 'No se encontraron recetas con ese filtro.',
      columns: [
        {
          label: 'Receta',
          render: r => `<a href="/recetas/${r.id}" data-link class="link-primary"><strong>${esc(r.nombre)}</strong></a>`,
        },
        {
          label: 'Estado',
          render: r => r.activa
            ? '<span class="badge badge-ok">Activa</span>'
            : '<span class="badge badge-muted">Borrador</span>',
        },
        {
          label: 'Producto',
          render: r => `<a href="/plantillas/${r.plantilla_id}" data-link class="link-primary"><strong>${esc(r.plantilla_nombre)}</strong></a>`,
        },
        { label: 'Referencia', render: r => esc(r.referencia || '-') },
        { label: 'Insumos', align: 'right', key: 'lineas_count' },
        {
          label: 'Costo Total / u',
          align: 'right',
          render: r => `
            <strong>${fmtMoney(r.costo_total_unidad ?? 0)}</strong>
            <div class="muted text-xs">Mat: ${fmtMoney(r.costo_materiales ?? 0)} · Proc: ${fmtMoney(r.costo_procesos ?? 0)}</div>
          `,
        },
        {
          label: 'Acciones',
          render: r => `
            <div class="actions">
              ${renderActionBtn({ icon: 'edit', title: 'Editar receta', href: `/recetas/${r.id}` })}
              ${!r.activa ? renderActionBtn({ icon: 'confirm', title: 'Activar receta', variant: 'success', attrs: { 'data-activate': r.id } }) : ''}
              ${!r.activa ? renderActionBtn({ icon: 'delete', title: 'Eliminar receta', variant: 'danger', attrs: { 'data-del': r.id } }) : ''}
            </div>
          `,
        },
      ],
    });

    renderFilterBar(root.querySelector('#rec-filterbar'), {
      searchValue: search,
      searchPlaceholder: 'Buscar receta o producto...',
      filters: [
        {
          name: 'plantilla',
          value: filterPlantilla,
          options: [
            { value: '', label: 'Todos los productos' },
            ...plantillas.map(p => ({ value: String(p.id), label: p.nombre })),
          ],
        },
      ],
      onChange: (st) => {
        const hadFocus = document.activeElement?.classList?.contains('ve-search');
        search = st.search;
        filterPlantilla = st.plantilla ?? '';
        draw();
        if (hadFocus) {
          const inp = root.querySelector('#rec-filterbar .ve-search');
          if (inp) {
            inp.focus();
            try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch { /* ignore */ }
          }
        }
      },
    });

    root.querySelectorAll('[data-activate]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/recetas/${btn.dataset.activate}`, {
            method: 'PUT',
            body: JSON.stringify({ activa: true }),
          });
          toast('Receta marcada como activa');
          await renderRecetasView();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    root.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Eliminar esta receta técnica y todas sus líneas?'))) return;
        try {
          await api(`/api/recetas/${btn.dataset.del}`, { method: 'DELETE' });
          toast('Receta eliminada');
          await renderRecetasView();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  };

  draw();
}

export async function renderRecetaNuevaView() {
  const root = document.getElementById('app-view');
  const [plantillas, productos] = await Promise.all([
    api('/api/plantillas?se_fabrica=1'),
    api('/api/productos'),
  ]);
  const params = new URLSearchParams(window.location.search);
  const prePlantillaId = params.get('plantilla_id') || (plantillas[0]?.id ?? '');

  const buildVarOpts = (pltId) => [
    { value: '', label: 'Todas las variantes de la plantilla' },
    ...productos
      .filter(p => String(p.plantilla_id) === String(pltId))
      .map(v => ({ value: String(v.id), label: v.nombre || v.combinacion_json || `#${v.id}` })),
  ];

  const state = {
    plantilla_id: prePlantillaId ? String(prePlantillaId) : '',
    producto_id: '',
    nombre: '',
    referencia: '',
    activa: true,
    notas: '',
  };

  const fields = [
    {
      name: 'plantilla_id',
      label: 'Producto',
      type: 'select',
      required: true,
      options: [
        { value: '', label: 'Seleccionar producto...' },
        ...plantillas.map(p => ({ value: String(p.id), label: p.nombre })),
      ],
    },
    {
      name: 'producto_id',
      label: 'Variante específica',
      type: 'select',
      options: buildVarOpts(prePlantillaId),
    },
    { name: 'nombre', label: 'Nombre de la Receta', type: 'text', required: true, placeholder: 'Ej: Receta Base / Invierno' },
    { name: 'referencia', label: 'Referencia / Código', type: 'text', placeholder: 'Ej: BOM-001' },
    { name: 'activa', label: 'Marcar como receta activa del producto', type: 'checkbox' },
    { name: 'notas', label: 'Notas', type: 'textarea', rows: 3, full: true, placeholder: 'Observaciones técnicas de esta versión de receta...' },
  ];

  mountDetailView(root, {
    breadcrumb: { label: 'Recetas', href: '/recetas' },
    title: 'Nueva Receta Técnica',
    subtitle: 'Luego de crear la receta podrás cargarle los insumos y variantes.',
    kpis: [],
    tabs: [],
    actions: [
      {
        label: 'Crear y Cargar Insumos',
        primary: true,
        onClick: async () => {
          if (!state.plantilla_id || !String(state.nombre || '').trim()) {
            toast('Seleccioná el producto e ingresá el nombre de la receta', true);
            return;
          }
          try {
            const res = await api('/api/recetas', {
              method: 'POST',
              body: JSON.stringify({
                plantilla_id: Number(state.plantilla_id),
                producto_id: state.producto_id ? Number(state.producto_id) : null,
                nombre: state.nombre,
                referencia: state.referencia,
                activa: Boolean(state.activa),
                notas: state.notas,
              }),
            });
            toast('Receta creada');
            navigate(`/recetas/${res.id}`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
    ],
    mainHtml: '<div class="ve-doc-sheet"><div id="receta-nueva-fields" class="form-grid"></div></div>',
  });

  const host = root.querySelector('#receta-nueva-fields');
  mountFormFields(host, fields, state, {
    onChange: (name, val) => {
      if (name === 'plantilla_id') {
        state.producto_id = '';
        const prodSel = host.querySelector('select[name="producto_id"]');
        if (prodSel) {
          prodSel.innerHTML = buildVarOpts(val)
            .map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`)
            .join('');
          prodSel.value = '';
        }
      }
    },
  });
}
