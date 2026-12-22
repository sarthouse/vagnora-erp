import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable } from '../../../lib/engine/index.js';

export async function renderEdicionMasivaView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const productos = await api('/api/productos?limit=1000').catch((err) => { toast(err.message, true); return []; });
  const lista = (Array.isArray(productos) ? productos : []).filter((p) => Number(p.activo ?? 1) === 1);
  let ultimaPreview = null;

  const seleccionados = () => [...root.querySelectorAll('[data-em-check]:checked')].map((el) => Number(el.value)).filter(Boolean);
  const payloadActual = () => {
    const porcentaje = root.querySelector('#em-porcentaje')?.value;
    const precio = root.querySelector('#em-precio')?.value;
    const body = { producto_ids: seleccionados() };
    if (precio !== '' && precio !== undefined) body.precio = Number(precio);
    else if (porcentaje !== '' && porcentaje !== undefined) body.porcentaje = Number(porcentaje);
    return body;
  };

  mountPageView(root, {
    title: 'Edición masiva de precios',
    subtitle: 'Previsualizá el cambio antes de aplicar: la vista previa no guarda nada. Al aplicar, cada precio queda en el historial.',
    bodyHtml: `
      <div class="card mb-md">
        <div class="card-header"><div><h2>Productos</h2><p class="muted text-sm">Tildá las variantes a ajustar (${fmtNum(lista.length)} productos).</p></div></div>
        <div class="card-body">
          <div class="form-grid">
            <label><span>Precio nuevo para todos (o usá el porcentaje)</span><input type="number" id="em-precio" min="0" step="0.01" placeholder="Ej: 1500" /></label>
            <label><span>O porcentaje de ajuste</span><input type="number" id="em-porcentaje" step="0.1" placeholder="Ej: 10 o -5" /></label>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary" id="em-preview">Previsualizar</button>
            <button type="button" class="btn btn-primary" id="em-aplicar" disabled>Aplicar cambios</button>
          </div>
        </div>
        <div id="em-tabla-host"></div>
      </div>
      <div class="card">
        <div class="card-header"><h2>Vista previa</h2></div>
        <div id="em-preview-host"><div class="card-body"><p class="muted">Todavía no hay vista previa.</p></div></div>
      </div>
    `,
    onAfterMount: () => {
      const host = root.querySelector('#em-tabla-host');
      renderDataTable(host, {
        rows: lista,
        emptyText: 'Sin productos activos.',
        selectable: false,
        columns: [
          { label: '', render: (r) => `<input type="checkbox" data-em-check value="${esc(r.id)}" aria-label="Seleccionar ${esc(r.nombre || '')}" />` },
          { label: 'Producto', render: (r) => esc(r.nombre || '') },
          { label: 'SKU', render: (r) => esc(r.sku || '—') },
          { label: 'Precio actual', align: 'right', render: (r) => fmtMoney(r.precio || 0) },
        ],
      });
      root.querySelector('#em-tabla-host')?.addEventListener('change', () => {
        ultimaPreview = null;
        const btn = root.querySelector('#em-aplicar');
        if (btn) btn.disabled = true;
      });
      root.querySelector('#em-preview')?.addEventListener('click', async () => {
        try {
          ultimaPreview = await api('/api/productos/edicion-masiva/preview', { method: 'POST', body: payloadActual() });
          renderDataTable(root.querySelector('#em-preview-host'), {
            rows: ultimaPreview.filas || [],
            emptyText: 'Sin filas para previsualizar.',
            selectable: false,
            columns: [
              { label: 'Producto', render: (r) => esc(r.nombre || '') },
              { label: 'SKU', render: (r) => esc(r.sku || '—') },
              { label: 'Precio actual', align: 'right', render: (r) => fmtMoney(r.precio_actual || 0) },
              { label: 'Precio nuevo', align: 'right', render: (r) => `<strong>${fmtMoney(r.precio_nuevo || 0)}</strong>` },
            ],
          });
          const btn = root.querySelector('#em-aplicar');
          if (btn) btn.disabled = !(ultimaPreview.filas || []).length;
        } catch (err) { toast(err.message, true); }
      });
      root.querySelector('#em-aplicar')?.addEventListener('click', async () => {
        if (!ultimaPreview) return;
        try {
          const res = await api('/api/productos/edicion-masiva/aplicar', { method: 'POST', body: payloadActual() });
          toast(`Precios actualizados en ${fmtNum(res.aplicados || 0)} producto(s)`);
          await renderEdicionMasivaView();
        } catch (err) { toast(err.message, true); }
      });
    },
  });
}
