import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable } from '../../../lib/engine/index.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { descargarDesdeApi } from '../../../lib/download.js';

const fmtPct = (n) => `${fmtNum(Number(n || 0), 1)} %`;

export async function renderMargenConsolidadoView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const filtros = { agrupar: 'producto', desde: '', hasta: '' };

  const draw = async () => {
    const qs = new URLSearchParams({ agrupar: filtros.agrupar });
    if (filtros.desde) qs.set('desde', filtros.desde);
    if (filtros.hasta) qs.set('hasta', filtros.hasta);
    const data = await api(`/api/reportes/margen-consolidado?${qs}`).catch((err) => { toast(err.message, true); return null; });
    const filas = data?.filas || [];
    const totales = data?.totales || {};

    mountPageView(root, {
      title: 'Margen consolidado',
      subtitle: 'Ingresos de ventas confirmadas menos CMV y cargos de canal estimados por configuración.',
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
            <div class="mb-sm">
              <label for="margen-f-agrupar">Agrupar por</label>
              <select id="margen-f-agrupar" class="input">
                <option value="producto" ${filtros.agrupar === 'producto' ? 'selected' : ''}>Producto</option>
                <option value="canal" ${filtros.agrupar === 'canal' ? 'selected' : ''}>Canal</option>
                <option value="vendedor" ${filtros.agrupar === 'vendedor' ? 'selected' : ''}>Vendedor</option>
              </select>
              <label for="margen-f-desde">Desde</label>
              <input type="date" id="margen-f-desde" class="input" value="${esc(filtros.desde || '')}">
              <label for="margen-f-hasta">Hasta</label>
              <input type="date" id="margen-f-hasta" class="input" value="${esc(filtros.hasta || '')}">
              <button type="button" class="btn btn-secondary btn-sm" id="margen-aplicar">Aplicar</button>
              <button type="button" class="btn btn-sm" id="margen-pdf">Imprimir PDF</button>
              <button type="button" class="btn btn-sm" id="margen-csv">Exportar CSV</button>
            </div>
            <div id="margen-table"></div>
          </div>`,
        onMount: (panel) => {
          panel.querySelector('#margen-pdf')?.addEventListener('click', () => {
            const qs2 = new URLSearchParams({ agrupar: filtros.agrupar });
            if (filtros.desde) qs2.set('desde', filtros.desde);
            if (filtros.hasta) qs2.set('hasta', filtros.hasta);
            openPdfFromGetEndpoint(`/api/print/margen-consolidado/pdf?${qs2.toString()}`);
          });
          panel.querySelector('#margen-csv')?.addEventListener('click', async () => {
            try {
              const qs2 = new URLSearchParams({ agrupar: filtros.agrupar });
              if (filtros.desde) qs2.set('desde', filtros.desde);
              if (filtros.hasta) qs2.set('hasta', filtros.hasta);
              await descargarDesdeApi(`/api/reportes/margen-consolidado/csv?${qs2.toString()}`, 'margen-consolidado.csv');
            } catch (err) { toast(err.message, true); }
          });
          panel.querySelector('#margen-aplicar')?.addEventListener('click', () => {
            filtros.agrupar = panel.querySelector('#margen-f-agrupar')?.value || 'producto';
            filtros.desde = panel.querySelector('#margen-f-desde')?.value || '';
            filtros.hasta = panel.querySelector('#margen-f-hasta')?.value || '';
            draw();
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
