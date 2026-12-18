import { api, toast } from '../../../lib/api.js';
import { TIPOS_PRODUCTO } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtNum, badgeForTipo, exportRowsToCSV, renderActionBtn, columnaModificacion } from '../../../lib/format.js';
import { PLANTILLA_FIELD_LABELS } from '../plantillaFields.js';
import { renderDataTable, renderKpiStrip, renderFilterBar, mountPageView } from '../../../lib/engine/index.js';
import { showConfirmModal } from '../../../lib/engine/index.js';
import { openAjusteStockModal } from '../components/ajusteStockModal.js';
import { fetchCustomFieldDefs, withCustomFieldColumns } from '../../../lib/customFieldsHelper.js';

export async function renderPlantillasView() {
  const root = document.getElementById('app-view');
  const [plantillas, config, pltCfDefs] = await Promise.all([
    api('/api/plantillas'),
    api('/api/config'),
    fetchCustomFieldDefs('producto_plantillas'),
  ]);

  const urlParamsPlt = new URLSearchParams(window.location.search);
  let filterRol = urlParamsPlt.get('rol') || '';
  let filterTipo = urlParamsPlt.get('tipo') || '';
  let filterCat = urlParamsPlt.get('cat') || '';
  let search = urlParamsPlt.get('q') || '';

  const draw = () => {
    const filtered = plantillas.filter(p => {
      if (filterRol === 'fabrica' && !p.se_fabrica) return false;
      if (filterRol === 'compra' && !p.se_compra) return false;
      if (filterRol === 'vende' && !p.se_vende) return false;
      if (filterTipo && p.tipo !== filterTipo) return false;
      if (filterCat && p.categoria !== filterCat) return false;
      if (search) {
        const q = search.toLowerCase();
        const hit = p.nombre.toLowerCase().includes(q)
          || (p.codigo || '').toLowerCase().includes(q)
          || (p.categoria || '').toLowerCase().includes(q)
          || (p.proveedor_nombre || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    mountPageView(root, {
      title: 'Productos',
      subtitle: 'Catálogo unificado de modelos fabricables, insumos, consumibles y servicios con sus variantes.',
      actions: [
        { label: 'Ajustar stock', id: 'btn-pt-ajuste' },
        { label: '+ Nuevo Producto', href: '/plantillas/nueva', primary: true },
      ],
      bodyHtml: `
      <div id="pt-kpis"></div>

      <div class="card">
        <div class="toolbar">
          <div class="pill-group">
            <button type="button" class="pill ${filterRol === '' ? 'active' : ''}" data-rol="">Todos</button>
            <button type="button" class="pill ${filterRol === 'fabrica' ? 'active' : ''}" data-rol="fabrica">Fabricables</button>
            <button type="button" class="pill ${filterRol === 'compra' ? 'active' : ''}" data-rol="compra">Comprables</button>
            <button type="button" class="pill ${filterRol === 'vende' ? 'active' : ''}" data-rol="vende">Vendibles</button>
          </div>
          <div id="pt-filterbar"></div>
        </div>

        <div id="plt-table-wrap"></div>
      </div>
    `,
    });

    {
      const urlPlt = new URL(window.location.href);
      for (const [clave, valor] of [['rol', filterRol], ['tipo', filterTipo], ['cat', filterCat], ['q', search]]) {
        if (valor) urlPlt.searchParams.set(clave, valor);
        else urlPlt.searchParams.delete(clave);
      }
      window.history.replaceState({}, '', urlPlt);
    }

    renderDataTable(root.querySelector('#plt-table-wrap'), {
      rows: filtered,
      tableKey: 'plantillas',
      emptyText: 'No hay plantillas que coincidan con el filtro.',
      exportFilename: `productos_${new Date().toISOString().slice(0, 10)}.csv`,
      groupByOptions: [
        { key: 'categoria', label: 'Categoría', emptyLabel: 'Sin categoría' },
        { key: 'tipo', label: 'Tipo', emptyLabel: 'Sin tipo' },
        { key: 'proveedor_nombre', label: 'Proveedor', emptyLabel: 'Sin proveedor' },
      ],
      // Sin bulk de eliminación a propósito: el borrado es individual y solo
      // para productos sin stock (guarda de la acción por fila).
      columns: [
        ...withCustomFieldColumns('producto_plantillas', [
          {
            label: 'Plantilla',
            render: p => `
              <a href="/plantillas/${p.id}" data-link class="link-primary"><strong>${esc(p.nombre)}</strong></a>
              ${p.codigo ? `<div class="muted sx-978ebc">Cód: ${esc(p.codigo)}</div>` : ''}
            `,
          },
          {
            label: 'Rol',
            render: p => `
              ${p.se_fabrica ? '<span class="badge badge-confirmado">Fabrica</span> ' : ''}
              ${p.se_compra ? '<span class="badge badge-muted">Compra</span> ' : ''}
              ${p.se_vende ? '<span class="badge badge-ok">Vende</span>' : ''}
            `,
          },
          { label: PLANTILLA_FIELD_LABELS.tipo, render: p => badgeForTipo(p.tipo) },
          { label: PLANTILLA_FIELD_LABELS.categoria, render: p => `<span class="badge badge-muted">${esc(p.categoria)}</span>` },
          {
            label: PLANTILLA_FIELD_LABELS.proveedor_id,
            render: p => p.proveedor_id
              ? `<a href="/contactos/${p.proveedor_id}" data-link class="link-primary">${esc(p.proveedor_nombre)}</a>`
              : '<span class="muted">-</span>',
          },
          { label: 'Variantes', align: 'right', render: p => `<span class="badge badge-muted">${p.variantes_count}</span>` },
          {
            label: PLANTILLA_FIELD_LABELS.costo,
            align: 'right',
            render: p => fmtMoney(p.costo_prom ?? ((Number(p.costo_min || 0) + Number(p.costo_max || 0)) / 2)),
          },
          {
            label: PLANTILLA_FIELD_LABELS.precio,
            align: 'right',
            render: p => fmtMoney(p.precio_prom ?? ((Number(p.precio_min || 0) + Number(p.precio_max || 0)) / 2)),
          },
          {
            label: 'Margen',
            align: 'right',
            render: p => {
              const pr = Number(p.precio_prom ?? ((Number(p.precio_min || 0) + Number(p.precio_max || 0)) / 2));
              const ct = Number(p.costo_prom ?? ((Number(p.costo_min || 0) + Number(p.costo_max || 0)) / 2));
              if (pr <= 0) return '<span class="muted">-</span>';
              const pct = ((pr - ct) / pr) * 100;
              return `<span class="badge ${pct >= 20 ? 'badge-ok' : pct > 0 ? 'badge-muted' : 'badge-cancelado'}">${pct.toFixed(0)}%</span>`;
            },
          },
          {
            label: 'Stock Total',
            align: 'right',
            render: p => p.tipo === TIPOS_PRODUCTO.SERVICIO
              ? '<span class="muted">-</span>'
              : `<strong>${fmtNum(p.stock_total)}</strong> <span class="muted">${esc(p.udm)}</span>`,
          },
        ], pltCfDefs),
        columnaModificacion(),
        {
          label: 'Acciones',
          render: p => `
            <div class="actions">
              ${renderActionBtn({ icon: 'view', title: 'Abrir producto', href: `/plantillas/${p.id}` })}
              ${Number(p.stock_total || 0) === 0 ? renderActionBtn({ icon: 'delete', title: 'Eliminar producto', variant: 'danger', attrs: { 'data-del-pt': p.id } }) : ''}
            </div>
          `,
        },
      ],
    });

    root.querySelector('#btn-pt-ajuste')?.addEventListener('click', () => {
      openAjusteStockModal({ onSaved: () => renderPlantillasView() });
    });
    root.querySelectorAll('[data-rol]').forEach(btn => {
      btn.addEventListener('click', () => { filterRol = btn.dataset.rol; draw(); });
    });
    renderFilterBar(root.querySelector('#pt-filterbar'), {
      searchValue: search,
      searchPlaceholder: 'Buscar por nombre, código o proveedor...',
      filters: [
        {
          name: 'tipo',
          value: filterTipo,
          options: [
            { value: '', label: 'Todos los tipos' },
            { value: 'almacenable', label: 'Almacenable' },
            { value: 'consumible', label: 'Consumible' },
            { value: 'servicio', label: 'Servicio' },
          ],
        },
        {
          name: 'cat',
          value: filterCat,
          options: [
            { value: '', label: 'Todas las categorías' },
            ...(config.categorias || []).map(c => {
              const lbl = c.display_name || (c.padre_nombre ? `${c.padre_nombre} / ${c.nombre}` : c.nombre);
              return { value: lbl, label: lbl };
            }),
          ],
        },
      ],
      onChange: (st) => {
        const hadFocus = document.activeElement?.closest('#pt-filterbar')?.classList.contains('ve-search') || document.activeElement?.classList?.contains('ve-search');
        search = st.search;
        filterTipo = st.tipo ?? '';
        filterCat = st.cat ?? '';
        draw();
        if (hadFocus) {
          const sInput = root.querySelector('#pt-filterbar .ve-search');
          if (sInput) {
            sInput.focus();
            try { sInput.setSelectionRange(sInput.value.length, sInput.value.length); } catch { /* ignore */ }
          }
        }
      },
    });

    renderKpiStrip(root.querySelector('#pt-kpis'), [
      { label: 'Fabricables', value: String(plantillas.filter(p => p.se_fabrica).length) },
      { label: 'Comprables', value: String(plantillas.filter(p => p.se_compra).length) },
      { label: 'Vendibles', value: String(plantillas.filter(p => p.se_vende).length), tone: 'success' },
    ]);

    const tableWrap = root.querySelector('#plt-table-wrap');
    tableWrap?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-pt]');
      if (!btn) return;
      if (!(await showConfirmModal('¿Eliminar esta plantilla y sus variantes?'))) return;
      try {
        await api(`/api/plantillas/${btn.dataset.delPt}`, { method: 'DELETE' });
        toast('Plantilla eliminada');
        await renderPlantillasView();
      } catch (err) {
        toast(err.message, true);
      }
    });
  };

  draw();
}
