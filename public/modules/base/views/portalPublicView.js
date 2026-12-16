import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtDate, fmtNum, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable, createModal } from '../../../lib/engine/index.js';
import { ESTADOS_ETAPA } from '../../../lib/ssotConstants.js';

/**
 * Portal público de terceros (`/portal/:token`): el cliente o proveedor
 * ve un documento puntual y, si es un presupuesto, registra su decisión.
 * No requiere usuario ni contraseña.
 */
export async function renderPortalPublicView(container, token) {
  const root = container || document.getElementById('app-view') || document.body;
  let doc = null;
  let errorMsg = '';
  try {
    doc = await api(`/api/portal/public/${encodeURIComponent(token)}`);
  } catch (err) {
    errorMsg = err?.message || 'No se pudo cargar el documento.';
  }

  if (!doc) {
    root.innerHTML = `
      <div class="container">
        <div class="card">
          <div class="card-body text-center">
            <div class="muted fw-bold">ENLACE NO DISPONIBLE</div>
            <h1>No se pudo abrir el documento</h1>
            <p class="muted">${esc(errorMsg)}</p>
            <p class="muted text-sm">Si creés que el enlace debería funcionar, pedile a quien te lo envió que te lo reenvíe o que genere uno nuevo.</p>
          </div>
        </div>
      </div>`;
    return;
  }

  const empresaNombre = doc.empresa?.nombre_fantasia || doc.empresa?.razon_social || 'Vagnora ERP';

  // Portal por contacto: lista todos los documentos de la persona (ventas del
  // cliente, compras del proveedor, trabajos del taller), no uno solo.
  if (doc.es_portal_contacto) {
    const esTallerLista = Array.isArray(doc.taller_etapas);
    const documentos = doc.documentos || [];
    const etapas = doc.taller_etapas || [];
    const activas = etapas.filter(e => e.estado === ESTADOS_ETAPA.PENDIENTE || e.estado === ESTADOS_ETAPA.EN_PROCESO).length;
    const tipoLabel = (t) => ({ venta: 'Venta', compra: 'Compra', orden_compra: 'Orden de compra' }[t] || t);

    mountPageView(root, {
      title: doc.titulo,
      subtitle: `${esc(empresaNombre)}${doc.empresa?.cuit ? ` · CUIT ${esc(doc.empresa.cuit)}` : ''}${doc.contacto_nombre ? ` · ${esc(doc.contacto_nombre)}` : ''}`,
      bodyHtml: `
        <div class="card mb-md">
          <div class="card-body">
            ${esTallerLista
              ? `<span class="muted">Trabajos asignados:</span> <strong>${etapas.length}</strong> · <span class="muted">En curso:</span> <strong>${activas}</strong>`
              : `<span class="muted">Documentos:</span> <strong>${documentos.length}</strong>${doc.total !== null && doc.total !== undefined ? ` · <span class="muted">Total:</span> <strong>${fmtMoney(doc.total)}</strong>` : ''}`}
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h2>${esTallerLista ? 'Mis trabajos en producción' : 'Documentos'}</h2></div>
          <div class="card-body">
            <div id="portal-contacto-table"></div>
            <p class="muted text-sm mt-md">Enlace válido hasta ${fmtDate(doc.expira_at)}.</p>
          </div>
        </div>
      `,
      onAfterMount: () => {
        if (esTallerLista) {
          renderDataTable(root.querySelector('#portal-contacto-table'), {
            rows: etapas,
            selectable: false,
            paginate: false,
            emptyText: 'No tenés trabajos asignados por el momento.',
            columns: [
              { label: 'Orden', render: e => esc(e.orden_codigo || `#${e.orden_id}`) },
              { label: 'Etapa', render: e => `<strong>${esc(e.nombre)}</strong>${e.depende_de_nombre ? `<div class="muted text-sm">Depende de: ${esc(e.depende_de_nombre)}</div>` : ''}` },
              { label: 'Estado', render: e => `<span class="badge ${e.estado === ESTADOS_ETAPA.COMPLETADA ? 'badge-ok' : e.estado === ESTADOS_ETAPA.TERMINADA ? 'badge-info' : e.estado === ESTADOS_ETAPA.EN_PROCESO ? 'badge-warn' : 'badge-muted'}">${esc(e.estado)}</span>` },
              { label: 'Objetivo', align: 'right', render: e => fmtNum(e.cantidad_objetivo || 0) },
              { label: 'Presentada', align: 'right', render: e => fmtNum(e.cantidad_presentada || e.cantidad_producida || 0) },
              {
                label: 'Insumos',
                render: e => (e.insumos_a_retirar || []).length
                  ? e.insumos_a_retirar.map(i => `<div>${esc(i.producto_nombre || `#${i.producto_id}`)}: ${fmtNum(i.cantidad)} ${esc(i.udm || '')} <span class="muted text-sm">${esc(i.estado)}${i.numero ? ` · ${esc(i.numero)}` : ''}</span></div>`).join('')
                  : '<span class="muted">Sin insumos cargados</span>',
              },
              {
                label: 'Acciones',
                align: 'right',
                render: e => (e.estado === ESTADOS_ETAPA.PENDIENTE || e.estado === ESTADOS_ETAPA.EN_PROCESO)
                  ? `<div class="actions">${renderActionBtn({ icon: 'send', title: 'Avisar que terminé la etapa', attrs: { 'data-portal-avisar': e.id } })}</div>`
                  : '',
              },
            ],
          });
          root.querySelectorAll('[data-portal-avisar]').forEach(btn => {
            btn.addEventListener('click', () => {
              const etapa = etapas.find(x => String(x.id) === btn.dataset.portalAvisar);
              if (!etapa) return;
              createModal({
                title: `Avisar terminación · ${etapa.orden_codigo || ''} ${etapa.nombre}`,
                size: 'md',
                bodyHtml: `
                  <form id="portal-avisar-form" class="form-grid">
                    <label><span>Cantidad presentada *</span><input type="number" name="cantidad_presentada" min="0" step="1" required value="${esc(etapa.cantidad_objetivo || 0)}" /></label>
                    <label><span>Merma</span><input type="number" name="cantidad_merma" min="0" step="1" value="0" /></label>
                    <label><span>Rechazada</span><input type="number" name="cantidad_rechazada" min="0" step="1" value="0" /></label>
                    <label class="full"><span>Observaciones</span><textarea name="notas" rows="2"></textarea></label>
                    <p class="muted text-sm full">Al avisar, tu etapa queda pendiente de recepción interna. No se descuenta stock todavía.</p>
                  </form>
                `,
                footerHtml: `
                  <div class="actions">
                    <button type="button" class="btn" data-ve-cancel>Cancelar</button>
                    <button type="submit" form="portal-avisar-form" class="btn btn-primary">Avisar terminación</button>
                  </div>
                `,
                onMount: (el, cleanup) => {
                  el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
                  el.querySelector('#portal-avisar-form')?.addEventListener('submit', async (ev) => {
                    ev.preventDefault();
                    const fd = new FormData(ev.target);
                    try {
                      await api(`/api/portal/public/${encodeURIComponent(token)}/aviso`, {
                        method: 'POST',
                        body: JSON.stringify({
                          etapa_id: Number(etapa.id),
                          cantidad_presentada: Number(fd.get('cantidad_presentada') || 0),
                          cantidad_merma: Number(fd.get('cantidad_merma') || 0),
                          cantidad_rechazada: Number(fd.get('cantidad_rechazada') || 0),
                          notas: String(fd.get('notas') || ''),
                        }),
                      });
                      toast('Terminación avisada. Queda pendiente de recepción.');
                      cleanup();
                      await renderPortalPublicView(root, token);
                    } catch (err) { toast(err.message, true); }
                  });
                },
              });
            });
          });
          return;
        }

        renderDataTable(root.querySelector('#portal-contacto-table'), {
          rows: documentos,
          selectable: false,
          paginate: false,
          emptyText: 'Todavía no hay documentos para mostrar.',
          columns: [
            { label: 'Tipo', render: d => esc(tipoLabel(d.tipo)) },
            { label: 'Número', render: d => esc(d.numero || `#${d.id}`) },
            { label: 'Fecha', render: d => (d.fecha ? fmtDate(d.fecha) : '-') },
            { label: 'Estado', render: d => esc(d.estado || '-') },
            { label: 'Total', align: 'right', render: d => fmtMoney(d.total) },
            {
              label: 'PDF',
              align: 'right',
              render: d => d.pdf_url ? `<div class="actions">${renderActionBtn({ icon: 'pdf', title: 'Descargar PDF', href: d.pdf_url })}</div>` : '',
            },
          ],
        });
      },
    });
    return;
  }
  const tallerEtapa = doc.taller_etapa || null;
  const tallerAvisoHtml = doc.es_taller ? (doc.decision === 'terminada' ? `
    <div class="card mb-md">
      <div class="card-body">
        <strong>Aviso registrado:</strong> terminación avisada${doc.decision_at ? ` · ${fmtDate(doc.decision_at)}` : ''}. Queda pendiente de recepción interna.
      </div>
    </div>` : (tallerEtapa && ![ESTADOS_ETAPA.COMPLETADA, ESTADOS_ETAPA.TERMINADA].includes(tallerEtapa.estado) ? `
    <div class="card mb-md">
      <div class="card-header"><h2>Avisar terminación de la etapa</h2></div>
      <div class="card-body">
        <form id="portal-taller-form" class="form-grid">
          <label><span>Cantidad presentada *</span><input type="number" name="cantidad_presentada" min="0" step="1" required value="${esc(tallerEtapa.cantidad_objetivo || 0)}" /></label>
          <label><span>Merma</span><input type="number" name="cantidad_merma" min="0" step="1" value="0" /></label>
          <label><span>Rechazada</span><input type="number" name="cantidad_rechazada" min="0" step="1" value="0" /></label>
          <label><span>Nombre</span><input type="text" name="nombre" autocomplete="name" /></label>
          <label><span>Email</span><input type="email" name="email" autocomplete="email" /></label>
          <label class="full"><span>Observaciones</span><textarea name="notas" rows="2"></textarea></label>
          <div class="self-end"><button type="submit" class="btn btn-primary">Avisar terminación</button></div>
        </form>
        <p class="muted text-sm mt-sm">Al avisar, la etapa queda pendiente de recepción interna. No se descuenta stock todavía.</p>
      </div>
    </div>` : '')) : '';
  const decisionHtml = doc.es_presupuesto ? (doc.decision ? `
    <div class="card mb-md">
      <div class="card-body">
        <strong>Decisión registrada:</strong> ${esc(doc.decision === 'aprobado' ? 'Presupuesto aprobado' : 'Presupuesto rechazado')}
        ${doc.decision_at ? ` · ${fmtDate(doc.decision_at)}` : ''}
      </div>
    </div>` : `
    <div class="card mb-md">
      <div class="card-header"><h2>Tu decisión sobre este presupuesto</h2></div>
      <div class="card-body">
        <form id="portal-decision-form" class="form-grid">
          <label><span>Decisión *</span>
            <select name="decision" required>
              <option value="aprobado">Aprobar el presupuesto</option>
              <option value="rechazado">Rechazar el presupuesto</option>
            </select>
          </label>
          <label><span>Nombre completo *</span><input type="text" name="nombre" required autocomplete="name" /></label>
          <label><span>DNI o CUIT *</span><input type="text" name="dni" required inputmode="numeric" autocomplete="off" /></label>
          <label><span>Email</span><input type="email" name="email" autocomplete="email" /></label>
          <div class="self-end"><button type="submit" class="btn btn-primary">Registrar decisión</button></div>
        </form>
        <p class="muted text-sm mt-sm">Queda registrada la fecha, tus datos identificatorios y una huella del contenido del presupuesto al momento de la decisión.</p>
      </div>
    </div>`) : '';

  mountPageView(root, {
    title: doc.titulo,
    subtitle: `${esc(empresaNombre)}${doc.empresa?.cuit ? ` · CUIT ${esc(doc.empresa.cuit)}` : ''}`,
    actions: doc.pdf_url ? [
      { label: 'Descargar PDF', primary: true, href: doc.pdf_url },
    ] : [],
    bodyHtml: `
      ${decisionHtml}
      ${tallerAvisoHtml}
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Detalle del documento</h2>
            <span class="muted text-sm">${doc.fecha ? `Fecha ${fmtDate(doc.fecha)} · ` : ''}${esc(doc.estado || '')}${doc.contacto_nombre ? ` · ${esc(doc.contacto_nombre)}` : ''}</span>
          </div>
          ${doc.total !== null && doc.total !== undefined ? `<strong>${fmtMoney(doc.total)}</strong>` : ''}
        </div>
        <div class="card-body">
          <div id="portal-lineas-table"></div>
          <p class="muted text-sm mt-md">Enlace válido hasta ${fmtDate(doc.expira_at)}.</p>
        </div>
      </div>
    `,
    onAfterMount: () => {
      renderDataTable(root.querySelector('#portal-lineas-table'), {
        rows: doc.lineas || [],
        selectable: false,
        paginate: false,
        emptyText: 'Sin ítems.',
        columns: doc.es_taller ? [
          { label: 'Insumo', render: l => esc(l.descripcion || '-') },
          { label: 'Cantidad', align: 'right', render: l => esc(l.cantidad) },
          { label: 'Unidad', render: l => esc(l.udm || '-') },
        ] : [
          { label: 'Descripción', render: l => esc(l.descripcion || '-') },
          { label: 'Cantidad', align: 'right', render: l => esc(l.cantidad) },
          { label: 'Unidad', render: l => esc(l.udm || '-') },
          { label: 'Precio', align: 'right', render: l => fmtMoney(l.precio_unitario) },
          { label: 'Subtotal', align: 'right', render: l => `<strong>${fmtMoney(l.subtotal)}</strong>` },
        ],
      });
      root.querySelector('#portal-taller-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const btn = e.target.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
        try {
          await api(`/api/portal/public/${encodeURIComponent(token)}/aviso`, {
            method: 'POST',
            body: JSON.stringify({
              cantidad_presentada: Number(fd.get('cantidad_presentada') || 0),
              cantidad_merma: Number(fd.get('cantidad_merma') || 0),
              cantidad_rechazada: Number(fd.get('cantidad_rechazada') || 0),
              notas: String(fd.get('notas') || ''),
              nombre: String(fd.get('nombre') || ''),
              email: String(fd.get('email') || ''),
            }),
          });
          toast('Terminación avisada. Queda pendiente de recepción.');
          await renderPortalPublicView(root, token);
        } catch (err) {
          toast(err.message, true);
          if (btn) btn.disabled = false;
        }
      });
      root.querySelector('#portal-decision-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const btn = e.target.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
        try {
          await api(`/api/portal/public/${encodeURIComponent(token)}/decision`, {
            method: 'POST',
            body: JSON.stringify({
              decision: fd.get('decision'),
              nombre: fd.get('nombre'),
              dni: fd.get('dni'),
              email: fd.get('email'),
            }),
          });
          toast('Decisión registrada');
          await renderPortalPublicView(root, token);
        } catch (err) {
          toast(err.message, true);
          if (btn) btn.disabled = false;
        }
      });
    },
  });
}
