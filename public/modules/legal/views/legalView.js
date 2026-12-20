import { api, apiBlob, toast } from '../../../lib/api.js';
import { esc, fmtDate, estadoBadge, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal } from '../../../lib/engine/index.js';

export async function renderLegalView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const { valores: [sociedades, expedientes, documentos, dfes, intimaciones, planes], fallos } = await cargarConFallback([
    () => api('/api/legal/sociedades'),
    () => api('/api/legal/expedientes'),
    () => api('/api/legal/documentos'),
    () => api('/api/legal/dfe'),
    () => api('/api/legal/intimaciones'),
    () => api('/api/legal/planes-pago'),
  ], [[], [], [], [], [], []]);
  if (fallos > 0) toast('No se pudo cargar toda la información legal.', true);

  const nuevaSociedad = async () => {
    const vals = await showFormModal({
      title: 'Nueva sociedad',
      submitLabel: 'Crear sociedad',
      fields: [
        { name: 'denominacion', label: 'Denominación *', required: true, full: true },
        { name: 'cuit', label: 'CUIT' },
        { name: 'tipo', label: 'Tipo', type: 'select', value: 'SAS', options: ['SAS', 'SRL', 'SA', 'Cooperativa', 'Otra'].map((v) => ({ value: v, label: v })) },
        { name: 'fecha_constitucion', label: 'Fecha de constitución', type: 'date' },
        { name: 'fecha_vencimiento_mandatos', label: 'Vencimiento de mandatos', type: 'date' },
        { name: 'observaciones', label: 'Observaciones', type: 'textarea', full: true },
      ],
    });
    if (!vals) return;
    try {
      await api('/api/legal/sociedades', { method: 'POST', body: vals });
      toast('Sociedad creada');
      await renderLegalView();
    } catch (err) { toast(err.message, true); }
  };

  const nuevoExpediente = async () => {
    const vals = await showFormModal({
      title: 'Nuevo expediente',
      submitLabel: 'Crear expediente',
      fields: [
        { name: 'caratula', label: 'Carátula *', required: true, full: true },
        { name: 'juzgado', label: 'Juzgado / Tribunal' },
        { name: 'numero_causa', label: 'N.º de causa' },
        { name: 'tipo', label: 'Tipo', type: 'select', value: 'juicio', options: [
          { value: 'juicio', label: 'Juicio' }, { value: 'concurso', label: 'Concurso' },
          { value: 'quiebra', label: 'Quiebra' }, { value: 'administrativo', label: 'Administrativo' },
          { value: 'otro', label: 'Otro' },
        ] },
        { name: 'abogado_responsable', label: 'Abogado responsable' },
        { name: 'fecha_inicio', label: 'Fecha de inicio', type: 'date' },
        { name: 'proximo_vencimiento', label: 'Próximo vencimiento', type: 'date' },
        { name: 'resumen', label: 'Resumen', type: 'textarea', full: true },
      ],
    });
    if (!vals) return;
    try {
      await api('/api/legal/expedientes', { method: 'POST', body: vals });
      toast('Expediente creado');
      await renderLegalView();
    } catch (err) { toast(err.message, true); }
  };

  const nuevoDocumento = async () => {
    const vals = await showFormModal({
      title: 'Nuevo documento cifrado',
      submitLabel: 'Guardar cifrado',
      fields: [
        { name: 'titulo', label: 'Título *', required: true, full: true },
        { name: 'tipo', label: 'Tipo', type: 'select', value: 'otro', options: [
          { value: 'estatuto', label: 'Estatuto' }, { value: 'acta', label: 'Acta' },
          { value: 'contrato', label: 'Contrato' }, { value: 'presentacion', label: 'Presentación' },
          { value: 'otro', label: 'Otro' },
        ] },
        { name: 'sociedad_id', label: 'Sociedad', type: 'select', value: '', options: [{ value: '', label: 'Sin sociedad' }, ...(sociedades || []).map((s) => ({ value: String(s.id), label: s.denominacion }))] },
        { name: 'expediente_id', label: 'Expediente', type: 'select', value: '', options: [{ value: '', label: 'Sin expediente' }, ...(expedientes || []).map((e) => ({ value: String(e.id), label: `${e.codigo} · ${e.caratula}` }))] },
        { name: 'contenido_base64', label: 'Contenido (texto o base64 del archivo)', type: 'textarea', full: true },
        { name: 'es_privado', label: 'Documento privado (requiere permiso legal.privado)', type: 'checkbox' },
      ],
    });
    if (!vals) return;
    try {
      const esB64 = /^[A-Za-z0-9+/=\s]+$/.test(vals.contenido_base64 || '') && (vals.contenido_base64 || '').length > 40;
      await api('/api/legal/documentos', {
        method: 'POST',
        body: {
          titulo: vals.titulo,
          tipo: vals.tipo,
          sociedad_id: vals.sociedad_id ? Number(vals.sociedad_id) : null,
          expediente_id: vals.expediente_id ? Number(vals.expediente_id) : null,
          contenido_base64: esB64 ? vals.contenido_base64 : btoa(unescape(encodeURIComponent(vals.contenido_base64 || ''))),
          archivo_nombre: vals.titulo,
          es_privado: vals.es_privado ? 1 : 0,
        },
      });
      toast('Documento guardado cifrado');
      await renderLegalView();
    } catch (err) { toast(err.message, true); }
  };

  mountPageView(root, {
    title: 'Legal y Bóveda Documental',
    subtitle: 'Sociedades, expedientes judiciales y documentos privados cifrados.',
    actions: [
      { label: '+ Nuevo documento', onClick: nuevoDocumento },
      { label: '+ Nuevo expediente', onClick: nuevoExpediente },
      { label: '+ Nueva sociedad', primary: true, onClick: nuevaSociedad },
    ],
    tabs: [
      {
        id: 'sociedades',
        label: 'Sociedades',
        badge: (sociedades || []).length,
        html: '<div class="card"><div id="legal-sociedades-table"></div></div>',
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#legal-sociedades-table'), {
            rows: sociedades || [],
            emptyText: 'Sin sociedades cargadas.',
            columns: [
              { label: 'Denominación', render: (s) => `<strong>${esc(s.denominacion || '—')}</strong>` },
              { label: 'CUIT', render: (s) => esc(s.cuit || '—') },
              { label: 'Tipo', render: (s) => esc(s.tipo || '—') },
              { label: 'Mandatos vence', render: (s) => (s.fecha_vencimiento_mandatos ? fmtDate(s.fecha_vencimiento_mandatos) : '-') },
              { label: 'Estado', render: (s) => estadoBadge(Number(s.activa) === 1 ? 'Activa' : 'Inactiva') },
            ],
          });
        },
      },
      {
        id: 'expedientes',
        label: 'Expedientes',
        badge: (expedientes || []).length,
        html: '<div class="card"><div id="legal-expedientes-table"></div></div>',
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#legal-expedientes-table'), {
            rows: expedientes || [],
            emptyText: 'Sin expedientes cargados.',
            columns: [
              { label: 'Código', render: (e) => esc(e.codigo || `#${e.id}`) },
              { label: 'Carátula', render: (e) => `<strong>${esc(e.caratula || '—')}</strong>` },
              { label: 'Juzgado', render: (e) => esc(e.juzgado || '—') },
              { label: 'Tipo', render: (e) => esc(e.tipo || '—') },
              { label: 'Estado', render: (e) => estadoBadge(e.estado) },
              { label: 'Próx. vencimiento', render: (e) => (e.proximo_vencimiento ? fmtDate(e.proximo_vencimiento) : '-') },
            ],
          });
        },
      },
      {
        id: 'documentos',
        label: 'Documentos',
        badge: (documentos || []).length,
        html: '<div class="card mb-md"><div class="card-body"><p class="muted text-sm">Los archivos se guardan cifrados en el servidor y se descifran solo al descargar. Los marcados privados exigen el permiso legal.privado o un acceso explícito.</p></div></div><div class="card"><div id="legal-documentos-table"></div></div>',
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#legal-documentos-table'), {
            rows: documentos || [],
            emptyText: 'Sin documentos cargados.',
            columns: [
              { label: 'Título', render: (d) => `<strong>${esc(d.titulo || '—')}</strong>` },
              { label: 'Tipo', render: (d) => esc(d.tipo || '—') },
              { label: 'Privado', render: (d) => Number(d.es_privado) === 1 ? '<span class="badge badge-warn">Privado</span>' : '<span class="badge badge-muted">General</span>' },
              { label: 'SHA-256', render: (d) => esc(String(d.sha256 || '').slice(0, 12) + '…') },
              { label: '', align: 'right', render: (d) => `<button type="button" class="btn btn-sm" data-legal-descargar="${d.id}">Descargar</button>` },
            ],
          });
          panel.querySelectorAll('[data-legal-descargar]').forEach((btn) => btn.addEventListener('click', async () => {
            try {
              const blob = await apiBlob(`/api/legal/documentos/${btn.dataset.legalDescargar}/descargar`);
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `documento-${btn.dataset.legalDescargar}`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (err) { toast(err.message, true); }
          }));
        },
      },
      {
        id: 'dfe-intimaciones',
        label: 'DFE e Intimaciones',
        badge: (intimaciones || []).filter(i => !['Respondida', 'Cerrada'].includes(i.estado)).length,
        html: `
          <div class="card mb-md">
            <div class="card-header"><div><h2>Domicilios Fiscales Electrónicos</h2></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-dfe">+ Nuevo DFE</button></div>
            <div id="legal-dfe-table"></div>
          </div>
          <div class="card">
            <div class="card-header"><div><h2>Intimaciones y notificaciones</h2></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-intimacion">+ Nueva intimación</button></div>
            <div id="legal-intimaciones-table"></div>
          </div>
        `,
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#legal-dfe-table'), {
            rows: dfes || [],
            emptyText: 'Sin domicilios fiscales electrónicos registrados.',
            columns: [
              { label: 'Organismo', render: (d) => esc(d.organismo || '—') },
              { label: 'CUIT', render: (d) => esc(d.cuit || '—') },
              { label: 'Correo vinculado', render: (d) => esc(d.correo_vinculado || '—') },
              { label: 'Última revisión', render: (d) => (d.ultima_revision_en ? fmtDate(d.ultima_revision_en) : '-') },
              { label: 'Cada (días)', align: 'right', render: (d) => esc(d.frecuencia_revision_dias ?? 7) },
              { label: 'Estado', render: (d) => estadoBadge(d.estado) },
              { label: '', align: 'right', render: (d) => `<button type="button" class="btn btn-sm" data-dfe-hoy="${d.id}">Marcar revisado hoy</button>` },
            ],
          });
          renderDataTable(panel.querySelector('#legal-intimaciones-table'), {
            rows: intimaciones || [],
            emptyText: 'Sin intimaciones registradas.',
            columns: [
              { label: 'Organismo', render: (i) => esc(i.organismo || '—') },
              { label: 'Actuación', render: (i) => esc(i.numero_actuacion || '—') },
              { label: 'Tipo', render: (i) => esc(i.tipo || '—') },
              { label: 'Notificado', render: (i) => (i.fecha_notificacion ? fmtDate(i.fecha_notificacion) : '-') },
              { label: 'Vence', render: (i) => (i.fecha_vencimiento ? fmtDate(i.fecha_vencimiento) : '-') },
              { label: 'Estado', render: (i) => estadoBadge(i.estado) },
              { label: 'Resumen', render: (i) => esc(i.resumen || '—') },
            ],
          });
          panel.querySelectorAll('[data-dfe-hoy]').forEach((btn) => btn.addEventListener('click', async () => {
            try {
              await api(`/api/legal/dfe/${btn.dataset.dfeHoy}/revisado-hoy`, { method: 'POST', body: {} });
              toast('DFE marcado como revisado hoy');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          }));
          panel.querySelector('#legal-new-dfe')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nuevo domicilio fiscal electrónico',
              submitLabel: 'Crear DFE',
              fields: [
                { name: 'organismo', label: 'Organismo', type: 'select', value: 'ARCA', options: ['ARCA', 'ARBA', 'AGIP', 'Municipal', 'Otro'].map((v) => ({ value: v, label: v })) },
                { name: 'cuit', label: 'CUIT' },
                { name: 'correo_vinculado', label: 'Correo vinculado' },
                { name: 'sociedad_id', label: 'Sociedad', type: 'select', value: '', options: [{ value: '', label: 'Sin sociedad' }, ...(sociedades || []).map((x) => ({ value: String(x.id), label: x.denominacion }))] },
                { name: 'frecuencia_revision_dias', label: 'Revisar cada (días)', type: 'number', value: 7, min: 1 },
                { name: 'ultima_revision_en', label: 'Última revisión', type: 'date' },
                { name: 'observaciones', label: 'Observaciones', type: 'textarea', full: true },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/dfe', { method: 'POST', body: { ...vals, sociedad_id: vals.sociedad_id ? Number(vals.sociedad_id) : null, frecuencia_revision_dias: Number(vals.frecuencia_revision_dias) || 7 } });
              toast('DFE creado');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          });
          panel.querySelector('#legal-new-intimacion')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nueva intimación',
              submitLabel: 'Crear intimación',
              fields: [
                { name: 'organismo', label: 'Organismo', type: 'select', value: 'ARCA', options: ['ARCA', 'ARBA', 'AGIP', 'Municipal', 'Otro'].map((v) => ({ value: v, label: v })) },
                { name: 'numero_actuacion', label: 'N.º de actuación' },
                { name: 'tipo', label: 'Tipo', type: 'select', value: 'intimacion', options: [
                  { value: 'intimacion', label: 'Intimación' }, { value: 'requerimiento', label: 'Requerimiento' },
                  { value: 'notificacion_dfe', label: 'Notificación DFE' }, { value: 'embargo', label: 'Embargo' },
                  { value: 'otro', label: 'Otro' },
                ] },
                { name: 'fecha_notificacion', label: 'Fecha de notificación *', type: 'date', required: true },
                { name: 'plazo_dias_habiles', label: 'Plazo (días hábiles)', type: 'number', min: 0 },
                { name: 'fecha_vencimiento', label: 'Fecha de vencimiento', type: 'date' },
                { name: 'dfe_id', label: 'DFE relacionado', type: 'select', value: '', options: [{ value: '', label: 'Sin DFE' }, ...(dfes || []).map((x) => ({ value: String(x.id), label: `${x.organismo} · ${x.cuit}` }))] },
                { name: 'resumen', label: 'Resumen', type: 'textarea', full: true },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/intimaciones', { method: 'POST', body: { ...vals, dfe_id: vals.dfe_id ? Number(vals.dfe_id) : null, plazo_dias_habiles: vals.plazo_dias_habiles ? Number(vals.plazo_dias_habiles) : null } });
              toast('Intimación registrada');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          });
        },
      },
      {
        id: 'planes-pago',
        label: 'Planes de pago ARCA',
        badge: (planes || []).length,
        html: `
          <div class="card mb-md">
            <div class="card-header"><div><h2>Planes de pago</h2></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-plan">+ Nuevo plan</button></div>
            <div id="legal-planes-table"></div>
          </div>
          <div class="card"><div id="legal-cuotas-host"><p class="muted">Seleccioná un plan para ver sus cuotas.</p></div></div>
        `,
        onMount: (panel) => {
          const verCuotas = async (planId) => {
            const plan = await api(`/api/legal/planes-pago/${planId}`).catch(() => null);
            const host = panel.querySelector('#legal-cuotas-host');
            if (!plan) { host.innerHTML = '<p class="muted">No se pudo cargar el plan.</p>'; return; }
            host.innerHTML = `<div class="card-header"><h2>Cuotas — ${esc(plan.numero_plan || plan.tributo || `#${plan.id}`)}</h2></div><div id="legal-cuotas-table"></div>`;
            renderDataTable(host.querySelector('#legal-cuotas-table'), {
              rows: plan.cuotas || [],
              emptyText: 'Este plan no tiene cuotas.',
              columns: [
                { label: 'N.º', align: 'right', render: (c) => esc(c.numero_cuota) },
                { label: 'Vence', render: (c) => (c.fecha_vencimiento ? fmtDate(c.fecha_vencimiento) : '-') },
                { label: 'Monto', align: 'right', render: (c) => esc(c.monto_total) },
                { label: 'Estado', render: (c) => estadoBadge(c.estado) },
                { label: 'Pago', render: (c) => (c.fecha_pago ? fmtDate(c.fecha_pago) : '-') },
                { label: '', align: 'right', render: (c) => c.estado === 'Pagada' ? '' : `<button type="button" class="btn btn-sm btn-primary" data-cuota-pagar="${c.id}">Marcar pagada</button>` },
              ],
            });
            host.querySelectorAll('[data-cuota-pagar]').forEach((btn) => btn.addEventListener('click', async () => {
              try {
                await api(`/api/legal/planes-pago/${planId}/cuotas/${btn.dataset.cuotaPagar}/pagar`, { method: 'POST', body: {} });
                toast('Cuota marcada como pagada');
                await renderLegalView();
              } catch (err) { toast(err.message, true); }
            }));
          };
          renderDataTable(panel.querySelector('#legal-planes-table'), {
            rows: planes || [],
            emptyText: 'Sin planes de pago registrados.',
            columns: [
              { label: 'Plan', render: (p) => `<strong>${esc(p.numero_plan || `#${p.id}`)}</strong>` },
              { label: 'Organismo', render: (p) => esc(p.organismo || '—') },
              { label: 'Tributo', render: (p) => esc(p.tributo || '—') },
              { label: 'Monto total', align: 'right', render: (p) => esc(p.monto_total) },
              { label: 'Cuotas', align: 'right', render: (p) => esc(p.cantidad_cuotas) },
              { label: 'Alias CBU', render: (p) => esc(p.cbu_alias || '—') },
              { label: 'Estado', render: (p) => estadoBadge(p.estado) },
              { label: '', align: 'right', render: (p) => `<button type="button" class="btn btn-sm" data-plan-ver="${p.id}">Ver cuotas</button>` },
            ],
          });
          panel.querySelectorAll('[data-plan-ver]').forEach((btn) => btn.addEventListener('click', () => verCuotas(Number(btn.dataset.planVer))));
          panel.querySelector('#legal-new-plan')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nuevo plan de pago',
              submitLabel: 'Crear plan y cuotas',
              fields: [
                { name: 'numero_plan', label: 'N.º de plan' },
                { name: 'tributo', label: 'Tributo' },
                { name: 'monto_total', label: 'Monto total *', type: 'number', min: 0, step: 'any', required: true },
                { name: 'cantidad_cuotas', label: 'Cantidad de cuotas *', type: 'number', min: 1, step: 1, value: 1, required: true },
                { name: 'fecha_primera_cuota', label: 'Vencimiento primera cuota *', type: 'date', required: true },
                { name: 'cbu_alias', label: 'Alias CBU de débito' },
                { name: 'organismo', label: 'Organismo', type: 'select', value: 'ARCA', options: ['ARCA', 'ARBA', 'AGIP', 'Municipal', 'Otro'].map((v) => ({ value: v, label: v })) },
              ],
            });
            if (!vals) return;
            try {
              const creado = await api('/api/legal/planes-pago', { method: 'POST', body: { ...vals, monto_total: Number(vals.monto_total) || 0, cantidad_cuotas: Number(vals.cantidad_cuotas) || 1 } });
              toast('Plan creado con sus cuotas');
              await renderLegalView();
              if (creado?.id) setTimeout(() => verCuotas(Number(creado.id)), 50);
            } catch (err) { toast(err.message, true); }
          });
        },
      },
    ],
  });
}
