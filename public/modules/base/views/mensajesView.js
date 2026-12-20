import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTimeAr, estadoBadge, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal } from '../../../lib/engine/index.js';

export async function renderMensajesView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const { valores: [recibidos, enviados, conteo, usuarios], fallos } = await cargarConFallback([
    () => api('/api/mensajes?bandeja=recibidos'),
    () => api('/api/mensajes?bandeja=enviados'),
    () => api('/api/mensajes/no-leidos/count'),
    () => api('/api/usuarios').catch(() => []),
  ], [[], [], { no_leidos: 0 }, []]);
  if (fallos > 0) toast('No se pudo cargar toda la mensajería interna.', true);

  const nuevoMensaje = async () => {
    const vals = await showFormModal({
      title: 'Nuevo mensaje interno',
      submitLabel: 'Enviar',
      fields: [
        { name: 'destinatario_usuario_id', label: 'Destinatario *', type: 'select', required: true, value: '', options: [{ value: '', label: 'Elegí un usuario…' }, ...(usuarios || []).map((u) => ({ value: String(u.id), label: u.nombre || u.username }))] },
        { name: 'asunto', label: 'Asunto' },
        { name: 'cuerpo', label: 'Mensaje *', type: 'textarea', required: true, full: true },
      ],
    });
    if (!vals) return;
    try {
      await api('/api/mensajes', { method: 'POST', body: { destinatario_usuario_id: Number(vals.destinatario_usuario_id), asunto: vals.asunto || '', cuerpo: vals.cuerpo } });
      toast('Mensaje enviado');
      await renderMensajesView();
    } catch (err) { toast(err.message, true); }
  };

  const verMensaje = async (id) => {
    try {
      const msg = await api(`/api/mensajes/${id}/leer`, { method: 'POST', body: {} });
      await showFormModal({
        title: msg.asunto || 'Mensaje interno',
        submitLabel: 'Cerrar',
        fields: [
          { name: 'desde', label: 'De', value: msg.remitente_nombre || '', readonly: true },
          { name: 'cuerpo', label: 'Mensaje', type: 'textarea', readonly: true, value: msg.cuerpo || '', full: true },
        ],
      });
      await renderMensajesView();
    } catch (err) { toast(err.message, true); }
  };

  mountPageView(root, {
    title: `Mensajes internos${conteo?.no_leidos ? ` (${conteo.no_leidos} sin leer)` : ''}`,
    subtitle: 'Conversaciones entre usuarios de la empresa, ancladas a su cuenta.',
    actions: [{ label: '+ Nuevo mensaje', primary: true, onClick: nuevoMensaje }],
    tabs: [
      {
        id: 'recibidos',
        label: 'Recibidos',
        badge: conteo?.no_leidos || 0,
        html: '<div class="card"><div id="msg-recibidos-table"></div></div>',
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#msg-recibidos-table'), {
            rows: recibidos || [],
            emptyText: 'Sin mensajes recibidos.',
            columns: [
              { label: 'De', render: (m) => esc(m.remitente_nombre || '—') },
              { label: 'Asunto', render: (m) => `<strong>${esc(m.asunto || '(sin asunto)')}</strong>` },
              { label: 'Fecha', render: (m) => (m.creado_en ? fmtDateTimeAr(m.creado_en) : '-') },
              { label: 'Estado', render: (m) => m.leido_en ? estadoBadge('Leído') : estadoBadge('Sin leer') },
              { label: '', align: 'right', render: (m) => `<button type="button" class="btn btn-sm" data-msg-ver="${m.id}">Leer</button>` },
            ],
          });
          panel.querySelectorAll('[data-msg-ver]').forEach((btn) => btn.addEventListener('click', () => verMensaje(Number(btn.dataset.msgVer))));
        },
      },
      {
        id: 'enviados',
        label: 'Enviados',
        badge: (enviados || []).length,
        html: '<div class="card"><div id="msg-enviados-table"></div></div>',
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#msg-enviados-table'), {
            rows: enviados || [],
            emptyText: 'Todavía no enviaste mensajes.',
            columns: [
              { label: 'Para', render: (m) => esc(m.destinatario_nombre || '—') },
              { label: 'Asunto', render: (m) => esc(m.asunto || '(sin asunto)') },
              { label: 'Fecha', render: (m) => (m.creado_en ? fmtDateTimeAr(m.creado_en) : '-') },
              { label: 'Leído', render: (m) => (m.leido_en ? fmtDateTimeAr(m.leido_en) : '-') },
            ],
          });
        },
      },
    ],
  });
}
