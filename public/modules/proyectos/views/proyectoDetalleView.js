import { api, toast } from '../../../lib/api.js';
import { ESTADOS_PROYECTO, ESTADOS_HITO, ESTADOS_TAREA, ESTADOS_DOCUMENTO_PROYECTO } from '../../../lib/ssotConstants.js';
import { cargarConFallback, esc, estadoBadge, fmtDate, fmtMoney, fmtNum, renderActionBtn, sanitizeRichHtml, etiquetasTareaChips, progresoChecklist } from '../../../lib/format.js';
import { mountRichEditor } from '../../../lib/engine/richEditorEngine.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { navigate } from '../../../router.js';
import {
  mountDetailView,
  renderDataTable,
  renderKanbanBoard,
  renderGanttChart,
  renderCalendarView,
  createModal,
  showConfirmModal,
  showPromptModal,
} from '../../../lib/engine/index.js';
import { openEventoModal } from '../components/eventoModal.js';
import { mountArchivosTab } from '../components/archivosTab.js';

const ESTADOS_TAREA_LIST = [
  ESTADOS_TAREA.PENDIENTE,
  ESTADOS_TAREA.EN_PROCESO,
  ESTADOS_TAREA.EN_REVISION,
  ESTADOS_TAREA.COMPLETADA,
  ESTADOS_TAREA.CANCELADA,
];
const PRIORIDADES = ['Baja', 'Media', 'Alta', 'Urgente'];
const NEXT_ESTADOS_PROYECTO = {
  [ESTADOS_PROYECTO.PLANIFICADO]: [ESTADOS_PROYECTO.EN_CURSO, ESTADOS_PROYECTO.CANCELADO],
  [ESTADOS_PROYECTO.EN_CURSO]: [ESTADOS_PROYECTO.EN_PAUSA, ESTADOS_PROYECTO.COMPLETADO, ESTADOS_PROYECTO.CANCELADO],
  [ESTADOS_PROYECTO.EN_PAUSA]: [ESTADOS_PROYECTO.EN_CURSO, ESTADOS_PROYECTO.CANCELADO],
  [ESTADOS_PROYECTO.COMPLETADO]: [ESTADOS_PROYECTO.EN_CURSO],
  [ESTADOS_PROYECTO.CANCELADO]: [ESTADOS_PROYECTO.PLANIFICADO],
};

export async function renderProyectoDetalleView(proyectoId) {
  const root = document.getElementById('app-view');
  const id = Number(proyectoId);
  const responsables = await api('/api/tareas/responsables').catch(() => []);

  const draw = async () => {
    const { valores: [pry, tareas, tiempos, calItems, docs, hojas, rent], fallos: fallosCarga } = await cargarConFallback([
      () => api(`/api/proyectos/${id}`),
      () => api(`/api/tareas?proyecto_id=${id}`),
      () => api(`/api/proyecto-tiempos?proyecto_id=${id}`),
      () => api(`/api/proyectos/calendario?proyecto_id=${id}`),
      () => api(`/api/proyecto-documentos?proyecto_id=${id}`),
      () => api(`/api/proyecto-hojas?proyecto_id=${id}`),
      () => api(`/api/proyectos/${id}/rentabilidad`),
    ], [null, [], [], [], [], [], { ventas: [], ordenes_compra: [], ordenes_produccion: [] }]);

    if (!pry) {
      root.innerHTML = fallosCarga > 0
        ? '<div class="card"><h2>No se pudo cargar el proyecto</h2><p class="muted">Reintentá en unos segundos.</p><a class="btn" href="/proyectos" data-link>Volver al listado</a></div>'
        : '<div class="card"><h2>Proyecto no encontrado</h2><a class="btn" href="/proyectos" data-link>Volver al listado</a></div>';
      return;
    }

    const hitos = pry.hitos || [];

    const openHitoModal = (hito = null) => {
      const isEdit = Boolean(hito?.id);
      createModal({
        title: isEdit ? 'Editar Hito' : 'Nuevo Hito',
        size: 'md',
        bodyHtml: `
          <form id="form-hito-modal" class="form-grid">
            <label class="full">
              <span>Nombre *</span>
              <input type="text" name="nombre" required value="${esc(hito?.nombre || '')}" placeholder="Ej: Entrega Fase 1" />
            </label>
            <label>
              <span>Tipo</span>
              <select name="tipo">
                <option value="hito" ${(hito?.tipo || 'hito') === 'hito' ? 'selected' : ''}>Hito</option>
                <option value="sprint" ${hito?.tipo === 'sprint' ? 'selected' : ''}>Sprint</option>
              </select>
            </label>
            <label>
              <span>Fecha Inicio</span>
              <input type="date" name="fecha_inicio" value="${esc(hito?.fecha_inicio || '')}" />
            </label>
            <label>
              <span>Fecha Objetivo</span>
              <input type="date" name="fecha_objetivo" value="${esc(hito?.fecha_objetivo || '')}" />
            </label>
            <label>
              <span>Orden</span>
              <input type="number" name="orden" value="${esc(hito?.orden ?? hitos.length + 1)}" />
            </label>
            <label class="full">
              <span>Descripción</span>
              <textarea name="descripcion" rows="2">${esc(hito?.descripcion || '')}</textarea>
            </label>
          </form>
        `,
        footerHtml: `
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-hito-modal" class="btn btn-primary">${isEdit ? 'Guardar' : 'Crear Hito'}</button>
          </div>
        `,
        onMount: (el, cleanup) => {
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('input[name="nombre"]')?.focus();
          el.querySelector('#form-hito-modal')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = {
              nombre: fd.get('nombre'),
            tipo: fd.get('tipo') || 'hito',
            fecha_inicio: fd.get('fecha_inicio') || '',
              fecha_objetivo: fd.get('fecha_objetivo') || '',
              orden: Number(fd.get('orden') || 0),
              descripcion: fd.get('descripcion') || '',
            };
            try {
              if (isEdit) await api(`/api/proyectos/hitos/${hito.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              else await api(`/api/proyectos/${id}/hitos`, { method: 'POST', body: JSON.stringify(payload) });
              toast(isEdit ? 'Hito actualizado' : 'Hito creado');
              cleanup();
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        },
      });
    };

    const openTareaModal = (tarea = null, defaultEstado = ESTADOS_TAREA.PENDIENTE) => {
      const etiquetasValor = (() => { try { return (JSON.parse(tarea?.etiquetas_json || '[]') || []).join(', '); } catch { return ''; } })();
      const checklistValor = (() => { try { return (JSON.parse(tarea?.checklist_json || '[]') || []).map((it) => it.hecho ? `[x] ${it.texto}` : `- ${it.texto}`).join('\n'); } catch { return ''; } })();
      const isEdit = Boolean(tarea?.id);
      const hoy = new Date().toISOString().slice(0, 10);
      const otrasTareas = tareas.filter(t => !isEdit || t.id !== tarea.id);
      let descEditor = null;

      createModal({
        title: isEdit ? 'Editar Tarea' : 'Nueva Tarea del Proyecto',
        size: 'lg',
        bodyHtml: `
          <form id="form-pry-tarea" class="form-grid">
            <label class="full">
              <span>Título *</span>
              <input type="text" name="titulo" required value="${esc(tarea?.titulo || '')}" />
            </label>
            <label>
              <span>Estado</span>
              <select name="estado">
                ${ESTADOS_TAREA_LIST.map(e => `<option value="${e}" ${(tarea?.estado || defaultEstado) === e ? 'selected' : ''}>${e}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Prioridad</span>
              <select name="prioridad">
                ${PRIORIDADES.map(p => `<option value="${p}" ${(tarea?.prioridad || 'Media') === p ? 'selected' : ''}>${p}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Hito</span>
              <select name="hito_id">
                <option value="">-- Sin hito --</option>
                ${hitos.map(h => `<option value="${h.id}" ${String(tarea?.hito_id || '') === String(h.id) ? 'selected' : ''}>${esc(h.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Responsable</span>
              <select name="responsable_id">
                <option value="">-- Sin asignar --</option>
                ${responsables.map(u => `<option value="${u.id}" ${String(tarea?.responsable_id || '') === String(u.id) ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Tarea Padre (subtarea de)</span>
              <select name="parent_tarea_id">
                <option value="">-- Tarea principal --</option>
                ${otrasTareas.map(t => `<option value="${t.id}" ${String(tarea?.parent_tarea_id || '') === String(t.id) ? 'selected' : ''}>${esc(t.titulo)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Bloqueada por</span>
              <select name="bloqueada_por_id">
                <option value="">-- Sin dependencia --</option>
                ${otrasTareas.map(t => `<option value="${t.id}" ${String(tarea?.bloqueada_por_id || '') === String(t.id) ? 'selected' : ''}>${esc(t.titulo)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Fecha Inicio</span>
              <input type="date" name="fecha_inicio" value="${esc(tarea?.fecha_inicio || hoy)}" />
            </label>
            <label>
              <span>Fecha Vencimiento</span>
              <input type="date" name="fecha_vencimiento" value="${esc(tarea?.fecha_vencimiento || '')}" />
            </label>
            <label>
              <span>Horas Estimadas</span>
              <input type="number" step="0.5" min="0" name="horas_estimadas" value="${esc(tarea?.horas_estimadas ?? 0)}" />
            </label>
            <label>
              <span>Etiquetas (separadas por coma)</span>
              <input type="text" name="etiquetas" value="${esc(etiquetasValor)}" placeholder="urgente, cliente-x" />
            </label>
            <label>
              <span>Checklist (una por línea, [x] hecho)</span>
              <textarea name="checklist" rows="3" placeholder="[x] Primera cosa&#10;- Segunda cosa">${esc(checklistValor)}</textarea>
            </label>
            <div class="full">
              <span class="field-title">Descripción</span>
              <div id="pry-tarea-desc"></div>
            </div>
          </form>
        `,
        footerHtml: `
          <div class="sx-dc0d28">
            <div>${isEdit ? '<button type="button" id="btn-pry-tarea-del" class="btn btn-danger">Eliminar</button> <button type="button" class="btn" id="btn-pry-timer-iniciar">Iniciar cronómetro</button> <button type="button" class="btn" id="btn-pry-timer-detener">Detener y guardar</button>' : ''}</div>
            <div class="actions">
              <button type="button" class="btn" data-ve-cancel>Cancelar</button>
              <button type="submit" form="form-pry-tarea" class="btn btn-primary">${isEdit ? 'Guardar' : 'Crear Tarea'}</button>
            </div>
          </div>
        `,
        onMount: (el, cleanup) => {
          descEditor = mountRichEditor(el.querySelector('#pry-tarea-desc'), { value: tarea?.descripcion || '' });
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('input[name="titulo"]')?.focus();

          el.querySelector('#btn-pry-timer-iniciar')?.addEventListener('click', async () => {
            try { await api(`/api/tareas/${tarea.id}/timer/iniciar`, { method: 'POST', body: {} }); toast('Cronómetro iniciado'); }
            catch (err) { toast(err.message, true); }
          });
          el.querySelector('#btn-pry-timer-detener')?.addEventListener('click', async () => {
            try {
              const parte = await api(`/api/tareas/${tarea.id}/timer/detener`, { method: 'POST', body: { facturable: true } });
              toast(`Cronómetro detenido: ${parte.minutos} minutos registrados`);
              await draw();
            } catch (err) { toast(err.message, true); }
          });
          el.querySelector('#btn-pry-tarea-del')?.addEventListener('click', async () => {
            if (!(await showConfirmModal(`¿Eliminar "${tarea.titulo}"?`))) return;
            await api(`/api/tareas/${tarea.id}`, { method: 'DELETE' });
            toast('Tarea eliminada');
            cleanup();
            await draw();
          });

          el.querySelector('#form-pry-tarea')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = {
              proyecto_id: id,
              titulo: fd.get('titulo'),
              estado: fd.get('estado'),
              prioridad: fd.get('prioridad'),
              hito_id: fd.get('hito_id') ? Number(fd.get('hito_id')) : null,
              responsable_id: fd.get('responsable_id') ? Number(fd.get('responsable_id')) : null,
              parent_tarea_id: fd.get('parent_tarea_id') ? Number(fd.get('parent_tarea_id')) : null,
              bloqueada_por_id: fd.get('bloqueada_por_id') ? Number(fd.get('bloqueada_por_id')) : null,
              fecha_inicio: fd.get('fecha_inicio') || '',
              fecha_vencimiento: fd.get('fecha_vencimiento') || '',
              horas_estimadas: Number(fd.get('horas_estimadas') || 0),
              etiquetas: String(fd.get('etiquetas') || '').split(',').map((e) => e.trim()).filter(Boolean),
              checklist: String(fd.get('checklist') || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => ({ texto: l.replace(/^\[[xX]\]\s*/, '').replace(/^-\s*/, ''), hecho: /^\[[xX]\]/.test(l) })),
              descripcion: descEditor ? descEditor.getHtml() : '',
            };
            try {
              if (isEdit) await api(`/api/tareas/${tarea.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              else await api('/api/tareas', { method: 'POST', body: JSON.stringify(payload) });
              toast(isEdit ? 'Tarea actualizada' : 'Tarea creada');
              cleanup();
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        },
      });
    };

    const openTiempoModal = () => {
      if (!tareas.length) { toast('Creá primero al menos una tarea en el proyecto', true); return; }
      const hoy = new Date().toISOString().slice(0, 10);
      createModal({
        title: 'Registrar Parte de Horas',
        size: 'md',
        bodyHtml: `
          <form id="form-pry-tiempo" class="form-grid">
            <label class="full">
              <span>Tarea *</span>
              <select name="tarea_id" required>
                ${tareas.map(t => `<option value="${t.id}">${esc(t.titulo)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Fecha</span>
              <input type="date" name="fecha" required value="${hoy}" />
            </label>
            <label>
              <span>Minutos *</span>
              <input type="number" name="minutos" min="1" max="1440" required value="60" />
            </label>
            <label class="full">
              <span>Descripción</span>
              <input type="text" name="descripcion" placeholder="Detalle del trabajo realizado..." />
            </label>
            <label class="switch-field full">
              <input type="checkbox" name="facturable" value="1" />
              <span>Facturable</span>
            </label>
          </form>
        `,
        footerHtml: `
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-pry-tiempo" class="btn btn-primary">Guardar Horas</button>
          </div>
        `,
        onMount: (el, cleanup) => {
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('#form-pry-tiempo')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            try {
              await api('/api/proyecto-tiempos', {
                method: 'POST',
                body: JSON.stringify({
                  tarea_id: Number(fd.get('tarea_id')),
                  fecha: fd.get('fecha'),
                  minutos: Number(fd.get('minutos')),
                  descripcion: fd.get('descripcion') || '',
                  facturable: fd.get('facturable') === '1',
                }),
              });
              toast('Parte de horas registrado');
              cleanup();
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        },
      });
    };

    const nextEstados = NEXT_ESTADOS_PROYECTO[pry.estado] || [];
    const estadoActions = nextEstados.map(est => ({
      label: `Pasar a ${est}`,
      primary: est === ESTADOS_PROYECTO.EN_CURSO || est === ESTADOS_PROYECTO.COMPLETADO,
      danger: est === ESTADOS_PROYECTO.CANCELADO,
      onClick: async () => {
        if (est === ESTADOS_PROYECTO.CANCELADO && !(await showConfirmModal(`¿Cancelar el proyecto "${pry.nombre}"?`))) return;
        try {
          await api(`/api/proyectos/${id}`, { method: 'PUT', body: JSON.stringify({ estado: est }) });
          toast(`Proyecto en estado "${est}"`);
          await draw();
        } catch (err) {
          toast(err.message, true);
        }
      },
    }));

    mountDetailView(root, {
      breadcrumbs: [
        { label: 'Proyectos', href: '/proyectos' },
        { label: pry.codigo },
      ],
      title: pry.nombre,
      subtitle: `${pry.codigo} · ${pry.responsable_nombre || 'Sin asignar'}${pry.contacto_nombre ? ` · ${pry.contacto_nombre}` : ''}`,
      estadoBadge: { label: pry.estado, tone: pry.estado === ESTADOS_PROYECTO.COMPLETADO ? 'success' : (pry.estado === ESTADOS_PROYECTO.CANCELADO ? 'danger' : 'info') },
      actions: [
        ...estadoActions,
        { label: '+ Nueva Tarea', onClick: () => openTareaModal() },
        { label: 'Volver', onClick: () => navigate('/proyectos') },
      ],
      kpis: [
        { label: 'Avance', value: `${pry.avance_pct || 0}% (${pry.tareas_completadas || 0}/${pry.tareas_total || 0})`, tone: 'success' },
        { label: 'Atrasadas', value: String(pry.tareas_atrasadas || 0), tone: pry.tareas_atrasadas ? 'danger' : '' },
        { label: 'Horas Reales / Est.', value: `${fmtNum(pry.horas_reales || 0, 1)} / ${fmtNum(pry.horas_estimadas || 0, 1)} h` },
        { label: 'Facturables', value: `${fmtNum(pry.horas_facturables || 0, 1)} h`, tone: 'info' },
      ],
      meta: { entidadTipo: 'proyecto', entidadId: id },
      tabs: [
        {
          id: 'resumen',
          label: 'Resumen y Hitos',
          badge: hitos.length,
          html: `
            ${fallosCarga > 0 ? '<div class="card mb-md"><p class="muted">No se pudo cargar parte de la información de este proyecto. Reintentá en unos segundos.</p></div>' : ''}
            <div class="card">
              <div class="card-header"><h2>Datos del Proyecto</h2></div>
              <div class="kv-grid">
                <div><span class="muted">Inicio</span><strong>${pry.fecha_inicio ? fmtDate(pry.fecha_inicio) : '-'}</strong></div>
                <div><span class="muted">Entrega Est.</span><strong>${pry.fecha_fin_estimada ? fmtDate(pry.fecha_fin_estimada) : '-'}</strong></div>
                <div><span class="muted">Presupuesto Horas</span><strong>${fmtNum(pry.presupuesto_horas || 0, 1)} h</strong></div>
                <div><span class="muted">Presupuesto ($)</span><strong>${fmtMoney(pry.presupuesto_monto || 0)}</strong></div>
                <div><span class="muted">Convenio CCT</span><strong>${esc(pry.convenio_cct_nombre || 'Sin convenio')}</strong></div>
                <div><span class="muted">Categoría CCT</span><strong>${pry.categoria_cct_nombre ? `${esc(pry.categoria_cct_nombre)}${Number(pry.costo_hora_cct) > 0 ? ` · ${fmtMoney(pry.costo_hora_cct)}/h` : ''}` : 'Sin categoría'}</strong></div>
              </div>
              ${pry.descripcion ? `<div class="card-body"><div class="muted">${sanitizeRichHtml(pry.descripcion)}</div></div>` : ''}
            </div>
            <div class="card mb-md">
              <div class="card-header"><h2>Presupuesto vs. real</h2><span class="muted text-sm" id="pry-presupuesto-fuente"></span></div>
              <div class="card-body" id="pry-presupuesto-resumen"><span class="muted text-sm">Cargando…</span></div>
            </div>
            <div class="card mb-md">
              <div class="card-header">
                <div><h2>Miembros del proyecto</h2><span class="muted text-sm">Equipo con roles: responsable, colaborador u observador.</span></div>
                <button type="button" class="btn btn-sm btn-primary" id="btn-pry-nuevo-miembro">+ Agregar miembro</button>
              </div>
              <div id="pry-miembros-table"></div>
            </div>
            <div class="card">
              <div class="card-header">
                <h2>Hitos y sprints</h2>
                <button type="button" class="btn btn-sm btn-primary" id="btn-nuevo-hito">+ Nuevo Hito</button>
              </div>
              <div id="pry-hitos-table"></div>
            </div>
          `,
          onMount: (panel) => {
            api(`/api/proyectos/${id}/presupuesto-resumen`).then((res) => {
              const host = panel.querySelector('#pry-presupuesto-resumen');
              if (!host) return;
              if (!res) { host.innerHTML = '<span class="muted text-sm">Sin datos de presupuesto.</span>'; return; }
              const fuente = panel.querySelector('#pry-presupuesto-fuente');
              if (fuente) fuente.textContent = res.centro_costo ? `Centro de costo: ${res.centro_costo}` : 'Sin centro de costo asignado (se usa el presupuesto de la ficha)';
              host.innerHTML = `<div class="kv-grid">
                <div><span class="muted">Presupuestado</span><strong>${fmtMoney(res.presupuestado || 0)}</strong></div>
                <div><span class="muted">Real (asientos)</span><strong>${fmtMoney(res.real || 0)}</strong></div>
                <div><span class="muted">Desviación</span><strong>${fmtMoney(res.desviacion || 0)} (${esc(res.desviacion_pct ?? 0)}%)</strong></div>
                <div><span class="muted">Rango</span><strong>${esc(res.desde || '—')} a ${esc(res.hasta || 'hoy')}</strong></div>
              </div>`;
            }).catch(() => {
              const host = panel.querySelector('#pry-presupuesto-resumen');
              if (host) host.innerHTML = '<span class="muted text-sm">No se pudo cargar el resumen.</span>';
            });
            panel.querySelector('#btn-nuevo-hito')?.addEventListener('click', () => openHitoModal());
            const dibujarMiembros = async () => {
              const miembros = await api(`/api/proyectos/${id}/miembros`).catch(() => []);
              renderDataTable(panel.querySelector('#pry-miembros-table'), {
                rows: miembros || [],
                emptyText: 'Sin miembros cargados además del responsable.',
                columns: [
                  { label: 'Usuario', render: (m) => esc(m.usuario_nombre || `Usuario #${m.usuario_id}`) },
                  { label: 'Rol', render: (m) => estadoBadge(m.rol) },
                ],
              });
            };
            dibujarMiembros();
            panel.querySelector('#btn-pry-nuevo-miembro')?.addEventListener('click', async () => {
              const vals = await showFormModal({
                title: 'Agregar miembro al proyecto',
                submitLabel: 'Agregar',
                fields: [
                  { name: 'usuario_id', label: 'Usuario *', type: 'select', required: true, value: '', options: [{ value: '', label: 'Elegí un usuario…' }, ...(responsables || []).map((u) => ({ value: String(u.id), label: u.nombre || u.username }))] },
                  { name: 'rol', label: 'Rol', type: 'select', value: 'colaborador', options: [{ value: 'responsable', label: 'Responsable' }, { value: 'colaborador', label: 'Colaborador' }, { value: 'observador', label: 'Observador' }] },
                ],
              });
              if (!vals) return;
              try {
                await api(`/api/proyectos/${id}/miembros`, { method: 'POST', body: { usuario_id: Number(vals.usuario_id), rol: vals.rol } });
                toast('Miembro agregado');
                await dibujarMiembros();
              } catch (err) { toast(err.message, true); }
            });
            renderDataTable(panel.querySelector('#pry-hitos-table'), {
              tableKey: `pry_hitos_${id}`,
              emptyText: 'Sin hitos cargados todavía.',
              rows: hitos,
              columns: [
                { key: 'nombre', label: 'Hito', render: (h) => `<strong>${esc(h.nombre)}</strong>${h.tipo === 'sprint' ? ' <span class="badge badge-info">Sprint</span>' : ''}` },
                { key: 'fecha_objetivo', label: 'Fecha Objetivo', render: (h) => (h.fecha_objetivo ? fmtDate(h.fecha_objetivo) : '-') },
                { key: 'avance_pct', label: 'Avance', align: 'right', render: (h) => `${h.tareas_completadas}/${h.tareas_total} (${h.avance_pct}%)` },
                {
                  key: 'estado',
                  label: 'Estado',
                  render: (h) => `<span class="badge ${h.estado === ESTADOS_HITO.COMPLETADO ? 'badge-ok' : 'badge-muted'}">${esc(h.estado)}</span>`,
                },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (h) => `
                    <div class="actions">
                      ${renderActionBtn({
                        icon: 'confirm',
                        title: h.estado === ESTADOS_HITO.COMPLETADO ? 'Reabrir hito' : 'Marcar completado',
                        variant: 'success',
                        attrs: { 'data-hito-toggle': h.id },
                      })}
                      ${renderActionBtn({ icon: 'edit', title: 'Editar hito', attrs: { 'data-hito-edit': h.id } })}
                      ${renderActionBtn({ icon: 'delete', title: 'Eliminar hito', variant: 'danger', attrs: { 'data-hito-del': h.id } })}
                    </div>
                  `,
                },
              ],
            });
            panel.querySelectorAll('[data-hito-toggle]').forEach(btn => {
              btn.addEventListener('click', async () => {
                const h = hitos.find(x => String(x.id) === btn.dataset.hitoToggle);
                if (!h) return;
                const next = h.estado === ESTADOS_HITO.COMPLETADO ? ESTADOS_HITO.PENDIENTE : ESTADOS_HITO.COMPLETADO;
                await api(`/api/proyectos/hitos/${h.id}`, { method: 'PUT', body: JSON.stringify({ estado: next }) });
                await draw();
              });
            });
            panel.querySelectorAll('[data-hito-edit]').forEach(btn => {
              btn.addEventListener('click', () => {
                const h = hitos.find(x => String(x.id) === btn.dataset.hitoEdit);
                if (h) openHitoModal(h);
              });
            });
            panel.querySelectorAll('[data-hito-del]').forEach(btn => {
              btn.addEventListener('click', async () => {
                const h = hitos.find(x => String(x.id) === btn.dataset.hitoDel);
                if (!h || !(await showConfirmModal(`¿Eliminar el hito "${h.nombre}"?`))) return;
                await api(`/api/proyectos/hitos/${h.id}`, { method: 'DELETE' });
                await draw();
              });
            });
          },
        },
        {
          id: 'kanban',
          label: 'Tablero Kanban',
          badge: tareas.length,
          html: '<div id="pry-kanban-host"></div>',
          onMount: (panel) => {
            renderKanbanBoard(panel.querySelector('#pry-kanban-host'), {
              columns: ESTADOS_TAREA_LIST.map(est => ({ key: est, label: est })),
              items: tareas,
              getColumnKey: (t) => t.estado,
              getItemId: (t) => t.id,
              renderCard: (t) => `
                <div class="kanban-card-title"><strong>${esc(t.titulo)}</strong></div>
                <div class="kanban-card-meta">
                  <span>${esc(t.responsable_nombre || 'Sin asignar')}</span>
                  ${t.horas_estimadas || t.horas_reales ? `<span>${fmtNum(t.horas_reales || 0, 1)}/${fmtNum(t.horas_estimadas || 0, 1)}h</span>` : ''}
                </div>
                ${t.hito_nombre ? `<div class="muted">${esc(t.hito_nombre)}</div>` : ''}
                ${etiquetasTareaChips(t.etiquetas_json)}
                ${progresoChecklist(t.checklist_json).total ? `<div class="muted text-sm">Checklist ${progresoChecklist(t.checklist_json).texto}</div>` : ''}
              `,
              onCardClick: (t) => openTareaModal(t),
              onMove: async (itemId, newEstado) => {
                try {
                  await api(`/api/tareas/${itemId}`, { method: 'PUT', body: JSON.stringify({ estado: newEstado }) });
                  await draw();
                } catch (err) {
                  toast(err.message, true);
                  await draw();
                  return false;
                }
              },
              onQuickAdd: (colKey) => openTareaModal(null, colKey),
            });
          },
        },
        {
          id: 'gantt',
          label: 'Cronograma Gantt',
          html: '<div class="card"><div id="pry-gantt-host"></div></div>',
          onMount: (panel) => {
            const ganttItems = tareas
              .filter(t => t.fecha_inicio || t.fecha_vencimiento)
              .map(t => ({
                id: t.id,
                label: t.titulo,
                startDate: t.fecha_inicio || t.fecha_vencimiento,
                endDate: t.fecha_vencimiento || t.fecha_inicio,
                progress: t.estado === ESTADOS_TAREA.COMPLETADA ? 100 : (t.estado === ESTADOS_TAREA.EN_PROCESO ? 50 : 0),
                tone: t.estado === ESTADOS_TAREA.COMPLETADA ? 'success' : 'info',
                raw: t,
              }));
            renderGanttChart(panel.querySelector('#pry-gantt-host'), {
              items: ganttItems,
              onItemClick: (it) => openTareaModal(it.raw),
            });
          },
        },
        {
          id: 'calendario',
          label: 'Calendario',
          badge: calItems.length,
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Calendario del Proyecto</h2>
                <button type="button" class="btn btn-sm btn-primary" id="btn-pry-nuevo-evento">+ Nuevo Evento</button>
              </div>
              <div id="pry-cal-host"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#btn-pry-nuevo-evento')?.addEventListener('click', () => {
              openEventoModal({ proyectoId: id, proyectos: [pry], responsables, onSaved: draw });
            });
            renderCalendarView(panel.querySelector('#pry-cal-host'), {
              events: calItems,
              onDateClick: (iso) => openEventoModal({ defaultDate: iso, proyectoId: id, proyectos: [pry], responsables, onSaved: draw }),
              onEventClick: (ev) => {
                if (ev.origen === 'evento') {
                  openEventoModal({ evento: ev, proyectoId: id, proyectos: [pry], responsables, onSaved: draw });
                } else if (ev.origen === 'tarea') {
                  const t = tareas.find(x => x.id === ev.id);
                  if (t) openTareaModal(t);
                }
              },
            });
          },
        },
        {
          id: 'horas',
          label: 'Partes de Horas',
          badge: tiempos.length,
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Registro de Horas</h2>
                <button type="button" class="btn btn-sm btn-primary" id="btn-nuevo-parte">+ Registrar Horas</button>
              </div>
              <div id="pry-horas-table"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#btn-nuevo-parte')?.addEventListener('click', openTiempoModal);
            renderDataTable(panel.querySelector('#pry-horas-table'), {
              tableKey: `pry_horas_${id}`,
              emptyText: 'Sin partes de horas registrados.',
              rows: tiempos,
              columns: [
                { key: 'fecha', label: 'Fecha', render: (r) => fmtDate(r.fecha) },
                { key: 'tarea_titulo', label: 'Tarea' },
                { key: 'usuario_nombre', label: 'Usuario' },
                { key: 'descripcion', label: 'Detalle' },
                { key: 'facturable', label: 'Facturable', render: (r) => (r.facturable ? '<span class="badge badge-ok">Sí</span>' : '<span class="badge badge-muted">No</span>') },
                { key: 'minutos', label: 'Duración', align: 'right', render: (r) => `${fmtNum(r.minutos / 60, 2)} h (${r.minutos}m)` },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (r) => renderActionBtn({ icon: 'delete', title: 'Eliminar parte', variant: 'danger', attrs: { 'data-parte-del': r.id } }),
                },
              ],
            });
            panel.querySelectorAll('[data-parte-del]').forEach(btn => {
              btn.addEventListener('click', async () => {
                if (!(await showConfirmModal('¿Eliminar este parte de horas?'))) return;
                await api(`/api/proyecto-tiempos/${btn.dataset.parteDel}`, { method: 'DELETE' });
                toast('Parte eliminado');
                await draw();
              });
            });
          },
        },
        {
          id: 'documentos',
          label: 'Documentos e Informes',
          badge: docs.length,
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Artículos, Minutas e Informes</h2>
                <button type="button" class="btn btn-sm btn-primary" id="btn-pry-nuevo-doc">+ Nuevo Documento</button>
                <label class="btn btn-sm btn-secondary">
                  Importar archivo (.docx/.pptx/.md/.txt/.html)
                  <input type="file" id="pry-doc-archivo-input" class="hidden" accept=".docx,.pptx,.csv,.txt,.md,.html" />
                </label>
                <button type="button" class="btn btn-sm btn-secondary" id="btn-pry-importar-gdoc">Importar de Google Docs</button>
              </div>
              <div id="pry-docs-table"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#btn-pry-nuevo-doc')?.addEventListener('click', () => {
              navigate(`/proyectos/documentos/nuevo?proyecto_id=${id}`);
            });
            renderDataTable(panel.querySelector('#pry-docs-table'), {
              tableKey: `pry_docs_${id}`,
              emptyText: 'No hay artículos ni informes en este proyecto.',
              rows: docs,
              onRowClick: (d) => navigate(`/proyectos/documentos/${d.id}`),
              columns: [
                { key: 'titulo', label: 'Título', render: (d) => `<a href="/proyectos/documentos/${d.id}" data-link class="link-primary"><strong>${esc(d.titulo)}</strong></a>` },
                { key: 'tipo', label: 'Tipo', render: (d) => `<span class="badge badge-info">${esc(d.tipo)}</span>` },
                { key: 'estado', label: 'Estado', render: (d) => `<span class="badge ${d.estado === ESTADOS_DOCUMENTO_PROYECTO.PUBLICADO ? 'badge-ok' : 'badge-muted'}">${esc(d.estado)}</span>` },
                { key: 'autor_nombre', label: 'Autor', render: (d) => esc(d.autor_nombre || '-') },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (d) => `
                    <div class="actions">
                      ${renderActionBtn({ icon: 'edit', title: 'Editar', attrs: { 'data-pdoc-edit': d.id } })}
                      ${renderActionBtn({ icon: 'pdf', title: 'PDF', attrs: { 'data-pdoc-pdf': d.id } })}
                      ${renderActionBtn({ icon: 'send', title: 'Exportar a Google Docs', attrs: { 'data-pdoc-gdocs': d.id } })}
                    </div>
                  `,
                },
              ],
            });
            panel.querySelectorAll('[data-pdoc-edit]').forEach(btn => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                navigate(`/proyectos/documentos/${btn.dataset.pdocEdit}`);
              });
            });
            panel.querySelector('#pry-doc-archivo-input')?.addEventListener('change', async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const buf = new Uint8Array(await file.arrayBuffer());
                let bin = '';
                buf.forEach((b) => { bin += String.fromCharCode(b); });
                const res = await api('/api/proyecto-documentos/importar-archivo', {
                  method: 'POST',
                  body: { proyecto_id: id, nombre_archivo: file.name, data_base64: btoa(bin) },
                });
                toast(`Documento importado: ${res.titulo || file.name}`);
                await draw();
              } catch (err) { toast(err.message, true); }
              e.target.value = '';
            });
            panel.querySelector('#btn-pry-importar-gdoc')?.addEventListener('click', async () => {
              const gdocId = await showPromptModal('ID del documento de Google Docs:', { title: 'Importar de Google Docs', required: true });
              if (!gdocId) return;
              try {
                const res = await api('/api/proyecto-documentos/importar-google-docs', { method: 'POST', body: { google_doc_id: String(gdocId).trim(), proyecto_id: id } });
                toast(`Documento importado: ${res.documento?.titulo || ''}`);
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelectorAll('[data-pdoc-gdocs]').forEach(btn => btn.addEventListener('click', async (e) => {
              e.stopPropagation();
              try {
                const res = await api(`/api/proyecto-documentos/${btn.dataset.pdocGdocs}/exportar-google-docs`, { method: 'POST', body: {} });
                toast(`Exportado a Google Docs: ${res.url || ''}`);
              } catch (err) { toast(err.message, true); }
            }));
            panel.querySelectorAll('[data-pdoc-pdf]').forEach(btn => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openPdfFromGetEndpoint(`/api/print/documento/${btn.dataset.pdocPdf}/pdf`);
              });
            });
          },
        },
        {
          id: 'archivos',
          label: 'Archivos',
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Archivos del Proyecto</h2>
                <div class="ve-toolbar-actions">
                  <button type="button" class="btn btn-sm btn-primary" data-pry-viewmode="lista">Lista</button>
                  <button type="button" class="btn btn-sm" data-pry-viewmode="mosaico">Mosaico</button>
                  <button type="button" class="btn btn-sm" data-pry-viewmode="detalle">Detalle</button>
                  <select id="pry-archivo-cat" class="input-sm">
                    <option value="">Todos los tipos</option>
                    <option value="Imágenes">Imágenes</option>
                    <option value="PDFs">PDFs</option>
                    <option value="Otros archivos">Otros archivos</option>
                  </select>
                  <label class="btn btn-sm btn-primary">
                    + Subir Archivo
                    <input type="file" id="pry-archivo-input" class="hidden" />
                  </label>
                </div>
              </div>
              <div id="pry-archivos-table"></div>
            </div>
          `,
          onMount: (panel) => {
            mountArchivosTab(panel, id, draw);
          },
        },
        {
          id: 'hojas',
          label: 'Tablas y Hojas',
          badge: hojas.length,
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Tablas y Hojas de Cálculo</h2>
                <button type="button" class="btn btn-sm btn-primary" id="btn-pry-nueva-hoja">+ Nueva Hoja</button>
                <button type="button" class="btn btn-sm btn-secondary" id="btn-pry-importar-sheet">Importar de Google Sheets</button>
              </div>
              <div id="pry-hojas-table"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#btn-pry-nueva-hoja')?.addEventListener('click', () => {
              navigate(`/proyectos/hojas/nuevo?proyecto_id=${id}`);
            });
            renderDataTable(panel.querySelector('#pry-hojas-table'), {
              tableKey: `pry_hojas_${id}`,
              emptyText: 'Sin hojas de cálculo cargadas en este proyecto.',
              rows: hojas,
              onRowClick: (h) => navigate(`/proyectos/hojas/${h.id}`),
              columns: [
                { key: 'nombre', label: 'Hoja', render: (h) => `<a href="/proyectos/hojas/${h.id}" data-link class="link-primary"><strong>${esc(h.nombre)}</strong></a>` },
                { key: 'columnas', label: 'Columnas', align: 'right', render: (h) => String(h.columnas?.length || 0) },
                { key: 'filas', label: 'Filas', align: 'right', render: (h) => String(h.filas?.length || 0) },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (h) => `
                    <div class="actions">
                      ${renderActionBtn({ icon: 'edit', title: 'Abrir hoja', attrs: { 'data-phoja-edit': h.id } })}
                      ${renderActionBtn({ icon: 'send', title: 'Exportar a Google Sheets', attrs: { 'data-phoja-sheets': h.id } })}
                    </div>`,
                },
              ],
            });
            panel.querySelector('#btn-pry-importar-sheet')?.addEventListener('click', async () => {
              const sheetId = await showPromptModal('ID de la planilla de Google Sheets:', { title: 'Importar de Google Sheets', required: true });
              if (!sheetId) return;
              try {
                const res = await api('/api/proyecto-hojas/importar-google-sheets', { method: 'POST', body: { spreadsheet_id: String(sheetId).trim(), proyecto_id: id } });
                toast(`Hoja importada: ${res.hoja?.nombre || ''}`);
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelectorAll('[data-phoja-sheets]').forEach(btn => btn.addEventListener('click', async (e) => {
              e.stopPropagation();
              try {
                const res = await api(`/api/proyecto-hojas/${btn.dataset.phojaSheets}/exportar-google-sheets`, { method: 'POST', body: {} });
                toast(`Exportada a Google Sheets: ${res.url || ''}`);
              } catch (err) { toast(err.message, true); }
            }));
            panel.querySelectorAll('[data-phoja-edit]').forEach(btn => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                navigate(`/proyectos/hojas/${btn.dataset.phojaEdit}`);
              });
            });
          },
        },
        {
          id: 'rentabilidad',
          label: 'Rentabilidad',
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Rentabilidad (Presupuesto vs. Real)</h2>
                ${rent.horas_facturables_pendientes > 0
                  ? `<button type="button" class="btn btn-primary" id="btn-pry-facturar-horas">Facturar ${fmtNum(rent.horas_facturables_pendientes, 1)} h pendientes</button>`
                  : ''}
              </div>
              <div class="kv-grid">
                <div><span class="muted">Presupuesto</span><strong>${fmtMoney(rent.presupuesto_monto || 0)}</strong></div>
                <div><span class="muted">Facturado</span><strong>${fmtMoney(rent.total_facturado || 0)}</strong></div>
                <div><span class="muted">Compras / OC est.</span><strong>${fmtMoney(rent.total_compras_estimado || 0)}</strong></div>
                <div><span class="muted">Margen Estimado</span><strong>${fmtMoney(rent.margen_estimado || 0)}</strong></div>
                <div><span class="muted">Compras confirmadas</span><strong>${fmtMoney(rent.costos_compras || 0)}</strong></div>
                <div><span class="muted">Costo de horas</span><strong>${fmtMoney(rent.costo_horas || 0)}</strong></div>
                <div><span class="muted">Desvío de presupuesto</span><strong>${fmtMoney(rent.desvio_presupuesto || 0)}</strong></div>
                <div><span class="muted">Hs. Facturables Pendientes</span><strong>${fmtNum(rent.horas_facturables_pendientes || 0, 1)} h</strong></div>
                <div><span class="muted">Hs. Ya Facturadas</span><strong>${fmtNum(rent.horas_facturadas || 0, 1)} h</strong></div>
                <div><span class="muted">Tarifa CCT</span><strong>${Number(rent.costo_hora_cct) > 0 ? `${fmtMoney(rent.costo_hora_cct)}/h` : '-'}</strong></div>
              </div>
            </div>
            <div class="card">
              <div class="card-header"><h2>Comprobantes y Órdenes Vinculadas</h2></div>
              <div id="pry-rent-ventas"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#btn-pry-facturar-horas')?.addEventListener('click', () => {
              createModal({
                title: 'Facturar Horas del Proyecto',
                size: 'sm',
                bodyHtml: `
                  <form id="form-fact-horas" class="form-grid">
                    <label class="full">
                      <span>Tarifa por hora ($) · opcional</span>
                      <input type="number" name="tarifa_hora" step="0.01" min="0" placeholder="${Number(rent.costo_hora_cct) > 0 ? `Vacío = tarifa CCT (${fmtMoney(rent.costo_hora_cct)}/h)` : 'Ej: 15000'}" />
                    </label>
                    ${Number(rent.costo_hora_cct) > 0
                      ? `<p class="muted text-sm full">Si lo dejás vacío, facturamos con la escala CCT del proyecto (${fmtMoney(rent.costo_hora_cct)}/h).</p>`
                      : '<p class="muted text-sm full">Este proyecto no tiene tarifa CCT: indicá una tarifa por hora.</p>'}
                  </form>
                `,
                footerHtml: `
                  <div class="actions">
                    <button type="button" class="btn" data-ve-cancel>Cancelar</button>
                    <button type="submit" form="form-fact-horas" class="btn btn-primary">Generar Borrador de Venta</button>
                  </div>
                `,
                onMount: (fel, fclean) => {
                  fel.querySelector('[data-ve-cancel]')?.addEventListener('click', fclean);
                  fel.querySelector('input[name="tarifa_hora"]')?.focus();
                  fel.querySelector('#form-fact-horas')?.addEventListener('submit', async (ev) => {
                    ev.preventDefault();
                    const tarifaRaw = new FormData(ev.target).get('tarifa_hora');
                    const tarifa = Number(tarifaRaw || 0);
                    try {
                      const res = await api(`/api/proyectos/${id}/facturar-horas`, {
                        method: 'POST',
                        body: JSON.stringify(tarifa > 0 ? { tarifa_hora: tarifa } : {}),
                      });
                      toast(res.fuente_tarifa === 'cct'
                        ? `Borrador de venta #${res.venta_id} generado con tarifa CCT (${fmtMoney(res.tarifa_hora)}/h)`
                        : `Borrador de venta #${res.venta_id} generado`);
                      fclean();
                      await draw();
                    } catch (err) {
                      toast(err.message, true);
                    }
                  });
                },
              });
            });

            renderDataTable(panel.querySelector('#pry-rent-ventas'), {
              tableKey: `pry_rent_ventas_${id}`,
              emptyText: 'Sin ventas generadas desde este proyecto.',
              rows: rent.ventas || [],
              columns: [
                { key: 'numero', label: 'Comprobante', render: (v) => `${esc(v.numero || `#${v.id}`)}` },
                { key: 'fecha', label: 'Fecha', render: (v) => (v.fecha ? fmtDate(v.fecha) : '-') },
                { key: 'estado', label: 'Estado' },
                { key: 'total', label: 'Total', align: 'right', render: (v) => fmtMoney(v.total || 0) },
              ],
            });
          },
        },
      ],
    });
  };

  await draw();
}
