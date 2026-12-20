import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime, renderActionBtn } from '../../../lib/format.js';
import { createModal, showConfirmModal, renderDataTable, mountPageView } from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';
import { renderProveedoresTab } from './proveedoresTab.js';

let activeTab = 'keys';
function asList(data, fallbackKey = 'items') {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.[fallbackKey])) return data[fallbackKey];
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

function renderOneTimeSecretModal(title, label, secretVal) {
  createModal({
    title,
    size: 'md',
    bodyHtml: `
      <div class="alert alert-warn mb-md">
        Copiá y guardá este secreto ahora. Por seguridad no volverá a mostrarse completo.
      </div>
      <label class="full">
        <span>${esc(label)}</span>
        <input type="text" id="inp-one-time-secret" readonly value="${esc(secretVal)}" />
      </label>
    `,
    footerHtml: `
      <button type="button" class="btn btn-primary" id="btn-copy-secret">Copiar</button>
      <button type="button" class="btn btn-secondary" data-close-modal>Cerrar</button>
    `,
    onMount: (modal) => {
      modal.querySelector('#inp-one-time-secret')?.select();
      modal.querySelector('#btn-copy-secret')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(secretVal);
          toast('Copiado al portapapeles');
        } catch {
          modal.querySelector('#inp-one-time-secret')?.select();
          toast('Seleccionado para copiar manualmente');
        }
      });
    },
  });
}

export async function renderIntegracionesView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  mountPageView(root, {
    title: 'Acceso de sistemas externos',
    subtitle: 'Credenciales de acceso programático, permisos granulares, suscripciones a eventos y documentación OpenAPI.',
    bodyHtml: `
    <div class="mb-md"><a href="/sistema/integraciones/docs" data-link class="btn btn-sm">Abrir documentación API</a></div>
    <div class="ve-detail-tabs mb-md" id="integ-tabs">
      <button type="button" class="ve-detail-tab ${activeTab === 'keys' ? 'active' : ''}" data-tab="keys">Claves de acceso</button>
      <button type="button" class="ve-detail-tab ${activeTab === 'webhooks' ? 'active' : ''}" data-tab="webhooks">Avisos automáticos</button>
      <button type="button" class="ve-detail-tab ${activeTab === 'proveedores' ? 'active' : ''}" data-tab="proveedores">Proveedores transaccionales</button>
    </div>
    <div id="integ-tab-body"></div>
  `,
  });

  const bodyEl = root.querySelector('#integ-tab-body');
  const docsData = await api('/api/integraciones/docs').catch(() => ({
    endpoints: [], webhookEvents: [], permissions: [], authHeaders: [], webhookSignature: {},
  }));

  const drawTab = async () => {
    root.querySelectorAll('#integ-tabs .ve-detail-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === activeTab);
    });

    if (activeTab === 'keys') {
      await renderApiKeysTab(bodyEl, docsData.permissions || []);
    } else if (activeTab === 'proveedores') {
      await renderProveedoresTab(bodyEl);
    } else {
      await renderWebhooksTab(bodyEl, docsData.webhookEvents || []);
    }
  };

  root.querySelectorAll('#integ-tabs .ve-detail-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      drawTab();
    });
  });

  await drawTab();
}

async function renderApiKeysTab(container, allPerms) {
  const session = await api('/api/auth/me').catch(() => null);
  const me = session?.user ?? session;
  if (!me?.es_admin) {
    container.innerHTML = `
      <div class="card">
        <div class="alert alert-warn">
          Solo los usuarios administradores pueden ver, crear, asignar o rotar API Keys.
        </div>
      </div>
    `;
    return;
  }
  const [rawKeys, rawUsuarios] = await Promise.all([
    api('/api/api-keys').catch(() => []),
    api('/api/usuarios').catch(() => []),
  ]);
  const keys = asList(rawKeys, 'api_keys')
  const activeUsers= asList(rawKeys, 'usuarios').filter(u => Number(u.activo) === 1);
  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Claves de acceso activas</h2>
          <p class="muted">Cada clave actúa solo con los permisos elegidos y solo en la empresa actual.</p>
        </div>
        <a href="/sistema/integraciones/api-keys/nuevo" data-link class="btn btn-primary">+ Nueva API Key</a>
      </div>
      <div id="apikeys-table-wrap"></div>
    </div>
  `;

  renderDataTable(container.querySelector('#apikeys-table-wrap'), {
    rows: keys,
    emptyText: 'No hay API Keys creadas todavía.',
    selectable: false,
    columns: [
      { key: 'nombre', label: 'Nombre', render: r => `<a href="/sistema/integraciones/api-keys/${r.id}" data-link class="link-primary">${esc(r.nombre)}</a>` },
      { key: 'usuario_nombre', label: 'Usuario', render: r => r.usuario_nombre ? `${esc(r.usuario_nombre)} <span class="muted">(${esc(r.usuario_username || '')})</span>` : '<span class="muted">Sin asignar</span>' },
      { key: 'key_prefix', label: 'Prefijo', render: r => `<code>${esc(r.key_prefix)}...</code>` },
      { key: 'permisos', label: 'Permisos', render: r => (r.permisos || []).map(p => `<span class="badge badge-muted">${esc(p)}</span>`).join(' ') },
      { key: 'rate_limit_rpm', label: 'Límite', render: r => `${Number(r.rate_limit_rpm || 120)} rpm` },
      { key: 'total_requests', label: 'Uso', render: r => `${Number(r.total_requests || 0)} reqs${r.ultimo_uso_at ? `<br><span class="muted">${esc(fmtDateTime(r.ultimo_uso_at))}</span>` : ''}` },
      { key: 'activo', label: 'Estado', render: r => Number(r.activo) === 1 ? '<span class="badge badge-ok">Activa</span>' : '<span class="badge badge-danger">Inactiva</span>' },
      {
        key: 'acciones',
        label: 'Acciones',
        render: r => `
          <div class="actions">
            ${renderActionBtn('edit', { label: 'Editar', attrs: `data-act="edit" data-id="${r.id}"` })}
            ${renderActionBtn('sync', { label: 'Rotar Token', attrs: `data-act="rotate" data-id="${r.id}"` })}
            ${renderActionBtn('delete', { label: 'Eliminar', attrs: `data-act="del" data-id="${r.id}"` })}
          </div>
        `,
      },
    ],
  });

  container.querySelectorAll('[data-act]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const item = keys.find(k => Number(k.id) === id);
      if (!item) return;
      if (btn.dataset.act === 'edit') {
        navigate(`/sistema/integraciones/api-keys/${id}`);
      } else if (btn.dataset.act === 'rotate') {
        showConfirmModal({
          title: 'Rotar API Key',
          message: `El token actual de "${item.nombre}" dejará de funcionar de inmediato. ¿Continuar?`,
          onConfirm: async () => {
            const res = await api(`/api/api-keys/${id}/rotar`, { method: 'POST', body: {} });
            renderOneTimeSecretModal('Nuevo token generado', 'Token Bearer', res.token);
            await renderApiKeysTab(container, allPerms);
          },
        });
      } else if (btn.dataset.act === 'del') {
        showConfirmModal({
          title: 'Eliminar API Key',
          message: `¿Eliminar definitivamente "${item.nombre}"?`,
          onConfirm: async () => {
            await api(`/api/api-keys/${id}`, { method: 'DELETE' });
            toast('API Key eliminada');
            await renderApiKeysTab(container, allPerms);
          },
        });
      }
    });
  });
}

async function renderWebhooksTab(container, allEvents) {
  const webhooks = await api('/api/webhooks').catch(() => []);
  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Avisos automáticos</h2>
          <p class="muted">Avisos automáticos a otros sistemas cuando pasa algo en el negocio. Para Slack: la dirección de tu canal, sin firma.</p>
        </div>
        <a href="/sistema/integraciones/webhooks/nuevo" data-link class="btn btn-primary">+ Nuevo Webhook</a>
      </div>
      <div id="webhooks-table-wrap"></div>
    </div>
  `;

  const openDeliveriesModal = async (wh) => {
    const rows = await api(`/api/webhooks/${wh.id}/deliveries`).catch(() => []);
    createModal({
      title: `Entregas — ${wh.nombre}`,
      size: 'xl',
      bodyHtml: `<div id="wh-deliveries-table"></div>`,
      footerHtml: `<button type="button" class="btn-secondary" data-close-modal>Cerrar</button>`,
      onMount: (modal) => {
        const tableEl = modal.querySelector('#wh-deliveries-table');
        renderDataTable(tableEl, {
          rows,
          emptyText: 'Aún no hay entregas registradas para este webhook.',
          selectable: false,
          columns: [
            { key: 'created_at', label: 'Fecha', render: r => esc(fmtDateTime(r.created_at)) },
            { key: 'evento', label: 'Evento', render: r => `<code>${esc(r.evento)}</code>` },
            { key: 'estado', label: 'Estado', render: r => `<span class="badge ${r.estado === 'enviado' ? 'badge-ok' : (r.estado === 'fallido' ? 'badge-danger' : 'badge-warn')}">${esc(r.estado)}</span>` },
            { key: 'http_status', label: 'HTTP', render: r => r.http_status ? `<code>${r.http_status}</code>` : '-' },
            { key: 'intentos', label: 'Intentos', render: r => `${r.intentos} (${r.duracion_ms || 0} ms)` },
            { key: 'error_msg', label: 'Detalle', render: r => `<span class="muted">${esc(r.error_msg || r.response_preview || 'OK')}</span>` },
            {
              key: 'acciones',
              label: 'Acciones',
              render: r => `<button type="button" class="btn btn-sm secondary" data-retry="${r.id}">Reintentar</button>`,
            },
          ],
        });
        tableEl.querySelectorAll('[data-retry]').forEach(b => {
          b.addEventListener('click', async () => {
            try {
              const out = await api(`/api/webhooks/deliveries/${b.dataset.retry}/retry`, { method: 'POST', body: {} });
              toast(`Reintento: ${out.estado} (HTTP ${out.http_status || '-'})`);
              openDeliveriesModal(wh);
            } catch (err) {
              toast(err.message || 'Error al reintentar', true);
            }
          });
        });
      },
    });
  };

  renderDataTable(container.querySelector('#webhooks-table-wrap'), {
    rows: webhooks,
    emptyText: 'No hay webhooks configurados.',
    selectable: false,
    columns: [
      { key: 'nombre', label: 'Nombre', render: r => `<a href="/sistema/integraciones/webhooks/${r.id}" data-link class="link-primary">${esc(r.nombre)}</a>` },
      { key: 'tipo', label: 'Tipo', render: r => String(r.tipo || 'generico') === 'slack' ? `<span class="badge badge-ok">Slack${r.canal ? ` · ${esc(r.canal)}` : ''}</span>` : '<span class="badge badge-muted">Genérico</span>' },
      { key: 'url', label: 'URL', render: r => `<code>${esc(String(r.tipo || 'generico') === 'slack' ? (r.url_masked || 'Slack') : (r.url || '-'))}</code>` },
      { key: 'eventos', label: 'Eventos', render: r => (r.eventos || []).map(e => `<span class="badge badge-muted">${esc(e)}</span>`).join(' ') },
      { key: 'secret_masked', label: 'Secreto', render: r => `<code>${esc(r.secret_masked || '-')}</code>` },
      { key: 'activo', label: 'Estado', render: r => Number(r.activo) === 1 ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-danger">Inactivo</span>' },
      {
        key: 'acciones',
        label: 'Acciones',
        render: r => `
          <div class="actions">
            ${renderActionBtn('send', { label: 'Probar Webhook', attrs: `data-wh-act="test" data-id="${r.id}"` })}
            ${renderActionBtn('view', { label: 'Ver Entregas', attrs: `data-wh-act="logs" data-id="${r.id}"` })}
            ${renderActionBtn('sync', { label: 'Rotar Secreto', attrs: `data-wh-act="rotate" data-id="${r.id}"` })}
            ${renderActionBtn('edit', { label: 'Editar', attrs: `data-wh-act="edit" data-id="${r.id}"` })}
            ${renderActionBtn('delete', { label: 'Eliminar', attrs: `data-wh-act="del" data-id="${r.id}"` })}
          </div>
        `,
      },
    ],
  });

  container.querySelectorAll('[data-wh-act]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const wh = webhooks.find(w => Number(w.id) === id);
      if (!wh) return;
      const act = btn.dataset.whAct;
      if (act === 'edit') navigate(`/sistema/integraciones/webhooks/${id}`);
      else if (act === 'logs') await openDeliveriesModal(wh);
      else if (act === 'test') {
        try {
          const res = await api(`/api/webhooks/${id}/test`, { method: 'POST', body: {} });
          toast(`Ping ${res.estado} (HTTP ${res.http_status || '-'})`, res.estado !== 'enviado');
        } catch (err) {
          toast(err.message || 'Error al probar webhook', true);
        }
      } else if (act === 'rotate') {
        showConfirmModal({
          title: 'Rotar secreto HMAC',
          message: `Se invalidará el secreto actual de "${wh.nombre}". ¿Continuar?`,
          onConfirm: async () => {
            const res = await api(`/api/webhooks/${id}/rotar-secret`, { method: 'POST', body: {} });
            renderOneTimeSecretModal('Nuevo secreto HMAC', 'Signing Secret (X-Vagnora-Signature)', res.secret);
            await renderWebhooksTab(container, allEvents);
          },
        });
      } else if (act === 'del') {
        showConfirmModal({
          title: 'Eliminar Webhook',
          message: `¿Eliminar "${wh.nombre}"?`,
          onConfirm: async () => {
            await api(`/api/webhooks/${id}`, { method: 'DELETE' });
            toast('Webhook eliminado');
            await renderWebhooksTab(container, allEvents);
          },
        });
      }
    });
  });
}

export async function renderWebhookDetalleView({ webhookId = null } = {}) {
  const root = document.getElementById('app-view');
  if (!root) return;
  const isEdit = Boolean(webhookId);
  const [docsData, lista] = await Promise.all([
    api('/api/integraciones/docs').catch(() => ({ webhookEvents: [] })),
    isEdit ? api('/api/webhooks').catch(() => []) : Promise.resolve([]),
  ]);
  const existing = isEdit
    ? (Array.isArray(lista) ? lista : []).find(w => Number(w.id) === Number(webhookId))
    : null;
  if (isEdit && !existing) {
    root.innerHTML = `<div class="card"><div class="card-body"><p>Webhook no encontrado.</p><a href="/sistema/integraciones" data-link class="btn">Volver a Integraciones</a></div></div>`;
    root.querySelector('a[href="/sistema/integraciones"]')?.addEventListener('click', () => { activeTab = 'webhooks'; });
    return;
  }
  const allEvents = (docsData.webhookEvents || []).filter(e => e.id !== 'webhook.test');
  const selectedEvs = new Set(existing?.eventos || []);

  mountPageView(root, {
    title: isEdit ? existing.nombre : 'Nuevo webhook saliente',
    subtitle: 'Notificación HTTP POST ante eventos de negocio. El tipo Slack manda un mensaje legible a un canal.',
    breadcrumb: { label: 'Volver a Integraciones', href: '/sistema/integraciones' },
    bodyHtml: `
      <form id="form-webhook-detalle" class="form-grid">
        <label class="full">
          <span>Nombre *</span>
          <input type="text" name="nombre" required value="${esc(existing?.nombre || '')}" placeholder="Ej: Avisos de ventas / Notificador Slack" />
        </label>
        <label class="full">
          <span>URL Destino (HTTPS o localhost en dev) *</span>
          <input type="url" name="url" ${isEdit ? '' : 'required'} value="${esc(existing?.url || '')}" placeholder="${isEdit && String(existing?.tipo || '') === 'slack' ? 'Pegá una dirección nueva solo para reemplazar la actual' : 'Pegá la dirección que te dio el otro sistema (por ejemplo, la de tu canal de Slack)'}" />
          ${isEdit && String(existing?.tipo || '') === 'slack' && existing?.url_configurada ? '<small class="muted">Ya hay una URL configurada y guardada cifrada. Dejar el campo vacío la conserva.</small>' : ''}
        </label>
        <label>
          <span>Tipo</span>
          <select name="tipo" id="wh-tipo-select">
            <option value="generico" ${String(existing?.tipo || 'generico') === 'generico' ? 'selected' : ''}>Genérico (JSON firmado)</option>
            <option value="slack" ${String(existing?.tipo || '') === 'slack' ? 'selected' : ''}>Slack (mensaje a un canal)</option>
          </select>
        </label>
        <label id="wh-canal-wrap">
          <span>Canal de Slack</span>
          <input type="text" name="canal" value="${esc(existing?.canal || '')}" placeholder="#operaciones" />
        </label>
        <label class="full" id="wh-template-wrap">
          <span>Texto del mensaje para Slack</span>
          <textarea name="mensaje_template" rows="3" maxlength="1000" placeholder="Venta confirmada {{venta.numero}} por {{venta.total}}">${esc(existing?.mensaje_template || '')}</textarea>
          <small class="muted">Vacío usa el texto por defecto según el evento. Variables: {{evento}}, {{venta.numero}}, {{venta.total}}, {{compra.numero}}, {{compra.total}}, {{orden.codigo}}, {{oportunidad.titulo}}, {{oportunidad.valor_estimado}}.</small>
        </label>
        <label>
          <span>Máx. reintentos</span>
          <input type="number" name="max_reintentos" min="1" max="10" value="${esc(existing?.max_reintentos || 5)}" />
        </label>
        <label>
          <span>Timeout (ms)</span>
          <input type="number" name="timeout_ms" min="1000" max="30000" value="${esc(existing?.timeout_ms || 8000)}" />
        </label>
        <label class="checkbox-row">
          <input type="checkbox" name="activo" ${Number(existing?.activo ?? 1) === 1 ? 'checked' : ''} />
          <span>Activo</span>
        </label>
        <div class="full">
          <span class="muted">Eventos suscriptos *</span>
          <div class="perm-list mt-sm">
            <div class="perm-group">
              <div class="perm-group-title">EVENTOS DISPONIBLES</div>
              <label class="checkbox-row">
                <input type="checkbox" name="eventos" value="*" ${selectedEvs.has('*') ? 'checked' : ''} />
                <span><strong>Todos los eventos</strong></span>
                <code class="perm-code">*</code>
              </label>
              ${allEvents.map(e => `
                <label class="checkbox-row">
                  <input type="checkbox" name="eventos" value="${esc(e.id)}" ${selectedEvs.has(e.id) ? 'checked' : ''} />
                  <span>${esc(e.modulo)}</span>
                  <code class="perm-code">${esc(e.id)}</code>
                </label>
              `).join('')}
            </div>
          </div>
        </div>
        <div class="full actions">
          <button type="button" class="btn" id="wh-btn-volver">Volver</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Crear aviso'}</button>
        </div>
      </form>
      ${isEdit ? `
        <div class="card mt-md">
          <div class="card-header">
            <h2>Entregas recientes</h2>
            <div class="actions">
              ${renderActionBtn({ icon: 'send', title: 'Probar envío', className: 'btn-sm', attrs: { id: 'wh-btn-test' } })}
              ${String(existing.tipo || 'generico') !== 'slack' ? renderActionBtn({ icon: 'history', title: 'Rotar Secreto', className: 'btn-sm', attrs: { id: 'wh-btn-rotate' } }) : ''}
            </div>
          </div>
          <div id="wh-deliveries-table"></div>
        </div>
      ` : ''}
    `,
  });

  root.querySelector('a[href="/sistema/integraciones"]')?.addEventListener('click', () => { activeTab = 'webhooks'; });
  const volver = () => { activeTab = 'webhooks'; navigate('/sistema/integraciones'); };
  root.querySelector('#wh-btn-volver')?.addEventListener('click', volver);

  const tipoSel = root.querySelector('#wh-tipo-select');
  const refrescarVisibilidadSlack = () => {
    const esSlack = tipoSel?.value === 'slack';
    const wCanal = root.querySelector('#wh-canal-wrap');
    const wTemplate = root.querySelector('#wh-template-wrap');
    if (wCanal) wCanal.style.display = esSlack ? '' : 'none';
    if (wTemplate) wTemplate.style.display = esSlack ? '' : 'none';
  };
  tipoSel?.addEventListener('change', refrescarVisibilidadSlack);
  refrescarVisibilidadSlack();

  const drawDeliveries = async () => {
    const host = root.querySelector('#wh-deliveries-table');
    if (!host) return;
    const rows = await api(`/api/webhooks/${existing.id}/deliveries?limit=20`).catch(() => []);
    renderDataTable(host, {
      rows,
      emptyText: 'Aún no hay entregas registradas para este webhook.',
      selectable: false,
      columns: [
        { key: 'created_at', label: 'Fecha', render: r => esc(fmtDateTime(r.created_at)) },
        { key: 'evento', label: 'Evento', render: r => `<code>${esc(r.evento)}</code>` },
        { key: 'estado', label: 'Estado', render: r => `<span class="badge ${r.estado === 'enviado' ? 'badge-ok' : (r.estado === 'fallido' ? 'badge-danger' : 'badge-warn')}">${esc(r.estado)}</span>` },
        { key: 'http_status', label: 'HTTP', render: r => r.http_status ? `<code>${r.http_status}</code>` : '-' },
        { key: 'intentos', label: 'Intentos', render: r => `${r.intentos} (${r.duracion_ms || 0} ms)` },
        { key: 'error_msg', label: 'Detalle', render: r => `<span class="muted">${esc(r.error_msg || r.response_preview || 'OK')}</span>` },
        { key: 'acciones', label: 'Acciones', render: r => `<button type="button" class="btn btn-sm secondary" data-wh-retry="${r.id}">Reintentar</button>` },
      ],
    });
    host.querySelectorAll('[data-wh-retry]').forEach(b => {
      b.addEventListener('click', async () => {
        try {
          const out = await api(`/api/webhooks/deliveries/${b.dataset.whRetry}/retry`, { method: 'POST', body: {} });
          toast(`Reintento: ${out.estado} (HTTP ${out.http_status || '-'})`, out.estado !== 'enviado');
          await drawDeliveries();
        } catch (err) {
          toast(err.message || 'Error al reintentar', true);
        }
      });
    });
  };
  if (isEdit) await drawDeliveries();

  root.querySelector('#wh-btn-test')?.addEventListener('click', async () => {
    try {
      const res = await api(`/api/webhooks/${existing.id}/test`, { method: 'POST', body: {} });
      toast(`Ping ${res.estado} (HTTP ${res.http_status || '-'})`, res.estado !== 'enviado');
      await drawDeliveries();
    } catch (err) {
      toast(err.message || 'Error al probar webhook', true);
    }
  });
  root.querySelector('#wh-btn-rotate')?.addEventListener('click', async () => {
    const ok = await showConfirmModal(`Se invalidará el secreto actual de "${existing.nombre}". ¿Continuar?`);
    if (!ok) return;
    try {
      const res = await api(`/api/webhooks/${existing.id}/rotar-secret`, { method: 'POST', body: {} });
      renderOneTimeSecretModal('Nuevo secreto HMAC', 'Signing Secret (X-Vagnora-Signature)', res.secret);
    } catch (err) {
      toast(err.message || 'Error al rotar el secreto', true);
    }
  });

  root.querySelector('#form-webhook-detalle')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    const urlIngresada = String(fd.get('url') || '').trim();
    if (!isEdit && !urlIngresada) {
      toast('La URL destino es obligatoria.', true);
      return;
    }
    const payload = {
      nombre: String(fd.get('nombre') || '').trim(),
      url: urlIngresada,
      tipo: String(fd.get('tipo') || 'generico'),
      canal: String(fd.get('canal') || '').trim(),
      mensaje_template: String(fd.get('mensaje_template') || '').trim(),
      max_reintentos: Number(fd.get('max_reintentos') || 5),
      timeout_ms: Number(fd.get('timeout_ms') || 8000),
      eventos: fd.getAll('eventos').map(String),
      activo: fd.get('activo') === 'on' ? 1 : 0,
    };
    try {
      if (isEdit) {
        await api(`/api/webhooks/${existing.id}`, { method: 'PUT', body: payload });
        toast('Webhook actualizado');
        await renderWebhookDetalleView({ webhookId: existing.id });
      } else {
        const res = await api('/api/webhooks', { method: 'POST', body: payload });
        navigate(`/sistema/integraciones/webhooks/${res.id}`);
        if (payload.tipo === 'slack') {
          toast('Webhook de Slack creado');
        } else {
          renderOneTimeSecretModal('Secreto HMAC del Webhook', 'Signing Secret (X-Vagnora-Signature)', res.secret);
        }
      }
    } catch (err) {
      toast(err.message || 'Error al guardar webhook', true);
    }
  });
}

export async function renderApiKeyDetalleView({ apiKeyId = null } = {}) {
  const root = document.getElementById('app-view');
  if (!root) return;
  const volverAKeys = () => { activeTab = 'keys'; navigate('/sistema/integraciones'); };

  const session = await api('/api/auth/me').catch(() => null);
  const me = session?.user ?? session;
  if (!me?.es_admin) {
    root.innerHTML = `
      <div class="card"><div class="card-body">
        <div class="alert alert-warn">Solo los usuarios administradores pueden ver, crear, asignar o rotar API Keys.</div>
        <button type="button" class="btn" id="apikey-denied-volver">Volver a Integraciones</button>
      </div></div>`;
    root.querySelector('#apikey-denied-volver')?.addEventListener('click', volverAKeys);
    return;
  }

  const isEdit = Boolean(apiKeyId);
  const [docsData, rawKeys] = await Promise.all([
    api('/api/integraciones/docs').catch(() => ({ permissions: [] })),
    api('/api/api-keys').catch(() => []),
  ]);
  const keysData = Array.isArray(rawKeys) ? rawKeys : (rawKeys || {});
  const keys = asList(keysData, 'api_keys');
  const activeUsers = asList(keysData, 'usuarios').filter(u => Number(u.activo) === 1);
  const existing = isEdit ? keys.find(k => Number(k.id) === Number(apiKeyId)) : null;
  if (isEdit && !existing) {
    root.innerHTML = `<div class="card"><div class="card-body"><p>API Key no encontrada.</p><button type="button" class="btn" id="apikey-notfound-volver">Volver a Integraciones</button></div></div>`;
    root.querySelector('#apikey-notfound-volver')?.addEventListener('click', volverAKeys);
    return;
  }

  const allPerms = docsData.permissions || [];
  const selectedPerms = new Set(existing?.permisos || []);
  const grouped = new Map();
  for (const perm of allPerms) {
    const key = typeof perm === 'string' ? perm : perm.key;
    const label = typeof perm === 'string' ? perm : (perm.label || perm.key);
    const group = String(key).split('.')[0] || 'general';
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group).push({ key, label });
  }
  const selectedUserId = Number(existing?.usuario_id || me?.id || activeUsers[0]?.id || 0);

  mountPageView(root, {
    title: isEdit ? existing.nombre : 'Nueva API Key',
    subtitle: 'Cada token hereda los permisos seleccionados y opera aislado en la empresa actual.',
    breadcrumb: { label: 'Volver a Integraciones', href: '/sistema/integraciones' },
    bodyHtml: `
      ${isEdit ? `
        <div class="card mb-md">
          <div class="card-header">
            <h2>Resumen de uso</h2>
            <div class="actions">
              ${renderActionBtn({ icon: 'history', title: 'Rotar Token', className: 'btn-sm', attrs: { id: 'apikey-btn-rotar' } })}
              ${renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', className: 'btn-sm', attrs: { id: 'apikey-btn-eliminar' } })}
            </div>
          </div>
          <div class="form-grid">
            <label><span>Prefijo</span><code>${esc(existing.key_prefix || '')}...</code></label>
            <label><span>Usuario asociado</span><span>${esc(existing.usuario_nombre || '-')} <span class="muted">(${esc(existing.usuario_username || '')})</span></span></label>
            <label><span>Uso total</span><span>${esc(Number(existing.total_requests || 0))} reqs</span></label>
            <label><span>Último uso</span><span>${existing.ultimo_uso_at ? esc(fmtDateTime(existing.ultimo_uso_at)) : '-'}</span></label>
            <label><span>Creada</span><span>${existing.created_at ? esc(fmtDateTime(existing.created_at)) : '-'}</span></label>
            <label><span>Expira</span><span>${existing.expira_at ? esc(String(existing.expira_at).slice(0, 10)) : 'Sin vencimiento'}</span></label>
          </div>
        </div>
      ` : ''}
      <form id="form-apikey-detalle" class="form-grid">
        <label>
          <span>Nombre descriptivo *</span>
          <input type="text" name="nombre" required value="${esc(existing?.nombre || '')}" placeholder="Ej: Integración ERP Contable / Tienda" />
        </label>
        <label>
          <span>Usuario asociado *</span>
          <select name="usuario_id" required>
            ${activeUsers.length
              ? activeUsers.map(u => `<option value="${u.id}" ${Number(u.id) === selectedUserId ? 'selected' : ''}>${esc(u.nombre)} (${esc(u.username)})</option>`).join('')
              : `<option value="${esc(existing?.usuario_id || me?.id || '')}">${esc(me?.nombre || 'Usuario actual')}</option>`}
          </select>
        </label>
        <label>
          <span>Rate Limit (req/min)</span>
          <input type="number" name="rate_limit_rpm" min="1" max="5000" value="${esc(existing?.rate_limit_rpm || 120)}" />
        </label>
        <label>
          <span>Fecha de expiración (opcional)</span>
          <input type="date" name="expira_at" value="${esc((existing?.expira_at || '').slice(0, 10))}" />
        </label>
        <label class="full">
          <span>Whitelist de IPs (opcional, separadas por coma)</span>
          <input type="text" name="ip_whitelist" value="${esc(existing?.ip_whitelist || '')}" placeholder="Ej: 181.45.10.2, 190.12.0.5" />
        </label>
        <div class="full">
          <span class="muted">Permisos habilitados *</span>
          <div class="perm-list mt-sm">
            ${Array.from(grouped.entries()).map(([grp, items]) => `
              <div class="perm-group">
                <div class="perm-group-title">${esc(grp.toUpperCase())}</div>
                ${items.map(it => `
                  <label class="checkbox-row">
                    <input type="checkbox" name="permisos" value="${esc(it.key)}" ${selectedPerms.has(it.key) ? 'checked' : ''} />
                    <span>${esc(it.label)}</span>
                    <code class="perm-code">${esc(it.key)}</code>
                  </label>
                `).join('')}
              </div>
            `).join('')}
          </div>
        </div>
        <label class="checkbox-row full">
          <input type="checkbox" name="activo" ${Number(existing?.activo ?? 1) === 1 ? 'checked' : ''} />
          <span>API Key activa</span>
        </label>
        <div class="full actions">
          <button type="button" class="btn" id="apikey-btn-volver">Volver</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Generar API Key'}</button>
        </div>
      </form>
    `,
  });

  root.querySelector('a[href="/sistema/integraciones"]')?.addEventListener('click', () => { activeTab = 'keys'; });
  root.querySelector('#apikey-btn-volver')?.addEventListener('click', volverAKeys);

  if (isEdit) {
    root.querySelector('#apikey-btn-rotar')?.addEventListener('click', async () => {
      const ok = await showConfirmModal(`El token actual de "${existing.nombre}" dejará de funcionar de inmediato. ¿Continuar?`);
      if (!ok) return;
      try {
        const res = await api(`/api/api-keys/${existing.id}/rotar`, { method: 'POST', body: {} });
        renderOneTimeSecretModal('Nuevo token generado', 'Token Bearer', res.token);
      } catch (err) {
        toast(err.message || 'Error al rotar el token', true);
      }
    });
    root.querySelector('#apikey-btn-eliminar')?.addEventListener('click', async () => {
      const ok = await showConfirmModal(`¿Eliminar definitivamente "${existing.nombre}"?`);
      if (!ok) return;
      try {
        await api(`/api/api-keys/${existing.id}`, { method: 'DELETE' });
        toast('API Key eliminada');
        volverAKeys();
      } catch (err) {
        toast(err.message || 'Error al eliminar la API Key', true);
      }
    });
  }

  root.querySelector('#form-apikey-detalle')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    const payload = {
      nombre: String(fd.get('nombre') || '').trim(),
      usuario_id: Number(fd.get('usuario_id')) || null,
      rate_limit_rpm: Number(fd.get('rate_limit_rpm') || 120),
      expira_at: String(fd.get('expira_at') || '').trim() || null,
      ip_whitelist: String(fd.get('ip_whitelist') || '').trim(),
      permisos: fd.getAll('permisos').map(String),
      activo: fd.get('activo') === 'on' ? 1 : 0,
    };
    try {
      if (isEdit) {
        await api(`/api/api-keys/${existing.id}`, { method: 'PUT', body: payload });
        toast('API Key actualizada');
        await renderApiKeyDetalleView({ apiKeyId: existing.id });
      } else {
        const res = await api('/api/api-keys', { method: 'POST', body: payload });
        navigate(`/sistema/integraciones/api-keys/${res.id}`);
        renderOneTimeSecretModal('API Key generada', 'Token Bearer', res.token);
      }
    } catch (err) {
      toast(err.message || 'Error al guardar API Key', true);
    }
  });
}

export async function renderApiDocsView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  activeTab = 'keys';
  root.innerHTML = '<div class="card"><p class="muted">Cargando documentación…</p></div>';
  const docsResultado = await api('/api/integraciones/docs')
    .then((data) => ({ data, errorCarga: false }))
    .catch(() => ({ data: { endpoints: [], webhookEvents: [], permissions: [], openapi: { paths: {}, components: { schemas: {} } } }, errorCarga: true }));
  const docs = docsResultado.data;
  const docsError = docsResultado.errorCarga;
  const baseUrl = String(docs.openapi?.servers?.[0]?.url || window.location.origin).replace(/\/+$/, '');
  const endpoints = (docs.endpoints || []).filter(ep => String(ep.path || '').startsWith('/api/v1/'));
  const paths = docs.openapi?.paths || {};
  const schemas = docs.openapi?.components?.schemas || {};

  const valorEjemplo = (prop, depth = 0) => {
    if (!prop || depth > 2) return 'ejemplo';
    if (prop.$ref) {
      const refName = String(prop.$ref).split('/').pop();
      return ejemploDesdeSchema(schemas[refName], depth + 1);
    }
    if (Array.isArray(prop.enum) && prop.enum.length) return prop.enum[0];
    if (prop.type === 'integer') return 1;
    if (prop.type === 'number') return 9.99;
    if (prop.type === 'boolean') return true;
    if (prop.type === 'array') return [];
    if (prop.type === 'object') return ejemploDesdeSchema(prop, depth + 1);
    return 'ejemplo';
  };
  const ejemploDesdeSchema = (schema, depth = 0) => {
    if (!schema || depth > 2) return {};
    if (schema.$ref) return valorEjemplo(schema, depth);
    if (schema.type === 'object' && schema.properties) {
      const out = {};
      for (const [k, prop] of Object.entries(schema.properties).slice(0, 8)) {
        out[k] = valorEjemplo(prop, depth + 1);
      }
      return out;
    }
    return {};
  };
  const urlConValores = (path) => `${baseUrl}${String(path).replace(/\{[^}]+\}/g, '1').replace(/:([A-Za-z0-9_]+)/g, '1')}`;
  const copiar = async (texto, btn) => {
    try {
      await navigator.clipboard.writeText(texto);
      toast('Copiado al portapapeles');
    } catch {
      toast('Copiá el texto seleccionándolo manualmente', true);
    }
    if (btn) {
      const htmlPrevio = btn.innerHTML;
      btn.innerHTML = 'Copiado';
      setTimeout(() => { btn.innerHTML = htmlPrevio; }, 1600);
    }
  };

  const snippetsPara = (ep) => {
    const op = paths[ep.path]?.[ep.method.toLowerCase()] || {};
    const tieneParamsRuta = /[{:]/.test(ep.path);
    const conQuery = ep.method === 'GET' && !tieneParamsRuta ? '?page=1&pageSize=25' : '';
    const url = `${urlConValores(ep.path)}${conQuery}`;
    const schemaReq = op.requestBody?.content?.['application/json']?.schema;
    const cuerpo = ['POST', 'PUT', 'PATCH'].includes(ep.method) ? ejemploDesdeSchema(schemaReq?.$ref ? schemas[String(schemaReq.$ref).split('/').pop()] : schemaReq) : null;
    const cuerpoTxt = cuerpo ? JSON.stringify(cuerpo, null, 2) : '';
    const curl = [
      `curl -X ${ep.method} "${url}" \\`,
      `  -H "Authorization: Bearer vg_live_TU_TOKEN"`,
      ...(cuerpo ? [`  -H "Content-Type: application/json"`, `  -d '${cuerpoTxt.replace(/\n/g, ' ')}'`] : []),
    ].join('\n');
    const python = [
      'import requests',
      '',
      `url = "${url}"`,
      `headers = {"Authorization": "Bearer vg_live_TU_TOKEN"}${cuerpo ? '' : ''}`,
      ...(cuerpo ? [`payload = ${cuerpoTxt}`] : []),
      `response = requests.${ep.method.toLowerCase()}("${ep.method}", url, headers=headers${cuerpo ? ', json=payload' : ''})`,
      'print(response.status_code)',
      'print(response.json())',
    ].join('\n');
    const node = [
      `const res = await __FETCH__("${url}", {`,
      `  method: "${ep.method}",`,
      `  headers: { "Authorization": "Bearer vg_live_TU_TOKEN"${cuerpo ? ', "Content-Type": "application/json"' : ''} }${cuerpo ? ',' : ''}`,
      ...(cuerpo ? [`  body: JSON.stringify(${cuerpoTxt})`] : []),
      '});',
      'console.log(res.status);',
      'console.log(await res.json());',
    ].join('\n');
    const php = [
      '<?php',
      '$curl = curl_init();',
      `curl_setopt_array($curl, [`,
      `    CURLOPT_URL => "${url}",`,
      '    CURLOPT_RETURNTRANSFER => true,',
      `    CURLOPT_CUSTOMREQUEST => "${ep.method}",`,
      '    CURLOPT_HTTPHEADER => ["Authorization: Bearer vg_live_TU_TOKEN", "Accept: application/json"],',
      ...(cuerpo ? [`    CURLOPT_POSTFIELDS => json_encode(${cuerpoTxt}),`] : []),
      ']);',
      'echo curl_exec($curl);',
    ].join('\n');
    return { curl, python, node: node.replaceAll('__FETCH__', 'fetch'), php, cuerpo, url, op };
  };

  const respuestaEjemplo = (ep, snip) => {
    const schemaRes = snip.op.responses?.['200']?.content?.['application/json']?.schema
      || snip.op.responses?.['201']?.content?.['application/json']?.schema;
    const schemaObj = schemaRes?.$ref ? schemas[String(schemaRes.$ref).split('/').pop()] : schemaRes;
    if (ep.method === 'DELETE') return { ok: true };
    if (ep.method === 'GET' && !/[{:]/.test(ep.path)) {
      return { items: [ejemploDesdeSchema(schemaObj)], total: 1, page: 1, pageSize: 25 };
    }
    const ejemplo = ejemploDesdeSchema(schemaObj);
    return Object.keys(ejemplo).length ? { id: 1, ...ejemplo } : { ok: true };
  };

  let seleccionado = null;
  let dominioFiltro = null;
  const normalizarDominio = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const seccionesAbiertas = new Set();
  let lenguajeActivo = 'curl';
  let textoBusqueda = '';

  mountPageView(root, {
    title: 'Documentación API',
    subtitle: 'Endpoints REST versionados (/api/v1/*) generados desde las rutas reales del servidor.',
    breadcrumb: { label: 'Volver a Integraciones', href: '/sistema/integraciones' },
    bodyHtml: `
    ${docsError ? '<div class="card mb-md"><p class="muted">No se pudo cargar la documentación de la API. Reintentá en unos segundos.</p></div>' : ''}
    <div class="api-docs-page">
      <div class="api-docs-layout" id="api-docs-endpoints">
        <div class="card api-docs-index">
          <nav class="api-docs-side-nav" aria-label="Secciones de la documentación">
            <button type="button" class="api-docs-side-link is-active" data-api-anchor="api-docs-endpoints">Guía y endpoints</button>
            <button type="button" class="api-docs-side-link" data-api-anchor="api-docs-eventos">Eventos de webhook</button>
            <button type="button" class="api-docs-side-link" data-api-anchor="api-docs-permisos">Permisos</button>
          </nav>
          <label class="api-docs-search"><span>Buscar endpoint</span><input type="search" id="api-docs-search" placeholder="Método, ruta, módulo o palabra clave..." autocomplete="off" /></label>
          <div id="api-docs-list"></div>
        </div>
        <div class="api-docs-main-col">
          <div class="card api-docs-detail" id="api-docs-detail"></div>
          <div class="card api-docs-section" id="api-docs-eventos">
            <h2 class="api-docs-section-title">Eventos de webhook</h2>
            <p class="muted api-docs-section-desc">Se disparan ante hechos del negocio y se entregan a los webhooks suscriptos.</p>
            <div id="api-docs-eventos-filtro"></div>
            <div id="api-docs-events"></div>
          </div>
          <div class="card api-docs-section" id="api-docs-permisos">
            <h2 class="api-docs-section-title">Permisos disponibles</h2>
            <p class="muted">Estos son los permisos que se pueden asignar a una API Key. Sin el permiso de un endpoint, la API responde 403 aunque el token sea válido.</p>
            <div id="api-docs-permisos-filtro"></div>
            <label class="api-docs-search api-docs-perms-search"><span>Buscar permiso</span><input type="search" id="api-docs-perms-search" placeholder="Etiqueta, código o módulo..." autocomplete="off" /></label>
            <div id="api-docs-perms"></div>
          </div>
        </div>
      </div>
    </div>
    `,
  });

  const listEl = root.querySelector('#api-docs-list');
  const detailEl = root.querySelector('#api-docs-detail');

  const nombreEndpoint = (ep) => {
    const resumen = String(ep?.summary || '').split('(')[0].trim().replace(/\.+$/, '')
      .replace(/^Crear o ejecutar:\s*/i, 'Crear ')
      .replace(/^Actualizar:\s*/i, 'Actualizar ')
      .replace(/^Eliminar:\s*/i, 'Eliminar ')
      .replace(/^Listar:\s*/i, 'Listar ')
      .replace(/^Obtener:\s*/i, 'Ver ');
    return resumen || ep?.path || 'Endpoint';
  };
  const claseMetodo = (method) => {
    const m = String(method || '').toUpperCase();
    if (m === 'GET') return 'badge-ok';
    if (m === 'POST') return 'badge-warn';
    if (m === 'PUT' || m === 'PATCH') return 'badge-info';
    if (m === 'DELETE') return 'badge-danger';
    return 'badge-muted';
  };
  const ORDEN_PASOS = { Contactos: 1, Inventario: 2, Ventas: 3, Compras: 4, Contabilidad: 5, Producción: 6, Proyectos: 7 };

  const drawDetail = () => {
    dominioFiltro = seleccionado?.tag || null;
    dibujarEventos();
    pintarFiltrosDominio();
    drawPerms(root.querySelector('#api-docs-perms-search')?.value || '');
    if (!seleccionado) {
      const headersTxt = 'Authorization: Bearer vg_live_TU_TOKEN';
      const hmacTxt = [
        "import crypto from 'node:crypto';",
        '',
        "// Header recibido: X-Vagnora-Signature: t=1733600000,v1=abcdef...",
        "const parts = Object.fromEntries(sigHeader.split(',').map(p => p.split('=')));",
        "const firmado = parts.t + '.' + rawBody;",
        "const expected = crypto.createHmac('sha256', SECRET).update(firmado, 'utf8').digest('hex');",
        'const valid = crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));',
      ].join('\n');
      detailEl.innerHTML = `
        <div class="api-docs-detail-head">
          <span class="badge badge-info">Guía</span>
          <span class="api-docs-detail-title">Autenticación y permisos</span>
        </div>
        <p>Para llamar a la API enviá tu API Key en cada request. El token opera solo con los permisos tildados al crearlo: sin el permiso de un endpoint, la respuesta es 403 aunque la clave sea válida.</p>
        <h3>Cómo conseguir el token por primera vez</h3>
        <p>Con un usuario administrador: Integraciones → REST API y Webhooks → API Keys → Nueva API Key. Elegí nombre, usuario asociado y permisos, y confirmá con tu contraseña. El token (<code>vg_live_...</code>) se muestra una sola vez: copialo y guardalo en tu integración, porque en el servidor solo queda su hash y no se puede recuperar. Si lo perdés, rotá el token desde la ficha de la clave (el anterior deja de funcionar al instante).</p>
        <h3>Duración del token</h3>
        <p>Sin fecha de expiración cargada, el token no vence: sigue activo hasta que lo desactives, lo elimines o lo rotes. Podés cargar una expiración al crear o editar la clave; al llegar esa fecha, la API responde 401 por clave expirada.</p>
        <h3>Headers de autenticación</h3>
        <p class="muted">El mismo header en todos los ejemplos de esta documentación</p>
        <div class="api-docs-codewrap">
          <pre class="api-docs-code"><code>${esc(headersTxt)}</code></pre>
          <button type="button" class="btn btn-sm btn-primary api-docs-copy-btn" id="api-auth-copy-headers" aria-label="Copiar header de autenticación">Copiar</button>
        </div>
        <h3>Rate limit, expiración e IPs</h3>
        <p>Cada clave tiene su propio límite de requests por minuto (429 al excederlo), una fecha de expiración opcional y una whitelist de IPs opcional. Se configuran al crear la clave en Integraciones → API Keys.</p>
        <h3>Firma de webhooks salientes</h3>
        <p>Cada entrega incluye <code>X-Vagnora-Event</code>, <code>X-Vagnora-Delivery</code> y <code>X-Vagnora-Signature</code> con formato <code>t=&lt;timestamp&gt;,v1=&lt;hmac&gt;</code>, calculado sobre <code>&lt;timestamp&gt;.&lt;body JSON&gt;</code> con tu secreto HMAC en SHA-256.</p>
        <p class="muted">Verificación en Node</p>
        <div class="api-docs-codewrap">
          <pre class="api-docs-code"><code>${esc(hmacTxt)}</code></pre>
          <button type="button" class="btn btn-sm btn-primary api-docs-copy-btn" id="api-auth-copy-hmac" aria-label="Copiar ejemplo de verificación HMAC">Copiar</button>
        </div>
        <h3>Especificación completa</h3>
        <p>OpenAPI 3.0.3 lista para importar en Postman, Insomnia o clientes tipados.</p>
        <p><a class="btn btn-primary" href="/api/v1/docs/openapi.json" target="_blank" rel="noopener">Descargar OpenAPI JSON</a></p>
      `;
      detailEl.querySelector('#api-auth-copy-headers')?.addEventListener('click', (ev) => copiar(headersTxt, ev.currentTarget));
      detailEl.querySelector('#api-auth-copy-hmac')?.addEventListener('click', (ev) => copiar(hmacTxt, ev.currentTarget));
      return;
    }
    const snip = snippetsPara(seleccionado);
    const params = snip.op.parameters || [];
    const respuestaTxt = JSON.stringify(respuestaEjemplo(seleccionado, snip), null, 2);
    const snippetActual = snip[lenguajeActivo] || snip.curl;
    const badgeMetodo = claseMetodo(seleccionado.method);
    detailEl.innerHTML = `
      <div class="api-docs-detail-head">
        <span class="badge ${badgeMetodo} api-docs-method-badge">${esc(seleccionado.method)}</span>
        <code class="api-docs-path-main">${esc(seleccionado.path)}</code>
      </div>
      <div class="api-docs-detail-title">${esc(nombreEndpoint(seleccionado))}</div>
      <p>${esc(seleccionado.summary || '')}</p>
      <p class="muted">Módulo: ${esc(seleccionado.tag || '-')} · Permiso requerido: <code>${esc(seleccionado.perm || '-')}</code></p>
      ${params.length ? `
        <h3>Parámetros</h3>
        <div id="api-docs-params-table"></div>
      ` : ''}
      <div class="api-docs-snippet-head">
        <div class="api-docs-langs" role="tablist" aria-label="Lenguaje del ejemplo">
          ${[['curl', 'cURL'], ['python', 'Python'], ['node', 'Node'], ['php', 'PHP']].map(([k, label]) => `<button type="button" class="btn btn-sm ${lenguajeActivo === k ? 'btn-primary' : ''}" data-api-lang="${k}" role="tab" aria-selected="${lenguajeActivo === k}">${label}</button>`).join('')}
        </div>
      </div>
      <div class="api-docs-codewrap">
        <pre class="api-docs-code"><code>${esc(snippetActual)}</code></pre>
        <button type="button" class="btn btn-sm btn-primary api-docs-copy-btn" id="api-docs-copy-snippet" aria-label="Copiar ejemplo de código">Copiar</button>
      </div>
      <h3>Respuesta de ejemplo</h3>
      <p class="muted">Formato orientativo según el endpoint</p>
      <div class="api-docs-codewrap">
        <pre class="api-docs-code"><code id="api-docs-resp-code">${esc(respuestaTxt)}</code></pre>
        <button type="button" class="btn btn-sm btn-primary api-docs-copy-btn" id="api-docs-copy-response" aria-label="Copiar respuesta de ejemplo">Copiar</button>
      </div>
    `;
    const paramsHost = detailEl.querySelector('#api-docs-params-table');
    if (paramsHost && params.length) {
      const hayDescParams = params.some(prm => prm.description);
      renderDataTable(paramsHost, {
        rows: params,
        selectable: false,
        paginate: false,
        emptyText: 'Sin parámetros.',
        columns: [
          { key: 'name', label: 'Nombre', render: prm => `<code>${esc(prm.name)}</code>` },
          { key: 'in', label: 'Ubicación', render: prm => `<span class="badge badge-muted">${esc(prm.in || '-')}</span>` },
          { key: 'type', label: 'Tipo', render: prm => esc(prm.schema?.type || '-') },
          { key: 'required', label: 'Requerido', render: prm => (prm.required ? 'Sí' : 'No') },
          ...(hayDescParams ? [{ key: 'description', label: 'Descripción', render: prm => esc(prm.description || '-') }] : []),
        ],
      });
    }
    detailEl.querySelectorAll('[data-api-lang]').forEach(btn => {
      btn.addEventListener('click', () => { lenguajeActivo = btn.dataset.apiLang; drawDetail(); });
    });
    detailEl.querySelector('#api-docs-copy-snippet')?.addEventListener('click', (ev) => copiar(snippetActual, ev.currentTarget));
    detailEl.querySelector('#api-docs-copy-response')?.addEventListener('click', (ev) => copiar(respuestaTxt, ev.currentTarget));
  };

  const drawList = () => {
    const q = textoBusqueda.trim().toLowerCase();
    const filtrados = endpoints
      .filter(ep => !q || `${ep.method} ${ep.path} ${ep.tag} ${ep.summary} ${ep.perm}`.toLowerCase().includes(q))
      .map((ep, i) => ({ ep, i }))
      .sort((a, b) => ((ORDEN_PASOS[a.ep.tag] ?? 99) - (ORDEN_PASOS[b.ep.tag] ?? 99)) || a.i - b.i)
      .map(x => x.ep);
    if (!seccionesAbiertas.size) {
      seccionesAbiertas.add('auth');
      seccionesAbiertas.add('endpoints');
    }
    const abiertoAuth = Boolean(q) || seccionesAbiertas.has('auth');
    const abiertoEps = Boolean(q) || seccionesAbiertas.has('endpoints');
    listEl.innerHTML = `
      <div class="api-docs-section">
        <button type="button" class="api-docs-section-head ${abiertoAuth ? '' : 'is-collapsed'}" data-api-sec="auth" aria-expanded="${abiertoAuth}">
          <span>Autenticación</span>
        </button>
        <div class="api-docs-section-items" ${abiertoAuth ? '' : 'hidden'}>
          <button type="button" class="api-docs-item ${!seleccionado ? 'is-active' : ''}" data-api-auth>
            <span class="badge badge-info">Guía</span>
            <span class="api-docs-item-text"><span class="api-docs-item-name">Cómo autenticarse</span><span class="api-docs-item-path">Headers, permisos y firma de webhooks</span></span>
          </button>
        </div>
      </div>
      <div class="api-docs-section">
        <button type="button" class="api-docs-section-head ${abiertoEps ? '' : 'is-collapsed'}" data-api-sec="endpoints" aria-expanded="${abiertoEps}">
          <span>Endpoints de la API</span>
          <span class="badge badge-muted">${filtrados.length}</span>
        </button>
        <div class="api-docs-section-items" ${abiertoEps ? '' : 'hidden'}>
          ${filtrados.length ? filtrados.map(ep => `
            <button type="button" class="api-docs-item ${seleccionado && ep.method === seleccionado.method && ep.path === seleccionado.path ? 'is-active' : ''}" data-api-ep="${esc(ep.method)} ${esc(ep.path)}">
              <span class="badge ${claseMetodo(ep.method)}">${esc(ep.method)}</span>
              <span class="api-docs-item-text"><span class="api-docs-item-name">${esc(nombreEndpoint(ep))}</span><span class="api-docs-item-path">${esc(ep.path)}</span></span>
            </button>`).join('') : '<p class="muted api-docs-empty">Sin coincidencias para ese criterio.</p>'}
        </div>
      </div>`;
    listEl.querySelector('[data-api-auth]')?.addEventListener('click', () => {
      seleccionado = null;
      seccionesAbiertas.add('auth');
      drawList();
      drawDetail();
    });
    listEl.querySelectorAll('[data-api-sec]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sec = btn.dataset.apiSec;
        if (sec === 'auth') {
          seleccionado = null;
          seccionesAbiertas.add('auth');
        } else {
          if (seccionesAbiertas.has(sec)) seccionesAbiertas.delete(sec);
          else seccionesAbiertas.add(sec);
          if (filtrados.length) seleccionado = filtrados[0];
        }
        drawList();
        drawDetail();
      });
    });
    listEl.querySelectorAll('[data-api-ep]').forEach(btn => {
      btn.addEventListener('click', () => {
        const [method, ...restPath] = btn.dataset.apiEp.split(' ');
        seleccionado = endpoints.find(ep => ep.method === method && ep.path === restPath.join(' ')) || seleccionado;
        seccionesAbiertas.add('endpoints');
        drawList();
        drawDetail();
      });
    });
  };
  root.querySelector('#api-docs-search')?.addEventListener('input', (ev) => {
    textoBusqueda = ev.target.value;
    drawList();
  });

  const eventsHost = root.querySelector('#api-docs-events');
  const dibujarEventos = () => {
    if (!eventsHost) return;
    const evs = (docs.webhookEvents || []).filter(ev =>
      !dominioFiltro || normalizarDominio(ev.modulo) === normalizarDominio(dominioFiltro));
    const porModulo = new Map();
    for (const ev of evs) {
      if (!porModulo.has(ev.modulo || 'General')) porModulo.set(ev.modulo || 'General', []);
      porModulo.get(ev.modulo).push(ev);
    }
    eventsHost.innerHTML = porModulo.size ? `<div class="api-docs-events-grid">${Array.from(porModulo.entries()).map(([mod, items]) => `
      <div class="api-docs-events-group">
        <div class="api-docs-group-title">${esc(mod)}</div>
        ${items.map(ev => `<div class="api-docs-event-row"><div class="api-docs-event-head"><code>${esc(ev.id)}</code><button type="button" class="btn btn-sm api-docs-copy-mini" data-copy-event="${esc(ev.id)}" aria-label="Copiar nombre del evento ${esc(ev.id)}">Copiar</button></div><div class="muted api-docs-event-desc">${esc(ev.descripcion || '')}</div></div>`).join('')}
      </div>
    `).join('')}</div>` : `<p class="muted api-docs-empty">${dominioFiltro ? `Todavía no hay eventos de webhook para el dominio ${esc(dominioFiltro)}.` : 'Sin eventos.'}</p>`;
    eventsHost.querySelectorAll('[data-copy-event]').forEach(btn => {
      btn.addEventListener('click', (ev) => copiar(btn.dataset.copyEvent, ev.currentTarget));
    });
  };
  const pintarFiltrosDominio = () => {
    for (const hostId of ['#api-docs-eventos-filtro', '#api-docs-permisos-filtro']) {
      const host = root.querySelector(hostId);
      if (!host) continue;
      host.innerHTML = dominioFiltro
        ? `<p class="muted">Mostrando solo el dominio <strong>${esc(dominioFiltro)}</strong>. <button type="button" class="btn btn-sm" data-limpiar-dominio>Ver todos los dominios</button></p>`
        : '';
      host.querySelector('[data-limpiar-dominio]')?.addEventListener('click', () => {
        dominioFiltro = null;
        pintarFiltrosDominio();
        dibujarEventos();
        drawPerms(root.querySelector('#api-docs-perms-search')?.value || '');
      });
    }
  };

  let drawPerms = () => {};
  const permsHost = root.querySelector('#api-docs-perms');
  if (permsHost) {
    const DOMINIO_PERMISO = {
      ventas: 'Ventas', compras: 'Compras', inventario: 'Inventario', produccion: 'Producción',
      tesoreria: 'Tesorería', contabilidad: 'Contabilidad', fiscal: 'Fiscal',
      rrhh: 'RRHH y Nómina', proyectos: 'Proyectos', casos: 'Casos y servicio técnico',
      flotas: 'Flotas', legal: 'Legal', contactos: 'Contactos', comisiones: 'Comisiones',
      canales: 'Canales online', portal: 'Portal', sistema: 'Sistema',
    };
    const ORDEN_DOMINIO = Object.keys(DOMINIO_PERMISO);
    const porGrupo = new Map();
    for (const perm of docs.permissions || []) {
      const key = typeof perm === 'string' ? perm : perm.key;
      const label = typeof perm === 'string' ? perm : (perm.label || perm.key);
      const grp = String(key).split('.')[0] || 'general';
      if (!porGrupo.has(grp)) porGrupo.set(grp, []);
      porGrupo.get(grp).push({ key, label });
    }
    const gruposOrdenados = [...porGrupo.entries()].sort(([a], [b]) => {
      const ia = ORDEN_DOMINIO.indexOf(a); const ib = ORDEN_DOMINIO.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
    const nivelDe = (key) => {
      const suf = String(key).split('.').pop() || '';
      if (suf === 'ver') return ['badge-muted', 'Ver'];
      if (suf === 'editar') return ['badge-info', 'Editar'];
      if (['anular', 'cerrar', 'liquidar', 'ajustar'].includes(suf)) return ['badge-warn', suf.charAt(0).toUpperCase() + suf.slice(1)];
      return ['badge-muted', suf ? suf.charAt(0).toUpperCase() + suf.slice(1) : '-'];
    };
    drawPerms = (qPerms = '') => {
      const q = String(qPerms || '').trim().toLowerCase();
      const gruposFiltrados = [];
      for (const [grp, items] of gruposOrdenados) {
        if (dominioFiltro && normalizarDominio(DOMINIO_PERMISO[grp] || grp) !== normalizarDominio(dominioFiltro)) continue;
        const filtradosGrp = q
          ? items.filter(it => `${it.label} ${it.key} ${grp}`.toLowerCase().includes(q))
          : items;
        if (filtradosGrp.length) gruposFiltrados.push([grp, filtradosGrp]);
      }
      permsHost.innerHTML = gruposFiltrados.length ? gruposFiltrados.map(([grp, items]) => `
        <div class="api-docs-group-title">${esc(DOMINIO_PERMISO[grp] || grp)}</div>
        <div data-perms-group="${esc(grp)}"></div>
      `).join('') : '<p class="muted api-docs-empty">Sin coincidencias para ese criterio.</p>';
      for (const [grp, items] of gruposFiltrados) {
        const hostGrupo = permsHost.querySelector(`[data-perms-group="${grp}"]`);
        if (!hostGrupo) continue;
        renderDataTable(hostGrupo, {
          rows: items,
          selectable: false,
          paginate: false,
          emptyText: 'Sin permisos.',
          columns: [
            { key: 'label', label: 'Permiso', render: it => esc(it.label) },
            { key: 'key', label: 'Código', render: it => `<code class="api-docs-perm-code">${esc(it.key)}</code>` },
            { key: 'nivel', label: 'Nivel', render: it => { const [claseNivel, textoNivel] = nivelDe(it.key); return `<span class="badge ${claseNivel}">${esc(textoNivel)}</span>`; } },
            { key: 'acciones', label: '', align: 'right', render: it => `<button type="button" class="btn btn-sm api-docs-copy-mini" data-copy-perm="${esc(it.key)}" aria-label="Copiar código ${esc(it.key)}">Copiar</button>` },
          ],
        });
      }
      permsHost.querySelectorAll('[data-copy-perm]').forEach(btn => {
        btn.addEventListener('click', (ev) => copiar(btn.dataset.copyPerm, ev.currentTarget));
      });
    };
    drawPerms('');
    root.querySelector('#api-docs-perms-search')?.addEventListener('input', (ev) => drawPerms(ev.target.value));
  }

  root.querySelectorAll('[data-api-anchor]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.apiAnchor);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  const navLinks = root.querySelectorAll('[data-api-anchor]');
  const pintarNavActiva = (id) => navLinks.forEach(b => b.classList.toggle('is-active', b.dataset.apiAnchor === id));
  if ('IntersectionObserver' in window) {
    const obs = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) pintarNavActiva(en.target.id);
    }, { rootMargin: '-30% 0px -55% 0px' });
    ['api-docs-endpoints', 'api-docs-eventos', 'api-docs-permisos'].forEach(id => {
      const el = document.getElementById(id);
      if (el) obs.observe(el);
    });
  }

  drawList();
  drawDetail();
}
