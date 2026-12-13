import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtNum } from '../../../lib/format.js';
import {
  mountPageView,
  renderDataTable,
  renderFilterBar,
  showFormModal,
} from '../../../lib/engine/index.js';

const CANALES = [
  { value: 'web', label: 'Web / Mercado Pago' },
  { value: 'mercadolibre', label: 'Mercado Libre' },
  { value: 'afiliados', label: 'Afiliados' },
];
const CUOTAS_OPCIONES = [1, 3, 6, 12].map(n => ({ value: String(n), label: `${n} cuota${n > 1 ? 's' : ''}` }));

export async function renderCostosConsolidadosView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const filters = { canal: 'web', cuotas: '6', lista_precio_id: '' };
  let listas = [];
  let configs = [];

  const abrirParametros = async () => {
    const cfg = (configs || []).find(c => String(c.canal) === filters.canal) || {};
    let finMap = {};
    try { finMap = JSON.parse(cfg.financiacion_json || '{}'); } catch { finMap = {}; }
    const res = await showFormModal({
      title: `Parámetros de costos · ${CANALES.find(c => c.value === filters.canal)?.label || filters.canal}`,
      submitText: 'Guardar parámetros',
      initialState: {
        nombre: cfg.nombre || '',
        iibb_pct: cfg.iibb_pct ?? 0,
        comision_pct: cfg.comision_pct ?? 0,
        financiacion_pct: cfg.financiacion_pct ?? 0,
        fin_1: finMap['1'] ?? '',
        fin_3: finMap['3'] ?? '',
        fin_6: finMap['6'] ?? '',
        fin_12: finMap['12'] ?? '',
        adquisicion_pct: cfg.adquisicion_pct ?? 0,
        adquisicion_fijo: cfg.adquisicion_fijo ?? 0,
        envio_fijo: cfg.envio_fijo ?? 0,
        gestion_pct: cfg.gestion_pct ?? 0,
        iva_deducciones_pct: cfg.iva_deducciones_pct ?? 21,
      },
      fields: [
        { name: 'nombre', label: 'Nombre del canal', type: 'text' },
        { name: 'iibb_pct', label: 'Ingresos brutos (% s/precio)', type: 'number', min: 0, step: 0.01 },
        { name: 'comision_pct', label: 'Comisión canal (% s/precio)', type: 'number', min: 0, step: 0.01 },
        { name: 'financiacion_pct', label: 'Financiación por defecto (% si las cuotas no tienen valor)', type: 'number', min: 0, step: 0.01 },
        { name: 'fin_1', label: 'Financiación 1 cuota (% vacío = por defecto)', type: 'number', min: 0, step: 0.01 },
        { name: 'fin_3', label: 'Financiación 3 cuotas (%)', type: 'number', min: 0, step: 0.01 },
        { name: 'fin_6', label: 'Financiación 6 cuotas (%)', type: 'number', min: 0, step: 0.01 },
        { name: 'fin_12', label: 'Financiación 12 cuotas (%)', type: 'number', min: 0, step: 0.01 },
        { name: 'adquisicion_pct', label: 'Costo de adquisición (% s/precio)', type: 'number', min: 0, step: 0.01 },
        { name: 'adquisicion_fijo', label: 'Costo de adquisición fijo ($ por venta)', type: 'number', min: 0, step: 0.01 },
        { name: 'envio_fijo', label: 'Costo de envío fijo neto ($, sin IVA)', type: 'number', min: 0, step: 0.01 },
        { name: 'gestion_pct', label: 'Gestión (% s/precio)', type: 'number', min: 0, step: 0.01 },
        { name: 'iva_deducciones_pct', label: 'IVA sobre deducciones (%)', type: 'number', min: 0, step: 0.01 },
      ],
      onSubmit: async (data) => {
        const financiacion = {};
        for (const n of [1, 3, 6, 12]) {
          const v = data[`fin_${n}`];
          if (v !== '' && v !== undefined && v !== null) financiacion[String(n)] = Number(v);
        }
        try {
          await api(`/api/canal-costos/${filters.canal}`, {
            method: 'PUT',
            body: JSON.stringify({
              nombre: data.nombre,
              iibb_pct: Number(data.iibb_pct || 0),
              comision_pct: Number(data.comision_pct || 0),
              financiacion_pct: Number(data.financiacion_pct || 0),
              financiacion_json: JSON.stringify(financiacion),
              adquisicion_pct: Number(data.adquisicion_pct || 0),
              adquisicion_fijo: Number(data.adquisicion_fijo || 0),
              envio_fijo: Number(data.envio_fijo || 0),
              gestion_pct: Number(data.gestion_pct || 0),
              iva_deducciones_pct: Number(data.iva_deducciones_pct ?? 21),
            }),
          });
          toast('Parámetros del canal guardados');
          return true;
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
    });
    if (res) await draw();
  };

  const draw = async () => {
    const [data, cfgs, lps] = await Promise.all([
      api(`/api/costos-consolidados?canal=${encodeURIComponent(filters.canal)}&cuotas=${encodeURIComponent(filters.cuotas)}${filters.lista_precio_id ? `&lista_precio_id=${encodeURIComponent(filters.lista_precio_id)}` : ''}`).catch(() => null),
      api('/api/canal-costos').catch(() => []),
      api('/api/listas-precios').catch(() => []),
    ]);
    configs = cfgs || [];
    listas = lps || [];
    const filas = data?.filas || [];
    const resumen = data?.resumen || {};
    const cfg = data?.config || {};

    mountPageView(root, {
      title: 'Costos consolidados',
      subtitle: 'Rentabilidad por producto y canal: precio, costo productivo y deducciones (IIBB, comisión, financiación, adquisición, envío y gestión).',
      actions: [
        { label: 'Parámetros del canal', onClick: () => abrirParametros() },
      ],
      kpis: [
        { label: 'Productos con precio', value: String(resumen.cantidad || 0) },
        { label: 'Margen promedio', value: `${fmtNum(resumen.margen_promedio_pct || 0, 1)}%` },
        { label: 'En negativo', value: String(resumen.negativos || 0), tone: resumen.negativos ? 'danger' : 'ok' },
        { label: `Financiación ${filters.cuotas} cuotas`, value: `${fmtNum(resumen.financiacion_pct_aplicada || 0, 2)}%` },
      ],
      bodyHtml: `
        <div class="card">
          <div class="card-header">
            <h2>${esc(CANALES.find(c => c.value === filters.canal)?.label || filters.canal)} · ${esc(filters.cuotas)} cuota(s)</h2>
          </div>
          <div id="costos-filtros"></div>
          <div id="costos-table-host"></div>
          <div class="card-body">
            <p class="muted text-sm">
              Fórmula: precio final − IIBB (${fmtNum(cfg.iibb_pct || 0, 2)}%) − comisión y financiación sobre el precio con IVA sobre las deducciones (${fmtNum(cfg.iva_deducciones_pct ?? 21, 0)}%)
              − adquisición − envío − gestión − costo productivo con IVA. Sin precio cargado el producto no entra en el reporte;
              el costo sale de la receta aplicada o la última compra.
            </p>
          </div>
        </div>
      `,
      onAfterMount: () => {
        renderFilterBar(root.querySelector('#costos-filtros'), {
          filters: [
            { name: 'canal', value: filters.canal, options: CANALES.map(c => ({ value: c.value, label: c.label })) },
            { name: 'cuotas', value: filters.cuotas, options: CUOTAS_OPCIONES },
            {
              name: 'lista_precio_id',
              value: filters.lista_precio_id,
              options: [{ value: '', label: 'Precio del producto' }, ...(listas || []).map(l => ({ value: String(l.id), label: l.nombre }))],
            },
          ],
          onChange: (vals) => {
            Object.assign(filters, vals);
            draw();
          },
        });

        renderDataTable(root.querySelector('#costos-table-host'), {
          tableKey: 'costos_consolidados',
          emptyText: 'Sin productos con precio para este canal. Cargá precio (o una lista de precios) en los productos vendidos.',
          rows: filas,
          columns: [
            {
              key: 'nombre',
              label: 'Producto',
              render: r => `<a href="/plantillas/${r.plantilla_id}" data-link class="link-primary">${esc(r.nombre)}</a><div class="muted text-sm">${esc(r.plantilla_nombre || '')}${r.sku ? ` · ${esc(r.sku)}` : ''}</div>`,
            },
            { key: 'costo_neto', label: 'Costo prod. s/IVA', align: 'right', render: r => fmtMoney(r.costo_neto) },
            { key: 'precio', label: 'Precio c/IVA', align: 'right', render: r => fmtMoney(r.precio) },
            { key: 'iibb', label: 'IIBB', align: 'right', render: r => fmtMoney(r.iibb) },
            { key: 'comision', label: 'Comisión', align: 'right', render: r => fmtMoney(r.comision) },
            { key: 'financiacion', label: 'Financiación', align: 'right', render: r => fmtMoney(r.financiacion) },
            { key: 'adquisicion', label: 'Adquisición', align: 'right', render: r => fmtMoney(r.adquisicion) },
            { key: 'envio', label: 'Envío', align: 'right', render: r => fmtMoney(r.envio) },
            { key: 'gestion', label: 'Gestión', align: 'right', render: r => fmtMoney(r.gestion) },
            {
              key: 'margen',
              label: 'Margen $',
              align: 'right',
              render: r => `<span class="badge ${r.margen < 0 ? 'badge-danger' : 'badge-ok'}">${fmtMoney(r.margen)}</span>`,
            },
            {
              key: 'margen_pct',
              label: 'Margen %',
              align: 'right',
              render: r => `<span class="badge ${r.margen_pct < 0 ? 'badge-danger' : r.margen_pct < 10 ? 'badge-warn' : 'badge-ok'}">${fmtNum(r.margen_pct, 1)}%</span>`,
            },
          ],
        });
      },
    });
  };

  await draw();
}
