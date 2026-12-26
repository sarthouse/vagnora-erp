import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable, renderViewSwitcher, persistedViewMode, savePersistedViewMode } from '../../../lib/engine/index.js';
import { copiarTablaComoImagen } from '../../../lib/copyTableImage.js';

export async function renderCuadroStockView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const data = await api('/api/inventario/cuadro-stock').catch((err) => {
    toast(err.message, true);
    return null;
  });
  const categorias = data?.categorias || [];
  const matrices = data?.matrices || [];
  let modo = persistedViewMode('ve_view_mode:cuadro_stock', [
    { id: 'lista' }, { id: 'matriz' },
  ], 'lista');
  let mostrarCamino = true;
  let mostrarPreventa = false;
  try {
    mostrarCamino = localStorage.getItem('cuadro_mostrar_camino') !== '0';
    mostrarPreventa = localStorage.getItem('cuadro_mostrar_preventa') === '1';
  } catch { /* sin persistencia */ }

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

  const claseCelda = (celda) => {
    const disp = Number(celda?.disponible || 0);
    if (disp <= 0) return 'stock-cell-out';
    const min = Number(celda?.stock_minimo || 0);
    if (min > 0 && disp <= min) return 'stock-cell-low';
    return 'stock-cell-ok';
  };

  const renderMatriz = (hostEl, matriz) => {
    if (!hostEl) return;
    const cols = matriz.talles || [];
    const totalesCol = Object.fromEntries(cols.map((t) => [t, 0]));
    const filas = (matriz.filas || []).map((fila) => {
      const out = { etiqueta: fila.etiqueta, total: fila.total, esTotal: false };
      for (const talle of cols) {
        const celda = fila.celdas?.[talle] || null;
        out[`t_${talle}`] = celda;
        if (celda) totalesCol[talle] += Number(celda.disponible || 0);
      }
      return out;
    });
    filas.push({
      etiqueta: 'Total por variante',
      esTotal: true,
      total: matriz.total_fisico || 0,
      ...Object.fromEntries(cols.map((t) => [`t_${t}`, { disponible: totalesCol[t], esTotalCol: true }])),
    });
    renderDataTable(hostEl, {
      rows: filas,
      emptyText: 'Sin filas para esta escala.',
      selectable: false,
      columns: [
        { label: 'Producto', render: (r) => r.esTotal ? `<strong>${esc(r.etiqueta)}</strong>` : esc(r.etiqueta) },
        ...cols.map((talle) => ({
          label: String(talle),
          align: 'center',
          render: (r) => {
            const celda = r[`t_${talle}`];
            if (!celda) return '<span class="muted">—</span>';
            if (celda.esTotalCol) return `<strong>${fmtNum(celda.disponible || 0)}</strong>`;
            const subCamino = mostrarCamino && Number(celda.en_camino || 0) > 0
              ? `<span class="stock-cell-tr">+${fmtNum(celda.en_camino)} en camino</span>` : '';
            const subPreventa = mostrarPreventa && Number(celda.tope_preventa || 0) > 0
              ? `<span class="stock-cell-tr">+${fmtNum(celda.tope_preventa)} prev.</span>` : '';
            return `<div class="stock-cell ${claseCelda(celda)}">${fmtNum(celda.disponible)}${subCamino}${subPreventa}</div>`;
          },
        })),
        { label: 'Total', align: 'right', render: (r) => `<strong>${fmtNum(r.total || 0)}</strong>` },
      ],
    });
  };

  const dibujarMatrices = () => {
    const host = root.querySelector('#cuadro-matriz-host');
    if (!host) return;
    host.innerHTML = matrices.length ? matrices.map((matriz, idx) => `
      <div class="card mb-md">
        <div class="card-header">
          <div><h2>${esc(matriz.categoria)} <span class="muted text-sm">(${esc(matriz.eje === 'Único' ? 'Talle único' : `Talles ${esc(matriz.talles[0] || '')}–${esc(matriz.talles[matriz.talles.length - 1] || '')}`)})</span></h2></div>
          <span class="muted text-sm">Total físico: ${fmtNum(matriz.total_fisico || 0)}</span>
        </div>
        <div class="card-body">
          <div class="actions mb-md">
            <label class="switch-field"><input type="checkbox" data-cuadro-camino ${mostrarCamino ? 'checked' : ''} /><span>Mostrar en camino</span></label>
            <label class="switch-field"><input type="checkbox" data-cuadro-preventa ${mostrarPreventa ? 'checked' : ''} /><span>Mostrar tope de preventa</span></label>
            <button type="button" class="btn btn-secondary" data-cuadro-matriz-img="${idx}">Copiar como imagen</button>
          </div>
          <div id="cuadro-matriz-${idx}"></div>
          <p class="muted text-sm mt-sm">Verde: con stock · Amarillo: en o bajo el mínimo · Rojo: agotado</p>
        </div>
      </div>
    `).join('') : '<div class="card"><div class="card-body"><p class="muted">Sin variantes para mostrar como matriz.</p></div></div>';
    matrices.forEach((matriz, idx) => renderMatriz(host.querySelector(`#cuadro-matriz-${idx}`), matriz));
    host.querySelectorAll('[data-cuadro-camino]').forEach((chk) => {
      chk.addEventListener('change', () => {
        mostrarCamino = chk.checked;
        try { localStorage.setItem('cuadro_mostrar_camino', mostrarCamino ? '1' : '0'); } catch { /* sin persistencia */ }
        dibujarMatrices();
      });
    });
    host.querySelectorAll('[data-cuadro-preventa]').forEach((chk) => {
      chk.addEventListener('change', () => {
        mostrarPreventa = chk.checked;
        try { localStorage.setItem('cuadro_mostrar_preventa', mostrarPreventa ? '1' : '0'); } catch { /* sin persistencia */ }
        dibujarMatrices();
      });
    });
    host.querySelectorAll('[data-cuadro-matriz-img]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const matriz = matrices[Number(btn.dataset.cuadroMatrizImg)];
        if (!matriz) return;
        try {
          const columnas = [
            { key: 'producto', label: 'Producto', ancho: 280 },
            ...matriz.talles.map((t) => ({ key: `t_${t}`, label: String(t), ancho: 90, align: 'right', num: true })),
            { key: 'total', label: 'Total', ancho: 100, align: 'right', num: true },
          ];
          const filasImg = matriz.filas.map((fila) => {
            const out = { producto: fila.etiqueta, total: fila.total };
            for (const t of matriz.talles) out[`t_${t}`] = fila.celdas?.[t]?.disponible ?? 0;
            return out;
          });
          const res = await copiarTablaComoImagen({
            titulo: `Stock — ${matriz.categoria} (${matriz.talles[0] || ''} a ${matriz.talles[matriz.talles.length - 1] || ''})`,
            subtitulo: 'Unidades disponibles por variante',
            columnas,
            filas: filasImg,
            nombreArchivo: `cuadro-stock-matriz-${String(matriz.categoria).toLowerCase().replace(/[^a-z0-9]+/gi, '-')}.png`,
          });
          toast(res === 'copiada' ? 'Imagen copiada al portapapeles' : 'Imagen descargada');
        } catch (err) { toast(err.message || 'No se pudo copiar la imagen', true); }
      });
    });
  };

  mountPageView(root, {
    title: 'Cuadro de stock',
    subtitle: data
      ? `${categorias.length} categorías · ${fmtNum(data.items_total || 0)} ítems · ${fmtNum(data.variantes_total || 0)} variantes · ${fmtNum(data.total_general || 0)} unidades disponibles`
      : 'Resumen de existencias por categoría, ítem y variante.',
    actions: [{ html: '<div id="cuadro-switch"></div>' }],
    kpis: categorias.length ? [
      { label: 'Unidades disponibles', value: fmtNum(data.total_general || 0), tone: 'accent' },
      { label: 'Ítems', value: fmtNum(data.items_total || 0) },
      { label: 'Variantes con existencias', value: fmtNum(data.variantes_total || 0) },
      { label: 'Categorías', value: fmtNum(categorias.length) },
    ] : [],
    bodyHtml: data ? (categorias.length ? `
      <div id="cuadro-lista-host">
      ${categorias.map((cat, idx) => `
      <div class="card mb-md">
        <div class="card-header">
          <div><h2>${esc(cat.categoria)}</h2><p class="muted text-sm">${fmtNum(cat.items.length)} ítems · ${fmtNum(cat.variantes_total)} variantes · ${fmtNum(cat.total)} unidades disponibles</p></div>
          <button type="button" class="btn btn-secondary" data-cuadro-img="${idx}">Copiar como imagen</button>
        </div>
        <div id="cuadro-cat-${idx}"></div>
      </div>
      `).join('')}
      </div>
      <div id="cuadro-matriz-host"></div>
    ` : `
      <div class="card"><div class="card-body"><p class="muted">No hay productos con existencias para mostrar.</p></div></div>
    `) : `
      <div class="card"><div class="card-body"><p class="muted">No se pudo cargar el cuadro de stock.</p></div></div>
    `,
    onAfterMount: () => {
      const aplicarModo = () => {
        const esMatriz = modo === 'matriz';
        root.querySelector('#cuadro-lista-host')?.toggleAttribute('hidden', esMatriz);
        root.querySelector('#cuadro-matriz-host')?.toggleAttribute('hidden', !esMatriz);
        if (esMatriz) dibujarMatrices();
      };
      renderViewSwitcher(root.querySelector('#cuadro-switch'), {
        active: modo,
        modes: [
          { id: 'lista', label: 'Lista' },
          { id: 'matriz', label: 'Matriz por talles' },
        ],
        onChange: (modeId) => {
          modo = modeId;
          savePersistedViewMode('ve_view_mode:cuadro_stock', modeId);
          aplicarModo();
        },
      });
      aplicarModo();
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
