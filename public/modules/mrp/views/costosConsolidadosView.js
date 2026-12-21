import { api, toast } from '../../../lib/api.js';
import { PARAMETROS_COSTO_CANAL } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtNum, fmtPct, renderActionBtn, badgeMargenPct } from '../../../lib/format.js';
import { copiarTablaComoImagen, copiarComparativoComoImagen } from '../../../lib/copyTableImage.js';
import {
  mountPageView,
  renderDataTable,
  renderFilterBar,
  renderComboFlowChart,
  renderGroupedBarsChart,
  showFormModal,
} from '../../../lib/engine/index.js';

const CANALES = [
  { value: 'web', label: 'Web / Mercado Pago' },
  { value: 'mercadolibre', label: 'Mercado Libre' },
  { value: 'afiliados', label: 'Afiliados' },
];
const CUOTAS_OPCIONES = [1, 3, 6, 12].map(n => ({ value: String(n), label: `${n} cuota${n > 1 ? 's' : ''}` }));

const COLUMNAS_COSTOS = [
      { label: 'Producto', key: 'nombre', ancho: 250, align: 'left' },
      { label: 'Costo s/IVA', key: 'costo_neto', ancho: 105, align: 'right', money: true },
      { label: 'Precio normal', key: 'precio_lista', ancho: 115, align: 'right', money: true },
  { label: 'Precio c/IVA', key: 'precio', ancho: 110, align: 'right', money: true },
      { label: 'Desc. %', key: 'descuento_pct', ancho: 75, align: 'right', pct: true },
      { label: 'IIBB', key: 'iibb', ancho: 80, align: 'right', money: true },
      { label: 'Comisión', key: 'comision', ancho: 95, align: 'right', money: true },
      { label: 'Financiación', key: 'financiacion', ancho: 105, align: 'right', money: true },
      { label: 'Adquisición', key: 'adquisicion', ancho: 105, align: 'right', money: true },
      { label: 'Envío', key: 'envio', ancho: 75, align: 'right', money: true },
      { label: 'Gestión', key: 'gestion', ancho: 85, align: 'right', money: true },
      { label: 'Margen $', key: 'margen', ancho: 115, align: 'right', money: true, margen: true },
      { label: 'Margen %', key: 'margen_pct', ancho: 85, align: 'right', pct: true, margen: true },
    ];

export async function renderCostosConsolidadosView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const filters = { canal: 'web', cuotas: '6', lista_precio_id: '', descuento_pct: '' };
  let listas = [];
  let configs = [];

  const abrirParametros = async () => {
    const cfg = (configs || []).find(c => String(c.canal) === filters.canal) || {};
    let finMap = {};
    try { finMap = JSON.parse(cfg.financiacion_json || '{}'); } catch { finMap = {}; }
    const initialState = { nombre: cfg.nombre || '' };
    const fields = [{ name: 'nombre', label: 'Nombre del canal', type: 'text' }];
    for (const def of PARAMETROS_COSTO_CANAL) {
      if (def.mapaCuotas) {
        for (const n of [1, 3, 6, 12]) {
          initialState[`fin_${n}`] = finMap[String(n)] ?? '';
          fields.push({
            name: `fin_${n}`,
            label: `Financiación ${n} cuota${n > 1 ? 's' : ''} (%${n === 1 ? ' vacío = por defecto' : ''})`,
            type: 'number', min: 0, step: 0.01,
          });
        }
      } else {
        initialState[def.key] = cfg[def.key] ?? 0;
        fields.push({ name: def.key, label: def.label, type: 'number', min: 0, step: 0.01 });
      }
    }
    initialState.margen_verde_min_pct = cfg.margen_verde_min_pct ?? 20;
    initialState.margen_amarillo_min_pct = cfg.margen_amarillo_min_pct ?? 10;
    fields.push(
      { name: 'margen_verde_min_pct', label: 'Margen verde desde (%)', type: 'number', min: 0, step: 0.01 },
      { name: 'margen_amarillo_min_pct', label: 'Margen amarillo desde (%)', type: 'number', min: 0, step: 0.01 },
    );
    const res = await showFormModal({
      title: `Parámetros de costos · ${CANALES.find(c => c.value === filters.canal)?.label || filters.canal}`,
      submitText: 'Guardar parámetros',
      initialState,
      fields,
      onSubmit: async (data) => {
        const payload = { nombre: data.nombre };
        for (const def of PARAMETROS_COSTO_CANAL) {
          if (def.mapaCuotas) {
            const financiacion = {};
            for (const n of [1, 3, 6, 12]) {
              const v = data[`fin_${n}`];
              if (v !== '' && v !== undefined && v !== null) financiacion[String(n)] = Number(v);
            }
            payload[def.key] = JSON.stringify(financiacion);
          } else {
            payload[def.key] = Number(data[def.key] || 0);
          }
        }
        payload.margen_verde_min_pct = Number(data.margen_verde_min_pct ?? 20);
        payload.margen_amarillo_min_pct = Number(data.margen_amarillo_min_pct ?? 10);
        try {
          await api(`/api/canal-costos/${filters.canal}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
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
      api(`/api/costos-consolidados?canal=${encodeURIComponent(filters.canal)}&cuotas=${encodeURIComponent(filters.cuotas)}${filters.lista_precio_id ? `&lista_precio_id=${encodeURIComponent(filters.lista_precio_id)}` : ''}${Number(filters.descuento_pct) > 0 ? `&descuento_pct=${encodeURIComponent(filters.descuento_pct)}` : ''}`).catch(() => null),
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
          <div class="ve-toolbar-actions mb-md">
            <label><span>Descuento sobre precio (%)</span><input type="number" id="costos-descuento" class="input-sm" data-no-money min="0" max="99" step="0.01" placeholder="0" value="${esc(filters.descuento_pct || '')}" aria-label="Descuento sobre el precio en porcentaje" /></label>
            <span class="muted text-sm">El margen se calcula sobre el precio cobrado, ya descontado.</span>
          </div>
          <div id="costos-resumen-visual" class="mb-md">
            <div id="costos-chart-composicion"></div>
            <div id="costos-chart-margenes" class="mt-md"></div>
          </div>
          <div id="costos-table-host"></div>
          <div class="card-body">
            <p class="muted text-sm">
              Fórmula: precio final − IIBB (${fmtNum(cfg.iibb_pct || 0, 2)}%) − comisión y financiación sobre el precio con IVA sobre las deducciones (${fmtNum(cfg.iva_deducciones_pct ?? 21, 0)}%)
              − adquisición − envío − gestión − costo productivo con IVA. ${data?.monotributo
                ? 'Como monotributista no discriminás IVA: el costo y las deducciones se calculan sobre el precio final, sin gross-up.'
                : 'El costo de la columna va sin IVA y entra al margen multiplicado por el IVA del producto, para compararlo contra el precio final con IVA; comisión, financiación y envío también llevan ese gross-up de IVA, calculado sobre el precio cobrado.'} Sin precio cargado el producto no entra en el reporte;
              el costo sale de la receta aplicada o la última compra.
              Verde desde ${fmtNum(cfg.margen_verde_min_pct ?? 20, 1)}% · amarillo desde ${fmtNum(cfg.margen_amarillo_min_pct ?? 10, 1)}%.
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

        root.querySelector('#costos-descuento')?.addEventListener('change', (e) => {
          filters.descuento_pct = e.target.value;
          draw();
        });

        renderDataTable(root.querySelector('#costos-table-host'), {
          tableKey: 'costos_consolidados',
          emptyText: 'Sin productos con precio para este canal. Cargá precio (o una lista de precios) en los productos vendidos.',
          rows: filas,
          groupBy: 'plantilla_nombre',
          groupByOptions: [{ key: 'plantilla_nombre', label: 'Plantilla' }],
          defaultCollapsed: false,
          renderGroupRow: (gKey, gRows, _isCollapsed, caretHtml, activeColumns, { selectable = false, showColPicker = false } = {}) => {
            const prom = (key) => gRows.length ? gRows.reduce((s, r) => s + Number(r[key] || 0), 0) / gRows.length : 0;
            const promPct = prom('margen_pct');
            const celdas = {
              nombre: `${caretHtml}<strong>${esc(gKey)}</strong> <span class="ve-tree-badge">(${gRows.length})</span> <span class="muted text-sm">promedio</span>`,
              costo_neto: fmtMoney(prom('costo_neto')),
              precio: fmtMoney(prom('precio')),
              iibb: fmtMoney(prom('iibb')),
              comision: fmtMoney(prom('comision')),
              financiacion: fmtMoney(prom('financiacion')),
              adquisicion: fmtMoney(prom('adquisicion')),
              envio: fmtMoney(prom('envio')),
              gestion: fmtMoney(prom('gestion')),
              margen: badgeMargenPct(promPct, cfg, fmtMoney(prom('margen'))),
              margen_pct: badgeMargenPct(promPct, cfg),
            };
            return `
              ${selectable ? `<td class="bulk-col"><input type="checkbox" class="bulk-check" data-bulk-group="${esc(gKey)}" title="Seleccionar variantes del grupo" aria-label="Seleccionar variantes del grupo ${esc(gKey)}" /></td>` : ''}
              ${activeColumns.map(c => `<td class="${c.align === 'right' ? 'num' : ''}">${celdas[c.key] ?? ''}</td>`).join('')}
              ${showColPicker ? '<td class="ve-col-picker-td"></td>' : ''}
            `;
          },
          bulkActions: [
            {
              id: 'copiar-imagen',
              label: 'Copiar como imagen',
              onClick: async (sel) => {
                try {
                  const porPlantilla = new Map();
                  for (const f of filas) {
                    const k = f.plantilla_nombre || '';
                    if (!porPlantilla.has(k)) porPlantilla.set(k, []);
                    porPlantilla.get(k).push(f);
                  }
                  const paraDibujar = [];
                  for (const [plantilla, filasGrupo] of porPlantilla.entries()) {
                    const selGrupo = sel.filter(r => (r.plantilla_nombre || '') === plantilla);
                    if (!selGrupo.length) continue;
                    if (selGrupo.length >= filasGrupo.length) {
                      const prom = (key) => filasGrupo.length ? filasGrupo.reduce((s2, r) => s2 + Number(r[key] || 0), 0) / filasGrupo.length : 0;
                      paraDibujar.push({
                        nombre: `${plantilla} (promedio)`,
                        sku: '',
                        costo_neto: prom('costo_neto'),
                        precio: prom('precio'),
                        precio_lista: prom('precio_lista'),
                        iibb: prom('iibb'),
                        comision: prom('comision'),
                        financiacion: prom('financiacion'),
                        adquisicion: prom('adquisicion'),
                        envio: prom('envio'),
                        gestion: prom('gestion'),
                        margen: prom('margen'),
                        margen_pct: prom('margen_pct'),
                        descuento_pct: prom('descuento_pct'),
                        plantilla_nombre: plantilla,
                      });
                    } else {
                      paraDibujar.push(...selGrupo);
                    }
                  }
                  const soloPromedios = paraDibujar.length > 1 && paraDibujar.length <= 6
                    && paraDibujar.every(f => String(f.nombre || '').endsWith('(promedio)'));
                  const modo = soloPromedios
                    ? await copiarComparativoComoImagen({
                        titulo: `${CANALES.find(c => c.value === filters.canal)?.label || filters.canal} · ${filters.cuotas} cuota(s)${Number(filters.descuento_pct) > 0 ? ` · Desc. ${filters.descuento_pct}%` : ''} — Comparativo de costos`,
                        subtitulo: `Verde desde ${fmtNum(cfg.margen_verde_min_pct ?? 20, 1)}% · Amarillo desde ${fmtNum(cfg.margen_amarillo_min_pct ?? 10, 1)}%`,
                        filas: paraDibujar,
                        cfg,
                        nombreArchivo: 'comparativo-costos.png',
                      })
                    : await copiarTablaComoImagen({
                    titulo: `${CANALES.find(c => c.value === filters.canal)?.label || filters.canal} · ${filters.cuotas} cuota(s)${Number(filters.descuento_pct) > 0 ? ` · Desc. ${filters.descuento_pct}%` : ''} — Costos consolidados`,
                    subtitulo: `${paraDibujar.length} producto(s) · Verde desde ${fmtNum(cfg.margen_verde_min_pct ?? 20, 1)}% · Amarillo desde ${fmtNum(cfg.margen_amarillo_min_pct ?? 10, 1)}%`,
                    columnas: COLUMNAS_COSTOS,
                    filas: paraDibujar,
                    cfg,
                    nombreArchivo: 'costos-seleccionados.png',
                  });
                  toast(modo === 'copiada' ? 'Imagen copiada al portapapeles' : 'Imagen descargada');
                } catch (err) {
                  toast(err.message || 'No se pudo copiar la imagen', true);
                }
              },
            },
          ],
          columns: [
            {
              key: 'nombre',
              label: 'Producto',
              render: r => `<a href="/plantillas/${r.plantilla_id}?tab=rentabilidad" data-link class="link-primary">${esc(r.nombre)}</a><div class="muted text-sm">${esc(r.plantilla_nombre || '')}${r.sku ? ` · ${esc(r.sku)}` : ''}</div>`,
            },
            { key: 'costo_neto', label: 'Costo prod. s/IVA', align: 'right', render: r => fmtMoney(r.costo_neto) },
            { key: 'precio_lista', label: 'Precio normal', align: 'right', render: r => `<span class="muted">${fmtMoney(r.precio_lista ?? r.precio, 'costos')}</span>` },
            { key: 'precio', label: 'Precio c/IVA', align: 'right', render: r => fmtMoney(r.precio, 'costos') },
            { key: 'descuento_pct', label: 'Desc.', align: 'right', render: r => Number(r.descuento_pct || 0) > 0 ? fmtPct(r.descuento_pct, 'costos') : '<span class="muted">-</span>' },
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
              render: r => badgeMargenPct(r.margen_pct, cfg, fmtMoney(r.margen)),
            },
            {
              key: 'margen_pct',
              label: 'Margen %',
              align: 'right',
              render: r => badgeMargenPct(r.margen_pct, cfg),
            },
            {
              label: 'Acciones',
              align: 'center',
              render: r => renderActionBtn({ icon: 'edit', title: 'Rentabilidad y ajustes del producto', href: `/plantillas/${r.plantilla_id}?tab=rentabilidad` }),
            },
          ],
        });

        const porPlantillaProm = new Map();
        for (const f of filas) {
          const k = f.plantilla_nombre || '';
          if (!porPlantillaProm.has(k)) porPlantillaProm.set(k, []);
          porPlantillaProm.get(k).push(f);
        }
        const promDe = (grupo, key) => grupo.length ? grupo.reduce((acc, r) => acc + Number(r[key] || 0), 0) / grupo.length : 0;
        const plantillasProm = [...porPlantillaProm.entries()]
          .map(([nombre, grupo]) => ({
            nombre: nombre || 'Sin plantilla',
            precio: promDe(grupo, 'precio'),
            margen: promDe(grupo, 'margen'),
            margen_pct: promDe(grupo, 'margen_pct'),
          }))
          .sort((a, b) => b.precio - a.precio)
          .slice(0, 8);
        renderComboFlowChart(root.querySelector('#costos-chart-composicion'), {
          series: plantillasProm.map((x) => ({
            key: x.nombre,
            label: x.nombre.length > 16 ? `${x.nombre.slice(0, 15)}…` : x.nombre,
            kind: 'real',
            entradas: Number(x.precio || 0),
            salidas: Number(x.precio || 0) - Number(x.margen || 0),
            saldo: Number(x.margen || 0),
            minimo: 0,
          })),
          formatValue: (v) => fmtMoney(v),
          title: 'Composición del precio por plantilla (promedio)',
          subtitle: 'Barras: precio vs costo y deducciones · Línea: margen $',
          showMinLine: false,
          showProjectionLegend: false,
          legendEntradas: 'Precio c/IVA',
          legendSalidas: 'Costo y deducciones',
          legendSaldo: 'Margen $',
          emptyText: 'Sin productos con precio para graficar.',
        });
        const porMargen = [...filas].sort((a, b) => Number(a.margen_pct || 0) - Number(b.margen_pct || 0));
        const extremos = [...porMargen.slice(0, 5), ...porMargen.slice(-5).reverse()]
          .filter((f, i, arr) => arr.findIndex((x) => x.nombre === f.nombre) === i);
        renderGroupedBarsChart(root.querySelector('#costos-chart-margenes'), {
          bare: true,
          formatValue: (v) => `${fmtNum(v, 1)}%`,
          series: [{ key: 'margen_pct', label: 'Margen %', color: 'var(--chart-1)' }],
          groups: extremos.map((f) => ({ label: (f.nombre || '').length > 18 ? `${String(f.nombre).slice(0, 17)}…` : (f.nombre || ''), values: [Number(f.margen_pct || 0)] })),
          emptyText: 'Sin productos con precio para graficar.',
        });
      },
    });
  };

  await draw();
}
