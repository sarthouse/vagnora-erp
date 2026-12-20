import { api, toast } from '../../../lib/api.js';
import {
  ESTADOS_NOMINA, ESTADOS_LIQUIDACION
} from '../../../lib/stateMachine.js';
import { esc, fmtMoney, fmtDate, renderActionBtn } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import {
  mountDetailView,
  mountViewSchema,
  renderDataTable,
  renderSpreadsheetTable,
  showConfirmModal,
} from '../../../lib/engine/index.js';

function liqEstadoBadge(estado) {
  if (estado === 'Confirmada') return '<span class="badge badge-ok">Confirmada</span>';
  if (estado === 'Anulada') return '<span class="badge badge-muted">Anulada</span>';
  return '<span class="badge badge-parcial">Borrador</span>';
}

export async function renderLiquidacionDetalleView(params = {}) {
  const root = document.getElementById('app-view');
  const isNew = Boolean(params.isNew) || params.id === 'nueva';
  const liqId = isNew ? null : Number(params.id);

  if (isNew) {
    const [empleados, paramsPrev] = await Promise.all([
      api('/api/nomina/empleados?activos=1').catch(() => []),
      api('/api/nomina/parametros').catch(() => ({})),
    ]);
    const hoy = new Date().toISOString().slice(0, 10);
    const periodoDef = hoy.slice(0, 7);

    mountDetailView(root, {
      breadcrumb: { href: '/rrhh/liquidaciones', label: 'Liquidaciones' },
      title: 'Nueva Liquidación de Haberes',
      subtitle: 'Configurá el período, tipo de liquidación y elegí si liquidar de forma masiva o a empleados específicos.',
      badge: '<span class="badge badge-parcial">Borrador</span>',
      steps: [
        { id: 'Borrador', label: 'Borrador' },
        { id: 'Confirmada', label: 'Confirmada' },
      ],
      currentStep: 'Borrador',
      kpis: [],
      mainHtml: `
        <form id="form-new-liq" class="ve-doc-sheet">
          <div class="ve-doc-sheet-title">Nueva Liquidación</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Período *</label>
              <div class="ve-doc-field-ctrl"><input type="month" name="periodo" value="${esc(periodoDef)}" required /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Tipo de Liquidación</label>
              <div class="ve-doc-field-ctrl">
                <select name="tipo_liquidacion">
                  ${['Mensual', 'Primera Quincena', 'Segunda Quincena', 'SAC / Aguinaldo', 'Vacaciones', 'Liquidación Final'].map(v => `<option value="${v}">${v}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field hidden" id="liq-final-fields">
              <label class="ve-doc-field-label">Fecha de Egreso (liquidación final)</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_egreso" value="${hoy}" /></div>
            </div>
            <div class="ve-doc-field hidden" id="liq-final-motivo">
              <label class="ve-doc-field-label">Motivo de Egreso</label>
              <div class="ve-doc-field-ctrl">
                <select name="motivo_egreso">
                  <option value="renuncia">Renuncia</option>
                  <option value="despido_sin_causa">Despido sin causa</option>
                  <option value="despido_con_causa">Despido con causa</option>
                </select>
              </div>
            </div>
            <div class="ve-doc-field hidden" id="liq-final-extra">
              <label class="ve-doc-field-label">Preaviso trabajado</label>
              <div class="ve-doc-field-ctrl"><label class="checkbox-inline"><input type="checkbox" name="preaviso_trabajado" id="liq-preaviso-trabajado" /> <span>El preaviso se trabajó (no se liquida sustitutivo ni integración)</span></label></div>
            </div>
            <div class="ve-doc-field hidden" id="liq-final-vac-ant">
              <label class="ve-doc-field-label">Vacaciones no gozadas de años anteriores (días)</label>
              <div class="ve-doc-field-ctrl"><input type="number" name="dias_vacaciones_anteriores" min="0" step="1" value="0" /></div>
            </div>
            <div class="ve-doc-field hidden ve-doc-field-full" id="liq-final-preview">
              <p class="muted text-sm" id="liq-final-preview-text">Al generar, la mejor remuneración se precarga desde los últimos 6 recibos confirmados y las vacaciones gozadas desde las licencias aprobadas del año. Si la empresa configuró tope indemnizatorio (Art. 245) con regla Vizzoti, la base se ajusta al publicar la liquidación.</p>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Fecha de Liquidación *</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_liquidacion" value="${hoy}" required /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Fecha de Pago *</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_pago" value="${hoy}" required /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Banco Depósito Aportes</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="banco_deposito_aportes" value="${esc(paramsPrev.nomina_ultimo_dep_banco || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Alcance</label>
              <div class="ve-doc-field-ctrl">
                <select name="alcance" id="new-liq-alcance">
                  <option value="masiva">Masiva — Todos los empleados activos (${empleados.length})</option>
                  <option value="seleccion">Individual / Selección manual de empleados</option>
                </select>
              </div>
            </div>
            <div class="ve-doc-field ve-doc-field-full">
              <label class="ve-doc-field-label">Observaciones</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="observaciones" placeholder="Ej: Liquidación mensual, vacaciones, ajuste..." /></div>
            </div>
          </div>

          <div class="hidden mt-md" id="new-liq-emp-box">
            <div class="card">
              <div class="card-header">
                <h2>Seleccionar Empleados a Liquidar</h2>
              </div>
              <div class="checkbox-group">
                ${empleados.length ? empleados.map(e => `
                  <label class="checkbox-field">
                    <input type="checkbox" name="empleado_ids" value="${e.id}" checked />
                    <span>${e.legajo ? `<code>${esc(e.legajo)}</code> · ` : ''}${esc(e.apellido || '')} ${esc(e.nombre || '')} (${esc(e.sector || '')} — ${fmtMoney(e.sueldo_basico || 0)})</span>
                  </label>
                `).join('') : '<div class="empty-state">No hay empleados activos en el padrón.</div>'}
              </div>
            </div>
          </div>

          <div class="ve-doc-sheet-actions">
            <a href="/rrhh/liquidaciones" data-link class="btn">Cancelar</a>
            <button type="submit" class="btn btn-primary">Generar Liquidación (Borrador)</button>
          </div>
        </form>
      `,
      onAfterMount: () => {
        const tipoLiqEl = root.querySelector('[name="tipo_liquidacion"]');
        const alternarCamposFinal = () => {
          const esFinal = tipoLiqEl?.value === 'Liquidación Final';
          root.querySelector('#liq-final-fields')?.classList.toggle('hidden', !esFinal);
          root.querySelector('#liq-final-motivo')?.classList.toggle('hidden', !esFinal);
          root.querySelector('#liq-final-extra')?.classList.toggle('hidden', !esFinal);
          root.querySelector('#liq-final-vac-ant')?.classList.toggle('hidden', !esFinal);
          root.querySelector('#liq-final-preview')?.classList.toggle('hidden', !esFinal);
        };
        tipoLiqEl?.addEventListener('change', alternarCamposFinal);
        alternarCamposFinal();
        const alcanceEl = root.querySelector('#new-liq-alcance');
        const empBoxEl = root.querySelector('#new-liq-emp-box');
        alcanceEl?.addEventListener('change', () => {
          empBoxEl?.classList.toggle('hidden', alcanceEl.value !== 'seleccion');
        });

        root.querySelector('#form-new-liq')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = {
            periodo: fd.get('periodo'),
            tipo_liquidacion: fd.get('tipo_liquidacion'),
            fecha_liquidacion: fd.get('fecha_liquidacion'),
            fecha_pago: fd.get('fecha_pago'),
            banco_deposito_aportes: fd.get('banco_deposito_aportes'),
            observaciones: fd.get('observaciones'),
            fecha_egreso: fd.get('tipo_liquidacion') === 'Liquidación Final' ? fd.get('fecha_egreso') : undefined,
            motivo_egreso: fd.get('tipo_liquidacion') === 'Liquidación Final' ? fd.get('motivo_egreso') : undefined,
            preaviso_trabajado: fd.get('tipo_liquidacion') === 'Liquidación Final' ? Boolean(fd.get('preaviso_trabajado')) : undefined,
            dias_vacaciones_anteriores: fd.get('tipo_liquidacion') === 'Liquidación Final' ? Number(fd.get('dias_vacaciones_anteriores') || 0) : undefined,
          };
          if (fd.get('alcance') === 'seleccion') {
            const ids = fd.getAll('empleado_ids').map(Number).filter(Boolean);
            if (!ids.length) {
              toast('Seleccioná al menos un empleado para liquidar.', true);
              return;
            }
            payload.empleado_ids = ids;
          }
          try {
            const res = await api('/api/nomina/liquidaciones', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            toast('Liquidación generada en Borrador');
            navigate(`/rrhh/liquidaciones/${res.id}`);
          } catch (err) {
            toast(err.message, true);
          }
        });
      },
    });
    return;
  }

  let selectedReciboId = null;

  const draw = async () => {
    const [det, conceptos, f931] = await Promise.all([
      api(`/api/nomina/liquidaciones/${liqId}`).catch(() => null),
      api('/api/nomina/conceptos').catch(() => []),
      api(`/api/nomina/liquidaciones/${liqId}/f931`).catch(() => null),
    ]);

    if (!det || !det.liquidacion) {
      mountViewSchema(root, {
        breadcrumb: { href: '/rrhh/liquidaciones', label: 'Liquidaciones' },
        title: 'Liquidación no encontrada',
        kpis: [],
        sheet: { footerHtml: '<div class="empty-state">La liquidación solicitada no existe.</div>' },
      });
      return;
    }

    const { liquidacion: liq, recibos = [] } = det;
    const isBorrador = liq.estado === ESTADOS_NOMINA.BORRADOR;
    if (!selectedReciboId || !recibos.some(r => Number(r.id) === Number(selectedReciboId))) {
      selectedReciboId = recibos[0]?.id || null;
    }
    const selRecibo = recibos.find(r => Number(r.id) === Number(selectedReciboId)) || null;
    const conceptosActivos = (conceptos || []).filter(c => Number(c.activo) !== 0);

    const actions = [
      ...(liq.estado === ESTADOS_NOMINA.CONFIRMADA ? [{ label: 'Firmar recibos', onClick: () => openFirmaModal({ entidadTipo: 'liquidacion_recibo', entidadId: liq.id, titulo: `Liquidación ${liq.periodo || liq.id}` }) }] : []),
      { label: 'TXT LSD (ARCA)', onClick: () => window.open(`/api/nomina/liquidaciones/${liq.id}/lsd.txt`, '_blank') },
      { label: 'LSD consolidado del período', onClick: () => window.open(`/api/nomina/lsd/consolidado?periodo=${encodeURIComponent(liq.periodo || '')}`, '_blank') },
      {
        label: 'Archivo bancario (CSV)',
        onClick: async () => {
          const resumen = await api(`/api/nomina/archivo-bancario?liquidacion_id=${liq.id}&formato=json`).catch(() => null);
          if (!resumen) { toast('No se pudo preparar el archivo bancario', true); return; }
          if (resumen.excluidos?.length) {
            const detalle = resumen.excluidos.map((e) => `${e.empleado}: ${e.motivo}`).join(' · ');
            const continua = await showConfirmModal(`Hay ${resumen.excluidos.length} recibo(s) sin CBU válido y quedarán fuera del archivo: ${detalle}. ¿Descargar el archivo con los demás?`);
            if (!continua) return;
          }
          window.open(`/api/nomina/archivo-bancario?liquidacion_id=${liq.id}`, '_blank');
        },
      },
      { label: 'Exportar F.931 (CSV)', onClick: () => window.open(`/api/nomina/f931/export?liquidacion_id=${liq.id}&formato=csv`, '_blank') },
      { label: 'Exportar F.931 (PDF)', onClick: () => window.open(`/api/nomina/f931/export?liquidacion_id=${liq.id}&formato=pdf`, '_blank') },
      { label: 'Ver Recibos PDF', onClick: () => openPdfFromGetEndpoint(`/api/print/recibo/${liq.id}/pdf`) },
      { label: 'Descargar Recibos PDF', onClick: () => openPdfFromGetEndpoint(`/api/print/recibo/${liq.id}/pdf`) },
    ];
    if (isBorrador) {
      actions.push({
        label: 'Confirmar y Contabilizar',
        primary: true,
        onClick: async () => {
          if (!(await showConfirmModal(`¿Confirmar la liquidación ${liq.numero}? Se generará el asiento contable y quedará cerrada.`))) return;
          try {
            await api(`/api/nomina/liquidaciones/${liq.id}/confirmar`, { method: 'POST' });
            toast('Liquidación confirmada y contabilizada');
            await draw();
          } catch (err) { toast(err.message, true); }
        },
      });
    } else if (liq.estado === ESTADOS_NOMINA.CONFIRMADA) {
      actions.push({
        label: 'Anular Liquidación',
        onClick: async () => {
          if (!(await showConfirmModal(`¿Anular la liquidación ${liq.numero}? Se generará el contra-asiento contable.`))) return;
          try {
            await api(`/api/nomina/liquidaciones/${liq.id}/anular`, { method: 'POST' });
            toast('Liquidación anulada');
            await draw();
          } catch (err) { toast(err.message, true); }
        },
      });
    }

    const steps = liq.estado === ESTADOS_NOMINA.ANULADA
      ? [{ id: 'Borrador', label: 'Borrador' }, { id: 'Anulada', label: 'Anulada' }]
      : [{ id: 'Borrador', label: 'Borrador' }, { id: 'Confirmada', label: 'Confirmada' }];

    mountViewSchema(root, {
      entity: 'liquidaciones',
      breadcrumb: { href: '/rrhh/liquidaciones', label: 'Liquidaciones' },
      title: `${liq.numero || `Liquidación #${liq.id}`} — ${liq.periodo}`,
      subtitle: `${liq.tipo_liquidacion || 'Mensual'} · Fecha Liq: ${fmtDate(liq.fecha_liquidacion)} · Pago: ${fmtDate(liq.fecha_pago)}`,
      badge: liqEstadoBadge(liq.estado),
      statusbar: {
        actions,
        steps,
        currentStep: liq.estado,
      },
      kpis: [],
      record: liq,
      sheet: {
        footerHtml: `
        <div class="ve-doc-sheet">
          <div class="ve-doc-sheet-title">${esc(liq.numero || `Liquidación #${liq.id}`)}</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Período</span>
              <div class="ve-doc-field-ctrl"><strong>${esc(liq.periodo)}</strong></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Tipo</span>
              <div class="ve-doc-field-ctrl">${esc(liq.tipo_liquidacion || 'Mensual')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha de Liquidación</span>
              <div class="ve-doc-field-ctrl">${fmtDate(liq.fecha_liquidacion)}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha de Pago</span>
              <div class="ve-doc-field-ctrl">${fmtDate(liq.fecha_pago)}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Banco Depósito</span>
              <div class="ve-doc-field-ctrl">${esc(liq.banco_deposito_aportes || 'Sin informar')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Asiento Contable</span>
              <div class="ve-doc-field-ctrl">${liq.asiento_id ? `<a href="/contabilidad" data-link class="badge badge-ok">Asiento #${liq.asiento_id}</a>` : '<span class="muted">Pendiente de confirmación</span>'}</div>
            </div>
            ${liq.observaciones ? `
            <div class="ve-doc-field ve-doc-field-full">
              <span class="ve-doc-field-label">Observaciones</span>
              <div class="ve-doc-field-ctrl">${esc(liq.observaciones)}</div>
            </div>` : ''}
          </div>
          <div class="ve-doc-totals-wrap">
            <div class="ve-doc-totals">
              <div class="ve-doc-totals-row"><span>Total Remunerativo:</span><strong>${fmtMoney(liq.total_remunerativo || 0)}</strong></div>
              <div class="ve-doc-totals-row"><span>Retenciones:</span><span>${fmtMoney(liq.total_retenciones || 0)}</span></div>
              <div class="ve-doc-totals-row"><span>Contribuciones Patronales:</span><span>${fmtMoney(liq.total_contribuciones || 0)}</span></div>
              <div class="ve-doc-totals-row ve-doc-totals-total"><span>Neto a Pagar:</span><strong>${fmtMoney(liq.total_neto || 0)}</strong></div>
            </div>
          </div>
        </div>
      `,
        tabs: [
        {
          id: 'recibos',
          label: 'Recibos y Novedades',
          badge: recibos.length,
          html: `
            <div class="card mb-md">
              <div class="card-header">
                <div>
                  <h2>Recibos Incluidos en la Liquidación</h2>
                  <span class="muted text-sm">${isBorrador ? 'Editá días trabajados o forma de pago, y seleccioná un recibo para cargar novedades/conceptos abajo.' : 'Liquidación cerrada (solo lectura).'}</span>
                </div>
                <div class="actions">
                  ${liqEstadoBadge(liq.estado)}
                  ${liq.asiento_id ? `<a href="/contabilidad" data-link class="badge badge-ok">Asiento #${liq.asiento_id}</a>` : ''}
                </div>
              </div>
              <div id="liq-recibos-sheet"></div>
            </div>
            <div class="card">
              <div class="card-header">
                <div>
                  <h2>Líneas y Novedades del Recibo ${selRecibo ? `— ${esc(selRecibo.nombre_completo)}` : ''}</h2>
                  <span class="muted text-sm">${isBorrador ? 'Completá la fila inferior para agregar horas extra, vacaciones, premios o deducciones al recibo seleccionado.' : 'Detalle calculado de conceptos.'}</span>
                </div>
                <div class="actions">
                  ${selRecibo ? `<button type="button" class="btn" id="btn-print-sel-recibo">Imprimir Recibo PDF</button>` : ''}
                  ${selRecibo && liq.estado !== ESTADOS_LIQUIDACION.ANULADA ? `<button type="button" class="btn btn-secondary" id="btn-solicitar-firma-recibo">Solicitar firma</button>` : ''}
                </div>
              </div>
              <div id="liq-lineas-sheet"></div>
            </div>
          `,
        },
        {
          id: 'f931',
          label: 'Papel de Trabajo F.931',
          html: `
            <div class="card">
              <div class="card-header">
                <div>
                  <h2>Resumen Previsional F.931 (ARCA)</h2>
                  <span class="muted text-sm">Bases imponibles topeadas y contribuciones calculadas.</span>
                </div>
              </div>
              <div id="liq-f931-table"></div>
            </div>
          `,
        },
      ],
      },
      meta: {
        entidadTipo: 'liquidacion',
        entidadId: liq.id,
        titulo: `Liquidación ${liq.numero || '#' + liq.id}`,
        record: liq,
      },
      onAfterMount: () => {
        renderSpreadsheetTable(root.querySelector('#liq-recibos-sheet'), {
          rows: recibos,
          emptyText: 'Esta liquidación no tiene recibos.',
          compact: true,
          columns: [
            { key: 'legajo', label: 'Legajo', readOnly: true, render: r => `<code>${esc(r.legajo || '-')}</code>` },
            {
              key: 'nombre_completo',
              label: 'Trabajador',
              readOnly: true,
              render: r => `<a href="/rrhh/empleados/${r.empleado_id}" data-link class="link-primary">${esc(r.nombre_completo)}</a>`,
            },
            { key: 'sector', label: 'Sector', readOnly: true, render: r => `<span class="badge badge-muted">${esc(r.sector || '-')}</span>` },
            { key: 'dias_trabajados', label: 'Días Trab.', type: 'number', align: 'right', readOnly: !isBorrador },
            { key: 'total_remunerativo', label: 'Remun.', align: 'right', readOnly: true, render: r => fmtMoney(r.total_remunerativo) },
            { key: 'total_no_remunerativo', label: 'No Rem.', align: 'right', readOnly: true, render: r => fmtMoney(r.total_no_remunerativo) },
            { key: 'total_descuentos', label: 'Retenc.', align: 'right', readOnly: true, render: r => fmtMoney(r.total_descuentos) },
            { key: 'neto_a_pagar', label: 'Neto', align: 'right', readOnly: true, render: r => `<strong>${fmtMoney(r.neto_a_pagar)}</strong>` },
            {
              key: 'firma_estado',
              label: 'Firma',
              readOnly: true,
              render: r => r.firma_estado === 'Firmado' ? '<span class="badge badge-ok">Firmado</span>' : '<span class="badge badge-warn">Pendiente</span>',
            },
            {
              key: 'forma_pago',
              label: 'Forma Pago',
              type: 'select',
              readOnly: !isBorrador,
              options: ['Transferencia CBU', 'Efectivo', 'Cheque'].map(v => ({ value: v, label: v })),
            },
            {
              key: '_sel',
              label: 'Novedades',
              readOnly: true,
              render: r => {
                const isSel = Number(r.id) === Number(selectedReciboId);
                return renderActionBtn({
                  icon: isSel ? 'view' : 'edit',
                  title: isSel ? 'Viendo novedades del recibo' : 'Editar novedades del recibo',
                  variant: isSel ? 'primary' : 'default',
                  attrs: { 'data-sel-recibo': r.id },
                });
              },
            },
          ],
          onCellChange: async ({ row, key, value }) => {
            if (!isBorrador) return;
            try {
              await api(`/api/nomina/recibos/${row.id}`, {
                method: 'PUT',
                body: JSON.stringify({ [key]: key === 'dias_trabajados' ? Number(value) : value }),
              });
              toast('Recibo recalculado');
              await draw();
            } catch (err) {
              toast(err.message, true);
              throw err;
            }
          },
        });

        root.querySelectorAll('[data-sel-recibo]').forEach(btn => {
          btn.addEventListener('click', async () => {
            selectedReciboId = Number(btn.dataset.selRecibo);
            await draw();
          });
        });

        root.querySelector('#btn-solicitar-firma-recibo')?.addEventListener('click', async () => {
          if (!selRecibo) return;
          try {
            const res = await api(`/api/nomina/recibos/${selRecibo.id}/solicitar-firma`, { method: 'POST', body: {} });
            toast(res?.url ? `Enlace de firma generado: ${res.url}` : 'Enlace de firma generado');
          } catch (err) { toast(err.message, true); }
        });

        root.querySelector('#btn-print-sel-recibo')?.addEventListener('click', () => {
          if (selRecibo) {
            openPdfFromGetEndpoint(`/api/print/recibo/${liq.id}/pdf?recibo_id=${selRecibo.id}`);
          }
        });

        if (selRecibo) {
          renderSpreadsheetTable(root.querySelector('#liq-lineas-sheet'), {
            rows: selRecibo.lineas || [],
            emptyText: 'Sin líneas en este recibo.',
            compact: true,
            defaultNewRow: isBorrador ? () => ({
              concepto_id: '',
              descripcion: '',
              cantidad: 1,
              importe_haber: 0,
              importe_descuento: 0,
            }) : null,
            onCreateRow: isBorrador ? async ({ row }) => {
              if (!row.concepto_id && !String(row.descripcion || '').trim()) return false;
              try {
                await api(`/api/nomina/recibos/${selRecibo.id}/novedades`, {
                  method: 'POST',
                  body: JSON.stringify({
                    concepto_id: row.concepto_id ? Number(row.concepto_id) : null,
                    descripcion: row.descripcion || '',
                    cantidad: Number(row.cantidad || 1),
                    importe_haber: Number(row.importe_haber || 0),
                    importe_descuento: Number(row.importe_descuento || 0),
                  }),
                });
                toast('Novedad agregada al recibo');
                await draw();
                return false;
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            } : null,
            onCellChange: isBorrador ? async ({ row, key, value }) => {
              try {
                const payload = {
                  [key]: ['cantidad', 'importe_haber', 'importe_descuento'].includes(key)
                    ? Number(value || 0)
                    : (key === 'concepto_id' ? (value ? Number(value) : null) : value),
                };
                await api(`/api/nomina/recibo-lineas/${row.id}`, {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                });
                toast('Línea actualizada');
                await draw();
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            } : null,
            onDeleteRow: isBorrador ? async (line) => {
              try {
                await api(`/api/nomina/recibo-lineas/${line.id}`, { method: 'DELETE' });
                toast('Línea quitada');
                await draw();
              } catch (err) { toast(err.message, true); }
            } : null,
            columns: [
              { key: 'codigo_afip_lsd', label: 'Cód. ARCA', readOnly: true, render: l => `<code>${esc(l.codigo_afip_lsd || '-')}</code>` },
              {
                key: 'concepto_id',
                label: 'Concepto',
                type: 'select',
                readOnly: !isBorrador,
                options: [
                  { value: '', label: 'Seleccionar concepto...' },
                  ...conceptosActivos.map(c => ({ value: String(c.id), label: `${c.codigo_afip_lsd} · ${c.descripcion}` })),
                ],
                render: l => l.__isNew
                  ? (l.concepto_id ? esc(conceptosActivos.find(c => String(c.id) === String(l.concepto_id))?.descripcion || '-') : '<span class="muted">+ Elegir concepto...</span>')
                  : esc(l.descripcion || '-'),
              },
              { key: 'descripcion', label: 'Detalle / Descripción', type: 'text', readOnly: !isBorrador },
              { key: 'cantidad', label: 'Cant.', type: 'number', align: 'right', readOnly: !isBorrador },
              { key: 'base_calculo', label: 'Base Cálc.', align: 'right', readOnly: true, render: l => fmtMoney(l.base_calculo || 0) },
              { key: 'importe_haber', label: 'Haber ($)', type: 'number', align: 'right', readOnly: !isBorrador, render: l => fmtMoney(l.importe_haber || 0) },
              { key: 'importe_descuento', label: 'Descuento ($)', type: 'number', align: 'right', readOnly: !isBorrador, render: l => fmtMoney(l.importe_descuento || 0) },
              { key: 'importe_contribucion', label: 'Contrib. ($)', align: 'right', readOnly: true, render: l => fmtMoney(l.importe_contribucion || 0) },
            ],
          });
        }

        const f931Host = root.querySelector('#liq-f931-table');
        if (f931Host && f931) {
          const rows = [
            { concepto: 'Cantidad de Empleados', valor: String(f931.cantidad_empleados || 0) },
            { concepto: 'Total Remunerativo', valor: fmtMoney(f931.total_remunerativo || 0) },
            { concepto: 'Total No Remunerativo', valor: fmtMoney(f931.total_no_remunerativo || 0) },
            { concepto: 'Base Imponible 1 (SIPA Topeada)', valor: fmtMoney(f931.base_imponible_1 || 0) },
            { concepto: 'Base Imponible 2 (SIPA Contrib.)', valor: fmtMoney(f931.base_imponible_2 || 0) },
            { concepto: 'Total Aportes + Contribuciones F.931 ARCA', valor: fmtMoney(f931.total_f931_arca || 0) },
            { concepto: 'Total Sindicato', valor: fmtMoney(f931.total_sindicato || 0) },
          ];
          renderDataTable(f931Host, {
            rows,
            columns: [
              { label: 'Concepto F.931', render: r => esc(r.concepto) },
              { label: 'Importe / Valor', align: 'right', render: r => `<strong>${esc(r.valor)}</strong>` },
            ],
          });
        }
      },
    });
  };

  await draw();
}
