import { api, toast } from '../../../lib/api.js';
import { ESTADOS_PROYECTO, TIPOS_PROYECTO } from '../../../lib/ssotConstants.js';
import { esc, fmtDate, fmtMoney, fmtNum, renderActionBtn } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import {
  mountPageView,
  renderDataTable,
  renderFilterBar,
  createModal,
  showConfirmModal,
  mountRichEditor,
} from '../../../lib/engine/index.js';

const ESTADO_BADGE = {
  [ESTADOS_PROYECTO.PLANIFICADO]: 'badge-muted',
  [ESTADOS_PROYECTO.EN_CURSO]: 'badge-info',
  [ESTADOS_PROYECTO.EN_PAUSA]: 'badge-warn',
  [ESTADOS_PROYECTO.COMPLETADO]: 'badge-ok',
  [ESTADOS_PROYECTO.CANCELADO]: 'badge-danger',
};

const TIPO_LABEL = {
  [TIPOS_PROYECTO.INTERNO]: 'Interno',
  [TIPOS_PROYECTO.CLIENTE]: 'Cliente',
  [TIPOS_PROYECTO.LANZAMIENTO]: 'Lanzamiento',
  [TIPOS_PROYECTO.MEJORA]: 'Mejora',
};

function buildProyectoFormHtml({ pry = null, responsables = [], contactos = [], conveniosCct = [], formId = 'form-proyecto' } = {}) {
  const isEdit = Boolean(pry?.id);
  const hoy = new Date().toISOString().slice(0, 10);
  const convenioSelId = pry?.convenio_cct_id
    || (conveniosCct || []).find(cv => (cv.categorias || []).some(ct => Number(ct.id) === Number(pry?.categoria_cct_id)))?.id
    || '';
  const catsDelConvenio = (conveniosCct || []).find(cv => String(cv.id) === String(convenioSelId))?.categorias || [];
  return `
    <form id="${formId}" class="form-grid">
      <label class="full">
        <span>Nombre *</span>
        <input type="text" name="nombre" required value="${esc(pry?.nombre || '')}" placeholder="Ej: Implementación Sucursal Norte" />
      </label>
      <label>
        <span>Código ${isEdit ? '' : '(auto si queda vacío)'}</span>
        <input type="text" name="codigo" value="${esc(pry?.codigo || '')}" placeholder="PRY-2026-001" />
      </label>
      <label>
        <span>Tipo</span>
        <select name="tipo">
          ${Object.entries(TIPO_LABEL).map(([k, lbl]) => `<option value="${k}" ${(pry?.tipo || 'interno') === k ? 'selected' : ''}>${lbl}</option>`).join('')}
        </select>
      </label>
      <label>
        <span>Responsable</span>
        <select name="responsable_id">
          <option value="">-- Sin asignar --</option>
          ${responsables.map(u => `<option value="${u.id}" ${String(pry?.responsable_id || '') === String(u.id) ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
        </select>
      </label>
      <label>
        <span>Cliente / Contacto</span>
        <select name="contacto_id">
          <option value="">-- Interno / Sin contacto --</option>
          ${(Array.isArray(contactos) ? contactos : []).map(c => `<option value="${c.id}" ${String(pry?.contacto_id || '') === String(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
        </select>
      </label>
      <label>
        <span>Fecha Inicio</span>
        <input type="date" name="fecha_inicio" value="${esc(pry?.fecha_inicio || hoy)}" />
      </label>
      <label>
        <span>Fecha Fin Estimada</span>
        <input type="date" name="fecha_fin_estimada" value="${esc(pry?.fecha_fin_estimada || '')}" />
      </label>
      <label>
        <span>Presupuesto (horas)</span>
        <input type="number" step="0.5" min="0" name="presupuesto_horas" value="${esc(pry?.presupuesto_horas ?? 0)}" />
      </label>
      <label>
        <span>Presupuesto ($)</span>
        <input type="number" step="0.01" min="0" name="presupuesto_monto" value="${esc(pry?.presupuesto_monto ?? 0)}" />
        <span class="muted text-sm">Si queda en 0, con horas y categoría CCT se calcula con su escala.</span>
      </label>
      <label>
        <span>Centro de costo</span>
        <input type="text" name="centro_costo" value="${esc(pry?.centro_costo || '')}" placeholder="Ej: PRY-2026-01" />
        <span class="muted text-sm">Conecta el proyecto con los presupuestos por centro de costo (§36): el real sale de los asientos con ese centro.</span>
      </label>
      <label>
        <span>Convenio CCT</span>
        <select name="convenio_cct_id" data-cct-convenio>
          <option value="">Sin convenio</option>
          ${(conveniosCct || []).map(cv => `<option value="${cv.id}" ${String(convenioSelId) === String(cv.id) ? 'selected' : ''}>${esc(cv.nombre)}</option>`).join('')}
        </select>
      </label>
      <label>
        <span>Categoría CCT</span>
        <select name="categoria_cct_id" data-cct-categoria>
          <option value="">Sin categoría</option>
          ${catsDelConvenio.map(ct => `<option value="${ct.id}" ${String(pry?.categoria_cct_id || '') === String(ct.id) ? 'selected' : ''}>${esc(ct.nombre)}${ct.vigencia_desde ? ` (${esc(ct.vigencia_desde)}…)` : ''}</option>`).join('')}
        </select>
      </label>
      <div class="full">
        <span class="field-title">Descripción</span>
        <div id="${formId}-descripcion-editor"></div>
      </div>
    </form>
  `;
}

function mountProyectoCctCascade(form, conveniosCct = []) {
  if (!form) return;
  const convSel = form.querySelector('[data-cct-convenio]');
  const catSel = form.querySelector('[data-cct-categoria]');
  if (!convSel || !catSel) return;
  const poblar = (convenioId, seleccionada = '') => {
    const cats = convenioId
      ? ((conveniosCct || []).find(cv => String(cv.id) === String(convenioId))?.categorias || [])
      : [];
    catSel.innerHTML = `<option value="">Sin categoría</option>${cats.map(ct => `<option value="${ct.id}" ${String(seleccionada) === String(ct.id) ? 'selected' : ''}>${esc(ct.nombre)}${ct.vigencia_desde ? ` (${esc(ct.vigencia_desde)}…)` : ''}</option>`).join('')}`;
  };
  convSel.addEventListener('change', () => poblar(convSel.value, ''));
}

function extractProyectoPayload(form) {
  const fd = new FormData(form);
  return {
    nombre: fd.get('nombre'),
    codigo: fd.get('codigo') || undefined,
    tipo: fd.get('tipo'),
    responsable_id: fd.get('responsable_id') ? Number(fd.get('responsable_id')) : null,
    contacto_id: fd.get('contacto_id') ? Number(fd.get('contacto_id')) : null,
    fecha_inicio: fd.get('fecha_inicio') || '',
    fecha_fin_estimada: fd.get('fecha_fin_estimada') || '',
    presupuesto_horas: Number(fd.get('presupuesto_horas') || 0),
    presupuesto_monto: Number(fd.get('presupuesto_monto') || 0),
    centro_costo: fd.get('centro_costo') || '',
    convenio_cct_id: fd.get('convenio_cct_id') ? Number(fd.get('convenio_cct_id')) : null,
    categoria_cct_id: fd.get('categoria_cct_id') ? Number(fd.get('categoria_cct_id')) : null,
    descripcion: fd.get('descripcion') || '',
  };
}

export async function renderProyectosView() {
  const root = document.getElementById('app-view');
  const [responsables, contactos, conveniosCct] = await Promise.all([
    api('/api/tareas/responsables').catch(() => []),
    api('/api/contactos?limit=200').catch(() => []),
    api('/api/nomina/convenios').catch(() => []),
  ]);
  const filters = { estado: '', tipo: '', q: '' };
  let proyectos = [];

  const fetchProyectos = async () => {
    const qs = new URLSearchParams();
    if (filters.estado) qs.set('estado', filters.estado);
    if (filters.tipo) qs.set('tipo', filters.tipo);
    if (filters.q) qs.set('q', filters.q);
    proyectos = await api(`/api/proyectos${qs.toString() ? `?${qs.toString()}` : ''}`).catch(() => []);
  };

  const openProyectoModal = (pry = null) => {
    const isEdit = Boolean(pry?.id);
    createModal({
      title: isEdit ? `Editar ${pry.codigo}` : 'Nuevo Proyecto',
      size: 'lg',
      bodyHtml: buildProyectoFormHtml({ pry, responsables, contactos, conveniosCct, formId: 'form-proyecto-modal' }),
      footerHtml: `
        <div class="actions">
          <button type="button" class="btn" data-ve-cancel>Cancelar</button>
          <button type="submit" form="form-proyecto-modal" class="btn btn-primary">${isEdit ? 'Guardar Cambios' : 'Crear Proyecto'}</button>
        </div>
      `,
      onMount: (el, cleanup) => {
        el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
        mountProyectoCctCascade(el.querySelector('#form-proyecto-modal'), conveniosCct);
        const descEditor = mountRichEditor(el.querySelector('#form-proyecto-modal-descripcion-editor'), {
          value: pry?.descripcion || '',
          placeholder: 'Alcance, objetivos y entregables del proyecto...',
        });
        el.querySelector('input[name="nombre"]')?.focus();
        el.querySelector('#form-proyecto-modal')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const payload = extractProyectoPayload(e.target);
          payload.descripcion = descEditor?.getHtml() || '';
          try {
            if (isEdit) {
              await api(`/api/proyectos/${pry.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              toast('Proyecto actualizado');
              cleanup();
              await draw();
            } else {
              const res = await api('/api/proyectos', { method: 'POST', body: JSON.stringify(payload) });
              toast('Proyecto creado');
              cleanup();
              navigate(`/proyectos/${res.id}`);
            }
          } catch (err) {
            toast(err.message, true);
          }
        });
      },
    });
  };

  const draw = async () => {
    await fetchProyectos();
    const enCurso = proyectos.filter(p => p.estado === ESTADOS_PROYECTO.EN_CURSO).length;
    const atrasadas = proyectos.reduce((s, p) => s + Number(p.tareas_atrasadas || 0), 0);
    const horasReales = proyectos.reduce((s, p) => s + Number(p.horas_reales || 0), 0);

    mountPageView(root, {
      title: 'Proyectos',
      subtitle: 'Gestión de proyectos, hitos, tareas con subtareas/dependencias y partes de horas.',
      actions: [
        { label: 'Mis tareas de hoy', href: '/tareas?scope=hoy' },
        { label: '+ Nuevo Proyecto', primary: true, href: '/proyectos/nuevo' },
      ],
      kpis: [
        { label: 'Proyectos', value: String(proyectos.length) },
        { label: 'En Curso', value: String(enCurso), tone: 'info' },
        { label: 'Tareas Atrasadas', value: String(atrasadas), tone: atrasadas ? 'danger' : '' },
        { label: 'Horas Registradas', value: `${fmtNum(horasReales, 1)} h` },
      ],
      tabs: [
        {
          id: 'listado',
          label: 'Listado de Proyectos',
          badge: proyectos.length,
          html: `
            <div class="card">
              <div id="pry-filters"></div>
              <div id="pry-table-host"></div>
            </div>
          `,
        },
      ],
      onAfterMount: () => {
        renderFilterBar(root.querySelector('#pry-filters'), {
          fields: [
            {
              key: 'estado',
              label: 'Estado',
              type: 'select',
              value: filters.estado,
              options: [{ value: '', label: 'Todos' }, ...Object.values(ESTADOS_PROYECTO).map(v => ({ value: v, label: v }))],
            },
            {
              key: 'tipo',
              label: 'Tipo',
              type: 'select',
              value: filters.tipo,
              options: [{ value: '', label: 'Todos' }, ...Object.entries(TIPO_LABEL).map(([value, label]) => ({ value, label }))],
            },
            { key: 'q', label: 'Buscar', type: 'text', value: filters.q, placeholder: 'Código, nombre o cliente...' },
          ],
          onChange: (vals) => {
            Object.assign(filters, vals);
            draw();
          },
        });

        renderDataTable(root.querySelector('#pry-table-host'), {
          tableKey: 'proyectos_list',
          emptyText: 'No hay proyectos registrados.',
          rows: proyectos,
          onRowClick: (r) => navigate(`/proyectos/${r.id}`),
          columns: [
            { key: 'codigo', label: 'Código', render: (r) => `<a href="/proyectos/${r.id}" data-link class="link-primary">${esc(r.codigo)}</a>` },
            { key: 'nombre', label: 'Proyecto', render: (r) => `<div><a href="/proyectos/${r.id}" data-link class="link-primary"><strong>${esc(r.nombre)}</strong></a>${r.contacto_nombre ? `<div class="muted">${esc(r.contacto_nombre)}</div>` : ''}</div>` },
            { key: 'tipo', label: 'Tipo', render: (r) => esc(TIPO_LABEL[r.tipo] || r.tipo) },
            { key: 'estado', label: 'Estado', render: (r) => `<span class="badge ${ESTADO_BADGE[r.estado] || 'badge-muted'}">${esc(r.estado)}</span>` },
            { key: 'responsable_nombre', label: 'Responsable' },
            { key: 'categoria_cct_nombre', label: 'Categoría CCT', render: (r) => r.categoria_cct_nombre ? `<div><strong>${esc(r.categoria_cct_nombre)}</strong>${Number(r.costo_hora_cct) > 0 ? `<div class="muted">${fmtMoney(r.costo_hora_cct)}/h</div>` : ''}</div>` : '-' },
            { key: 'avance_pct', label: 'Avance', align: 'right', render: (r) => `${r.tareas_completadas || 0}/${r.tareas_total || 0} (${r.avance_pct || 0}%)` },
            { key: 'horas_reales', label: 'Horas', align: 'right', render: (r) => `${fmtNum(r.horas_reales || 0, 1)}${r.presupuesto_horas ? ` / ${fmtNum(r.presupuesto_horas, 0)}h` : 'h'}` },
            { key: 'fecha_fin_estimada', label: 'Entrega Est.', render: (r) => (r.fecha_fin_estimada ? fmtDate(r.fecha_fin_estimada) : '-') },
            {
              key: 'acciones',
              label: '',
              align: 'right',
              render: (r) => `
                <div class="actions">
                  ${renderActionBtn({ icon: 'view', title: 'Abrir ficha', href: `/proyectos/${r.id}` })}
                  ${renderActionBtn({ icon: 'edit', title: 'Editar', attrs: { 'data-pry-edit': r.id } })}
                  ${renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-pry-del': r.id } })}
                </div>
              `,
            },
          ],
        });

        root.querySelectorAll('[data-pry-edit]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const item = proyectos.find(x => String(x.id) === btn.dataset.pryEdit);
            if (item) openProyectoModal(item);
          });
        });

        root.querySelectorAll('[data-pry-del]').forEach((btn) => {
          btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const item = proyectos.find(x => String(x.id) === btn.dataset.pryDel);
            if (!item) return;
            if (!(await showConfirmModal(`¿Eliminar el proyecto "${item.nombre}"?`))) return;
            try {
              await api(`/api/proyectos/${item.id}`, { method: 'DELETE' });
              toast('Proyecto eliminado');
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        });
      },
    });
  };

  await draw();
}

export async function renderNuevoProyectoView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const [responsables, contactos, conveniosCct] = await Promise.all([
    api('/api/tareas/responsables').catch(() => []),
    api('/api/contactos?limit=200').catch(() => []),
    api('/api/nomina/convenios').catch(() => []),
  ]);

  mountPageView(root, {
    title: 'Nuevo Proyecto',
    subtitle: 'Definí alcance, fechas, responsable y presupuesto inicial antes de cargar hitos y tareas.',
    actions: [
      { label: '← Volver a Proyectos', href: '/proyectos' },
    ],
    bodyHtml: `
      <div class="card">
        <div class="card-header">
          <h2>Datos del Proyecto</h2>
        </div>
        ${buildProyectoFormHtml({ responsables, contactos, conveniosCct, formId: 'form-nuevo-proyecto' })}
        <div class="card-body">
          <div class="actions">
            <a href="/proyectos" data-link class="btn-secondary">Cancelar</a>
            <button type="submit" form="form-nuevo-proyecto" class="btn btn-primary">Crear Proyecto</button>
          </div>
        </div>
      </div>
    `,
    onAfterMount: () => {
      mountProyectoCctCascade(root.querySelector('#form-nuevo-proyecto'), conveniosCct);
      const descEditor = mountRichEditor(root.querySelector('#form-nuevo-proyecto-descripcion-editor'), {
        placeholder: 'Alcance, objetivos y entregables del proyecto...',
      });
      root.querySelector('input[name="nombre"]')?.focus();
      root.querySelector('#form-nuevo-proyecto')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = extractProyectoPayload(e.target);
        payload.descripcion = descEditor?.getHtml() || '';
        try {
          const res = await api('/api/proyectos', { method: 'POST', body: JSON.stringify(payload) });
          toast('Proyecto creado');
          navigate(`/proyectos/${res.id}`);
        } catch (err) {
          toast(err.message, true);
        }
      });
    },
  });
}
