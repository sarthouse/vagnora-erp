import { api, toast } from '../../../lib/api.js';
import { PARAMETROS_COSTO_CANAL } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtNum, renderActionBtn, badgeMargenPct } from '../../../lib/format.js';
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

const TONOS_MARGEN_IMG = {
  'badge-ok': { fondo: '#dcfce7', texto: '#166534' },
  'badge-warn': { fondo: '#fef9c3', texto: '#854d0e' },
  'badge-danger': { fondo: '#fee2e2', texto: '#991b1b' },
};

function copiarFilasComoImagen(filasSel, { titulo = 'Costos consolidados', cfg = {} } = {}) {
  return new Promise((resolve, reject) => {
    const columnas = [
      { label: 'Producto', key: 'nombre', ancho: 250, align: 'left' },
      { label: 'Costo s/IVA', key: 'costo_neto', ancho: 105, align: 'right', money: true },
      { label: 'Precio c/IVA', key: 'precio', ancho: 110, align: 'right', money: true },
      { label: 'IIBB', key: 'iibb', ancho: 80, align: 'right', money: true },
      { label: 'Comisión', key: 'comision', ancho: 95, align: 'right', money: true },
      { label: 'Financiación', key: 'financiacion', ancho: 105, align: 'right', money: true },
      { label: 'Adquisición', key: 'adquisicion', ancho: 105, align: 'right', money: true },
      { label: 'Envío', key: 'envio', ancho: 75, align: 'right', money: true },
      { label: 'Gestión', key: 'gestion', ancho: 85, align: 'right', money: true },
      { label: 'Margen $', key: 'margen', ancho: 115, align: 'right', money: true, margen: true },
      { label: 'Margen %', key: 'margen_pct', ancho: 85, align: 'right', pct: true, margen: true },
    ];
    const escala = 2;
    const pad = 16;
    const altoFila = 26;
    const altoTitulo = 34;
    const anchoTotal = columnas.reduce((s, c) => s + c.ancho, 0) + pad * 2;
    const canvas = document.createElement('canvas');
    canvas.width = anchoTotal * escala;
    canvas.height = (altoTitulo + altoFila * (filasSel.length + 1) + pad * 2) * escala;
    const ctx = canvas.getContext('2d');
    ctx.scale(escala, escala);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, anchoTotal, canvas.height / escala);
    ctx.fillStyle = '#111827';
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(titulo, pad, pad + altoTitulo / 2 - 4);
    ctx.font = '400 12px system-ui, sans-serif';
    ctx.fillStyle = '#6b7280';
    ctx.fillText(`${filasSel.length} producto(s) · Verde desde ${fmtNum(cfg.margen_verde_min_pct ?? 20, 1)}% · Amarillo desde ${fmtNum(cfg.margen_amarillo_min_pct ?? 10, 1)}%`, pad, pad + altoTitulo - 8);

    let y = pad + altoTitulo;
    const dibujarFila = (items, esHeader) => {
      let x = pad;
      for (let ci = 0; ci < columnas.length; ci++) {
        const col = columnas[ci];
        if (esHeader) {
          ctx.fillStyle = '#f3f4f6';
          ctx.fillRect(x, y, col.ancho, altoFila);
        }
        ctx.font = esHeader ? '600 12px system-ui, sans-serif' : '13px system-ui, sans-serif';
        ctx.fillStyle = esHeader ? '#374151' : '#111827';
        const txt = esHeader ? col.label : (col.money ? fmtMoney(items[col.key]) : (col.pct ? `${fmtNum(items[col.key], 1)}%` : String(items[col.key] ?? '')));
        const txtCorto = txt.length > 34 ? txt.slice(0, 33) + '…' : txt;
        if (col.align === 'right') {
          ctx.textAlign = 'right';
          ctx.fillText(txtCorto, x + col.ancho - 8, y + altoFila / 2 + 1);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(txtCorto, x + 8, y + altoFila / 2 + 1);
        }
        x += col.ancho;
      }
      ctx.textAlign = 'left';
      y += altoFila;
    };

    dibujarFila(null, true);
    let zebra = false;
    for (const f of filasSel) {
      const y0 = y;
      const clase = f.margen_pct >= Number(cfg.margen_verde_min_pct ?? 20) ? 'badge-ok'
        : f.margen_pct >= Number(cfg.margen_amarillo_min_pct ?? 10) ? 'badge-warn' : 'badge-danger';
      const tono = TONOS_MARGEN_IMG[clase];
      let x = pad;
      if (zebra) {
        ctx.fillStyle = '#f9fafb';
        ctx.fillRect(x, y0, anchoTotal - pad * 2, altoFila);
      }
      for (const col of columnas) {
        if (col.margen) {
          ctx.fillStyle = tono.fondo;
          ctx.fillRect(x, y0, col.ancho, altoFila);
        }
        x += col.ancho;
      }
      ctx.fillStyle = '#111827';
      ctx.font = '13px system-ui, sans-serif';
      x = pad;
      for (const col of columnas) {
        const esMargen = !!col.margen;
        ctx.fillStyle = esMargen ? tono.texto : '#111827';
        ctx.font = esMargen ? '600 13px system-ui, sans-serif' : '13px system-ui, sans-serif';
        const txt = col.money ? fmtMoney(f[col.key]) : (col.pct ? `${fmtNum(f[col.key], 1)}%` : (col.key === 'nombre' ? `${f.nombre}${f.sku ? ` (${f.sku})` : ''}` : String(f[col.key] ?? '')));
        const txtCorto = txt.length > 36 ? txt.slice(0, 35) + '…' : txt;
        if (col.align === 'right') {
          ctx.textAlign = 'right';
          ctx.fillText(txtCorto, x + col.ancho - 8, y0 + altoFila / 2 + 1);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(txtCorto, x + 8, y0 + altoFila / 2 + 1);
        }
        x += col.ancho;
      }
      ctx.textAlign = 'left';
      zebra = !zebra;
      y += altoFila;
    }

    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error('No se pudo generar la imagen.'));
      try {
        if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          return resolve('copiada');
        }
        throw new Error('clipboard no disponible');
      } catch {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'costos-seleccionados.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        return resolve('descargada');
      }
    }, 'image/png');
  });
}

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
                        iibb: prom('iibb'),
                        comision: prom('comision'),
                        financiacion: prom('financiacion'),
                        adquisicion: prom('adquisicion'),
                        envio: prom('envio'),
                        gestion: prom('gestion'),
                        margen: prom('margen'),
                        margen_pct: prom('margen_pct'),
                        plantilla_nombre: plantilla,
                      });
                    } else {
                      paraDibujar.push(...selGrupo);
                    }
                  }
                  const modo = await copiarFilasComoImagen(paraDibujar, {
                    titulo: `${CANALES.find(c => c.value === filters.canal)?.label || filters.canal} · ${filters.cuotas} cuota(s) — Costos consolidados`,
                    cfg,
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
      },
    });
  };

  await draw();
}
