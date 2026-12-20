import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable, renderFilterBar } from '../../../lib/engine/index.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { descargarDesdeApi } from '../../../lib/download.js';

const fmtPct = (n) => `${fmtNum(Number(n || 0), 1)} %`;

export async function renderMargenConsolidadoView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const filtros = { busqueda: '', agrupar: 'producto', desde: '', hasta: '' };

  const draw = async () => {
    const qs = new URLSearchParams({ agrupar: filtros.agrupar });
    if (filtros.desde) qs.set('desde', filtros.desde);
    if (filtros.hasta) qs.set('hasta', filtros.hasta);
    const data = await api(`/api/reportes/margen-consolidado?${qs}`).catch((err) => { toast(err.message, true); return null; });
    let filas = data?.filas || [];
    if (filtros.busqueda) {
      const q = filtros.busqueda.toLowerCase();
      filas = filas.filter((r) => [r.producto_nombre, r.canal, r.vendedor_nombre].filter(Boolean).join(' ').toLowerCase().includes(q));
    }
    const totales = data?.totales || {};

    mountPageView(root, {
      title: 'Margen consolidado',
      subtitle: 'Ingresos de ventas confirmadas menos CMV y cargos de canal estimados por configuración.',
      actions: [
        { label: 'Imprimir PDF', onClick: () => {
          const qs2 = new URLSearchParams({ agrupar: filtros.agrupar });
          if (filtros.desde) qs2.set('desde', filtros.desde);
          if (filtros.hasta) qs2.set('hasta', filtros.hasta);
          openPdfFromGetEndpoint(`/api/print/margen-consolidado/pdf?${qs2.toString()}`);
        } },
        { label: 'Exportar CSV', onClick: async () => {
          try {
            const qs2 = new URLSearchParams({ agrupar: filtros.agrupar });
            if (filtros.desde) qs2.set('desde', filtros.desde);
            if (filtros.hasta) qs2.set('hasta', filtros.hasta);
            await descargarDesdeApi(`/api/reportes/margen-consolidado/csv?${qs2.toString()}`, 'margen-consolidado.csv');
          } catch (err) { toast(err.message, true); }
        } },
      ],
      kpis: [
        { label: 'Ingresos netos', value: fmtMoney(totales.ingresos || 0) },
        { label: 'CMV', value: fmtMoney(totales.cmv || 0) },
        { label: 'Cargos de canal', value: fmtMoney(totales.cargos_canal || 0) },
        { label: 'Margen neto', value: `${fmtMoney(totales.margen_neto || 0)} (${fmtPct(totales.margen_pct)})`, tone: (totales.margen_neto || 0) >= 0 ? 'ok' : 'danger' },
      ],
      tabs: [{
        id: 'margen',
        label: 'Margen por ' + (filtros.agrupar === 'canal' ? 'canal' : filtros.agrupar === 'vendedor' ? 'vendedor' : 'producto'),
        badge: filas.length,
        html: `
          <div class="card">
            <div id="margen-filtros"></div>
            <div id="margen-table"></div>
          </div>`,
        onMount: (panel) => {
          renderFilterBar(panel.querySelector('#margen-filtros'), {
            searchValue: filtros.busqueda,
            searchPlaceholder: 'Buscar por producto, canal o vendedor...',
            filters: [{
              name: 'agrupar', value: filtros.agrupar,
              options: [
                { value: 'producto', label: 'Por producto' },
                { value: 'canal', label: 'Por canal' },
                { value: 'vendedor', label: 'Por vendedor' },
              ],
            }],
            dateRange: { from: filtros.desde, to: filtros.hasta },
            onChange: (st) => {
              filtros.busqueda = st.search || '';
              filtros.agrupar = st.agrupar || 'producto';
              filtros.desde = st.from || '';
              filtros.hasta = st.to || '';
              draw();
            },
          });
          renderDataTable(panel.querySelector('#margen-table'), {
            rows: filas,
            emptyText: 'Sin ventas confirmadas en el rango elegido.',
            columns: [
              filtros.agrupar === 'vendedor'
                ? { label: 'Vendedor', render: (r) => esc(r.vendedor_nombre || 'Sin vendedor') }
                : filtros.agrupar === 'canal'
                  ? { label: 'Canal', render: (r) => esc(r.canal || 'directo') }
                  : { label: 'Producto', render: (r) => esc(r.producto_nombre || 'Sin producto') },
              { label: 'Ingresos', align: 'right', render: (r) => fmtMoney(r.ingresos) },
              { label: 'CMV', align: 'right', render: (r) => fmtMoney(r.cmv) },
              { label: 'Cargos de canal', align: 'right', render: (r) => fmtMoney(r.cargos_canal) },
              { label: 'Margen neto', align: 'right', render: (r) => `<strong>${fmtMoney(r.margen_neto)}</strong>` },
              { label: '% margen', align: 'right', render: (r) => esc(fmtPct(r.margen_pct)) },
            ],
          });
        },
      }],
    });
  };

  await draw();
}
