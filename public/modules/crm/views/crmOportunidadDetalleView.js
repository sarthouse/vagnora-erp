import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtDateTime, attachMoneyLiveFormat } from '../../../lib/format.js';
import { parseMontoAr } from '../../../lib/ssotConstants.js';
import { crmProductoInteresHtml, bindCrmProductoInteresPicker } from '../components/productoInteresPicker.js';
import { mountDetailView } from '../../../lib/engine/detailEngine.js';
import { showFormModal, showConfirmModal } from '../../../lib/engine/modalEngine.js';
import { navigate } from '../../../router.js';

const ETAPAS = ['Lead', 'Calificado', 'Presupuesto', 'Seguimiento', 'Ganado', 'Perdido'];
const MOTIVOS_PERDIDA = ['Precio', 'Stock / Talle', 'Demora', 'Competencia', 'Sin respuesta', 'Otro'];

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};

export async function renderCrmOportunidadDetalleView(container, id) {
  const root = container || document.getElementById('app-view');
  if (!root) return;

  const [op, timeline, productos] = await Promise.all([
    api(`/api/crm/oportunidades/${id}`),
    api(`/api/crm/interacciones?oportunidad_id=${id}`).catch(loadFailed([])),
    api('/api/productos?se_vende=1').catch(loadFailed([])),
  ]);

  const prodVendibles = Array.isArray(productos) ? productos : [];
  let selectedProdIds = new Set((op.productos_interes_ids || []).map(Number));
  let reenfocarBuscador = false;

  const renderStageBar = () => `
    <div class="card mb-md">
      <div class="toolbar">
        <span class="muted">Etapa del Pipeline:</span>
        ${ETAPAS.map(et => {
          const isCur = op.etapa === et;
          const cls = isCur ? 'btn btn-sm btn-primary' : 'btn btn-sm secondary';
          return `<button type="button" class="${cls}" data-set-etapa="${esc(et)}" ${op.etapa === 'Ganado' ? 'disabled' : ''}>${esc(et)}</button>`;
        }).join('')}
      </div>
    </div>
  `;

  const renderBody = () => `
    ${renderStageBar()}
    <div class="card mb-md">
      <div class="card-header">
        <h3>Propiedades y productos de interés</h3>
      </div>
      <form id="form-op-det" class="form-grid">
        <label>
          <span>Título *</span>
          <input type="text" name="titulo" required value="${esc(op.titulo || '')}" />
        </label>
        <label>
          <span>Valor estimado</span>
          <input type="text" inputmode="decimal" data-money-input name="valor_estimado" value="${fmtMoney(op.valor_estimado || 0)}" />
        </label>
        <label>
          <span>Cierre Estimado</span>
          <input type="date" name="fecha_cierre_estimada" value="${esc(op.fecha_cierre_estimada || '')}" />
        </label>
        <label>
          <span>Próxima acción</span>
          <input type="text" name="proxima_accion" value="${esc(op.proxima_accion || '')}" placeholder="Ej: Llamar para cerrar" />
        </label>
        <label>
          <span>Fecha próxima acción</span>
          <input type="date" name="fecha_proxima_accion" value="${esc(op.fecha_proxima_accion || '')}" />
        </label>
        <div class="full">
          ${crmProductoInteresHtml(prodVendibles, selectedProdIds)}
        </div>
        <label class="full">
          <span>Notas</span>
          <textarea name="notas" rows="3">${esc(op.notas || '')}</textarea>
        </label>
        <div class="full actions">
          <button type="submit" class="btn btn-primary">Guardar cambios</button>
        </div>
      </form>
    </div>

    ${(op.utm_source || op.utm_medium || op.utm_campaign || op.campana || op.ctwa_clid) ? `
    <div class="card mb-md">
      <div class="card-header"><h3>Atribución</h3></div>
      <div class="card-body form-grid">
        ${op.utm_source ? `<div><span class="muted">Origen (UTM source)</span><div>${esc(op.utm_source)}</div></div>` : ''}
        ${op.utm_medium ? `<div><span class="muted">Medio (UTM medium)</span><div>${esc(op.utm_medium)}</div></div>` : ''}
        ${op.utm_campaign ? `<div><span class="muted">Campaña (UTM campaign)</span><div>${esc(op.utm_campaign)}</div></div>` : ''}
        ${op.campana ? `<div><span class="muted">Campaña</span><div>${esc(op.campana)}</div></div>` : ''}
        ${op.ctwa_clid ? `<div><span class="muted">Click ID (CTWA)</span><div>${esc(op.ctwa_clid)}</div></div>` : ''}
      </div>
    </div>` : ''}

    <div class="card">
      <div class="card-header">
        <h3>Bitácora de Interacciones (${timeline.length})</h3>
      </div>
      <form id="form-op-interaccion" class="toolbar">
        <select name="canal" class="w-auto">
          <option value="whatsapp">WhatsApp</option>
          <option value="email">Email</option>
          <option value="llamada">Llamada</option>
          <option value="reunion">Reunión</option>
          <option value="nota_interna">Nota interna</option>
        </select>
        <input type="text" name="resumen" required placeholder="Registrar avance, llamado o mensaje..." />
        <button type="submit" class="btn btn-sm btn-primary">Registrar</button>
      </form>
      <div class="card-body">
        <div class="stack">
          ${timeline.length ? timeline.map(it => `
            <div class="card">
              <div class="card-header">
                <strong>${esc(it.canal || 'nota')}</strong>
                <span class="muted">${esc(fmtDateTime(it.created_at))}</span>
              </div>
              <div class="card-body">
                <p>${esc(it.resumen || it.detalle || '')}</p>
              </div>
            </div>
          `).join('') : '<p class="muted">Sin interacciones registradas aún.</p>'}
        </div>
      </div>
    </div>
  `;

  await mountDetailView(root, {
    breadcrumb: { href: '/crm/pipeline', label: 'Pipeline CRM' },
    title: op.titulo,
    subtitle: `Cliente: ${op.contacto_nombre || '-'} · Canal: ${op.origen_canal || 'directo'}`,
    badges: [
      { label: op.etapa, variant: op.etapa === 'Ganado' ? 'ok' : (op.etapa === 'Perdido' ? 'danger' : 'info') },
      { label: `${fmtMoney(op.valor_estimado || 0)} (${op.probabilidad || 0}%)`, variant: 'muted' },
    ],
    actions: [
      ...(op.presupuesto_id ? [{
        label: `Ver Presupuesto: ${op.presupuesto_titulo || `#${op.presupuesto_id}`}`,
        variant: 'secondary',
        onClick: () => navigate(`/presupuestos/${op.presupuesto_id}`),
      }] : [{
        label: 'Convertir a Presupuesto',
        variant: 'primary',
        onClick: async () => {
          try {
            const res = await api(`/api/crm/oportunidades/${op.id}/convertir-presupuesto`, { method: 'POST', body: {} });
            toast('Presupuesto creado desde oportunidad');
            if (res?.presupuesto_id) navigate(`/presupuestos/${res.presupuesto_id}`);
            else renderCrmOportunidadDetalleView(root, id);
          } catch (err) {
            toast(err.message || 'No se pudo convertir', true);
          }
        },
      }]),
      ...(op.etapa === 'Ganado' || op.venta_id ? [] : [{
        label: 'Borrar oportunidad',
        variant: 'danger',
        onClick: async () => {
          const ok = await showConfirmModal(
            `¿Borrar la oportunidad "${op.titulo}"? Se borran también su bitácora y su lista de espera.${op.presupuesto_id ? ' El presupuesto vinculado no se borra.' : ''}`,
            { title: 'Borrar oportunidad', confirmText: 'Borrar oportunidad' },
          );
          if (!ok) return;
          try {
            await api(`/api/crm/oportunidades/${op.id}`, { method: 'DELETE' });
            toast('Oportunidad borrada');
            navigate('/crm/pipeline');
          } catch (err) {
            toast(err.message || 'No se pudo borrar', true);
          }
        },
      }]),
    ],
    meta: {
      entidadTipo: 'crm_oportunidad',
      entidadId: op.id,
      titulo: op.titulo,
      record: op,
    },
    tabs: [
      {
        id: 'resumen',
        label: 'Pipeline y Seguimiento',
        html: renderBody(),
        onMount: (panel) => {
          panel.querySelectorAll('[data-set-etapa]').forEach(btn => {
            btn.addEventListener('click', async () => {
              const target = btn.dataset.setEtapa;
              if (target === op.etapa) return;
              if (target === 'Perdido') {
                const motivo = await showFormModal({
                  title: 'Marcar como Perdido',
                  submitText: 'Confirmar pérdida',
                  initialState: { motivo_perdida: MOTIVOS_PERDIDA[0] },
                  fields: [
                    { name: 'motivo_perdida', label: 'Motivo de pérdida *', type: 'select', options: MOTIVOS_PERDIDA.map(m => ({ value: m, label: m })) },
                  ],
                });
                if (!motivo) return;
                await api(`/api/crm/oportunidades/${op.id}/etapa`, {
                  method: 'POST',
                  body: { etapa: 'Perdido', motivo_perdida: motivo.motivo_perdida },
                });
              } else {
                await api(`/api/crm/oportunidades/${op.id}/etapa`, { method: 'POST', body: { etapa: target } });
              }
              toast(`Etapa actualizada a ${target}`);
              await renderCrmOportunidadDetalleView(root, id);
            });
          });

          bindCrmProductoInteresPicker(panel, {
            productos: prodVendibles,
            seleccionados: selectedProdIds,
            onChange: () => {
              reenfocarBuscador = true;
              panel.querySelector('#form-op-det')?.requestSubmit();
            },
          });

          panel.querySelectorAll('[data-money-input]').forEach(inp => attachMoneyLiveFormat(inp));

          panel.querySelector('#form-op-det')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.currentTarget);
            try {
              await api(`/api/crm/oportunidades/${op.id}`, {
                method: 'PUT',
                body: {
                  titulo: String(fd.get('titulo') || '').trim(),
                  valor_estimado: parseMontoAr(fd.get('valor_estimado') || 0),
                  fecha_cierre_estimada: String(fd.get('fecha_cierre_estimada') || '').trim(),
                  proxima_accion: String(fd.get('proxima_accion') || '').trim(),
                  fecha_proxima_accion: String(fd.get('fecha_proxima_accion') || '').trim(),
                  notas: String(fd.get('notas') || '').trim(),
                  productos_interes_ids: Array.from(selectedProdIds),
                },
              });
              toast('Oportunidad actualizada');
              await renderCrmOportunidadDetalleView(root, id);
              if (reenfocarBuscador) {
                reenfocarBuscador = false;
                root.querySelector('[data-crm-prod-search]')?.focus();
              }
            } catch (err) {
              toast(err.message || 'Error al guardar', true);
            }
          });

          panel.querySelector('#form-op-interaccion')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.currentTarget);
            try {
              await api('/api/crm/interacciones', {
                method: 'POST',
                body: {
                  contacto_id: op.contacto_id,
                  oportunidad_id: op.id,
                  canal: String(fd.get('canal') || 'nota'),
                  direccion: 'saliente',
                  resumen: String(fd.get('resumen') || '').trim(),
                },
              });
              toast('Interacción registrada');
              await renderCrmOportunidadDetalleView(root, id);
            } catch (err) {
              toast(err.message || 'Error al registrar interacción', true);
            }
          });
        },
      },
    ],
  });
}
