import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable, renderGroupedBarsChart, renderKpiStrip, showConfirmModal } from '../../../lib/engine/index.js';

/**
 * Tableros: composición de widgets sobre reportes BI guardados.
 * Cada widget referencia un reporte (definición de /configuracion/bi) y se
 * visualiza como tabla, gráfico de barras o KPI. La ejecución y los permisos
 * por fuente los resuelve el backend; acá solo se arma y se pinta.
 */
export async function renderTablerosView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  mountPageView(root, {
    title: 'Tableros e informes',
    subtitle: 'Armá tu pantalla con reportes guardados: elegí qué widgets mostrar y cómo. Los reportes se crean en Configuración → Reportes a medida.',
    bodyHtml: `
      <div class="card mb-md">
        <div class="card-header"><div><h3>Nuevo tablero</h3></div></div>
        <div class="form-grid">
          <label>Nombre<input type="text" id="tab-nombre" class="input" placeholder="Ej. Panel del dueño"></label>
        </div>
        <div class="actions mt-md"><button type="button" class="btn btn-primary" id="tab-crear">Crear tablero vacío</button> <button type="button" class="btn btn-secondary" id="tab-panel-dueno">Crear Panel del dueño</button></div>
      </div>
      <div class="card mb-md">
        <div class="card-header"><div><h3>Mis tableros</h3></div></div>
        <div id="tab-lista"><p class="muted">Cargando…</p></div>
      </div>
      <div class="card mb-md">
        <div class="card-header"><div><h3>Agregar un widget</h3></div></div>
        <div class="form-grid">
          <label>Tablero destino<select id="tab-destino" class="input"></select></label>
          <label>Reporte<select id="tab-reporte" class="input"></select></label>
          <label>Visualización<select id="tab-tipo" class="input"><option value="tabla">Tabla</option><option value="grafico">Gráfico de barras</option><option value="kpi">KPI (un número)</option></select></label>
          <label>Ancho<select id="tab-ancho" class="input"><option value="3">Chico (¼)</option><option value="4">Mediano (⅓)</option><option value="6" selected>Grande (½)</option><option value="12">Completo</option></select></label>
          <label>Título (opcional)<input type="text" id="tab-titulo" class="input" placeholder="Título del widget"></label>
        </div>
        <div class="actions mt-md"><button type="button" class="btn btn-secondary" id="tab-agregar-widget">Agregar widget</button></div>
      </div>
      <div class="card">
        <div class="card-header"><div><h3 id="tab-detalle-titulo">Tablero</h3></div><div class="actions"><button type="button" class="btn btn-sm" id="tab-actualizar" hidden>Actualizar</button></div></div>
        <div id="tab-detalle"><p class="muted">Abrí un tablero de la lista para verlo acá.</p></div>
      </div>`,
  });

  let tableros = [];
  let definiciones = [];
  let abiertoId = null;

  const pintarWidget = (host, widget) => {
    const titulo = esc(widget.titulo || 'Widget');
    if (widget.error) {
      host.innerHTML = `<h4>${titulo}</h4><p class="muted">No se pudo cargar: ${esc(widget.error)}</p>`;
      return;
    }
    host.innerHTML = `<h4>${titulo}</h4><div class="bi-widget-cuerpo"></div>`;
    const cuerpo = host.querySelector('.bi-widget-cuerpo');
    if (widget.tipo === 'kpi') {
      renderKpiStrip(cuerpo, [{ label: widget.titulo || 'Valor', value: widget.valor === null || widget.valor === undefined ? '—' : fmtNum(widget.valor) }]);
      return;
    }
    if (widget.tipo === 'grafico') {
      const columnas = widget.columnas || [];
      const catCampo = columnas[0]?.campo;
      const seriesCampos = columnas.slice(1).filter((c) => (widget.filas || []).some((f) => Number.isFinite(Number(f[c.campo]))));
      if (!catCampo || !seriesCampos.length) {
        cuerpo.innerHTML = '<p class="muted">Este reporte no tiene columnas numéricas para graficar.</p>';
        return;
      }
      renderGroupedBarsChart(cuerpo, {
        bare: true,
        groups: (widget.filas || []).map((f) => ({
          label: String(f[catCampo] ?? ''),
          values: seriesCampos.map((c) => Number(f[c.campo]) || 0),
        })),
        series: seriesCampos.map((c) => ({ label: c.label })),
      });
      return;
    }
    renderDataTable(cuerpo, {
      rows: widget.filas || [],
      emptyText: 'Sin resultados.',
      columns: (widget.columnas || []).map((c) => ({ label: c.label, render: (r) => esc(r[c.campo] ?? '—') })),
    });
  };

  const abrirTablero = async (id) => {
    abiertoId = Number(id);
    try {
      const res = await api(`/api/config/bi/tableros/${abiertoId}/ejecutar`, { method: 'POST', body: {} });
      const tituloEl = root.querySelector('#tab-detalle-titulo');
      if (tituloEl) tituloEl.textContent = res.tablero?.nombre || 'Tablero';
      const detalle = root.querySelector('#tab-detalle');
      const btnActualizar = root.querySelector('#tab-actualizar');
      if (btnActualizar) btnActualizar.hidden = false;
      if (!detalle) return;
      if (!(res.widgets || []).length) {
        detalle.innerHTML = '<p class="muted">Este tablero todavía no tiene widgets. Agregá el primero con el formulario de arriba.</p>';
        return;
      }
      detalle.innerHTML = `<div class="bi-tablero-grid">${res.widgets.map((w, i) => `<div class="card bi-widget bi-span-${w.ancho || 6}" data-bi-widget="${i}"></div>`).join('')}</div>`;
      res.widgets.forEach((w, i) => {
        const host = detalle.querySelector(`[data-bi-widget="${i}"]`);
        if (host) pintarWidget(host, w);
      });
    } catch (err) { toast(err.message, true); }
  };

  const dibujar = async () => {
    tableros = await api('/api/config/bi/tableros').catch(() => []);
    definiciones = await api('/api/config/bi/definiciones').catch(() => []);
    renderDataTable(root.querySelector('#tab-lista'), {
      rows: tableros || [],
      emptyText: 'Todavía no creaste ningún tablero.',
      columns: [
        { label: 'Nombre', render: (r) => esc(r.nombre || '—') },
        { label: 'Widgets', align: 'right', render: (r) => String((r.definicion?.widgets || []).length) },
        {
          label: 'Acciones', align: 'right',
          render: (r) => `<button type="button" class="btn btn-sm" data-tab-abrir="${esc(r.id)}">Abrir</button> <button type="button" class="btn btn-sm btn-danger" data-tab-borrar="${esc(r.id)}">Borrar</button>`,
        },
      ],
    });
    const selTab = root.querySelector('#tab-destino');
    if (selTab) selTab.innerHTML = (tableros || []).map((t) => `<option value="${esc(t.id)}">${esc(t.nombre || '')}</option>`).join('') || '<option value="">Sin tableros</option>';
    const selRep = root.querySelector('#tab-reporte');
    if (selRep) selRep.innerHTML = (definiciones || []).map((d) => `<option value="${esc(d.id)}">${esc(d.nombre || '')} (${esc(d.fuente || '')})</option>`).join('') || '<option value="">Sin reportes guardados</option>';

    root.querySelectorAll('[data-tab-abrir]').forEach((btn) => btn.addEventListener('click', () => abrirTablero(btn.dataset.tabAbrir)));
    root.querySelectorAll('[data-tab-borrar]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Borrar este tablero? Los reportes guardados no se tocan.', { title: 'Borrar tablero', confirmText: 'Borrar' }))) return;
      try {
        await api(`/api/config/bi/tableros/${btn.dataset.tabBorrar}`, { method: 'DELETE' });
        if (abiertoId === Number(btn.dataset.tabBorrar)) abiertoId = null;
        await dibujar();
      } catch (err) { toast(err.message, true); }
    }));
  };

  root.querySelector('#tab-crear')?.addEventListener('click', async () => {
    const nombre = root.querySelector('#tab-nombre')?.value?.trim();
    if (!nombre) { toast('Poné un nombre al tablero.', true); return; }
    try {
      const creado = await api('/api/config/bi/tableros', { method: 'POST', body: { nombre, widgets: [] } });
      toast('Tablero creado');
      await dibujar();
      if (creado?.id) await abrirTablero(creado.id);
    } catch (err) { toast(err.message, true); }
  });

  root.querySelector('#tab-panel-dueno')?.addEventListener('click', async () => {
    try {
      const panel = await api('/api/config/bi/tableros/panel-dueno', { method: 'POST', body: {} });
      toast('Panel del dueño listo');
      await dibujar();
      if (panel?.id) await abrirTablero(panel.id);
    } catch (err) { toast(err.message, true); }
  });

  root.querySelector('#tab-agregar-widget')?.addEventListener('click', async () => {
    const tableroId = root.querySelector('#tab-destino')?.value;
    const reporteId = root.querySelector('#tab-reporte')?.value;
    if (!tableroId) { toast('Creá primero un tablero.', true); return; }
    if (!reporteId) { toast('Guardá primero un reporte en Configuración → Reportes a medida.', true); return; }
    try {
      await api(`/api/config/bi/tableros/${tableroId}/widgets`, {
        method: 'POST',
        body: {
          reporte_id: Number(reporteId),
          tipo: root.querySelector('#tab-tipo')?.value || 'tabla',
          ancho: Number(root.querySelector('#tab-ancho')?.value || 6),
          titulo: root.querySelector('#tab-titulo')?.value?.trim() || '',
        },
      });
      toast('Widget agregado');
      await dibujar();
      await abrirTablero(tableroId);
    } catch (err) { toast(err.message, true); }
  });

  root.querySelector('#tab-actualizar')?.addEventListener('click', () => { if (abiertoId) void abrirTablero(abiertoId); });

  await dibujar();
}
