import { api, toast } from '../../../lib/api.js';
import { TIPOS_IMPUESTO } from '../../../lib/ssotConstants.js';
import { esc } from '../../../lib/format.js';
import { showConfirmModal, renderSpreadsheetTable } from '../../../lib/engine/index.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};

export async function renderImpuestosView() {
  const root = document.getElementById('app-view');
  const [config, planCuentasRaw] = await Promise.all([
    api('/api/config'),
    api('/api/tesoreria/plan-cuentas').catch(loadFailed([])),
  ]);
  const impuestos = config.impuestos || [];
  const planCuentas = (planCuentasRaw || []).filter(c => Number(c.activo) !== 0 && Number(c.imputable) !== 0);
  const jurisdicciones = config.jurisdicciones || [];
  const jurMap = new Map(jurisdicciones.map(j => [j.codigo, j.nombre]));
  const empresa = config.empresa || {};
  const planPorId = new Map(planCuentas.map(c => [String(c.id), c]));
  const planPorCodigo = new Map(planCuentas.map(c => [String(c.codigo), c]));
  const cuentaPorDefectoDeEmpresa = (campoCta, codigoFallback) => {
    const porId = empresa[campoCta] ? planPorId.get(String(empresa[campoCta])) : null;
    return porId || planPorCodigo.get(codigoFallback) || null;
  };
  const cuentasPorDefectoSegunTipo = (tipo) => {
    if (tipo === 'iva') {
      return {
        compra: cuentaPorDefectoDeEmpresa('cta_iva_credito_id', '1.1.04'),
        venta: cuentaPorDefectoDeEmpresa('cta_iva_debito_id', '2.1.02'),
      };
    }
    if (tipo === 'retencion') {
      return {
        compra: cuentaPorDefectoDeEmpresa('cta_ret_depositar_id', '2.1.03'),
        venta: cuentaPorDefectoDeEmpresa('cta_perc_sufridas_id', '1.1.05'),
      };
    }
    return {
      compra: cuentaPorDefectoDeEmpresa('cta_perc_sufridas_id', '1.1.05'),
      venta: cuentaPorDefectoDeEmpresa('cta_ret_depositar_id', '2.1.03'),
    };
  };

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Impuestos</h1>
        <p class="muted">IVA, IIBB, percepciones, retenciones y otros tributos aplicables en compras y ventas.</p>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Impuestos</h2>
          <span class="muted text-sm">Click en una celda para editar · Completá la fila inferior para agregar un nuevo impuesto. La cuenta contable separa las percepciones por jurisdicción y régimen; un impuesto nuevo sin cuenta recibe su subcuenta al guardar, salvo el IVA.</span>
        </div>
      </div>
      <div id="impuestos-sheet-host"></div>
    </div>
  `;

  renderSpreadsheetTable(root.querySelector('#impuestos-sheet-host'), {
    rows: impuestos,
    emptyText: 'Sin impuestos configurados.',
    compact: true,
    defaultNewRow: () => ({
      nombre: '',
      codigo: '',
      tipo: TIPOS_IMPUESTO.IVA,
      aplica_a: 'ambos',
      jurisdiccion_codigo: '',
      codigo_regimen: '',
      cuenta_contable_id: '',
      tributo_afip_id: '',
      incluido_en_precio: 0,
      alicuota_defecto: 0,
      base_calculo: 'neto',
      activo: 1,
    }),
    onCreateRow: async ({ row }) => {
      if (!String(row.nombre || '').trim()) return false;
      try {
        const res = await api('/api/impuestos', {
          method: 'POST',
          body: JSON.stringify({
            nombre: String(row.nombre).trim(),
            codigo: row.codigo || '',
            tipo: row.tipo || 'iva',
            aplica_a: row.aplica_a || 'ambos',
            alicuota_defecto: Number(row.alicuota_defecto) || 0,
            base_calculo: row.base_calculo || 'neto',
            jurisdiccion_codigo: row.jurisdiccion_codigo || '',
            codigo_regimen: row.codigo_regimen || '',
            cuenta_contable_id: row.cuenta_contable_id ? Number(row.cuenta_contable_id) : null,
            tributo_afip_id: row.tributo_afip_id ? Number(row.tributo_afip_id) : null,
            incluido_en_precio: Boolean(Number(row.incluido_en_precio)),
          }),
        });
        if (res?.id) row.id = res.id;
        toast('Impuesto agregado');
        return true;
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
    columns: [
      {
        key: 'nombre',
        label: 'Nombre',
        type: 'text',
        parse: (v) => String(v || '').trim(),
        render: (imp) => imp.nombre ? esc(imp.nombre) : '<span class="muted">Nuevo impuesto...</span>',
      },
      { key: 'codigo', label: 'Código', type: 'text', nowrap: true, render: (imp) => `<code>${esc(imp.codigo || '-')}</code>` },
      {
        key: 'tipo',
        label: 'Tipo',
        type: 'select',
        options: [
          { value: 'iva', label: 'IVA' },
          { value: 'percepcion', label: 'Percepción' },
          { value: 'retencion', label: 'Retención' },
          { value: 'impuesto_interno', label: 'Imp. Interno' },
          { value: 'otro', label: 'Otro' },
        ],
      },
      {
        key: 'aplica_a',
        label: 'Aplica a',
        type: 'select',
        options: [
          { value: 'ambos', label: 'Ambos' },
          { value: 'ventas', label: 'Ventas' },
          { value: 'compras', label: 'Compras' },
        ],
      },
      {
        key: 'jurisdiccion_codigo',
        label: 'Jurisdicción',
        type: 'select',
        options: [{ value: '', label: 'Nacional / Sin Jur.' }, ...jurisdicciones.map(j => ({ value: j.codigo, label: `${j.codigo} · ${j.nombre}` }))],
        getValue: (imp) => imp.jurisdiccion_codigo || '',
        render: (imp) => imp.jurisdiccion_codigo ? `<code>${esc(imp.jurisdiccion_codigo)}</code> ${esc(jurMap.get(imp.jurisdiccion_codigo) || '')}` : 'Nacional',
      },
      { key: 'codigo_regimen', label: 'Cód. Rég.', type: 'text', nowrap: true, render: (imp) => imp.codigo_regimen ? `<code>${esc(imp.codigo_regimen)}</code>` : '<span class="muted">-</span>' },
      {
        key: 'cuenta_contable_id',
        label: 'Cuenta contable',
        type: 'select',
        options: [
          { value: '', label: '-- Por defecto --' },
          ...planCuentas.map(pc => ({ value: String(pc.id), label: `${pc.codigo} — ${pc.nombre}` })),
        ],
        getValue: (imp) => imp.cuenta_contable_id ? String(imp.cuenta_contable_id) : '',
        parse: (v) => (v ? Number(v) : null),
        render: (imp) => {
          const pc = planCuentas.find(c => String(c.id) === String(imp.cuenta_contable_id));
          if (pc) return `${esc(pc.codigo)} — ${esc(pc.nombre)}`;
          const defs = cuentasPorDefectoSegunTipo(imp.tipo);
          const fmtDefecto = (plan, lado) => plan ? `${lado} ${esc(plan.codigo)}` : null;
          const partes = [fmtDefecto(defs.compra, 'Compra'), fmtDefecto(defs.venta, 'Venta')].filter(Boolean);
          const titulo = [defs.compra, defs.venta].filter(Boolean).map(p => `${esc(p.codigo)} ${esc(p.nombre)}`).join(' · ');
          return `<span class="muted">Por defecto</span>${partes.length ? `<div class="muted text-xs" title="${titulo}">${partes.join(' · ')}</div>` : ''}`;
        },
      },
      {
        key: 'tributo_afip_id',
        label: 'Tributo AFIP',
        type: 'select',
        options: [
          { value: '', label: '-- Según tipo --' },
          { value: '1', label: '1 · Impuestos nacionales' },
          { value: '2', label: '2 · Impuestos provinciales' },
          { value: '3', label: '3 · Impuestos municipales' },
          { value: '4', label: '4 · Impuestos internos' },
          { value: '5', label: '5 · Ingresos brutos' },
          { value: '6', label: '6 · Percepción de IVA' },
          { value: '7', label: '7 · Percepción de ingresos brutos' },
          { value: '8', label: '8 · Percepciones municipales' },
          { value: '9', label: '9 · Otras percepciones' },
          { value: '13', label: '13 · Percepción de IVA a no categorizado' },
          { value: '99', label: '99 · Otros' },
        ],
        getValue: (imp) => imp.tributo_afip_id ? String(imp.tributo_afip_id) : '',
        parse: (v) => (v ? Number(v) : null),
        render: (imp) => imp.tributo_afip_id ? `<code>${esc(imp.tributo_afip_id)}</code>` : '<span class="muted">Según tipo</span>',
      },
      { key: 'alicuota_defecto', label: 'Alícuota %', type: 'number', step: 0.01, min: 0, align: 'right', render: (imp) => `${Number(imp.alicuota_defecto || 0)}%`, parse: (v) => Number(v) || 0 },
      {
        key: 'incluido_en_precio',
        label: 'Cálculo',
        type: 'select',
        searchable: false,
        options: [
          { value: '0', label: 'Se agrega al imponible' },
          { value: '1', label: 'Incluido en el precio' },
        ],
        getValue: (imp) => (Number(imp.incluido_en_precio) === 1 ? '1' : '0'),
        parse: (v) => (String(v) === '1' ? 1 : 0),
        render: (imp) => Number(imp.incluido_en_precio) === 1 ? 'Incluido en el precio' : 'Se agrega al imponible',
      },
      {
        key: 'base_calculo',
        label: 'Base',
        type: 'select',
        options: [{ value: 'neto', label: 'Neto' }, { value: 'total', label: 'Total' }, { value: 'fijo', label: 'Fijo' }],
      },
      { key: 'activo', label: 'Activo', type: 'checkbox', align: 'center' },
    ],
    onDeleteRow: async (imp) => {
      if (!(await showConfirmModal('¿Eliminar este impuesto?'))) return;
      try {
        await api(`/api/impuestos/${imp.id}`, { method: 'DELETE' });
        toast('Impuesto eliminado');
        await renderImpuestosView();
      } catch (err) { toast(err.message, true); }
    },
    onCellChange: async ({ row, key, value }) => {
      try {
        await api(`/api/impuestos/${row.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            nombre: key === 'nombre' ? value : row.nombre,
            codigo: key === 'codigo' ? value : (row.codigo || ''),
            tipo: key === 'tipo' ? value : row.tipo,
            aplica_a: key === 'aplica_a' ? value : row.aplica_a,
            jurisdiccion_codigo: key === 'jurisdiccion_codigo' ? value : (row.jurisdiccion_codigo || ''),
            codigo_regimen: key === 'codigo_regimen' ? value : (row.codigo_regimen || ''),
            cuenta_contable_id: key === 'cuenta_contable_id' ? (value ? Number(value) : null) : (row.cuenta_contable_id ? Number(row.cuenta_contable_id) : null),
            tributo_afip_id: key === 'tributo_afip_id' ? (value ? Number(value) : null) : (row.tributo_afip_id ? Number(row.tributo_afip_id) : null),
            incluido_en_precio: key === 'incluido_en_precio' ? Boolean(Number(value)) : Boolean(Number(row.incluido_en_precio)),
            alicuota_defecto: key === 'alicuota_defecto' ? value : Number(row.alicuota_defecto || 0),
            base_calculo: key === 'base_calculo' ? value : (row.base_calculo || 'neto'),
            activo: key === 'activo' ? Boolean(Number(value)) : Boolean(row.activo),
          }),
        });
        toast('Impuesto actualizado');
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
  });
}
