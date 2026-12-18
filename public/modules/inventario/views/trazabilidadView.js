import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtMoney, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable } from '../../../lib/engine/index.js';

export async function renderTrazabilidadView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  let buscando = false;

  const draw = async (loteBuscado = '') => {
    let data = null;
    if (loteBuscado) {
      try {
        data = await api(`/api/inventario/trazabilidad?lote=${encodeURIComponent(loteBuscado)}`);
      } catch (err) {
        toast(err.message, true);
      }
    }
    const lotes = data?.lotes || [];
    const orden = data?.orden || null;
    const venta = data?.venta || null;

    mountPageView(root, {
      title: 'Trazabilidad de Lotes',
      subtitle: 'Cadena completa de un lote: entradas, salidas, la orden que lo produjo y las ventas que lo consumieron. Buscá por código de lote o de orden.',
      bodyHtml: `
        <div class="card">
          <div class="card-header"><h2>Buscar lote u orden</h2></div>
          <div class="card-body">
            <div class="form-grid">
              <label>Lote u orden
                <input type="text" id="traz-lote" value="${esc(loteBuscado)}" placeholder="Ej: OP-2026-001 o LOTE-123" autocomplete="off" />
              </label>
              <div><button type="button" class="btn btn-primary" id="traz-buscar">Buscar</button></div>
            </div>
            <p class="muted text-sm mt-sm">El lote de producto terminado de una orden se llama igual que la orden si no se cargó otro código al ingresar.</p>
          </div>
        </div>
        ${data ? `
        <div class="card">
          <div class="card-header"><h2>Resultado para ${esc(loteBuscado)}</h2></div>
          ${lotes.length ? lotes.map(lote => `
            <div class="card-body">
              <div class="form-grid mb-md">
                <div><div class="muted text-sm">Lote</div><div><code>${esc(lote.codigo || '-')}</code></div></div>
                <div><div class="muted text-sm">Stock actual interno</div><div>${fmtNum(lote.stock_total || 0)}</div></div>
                <div><div class="muted text-sm">Alta</div><div>${esc(fmtDate(lote.fecha_alta) || '-')}</div></div>
                <div><div class="muted text-sm">Vencimiento</div><div>${esc(fmtDate(lote.fecha_vencimiento) || '-')}</div></div>
                <div><div class="muted text-sm">Costo del lote</div><div>${fmtMoney(lote.costo_unitario || 0)}</div></div>
              </div>
              <div data-traz-movs="${esc(String(lote.lote_id))}"></div>
            </div>
          `).join('') : '<div class="card-body"><span class="muted">Sin lotes para este código. Revisá que el lote exista en Existencias.</span></div>'}
        </div>
        ${orden ? `
        <div class="card">
          <div class="card-header"><h2>Orden ${esc(orden.codigo || `#${orden.id}`)}</h2><a href="/ordenes/${orden.id}" data-link class="btn btn-sm">Abrir orden</a></div>
          <div class="card-body">
            <p class="muted text-sm mb-sm">Estado: ${esc(orden.estado || '-')} · Insumos consumidos por esta orden:</p>
            <div id="traz-orden-insumos"></div>
          </div>
        </div>
        ` : ''}
        ${venta ? `
        <div class="card">
          <div class="card-header"><h2>Venta ${esc(venta.numero || `#${venta.id}`)}</h2><a href="/ventas/${venta.id}" data-link class="btn btn-sm">Abrir venta</a></div>
          <div class="card-body">
            <div id="traz-venta-lineas"></div>
          </div>
        </div>
        ` : ''}
        ` : '<div class="card"><div class="card-body"><span class="muted">Escaneá o escribí un código de lote u orden y tocá Buscar.</span></div></div>'}
      `,
      onAfterMount: () => {
        const input = root.querySelector('#traz-lote');
        const buscar = () => {
          if (buscando) return;
          buscando = true;
          draw(String(input?.value || '').trim()).finally(() => { buscando = false; });
        };
        root.querySelector('#traz-buscar')?.addEventListener('click', buscar);
        input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); buscar(); } });

        for (const lote of lotes) {
          const host = root.querySelector(`[data-traz-movs="${CSS.escape(String(lote.lote_id))}"]`);
          if (!host) continue;
          renderDataTable(host, {
            rows: lote.movimientos || [],
            emptyText: 'Sin movimientos para este lote.',
            columns: [
              { key: 'fecha', label: 'Fecha', nowrap: true, render: r => esc(fmtDate(r.fecha) || String(r.fecha || '').slice(0, 10)) },
              { key: 'tipo', label: 'Movimiento', render: r => `<div>${esc(r.tipo || '-')}</div><div class="muted text-sm">${esc(r.referencia_tipo || '')}${r.referencia_id ? ` #${esc(String(r.referencia_id))}` : ''}</div>` },
              { key: 'producto_nombre', label: 'Producto', render: r => `<div>${esc(r.producto_nombre || '-')}</div><div class="muted text-sm">${esc(r.sku || '')}</div>` },
              { key: 'entrada', label: 'Entrada', align: 'right', render: r => Number(r.entrada || 0) > 0 ? fmtNum(r.entrada) : '<span class="muted">-</span>' },
              { key: 'salida', label: 'Salida', align: 'right', render: r => Number(r.salida || 0) > 0 ? fmtNum(r.salida) : '<span class="muted">-</span>' },
              { key: 'costo_unitario', label: 'Costo u.', align: 'right', render: r => fmtMoney(r.costo_unitario || 0) },
              { key: 'ubicacion_destino', label: 'Destino', render: r => esc(r.ubicacion_destino || r.ubicacion_origen || '-') },
            ],
          });
        }

        const ordenHost = root.querySelector('#traz-orden-insumos');
        if (ordenHost && orden) {
          renderDataTable(ordenHost, {
            rows: orden.insumos_consumidos || [],
            emptyText: 'Sin insumos consumidos registrados para esta orden.',
            columns: [
              { key: 'fecha', label: 'Fecha', nowrap: true, render: r => esc(fmtDate(r.fecha) || String(r.fecha || '').slice(0, 10)) },
              { key: 'producto_nombre', label: 'Insumo', render: r => `<div>${esc(r.producto_nombre || '-')}</div><div class="muted text-sm">${esc(r.sku || '')}</div>` },
              { key: 'lote', label: 'Lote', render: r => r.lote ? `<code>${esc(r.lote)}</code>` : '<span class="muted">-</span>' },
              { key: 'cantidad', label: 'Cantidad', align: 'right', render: r => fmtNum(r.cantidad || 0) },
              { key: 'nota', label: 'Nota', render: r => esc(r.nota || '-') },
            ],
          });
        }

        const ventaHost = root.querySelector('#traz-venta-lineas');
        if (ventaHost && venta) {
          renderDataTable(ventaHost, {
            rows: venta.lineas || [],
            emptyText: 'Sin líneas en esta venta.',
            columns: [
              { key: 'producto_nombre', label: 'Producto', render: r => `<div>${esc(r.producto_nombre || '-')}</div><div class="muted text-sm">${esc(r.sku || '')}</div>` },
              { key: 'cantidad', label: 'Cantidad', align: 'right', render: r => fmtNum(r.cantidad || 0) },
              { key: 'lote', label: 'Lote', render: r => r.lote ? `<code>${esc(r.lote)}</code>` : '<span class="muted">-</span>' },
            ],
          });
        }
      },
    });
  };

  await draw('');
}
