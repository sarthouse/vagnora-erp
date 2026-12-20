import { api, toast } from '../../../lib/api.js';
import { ESTADOS_HITO_ESCROW, ESTADOS_COMUNICACION_OFICIAL, ESTADOS_DILIGENCIA_ITEM } from '../../../lib/ssotConstants.js';
import { cargarConFallback, esc, estadoBadge, fmtDate, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal, showConfirmModal } from '../../../lib/engine/index.js';

export async function renderEopView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const draw = async () => {
    const { valores: [hitos, declaraciones, diligencias, comunicaciones], fallos } = await cargarConFallback([
      () => api('/api/eop/hitos'),
      () => api('/api/eop/declaraciones'),
      () => api('/api/eop/talleres-diligencia'),
      () => api('/api/eop/comunicaciones'),
    ], [[], [], [], []]);
    const listaHitos = Array.isArray(hitos) ? hitos : [];
    const listaDecl = Array.isArray(declaraciones) ? declaraciones : [];
    const listaDil = Array.isArray(diligencias) ? diligencias : [];
    const listaCom = Array.isArray(comunicaciones) ? comunicaciones : [];

    mountPageView(root, {
      title: 'Órdenes firmadas y fiduciario (e-OP)',
      subtitle: fallos ? 'Algunos datos no pudieron cargarse. Revisá la conexión y recargá la pantalla.' : 'Escrow por hitos del facón: se deposita, queda listo al recepcionar la etapa y se libera (a mano o por silencio positivo).',
      kpis: [
        { label: 'Hitos depositados', value: String(listaHitos.filter((h) => h.estado === ESTADOS_HITO_ESCROW.DEPOSITADO).length) },
        { label: 'Listos para liberar', value: String(listaHitos.filter((h) => h.estado === ESTADOS_HITO_ESCROW.LISTO).length) },
        { label: 'Liberado total', value: fmtMoney(listaHitos.filter((h) => h.estado === ESTADOS_HITO_ESCROW.LIBERADO).reduce((s, h) => s + Number(h.monto || 0), 0)) },
      ],
      tabs: [
        {
          id: 'hitos',
          label: 'Hitos de escrow',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Hitos del facón</h2><span class="muted text-sm">Al liberar se genera el pago al taller en borrador para Tesorería.</span></div>
                <button type="button" class="btn btn-sm btn-primary" id="btn-eop-generar">+ Generar desde orden</button>
                <button type="button" class="btn btn-sm" id="btn-eop-timelocks">Procesar timelocks</button>
              </div>
              <div id="eop-hitos-table"></div>
            </div>`,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#eop-hitos-table'), {
              rows: listaHitos,
              emptyText: 'Sin hitos. Generá los de una orden con etapas de taller.',
              columns: [
                { label: 'Orden', render: (h) => esc(h.orden_codigo || `#${h.orden_id}`) },
                { label: 'Etapa', render: (h) => esc(h.etapa_nombre || '-') },
                { label: 'Taller', render: (h) => esc(h.taller_nombre || '-') },
                { label: 'Monto', align: 'right', render: (h) => fmtMoney(h.monto) },
                { label: 'Vencimiento', render: (h) => fmtDate(h.fecha_vencimiento) },
                { label: 'Estado', render: (h) => `${estadoBadge(h.estado)}${Number(h.silencio_positivo) === 1 ? ' <span class="badge badge-info">Silencio positivo</span>' : ''}` },
                {
                  label: '',
                  render: (h) => {
                    if (h.estado === ESTADOS_HITO_ESCROW.PENDIENTE) return `<div class="actions">${renderActionBtn({ icon: 'receive', title: 'Depositar hito', attrs: { 'data-eop-depositar': h.id } })}</div>`;
                    if (h.estado === ESTADOS_HITO_ESCROW.DEPOSITADO || h.estado === ESTADOS_HITO_ESCROW.LISTO) return `<div class="actions">${renderActionBtn({ icon: 'confirm', title: 'Liberar hito (genera pago en borrador)', variant: 'primary', attrs: { 'data-eop-liberar': h.id } })}</div>`;
                    return '';
                  },
                },
              ],
            });
            panel.querySelector('#btn-eop-generar')?.addEventListener('click', async () => {
              const vals = await showFormModal({
                title: 'Generar hitos desde una orden',
                submitLabel: 'Generar',
                fields: [
                  { name: 'orden_id', label: 'ID de la orden *', type: 'number', required: true, min: '1' },
                ],
              });
              if (!vals?.orden_id) return;
              try {
                const creados = await api(`/api/eop/ordenes/${Number(vals.orden_id)}/hitos/generar`, { method: 'POST', body: { depositar: true } });
                toast(`Hitos generados: ${(creados || []).length}`);
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelector('#btn-eop-timelocks')?.addEventListener('click', async () => {
              try {
                const r = await api('/api/eop/timelocks/procesar', { method: 'POST', body: {} });
                toast(`Timelocks procesados: ${r.procesados || 0}`);
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelectorAll('[data-eop-depositar]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                try { await api(`/api/eop/hitos/${btn.dataset.eopDepositar}/depositar`, { method: 'POST', body: {} }); toast('Hito depositado'); await draw(); }
                catch (err) { toast(err.message, true); }
              });
            });
            panel.querySelectorAll('[data-eop-liberar]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                if (!(await showConfirmModal('¿Liberar el hito y generar el pago al taller en borrador?'))) return;
                try { await api(`/api/eop/hitos/${btn.dataset.eopLiberar}/liberar`, { method: 'POST', body: { generar_pago: true } }); toast('Hito liberado'); await draw(); }
                catch (err) { toast(err.message, true); }
              });
            });
          },
        },
        {
          id: 'declaraciones',
          label: 'Declaraciones del taller',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Declaraciones de avance</h2><span class="muted text-sm">Lo que el taller declara desde el portal; se confirma al recepcionar la etapa.</span></div>
              </div>
              <div id="eop-decl-table"></div>
            </div>`,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#eop-decl-table'), {
              rows: listaDecl,
              emptyText: 'Sin declaraciones cargadas.',
              columns: [
                { label: 'Orden', render: (d) => `#${d.orden_id}` },
                { label: 'Cantidad', align: 'right', render: (d) => esc(String(d.cantidad)) },
                { label: 'Estado', render: (d) => estadoBadge(d.estado) },
                { label: 'Notas', render: (d) => esc(d.notas || '-') },
              ],
            });
          },
        },
        {
          id: 'diligencia',
          label: 'Diligencia de talleres',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Certificado de diligencia</h2><span class="muted text-sm">F.931, ART, bancarización y constancias, con vencimientos en el calendario.</span></div>
                <button type="button" class="btn btn-sm btn-primary" id="btn-eop-nueva-diligencia">+ Nueva verificación</button>
              </div>
              <div id="eop-dil-table"></div>
            </div>`,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#eop-dil-table'), {
              rows: listaDil,
              emptyText: 'Sin verificaciones. Creá la primera desde una orden de taller.',
              columns: [
                { label: 'Taller', render: (d) => esc(d.contacto_nombre || `Contacto #${d.contacto_id}`) },
                { label: 'Ítems listos', render: (d) => `${(d.items || []).filter((i) => i.estado === ESTADOS_DILIGENCIA_ITEM.LISTO).length}/${(d.items || []).length}` },
                { label: 'Estado', render: (d) => estadoBadge(d.estado_certificado || d.estado) },
                { label: '', render: (d) => `<div class="actions">${renderActionBtn({ icon: 'check', title: 'Marcar verificación vigente', attrs: { 'data-eop-dil-revisar': d.contacto_id } })}</div>` },
              ],
            });
            panel.querySelector('#btn-eop-nueva-diligencia')?.addEventListener('click', async () => {
              const talleres = await api('/api/contactos?es_taller=1').catch(() => []);
              const vals = await showFormModal({
                title: 'Nueva verificación de taller',
                submitLabel: 'Crear checklist',
                fields: [
                  { name: 'contacto_id', label: 'Taller *', type: 'combobox', required: true, items: (Array.isArray(talleres) ? talleres : []).map((t) => ({ value: String(t.id), label: t.nombre })) },
                ],
              });
              if (!vals?.contacto_id) return;
              try {
                await api(`/api/eop/talleres/${Number(vals.contacto_id)}/diligencia/asegurar`, { method: 'POST', body: {} });
                toast('Checklist de diligencia creado');
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelectorAll('[data-eop-dil-revisar]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                try { await api(`/api/eop/talleres/${btn.dataset.eopDilRevisar}/diligencia/asegurar`, { method: 'POST', body: {} }); toast('Verificación actualizada'); await draw(); }
                catch (err) { toast(err.message, true); }
              });
            });
          },
        },
        {
          id: 'comunicaciones',
          label: 'Comunicaciones',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Comunicaciones oficiales</h2><span class="muted text-sm">Notas selladas con acuse del taller: sin acuse en plazo quedan vencidas.</span></div>
                <button type="button" class="btn btn-sm btn-primary" id="btn-eop-nueva-comunicacion">+ Nueva comunicación</button>
              </div>
              <div id="eop-com-table"></div>
            </div>`,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#eop-com-table'), {
              rows: listaCom,
              emptyText: 'Sin comunicaciones enviadas.',
              columns: [
                { label: 'Destinatario', render: (c) => esc(c.contacto_nombre || `Contacto #${c.contacto_id}`) },
                { label: 'Asunto', render: (c) => esc(c.asunto) },
                { label: 'Enviada', render: (c) => fmtDate(c.enviada_en) },
                { label: 'Estado', render: (c) => estadoBadge(c.estado) },
                { label: '', render: (c) => c.estado === ESTADOS_COMUNICACION_OFICIAL.ENVIADA ? `<div class="actions">${renderActionBtn({ icon: 'confirm', title: 'Registrar acuse de recibo', attrs: { 'data-eop-com-acusar': c.id } })}</div>` : '' },
              ],
            });
            panel.querySelector('#btn-eop-nueva-comunicacion')?.addEventListener('click', async () => {
              const talleres = await api('/api/contactos?es_taller=1').catch(() => []);
              const vals = await showFormModal({
                title: 'Nueva comunicación oficial',
                submitLabel: 'Enviar y sellar',
                fields: [
                  { name: 'contacto_id', label: 'Destinatario *', type: 'combobox', required: true, items: (Array.isArray(talleres) ? talleres : []).map((t) => ({ value: String(t.id), label: t.nombre })) },
                  { name: 'asunto', label: 'Asunto *', required: true, full: true },
                  { name: 'cuerpo', label: 'Texto *', type: 'textarea', required: true, full: true },
                  { name: 'plazo_horas', label: 'Plazo de acuse (horas)', type: 'number', min: '1', value: '48' },
                ],
              });
              if (!vals?.asunto) return;
              try {
                await api('/api/eop/comunicaciones', { method: 'POST', body: { contacto_id: Number(vals.contacto_id), asunto: vals.asunto, cuerpo: vals.cuerpo, plazo_horas: Number(vals.plazo_horas || 48) } });
                toast('Comunicación enviada y sellada');
                await draw();
              } catch (err) { toast(err.message, true); }
            });
            panel.querySelectorAll('[data-eop-com-acusar]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                try { await api(`/api/eop/comunicaciones/${btn.dataset.eopComAcusar}/acusar`, { method: 'POST', body: {} }); toast('Acuse registrado'); await draw(); }
                catch (err) { toast(err.message, true); }
              });
            });
          },
        },
      ],
    });
  };

  await draw();
}
