import { api, apiBlob, toast } from '../../../lib/api.js';
import { esc, fmtDate, estadoBadge, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal } from '../../../lib/engine/index.js';
import { ESTADOS_BORRADOR_LEGAL } from '../../../lib/ssotConstants.js';

export async function renderLegalView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const { valores: [sociedades, expedientes, documentos, dfes, intimaciones, planes, comunicaciones, concursos, actuaciones, borradores, libros, plantillasDoc], fallos } = await cargarConFallback([
    () => api('/api/legal/sociedades'),
    () => api('/api/legal/expedientes'),
    () => api('/api/legal/documentos'),
    () => api('/api/legal/dfe'),
    () => api('/api/legal/intimaciones'),
    () => api('/api/legal/planes-pago'),
    () => api('/api/legal/comunicaciones'),
    () => api('/api/legal/concursos'),
    () => api('/api/legal/actuaciones'),
    () => api('/api/legal/borradores'),
    () => api('/api/legal/libros'),
    () => api('/api/plantillas-doc'),
  ], [[], [], [], [], [], [], [], [], [], [], [], []]);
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
      {
        id: 'societario',
        label: 'Societario y libros',
        html: `
          <div class="card mb-md">
            <div class="card-header"><div><h2>Participaciones</h2><span class="muted text-sm">% sobre el capital de la sociedad seleccionada.</span></div>
              <div class="actions">
                <select id="legal-part-sociedad" aria-label="Sociedad"></select>
                <button type="button" class="btn btn-sm btn-primary" id="legal-new-participacion">+ Titular</button>
              </div>
            </div>
            <div id="legal-participaciones-table"></div>
          </div>
          <div class="card mb-md">
            <div class="card-header"><div><h2>Borradores legales</h2><span class="muted text-sm">Desde plantilla con variables de la sociedad; al aprobarse se asientan en el libro.</span></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-borrador">+ Desde plantilla</button></div>
            <div id="legal-borradores-table"></div>
          </div>
          <div class="card">
            <div class="card-header"><div><h2>Libros societarios</h2></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-libro">+ Nuevo libro</button></div>
            <div id="legal-libros-table"></div>
            <div id="legal-libro-asientos-detalle"></div>
          </div>
        `,
        onMount: (panel) => {
          const selSoc = panel.querySelector('#legal-part-sociedad');
          selSoc.innerHTML = (sociedades || []).map((s) => `<option value="${s.id}">${esc(s.denominacion)}</option>`).join('');
          const cargarParticipaciones = async () => {
            const socId = Number(selSoc.value || 0);
            const rows = socId ? await api(`/api/legal/sociedades/${socId}/participaciones`).catch(() => []) : [];
            renderDataTable(panel.querySelector('#legal-participaciones-table'), {
              rows: rows || [],
              emptyText: 'Sin participaciones en esta sociedad.',
              columns: [
                { label: 'Titular', render: (p) => `<strong>${esc(p.titular_nombre || '—')}</strong>` },
                { label: 'Instrumento', render: (p) => esc(p.instrumento || '—') },
                { label: 'Clase', render: (p) => esc(p.clase || '—') },
                { label: 'Cantidad', align: 'right', render: (p) => esc(p.cantidad ?? 0) },
                { label: '% capital', align: 'right', render: (p) => esc(p.porcentaje ?? 0) },
                { label: '', align: 'right', render: (p) => `<button type="button" class="btn btn-sm" data-part-mov="${p.id}">Movimiento</button>` },
              ],
            });
            panel.querySelectorAll('[data-part-mov]').forEach((btn) => btn.addEventListener('click', async () => {
              const vals = await showFormModal({
                title: 'Movimiento de participación',
                submitLabel: 'Registrar',
                fields: [
                  { name: 'tipo', label: 'Tipo', type: 'select', value: 'emision', options: ['emision', 'aumento', 'reduccion', 'transferencia', 'prenda', 'embargo', 'cancelacion'].map((v) => ({ value: v, label: v })) },
                  { name: 'cantidad', label: 'Cantidad *', type: 'number', min: 0, step: 'any', required: true },
                  { name: 'otro_titular_nombre', label: 'Otro titular (transferencia)', full: true },
                  { name: 'fecha', label: 'Fecha', type: 'date' },
                  { name: 'observaciones', label: 'Observaciones', type: 'textarea', full: true },
                ],
              });
              if (!vals) return;
              try {
                await api(`/api/legal/participaciones/${btn.dataset.partMov}/movimientos`, { method: 'POST', body: { ...vals, cantidad: Number(vals.cantidad) || 0 } });
                toast('Movimiento registrado');
                await cargarParticipaciones();
              } catch (err) { toast(err.message, true); }
            }));
          };
          selSoc.addEventListener('change', cargarParticipaciones);
          cargarParticipaciones();

          panel.querySelector('#legal-new-participacion')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nuevo titular',
              submitLabel: 'Crear participación',
              fields: [
                { name: 'sociedad_id', label: 'Sociedad', type: 'select', value: String(selSoc.value || ''), options: (sociedades || []).map((s) => ({ value: String(s.id), label: s.denominacion })) },
                { name: 'titular_nombre', label: 'Titular *', required: true, full: true },
                { name: 'instrumento', label: 'Instrumento', type: 'select', value: 'acciones', options: ['acciones', 'cuotas', 'otro'].map((v) => ({ value: v, label: v })) },
                { name: 'clase', label: 'Clase' },
                { name: 'cantidad', label: 'Cantidad inicial', type: 'number', min: 0, step: 'any', value: 0 },
                { name: 'valor_nominal', label: 'Valor nominal', type: 'number', min: 0, step: 'any', value: 0 },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/participaciones', { method: 'POST', body: { ...vals, sociedad_id: Number(vals.sociedad_id), cantidad: Number(vals.cantidad) || 0, valor_nominal: Number(vals.valor_nominal) || 0 } });
              toast('Participación creada');
              await cargarParticipaciones();
            } catch (err) { toast(err.message, true); }
          });

          renderDataTable(panel.querySelector('#legal-borradores-table'), {
            rows: borradores || [],
            emptyText: 'Sin borradores legales.',
            columns: [
              { label: 'Título', render: (b) => `<strong>${esc(b.titulo || '—')}</strong>` },
              { label: 'Tipo', render: (b) => esc(b.tipo_documento || '—') },
              { label: 'Estado', render: (b) => estadoBadge(b.estado) },
              { label: '', align: 'right', render: (b) => b.estado === ESTADOS_BORRADOR_LEGAL.BORRADOR ? `<button type="button" class="btn btn-sm btn-primary" data-borrador-aprobar="${b.id}">Aprobar</button>` : '' },
            ],
          });
          panel.querySelectorAll('[data-borrador-aprobar]').forEach((btn) => btn.addEventListener('click', async () => {
            try {
              await api(`/api/legal/borradores/${btn.dataset.borradorAprobar}/aprobar`, { method: 'POST', body: {} });
              toast('Borrador aprobado: ya se puede asentar en un libro.');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          }));
          panel.querySelector('#legal-new-borrador')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Borrador legal desde plantilla',
              submitLabel: 'Generar borrador',
              size: 'md',
              fields: [
                { name: 'titulo', label: 'Título *', required: true, full: true },
                { name: 'plantilla_id', label: 'Plantilla', type: 'select', value: '', options: [{ value: '', label: 'Sin plantilla (contenido libre)' }, ...(plantillasDoc || []).map((p) => ({ value: String(p.id), label: p.nombre }))] },
                { name: 'sociedad_id', label: 'Sociedad', type: 'select', value: '', options: [{ value: '', label: 'Sin sociedad' }, ...(sociedades || []).map((s) => ({ value: String(s.id), label: s.denominacion }))] },
                { name: 'tipo_documento', label: 'Tipo', type: 'select', value: 'acta_asamblea', options: ['acta_asamblea', 'acta_directorio', 'acta_sindicatura', 'cesion_cuotas', 'poder', 'presentacion', 'otro'].map((v) => ({ value: v, label: v })) },
                { name: 'contenido_html', label: 'Contenido (si no hay plantilla)', type: 'textarea', full: true },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/borradores/desde-plantilla', {
                method: 'POST',
                body: {
                  titulo: vals.titulo,
                  plantilla_id: vals.plantilla_id ? Number(vals.plantilla_id) : null,
                  sociedad_id: vals.sociedad_id ? Number(vals.sociedad_id) : null,
                  tipo_documento: vals.tipo_documento,
                  contenido_html: vals.contenido_html || '',
                },
              });
              toast('Borrador generado');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          });

          renderDataTable(panel.querySelector('#legal-libros-table'), {
            rows: libros || [],
            emptyText: 'Sin libros societarios.',
            columns: [
              { label: 'Sociedad', render: (l) => esc(l.sociedad_nombre || '—') },
              { label: 'Tipo', render: (l) => esc(l.tipo || '—') },
              { label: 'Rúbrica', render: (l) => esc([l.rubrica_tomo ? `T° ${l.rubrica_tomo}` : '', l.rubrica_folio ? `F° ${l.rubrica_folio}` : ''].filter(Boolean).join(' ') || '—') },
              { label: 'Estado', render: (l) => estadoBadge(Number(l.activa) === 1 ? 'Activo' : 'Inactivo') },
              { label: '', align: 'right', render: (l) => `<button type="button" class="btn btn-sm" data-libro-ver="${l.id}">Ver asientos</button> <button type="button" class="btn btn-sm btn-primary" data-libro-asentar="${l.id}">Asentar</button>` },
            ],
          });
          panel.querySelectorAll('[data-libro-asentar]').forEach((btn) => btn.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Asentar en el libro',
              submitLabel: 'Asentar (folio siguiente)',
              fields: [
                { name: 'titulo', label: 'Título *', required: true, full: true },
                { name: 'fecha', label: 'Fecha', type: 'date' },
                { name: 'borrador_id', label: 'Borrador aprobado (opcional)', type: 'select', value: '', options: [{ value: '', label: 'Sin borrador' }, ...(borradores || []).filter((b) => b.estado === ESTADOS_BORRADOR_LEGAL.APROBADO).map((b) => ({ value: String(b.id), label: b.titulo }))] },
                { name: 'firmantes', label: 'Firmantes (separados por coma)', full: true },
              ],
            });
            if (!vals) return;
            try {
              await api(`/api/legal/libros/${btn.dataset.libroAsentar}/asientos`, {
                method: 'POST',
                body: {
                  titulo: vals.titulo,
                  fecha: vals.fecha || undefined,
                  borrador_id: vals.borrador_id ? Number(vals.borrador_id) : null,
                  firmantes: String(vals.firmantes || '').split(',').map((s) => s.trim()).filter(Boolean),
                },
              });
              toast('Acta asentada en el libro.');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          }));
          panel.querySelectorAll('[data-libro-ver]').forEach((btn) => btn.addEventListener('click', async () => {
            const libro = await api(`/api/legal/libros/${btn.dataset.libroVer}`).catch(() => null);
            const host = panel.querySelector('#legal-libro-asientos-detalle');
            if (!libro || !host) { toast('No se pudo cargar el libro.', true); return; }
            host.innerHTML = `<div class="card-header"><div><h3>Asientos — ${(libro.tipo || '').replaceAll('_', ' ')}</h3><span class="muted text-sm">Próximo folio: ${esc(libro.proximo_folio ?? '—')}</span></div></div>`;
            const tablaHost = document.createElement('div');
            host.appendChild(tablaHost);
            renderDataTable(tablaHost, {
              rows: libro.asientos || [],
              emptyText: 'Este libro todavía no tiene asientos.',
              columns: [
                { label: 'Folio', align: 'right', render: (a) => esc(a.folio) },
                { label: 'Fecha', render: (a) => (a.fecha ? fmtDate(a.fecha) : '-') },
                { label: 'Título', render: (a) => `<strong>${esc(a.titulo || '—')}</strong>` },
                { label: 'Estado', render: (a) => estadoBadge(a.motivo_anulacion ? `Anulado: ${a.motivo_anulacion}` : a.estado) },
                { label: '', align: 'right', render: (a) => a.estado === 'Asentado' ? `<button type="button" class="btn btn-sm btn-danger" data-asiento-anular="${a.id}">Anular</button>` : '' },
              ],
            });
            tablaHost.querySelectorAll('[data-asiento-anular]').forEach((abtn) => abtn.addEventListener('click', async () => {
              const vals = await showFormModal({
                title: 'Anular asiento del libro',
                submitLabel: 'Anular con fundamento',
                fields: [{ name: 'motivo_anulacion', label: 'Motivo *', required: true, full: true }],
              });
              if (!vals) return;
              try {
                await api(`/api/legal/libro-asientos/${abtn.dataset.asientoAnular}/anular`, { method: 'POST', body: { motivo_anulacion: vals.motivo_anulacion } });
                toast('Asiento anulado (el folio se conserva).');
                await renderLegalView();
              } catch (err) { toast(err.message, true); }
            }));
            host.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }));
          panel.querySelector('#legal-new-libro')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nuevo libro societario',
              submitLabel: 'Crear libro',
              fields: [
                { name: 'sociedad_id', label: 'Sociedad *', type: 'select', value: '', required: true, options: (sociedades || []).map((s) => ({ value: String(s.id), label: s.denominacion })) },
                { name: 'tipo', label: 'Tipo', type: 'select', value: 'actas_asamblea', options: ['actas_asamblea', 'actas_directorio', 'actas_sindicatura', 'registro_acciones'].map((v) => ({ value: v, label: v })) },
                { name: 'rubrica_tomo', label: 'Rúbrica tomo' },
                { name: 'rubrica_folio', label: 'Rúbrica folio' },
                { name: 'fecha_rubrica', label: 'Fecha de rúbrica', type: 'date' },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/libros', { method: 'POST', body: { ...vals, sociedad_id: Number(vals.sociedad_id) } });
              toast('Libro creado');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          });
        },
      },
      {
        id: 'comunicaciones',
        label: 'Comunicaciones',
        badge: (comunicaciones || []).filter((c) => c.estado_derivado === 'Vencida').length || undefined,
        html: `
          <div class="card">
            <div class="card-header"><div><h2>Comunicaciones a socios y públicas/registrales</h2><span class="muted text-sm">Registro con vencimiento y constancia; el sistema no publica.</span></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-comunicacion">+ Nueva</button></div>
            <div id="legal-comunicaciones-table"></div>
          </div>`,
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#legal-comunicaciones-table'), {
            rows: comunicaciones || [],
            emptyText: 'Sin comunicaciones registradas.',
            columns: [
              { label: 'Título', render: (c) => `<strong>${esc(c.titulo || '—')}</strong>` },
              { label: 'Tipo', render: (c) => esc(c.tipo || '—') },
              { label: 'Canal', render: (c) => esc(c.canal || '—') },
              { label: 'Destinatarios', render: (c) => esc(c.destinatarios || '—') },
              { label: 'Límite', render: (c) => (c.fecha_limite ? fmtDate(c.fecha_limite) : '-') },
              { label: 'Estado', render: (c) => estadoBadge(c.estado_derivado || c.estado) },
              { label: '', align: 'right', render: (c) => c.estado === 'Programada' ? `<button type="button" class="btn btn-sm btn-primary" data-com-publicar="${c.id}">Marcar publicada</button>` : '' },
            ],
          });
          panel.querySelectorAll('[data-com-publicar]').forEach((btn) => btn.addEventListener('click', async () => {
            try {
              await api(`/api/legal/comunicaciones/${btn.dataset.comPublicar}`, { method: 'PUT', body: { estado: 'Publicada', fecha_publicacion: new Date().toISOString().slice(0, 10) } });
              toast('Comunicación marcada como publicada.');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          }));
          panel.querySelector('#legal-new-comunicacion')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nueva comunicación',
              submitLabel: 'Crear',
              fields: [
                { name: 'titulo', label: 'Título *', required: true, full: true },
                { name: 'tipo', label: 'Tipo', type: 'select', value: 'a_socios', options: [{ value: 'a_socios', label: 'A socios/accionistas' }, { value: 'publica', label: 'Pública (edicto)' }, { value: 'registral', label: 'Registral (IGJ)' }, { value: 'otra', label: 'Otra' }] },
                { name: 'canal', label: 'Canal/medio', placeholder: 'Ej: Boletín Oficial' },
                { name: 'destinatarios', label: 'Destinatarios' },
                { name: 'sociedad_id', label: 'Sociedad', type: 'select', value: '', options: [{ value: '', label: 'Sin sociedad' }, ...(sociedades || []).map((s) => ({ value: String(s.id), label: s.denominacion }))] },
                { name: 'fecha_limite', label: 'Fecha límite', type: 'date' },
                { name: 'observaciones', label: 'Observaciones', type: 'textarea', full: true },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/comunicaciones', { method: 'POST', body: { ...vals, sociedad_id: vals.sociedad_id ? Number(vals.sociedad_id) : null } });
              toast('Comunicación creada');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          });
        },
      },
      {
        id: 'concursos-actuaciones',
        label: 'Concursos y actuaciones',
        html: `
          <div class="card mb-md">
            <div class="card-header"><div><h2>Concursos y quiebras</h2><span class="muted text-sm">Etapas Ley 24.522 y créditos verificados propios.</span></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-concurso">+ Nuevo</button></div>
            <div id="legal-concursos-table"></div>
          </div>
          <div class="card">
            <div class="card-header"><div><h2>Actuaciones (peritos, inspecciones, sindicatura)</h2></div><button type="button" class="btn btn-sm btn-primary" id="legal-new-actuacion">+ Nueva actuación</button></div>
            <div id="legal-actuaciones-table"></div>
          </div>`,
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#legal-concursos-table'), {
            rows: concursos || [],
            emptyText: 'Sin concursos registrados.',
            columns: [
              { label: 'Expediente', render: (c) => `<strong>${esc(c.expediente_caratula || `#${c.expediente_id}`)}</strong>` },
              { label: 'Tipo', render: (c) => esc(c.tipo_concurso || '—') },
              { label: 'Etapa', render: (c) => esc(c.estado_etapa || '—') },
              { label: 'Síndico', render: (c) => esc(c.sindico_nombre || '—') },
              { label: 'Verificación hasta', render: (c) => (c.fecha_verificacion_hasta ? fmtDate(c.fecha_verificacion_hasta) : '-') },
              { label: 'Exclusividad hasta', render: (c) => (c.fecha_exclusividad_hasta ? fmtDate(c.fecha_exclusividad_hasta) : '-') },
              { label: '', align: 'right', render: (c) => `<button type="button" class="btn btn-sm" data-concurso-credito="${c.id}">+ Crédito</button>` },
            ],
          });
          renderDataTable(panel.querySelector('#legal-actuaciones-table'), {
            rows: actuaciones || [],
            emptyText: 'Sin actuaciones registradas.',
            columns: [
              { label: 'Tipo', render: (a) => esc(a.tipo || '—') },
              { label: 'Profesional / organismo', render: (a) => `<strong>${esc(a.profesional_organismo || '—')}</strong>` },
              { label: 'Vence', render: (a) => (a.fecha_vencimiento ? fmtDate(a.fecha_vencimiento) : '-') },
              { label: 'Honorarios', align: 'right', render: (a) => esc(a.honorarios ?? 0) },
              { label: 'Estado', render: (a) => estadoBadge(a.estado) },
              { label: 'Resultado', render: (a) => esc(a.resultado || '—') },
            ],
          });
          panel.querySelector('#legal-new-concurso')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nuevo concurso / quiebra',
              submitLabel: 'Crear detalle concursal',
              size: 'md',
              fields: [
                { name: 'expediente_id', label: 'Expediente *', type: 'select', value: '', required: true, options: (expedientes || []).filter((e) => ['concurso', 'quiebra', 'juicio'].includes(e.tipo)).map((e) => ({ value: String(e.id), label: `${e.codigo} · ${e.caratula}` })) },
                { name: 'tipo_concurso', label: 'Tipo', type: 'select', value: 'concurso', options: ['concurso', 'quiebra', 'ape'].map((v) => ({ value: v, label: v })) },
                { name: 'sindico_nombre', label: 'Síndico' },
                { name: 'fecha_apertura', label: 'Apertura', type: 'date' },
                { name: 'fecha_verificacion_hasta', label: 'Verificación hasta', type: 'date' },
                { name: 'fecha_exclusividad_hasta', label: 'Exclusividad hasta', type: 'date' },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/concursos', { method: 'POST', body: { ...vals, expediente_id: Number(vals.expediente_id) } });
              toast('Concurso creado');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          });
          panel.querySelectorAll('[data-concurso-credito]').forEach((btn) => btn.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Crédito verificado propio',
              submitLabel: 'Cargar crédito',
              fields: [
                { name: 'acreedor_nombre', label: 'Acreedor *', required: true, full: true },
                { name: 'monto_presentado', label: 'Monto presentado', type: 'number', min: 0, step: 'any', value: 0 },
                { name: 'fecha_presentacion', label: 'Fecha presentación', type: 'date' },
              ],
            });
            if (!vals) return;
            try {
              await api(`/api/legal/concursos/${btn.dataset.concursoCredito}/creditos`, { method: 'POST', body: { ...vals, monto_presentado: Number(vals.monto_presentado) || 0 } });
              toast('Crédito cargado');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          }));
          panel.querySelector('#legal-new-actuacion')?.addEventListener('click', async () => {
            const vals = await showFormModal({
              title: 'Nueva actuación',
              submitLabel: 'Crear actuación',
              size: 'md',
              fields: [
                { name: 'tipo', label: 'Tipo', type: 'select', value: 'perito', options: [{ value: 'perito', label: 'Perito' }, { value: 'inspeccion_organismo', label: 'Inspección de organismo' }, { value: 'sindicatura', label: 'Sindicatura' }, { value: 'otro', label: 'Otro' }] },
                { name: 'profesional_organismo', label: 'Profesional / organismo *', required: true, full: true },
                { name: 'fecha_inicio', label: 'Inicio', type: 'date' },
                { name: 'plazo_dias', label: 'Plazo (días)', type: 'number', min: 0, step: 1, value: 30 },
                { name: 'expediente_id', label: 'Expediente', type: 'select', value: '', options: [{ value: '', label: 'Sin expediente' }, ...(expedientes || []).map((e) => ({ value: String(e.id), label: `${e.codigo} · ${e.caratula}` }))] },
                { name: 'sociedad_id', label: 'Sociedad', type: 'select', value: '', options: [{ value: '', label: 'Sin sociedad' }, ...(sociedades || []).map((s) => ({ value: String(s.id), label: s.denominacion }))] },
                { name: 'honorarios', label: 'Honorarios', type: 'number', min: 0, step: 'any', value: 0 },
                { name: 'observaciones', label: 'Observaciones', type: 'textarea', full: true },
              ],
            });
            if (!vals) return;
            try {
              await api('/api/legal/actuaciones', {
                method: 'POST',
                body: {
                  ...vals,
                  expediente_id: vals.expediente_id ? Number(vals.expediente_id) : null,
                  sociedad_id: vals.sociedad_id ? Number(vals.sociedad_id) : null,
                  plazo_dias: Number(vals.plazo_dias) || 30,
                  honorarios: Number(vals.honorarios) || 0,
                },
              });
              toast('Actuación creada');
              await renderLegalView();
            } catch (err) { toast(err.message, true); }
          });
        },
      },
    ],
  });
}
