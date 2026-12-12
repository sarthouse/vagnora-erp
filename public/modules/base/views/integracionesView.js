import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime, renderActionBtn } from '../../../lib/format.js';
import { createModal, showConfirmModal, renderDataTable } from '../../../lib/engine/index.js';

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
      <button type="button" class="btn secondary" data-close-modal>Cerrar</button>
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

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1>REST API y Webhooks</h1>
        <p class="muted">Credenciales de acceso programático, permisos granulares, suscripciones a eventos y documentación OpenAPI.</p>
      </div>
    </div>
    <div class="ve-detail-tabs mb-md" id="integ-tabs">
      <button type="button" class="ve-detail-tab ${activeTab === 'keys' ? 'active' : ''}" data-tab="keys">API Keys y Permisos</button>
      <button type="button" class="ve-detail-tab ${activeTab === 'webhooks' ? 'active' : ''}" data-tab="webhooks">Webhooks Salientes</button>
      <button type="button" class="ve-detail-tab ${activeTab === 'docs' ? 'active' : ''}" data-tab="docs">Documentación API</button>
    </div>
    <div id="integ-tab-body"></div>
  `;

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
    } else if (activeTab === 'webhooks') {
      await renderWebhooksTab(bodyEl, docsData.webhookEvents || []);
    } else {
      renderDocsTab(bodyEl, docsData);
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
          <h2>API Keys activas</h2>
          <p class="muted">Cada token hereda los permisos seleccionados y opera aislado en la empresa actual.</p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-new-apikey">+ Nueva API Key</button>
      </div>
      <div id="apikeys-table-wrap"></div>
    </div>
  `;

  const openKeyModal = (existing = null) => {
    const isEdit = Boolean(existing?.id);
    const selectedPerms = new Set(existing?.permisos || []);
    const grouped = new Map();
    for (const p of allPerms) {
      const key = typeof p === 'string' ? p : p.key;
      const label = typeof p === 'string' ? p : (p.label || p.key);
      const group = key.split('.')[0] || 'general';
      if (!grouped.has(group)) grouped.set(group, []);
      grouped.get(group).push({ key, label });
    }

    createModal({
      title: isEdit ? 'Editar API Key' : 'Nueva API Key',
      size: 'lg',
      bodyHtml: `
        <form id="form-apikey" class="form-grid">
          <label>
            <span>Nombre descriptivo *</span>
            <input type="text" name="nombre" required value="${esc(existing?.nombre || '')}" placeholder="Ej: Integración ERP Contable / Tienda" />
          </label>
          <label>
            <span>Usuario asociado *</span>
            <select name="usuario_id" required>
              ${activeUsers.length
                ? activeUsers.map(u => {
                    const selectedId = Number(existing?.usuario_id || me?.id || activeUsers[0]?.id);
                    return `<option value="${u.id}" ${Number(u.id) === selectedId ? 'selected' : ''}>${esc(u.nombre)} (${esc(u.username)})</option>`;
                  }).join('')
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
          ${isEdit ? `
            <label class="checkbox-row full">
              <input type="checkbox" name="activo" ${Number(existing.activo) === 1 ? 'checked' : ''} />
              <span>API Key activa</span>
            </label>
          ` : ''}
        </form>
      `,
      footerHtml: `
        <button type="submit" form="form-apikey" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Generar API Key'}</button>
        <button type="button" class="btn secondary" data-close-modal>Cancelar</button>
      `,
      onMount: (modal, close) => {
        modal.querySelector('#form-apikey')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.currentTarget);
          const payload = {
            nombre: String(fd.get('nombre') || '').trim(),
            usuario_id: Number(fd.get('usuario_id')) || null,
            rate_limit_rpm: Number(fd.get('rate_limit_rpm') || 120),
            expira_at: String(fd.get('expira_at') || '').trim() || null,
            ip_whitelist: String(fd.get('ip_whitelist') || '').trim(),
            permisos: fd.getAll('permisos').map(String),
          };
          if (isEdit) payload.activo = fd.get('activo') === 'on' ? 1 : 0;
          try {
            if (isEdit) {
              await api(`/api/api-keys/${existing.id}`, { method: 'PUT', body: payload });
              toast('API Key actualizada');
              close();
            } else {
              const res = await api('/api/api-keys', { method: 'POST', body: payload });
              close();
              renderOneTimeSecretModal('API Key generada', 'Token Bearer / X-API-Key', res.token);
            }
            await renderApiKeysTab(container, allPerms);
          } catch (err) {
            toast(err.message || 'Error al guardar API Key', true);
          }
        });
      },
    });
  };

  container.querySelector('#btn-new-apikey')?.addEventListener('click', () => openKeyModal(null));

  renderDataTable(container.querySelector('#apikeys-table-wrap'), {
    rows: keys,
    emptyText: 'No hay API Keys creadas todavía.',
    selectable: false,
    columns: [
      { key: 'nombre', label: 'Nombre', render: r => `<strong>${esc(r.nombre)}</strong>` },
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
        openKeyModal(item);
      } else if (btn.dataset.act === 'rotate') {
        showConfirmModal({
          title: 'Rotar API Key',
          message: `El token actual de "${item.nombre}" dejará de funcionar de inmediato. ¿Continuar?`,
          onConfirm: async () => {
            const res = await api(`/api/api-keys/${id}/rotar`, { method: 'POST', body: {} });
            renderOneTimeSecretModal('Nuevo token generado', 'Token Bearer / X-API-Key', res.token);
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
          <h2>Webhooks Salientes</h2>
          <p class="muted">Notificaciones HTTP POST firmadas con HMAC-SHA256 ante eventos de negocio.</p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-new-webhook">+ Nuevo Webhook</button>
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
      footerHtml: `<button type="button" class="btn secondary" data-close-modal>Cerrar</button>`,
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

  const openWebhookModal = (existing = null) => {
    const isEdit = Boolean(existing?.id);
    const selectedEvs = new Set(existing?.eventos || []);

    createModal({
      title: isEdit ? 'Editar Webhook' : 'Nuevo Webhook',
      size: 'lg',
      bodyHtml: `
        <form id="form-webhook" class="form-grid">
          <label class="full">
            <span>Nombre *</span>
            <input type="text" name="nombre" required value="${esc(existing?.nombre || '')}" placeholder="Ej: ERP Contable / Notificador Slack" />
          </label>
          <label class="full">
            <span>URL Destino (HTTPS o localhost en dev) *</span>
            <input type="url" name="url" required value="${esc(existing?.url || '')}" placeholder="https://api.tudominio.com/webhooks/vanguard" />
          </label>
          <label>
            <span>Máx. reintentos</span>
            <input type="number" name="max_reintentos" min="1" max="10" value="${esc(existing?.max_reintentos || 5)}" />
          </label>
          <label>
            <span>Timeout (ms)</span>
            <input type="number" name="timeout_ms" min="1000" max="30000" value="${esc(existing?.timeout_ms || 8000)}" />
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
                ${allEvents.filter(e => e.id !== 'webhook.test').map(e => `
                  <label class="checkbox-row">
                    <input type="checkbox" name="eventos" value="${esc(e.id)}" ${selectedEvs.has(e.id) ? 'checked' : ''} />
                    <span>${esc(e.modulo)}</span>
                    <code class="perm-code">${esc(e.id)}</code>
                  </label>
                `).join('')}
              </div>
            </div>
          </div>
          ${isEdit ? `
            <label class="checkbox-row full">
              <input type="checkbox" name="activo" ${Number(existing.activo) === 1 ? 'checked' : ''} />
              <span>Webhook activo</span>
            </label>
          ` : ''}
        </form>
      `,
      footerHtml: `
        <button type="submit" form="form-webhook" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Crear Webhook'}</button>
        <button type="button" class="btn secondary" data-close-modal>Cancelar</button>
      `,
      onMount: (modal, close) => {
        modal.querySelector('#form-webhook')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.currentTarget);
          const payload = {
            nombre: String(fd.get('nombre') || '').trim(),
            url: String(fd.get('url') || '').trim(),
            max_reintentos: Number(fd.get('max_reintentos') || 5),
            timeout_ms: Number(fd.get('timeout_ms') || 8000),
            eventos: fd.getAll('eventos').map(String),
          };
          if (isEdit) payload.activo = fd.get('activo') === 'on' ? 1 : 0;
          try {
            if (isEdit) {
              await api(`/api/webhooks/${existing.id}`, { method: 'PUT', body: payload });
              toast('Webhook actualizado');
              close();
            } else {
              const res = await api('/api/webhooks', { method: 'POST', body: payload });
              close();
              renderOneTimeSecretModal('Secreto HMAC del Webhook', 'Signing Secret (X-Vanguard-Signature)', res.secret);
            }
            await renderWebhooksTab(container, allEvents);
          } catch (err) {
            toast(err.message || 'Error al guardar Webhook', true);
          }
        });
      },
    });
  };

  container.querySelector('#btn-new-webhook')?.addEventListener('click', () => openWebhookModal(null));

  renderDataTable(container.querySelector('#webhooks-table-wrap'), {
    rows: webhooks,
    emptyText: 'No hay webhooks configurados.',
    selectable: false,
    columns: [
      { key: 'nombre', label: 'Nombre', render: r => `<strong>${esc(r.nombre)}</strong>` },
      { key: 'url', label: 'URL', render: r => `<code>${esc(r.url)}</code>` },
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
      if (act === 'edit') openWebhookModal(wh);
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
            renderOneTimeSecretModal('Nuevo secreto HMAC', 'Signing Secret (X-Vanguard-Signature)', res.secret);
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

function renderDocsTab(container, docs) {
  const baseUrl = window.location.origin;
  const curlSample = `curl -X GET "${baseUrl}/api/v1/ventas?page=1&pageSize=25" \\\n  -H "Authorization: Bearer vng_live_TU_TOKEN"`;
  const hmacSample = `import crypto from 'node:crypto';
// Header recibido: X-Vanguard-Signature: t=1733600000,v1=abcdef...
const parts = Object.fromEntries(sigHeader.split(',').map(p => p.split('=')));
const expected = crypto.createHmac('sha256', SECRET)
  .update(\`\${parts.t}.\${rawBody}\`, 'utf8')
  .digest('hex');
const valid = crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));`;

  container.innerHTML = `
    <div class="card mb-md">
      <div class="card-header">
        <div>
          <h2>Autenticación y Versionado (/api/v1/*)</h2>
          <p class="muted">Especificación OpenAPI 3.0.3 lista para importar en Postman, Insomnia o clientes tipados.</p>
        </div>
        <a class="btn btn-primary" href="/api/v1/docs/openapi.json" target="_blank" rel="noopener">Descargar OpenAPI JSON</a>
      </div>
      <p>Enviá tu API Key en <code>Authorization: Bearer vng_live_...</code> o <code>X-API-Key: vng_live_...</code>.</p>
      <pre class="docs-code"><code>${esc(curlSample)}</code></pre>
    </div>

    <div class="card mb-md">
      <h2>Endpoints disponibles</h2>
      <div id="docs-endpoints-table"></div>
    </div>

    <div class="card mb-md">
      <h2>Catálogo de Eventos Webhook y Verificación HMAC-SHA256</h2>
      <p class="muted">Cada entrega incluye <code>X-Vanguard-Event</code>, <code>X-Vanguard-Delivery</code> y <code>X-Vanguard-Signature</code>.</p>
      <pre class="docs-code"><code>${esc(hmacSample)}</code></pre>
      <div id="docs-events-table"></div>
    </div>
  `;

  renderDataTable(container.querySelector('#docs-endpoints-table'), {
    rows: docs.endpoints || [],
    selectable: false,
    paginate: false,
    columns: [
      { key: 'method', label: 'Método', render: r => `<span class="badge ${r.method === 'GET' ? 'badge-info' : 'badge-warn'}">${esc(r.method)}</span>` },
      { key: 'path', label: 'Endpoint', render: r => `<code>${esc(r.path)}</code>` },
      { key: 'tag', label: 'Módulo' },
      { key: 'perm', label: 'Permiso requerido', render: r => `<code>${esc(r.perm)}</code>` },
      { key: 'summary', label: 'Descripción' },
    ],
  });

  renderDataTable(container.querySelector('#docs-events-table'), {
    rows: docs.webhookEvents || [],
    selectable: false,
    paginate: false,
    columns: [
      { key: 'id', label: 'Evento', render: r => `<code>${esc(r.id)}</code>` },
      { key: 'modulo', label: 'Módulo' },
      { key: 'descripcion', label: 'Cuándo se dispara' },
    ],
  });
}
