import { api, toast } from '../../../lib/api.js';
import { CARACTERES_DOCUMENTO, CLASES_DOCUMENTO } from '../../../lib/ssotConstants.js';
import { esc } from '../../../lib/format.js';
import { renderFilterBar, renderSpreadsheetTable, mountViewSchema, showFormModal } from '../../../lib/engine/index.js';
import { reloadComprobantesCatalog } from '../../../lib/comprobantesAr.js';

let activeCompTab = 'tipos';

export async function renderTiposComprobanteView() {
  const root = document.getElementById('app-view');
  const [tiposInit, secuenciasInit] = await Promise.all([
    api('/api/config/tipos-comprobante'),
    api('/api/secuencias').catch(() => []),
  ]);
  let tipos = tiposInit || [];
  const esSecuenciaGeneralViva = (s) => Number(s.activo) !== 0
    && !String(s.codigo || '').startsWith('cbte:')
    && !s.tipo_comprobante_code;
  let secuenciasGenerales = (secuenciasInit || []).filter(esSecuenciaGeneralViva);
  let filterGrupo = '';
  let search = '';

  const filterRows = () => {
    const q = search.trim().toLowerCase();
    return (tipos || []).filter(t => {
      if (filterGrupo === 'facturas_fiscales' && !(t.clase === CLASES_DOCUMENTO.FACTURA && t.caracter === CARACTERES_DOCUMENTO.FISCAL)) return false;
      if (filterGrupo === 'nota_credito' && !(t.clase === CLASES_DOCUMENTO.NOTA_CREDITO && t.caracter === CARACTERES_DOCUMENTO.FISCAL)) return false;
      if (filterGrupo === 'nota_debito' && !(t.clase === CLASES_DOCUMENTO.NOTA_DEBITO && t.caracter === CARACTERES_DOCUMENTO.FISCAL)) return false;
      if (filterGrupo === 'internos' && t.caracter !== CARACTERES_DOCUMENTO.INTERNO) return false;
      if (q) {
        const hay = `${t.code} ${t.codigo_afip} ${t.nombre} ${t.label} ${t.letra} ${t.prefijo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  };

  const draw = () => {
    const rows = filterRows();
    mountViewSchema(root, {
      entity: 'tipos_comprobante',
      title: 'Comprobantes y Secuencias',
      subtitle: 'Activá tipos de comprobante AFIP/ARCA e internos con su secuencia correlativa independiente, y administrá las secuencias generales.',
      badge: { text: `${tipos.filter(t => Number(t.activo) === 1).length} activos`, className: 'badge-ok' },
      statusbar: {
        actions: [
          {
            label: '+ Nuevo Comprobante Interno',
            primary: true,
            onClick: async () => {
              const res = await showFormModal({
                title: 'Nuevo Comprobante Interno',
                submitLabel: 'Crear Comprobante',
                fields: [
                  { name: 'code', label: 'Código (ej. PRE-X, REM-X) *', required: true, placeholder: 'EJ-X' },
                  { name: 'nombre', label: 'Nombre *', required: true, placeholder: 'Comprobante Interno...' },
                  { name: 'clase', label: 'Clase *', type: 'select', value: 'factura', options: [
                    { value: 'factura', label: 'Factura / Venta' },
                    { value: 'nota_credito', label: 'Nota de Crédito' },
                    { value: 'nota_debito', label: 'Nota de Débito' },
                  ] },
                  { name: 'prefijo', label: 'Prefijo de numeración *', required: true, placeholder: 'EJX' },
                  { name: 'siguiente_numero', label: 'Próximo número', type: 'number', value: 1 },
                ],
              });
              if (!res) return;
              try {
                await api('/api/config/tipos-comprobante', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...res,
                    caracter: CARACTERES_DOCUMENTO.INTERNO,
                    letra: 'X',
                    grupo: 'Comprobantes Internos',
                    codigo_afip: '099',
                    usa_ventas: 1,
                    usa_compras: 1,
                    activo: 1,
                  }),
                });
                toast('Comprobante interno creado');
                await reloadComprobantesCatalog();
                tipos = await api('/api/config/tipos-comprobante');
                draw();
              } catch (err) { toast(err.message, true); }
            },
          },
        ],
      },
      kpis: [],
      defaultTab: activeCompTab,
      sheet: {
        tabs: [
          {
            id: 'tipos',
            label: 'Tipos de Comprobante',
            badge: rows.length,
            onMount: (panelEl) => {
              panelEl.innerHTML = `<div id="tc-filters" class="mb-md"></div><div class="card"><div id="tc-sheet-host"></div></div>`;
              renderFilterBar(panelEl.querySelector('#tc-filters'), {
                searchValue: search,
                searchPlaceholder: 'Buscar por código, código AFIP, letra o prefijo...',
                filters: [
                  {
                    name: 'grupo',
                    value: filterGrupo,
                    options: [
                      { value: '', label: 'Todos los comprobantes' },
                      { value: 'facturas_fiscales', label: 'Facturas Fiscales' },
                      { value: 'nota_credito', label: 'Notas de Crédito' },
                      { value: 'nota_debito', label: 'Notas de Débito' },
                      { value: 'internos', label: 'Internos' },
                    ],
                  },
                ],
                onChange: (vals) => {
                  search = vals.search || '';
                  filterGrupo = vals.grupo || '';
                  draw();
                },
              });

              renderSpreadsheetTable(panelEl.querySelector('#tc-sheet-host'), {
                rows,
                emptyText: 'No hay tipos de comprobante que coincidan con el filtro.',
                columns: [
                  { key: 'code', label: 'Código', type: 'readonly', width: '90px', render: r => `${esc(r.code)}` },
                  { key: 'codigo_afip', label: 'AFIP', type: 'readonly', width: '65px', align: 'center', render: r => `<span class="badge badge-muted">${esc(r.codigo_afip || '-')}</span>` },
                  { key: 'nombre', label: 'Comprobante', type: 'readonly', render: r => `${esc(r.nombre)} <span class="muted text-xs">(${esc(r.grupo || '')})</span>` },
                  { key: 'letra', label: 'Letra', type: 'readonly', width: '60px', align: 'center', render: r => `<strong>${esc(r.letra)}</strong>` },
                  { key: 'prefijo', label: 'Prefijo', type: 'text', width: '90px', editable: true },
                  { key: 'siguiente_numero', label: 'Próx. Nº', type: 'number', width: '100px', align: 'right', min: 1, step: 1, editable: true },
                  { key: 'usa_ventas', label: 'Ventas', type: 'checkbox', width: '75px', align: 'center', editable: true },
                  { key: 'usa_compras', label: 'Compras', type: 'checkbox', width: '80px', align: 'center', editable: true },
                  { key: 'activo', label: 'Activo', type: 'checkbox', width: '75px', align: 'center', editable: true },
                ],
                onCellChange: async ({ row, key, value }) => {
                  try {
                    const payload = { [key]: (key === 'activo' || key === 'usa_ventas' || key === 'usa_compras') ? (value ? 1 : 0) : value };
                    await api(`/api/config/tipos-comprobante/${row.id}`, {
                      method: 'PUT',
                      body: JSON.stringify(payload),
                    });
                    row[key] = payload[key];
                    await reloadComprobantesCatalog();
                    toast(`${row.code} actualizado`);
                  } catch (err) {
                    toast(err.message, true);
                    tipos = await api('/api/config/tipos-comprobante');
                    draw();
                  }
                },
              });
            },
          },
          {
            id: 'secuencias',
            label: 'Secuencias Generales',
            badge: secuenciasGenerales.length,
            onMount: (panelEl) => {
              panelEl.innerHTML = `<div class="card"><div id="sec-gen-host"></div></div>`;
              renderSpreadsheetTable(panelEl.querySelector('#sec-gen-host'), {
                rows: secuenciasGenerales,
                emptyText: 'No hay secuencias generales configuradas.',
                columns: [
                  { key: 'codigo', label: 'Código', type: 'readonly', width: '140px', render: r => `${esc(r.codigo)}` },
                  { key: 'nombre', label: 'Nombre', type: 'text', editable: true },
                  {
                    key: 'dominio',
                    label: 'Dominio',
                    type: 'select',
                    width: '130px',
                    editable: true,
                    options: ['general', 'compras', 'ventas', 'inventario', 'produccion', 'tesoreria', 'contabilidad', 'rrhh'].map(d => ({ value: d, label: d })),
                  },
                  { key: 'prefijo', label: 'Prefijo', type: 'text', width: '90px', editable: true },
                  { key: 'padding', label: 'Relleno', type: 'number', width: '80px', align: 'right', min: 1, max: 12, editable: true },
                  { key: 'siguiente_numero', label: 'Próx. Nº', type: 'number', width: '100px', align: 'right', min: 1, editable: true },
                  { key: 'usa_punto_venta', label: 'Usa PV', type: 'checkbox', width: '80px', align: 'center', editable: true },
                  { key: 'formato_anio', label: 'Formato año', type: 'checkbox', width: '95px', align: 'center', editable: true, help: 'Solo sin PV: el correlativo se reinicia cada año (PREFIJO-AAAA-0001)' },
                  { key: 'activo', label: 'Activa', type: 'checkbox', width: '75px', align: 'center', editable: true },
                ],
                onCellChange: async ({ row, key, value }) => {
                  try {
                    const payload = {
                      [key]: (key === 'usa_punto_venta' || key === 'formato_anio' || key === 'activo')
                        ? Boolean(value)
                        : (key === 'padding' || key === 'siguiente_numero' ? Number(value) : value),
                    };
                    await api(`/api/secuencias/${row.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                    toast(`Secuencia ${row.codigo} actualizada`);
                  } catch (err) {
                    toast(err.message, true);
                    const allSeq = await api('/api/secuencias').catch(() => []);
                    secuenciasGenerales = (allSeq || []).filter(esSecuenciaGeneralViva);
                    draw();
                  }
                },
              });
            },
          },
        ],
      },
      onTabChange: (tabId) => { activeCompTab = tabId; },
    });
  };

  draw();
}
