import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { mountPageView, renderDataTable, showFormModal } from '../../../lib/engine/index.js';

const TIPOS = [
  { value: 'soporte', label: 'Soporte' },
  { value: 'garantia', label: 'Garantía' },
  { value: 'rma', label: 'RMA / Devolución' },
  { value: 'reparacion', label: 'Reparación' },
  { value: 'mantenimiento', label: 'Mantenimiento' },
];
const ESTADOS = ['Abierto', 'En análisis', 'En reparación', 'Esperando cliente', 'Resuelto', 'Cerrado', 'Cancelado'];
const PRIORIDADES = ['baja', 'media', 'alta', 'urgente'];

const tipoLabel = (v) => TIPOS.find((t) => t.value === v)?.label || v || '—';
const estadoBadge = (estado) => {
  const mapa = {
    Abierto: 'badge-info', 'En análisis': 'badge-info', 'En reparación': 'badge-warn',
    'Esperando cliente': 'badge-warn', Resuelto: 'badge-ok', Cerrado: 'badge-muted', Cancelado: 'badge-danger',
  };
  return `<span class="badge ${mapa[estado] || 'badge-muted'}">${esc(estado || '—')}</span>`;
};
const prioridadBadge = (p) => {
  const mapa = { baja: 'badge-muted', media: 'badge-info', alta: 'badge-warn', urgente: 'badge-danger' };
  return `<span class="badge ${mapa[p] || 'badge-muted'}">${esc(p || '—')}</span>`;
};

export async function renderCasosView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const filtros = { tipo: '', estado: '', prioridad: '' };
  const contactos = await api('/api/contactos?limit=500').catch(() => []);
  const clientes = (contactos || []).filter((c) => Number(c.es_cliente) === 1 || Number(c.es_proveedor) === 1);

  const abrirAlta = async () => {
    const vals = await showFormModal({
      title: 'Nuevo caso',
      submitLabel: 'Crear caso',
      fields: [
        { name: 'tipo', label: 'Tipo', type: 'select', required: true, value: 'soporte', options: TIPOS },
        { name: 'prioridad', label: 'Prioridad', type: 'select', required: true, value: 'media', options: PRIORIDADES.map((p) => ({ value: p, label: p })) },
        { name: 'titulo', label: 'Título *', type: 'text', required: true, placeholder: 'Ej: Falla de encendido en equipo X' },
        { name: 'contacto_id', label: 'Cliente / Contacto', type: 'select', value: '', options: [{ value: '', label: 'Sin contacto' }, ...clientes.map((c) => ({ value: String(c.id), label: c.nombre || `Contacto #${c.id}` }))] },
        { name: 'fecha_compromiso', label: 'Fecha compromiso', type: 'date' },
        { name: 'descripcion', label: 'Descripción', type: 'textarea', full: true },
      ],
    });
    if (!vals) return;
    try {
      const creado = await api('/api/casos', {
        method: 'POST',
        body: {
          tipo: vals.tipo, prioridad: vals.prioridad, titulo: vals.titulo,
          contacto_id: vals.contacto_id ? Number(vals.contacto_id) : null,
          fecha_compromiso: vals.fecha_compromiso || null,
          descripcion: vals.descripcion || '',
        },
      });
      toast(`Caso ${creado.numero || ''} creado`);
      if (creado.id) navigate(`/casos/${creado.id}`);
      else await draw();
    } catch (err) { toast(err.message, true); }
  };

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filtros.tipo) qs.set('tipo', filtros.tipo);
    if (filtros.estado) qs.set('estado', filtros.estado);
    if (filtros.prioridad) qs.set('prioridad', filtros.prioridad);
    const casos = await api(`/api/casos${qs.toString() ? `?${qs}` : ''}`).catch(() => []);

    mountPageView(root, {
      title: 'Casos y servicio técnico',
      subtitle: 'Soporte, garantías, RMA, reparaciones y mantenimiento.',
      actions: [{ label: '+ Nuevo caso', primary: true, onClick: abrirAlta }],
      kpis: [
        { label: 'Abiertos', value: String((casos || []).filter((c) => c.estado === 'Abierto').length) },
        { label: 'En reparación', value: String((casos || []).filter((c) => c.estado === 'En reparación').length) },
        { label: 'Urgentes', value: String((casos || []).filter((c) => c.prioridad === 'urgente' && !['Resuelto', 'Cerrado', 'Cancelado'].includes(c.estado)).length) },
        { label: 'Total', value: String((casos || []).length) },
      ],
      tabs: [{
        id: 'casos',
        label: 'Casos',
        badge: (casos || []).length,
        html: `
          <div class="card">
            <div class="mb-sm">
              <label for="casos-f-tipo">Tipo</label>
              <select id="casos-f-tipo" class="input">
                <option value="">Todos</option>
                ${TIPOS.map((t) => `<option value="${t.value}" ${filtros.tipo === t.value ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
              </select>
              <label for="casos-f-estado">Estado</label>
              <select id="casos-f-estado" class="input">
                <option value="">Todos</option>
                ${ESTADOS.map((e) => `<option value="${esc(e)}" ${filtros.estado === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}
              </select>
              <label for="casos-f-prioridad">Prioridad</label>
              <select id="casos-f-prioridad" class="input">
                <option value="">Todas</option>
                ${PRIORIDADES.map((pr) => `<option value="${esc(pr)}" ${filtros.prioridad === pr ? 'selected' : ''}>${esc(pr)}</option>`).join('')}
              </select>
            </div>
            <div id="casos-table"></div>
          </div>`,
        onMount: (panel) => {
          const alCambiar = () => {
            filtros.tipo = panel.querySelector('#casos-f-tipo')?.value || '';
            filtros.estado = panel.querySelector('#casos-f-estado')?.value || '';
            filtros.prioridad = panel.querySelector('#casos-f-prioridad')?.value || '';
            draw();
          };
          panel.querySelector('#casos-f-tipo')?.addEventListener('change', alCambiar);
          panel.querySelector('#casos-f-estado')?.addEventListener('change', alCambiar);
          panel.querySelector('#casos-f-prioridad')?.addEventListener('change', alCambiar);
          renderDataTable(panel.querySelector('#casos-table'), {
            rows: casos || [],
            emptyText: 'No hay casos para ese filtro. Creá el primero con «+ Nuevo caso».',
            columns: [
              { label: 'Número', render: (r) => `<a href="/casos/${r.id}" data-link class="link-primary"><strong>${esc(r.numero || `#${r.id}`)}</strong></a>` },
              { label: 'Tipo', render: (r) => esc(tipoLabel(r.tipo)) },
              { label: 'Título', render: (r) => esc(r.titulo || '—') },
              { label: 'Cliente', render: (r) => esc(r.contacto_nombre || '—') },
              { label: 'Prioridad', render: (r) => prioridadBadge(r.prioridad) },
              { label: 'Compromiso', render: (r) => esc(fmtDate(r.fecha_compromiso)) },
              { label: 'Estado', render: (r) => estadoBadge(r.estado) },
            ],
          });
        },
      }],
    });
  };

  await draw();
}
