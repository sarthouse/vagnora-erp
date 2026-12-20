import { api, toast } from '../../../lib/api.js';
import { CANALES_COMUNICACION } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, cargarConFallback, estadoBadge } from '../../../lib/format.js';
import { mountPageView, renderDataTable, renderGroupedBarsChart, showFormModal } from '../../../lib/engine/index.js';

export async function renderCrmAnalyticsView() {
  const root = document.getElementById('app-view');
  let desde = '';
  let hasta = '';
  let segmentoFilter = '';

  const draw = async () => {
    const qs = new URLSearchParams();
    if (desde) qs.set('desde', desde);
    if (hasta) qs.set('hasta', hasta);
    const data = await api(`/api/crm/analytics?${qs.toString()}`).catch(() => ({
      pipeline: { total_oportunidades: 0, ganadas: 0, perdidas: 0, tasa_conversion_pct: 0, por_etapa: [], motivos_perdida: [] },
      por_canal: [],
      rfm: [],
      resumen_rfm: {},
      comunicaciones: { waitlist_pendientes: 0, waitlist_notificados: 0, outbox_total: 0 },
    }));

    const frt = await api(`/api/crm/analytics/frt?${qs.toString()}`).catch(() => null);
    const { valores: [conversionData, segmentosData, plantillasData], fallos: fallosCrmAdv } = await cargarConFallback([
      () => api(`/api/crm/analytics/conversion-campana?${qs.toString()}`),
      () => api('/api/crm/segmentos'),
      () => api('/api/crm/plantillas-envio'),
    ], [{ por_campana: [] }, [], []]);
    if (fallosCrmAdv > 0) toast('No se pudo cargar toda la información de campañas.', true);

    const rfmRows = segmentoFilter
      ? (data.rfm || []).filter((r) => r.segmento === segmentoFilter)
      : (data.rfm || []);

    mountPageView(root, {
      title: 'Analíticas CRM y Segmentación RFM',
      subtitle: 'Embudo de conversión, Pareto de motivos de pérdida, rendimiento por canal y reactivación de clientes.',
      actions: [
        { label: 'Ir al Pipeline', href: '/crm/pipeline' },
        {
          label: 'Campaña Reactivación',
          primary: true,
          onClick: async () => {
            const vals = await showFormModal({
              title: 'Preparar campaña de reactivación',
              submitLabel: 'Encolar Mensajes',
              fields: [
                {
                  name: 'segmento',
                  label: 'Segmento Objetivo *',
                  type: 'select',
                  value: segmentoFilter || 'En Riesgo',
                  options: ['En Riesgo', 'Inactivo', 'VIP', 'Frecuente', 'Nuevo'].map((s) => ({ value: s, label: `${s} (${data.resumen_rfm?.[s] || 0})` })),
                },
                {
                  name: 'canal',
                  label: 'Canal *',
                  type: 'select',
                  value: CANALES_COMUNICACION.EMAIL_FLUENTCRM,
                  options: Object.values(CANALES_COMUNICACION).map((c) => ({ value: c, label: c })),
                },
                { name: 'asunto', label: 'Asunto *', required: true, value: 'Tenemos novedades para vos' },
                { name: 'mensaje', label: 'Mensaje *', type: 'textarea', rows: 3, full: true, required: true, value: 'Hace tiempo que no nos visitás. Pasá a ver los nuevos ingresos.' },
              ],
            });
            if (!vals) return;
            try {
              const res = await api('/api/crm/analytics/reactivacion', {
                method: 'POST',
                body: JSON.stringify(vals),
              });
              toast(`Campaña encolada: ${res.encolados} en cola, ${res.suprimidos} suprimidos, ${res.deduplicados} duplicados omitidos`);
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
      ],
      kpis: [
        { label: 'Oportunidades', value: String(data.pipeline?.total_oportunidades || 0) },
        { label: 'Tasa Conversión', value: `${data.pipeline?.tasa_conversion_pct || 0}%`, tone: 'ok' },
        { label: 'Clientes En Riesgo', value: String(data.resumen_rfm?.['En Riesgo'] || 0), tone: 'accent' },
        { label: 'Lista Espera Pendiente', value: String(data.comunicaciones?.waitlist_pendientes || 0) },
      ],
      bodyHtml: `
        <div class="card mb-md">
          <div class="card-header">
            <h2>Filtros de Período</h2>
            <div class="flex gap-sm flex-wrap items-center">
              <input type="date" id="crm-an-desde" class="input input-sm" value="${esc(desde)}" />
              <input type="date" id="crm-an-hasta" class="input input-sm" value="${esc(hasta)}" />
              <button type="button" class="btn btn-sm" id="crm-an-apply">Aplicar</button>
            </div>
          </div>
        </div>

        <div class="card mb-md">
          <div class="card-header">
            <h2>Tiempos de primera respuesta</h2>
            <a href="/crm/bandeja" data-link class="btn btn-sm">Ir a la bandeja</a>
          </div>
          <div class="crm-frt-stats muted">
            Sin responder: <strong>${frt?.sin_responder ?? 0}</strong> ·
            FRT promedio: <strong>${frt?.frt_promedio_min ?? 0} min</strong> ·
            Mediana: <strong>${frt?.frt_mediana_min ?? 0} min</strong> ·
            Dentro de SLA (${frt?.sla_minutos ?? 60} min): <strong>${frt?.dentro_sla_pct ?? 100}%</strong>
          </div>
          <div id="crm-frt-chart"></div>
          <div id="crm-frt-table"></div>
        </div>

        <div class="grid-2 mb-md">
          <div class="card">
            <div class="card-header"><h2>Ventas Confirmadas por Canal</h2></div>
            <div id="crm-an-canales"></div>
          </div>
          <div class="card">
            <div class="card-header"><h2>Motivos de Pérdida</h2></div>
            <div id="crm-an-motivos"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2>Segmentación RFM de Clientes (${rfmRows.length})</h2>
            <select id="crm-an-seg" class="input input-sm">
              <option value="">Todos los segmentos</option>
              ${['VIP', 'Frecuente', 'Nuevo', 'En Riesgo', 'Inactivo'].map((s) => `<option value="${esc(s)}" ${segmentoFilter === s ? 'selected' : ''}>${esc(s)} (${data.resumen_rfm?.[s] || 0})</option>`).join('')}
            </select>
          </div>
          <div id="crm-an-rfm"></div>
        </div>

        <div class="card mb-md">
          <div class="card-header"><h2>Conversión por campaña</h2></div>
          <div id="crm-an-conversion"></div>
        </div>

        <div class="grid-2 mb-md">
          <div class="card">
            <div class="card-header">
              <h2>Segmentos guardados</h2>
              <button type="button" class="btn btn-sm btn-primary" id="crm-new-segmento">+ Nuevo segmento</button>
            </div>
            <div id="crm-segmentos-table"></div>
          </div>
          <div class="card">
            <div class="card-header">
              <h2>Plantillas / envíos programados</h2>
              <button type="button" class="btn btn-sm btn-primary" id="crm-new-plantilla">+ Nueva plantilla</button>
            </div>
            <div id="crm-plantillas-table"></div>
          </div>
        </div>
      `,
      onAfterMount: () => {
        renderDataTable(root.querySelector('#crm-an-conversion'), {
          rows: conversionData?.por_campana || [],
          emptyText: 'Sin campañas en el período.',
          columns: [
            { label: 'Campaña / origen', render: (r) => esc(r.campana || '—') },
            { label: 'Leads', align: 'right', render: (r) => esc(r.leads) },
            { label: 'Ganados', align: 'right', render: (r) => esc(r.ganados) },
            { label: 'Monto ganado', align: 'right', render: (r) => fmtMoney(r.monto_ganado) },
            { label: 'Conversión %', align: 'right', render: (r) => esc(`${r.tasa_conversion_pct ?? 0}%`) },
          ],
        });
        renderDataTable(root.querySelector('#crm-segmentos-table'), {
          rows: segmentosData || [],
          emptyText: 'Sin segmentos guardados.',
          columns: [
            { label: 'Nombre', render: (r) => `<strong>${esc(r.nombre || '—')}</strong>` },
            { label: 'Filtros', render: (r) => esc(r.filtros_json || '—') },
          ],
        });
        renderDataTable(root.querySelector('#crm-plantillas-table'), {
          rows: plantillasData || [],
          emptyText: 'Sin plantillas de envío.',
          columns: [
            { label: 'Nombre', render: (r) => `<strong>${esc(r.nombre || '—')}</strong>` },
            { label: 'Canal', render: (r) => esc(r.canal || '—') },
            { label: 'Programada', render: (r) => esc(r.programado_en || '—') },
            { label: 'Estado', render: (r) => estadoBadge(r.estado) },
          ],
        });
        root.querySelector('#crm-new-segmento')?.addEventListener('click', async () => {
          const vals = await showFormModal({
            title: 'Nuevo segmento',
            submitLabel: 'Crear segmento',
            fields: [
              { name: 'nombre', label: 'Nombre *', required: true, full: true },
              { name: 'filtros_json', label: 'Filtros (JSON)', placeholder: '{"categoria":"VIP"}', full: true },
            ],
          });
          if (!vals) return;
          try { await api('/api/crm/segmentos', { method: 'POST', body: { nombre: vals.nombre, filtros_json: vals.filtros_json || '{}' } }); toast('Segmento creado'); await draw(); }
          catch (err) { toast(err.message, true); }
        });
        root.querySelector('#crm-new-plantilla')?.addEventListener('click', async () => {
          const vals = await showFormModal({
            title: 'Nueva plantilla de envío',
            submitLabel: 'Guardar plantilla',
            fields: [
              { name: 'nombre', label: 'Nombre *', required: true, full: true },
              { name: 'canal', label: 'Canal', type: 'select', value: 'email', options: [{ value: 'email', label: 'Email' }, { value: 'whatsapp', label: 'WhatsApp' }] },
              { name: 'asunto', label: 'Asunto', full: true },
              { name: 'cuerpo', label: 'Cuerpo', type: 'textarea', full: true },
              { name: 'programado_en', label: 'Programar para (fecha y hora)', type: 'datetime-local' },
            ],
          });
          if (!vals) return;
          try { await api('/api/crm/plantillas-envio', { method: 'POST', body: { nombre: vals.nombre, canal: vals.canal, asunto: vals.asunto || '', cuerpo: vals.cuerpo || '', programado_en: vals.programado_en || '' } }); toast('Plantilla guardada'); await draw(); }
          catch (err) { toast(err.message, true); }
        });
        root.querySelector('#crm-an-apply')?.addEventListener('click', () => {
          desde = root.querySelector('#crm-an-desde')?.value || '';
          hasta = root.querySelector('#crm-an-hasta')?.value || '';
          draw();
        });
        root.querySelector('#crm-an-seg')?.addEventListener('change', (ev) => {
          segmentoFilter = ev.target.value || '';
          draw();
        });

        renderGroupedBarsChart(root.querySelector('#crm-frt-chart'), {
          bare: true,
          title: 'Volumen y sin responder por canal',
          series: [
            { key: 'conversaciones', label: 'Conversaciones', color: 'var(--chart-1)' },
            { key: 'sin_responder', label: 'Sin responder', color: 'var(--chart-2)' },
          ],
          groups: (frt?.por_canal || []).map((r) => ({ label: r.canal, values: [r.conversaciones || 0, r.sin_responder || 0] })),
          emptyText: 'Sin conversaciones en el período.',
        });

        renderDataTable(root.querySelector('#crm-frt-table'), {
          rows: frt?.por_canal || [],
          emptyText: 'Sin conversaciones en el período.',
          columns: [
            { label: 'Canal', render: (r) => `<code>${esc(r.canal)}</code>` },
            { label: 'Conversaciones', align: 'right', render: (r) => String(r.conversaciones) },
            { label: 'Sin responder', align: 'right', render: (r) => String(r.sin_responder) },
            { label: 'FRT promedio (min)', align: 'right', render: (r) => String(r.frt_promedio_min ?? 0) },
          ],
        });

        renderDataTable(root.querySelector('#crm-an-canales'), {
          rows: data.por_canal || [],
          emptyText: 'Sin ventas confirmadas en el período.',
          columns: [
            { label: 'Canal', render: (r) => `<code>${esc(r.canal)}</code>` },
            { label: 'Ventas', align: 'right', render: (r) => String(r.cantidad) },
            { label: 'Total', align: 'right', render: (r) => `<strong>${fmtMoney(r.total)}</strong>` },
            { label: 'Ticket Prom.', align: 'right', render: (r) => fmtMoney(r.ticket_promedio) },
          ],
        });

        renderDataTable(root.querySelector('#crm-an-motivos'), {
          rows: data.pipeline?.motivos_perdida || [],
          emptyText: 'Sin oportunidades perdidas en el período.',
          columns: [
            { label: 'Motivo', render: (r) => `<strong>${esc(r.motivo)}</strong>` },
            { label: 'Cantidad', align: 'right', render: (r) => String(r.cantidad) },
            { label: 'Valor Perdido', align: 'right', render: (r) => fmtMoney(r.valor_perdido) },
          ],
        });

        renderDataTable(root.querySelector('#crm-an-rfm'), {
          rows: rfmRows,
          emptyText: 'Sin clientes con ventas confirmadas.',
          columns: [
            { label: 'Cliente', render: (r) => `<a href="/contactos/${r.contacto_id}" data-link class="link-primary">${esc(r.nombre)}</a>` },
            { label: 'Segmento', render: (r) => `<span class="badge ${r.segmento === 'VIP' || r.segmento === 'Frecuente' ? 'badge-ok' : (r.segmento === 'En Riesgo' ? 'badge-danger' : 'badge-muted')}">${esc(r.segmento)}</span>` },
            { label: 'Recencia (días)', align: 'right', render: (r) => String(r.recencia_dias) },
            { label: 'Frecuencia', align: 'right', render: (r) => String(r.frecuencia) },
            { label: 'Monto Histórico', align: 'right', render: (r) => `<strong>${fmtMoney(r.monto)}</strong>` },
          ],
        });
      },
    });
  };

  await draw();
}
