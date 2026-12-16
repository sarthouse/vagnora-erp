import { api, toast } from '../../../lib/api.js';
import { TIPOS_PLAN_CUENTA } from '../../../lib/ssotConstants.js';
import { esc } from '../../../lib/format.js';
import { showConfirmModal, renderSpreadsheetTable, mountPageView } from '../../../lib/engine/index.js';

export async function renderEtapasView() {
  const root = document.getElementById('app-view');
  const [config, talleres, planCuentas, tarifas] = await Promise.all([
    api('/api/config'),
    api('/api/contactos?es_taller=1').catch(() => []),
    api('/api/tesoreria/plan-cuentas').catch(() => []),
    api('/api/taller-tarifas').catch(() => []),
  ]);
  const etapas = config.etapas || [];
  const cuentasEgreso = (planCuentas || []).filter(c => Number(c.activo) !== 0 && Number(c.imputable) !== 0 && (c.tipo === TIPOS_PLAN_CUENTA.EGRESO || c.tipo === TIPOS_PLAN_CUENTA.ACTIVO));

  mountPageView(root, {
    title: 'Etapas',
    subtitle: 'Plantilla base de etapas para nuevas recetas.',
    bodyHtml: `
    <div class="card">
      <div class="card-header">
        <h2>Etapas</h2>
      </div>
      <div id="etapas-sheet-host"></div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Tarifas por taller</h2>
          <span class="muted text-sm">Precio por unidad acordado con cada taller. Al crear una orden, la tarifa vigente queda guardada en la etapa.</span>
        </div>
      </div>
      <div id="taller-tarifas-sheet-host"></div>
    </div>
  `,
  });

  renderSpreadsheetTable(root.querySelector('#etapas-sheet-host'), {
    rows: etapas,
    emptyText: 'Sin etapas configuradas.',
    compact: true,
    defaultNewRow: () => ({
      orden: etapas.length + 1,
      nombre: '',
      descripcion: '',
      dias_estimados: 3,
      costo_unidad: 0,
      minutos_por_unidad: 0,
      taller_id: null,
      plan_cuenta_id: null,
      depende_de_id: null,
    }),
    onCreateRow: async ({ row }) => {
      if (!String(row.nombre || '').trim()) return false;
      try {
        const res = await api('/api/etapas', {
          method: 'POST',
          body: JSON.stringify({
            orden: Number(row.orden) || 1,
            nombre: String(row.nombre).trim(),
            descripcion: row.descripcion || '',
            dias_estimados: Number(row.dias_estimados) || 0,
            costo_unidad: Number(row.costo_unidad) || 0,
            minutos_por_unidad: Number(row.minutos_por_unidad) || 0,
            taller_id: row.taller_id ? Number(row.taller_id) : null,
            plan_cuenta_id: row.plan_cuenta_id ? Number(row.plan_cuenta_id) : null,
            depende_de_id: row.depende_de_id ? Number(row.depende_de_id) : null,
          }),
        });
        if (res?.id) row.id = res.id;
        toast('Etapa agregada');
        return true;
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
    columns: [
      { key: 'orden', label: 'Orden', type: 'number', min: 1, step: 1, align: 'right', parse: (v) => Math.max(1, Number(v) || 1) },
      { key: 'nombre', label: 'Etapa', type: 'text', parse: (v) => String(v || '').trim(), render: (et) => et.nombre ? esc(et.nombre) : '<span class="muted">Nueva etapa...</span>' },
      { key: 'descripcion', label: 'Descripción', type: 'text', render: (et) => et.descripcion ? esc(et.descripcion) : '<span class="muted">Sin descripción</span>' },
      { key: 'dias_estimados', label: 'Días Est.', type: 'number', min: 0, step: 1, align: 'right', nowrap: true, render: (et) => `${et.dias_estimados} días`, parse: (v) => Math.max(0, Number(v) || 0) },
      { key: 'costo_unidad', label: 'Costo / u.', type: 'number', min: 0, step: 0.01, align: 'right', nowrap: true, parse: (v) => Math.max(0, Number(v) || 0) },
      { key: 'minutos_por_unidad', label: 'Min / u.', type: 'number', min: 0, step: 0.1, align: 'right', nowrap: true, parse: (v) => Math.max(0, Number(v) || 0), render: (et) => et.minutos_por_unidad ? `${et.minutos_por_unidad} min` : '<span class="muted">-</span>' },
      {
        key: 'taller_id',
        label: 'Taller',
        type: 'select',
        options: [{ value: '', label: '-- Sin taller --' }, ...talleres.map(t => ({ value: String(t.id), label: t.nombre }))],
        getValue: (et) => (et.taller_id ? String(et.taller_id) : ''),
        parse: (v) => (v ? Number(v) : null),
      },
      {
        key: 'plan_cuenta_id',
        label: 'Cuenta Contable',
        type: 'select',
        options: [{ value: '', label: '-- Cuenta por defecto --' }, ...cuentasEgreso.map(c => ({ value: String(c.id), label: `${c.codigo} · ${c.nombre}` }))],
        getValue: (et) => (et.plan_cuenta_id ? String(et.plan_cuenta_id) : ''),
        parse: (v) => (v ? Number(v) : null),
      },
      {
        key: 'depende_de_id',
        label: 'Depende de',
        type: 'select',
        options: (et) => [{ value: '', label: '-- Ninguna --' }, ...etapas.filter(o => o.id !== et.id).map(o => ({ value: String(o.id), label: o.nombre }))],
        getValue: (et) => (et.depende_de_id ? String(et.depende_de_id) : ''),
        parse: (v) => (v ? Number(v) : null),
      },
    ],
    onDeleteRow: async (et) => {
      if (!(await showConfirmModal('¿Eliminar esta etapa de la plantilla?'))) return;
      try {
        await api(`/api/etapas/${et.id}`, { method: 'DELETE' });
        toast('Etapa eliminada');
        await renderEtapasView();
      } catch (err) {
        toast(err.message, true);
      }
    },
    onCellChange: async ({ row, key, value }) => {
      try {
        await api(`/api/etapas/${row.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            orden: key === 'orden' ? value : (Number(row.orden) || 1),
            nombre: key === 'nombre' ? value : row.nombre,
            descripcion: key === 'descripcion' ? value : (row.descripcion || ''),
            dias_estimados: key === 'dias_estimados' ? value : (Number(row.dias_estimados) || 0),
            costo_unidad: key === 'costo_unidad' ? value : (Number(row.costo_unidad) || 0),
            minutos_por_unidad: key === 'minutos_por_unidad' ? value : (Number(row.minutos_por_unidad) || 0),
            taller_id: key === 'taller_id' ? value : (row.taller_id || null),
            plan_cuenta_id: key === 'plan_cuenta_id' ? value : (row.plan_cuenta_id || null),
            depende_de_id: key === 'depende_de_id' ? value : (row.depende_de_id || null),
          }),
        });
        toast('Etapa actualizada');
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
  });

  const buildTarifaPayload = (row) => ({
    taller_id: row.taller_id ? Number(row.taller_id) : null,
    etapa_id: row.etapa_id ? Number(row.etapa_id) : null,
    precio_unidad: Number(row.precio_unidad || 0),
    activo: Number(row.activo ?? 1) ? 1 : 0,
  });

  renderSpreadsheetTable(root.querySelector('#taller-tarifas-sheet-host'), {
    rows: tarifas || [],
    emptyText: 'Sin tarifas acordadas. Sin acuerdo se usa el Costo / u. de la etapa.',
    compact: true,
    defaultNewRow: () => ({
      taller_id: null,
      etapa_id: null,
      precio_unidad: 0,
      activo: 1,
    }),
    onCreateRow: async ({ row }) => {
      if (!row.taller_id) return false;
      try {
        const res = await api('/api/taller-tarifas', { method: 'POST', body: JSON.stringify(buildTarifaPayload(row)) });
        if (res?.id) row.id = res.id;
        toast('Tarifa agregada');
        return true;
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
    columns: [
      {
        key: 'taller_id',
        label: 'Taller',
        type: 'select',
        options: [{ value: '', label: '-- Elegir taller --' }, ...talleres.map(t => ({ value: String(t.id), label: t.nombre }))],
        getValue: (t) => (t.taller_id ? String(t.taller_id) : ''),
        parse: (v) => (v ? Number(v) : null),
        render: (t) => esc(t.taller_nombre || ''),
      },
      {
        key: 'etapa_id',
        label: 'Etapa',
        type: 'select',
        options: [{ value: '', label: 'Todas las etapas' }, ...etapas.map(et => ({ value: String(et.id), label: et.nombre }))],
        getValue: (t) => (t.etapa_id ? String(t.etapa_id) : ''),
        parse: (v) => (v ? Number(v) : null),
        render: (t) => esc(t.etapa_nombre || 'Todas las etapas'),
      },
      { key: 'precio_unidad', label: 'Precio / u. ($)', type: 'number', min: 0, step: 0.01, align: 'right', nowrap: true, parse: (v) => Math.max(0, Number(v) || 0) },
      { key: 'vigencia', label: 'Vigencia', type: 'readonly', render: (t) => `${esc(t.vigencia_desde || '…')} a ${esc(t.vigencia_hasta || 'actual')}` },
      { key: 'activo', label: 'Activa', type: 'checkbox', align: 'center', getValue: (t) => (Number(t.activo) !== 0 ? 1 : 0), parse: (v) => (v ? 1 : 0) },
    ],
    onDeleteRow: async (t) => {
      if (!(await showConfirmModal('¿Eliminar esta tarifa de taller?'))) return;
      try {
        await api(`/api/taller-tarifas/${t.id}`, { method: 'DELETE' });
        toast('Tarifa eliminada');
        await renderEtapasView();
      } catch (err) {
        toast(err.message, true);
      }
    },
    onCellChange: async ({ row, key, value }) => {
      try {
        await api(`/api/taller-tarifas/${row.id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...buildTarifaPayload(row), [key]: value }),
        });
        toast('Tarifa actualizada');
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
  });
}
