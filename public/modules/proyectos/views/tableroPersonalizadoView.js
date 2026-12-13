import { api, toast } from '../../../lib/api.js';
import { ESTADOS_TAREA } from '../../../lib/ssotConstants.js';
import { esc, fmtDate, fmtNum, sanitizeRichHtml } from '../../../lib/format.js';
import {
  mountPageView,
  renderDataTable,
  renderKanbanBoard,
  renderCalendarView,
  renderComboFlowChart,
  createModal,
  showConfirmModal,
} from '../../../lib/engine/index.js';

const WIDGET_TIPOS = [
  { value: 'kpis', label: 'Resumen de Indicadores' },
  { value: 'grafico_carga', label: 'Gráfico de Horas por Persona' },
  { value: 'lista_tareas', label: 'Lista de Tareas' },
  { value: 'kanban', label: 'Tablero de Columnas' },
  { value: 'calendario', label: 'Calendario Resumido' },
  { value: 'articulo', label: 'Artículo Fijado' },
  { value: 'hoja', label: 'Tabla / Hoja Rápida' },
];

const ESTADOS_TAREA_LIST = [
  ESTADOS_TAREA.PENDIENTE,
  ESTADOS_TAREA.EN_PROCESO,
  ESTADOS_TAREA.EN_REVISION,
  ESTADOS_TAREA.COMPLETADA,
];

export async function renderTableroPersonalizadoView() {
  const root = document.getElementById('app-view');
  let selectedTableroId = null;

  const openTableroModal = (tablero = null, proyectos = []) => {
    const isEdit = Boolean(tablero?.id);
    const widgets = (tablero?.widgets?.length ? tablero.widgets : [
      { id: 'w1', tipo: 'kpis', titulo: 'Resumen Ejecutivo', config: {} },
      { id: 'w2', tipo: 'grafico_carga', titulo: 'Horas por Persona', config: {} },
      { id: 'w3', tipo: 'lista_tareas', titulo: 'Tareas Activas', config: {} },
    ]).map(w => ({ ...w }));

    createModal({
      title: isEdit ? `Configurar · ${tablero.nombre}` : 'Nuevo Tablero Personalizado',
      size: 'lg',
      bodyHtml: `
        <form id="form-tablero-modal" class="form-grid">
          <label>
            <span>Nombre *</span>
            <input type="text" name="nombre" required value="${esc(tablero?.nombre || '')}" placeholder="Ej: Mi Tablero Semanal" />
          </label>
          <label>
            <span>Proyecto (opcional)</span>
            <select name="proyecto_id" ${isEdit ? 'disabled' : ''}>
              <option value="">-- Todos los proyectos --</option>
              ${proyectos.map(p => `<option value="${p.id}" ${String(tablero?.proyecto_id || '') === String(p.id) ? 'selected' : ''}>${esc(p.codigo)} · ${esc(p.nombre)}</option>`).join('')}
            </select>
          </label>
          <div class="full">
            <div class="card-header">
              <strong>Bloques del Tablero</strong>
              <button type="button" class="btn btn-sm" id="btn-tb-add-w">+ Agregar Bloque</button>
            </div>
            <div id="tb-widgets-cfg" class="tb-widgets-cfg"></div>
          </div>
        </form>
      `,
      footerHtml: `
        <div class="sx-dc0d28">
          <div>${isEdit ? '<button type="button" id="btn-tb-del" class="btn btn-danger">Eliminar</button>' : ''}</div>
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-tablero-modal" class="btn btn-primary">${isEdit ? 'Guardar Tablero' : 'Crear Tablero'}</button>
          </div>
        </div>
      `,
      onMount: (el, cleanup) => {
        const cfgHost = el.querySelector('#tb-widgets-cfg');

        const drawWidgetsCfg = () => {
          cfgHost.innerHTML = widgets.length
            ? widgets.map((w, i) => `
              <div class="tb-widget-cfg-row" data-w-idx="${i}">
                <select class="input-sm" data-w-tipo="${i}">
                  ${WIDGET_TIPOS.map(t => `<option value="${t.value}" ${w.tipo === t.value ? 'selected' : ''}>${t.label}</option>`).join('')}
                </select>
                <input type="text" class="input-sm" data-w-titulo="${i}" value="${esc(w.titulo)}" placeholder="Título del bloque" />
                <div class="ve-toolbar-actions">
                  <button type="button" class="btn btn-sm" data-w-up="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
                  <button type="button" class="btn btn-sm" data-w-down="${i}" ${i === widgets.length - 1 ? 'disabled' : ''}>↓</button>
                  <button type="button" class="btn btn-sm btn-danger" data-w-rm="${i}">Quitar</button>
                </div>
              </div>
            `).join('')
            : '<p class="muted">Sin bloques. Agregá al menos uno.</p>';

          cfgHost.querySelectorAll('[data-w-tipo]').forEach(s => {
            s.addEventListener('change', () => { widgets[Number(s.dataset.wTipo)].tipo = s.value; });
          });
          cfgHost.querySelectorAll('[data-w-titulo]').forEach(inp => {
            inp.addEventListener('input', () => { widgets[Number(inp.dataset.wTitulo)].titulo = inp.value; });
          });
          cfgHost.querySelectorAll('[data-w-up]').forEach(b => {
            b.addEventListener('click', () => {
              const i = Number(b.dataset.wUp);
              if (i > 0) { [widgets[i - 1], widgets[i]] = [widgets[i], widgets[i - 1]]; drawWidgetsCfg(); }
            });
          });
          cfgHost.querySelectorAll('[data-w-down]').forEach(b => {
            b.addEventListener('click', () => {
              const i = Number(b.dataset.wDown);
              if (i < widgets.length - 1) { [widgets[i + 1], widgets[i]] = [widgets[i], widgets[i + 1]]; drawWidgetsCfg(); }
            });
          });
          cfgHost.querySelectorAll('[data-w-rm]').forEach(b => {
            b.addEventListener('click', () => {
              widgets.splice(Number(b.dataset.wRm), 1);
              drawWidgetsCfg();
            });
          });
        };

        drawWidgetsCfg();
        el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
        el.querySelector('#btn-tb-add-w')?.addEventListener('click', () => {
          widgets.push({ id: `w_${Date.now()}`, tipo: 'lista_tareas', titulo: 'Nuevo Bloque', config: {} });
          drawWidgetsCfg();
        });
        el.querySelector('#btn-tb-del')?.addEventListener('click', async () => {
          if (!(await showConfirmModal(`¿Eliminar el tablero "${tablero.nombre}"?`))) return;
          await api(`/api/proyecto-tableros/${tablero.id}`, { method: 'DELETE' });
          selectedTableroId = null;
          toast('Tablero eliminado');
          cleanup();
          await draw();
        });
        el.querySelector('#form-tablero-modal')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = {
            nombre: fd.get('nombre'),
            proyecto_id: fd.get('proyecto_id') ? Number(fd.get('proyecto_id')) : null,
            widgets,
          };
          try {
            if (isEdit) {
              await api(`/api/proyecto-tableros/${tablero.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              toast('Tablero actualizado');
            } else {
              const res = await api('/api/proyecto-tableros', { method: 'POST', body: JSON.stringify(payload) });
              selectedTableroId = res.id;
              toast('Tablero creado');
            }
            cleanup();
            await draw();
          } catch (err) {
            toast(err.message, true);
          }
        });
      },
    });
  };

  const draw = async () => {
    const [proyectos, tableros, productividad] = await Promise.all([
      api('/api/proyectos').catch(() => []),
      api('/api/proyecto-tableros').catch(() => []),
      api('/api/proyectos/productividad').catch(() => ({ por_miembro: [] })),
    ]);

    const current = tableros.find(t => t.id === selectedTableroId) || tableros[0] || null;
    if (current) selectedTableroId = current.id;

    const pidQuery = current?.proyecto_id ? `?proyecto_id=${current.proyecto_id}` : '';
    const [tareas, calItems, docs, hojas] = await Promise.all([
      api(`/api/tareas${pidQuery}`).catch(() => []),
      api(`/api/proyectos/calendario${pidQuery}`).catch(() => []),
      api(`/api/proyecto-documentos${pidQuery}`).catch(() => []),
      api(`/api/proyecto-hojas${pidQuery}`).catch(() => []),
    ]);

    const widgets = current?.widgets?.length ? current.widgets : [
      { id: 'def1', tipo: 'kpis', titulo: 'Resumen General' },
      { id: 'def2', tipo: 'grafico_carga', titulo: 'Carga y Horas del Equipo' },
      { id: 'def3', tipo: 'lista_tareas', titulo: 'Tareas Pendientes y En Proceso' },
    ];

    mountPageView(root, {
      title: 'Tableros y Productividad',
      subtitle: 'Armá tu tablero con bloques configurables y seguí el rendimiento del equipo.',
      actions: [
        { label: 'Proyectos', href: '/proyectos' },
        ...(current ? [{ label: 'Configurar Bloques', onClick: () => openTableroModal(current, proyectos) }] : []),
        { label: '+ Nuevo Tablero', primary: true, onClick: () => openTableroModal(null, proyectos) },
      ],
      kpis: [
        { label: 'Tareas Totales', value: String(productividad.tareas_total || 0) },
        { label: 'Completadas', value: String(productividad.tareas_completadas || 0), tone: 'success' },
        { label: 'Cumplimiento en Término', value: productividad.cumplimiento_pct !== null && productividad.cumplimiento_pct !== undefined ? `${productividad.cumplimiento_pct}%` : '-', tone: 'info' },
        { label: 'Facturables / Internas', value: `${fmtNum(productividad.horas_facturables || 0, 1)} / ${fmtNum(productividad.horas_internas || 0, 1)} h` },
      ],
      tabs: [
        {
          id: 'tablero',
          label: 'Mi Tablero',
          html: `
            ${tableros.length ? `
              <div class="card">
                <div class="ve-toolbar-actions">
                  <label>
                    <span>Tablero activo:</span>
                    <select id="tb-select" class="input-sm">
                      ${tableros.map(t => `<option value="${t.id}" ${current?.id === t.id ? 'selected' : ''}>${esc(t.nombre)}</option>`).join('')}
                    </select>
                  </label>
                </div>
              </div>
            ` : ''}
            <div id="tb-widgets-grid" class="tb-widgets-grid">
              ${widgets.map((w, i) => `
                <div class="card">
                  <div class="card-header"><h2>${esc(w.titulo)}</h2></div>
                  <div id="tb-widget-${i}"></div>
                </div>
              `).join('')}
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#tb-select')?.addEventListener('change', (e) => {
              selectedTableroId = Number(e.target.value);
              draw();
            });

            widgets.forEach((w, i) => {
              const host = panel.querySelector(`#tb-widget-${i}`);
              if (!host) return;
              if (w.tipo === 'kpis') {
                const activas = tareas.filter(t => t.estado !== ESTADOS_TAREA.COMPLETADA && t.estado !== ESTADOS_TAREA.CANCELADA).length;
                const hechas = tareas.filter(t => t.estado === ESTADOS_TAREA.COMPLETADA).length;
                host.innerHTML = `
                  <div class="kv-grid">
                    <div><span class="muted">Tareas activas</span><strong>${activas}</strong></div>
                    <div><span class="muted">Completadas</span><strong>${hechas}</strong></div>
                    <div><span class="muted">Horas facturables</span><strong>${fmtNum(productividad.horas_facturables || 0, 1)} h</strong></div>
                    <div><span class="muted">Horas internas</span><strong>${fmtNum(productividad.horas_internas || 0, 1)} h</strong></div>
                  </div>
                `;
              } else if (w.tipo === 'grafico_carga') {
                const series = (productividad.por_miembro || []).slice(0, 8).map(m => ({
                  label: m.nombre,
                  entradas: m.horas_facturables,
                  salidas: m.horas_internas,
                  saldo: m.horas_total,
                }));
                if (!series.length) {
                  host.innerHTML = '<p class="muted">Sin datos de horas todavía.</p>';
                } else {
                  renderComboFlowChart(host, {
                    series,
                    unitLabel: 'h',
                    formatValue: (v) => fmtNum(v, 1),
                  });
                }
              } else if (w.tipo === 'lista_tareas') {
                const activas = tareas.filter(t => t.estado !== ESTADOS_TAREA.COMPLETADA && t.estado !== ESTADOS_TAREA.CANCELADA).slice(0, 10);
                renderDataTable(host, {
                  tableKey: `tb_tareas_${i}`,
                  emptyText: 'Sin tareas pendientes.',
                  rows: activas,
                  columns: [
                    { key: 'titulo', label: 'Tarea', render: (r) => `${esc(r.titulo)}` },
                    { key: 'estado', label: 'Estado' },
                    { key: 'responsable_nombre', label: 'Responsable' },
                    { key: 'fecha_vencimiento', label: 'Vence', render: (r) => (r.fecha_vencimiento ? fmtDate(r.fecha_vencimiento) : '-') },
                  ],
                });
              } else if (w.tipo === 'kanban') {
                renderKanbanBoard(host, {
                  columns: ESTADOS_TAREA_LIST.map(est => ({ key: est, label: est })),
                  items: tareas,
                  getColumnKey: (t) => t.estado,
                  getItemId: (t) => t.id,
                  renderCard: (t) => `<strong>${esc(t.titulo)}</strong><div class="muted">${esc(t.responsable_nombre || 'Sin asignar')}</div>`,
                  onMove: async (itemId, newEstado) => {
                    try {
                      await api(`/api/tareas/${itemId}`, { method: 'PUT', body: JSON.stringify({ estado: newEstado }) });
                      await draw();
                    } catch (err) { toast(err.message, true); }
                  },
                });
              } else if (w.tipo === 'calendario') {
                renderCalendarView(host, { events: calItems, mode: 'agenda' });
              } else if (w.tipo === 'articulo') {
                const art = docs[0];
                host.innerHTML = art
                  ? `<div><strong>${esc(art.titulo)}</strong><div>${sanitizeRichHtml(art.contenido_html || '')}</div></div>`
                  : '<p class="muted">No hay artículos o documentos disponibles.</p>';
              } else if (w.tipo === 'hoja') {
                const h = hojas[0];
                if (!h) { host.innerHTML = '<p class="muted">No hay hojas de cálculo disponibles.</p>'; return; }
                renderDataTable(host, {
                  tableKey: `tb_hoja_${h.id}`,
                  rows: (h.filas || []).slice(0, 8),
                  columns: (h.columnas || []).map((c, cIdx) => ({
                    key: `c_${cIdx}`,
                    label: c.nombre,
                    render: (r) => esc(Array.isArray(r) ? (r[cIdx] ?? '') : ''),
                  })),
                });
              }
            });
          },
        },
        {
          id: 'productividad',
          label: 'Productividad del Equipo',
          html: '<div class="card"><div id="tb-equipo-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#tb-equipo-table'), {
              tableKey: 'proyectos_productividad_equipo',
              emptyText: 'Sin actividad registrada.',
              rows: productividad.por_miembro || [],
              columns: [
                { key: 'nombre', label: 'Integrante', render: (r) => `<strong>${esc(r.nombre)}</strong>` },
                { key: 'tareas_activas', label: 'Activas', align: 'right' },
                { key: 'tareas_completadas', label: 'Completadas', align: 'right' },
                { key: 'horas_facturables', label: 'Hs. Facturables', align: 'right', render: (r) => `${fmtNum(r.horas_facturables, 1)} h` },
                { key: 'horas_internas', label: 'Hs. Internas', align: 'right', render: (r) => `${fmtNum(r.horas_internas, 1)} h` },
                { key: 'horas_total', label: 'Total Horas', align: 'right', render: (r) => `<strong>${fmtNum(r.horas_total, 1)} h</strong>` },
              ],
            });
          },
        },
      ],
    });
  };

  await draw();
}
