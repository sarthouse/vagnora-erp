import { api, toast } from '../../../lib/api.js';
import {
  BASES_CALCULO_COMISION,
  BASES_IMPONIBLE_COMISION,
  ESTADOS_COMISION,
} from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal } from '../../../lib/engine/index.js';

export async function renderCrmComisionesView() {
  const root = document.getElementById('app-view');
  let activeTab = 'movimientos';

  const draw = async () => {
    const [planes, reglas, movimientos] = await Promise.all([
      api('/api/crm/comisiones/planes').catch(() => []),
      api('/api/crm/comisiones/reglas').catch(() => []),
      api('/api/crm/comisiones/movimientos').catch(() => []),
    ]);

    const pendientes = (movimientos || []).filter((m) => m.estado === ESTADOS_COMISION.PENDIENTE || m.estado === ESTADOS_COMISION.APROBADA);
    const totalPendiente = pendientes.reduce((s, m) => s + Number(m.importe_comision || 0), 0);
    const totalLiquidado = (movimientos || []).filter((m) => m.estado === ESTADOS_COMISION.LIQUIDADA).reduce((s, m) => s + Number(m.importe_comision || 0), 0);

    mountPageView(root, {
      title: 'Comisiones de Venta',
      subtitle: 'Planes por producto/categoría, devengamiento por vendedor o comisionista externo y liquidación a Nómina o Proveedores.',
      kpis: [
        { label: 'Planes Activos', value: String((planes || []).filter((p) => Number(p.activo)).length) },
        { label: 'Pend. / Aprobadas', value: fmtMoney(totalPendiente), tone: 'accent' },
        { label: 'Liquidadas', value: fmtMoney(totalLiquidado), tone: 'ok' },
      ],
      actions: [
        {
          label: '+ Nuevo Plan',
          onClick: async () => {
            const vals = await showFormModal({
              title: 'Nuevo Plan de Comisiones',
              submitLabel: 'Guardar Plan',
              fields: [
                { name: 'nombre', label: 'Nombre *', required: true, placeholder: 'Ej. Plan General Vendedores' },
                { name: 'base_calculo', label: 'Momento de Cálculo', type: 'select', value: BASES_CALCULO_COMISION.VENTA_CONFIRMADA, options: [
                  { value: BASES_CALCULO_COMISION.VENTA_CONFIRMADA, label: 'Al confirmar la venta' },
                  { value: BASES_CALCULO_COMISION.VENTA_COBRADA, label: 'Al cobrar la venta' },
                ] },
                { name: 'base_imponible', label: 'Base Imponible', type: 'select', value: BASES_IMPONIBLE_COMISION.NETO_SIN_IVA, options: [
                  { value: BASES_IMPONIBLE_COMISION.NETO_SIN_IVA, label: 'Neto sin IVA' },
                  { value: BASES_IMPONIBLE_COMISION.TOTAL, label: 'Total (con IVA)' },
                  { value: BASES_IMPONIBLE_COMISION.MARGEN, label: 'Margen (venta − costo)' },
                ] },
                { name: 'porcentaje_default', label: '% por Defecto', type: 'number', value: 5, min: 0, step: 0.1 },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/crm/comisiones/planes', { method: 'POST', body: JSON.stringify(vals) });
              toast('Plan creado');
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
        ...(pendientes.length ? [{
          label: 'Liquidar Pendientes',
          primary: true,
          onClick: async () => {
            const vals = await showFormModal({
              title: `Liquidar ${pendientes.length} comisión(es)`,
              submitLabel: 'Liquidar Ahora',
              fields: [
                {
                  name: 'destino',
                  label: 'Destino de Liquidación *',
                  type: 'select',
                  value: 'nomina',
                  options: [
                    { value: 'nomina', label: 'Nómina (Empleados / Vendedores Internos)' },
                    { value: 'proveedor', label: 'Cuenta Corriente Proveedor (Comisionistas Externos)' },
                  ],
                },
                { name: 'periodo', label: 'Período', type: 'month', value: new Date().toISOString().slice(0, 7) },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/crm/comisiones/liquidar', {
                method: 'POST',
                body: JSON.stringify({ ...vals, ids: pendientes.map((p) => p.id) }),
              });
              toast('Comisiones liquidadas');
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          },
        }] : []),
      ],
      bodyHtml: `
        <div class="card">
          <div class="card-header">
            <div class="flex gap-sm flex-wrap">
              <button type="button" class="btn btn-sm ${activeTab === 'movimientos' ? 'btn-primary' : ''}" data-com-tab="movimientos">Movimientos (${movimientos.length})</button>
              <button type="button" class="btn btn-sm ${activeTab === 'planes' ? 'btn-primary' : ''}" data-com-tab="planes">Planes y Reglas (${planes.length})</button>
            </div>
          </div>
          <div id="com-main-table"></div>
        </div>
      `,
      onAfterMount: () => {
        root.querySelectorAll('[data-com-tab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeTab = btn.dataset.comTab;
            draw();
          });
        });

        if (activeTab === 'planes') {
          renderDataTable(root.querySelector('#com-main-table'), {
            rows: planes || [],
            emptyText: 'No hay planes de comisión configurados.',
            columns: [
              { label: 'Plan', render: (r) => `<strong>${esc(r.nombre)}</strong>` },
              { label: 'Momento', render: (r) => `<code>${esc(r.base_calculo)}</code>` },
              { label: 'Base', render: (r) => `<code>${esc(r.base_imponible)}</code>` },
              { label: '% Default', align: 'right', render: (r) => `${Number(r.porcentaje_default || 0)}%` },
              { label: 'Reglas', align: 'right', render: (r) => String((reglas || []).filter((rg) => rg.plan_id === r.id).length) },
              { label: 'Estado', render: (r) => Number(r.activo) ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-muted">Inactivo</span>' },
            ],
          });
          return;
        }

        renderDataTable(root.querySelector('#com-main-table'), {
          rows: movimientos || [],
          emptyText: 'Sin comisiones generadas.',
          columns: [
            { label: 'Venta', render: (r) => `<a href="/ventas/${r.venta_id}" data-link class="link-primary"><strong>${esc(r.venta_numero || `#${r.venta_id}`)}</strong></a><div class="muted text-sm">${fmtDate(r.venta_fecha)}</div>` },
            { label: 'Beneficiario', render: (r) => esc(r.vendedor_nombre || r.comisionista_nombre || '-') },
            { label: 'Plan', render: (r) => esc(r.plan_nombre) },
            { label: 'Base', align: 'right', render: (r) => fmtMoney(r.base_monto || 0) },
            { label: '%', align: 'right', render: (r) => `${Number(r.porcentaje || 0)}%` },
            { label: 'Comisión', align: 'right', render: (r) => `<strong>${fmtMoney(r.importe_comision || 0)}</strong>` },
            { label: 'Estado', render: (r) => `<span class="badge ${r.estado === ESTADOS_COMISION.LIQUIDADA || r.estado === ESTADOS_COMISION.APROBADA ? 'badge-ok' : (r.estado === ESTADOS_COMISION.ANULADA ? 'badge-danger' : 'badge-parcial')}">${esc(r.estado)}</span>` },
          ],
          actions: [
            {
              label: 'Aprobar',
              className: 'btn btn-sm',
              show: (r) => r.estado === ESTADOS_COMISION.PENDIENTE,
              onClick: async (r) => {
                try {
                  await api(`/api/crm/comisiones/movimientos/${r.id}/estado`, {
                    method: 'POST',
                    body: JSON.stringify({ estado: ESTADOS_COMISION.APROBADA }),
                  });
                  toast('Comisión aprobada');
                  await draw();
                } catch (err) {
                  toast(err.message, true);
                }
              },
            },
          ],
        });
      },
    });
  };

  await draw();
}
