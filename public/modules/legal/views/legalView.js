import { api, apiBlob, toast } from '../../../lib/api.js';
import { esc, fmtDate, estadoBadge, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal } from '../../../lib/engine/index.js';

export async function renderLegalView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const { valores: [sociedades, expedientes, documentos], fallos } = await cargarConFallback([
    () => api('/api/legal/sociedades'),
    () => api('/api/legal/expedientes'),
    () => api('/api/legal/documentos'),
  ], [[], [], []]);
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
    ],
  });
}
