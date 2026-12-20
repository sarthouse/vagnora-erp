import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderFilterBar, renderDataTable, createModal } from '../../../lib/engine/index.js';

const CANALES_OPCIONES = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'email_fluentcrm', label: 'Email (FluentCRM)' },
  { value: 'nota_interna', label: 'Nota interna' },
  { value: 'mercadolibre', label: 'Mercado Libre' },
];

function formatearEspera(minutos) {
  const m = Math.max(0, Math.round(Number(minutos) || 0));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

export async function renderCrmBandejaView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  let filtros = { sin_responder: '1', canal: '', estado: 'abierta' };
  let textoBusqueda = '';

  const abrirHilo = async (convId) => {
    let datosHilo = null;
    const modal = createModal({
      title: `Conversación #${convId}`,
      size: 'lg',
      bodyHtml: `
        <div id="crm-hilo-list" class="crm-hilo"><p class="muted">Cargando conversación…</p></div>
        <form id="crm-hilo-form" class="form-grid">
          <label class="full"><span>Responder</span><textarea name="cuerpo" rows="3" required placeholder="Escribí la respuesta para el cliente…"></textarea></label>
          <div class="full actions"><button type="submit" class="btn btn-primary">Enviar respuesta</button></div>
        </form>
      `,
      footerHtml: '<button type="button" class="btn" data-close-modal>Cerrar</button>',
      onMount: async (modalEl) => {
        const listEl = modalEl.querySelector('#crm-hilo-list');
        const dibujarHilo = () => {
          const msgs = datosHilo?.mensajes || [];
          listEl.innerHTML = msgs.length ? msgs.map((m) => `
            <div class="crm-msg crm-msg--${esc(m.direccion || 'saliente')}">
              <div>${esc(m.cuerpo || '')}</div>
              <span class="crm-msg-meta">${esc(m.direccion === 'entrante' ? 'Cliente' : 'Nosotros')} · ${esc(fmtDateTime(m.sent_at || m.created_at))}${m.estado_envio ? ` · ${esc(m.estado_envio)}` : ''}</span>
            </div>`).join('') : '<p class="muted">Sin mensajes todavía.</p>';
          listEl.scrollTop = listEl.scrollHeight;
        };
        try {
          datosHilo = await api(`/api/crm/conversaciones/${convId}/mensajes`);
          dibujarHilo();
        } catch (err) {
          listEl.innerHTML = `<div class="alert alert-warn">${esc(err.message || 'No se pudo cargar la conversación.')}</div>`;
          return;
        }

        modalEl.querySelector('#crm-hilo-form')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const cuerpo = String(new FormData(ev.currentTarget).get('cuerpo') || '').trim();
          if (!cuerpo) return;
          try {
            const res = await api(`/api/crm/conversaciones/${convId}/responder`, { method: 'POST', body: { cuerpo } });
            if (res?.outbox?.estado === 'Accepted') toast('Respuesta enviada');
            else if (res?.outbox) toast(`Respuesta encolada (${res.outbox.estado}): ${res.outbox.error_msg || 'pendiente de envío'}`, true);
            else toast('Respuesta registrada');
            ev.currentTarget.reset();
            datosHilo = await api(`/api/crm/conversaciones/${convId}/mensajes`).catch(() => datosHilo);
            dibujarHilo();
            await cargar();
          } catch (err) {
            toast(err.message || 'No se pudo enviar la respuesta', true);
          }
        });
      },
    });
    return modal;
  };

  const cargar = async () => {
    const qs = new URLSearchParams();
    if (filtros.sin_responder) qs.set('sin_responder', '1');
    if (filtros.canal) qs.set('canal', filtros.canal);
    if (filtros.estado) qs.set('estado', filtros.estado);
    if (textoBusqueda.trim()) qs.set('q', textoBusqueda.trim());
    const frtQs = new URLSearchParams();
    if (filtros.canal) frtQs.set('canal', filtros.canal);
    const [filas, frt] = await Promise.all([
      api(`/api/crm/conversaciones?${qs.toString()}`).catch(() => []),
      api(`/api/crm/analytics/frt?${frtQs.toString()}`).catch(() => null),
    ]);

    mountPageView(root, {
      title: 'Bandeja de consultas',
      subtitle: 'Conversaciones con clientes ordenadas por tiempo de espera. Respondé sin salir de la bandeja.',
      kpis: [
        { label: 'Sin responder', value: String(frt?.sin_responder ?? 0), tone: (frt?.sin_responder || 0) > 0 ? 'warn' : 'ok' },
        { label: 'Abiertas', value: String(frt?.abiertas ?? 0) },
        { label: 'FRT promedio', value: `${frt?.frt_promedio_min ?? 0} min` },
        { label: '% dentro de SLA', value: `${frt?.dentro_sla_pct ?? 100}%`, tone: (frt?.dentro_sla_pct ?? 100) >= 80 ? 'ok' : 'warn' },
      ],
      bodyHtml: `
        <div id="crm-bandeja-filtros"></div>
        <div class="card mt-md"><div id="crm-bandeja-table"></div></div>
      `,
      onAfterMount: () => {
        renderFilterBar(root.querySelector('#crm-bandeja-filtros'), {
          searchValue: textoBusqueda,
          searchPlaceholder: 'Buscar por contacto, texto o identificador…',
          filters: [
            {
              name: 'sin_responder', value: filtros.sin_responder,
              options: [
                { value: '1', label: 'Solo sin responder' },
                { value: '', label: 'Todas' },
              ],
            },
            {
              name: 'canal', value: filtros.canal,
              options: [{ value: '', label: 'Todos los canales' }, ...CANALES_OPCIONES],
            },
            {
              name: 'estado', value: filtros.estado,
              options: [
                { value: 'abierta', label: 'Abiertas' },
                { value: '', label: 'Todos los estados' },
                { value: 'cerrada', label: 'Cerradas' },
              ],
            },
          ],
          onChange: (st) => {
            filtros = { sin_responder: st.sin_responder || '', canal: st.canal || '', estado: st.estado || '' };
            textoBusqueda = st.search || '';
            cargar();
          },
        });

        renderDataTable(root.querySelector('#crm-bandeja-table'), {
          rows: filas,
          selectable: false,
          paginate: false,
          emptyText: 'No hay conversaciones con ese criterio.',
          columns: [
            {
              label: 'Contacto',
              render: (r) => r.oportunidad_id
                ? `<a href="/crm/oportunidades/${r.oportunidad_id}" data-link class="link-primary">${esc(r.contacto_nombre || 'Sin nombre')}</a>${r.oportunidad_titulo ? `<div class="muted">${esc(r.oportunidad_titulo)}</div>` : ''}`
                : esc(r.contacto_nombre || 'Sin nombre'),
            },
            { label: 'Canal', render: (r) => `<span class="badge badge-muted">${esc(r.canal || '-')}</span>` },
            {
              label: 'Último mensaje',
              render: (r) => `<div class="crm-conv-preview">${esc(r.ultimo_cuerpo || '-')}</div><div class="muted">${esc(fmtDateTime(r.ultimo_mensaje_at))}</div>`,
            },
            {
              label: 'Espera',
              align: 'right',
              render: (r) => r.sin_responder
                ? `<span class="${Number(r.espera_minutos) > 60 ? 'crm-espera-vencida' : ''}">${esc(formatearEspera(r.espera_minutos))}</span>`
                : '<span class="muted">—</span>',
            },
            {
              label: 'Estado',
              render: (r) => r.estado === 'cerrada'
                ? '<span class="badge badge-muted">Cerrada</span>'
                : (r.sin_responder ? '<span class="badge badge-warn">Sin responder</span>' : '<span class="badge badge-ok">Al día</span>'),
            },
            {
              label: 'Acciones',
              align: 'right',
              render: (r) => renderActionBtn('send', { label: 'Responder', attrs: `data-crm-responder="${r.id}"` }),
            },
          ],
        });

        root.querySelectorAll('[data-crm-responder]').forEach(btn => {
          btn.addEventListener('click', () => abrirHilo(Number(btn.dataset.crmResponder)));
        });
      },
    });
  };

  await cargar();
}
