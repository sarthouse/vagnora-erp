import { ESTADOS_NOTIFICACION_SALIENTE } from '../../../lib/ssotConstants.js';
import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal, showConfirmModal } from '../../../lib/engine/index.js';

const SLACK_EVENTS = [
  'venta.confirmada',
  'crm.oportunidad_ganada',
  'orden.completada',
  'orden.etapa_taller_asignada',
  'orden.etapa_terminada',
  'orden.etapa_completada',
  'nomina.confirmada',
  'caja.cerrada',
  'presupuesto.decision',
  'afip.error_emision',
  'backup.error',
  'backup.ok',
  'sistema.alerta',
];

const EVENTO_LABELS = {
  'venta.confirmada': 'Venta confirmada',
  'crm.oportunidad_ganada': 'Oportunidad ganada',
  'orden.completada': 'Orden de producción completada',
  'orden.etapa_taller_asignada': 'Etapa asignada a taller',
  'orden.etapa_terminada': 'Etapa terminada (a recepcionar)',
  'orden.etapa_completada': 'Etapa completada',
  'nomina.confirmada': 'Nómina liquidada',
  'caja.cerrada': 'Cierre de caja',
  'presupuesto.decision': 'Decisión de presupuesto',
  'afip.error_emision': 'Error de emisión AFIP',
  'backup.error': 'Error de respaldo',
  'backup.ok': 'Respaldo generado',
  'sistema.alerta': 'Alerta operativa',
};

const COLA_LABELS = {
  mail: 'Correo',
  crm_outbox: 'Mensajes del CRM',
  telegram_polling: 'Respuestas de Telegram',
  meli_preguntas: 'Preguntas de Mercado Libre',
  notificaciones_salientes: 'Avisos de Slack',
  asientos_recurrentes: 'Asientos recurrentes',
  amortizacion_mensual: 'Amortización mensual de activos',
  envios_programados: 'Envíos programados (tableros/reportes)',
  restore_drills: 'Ensayos de recuperación (restore drills)',
  cobranza_recordatorios: 'Recordatorios de cobranza',
  turn_salud: 'Salud del TURN (llamadas)',
  sms_salientes: 'SMS salientes',
  webhooks_reintentos: 'Reintentos de avisos automáticos',
  woo_polling: 'Pedidos de WooCommerce',
  meli_polling: 'Pedidos de Mercado Libre',
};

function eventoLabel(evento) {
  return EVENTO_LABELS[evento] || evento;
}

const VARS_POR_EVENTO = {
  'venta.confirmada': '{{numero}} {{cliente}} {{total}}',
  'crm.oportunidad_ganada': '{{titulo}} {{cliente}} {{valor}} {{total}}',
  'orden.completada': '{{numero}} {{codigo}}',
  'orden.etapa_taller_asignada': '{{numero}} {{etapa}} {{taller}} {{link_portal}}',
  'orden.etapa_terminada': '{{numero}} {{etapa}}',
  'orden.etapa_completada': '{{numero}} {{etapa}}',
  'nomina.confirmada': '{{periodo}} {{total_neto}} (solo totales, nunca detalle por empleado)',
  'caja.cerrada': '{{diferencia}} {{esperado}} {{contado}} (la diferencia se destaca en el texto por defecto)',
  'presupuesto.decision': '{{numero}} {{cliente}} {{decision}} {{total}}',
  'afip.error_emision': '{{numero}} {{tipo_comprobante}} {{mensaje}}',
};

function truncar(texto, largo = 80) {
  const t = String(texto || '');
  return t.length > largo ? `${t.slice(0, largo)}…` : t;
}

export async function renderConfigSlackView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  let estadoColaFiltro = '';

  const draw = async () => {
    const qsNotif = new URLSearchParams();
    if (estadoColaFiltro) qsNotif.set('estado', estadoColaFiltro);
    const [webhooks, reglas, notificaciones, workerStatus] = await Promise.all([
      api('/api/slack/webhooks').catch(() => []),
      api('/api/slack/reglas').catch(() => []),
      api(`/api/notificaciones-salientes?${qsNotif.toString()}`).catch(() => []),
      api('/api/sistema/worker-status').catch(() => null),
    ]);
    const webhookPorId = new Map((webhooks || []).map((w) => [Number(w.id), w]));
    const pendientes = (notificaciones || []).filter((n) => n.estado === ESTADOS_NOTIFICACION_SALIENTE.PENDIENTE).length;
    const enError = (notificaciones || []).filter((n) => n.estado === 'Error').length;
    const colaSlack = workerStatus?.colas?.notificaciones_salientes || {};

    const abrirWebhookModal = async (existente = null) => {
      const vals = await showFormModal({
        title: existente ? `Editar canal · ${existente.nombre}` : 'Nuevo canal de Slack',
        submitLabel: 'Guardar',
        fields: [
          { name: 'nombre', label: 'Nombre', required: true, value: existente?.nombre || '', placeholder: 'Ej: Ventas' },
          {
            name: 'webhook_url', label: 'Dirección del canal de Slack', value: existente ? '********' : '',
          },
          {
            name: 'signing_secret', label: 'Signing secret de Slack (comandos /vagnora)', type: 'password', value: existente?.has_signing_secret ? '********' : '', placeholder: 'Se guarda cifrado; dejar vacío conserva el actual',
            placeholder: 'https://hooks.slack.com/services/…',
            help: existente ? 'Dejá el campo vacío o ******** para conservar el secreto actual. La dirección nunca se muestra.' : 'Se guarda cifrada y nunca se muestra.',
            helpVisible: true,
          },
          { name: 'canal_default', label: 'Canal por defecto', value: existente?.canal_default || '', placeholder: '#ventas' },
          { name: 'activa', label: 'Activa', type: 'checkbox', value: existente ? Number(existente.activa) === 1 : true },
          { name: 'es_default', label: 'Predeterminada', type: 'checkbox', value: existente ? Number(existente.es_default) === 1 : false },
        ],
      });
      if (!vals) return;
      try {
        const payload = {
          nombre: vals.nombre,
          webhook_url: vals.webhook_url || '',
          signing_secret: vals.signing_secret || '',
          canal_default: vals.canal_default || '',
          activa: vals.activa ? 1 : 0,
          es_default: vals.es_default ? 1 : 0,
        };
        if (existente) await api(`/api/slack/webhooks/${existente.id}`, { method: 'PUT', body: payload });
        else await api('/api/slack/webhooks', { method: 'POST', body: payload });
        toast('Canal guardado');
        await draw();
      } catch (err) {
        toast(err.message, true);
      }
    };

    const abrirReglaModal = async (existente = null) => {
      const eventoOptions = [...SLACK_EVENTS];
      if (existente?.evento && !eventoOptions.includes(existente.evento)) eventoOptions.unshift(existente.evento);
      const vals = await showFormModal({
        title: existente ? 'Editar regla de notificación' : 'Nueva regla de notificación',
        submitLabel: 'Guardar',
        fields: [
          {
            name: 'evento', label: 'Evento', type: 'select', required: true,
            value: existente?.evento || 'venta.confirmada',
            options: eventoOptions.map((e) => ({ value: e, label: eventoLabel(e) })),
          },
          {
            name: 'webhook_id', label: 'Canal destino', type: 'select', required: true,
            value: existente?.webhook_id ? String(existente.webhook_id) : '',
            options: (webhooks || []).map((w) => ({ value: String(w.id), label: w.nombre })),
          },
          { name: 'canal_destino', label: 'Canal destino (opcional)', value: existente?.canal_destino || '', placeholder: 'Vacío: usa el canal por defecto' },
          { name: 'umbral_monto', label: 'Umbral de monto mínimo (opcional)', type: 'number', min: 0, step: 0.01, value: existente?.umbral_monto ?? '' },
          {
            name: 'plantilla', label: 'Plantilla de mensaje (opcional)', type: 'textarea', rows: 3, full: true,
            value: existente?.plantilla || '',
            placeholder: 'Ej: Nueva venta {{numero}} para {{cliente}} por {{total}}',
            help: 'Vacío = texto por defecto del sistema. En nomina.confirmada solo hay variables de totales.',
            helpVisible: true,
          },
          { name: 'activa', label: 'Activa', type: 'checkbox', value: existente ? Number(existente.activa) === 1 : true },
        ],
        onMount: (el) => {
          const wrap = el.querySelector('[data-field-wrap="plantilla"]');
          const selectEvento = el.querySelector('[name="evento"]');
          if (!wrap || !selectEvento) return;
          const leyenda = document.createElement('small');
          leyenda.className = 've-field-help muted';
          leyenda.id = 'slack-plantilla-leyenda';
          const actualizar = () => {
            const ev = selectEvento.value || '';
            leyenda.textContent = `Variables para ${eventoLabel(ev)}: ${VARS_POR_EVENTO[ev] || '{{numero}} {{total}}'}. Las desconocidas quedan vacías.`;
          };
          wrap.appendChild(leyenda);
          actualizar();
          selectEvento.addEventListener('change', actualizar);
        },
      });
      if (!vals) return;
      try {
        const payload = {
          evento: vals.evento,
          webhook_id: Number(vals.webhook_id) || null,
          canal_destino: vals.canal_destino || '',
          umbral_monto: vals.umbral_monto === '' || vals.umbral_monto === undefined ? 0 : Number(vals.umbral_monto),
          plantilla: vals.plantilla || '',
          activa: vals.activa ? 1 : 0,
        };
        if (existente) await api(`/api/slack/reglas/${existente.id}`, { method: 'PUT', body: payload });
        else await api('/api/slack/reglas', { method: 'POST', body: payload });
        toast('Regla guardada');
        await draw();
      } catch (err) {
        toast(err.message, true);
      }
    };

    const probarWebhook = async (id) => {
      try {
        const res = await api(`/api/slack/webhooks/${id}/probar`, { method: 'POST', body: {} });
        if (res?.notificacion?.estado === 'Enviado') toast('Mensaje de prueba enviado a Slack');
        else toast(`La prueba no se envió: ${res?.notificacion?.ultimo_error || 'revisá la cola'}`, true);
        await draw();
      } catch (err) {
        toast(err.message, true);
      }
    };

    const eliminarWebhook = async (w) => {
      const ok = await showConfirmModal(`¿Eliminar el canal "${w.nombre}"? Las reglas asociadas también se eliminan.`, { title: 'Eliminar canal', confirmText: 'Eliminar' });
      if (!ok) return;
      try {
        await api(`/api/slack/webhooks/${w.id}`, { method: 'DELETE' });
        toast('Canal eliminado');
        await draw();
      } catch (err) {
        toast(err.message, true);
      }
    };

    const eliminarRegla = async (r) => {
      const ok = await showConfirmModal(`¿Eliminar la regla del evento "${r.evento}"?`, { title: 'Eliminar regla', confirmText: 'Eliminar' });
      if (!ok) return;
      try {
        await api(`/api/slack/reglas/${r.id}`, { method: 'DELETE' });
        toast('Regla eliminada');
        await draw();
      } catch (err) {
        toast(err.message, true);
      }
    };

    mountPageView(root, {
      title: 'Slack y notificaciones',
      subtitle: 'Avisos a Slack cuando pasa algo en el negocio: canales, reglas y estado de los envíos',
      actions: [
        { label: 'Nuevo canal', primary: true, onClick: () => abrirWebhookModal() },
        { label: 'Nueva regla', onClick: () => abrirReglaModal() },
      ],
      kpis: [
        { label: 'Última corrida del worker', value: workerStatus?.ultimaCorridaAt ? fmtDateTime(workerStatus.ultimaCorridaAt) : 'Sin datos' },
        { label: 'Slack · procesados (acum.)', value: String(colaSlack.acumuladoProcesados ?? 0) },
        { label: 'Cola Slack · pendientes', value: String(pendientes), tone: pendientes > 0 ? 'warn' : 'ok' },
        { label: 'Cola Slack · en error', value: String(enError), tone: enError > 0 ? 'danger' : 'ok' },
        { label: 'Atraso máximo de colas', value: workerStatus?.atrasoMaxSeg === null || workerStatus?.atrasoMaxSeg === undefined ? '—' : (workerStatus.atrasoMaxSeg >= 3600 ? `${Math.round(workerStatus.atrasoMaxSeg / 3600)} h` : `${Math.round(workerStatus.atrasoMaxSeg / 60)} min`), tone: (workerStatus?.atrasoMaxSeg ?? 0) > 600 ? 'warn' : 'ok' },
        { label: 'Consultas lentas (1 h)', value: String(workerStatus?.consultas_db?.lentas_ultima_hora ?? 0), tone: (workerStatus?.consultas_db?.lentas_ultima_hora ?? 0) > 10 ? 'warn' : 'ok' },
      ],
      tabs: [
        {
          id: 'webhooks',
          label: 'Canales',
          badge: (webhooks || []).length,
          html: '<div class="card"><div id="slack-webhooks-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#slack-webhooks-table'), {
              rows: webhooks || [],
              emptyText: 'Todavía no hay canales de Slack configurados. Creá el primero con «Nuevo canal».',
              columns: [
                { label: 'Nombre', render: (r) => esc(r.nombre) },
                { label: 'Canal por defecto', render: (r) => esc(r.canal_default || '—') },
                {
                  label: 'Estado',
                  render: (r) => Number(r.activa) === 1
                    ? '<span class="badge badge-ok">Activa</span>'
                    : '<span class="badge badge-muted">Inactiva</span>',
                },
                {
                  label: 'Predeterminada',
                  render: (r) => Number(r.es_default) === 1 ? '<span class="badge badge-muted">Sí</span>' : '—',
                },
                {
                  label: 'Secreto',
                  render: (r) => r.has_webhook_url
                    ? '<span class="badge badge-ok">Configurado</span>'
                    : '<span class="badge badge-warn">Sin URL</span>',
                },
                {
                  label: 'Acciones', align: 'right',
                  render: (r) => [
                    renderActionBtn('send', { label: 'Probar', attrs: `data-slack-probar="${r.id}"` }),
                    renderActionBtn('edit', { label: 'Editar', attrs: `data-slack-editar-webhook="${r.id}"` }),
                    renderActionBtn('delete', { label: 'Eliminar', attrs: `data-slack-borrar-webhook="${r.id}"` }),
                  ].join(' '),
                },
              ],
            });
            panel.querySelectorAll('[data-slack-probar]').forEach((b) => b.addEventListener('click', () => probarWebhook(Number(b.dataset.slackProbar))));
            panel.querySelectorAll('[data-slack-editar-webhook]').forEach((b) => b.addEventListener('click', () => {
              const w = (webhooks || []).find((x) => Number(x.id) === Number(b.dataset.slackEditarWebhook));
              if (w) abrirWebhookModal(w);
            }));
            panel.querySelectorAll('[data-slack-borrar-webhook]').forEach((b) => b.addEventListener('click', () => {
              const w = (webhooks || []).find((x) => Number(x.id) === Number(b.dataset.slackBorrarWebhook));
              if (w) eliminarWebhook(w);
            }));
          },
        },
        {
          id: 'reglas',
          label: 'Reglas',
          badge: (reglas || []).length,
          html: '<div class="card"><div id="slack-reglas-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#slack-reglas-table'), {
              rows: reglas || [],
              emptyText: 'Sin reglas todavía. Creá la primera con «Nueva regla».',
              columns: [
                { label: 'Evento', render: (r) => esc(eventoLabel(r.evento)) },
                { label: 'Canal destino', render: (r) => esc(webhookPorId.get(Number(r.webhook_id))?.nombre || '—') },
                { label: 'Canal destino', render: (r) => esc(r.canal_destino || '(por defecto)') },
                {
                  label: 'Umbral de monto', align: 'right',
                  render: (r) => Number(r.umbral_monto) > 0 ? fmtMoney(r.umbral_monto) : '—',
                },
                {
                  label: 'Plantilla',
                  render: (r) => String(r.plantilla || '').trim()
                    ? '<span class="badge badge-muted">Personalizada</span>'
                    : '<span class="badge badge-muted">Por defecto</span>',
                },
                {
                  label: 'Estado',
                  render: (r) => Number(r.activa) === 1
                    ? '<span class="badge badge-ok">Activa</span>'
                    : '<span class="badge badge-muted">Inactiva</span>',
                },
                {
                  label: 'Acciones', align: 'right',
                  render: (r) => [
                    renderActionBtn('edit', { label: 'Editar', attrs: `data-slack-editar-regla="${r.id}"` }),
                    renderActionBtn('delete', { label: 'Eliminar', attrs: `data-slack-borrar-regla="${r.id}"` }),
                  ].join(' '),
                },
              ],
            });
            panel.querySelectorAll('[data-slack-editar-regla]').forEach((b) => b.addEventListener('click', () => {
              const r = (reglas || []).find((x) => Number(x.id) === Number(b.dataset.slackEditarRegla));
              if (r) abrirReglaModal(r);
            }));
            panel.querySelectorAll('[data-slack-borrar-regla]').forEach((b) => b.addEventListener('click', () => {
              const r = (reglas || []).find((x) => Number(x.id) === Number(b.dataset.slackBorrarRegla));
              if (r) eliminarRegla(r);
            }));
          },
        },
        {
          id: 'cola',
          label: 'Cola y salud',
          badge: pendientes + enError,
          html: `
            <div class="card mb-md">
              <div class="card-header"><h2>Estado de los envíos automáticos</h2></div>
              <div id="slack-worker-table"></div>
              <div id="slack-rutas-top"></div>
            </div>
            <div class="card">
              <div class="card-header">
                <h2>Notificaciones salientes</h2>
                <select id="slack-cola-estado" class="input input-sm" aria-label="Filtrar por estado">
                  <option value="" ${estadoColaFiltro === '' ? 'selected' : ''}>Todos los estados</option>
                  ${['Pendiente', 'Enviado', 'Error'].map((e) => `<option value="${e}" ${estadoColaFiltro === e ? 'selected' : ''}>${e}</option>`).join('')}
                </select>
              </div>
              <div id="slack-notif-table"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#slack-cola-estado')?.addEventListener('change', (ev) => {
              estadoColaFiltro = ev.target.value || '';
              draw();
            });

            const filasColas = Object.entries(workerStatus?.colas || {}).map(([id, c]) => ({ id, ...c }));
            const topRutas = (workerStatus?.consultas_db?.por_ruta || []).slice(0, 5);
            const elRutas = panel.querySelector('#slack-rutas-top');
            if (elRutas) {
              elRutas.innerHTML = topRutas.length
                ? `<p class="muted mt-md">Consultas por ruta (top): ${topRutas.map((r) => esc(`${r.ruta}: ${r.total}`)).join(' · ')}</p>`
                : '';
            }
            renderDataTable(panel.querySelector('#slack-worker-table'), {
              rows: filasColas,
              emptyText: 'El worker todavía no corrió en esta sesión.',
              columns: [
                { label: 'Cola', render: (r) => esc(COLA_LABELS[r.id] || r.id) },
                { label: 'Última corrida', render: (r) => esc(r.ultimaCorridaAt ? fmtDateTime(r.ultimaCorridaAt) : '—') },
                { label: 'Atraso', align: 'right', render: (r) => r.atrasoSeg === null || r.atrasoSeg === undefined ? '<span class="muted">—</span>' : (r.atrasoSeg > 600 ? `<span class="badge badge-warn">${r.atrasoSeg >= 3600 ? `${Math.round(r.atrasoSeg / 3600)} h` : `${Math.round(r.atrasoSeg / 60)} min`}</span>` : esc(r.atrasoSeg >= 3600 ? `${Math.round(r.atrasoSeg / 3600)} h` : `${Math.round(r.atrasoSeg / 60)} min`)) },
                { label: 'Procesados (acum.)', align: 'right', render: (r) => String(r.acumuladoProcesados ?? 0) },
                { label: 'Fallidos (última corrida)', align: 'right', render: (r) => String(r.fallidos ?? 0) },
                {
                  label: 'Último error',
                  render: (r) => r.ultimoError
                    ? `<span title="${esc(r.ultimoError)}">${esc(truncar(r.ultimoError, 60))}</span>`
                    : '<span class="muted">—</span>',
                },
              ],
            });

            renderDataTable(panel.querySelector('#slack-notif-table'), {
              rows: notificaciones || [],
              emptyText: 'Sin notificaciones salientes con ese criterio.',
              columns: [
                { label: 'Fecha', render: (r) => esc(fmtDateTime(r.created_at)) },
                { label: 'Evento', render: (r) => `<code>${esc(r.evento)}</code>` },
                { label: 'Canal destino', render: (r) => esc(r.canal_destino || '—') },
                {
                  label: 'Mensaje',
                  render: (r) => `<span title="${esc(r.texto)}">${esc(truncar(r.texto, 90))}</span>`,
                },
                {
                  label: 'Intentos', align: 'right',
                  render: (r) => `${r.intentos ?? 0}/${r.max_intentos ?? 5}`,
                },
                {
                  label: 'Estado',
                  render: (r) => r.estado === 'Enviado'
                    ? '<span class="badge badge-ok">Enviado</span>'
                    : (r.estado === 'Error' ? '<span class="badge badge-danger">Error</span>' : '<span class="badge badge-warn">Pendiente</span>'),
                },
                {
                  label: 'Último error',
                  render: (r) => r.ultimo_error
                    ? `<span title="${esc(r.ultimo_error)}">${esc(truncar(r.ultimo_error, 60))}</span>`
                    : '<span class="muted">—</span>',
                },
              ],
            });
          },
        },
      ],
    });
  };

  await draw();
}
