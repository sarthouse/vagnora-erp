import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtMoney, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable, renderFilterBar, renderKpiStrip } from '../../../lib/engine/index.js';

export async function renderKardexView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const filters = { producto_id: '', desde: '', hasta: '' };
  let productos = [];

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filters.producto_id) qs.set('producto_id', filters.producto_id);
    if (filters.desde) qs.set('desde', filters.desde);
    if (filters.hasta) qs.set('hasta', filters.hasta);
    const qsStr = qs.toString();
    const [kardex, valoracion] = await Promise.all([
      api(`/api/inventario/kardex${qsStr ? `?${qsStr}` : ''}`).catch((err) => { toast(err.message, true); return null; }),
      api('/api/inventario/valoracion').catch(() => null),
    ]);
    const filas = kardex?.filas || [];
    const metodoLabel = valoracion?.metodo === 'promedio' ? 'Promedio ponderado móvil' : 'Por lote';

    mountPageView(root, {
      title: 'Kardex Valorizado',
      subtitle: 'Movimientos de stock con costo unitario y saldo valorizado. El total de existencias se compara contra la cuenta contable de Bienes de Cambio.',
      kpis: [
        { label: 'Método de valuación', value: metodoLabel },
        { label: 'Existencias valorizadas', value: fmtMoney(valoracion?.total_valorizado || 0), tone: 'accent' },
        { label: 'Saldo contable Bienes de Cambio', value: fmtMoney(valoracion?.saldo_contable || 0) },
        { label: 'Diferencia', value: fmtMoney(valoracion?.diferencia || 0), tone: Math.abs(Number(valoracion?.diferencia || 0)) > 0.05 ? 'warn' : 'ok' },
      ],
      bodyHtml: `
        <div class="card">
          <div class="card-header"><h2>Movimientos valorizados</h2></div>
          <div id="kardex-filtros"></div>
          <div id="kardex-table-host"></div>
          <div class="card-body">
            <p class="muted text-sm">Saldo inicial del período: ${fmtNum(kardex?.saldo_inicial?.cantidad || 0)} unidades · ${fmtMoney(kardex?.saldo_inicial?.valor || 0)}. Saldo final: ${fmtNum(kardex?.saldo_final?.cantidad || 0)} unidades · ${fmtMoney(kardex?.saldo_final?.valor || 0)}.</p>
          </div>
        </div>
      `,
      onAfterMount: () => {
        renderFilterBar(root.querySelector('#kardex-filtros'), {
          filters: [
            {
              name: 'producto_id',
              value: filters.producto_id,
              options: [
                { value: '', label: 'Todos los productos' },
                ...productos.map(p => ({ value: String(p.id), label: `${p.sku ? `${p.sku} · ` : ''}${p.nombre || ''}` })),
              ],
            },
          ],
          dateRange: { from: filters.desde, to: filters.hasta },
          onChange: (vals) => {
            Object.assign(filters, { producto_id: vals.producto_id || '', desde: vals.from || '', hasta: vals.to || '' });
            draw();
          },
        });

        renderDataTable(root.querySelector('#kardex-table-host'), {
          tableKey: 'kardex_valorizado',
          rows: filas,
          emptyText: 'Sin movimientos en el filtro elegido.',
          exportFilename: 'kardex-valorizado.csv',
          columns: [
            { key: 'fecha', label: 'Fecha', nowrap: true, render: r => esc(fmtDate(r.fecha) || String(r.fecha || '').slice(0, 10)) },
            { key: 'tipo', label: 'Movimiento', render: r => `<div>${esc(r.tipo || '-')}</div><div class="muted text-sm">${esc(r.lote || '')}${r.nota ? ` · ${esc(r.nota)}` : ''}</div>` },
            { key: 'ubicacion_destino', label: 'Destino', render: r => esc(r.ubicacion_destino || r.ubicacion_origen || '-') },
            { key: 'entrada', label: 'Entrada', align: 'right', render: r => Number(r.entrada || 0) > 0 ? fmtNum(r.entrada) : '<span class="muted">-</span>' },
            { key: 'salida', label: 'Salida', align: 'right', render: r => Number(r.salida || 0) > 0 ? fmtNum(r.salida) : '<span class="muted">-</span>' },
            { key: 'costo_unitario', label: 'Costo u.', align: 'right', render: r => fmtMoney(r.costo_unitario || 0) },
            { key: 'saldo_cantidad', label: 'Saldo cant.', align: 'right', render: r => fmtNum(r.saldo_cantidad || 0) },
            { key: 'saldo_valor', label: 'Saldo valor', align: 'right', render: r => `<strong>${fmtMoney(r.saldo_valor || 0)}</strong>` },
          ],
        });
      },
    });
  };

  productos = await api('/api/productos').catch(() => []);
  await draw();
}
