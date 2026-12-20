import { api, toast } from '../../../lib/api.js';
import { ETAPAS_OPORTUNIDAD, MOTIVOS_PERDIDA_CRM, ESTADOS_OUTBOX_CRM } from '../../../lib/ssotConstants.js';
import { cargarConFallback, esc, fmtMoney, fmtDate, columnaModificacion, renderActionBtn } from '../../../lib/format.js';
import { parseMontoAr } from '../../../lib/ssotConstants.js';
import { crmProductoInteresHtml, bindCrmProductoInteresPicker } from '../components/productoInteresPicker.js';
import { openQuickCreateContactoModal } from '../../../lib/quickCreateModals.js';
import { mountPageView, renderDataTable, createModal, showFormModal, showConfirmModal } from '../../../lib/engine/index.js';

const CANAL_LABELS_CRM = {
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  email: 'Email',
  email_fluentcrm: 'Email (FluentCRM)',
  email_mailchimp: 'Email (Mailchimp)',
  mercadolibre: 'Mercado Libre',
  nota_interna: 'Nota interna',
};

function canalLabel(canal) {
  return CANAL_LABELS_CRM[canal] || canal;
}

function etapaBadge(etapa) {
  if (etapa === ETAPAS_OPORTUNIDAD.GANADO) return '<span class="badge badge-ok">Ganado</span>';
  if (etapa === ETAPAS_OPORTUNIDAD.PERDIDO) return '<span class="badge badge-danger">Perdido</span>';
  if (etapa === ETAPAS_OPORTUNIDAD.PRESUPUESTO || etapa === ETAPAS_OPORTUNIDAD.SEGUIMIENTO) {
    return `<span class="badge badge-accent">${esc(etapa)}</span>`;
  }
  return `<span class="badge badge-parcial">${esc(etapa)}</span>`;
}

export async function renderCrmPipelineView() {
  const root = document.getElementById('app-view');
  let filtroEtapa = '';
  let activeSubTab = 'pipeline';
  let vistaKanban = false;
  try { vistaKanban = localStorage.getItem('crmPipelineVista') === 'kanban'; } catch { vistaKanban = false; }

  const draw = async () => {
    const { valores: [oportunidades, waitlist, outbox, canales, contactos, productos, etapasRes], fallos: fallosCarga } = await cargarConFallback([
      () => api(`/api/crm/oportunidades${filtroEtapa ? `?etapa=${encodeURIComponent(filtroEtapa)}` : ''}`),
      () => api('/api/crm/lista-espera'),
      () => api('/api/crm/outbox?limit=80'),
      () => api('/api/crm/canales'),
      () => api('/api/contactos?es_cliente=1'),
      () => api('/api/productos?se_vende=1'),
      () => api('/api/crm/etapas'),
    ], [[], [], [], [], [], [], []]);

    const etapas = (Array.isArray(etapasRes) && etapasRes.length ? etapasRes : Object.values(ETAPAS_OPORTUNIDAD).map((e, idx) => ({
      clave: e, nombre: e, orden: (idx + 1) * 10,
      tipo: e === ETAPAS_OPORTUNIDAD.GANADO ? 'ganada' : (e === ETAPAS_OPORTUNIDAD.PERDIDO ? 'perdida' : 'abierta'),
      probabilidad_default: [20, 40, 65, 80, 100, 0][idx] ?? 20, color_token: '', activa: 1,
    }))).slice().sort((a, b) => Number(a.orden || 0) - Number(b.orden || 0));
    const etapaPorClave = new Map(etapas.map((e) => [e.clave, e]));
    const tipoDeEtapa = (clave) => etapaPorClave.get(clave)?.tipo || (clave === ETAPAS_OPORTUNIDAD.GANADO ? 'ganada' : (clave === ETAPAS_OPORTUNIDAD.PERDIDO ? 'perdida' : 'abierta'));

    const abiertas = (oportunidades || []).filter((o) => tipoDeEtapa(o.etapa) === 'abierta');
    const valorPipeline = abiertas.reduce((s, o) => s + Number(o.valor_estimado || 0), 0);
    const ganadas = (oportunidades || []).filter((o) => tipoDeEtapa(o.etapa) === 'ganada').length;
    const pendientesStock = (waitlist || []).filter((w) => Number(w.notificado) === 0).length;

    const ctoOpts = (contactos || []).map((c) => ({ value: String(c.id), label: c.nombre }));
    const prodOpts = [{ value: '', label: '-- Ninguno --' }, ...(productos || []).map((p) => ({ value: String(p.id), label: `${p.nombre}${p.sku ? ` (${p.sku})` : ''}` }))];

    mountPageView(root, {
      title: 'Pipeline CRM y Oportunidades',
      subtitle: 'Embudo comercial, motivos de pérdida y lista de espera automática por reposición de stock.',
      bodyHtml: fallosCarga > 0 ? '<div class="card mb-md"><p class="muted">No se pudo cargar parte de la información del pipeline. Reintentá en unos segundos.</p></div>' : '',
      kpis: [
        { label: 'Oportunidades Abiertas', value: String(abiertas.length) },
        { label: 'Valor en Pipeline', value: fmtMoney(valorPipeline), tone: 'accent' },
        { label: 'Ganadas', value: String(ganadas), tone: 'ok' },
        { label: 'Esperando Stock', value: String(pendientesStock) },
      ],
      actions: [
        {
          label: '+ Nuevo Cliente',
          onClick: async () => {
            const cli = await openQuickCreateContactoModal({ soloClientes: true });
            if (cli?.id) await draw();
          },
        },
        {
          label: '+ Nueva Oportunidad',
          primary: true,
          onClick: async () => {
            if (!ctoOpts.length) {
              const cli = await openQuickCreateContactoModal({ soloClientes: true });
              if (!cli?.id) return;
              ctoOpts.unshift({ value: String(cli.id), label: cli.nombre });
            }
            createModal({
              title: 'Nueva Oportunidad CRM',
              size: 'lg',
              bodyHtml: `
                <form id="form-new-op" class="form-grid">
                  <label>
                    <span>Contacto *</span>
                    <select name="contacto_id" required>
                      ${ctoOpts.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}
                    </select>
                  </label>
                  <label>
                    <span>Título *</span>
                    <input type="text" name="titulo" required placeholder="Ej. Pedido mayorista temporada" />
                  </label>
                  <label>
                    <span>Etapa Inicial</span>
                    <select name="etapa">
                      ${etapas.map(e => `<option value="${esc(e.clave)}" ${e.clave === (etapas.find(x => x.tipo === 'abierta')?.clave || ETAPAS_OPORTUNIDAD.LEAD) ? 'selected' : ''}>${esc(e.nombre || e.clave)}</option>`).join('')}
                    </select>
                  </label>
                  <label>
                    <span>Valor estimado</span>
                    <input type="text" inputmode="decimal" data-money-input name="valor_estimado" value="${fmtMoney(0)}" />
                  </label>
                  <label>
                    <span>Canal de Origen</span>
                    <input type="text" name="origen_canal" value="directo" placeholder="directo / whatsapp / instagram / woo" />
                  </label>
                  <label>
                    <span>Cierre Estimado</span>
                    <input type="date" name="fecha_cierre_estimada" />
                  </label>
                  <label>Próxima acción
                    <input type="text" name="proxima_accion" placeholder="Ej: Llamar para cerrar" />
                  </label>
                  <label>Fecha próxima acción
                    <input type="date" name="fecha_proxima_accion" />
                  </label>
                  <div class="full">
                    <span class="muted">Productos de interés</span>
                    ${crmProductoInteresHtml(productos || [], new Set())}
                  </div>
                  <label class="full">
                    <span>Notas</span>
                    <textarea name="notas" rows="2"></textarea>
                  </label>
                </form>
              `,
              footerHtml: `
                <button type="submit" form="form-new-op" class="btn btn-primary">Crear Oportunidad</button>
                <button type="button" class="btn-secondary" data-close-modal>Cancelar</button>
              `,
              onMount: (modal, close) => {
                const seleccionadosNueva = new Set();
                bindCrmProductoInteresPicker(modal, { productos: productos || [], seleccionados: seleccionadosNueva });
                modal.querySelectorAll('[data-money-input]').forEach(inp => attachMoneyLiveFormat(inp));
                modal.querySelector('#form-new-op')?.addEventListener('submit', async (ev) => {
                  ev.preventDefault();
                  const fd = new FormData(ev.currentTarget);
                  const prodIds = Array.from(seleccionadosNueva).map(Number).filter(Boolean);
                  try {
                    await api('/api/crm/oportunidades', {
                      method: 'POST',
                      body: JSON.stringify({
                        contacto_id: Number(fd.get('contacto_id')),
                        titulo: String(fd.get('titulo') || '').trim(),
                        etapa: String(fd.get('etapa') || ETAPAS_OPORTUNIDAD.LEAD),
                        valor_estimado: parseMontoAr(fd.get('valor_estimado') || 0),
                        origen_canal: String(fd.get('origen_canal') || 'directo').trim(),
                        fecha_cierre_estimada: String(fd.get('fecha_cierre_estimada') || '').trim(),
                        proxima_accion: String(fd.get('proxima_accion') || '').trim(),
                        fecha_proxima_accion: String(fd.get('fecha_proxima_accion') || '').trim(),
                        notas: String(fd.get('notas') || '').trim(),
                        productos_interes_ids: prodIds,
                        producto_esperado_id: prodIds[0] || null,
                      }),
                    });
                    toast('Oportunidad creada');
                    close();
                    await draw();
                  } catch (err) {
                    toast(err.message, true);
                  }
                });
              },
            });
          },
        },
      ],
      bodyHtml: `
        <div class="card">
          <div class="card-header">
            <div class="flex gap-sm flex-wrap">
              <button type="button" class="btn btn-sm ${activeSubTab === 'pipeline' ? 'btn-primary' : ''}" data-crm-tab="pipeline">Oportunidades (${oportunidades.length})</button>
              <button type="button" class="btn btn-sm ${activeSubTab === 'waitlist' ? 'btn-primary' : ''}" data-crm-tab="waitlist">Lista de Espera Stock (${waitlist.length})</button>
              <button type="button" class="btn btn-sm ${activeSubTab === 'outbox' ? 'btn-primary' : ''}" data-crm-tab="outbox">Mensajes enviados (${outbox.length})</button>
              <button type="button" class="btn btn-sm ${activeSubTab === 'canales' ? 'btn-primary' : ''}" data-crm-tab="canales">Canales</button>
            </div>
            ${activeSubTab === 'pipeline' ? `
              <div class="flex gap-sm">
                <button type="button" class="btn btn-sm ${!vistaKanban ? 'btn-primary' : ''}" data-crm-vista="lista">Lista</button>
                <button type="button" class="btn btn-sm ${vistaKanban ? 'btn-primary' : ''}" data-crm-vista="kanban">Kanban</button>
              </div>
              <select id="crm-filter-etapa" class="input input-sm">
                <option value="">Todas las etapas</option>
                ${etapas.map((e) => `<option value="${esc(e.clave)}" ${filtroEtapa === e.clave ? 'selected' : ''}>${esc(e.nombre || e.clave)}</option>`).join('')}
              </select>
              ${(!window.__hasPerm || window.__hasPerm('ventas.editar')) ? '<button type="button" class="btn btn-sm" id="btn-crm-etapas">Configurar etapas</button>' : ''}
            ` : activeSubTab === 'outbox' ? `
              <button type="button" class="btn btn-sm btn-primary" id="btn-crm-dispatch-outbox">Despachar Cola</button>
            ` : ''}
          </div>
          <div id="crm-main-table"></div>
        </div>
      `,
      onAfterMount: () => {
        root.querySelectorAll('[data-crm-tab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeSubTab = btn.dataset.crmTab;
            draw();
          });
        });
        root.querySelector('#crm-filter-etapa')?.addEventListener('change', (ev) => {
          filtroEtapa = ev.target.value || '';
          draw();
        });
        root.querySelectorAll('[data-crm-vista]').forEach((btn) => {
          btn.addEventListener('click', () => {
            vistaKanban = btn.dataset.crmVista === 'kanban';
            try { localStorage.setItem('crmPipelineVista', vistaKanban ? 'kanban' : 'lista'); } catch { /* sin persistencia */ }
            draw();
          });
        });
        root.querySelector('#btn-crm-etapas')?.addEventListener('click', async () => {
          const todas = await api('/api/crm/etapas?incluir_inactivas=1').catch(() => etapas);
          createModal({
            title: 'Configurar etapas del pipeline',
            size: 'lg',
            bodyHtml: `
              <p class="muted text-sm">Renombrá, reordená, ajustá la probabilidad por defecto o desactivá etapas. Las oportunidades existentes conservan su etapa; una etapa desactivada no se puede usar en movimientos nuevos.</p>
              <div class="stack">
                ${(todas || []).map((e) => `
                  <div class="crm-kanban-etapas-row" data-etapa-row="${e.id}">
                    <label><span>Nombre</span><input type="text" data-etapa-campo="nombre" value="${esc(e.nombre || '')}" /></label>
                    <label><span>Orden</span><input type="number" data-etapa-campo="orden" value="${esc(e.orden ?? '')}" /></label>
                    <label><span>Prob. %</span><input type="number" min="0" max="100" data-etapa-campo="probabilidad_default" value="${esc(e.probabilidad_default ?? '')}" /></label>
                    <label><span>Color (token)</span><input type="text" data-etapa-campo="color_token" value="${esc(e.color_token || '')}" placeholder="chart-1" /></label>
                    <label><input type="checkbox" data-etapa-campo="activa" ${Number(e.activa) === 1 ? 'checked' : ''} /> Activa <span class="badge badge-muted">${esc(e.tipo === 'ganada' ? 'Ganada' : (e.tipo === 'perdida' ? 'Perdida' : 'Abierta'))}</span></label>
                  </div>`).join('')}
              </div>
              <div class="actions mt-md">
                ${renderActionBtn({ icon: 'plus', title: 'Nueva etapa', className: 'btn-sm', attrs: { id: 'crm-etapas-nueva' } })}
              </div>
            `,
            footerHtml: `
              <button type="button" class="btn" data-close-modal>Cancelar</button>
              <button type="button" class="btn btn-primary" id="crm-etapas-guardar">Guardar etapas</button>
            `,
            onMount: (modalEl) => {
              modalEl.querySelector('#crm-etapas-nueva')?.addEventListener('click', async () => {
                const vals = await showFormModal({
                  title: 'Nueva etapa',
                  submitLabel: 'Crear etapa',
                  fields: [
                    { name: 'nombre', label: 'Nombre *', required: true },
                    { name: 'tipo', label: 'Tipo', type: 'select', value: 'abierta', options: [{ value: 'abierta', label: 'Abierta' }, { value: 'ganada', label: 'Ganada' }, { value: 'perdida', label: 'Perdida' }] },
                    { name: 'probabilidad_default', label: 'Probabilidad por defecto (%)', type: 'number', min: 0, max: 100, value: 20 },
                    { name: 'orden', label: 'Orden', type: 'number', value: 70 },
                    { name: 'color_token', label: 'Color (token semántico, opcional)', placeholder: 'chart-2' },
                  ],
                });
                if (!vals) return;
                try {
                  await api('/api/crm/etapas', { method: 'POST', body: vals });
                  toast('Etapa creada');
                  modalEl.querySelector('[data-close-modal]')?.click();
                  await draw();
                } catch (err) { toast(err.message, true); }
              });
              modalEl.querySelector('#crm-etapas-guardar')?.addEventListener('click', async () => {
                try {
                  for (const rowEl of modalEl.querySelectorAll('[data-etapa-row]')) {
                    const campo = (n) => rowEl.querySelector(`[data-etapa-campo="${n}"]`);
                    await api(`/api/crm/etapas/${rowEl.dataset.etapaRow}`, {
                      method: 'PUT',
                      body: {
                        nombre: campo('nombre')?.value || '',
                        orden: Number(campo('orden')?.value || 0),
                        probabilidad_default: Number(campo('probabilidad_default')?.value || 0),
                        color_token: campo('color_token')?.value || '',
                        activa: campo('activa')?.checked ? 1 : 0,
                      },
                    });
                  }
                  toast('Etapas guardadas');
                  modalEl.querySelector('[data-close-modal]')?.click();
                  await draw();
                } catch (err) { toast(err.message, true); }
              });
            },
          });
        });
        root.querySelector('#btn-crm-dispatch-outbox')?.addEventListener('click', async () => {
          try {
            const res = await api('/api/crm/outbox/despachar', { method: 'POST', body: '{}' });
            toast(`Outbox procesado: ${res.procesados || 0} mensaje(s)`);
            await draw();
          } catch (err) {
            toast(err.message, true);
          }
        });

        if (activeSubTab === 'outbox') {
          renderDataTable(root.querySelector('#crm-main-table'), {
            rows: outbox || [],
            emptyText: 'No hay mensajes en cola de Outbox.',
            columns: [
              { label: '#', render: (r) => `<code>#${r.id}</code>` },
              { label: 'Contacto', render: (r) => r.contacto_id ? `<a href="/contactos/${r.contacto_id}" data-link class="link-primary">${esc(r.contacto_nombre || '')}</a>` : '<span class="muted">Sistema</span>' },
              { label: 'Canal', render: (r) => esc(canalLabel(r.canal)) },
              { label: 'Evento / Asunto', render: (r) => `${esc(r.evento)}<div class="muted text-sm">${esc(r.asunto || r.mensaje)}</div>` },
              {
                label: 'Estado',
                render: (r) => {
                  const cls = r.estado === ESTADOS_OUTBOX_CRM.ACCEPTED
                    ? 'badge-ok'
                    : (r.estado === ESTADOS_OUTBOX_CRM.FAILED || r.estado === ESTADOS_OUTBOX_CRM.SUPPRESSED ? 'badge-danger' : 'badge-parcial');
                  return `<span class="badge ${cls}">${esc(r.estado)}</span>`;
                },
              },
              { label: 'Detalle', render: (r) => r.error_msg ? `<span class="text-danger text-sm">${esc(r.error_msg)}</span>` : `<code>${esc(r.external_message_id || '-')}</code>` },
            ],
            actions: [
              {
                label: 'Reintentar',
                className: 'btn btn-sm',
                show: (r) => r.estado !== ESTADOS_OUTBOX_CRM.ACCEPTED,
                onClick: async (r) => {
                  try {
                    await api(`/api/crm/outbox/${r.id}/reintentar`, { method: 'POST', body: '{}' });
                    toast(`Mensaje #${r.id} reintentado`);
                    await draw();
                  } catch (err) {
                    toast(err.message, true);
                  }
                },
              },
            ],
          });
          return;
        }

        if (activeSubTab === 'canales') {
          renderDataTable(root.querySelector('#crm-main-table'), {
            rows: canales || [],
            emptyText: 'Sin canales CRM.',
            columns: [
              { label: 'Canal', render: (r) => `<code>${esc(r.canal)}</code>` },
              { label: 'Estado', render: (r) => Number(r.activo) ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-muted">Inactivo</span>' },
              { label: 'Dirección de envío', render: (r) => r.endpoint_url ? `<code>${esc(r.endpoint_url)}</code>` : '<span class="muted">-</span>' },
              { label: 'Identificador del remitente', render: (r) => r.sender_id ? `<code>${esc(r.sender_id)}</code>` : '<span class="muted">-</span>' },
              { label: 'Clave de acceso', render: (r) => r.has_api_key ? '<code>********</code>' : '<span class="muted">Sin configurar</span>' },
            ],
            actions: [
              {
                label: 'Configurar',
                className: 'btn btn-sm btn-primary',
                onClick: async (r) => {
                  const vals = await showFormModal({
                    title: `Configurar canal: ${canalLabel(r.canal)}`,
                    submitLabel: 'Guardar',
                    fields: [
                      { name: 'activo', label: 'Canal activo', type: 'checkbox', value: Number(r.activo) === 1 },
                      { name: 'endpoint_url', label: 'Dirección de envío', value: r.endpoint_url || '' },
                      { name: 'sender_id', label: 'Identificador (según el canal: teléfono, chat…)', value: r.sender_id || '' },
                      { name: 'api_key_enc', label: 'Clave de acceso (dejar ******** para conservar)', value: r.api_key_enc || '' },
                      { name: 'api_secret_enc', label: 'Clave secreta (dejar ******** para conservar)', value: r.api_secret_enc || '' },
                    ],
                  });
                  if (!vals) return;
                  try {
                    await api('/api/crm/canales', {
                      method: 'PUT',
                      body: JSON.stringify({ ...vals, canal: r.canal }),
                    });
                    toast(`Canal ${r.canal} actualizado`);
                    await draw();
                  } catch (err) {
                    toast(err.message, true);
                  }
                },
              },
            ],
          });
          return;
        }

        if (activeSubTab === 'waitlist') {
          renderDataTable(root.querySelector('#crm-main-table'), {
            rows: waitlist || [],
            emptyText: 'No hay contactos esperando reposición de stock.',
            columns: [
              { label: 'Contacto', render: (r) => `<a href="/contactos/${r.contacto_id}" data-link class="link-primary"><strong>${esc(r.contacto_nombre)}</strong></a>` },
              { label: 'Producto', render: (r) => `${esc(r.producto_nombre)}${r.producto_sku ? ` <code>${esc(r.producto_sku)}</code>` : ''}` },
              { label: 'Canal Preferido', render: (r) => esc(r.canal_preferido) },
              { label: 'Estado', render: (r) => Number(r.notificado) ? '<span class="badge badge-ok">Notificado</span>' : '<span class="badge badge-parcial">Esperando Stock</span>' },
              { label: 'Fecha Aviso', render: (r) => r.fecha_notificacion ? fmtDate(r.fecha_notificacion) : '<span class="muted">-</span>' },
            ],
          });
          return;
        }

        if (vistaKanban) {
          const host = root.querySelector('#crm-main-table');
          const porEtapa = new Map(etapas.map((e) => [e.clave, []]));
          for (const o of oportunidades || []) {
            if (!porEtapa.has(o.etapa)) porEtapa.set(o.etapa, []);
            porEtapa.get(o.etapa).push(o);
          }
          const moverAKanban = async (oppId, defDestino) => {
            const body = { etapa: defDestino.clave };
            if (defDestino.tipo === 'perdida') {
              const valsMotivo = await showFormModal({
                title: 'Cerrar como perdida',
                submitLabel: 'Mover a perdida',
                fields: [
                  { name: 'motivo_perdida', label: 'Motivo de pérdida *', type: 'select', required: true, options: Object.values(MOTIVOS_PERDIDA_CRM).map((m) => ({ value: m, label: m })) },
                ],
              });
              if (!valsMotivo) return false;
              body.motivo_perdida = valsMotivo.motivo_perdida;
            }
            await api(`/api/crm/oportunidades/${oppId}/etapa`, { method: 'POST', body });
            return true;
          };
          host.innerHTML = `<div class="crm-kanban">${etapas.map((e) => {
            const cards = porEtapa.get(e.clave) || [];
            const suma = cards.reduce((acc, o) => acc + Number(o.valor_estimado || 0), 0);
            const tokenColor = String(e.color_token || '').replace(/^--/, '');
            return `
              <section class="crm-kanban-col" data-etapa-clave="${esc(e.clave)}">
                <div class="crm-kanban-col-head">
                  <span class="crm-kanban-col-name">${tokenColor ? `<span class="crm-kanban-dot"></span>` : ''}${esc(e.nombre || e.clave)}</span>
                  <span class="crm-kanban-col-meta">${cards.length} · ${esc(fmtMoney(suma))}</span>
                </div>
                <div class="crm-kanban-cards">
                  ${cards.map((o) => `
                    <article class="crm-kanban-card" draggable="true" data-opp-id="${o.id}">
                      <div><a href="/crm/oportunidades/${o.id}" data-link class="link-primary crm-kanban-card-title">${esc(o.titulo)}</a></div>
                      <div class="text-sm">${o.contacto_id ? `<a href="/contactos/${o.contacto_id}" data-link>${esc(o.contacto_nombre || '')}</a>` : ''}</div>
                      <div class="text-sm"><strong>${esc(fmtMoney(o.valor_estimado || 0))}</strong>${o.fecha_cierre_estimada ? ` · Cierre ${esc(fmtDate(o.fecha_cierre_estimada))}` : ''}${o.proxima_accion ? ` · ${esc(o.proxima_accion)}${o.fecha_proxima_accion ? ` (${esc(fmtDate(o.fecha_proxima_accion))})` : ''}` : ''}</div>
                      ${o.origen_canal ? `<div><span class="badge badge-muted">${esc(canalLabel(o.origen_canal))}</span></div>` : ''}
                    </article>`).join('')}
                </div>
              </section>`;
          }).join('')}</div>`;

          host.querySelectorAll('.crm-kanban-card').forEach((card) => {
            card.addEventListener('dragstart', (ev) => {
              ev.dataTransfer.setData('text/plain', String(card.dataset.oppId));
              ev.dataTransfer.effectAllowed = 'move';
            });
          });
          host.querySelectorAll('.crm-kanban-col').forEach((col) => {
            col.addEventListener('dragover', (ev) => {
              ev.preventDefault();
              ev.dataTransfer.dropEffect = 'move';
              host.querySelectorAll('.crm-kanban-col.is-over').forEach((c) => { if (c !== col) c.classList.remove('is-over'); });
              col.classList.add('is-over');
            });
            col.addEventListener('dragleave', () => col.classList.remove('is-over'));
            col.addEventListener('drop', async (ev) => {
              ev.preventDefault();
              col.classList.remove('is-over');
              const oppId = Number(ev.dataTransfer.getData('text/plain') || 0);
              if (!oppId) return;
              const defDestino = etapaPorClave.get(col.dataset.etapaClave);
              const oppActual = (oportunidades || []).find((o) => Number(o.id) === oppId);
              if (!defDestino || (oppActual && oppActual.etapa === defDestino.clave)) return;
              try {
                const movio = await moverAKanban(oppId, defDestino);
                if (movio) toast('Etapa actualizada');
                await draw();
              } catch (err) {
                toast(err.message || 'No se pudo mover la oportunidad', true);
                await draw();
              }
            });
          });
          return;
        }

        renderDataTable(root.querySelector('#crm-main-table'), {
          rows: oportunidades || [],
          emptyText: 'No hay oportunidades registradas.',
          groupBy: 'etapa',
          groupByOptions: [{ key: 'etapa', label: 'Etapa' }],
          columns: [
            { label: 'Oportunidad', render: (r) => `<a href="/crm/oportunidades/${r.id}" data-link class="link-primary"><strong>${esc(r.titulo)}</strong></a><div class="muted text-sm">${esc(r.origen_canal || 'directo')}</div>` },
            { label: 'Contacto', render: (r) => `<a href="/contactos/${r.contacto_id}" data-link class="link-primary">${esc(r.contacto_nombre)}</a>` },
            { label: 'Etapa', render: (r) => etapaBadge(r.etapa) },
            { label: 'Valor', align: 'right', render: (r) => fmtMoney(r.valor_estimado || 0) },
            {
              label: 'Motivo / Productos',
              render: (r) => {
                const prods = (r.productos_interes || []).map(p => `<span class="badge badge-info">${esc(p.nombre)}</span>`).join(' ');
                const mot = r.motivo_perdida ? `<span class="text-danger text-sm">${esc(r.motivo_perdida)}</span>` : '';
                return [mot, prods].filter(Boolean).join(' ') || '<span class="muted">-</span>';
              },
            },
            { label: 'Presupuesto', render: (r) => r.presupuesto_id ? `<a href="/presupuestos/${r.presupuesto_id}" data-link class="badge badge-ok">${esc(r.presupuesto_titulo || `#${r.presupuesto_id}`)}</a>` : '<span class="muted">-</span>' },
            columnaModificacion(),
          ],
          actions: [
            {
              label: 'Mover Etapa',
              className: 'btn btn-sm',
              show: (r) => tipoDeEtapa(r.etapa) !== 'ganada',
              onClick: async (r) => {
                const vals = await showFormModal({
                  title: `Mover Etapa — ${r.titulo}`,
                  submitLabel: 'Actualizar Etapa',
                  fields: [
                    { name: 'etapa', label: 'Nueva Etapa *', type: 'select', value: r.etapa, options: etapas.map((e) => ({ value: e.clave, label: e.nombre || e.clave })) },
                    { name: 'motivo_perdida', label: 'Motivo (obligatorio si la etapa destino es de cierre perdido)', type: 'select', value: r.motivo_perdida || '', options: [{ value: '', label: '-- Seleccionar --' }, ...Object.values(MOTIVOS_PERDIDA_CRM).map((m) => ({ value: m, label: m }))] },
                    { name: 'producto_esperado_id', label: 'Producto esperado (si faltó stock)', type: 'select', value: r.producto_esperado_id ? String(r.producto_esperado_id) : '', options: prodOpts },
                  ],
                });
                if (!vals) return;
                try {
                  await api(`/api/crm/oportunidades/${r.id}/etapa`, {
                    method: 'POST',
                    body: JSON.stringify({
                      ...vals,
                      producto_esperado_id: vals.producto_esperado_id ? Number(vals.producto_esperado_id) : null,
                    }),
                  });
                  toast('Etapa actualizada');
                  await draw();
                } catch (err) {
                  toast(err.message, true);
                }
              },
            },
            {
              label: 'Borrar',
              className: 'btn btn-sm btn-danger',
              show: (r) => tipoDeEtapa(r.etapa) !== 'ganada' && !r.venta_id,
              onClick: async (r) => {
                const ok = await showConfirmModal(
                  `¿Borrar la oportunidad "${r.titulo}"? Se borran también su bitácora y su lista de espera.${r.presupuesto_id ? ' El presupuesto vinculado no se borra.' : ''}`,
                  { title: 'Borrar oportunidad', confirmText: 'Borrar oportunidad' },
                );
                if (!ok) return;
                try {
                  await api(`/api/crm/oportunidades/${r.id}`, { method: 'DELETE' });
                  toast('Oportunidad borrada');
                  await draw();
                } catch (err) {
                  toast(err.message, true);
                }
              },
            },
            {
              label: 'A Presupuesto',
              className: 'btn btn-sm btn-primary',
              show: (r) => !r.presupuesto_id && tipoDeEtapa(r.etapa) !== 'perdida',
              onClick: async (r) => {
                try {
                  const res = await api(`/api/crm/oportunidades/${r.id}/convertir-presupuesto`, { method: 'POST', body: '{}' });
                  toast(`Presupuesto #${res.presupuesto_id} creado`);
                  await draw();
                } catch (err) {
                  toast(err.message, true);
                }
              },
            },
          ],
        });
      },
    });
  };

  await draw();
}
