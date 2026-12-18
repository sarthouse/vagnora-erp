import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtMoney } from '../../../lib/format.js';
import { mountPageView, renderSpreadsheetTable, showConfirmModal } from '../../../lib/engine/index.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};

const TIPOS_SINIESTRO = ['Accidente de trabajo', 'Enfermedad profesional', 'Accidente in itinere'];
const ESTADOS_SINIESTRO = ['Abierto', 'En tratamiento', 'Cerrado'];

export async function renderArtView() {
  const root = document.getElementById('app-view');
  const [polizas, siniestros, empleados, licencias] = await Promise.all([
    api('/api/nomina/art/polizas').catch(loadFailed([])),
    api('/api/nomina/art/siniestros').catch(loadFailed([])),
    api('/api/nomina/empleados').catch(loadFailed([])),
    api('/api/nomina/licencias').catch(loadFailed([])),
  ]);
  const activos = empleados.filter(e => Number(e.activo) !== 0);
  const polizaActiva = polizas.find(p => Number(p.activo) === 1);

  mountPageView(root, {
    title: 'ART y Siniestros',
    subtitle: 'Póliza de riesgos del trabajo y registro de siniestros. Los días con cobertura ART no se liquidan como días trabajados y salen con situación de revista 20 en el LSD.',
    kpis: [
      { label: 'Siniestros abiertos', value: String(siniestros.filter(s => s.estado !== 'Cerrado').length) },
      { label: 'Póliza activa', value: polizaActiva ? esc(polizaActiva.aseguradora) : 'Sin póliza activa', tone: polizaActiva ? 'ok' : 'warn' },
    ],
    bodyHtml: `
      <div class="card">
        <div class="card-header"><h2>Pólizas ART</h2><span class="muted text-sm">Solo una póliza puede estar activa a la vez.</span></div>
        <div id="art-polizas-sheet"></div>
      </div>
      <div class="card">
        <div class="card-header"><h2>Siniestros</h2><span class="muted text-sm">Vinculá el siniestro con la licencia del empleado para que esos días los pague la ART.</span></div>
        <div id="art-siniestros-sheet"></div>
      </div>
    `,
    onAfterMount: () => {
      renderSpreadsheetTable(root.querySelector('#art-polizas-sheet'), {
        rows: polizas,
        emptyText: 'No hay pólizas ART cargadas.',
        compact: true,
        defaultNewRow: () => ({ aseguradora: '', numero_poliza: '', cuit: '', cuota_fija: 0, alicuota_variable_pct: 0, vigencia_desde: '', vigencia_hasta: '', activo: 1 }),
        onCreateRow: async ({ row }) => {
          if (!String(row.aseguradora || '').trim()) return false;
          try {
            const res = await api('/api/nomina/art/polizas', {
              method: 'POST',
              body: JSON.stringify({
                aseguradora: String(row.aseguradora).trim(),
                numero_poliza: row.numero_poliza || '',
                cuit: row.cuit || '',
                cuota_fija: Number(row.cuota_fija || 0),
                alicuota_variable_pct: Number(row.alicuota_variable_pct || 0),
                vigencia_desde: row.vigencia_desde || '',
                vigencia_hasta: row.vigencia_hasta || '',
                activo: row.activo !== false ? 1 : 0,
              }),
            });
            if (res?.id) row.id = res.id;
            toast('Póliza agregada');
            return true;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
        columns: [
          { key: 'aseguradora', label: 'Aseguradora', type: 'text', render: p => p.aseguradora ? esc(p.aseguradora) : '<span class="muted">Nueva póliza...</span>' },
          { key: 'numero_poliza', label: 'N° de póliza', type: 'text' },
          { key: 'cuit', label: 'CUIT', type: 'text', nowrap: true },
          { key: 'cuota_fija', label: 'Cuota fija $', type: 'number', min: 0, step: 0.01, align: 'right', render: p => fmtMoney(p.cuota_fija || 0) },
          { key: 'alicuota_variable_pct', label: 'Alícuota variable %', type: 'number', min: 0, step: 0.01, align: 'right', render: p => `${Number(p.alicuota_variable_pct || 0).toFixed(2)}%` },
          { key: 'vigencia_desde', label: 'Vigencia desde', type: 'date', render: p => fmtDate(p.vigencia_desde) },
          { key: 'vigencia_hasta', label: 'Vigencia hasta', type: 'date', render: p => fmtDate(p.vigencia_hasta) },
          { key: 'activo', label: 'Activa', type: 'checkbox', align: 'center' },
        ],
        onDeleteRow: async (p) => {
          if (!(await showConfirmModal('¿Eliminar esta póliza ART?'))) return;
          try {
            await api(`/api/nomina/art/polizas/${p.id}`, { method: 'DELETE' });
            toast('Póliza eliminada');
            await renderArtView();
          } catch (err) { toast(err.message, true); }
        },
        onCellChange: async ({ row, key, value }) => {
          try {
            const body = { ...row, [key]: value };
            if (key === 'activo') body.activo = Boolean(Number(value)) ? 1 : 0;
            if (['cuota_fija', 'alicuota_variable_pct'].includes(key)) body[key] = Number(value || 0);
            await api(`/api/nomina/art/polizas/${row.id}`, { method: 'PUT', body: JSON.stringify(body) });
            toast('Póliza actualizada');
            if (key === 'activo' && Number(value)) await renderArtView();
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });

      renderSpreadsheetTable(root.querySelector('#art-siniestros-sheet'), {
        rows: siniestros,
        emptyText: 'No hay siniestros registrados.',
        compact: true,
        defaultNewRow: () => ({
          empleado_id: activos[0]?.id ? String(activos[0].id) : '',
          licencia_id: '',
          fecha_siniestro: new Date().toISOString().slice(0, 10),
          tipo: TIPOS_SINIESTRO[0],
          descripcion: '',
          estado: 'Abierto',
          fecha_alta_medica: '',
          observaciones: '',
        }),
        onCreateRow: async ({ row }) => {
          if (!row.empleado_id || !row.fecha_siniestro) return false;
          try {
            const res = await api('/api/nomina/art/siniestros', {
              method: 'POST',
              body: JSON.stringify({
                ...row,
                empleado_id: Number(row.empleado_id),
                licencia_id: row.licencia_id ? Number(row.licencia_id) : null,
              }),
            });
            if (res?.id) row.id = res.id;
            toast('Siniestro agregado');
            await renderArtView();
            return false;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
        columns: [
          {
            key: 'empleado_id',
            label: 'Empleado',
            type: 'select',
            options: activos.map(e => ({ value: String(e.id), label: `${e.legajo ? e.legajo + ' · ' : ''}${e.apellido || ''} ${e.nombre || ''}`.trim() })),
            render: s => esc(s.empleado_nombre_completo || ''),
          },
          { key: 'fecha_siniestro', label: 'Fecha', type: 'date', render: s => fmtDate(s.fecha_siniestro) },
          {
            key: 'tipo',
            label: 'Tipo',
            type: 'select',
            options: TIPOS_SINIESTRO.map(t => ({ value: t, label: t })),
          },
          { key: 'descripcion', label: 'Descripción', type: 'text' },
          {
            key: 'licencia_id',
            label: 'Licencia vinculada',
            type: 'select',
            options: [
              { value: '', label: '-- Sin licencia --' },
              ...licencias.map(l => ({
                value: String(l.id),
                label: `${l.empleado_nombre_completo || ''} · ${l.tipo || ''} · ${String(l.fecha_desde || '').slice(0, 10)}`,
              })),
            ],
            getValue: s => (s.licencia_id ? String(s.licencia_id) : ''),
            parse: v => (v ? Number(v) : null),
            render: s => s.licencia_id
              ? esc(`${s.licencia_tipo || ''} · ${String(s.licencia_desde || '').slice(0, 10)}${s.licencia_hasta ? ` a ${String(s.licencia_hasta).slice(0, 10)}` : ''}`)
              : '<span class="muted">Sin licencia</span>',
          },
          {
            key: 'estado',
            label: 'Estado',
            type: 'select',
            options: ESTADOS_SINIESTRO.map(t => ({ value: t, label: t })),
          },
          { key: 'fecha_alta_medica', label: 'Alta médica', type: 'date', render: s => fmtDate(s.fecha_alta_medica) },
          { key: 'observaciones', label: 'Observaciones', type: 'text' },
        ],
        onDeleteRow: async (s) => {
          if (!(await showConfirmModal('¿Eliminar este siniestro? La licencia vinculada deja de estar paga por ART.'))) return;
          try {
            await api(`/api/nomina/art/siniestros/${s.id}`, { method: 'DELETE' });
            toast('Siniestro eliminado');
            await renderArtView();
          } catch (err) { toast(err.message, true); }
        },
        onCellChange: async ({ row, key, value }) => {
          try {
            const body = { ...row, [key]: value };
            if (key === 'empleado_id') body.empleado_id = Number(value);
            if (key === 'licencia_id') body.licencia_id = value ? Number(value) : null;
            await api(`/api/nomina/art/siniestros/${row.id}`, { method: 'PUT', body: JSON.stringify(body) });
            toast('Siniestro actualizado');
            if (key === 'licencia_id') await renderArtView();
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });
    },
  });
}
