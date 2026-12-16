import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtDate } from '../../../lib/format.js';
import { mountPageView, renderDataTable } from '../../../lib/engine/index.js';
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
