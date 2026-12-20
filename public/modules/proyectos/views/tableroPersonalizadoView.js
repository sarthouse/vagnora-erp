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

const hoyIso = () => new Date().toISOString().slice(0, 10);

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};

const WIDGET_TIPOS = [
  { value: 'kpis', label: 'Resumen de Indicadores' },
  { value: 'grafico_carga', label: 'Gráfico de Horas por Persona' },
  { value: 'lista_tareas', label: 'Lista de Tareas' },
  { value: 'kanban', label: 'Tablero de Columnas' },
  { value: 'calendario', label: 'Calendario Resumido' },
  { value: 'articulo', label: 'Artículo Fijado' },
  { value: 'hoja', label: 'Tabla / Hoja Rápida' },
  { value: 'mis_tareas', label: 'Mis Tareas' },
  { value: 'vencimientos', label: 'Vencimientos y Atrasos' },
  { value: 'avance_proyectos', label: 'Avance por Proyecto' },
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
  let prodDesde = '';
  let prodHasta = '';
  const miUsuarioId = window.__currentUser?.id ? Number(window.__currentUser.id) : null;

  const openTableroModal = (tablero = null, proyectos = [], docs = [], hojas = []) => {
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
          <label class="checkbox-inline">
            <input type="checkbox" name="compartido" ${tablero && !tablero.usuario_id ? 'checked' : ''} />
            <span>Compartido con todo el equipo</span>
          </label>
          <label class="checkbox-inline">
            <input type="checkbox" name="es_default" ${Number(tablero?.es_default || 0) === 1 ? 'checked' : ''} />
            <span>Tablero principal al entrar</span>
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
              <div class="tb-widget-cfg-row" data-w-idx="${esc(i)}">
                <select class="input-sm" data-w-tipo="${esc(i)}">
                  ${WIDGET_TIPOS.map(t => `<option value="${t.value}" ${w.tipo === t.value ? 'selected' : ''}>${t.label}</option>`).join('')}
                </select>
                <input type="text" class="input-sm" data-w-titulo="${esc(i)}" value="${esc(w.titulo)}" placeholder="Título del bloque" />
                <div class="ve-toolbar-actions">
                  <button type="button" class="btn btn-sm" data-w-up="${esc(i)}" ${i === 0 ? 'disabled' : ''}>↑</button>
                  <button type="button" class="btn btn-sm" data-w-down="${esc(i)}" ${i === widgets.length - 1 ? 'disabled' : ''}>↓</button>
                  <button type="button" class="btn btn-sm btn-danger" data-w-rm="${esc(i)}">Quitar</button>
                </div>
              </div>
                <div data-w-configuracion="${esc(i)}"></div>
            `).join('')
            : '<p class="muted">Sin bloques. Agregá al menos uno.</p>';

          cfgHost.querySelectorAll('[data-w-configuracion]').forEach(host => {
            const i = Number(host.dataset.wConfiguracion);
            const w = widgets[i];
            w.config = w.config && typeof w.config === 'object' ? w.config : {};
            const tipo = w.tipo;
            if (tipo === 'articulo') {
              host.innerHTML = `<label><span>Documento</span><select class="input-sm" data-w-doc="${esc(i)}">
                <option value="">Primero disponible</option>
                ${(docs || []).map(d => `<option value="${d.id}" ${Number(w.config.documento_id || 0) === Number(d.id) ? 'selected' : ''}>${esc(d.titulo || d.nombre || `Documento #${d.id}`)}</option>`).join('')}
              </select></label>`;
            } else if (tipo === 'hoja') {
              host.innerHTML = `<label><span>Hoja</span><select class="input-sm" data-w-hoja="${esc(i)}">
                <option value="">Primera disponible</option>
                ${(hojas || []).map(h => `<option value="${h.id}" ${Number(w.config.hoja_id || 0) === Number(h.id) ? 'selected' : ''}>${esc(h.nombre || h.titulo || `Hoja #${h.id}`)}</option>`).join('')}
              </select></label>`;
            } else if (tipo === 'lista_tareas') {
              host.innerHTML = `
                <label><span>Estado</span><select class="input-sm" data-w-estado="${esc(i)}">
                  <option value="">Activas</option>
                  ${ESTADOS_TAREA_LIST.map(est => `<option value="${esc(est)}" ${w.config.estado === est ? 'selected' : ''}>${esc(est)}</option>`).join('')}
                </select></label>
                <label class="checkbox-inline"><input type="checkbox" data-w-mias="${esc(i)}" ${Number(w.config.solo_mias || 0) === 1 ? 'checked' : ''} /><span>Solo mías</span></label>
              `;
            } else if (tipo === 'kanban') {
              host.innerHTML = `<label class="checkbox-inline"><input type="checkbox" data-w-mias="${esc(i)}" ${Number(w.config.solo_mias || 0) === 1 ? 'checked' : ''} /><span>Solo mías</span></label>`;
            } else {
              host.innerHTML = '';
            }
          });
          cfgHost.querySelectorAll('[data-w-doc]').forEach(sel => {
            sel.addEventListener('change', () => {
              const w = widgets[Number(sel.dataset.wDoc)];
              w.config = { ...(w.config || {}), documento_id: sel.value ? Number(sel.value) : undefined };
            });
          });
          cfgHost.querySelectorAll('[data-w-hoja]').forEach(sel => {
            sel.addEventListener('change', () => {
              const w = widgets[Number(sel.dataset.wHoja)];
              w.config = { ...(w.config || {}), hoja_id: sel.value ? Number(sel.value) : undefined };
            });
          });
          cfgHost.querySelectorAll('[data-w-estado]').forEach(sel => {
            sel.addEventListener('change', () => {
              const w = widgets[Number(sel.dataset.wEstado)];
              w.config = { ...(w.config || {}), estado: sel.value || undefined };
            });
          });
          cfgHost.querySelectorAll('[data-w-mias]').forEach(chk => {
            chk.addEventListener('change', () => {
              const w = widgets[Number(chk.dataset.wMias)];
              w.config = { ...(w.config || {}), solo_mias: chk.checked ? 1 : undefined };
            });
          });
          cfgHost.querySelectorAll('[data-w-tipo]').forEach(s => {
            s.addEventListener('change', () => { widgets[Number(s.dataset.wTipo)].tipo = s.value; drawWidgetsCfg(); });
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
            compartido: fd.get('compartido') === 'on',
            es_default: fd.get('es_default') === 'on' ? 1 : 0,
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
    const [proyectos, tableros] = await Promise.all([
      api('/api/proyectos').catch(loadFailed([])),
      api('/api/proyecto-tableros').catch(loadFailed([])),
    ]);

    const current = tableros.find(t => t.id === selectedTableroId) || tableros[0] || null;
    if (current) selectedTableroId = current.id;

    const pidQuery = current?.proyecto_id ? `?proyecto_id=${current.proyecto_id}` : '';
    const prodParams = new URLSearchParams();
    if (current?.proyecto_id) prodParams.set('proyecto_id', String(current.proyecto_id));
    if (prodDesde) prodParams.set('desde', prodDesde);
    if (prodHasta) prodParams.set('hasta', prodHasta);
    const prodQs = prodParams.toString() ? `?${prodParams.toString()}` : '';
    const [productividad, tareas, calItems, docs, hojas] = await Promise.all([
      api(`/api/proyectos/productividad${prodQs}`).catch(loadFailed({ por_miembro: [] })),
      api(`/api/tareas${pidQuery}`).catch(loadFailed([])),
      api(`/api/proyectos/calendario${pidQuery}`).catch(loadFailed([])),
      api(`/api/proyecto-documentos${pidQuery}`).catch(loadFailed([])),
      api(`/api/proyecto-hojas${pidQuery}`).catch(loadFailed([])),
    ]);
    const tareasTodas = Array.isArray(tareas) ? tareas : (tareas?.items || tareas?.rows || []);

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
        ...(current ? [{ label: 'Configurar Bloques', onClick: () => openTableroModal(current, proyectos, docs, hojas) }] : []),
        ...(current ? [{
          label: 'Duplicar tablero',
          onClick: async () => {
            try {
              const res = await api('/api/proyecto-tableros', {
                method: 'POST',
                body: JSON.stringify({
                  nombre: `${current.nombre} (copia)`,
                  proyecto_id: current.proyecto_id || null,
                  widgets: current.widgets || [],
                }),
              });
              selectedTableroId = res.id;
              toast('Tablero duplicado');
              await draw();
            } catch (err) { toast(err.message, true); }
          },
        }] : []),
        { label: '+ Nuevo Tablero', primary: true, onClick: () => openTableroModal(null, proyectos, docs, hojas) },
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
                  <div id="tb-widget-${esc(i)}"></div>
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
              const host = panel.querySelector(`#tb-widget-${esc(i)}`);
              if (!host) return;
              if (w.tipo === 'kpis') {
                const activas = tareasTodas.filter(t => t.estado !== ESTADOS_TAREA.COMPLETADA && t.estado !== ESTADOS_TAREA.CANCELADA).length;
                const hechas = tareasTodas.filter(t => t.estado === ESTADOS_TAREA.COMPLETADA).length;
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
                const cfg = w.config || {};
                let lista = tareasTodas;
                if (cfg.estado) lista = lista.filter(t => t.estado === cfg.estado);
                else lista = lista.filter(t => t.estado !== ESTADOS_TAREA.COMPLETADA && t.estado !== ESTADOS_TAREA.CANCELADA);
                if (Number(cfg.solo_mias || 0) === 1 && miUsuarioId) lista = lista.filter(t => Number(t.responsable_id) === miUsuarioId);
                const activas = lista.slice(0, 10);
                renderDataTable(host, {
                  tableKey: `tb_tareas_${esc(i)}`,
                  emptyText: 'Sin tareas pendientes.',
                  rows: activas,
                  columns: [
                    { key: 'titulo', label: 'Tarea', render: (r) => `<a href="/tareas/${esc(r.id)}" data-link class="link-primary">${esc(r.titulo)}</a>` },
                    { key: 'estado', label: 'Estado' },
                    { key: 'responsable_nombre', label: 'Responsable' },
                    { key: 'fecha_vencimiento', label: 'Vence', render: (r) => (r.fecha_vencimiento ? fmtDate(r.fecha_vencimiento) : '-') },
                  ],
                });
              } else if (w.tipo === 'kanban') {
                const cfgKanban = w.config || {};
                const itemsKanban = Number(cfgKanban.solo_mias || 0) === 1 && miUsuarioId
                  ? tareasTodas.filter(t => Number(t.responsable_id) === miUsuarioId)
                  : tareasTodas;
                renderKanbanBoard(host, {
                  columns: ESTADOS_TAREA_LIST.map(est => ({ key: est, label: est })),
                  items: itemsKanban,
                  getColumnKey: (t) => t.estado,
                  getItemId: (t) => t.id,
                  renderCard: (t) => `<strong>${esc(t.titulo)}</strong><div class="muted">${esc(t.responsable_nombre || 'Sin asignar')}</div>`,
                  onMove: async (itemId, newEstado) => {
                    try {
                      await api(`/api/tareas/${itemId}`, { method: 'PUT', body: JSON.stringify({ estado: newEstado }) });
                      await draw();
                    } catch (err) { toast(err.message, true); return false; }
                  },
                });
              } else if (w.tipo === 'calendario') {
                renderCalendarView(host, { events: calItems, mode: 'agenda' });
              } else if (w.tipo === 'articulo') {
                const cfgArt = w.config || {};
                const art = (docs || []).find(d => Number(d.id) === Number(cfgArt.documento_id || 0)) || docs[0];
                host.innerHTML = art
                  ? `<div><strong>${esc(art.titulo)}</strong><div>${sanitizeRichHtml(art.contenido_html || '')}</div></div>`
                  : '<p class="muted">No hay artículos o documentos disponibles.</p>';
              } else if (w.tipo === 'hoja') {
                const cfgHoja = w.config || {};
                const h = (hojas || []).find(x => Number(x.id) === Number(cfgHoja.hoja_id || 0)) || hojas[0];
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
              } else if (w.tipo === 'mis_tareas' || w.tipo === 'vencimientos') {
                const hoy = new Date().toISOString().slice(0, 10);
                const en7 = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
                let lista = tareasTodas.filter(t => t.estado !== ESTADOS_TAREA.COMPLETADA && t.estado !== ESTADOS_TAREA.CANCELADA);
                if (w.tipo === 'mis_tareas') {
                  lista = miUsuarioId ? lista.filter(t => Number(t.responsable_id) === miUsuarioId) : [];
                } else {
                  lista = lista.filter(t => t.fecha_vencimiento && String(t.fecha_vencimiento).slice(0, 10) <= en7);
                }
                lista = [...lista].sort((a, b) => String(a.fecha_vencimiento || '9999').localeCompare(String(b.fecha_vencimiento || '9999'))).slice(0, 10);
                renderDataTable(host, {
                  tableKey: `tb_${w.tipo}_${esc(i)}`,
                  emptyText: w.tipo === 'mis_tareas' ? 'No tenés tareas activas.' : 'Sin vencimientos esta semana.',
                  rows: lista,
                  columns: [
                    { key: 'titulo', label: 'Tarea', render: (r) => `<a href="/tareas/${esc(r.id)}" data-link class="link-primary">${esc(r.titulo)}</a>` },
                    { key: 'estado', label: 'Estado' },
                    { key: 'fecha_vencimiento', label: 'Vence', render: (r) => {
                      const fv = r.fecha_vencimiento ? String(r.fecha_vencimiento).slice(0, 10) : '';
                      if (!fv) return '-';
                      return fv < hoy ? `<span class="badge badge-cancelado">Vencida ${fmtDate(fv)}</span>` : fmtDate(fv);
                    } },
                  ],
                });
              } else if (w.tipo === 'avance_proyectos') {
                const filasAvance = (proyectos || []).map(pr => {
                  const delProyecto = tareasTodas.filter(t => Number(t.proyecto_id) === Number(pr.id));
                  const validas = delProyecto.filter(t => t.estado !== ESTADOS_TAREA.CANCELADA);
                  const hechas = validas.filter(t => t.estado === ESTADOS_TAREA.COMPLETADA).length;
                  const atrasadas = validas.filter(t => t.estado !== ESTADOS_TAREA.COMPLETADA && t.fecha_vencimiento && String(t.fecha_vencimiento).slice(0, 10) < hoyIso()).length;
                  return {
                    proyecto_id: pr.id,
                    nombre: pr.nombre,
                    codigo: pr.codigo || '',
                    avance_pct: pr.avance_pct !== undefined ? pr.avance_pct : (validas.length ? Math.round((hechas / validas.length) * 100) : 0),
                    tareas_atrasadas: pr.tareas_atrasadas !== undefined ? pr.tareas_atrasadas : atrasadas,
                    horas_reales: pr.horas_reales || 0,
                    presupuesto_horas: pr.presupuesto_horas || 0,
                    consumo_presupuesto_pct: pr.consumo_presupuesto_pct ?? null,
                  };
                });
                renderDataTable(host, {
                  tableKey: `tb_avance_${esc(i)}`,
                  emptyText: 'Sin proyectos para mostrar.',
                  rows: filasAvance,
                  columns: [
                    { key: 'nombre', label: 'Proyecto', render: (r) => `<a href="/proyectos/${esc(r.proyecto_id)}" data-link class="link-primary">${esc(r.codigo ? `${r.codigo} · ` : '')}${esc(r.nombre)}</a>` },
                    { key: 'avance_pct', label: 'Avance', align: 'right', render: (r) => `${esc(r.avance_pct)}%` },
                    { key: 'tareas_atrasadas', label: 'Atrasadas', align: 'right' },
                    { key: 'horas_reales', label: 'Horas reales', align: 'right', render: (r) => `${fmtNum(r.horas_reales, 1)} / ${fmtNum(r.presupuesto_horas, 1)} h` },
                    { key: 'consumo_presupuesto_pct', label: 'Consumo', align: 'right', render: (r) => (r.consumo_presupuesto_pct === null || r.consumo_presupuesto_pct === undefined ? '-' : `${esc(r.consumo_presupuesto_pct)}%`) },
                  ],
                });
              }
            });
          },
        },
        {
          id: 'productividad',
          label: 'Productividad del Equipo',
          html: `
            <div class="card">
              <div class="ve-toolbar-actions">
                <label><span>Desde</span><input type="date" id="tb-prod-desde" class="input-sm" value="${esc(prodDesde)}" /></label>
                <label><span>Hasta</span><input type="date" id="tb-prod-hasta" class="input-sm" value="${esc(prodHasta)}" /></label>
                <button type="button" class="btn btn-sm" id="tb-prod-aplicar">Aplicar período</button>
                ${(prodDesde || prodHasta) ? '<button type="button" class="btn btn-sm" id="tb-prod-limpiar">Limpiar</button>' : ''}
              </div>
              <div id="tb-equipo-table"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#tb-prod-aplicar')?.addEventListener('click', () => {
              prodDesde = String(panel.querySelector('#tb-prod-desde')?.value || '');
              prodHasta = String(panel.querySelector('#tb-prod-hasta')?.value || '');
              draw();
            });
            panel.querySelector('#tb-prod-limpiar')?.addEventListener('click', () => {
              prodDesde = '';
              prodHasta = '';
              draw();
            });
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
