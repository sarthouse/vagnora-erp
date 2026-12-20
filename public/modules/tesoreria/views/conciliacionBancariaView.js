import { TIPOS_CUENTA_TESORERIA } from '../../../lib/ssotConstants.js';
import { api, toast } from '../../../lib/api.js';
import { esc, estadoBadge, fmtDate, fmtMoney } from '../../../lib/format.js';
import { mountPageView, renderDataTable, createModal, showConfirmModal } from '../../../lib/engine/index.js';
import { createEntityPicker } from '../../../lib/autocomplete.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { descargarDesdeApi } from '../../../lib/download.js';


export async function renderConciliacionBancariaViewNueva() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const cuentas = await api('/api/tesoreria/cuentas').catch(() => []);
  const cuentasBancarias = (cuentas || []).filter((c) => [TIPOS_CUENTA_TESORERIA.BANCO, TIPOS_CUENTA_TESORERIA.BILLETERA, TIPOS_CUENTA_TESORERIA.DIGITAL].includes(c.tipo) || c.tipo === TIPOS_CUENTA_TESORERIA.BANCO);
  let cuentaId = cuentasBancarias[0]?.id ? String(cuentasBancarias[0].id) : '';

  const draw = async () => {
    const data = cuentaId
      ? await api(`/api/tesoreria/cuentas/${cuentaId}/conciliacion`).catch(() => null)
      : null;
    const lineas = data?.lineas || [];
    const resumen = data?.resumen || {};
    const sugerenciaPorLinea = new Map((data?.sugerencias || []).map((s) => [Number(s.linea.id), s.sugerencias || []]));

    mountPageView(root, {
      title: 'Conciliación bancaria',
      subtitle: 'Importá el extracto CSV, revisá los pendientes y conciliá con el match sugerido en un clic.',
      kpis: [
        { label: 'Pendientes', value: String(resumen.pendientes ?? 0), tone: (resumen.pendientes || 0) > 0 ? 'warn' : 'ok' },
        { label: 'Conciliados', value: String(resumen.conciliados ?? 0), tone: 'ok' },
        { label: 'Ignorados', value: String(resumen.ignorados ?? 0) },
        { label: 'Monto pendiente', value: fmtMoney(resumen.monto_pendiente || 0) },
      ],
      actions: [
        { label: 'Imprimir PDF', onClick: () => { if (!cuentaId) { toast('Seleccioná una cuenta bancaria primero', true); return; } openPdfFromGetEndpoint(`/api/print/conciliacion/${cuentaId}/pdf`); } },
        { label: 'Exportar CSV', onClick: async () => { if (!cuentaId) { toast('Seleccioná una cuenta bancaria primero', true); return; } try { await descargarDesdeApi(`/api/reportes/conciliacion/${cuentaId}/csv`, `conciliacion-${cuentaId}.csv`); } catch (err) { toast(err.message, true); } } },
        { label: 'Importar extracto CSV', primary: true, onClick: abrirImportacion },
      ],
      bodyHtml: `
        <div class="card">
          <div class="mb-sm">
            <label>Cuenta bancaria</label>
            <div id="conc-cuenta-picker"></div>
            ${cuentasBancarias.length ? '' : '<span class="muted text-sm">No hay cuentas bancarias cargadas.</span>'}
          </div>
          <div id="conc-tabla"></div>
        </div>
      `,
      onAfterMount: () => {
        createEntityPicker(root.querySelector('#conc-cuenta-picker'), {
          tipo: 'cuenta',
          items: cuentasBancarias.map((c) => ({ value: String(c.id), label: c.nombre || `Cuenta #${c.id}` })),
          value: cuentaId ? String(cuentaId) : '',
          placeholder: 'Buscar cuenta bancaria…',
          onSelect: (item) => { if (item?.value) { cuentaId = item.value; draw(); } },
        });
        renderDataTable(root.querySelector('#conc-tabla'), {
          rows: lineas,
          emptyText: 'Sin movimientos en el extracto para esta cuenta.',
          columns: [
            { label: 'Fecha', render: (r) => esc(fmtDate(r.fecha)) },
            { label: 'Concepto', render: (r) => esc(r.descripcion || '—') },
            { label: 'Referencia', render: (r) => esc(r.referencia || '—') },
            { label: 'Monto', align: 'right', render: (r) => fmtMoney(r.monto) },
            { label: 'Estado', render: (r) => estadoBadge(r.estado) },
            {
              label: 'Acciones', align: 'right',
              render: (r) => {
                if (r.estado === 'pendiente') {
                  const sug = (sugerenciaPorLinea.get(Number(r.id)) || [])[0];
                  const partes = [];
                  if (sug) partes.push(`<button type="button" class="btn btn-sm btn-primary" data-conciliar="${r.id}" data-tipo="${esc(sug.entidad_tipo)}" data-entidad="${esc(sug.entidad_id)}">Conciliar ${esc(sug.entidad_tipo)} #${esc(sug.entidad_id)}</button>`);
                  partes.push(`<button type="button" class="btn btn-sm" data-ignorar="${r.id}">Ignorar</button>`);
                  return partes.join(' ');
                }
                if (r.estado === 'conciliado' || r.estado === 'conciliado_parcial') {
                  return `<button type="button" class="btn btn-sm" data-desconciliar="${r.id}">Desconciliar</button>`;
                }
                return '—';
              },
            },
          ],
        });
        root.querySelectorAll('[data-conciliar]').forEach((btn) => btn.addEventListener('click', async () => {
          try {
            await api(`/api/tesoreria/conciliacion/${btn.dataset.conciliar}/conciliar`, {
              method: 'POST',
              body: { entidad_tipo: btn.dataset.tipo, entidad_id: Number(btn.dataset.entidad) },
            });
            toast('Línea conciliada');
            await draw();
          } catch (err) { toast(err.message, true); }
        }));
        root.querySelectorAll('[data-ignorar]').forEach((btn) => btn.addEventListener('click', async () => {
          try { await api(`/api/tesoreria/conciliacion/${btn.dataset.ignorar}/ignorar`, { method: 'POST', body: {} }); toast('Línea ignorada'); await draw(); }
          catch (err) { toast(err.message, true); }
        }));
        root.querySelectorAll('[data-desconciliar]').forEach((btn) => btn.addEventListener('click', async () => {
          if (!(await showConfirmModal('¿Desconciliar esta línea?'))) return;
          try { await api(`/api/tesoreria/conciliacion/${btn.dataset.desconciliar}/desconciliar`, { method: 'POST', body: {} }); toast('Línea desconciliada'); await draw(); }
          catch (err) { toast(err.message, true); }
        }));
      },
    });
  };

  const abrirImportacion = () => {
    if (!cuentaId) { toast('Seleccioná una cuenta bancaria primero', true); return; }
    createModal({
      title: 'Importar extracto CSV',
      size: 'md',
      bodyHtml: `
        <p class="muted text-sm">Pegá el contenido del CSV del banco (acepta coma o punto y coma, con comillas). Columnas por defecto: fecha, concepto, referencia y monto — o debe/haber. Si el archivo trae encabezados, se detectan solos.</p>
        <label class="ve-doc-field-label" for="conc-csv">Contenido CSV</label>
        <textarea id="conc-csv" class="input" rows="8" placeholder="fecha;concepto;referencia;monto"></textarea>
        <div id="conc-csv-preview" class="mt-sm"></div>
        <div class="form-grid mt-md">
          <label>Columna fecha<input type="text" id="conc-map-fecha" class="input" placeholder="fecha (o índice 0)"></label>
          <label>Columna concepto<input type="text" id="conc-map-concepto" class="input" placeholder="concepto (o índice 1)"></label>
          <label>Columna referencia<input type="text" id="conc-map-referencia" class="input" placeholder="referencia (opcional)"></label>
          <label>Columna monto<input type="text" id="conc-map-monto" class="input" placeholder="monto/debe/haber (o índice 3)"></label>
        </div>
      `,
      footerHtml: '<button type="button" class="btn btn-secondary" data-ve-cancel>Cancelar</button> <button type="button" class="btn btn-primary" id="conc-importar-ok">Importar</button>',
      onMount: (el, cleanup) => {
        const ta = el.querySelector('#conc-csv');
        ta?.addEventListener('input', () => {
          const preview = el.querySelector('#conc-csv-preview');
          if (!preview) return;
          const lineas = String(ta.value || '').split(/\r?\n/).filter(Boolean).slice(0, 4);
          preview.innerHTML = lineas.length
            ? `<label class="ve-doc-field-label">Vista previa</label><pre class="muted text-sm">${esc(lineas.join('\n'))}</pre>`
            : '';
        });
        el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
        el.querySelector('#conc-importar-ok')?.addEventListener('click', async () => {
          const csv = ta?.value || '';
          if (!csv.trim()) { toast('Pegá el contenido del CSV', true); return; }
          const mapping = {};
          for (const campo of ['fecha', 'concepto', 'referencia', 'monto']) {
            const valor = el.querySelector(`#conc-map-${campo}`)?.value?.trim();
            if (valor) mapping[campo] = /^\d+$/.test(valor) ? Number(valor) : valor;
          }
          try {
            const res = await api(`/api/tesoreria/cuentas/${cuentaId}/conciliacion/importar`, { method: 'POST', body: { csv, mapping } });
            toast(`Extracto importado: ${res.imported} líneas nuevas${res.duplicados ? `, ${res.duplicados} duplicadas omitidas` : ''}`);
            cleanup();
            await draw();
          } catch (err) { toast(err.message, true); }
        });
      },
    });
  };

  await draw();
}
