import { api, toast } from '../../../lib/api.js';
import { ESTADOS_ORDEN } from '../../../lib/stateMachine.js';
import { esc, exportRowsToCSV, filterVisibleDocs, renderDocEstadoBadges, buildArchivarBulkActions, renderActionBtn } from '../../../lib/format.js';
import { renderKpiStrip, renderDataTable, renderGroupedList, renderKanbanBoard, renderGanttChart, renderViewSwitcher, persistedViewMode, savePersistedViewMode, renderSpreadsheetTable, mountDetailView } from '../../../lib/engine/index.js';
import { fetchCustomFieldDefs, renderCustomFieldsSection, withCustomFieldColumns } from '../../../lib/customFieldsHelper.js';
import { navigate } from '../../../router.js';
import { showConfirmModal, mountPageView } from '../../../lib/engine/index.js';

let ordenesViewMode = persistedViewMode('ve_view_mode:ordenes', [
  { id: 'lista' }, { id: 'agrupada' }, { id: 'kanban' }, { id: 'gantt' },
], 'lista');
{
  const modoUrl = new URLSearchParams(window.location.search).get('mode');
  if (['lista', 'agrupada', 'kanban', 'gantt'].includes(modoUrl)) ordenesViewMode = modoUrl;
}
let ganttSoloPendientes = true;
let ordenesShowHidden = false;

export async function renderOrdenesView() {
  const root = document.getElementById('app-view');
  const [ordenesAll, ordenCfDefs] = await Promise.all([
    api('/api/ordenes'),
    fetchCustomFieldDefs('ordenes_produccion'),
  ]);
  const ordenes = filterVisibleDocs(ordenesAll, ordenesShowHidden);

  const activas = ordenesAll.filter(o => o.estado !== ESTADOS_ORDEN.COMPLETADA && o.estado !== ESTADOS_ORDEN.CANCELADA).length;
  const enProceso = ordenesAll.filter(o => o.estado === ESTADOS_ORDEN.EN_PROCESO).length;
  const completadas = ordenesAll.filter(o => o.estado === ESTADOS_ORDEN.COMPLETADA).length;
  const unidades = ordenesAll.filter(o => o.estado !== ESTADOS_ORDEN.CANCELADA).reduce((s, o) => s + (Number(o.cantidad) || 0), 0);

  mountPageView(root, {
    title: 'Órdenes',
    subtitle: 'Planificación y seguimiento por etapas productivas asociadas a cada receta y taller.',
    actions: [
      { html: '<div id="ordenes-view-switch"></div>' },
      { label: ordenesShowHidden ? 'Ocultar canceladas / archivadas' : 'Mostrar canceladas / archivadas', id: 'btn-ord-toggle-hidden', className: ordenesShowHidden ? 'btn btn-primary' : 'btn' },
      { label: '+ Nueva Orden', href: '/ordenes/nueva', primary: true },
    ],
    bodyHtml: `
    <div id="ordenes-kpis"></div>
    <div class="card" id="ordenes-table-card"></div>
  `,
  });

  root.querySelector('#btn-ord-toggle-hidden').addEventListener('click', () => {
    ordenesShowHidden = !ordenesShowHidden;
    renderOrdenesView();
  });

  renderKpiStrip(root.querySelector('#ordenes-kpis'), [
    { label: 'Activas', value: String(activas), tone: activas > 0 ? 'warn' : 'default' },
    { label: 'En Proceso', value: String(enProceso) },
    { label: 'Completadas', value: String(completadas), tone: 'success' },
  ]);

  const columns = [
    ...withCustomFieldColumns('ordenes_produccion', [
      { label: 'Orden', render: op => `<a href="/ordenes/${op.id}" data-link class="link-primary">${esc(op.codigo)}</a>` },
      { label: 'Estado', render: op => renderDocEstadoBadges(op) },
      { label: 'Producto', render: op => `${esc(op.plantilla_nombre)}` },
      { label: 'Receta', render: op => esc(op.receta_nombre || 'Activa') },
      { label: 'Progreso Etapas', render: op => `<span class="badge badge-muted">${op.etapas_completadas} / ${op.etapas_total}</span>` },
      { label: 'Inicio', render: op => esc(op.fecha_inicio) },
      { label: 'Objetivo', render: op => esc(op.fecha_objetivo || '-') },
      { label: 'Cantidad', align: 'right', sum: (grp) => String(grp.reduce((s, o) => s + (Number(o.cantidad) || 0), 0)), render: op => `<strong>${op.cantidad}</strong>` },
    ], ordenCfDefs),
    {
      label: 'Acciones',
      render: op => {
        const puedeBorrar = [ESTADOS_ORDEN.BORRADOR, ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.CANCELADA].includes(op.estado) && Number(op.etapas_completadas || 0) === 0;
        const puedeCancelar = ![ESTADOS_ORDEN.COMPLETADA, ESTADOS_ORDEN.CANCELADA].includes(op.estado);
        return `
          <div class="actions">
            ${renderActionBtn({ icon: 'view', title: 'Abrir orden', variant: 'primary', href: `/ordenes/${op.id}` })}
            ${puedeCancelar ? renderActionBtn({ icon: 'cancel', title: 'Cancelar orden', attrs: { 'data-cancel-ord': op.id } }) : ''}
            ${puedeBorrar ? renderActionBtn({ icon: 'delete', title: 'Eliminar orden', variant: 'danger', attrs: { 'data-del': op.id } }) : ''}
          </div>
        `;
      },
    },
  ];

  const bindRowActions = () => {
    root.querySelectorAll('[data-cancel-ord]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Cancelar esta orden de producción? Se revertirán los movimientos de stock asociados si existieran.'))) return;
        try {
          await api(`/api/ordenes/${btn.dataset.cancelOrd}/cancelar`, { method: 'POST' });
          toast('Orden cancelada');
          await renderOrdenesView();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    root.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Eliminar esta orden de producción?'))) return;
        try {
          await api(`/api/ordenes/${btn.dataset.del}`, { method: 'DELETE' });
          toast('Orden eliminada');
          await renderOrdenesView();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  };

  const drawBody = () => {
    const container = root.querySelector('#ordenes-table-card');
    renderViewSwitcher(root.querySelector('#ordenes-view-switch'), {
      active: ordenesViewMode,
      modes: [
        { id: 'lista', label: 'Lista' },
        { id: 'agrupada', label: 'Agrupada' },
        { id: 'kanban', label: 'Kanban' },
        { id: 'gantt', label: 'Gantt' },
      ],
      onChange: (mode) => {
        ordenesViewMode = mode;
        savePersistedViewMode('ve_view_mode:ordenes', mode);
        const urlOrd = new URL(window.location.href);
        if (mode === 'lista') urlOrd.searchParams.delete('mode');
        else urlOrd.searchParams.set('mode', mode);
        window.history.replaceState({}, '', urlOrd);
        drawBody();
      },
    });

    if (ordenesViewMode === 'gantt') {
      const ganttRows = ganttSoloPendientes
        ? ordenes.filter(o => o.estado !== ESTADOS_ORDEN.COMPLETADA && o.estado !== ESTADOS_ORDEN.CANCELADA)
        : ordenes;
      const toolbarHtml = `
        <div class="sx-7f7d64">
          <div>
            <strong>Cronograma Gantt de Producción</strong>
            <span class="muted sx-450526">Visualización temporal de órdenes y sus etapas por taller (${ganttRows.length} orden${ganttRows.length === 1 ? '' : 'es'})</span>
          </div>
          <label class="switch-field sx-b68435">
            <input type="checkbox" id="cb-gantt-pendientes" ${ganttSoloPendientes ? 'checked' : ''} />
            <span>Solo órdenes pendientes / en proceso</span>
          </label>
        </div>
      `;
      renderGanttChart(container, {
        rows: ganttRows,
        toolbarHtml,
        emptyText: ganttSoloPendientes ? 'No hay órdenes pendientes de producción.' : 'No hay órdenes de producción creadas todavía.',
        labelRender: (op) => `
          <div class="sx-33c883">
            <a href="/ordenes/${op.id}" data-link class="link-primary"><strong>${esc(op.codigo)}</strong></a>
            <span class="badge ${op.estado === ESTADOS_ORDEN.COMPLETADA ? 'badge-ok' : op.estado === ESTADOS_ORDEN.EN_PROCESO ? 'badge-warn' : 'badge-confirmado'} sx-bcf88e">${esc(op.estado)}</span>
          </div>
          <div class="sx-440624">${esc(op.plantilla_nombre)} · <strong>${op.cantidad} u.</strong></div>
          <div class="muted text-2xs">${esc(op.fecha_inicio)} → ${esc(op.fecha_objetivo || '-')} · Etapas: ${op.etapas_completadas}/${op.etapas_total}</div>
        `,
      });
      container.querySelector('#cb-gantt-pendientes')?.addEventListener('change', (e) => {
        ganttSoloPendientes = e.target.checked;
        drawBody();
      });
    } else if (ordenesViewMode === 'agrupada') {
      renderGroupedList(container, {
        emptyText: 'No hay órdenes de producción creadas todavía.',
        groupBy: 'estado',
        columns,
        rows: ordenes,
      });
    } else if (ordenesViewMode === 'kanban') {
      renderKanbanBoard(container, {
        columns: [
          { id: 'Planificada', label: 'Planificada' },
          { id: 'En Proceso', label: 'En Proceso' },
          { id: 'Completada', label: 'Completada' },
          { id: 'Cancelada', label: 'Cancelada' },
        ],
        groupBy: 'estado',
        rows: ordenes,
        emptyText: 'Sin órdenes',
        renderCard: (op) => `
          <div class="sx-631785">
            <a href="/ordenes/${op.id}" data-link class="link-primary"><strong>${esc(op.codigo)}</strong></a>
            <span class="badge badge-muted">${op.cantidad} u.</span>
          </div>
          <div class="sx-be215d">${esc(op.plantilla_nombre)}</div>
          <div class="muted sx-1d2e04">
            Etapas: ${op.etapas_completadas}/${op.etapas_total} · Obj: ${esc(op.fecha_objetivo || '-')}
          </div>
          <div class="actions">
            <a href="/ordenes/${op.id}" data-link class="btn">Abrir</a>
          </div>
        `,
      });
    } else {
      renderDataTable(container, {
        emptyText: 'No hay órdenes de producción creadas todavía.',
        exportFilename: `ordenes_produccion_${new Date().toISOString().slice(0, 10)}.csv`,
        bulkActions: [
          {
            id: 'cancelar',
            label: 'Cancelar seleccionadas',
            confirm: (sel) => {
              const n = sel.filter(o => ![ESTADOS_ORDEN.COMPLETADA, ESTADOS_ORDEN.CANCELADA].includes(o.estado)).length;
              return n ? `¿Cancelar ${n} orden(es) seleccionada(s)?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(o => ![ESTADOS_ORDEN.COMPLETADA, ESTADOS_ORDEN.CANCELADA].includes(o.estado));
              if (!targets.length) { toast('No hay órdenes cancelables en la selección', true); return; }
              let ok = 0; let errs = 0;
              for (const o of targets) {
                try { await api(`/api/ordenes/${o.id}/cancelar`, { method: 'POST' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} cancelada(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await renderOrdenesView();
            },
          },
          ...buildArchivarBulkActions({
            api,
            toast,
            endpointPrefix: '/api/ordenes',
            showHidden: ordenesShowHidden,
            onDone: () => renderOrdenesView(),
          }),
          {
            id: 'eliminar',
            label: 'Eliminar Planificadas',
            variant: 'danger',
            confirm: (sel) => {
              const n = sel.filter(o => o.estado === ESTADOS_ORDEN.PLANIFICADA).length;
              return n ? `¿Eliminar ${n} orden(es) Planificada(s)?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(o => o.estado === ESTADOS_ORDEN.PLANIFICADA);
              if (!targets.length) { toast('Solo se pueden eliminar órdenes Planificadas', true); return; }
              let ok = 0; let errs = 0;
              for (const o of targets) {
                try { await api(`/api/ordenes/${o.id}`, { method: 'DELETE' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} orden(es) eliminada(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await renderOrdenesView();
            },
          },
        ],
        columns,
        rows: ordenes,
      });
    }
    bindRowActions();
  };

  drawBody();
}

export async function renderOrdenNuevaView() {
  const root = document.getElementById('app-view');
  const [plantillas, recetas, pedidos, productos, ordenCfDefs] = await Promise.all([
    api('/api/plantillas?se_fabrica=1'),
    api('/api/recetas'),
    api('/api/requerimientos'),
    api('/api/productos'),
    fetchCustomFieldDefs('ordenes_produccion'),
  ]);

  let selectedPlantillaId = plantillas[0]?.id ? String(plantillas[0].id) : '';
  const today = new Date().toISOString().slice(0, 10);

  const render = () => {
    const prodRecetas = recetas.filter(r => String(r.plantilla_id) === String(selectedPlantillaId));
    const variantes = productos.filter(p => String(p.plantilla_id) === String(selectedPlantillaId));

    mountDetailView(root, {
      breadcrumb: { label: 'Volver a Órdenes', href: '/ordenes' },
      title: 'Nueva Orden de Producción',
      subtitle: 'Genera automáticamente las etapas configuradas y reserva materiales en inventario.',
      badge: { text: 'Borrador', className: 'badge-muted' },
      steps: [
        { key: 'Borrador', label: 'Borrador' },
        { key: 'Planificada', label: 'Planificada' },
        { key: 'En Proceso', label: 'En Proceso' },
        { key: 'Completada', label: 'Completada' },
      ],
      currentStep: 'Borrador',
      kpis: [],
      mainHtml: `
        <form id="form-nueva-orden" class="ve-doc-sheet">
          <div class="ve-doc-sheet-title">Nueva Orden de Producción</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Producto *</label>
              <div class="ve-doc-field-ctrl sx-c59ad0">
                <select name="plantilla_id" id="orden-plantilla-select" required class="sx-da5cd6">
                  <option value="">-- Seleccionar producto --</option>
                  ${plantillas.map(p => `<option value="${p.id}" ${String(p.id) === String(selectedPlantillaId) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
                </select>
                ${selectedPlantillaId ? `<a href="/plantillas/${selectedPlantillaId}" data-link class="btn" title="Ir al detalle del producto">↗</a>` : ''}
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Receta Técnica</label>
              <div class="ve-doc-field-ctrl">
                <select name="receta_id">
                  <option value="">Usar receta activa del producto</option>
                  ${prodRecetas.map(r => `<option value="${r.id}" ${r.activa ? 'selected' : ''}>${esc(r.nombre)}${r.activa ? ' · Activa' : ''}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Pedido vinculado</label>
              <div class="ve-doc-field-ctrl">
                <select name="pedido_id" id="orden-pedido-select">
                  <option value="">-- Sin pedido vinculado --</option>
                  ${pedidos.map(p => `<option value="${p.id}">${esc(p.codigo || `#${p.requerimiento}`)} — ${esc(p.plantilla_nombre)} (${p.cantidad} u.)</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Estado *</label>
              <div class="ve-doc-field-ctrl">
                <select name="estado">
                  <option value="Borrador" selected>Borrador</option>
                  <option value="Planificada">Planificada</option>
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Fecha de Inicio *</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_inicio" required value="${today}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Fecha Objetivo</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_objetivo" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Nombre del lote</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="lote_personalizado" placeholder="Si queda vacío se asigna el código de la orden" /></div>
            </div>
            <div class="ve-doc-field ve-doc-field-full">
              <label class="ve-doc-field-label">Notas</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="notas" placeholder="Observaciones de producción..." /></div>
            </div>
          </div>

          <div class="mt-md">
            <span class="sx-999b07">
              Cantidades por Variante (si vinculás un pedido y dejás todo en 0, copia las cantidades del pedido)
            </span>
            <div id="orden-var-sheet"></div>
          </div>

          <div id="orden-custom-fields-host" class="mt-sm"></div>

          <div class="ve-doc-sheet-actions">
            <a href="/ordenes" data-link class="btn">Cancelar</a>
            <button type="submit" class="btn btn-primary">Crear Orden de Producción</button>
          </div>
        </form>
      `,
      onAfterMount: () => {

    const ordenVarRows = variantes.map(v => ({
      producto_id: v.id,
      variante: v.combinacion || v.nombre || '-',
      sku: v.sku || '-',
      cantidad: 0,
    }));
    const varSheetHost = root.querySelector('#orden-var-sheet');
    if (varSheetHost) {
      renderSpreadsheetTable(varSheetHost, {
        rows: ordenVarRows,
        emptyText: 'Este producto no tiene variantes activas.',
        compact: true,
        showDirty: false,
        columns: [
          { key: 'variante', label: 'Variante', type: 'readonly' },
          { key: 'sku', label: 'SKU', type: 'readonly', nowrap: true },
          {
            key: 'cantidad',
            label: 'Cantidad',
            type: 'number',
            min: 0,
            step: 1,
            align: 'right',
            parse: (val) => Math.max(0, Number(val) || 0),
          },
        ],
        onCellChange: () => {},
      });
    }

    root.querySelector('#orden-plantilla-select').addEventListener('change', (e) => {
      selectedPlantillaId = e.target.value;
      render();
    });

    const getOrdenCustomFields = renderCustomFieldsSection(
      root.querySelector('#orden-custom-fields-host'),
      ordenCfDefs,
      {},
    );

    root.querySelector('#form-nueva-orden').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const lineas = ordenVarRows
        .map(r => ({ producto_id: Number(r.producto_id), cantidad: Number(r.cantidad) || 0 }))
        .filter(l => l.cantidad > 0);

      const payload = {
        plantilla_id: Number(fd.get('plantilla_id')),
        receta_id: fd.get('receta_id') ? Number(fd.get('receta_id')) : null,
        pedido_id: fd.get('pedido_id') ? Number(fd.get('pedido_id')) : null,
        fecha_inicio: fd.get('fecha_inicio'),
        fecha_objetivo: fd.get('fecha_objetivo') || null,
        estado: fd.get('estado') || 'Borrador',
        notas: fd.get('notas') || '',
        lote_personalizado: (fd.get('lote_personalizado') || '').trim(),
        lineas,
        custom_fields: getOrdenCustomFields(),
      };

      try {
        const res = await api('/api/ordenes', { method: 'POST', body: JSON.stringify(payload) });
        toast('Orden de producción creada');
        navigate(`/ordenes/${res.id}`);
      } catch (err) {
        toast(err.message, true);
      }
    });
      },
    });
  };

  render();
}
