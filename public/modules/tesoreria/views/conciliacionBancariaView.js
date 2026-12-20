import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtMoney } from '../../../lib/format.js';
import { mountPageView, renderDataTable, createModal, showConfirmModal } from '../../../lib/engine/index.js';

const estadoBadge = (estado) => {
  const mapa = {
    pendiente: '<span class="badge badge-warn">Pendiente</span>',
    conciliado: '<span class="badge badge-ok">Conciliado</span>',
    conciliado_parcial: '<span class="badge badge-info">Parcial</span>',
    ignorado: '<span class="badge badge-muted">Ignorado</span>',
  };
  return mapa[estado] || esc(estado || '—');
};

export async function renderConciliacionBancariaViewNueva() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const cuentas = await api('/api/tesoreria/cuentas').catch(() => []);
  const cuentasBancarias = (cuentas || []).filter((c) => ['banco', 'billetera', 'digital'].includes(c.tipo) || c.tipo === 'banco');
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
      actions: [{ label: 'Importar extracto CSV', primary: true, onClick: abrirImportacion }],
      bodyHtml: `
        <div class="card">
          <div class="mb-sm">
            <label for="conc-cuenta">Cuenta bancaria</label>
            <select id="conc-cuenta" class="input">
              ${cuentasBancarias.map((c) => `<option value="${c.id}" ${String(c.id) === String(cuentaId) ? 'selected' : ''}>${esc(c.nombre || `Cuenta #${c.id}`)}</option>`).join('')}
            </select>
            ${cuentasBancarias.length ? '' : '<span class="muted text-sm">No hay cuentas bancarias cargadas.</span>'}
          </div>
          <div id="conc-tabla"></div>
        </div>
      `,
      onAfterMount: () => {
        root.querySelector('#conc-cuenta')?.addEventListener('change', (e) => { cuentaId = e.target.value; draw(); });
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
