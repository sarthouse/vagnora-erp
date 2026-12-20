import { api, toast } from '../../../lib/api.js';
import { esc, estadoBadge } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal, showConfirmModal } from '../../../lib/engine/index.js';

const ETAPAS = ['Postulado', 'Entrevista', 'Propuesta', 'Contratado', 'Descartado'];

export async function renderReclutamientoView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const [vacantes, postulantes] = await Promise.all([
    api('/api/rrhh/vacantes').catch(() => []),
    api('/api/rrhh/postulantes').catch(() => []),
  ]);

  const nuevaVacante = async () => {
    const vals = await showFormModal({
      title: 'Nueva vacante',
      submitLabel: 'Crear vacante',
      fields: [
        { name: 'titulo', label: 'Título *', required: true },
        { name: 'area', label: 'Área' },
        { name: 'puestos_cantidad', label: 'Puestos', type: 'number', value: 1 },
        { name: 'estado', label: 'Estado', type: 'select', value: 'Borrador', options: ['Borrador', 'Abierta', 'En pausa', 'Cerrada'].map((v) => ({ value: v, label: v })) },
        { name: 'descripcion', label: 'Descripción', type: 'textarea', full: true },
      ],
    });
    if (!vals) return;
    try {
      await api('/api/rrhh/vacantes', { method: 'POST', body: { ...vals, puestos_cantidad: Number(vals.puestos_cantidad) || 1 } });
      toast('Vacante creada');
      await renderReclutamientoView();
    } catch (err) { toast(err.message, true); }
  };

  const nuevoPostulante = async (vacanteId) => {
    const vals = await showFormModal({
      title: 'Nuevo postulante',
      submitLabel: 'Agregar postulante',
      fields: [
        { name: 'nombre', label: 'Nombre y apellido *', required: true, full: true },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'telefono', label: 'Teléfono' },
        { name: 'puntaje', label: 'Puntaje (1 a 5)', type: 'number', min: 1, max: 5 },
        { name: 'vacante_id', label: 'Vacante', type: 'select', value: vacanteId ? String(vacanteId) : '', options: (vacantes || []).map((v) => ({ value: String(v.id), label: v.titulo })) },
        { name: 'notas', label: 'Notas', type: 'textarea', full: true },
      ],
    });
    if (!vals) return;
    try {
      await api('/api/rrhh/postulantes', { method: 'POST', body: { ...vals, vacante_id: Number(vals.vacante_id), puntaje: vals.puntaje === '' ? null : Number(vals.puntaje) } });
      toast('Postulante agregado');
      await renderReclutamientoView();
    } catch (err) { toast(err.message, true); }
  };

  const cambiarEtapa = async (postulante, etapa) => {
    try {
      await api(`/api/rrhh/postulantes/${postulante.id}/etapa`, { method: 'POST', body: { etapa } });
      toast(`Postulante a ${etapa}`);
      await renderReclutamientoView();
    } catch (err) { toast(err.message, true); }
  };

  const convertir = async (postulante) => {
    const vals = await showFormModal({
      title: `Convertir a empleado: ${postulante.nombre}`,
      submitLabel: 'Convertir a empleado',
      fields: [
        { name: 'cuil', label: 'CUIL' },
        { name: 'fecha_ingreso', label: 'Fecha de ingreso', type: 'date', value: new Date().toISOString().slice(0, 10) },
        { name: 'puesto', label: 'Puesto', value: postulante.vacante_titulo || '' },
        { name: 'sueldo_basico', label: 'Sueldo básico', type: 'number', min: 0 },
      ],
    });
    if (!vals) return;
    if (!(await showConfirmModal('¿Crear el legajo de empleado con estos datos?'))) return;
    try {
      const res = await api(`/api/rrhh/postulantes/${postulante.id}/convertir-empleado`, { method: 'POST', body: { ...vals, sueldo_basico: Number(vals.sueldo_basico) || 0 } });
      toast(res.yaConvertido ? 'Ya estaba convertido a empleado.' : 'Empleado creado desde el postulante.');
      await renderReclutamientoView();
    } catch (err) { toast(err.message, true); }
  };

  mountPageView(root, {
    title: 'Reclutamiento',
    subtitle: 'Vacantes y postulantes por etapa, con conversión directa a empleado.',
    actions: [
      { label: '+ Nuevo postulante', onClick: () => nuevoPostulante(null) },
      { label: '+ Nueva vacante', primary: true, onClick: nuevaVacante },
    ],
    bodyHtml: `
      <div class="card mb-md">
        <div class="card-header"><h2>Vacantes</h2></div>
        <div id="reclu-vacantes-table"></div>
      </div>
      <div class="card">
        <div class="card-header"><h2>Postulantes por etapa</h2></div>
        <div id="reclu-postulantes-table"></div>
      </div>
    `,
    onAfterMount: () => {
      renderDataTable(root.querySelector('#reclu-vacantes-table'), {
        rows: vacantes || [],
        emptyText: 'Todavía no hay vacantes.',
        columns: [
          { label: 'Título', render: (v) => `<strong>${esc(v.titulo || '—')}</strong>` },
          { label: 'Área', render: (v) => esc(v.area || '—') },
          { label: 'Puestos', align: 'right', render: (v) => esc(v.puestos_cantidad ?? 1) },
          { label: 'Postulantes', align: 'right', render: (v) => esc(v.postulantes_count ?? 0) },
          { label: 'Estado', render: (v) => estadoBadge(v.estado) },
          { label: '', align: 'right', render: (v) => `<button type="button" class="btn btn-sm" data-reclu-add="${v.id}">+ Postulante</button>` },
        ],
      });
      renderDataTable(root.querySelector('#reclu-postulantes-table'), {
        rows: postulantes || [],
        emptyText: 'Sin postulantes cargados.',
        columns: [
          { label: 'Nombre', render: (p) => `<strong>${esc(p.nombre || '—')}</strong>` },
          { label: 'Vacante', render: (p) => esc(p.vacante_titulo || '—') },
          { label: 'Contacto', render: (p) => esc(p.email || p.telefono || '—') },
          { label: 'Puntaje', align: 'right', render: (p) => p.puntaje === null || p.puntaje === undefined ? '—' : esc(p.puntaje) },
          { label: 'Etapa', render: (p) => estadoBadge(p.etapa) },
          {
            label: 'Acciones', align: 'right',
            render: (p) => {
              if (p.empleado_id) return '<span class="muted">Empleado creado</span>';
              const sig = ETAPAS[ETAPAS.indexOf(p.etapa) + 1];
              const partes = [];
              if (sig && p.etapa !== 'Contratado') partes.push(`<button type="button" class="btn btn-sm" data-reclu-etapa="${p.id}" data-etapa="${sig}">A ${sig}</button>`);
              partes.push(`<button type="button" class="btn btn-sm btn-primary" data-reclu-convertir="${p.id}">Convertir a empleado</button>`);
              return partes.join(' ');
            },
          },
        ],
      });
      root.querySelectorAll('[data-reclu-add]').forEach((btn) => btn.addEventListener('click', () => nuevoPostulante(Number(btn.dataset.recluAdd))));
      root.querySelectorAll('[data-reclu-etapa]').forEach((btn) => btn.addEventListener('click', () => {
        const p = (postulantes || []).find((x) => String(x.id) === btn.dataset.recluEtapa);
        if (p) cambiarEtapa(p, btn.dataset.etapa);
      }));
      root.querySelectorAll('[data-reclu-convertir]').forEach((btn) => btn.addEventListener('click', () => {
        const p = (postulantes || []).find((x) => String(x.id) === btn.dataset.recluConvertir);
        if (p) convertir(p);
      }));
    },
  });
}
