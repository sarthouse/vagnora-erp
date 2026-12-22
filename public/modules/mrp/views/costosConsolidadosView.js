import { api, toast } from '../../../lib/api.js';
import { PARAMETROS_COSTO_CANAL } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtNum, fmtPct, renderActionBtn, badgeMargenPct } from '../../../lib/format.js';
import { copiarTablaComoImagen, copiarComparativoComoImagen } from '../../../lib/copyTableImage.js';
import {
  mountPageView,
  renderDataTable,
  renderFilterBar,
  renderViewSwitcher,
  persistedViewMode,
  savePersistedViewMode,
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
          <div class="ve-toolbar-actions mb-md"><div id="costos-view-switch"></div></div>
          <div id="costos-table-host"></div>
          <div id="costos-matriz-host" hidden></div>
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

        // Matriz comparativa modelo × talle: mismos ejes que el cuadro de stock,
        // celda = margen % de la variante (con su margen $ debajo).
        const dibujarMatrizCostos = () => {
          const host = root.querySelector('#costos-matriz-host');
          if (!host) return;
          const ORDEN_TALLE = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'UNICO', 'ÚNICO'];
          const ordenarTalles = (valores) => {
            const lista = [...valores];
            const todosNumericos = lista.every((v) => /^\d+(?:[.,]\d+)?$/.test(String(v).trim()));
            if (todosNumericos) return lista.sort((a, b) => Number(String(a).replace(',', '.')) - Number(String(b).replace(',', '.')));
            const peso = (v) => (ORDEN_TALLE.indexOf(String(v).trim().toUpperCase()) >= 0 ? ORDEN_TALLE.indexOf(String(v).trim().toUpperCase()) : 50);
            return lista.sort((a, b) => peso(a) - peso(b) || String(a).localeCompare(String(b), 'es', { numeric: true }));
          };
          const porPlantilla = new Map();
          for (const f of filas) {
            const clave = `${f.plantilla_id}|${f.plantilla_nombre || f.nombre || ''}`;
            if (!porPlantilla.has(clave)) porPlantilla.set(clave, []);
            porPlantilla.get(clave).push(f);
          }
          const matricesPorClave = new Map();
          for (const variantes of porPlantilla.values()) {
            const clavesAttr = [...new Set(variantes.flatMap((v) => Object.keys(v.combinacion || {})))];
            const attrTalle = clavesAttr.find((k) => /talle|size|medida/i.test(k)) || (clavesAttr.length === 1 ? clavesAttr[0] : null);
            const tallesItem = ordenarTalles(new Set(variantes.map((v) => attrTalle ? String(v.combinacion[attrTalle] ?? 'Único') : 'Único')));
            const claveMatriz = `${attrTalle || 'sin-eje'}|${tallesItem.join('·')}`;
            if (!matricesPorClave.has(claveMatriz)) {
              matricesPorClave.set(claveMatriz, { eje: attrTalle || 'Único', talles: tallesItem, filas: new Map() });
            }
            const matriz = matricesPorClave.get(claveMatriz);
            for (const t of tallesItem) if (!matriz.talles.includes(t)) matriz.talles.push(t);
            matriz.talles = ordenarTalles(new Set(matriz.talles));
            for (const v of variantes) {
              const resto = Object.entries(v.combinacion || {})
                .filter(([k]) => k !== attrTalle)
                .sort(([a], [b]) => a.localeCompare(b, 'es'))
                .map(([, val]) => String(val))
                .filter(Boolean)
                .join(' · ');
              const etiqueta = resto ? `${v.plantilla_nombre || v.nombre} (${resto})` : (v.plantilla_nombre || v.nombre);
              const claveFila = `${v.plantilla_id}|${resto}`;
              if (!matriz.filas.has(claveFila)) matriz.filas.set(claveFila, { etiqueta, celdas: {} });
              const talle = attrTalle ? String(v.combinacion[attrTalle] ?? 'Único') : 'Único';
              matriz.filas.get(claveFila).celdas[talle] = v;
            }
          }
          const matrices = [...matricesPorClave.values()]
            .map((m) => ({ ...m, filas: [...m.filas.values()].sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es')) }))
            .sort((a, b) => a.eje.localeCompare(b.eje, 'es'));
          if (!matrices.length) {
            host.innerHTML = '<div class="card"><div class="card-body"><p class="muted">Sin productos con precio para este canal.</p></div></div>';
            return;
          }
          host.innerHTML = matrices.map((matriz, idx) => `
            <div class="card mb-md">
              <div class="card-header">
                <div>
                  <h2>Comparativo por talle <span class="muted text-sm">(${esc(matriz.eje === 'Único' ? 'Talle único' : `Talles ${esc(matriz.talles[0] || '')}–${esc(matriz.talles[matriz.talles.length - 1] || '')}`)})</span></h2>
                  <span class="muted text-sm">Margen % y $ por variante. Verde desde ${fmtNum(cfg.margen_verde_min_pct ?? 20, 1)}% · amarillo desde ${fmtNum(cfg.margen_amarillo_min_pct ?? 10, 1)}%.</span>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-costos-matriz-img="${idx}">Copiar como imagen</button>
              </div>
              <div id="costos-matriz-${idx}"></div>
            </div>
          `).join('');
          matrices.forEach((matriz, idx) => {
            const filasMatriz = matriz.filas.map((fila) => {
              const celdasArr = matriz.talles.map((t) => fila.celdas[t]).filter(Boolean);
              const promPct = celdasArr.length ? celdasArr.reduce((s, c) => s + Number(c.margen_pct || 0), 0) / celdasArr.length : 0;
              const promMoney = celdasArr.length ? celdasArr.reduce((s, c) => s + Number(c.margen || 0), 0) / celdasArr.length : 0;
              const out = { etiqueta: fila.etiqueta, promPct, promMoney };
              matriz.talles.forEach((t, i) => { out[`t_${i}`] = fila.celdas[t] || null; });
              return out;
            });
            renderDataTable(host.querySelector(`#costos-matriz-${idx}`), {
              rows: filasMatriz,
              emptyText: 'Sin variantes para esta escala.',
              selectable: false,
              columns: [
                { label: 'Modelo', render: (r) => esc(r.etiqueta) },
                ...matriz.talles.map((talle, i) => ({
                  label: String(talle),
                  align: 'center',
                  render: (r) => {
                    const celda = r[`t_${i}`];
                    if (!celda) return '<span class="muted">—</span>';
                    return `<div>${badgeMargenPct(celda.margen_pct, cfg)}<div class="muted text-sm">${fmtMoney(celda.margen)}</div></div>`;
                  },
                })),
                { label: 'Promedio', align: 'center', render: (r) => `<div>${badgeMargenPct(r.promPct, cfg)}<div class="muted text-sm">${fmtMoney(r.promMoney)}</div></div>` },
              ],
            });
          });
          host.querySelectorAll('[data-costos-matriz-img]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const matriz = matrices[Number(btn.dataset.costosMatrizImg)];
              if (!matriz) return;
              try {
                const columnas = [
                  { key: 'producto', label: 'Modelo', ancho: 260 },
                  ...matriz.talles.map((t, i) => ({ key: `t_${i}`, label: String(t), ancho: 92, align: 'right' })),
                  { key: 'promedio', label: 'Promedio', ancho: 100, align: 'right' },
                ];
                const filasImg = matriz.filas.map((fila) => {
                  const celdasArr = matriz.talles.map((t) => fila.celdas[t]).filter(Boolean);
                  const promPct = celdasArr.length ? celdasArr.reduce((s, c) => s + Number(c.margen_pct || 0), 0) / celdasArr.length : 0;
                  const out = { producto: fila.etiqueta, promedio: celdasArr.length ? `${fmtNum(promPct, 1)} %` : '—' };
                  matriz.talles.forEach((t, i) => { const c = fila.celdas[t]; out[`t_${i}`] = c ? `${fmtNum(c.margen_pct, 1)} %` : '—'; });
                  return out;
                });
                const res = await copiarTablaComoImagen({
                  titulo: `${CANALES.find(c => c.value === filters.canal)?.label || filters.canal} · ${filters.cuotas} cuota(s)${Number(filters.descuento_pct) > 0 ? ` · Desc. ${filters.descuento_pct}%` : ''} — Margen por talle`,
                  subtitulo: `Verde desde ${fmtNum(cfg.margen_verde_min_pct ?? 20, 1)}% · amarillo desde ${fmtNum(cfg.margen_amarillo_min_pct ?? 10, 1)}%`,
                  columnas,
                  filas: filasImg,
                  nombreArchivo: 'costos-matriz-talle.png',
                });
                toast(res === 'copiada' ? 'Imagen copiada al portapapeles' : 'Imagen descargada');
              } catch (err) { toast(err.message || 'No se pudo copiar la imagen', true); }
            });
          });
        };

        let modoCostos = persistedViewMode('ve_view_mode:costos', [
          { id: 'tabla' }, { id: 'matriz' },
        ], 'tabla');
        const aplicarModoCostos = () => {
          const esMatriz = modoCostos === 'matriz';
          root.querySelector('#costos-table-host')?.toggleAttribute('hidden', esMatriz);
          root.querySelector('#costos-matriz-host')?.toggleAttribute('hidden', !esMatriz);
          if (esMatriz) dibujarMatrizCostos();
        };
        renderViewSwitcher(root.querySelector('#costos-view-switch'), {
          active: modoCostos,
          modes: [
            { id: 'tabla', label: 'Tabla' },
            { id: 'matriz', label: 'Matriz por talles' },
          ],
          onChange: (modeId) => {
            modoCostos = modeId;
            savePersistedViewMode('ve_view_mode:costos', modeId);
            aplicarModoCostos();
          },
        });
        aplicarModoCostos();

      },
    });
  };

  await draw();
}
