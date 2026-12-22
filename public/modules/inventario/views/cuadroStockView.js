import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable } from '../../../lib/engine/index.js';
import { copiarTablaComoImagen } from '../../../lib/copyTableImage.js';

export async function renderCuadroStockView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const data = await api('/api/inventario/cuadro-stock').catch((err) => {
    toast(err.message, true);
    return null;
  });
  const categorias = data?.categorias || [];

  const filasDeCategoria = (cat) => {
    const filas = [];
    for (const item of cat.items || []) {
      item.variantes.forEach((v, i) => {
        filas.push({
          item: i === 0 ? item.item : '',
          variante: `${v.nombre}${v.sku ? ` (${v.sku})` : ''}`,
          disponible: v.disponible,
          esTotal: false,
        });
      });
      filas.push({
        item: `${item.item} — Total`,
        variante: '',
        disponible: item.total,
        esTotal: true,
      });
    }
    return filas;
  };

  mountPageView(root, {
    title: 'Cuadro de stock',
    subtitle: data
      ? `${categorias.length} categorías · ${fmtNum(data.items_total || 0)} ítems · ${fmtNum(data.variantes_total || 0)} variantes · ${fmtNum(data.total_general || 0)} unidades disponibles`
      : 'Resumen de existencias por categoría, ítem y variante.',
    kpis: categorias.length ? [
      { label: 'Unidades disponibles', value: fmtNum(data.total_general || 0), tone: 'accent' },
      { label: 'Ítems', value: fmtNum(data.items_total || 0) },
      { label: 'Variantes con existencias', value: fmtNum(data.variantes_total || 0) },
      { label: 'Categorías', value: fmtNum(categorias.length) },
    ] : [],
    bodyHtml: data ? (categorias.length ? categorias.map((cat, idx) => `
      <div class="card mb-md">
        <div class="card-header">
          <div><h2>${esc(cat.categoria)}</h2><p class="muted text-sm">${fmtNum(cat.items.length)} ítems · ${fmtNum(cat.variantes_total)} variantes · ${fmtNum(cat.total)} unidades disponibles</p></div>
          <button type="button" class="btn btn-secondary" data-cuadro-img="${idx}">Copiar como imagen</button>
        </div>
        <div id="cuadro-cat-${idx}"></div>
      </div>
    `).join('') : `
      <div class="card"><div class="card-body"><p class="muted">No hay productos con existencias para mostrar.</p></div></div>
    `) : `
      <div class="card"><div class="card-body"><p class="muted">No se pudo cargar el cuadro de stock.</p></div></div>
    `,
    onAfterMount: () => {
      categorias.forEach((cat, idx) => {
        const host = root.querySelector(`#cuadro-cat-${idx}`);
        if (!host) return;
        renderDataTable(host, {
          rows: filasDeCategoria(cat),
          selectable: false,
          emptyText: 'Sin existencias en esta categoría.',
          columns: [
            { label: 'Ítem', render: (r) => r.esTotal ? `<strong>${esc(r.item)}</strong>` : esc(r.item) },
            { label: 'Variante', render: (r) => r.esTotal ? '' : esc(r.variante) },
            {
              label: 'Disponible', align: 'right', nowrap: true,
              render: (r) => r.esTotal
                ? `<strong>${fmtNum(r.disponible)}</strong>`
                : (Number(r.disponible) <= 0 ? `<span class="muted">${fmtNum(r.disponible)}</span>` : fmtNum(r.disponible)),
            },
            {
              label: 'Total ítem', align: 'right', nowrap: true,
              render: (r) => r.esTotal ? `<strong>${fmtNum(r.disponible)}</strong>` : '',
            },
          ],
        });
        const btn = root.querySelector(`[data-cuadro-img="${idx}"]`);
        btn?.addEventListener('click', async () => {
          try {
            const filasImg = [
              ...filasDeCategoria(cat).map((r) => ({
                item: r.esTotal ? r.item : (r.item || ''),
                variante: r.variante,
                total: r.disponible,
              })),
              { item: `Total ${cat.categoria}`, variante: '', total: cat.total },
            ];
            const res = await copiarTablaComoImagen({
              titulo: `Stock — ${cat.categoria}`,
              subtitulo: `${fmtNum(cat.items.length)} ítems · ${fmtNum(cat.variantes_total)} variantes · ${fmtNum(cat.total)} unidades disponibles`,
              columnas: [
                { key: 'item', label: 'Ítem', ancho: 250 },
                { key: 'variante', label: 'Variante', ancho: 310 },
                { key: 'total', label: 'Total', ancho: 110, align: 'right', num: true },
              ],
              filas: filasImg,
              nombreArchivo: `cuadro-stock-${String(cat.categoria).toLowerCase().replace(/[^a-z0-9]+/gi, '-')}.png`,
            });
            toast(res === 'copiada' ? 'Imagen copiada al portapapeles' : 'Imagen descargada');
          } catch (err) {
            toast(err.message || 'No se pudo copiar la imagen', true);
          }
        });
      });
    },
  });
}
