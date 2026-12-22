import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable, renderFilterBar, renderSpreadsheetTable } from '../../../lib/engine/index.js';

export async function renderEdicionMasivaView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const productos = await api('/api/productos?limit=1000').catch((err) => { toast(err.message, true); return []; });
  const lista = (Array.isArray(productos) ? productos : []).filter((p) => Number(p.activo ?? 1) === 1);
  const filtros = { search: '', categoria: '', plantilla_id: '' };
  const seleccion = new Set();
  let ultimaPreview = null;
  let filasPreview = [];

  const categoriasUnicas = [...new Set(lista.map((p) => String(p.categoria || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const plantillasUnicas = [...new Map(lista.filter((p) => p.plantilla_id).map((p) => [String(p.plantilla_id), p.plantilla_nombre || p.nombre])).entries()];

  const filtrados = () => lista.filter((p) => {
    if (filtros.categoria && String(p.categoria || '') !== filtros.categoria) return false;
    if (filtros.plantilla_id && String(p.plantilla_id) !== String(filtros.plantilla_id)) return false;
    if (filtros.search) {
      const q = filtros.search.toLowerCase();
      const texto = `${p.nombre || ''} ${p.sku || ''} ${p.plantilla_nombre || ''} ${p.categoria || ''}`.toLowerCase();
      if (!texto.includes(q)) return false;
    }
    return true;
  });

  const invalidarPreview = () => {
    ultimaPreview = null;
    const btn = root.querySelector('#em-aplicar');
    if (btn) btn.disabled = true;
  };

  const actualizarContador = () => {
    const el = root.querySelector('#em-seleccion-count');
    if (el) el.textContent = `${fmtNum(seleccion.size)} seleccionada(s)`;
  };

  const parseMonto = (txt) => {
    const limpio = String(txt ?? '').replace(/[^0-9,.\-]/g, '').trim();
    if (!limpio) return NaN;
    let normalizado = limpio;
    if (normalizado.includes(',')) normalizado = normalizado.replace(/\./g, '').replace(',', '.');
    else if (/^\-?\d{1,3}(\.\d{3})+$/.test(normalizado)) normalizado = normalizado.replace(/\./g, '');
    return Number(normalizado);
  };
  const formatearMonto = (inp) => {
    const n = parseMonto(inp.value);
    if (Number.isFinite(n) && n >= 0 && String(inp.value).trim() !== '') {
      inp.value = n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
  };

  const payloadActual = () => {
    const body = { producto_ids: [...seleccion], campo: root.querySelector('#em-campo')?.value || 'ambos' };
    const leer = (sel) => root.querySelector(sel)?.value;
    if (leer('#em-modo') === 'fijo') {
      const precio = leer('#em-precio');
      const costo = leer('#em-costo');
      if (precio !== '' && precio !== undefined && body.campo !== 'costo') body.precio = parseMonto(precio);
      if (costo !== '' && costo !== undefined && body.campo !== 'precio') body.costo = parseMonto(costo);
    } else {
      const porcentaje = leer('#em-porcentaje');
      if (porcentaje !== '' && porcentaje !== undefined) body.porcentaje = Number(porcentaje);
    }
    return body;
  };

  const filasDesdePreview = () => filasPreview.map((f) => ({
    producto_id: Number(f.producto_id),
    precio_nuevo: Number(f.precio_nuevo || 0),
    costo_nuevo: Number(f.costo_nuevo || 0),
  }));

  const dibujarTabla = () => {
    renderDataTable(root.querySelector('#em-tabla-host'), {
      rows: filtrados(),
      emptyText: 'Sin productos para estos filtros.',
      preselectedIds: [...seleccion],
      onSelectionChange: (ids) => {
        seleccion.clear();
        for (const id of ids) seleccion.add(Number(id));
        invalidarPreview();
        actualizarContador();
      },
      columns: [
        { label: 'SKU', render: (r) => esc(r.sku || '—') },
        { label: 'Producto', render: (r) => esc(r.nombre || '') },
        { label: 'Ítem', render: (r) => esc(r.plantilla_nombre || '—') },
        { label: 'Categoría', render: (r) => esc(r.categoria || '—') },
        { label: 'Precio actual', align: 'right', render: (r) => fmtMoney(r.precio || 0) },
        { label: 'Costo actual', align: 'right', render: (r) => fmtMoney(r.costo || 0) },
      ],
    });
    actualizarContador();
  };

  mountPageView(root, {
    title: 'Edición masiva de precios',
    subtitle: 'Previsualizá el cambio antes de aplicar: la vista previa no guarda nada. Al aplicar, cada precio queda en el historial.',
    bodyHtml: `
      <div class="card mb-md">
        <div class="card-header"><div><h2>Productos</h2><p class="muted text-sm">Tildá las variantes a ajustar. <span id="em-seleccion-count"></span></p></div></div>
        <div class="card-body">
          <div id="em-filterbar"></div>
          <div class="form-grid">
            <label><span>Campo a ajustar</span>
              <select id="em-campo">
                <option value="ambos">Precio y costo</option>
                <option value="precio">Solo precio</option>
                <option value="costo">Solo costo</option>
              </select>
            </label>
            <label><span>Modo de ajuste</span>
              <select id="em-modo">
                <option value="porcentaje">Porcentaje</option>
                <option value="fijo">Importe fijo</option>
              </select>
            </label>
            <label id="em-campo-porcentaje"><span>Porcentaje de ajuste</span><input type="number" id="em-porcentaje" step="0.1" placeholder="Ej: 10 o -5" /></label>
            <label id="em-campo-precio" hidden><span>Precio nuevo fijo</span><input type="text" inputmode="decimal" id="em-precio" data-em-monto placeholder="Ej: 1.500,00" /></label>
            <label id="em-campo-costo" hidden><span>Costo nuevo fijo</span><input type="text" inputmode="decimal" id="em-costo" data-em-monto placeholder="Ej: 800,00" /></label>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary" id="em-preview">Previsualizar</button>
            <button type="button" class="btn btn-primary" id="em-aplicar" disabled>Aplicar cambios</button>
          </div>
          <p class="muted text-sm">La primera columna tilda filas: con Shift+clic seleccionás un rango, y el checkbox del encabezado tilda todo lo filtrado.</p>
        </div>
        <div id="em-tabla-host"></div>
      </div>
      <div class="card">
        <div class="card-header"><h2>Vista previa</h2></div>
        <div id="em-preview-host"><div class="card-body"><p class="muted">Todavía no hay vista previa.</p></div></div>
      </div>
    `,
    onAfterMount: () => {
      renderFilterBar(root.querySelector('#em-filterbar'), {
        searchValue: filtros.search,
        searchPlaceholder: 'Buscar por producto, SKU, ítem o categoría...',
        filters: [
          {
            name: 'categoria', label: 'Categoría', value: filtros.categoria,
            options: [{ value: '', label: 'Todas las categorías' }, ...categoriasUnicas.map((c) => ({ value: c, label: c }))],
          },
          {
            name: 'plantilla_id', label: 'Ítem', value: filtros.plantilla_id,
            options: [{ value: '', label: 'Todos los ítems' }, ...plantillasUnicas.map(([id, nombre]) => ({ value: id, label: nombre }))],
          },
        ],
        onChange: (st) => {
          filtros.search = st.search || '';
          filtros.categoria = st.categoria ?? '';
          filtros.plantilla_id = st.plantilla_id ?? '';
          invalidarPreview();
          dibujarTabla();
        },
      });
      dibujarTabla();
      const selModo = root.querySelector('#em-modo');
      const selCampo = root.querySelector('#em-campo');
      const aplicarVisibilidad = () => {
        const fijo = selModo?.value === 'fijo';
        const campo = selCampo?.value || 'ambos';
        const campoPct = root.querySelector('#em-campo-porcentaje');
        const campoPrecio = root.querySelector('#em-campo-precio');
        const campoCosto = root.querySelector('#em-campo-costo');
        if (campoPct) campoPct.hidden = fijo;
        if (campoPrecio) campoPrecio.hidden = !fijo || campo === 'costo';
        if (campoCosto) campoCosto.hidden = !fijo || campo === 'precio';
        try {
          localStorage.setItem('em_modo', selModo?.value || 'porcentaje');
          localStorage.setItem('em_campo', campo);
        } catch { /* sin persistencia */ }
        invalidarPreview();
      };
      try {
        const modoGuardado = localStorage.getItem('em_modo');
        if (selModo && (modoGuardado === 'fijo' || modoGuardado === 'porcentaje')) selModo.value = modoGuardado;
        const campoGuardado = localStorage.getItem('em_campo');
        if (selCampo && ['ambos', 'precio', 'costo'].includes(campoGuardado)) selCampo.value = campoGuardado;
      } catch { /* sin persistencia */ }
      aplicarVisibilidad();
      selModo?.addEventListener('change', aplicarVisibilidad);
      selCampo?.addEventListener('change', aplicarVisibilidad);
      root.addEventListener('focusout', (e) => {
        const inp = e.target.closest?.('[data-em-monto], [data-em-precio-nuevo], [data-em-costo-nuevo]');
        if (inp) formatearMonto(inp);
      });
      root.querySelector('#em-preview')?.addEventListener('click', async () => {
        if (!seleccion.size) { toast('Seleccioná al menos un producto.', 'warn'); return; }
        const bodyPrev = payloadActual();
        if (bodyPrev.porcentaje === undefined && bodyPrev.precio === undefined && bodyPrev.costo === undefined) {
          toast(root.querySelector('#em-modo')?.value === 'fijo'
            ? 'Cargá el precio nuevo, el costo nuevo o ambos.'
            : 'Cargá el porcentaje de ajuste.', 'warn');
          return;
        }
        if (bodyPrev.porcentaje !== undefined && !(bodyPrev.porcentaje > -100)) { toast('El porcentaje no puede bajar de -100%.', 'warn'); return; }
        if (bodyPrev.precio !== undefined && !(bodyPrev.precio >= 0)) { toast('El precio nuevo no puede ser negativo.', 'warn'); return; }
        if (bodyPrev.costo !== undefined && !(bodyPrev.costo >= 0)) { toast('El costo nuevo no puede ser negativo.', 'warn'); return; }
        try {
          ultimaPreview = await api('/api/productos/edicion-masiva/preview', { method: 'POST', body: payloadActual() });
          filasPreview = (ultimaPreview.filas || []).map((f) => ({ ...f }));
          renderSpreadsheetTable(root.querySelector('#em-preview-host'), {
            rows: filasPreview,
            emptyText: 'Sin filas para previsualizar.',
            getRowId: (r) => r.producto_id,
            onCellChange: ({ row, key, value }) => { row[key] = Number(value) || 0; },
            columns: [
              { key: 'sku', label: 'SKU', type: 'readonly', render: (r) => esc(r.sku || '—') },
              { key: 'nombre', label: 'Producto', type: 'readonly', render: (r) => esc(r.nombre || '') },
              { key: 'precio_actual', label: 'Precio actual', type: 'readonly', align: 'right', render: (r) => fmtMoney(r.precio_actual || 0) },
              { key: 'precio_nuevo', label: 'Precio nuevo', type: 'number', align: 'right', step: 0.01, min: 0, render: (r) => `<strong>${fmtMoney(r.precio_nuevo || 0)}</strong>` },
              { key: 'costo_actual', label: 'Costo actual', type: 'readonly', align: 'right', render: (r) => fmtMoney(r.costo_actual || 0) },
              { key: 'costo_nuevo', label: 'Costo nuevo', type: 'number', align: 'right', step: 0.01, min: 0, render: (r) => `<strong>${fmtMoney(r.costo_nuevo || 0)}</strong>` },
            ],
          });
          const btn = root.querySelector('#em-aplicar');
          if (btn) btn.disabled = !(ultimaPreview.filas || []).length;
        } catch (err) { toast(err.message, true); }
      });
      root.querySelector('#em-aplicar')?.addEventListener('click', async () => {
        if (!ultimaPreview) return;
        try {
          const res = await api('/api/productos/edicion-masiva/aplicar', { method: 'POST', body: { filas: filasDesdePreview() } });
          toast(`Precios actualizados en ${fmtNum(res.aplicados || 0)} producto(s)`);
          await renderEdicionMasivaView();
        } catch (err) { toast(err.message, true); }
      });
    },
  });
}
