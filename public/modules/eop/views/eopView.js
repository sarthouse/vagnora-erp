import { api, toast } from '../../../lib/api.js';
import { ESTADOS_HITO_ESCROW } from '../../../lib/ssotConstants.js';
import { cargarConFallback, esc, estadoBadge, fmtDate, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal, showConfirmModal } from '../../../lib/engine/index.js';

export async function renderEopView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const draw = async () => {
    const { valores: [hitos, declaraciones], fallos } = await cargarConFallback([
      () => api('/api/eop/hitos'),
      () => api('/api/eop/declaraciones'),
    ], [[], []]);
    const listaHitos = Array.isArray(hitos) ? hitos : [];
    const listaDecl = Array.isArray(declaraciones) ? declaraciones : [];

    mountPageView(root, {
      title: 'Órdenes firmadas y fiduciario (e-OP)',
      subtitle: fallos ? 'Algunos datos no pudieron cargarse. Revisá la conexión y recargá la pantalla.' : 'Escrow por hitos del facón: se deposita, queda listo al recepcionar la etapa y se libera (a mano o por silencio positivo).',
      kpis: [
        { label: 'Hitos depositados', value: String(listaHitos.filter((h) => h.estado === ESTADOS_HITO_ESCROW.DEPOSITADO).length) },
        { label: 'Listos para liberar', value: String(listaHitos.filter((h) => h.estado === ESTADOS_HITO_ESCROW.LISTO).length) },
        { label: 'Liberado total', value: fmtMoney(listaHitos.filter((h) => h.estado === ESTADOS_HITO_ESCROW.LIBERADO).reduce((s, h) => s + Number(h.monto || 0), 0)) },
      ],
      tabs: [
        {
          id: 'hitos',
          label: 'Hitos de escrow',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Hitos del facón</h2><span class="muted text-sm">Al liberar se genera el pago al taller en borrador para Tesorería.</span></div>
                <button type="button" class="btn btn-sm btn-primary" id="btn-eop-generar">+ Generar desde orden</button>
                <button type="button" class="btn btn-sm" id="btn-eop-timelocks">Procesar timelocks</button>
              </div>
              <div id="eop-hitos-table"></div>
            </div>`,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#eop-hitos-table'), {
              rows: listaHitos,
              emptyText: 'Sin hitos. Generá los de una orden con etapas de taller.',
              columns: [
                { label: 'Orden', render: (h) => esc(h.orden_codigo || `#${h.orden_id}`) },
                { label: 'Etapa', render: (h) => esc(h.etapa_nombre || '-') },
                { label: 'Taller', render: (h) => esc(h.taller_nombre || '-') },
                { label: 'Monto', align: 'right', render: (h) => fmtMoney(h.monto) },
                { label: 'Vencimiento', render: (h) => fmtDate(h.fecha_vencimiento) },
                { label: 'Estado', render: (h) => `${estadoBadge(h.estado)}${Number(h.silencio_positivo) === 1 ? ' <span class="badge badge-info">Silencio positivo</span>' : ''}` },
                {
                  label: '',
                  render: (h) => {
                    if (h.estado === ESTADOS_HITO_ESCROW.PENDIENTE) return `<div class="actions">${renderActionBtn({ icon: 'receive', title: 'Depositar hito', attrs: { 'data-eop-depositar': h.id } })}</div>`;
                    if (h.estado === ESTADOS_HITO_ESCROW.DEPOSITADO || h.estado === ESTADOS_HITO_ESCROW.LISTO) return `<div class="actions">${renderActionBtn({ icon: 'confirm', title: 'Liberar hito (genera pago en borrador)', variant: 'primary', attrs: { 'data-eop-liberar': h.id } })}</div>`;
                    return '';
                  },
                },
              ],
            });
            panel.querySelector('#btn-eop-generar')?.addEventListener('click', async () => {
              const vals = await showFormModal({
                title: 'Generar hitos desde una orden',
                submitLabel: 'Generar',
                fields: [
                  { name: 'orden_id', label: 'ID de la orden *', type: 'number', required: true, min: '1' },
                ],
              });
              if (!vals?.orden_id) return;
              try {
                const creados = await api(`/api/eop/ordenes/${Number(vals.orden_id)}/hitos/generar`, { method: 'POST', body: { depositar: true } });
                toast(`Hitos generados: ${(creados || []).length}`);
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelector('#btn-eop-timelocks')?.addEventListener('click', async () => {
              try {
                const r = await api('/api/eop/timelocks/procesar', { method: 'POST', body: {} });
                toast(`Timelocks procesados: ${r.procesados || 0}`);
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelectorAll('[data-eop-depositar]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                try { await api(`/api/eop/hitos/${btn.dataset.eopDepositar}/depositar`, { method: 'POST', body: {} }); toast('Hito depositado'); await draw(); }
                catch (err) { toast(err.message, true); }
              });
            });
            panel.querySelectorAll('[data-eop-liberar]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                if (!(await showConfirmModal('¿Liberar el hito y generar el pago al taller en borrador?'))) return;
                try { await api(`/api/eop/hitos/${btn.dataset.eopLiberar}/liberar`, { method: 'POST', body: { generar_pago: true } }); toast('Hito liberado'); await draw(); }
                catch (err) { toast(err.message, true); }
              });
            });
          },
        },
        {
          id: 'declaraciones',
          label: 'Declaraciones del taller',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Declaraciones de avance</h2><span class="muted text-sm">Lo que el taller declara desde el portal; se confirma al recepcionar la etapa.</span></div>
              </div>
              <div id="eop-decl-table"></div>
            </div>`,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#eop-decl-table'), {
              rows: listaDecl,
              emptyText: 'Sin declaraciones cargadas.',
              columns: [
                { label: 'Orden', render: (d) => `#${d.orden_id}` },
                { label: 'Cantidad', align: 'right', render: (d) => esc(String(d.cantidad)) },
                { label: 'Estado', render: (d) => estadoBadge(d.estado) },
                { label: 'Notas', render: (d) => esc(d.notas || '-') },
              ],
            });
          },
        },
      ],
    });
  };

  await draw();
}
