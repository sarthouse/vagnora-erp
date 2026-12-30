import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { navigate, setNavigationGuard } from '../../../router.js';
import { mountCombobox } from '../../../lib/autocomplete.js';
import { quickCreateCliente } from '../../contactos/components/quickCreateContacto.js';
import { mountDetailView, renderSpreadsheetTable, showConfirmModal } from '../../../lib/engine/index.js';
import { ESTADOS_REQUERIMIENTO } from '../../../lib/stateMachine.js';

export async function renderRequerimientoFormView({ id: idParam } = {}) {
  const root = document.getElementById('app-view');
  // Respaldo: si los params no traen id, se deriva de la ruta actual (nunca
  // debe caer al alta POST estando en /requerimientos/:id/editar).
  const id = idParam || (typeof window !== 'undefined' ? window.location.pathname.match(/\/requerimientos\/(\d+)\/editar/)?.[1] : null);
  const isEdit = Boolean(id);

  const [plantillas, recetas, productos, contactos, talleres, detail] = await Promise.all([
    api('/api/plantillas?se_fabrica=1'),
    api('/api/recetas'),
    api('/api/productos'),
    api('/api/contactos?es_cliente=1'),
    api('/api/contactos?es_taller=1').catch(() => []),
    isEdit ? api(`/api/requerimientos/${id}`) : Promise.resolve(null),
  ]);

  const requerimiento = detail?.requerimiento || {
    plantilla_id: plantillas[0]?.id || '',
    contacto_id: '',
    fecha: new Date().toISOString().slice(0, 10),
    fecha_est: '',
    estado: ESTADOS_REQUERIMIENTO.BORRADOR,
    observaciones: '',
  };

  // Fuera de borrador el requerimiento está congelado: solo observaciones.
  const soloLecturaObs = isEdit && requerimiento.estado !== ESTADOS_REQUERIMIENTO.BORRADOR;

  const existingQtyMap = new Map(
    (detail?.lineas || []).map(l => [Number(l.producto_id), Number(l.cantidad || 0)])
  );
  // Cantidades persistentes entre renders: cambiar de modelo no las reinicia.
  const cantidadesPorProducto = new Map(existingQtyMap);
  let formDirty = false;
  let sheetHandle = null;
  const onBeforeUnload = (e) => {
    if (!formDirty) return;
    e.preventDefault();
    e.returnValue = '';
  };

  let selectedPlantillaId = String(requerimiento.plantilla_id || plantillas[0]?.id || '');

  const render = () => {
    const prodRecetas = recetas.filter(r => String(r.plantilla_id) === String(selectedPlantillaId));
    const variantes = productos.filter(p => String(p.plantilla_id) === String(selectedPlantillaId));

    const cleanupBase = mountDetailView(root, {
      breadcrumb: { label: isEdit ? 'Volver al requerimiento' : 'Volver a requerimientos', href: isEdit ? `/requerimientos/${id}` : '/requerimientos' },
      title: isEdit ? `Editar requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`}` : 'Nuevo requerimiento de producción',
      subtitle: isEdit ? (soloLecturaObs ? 'Confirmado o en producción: solo podés editar las observaciones.' : 'Editá cantidades, fechas o estado.') : 'Al registrar el requerimiento se guarda la lista de insumos de la receta.',
      badge: { text: requerimiento.estado || ESTADOS_REQUERIMIENTO.BORRADOR, className: 'badge-muted' },
      steps: [
        { key: ESTADOS_REQUERIMIENTO.BORRADOR, label: ESTADOS_REQUERIMIENTO.BORRADOR },
        { key: ESTADOS_REQUERIMIENTO.CONFIRMADO, label: ESTADOS_REQUERIMIENTO.CONFIRMADO },
        { key: ESTADOS_REQUERIMIENTO.EN_PRODUCCION, label: ESTADOS_REQUERIMIENTO.EN_PRODUCCION },
        { key: ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL, label: 'Parcial' },
        { key: ESTADOS_REQUERIMIENTO.ENTREGADO, label: ESTADOS_REQUERIMIENTO.ENTREGADO },
      ],
      currentStep: requerimiento.estado || ESTADOS_REQUERIMIENTO.BORRADOR,
      kpis: [],
      mainHtml: `
        <form id="form-requerimiento" class="ve-doc-sheet">
          <div class="ve-doc-sheet-title">${isEdit ? `Requerimiento ${esc(requerimiento.codigo || `#${requerimiento.requerimiento}`)}` : 'Nuevo requerimiento de producción'}</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Producto *</label>
              <div class="ve-doc-field-ctrl">
                <select name="plantilla_id" id="requerimiento-plantilla-select" required>
                  <option value="">-- Seleccionar producto --</option>
                  ${plantillas.map(p => `<option value="${p.id}" ${String(p.id) === String(selectedPlantillaId) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Cliente</label>
              <div class="ve-doc-field-ctrl"><div id="requerimiento-cli-combo"></div></div>
            </div>

            ${!isEdit ? `
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Receta técnica</label>
                <div class="ve-doc-field-ctrl">
                  <select name="receta_id">
                    <option value="">Usar receta activa del producto</option>
                    ${prodRecetas.map(r => `<option value="${r.id}" ${r.activa ? 'selected' : ''}>${esc(r.nombre)}${r.activa ? ' (Activa)' : ''}</option>`).join('')}
                  </select>
                </div>
              </div>
            ` : `
              <div class="ve-doc-field">
                <label class="ve-doc-field-label">Estado</label>
                <div class="ve-doc-field-ctrl">
                  <input type="text" value="${esc(requerimiento.estado || ESTADOS_REQUERIMIENTO.BORRADOR)}" readonly />
                </div>
              </div>
            `}

            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Fecha del requerimiento *</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha" required value="${esc(requerimiento.fecha || '')}" /></div>
            </div>

            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Fecha Estimada de Entrega</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_est" value="${esc(requerimiento.fecha_est || '')}" /></div>
            </div>

            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Taller por defecto</label>
              <div class="ve-doc-field-ctrl">
                <select name="taller_id">
                  <option value="">Sin taller por defecto</option>
                  ${(Array.isArray(talleres) ? talleres : []).map(t => `<option value="${esc(t.id)}" ${String(requerimiento.taller_id || '') === String(t.id) ? 'selected' : ''}>${esc(t.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="ve-doc-field ve-doc-field-full">
              <label class="ve-doc-field-label">Observaciones</label>
              <div class="ve-doc-field-ctrl"><textarea name="observaciones" rows="2" placeholder="Observaciones del requerimiento...">${esc(requerimiento.observaciones || '')}</textarea></div>
            </div>
          </div>

          <div class="mt-md">
            <span class="sx-999b07">
              Cantidades por Variante
            </span>
            ${!isEdit ? `
            <div class="actions mb-sm">
              <button type="button" class="btn" id="req-repetir-lote">Repetir último lote</button>
            </div>` : ''}
            <div id="requerimiento-var-sheet"></div>
          </div>

          <div class="ve-doc-sheet-actions">
            <button type="button" class="btn" id="req-cancelar">Cancelar</button>
            <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar Cambios' : 'Registrar requerimiento'}</button>
          </div>
        </form>
      `,
      confirmOnLeave: true,
      isDirtyExtra: () => formDirty || Boolean(sheetHandle?.isDirty()),
      onAfterMount: () => {

    // Guardian de cambios sin guardar: navegacion SPA (via confirmOnLeave del motor), Cancelar y cierre de pestana.
    window.addEventListener('beforeunload', onBeforeUnload);
    const formEl = root.querySelector('#form-requerimiento');
    formEl?.addEventListener('input', () => { formDirty = true; });
    formEl?.addEventListener('change', () => { formDirty = true; });
    root.querySelector('#req-cancelar')?.addEventListener('click', async () => {
      const sucio = formDirty || Boolean(sheetHandle?.isDirty());
      if (sucio && !(await showConfirmModal('Tenés cambios sin guardar en este requerimiento. ¿Salir sin guardar?', { title: 'Cambios sin guardar', confirmText: 'Salir sin guardar' }))) return;
      formDirty = false;
      sheetHandle?.clearDirty();
      navigate(isEdit ? `/requerimientos/${id}` : '/requerimientos');
    });

    mountCombobox(root.querySelector('#requerimiento-cli-combo'), {
      name: 'contacto_id',
      value: requerimiento.contacto_id ? String(requerimiento.contacto_id) : '',
      placeholder: 'Buscar o crear cliente (opcional)...',
      items: contactos.map(c => ({ value: String(c.id), label: c.nombre, sublabel: c.cuit || c.localidad || '', raw: c })),
      getDetailUrl: (it) => `/contactos/${it.value}`,
      onSelect: (it) => {
        requerimiento.contacto_id = it ? String(it.value) : '';
        formDirty = true;
      },
      onCreate: async (q) => {
        const created = await quickCreateCliente(q);
        if (created) {
          contactos.push(created.raw);
          requerimiento.contacto_id = created.value;
          formDirty = true;
        }
        return created;
      },
    });

    const requerimientoVarRows = variantes.map(v => ({
      producto_id: v.id,
      variante: v.combinacion || v.nombre || '-',
      sku: v.sku || '-',
      cantidad: cantidadesPorProducto.get(v.id) || 0,
    }));
    const varSheetHost = root.querySelector('#requerimiento-var-sheet');
    const mountVarGrid = () => {
      if (!varSheetHost) return;
      sheetHandle = renderSpreadsheetTable(varSheetHost, {
        rows: requerimientoVarRows,
        emptyText: 'Este producto no tiene variantes activas.',
        compact: true,
        showDirty: false,
        columns: [
          { key: 'sku', label: 'Código', type: 'readonly', nowrap: true },
          { key: 'variante', label: 'Variante', type: 'readonly' },
          {
            key: 'cantidad',
            label: 'Cantidad',
            type: 'number',
            min: 0,
            step: 1,
            stepper: true,
            align: 'right',
            editable: !soloLecturaObs,
            parse: (val) => Math.max(0, Number(val) || 0),
            render: (row) => fmtNum(row.cantidad ?? 0),
          },
        ],
        onCellChange: ({ row }) => {
          cantidadesPorProducto.set(Number(row.producto_id), Number(row.cantidad) || 0);
          formDirty = true;
        },
      });
    };
    if (varSheetHost) {
      mountVarGrid();
    }

    root.querySelector('#req-repetir-lote')?.addEventListener('click', async () => {
      try {
        const lista = await api('/api/requerimientos');
        const previo = (Array.isArray(lista) ? lista : [])
          .find(r => String(r.plantilla_id) === String(selectedPlantillaId) && String(r.id) !== String(id || ''));
        if (!previo) { toast('No hay un lote anterior de este producto para repetir', true); return; }
        const det = await api(`/api/requerimientos/${previo.id}`);
        const cantPorProducto = new Map((det.lineas || []).map(l => [Number(l.producto_id), Number(l.cantidad || 0)]));
        requerimientoVarRows.forEach(r => {
          r.cantidad = cantPorProducto.get(Number(r.producto_id)) || 0;
          cantidadesPorProducto.set(Number(r.producto_id), Number(r.cantidad) || 0);
        });
        formDirty = true;
        mountVarGrid();
        toast(`Último lote copiado (#${previo.requerimiento || previo.id})`);
      } catch (err) { toast(err.message, true); }
    });

    root.querySelector('#requerimiento-plantilla-select')?.addEventListener('change', (e) => {
      // Cosecha los campos ya tipeados antes del re-render (fechas, taller,
      // observaciones): el cambio de modelo no debe perder lo cargado.
      const formActual = root.querySelector('#form-requerimiento');
      if (formActual) {
        requerimiento.fecha = formActual.querySelector('[name="fecha"]')?.value || requerimiento.fecha;
        requerimiento.fecha_est = formActual.querySelector('[name="fecha_est"]')?.value || '';
        requerimiento.observaciones = formActual.querySelector('[name="observaciones"]')?.value || '';
        requerimiento.taller_id = formActual.querySelector('[name="taller_id"]')?.value || '';
      }
      selectedPlantillaId = e.target.value;
      render();
    });

    if (soloLecturaObs) {
      formEl?.querySelectorAll('input, select, textarea').forEach((el) => {
        if (el.name !== 'observaciones') el.disabled = true;
      });
      formEl?.querySelectorAll('button').forEach((btn) => {
        if (btn.type !== 'submit' && btn.id !== 'req-cancelar') btn.disabled = true;
      });
    }

    root.querySelector('#form-requerimiento').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const lineas = requerimientoVarRows
        .map(r => ({ producto_id: Number(r.producto_id), cantidad: Number(r.cantidad) || 0 }))
        .filter(l => l.cantidad > 0);

      const payload = soloLecturaObs
        ? { observaciones: fd.get('observaciones') || '' }
        : {
            plantilla_id: Number(fd.get('plantilla_id')),
            contacto_id: fd.get('contacto_id') ? Number(fd.get('contacto_id')) : null,
            fecha: fd.get('fecha'),
            fecha_est: fd.get('fecha_est') || null,
            estado: requerimiento.estado || ESTADOS_REQUERIMIENTO.BORRADOR,
            taller_id: fd.get('taller_id') ? Number(fd.get('taller_id')) : null,
            observaciones: fd.get('observaciones') || '',
            lineas,
          };
      if (!soloLecturaObs && fd.get('receta_id')) payload.receta_id = Number(fd.get('receta_id'));

      try {
        if (isEdit) {
          await api(`/api/requerimientos/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
          toast('Requerimiento actualizado');
          await refreshKPIs();
          formDirty = false;
          sheetHandle?.clearDirty();
          navigate(`/requerimientos/${id}`);
        } else {
          const res = await api('/api/requerimientos', { method: 'POST', body: JSON.stringify(payload) });
          toast('Requerimiento registrado');
          await refreshKPIs();
          formDirty = false;
          sheetHandle?.clearDirty();
          navigate(`/requerimientos/${res.id}`);
        }
      } catch (err) {
        toast(err.message, true);
      }
    });
      },
    });
    return () => {
      setNavigationGuard(null);
      window.removeEventListener('beforeunload', onBeforeUnload);
      try { if (typeof cleanupBase === 'function') cleanupBase(); } catch { /* ignore */ }
    };
  };

  return render();
}
