import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtDateTime } from '../../../lib/format.js';
import { mountPageView } from '../../../lib/engine/index.js';
import { renderMetaPanel } from '../../../lib/metaPanel.js';

const ESTADOS = ['Abierto', 'En análisis', 'En reparación', 'Esperando cliente', 'Resuelto', 'Cerrado', 'Cancelado'];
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
      toast(`Caso ${estado === 'Cerrado' || estado === 'Resuelto' ? 'cerrado' : 'actualizado'}`);
      await renderCasoDetalleView({ id });
    } catch (err) { toast(err.message, true); }
  };

  mountPageView(root, {
    title: `Caso ${caso.numero || `#${caso.id}`}${caso.titulo ? ` — ${caso.titulo}` : ''}`,
    subtitle: `${TIPOS[caso.tipo] || caso.tipo || ''} · Prioridad ${caso.prioridad || 'media'}${caso.contacto_nombre ? ` · ${caso.contacto_nombre}` : ''}`,
    breadcrumb: { label: 'Volver a Casos', href: '/casos' },
    actions: [
      { label: 'Estado: ' + (caso.estado || 'Abierto'), primary: false },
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
            </div>
            ${caso.descripcion ? `<div class="card-body"><p>${esc(caso.descripcion)}</p></div>` : ''}
            ${caso.resolucion ? `<div class="card-body"><p><span class="muted">Resolución:</span> ${esc(caso.resolucion)}</p></div>` : ''}
            <div class="card-body">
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
        },
      },
      {
        id: 'actividad',
        label: 'Actividad',
        html: '<div id="caso-actividad-host"></div>',
        onMount: (panel) => renderMetaPanel(panel.querySelector('#caso-actividad-host'), {
          entidadTipo: 'caso',
          entidadId: caso.id,
          titulo: `Actividad del caso ${caso.numero || ''}`,
        }),
      },
    ],
  });
}
