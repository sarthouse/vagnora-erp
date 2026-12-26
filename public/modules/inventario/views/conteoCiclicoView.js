import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showConfirmModal, showFormModal } from '../../../lib/engine/index.js';

/**
 * Conteo cíclico (§35): snapshot → carga de cantidades → aprobación que
 * ajusta stock recién al aprobar. La pantalla lista los conteos y abre el
 * detalle para contar línea por línea.
 */
export async function renderConteoCiclicoView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const estadoBadge = (estado) => {
    if (estado === 'Aprobado') return '<span class="badge badge-ok">Aprobado</span>';
    if (estado === 'Contado') return '<span class="badge badge-info">Contado</span>';
    if (estado === 'Cancelado') return '<span class="badge badge-muted">Cancelado</span>';
    return '<span class="badge badge-warn">En conteo</span>';
  };

  const draw = async () => {
    const conteos = await api('/api/inventario/conteos-ciclicos').catch(() => []);
    mountPageView(root, {
      title: 'Conteo Cíclico',
      subtitle: 'Foto del stock al iniciar, conteo guiado y ajuste recién al aprobar.',
      actions: [{ label: '+ Nuevo conteo', id: 'btn-conteo-nuevo', primary: true }],
      bodyHtml: `
        <div class="card">
          <div class="card-header"><div><h2>Conteos</h2><span class="muted text-sm">Al crear se congela el teórico (quants) del alcance elegido; operar durante el conteo no altera la foto.</span></div></div>
          <div id="conteo-tabla"></div>
        </div>
        <div class="card mt-md" id="conteo-detalle-card" hidden>
          <div class="card-header">
            <div><h2 id="conteo-detalle-titulo">Detalle</h2><span class="muted text-sm" id="conteo-detalle-sub"></span></div>
            <div class="actions">
              <button type="button" class="btn btn-sm" id="conteo-guardar">Guardar cantidades</button>
              <button type="button" class="btn btn-sm btn-primary" id="conteo-aprobar">Aprobar y ajustar stock</button>
              <button type="button" class="btn btn-sm btn-danger" id="conteo-cancelar">Cancelar conteo</button>
            </div>
          </div>
          <div id="conteo-lineas"></div>
        </div>`,
    });

    renderDataTable(root.querySelector('#conteo-tabla'), {
      rows: conteos || [],
      emptyText: 'Todavía no hay conteos cíclicos.',
      columns: [
        { label: 'Nombre', render: r => esc(r.nombre || '—') },
        { label: 'Estado', render: r => estadoBadge(r.estado) },
        { label: 'Contadas', align: 'right', render: r => `${esc(String(r.contadas ?? 0))}/${esc(String(r.total_lineas ?? 0))}` },
        { label: 'Con diferencia', align: 'right', render: r => esc(String(r.con_diferencia ?? 0)) },
        {
          label: 'Acciones', align: 'right',
          render: r => `<button type="button" class="btn btn-sm" data-conteo-abrir="${esc(r.id)}">Abrir</button>`,
        },
      ],
    });
    root.querySelectorAll('[data-conteo-abrir]').forEach((btn) => btn.addEventListener('click', () => abrirConteo(Number(btn.dataset.conteoAbrir))));

    wireDetalle();
    root.querySelector('#btn-conteo-nuevo')?.addEventListener('click', async () => {
      const ubicaciones = await api('/api/ubicaciones').catch(() => []);
      showFormModal({
        title: 'Nuevo conteo cíclico',
        submitText: 'Crear conteo (tomar foto)',
        initialState: { nombre: '', ubicacion_id: '' },
        fields: [
          { name: 'nombre', label: 'Nombre', type: 'text', placeholder: 'Ej. Depósito central — noviembre' },
          {
            name: 'ubicacion_id', label: 'Ubicación (vacío = todas)',
            type: 'select',
            options: [
              { value: '', label: 'Todas las ubicaciones' },
              ...(ubicaciones || []).map((u) => ({ value: String(u.id), label: `${u.codigo || ''} ${u.nombre || ''}`.trim() })),
            ],
          },
        ],
        onSubmit: async (data) => {
          try {
            const creado = await api('/api/inventario/conteos-ciclicos', {
              method: 'POST',
              body: { nombre: data.nombre || '', ubicacion_id: data.ubicacion_id ? Number(data.ubicacion_id) : null },
            });
            toast(`Conteo creado con ${creado?.lineas?.length ?? 0} línea(s)`);
            await draw();
            if (creado?.conteo?.id) await abrirConteo(creado.conteo.id);
            return true;
          } catch (err) { toast(err.message, true); throw err; }
        },
      });
    });
  };

  let conteoAbierto = null;

  const abrirConteo = async (id) => {
    const det = await api(`/api/inventario/conteos-ciclicos/${id}`).catch(() => null);
    if (!det?.conteo) { toast('No se pudo cargar el conteo.', true); return; }
    conteoAbierto = det;
    const card = root.querySelector('#conteo-detalle-card');
    if (card) card.hidden = false;
    const titulo = root.querySelector('#conteo-detalle-titulo');
    if (titulo) titulo.innerHTML = `${esc(det.conteo.nombre || 'Conteo')} ${estadoBadge(det.conteo.estado)}`;
    const sub = root.querySelector('#conteo-detalle-sub');
    if (sub) sub.textContent = `${det.lineas.length} línea(s) · ${det.conteo.contadas}/${det.conteo.total_lineas} contadas`;
    const editable = ['En conteo', 'Contado'].includes(det.conteo.estado);
    const btnGuardar = root.querySelector('#conteo-guardar');
    const btnAprobar = root.querySelector('#conteo-aprobar');
    const btnCancelar = root.querySelector('#conteo-cancelar');
    if (btnGuardar) btnGuardar.disabled = !editable;
    if (btnAprobar) btnAprobar.disabled = det.conteo.estado !== 'Contado';
    if (btnCancelar) btnCancelar.disabled = !editable;

    renderDataTable(root.querySelector('#conteo-lineas'), {
      rows: det.lineas,
      selectable: false,
      paginate: false,
      emptyText: 'Sin líneas.',
      columns: [
        { label: 'Producto', render: r => esc(r.producto_nombre || r.sku || `#${r.producto_id}`) },
        { label: 'SKU', render: r => esc(r.sku || '—') },
        { label: 'Ubicación', render: r => esc(r.ubicacion_nombre || '—') },
        { label: 'Lote', render: r => esc(r.lote || '—') },
        { label: 'Teórico', align: 'right', render: r => fmtNum(r.cantidad_teorica) },
        {
          label: 'Contado', align: 'right',
          render: r => editable
            ? `<input type="number" step="0.01" min="0" class="input" data-conteo-cant="${esc(r.id)}" value="${r.cantidad_contada ?? ''}" style="width:110px" />`
            : esc(r.cantidad_contada ?? '—'),
        },
        {
          label: 'Diferencia', align: 'right',
          render: r => r.diferencia === null || r.diferencia === undefined
            ? '—'
            : (Number(r.diferencia) !== 0 ? `<strong class="text-accent">${fmtNum(r.diferencia)}</strong>` : fmtNum(r.diferencia)),
        },
      ],
    });
    card?.scrollIntoView({ behavior: 'smooth' });
  };

  const wireDetalle = () => {
    root.querySelector('#conteo-guardar')?.addEventListener('click', async () => {
      if (!conteoAbierto?.conteo?.id) return;
      const lineas = [...root.querySelectorAll('[data-conteo-cant]')]
        .filter((inp) => String(inp.value).trim() !== '')
        .map((inp) => ({ id: Number(inp.dataset.conteoCant), cantidad_contada: Number(inp.value) }));
      if (!lineas.length) { toast('Cargá al menos una cantidad.', true); return; }
      try {
        await api(`/api/inventario/conteos-ciclicos/${conteoAbierto.conteo.id}/lineas`, {
          method: 'PUT',
          body: { lineas },
        });
        toast('Cantidades guardadas');
        await draw();
        await abrirConteo(conteoAbierto.conteo.id);
      } catch (err) { toast(err.message, true); }
    });
    root.querySelector('#conteo-aprobar')?.addEventListener('click', async () => {
      if (!conteoAbierto?.conteo?.id) return;
      if (!(await showConfirmModal('¿Aprobar el conteo? Se ajusta el stock por las diferencias contra la foto.'))) return;
      try {
        const res = await api(`/api/inventario/conteos-ciclicos/${conteoAbierto.conteo.id}/aprobar`, { method: 'POST', body: {} });
        toast(`Conteo aprobado (${res.lineas_ajustadas ?? 0} línea(s) ajustadas)`);
        await draw();
        await abrirConteo(conteoAbierto.conteo.id);
      } catch (err) { toast(err.message, true); }
    });
    root.querySelector('#conteo-cancelar')?.addEventListener('click', async () => {
      if (!conteoAbierto?.conteo?.id) return;
      if (!(await showConfirmModal('¿Cancelar este conteo? No mueve stock.'))) return;
      try {
        await api(`/api/inventario/conteos-ciclicos/${conteoAbierto.conteo.id}/cancelar`, { method: 'POST', body: {} });
        toast('Conteo cancelado');
        await draw();
        await abrirConteo(conteoAbierto.conteo.id);
      } catch (err) { toast(err.message, true); }
    });
  };

  await draw();
}
