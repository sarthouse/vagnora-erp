import { api, toast } from '../../../lib/api.js';
import { TIPOS_IMPUESTO } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderSpreadsheetTable, renderDataTable, showConfirmModal } from '../../../lib/engine/index.js';

function currentMonthRange() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return { desde: `${y}-${m}-01`, hasta: `${y}-${m}-${String(lastDay).padStart(2, '0')}` };
}

export async function renderLibrosFiscalesView() {
  const root = document.getElementById('app-view');
  const defRange = currentMonthRange();
  const jurisdicciones = await api('/api/fiscal/jurisdicciones');
  const jurMap = new Map((jurisdicciones || []).map(j => [j.codigo, j.nombre]));

  const state = {
    tab: 'libro_iva',
    tipoIva: 'ventas',
    incluirNoFiscales: false,
    categoriaAux: 'percepciones',
    jurAux: '',
    tipoJur: 'ventas',
    desde: defRange.desde,
    hasta: defRange.hasta,
  };

  async function renderShell() {
    mountPageView(root, {
      title: 'Libros IVA',
      subtitle: 'Libro IVA Compras y Ventas, Percepciones, Retenciones, Convenio Multilateral y Padrón IIBB.',
      tabs: [
        {
          id: 'libro_iva',
          label: 'Libro IVA',
          html: '<div class="card"><div class="card-body" data-fiscal-body="libro_iva"><div class="empty-state">Cargando...</div></div></div>',
          onMount: (p) => renderLibroIvaTab(p.querySelector('[data-fiscal-body="libro_iva"]')),
        },
        {
          id: 'auxiliares',
          label: 'Percepciones y Retenciones',
          html: '<div class="card"><div class="card-body" data-fiscal-body="auxiliares"><div class="empty-state">Cargando...</div></div></div>',
          onMount: (p) => renderAuxiliaresTab(p.querySelector('[data-fiscal-body="auxiliares"]')),
        },
        {
          id: 'jurisdicciones',
          label: 'Jurisdicciones',
          html: '<div class="card"><div class="card-body" data-fiscal-body="jurisdicciones"><div class="empty-state">Cargando...</div></div></div>',
          onMount: (p) => renderJurisdiccionesTab(p.querySelector('[data-fiscal-body="jurisdicciones"]')),
        },
        {
          id: 'padron',
          label: 'Padrón IIBB',
          html: '<div class="card"><div class="card-body" data-fiscal-body="padron"><div class="empty-state">Cargando...</div></div></div>',
          onMount: (p) => renderPadronTab(p.querySelector('[data-fiscal-body="padron"]')),
        },
      ],
      defaultTab: state.tab,
    });
  }

  async function renderLibroIvaTab(body) {
    const qs = new URLSearchParams({
      tipo: state.tipoIva,
      desde: state.desde,
      hasta: state.hasta,
      incluir_no_fiscales: state.incluirNoFiscales ? '1' : '0',
    });
    const data = await api(`/api/fiscal/libro-iva?${qs.toString()}`);
    const t = data.totales || {};
    const rows = data.rows || [];
    const expQs = new URLSearchParams({ tipo: state.tipoIva, desde: state.desde, hasta: state.hasta });

    body.innerHTML = `
      <form id="form-iva-filtros" class="toolbar sx-ceeb8f">
        <div>
          <label class="block-label">Libro</label>
          <select name="tipoIva" class="w-160">
            <option value="ventas" ${state.tipoIva === 'ventas' ? 'selected' : ''}>Libro IVA Ventas</option>
            <option value="compras" ${state.tipoIva === 'compras' ? 'selected' : ''}>Libro IVA Compras</option>
          </select>
        </div>
        <div>
          <label class="block-label">Desde</label>
          <input type="date" name="desde" value="${esc(state.desde)}" />
        </div>
        <div>
          <label class="block-label">Hasta</label>
          <input type="date" name="hasta" value="${esc(state.hasta)}" />
        </div>
        <label class="switch-field sx-0bada7">
          <input type="checkbox" name="incluirNoFiscales" ${state.incluirNoFiscales ? 'checked' : ''} /><span>Incluir no fiscales (X)</span>
        </label>
        <button type="submit" class="btn btn-primary">Filtrar</button>
        <div class="sx-e8caa4">
          <a class="btn" href="/api/fiscal/libro-iva/export?${expQs.toString()}&archivo=cbte" target="_blank" rel="noopener">TXT Comprobantes (ARCA)</a>
          <a class="btn" href="/api/fiscal/libro-iva/export?${expQs.toString()}&archivo=alicuotas" target="_blank" rel="noopener">TXT Alícuotas (ARCA)</a>
        </div>
      </form>

      <div class="kpis mb-lg">
        <div class="kpi-card"><span class="kpi-label">Comprobantes</span><strong class="kpi-value">${t.cantidad || 0}</strong></div>
        <div class="kpi-card"><span class="kpi-label">Neto Gravado</span><strong class="kpi-value">${fmtMoney((t.neto_21 || 0) + (t.neto_10_5 || 0) + (t.neto_27 || 0) + (t.neto_otros || 0))}</strong></div>
        <div class="kpi-card"><span class="kpi-label">IVA Liquidado</span><strong class="kpi-value">${fmtMoney((t.iva_21 || 0) + (t.iva_10_5 || 0) + (t.iva_27 || 0) + (t.iva_otros || 0))}</strong></div>
        <div class="kpi-card"><span class="kpi-label">Exento / No Grav.</span><strong class="kpi-value">${fmtMoney(t.exento_no_gravado || 0)}</strong></div>
        <div class="kpi-card"><span class="kpi-label">Percepciones</span><strong class="kpi-value">${fmtMoney((t.percepciones_iva || 0) + (t.percepciones_iibb || 0))}</strong></div>
        <div class="kpi-card"><span class="kpi-label">Total Período</span><strong class="kpi-value accent">${fmtMoney(t.total || 0)}</strong></div>
      </div>

      <div id="libro-iva-table"></div>
    `;

    renderDataTable(body.querySelector('#libro-iva-table'), {
      rows,
      selectable: false,
      emptyText: 'Sin comprobantes fiscales en el período.',
      exportFilename: `libro_iva_${state.tipoIva}.csv`,
      columns: [
        { label: 'Fecha', render: r => fmtDate(r.fecha) },
        { label: 'Cbte.', render: r => `<code>${esc(r.tipo_comprobante)} (${esc(r.afip_cod)})</code>` },
        { label: 'Número', render: r => `${esc(r.numero)}` },
        { label: 'Razón Social', render: r => esc(r.razon_social) },
        { label: 'CUIT', render: r => esc(r.cuit || '-') },
        { label: 'Cond. IVA', render: r => esc(r.condicion_iva) },
        { label: 'Neto 21%', align: 'right', render: r => fmtMoney(r.neto_21) },
        { label: 'IVA 21%', align: 'right', render: r => fmtMoney(r.iva_21) },
        { label: 'Otros Netos', align: 'right', render: r => fmtMoney((r.neto_10_5 || 0) + (r.neto_27 || 0) + (r.neto_otros || 0)) },
        { label: 'Otros IVA', align: 'right', render: r => fmtMoney((r.iva_10_5 || 0) + (r.iva_27 || 0) + (r.iva_otros || 0)) },
        { label: 'Exento/NG', align: 'right', render: r => fmtMoney(r.exento_no_gravado) },
        { label: 'Percep.', align: 'right', render: r => fmtMoney((r.percepciones_iva || 0) + (r.percepciones_iibb || 0) + (r.otros_impuestos || 0)) },
        { label: 'Total', align: 'right', render: r => `<strong>${fmtMoney(r.total)}</strong>` },
      ],
    });

    body.querySelector('#form-iva-filtros')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      state.tipoIva = fd.get('tipoIva') || 'ventas';
      state.desde = fd.get('desde') || '';
      state.hasta = fd.get('hasta') || '';
      state.incluirNoFiscales = Boolean(fd.get('incluirNoFiscales'));
      renderLibroIvaTab(body);
    });
  }

  async function renderAuxiliaresTab(body) {
    const qs = new URLSearchParams({
      categoria: state.categoriaAux,
      jurisdiccion_codigo: state.jurAux,
      desde: state.desde,
      hasta: state.hasta,
    });
    const data = await api(`/api/fiscal/libros-auxiliares?${qs.toString()}`);
    const rows = data.rows || [];
    const resumen = data.resumen || [];
    const expQs = new URLSearchParams({ categoria: state.categoriaAux, desde: state.desde, hasta: state.hasta });

    body.innerHTML = `
      <form id="form-aux-filtros" class="toolbar sx-ceeb8f">
        <div>
          <label class="block-label">Libro Auxiliar</label>
          <select name="categoriaAux" class="sx-66ee75">
            <option value="percepciones" ${state.categoriaAux === 'percepciones' ? 'selected' : ''}>Percepciones</option>
            <option value="retenciones" ${state.categoriaAux === 'retenciones' ? 'selected' : ''}>Retenciones</option>
            <option value="todas" ${state.categoriaAux === 'todas' ? 'selected' : ''}>Todas</option>
          </select>
        </div>
        <div>
          <label class="block-label">Jurisdicción</label>
          <select name="jurAux" class="sx-8f7787">
            <option value="">-- Todas --</option>
            ${(jurisdicciones || []).map(j => `<option value="${esc(j.codigo)}" ${state.jurAux === j.codigo ? 'selected' : ''}>${esc(j.codigo)} · ${esc(j.nombre)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block-label">Desde</label>
          <input type="date" name="desde" value="${esc(state.desde)}" />
        </div>
        <div>
          <label class="block-label">Hasta</label>
          <input type="date" name="hasta" value="${esc(state.hasta)}" />
        </div>
        <button type="submit" class="btn btn-primary">Filtrar</button>
        <div class="sx-e8caa4">
          <a class="btn" href="/api/fiscal/libros-auxiliares/sicore?${expQs.toString()}" target="_blank" rel="noopener">Exportar SICORE (.txt)</a>
          <a class="btn" href="/api/fiscal/libros-auxiliares/sifere?${expQs.toString()}" target="_blank" rel="noopener">Exportar SIFERE (.txt)</a>
        </div>
      </form>

      <div class="kpis mb-lg">
        <div class="kpi-card"><span class="kpi-label">Registros</span><strong class="kpi-value">${rows.length}</strong></div>
        <div class="kpi-card"><span class="kpi-label">Total Período</span><strong class="kpi-value accent">${fmtMoney(data.total || 0)}</strong></div>
        ${resumen.slice(0, 4).map(r => `
          <div class="kpi-card"><span class="kpi-label">${esc(r.nombre)} (${esc(r.direccion)})</span><strong class="kpi-value">${fmtMoney(r.monto)}</strong></div>
        `).join('')}
      </div>

      <div id="aux-table-wrap"></div>
    `;

    renderDataTable(body.querySelector('#aux-table-wrap'), {
      rows,
      selectable: false,
      emptyText: 'Sin percepciones ni retenciones en el período.',
      exportFilename: `auxiliar_${state.categoriaAux}.csv`,
      columns: [
        { label: 'Fecha', render: r => fmtDate(r.fecha) },
        { label: 'Dirección', render: r => `<span class="badge ${r.origen === 'venta' || r.origen === 'pago' ? 'badge-ok' : 'badge-muted'}">${esc(r.direccion)}</span>` },
        { label: 'Comprobante / Cert.', render: r => `${esc(r.comprobante || '-')}` },
        { label: 'Contacto', render: r => esc(r.contacto_razon_social || r.contacto_nombre || '-') },
        { label: 'CUIT', render: r => esc(r.cuit || '-') },
        { label: 'Jur.', render: r => `<code>${esc(r.jurisdiccion_codigo || 'NAC')}</code>` },
        { label: 'Rég.', render: r => `<code>${esc(r.codigo_regimen || '-')}</code>` },
        { label: 'Impuesto', render: r => esc(r.impuesto_nombre) },
        { label: 'Base', align: 'right', render: r => fmtMoney(r.base_imponible) },
        { label: 'Alíc.', align: 'right', render: r => `${Number(r.alicuota || 0)}%` },
        { label: 'Monto', align: 'right', render: r => `<strong>${fmtMoney(r.monto_neto ?? r.monto)}</strong>` },
        {
          label: 'Acciones',
          render: r => r.origen === 'pago'
            ? renderActionBtn({ icon: 'pdf', title: 'Descargar Certificado de Retención PDF', href: `/api/print/certificado-retencion/${r.id}/pdf`, dataLink: false, attrs: { target: '_blank', rel: 'noopener' } })
            : '-',
        },
      ],
    });

    body.querySelector('#form-aux-filtros')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      state.categoriaAux = fd.get('categoriaAux') || 'percepciones';
      state.jurAux = fd.get('jurAux') || '';
      state.desde = fd.get('desde') || '';
      state.hasta = fd.get('hasta') || '';
      renderAuxiliaresTab(body);
    });
  }

  async function renderJurisdiccionesTab(body) {
    const qs = new URLSearchParams({ tipo: state.tipoJur, desde: state.desde, hasta: state.hasta });
    const data = await api(`/api/fiscal/reporte-jurisdicciones?${qs.toString()}`);
    const rows = data.rows || [];

    body.innerHTML = `
      <form id="form-jur-filtros" class="toolbar sx-ceeb8f">
        <div>
          <label class="block-label">Operaciones</label>
          <select name="tipoJur" class="w-160">
            <option value="ventas" ${state.tipoJur === 'ventas' ? 'selected' : ''}>Ventas</option>
            <option value="compras" ${state.tipoJur === 'compras' ? 'selected' : ''}>Compras</option>
          </select>
        </div>
        <div>
          <label class="block-label">Desde</label>
          <input type="date" name="desde" value="${esc(state.desde)}" />
        </div>
        <div>
          <label class="block-label">Hasta</label>
          <input type="date" name="hasta" value="${esc(state.hasta)}" />
        </div>
        <button type="submit" class="btn btn-primary">Filtrar</button>
      </form>

      <div class="kpis mb-lg">
        <div class="kpi-card"><span class="kpi-label">Jurisdicciones con actividad</span><strong class="kpi-value">${rows.length}</strong></div>
        <div class="kpi-card"><span class="kpi-label">Total Período</span><strong class="kpi-value accent">${fmtMoney(data.total || 0)}</strong></div>
      </div>

      <div id="jur-table-wrap"></div>
    `;

    renderDataTable(body.querySelector('#jur-table-wrap'), {
      rows,
      selectable: false,
      emptyText: 'Sin operaciones en el período.',
      exportFilename: `jurisdicciones_${state.tipoJur}.csv`,
      columns: [
        { label: 'Cód. SIFERE', render: r => `<code>${esc(r.codigo)}</code>` },
        { label: 'Jurisdicción', render: r => `${esc(r.nombre)}` },
        { label: 'Comprobantes', align: 'right', render: r => String(r.cantidad) },
        { label: 'Neto Gravado / Base', align: 'right', render: r => fmtMoney(r.neto) },
        { label: 'IVA', align: 'right', render: r => fmtMoney(r.iva) },
        { label: 'Percepciones / Otros', align: 'right', render: r => fmtMoney(r.otros_impuestos) },
        { label: 'Total', align: 'right', render: r => `<strong>${fmtMoney(r.total)}</strong>` },
        { label: '% Part.', align: 'right', render: r => `${Number(r.porcentaje || 0).toFixed(2)}%` },
      ],
    });

    body.querySelector('#form-jur-filtros')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      state.tipoJur = fd.get('tipoJur') || 'ventas';
      state.desde = fd.get('desde') || '';
      state.hasta = fd.get('hasta') || '';
      renderJurisdiccionesTab(body);
    });
  }

  async function renderPadronTab(body) {
    const items = await api('/api/fiscal/padron');
    body.innerHTML = `
      <form id="form-padron-import" class="card mb-md">
        <div class="card-header"><h2>Importar Padrón ARBA / AGIP</h2></div>
        <div class="form-grid">
          <label>
            <span>Jurisdicción</span>
            <select name="jurisdiccion_codigo">
              ${(jurisdicciones || []).map(j => `<option value="${esc(j.codigo)}" ${j.codigo === '902' ? 'selected' : ''}>${esc(j.codigo)} · ${esc(j.nombre)}</option>`).join('')}
            </select>
          </label>
          <label>
            <span>Tipo</span>
            <select name="tipo">
              <option value="percepcion">Percepción</option>
              <option value="retencion">Retención</option>
            </select>
          </label>
          <label class="full">
            <span>Líneas (CUIT;alícuota)</span>
            <textarea name="contenido" rows="3" placeholder="30-71111111-9;3.5"></textarea>
          </label>
          <div class="full"><button type="submit" class="btn">Importar Líneas</button></div>
        </div>
      </form>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Padrón de Alícuotas IIBB</h2>
            <span class="muted text-sm">Click en una celda para editar o completá la fila inferior para agregar un CUIT.</span>
          </div>
        </div>
        <div id="padron-sheet-host"></div>
      </div>
    `;

    renderSpreadsheetTable(body.querySelector('#padron-sheet-host'), {
      rows: items,
      emptyText: 'Sin registros en el padrón de alícuotas.',
      compact: true,
      defaultNewRow: () => ({
        cuit: '',
        jurisdiccion_codigo: '902',
        tipo: TIPOS_IMPUESTO.PERCEPCION,
        alicuota: 3.0,
        origen: 'manual',
      }),
      onCreateRow: async ({ row }) => {
        if (!String(row.cuit || '').trim()) return false;
        try {
          await api('/api/fiscal/padron', {
            method: 'POST',
            body: JSON.stringify({
              cuit: String(row.cuit).trim(),
              jurisdiccion_codigo: row.jurisdiccion_codigo || '902',
              tipo: row.tipo || 'percepcion',
              alicuota: Number(row.alicuota) || 0,
            }),
          });
          toast('Alícuota guardada en padrón');
          await renderPadronTab(body);
          return false;
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
      columns: [
        {
          key: 'cuit',
          label: 'CUIT',
          type: 'text',
          nowrap: true,
          parse: v => String(v || '').trim(),
          render: p => (p.cuit ? `<code>${esc(p.cuit)}</code>` : '<span class="muted">20-12345678-9</span>'),
        },
        {
          key: 'jurisdiccion_codigo',
          label: 'Jurisdicción',
          type: 'select',
          options: (jurisdicciones || []).map(j => ({ value: j.codigo, label: `${j.codigo} · ${j.nombre}` })),
          render: p => `${esc(p.jurisdiccion_codigo)} · ${esc(jurMap.get(p.jurisdiccion_codigo) || '')}`,
        },
        {
          key: 'tipo',
          label: 'Tipo',
          type: 'select',
          options: [
            { value: 'percepcion', label: 'Percepción' },
            { value: 'retencion', label: 'Retención' },
          ],
        },
        {
          key: 'alicuota',
          label: 'Alícuota %',
          type: 'number',
          step: 0.01,
          min: 0,
          max: 30,
          align: 'right',
          parse: v => Number(v) || 0,
          render: p => `<strong>${Number(p.alicuota || 0)}%</strong>`,
        },
        {
          key: 'origen',
          label: 'Origen',
          editable: () => false,
          render: p => esc(p.origen || 'manual'),
        },
      ],
      onCellChange: async ({ row, key, value }) => {
        try {
          await api('/api/fiscal/padron', {
            method: 'POST',
            body: JSON.stringify({
              cuit: key === 'cuit' ? String(value).trim() : row.cuit,
              jurisdiccion_codigo: key === 'jurisdiccion_codigo' ? value : row.jurisdiccion_codigo,
              tipo: key === 'tipo' ? value : row.tipo,
              alicuota: key === 'alicuota' ? Number(value) : Number(row.alicuota || 0),
            }),
          });
          toast('Alícuota actualizada en padrón');
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
      onDeleteRow: async (p) => {
        if (!(await showConfirmModal('¿Eliminar este registro del padrón?'))) return;
        try {
          await api(`/api/fiscal/padron/${p.id}`, { method: 'DELETE' });
          toast('Registro eliminado');
          await renderPadronTab(body);
        } catch (err) {
          toast(err.message, true);
        }
      },
    });

    body.querySelector('#form-padron-import')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api('/api/fiscal/padron/import', {
          method: 'POST',
          body: JSON.stringify({
            jurisdiccion_codigo: fd.get('jurisdiccion_codigo'),
            tipo: fd.get('tipo'),
            contenido: fd.get('contenido'),
          }),
        });
        toast(`Importadas ${res.imported || 0} alícuotas`);
        renderPadronTab(body);
      } catch (err) { toast(err.message, true); }
    });
  }

  await renderShell();
}
