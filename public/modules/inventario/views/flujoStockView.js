import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { copiarTablaComoImagen } from '../../../lib/copyTableImage.js';
import {


  mountPageView,
  renderMatrixTable,
  renderComboFlowChart,
  renderDataTable,
  showFormModal,
} from '../../../lib/engine/index.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


export async function renderFlujoStockView() {
  const root = document.getElementById('app-view');
  let granularidad = 'semana';
  let histPeriodos = 4;
  let proyPeriodos = 6;
  let filtroProducto = '';
  let filtroCategoria = '';
  let filtroRol = '';
  let soloQuiebres = false;
  let pronCanal = 'todos';
  let pronFilas = [];
  let pronObjetivo = 45;
  let pronLote = 1;
  try {
    pronCanal = localStorage.getItem('fs_pron_canal') || 'todos';
    pronObjetivo = Number(localStorage.getItem('fs_pron_objetivo')) || 45;
    pronLote = Number(localStorage.getItem('fs_pron_lote')) || 1;
  } catch { /* sin persistencia local: quedan los valores por defecto */ }

  const inventario = await api('/api/inventario').catch(loadFailed([]));
  const categorias = Array.from(new Set(inventario.map(i => i.categoria).filter(Boolean))).sort();

  const loadAndRender = async () => {
    const qs = new URLSearchParams({
      granularidad,
      hist: String(histPeriodos),
      proy: String(proyPeriodos),
    });
    if (filtroProducto) qs.set('producto_id', filtroProducto);
    if (filtroCategoria) qs.set('categoria', filtroCategoria);
    if (filtroRol) qs.set('rol', filtroRol);

    const data = await api(`/api/inventario/flujo-matriz?${qs.toString()}`);
    const res = data.resumen || {};
    const prodSel = data.producto_seleccionado;
    const udmLabel = prodSel ? prodSel.udm : 'un.';

    const buildFilterToolbar = (prefix) => `
      <div class="actions sx-f41bf6">
        <div class="pill-group">
          <button type="button" class="pill ${granularidad === 'semana' ? 'active' : ''}" data-fs-gran="semana">Por Semana</button>
          <button type="button" class="pill ${granularidad === 'mes' ? 'active' : ''}" data-fs-gran="mes">Por Mes</button>
        </div>
        <select class="fs-rol-sel w-auto input-sm" title="Tipo de producto">
          <option value="" ${filtroRol === '' ? 'selected' : ''}>Todos los tipos</option>
          <option value="insumos" ${filtroRol === 'insumos' ? 'selected' : ''}>Insumos</option>
          <option value="fabricados" ${filtroRol === 'fabricados' ? 'selected' : ''}>Fabricados</option>
        </select>
        <select class="fs-cat-sel w-auto input-sm" title="Categoría">
          <option value="">Todas las categorías</option>
          ${categorias.map(c => `<option value="${esc(c)}" ${c === filtroCategoria ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select class="fs-prod-sel w-auto input-sm sx-9cfe42" title="Producto">
          <option value="">Todos los productos (${inventario.length})</option>
          ${inventario
            .filter(p => !filtroCategoria || p.categoria === filtroCategoria)
            .map(p => `<option value="${p.id}" ${String(p.id) === String(filtroProducto) ? 'selected' : ''}>${esc(p.nombre)} (${esc(p.udm)})</option>`).join('')}
        </select>
        <select class="fs-hist-sel w-auto input-sm" title="Períodos históricos">
          ${[2, 4, 6, 8].map(n => `<option value="${n}" ${histPeriodos === n ? 'selected' : ''}>${n} ${granularidad === 'semana' ? 'sem.' : 'meses'} hist.</option>`).join('')}
        </select>
        <select class="fs-proy-sel w-auto input-sm" title="Períodos proyectados">
          ${[4, 6, 8, 12].map(n => `<option value="${n}" ${proyPeriodos === n ? 'selected' : ''}>+${n} ${granularidad === 'semana' ? 'sem.' : 'meses'} proy.</option>`).join('')}
        </select>
      </div>
    `;

    const matrizConceptoHtml = `
      <div class="card mb-md">
        <div id="fs-chart-inline"></div>
      </div>
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Matriz de Flujo de Stock por Concepto ${prodSel ? `— ${esc(prodSel.nombre)} (${esc(prodSel.udm)})` : '(Consolidado)'}</h2>
            <span class="muted text-sm">Hacé clic en cualquier celda subrayada para ver el detalle de Recepciones, Órdenes de Producción o Entregas de ese período.</span>
          </div>
          ${buildFilterToolbar('concepto')}
        </div>
        <div id="fs-matrix-concepto"></div>
      </div>
    `;

    const prodRowsFiltered = soloQuiebres
      ? (data.product_rows || []).filter(r => r.tiene_quiebre)
      : (data.product_rows || []);

    const matrizProductosHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Proyección de Saldos por Producto (${prodRowsFiltered.length})</h2>
            <span class="muted text-sm">Muestra el saldo proyectado al cierre de cada ${granularidad === 'semana' ? 'semana' : 'mes'}. En rojo se destacan los períodos con quiebre de stock.</span>
          </div>
          <div class="sx-b830ea">
            <label class="switch-field sx-b68435">
              <input type="checkbox" id="fs-only-quiebres" ${soloQuiebres ? 'checked' : ''} />
              <span>Solo con alerta / quiebre proyectado</span>
            </label>
            ${buildFilterToolbar('productos')}
          </div>
        </div>
        <div id="fs-matrix-productos"></div>
      </div>
    `;

    const graficoTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Curva de Stock</h2>
            <span class="muted text-sm">Seleccioná un producto arriba para analizar su curva de reposición, consumos por orden y stock mínimo.</span>
          </div>
          ${buildFilterToolbar('grafico')}
        </div>
        <div id="fs-chart-main" class="sx-8e86e5"></div>
      </div>
    `;

    const pronosticoTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Pronóstico de ventas</h2>
            <span class="muted text-sm">Promedio semanal de las últimas 12 semanas según ventas confirmadas, y proyección de cantidad para las próximas 4 semanas. La velocidad se corrige por los días sin stock cuando hay foto diaria suficiente.</span>
          </div>
          <button type="button" class="btn btn-secondary" id="fs-pron-copiar">Copiar como imagen</button>
        </div>
        <div class="card-body">
          <div class="form-grid">
            <label><span>Canal</span>
              <select id="fs-canal-sel">
                <option value="todos" ${pronCanal === 'todos' ? 'selected' : ''}>Todos los canales</option>
                <option value="woocommerce" ${pronCanal === 'woocommerce' ? 'selected' : ''}>WooCommerce</option>
                <option value="mercadolibre" ${pronCanal === 'mercadolibre' ? 'selected' : ''}>Mercado Libre</option>
                <option value="pos" ${pronCanal === 'pos' ? 'selected' : ''}>Punto de venta</option>
                <option value="interna" ${pronCanal === 'interna' ? 'selected' : ''}>Venta interna</option>
              </select>
            </label>
            <label><span>Días objetivo de cobertura</span><input type="number" id="fs-objetivo-inp" min="1" max="365" step="1" value="${esc(pronObjetivo)}" /></label>
            <label><span>Múltiplo de lote</span><input type="number" id="fs-lote-inp" min="1" max="1000" step="1" value="${esc(pronLote)}" /></label>
          </div>
        </div>
        <div id="fs-pronostico-host"></div>
      </div>
      <div class="card mt-md">
        <div class="card-header">
          <div>
            <h2>Lead times reales por taller</h2>
            <span class="muted text-sm">Promedio de duración real de etapas cerradas en los últimos 180 días (mínimo 3 muestras por taller).</span>
          </div>
        </div>
        <div id="fs-leadtimes-host"></div>
        <div class="card-header"><div><h3>Lead times por taller y etapa</h3></div></div>
        <div id="fs-leadtimes-etapa-host"></div>
      </div>
    `;

    mountPageView(root, {
      title: 'Flujo de Stock',
      subtitle: 'Evolución histórica y proyección futura por recepciones, consumos de producción y entregas.',
      actions: [
        { label: 'Existencias', href: '/inventario' },
        { label: 'Abastecimiento', href: '/cronograma' },
        { label: '+ Nueva Orden', href: '/ordenes/nueva', primary: true },
      ],
      kpis: [
        {
          label: 'Stock Actual',
          value: `${fmtNum(res.stock_actual || 0)} ${udmLabel}`,
        },
        {
          label: 'Alertas de Quiebre',
          value: String(res.quiebres_proyectados || 0),
          tone: (res.quiebres_proyectados || 0) > 0 ? 'danger' : 'ok',
          hint: `${res.productos_analizados || 0} productos`,
        },
      ],
      tabs: [
        { id: 'conceptos', label: 'Matriz de Flujo', html: matrizConceptoHtml },
        { id: 'productos', label: 'Saldos por Producto', badge: res.quiebres_proyectados || 0, html: matrizProductosHtml },
        { id: 'grafico', label: 'Curva de Stock', html: graficoTabHtml },
        { id: 'pronostico', label: 'Pronóstico de ventas', html: pronosticoTabHtml },
      ],
      defaultTab: 'conceptos',
      onAfterMount: (container) => {
        const fmtQty = (v) => `${fmtNum(v)} ${udmLabel}`;

        renderComboFlowChart(container.querySelector('#fs-chart-inline'), {
          series: data.chart_series || [],
          formatValue: (v) => fmtNum(v),
          unitLabel: udmLabel,
          title: prodSel ? `Curva de Stock: ${prodSel.nombre} (${prodSel.udm})` : 'Curva de Evolución de Stock Consolidado',
          subtitle: 'Línea continua: Histórico Real · Línea punteada: Proyección según OPs, Compras y Entregas · Barras: Entradas (+) y Salidas (-)',
          showMinLine: Boolean(prodSel || res.stock_minimo_ref > 0),
        });

        renderMatrixTable(container.querySelector('#fs-matrix-concepto'), {
          periods: data.periods || [],
          rows: data.rows || [],
          formatValue: fmtQty,
          totalColLabel: 'Total / Cierre',
        });

        renderMatrixTable(container.querySelector('#fs-matrix-productos'), {
          periods: data.periods || [],
          rows: prodRowsFiltered,
          formatValue: (v) => fmtNum(v),
          totalColLabel: 'Saldo Final Proy.',
          emptyText: soloQuiebres ? 'No hay productos con quiebre de stock proyectado en el horizonte.' : 'Sin productos para mostrar.',
        });

        renderComboFlowChart(container.querySelector('#fs-chart-main'), {
          series: data.chart_series || [],
          formatValue: (v) => fmtNum(v),
          unitLabel: udmLabel,
          title: prodSel ? `Evolución Detallada — ${prodSel.nombre} (${prodSel.udm})` : 'Evolución Detallada de Stock',
          subtitle: 'Pasá el cursor sobre cada barra o nodo para inspeccionar cantidades exactas por período.',
          showMinLine: true,
          minLabel: 'Stock Mínimo',
        });

        container.querySelectorAll('[data-fs-gran]').forEach(btn => {
          btn.addEventListener('click', () => {
            if (granularidad === btn.dataset.fsGran) return;
            granularidad = btn.dataset.fsGran;
            loadAndRender();
          });
        });

        container.querySelectorAll('.fs-rol-sel').forEach(sel => {
          sel.addEventListener('change', (e) => {
            filtroRol = e.target.value;
            loadAndRender();
          });
        });

        container.querySelectorAll('.fs-cat-sel').forEach(sel => {
          sel.addEventListener('change', (e) => {
            filtroCategoria = e.target.value;
            filtroProducto = '';
            loadAndRender();
          });
        });

        container.querySelectorAll('.fs-prod-sel').forEach(sel => {
          sel.addEventListener('change', (e) => {
            filtroProducto = e.target.value;
            loadAndRender();
          });
        });

        container.querySelectorAll('.fs-hist-sel').forEach(sel => {
          sel.addEventListener('change', (e) => {
            histPeriodos = Number(e.target.value) || 4;
            loadAndRender();
          });
        });

        container.querySelectorAll('.fs-proy-sel').forEach(sel => {
          sel.addEventListener('change', (e) => {
            proyPeriodos = Number(e.target.value) || 6;
            loadAndRender();
          });
        });

        container.querySelector('#fs-only-quiebres')?.addEventListener('change', (e) => {
          soloQuiebres = e.target.checked;
          loadAndRender();
        });

        const recargarPronostico = async () => {
          const hostPron = container.querySelector('#fs-pronostico-host');
          if (!hostPron) return;
          const qsPron = new URLSearchParams({ semanas: '12', proyectar: '4', canal: pronCanal, objetivo_dias: String(pronObjetivo), lote_base: String(pronLote) });
          const datosPron = await api(`/api/inventario/proyeccion-ventas?${qsPron.toString()}`).catch(() => null);
          const filasPron = datosPron?.filas || [];
          pronFilas = filasPron;
          renderDataTable(hostPron, {
            tableKey: 'fs-pronostico',
            rows: filasPron,
            emptyText: 'Sin ventas confirmadas en las últimas 12 semanas para este canal.',
            columns: [
              { label: 'Producto / modelo', render: (r) => esc(r.nombre) },
              { label: 'Prom. semanal', align: 'right', render: (r) => fmtNum(r.promedio_semanal) },
              { label: 'Última semana', align: 'right', render: (r) => fmtNum(r.ultima_semana) },
              { label: 'Proyección 4 sem.', align: 'right', render: (r) => fmtNum(r.proyectar_cantidad) },
              { label: 'Disponible', align: 'right', render: (r) => fmtNum(r.disponible_total || 0) },
              { label: 'En camino', align: 'right', render: (r) => fmtNum(r.en_camino_total || 0) },
              { label: 'Sugerido a producir', align: 'right', render: (r) => Number(r.sugerido_total || 0) > 0 ? `<strong>${fmtNum(r.sugerido_total)}</strong>` : '' },
              { label: 'Velocidad', render: (r) => `<span class="badge ${r.modo_velocidad === 'des-censurada' ? 'badge-info' : 'badge-muted'}" title="Días vendibles ${esc(r.dias_vendibles || 0)} de ${esc(r.dias_foto || 0)} días con foto">${esc(r.modo_velocidad === 'des-censurada' ? 'Des-censurada' : 'Promedio')} · ${esc(r.confianza || 'Baja')}</span>${r.spike_promocional ? ' <span class="badge badge-warn" title="La última semana concentra gran parte de la ventana: la velocidad la excluye">Spike promo</span>' : ''}` },
              {
                label: 'Acción', align: 'right',
                render: (r, filaIdx) => Number(r.sugerido_total || 0) > 0 && r.plantilla_id
                  ? `<button type="button" class="btn btn-sm btn-primary" data-fs-orden-borrador="${esc(filaIdx)}">Orden de producción</button> <button type="button" class="btn btn-sm" data-fs-oc-borrador="${esc(filaIdx)}">OC borrador</button>` : '',
              },
            ],
          });
          hostPron.querySelectorAll('[data-fs-orden-borrador]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const fila = filasPron[Number(btn.dataset.fsOrdenBorrador)];
              if (!fila?.plantilla_id) return;
              btn.disabled = true;
              try {
                const lineasOrden = (fila.variantes || []).filter((v) => Number(v.sugerido || 0) > 0)
                  .map((v) => ({ producto_id: v.producto_id, cantidad: Number(v.sugerido) }));
                if (!lineasOrden.length) { toast('No hay cantidad sugerida para este producto.'); return; }
                const creada = await api('/api/ordenes', {
                  method: 'POST',
                  body: {
                    plantilla_id: fila.plantilla_id,
                    fecha_inicio: new Date().toISOString().slice(0, 10),
                    lineas: lineasOrden,
                    notas: `Sugerencia del pronóstico de ventas (${fila.nombre})`,
                  },
                });
                toast('Orden de producción creada en borrador');
                if (creada?.id) navigate(`/ordenes/${creada.id}`);
              } catch (err) {
                toast(err.message, true);
                btn.disabled = false;
              }
            });
          });
        };
        hostPron.querySelectorAll('[data-fs-oc-borrador]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const fila = filasPron[Number(btn.dataset.fsOcBorrador)];
            if (!fila?.plantilla_id) return;
            const proveedores = await api('/api/contactos?es_proveedor=1&limit=200').catch(() => []);
            showFormModal({
              title: `Orden de compra desde el pronóstico — ${fila.nombre}`,
              submitText: 'Crear OC borrador',
              initialState: { proveedor_id: '' },
              fields: [
                {
                  name: 'proveedor_id', label: 'Proveedor', type: 'select', required: true,
                  options: [
                    { value: '', label: 'Elegir proveedor…' },
                    ...(proveedores || []).map((p) => ({ value: String(p.id), label: p.nombre || `#${p.id}` })),
                  ],
                  help: `Cantidad sugerida: ${fmtNum(fila.sugerido_total)}. Se crea en borrador, revisable antes de enviar.`,
                },
              ],
              onSubmit: async (data) => {
                try {
                  const creada = await api('/api/ordenes-compra/desde-pronostico', {
                    method: 'POST',
                    body: { plantilla_id: fila.plantilla_id, proveedor_id: Number(data.proveedor_id) },
                  });
                  toast('Orden de compra creada en borrador desde el pronóstico');
                  if (creada?.id) navigate(`/ordenes-compra/${creada.id}`);
                  return true;
                } catch (err) { toast(err.message, true); throw err; }
              },
            });
          });
        });
        container.querySelector('#fs-pron-copiar')?.addEventListener('click', async () => {
          if (!pronFilas.length) { toast('No hay filas de pronóstico para copiar.'); return; }
          try {
            const res = await copiarTablaComoImagen({
              titulo: 'Pronóstico de ventas',
              subtitulo: `Últimas 12 semanas · canal ${pronCanal === 'todos' ? 'todos' : pronCanal} · objetivo ${pronObjetivo} días`,
              columnas: [
                { key: 'nombre', label: 'Producto / modelo', ancho: 300 },
                { key: 'promedio_semanal', label: 'Prom. semanal', ancho: 120, align: 'right', num: true },
                { key: 'proyectar_cantidad', label: 'Proyección 4 sem.', ancho: 140, align: 'right', num: true },
                { key: 'disponible_total', label: 'Disponible', ancho: 110, align: 'right', num: true },
                { key: 'en_camino_total', label: 'En camino', ancho: 110, align: 'right', num: true },
                { key: 'sugerido_total', label: 'Sugerido', ancho: 110, align: 'right', num: true },
              ],
              filas: pronFilas,
              nombreArchivo: 'pronostico-ventas.png',
            });
            toast(res === 'copiada' ? 'Imagen copiada al portapapeles' : 'Imagen descargada');
          } catch (err) { toast(err.message || 'No se pudo copiar la imagen', true); }
        });
        container.querySelector('#fs-canal-sel')?.addEventListener('change', (e) => {
          pronCanal = e.target.value;
          try { localStorage.setItem('fs_pron_canal', pronCanal); } catch { /* sin persistencia */ }
          recargarPronostico();
        });
        container.querySelector('#fs-objetivo-inp')?.addEventListener('change', (e) => {
          pronObjetivo = Math.max(1, Math.min(365, Number(e.target.value) || 45));
          try { localStorage.setItem('fs_pron_objetivo', String(pronObjetivo)); } catch { /* sin persistencia */ }
          recargarPronostico();
        });
        container.querySelector('#fs-lote-inp')?.addEventListener('change', (e) => {
          pronLote = Math.max(1, Math.min(1000, Math.round(Number(e.target.value) || 1)));
          try { localStorage.setItem('fs_pron_lote', String(pronLote)); } catch { /* sin persistencia */ }
          recargarPronostico();
        });
        void (async () => {
          const hostPron = container.querySelector('#fs-pronostico-host');
          if (hostPron) await recargarPronostico();
          const hostLead = container.querySelector('#fs-leadtimes-host');
          if (hostLead) {
            const leads = await api('/api/produccion/lead-times-reales?dias=180').catch(() => []);
            renderDataTable(hostLead, {
              tableKey: 'fs-leadtimes',
              rows: Array.isArray(leads) ? leads : [],
              emptyText: 'Sin talleres con 3 o más etapas cerradas en 180 días.',
              columns: [
                { label: 'Taller', render: (r) => esc(r.nombre) },
                { label: 'Promedio real (días)', align: 'right', render: (r) => fmtNum(r.promedio_dias) },
                { label: 'Muestras', align: 'right', render: (r) => fmtNum(r.muestras) },
              ],
            });
            const hostLeadEtapa = container.querySelector('#fs-leadtimes-etapa-host');
            if (hostLeadEtapa) {
              const filasEtapa = (Array.isArray(leads) ? leads : []).flatMap((t) => (t.etapas || []).map((e) => ({
                taller: t.nombre,
                etapa: e.etapa,
                promedio_dias: e.promedio_dias,
                muestras: e.muestras,
              })));
              renderDataTable(hostLeadEtapa, {
                tableKey: 'fs-leadtimes-etapa',
                rows: filasEtapa,
                emptyText: 'Sin etapas con 3 o más cierres en 180 días.',
                columns: [
                  { label: 'Taller', render: (r) => esc(r.taller) },
                  { label: 'Etapa', render: (r) => esc(r.etapa) },
                  { label: 'Promedio real (días)', align: 'right', render: (r) => fmtNum(r.promedio_dias) },
                  { label: 'Muestras', align: 'right', render: (r) => fmtNum(r.muestras) },
                ],
              });
            }
          }
        })();
      },
    });
  };

  await loadAndRender();
}
