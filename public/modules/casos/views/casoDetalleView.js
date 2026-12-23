import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtDateTime } from '../../../lib/format.js';
import { mountDetailView } from '../../../lib/engine/detailEngine.js';
import { showFormModal } from '../../../lib/engine/index.js';
import { ESTADOS_CASO } from '../../../lib/ssotConstants.js';

const ESTADOS = Object.values(ESTADOS_CASO);
const TIPOS = { soporte: 'Soporte', garantia: 'Garantía', rma: 'RMA / Devolución', reparacion: 'Reparación', mantenimiento: 'Mantenimiento' };

export async function renderCasoDetalleView({ id }) {
  const root = document.getElementById('app-view');
  const caso = await api(`/api/casos/${id}`).catch(() => null);
  if (!caso) {
    root.innerHTML = '<div class="card"><h2>Caso no encontrado</h2><a class="btn" href="/casos" data-link>Volver a Casos</a></div>';
    return;
  }

  const cambiarEstado = async (estado) => {
    try {
      await api(`/api/casos/${id}/estado`, { method: 'POST', body: { estado } });
      toast(`Caso ${estado === ESTADOS_CASO.CERRADO || estado === ESTADOS_CASO.RESUELTO ? 'cerrado' : 'actualizado'}`);
      await renderCasoDetalleView({ id });
    } catch (err) { toast(err.message, true); }
  };

  mountDetailView(root, {
    title: `Caso ${caso.numero || `#${caso.id}`}${caso.titulo ? ` — ${caso.titulo}` : ''}`,
    subtitle: `${esc(TIPOS[caso.tipo] || caso.tipo || '')} · Prioridad ${esc(caso.prioridad || 'media')}${caso.contacto_nombre ? ` · ${esc(caso.contacto_nombre)}` : ''}`,
    meta: { entidadTipo: 'caso', entidadId: caso.id, titulo: `Actividad del caso ${caso.numero || ''}` },
    breadcrumb: { label: 'Volver a Casos', href: '/casos' },
    actions: [
      { label: 'Estado: ' + (caso.estado || ESTADOS_CASO.ABIERTO), primary: false },
    ],
    tabs: [
      {
        id: 'datos',
        label: 'Datos del caso',
        html: `
          <div class="card mb-md">
            <div class="card-header"><div><h2>Detalle</h2></div></div>
            <div class="kv-grid">
              <div><span class="muted">Tipo</span><strong>${esc(TIPOS[caso.tipo] || caso.tipo || '—')}</strong></div>
              <div><span class="muted">Estado actual</span><strong>${esc(caso.estado || '—')}</strong></div>
              <div><span class="muted">Prioridad</span><strong>${esc(caso.prioridad || '—')}</strong></div>
              <div><span class="muted">Cliente</span><strong>${esc(caso.contacto_nombre || '—')}</strong></div>
              <div><span class="muted">Fecha compromiso</span><strong>${esc(fmtDate(caso.fecha_compromiso))}</strong></div>
              <div><span class="muted">Creado</span><strong>${esc(fmtDateTime(caso.creado_en))}</strong></div>
              ${caso.cerrado_en ? `<div><span class="muted">Cierre</span><strong>${esc(fmtDateTime(caso.cerrado_en))}</strong></div>` : ''}
              ${caso.garantia_hasta ? `<div><span class="muted">Garantía serie ${esc(caso.serial_codigo || '')}</span><strong>${esc(fmtDate(caso.garantia_hasta))}${caso.garantia_vencida ? ' · <span class="badge badge-danger">Vencida</span>' : ''}</strong></div>` : ''}
              ${caso.nc_id ? `<div><span class="muted">Nota de crédito del cambio</span><strong><a href="/ventas/${esc(caso.nc_id)}" data-link class="link-primary">Comprobante #${esc(caso.nc_id)}</a></strong></div>` : ''}
              ${caso.venta_reemplazo_id ? `<div><span class="muted">Venta de reemplazo</span><strong><a href="/ventas/${esc(caso.venta_reemplazo_id)}" data-link class="link-primary">Comprobante #${esc(caso.venta_reemplazo_id)}</a></strong></div>` : ''}
            </div>
            ${caso.descripcion ? `<div class="card-body"><p>${esc(caso.descripcion)}</p></div>` : ''}
            ${caso.resolucion ? `<div class="card-body"><p><span class="muted">Resolución:</span> ${esc(caso.resolucion)}</p></div>` : ''}
            <div class="card-body">
              ${['garantia', 'rma'].includes(caso.tipo) && caso.venta_id && !caso.nc_id && ![ESTADOS_CASO.CERRADO, ESTADOS_CASO.CANCELADO].includes(caso.estado) ? `<button type="button" class="btn btn-primary btn-sm" id="caso-generar-cambio">Generar cambio</button>` : ''}
              ${caso.devolucion_disposicion === 'qc_hold' && ![ESTADOS_CASO.RESUELTO, ESTADOS_CASO.CERRADO, ESTADOS_CASO.CANCELADO].includes(caso.estado) ? `
                <div class="mt-md">
                  <label class="ve-doc-field-label" for="caso-qc-destino">Destino final tras control de calidad</label>
                  <select id="caso-qc-destino" class="input">
                    <option value="restock">Vuelve a stock</option>
                    <option value="outlet">Outlet</option>
                    <option value="factory_rework">Retrabajo en fábrica</option>
                    <option value="discard">Descarte</option>
                  </select>
                  <button type="button" class="btn btn-secondary btn-sm mt-sm" id="caso-aplicar-qc">Resolver control de calidad</button>
                </div>` : ''}
              <label class="ve-doc-field-label" for="caso-nuevo-estado">Cambiar estado</label>
              <select id="caso-nuevo-estado" class="input">
                ${ESTADOS.map((e) => `<option value="${esc(e)}" ${e === caso.estado ? 'selected' : ''}>${esc(e)}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-primary btn-sm mt-sm" id="caso-aplicar-estado">Aplicar estado</button>
            </div>
          </div>
        `,
        onMount: (panel) => {
          panel.querySelector('#caso-aplicar-estado')?.addEventListener('click', () => {
            const destino = panel.querySelector('#caso-nuevo-estado')?.value;
            if (destino && destino !== caso.estado) cambiarEstado(destino);
          });
          panel.querySelector('#caso-aplicar-qc')?.addEventListener('click', async () => {
            try {
              await api(`/api/casos/${id}/resolver-qc`, { method: 'POST', body: { destino: panel.querySelector('#caso-qc-destino')?.value } });
              toast('Control de calidad resuelto');
              await renderCasoDetalleView({ id });
            } catch (err) { toast(err.message, true); }
          });
          panel.querySelector('#caso-generar-cambio')?.addEventListener('click', async () => {
            const productos = await api('/api/productos').catch(() => []);
            const opcionesProd = [{ value: '', label: 'Sin reemplazo (solo devolución)' }].concat(
              (Array.isArray(productos) ? productos : []).map((p) => ({
                value: String(p.id),
                label: `${p.nombre}${p.sku ? ` (${p.sku})` : ''}`,
              })),
            );
            const dispOptions = caso.tipo === 'garantia'
              ? [{ value: 'qc_hold', label: 'Control de calidad' }, { value: 'factory_rework', label: 'Retrabajo en fábrica' }, { value: 'outlet', label: 'Outlet' }, { value: 'discard', label: 'Descarte' }]
              : [{ value: 'restock', label: 'Vuelve a stock' }, { value: 'qc_hold', label: 'Control de calidad' }, { value: 'outlet', label: 'Outlet' }, { value: 'discard', label: 'Descarte' }];
            const fd = await showFormModal({
              title: `Generar cambio · Caso ${caso.numero || ''}`,
              fields: [
                { name: 'producto_reemplazo_id', label: 'Producto de reemplazo', type: 'select', options: opcionesProd, value: caso.producto_id ? String(caso.producto_id) : '' },
                { name: 'cantidad', label: 'Cantidad', type: 'number', min: 1, step: 1, value: 1 },
                { name: 'disposicion', label: 'Destino de la unidad devuelta', type: 'select', options: dispOptions },
                { name: 'precio_reemplazo', label: 'Precio del reemplazo (vacío = precio de la venta origen)', type: 'number', min: 0, step: 0.01 },
                { name: 'motivo', label: 'Motivo', type: 'text' },
              ],
              submitLabel: 'Generar cambio',
            }).catch(() => null);
            if (!fd) return;
            try {
              const res = await api(`/api/casos/${id}/generar-cambio`, {
                method: 'POST',
                body: {
                  producto_reemplazo_id: fd.producto_reemplazo_id ? Number(fd.producto_reemplazo_id) : 0,
                  cantidad: Number(fd.cantidad || 1),
                  disposicion: fd.disposicion,
                  precio_reemplazo: fd.precio_reemplazo === '' || fd.precio_reemplazo === undefined ? undefined : Number(fd.precio_reemplazo),
                  motivo: fd.motivo || undefined,
                },
              });
              toast(res?.devolucion_disposicion === 'qc_hold' ? 'Cambio generado y retenido en control de calidad' : 'Cambio generado');
              await renderCasoDetalleView({ id });
            } catch (err) { toast(err.message, true); }
          });
        },
      },
    ],
  });
}
